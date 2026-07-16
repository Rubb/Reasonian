/**
 * Contract tests for ACP stub services.
 *
 * Title generation, instruction refinement, and inline edit are now HTTP-backed.
 */

import {
	AcpTitleGenerationService,
	AcpInstructionRefineService,
	AcpInlineEditService,
} from "../../src/providers/reasonix/auxiliary/acpStubs";
import {
	parseChatCompletionResponse,
	sendDeepSeekRequest,
} from "../../src/providers/reasonix/auxiliary/deepseekClient";

function createMockPlugin(opts?: {
	apiKey?: string;
	apiKeySecretId?: string;
	secretApiKey?: string | null;
	model?: string;
	titleGenerationModel?: string;
	baseUrl?: string;
}) {
	const {
		apiKey = "sk-test-key",
		apiKeySecretId = "",
		secretApiKey = null,
		model = "deepseek-v4-flash",
		titleGenerationModel = "",
		baseUrl = "",
	} = opts ?? {};

	return {
		app: {
			secretStorage: {
				getSecret: jest.fn((id: string) =>
					id === apiKeySecretId ? secretApiKey : null,
				),
			},
		},
		settings: {
			providerConfigs: {
				reasonix: { apiKey, apiKeySecretId, model, baseUrl },
			},
			titleGenerationModel,
			enableAutoTitleGeneration: true,
		},
	} as any;
}

describe("migrated SecretStorage API key", () => {
	it("is used by title, refinement, and inline-edit services", async () => {
		const originalFetch = globalThis.fetch;
		globalThis.fetch = jest.fn(async () =>
			({
				ok: true,
				status: 200,
				statusText: "OK",
				json: async () => ({
					choices: [{ message: { content: "RESULT\nVerified output" } }],
				}),
			}) as Response,
		);
		const plugin = createMockPlugin({
			apiKey: "",
			apiKeySecretId: "reasonian-api-key",
			secretApiKey: "sk-from-secret",
		});

		try {
			await new AcpTitleGenerationService(plugin).generateTitle(
				"conv-secret",
				"Hello",
				jest.fn(),
			);
			await new AcpInstructionRefineService(plugin).refineInstruction(
				"Improve this",
				"",
			);
			await new AcpInlineEditService(plugin).editText({
				mode: "selection",
				notePath: "note.md",
				selectedText: "old",
				instruction: "improve",
			});

			const fetchMock = globalThis.fetch as jest.Mock;
			expect(fetchMock).toHaveBeenCalledTimes(3);
			for (const [, init] of fetchMock.mock.calls) {
				expect((init as RequestInit).headers).toMatchObject({
					Authorization: "Bearer sk-from-secret",
				});
			}
		} finally {
			globalThis.fetch = originalFetch;
		}
	});
});

describe("AcpTitleGenerationService", () => {
	let originalFetch: typeof globalThis.fetch;

	beforeEach(() => {
		originalFetch = globalThis.fetch;
	});

	afterEach(() => {
		jest.useRealTimers();
		globalThis.fetch = originalFetch;
	});

	it("calls the callback with a generated title on success", async () => {
		globalThis.fetch = jest.fn(async () =>
			({
				ok: true,
				status: 200,
				statusText: "OK",
				json: async () => ({
					choices: [{ message: { content: "Fix login bug in auth module" } }],
				}),
			}) as Response,
		);

		const service = new AcpTitleGenerationService(createMockPlugin());
		const callback = jest.fn();

		await service.generateTitle("conv-1", "Fix login bug", callback);

		expect(callback).toHaveBeenCalledWith("conv-1", {
			success: true,
			title: "Fix login bug in auth module",
		});
	});

	it("uses titleGenerationModel when configured", async () => {
		globalThis.fetch = jest.fn(async (_url, init) =>
			({
				ok: true,
				status: 200,
				statusText: "OK",
				json: async () => ({
					choices: [{ message: { content: "Generated title" } }],
				}),
				text: async () => "",
				requestBody: init?.body,
			}) as Response,
		);

		const service = new AcpTitleGenerationService(
			createMockPlugin({
				model: "deepseek-v4-pro",
				titleGenerationModel: "deepseek-v4-flash",
			}),
		);
		const callback = jest.fn();

		await service.generateTitle("conv-2", "Hello", callback);

		expect(callback).toHaveBeenCalledWith("conv-2", {
			success: true,
			title: "Generated title",
		});

		const fetchMock = globalThis.fetch as jest.Mock;
		const init = fetchMock.mock.calls[0][1] as RequestInit;
		expect(JSON.parse(init.body as string).model).toBe("deepseek-v4-flash");
	});

	it("returns an error when the API key is missing", async () => {
		globalThis.fetch = jest.fn();
		const service = new AcpTitleGenerationService(createMockPlugin({ apiKey: "" }));
		const callback = jest.fn();

		await service.generateTitle("conv-3", "Hello", callback);

		expect(callback).toHaveBeenCalledWith("conv-3", {
			success: false,
			error: "No API key configured for title generation",
		});
		expect(globalThis.fetch).not.toHaveBeenCalled();
	});

	it("returns an error when the API returns a failure response", async () => {
		globalThis.fetch = jest.fn(async () =>
			({
				ok: false,
				status: 401,
				statusText: "Unauthorized",
				text: async () => "Unauthorized",
			}) as Response,
		);

		const service = new AcpTitleGenerationService(createMockPlugin());
		const callback = jest.fn();

		await service.generateTitle("conv-4", "Hello", callback);

		expect(callback).toHaveBeenCalledWith(
			"conv-4",
			expect.objectContaining({
				success: false,
				error: expect.stringContaining("401"),
			}),
		);
	});

	it("returns an error when fetch throws", async () => {
		globalThis.fetch = jest.fn(async () => {
			throw new Error("Network timeout");
		});

		const service = new AcpTitleGenerationService(createMockPlugin());
		const callback = jest.fn();

		await service.generateTitle("conv-5", "Hello", callback);

		expect(callback).toHaveBeenCalledWith(
			"conv-5",
			expect.objectContaining({
				success: false,
				error: expect.stringContaining("Network timeout"),
			}),
		);
	});

	it("does not call the callback when cancelled before completion", async () => {
		globalThis.fetch = jest.fn(
			(_url: string | URL | globalThis.Request, init?: RequestInit) =>
				new Promise((_resolve, reject) => {
					const signal = init?.signal;
					if (!signal) {
						return;
					}
					if (signal.aborted) {
						reject(new Error("AbortError"));
						return;
					}
					signal.addEventListener("abort", () => {
						const abortError = new Error("The operation was aborted");
						(abortError as Error & { name?: string }).name = "AbortError";
						reject(abortError);
					});
				}),
		) as typeof globalThis.fetch;

		const service = new AcpTitleGenerationService(createMockPlugin());
		const callback = jest.fn();

		const pending = service.generateTitle("conv-6", "Hello", callback);
		service.cancel();
		await pending;

		expect(callback).not.toHaveBeenCalled();
	});

	it("returns an error when title generation times out", async () => {
		jest.useFakeTimers();

		globalThis.fetch = jest.fn(
			(_url: string | URL | globalThis.Request, init?: RequestInit) =>
				new Promise((_resolve, reject) => {
					const signal = init?.signal;
					if (!signal) {
						return;
					}
					signal.addEventListener("abort", () => {
						const abortError = new Error("The operation was aborted");
						(abortError as Error & { name?: string }).name = "AbortError";
						reject(abortError);
					});
				}),
		) as typeof globalThis.fetch;

		const service = new AcpTitleGenerationService(createMockPlugin());
		const callback = jest.fn();

		const pending = service.generateTitle("conv-timeout", "Hello", callback);
		jest.advanceTimersByTime(20_000);
		await pending;

		expect(callback).toHaveBeenCalledWith("conv-timeout", {
			success: false,
			error: "Title generation timed out after 20 seconds",
		});
	});

	it("trims surrounding quotes from the returned title", async () => {
		globalThis.fetch = jest.fn(async () =>
			({
				ok: true,
				status: 200,
				statusText: "OK",
				json: async () => ({
					choices: [{ message: { content: "\"Quoted title\"" } }],
				}),
			}) as Response,
		);

		const service = new AcpTitleGenerationService(createMockPlugin());
		const callback = jest.fn();

		await service.generateTitle("conv-7", "Hello", callback);

		expect(callback).toHaveBeenCalledWith("conv-7", {
			success: true,
			title: "Quoted title",
		});
	});

	it("cancel does not throw", () => {
		const service = new AcpTitleGenerationService(createMockPlugin());
		expect(() => service.cancel()).not.toThrow();
	});
});

