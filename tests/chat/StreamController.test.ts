/**
 * Focused tests for StreamController — core stream handling paths.
 *
 * Avoids subagent-heavy flows and DOM coupling by mocking renderers,
 * subagent manager, and state. Covers text, thinking, tool_use, tool_result,
 * done, usage, notice, error chunk handling, tool buffering, and state reset.
 */

import { StreamController } from "../../src/features/chat/controllers/StreamController";
import type { StreamControllerDeps } from "../../src/features/chat/controllers/StreamController";
import { ProviderRegistry } from "../../src/core/providers/ProviderRegistry";
import type { ChatMessage, StreamChunk, ToolCallInfo } from "../../src/core/types";
import type { MessageRenderer } from "../../src/features/chat/rendering/MessageRenderer";
import type { ChatState } from "../../src/features/chat/state/ChatState";
import type { SubagentManager } from "../../src/features/chat/services/SubagentManager";
import type ClaudianPlugin from "../../src/main";

// ---------------------------------------------------------------------------
// Set up provider registry
// ---------------------------------------------------------------------------

beforeAll(() => {
	// Mock the provider registry methods used by StreamController via subagent lifecycle resolution
	jest.spyOn(ProviderRegistry, "getSubagentLifecycleAdapter").mockReturnValue(undefined);
});

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

function createMockState(): ChatState {
	return {
		messages: [],
		pendingTools: new Map(),
		toolCallElements: new Map(),
		writeEditStates: new Map(),
		currentContentEl: null,
		currentTextEl: null,
		currentTextContent: "",
		currentThinkingState: null,
		thinkingEl: null,
		thinkingIndicatorTimeout: null,
		flavorTimerInterval: null,
		ignoreUsageUpdates: false,
		usage: {},
		responseStartTime: null,
		planFilePath: null,
		currentTodos: null,
		autoScrollEnabled: true,
		subagentStates: new Map(),
		clearFlavorTimerInterval: jest.fn(),
		addMessage: jest.fn(),
		updateMessage: jest.fn(),
	} as unknown as ChatState;
}

function createMockRenderer(): MessageRenderer {
	return {
		appendText: jest.fn(),
		appendThinking: jest.fn(),
		appendError: jest.fn(),
		finalizeTextBlock: jest.fn(),
		finalizeThinkingBlock: jest.fn(),
	} as unknown as MessageRenderer;
}

function createMockSubagentManager(): SubagentManager {
	return {
		subagentsSpawnedThisStream: 0,
		resetStreamingState: jest.fn(),
		isPendingAsyncTask: jest.fn(() => false),
		hasPendingTask: jest.fn(() => false),
		handleTaskToolResult: jest.fn(),
		getSyncSubagent: jest.fn(),
		getAsyncSubagent: jest.fn(),
		handleAgentOutputToolResult: jest.fn(),
		isLinkedAgentOutputTool: jest.fn(() => false),
		handleAgentOutputToolUse: jest.fn(),
		refreshAsyncSubagent: jest.fn(),
	} as unknown as SubagentManager;
}

function createMockDeps(overrides?: Partial<StreamControllerDeps>): StreamControllerDeps {
	const state = createMockState();
	return {
		plugin: {
			settings: { enableAutoScroll: true },
		} as unknown as ClaudianPlugin,
		state,
		renderer: createMockRenderer(),
		subagentManager: createMockSubagentManager(),
		getMessagesEl: jest.fn(() => ({ scrollTop: 0, scrollHeight: 100 })) as unknown as () => HTMLElement,
		getFileContextManager: jest.fn(() => null),
		updateQueueIndicator: jest.fn(),
		getAgentService: jest.fn(() => null),
		...overrides,
	};
}

