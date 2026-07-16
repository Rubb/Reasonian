import { ChatState } from "../../src/features/chat/state/ChatState";
import type { ChatMessage } from "../../src/core/types";

function makeMessage(id: string, role: ChatMessage["role"], content: string): ChatMessage {
	return {
		id,
		role,
		content,
		timestamp: Date.now(),
	};
}

describe("ChatState", () => {
	it("does not freeze the internal messages array when read", () => {
		const state = new ChatState();

		state.addMessage(makeMessage("m1", "user", "ping"));

		const snapshot = state.messages;
		expect(Object.isFrozen(snapshot)).toBe(true);

		expect(() => {
			state.addMessage(makeMessage("m2", "assistant", "pong"));
		}).not.toThrow();

		expect(state.messages).toHaveLength(2);
	});

	it("clones assigned messages so a frozen caller array cannot break later appends", () => {
		const state = new ChatState();
		const frozenSource = Object.freeze([makeMessage("m1", "user", "ping")]) as ChatMessage[];

		state.messages = frozenSource;

		expect(() => {
			state.addMessage(makeMessage("m2", "assistant", "pong"));
		}).not.toThrow();

		expect(state.messages).toHaveLength(2);
	});
});
