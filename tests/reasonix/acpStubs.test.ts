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

function createMockPlugin(opts?: {
	apiKey?: string;
	model?: string;
	titleGenerationModel?: string;
	baseUrl?: string;
}) {
	const {
		apiKey = "sk-test-key",
		model = "deepseek-v4-flash",
		titleGenerationModel = "",
		baseUrl = "",
	} = opts ?? {};

	return {
		settings: {
			providerConfigs: {
				reasonix: { apiKey, model, baseUrl },
			},
			titleGenerationModel,
			enableAutoTitleGeneration: true,
		},
	} as any;
}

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
		expect(result.error).toContain("429");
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
		expect(result.error).toContain("429");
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
