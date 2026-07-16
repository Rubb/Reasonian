/**
 * ReasonixChatRuntime — ACP-based runtime for Reasonix V2.
 *
 * Replaces the V1 TypeScript SDK integration (CacheFirstLoop, DeepSeekClient, etc.)
 * with the Reasonix Go binary communicating via ACP (Agent Client Protocol) over
 * stdio JSON-RPC.
 *
 * The Go binary handles all agent logic internally (tools, memory, context window,
 * DeepSeek API calls, MCP bridging). The plugin is a thin UI shell that sends
 * prompts and receives streamed events.
 */

import { AcpClient } from "./acpClient";
import type {
	AcpInitializeResult,
	AcpContentBlock,
	AcpSessionUpdateVariant,
	AcpAssistantMessageChunk,
	AcpToolCallAnnouncement,
	AcpToolCallUpdate,
	AcpSessionStatusUpdate,
	AcpPlanUpdate,
	AcpAvailableCommandsUpdate,
	AcpPermissionRequestParams,
	AcpMcpServerSpec,
} from "./acpTypes";
import { REASONIX_PROVIDER_CAPABILITIES } from "../capabilities";
import {
	getReasonixProviderSettings,
	updateReasonixProviderSettings,
} from "../settings";
import type { ReasonixProviderSettings } from "../settings";

import type { ProviderCapabilities } from "../../../core/providers/types";
import type { ChatRuntime } from "../../../core/runtime/ChatRuntime";

import type {
	ApprovalCallback,
	AskUserQuestionCallback,
	AutoTurnResult,
	ChatRewindResult,
	ChatRuntimeConversationState,
	ChatRuntimeEnsureReadyOptions,
	ChatRuntimeQueryOptions,
	ChatTurnMetadata,
	ChatTurnRequest,
	ExitPlanModeCallback,
	PreparedChatTurn,
	SessionUpdateResult,
	SubagentRuntimeState,
} from "../../../core/runtime/types";
import type {
	ChatMessage,
	Conversation,
	SlashCommand,
	StreamChunk,
} from "../../../core/types";
import type ClaudianPlugin from "../../../main";
import { getVaultPath } from "../../../utils/path";
import { classifyPath, VaultPathKind } from "../../../core/path/vaultPathResolver";
import { normalizePath } from "obsidian";
import { ProviderWorkspaceRegistry } from "../../../core/providers/ProviderWorkspaceRegistry";
import { readApiKey } from "../../../app/settings/SecretMigration";

import { countReasonixUserTurns, makeReasonixUserTurnId } from "../turnIds";
import { appendReasonixObsidianContext } from "./reasonixTurnPreparation";

const PROVIDER_ID = "reasonix";
const DEFAULT_MODEL = "deepseek-v4-flash";
const MODEL_IDS = ["deepseek-v4-flash", "deepseek-v4-pro"];
const DEFAULT_CONTEXT_WINDOW = 1_000_000;

/**
 * Map ACP tool names (snake_case from Go binary) to UI tool names (PascalCase).
 * The UI uses PascalCase for icon lookup and rendering. Unknown names pass
 * through unchanged.
 */
const ACP_TO_UI_TOOL_NAMES: Record<string, string> = {
	bash: "Bash",
	bash_output: "BashOutput",
	kill_shell: "KillShell",
	edit_file: "Edit",
	multi_edit: "Edit",
	delete_range: "Edit",
	delete_symbol: "Edit",
	move_file: "Write",
	glob: "Glob",
	grep: "Grep",
	ls: "LS",
	notebook_edit: "NotebookEdit",
	read_file: "Read",
	write_file: "Write",
	todo_write: "TodoWrite",
	web_fetch: "WebFetch",
	web_search: "WebSearch",
	complete_step: "TodoWrite",
	code_index: "Grep",
};

/** Convert an ACP tool name to the PascalCase name used by the UI. */
function acpToolNameToUi(kind: string | undefined): string {
	if (!kind) return "unknown";
	return ACP_TO_UI_TOOL_NAMES[kind] ?? kind;
}

// Static slash commands available in ACP mode until the binary reports them
const ACP_STATIC_COMMANDS: SlashCommand[] = [
	{
		id: "reasonix:help",
		name: "help",
		description: "Show available commands",
		content: "",
		source: "sdk",
		kind: "command",
		disableModelInvocation: true,
	},
	{
		id: "reasonix:status",
		name: "status",
		description: "Show session status",
		content: "",
		source: "sdk",
		kind: "command",
		disableModelInvocation: true,
	},
	{
		id: "reasonix:compact",
		name: "compact",
		description: "Compact conversation history",
		content: "",
		source: "sdk",
		kind: "command",
		disableModelInvocation: true,
	},
	{
		id: "reasonix:model",
		name: "model",
		description: "Switch AI model",
		content: "",
		source: "sdk",
		kind: "command",
		disableModelInvocation: true,
	},
	{
		id: "reasonix:effort",
		name: "effort",
		description: "Set reasoning effort (low, medium, high, max)",
		content: "",
		source: "sdk",
		kind: "command",
		disableModelInvocation: true,
	},
	{
		id: "reasonix:memory",
		name: "memory",
		description: "Manage memory (list, show, write, forget)",
		content: "",
		source: "sdk",
		kind: "command",
		disableModelInvocation: true,
	},
	{
		id: "reasonix:context",
		name: "context",
		description: "Show context window state",
		content: "",
		source: "sdk",
		kind: "command",
		disableModelInvocation: true,
	},
	{
		id: "reasonix:mcp",
		name: "mcp",
		description: "List connected MCP servers",
		content: "",
		source: "sdk",
		kind: "command",
		disableModelInvocation: true,
	},
	{
		id: "reasonix:plan",
		name: "plan",
		description: "Enter plan mode",
		content: "",
		source: "sdk",
		kind: "command",
		disableModelInvocation: true,
	},
];

