/**
 * Tests for ReasonixChatRuntime.query() — the core streaming prompt flow.
 *
 * Uses the mock ACP binary (acp-mock-binary.mjs) to verify the full
 * query pipeline: initialize → createSession → sendPrompt → yield StreamChunks.
 */

import path from "path";
import fs from "fs";
import { ReasonixChatRuntime } from "../../src/providers/reasonix/runtime/ReasonixChatRuntime";

// Path to mock binary
const MOCK_BINARY = path.join(__dirname, "__fixtures__", "acp-mock-binary.mjs");

/**
 * Create a minimal mock plugin for ReasonixChatRuntime.
 * The runtime needs: plugin.settings, plugin.app.vault, plugin.app.vault.adapter
 */
function createMockPlugin() {
	return {
		settings: {
			providerConfigs: {
				reasonix: {
					apiKey: "sk-test",
					model: "deepseek-v4-flash",
					binaryPath: MOCK_BINARY,
				},
			},
		},
		app: {
			vault: {
				adapter: {
					exists: async () => false,
					read: async () => "",
					write: async () => {},
				},
				getAbstractFileByPath: () => null,
			},
			workspace: {
				on: () => ({}),
				off: () => {},
				offref: () => {},
			},
		},
	} as any;
}

/** Create a PreparedChatTurn-like object */
function makeTurn(text: string) {
	return {
		request: {
			text,
			currentNotePath: undefined,
			editorSelection: undefined,
			browserSelection: undefined,
			canvasSelection: undefined,
			contextFiles: [],
			externalContextPaths: [],
			images: [],
		},
		persistedContent: text,
		prompt: "",
		isCompact: false,
		mcpMentions: new Set<string>(),
	};
}

describe("ReasonixChatRuntime.query()", () => {
	let runtime: ReasonixChatRuntime;

	beforeEach(() => {
		runtime = new ReasonixChatRuntime();
		runtime.setPlugin(createMockPlugin());
	});

	afterEach(async () => {
		try {
			await runtime.cleanup?.();
		} catch {
			// ignore
		}
	});

	it("streams text chunks from mock binary", async () => {
		const turn = makeTurn("Hello");
		const chunks: any[] = [];

		for await (const chunk of runtime.query(turn, [])) {
			chunks.push(chunk);
		}

		// Should have: user_message_start, text, thinking, tool_use, tool_result, notice, usage, done
		const types = chunks.map((c) => c.type);
		expect(types).toContain("user_message_start");
		expect(types).toContain("text");
		expect(types).toContain("thinking");
		expect(types).toContain("tool_use");
		expect(types).toContain("tool_result");
		expect(types).toContain("notice");
		expect(types).toContain("done");
	});

	it("text chunk contains mock binary response", async () => {
		const turn = makeTurn("Hello");
		const chunks: any[] = [];

		for await (const chunk of runtime.query(turn, [])) {
			chunks.push(chunk);
		}

		const textChunks = chunks.filter((c) => c.type === "text");
		expect(textChunks.length).toBeGreaterThan(0);
		expect(textChunks[0].content).toContain("Hello from mock Reasonix!");
	});

	it("thinking chunk contains thinking text", async () => {
		const turn = makeTurn("Hello");
		const chunks: any[] = [];

		for await (const chunk of runtime.query(turn, [])) {
			chunks.push(chunk);
		}

		const thinkingChunks = chunks.filter((c) => c.type === "thinking");
		expect(thinkingChunks.length).toBeGreaterThan(0);
		expect(thinkingChunks[0].content).toContain("I am thinking...");
	});

	it("tool_use chunk has id and name", async () => {
		const turn = makeTurn("Hello");
		const chunks: any[] = [];

		for await (const chunk of runtime.query(turn, [])) {
			chunks.push(chunk);
		}

		const toolChunks = chunks.filter((c) => c.type === "tool_use");
		expect(toolChunks.length).toBeGreaterThan(0);
		expect(toolChunks[0].id).toBe("tc-1");
		expect(toolChunks[0].name).toBeDefined();
	});

	it("tool_result chunk has content", async () => {
		const turn = makeTurn("Hello");
		const chunks: any[] = [];

		for await (const chunk of runtime.query(turn, [])) {
			chunks.push(chunk);
		}

		const resultChunks = chunks.filter((c) => c.type === "tool_result");
		expect(resultChunks.length).toBeGreaterThan(0);
		expect(resultChunks[0].content).toContain("File read result");
	});

	it("notice chunk has status message", async () => {
		const turn = makeTurn("Hello");
		const chunks: any[] = [];

		for await (const chunk of runtime.query(turn, [])) {
			chunks.push(chunk);
		}

		const noticeChunks = chunks.filter((c) => c.type === "notice");
		expect(noticeChunks.length).toBeGreaterThan(0);
		expect(noticeChunks[0].content).toContain("Wrapping up");
	});

	it("ends with done chunk", async () => {
		const turn = makeTurn("Hello");
		const chunks: any[] = [];

		for await (const chunk of runtime.query(turn, [])) {
			chunks.push(chunk);
		}

		expect(chunks[chunks.length - 1].type).toBe("done");
	});

	it("yields user_message_start first", async () => {
		const turn = makeTurn("Hello");
		const chunks: any[] = [];

		for await (const chunk of runtime.query(turn, [])) {
			chunks.push(chunk);
		}

		expect(chunks[0].type).toBe("user_message_start");
	});

	it("preserves order: text before thinking before tool_use", async () => {
		const turn = makeTurn("Hello");
		const chunks: any[] = [];

		for await (const chunk of runtime.query(turn, [])) {
			chunks.push(chunk);
		}

		const types = chunks.map((c) => c.type);
		const textIdx = types.indexOf("text");
		const thinkingIdx = types.indexOf("thinking");
		const toolIdx = types.indexOf("tool_use");

		expect(textIdx).toBeLessThan(thinkingIdx);
		expect(thinkingIdx).toBeLessThan(toolIdx);
	});
});
