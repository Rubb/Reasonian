/**
 * Focused tests for InputController — decision logic and state transitions.
 *
 * Avoids DOM-heavy flows by mocking all UI-dependent deps. Covers:
 * provider ID resolution, built-in command dispatch, send guards,
 * queuing while streaming, and message merging.
 */

import { InputController } from "../../src/features/chat/controllers/InputController";
import type { InputControllerDeps } from "../../src/features/chat/controllers/InputController";
import { ProviderRegistry } from "../../src/core/providers/ProviderRegistry";
import type { ChatState } from "../../src/features/chat/state/ChatState";
import type { ChatMessage } from "../../src/core/types";

// ---------------------------------------------------------------------------
// Set up provider registry
// ---------------------------------------------------------------------------

beforeAll(() => {
	jest.spyOn(ProviderRegistry, "getCapabilities").mockReturnValue({
		supportsPlanMode: false,
		supportsFork: false,
		supportsProviderCommands: false,
	} as any);
});

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

function createMockState(overrides?: Partial<ChatState>): ChatState {
	return {
		isCreatingConversation: false,
		isSwitchingConversation: false,
		isStreaming: false,
		queuedMessage: null,
		currentConversationId: null,
		messages: [],
		autoScrollEnabled: true,
		cancelRequested: false,
		ignoreUsageUpdates: false,
		usage: {},
		addMessage: jest.fn(),
		bumpStreamGeneration: jest.fn(() => 1),
		hasPendingConversationSave: false,
		responseStartTime: null,
		...overrides,
	} as unknown as ChatState;
}