describe("AcpInstructionRefineService", () => {
	let originalFetch: typeof globalThis.fetch;

	beforeEach(() => {
		originalFetch = globalThis.fetch;
	});

	afterEach(() => {
		jest.useRealTimers();
		globalThis.fetch = originalFetch;
	});

	it("returns a refined instruction on success", async () => {
		globalThis.fetch = jest.fn(async () =>
			({
				ok: true,
				status: 200,
				statusText: "OK",
				json: async () => ({
					choices: [{ message: { content: "Refine the auth module to use JWT tokens" } }],
				}),
			}) as Response,
		);

		const service = new AcpInstructionRefineService(createMockPlugin());
		const result = await service.refineInstruction("fix auth", "");

		expect(result.success).toBe(true);
		expect(result.refinedInstruction).toBe("Refine the auth module to use JWT tokens");
	});

	it("returns a clarification when the API asks a question", async () => {
		globalThis.fetch = jest.fn(async () =>
			({
				ok: true,
				status: 200,
				statusText: "OK",
				json: async () => ({
					choices: [{ message: { content: "Could you please specify which file you want me to edit?" } }],
				}),
			}) as Response,
		);

		const service = new AcpInstructionRefineService(createMockPlugin());
		const result = await service.refineInstruction("edit the thing", "");

		expect(result.success).toBe(true);
		expect(result.clarification).toContain("which file");
	});

	it("continueConversation returns refined result after multi-turn", async () => {
		let callCount = 0;
		globalThis.fetch = jest.fn(async () => {
			callCount++;
			return {
				ok: true,
				status: 200,
				statusText: "OK",
				json: async () => ({
					choices: [{
						message: {
							content: callCount === 1
								? "Could you specify which file needs editing?"
								: "Edit the auth.js file to add JWT validation for all protected routes",
						},
					}],
				}),
			} as Response;
		});

		const service = new AcpInstructionRefineService(createMockPlugin());

		const firstResult = await service.refineInstruction("fix auth", "");
		expect(firstResult.success).toBe(true);
		expect(firstResult.clarification).toBeTruthy();

		const secondResult = await service.continueConversation("auth.js");
		expect(secondResult.success).toBe(true);
		expect(secondResult.refinedInstruction).toContain("auth.js");
	});

	it("returns an error when API key is missing", async () => {
		globalThis.fetch = jest.fn();
		const service = new AcpInstructionRefineService(createMockPlugin({ apiKey: "" }));
		const result = await service.refineInstruction("fix auth", "");

		expect(result.success).toBe(false);
		expect(result.error).toContain("No API key configured");
	});

	it("returns an error when the API returns a failure response", async () => {
		globalThis.fetch = jest.fn(async () =>
			({
				ok: false,
				status: 429,
				statusText: "Too Many Requests",
				text: async () => "Rate limited",
			}) as Response,
		);

		const service = new AcpInstructionRefineService(createMockPlugin());
		const result = await service.refineInstruction("fix auth", "");

		expect(result.success).toBe(false);
		expect(result.error).toBe("Instruction refinement API error 429: Rate limited");
	});

	it("returns an error when fetch throws", async () => {
		globalThis.fetch = jest.fn(async () => {
			throw new Error("Network failure");
		});

		const service = new AcpInstructionRefineService(createMockPlugin());
		const result = await service.refineInstruction("fix auth", "");

		expect(result.success).toBe(false);
		expect(result.error).toContain("Network failure");
	});

	it("returns cancellation error when cancelled before completion", async () => {
		globalThis.fetch = jest.fn(
			(_url: string | URL | globalThis.Request, init?: RequestInit) =>
				new Promise((_resolve, reject) => {
					const signal = init?.signal;
					if (!signal) return;
					if (signal.aborted) {
						reject(new Error("AbortError"));
						return;
					}
					signal.addEventListener("abort", () => {
						const abortError = new Error("The operation was aborted");
						(abortError as Error & { name?: string }).name = "AbortError";
						reject(abortError);
					});
				}),
		) as typeof globalThis.fetch;

		const service = new AcpInstructionRefineService(createMockPlugin());
		const pending = service.refineInstruction("fix auth", "");
		service.cancel();
		const result = await pending;

		expect(result.success).toBe(false);
		expect(result.error).toContain("cancelled");
	});

	it("returns timeout error when refinement times out", async () => {
		jest.useFakeTimers();

		globalThis.fetch = jest.fn(
			(_url: string | URL | globalThis.Request, init?: RequestInit) =>
				new Promise((_resolve, reject) => {
					const signal = init?.signal;
					if (!signal) return;
					signal.addEventListener("abort", () => {
						const abortError = new Error("The operation was aborted");
						(abortError as Error & { name?: string }).name = "AbortError";
						reject(abortError);
					});
				}),
		) as typeof globalThis.fetch;

		const service = new AcpInstructionRefineService(createMockPlugin());
		const pending = service.refineInstruction("fix auth", "");
		jest.advanceTimersByTime(30_000);
		const result = await pending;

		expect(result.success).toBe(false);
		expect(result.error).toContain("timed out");
	});

	it("resetConversation clears conversation history", async () => {
		globalThis.fetch = jest.fn(async () =>
			({
				ok: true,
				status: 200,
				statusText: "OK",
				json: async () => ({
					choices: [{ message: { content: "First response" } }],
				}),
			}) as Response,
		);

		const service = new AcpInstructionRefineService(createMockPlugin());
		await service.refineInstruction("first instruction", "");
		service.resetConversation();

		// After reset, a new refineInstruction should start fresh
		globalThis.fetch = jest.fn(async () =>
			({
				ok: true,
				status: 200,
				statusText: "OK",
				json: async () => ({
					choices: [{ message: { content: "Fresh refined instruction" } }],
				}),
			}) as Response,
		);

		const result = await service.refineInstruction("fresh", "");
		expect(result.success).toBe(true);
		expect(result.refinedInstruction).toBe("Fresh refined instruction");
	});

	it("cancel does not throw", () => {
		const service = new AcpInstructionRefineService(createMockPlugin());
		expect(() => service.cancel()).not.toThrow();
	});
});

