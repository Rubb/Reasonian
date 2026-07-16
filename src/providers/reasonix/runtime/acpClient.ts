/**
 * AcpClient — Agent Client Protocol v1 client
 *
 * Spawns the Reasonix Go binary as a subprocess and communicates with it over
 * stdio using JSON-RPC 2.0 NDJSON as defined by ACP v1.
 *
 * Wire format (one JSON object per line on stdin/stdout):
 *   Client → Agent: {"jsonrpc":"2.0","id":1,"method":"session/new","params":{...}}
 *   Agent → Client: {"jsonrpc":"2.0","id":1,"result":{"sessionId":"..."}}
 *   Agent → Client: {"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"...","update":{...}}}
 */

import { spawn, type ChildProcess } from "child_process";
import { createInterface, type Interface as ReadlineInterface } from "readline";
import path from "path";
import fs from "fs";
import {
	ACP_PROTOCOL_VERSION,
	isSessionUpdateNotification,
	isAgentRequest,
} from "./acpTypes";
import type {
	JsonRpcRequest,
	JsonRpcResponse,
	AcpInitializeParams,
	AcpInitializeResult,
	AcpSessionNewParams,
	AcpSessionNewResult,
	AcpMcpServerSpec,
	AcpSessionLoadParams,
	AcpSessionLoadResult,
	AcpSessionPromptParams,
	AcpSessionPromptResult,
	AcpSessionCloseParams,
	AcpSessionUpdateVariant,
	AcpAgentRequest,
	AcpPermissionRequestParams,
	AcpFsReadTextFileParams,
	AcpFsWriteTextFileParams,
	AcpTerminalCreateParams,
} from "./acpTypes";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const REASONIX_SERVE_COMMAND = "acp";
const JSON_RPC = "2.0" as const;

// ---------------------------------------------------------------------------
// Error types
// ---------------------------------------------------------------------------

export class AcpError extends Error {
	constructor(
		message: string,
		public readonly code?: number,
		public readonly cause?: unknown,
	) {
		super(message);
		this.name = "AcpError";
	}
}

export class AcpBinaryNotFoundError extends AcpError {
	constructor(binaryPath: string) {
		super(`Reasonix binary not found at: ${binaryPath}`);
		this.name = "AcpBinaryNotFoundError";
	}
}

export class AcpSpawnError extends AcpError {
	constructor(cause: unknown, binaryPath?: string) {
		super(
			`Failed to spawn Reasonix binary${binaryPath ? ` at: ${binaryPath}` : ""}`,
			undefined,
			cause,
		);
		this.name = "AcpSpawnError";
	}
}

export class AcpTimeoutError extends AcpError {
	constructor(method: string, timeoutMs: number) {
		super(`ACP request "${method}" timed out after ${timeoutMs}ms`);
		this.name = "AcpTimeoutError";
	}
}

// ---------------------------------------------------------------------------
// Response resolver
// ---------------------------------------------------------------------------

type ResponseResolver = {
	resolve: (value: unknown) => void;
	reject: (reason: unknown) => void;
	timeout: ReturnType<typeof setTimeout>;
};

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

export interface AcpClientOptions {
	/** Path to the Reasonix binary. Auto-resolved if not provided. */
	binaryPath?: string;
	/** Working directory for spawned sessions. Defaults to vault root. */
	defaultCwd?: string;
	/** Timeout in ms for JSON-RPC requests (default: 30_000). */
	requestTimeoutMs?: number;
	/** Timeout in ms for session/prompt turns (default: 10 minutes). */
	promptTimeoutMs?: number;
	/** Timeout in ms for binary spawn (default: 10_000). */
	spawnTimeoutMs?: number;
	/** ACP handshake client info */
	clientInfo?: { name: string; version?: string; title?: string };
	/** Enable fs proxy capabilities */
	fsProxy?: boolean;
	/** Enable terminal capabilities */
	terminalCapable?: boolean;
	/** DeepSeek API key to pass to the binary via env var */
	apiKey?: string;
	/** Model name to pass to the binary (e.g. --model deepseek-v4-flash) */
	model?: string;
}

// ---------------------------------------------------------------------------
// Callbacks for agent-to-client requests
// ---------------------------------------------------------------------------