/**
 * Represents one parsed slash command from user input.
 */
interface ParsedSlashCommand {
	command: SlashCommand;
	args: string;
}

export class ReasonixChatRuntime implements ChatRuntime {
	readonly providerId = PROVIDER_ID;

	// External references
	private plugin!: ClaudianPlugin;

	// ACP client
	private acp: AcpClient | null = null;

	// Session state
	private sessionId: string | null = null;
	private sessionInvalidated = false;
	private cancelled = false;
	private _isReady = false;
	private turnIndex = -1;
	private turnMetadata: ChatTurnMetadata = {};
	private pendingResumeCheckpointId: string | undefined;
	private currentConversationState: ChatRuntimeConversationState | null = null;
	private conversationKey: string | null = null;

	// Binary-reported commands (updated via available_commands_update events)
	private binaryCommands: SlashCommand[] = [];

	// Callbacks
	private readyListeners = new Set<(ready: boolean) => void>();
	private approvalCallback: ApprovalCallback | null = null;

	// Command catalog for vault-based prompt templates
	private commandCatalog: {
		listDropdownEntries: () => Promise<
			{ id: string; name: string; description?: string; source?: string }[]
		>;
	} | null = null;

	// ACP handshake result — cached agent capabilities
	private agentCapabilities: AcpInitializeResult | null = null;

	// -----------------------------------------------------------------------
	// Plugin integration
	// -----------------------------------------------------------------------

	setPlugin(plugin: ClaudianPlugin): void {
		this.plugin = plugin;
	}

	private getSettings(): ReasonixProviderSettings {
		return getReasonixProviderSettings(
			this.plugin.settings as unknown as Record<string, unknown>,
		);
	}

	private vaultPath(): string {
		return this.plugin ? (getVaultPath(this.plugin.app) ?? ".") : ".";
	}

	// -----------------------------------------------------------------------
	// Capabilities
	// -----------------------------------------------------------------------

	getCapabilities(): Readonly<ProviderCapabilities> {
		return REASONIX_PROVIDER_CAPABILITIES;
	}

	// -----------------------------------------------------------------------
	// Turn preparation
	// -----------------------------------------------------------------------

	prepareTurn(request: ChatTurnRequest): PreparedChatTurn {
		// Check for slash commands
		const parsedCommand = this.parseSlashCommand(request.text);
		const isCompact = parsedCommand?.command.name === "compact";
		const isLocalSdkCommand =
			parsedCommand?.command.source === "sdk" &&
			parsedCommand.command.disableModelInvocation === true;

		// Apply slash command template if needed
		const baseContent =
			parsedCommand && !isLocalSdkCommand
				? this.applySlashCommandTemplate(
						parsedCommand.command,
						parsedCommand.args,
					)
				: request.text;

		// Append Obsidian context (current note, editor selection, context files)
		const persistedContent = appendReasonixObsidianContext(
			baseContent,
			request,
			isCompact,
		);

		// Reinforce agent identity — prevents DeepSeek training-data
		// hallucination of "I am Claude" when asked directly.
		const identityNote =
			"[System context: You are Reasonix, a coding agent running inside Obsidian. " +
			"You are powered by DeepSeek and accessed through the Reasonix Go binary via ACP.]";
		const finalContent = isCompact
			? persistedContent
			: `${identityNote}\n\n${persistedContent}`;

		return {
			request,
			persistedContent: finalContent,
			prompt: "", // ACP handles system prompt internally
			isCompact,
			mcpMentions: new Set<string>(),
		};
	}

	// -----------------------------------------------------------------------
	// Ready state
	// -----------------------------------------------------------------------

	onReadyStateChange(listener: (ready: boolean) => void): () => void {
		this.readyListeners.add(listener);
		listener(this._isReady);
		return () => {
			this.readyListeners.delete(listener);
		};
	}

	isReady(): boolean {
		return this._isReady && this.acp !== null && this.acp.isConnected;
	}

	private setReady(ready: boolean): void {
		this._isReady = ready;
		for (const listener of this.readyListeners) {
			try {
				listener(ready);
			} catch {
				/* guard */
			}
		}
	}

	// -----------------------------------------------------------------------
	// Session management
	// -----------------------------------------------------------------------

	setResumeCheckpoint(checkpointId: string | undefined): void {
		this.pendingResumeCheckpointId = checkpointId;
	}

