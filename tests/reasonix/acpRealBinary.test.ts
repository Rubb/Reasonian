/**
 * Integration tests with the real Reasonix binary.
 * Skip when binary is not available.
 */
import path from "path";
import fs from "fs";
import os from "os";
import { AcpClient } from "../../src/providers/reasonix/runtime/acpClient";
import type {
	AcpSessionUpdateVariant,
	AcpAssistantMessageChunk,
	AcpToolCallAnnouncement,
} from "../../src/providers/reasonix/runtime/acpTypes";

const REASONIX_BINARY = path.resolve(
	__dirname,
	"..",
	"..",
	"..",
	"DeepSeek-Reasonix",
	"bin",
	"reasonix",
);

function hasBinary(): boolean {
	return fs.existsSync(REASONIX_BINARY);
}

/** Check if the binary has API credentials configured */
function hasApiConfig(): boolean {
	// Check env var, repo config, or user config dir
	if (process.env.DEEPSEEK_API_KEY) return true;

	const candidates = [
		// Repo root (dev setup)
		path.resolve(__dirname, "..", "..", "..", "DeepSeek-Reasonix", "reasonix.toml"),
		// User config (reasonix looks here by default)
		path.resolve(os.homedir(), ".config", "reasonix", "reasonix.toml"),
	];

	for (const configPath of candidates) {
		try {
			const content = fs.readFileSync(configPath, "utf-8");
			if (content.includes("api_key") || content.includes("apiKey")) {
				return true;
			}
		} catch {
			// File not found at this path, try next
		}
	}
	return false;
}