export interface AcpRequestHandlers {
	onPermissionRequest?: (
		params: AcpPermissionRequestParams,
	) => Promise<{ outcome: string; optionId?: string }>;
	onFsReadTextFile?: (
		params: AcpFsReadTextFileParams,
	) => Promise<{ content: string }>;
	onFsWriteTextFile?: (params: AcpFsWriteTextFileParams) => Promise<void>;
	onTerminalCreate?: (
		params: AcpTerminalCreateParams,
	) => Promise<{ terminalId: string }>;
	onTerminalOutput?: (params: {
		sessionId: string;
		terminalId: string;
	}) => Promise<{
		output: string;
		truncated?: boolean;
		exitStatus?: { exitCode?: number; signal?: string };
	}>;
}

// ---------------------------------------------------------------------------
// AcpClient
// ---------------------------------------------------------------------------

export class AcpClient {
	private process: ChildProcess | null = null;
	private readline: ReadlineInterface | null = null;
	private nextId = 1;
	private pending = new Map<string | number, ResponseResolver>();
	private _sessionId: string | null = null;
	private _handshakeComplete = false;
	private streamListeners: Set<(event: AcpSessionUpdateVariant) => void> =
		new Set();
	private requestHandlers: AcpRequestHandlers = {};
	private options: Required<AcpClientOptions>;
	private binaryPath: string | null = null;

	constructor(options: AcpClientOptions = {}) {
		this.options = {
			binaryPath: options.binaryPath ?? "",
			defaultCwd: options.defaultCwd ?? process.cwd(),
			requestTimeoutMs: options.requestTimeoutMs ?? 30_000,
			promptTimeoutMs: options.promptTimeoutMs ?? 10 * 60_000,
			spawnTimeoutMs: options.spawnTimeoutMs ?? 10_000,
			clientInfo: options.clientInfo ?? { name: "Reasonian", version: "2.0.0" },
			fsProxy: options.fsProxy ?? true,
			terminalCapable: options.terminalCapable ?? false,
			apiKey: options.apiKey ?? "",
			model: options.model ?? "",
		};

		this.binaryPath = options.binaryPath || this.resolveBinaryPath();
	}

