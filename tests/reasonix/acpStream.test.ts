/**
 * Tests for ACP stream event -> StreamChunk mapping.
 *
 * Uses a dedicated mock binary that emits a known sequence of
 * ACP session/update events. Tests at the AcpClient level.
 */

import path from "path";
import fs from "fs";
import { AcpClient } from "../../src/providers/reasonix/runtime/acpClient";
import type {
	AcpSessionUpdateVariant,
	AcpAssistantMessageChunk,
	AcpToolCallAnnouncement,
	AcpToolCallUpdate,
} from "../../src/providers/reasonix/runtime/acpTypes";

const MOCK_STREAM_PATH = path.join(
	__dirname,
	"__fixtures__",
	"acp-stream-mock.mjs",
);

function ensureStreamMock(): void {
	fs.mkdirSync(path.dirname(MOCK_STREAM_PATH), { recursive: true });
	if (fs.existsSync(MOCK_STREAM_PATH)) return;

	// ESM-compatible mock using import instead of require
	const lines = [
		"#!/usr/bin/env node",
		"import { createInterface } from 'readline';",
		"const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });",
		'rl.on("line", (line) => {',
		"  if (!line.trim()) return;",
		"  try {",
		"    const req = JSON.parse(line);",
		'    const reply = (result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result }) + "\\n");',
		'    const notifyEvent = (update) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "stream-test", update } }) + "\\n");',
		"    switch (req.method) {",
		'      case "initialize":',
		'        reply({ protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: { close: {} }, promptCapabilities: { image: false, audio: false, embeddedContext: true }, mcpCapabilities: { http: true, sse: false } }, agentInfo: { name: "reasonix-stream-test", version: "0.0.1" }, authMethods: [] });',
		"        break;",
		'      case "session/new":',
		'        reply({ sessionId: "stream-test" });',
		"        break;",
		'      case "session/prompt":',
		'        notifyEvent({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Hello from stream mock!" } });',
		'        notifyEvent({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "I am thinking about the code..." } });',
		'        notifyEvent({ sessionUpdate: "tool_call", toolCallId: "tc-1", title: "read file", kind: "read", status: "in_progress", rawInput: { path: "/test.txt" }, locations: [{ path: "/test.txt", line: 1 }] });',
		'        notifyEvent({ sessionUpdate: "tool_call_update", toolCallId: "tc-1", status: "completed", content: [{ type: "text", content: { type: "text", text: "File content: Hello World" } }] });',
		'        notifyEvent({ sessionUpdate: "status_update", status: "completing", message: "Wrapping up" });',
		'        reply({ stopReason: "end_turn", transcriptPath: null });',
		"        break;",
		'      case "session/close":',
		"        reply({});",
		"        process.exit(0);",
		"        break;",
		"      default:",
		"        reply({});",
		"    }",
		"  } catch { /* ignore */ }",
		"});",
	];

	fs.writeFileSync(MOCK_STREAM_PATH, lines.join("\n"), "utf-8");
	fs.chmodSync(MOCK_STREAM_PATH, 0o755);
}