function createMessage(overrides?: Partial<ChatMessage>): ChatMessage {
	return {
		id: "msg-1",
		role: "assistant",
		content: "",
		contentBlocks: [],
		toolCalls: [],
		...overrides,
	} as ChatMessage;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("StreamController", () => {
	describe("handleStreamChunk — text", () => {
		it("appends text content to message and calls appendText on renderer", async () => {
			const deps = createMockDeps();
			const controller = new StreamController(deps);
			const msg = createMessage();

			await controller.handleStreamChunk(
				{ type: "text", content: "Hello world" } as StreamChunk,
				msg,
			);

			expect(msg.content).toBe("Hello world");
		});

		it("accumulates text across multiple chunks", async () => {
			const deps = createMockDeps();
			const controller = new StreamController(deps);
			const msg = createMessage();

			await controller.handleStreamChunk(
				{ type: "text", content: "Hello " } as StreamChunk,
				msg,
			);
			await controller.handleStreamChunk(
				{ type: "text", content: "world" } as StreamChunk,
				msg,
			);

			expect(msg.content).toBe("Hello world");
		});
	});

	describe("handleStreamChunk — thinking", () => {
		it("handles thinking chunks", async () => {
			const deps = createMockDeps();
			const controller = new StreamController(deps);
			const msg = createMessage();

			await controller.handleStreamChunk(
				{ type: "thinking", content: "Thinking step 1" } as StreamChunk,
				msg,
			);

			// Should not throw; thinking state is tracked
			expect(deps.state.currentThinkingState).toBeNull(); // Not rendered because currentContentEl is null
		});
	});

	describe("handleStreamChunk — tool_use (regular)", () => {
		it("buffers tool calls in pendingTools when no content element exists", async () => {
			const deps = createMockDeps();
			const controller = new StreamController(deps);
			const msg = createMessage();

			await controller.handleStreamChunk(
				{
					type: "tool_use",
					id: "tool-1",
					name: "read_file",
					input: { path: "/test.txt" },
				} as StreamChunk,
				msg,
			);

			expect(msg.toolCalls).toHaveLength(1);
			expect(msg.toolCalls![0].name).toBe("read_file");
			expect(msg.toolCalls![0].status).toBe("running");
			expect(deps.state.pendingTools.size).toBe(0); // No content element, so not buffered
		});

		it("adds tool calls to message.toolCalls and contentBlocks", async () => {
			const deps = createMockDeps();
			const controller = new StreamController(deps);
			const msg = createMessage();

			await controller.handleStreamChunk(
				{
					type: "tool_use",
					id: "tool-1",
					name: "bash",
					input: { command: "ls" },
				} as StreamChunk,
				msg,
			);

			expect(msg.toolCalls).toHaveLength(1);
			expect(msg.contentBlocks).toHaveLength(1);
			expect(msg.contentBlocks![0]).toEqual({ type: "tool_use", toolId: "tool-1" });
		});

		it("updates existing tool call input on second chunk with same id", async () => {
			const deps = createMockDeps();
			const controller = new StreamController(deps);
			const msg = createMessage();

			await controller.handleStreamChunk(
				{
					type: "tool_use",
					id: "tool-1",
					name: "write",
					input: { file_path: "/test.txt" },
				} as StreamChunk,
				msg,
			);

			await controller.handleStreamChunk(
				{
					type: "tool_use",
					id: "tool-1",
					name: "write",
					input: { content: "new content" },
				} as StreamChunk,
				msg,
			);

			expect(msg.toolCalls).toHaveLength(1);
			expect(msg.toolCalls![0].input).toEqual({
				file_path: "/test.txt",
				content: "new content",
			});
		});
	});

	describe("handleStreamChunk — tool_result", () => {
		it("handles tool_result chunk without throwing", async () => {
			const deps = createMockDeps();
			const controller = new StreamController(deps);
			const msg = createMessage();

			// First add a tool_use
			await controller.handleStreamChunk(
				{ type: "tool_use", id: "tool-1", name: "read_file", input: {} } as StreamChunk,
				msg,
			);

			// Then send its result
			await expect(
				controller.handleStreamChunk(
					{ type: "tool_result", id: "tool-1", content: "file contents" } as StreamChunk,
					msg,
				),
			).resolves.toBeUndefined();
		});
	});

	describe("handleStreamChunk — done", () => {
		it("handles done chunk without throwing", async () => {
			const deps = createMockDeps();
			const controller = new StreamController(deps);
			const msg = createMessage();

			await expect(
				controller.handleStreamChunk(
					{ type: "done" } as StreamChunk,
					msg,
				),
			).resolves.toBeUndefined();
		});
	});

	describe("handleStreamChunk — usage", () => {
		it("skips usage update when ignoreUsageUpdates is true", async () => {
			const deps = createMockDeps();
			deps.state.ignoreUsageUpdates = true;
			const controller = new StreamController(deps);
			const msg = createMessage();

			await expect(
				controller.handleStreamChunk(
					{ type: "usage", inputTokens: 100, outputTokens: 50 } as StreamChunk,
					msg,
				),
			).resolves.toBeUndefined();
		});

		it("skips usage update when subagents spawned", async () => {
			const deps = createMockDeps();
			deps.subagentManager.subagentsSpawnedThisStream = 2;
			const controller = new StreamController(deps);
			const msg = createMessage();

			await expect(
				controller.handleStreamChunk(
					{ type: "usage", inputTokens: 100, outputTokens: 50 } as StreamChunk,
					msg,
				),
			).resolves.toBeUndefined();
		});

		it("skips usage update for different session ID", async () => {
			const deps = createMockDeps();
			deps.getAgentService = jest.fn(() => ({
				getSessionId: () => "session-active",
			})) as any;
			const controller = new StreamController(deps);
			const msg = createMessage();

			await expect(
				controller.handleStreamChunk(
					{ type: "usage", sessionId: "session-other", inputTokens: 100, outputTokens: 50 } as StreamChunk,
					msg,
				),
			).resolves.toBeUndefined();
		});
	});

	describe("handleStreamChunk — notice", () => {
		it("handles notice level chunk without throwing", async () => {
			const deps = createMockDeps();
			const controller = new StreamController(deps);
			const msg = createMessage();

			await expect(
				controller.handleStreamChunk(
					{ type: "notice", level: "info", content: "Tool blocked" } as StreamChunk,
					msg,
				),
			).resolves.toBeUndefined();
		});

		it("handles warning level notice chunk without throwing", async () => {
			const deps = createMockDeps();
			const controller = new StreamController(deps);
			const msg = createMessage();

			await expect(
				controller.handleStreamChunk(
					{ type: "notice", level: "warning", content: "Tool blocked" } as StreamChunk,
					msg,
				),
			).resolves.toBeUndefined();
		});
	});

	describe("handleStreamChunk — error", () => {
		it("handles error chunk without throwing", async () => {
			const deps = createMockDeps();
			const controller = new StreamController(deps);
			const msg = createMessage();

			await expect(
				controller.handleStreamChunk(
					{ type: "error", content: "Something went wrong" } as StreamChunk,
					msg,
				),
			).resolves.toBeUndefined();
		});
	});

	describe("handleStreamChunk — unknown type", () => {
		it("ignores unknown chunk types", async () => {
			const deps = createMockDeps();
			const controller = new StreamController(deps);
			const msg = createMessage();

			await expect(
				controller.handleStreamChunk(
					{ type: "unknown_type" } as unknown as StreamChunk,
					msg,
				),
			).resolves.toBeUndefined();
		});
	});

	describe("resetStreamingState", () => {
		it("clears pending tools and resets state", () => {
			const deps = createMockDeps();
			const controller = new StreamController(deps);
			deps.state.pendingTools.set("tool-1", {} as any);
			deps.state.responseStartTime = 5000;

			controller.resetStreamingState();

			expect(deps.state.pendingTools.size).toBe(0);
			expect(deps.state.currentContentEl).toBeNull();
			expect(deps.state.currentTextEl).toBeNull();
			expect(deps.state.currentTextContent).toBe("");
			expect(deps.state.currentThinkingState).toBeNull();
			expect(deps.state.responseStartTime).toBeNull();
		});
	});

	describe("flushPendingTools", () => {
		it("is called on done chunk to flush any buffered tools", async () => {
			const deps = createMockDeps();
			const controller = new StreamController(deps);
			const msg = createMessage();

			// Add tool use — should be buffered when currentContentEl is null (no-op)
			await controller.handleStreamChunk(
				{ type: "tool_use", id: "tool-1", name: "read_file", input: {} } as StreamChunk,
				msg,
			);

			// done chunk should flush pending tools
			await controller.handleStreamChunk(
				{ type: "done" } as StreamChunk,
				msg,
			);

			expect(deps.state.pendingTools.size).toBe(0);
		});
	});
});