	/**
	 * Resolve the Reasonix binary path.
	 *
	 * Priority: cheapest checks first. fs.existsSync on known paths is
	 * faster and more Electron-friendly than require.resolve or PATH scanning.
	 *
	 * If the binary isn't found in any expected location, the user can
	 * configure the path manually in the plugin settings (binaryPath).
	 */
	private resolveBinaryPath(): string {
		const isWin = process.platform === "win32";
		const platformPkg = `@reasonix/cli-${process.platform}-${process.arch}`;
		const exeName = `reasonix${isWin ? ".exe" : ""}`;

		// ── Check helper (fastest: just fs.existsSync) ──
		const check = (...segments: string[]): string | null => {
			const p = path.join(...segments);
			return p.length > 10 && fs.existsSync(p) ? p : null;
		};

		// ── PRIMARY: Known install paths (cheapest, no module resolution) ──
		const appData = process.env.APPDATA ?? "";
		const localAppData = process.env.LOCALAPPDATA ?? "";
		const userHome = process.env.USERPROFILE ?? "";
		const cwd = process.cwd();
		const pluginDir =
			typeof __dirname !== "undefined"
				? __dirname
				: path.dirname(
						typeof require !== "undefined" && require.main?.filename
							? require.main.filename
							: cwd,
					);

		// Ordered from most likely to least likely
		const knownPaths = [
			// Priority 1: npm global install (npm install -g reasonix)
			// The Go binary lives nested inside reasonix's own node_modules:
			//   %APPDATA%/npm/node_modules/reasonix/node_modules/@reasonix/cli-{platform}/bin/
			appData &&
				path.join(
					appData,
					"npm",
					"node_modules",
					"reasonix",
					"node_modules",
					platformPkg,
					"bin",
					exeName,
				),
			// Priority 2: Flat @reasonix/cli-* (alternative install layout)
			appData &&
				path.join(appData, "npm", "node_modules", platformPkg, "bin", exeName),
			// Priority 3: reasonix/bin/ (has the JS shim, not the Go binary, but check)
			appData &&
				path.join(appData, "npm", "node_modules", "reasonix", "bin", exeName),
			// Priority 4: npm global shims (cmd.exe wrappers)
			appData && path.join(appData, "npm", "reasonix"),
			appData && path.join(appData, "npm", "reasonix.cmd"),
			// Priority 2: Development repo (file:../DeepSeek-Reasonix)
			path.join(cwd, "..", "DeepSeek-Reasonix", exeName),
			path.join(cwd, "..", "DeepSeek-Reasonix", "bin", exeName),
			path.join(cwd, "node_modules", platformPkg, "bin", exeName),
			path.join(cwd, "node_modules", "reasonix", "bin", exeName),
			// Priority 3: Plugin folder (bundled context)
			path.join(pluginDir, "node_modules", platformPkg, "bin", exeName),
			path.join(pluginDir, "node_modules", "reasonix", "bin", exeName),
			// Priority 4: Manual / scoop / winget / choco install
			localAppData && path.join(localAppData, "reasonix-cli", exeName),
			localAppData && path.join(localAppData, "reasonix", exeName),
			// Priority 5: Go install path (go install)
			userHome && path.join(userHome, "go", "bin", exeName),
		].filter((p): p is string => typeof p === "string" && p.length > 0);

		for (const knownPath of knownPaths) {
			const found = check(knownPath);
			if (found) return found;
		}

		// ── FALLBACK: Scan PATH for the REAL Go binary only (no .cmd/.bat shims) ──
		const pathEnv = process.env.PATH ?? "";
		const pathSep = isWin ? ";" : ":";
		for (const dir of pathEnv.split(pathSep)) {
			if (!dir.trim()) continue;
			// Only look for the actual Go executable, skip npm .cmd/.bat shims
			const full = path.join(dir.trim(), exeName);
			if (full.length > 10 && fs.existsSync(full)) {
				return full;
			}
		}

		console.error(
			"[AcpClient] Reasonix binary not found. Checked:\n" +
				"  - Global npm install (%APPDATA%/npm/...)\n" +
				"  - Dev repo paths (../DeepSeek-Reasonix/...)\n" +
				"  - Plugin folder (node_modules/...)\n" +
				"  - Manual install paths\n" +
				"  - PATH (%d directories)\n" +
				"Set the path manually in plugin settings (binaryPath).",
			(process.env.PATH ?? "").split(pathSep).length,
		);
		throw new AcpBinaryNotFoundError(exeName);
	}

	/**
	 * Start the Reasonix binary in ACP server mode and perform the handshake.
	 */
	async initialize(): Promise<AcpInitializeResult> {
		if (this._handshakeComplete) {
			throw new AcpError("ACP client is already initialized");
		}

		await this.spawnBinary();

		const params: AcpInitializeParams = {
			protocolVersion: ACP_PROTOCOL_VERSION,
			clientInfo: {
				name: this.options.clientInfo.name,
				version: this.options.clientInfo.version,
			},
			clientCapabilities: {
				fs: {
					readTextFile: this.options.fsProxy,
					writeTextFile: this.options.fsProxy,
				},
				terminal: this.options.terminalCapable,
			},
		};

		const result = await this.request<AcpInitializeResult>(
			"initialize",
			params,
		);
		this._handshakeComplete = true;
		return result;
	}

	/**
	 * Open a new agent session.
	 */
	async createSession(
		cwd?: string,
		mcpServers?: AcpMcpServerSpec[],
	): Promise<AcpSessionNewResult> {
		this.ensureHandshake();

		const params: AcpSessionNewParams = {
			cwd: cwd ?? this.options.defaultCwd,
			...(mcpServers ? { mcpServers } : {}),
		};

		const result = await this.request<AcpSessionNewResult>(
			"session/new",
			params,
		);
		this._sessionId = result.sessionId;
		return result;
	}

	/**
	 * Load a previously saved session by its session ID.
	 */
	async loadSession(
		sessionId: string,
		cwd?: string,
	): Promise<AcpSessionLoadResult> {
		this.ensureHandshake();

		const params: AcpSessionLoadParams = {
			sessionId,
			cwd: cwd ?? this.options.defaultCwd,
		};

		const result = await this.request<AcpSessionLoadResult>(
			"session/load",
			params,
		);
		this._sessionId = sessionId;
		return result;
	}