describe("ACP Stream -> StreamChunk mapping", () => {
	beforeAll(() => ensureStreamMock());

	it("receives text chunks from agent_message_chunk", async () => {
		const client = new AcpClient({
			binaryPath: MOCK_STREAM_PATH,
			spawnTimeoutMs: 5000,
		});
		const contentChunks: string[] = [];

		client.onStreamEvent((event: AcpSessionUpdateVariant) => {
			if (event.sessionUpdate === "agent_message_chunk") {
				const msg = event as unknown as AcpAssistantMessageChunk;
				if (msg.content.type === "text" && msg.content.text) {
					contentChunks.push(msg.content.text);
				}
			}
		});

		await client.initialize();
		await client.createSession("/test");
		await client.sendPrompt({
			sessionId: client.sessionId!,
			prompt: [{ type: "text", text: "Test" }],
		});

		expect(contentChunks.length).toBeGreaterThanOrEqual(1);
		expect(contentChunks[0]).toContain("Hello");
		await client.shutdown();
	});

	it("receives thinking chunks from agent_thought_chunk", async () => {
		const client = new AcpClient({
			binaryPath: MOCK_STREAM_PATH,
			spawnTimeoutMs: 5000,
		});
		const thoughtChunks: string[] = [];

		client.onStreamEvent((event: AcpSessionUpdateVariant) => {
			if (event.sessionUpdate === "agent_thought_chunk") {
				const msg = event as unknown as AcpAssistantMessageChunk;
				if (msg.content.text) {
					thoughtChunks.push(msg.content.text);
				}
			}
		});

		await client.initialize();
		await client.createSession("/test");
		await client.sendPrompt({
			sessionId: client.sessionId!,
			prompt: [{ type: "text", text: "Test" }],
		});

		expect(thoughtChunks.length).toBeGreaterThanOrEqual(1);
		expect(thoughtChunks[0]).toContain("thinking");
		await client.shutdown();
	});

	it("receives tool_call events", async () => {
		const client = new AcpClient({
			binaryPath: MOCK_STREAM_PATH,
			spawnTimeoutMs: 5000,
		});
		const toolCalls: Array<{ id: string; title?: string }> = [];

		client.onStreamEvent((event: AcpSessionUpdateVariant) => {
			if (event.sessionUpdate === "tool_call") {
				const tc = event as unknown as AcpToolCallAnnouncement;
				toolCalls.push({ id: tc.toolCallId, title: tc.title });
			}
		});

		await client.initialize();
		await client.createSession("/test");
		await client.sendPrompt({
			sessionId: client.sessionId!,
			prompt: [{ type: "text", text: "Test" }],
		});

		expect(toolCalls.length).toBeGreaterThanOrEqual(1);
		expect(toolCalls[0].id).toBe("tc-1");
		expect(toolCalls[0].title).toBe("read file");
		await client.shutdown();
	});

	it("receives tool_call_update events with content", async () => {
		const client = new AcpClient({
			binaryPath: MOCK_STREAM_PATH,
			spawnTimeoutMs: 5000,
		});
		const toolUpdates: Array<{ id: string; text: string }> = [];

		client.onStreamEvent((event: AcpSessionUpdateVariant) => {
			if (event.sessionUpdate === "tool_call_update") {
				const tc = event as unknown as AcpToolCallUpdate;
				const textContent = (tc.content ?? [])
					.map((c) => (c.content.type === "text" ? c.content.text : ""))
					.filter(Boolean)
					.join("\n");
				toolUpdates.push({ id: tc.toolCallId, text: textContent });
			}
		});

		await client.initialize();
		await client.createSession("/test");
		await client.sendPrompt({
			sessionId: client.sessionId!,
			prompt: [{ type: "text", text: "Test" }],
		});

		expect(toolUpdates.length).toBeGreaterThanOrEqual(1);
		expect(toolUpdates[0].id).toBe("tc-1");
		expect(toolUpdates[0].text).toContain("Hello World");
		await client.shutdown();
	});

	it("receives all event types in a single prompt", async () => {
		const client = new AcpClient({
			binaryPath: MOCK_STREAM_PATH,
			spawnTimeoutMs: 5000,
		});
		const receivedTypes: string[] = [];

		client.onStreamEvent((event: AcpSessionUpdateVariant) => {
			receivedTypes.push(event.sessionUpdate);
		});

		await client.initialize();
		await client.createSession("/test");
		await client.sendPrompt({
			sessionId: client.sessionId!,
			prompt: [{ type: "text", text: "Test all" }],
		});

		expect(receivedTypes).toContain("agent_message_chunk");
		expect(receivedTypes).toContain("agent_thought_chunk");
		expect(receivedTypes).toContain("tool_call");
		expect(receivedTypes).toContain("tool_call_update");
		expect(receivedTypes).toContain("status_update");
		await client.shutdown();
	});

	it("drains events in order after sendPrompt", async () => {
		const client = new AcpClient({
			binaryPath: MOCK_STREAM_PATH,
			spawnTimeoutMs: 5000,
		});
		const chunks: AcpSessionUpdateVariant[] = [];

		client.onStreamEvent((event: AcpSessionUpdateVariant) => {
			chunks.push(event);
		});

		await client.initialize();
		await client.createSession("/test");
		await client.sendPrompt({
			sessionId: client.sessionId!,
			prompt: [{ type: "text", text: "Test order" }],
		});

		expect(chunks.length).toBeGreaterThanOrEqual(5);
		expect(chunks[0].sessionUpdate).toBe("agent_message_chunk");
		await client.shutdown();
	});
});