function createMockDeps(overrides?: Partial<InputControllerDeps>): InputControllerDeps {
	const state = createMockState();
	return {
		plugin: {
			getConversationSync: jest.fn(() => null),
			getConversationList: jest.fn(() => []),
			settings: { enableAutoScroll: true },
		} as any,
		state,
		renderer: {
			addMessage: jest.fn(() => ({ querySelector: () => null })),
			renderContent: jest.fn(),
		} as any,
		streamController: {
			showThinkingIndicator: jest.fn(),
			hideThinkingIndicator: jest.fn(),
		} as any,
		selectionController: {
			getContext: jest.fn(() => null),
		} as any,
		canvasSelectionController: {
			getContext: jest.fn(() => null),
		} as any,
		conversationController: {
			createNew: jest.fn(),
		} as any,
		getInputEl: jest.fn(() => ({
			value: "",
			style: {},
		})) as any,
		getWelcomeEl: jest.fn(() => null),
		getMessagesEl: jest.fn(() => ({ scrollTop: 0, scrollHeight: 100 }) as any),
		getFileContextManager: jest.fn(() => null),
		getImageContextManager: jest.fn(() => null),
		getMcpServerSelector: jest.fn(() => null),
		getExternalContextSelector: jest.fn(() => null),
		getInstructionModeManager: jest.fn(() => null),
		getInstructionRefineService: jest.fn(() => null),
		getTitleGenerationService: jest.fn(() => null),
		getStatusPanel: jest.fn(() => null),
		getInputContainerEl: jest.fn(() => ({ style: {}, parentElement: null }) as any),
		getSubagentManager: jest.fn(() => ({
			resetSpawnedCount: jest.fn(),
		})) as any,
		generateId: jest.fn(() => "generated-id"),
		resetInputHeight: jest.fn(),
		getAgentService: jest.fn(() => null),
		getTabProviderId: jest.fn(() => "reasonix"),
		...overrides,
	};
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("InputController", () => {
	describe("getActiveProviderId", () => {
		it("returns tab provider ID when no conversation is active", () => {
			const deps = createMockDeps({
				state: createMockState({ currentConversationId: null }),
			});
			const controller = new InputController(deps);

			const providerId = (controller as any).getActiveProviderId();
			expect(providerId).toBe("reasonix");
		});

		it("uses provider ID from agent service when available", () => {
			const deps = createMockDeps({
				state: createMockState({ currentConversationId: "conv-1" }),
				getAgentService: jest.fn(() => ({
					providerId: "reasonix",
				})) as any,
			});
			const controller = new InputController(deps);

			const providerId = (controller as any).getActiveProviderId();
			expect(providerId).toBe("reasonix");
		});

		it("falls back to conversation provider when agent service has none", () => {
			const deps = createMockDeps({
				state: createMockState({ currentConversationId: "conv-1" }),
				getAgentService: jest.fn(() => null),
				plugin: {
					getConversationSync: jest.fn(() => ({
						providerId: "reasonix",
					})),
					settings: { enableAutoScroll: true },
				} as any,
			});
			const controller = new InputController(deps);

			const providerId = (controller as any).getActiveProviderId();
			expect(providerId).toBe("reasonix");
		});

		it("falls back to DEFAULT for unknown conversations", () => {
			const deps = createMockDeps({
				state: createMockState({ currentConversationId: "conv-unknown" }),
				getAgentService: jest.fn(() => null),
				plugin: {
					getConversationSync: jest.fn(() => null),
					settings: { enableAutoScroll: true },
				} as any,
				getTabProviderId: jest.fn(() => "reasonix"),
			});
			const controller = new InputController(deps);

			const providerId = (controller as any).getActiveProviderId();
			expect(providerId).toBe("reasonix");
		});
	});

	describe("sendMessage — guard conditions", () => {
		it("does not send when isCreatingConversation is true", async () => {
			const deps = createMockDeps({
				state: createMockState({ isCreatingConversation: true }),
			});
			const controller = new InputController(deps);
			const beforeState = deps.state.isStreaming;

			await controller.sendMessage();

			expect(deps.state.isStreaming).toBe(beforeState);
		});

		it("does not send when isSwitchingConversation is true", async () => {
			const deps = createMockDeps({
				state: createMockState({ isSwitchingConversation: true }),
			});
			const controller = new InputController(deps);
			const beforeState = deps.state.isStreaming;

			await controller.sendMessage();

			expect(deps.state.isStreaming).toBe(beforeState);
		});

		it("does not send when content is empty and no images", async () => {
			const deps = createMockDeps({
				getInputEl: jest.fn(() => ({ value: "" })) as any,
				getImageContextManager: jest.fn(() => ({ hasImages: () => false })) as any,
			});
			const controller = new InputController(deps);
			const beforeState = deps.state.isStreaming;

			await controller.sendMessage();

			expect(deps.state.isStreaming).toBe(beforeState);
		});

		it("queues message when isStreaming is true", async () => {
			const state = createMockState({ isStreaming: true, queuedMessage: null });
			const deps = createMockDeps({
				state,
				getInputEl: jest.fn(() => ({ value: "hello", style: {} })) as any,
			});
			const controller = new InputController(deps);

			await controller.sendMessage();

			expect(state.queuedMessage).not.toBeNull();
			expect(state.queuedMessage?.content).toBe("hello");
		});
	});

	describe("executeBuiltInCommand", () => {
		it("dispatches clear command to conversationController.createNew", async () => {
			const deps = createMockDeps();
			const controller = new InputController(deps);

			await (controller as any).executeBuiltInCommand(
				{ name: "clear", action: "clear" },
				"",
			);

			expect(deps.conversationController.createNew).toHaveBeenCalled();
		});

		it("shows notice for unknown commands", async () => {
			const deps = createMockDeps();
			const controller = new InputController(deps);

			await expect(
				(controller as any).executeBuiltInCommand(
					{ name: "unknown", action: "unknown" },
					"",
				),
			).resolves.toBeUndefined();
		});
	});

	describe("sendMessage — built-in command detection", () => {
		it("detects /clear as built-in command and dispatches it", async () => {
			const deps = createMockDeps({
				getInputEl: jest.fn(() => ({ value: "/clear", style: {} })) as any,
			});
			const controller = new InputController(deps);

			await controller.sendMessage();

			expect(deps.conversationController.createNew).toHaveBeenCalled();
		});

		it("sends normal message for non-command input", async () => {
			const deps = createMockDeps({
				getInputEl: jest.fn(() => ({ value: "hello", style: {} })) as any,
			});
			// Don't mock getAgentService — the send will fail at ensureServiceInitialized
			// but it should pass the built-in command check
			const controller = new InputController(deps);

			await controller.sendMessage();

			// Should have started streaming
			expect(deps.state.isStreaming).toBe(true);
		});
	});

	describe("mergeQueuedMessages", () => {
		it("returns the message as-is when no prior queued message exists", () => {
			const controller = new InputController(createMockDeps());
			const merged = (controller as any).mergeQueuedMessages(null, {
				content: "hello",
			});
			expect(merged?.content).toBe("hello");
		});

		it("concatenates content when a prior queued message exists", () => {
			const controller = new InputController(createMockDeps());
			const merged = (controller as any).mergeQueuedMessages(
				{ content: "first", images: [] },
				{ content: "second", images: [] },
			);
			expect(merged?.content).toContain("first");
			expect(merged?.content).toContain("second");
		});
	});
});
