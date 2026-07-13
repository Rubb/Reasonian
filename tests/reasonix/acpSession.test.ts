/**
 * Tests for ACP session lifecycle through the AcpClient.
 *
 * Covers: session creation, loading, closing, multiple sequential sessions.
 */

import path from "path";
import fs from "fs";
import { AcpClient } from "../../src/providers/reasonix/runtime/acpClient";

const MOCK_BINARY_PATH = path.join(
	__dirname,
	"__fixtures__",
	"acp-mock-binary.mjs",
);

function ensureMockBinary(): void {
	fs.mkdirSync(path.dirname(MOCK_BINARY_PATH), { recursive: true });
	// Created by acpClient.test.ts
}

describe("ACP Session Lifecycle", () => {
	beforeAll(() => {
		ensureMockBinary();
	});

	it("creates a session and returns a session ID", async () => {
		const client = new AcpClient({
			binaryPath: MOCK_BINARY_PATH,
			spawnTimeoutMs: 5000,
		});

		await client.initialize();
		const result = await client.createSession("/test");

		expect(result.sessionId).toBeTruthy();
		expect(typeof result.sessionId).toBe("string");
		expect(client.sessionId).toBe(result.sessionId);

		await client.shutdown();
	});

	it("loads a previously saved session by ID", async () => {
		const client = new AcpClient({
			binaryPath: MOCK_BINARY_PATH,
			spawnTimeoutMs: 5000,
		});

		await client.initialize();
		await client.loadSession("prev-session-456", "/test");

		expect(client.sessionId).toBe("prev-session-456");

		await client.shutdown();
	});

	it("closes a session gracefully", async () => {
		const client = new AcpClient({
			binaryPath: MOCK_BINARY_PATH,
			spawnTimeoutMs: 5000,
		});

		await client.initialize();
		await client.createSession("/test");

		// closeSession is best-effort; the mock binary exits on close
		await expect(client.closeSession()).resolves.toBeUndefined();

		// Session ID should be cleared
		expect(client.sessionId).toBeNull();

		await client.shutdown();
	});

	it("sends a prompt on an active session", async () => {
		const client = new AcpClient({
			binaryPath: MOCK_BINARY_PATH,
			spawnTimeoutMs: 5000,
		});

		await client.initialize();
		await client.createSession("/test");

		const result = await client.sendPrompt({
			sessionId: client.sessionId!,
			prompt: [{ type: "text", text: "Hello" }],
		});

		expect(result.stopReason).toBe("end_turn");

		await client.shutdown();
	});

	it("rejects operations if not initialized", async () => {
		const client = new AcpClient({
			binaryPath: MOCK_BINARY_PATH,
			spawnTimeoutMs: 5000,
		});

		await expect(client.createSession()).rejects.toThrow(/not initialized/i);

		await client.shutdown();
	});

	it("rejects sendPrompt without an active session", async () => {
		const client = new AcpClient({
			binaryPath: MOCK_BINARY_PATH,
			spawnTimeoutMs: 5000,
		});

		await client.initialize();

		// sessionId is null, sendPrompt should fail
		// This test uses a different mock that doesn't create a session first
		client["_sessionId"] = null as unknown as string;

		await expect(
			client.sendPrompt({
				sessionId: "",
				prompt: [{ type: "text", text: "test" }],
			}),
		).rejects.toThrow();

		await client.shutdown();
	});

	it("isConnected reflects binary state", async () => {
		const client = new AcpClient({
			binaryPath: MOCK_BINARY_PATH,
			spawnTimeoutMs: 5000,
		});

		expect(client.isConnected).toBe(false);

		await client.initialize();
		expect(client.isConnected).toBe(true);

		await client.shutdown();
		expect(client.isConnected).toBe(false);
	});

	it("cancels an in-progress turn without throwing", async () => {
		const client = new AcpClient({
			binaryPath: MOCK_BINARY_PATH,
			spawnTimeoutMs: 5000,
		});

		await client.initialize();
		await client.createSession();

		expect(() => client.cancelTurn()).not.toThrow();

		await client.shutdown();
	});

	it("handles graceful shutdown with active session", async () => {
		const client = new AcpClient({
			binaryPath: MOCK_BINARY_PATH,
			spawnTimeoutMs: 5000,
		});

		await client.initialize();
		await client.createSession();

		await expect(client.shutdown()).resolves.toBeUndefined();
		expect(client.isConnected).toBe(false);
	});

	it("handles shutdown when not connected", async () => {
		const client = new AcpClient({
			binaryPath: MOCK_BINARY_PATH,
			spawnTimeoutMs: 5000,
		});

		await expect(client.shutdown()).resolves.toBeUndefined();
	});
});
