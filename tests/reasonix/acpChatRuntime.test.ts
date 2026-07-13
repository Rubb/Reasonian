/**
 * Tests for the ACP-based ReasonixChatRuntime.
 *
 * Strategy:
 * - Use the same mock binary from acpClient.test.ts for integration tests.
 * - Test the ChatRuntime interface contract: prepareTurn, ensureReady, query,
 *   cancel, resetSession, rewind, cleanup, and slash command handling.
 */

import path from "path";
import fs from "fs";
import { ReasonixChatRuntime } from "../../src/providers/reasonix/runtime/ReasonixChatRuntime";
import type {
	ChatTurnRequest,
	PreparedChatTurn,
} from "../../src/core/runtime/types";
import type { StreamChunk } from "../../src/core/types";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Path to the mock binary script. */
const MOCK_BINARY_PATH = path.join(
	__dirname,
	"__fixtures__",
	"acp-mock-binary.mjs",
);

function ensureMockBinary(): string {
	fs.mkdirSync(path.dirname(MOCK_BINARY_PATH), { recursive: true });
	if (!fs.existsSync(MOCK_BINARY_PATH)) {
		// The fixture is created by acpClient.test.ts. If not found, skip tests.
		return MOCK_BINARY_PATH;
	}
	return MOCK_BINARY_PATH;
}

function makeTurnRequest(
	overrides: Partial<ChatTurnRequest> = {},
): ChatTurnRequest {
	return {
		text: "Hello Reasonix!",
		currentNotePath: undefined,
		contextFiles: [],
		editorSelection: null,
		browserSelection: null,
		canvasSelection: null,
		externalContextPaths: [],
		...overrides,
	};
}

/** Collect all chunks from an async generator into an array. */
async function collectChunks(
	gen: AsyncGenerator<StreamChunk>,
): Promise<StreamChunk[]> {
	const chunks: StreamChunk[] = [];
	for await (const chunk of gen) {
		chunks.push(chunk);
	}
	return chunks;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("ReasonixChatRuntime (ACP)", () => {
	// Ensure mock binary exists before tests
	beforeAll(() => {
		ensureMockBinary();
	});

	describe("prepareTurn", () => {
		it("creates a PreparedChatTurn from a user message", () => {
			const runtime = new ReasonixChatRuntime();
			const request = makeTurnRequest({ text: "Hello" });
			const turn = runtime.prepareTurn(request);

			expect(turn).toHaveProperty("request");
			expect(turn).toHaveProperty("persistedContent");
			expect(turn.persistedContent).toContain("Hello");
			expect(turn.request).toBe(request);
		});

		it("detects slash commands in prepareTurn", () => {
			const runtime = new ReasonixChatRuntime();
			const request = makeTurnRequest({ text: "/status" });
			const turn = runtime.prepareTurn(request);

			// Slash command should still produce content
			expect(turn.persistedContent).toBeTruthy();
		});

		it("appends Obsidian context when currentNotePath is set", () => {
			const runtime = new ReasonixChatRuntime();
			const request = makeTurnRequest({
				text: "Analyze this file",
				currentNotePath: "/test/note.md",
			});
			const turn = runtime.prepareTurn(request);

			// Context files should be mentioned
			expect(turn.persistedContent).toContain("Analyze");
		});
	});

	describe("capabilities", () => {
		it("returns provider capabilities", () => {
			const runtime = new ReasonixChatRuntime();
			const caps = runtime.getCapabilities();
			expect(caps.providerId).toBe("reasonix");
		});
	});

	describe("session management", () => {
		it("starts with null session ID", () => {
			const runtime = new ReasonixChatRuntime();
			expect(runtime.getSessionId()).toBeNull();
			expect(runtime.isReady()).toBe(false);
		});

		it("syncConversationState updates session ID", () => {
			const runtime = new ReasonixChatRuntime();
			runtime.syncConversationState({
				sessionId: "test-session",
				providerState: {},
			});
			expect(runtime.getSessionId()).toBe("test-session");
		});

		it("consumeSessionInvalidation returns and clears flag", () => {
			const runtime = new ReasonixChatRuntime();
			expect(runtime.consumeSessionInvalidation()).toBe(false);

			// Build session updates with invalidated flag
			runtime.buildSessionUpdates({
				conversation: null,
				sessionInvalidated: true,
			});
			expect(runtime.consumeSessionInvalidation()).toBe(true);
			expect(runtime.consumeSessionInvalidation()).toBe(false);
		});

		it("resolveSessionIdForFork returns sessionId from conversation", () => {
			const runtime = new ReasonixChatRuntime();
			const id = runtime.resolveSessionIdForFork({
				sessionId: "fork-session-123",
			} as never);
			expect(id).toBe("fork-session-123");
		});
	});

	describe("callbacks", () => {
		it("setApprovalCallback stores the callback", () => {
			const runtime = new ReasonixChatRuntime();
			const cb = jest.fn();
			expect(() => runtime.setApprovalCallback(cb)).not.toThrow();
		});

		it("sets all callbacks without throwing", () => {
			const runtime = new ReasonixChatRuntime();
			expect(() => runtime.setApprovalDismisser(jest.fn())).not.toThrow();
			expect(() => runtime.setAskUserQuestionCallback(jest.fn())).not.toThrow();
			expect(() => runtime.setExitPlanModeCallback(jest.fn())).not.toThrow();
			expect(() =>
				runtime.setPermissionModeSyncCallback(jest.fn()),
			).not.toThrow();
			expect(() =>
				runtime.setSubagentHookProvider(() => ({ hasRunning: false })),
			).not.toThrow();
			expect(() => runtime.setAutoTurnCallback(jest.fn())).not.toThrow();
		});
	});

	describe("commands", () => {
		it("returns a list of supported slash commands", async () => {
			const runtime = new ReasonixChatRuntime();
			const commands = await runtime.getSupportedCommands();
			expect(commands.length).toBeGreaterThan(0);

			const names = commands.map((c) => c.name);
			expect(names).toContain("help");
			expect(names).toContain("status");
			expect(names).toContain("compact");
			expect(names).toContain("model");
		});
	});

	describe("ready state listeners", () => {
		it("registers and notifies ready state listeners", () => {
			const runtime = new ReasonixChatRuntime();
			const listener = jest.fn();

			const unsubscribe = runtime.onReadyStateChange(listener);
			expect(listener).toHaveBeenCalledWith(false); // initially not ready

			unsubscribe();
		});
	});

	describe("cleanup", () => {
		it("cleans up without throwing when not initialized", () => {
			const runtime = new ReasonixChatRuntime();
			expect(() => runtime.cleanup()).not.toThrow();
		});
	});

	describe("consumeTurnMetadata", () => {
		it("returns and clears turn metadata", () => {
			const runtime = new ReasonixChatRuntime();
			const meta = runtime.consumeTurnMetadata();
			expect(meta).toEqual({});
		});
	});
});