	/**
	 * Send a prompt to the active session and return the stop reason.
	 * Streamed events arrive via onStreamEvent() listeners.
	 */
	async sendPrompt(
		prompt: AcpSessionPromptParams,
	): Promise<AcpSessionPromptResult> {
		this.ensureHandshake();
		this.ensureSession();

		return this.request<AcpSessionPromptResult>(
			"session/prompt",
			{
				sessionId: this._sessionId,
				prompt: prompt.prompt,
			},
			this.options.promptTimeoutMs,
		);
	}

	/**
	 * Close the current session without killing the binary.
	 */
	async closeSession(): Promise<void> {
		if (!this._sessionId) return;

		try {
			await this.request<Record<string, never>>("session/close", {
				sessionId: this._sessionId,
			} satisfies AcpSessionCloseParams);
		} catch {
			// Best-effort close — binary may have exited
		}
		this._sessionId = null;
	}

	/**
	 * Cancel an in-progress turn (non-blocking notification).
	 */
	cancelTurn(): void {
		if (!this._sessionId || !this.process) return;

		this.sendNotification("session/cancel", {
			sessionId: this._sessionId,
		});
	}

	/**
	 * Set a session config option (e.g. reasoning_effort).
	 * Sends `session/set_config_option` to the binary.
	 */
	async setConfigOption(configId: string, value: string): Promise<void> {
		this.ensureHandshake();
		this.ensureSession();

		await this.request<Record<string, never>>("session/set_config_option", {
			sessionId: this._sessionId,
			configId,
			value,
		});
	}

	/**
	 * Set the session operating mode (default, plan, auto).
	 * Sends `session/set_mode` to the binary.
	 */
	async setMode(modeId: string): Promise<void> {
		this.ensureHandshake();
		this.ensureSession();

		await this.request<Record<string, never>>("session/set_mode", {
			sessionId: this._sessionId,
			modeId,
		});
	}

	/**
	 * Switch the session model mid-session.
	 * Sends `session/set_config_option(id:"model", value:modelId)` to the binary.
	 * The binary rebuilds the controller with the new model and adopts existing history.
	 */
	async setModel(modelId: string): Promise<void> {
		this.ensureHandshake();
		this.ensureSession();

		await this.request<Record<string, never>>("session/set_config_option", {
			sessionId: this._sessionId,
			configId: "model",
			value: modelId,
		});
	}

	/**
	 * Register a handler for a permission response round-trip.
	 * @deprecated This notification-format method is vestigial.
	 * Permission responses are handled via JSON-RPC response in `handleAgentRequest()`.
	 */
	respondToPermission(
		sessionId: string,
		toolCallId: string,
		outcome: string,
		optionId?: string,
	): void {
		this.sendNotification("session/permission_response", {
			sessionId,
			toolCallId,
			outcome: { outcome, optionId },
		});
	}

	// -----------------------------------------------------------------------
	// Binary lifecycle
	// -----------------------------------------------------------------------

	/**
	 * Is the binary process running and handshake complete?
	 */
	get isConnected(): boolean {
		return (
			this._handshakeComplete &&
			this.process !== null &&
			this.process.exitCode === null
		);
	}

	/**
	 * Current session ID, if any.
	 */
	get sessionId(): string | null {
		return this._sessionId;
	}

	/**
	 * Shut down the binary and release all resources.
	 */
	async shutdown(): Promise<void> {
		// Reject all pending requests
		for (const [, resolver] of this.pending) {
			clearTimeout(resolver.timeout);
			resolver.reject(new AcpError("Client shutting down"));
		}
		this.pending.clear();

		this.streamListeners.clear();
		this._handshakeComplete = false;
		const closingSessionId = this._sessionId;
		this._sessionId = null;

		if (this.readline) {
			this.readline.close();
			this.readline = null;
		}

		if (this.process && this.process.exitCode === null) {
			// Graceful shutdown
			try {
				if (closingSessionId) {
					this.sendNotification("session/close", {
						sessionId: closingSessionId,
					} satisfies AcpSessionCloseParams);
				}
			} catch {
				// ignore
			}

			this.process.kill("SIGTERM");

			// Wait up to 3s for graceful exit, then force kill
			await new Promise<void>((resolve) => {
				const timeout = setTimeout(() => {
					if (this.process && this.process.exitCode === null) {
						this.process.kill("SIGKILL");
					}
					resolve();
				}, 3000);

				if (this.process) {
					this.process.on("exit", () => {
						clearTimeout(timeout);
						resolve();
					});
				}
			});
		}

		this.process = null;
	}