describe("AcpInlineEditService", () => {
	let originalFetch: typeof globalThis.fetch;

	beforeEach(() => {
		originalFetch = globalThis.fetch;
	});

	afterEach(() => {
		jest.useRealTimers();
		globalThis.fetch = originalFetch;
	});

	it("returns editedText for selection-mode edit on success", async () => {
		globalThis.fetch = jest.fn(async () =>
			({
				ok: true,
				status: 200,
				statusText: "OK",
				json: async () => ({
					choices: [{ message: { content: "new fixed content" } }],
				}),
			}) as Response,
		);

		const service = new AcpInlineEditService(createMockPlugin());
		const result = await service.editText({
			mode: "selection",
			notePath: "note.md",
			selectedText: "old content",
			instruction: "fix it",
		});

		expect(result.success).toBe(true);
		expect(result.editedText).toBe("new fixed content");
	});

	it("returns insertedText for cursor-mode edit on success", async () => {
		globalThis.fetch = jest.fn(async () =>
			({
				ok: true,
				status: 200,
				statusText: "OK",
				json: async () => ({
					choices: [{ message: { content: "inserted line" } }],
				}),
			}) as Response,
		);

		const service = new AcpInlineEditService(createMockPlugin());
		const result = await service.editText({
			mode: "cursor",
			notePath: "note.md",
			instruction: "add line",
			cursorContext: {
				beforeCursor: "prefix ",
				afterCursor: " suffix",
				isInbetween: true,
				line: 5,
				column: 7,
			},
		});

		expect(result.success).toBe(true);
		expect(result.insertedText).toBe("inserted line");
	});

	it("returns a clarification when the API asks a question", async () => {
		globalThis.fetch = jest.fn(async () =>
			({
				ok: true,
				status: 200,
				statusText: "OK",
				json: async () => ({
					choices: [{ message: { content: "Could you please specify which part to edit?" } }],
				}),
			}) as Response,
		);

		const service = new AcpInlineEditService(createMockPlugin());
		const result = await service.editText({
			mode: "selection",
			notePath: "note.md",
			selectedText: "text",
			instruction: "fix it",
		});

		expect(result.success).toBe(true);
		expect(result.clarification).toContain("which part");
	});

	it("continueConversation returns edited result after multi-turn", async () => {
		let callCount = 0;
		globalThis.fetch = jest.fn(async () => {
			callCount++;
			return {
				ok: true,
				status: 200,
				statusText: "OK",
				json: async () => ({
					choices: [{
						message: {
							content: callCount === 1
								? "Could you clarify which function to update?"
								: "Updated function calculateTotal to include tax",
						},
					}],
				}),
			} as Response;
		});

		const service = new AcpInlineEditService(createMockPlugin());
		const firstResult = await service.editText({
			mode: "selection",
			notePath: "note.md",
			selectedText: "function calculateTotal() {}",
			instruction: "add tax",
		});

		expect(firstResult.success).toBe(true);
		expect(firstResult.clarification).toBeTruthy();

		const secondResult = await service.continueConversation("calculate.js");
		expect(secondResult.success).toBe(true);
		expect(secondResult.editedText).toContain("calculateTotal");
	});

	it("returns an error when API key is missing", async () => {
		globalThis.fetch = jest.fn();
		const service = new AcpInlineEditService(createMockPlugin({ apiKey: "" }));
		const result = await service.editText({
			mode: "selection",
			notePath: "note.md",
			selectedText: "text",
			instruction: "fix it",
		});

		expect(result.success).toBe(false);
		expect(result.error).toContain("No API key configured");
	});

	it("returns an error when the API returns a failure response", async () => {
		globalThis.fetch = jest.fn(async () =>
			({
				ok: false,
				status: 429,
				statusText: "Too Many Requests",
				text: async () => "Rate limited",
			}) as Response,
		);

		const service = new AcpInlineEditService(createMockPlugin());
		const result = await service.editText({
			mode: "selection",
			notePath: "note.md",
			selectedText: "text",
			instruction: "fix it",
		});

		expect(result.success).toBe(false);
		expect(result.error).toBe("Inline edit API error 429: Rate limited");
	});

	it("returns an error when fetch throws", async () => {
		globalThis.fetch = jest.fn(async () => {
			throw new Error("Network failure");
		});

		const service = new AcpInlineEditService(createMockPlugin());
		const result = await service.editText({
			mode: "selection",
			notePath: "note.md",
			selectedText: "text",
			instruction: "fix it",
		});

		expect(result.success).toBe(false);
		expect(result.error).toContain("Network failure");
	});

	it("returns cancellation error when cancelled before completion", async () => {
		globalThis.fetch = jest.fn(
			(_url: string | URL | globalThis.Request, init?: RequestInit) =>
				new Promise((_resolve, reject) => {
					const signal = init?.signal;
					if (!signal) return;
					if (signal.aborted) {
						reject(new Error("AbortError"));
						return;
					}
					signal.addEventListener("abort", () => {
						const abortError = new Error("The operation was aborted");
						(abortError as Error & { name?: string }).name = "AbortError";
						reject(abortError);
					});
				}),
		) as typeof globalThis.fetch;

		const service = new AcpInlineEditService(createMockPlugin());
		const pending = service.editText({
			mode: "selection",
			notePath: "note.md",
			selectedText: "text",
			instruction: "fix it",
		});
		service.cancel();
		const result = await pending;

		expect(result.success).toBe(false);
		expect(result.error).toContain("cancelled");
	});

	it("resetConversation does not throw", () => {
		const service = new AcpInlineEditService(createMockPlugin());
		expect(() => service.resetConversation()).not.toThrow();
	});

	it("cancel does not throw", () => {
		const service = new AcpInlineEditService(createMockPlugin());
		expect(() => service.cancel()).not.toThrow();
	});
});