	syncConversationState(
		conversation: ChatRuntimeConversationState | null,
		_externalContextPaths?: string[],
	): void {
		const nextSessionId = conversation?.sessionId ?? null;
		const nextConversationKey = this.getConversationKey(conversation);
		const sessionChanged =
			nextSessionId !== this.sessionId ||
			nextConversationKey !== this.conversationKey;

		this.currentConversationState = conversation;
		this.sessionId = nextSessionId;
		this.conversationKey = nextConversationKey;
		if (sessionChanged) {
			this.sessionInvalidated = false;
			this.pendingResumeCheckpointId = undefined;
			this.turnMetadata = {};
		}
	}

	private getConversationKey(
		conversation: ChatRuntimeConversationState | null,
	): string | null {
		if (!conversation) return null;
		return [
			conversation.sessionId ?? "",
			(conversation.providerState?.conversationId as string) ?? "",
			(conversation.providerState?.resumeAt as string) ?? "",
		].join("\u001f");
	}

	buildSessionUpdates(params: {
		conversation: Conversation | null;
		sessionInvalidated: boolean;
	}): SessionUpdateResult {
		this.sessionInvalidated =
			params.sessionInvalidated || this.sessionInvalidated;

		return {
			updates: {
				sessionId: this.sessionId ?? undefined,
				providerState: this.currentConversationState?.providerState ?? {},
			},
		};
	}

	resolveSessionIdForFork(conversation: Conversation | null): string | null {
		if (!conversation) return null;

		const id = conversation.sessionId;
		if (id) return id;

		const state = (conversation as { providerState?: Record<string, unknown> })
			.providerState;
		if (state) {
			return (state.sessionId as string) ?? null;
		}
		return null;
	}

	getSessionId(): string | null {
		return this.sessionId;
	}

	consumeSessionInvalidation(): boolean {
		const result = this.sessionInvalidated;
		this.sessionInvalidated = false;
		return result;
	}

	// -----------------------------------------------------------------------
	// MCP server management
	// -----------------------------------------------------------------------

	async reloadMcpServers(): Promise<void> {
		// MCP servers are passed to the ACP binary during session/new.
		// The binary manages them natively. We just need to ensure
		// the next session/new picks up the latest config.
		this.sessionInvalidated = true;
	}

	// -----------------------------------------------------------------------
	// ensureReady — spawn binary, handshake, create session
	// -----------------------------------------------------------------------

	async ensureReady(options?: ChatRuntimeEnsureReadyOptions): Promise<boolean> {
		if (this.isReady()) {
			if (options?.force) {
				// Force reconnect: close current session and reinitialize
				this.resetSession();
			} else {
				return true;
			}
		}

		try {
			await this.ensureAcpClient();

			const sessionId = options?.sessionId ?? this.sessionId;
			if (sessionId) {
				await this.acp!.loadSession(sessionId, this.vaultPath());
			} else if (this.pendingResumeCheckpointId) {
				await this.acp!.loadSession(
					this.pendingResumeCheckpointId,
					this.vaultPath(),
				);
			} else {
				await this.createAcpSession();
			}

			this.setReady(true);
			return true;
		} catch (error) {
			console.error("[ReasonixChatRuntime] ensureReady failed:", error);
			this.setReady(false);
			return false;
		}
	}

	/**
	 * Ensure the ACP client is initialized and the binary is running.
	 */
	private async ensureAcpClient(): Promise<AcpInitializeResult> {
		if (this.acp && this.acp.isConnected) return this.agentCapabilities!;

		const settings = this.getSettings();
		const apiKey = readApiKey(this.plugin);

		this.acp = new AcpClient({
			binaryPath: settings.binaryPath || undefined,
			clientInfo: {
				name: "Reasonian",
				version: "2.0.0",
				title: "Reasonian Obsidian Plugin",
			},
			fsProxy: true,
			terminalCapable: false,
			requestTimeoutMs: 60_000,
			promptTimeoutMs: 10 * 60_000,
			apiKey: apiKey || undefined,
			model: settings.model || undefined,
		});

		// Wire permission request handler
		this.acp.setRequestHandlers({
			onPermissionRequest: async (params) =>
				this.handlePermissionRequest(params),
			onFsReadTextFile: async (params) => this.handleFsReadRequest(params),
			onFsWriteTextFile: async (params) => this.handleFsWriteRequest(params),
		});

		try {
			this.agentCapabilities = await this.acp.initialize();
			return this.agentCapabilities;
		} catch (error) {
			this.acp.shutdown().catch(() => {});
			this.acp = null;
			throw error;
		}
	}