	/**
	 * Register a listener for streamed session/update events.
	 * Returns an unsubscribe function.
	 */
	onStreamEvent(
		listener: (event: AcpSessionUpdateVariant) => void,
	): () => void {
		this.streamListeners.add(listener);
		return () => {
			this.streamListeners.delete(listener);
		};
	}

	/**
	 * Set handlers for agent-to-client requests (permission, fs, terminal).
	 */
	setRequestHandlers(handlers: AcpRequestHandlers): void {
		this.requestHandlers = { ...handlers };
	}

	// -----------------------------------------------------------------------
	// Private helpers
	// -----------------------------------------------------------------------

	private ensureHandshake(): void {
		if (!this._handshakeComplete) {
			throw new AcpError(
				"ACP client not initialized. Call initialize() first.",
			);
		}
	}

	private ensureSession(): void {
		if (!this._sessionId) {
			throw new AcpError(
				"No active session. Call createSession() or loadSession() first.",
			);
		}
	}

	/**
	 * Spawn the Reasonix binary with the `serve` subcommand.
	 */
	private async spawnBinary(): Promise<void> {
		const binaryPath = this.binaryPath;
		if (!binaryPath || !fs.existsSync(binaryPath)) {
			throw new AcpBinaryNotFoundError(binaryPath ?? "(not resolved)");
		}

		return new Promise<void>((resolve, reject) => {
			const timeout = setTimeout(() => {
				if (this.process && this.process.exitCode === null) {
					this.process.kill("SIGTERM");
				}
				reject(new AcpTimeoutError("spawn", this.options.spawnTimeoutMs));
			}, this.options.spawnTimeoutMs);

			try {
				// On Windows, .cmd/.bat files need shell:true to run via cmd.exe
				const needsShell =
					process.platform === "win32" &&
					(binaryPath.endsWith(".cmd") || binaryPath.endsWith(".bat"));

				// On Windows, .mjs/.js files must be spawned via node (not directly)
				const isScript =
					process.platform === "win32" &&
					(binaryPath.endsWith(".mjs") ||
						binaryPath.endsWith(".js") ||
						binaryPath.endsWith(".cjs"));

				const args = [REASONIX_SERVE_COMMAND];
				if (this.options.model) {
					args.push("--model", this.options.model);
				}

				const spawnCmd = isScript ? process.execPath : binaryPath;
				const spawnArgs = isScript ? [binaryPath, ...args] : args;

				this.process = spawn(spawnCmd, spawnArgs, {
					stdio: ["pipe", "pipe", "pipe"],
					shell: needsShell || undefined,
					env: {
						...process.env,
						// Only needed when spawning Node.js scripts inside Electron
						...(isScript ? { ELECTRON_RUN_AS_NODE: "1" } : {}),
						// Pass API key if configured
						...(this.options.apiKey
							? { DEEPSEEK_API_KEY: this.options.apiKey }
							: {}),
					},
				});

				const onError = (err: Error) => {
					clearTimeout(timeout);
					reject(new AcpSpawnError(err, binaryPath));
				};

				this.process.on("error", onError);
				this.process.on("exit", (code, signal) => {
					if (!this._handshakeComplete) {
						clearTimeout(timeout);
						reject(
							new AcpError(
								`Binary exited before handshake (code=${code}, signal=${signal})`,
							),
						);
					}
				});

				// Set up readline for NDJSON parsing
				if (this.process.stdout) {
					this.readline = createInterface({
						input: this.process.stdout,
						crlfDelay: Infinity,
					});

					this.readline.on("line", (line: string) => {
						this.handleLine(line);
					});

					this.readline.on("close", () => {
						// stdout closed — this is expected when binary exits normally
					});
				}

				// Log stderr for debugging
				if (this.process.stderr) {
					this.process.stderr.on("data", (data: Buffer) => {
						// In dev mode, stderr may contain Go runtime info; don't discard
						const text = data.toString().trim();
						if (text) {
							// Forward to console in dev; in production, could be suppressed
							if (process.env.NODE_ENV === "development") {
								console.debug("[reasonix stderr]", text);
							}
						}
					});
				}

				// Resolve once the process is up
				// We don't wait for specific output here — handshake will verify
				this.process.on("spawn", () => {
					clearTimeout(timeout);
					resolve();
				});
			} catch (err) {
				clearTimeout(timeout);
				reject(new AcpSpawnError(err));
			}
		});
	}