describe("Real Reasonix binary", () => {
	const itWhenBinary = hasBinary() ? it : it.skip;
	const itWhenApi = hasBinary() && hasApiConfig() ? it : it.skip;

	beforeAll(() => {
		if (!hasBinary()) {
			console.warn(
				"Skipping integration tests — Reasonix binary not found at",
				REASONIX_BINARY,
			);
		} else if (!hasApiConfig()) {
			console.warn(
				"Binary found but no API key — skipping session/prompt tests",
			);
		}
	});

	itWhenBinary(
		"completes initialize handshake",
		async () => {
			const client = new AcpClient({
				binaryPath: REASONIX_BINARY,
				spawnTimeoutMs: 15000,
				requestTimeoutMs: 15000,
				clientInfo: { name: "Reasonian Test", version: "0.1.0" },
			});

			const result = await client.initialize();
			expect(result.protocolVersion).toBe(1);
			expect(result.agentInfo.name).toBe("reasonix");
			expect(result.agentCapabilities.loadSession).toBe(true);
			expect(result.agentCapabilities.promptCapabilities.embeddedContext).toBe(
				true,
			);
			expect(result.agentCapabilities.sessionCapabilities?.close).toBeDefined();
			expect(result.authMethods).toBeDefined();

			await client.shutdown();
		},
		20000,
	);

	itWhenApi(
		"creates a session and streams a response",
		async () => {
			const client = new AcpClient({
				binaryPath: REASONIX_BINARY,
				spawnTimeoutMs: 15000,
				requestTimeoutMs: 60000,
				clientInfo: { name: "Reasonian Test", version: "0.1.0" },
			});

			await client.initialize();
			const session = await client.createSession("/tmp");
			expect(session.sessionId).toBeTruthy();
			expect(session.modes).toBeDefined();
			expect(session.modes!.availableModes.length).toBeGreaterThan(0);

			const receivedTypes: string[] = [];
			const textChunks: string[] = [];
			const toolCalls: string[] = [];

			client.onStreamEvent((event: AcpSessionUpdateVariant) => {
				receivedTypes.push(event.sessionUpdate);
				if (event.sessionUpdate === "agent_message_chunk") {
					const e = event as unknown as AcpAssistantMessageChunk;
					if (e.content.type === "text" && e.content.text) {
						textChunks.push(e.content.text);
					}
				}
				if (event.sessionUpdate === "tool_call") {
					const tc = event as unknown as AcpToolCallAnnouncement;
					toolCalls.push(tc.title ?? tc.kind ?? "unknown");
				}
			});

			const result = await client.sendPrompt({
				sessionId: session.sessionId,
				prompt: [{ type: "text", text: "Say hello in one word." }],
			});

			expect(result.stopReason).toBe("end_turn");
			expect(textChunks.length).toBeGreaterThan(0);
			expect(receivedTypes).toContain("agent_message_chunk");

			console.log("  Response:", textChunks.join("").slice(0, 100));
			console.log("  Event types:", [...new Set(receivedTypes)].join(", "));

			await client.shutdown();
		},
		60000,
	);

	itWhenApi(
		"streams tool calls for code tasks",
		async () => {
			const client = new AcpClient({
				binaryPath: REASONIX_BINARY,
				spawnTimeoutMs: 15000,
				requestTimeoutMs: 120000,
				clientInfo: { name: "Reasonian Test", version: "0.1.0" },
			});

			await client.initialize();
			const session = await client.createSession("/tmp");
			const textChunks: string[] = [];
			const toolCalls: Array<{ title?: string; kind?: string }> = [];

			client.onStreamEvent((event: AcpSessionUpdateVariant) => {
				if (event.sessionUpdate === "agent_message_chunk") {
					const e = event as unknown as AcpAssistantMessageChunk;
					if (e.content.type === "text" && e.content.text) {
						textChunks.push(e.content.text);
					}
				}
				if (event.sessionUpdate === "tool_call") {
					const tc = event as unknown as AcpToolCallAnnouncement;
					toolCalls.push({ title: tc.title, kind: tc.kind });
				}
			});

			const result = await client.sendPrompt({
				sessionId: session.sessionId,
				prompt: [
					{
						type: "text",
						text: "Read the file /etc/hostname and tell me what it contains.",
					},
				],
			});

			expect(result.stopReason).toBe("end_turn");
			console.log(
				"  Tool calls:",
				toolCalls.length,
				"Text chunks:",
				textChunks.length,
			);

			await client.shutdown();
		},
		120000,
	);

	itWhenApi(
		"creates multiple sequential sessions",
		async () => {
			const client = new AcpClient({
				binaryPath: REASONIX_BINARY,
				spawnTimeoutMs: 15000,
				requestTimeoutMs: 15000,
				clientInfo: { name: "Reasonian Test", version: "0.1.0" },
			});

			await client.initialize();

			const s1 = await client.createSession("/tmp");
			expect(s1.sessionId).toBeTruthy();
			await client.closeSession();

			const s2 = await client.createSession("/tmp");
			expect(s2.sessionId).toBeTruthy();
			expect(s2.sessionId).not.toBe(s1.sessionId);

			const s3 = await client.createSession("/tmp");
			expect(s3.sessionId).toBeTruthy();

			await client.shutdown();
		},
		30000,
	);

	itWhenApi(
		"handles graceful shutdown with active session",
		async () => {
			const client = new AcpClient({
				binaryPath: REASONIX_BINARY,
				spawnTimeoutMs: 15000,
				requestTimeoutMs: 10000,
				clientInfo: { name: "Reasonian Test", version: "0.1.0" },
			});

			await client.initialize();
			await client.createSession("/tmp");
			expect(client.isConnected).toBe(true);

			await client.shutdown();
			expect(client.isConnected).toBe(false);
		},
		20000,
	);

	itWhenApi(
		"reports available modes and config options",
		async () => {
			const client = new AcpClient({
				binaryPath: REASONIX_BINARY,
				spawnTimeoutMs: 15000,
				requestTimeoutMs: 15000,
				clientInfo: { name: "Reasonian Test", version: "0.1.0" },
			});

			await client.initialize();
			const session = await client.createSession("/tmp");

			if (session.modes) {
				console.log(
					"  Modes:",
					session.modes.availableModes.map((m) => m.id).join(", "),
				);
				console.log("  Current mode:", session.modes.currentModeId);
			}
			if (session.configOptions) {
				console.log(
					"  Config options:",
					session.configOptions.map((c) => c.name).join(", "),
				);
			}

			expect(session.modes).toBeDefined();

			await client.shutdown();
		},
		20000,
	);
});