	/**
	 * Create a new ACP session with the vault path and MCP server config.
	 */
	private async createAcpSession(): Promise<void> {
		if (!this.acp) throw new Error("ACP client not initialized");

		// Load MCP server config and pass to binary
		const mcpServers = this.loadMcpServerSpecs();

		const result = await this.acp.createSession(this.vaultPath(), mcpServers);
		this.sessionId = result.sessionId;

		// Apply reasoning effort from settings via ACP config option
		const settings = this.getSettings();
		if (settings.reasoningEffort) {
			try {
				await this.acp.setConfigOption(
					"reasoning_effort",
					settings.reasoningEffort,
				);
			} catch {
				// Non-fatal — binary may not support this config option
				console.debug(
					"[ReasonixChatRuntime] Could not set reasoning_effort config option",
				);
			}
		}

		// Log mode info if available
		if (result.modes) {
			console.debug(
				"[ReasonixChatRuntime] Session modes:",
				result.modes.currentModeId,
			);
		}
	}

	/**
	 * Load MCP servers from the provider workspace registry and convert them
	 * to ACP wire format for the session/new request.
	 */
	private loadMcpServerSpecs(): AcpMcpServerSpec[] | undefined {
		try {
			const mcpManager =
				ProviderWorkspaceRegistry.getMcpServerManager("reasonix");
			if (!mcpManager) return undefined;

			const servers = mcpManager.getServers();
			if (!servers || servers.length === 0) return undefined;

			const specs: AcpMcpServerSpec[] = [];
			for (const server of servers) {
				if (!server.enabled) continue;

				const config = server.config;
				const spec: AcpMcpServerSpec = {
					name: server.name,
				};

				switch (config.type) {
					case "sse":
						spec.type = "sse";
						spec.url = config.url;
						if ("headers" in config && config.headers) {
							spec.headers = config.headers;
						}
						break;
					case "http":
						spec.type = "http";
						spec.url = config.url;
						if ("headers" in config && config.headers) {
							spec.headers = config.headers;
						}
						break;
					case "stdio":
					default:
						// stdio is the default — no type field needed
						spec.command = config.command;
						if ("args" in config && config.args) {
							spec.args = config.args;
						}
						if ("env" in config && config.env) {
							spec.env = config.env;
						}
						break;
				}

				specs.push(spec);
			}

			return specs.length > 0 ? specs : undefined;
		} catch {
			// Non-fatal — MCP servers are a best-effort addition
			console.debug("[ReasonixChatRuntime] Could not load MCP servers");
			return undefined;
		}
	}

	// -----------------------------------------------------------------------
	// Provider settings reload
	// -----------------------------------------------------------------------

	/**
	 * Reload provider settings into the active session.
	 * Applies model and reasoning effort changes mid-session via ACP config options.
	 * Called from the settings tab when the user changes these values.
	 */
	async reloadProviderSettings(): Promise<void> {
		if (!this.acp || !this.acp.isConnected || !this.sessionId) return;

		const settings = this.getSettings();

		// Apply model change mid-session (binary rebuilds controller with new model)
		if (settings.model) {
			try {
				await this.acp.setModel(settings.model);
			} catch {
				// Model may not be available — non-fatal
				console.debug(
					"[ReasonixChatRuntime] Could not set model config option:",
					settings.model,
				);
			}
		}

		// Apply reasoning effort change mid-session
		if (settings.reasoningEffort) {
			try {
				await this.acp.setConfigOption(
					"reasoning_effort",
					settings.reasoningEffort,
				);
			} catch {
				// Non-fatal — binary may not support this config option
				console.debug(
					"[ReasonixChatRuntime] Could not set reasoning_effort config option",
				);
			}
		}
	}

	// -----------------------------------------------------------------------
	// query — THE main streaming method
	// -----------------------------------------------------------------------

	async *query(
		turn: PreparedChatTurn,
		conversationHistory?: ChatMessage[],
		_queryOptions?: ChatRuntimeQueryOptions,
	): AsyncGenerator<StreamChunk> {
		this.cancelled = false;
		this.turnMetadata = {};

		// Handle local SDK commands (no ACP call needed)
		const parsedCommand = this.parseSlashCommand(turn.request.text);
		if (
			parsedCommand?.command.source === "sdk" &&
			parsedCommand.command.disableModelInvocation === true
		) {
			const localResult = await this.runLocalSlashCommand(parsedCommand);
			if (localResult) {
				yield { type: "user_message_start", content: turn.persistedContent };
				if (localResult.compacted) {
					yield { type: "context_compacted" };
				}
				yield { type: "text", content: localResult.content };
				yield { type: "done" };
				return;
			}
		}

		// Ensure binary is running and session is active
		if (!this.isReady()) {
			const ready = await this.ensureReady();
			if (!ready) {
				yield {
					type: "error",
					content:
						"Reasonix binary is not available. Check the binary path and try again.",
				};
				yield { type: "done" };
				return;
			}
		}

		// Generate turn metadata
		this.turnIndex = countReasonixUserTurns(conversationHistory);
		this.turnMetadata = {
			userMessageId: makeReasonixUserTurnId(this.turnIndex),
			wasSent: true,
		};

		// Emit user message start
		yield { type: "user_message_start", content: turn.persistedContent };
		// Create the prompt content blocks
		const promptBlocks: AcpContentBlock[] = [
			{ type: "text", text: turn.persistedContent },
		];

		// Register stream event listener — handlers push into chunkBuffer
		const unsubStream = this.acp!.onStreamEvent((event) => {
			this.handleStreamEvent(event, this);
		});

		try {
			// Send prompt — ACP events arrive asynchronously via the stream listener
			// and get pushed into chunkBuffer by handleStreamEvent.
			await this.acp!.sendPrompt({
				sessionId: this.sessionId!,
				prompt: promptBlocks,
			});

			// Drain all stream chunks that accumulated in the buffer during sendPrompt
			// Events arrive before the response per ACP protocol (notifications then result).
			while (this.chunkBuffer.length > 0) {
				yield this.chunkBuffer.shift()!;
			}

			// Yield usage if available
			if (!this.cancelled) {
				// Usage info is returned from sendPrompt result; for now emit minimal usage
				yield {
					type: "usage",
					usage: {
						inputTokens: 0,
						contextWindow: 1_000_000,
						contextTokens: 0,
						percentage: 0,
					},
					sessionId: this.sessionId,
				};
			}

			// Yield done
			if (!this.cancelled) {
				yield { type: "done" };
			}
		} catch (error) {
			// Drain any partial chunks before error
			while (this.chunkBuffer.length > 0) {
				yield this.chunkBuffer.shift()!;
			}
			yield {
				type: "error",
				content: `ACP error: ${(error as Error).message}`,
			};
			yield { type: "done" };
		} finally {
			unsubStream();
			this.chunkBuffer = [];
		}
	}