	/**
	 * Handle one NDJSON line from the binary's stdout.
	 */
	private handleLine(line: string): void {
		if (!line.trim()) return;

		let parsed: unknown;
		try {
			parsed = JSON.parse(line);
		} catch {
			console.debug("[acpClient] Malformed JSON line:", line.substring(0, 200));
			return;
		}

		const msg = parsed as Record<string, unknown>;

		if (!msg || typeof msg !== "object") {
			console.debug("[acpClient] Parsed JSON is not an object:", typeof parsed);
			return;
		}

		const hasId = "id" in msg;
		const hasMethod = "method" in msg && typeof msg.method === "string";

		if (hasMethod) {
			// ── JSON-RPC Notification (no id): session/update events ──
			if (!hasId) {
				if (msg.method === "session/update") {
					const params = msg.params as Record<string, unknown> | undefined;
					const update = params?.update;
					if (
						update &&
						typeof update === "object" &&
						isSessionUpdateNotification(update)
					) {
						this.emitStreamEvent(update);
					} else {
						console.debug(
							"[acpClient] Malformed session/update notification — missing or invalid update field:",
							JSON.stringify(params).substring(0, 200),
						);
					}
				} else {
					console.debug("[acpClient] Unknown notification method:", msg.method);
				}
				return;
			}

			// ── JSON-RPC Request from agent (has method + id): permission, fs, terminal ──
			if (isAgentRequest(msg)) {
				this.handleAgentRequest(msg);
				return;
			}

			console.debug("[acpClient] Unknown request method:", msg.method);
			return;
		}

		// ── JSON-RPC Response to our request (has id, no method) ──
		if (hasId) {
			const response = msg as unknown as JsonRpcResponse;
			const resolver = this.pending.get(response.id);
			if (resolver) {
				clearTimeout(resolver.timeout);
				this.pending.delete(response.id);
				if (response.error) {
					resolver.reject(
						new AcpError(
							response.error.message,
							response.error.code,
							response.error.data,
						),
					);
				} else {
					resolver.resolve(response.result);
				}
			} else {
				console.debug(
					"[acpClient] Orphaned response — no pending request for id:",
					response.id,
				);
			}
			return;
		}

		// Unknown message — silently ignore
		console.debug(
			"[acpClient] Unknown message format:",
			JSON.stringify(msg).substring(0, 200),
		);
	}

	/**
	 * Send a JSON-RPC request and wait for the response.
	 */
	private request<T>(method: string, params: unknown, timeoutMs = this.options.requestTimeoutMs): Promise<T> {
		return new Promise<T>((resolve, reject) => {
			const id = this.nextId++;
			const request: JsonRpcRequest = {
				jsonrpc: JSON_RPC,
				id,
				method,
				params,
			};

			const timeout = setTimeout(() => {
				this.pending.delete(id);
				reject(new AcpTimeoutError(method, timeoutMs));
			}, timeoutMs);

			this.pending.set(id, {
				resolve: resolve as (v: unknown) => void,
				reject,
				timeout,
			});

			this.writeLine(request);
		});
	}

	/**
	 * Send a one-way notification (no response expected).
	 */
	private sendNotification(method: string, params: unknown): void {
		const notification = {
			jsonrpc: "2.0",
			method,
			params,
		};

		this.writeLine(notification);
	}

	/**
	 * Write one JSON line to the binary's stdin.
	 */
	private writeLine(obj: unknown): void {
		if (!this.process || !this.process.stdin) {
			throw new AcpError("Binary not running");
		}

		const json = JSON.stringify(obj);
		this.process.stdin.write(json + "\n");
	}

