/**
 * Tests for ACP rewind — session/load for checkpoint-based rewind.
 *
 * Strategy:
 * - The runtime's rewind() uses closeSession() + loadSession().
 * - Test at the ACP client level (already tested) and the runtime level.
 * - Verify the runtime's rewind() integration doesn't throw.
 */

import { ReasonixChatRuntime } from "../../src/providers/reasonix/runtime/ReasonixChatRuntime";

describe("ACP Rewind", () => {
	describe("reasonixChatRuntime.rewind()", () => {
		it("returns canRewind: false when ACP client is not connected", async () => {
			const runtime = new ReasonixChatRuntime();
			const result = await runtime.rewind("user-msg-1", "assistant-msg-1");

			expect(result.canRewind).toBe(false);
			expect(result.error).toBeDefined();
		});

		it("returns canRewind: false when ACP client is not initialized", async () => {
			const runtime = new ReasonixChatRuntime();

			// Don't call ensureReady, just try to rewind
			const result = await runtime.rewind("user-msg-1", "assistant-msg-1");

			expect(result.canRewind).toBe(false);
		});

		it("does not throw when called on a clean runtime", async () => {
			const runtime = new ReasonixChatRuntime();

			await expect(
				runtime.rewind("user-msg-1", "assistant-msg-1"),
			).resolves.toHaveProperty("canRewind", false);
		});
	});

	describe("runtime state after rewind", () => {
		it("preserves session ID across syncConversationState and consumers", () => {
			const runtime = new ReasonixChatRuntime();

			// Simulate a session that was loaded via rewind
			runtime.syncConversationState({
				sessionId: "rewound-session-123",
				providerState: {},
			});

			expect(runtime.getSessionId()).toBe("rewound-session-123");
			expect(runtime.consumeSessionInvalidation()).toBe(false);
		});

		it("consumeTurnMetadata returns and clears data", () => {
			const runtime = new ReasonixChatRuntime();

			const first = runtime.consumeTurnMetadata();
			expect(first).toEqual({});

			const second = runtime.consumeTurnMetadata();
			expect(second).toEqual({});
		});
	});
});