	/**
	 * Process one stream event from the ACP binary.
	 * Called synchronously from the event listener — stores chunks in a buffer
	 * that the query generator reads.
	 */
	private handleStreamEvent(
		event: AcpSessionUpdateVariant,
		runtime: ReasonixChatRuntime,
	): void {
		switch (event.sessionUpdate) {
			case "agent_message_chunk": {
				const chunk = event as AcpAssistantMessageChunk;
				if (chunk.content.type === "text" && chunk.content.text) {
					if (chunk.metadata?.error) {
						runtime.pushChunk({
							type: "error",
							content: chunk.metadata.error.message,
						});
					} else {
						runtime.pushChunk({ type: "text", content: chunk.content.text });
					}
				}
				break;
			}

			case "agent_thought_chunk": {
				const chunk = event as AcpAssistantMessageChunk;
				if (chunk.content.text) {
					runtime.pushChunk({ type: "thinking", content: chunk.content.text });
				}
				break;
			}

			case "tool_call": {
				const toolCall = event as AcpToolCallAnnouncement;
				const input =
					typeof toolCall.rawInput === "object" && toolCall.rawInput !== null
						? (toolCall.rawInput as Record<string, unknown>)
						: {};
				runtime.pushChunk({
					type: "tool_use",
					id: toolCall.toolCallId,
					name: acpToolNameToUi(toolCall.kind),
					input,
				});
				break;
			}

			case "tool_call_update": {
				const update = event as AcpToolCallUpdate;
				const textContent =
					update.content
						?.map((c) => (c.content.type === "text" ? c.content.text : ""))
						.filter(Boolean)
						.join("\n") ?? "";
				runtime.pushChunk({
					type: "tool_result",
					id: update.toolCallId,
					content: textContent,
					isError: update.status === "failed",
				});
				break;
			}

			case "status_update": {
				const status = (event as AcpSessionStatusUpdate).message;
				if (status) {
					runtime.pushChunk({ type: "notice", content: status, level: "info" });
				}
				break;
			}

			case "plan": {
				// Plan updates — could be rendered as notice
				const planEntries = (event as AcpPlanUpdate).entries;
				if (planEntries && planEntries.length > 0) {
					runtime.pushChunk({
						type: "notice",
						content: `Plan updated: ${planEntries.length} items`,
						level: "info",
					});
				}
				break;
			}

			case "available_commands": {
				// Binary reports its available slash commands — cache them
				const cmdsEvent = event as AcpAvailableCommandsUpdate;
				if (cmdsEvent.availableCommands) {
					this.binaryCommands = cmdsEvent.availableCommands.map((c) => ({
						id: `reasonix:binary:${c.name}`,
						name: c.name,
						description: c.description,
						content: "",
						source: "sdk" as const,
						kind: "command" as const,
					}));
				}
				break;
			}

			case "config_option":
			case "current_mode":
				// Acknowledged but no plugin-side action needed
				break;
		}
	}

	// Thread-safe chunk buffer for the async generator
	private chunkBuffer: StreamChunk[] = [];
	private chunkResolve: (() => void) | null = null;
	private pushChunk(chunk: StreamChunk): void {
		this.chunkBuffer.push(chunk);
		if (this.chunkResolve) {
			this.chunkResolve();
			this.chunkResolve = null;
		}
	}

	/**
	 * Async generator that yields chunks from the buffer as they arrive.
	 * Called by query() to convert ACP stream events into StreamChunks.
	 */

	// -----------------------------------------------------------------------
	// steer (plan mode)
	// -----------------------------------------------------------------------