describe("parseReplyKind (via service classification)", () => {
	let originalFetch: typeof globalThis.fetch;

	beforeEach(() => {
		originalFetch = globalThis.fetch;
	});

	afterEach(() => {
		jest.useRealTimers();
		globalThis.fetch = originalFetch;
	});

	// -- Instruction refine tests --

	it("marked RESULT with ternary expression is classified as result", async () => {
		globalThis.fetch = jest.fn(async () =>
			({
				ok: true,
				status: 200,
				statusText: "OK",
				json: async () => ({
					choices: [{
						message: {
							content: "RESULT\nconst value = a ? b : c",
						},
					}],
				}),
			}) as Response,
		);

		const service = new AcpInstructionRefineService(createMockPlugin());
		const result = await service.refineInstruction("test", "");

		expect(result.success).toBe(true);
		expect(result.refinedInstruction).toBe("const value = a ? b : c");
		expect(result.clarification).toBeUndefined();
	});

	it("marked CLARIFICATION asks a question", async () => {
		globalThis.fetch = jest.fn(async () =>
			({
				ok: true,
				status: 200,
				statusText: "OK",
				json: async () => ({
					choices: [{
						message: {
							content: "CLARIFICATION\nWhat should I edit?",
						},
					}],
				}),
			}) as Response,
		);

		const service = new AcpInstructionRefineService(createMockPlugin());
		const result = await service.refineInstruction("test", "");

		expect(result.success).toBe(true);
		expect(result.clarification).toBe("What should I edit?");
		expect(result.refinedInstruction).toBeUndefined();
	});

	it("marked CLARIFICATION without question mark", async () => {
		globalThis.fetch = jest.fn(async () =>
			({
				ok: true,
				status: 200,
				statusText: "OK",
				json: async () => ({
					choices: [{
						message: {
							content: "CLARIFICATION\nPlease provide more details",
						},
					}],
				}),
			}) as Response,
		);

		const service = new AcpInstructionRefineService(createMockPlugin());
		const result = await service.refineInstruction("test", "");

		expect(result.success).toBe(true);
		expect(result.clarification).toBe("Please provide more details");
	});

	it("marked RESULT with quoted question text is still result", async () => {
		globalThis.fetch = jest.fn(async () =>
			({
				ok: true,
				status: 200,
				statusText: "OK",
				json: async () => ({
					choices: [{
						message: {
							content: 'RESULT\nShould I use "a ? b : c" here?',
						},
					}],
				}),
			}) as Response,
		);

		const service = new AcpInstructionRefineService(createMockPlugin());
		const result = await service.refineInstruction("test", "");

		expect(result.success).toBe(true);
		expect(result.refinedInstruction).toContain("a ? b : c");
	});

	it("empty RESULT body returns error", async () => {
		globalThis.fetch = jest.fn(async () =>
			({
				ok: true,
				status: 200,
				statusText: "OK",
				json: async () => ({
					choices: [{
						message: { content: "RESULT\n" },
					}],
				}),
			}) as Response,
		);

		const service = new AcpInstructionRefineService(createMockPlugin());
		const result = await service.refineInstruction("test", "");

		expect(result.success).toBe(false);
		expect(result.error).toContain("Empty RESULT/CLARIFICATION body");
	});

	it("empty CLARIFICATION body returns error", async () => {
		globalThis.fetch = jest.fn(async () =>
			({
				ok: true,
				status: 200,
				statusText: "OK",
				json: async () => ({
					choices: [{
						message: { content: "CLARIFICATION\n" },
					}],
				}),
			}) as Response,
		);

		const service = new AcpInstructionRefineService(createMockPlugin());
		const result = await service.refineInstruction("test", "");

		expect(result.success).toBe(false);
		expect(result.error).toContain("Empty RESULT/CLARIFICATION body");
	});

	it("unmarked clarification phrase uses fallback (no ?)", async () => {
		globalThis.fetch = jest.fn(async () =>
			({
				ok: true,
				status: 200,
				statusText: "OK",
				json: async () => ({
					choices: [{
						message: {
							content: "Could you provide more context for the task?",
						},
					}],
				}),
			}) as Response,
		);

		const service = new AcpInstructionRefineService(createMockPlugin());
		const result = await service.refineInstruction("test", "");

		expect(result.success).toBe(true);
		expect(result.clarification).toBeTruthy();
	});

	it("unmarked result without question marks or keywords", async () => {
		globalThis.fetch = jest.fn(async () =>
			({
				ok: true,
				status: 200,
				statusText: "OK",
				json: async () => ({
					choices: [{
						message: {
							content: "Refactored the code to use async/await",
						},
					}],
				}),
			}) as Response,
		);

		const service = new AcpInstructionRefineService(createMockPlugin());
		const result = await service.refineInstruction("test", "");

		expect(result.success).toBe(true);
		expect(result.refinedInstruction).toBe("Refactored the code to use async/await");
	});

	// -- Inline edit tests --

	it("inline: marked RESULT with optional chaining is result", async () => {
		globalThis.fetch = jest.fn(async () =>
			({
				ok: true,
				status: 200,
				statusText: "OK",
				json: async () => ({
					choices: [{
						message: {
							content: "RESULT\nobj?.prop?.nested ?? defaultValue",
						},
					}],
				}),
			}) as Response,
		);

		const service = new AcpInlineEditService(createMockPlugin());
		const result = await service.editText({
			mode: "cursor",
			notePath: "test.md",
			instruction: "add optional chaining",
			cursorContext: { beforeCursor: "", afterCursor: "", isInbetween: true },
		});

		expect(result.success).toBe(true);
		expect(result.insertedText).toBe("obj?.prop?.nested ?? defaultValue");
	});

	it("inline: unmarked question without keywords is result (not ?-based)", async () => {
		// "What is" alone does NOT match any fallback phrase, so it should be result
		globalThis.fetch = jest.fn(async () =>
			({
				ok: true,
				status: 200,
				statusText: "OK",
				json: async () => ({
					choices: [{
						message: {
							content: "Here is the updated code with the fix",
						},
					}],
				}),
			}) as Response,
		);

		const service = new AcpInlineEditService(createMockPlugin());
		const result = await service.editText({
			mode: "selection",
			notePath: "test.md",
			selectedText: "old",
			instruction: "fix it",
		});

		expect(result.success).toBe(true);
		expect(result.editedText).toBe("Here is the updated code with the fix");
	});

	// -- DS2: Inline continuation context paths --

	it("inline: continuation sends contextFiles in the payload", async () => {
		let callCount = 0;
		let secondRequestBody: string | undefined;
		globalThis.fetch = jest.fn(async (_url, init) => {
			callCount++;
			if (callCount === 2) {
				secondRequestBody = init?.body as string;
			}
			return {
				ok: true,
				status: 200,
				statusText: "OK",
				json: async () => ({
					choices: [{
						message: {
							content: callCount === 1
								? "CLARIFICATION\nWhich part should I edit?"
								: "RESULT\nUpdated code",
						},
					}],
				}),
			} as Response;
		});

		const service = new AcpInlineEditService(createMockPlugin());
		const firstResult = await service.editText({
			mode: "selection",
			notePath: "note.md",
			selectedText: "old content",
			instruction: "fix it",
		});
		expect(firstResult.success).toBe(true);
		expect(firstResult.clarification).toBeTruthy();

		const secondResult = await service.continueConversation(
			"add validation",
			["src/validate.ts", "src/types.ts"],
		);
		expect(secondResult.success).toBe(true);

		// Verify payload contains context files
		const parsed = JSON.parse(secondRequestBody!);
		const lastUserMsg = parsed.messages[parsed.messages.length - 1];
		expect(lastUserMsg.role).toBe("user");
		expect(lastUserMsg.content).toContain("add validation");
		expect(lastUserMsg.content).toContain("src/validate.ts");
		expect(lastUserMsg.content).toContain("src/types.ts");
		expect(lastUserMsg.content.match(/add validation/g)).toHaveLength(1);
		expect(lastUserMsg.content.match(/src\/validate\.ts/g)).toHaveLength(1);
		expect(lastUserMsg.content.match(/src\/types\.ts/g)).toHaveLength(1);
		// No file content loading
		expect(lastUserMsg.content).not.toContain("import ");

		// Earlier committed history is present
		expect(parsed.messages.length).toBeGreaterThan(2);
	});

	it("inline: continuation without contextFiles has no context section", async () => {
		let callCount = 0;
		let secondRequestBody: string | undefined;
		globalThis.fetch = jest.fn(async (_url, init) => {
			callCount++;
			if (callCount === 2) {
				secondRequestBody = init?.body as string;
			}
			return {
				ok: true,
				status: 200,
				statusText: "OK",
				json: async () => ({
					choices: [{
						message: {
							content: callCount === 1
								? "CLARIFICATION\nWhich part?"
								: "RESULT\nUpdated",
						},
					}],
				}),
			} as Response;
		});

		const service = new AcpInlineEditService(createMockPlugin());
		await service.editText({
			mode: "selection",
			notePath: "note.md",
			selectedText: "old",
			instruction: "fix",
		});

		await service.continueConversation("just fix it");

		const parsed = JSON.parse(secondRequestBody!);
		const lastUserMsg = parsed.messages[parsed.messages.length - 1];
		expect(lastUserMsg.role).toBe("user");
		expect(lastUserMsg.content).toBe("just fix it");
	});

	// -- DS3: Transactional continuation history --

	describe("transactional continuation history", () => {
		let originalFetch: typeof globalThis.fetch;

		beforeEach(() => {
			originalFetch = globalThis.fetch;
		});

		afterEach(() => {
			jest.useRealTimers();
			globalThis.fetch = originalFetch;
		});

		it("inline: HTTP 429 then retry leaves no orphan turn", async () => {
			let callCount = 0;
			let retryRequestBody: string | undefined;
			globalThis.fetch = jest.fn(async (_url, init) => {
				callCount++;
				if (callCount === 1) {
					return {
						ok: true,
						status: 200,
						statusText: "OK",
						json: async () => ({
							choices: [{ message: { content: "CLARIFICATION\nWhat to edit?" } }],
						}),
					} as Response;
				}
				if (callCount === 2) {
					retryRequestBody = init?.body as string;
					return {
						ok: false,
						status: 429,
						statusText: "Too Many Requests",
						text: async () => "Rate limited",
					} as Response;
				}
				retryRequestBody = init?.body as string;
				return {
					ok: true,
					status: 200,
					statusText: "OK",
					json: async () => ({
						choices: [{ message: { content: "RESULT\nFixed" } }],
					}),
				} as Response;
			});

			const service = new AcpInlineEditService(createMockPlugin());
			await service.editText({
				mode: "selection",
				notePath: "n.md",
				selectedText: "x",
				instruction: "fix",
			});

			const failResult = await service.continueConversation("retry msg");
			expect(failResult.success).toBe(false);
			expect(failResult.error).toContain("429");

			const retryResult = await service.continueConversation("retry msg");
			expect(retryResult.success).toBe(true);

			const parsed = JSON.parse(retryRequestBody!);
			const userTurns = parsed.messages.filter((m: any) => m.role === "user" && m.content.includes("retry msg"));
			expect(userTurns).toHaveLength(1);
		});

		it("inline: empty response then retry leaves no orphan turn", async () => {
			let callCount = 0;
			let retryRequestBody: string | undefined;
			globalThis.fetch = jest.fn(async (
				_url?: string | URL | globalThis.Request,
				init?: RequestInit,
			) => {
				callCount++;
				if (callCount === 1) {
					return {
						ok: true,
						status: 200,
						statusText: "OK",
						json: async () => ({
							choices: [{ message: { content: "CLARIFICATION\nWhich?" } }],
						}),
					} as Response;
				}
				if (callCount === 2) {
					return {
						ok: true,
						status: 200,
						statusText: "OK",
						json: async () => ({
							choices: [{ message: { content: "" } }],
						}),
					} as Response;
				}
				retryRequestBody = init?.body as string;
				return {
					ok: true,
					status: 200,
					statusText: "OK",
					json: async () => ({
						choices: [{ message: { content: "RESULT\nFixed" } }],
					}),
				} as Response;
			});

			const service = new AcpInlineEditService(createMockPlugin());
			await service.editText({
				mode: "selection",
				notePath: "n.md",
				selectedText: "x",
				instruction: "fix",
			});

			await service.continueConversation("try");
			const successResult = await service.continueConversation("try");
			expect(successResult.success).toBe(true);

			const parsed = JSON.parse(retryRequestBody!);
			const userTurns = parsed.messages.filter((m: any) => m.role === "user" && m.content.includes("try"));
			expect(userTurns).toHaveLength(1);
		});

		it("inline: multi-turn history preserves ordering", async () => {
			const responses = [
				"CLARIFICATION\nWhich file?",
				"CLARIFICATION\nWhat to do?",
				"RESULT\nFinal edit",
			];
			let callCount = 0;
			globalThis.fetch = jest.fn(async () => {
				const r = responses[callCount] ?? "RESULT\nDone";
				callCount++;
				return {
					ok: true,
					status: 200,
					statusText: "OK",
					json: async () => ({
						choices: [{ message: { content: r } }],
					}),
				} as Response;
			});

			const service = new AcpInlineEditService(createMockPlugin());
			await service.editText({
				mode: "selection",
				notePath: "n.md",
				selectedText: "x",
				instruction: "start",
			});

			await service.continueConversation("auth.js");
			const result = await service.continueConversation("add validation");

			const fetchMock = globalThis.fetch as jest.Mock;
			const lastInit = fetchMock.mock.calls[2][1] as RequestInit;
			const parsed = JSON.parse(lastInit.body as string);
			const userMsgs = parsed.messages.filter((m: any) => m.role === "user");
			expect(userMsgs.map((m: any) => m.content)).toEqual([
				expect.stringContaining("start"),
				expect.stringContaining("auth.js"),
				expect.stringContaining("add validation"),
			]);

			expect(result.success).toBe(true);
			expect(result.editedText).toBe("Final edit");
		});

		it("refine: HTTP 429 then retry leaves no orphan turn", async () => {
			let callCount = 0;
			let retryRequestBody: string | undefined;
			globalThis.fetch = jest.fn(async (_url, init) => {
				callCount++;
				if (callCount === 1) {
					return {
						ok: true,
						status: 200,
						statusText: "OK",
						json: async () => ({
							choices: [{ message: { content: "CLARIFICATION\nWhat to clarify?" } }],
						}),
					} as Response;
				}
				if (callCount === 2) {
					retryRequestBody = init?.body as string;
					return {
						ok: false,
						status: 429,
						statusText: "Too Many Requests",
						text: async () => "Rate limited",
					} as Response;
				}
				retryRequestBody = init?.body as string;
				return {
					ok: true,
					status: 200,
					statusText: "OK",
					json: async () => ({
						choices: [{ message: { content: "RESULT\nRefined" } }],
					}),
				} as Response;
			});

			const service = new AcpInstructionRefineService(createMockPlugin());
			await service.refineInstruction("fix auth", "");

			const failResult = await service.continueConversation("retry msg");
			expect(failResult.success).toBe(false);
			expect(failResult.error).toContain("429");

			const retryResult = await service.continueConversation("retry msg");
			expect(retryResult.success).toBe(true);

			const parsed = JSON.parse(retryRequestBody!);
			const userTurns = parsed.messages.filter((m: any) => m.role === "user" && m.content.includes("retry msg"));
			expect(userTurns).toHaveLength(1);
		});

		it("refine: empty response then retry leaves no orphan turn", async () => {
			let callCount = 0;
			let retryRequestBody: string | undefined;
			globalThis.fetch = jest.fn(async (_url, init) => {
				callCount++;
				if (callCount === 1) {
					return {
						ok: true,
						status: 200,
						statusText: "OK",
						json: async () => ({
							choices: [{ message: { content: "CLARIFICATION\nWhich?" } }],
						}),
					} as Response;
				}
				if (callCount === 2) {
					retryRequestBody = init?.body as string;
					return {
						ok: true,
						status: 200,
						statusText: "OK",
						json: async () => ({
							choices: [{ message: { content: "" } }],
						}),
					} as Response;
				}
				retryRequestBody = init?.body as string;
				return {
					ok: true,
					status: 200,
					statusText: "OK",
					json: async () => ({
						choices: [{ message: { content: "RESULT\nRefined" } }],
					}),
				} as Response;
			});

			const service = new AcpInstructionRefineService(createMockPlugin());
			await service.refineInstruction("fix auth", "");

			await service.continueConversation("try");
			const successResult = await service.continueConversation("try");
			expect(successResult.success).toBe(true);

			const parsed = JSON.parse(retryRequestBody!);
			const userTurns = parsed.messages.filter((m: any) => m.role === "user" && m.content.includes("try"));
			expect(userTurns).toHaveLength(1);
		});

		it("refine: thrown network error then retry leaves no orphan turn", async () => {
			let callCount = 0;
			let retryRequestBody: string | undefined;
			globalThis.fetch = jest.fn(async (_url, init) => {
				callCount++;
				if (callCount === 1) {
					return {
						ok: true,
						status: 200,
						statusText: "OK",
						json: async () => ({
							choices: [{ message: { content: "CLARIFICATION\nWhat?" } }],
						}),
					} as Response;
				}
				if (callCount === 2) {
					retryRequestBody = init?.body as string;
					throw new Error("Network failure");
				}
				retryRequestBody = init?.body as string;
				return {
					ok: true,
					status: 200,
					statusText: "OK",
					json: async () => ({
						choices: [{ message: { content: "RESULT\nRefined" } }],
					}),
				} as Response;
			});

			const service = new AcpInstructionRefineService(createMockPlugin());
			await service.refineInstruction("fix auth", "");

			const failResult = await service.continueConversation("retry");
			expect(failResult.success).toBe(false);
			expect(failResult.error).toContain("Network failure");

			const retryResult = await service.continueConversation("retry");
			expect(retryResult.success).toBe(true);

			const parsed = JSON.parse(retryRequestBody!);
			const userTurns = parsed.messages.filter((m: any) => m.role === "user" && m.content.includes("retry"));
			expect(userTurns).toHaveLength(1);
		});

		it("refine: multi-turn history preserves ordering", async () => {
			const responses = [
				"CLARIFICATION\nWhat to fix?",
				"CLARIFICATION\nWhich file?",
				"RESULT\nRefined instruction",
			];
			let callCount = 0;
			globalThis.fetch = jest.fn(async () => {
				const r = responses[callCount] ?? "RESULT\nDone";
				callCount++;
				return {
					ok: true,
					status: 200,
					statusText: "OK",
					json: async () => ({
						choices: [{ message: { content: r } }],
					}),
				} as Response;
			});

			const service = new AcpInstructionRefineService(createMockPlugin());
			await service.refineInstruction("fix auth", "");

			await service.continueConversation("fix login");
			const result = await service.continueConversation("add JWT");

			const fetchMock = globalThis.fetch as jest.Mock;
			const lastInit = fetchMock.mock.calls[2][1] as RequestInit;
			const parsed = JSON.parse(lastInit.body as string);
			const userMsgs = parsed.messages.filter((m: any) => m.role === "user");
			expect(userMsgs.map((m: any) => m.content)).toEqual([
				expect.stringContaining("fix auth"),
				expect.stringContaining("fix login"),
				expect.stringContaining("add JWT"),
			]);

			expect(result.success).toBe(true);
			expect(result.refinedInstruction).toBe("Refined instruction");
		});
	});
});