	/**
	 * Emit a session/update event to all registered listeners.
	 */
	private emitStreamEvent(event: AcpSessionUpdateVariant): void {
		const listeners = [...this.streamListeners];
		for (const listener of listeners) {
			try {
				listener(event);
			} catch {
				// Listener threw — remove it to avoid cascading failures
				this.streamListeners.delete(listener);
			}
		}
	}

	/**
	 * Handle an agent-to-client request by dispatching to the registered handler.
	 */
	private handleAgentRequest(request: AcpAgentRequest): void {
		switch (request.method) {
			case "session/request_permission": {
				const handler = this.requestHandlers.onPermissionRequest;
				if (handler) {
					handler(request.params as AcpPermissionRequestParams)
						.then((result) => {
							this.writeLine({
								jsonrpc: JSON_RPC,
								id: (request as unknown as JsonRpcRequest).id,
								result,
							});
						})
						.catch((err) => {
							this.writeLine({
								jsonrpc: JSON_RPC,
								id: (request as unknown as JsonRpcRequest).id,
								error: {
									code: -32603,
									message: err.message ?? "Permission handler error",
								},
							});
						});
				} else {
					this.writeLine({
						jsonrpc: JSON_RPC,
						id: (request as unknown as JsonRpcRequest).id,
						error: {
							code: -32601,
							message: "Permission handling not supported",
						},
					});
				}
				break;
			}
			case "fs/read_text_file": {
				const handler = this.requestHandlers.onFsReadTextFile;
				if (handler) {
					handler(request.params as AcpFsReadTextFileParams)
						.then((result) => {
							this.writeLine({
								jsonrpc: JSON_RPC,
								id: (request as unknown as JsonRpcRequest).id,
								result,
							});
						})
						.catch((err) => {
							this.writeLine({
								jsonrpc: JSON_RPC,
								id: (request as unknown as JsonRpcRequest).id,
								error: {
									code: -32603,
									message: err.message ?? "FS read error",
								},
							});
						});
				} else {
					this.writeLine({
						jsonrpc: JSON_RPC,
						id: (request as unknown as JsonRpcRequest).id,
						error: { code: -32601, message: "FS read not supported" },
					});
				}
				break;
			}
			case "fs/write_text_file": {
				const handler = this.requestHandlers.onFsWriteTextFile;
				if (handler) {
					handler(request.params as AcpFsWriteTextFileParams)
						.then(() => {
							this.writeLine({
								jsonrpc: JSON_RPC,
								id: (request as unknown as JsonRpcRequest).id,
								result: {},
							});
						})
						.catch((err) => {
							this.writeLine({
								jsonrpc: JSON_RPC,
								id: (request as unknown as JsonRpcRequest).id,
								error: {
									code: -32603,
									message: err.message ?? "FS write error",
								},
							});
						});
				} else {
					this.writeLine({
						jsonrpc: JSON_RPC,
						id: (request as unknown as JsonRpcRequest).id,
						error: { code: -32601, message: "FS write not supported" },
					});
				}
				break;
			}
			case "terminal/create": {
				const handler = this.requestHandlers.onTerminalCreate;
				if (handler) {
					handler(request.params as AcpTerminalCreateParams)
						.then((result) => {
							this.writeLine({
								jsonrpc: JSON_RPC,
								id: (request as unknown as JsonRpcRequest).id,
								result,
							});
						})
						.catch((err) => {
							this.writeLine({
								jsonrpc: JSON_RPC,
								id: (request as unknown as JsonRpcRequest).id,
								error: {
									code: -32603,
									message: err.message ?? "Terminal create error",
								},
							});
						});
				} else {
					this.writeLine({
						jsonrpc: JSON_RPC,
						id: (request as unknown as JsonRpcRequest).id,
						error: { code: -32601, message: "Terminal not supported" },
					});
				}
				break;
			}
			default:
				// Unknown method — return method not found
				this.writeLine({
					jsonrpc: JSON_RPC,
					id: (request as unknown as JsonRpcRequest).id,
					error: {
						code: -32601,
						message: `Method not supported: ${(request as unknown as { method: string }).method}`,
					},
				});
		}
	}
}