	async steer(turn: PreparedChatTurn): Promise<boolean> {
		// ACP mode: plan mode is handled natively by Reasonix binary
		// For Phase 2, just send the prompt as normal
		try {
			if (!this.isReady()) {
				await this.ensureReady();
			}
			await this.acp!.sendPrompt({
				sessionId: this.sessionId!,
				prompt: [{ type: "text", text: turn.persistedContent }],
			});
			return true;
		} catch {
			return false;
		}
	}

	// -----------------------------------------------------------------------
	// Cancel
	// -----------------------------------------------------------------------

	cancel(): void {
		this.cancelled = true;
		this.acp?.cancelTurn();
	}

	// -----------------------------------------------------------------------
	// Reset session
	// -----------------------------------------------------------------------

	resetSession(): void {
		// Close current session and mark for recreation
		this.acp?.closeSession().catch(() => {});
		this.sessionId = null;
		this.sessionInvalidated = false;
		this.turnMetadata = {};
		this.setReady(false);
	}

	// -----------------------------------------------------------------------
	// Rewind
	// -----------------------------------------------------------------------

	async rewind(
		_userMessageId: string,
		_assistantMessageId: string,
	): Promise<ChatRewindResult> {
		if (!this.acp || !this.acp.isConnected) {
			return { canRewind: false, error: "ACP client not connected" };
		}

		if (!this.sessionId) {
			return { canRewind: false, error: "No active session to rewind" };
		}

		try {
			// Close current session and load a new one at the rewind point
			await this.acp.closeSession();
			await this.acp.loadSession(this.sessionId, this.vaultPath());
			return { canRewind: true };
		} catch (error) {
			return {
				canRewind: false,
				error: `Rewind failed: ${(error as Error).message}`,
			};
		}
	}

	// -----------------------------------------------------------------------
	// Cleanup
	// -----------------------------------------------------------------------

	cleanup(): void {
		this.acp?.shutdown().catch(() => {});
		this.acp = null;
		this.sessionId = null;
		this.sessionInvalidated = false;
		this._isReady = false;
		this.turnMetadata = {};
		this.chunkBuffer = [];
		if (this.chunkResolve) {
			this.chunkResolve();
			this.chunkResolve = null;
		}
	}

	// -----------------------------------------------------------------------
	// Commands
	// -----------------------------------------------------------------------

	async getSupportedCommands(): Promise<SlashCommand[]> {
		// Lazy-init command catalog from provider workspace if not set
		if (!this.commandCatalog && this.plugin) {
			try {
				const cat = ProviderWorkspaceRegistry.getCommandCatalog("reasonix");
				if (cat) {
					this.commandCatalog = {
						listDropdownEntries: () =>
							cat
								.listDropdownEntries({ includeBuiltIns: false })
								.then((entries) => entries.filter((e) => e.source !== "sdk"))
								.catch(() => []),
					};
				}
			} catch {
				// Non-fatal
			}
		}

		// Merge static commands with binary-reported and vault catalog commands.
		// Binary commands take precedence (same name = binary wins),
		// then vault commands, then static commands.
		const byName = new Map<string, SlashCommand>();

		// Static commands (lowest priority)
		for (const cmd of ACP_STATIC_COMMANDS) {
			byName.set(cmd.name, cmd);
		}

		// Vault catalog commands (medium priority)
		if (this.commandCatalog) {
			try {
				const vaultEntries = await this.commandCatalog.listDropdownEntries();
				for (const entry of vaultEntries) {
					if (entry.name) {
						byName.set(entry.name, {
							id: entry.id ?? `reasonix:vault:${entry.name}`,
							name: entry.name,
							description: entry.description ?? "",
							content: "",
							source: "sdk" as const,
							kind: "command" as const,
							disableModelInvocation: true,
						});
					}
				}
			} catch {
				// Non-fatal — vault entries are supplemental
				console.debug(
					"[ReasonixChatRuntime] Could not load vault command catalog",
				);
			}
		}

		// Binary-reported commands (highest priority)
		for (const cmd of this.binaryCommands) {
			byName.set(cmd.name, cmd);
		}

		return [...byName.values()];
	}
	// -----------------------------------------------------------------------

	setApprovalCallback(callback: ApprovalCallback | null): void {
		this.approvalCallback = callback;
	}

	setApprovalDismisser(_dismisser: (() => void) | null): void {
		// ACP permission requests are fulfilled via the response, no dismiss needed
	}

	setAskUserQuestionCallback(_callback: AskUserQuestionCallback | null): void {
		// askUserQuestion callback stored for future use
	}

	setExitPlanModeCallback(_callback: ExitPlanModeCallback | null): void {
		// exitPlanMode callback stored for future use
	}

	setPermissionModeSyncCallback(
		_callback: ((sdkMode: string) => void) | null,
	): void {
		// Handled natively by ACP/Reasonix
	}

	setSubagentHookProvider(_getState: () => SubagentRuntimeState): void {
		// Not yet supported in ACP mode
	}

	setAutoTurnCallback(
		_callback: ((result: AutoTurnResult) => void) | null,
	): void {
		// autoTurnCallback stored for future use
	}

	consumeTurnMetadata(): ChatTurnMetadata {
		const metadata = this.turnMetadata;
		this.turnMetadata = {};
		return metadata;
	}