describe("DS1-DS5 final review regressions", () => {
	let originalFetch: typeof globalThis.fetch;

	beforeEach(() => {
		originalFetch = globalThis.fetch;
	});

	afterEach(() => {
		jest.useRealTimers();
		globalThis.fetch = originalFetch;
	});

	it("preserves the task-specific max token limits", async () => {
		const responses = [
			"Generated title",
			"CLARIFICATION\nWhich file?",
			"RESULT\nRefined instruction",
			"CLARIFICATION\nWhich section?",
			"RESULT\nEdited text",
		];
		const requestBodies: Array<Record<string, unknown>> = [];
		let callCount = 0;
		globalThis.fetch = jest.fn(async (_url, init) => {
			requestBodies.push(JSON.parse(init?.body as string));
			const content = responses[callCount++] ?? "RESULT\nDone";
			return {
				ok: true,
				status: 200,
				statusText: "OK",
				json: async () => ({ choices: [{ message: { content } }] }),
			} as Response;
		});

		const titleService = new AcpTitleGenerationService(createMockPlugin());
		await titleService.generateTitle("conv", "Generate a title", jest.fn());

		const refineService = new AcpInstructionRefineService(createMockPlugin());
		await refineService.refineInstruction("fix auth", "");
		await refineService.continueConversation("auth.ts");

		const inlineService = new AcpInlineEditService(createMockPlugin());
		await inlineService.editText({
			mode: "selection",
			notePath: "note.md",
			selectedText: "old",
			instruction: "edit",
		});
		await inlineService.continueConversation("the first section");

		expect(requestBodies.map((body) => body.max_tokens)).toEqual([
			30,
			512,
			512,
			2048,
			2048,
		]);
	});

	it("preserves leading indentation in a marked inline RESULT", async () => {
		globalThis.fetch = jest.fn(async () => ({
			ok: true,
			status: 200,
			statusText: "OK",
			json: async () => ({
				choices: [{
					message: {
						content: "RESULT\n    const value = 1;\n        return value;",
					},
				}],
			}),
		}) as Response);

		const service = new AcpInlineEditService(createMockPlugin());
		const result = await service.editText({
			mode: "selection",
			notePath: "note.md",
			selectedText: "old",
			instruction: "preserve indentation",
		});

		expect(result.success).toBe(true);
		expect(result.editedText).toBe(
			"    const value = 1;\n        return value;",
		);
	});

	it("treats malformed chat-completion payloads as empty", () => {
		expect(parseChatCompletionResponse(null)).toBe("");
		expect(parseChatCompletionResponse({ choices: "invalid" })).toBe("");
		expect(parseChatCompletionResponse({ choices: [null] })).toBe("");
		expect(parseChatCompletionResponse({
			choices: [{ message: { content: 123 } }],
		})).toBe("");
	});

	it("inline empty marked continuation does not poison retry history", async () => {
		const responses = [
			"CLARIFICATION\nWhich section?",
			"RESULT\n",
			"RESULT\nFixed",
		];
		let callCount = 0;
		let retryBody: Record<string, any> | undefined;
		globalThis.fetch = jest.fn(async (_url, init) => {
			if (callCount === 2) {
				retryBody = JSON.parse(init?.body as string);
			}
			const content = responses[callCount++] ?? "RESULT\nDone";
			return {
				ok: true,
				status: 200,
				statusText: "OK",
				json: async () => ({ choices: [{ message: { content } }] }),
			} as Response;
		});

		const service = new AcpInlineEditService(createMockPlugin());
		await service.editText({
			mode: "selection",
			notePath: "note.md",
			selectedText: "old",
			instruction: "edit",
		});

		const failed = await service.continueConversation("first section");
		expect(failed.success).toBe(false);
		const retried = await service.continueConversation("first section");
		expect(retried.success).toBe(true);

		const matchingTurns = retryBody!.messages.filter(
			(message: any) => message.role === "user" && message.content.includes("first section"),
		);
		expect(matchingTurns).toHaveLength(1);
	});

	it("refine empty marked continuation does not poison retry history", async () => {
		const responses = [
			"CLARIFICATION\nWhich file?",
			"CLARIFICATION\n",
			"RESULT\nRefined",
		];
		let callCount = 0;
		let retryBody: Record<string, any> | undefined;
		globalThis.fetch = jest.fn(async (_url, init) => {
			if (callCount === 2) {
				retryBody = JSON.parse(init?.body as string);
			}
			const content = responses[callCount++] ?? "RESULT\nDone";
			return {
				ok: true,
				status: 200,
				statusText: "OK",
				json: async () => ({ choices: [{ message: { content } }] }),
			} as Response;
		});

		const service = new AcpInstructionRefineService(createMockPlugin());
		await service.refineInstruction("fix auth", "");

		const failed = await service.continueConversation("auth.ts");
		expect(failed.success).toBe(false);
		const retried = await service.continueConversation("auth.ts");
		expect(retried.success).toBe(true);

		const matchingTurns = retryBody!.messages.filter(
			(message: any) => message.role === "user" && message.content.includes("auth.ts"),
		);
		expect(matchingTurns).toHaveLength(1);
	});

	it("post-fetch cancellation does not commit inline continuation history", async () => {
		let service: AcpInlineEditService;
		let callCount = 0;
		globalThis.fetch = jest.fn(async () => {
			callCount++;
			return {
				ok: true,
				status: 200,
				statusText: "OK",
				json: async () => {
					if (callCount === 2) service.cancel();
					return {
						choices: [{
							message: {
								content: callCount === 1
									? "CLARIFICATION\nWhich section?"
									: "RESULT\nFixed",
							},
						}],
					};
				},
			} as Response;
		});

		service = new AcpInlineEditService(createMockPlugin());
		await service.editText({
			mode: "selection",
			notePath: "note.md",
			selectedText: "old",
			instruction: "edit",
		});
		const committedBefore = (service as any).conversationHistory.slice();

		const result = await service.continueConversation("first section");

		expect(result.success).toBe(false);
		expect(result.error).toContain("cancelled");
		expect((service as any).conversationHistory).toEqual(committedBefore);
	});

	it("post-fetch cancellation does not commit refine continuation history", async () => {
		let service: AcpInstructionRefineService;
		let callCount = 0;
		globalThis.fetch = jest.fn(async () => {
			callCount++;
			return {
				ok: true,
				status: 200,
				statusText: "OK",
				json: async () => {
					if (callCount === 2) service.cancel();
					return {
						choices: [{
							message: {
								content: callCount === 1
									? "CLARIFICATION\nWhich file?"
									: "RESULT\nRefined",
							},
						}],
					};
				},
			} as Response;
		});

		service = new AcpInstructionRefineService(createMockPlugin());
		await service.refineInstruction("fix auth", "");
		const committedBefore = (service as any).conversationHistory.slice();

		const result = await service.continueConversation("auth.ts");

		expect(result.success).toBe(false);
		expect(result.error).toContain("cancelled");
		expect((service as any).conversationHistory).toEqual(committedBefore);
	});

	it("an earlier request timeout aborts only its captured controller", async () => {
		jest.useFakeTimers();
		globalThis.fetch = jest.fn((_url, init) =>
			new Promise((_resolve, reject) => {
				init?.signal?.addEventListener("abort", () => {
					const error = new Error("aborted");
					error.name = "AbortError";
					reject(error);
				});
			}),
		) as typeof globalThis.fetch;

		const firstController = new AbortController();
		const secondController = new AbortController();
		const requestOptions = {
			model: "deepseek-v4-flash",
			messages: [{ role: "user", content: "test" }],
			temperature: 0.3,
			errorLabel: "Test",
		};

		const first = sendDeepSeekRequest(
			{ ...requestOptions, timeoutMs: 10 },
			"sk-test",
			"",
			firstController,
			jest.fn(),
		);
		jest.advanceTimersByTime(5);
		const second = sendDeepSeekRequest(
			{ ...requestOptions, timeoutMs: 20 },
			"sk-test",
			"",
			secondController,
			jest.fn(),
		);

		jest.advanceTimersByTime(5);
		expect(firstController.signal.aborted).toBe(true);
		expect(secondController.signal.aborted).toBe(false);
		await expect(first).rejects.toMatchObject({ name: "AbortError" });

		secondController.abort();
		await expect(second).rejects.toMatchObject({ name: "AbortError" });
	});
});