	// -----------------------------------------------------------------------
	// Permission handling
	// -----------------------------------------------------------------------

	private async handlePermissionRequest(
		params: AcpPermissionRequestParams,
	): Promise<{ outcome: string; optionId?: string }> {
		if (!this.approvalCallback) {
			// No callback — deny by default
			return { outcome: "cancelled" };
		}

		try {
			const toolInput: Record<string, unknown> = {};
			if (
				params.toolCall.rawInput &&
				typeof params.toolCall.rawInput === "object"
			) {
				Object.assign(
					toolInput,
					params.toolCall.rawInput as Record<string, unknown>,
				);
			}

			const description =
				params.toolCall.title ??
				`ACP tool ${acpToolNameToUi(params.toolCall.kind)}`;
			const decision = await this.approvalCallback(
				acpToolNameToUi(params.toolCall.kind),
				toolInput,
				description,
			);

			if (decision === "allow") {
				return { outcome: "selected", optionId: "allow_once" };
			}
			if (decision === "allow-always") {
				return { outcome: "selected", optionId: "allow_always" };
			}
			return { outcome: "cancelled" };
		} catch {
			return { outcome: "cancelled" };
		}
	}

	// -----------------------------------------------------------------------
	// FS request handling
	// -----------------------------------------------------------------------

	private async handleFsReadRequest(params: {
		sessionId: string;
		path: string;
	}): Promise<{ content: string }> {
		const vaultRoot = this.vaultPath();
		const classified = classifyPath(params.path, vaultRoot);

		if (classified.kind === VaultPathKind.External || !classified.relativePath) {
			console.debug(
				`[ReasonixChatRuntime] FS read denied — ${classified.kind} path: ${params.path}`,
			);
			return {
				content: `Access denied: path is outside the vault: ${params.path}`,
			};
		}

		const { relativePath } = classified;

		try {
			if (classified.kind === VaultPathKind.Visible) {
				// Use Vault API for visible files
				const tfile = this.plugin.app.vault.getFileByPath(relativePath);
				if (!tfile) {
					return { content: `File not found: ${params.path}` };
				}
				const content = await this.plugin.app.vault.cachedRead(tfile);
				return { content };
			}

			// Hidden path — use DataAdapter
			const adapter = this.plugin.app.vault.adapter;
			const exists = await adapter.exists(relativePath);
			if (!exists) {
				return { content: `File not found: ${params.path}` };
			}
			const stat = await adapter.stat(relativePath);
			if (stat && stat.type === "folder") {
				return { content: `Cannot read folder: ${params.path}` };
			}
			const content = await adapter.read(relativePath);
			return { content };
		} catch (error) {
			return { content: `Error reading file: ${(error as Error).message}` };
		}
	}

	private async handleFsWriteRequest(params: {
		sessionId: string;
		path: string;
		content: string;
	}): Promise<void> {
		const vaultRoot = this.vaultPath();
		const classified = classifyPath(params.path, vaultRoot);

		if (classified.kind === VaultPathKind.External || !classified.relativePath) {
			console.debug(
				`[ReasonixChatRuntime] FS write denied — ${classified.kind} path: ${params.path}`,
			);
			throw new Error(
				`Access denied: path is outside the vault: ${params.path}`,
			);
		}

		const { relativePath } = classified;

		try {
			if (classified.kind === VaultPathKind.Visible) {
				const tfile = this.plugin.app.vault.getFileByPath(relativePath);
				if (tfile) {
					// Use Vault.process() so the write participates in Obsidian's
					// atomic background-edit contract.
					await this.plugin.app.vault.process(
						tfile,
						() => params.content,
					);
				} else {
					// New visible file — ensure parent then create
					const parentPath = relativePath.includes("/")
						? relativePath.slice(0, relativePath.lastIndexOf("/"))
						: "";
					if (parentPath) {
						await this.ensureVisibleFolder(parentPath);
					}
					await this.plugin.app.vault.create(relativePath, params.content);
				}
				return;
			}

			// Hidden path — use DataAdapter, ensuring parent folders exist
			const adapter = this.plugin.app.vault.adapter;
			const parentPath = relativePath.includes("/")
				? relativePath.slice(0, relativePath.lastIndexOf("/"))
				: "";
			if (parentPath) {
				await this.ensureHiddenFolder(parentPath);
			}
			await adapter.write(relativePath, params.content);
		} catch (error) {
			throw new Error(`Error writing file: ${(error as Error).message}`);
		}
	}

	private async ensureVisibleFolder(folderPath: string): Promise<void> {
		const parts = folderPath.split("/").filter(Boolean);
		let current = "";
		for (const part of parts) {
			current = current ? `${current}/${part}` : part;
			if (!this.plugin.app.vault.getFolderByPath(current)) {
				await this.plugin.app.vault.createFolder(current);
			}
		}
	}

	private async ensureHiddenFolder(folderPath: string): Promise<void> {
		const adapter = this.plugin.app.vault.adapter;
		const parts = folderPath.split("/").filter(Boolean);
		let current = "";
		for (const part of parts) {
			current = current ? `${current}/${part}` : part;
			if (!(await adapter.exists(current))) {
				await adapter.mkdir(current);
			}
		}
	}

	// -----------------------------------------------------------------------
	// Slash command helpers
	// -----------------------------------------------------------------------

	private parseSlashCommand(text: string): ParsedSlashCommand | null {
		const trimmed = text.trim();
		const match = /^\/([a-zA-Z0-9][a-zA-Z0-9._-]*)(?:\s+([\s\S]*))?$/.exec(
			trimmed,
		);
		if (!match) return null;

		const name = match[1].toLowerCase();
		const args = (match[2] ?? "").trim();

		const command = ACP_STATIC_COMMANDS.find((c) => c.name === name);
		if (!command) return null;

		return { command, args };
	}

	private applySlashCommandTemplate(
		command: SlashCommand,
		args: string,
	): string {
		// For ACP mode, slash commands like /model, /effort are displayed
		// to the user as instructions. They aren't sent to the ACP binary.
		return command.name === "help" ? "/help" : `/${command.name} ${args}`;
	}

	private async runLocalSlashCommand(
		parsed: ParsedSlashCommand,
	): Promise<{ content: string; compacted?: boolean } | null> {
		const { command, args } = parsed;

		switch (command.name) {
			case "help":
				return {
					content:
						"### Available Commands\n\n" +
						ACP_STATIC_COMMANDS.map(
							(c) => `- **\`/${c.name}\`** — ${c.description}`,
						).join("\n"),
				};

			case "status":
				return {
					content: [
						"### Session Status",
						"",
						`| Field | Value |`,
						`|-------|-------|`,
						`| **Session** | \`${this.sessionId ?? "none"}\` |`,
						`| **Binary** | ${this.acp?.isConnected ? "✅ connected" : "❌ disconnected"} |`,
						`| **Ready** | ${this._isReady ? "✅" : "❌"} |`,
						`| **Vault** | \`${this.vaultPath()}\` |`,
					].join("\n"),
				};

			case "compact":
				return {
					content: "ℹ️ History compaction is managed natively by Reasonix.",
					compacted: false,
				};

			case "model": {
				if (!args) {
					const current = this.getSettings().model;
					const available = MODEL_IDS.map((m) => `\`${m}\``).join(", ");
					return {
						content: `**Current model:** \`${current}\`\n\nAvailable: ${available}\n\nUsage: **\`/model <name>\`**`,
					};
				}
				const model = args;

				// Apply mid-session if possible
				if (this.acp && this.acp.isConnected && this.sessionId) {
					try {
						await this.acp.setModel(model);
					} catch {
						// Model may not be available — non-fatal, will apply on next session
					}
				}

				const settings = this.getSettings();
				updateReasonixProviderSettings(
					this.plugin.settings as unknown as Record<string, unknown>,
					{ ...settings, model },
				);
				const available = MODEL_IDS.map((m) => `\`${m}\``).join(", ");
				return {
					content: `✅ Model set to **\`${model}\`**.${this.acp?.isConnected ? " Applied to active session." : " Will apply on next session."}\n\nAvailable: ${available}`,
				};
			}

			case "effort": {
				const valid = ["low", "medium", "high", "max"];
				if (args && !valid.includes(args)) {
					return {
						content: `⚠️ Invalid effort level: \`${args}\`\n\nValid options: ${valid.map((v) => `\`${v}\``).join(", ")}`,
					};
				}
				const effort = valid.includes(args)
					? (args as ReasonixProviderSettings["reasoningEffort"])
					: "high";
				const settings = this.getSettings();
				updateReasonixProviderSettings(
					this.plugin.settings as unknown as Record<string, unknown>,
					{ ...settings, reasoningEffort: effort },
				);
				return {
					content: `✅ Reasoning effort set to **\`${effort}\`**`,
				};
			}

			case "memory":
				return {
					content:
						"ℹ️ Memory is managed natively by Reasonix.\n\nUse the Reasonix CLI (`reasonix memory`) to manage memory.",
				};

			case "context":
				return {
					content: [
						"### Context Window",
						"",
						`| Setting | Value |`,
						`|---------|-------|`,
						`| **Window** | ${DEFAULT_CONTEXT_WINDOW.toLocaleString()} tokens |`,
						`| **Managed by** | Reasonix binary |`,
					].join("\n"),
				};

			case "mcp":
				return {
					content:
						"ℹ️ MCP servers are managed natively by Reasonix.\n\nConfigure them in **Settings → Reasonian → MCP Servers**.",
				};

			case "plan": {
				if (!this.acp || !this.sessionId) {
					return {
						content: "⚠️ No active session. Start a chat first.",
					};
				}
				const mode = args.trim().toLowerCase() === "off" ? "default" : "plan";
				try {
					await this.acp.setMode(mode);
					return {
						content:
							mode === "plan"
								? "✅ Plan mode activated — read-only research and planning."
								: "✅ Switched back to default mode.",
					};
				} catch (error) {
					return {
						content: `⚠️ Failed to switch mode: ${(error as Error).message}`,
					};
				}
			}

			default:
				return null;
		}
	}
}
