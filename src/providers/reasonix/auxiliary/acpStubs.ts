/**
 * ACP-compatible services for features that previously used the V1 SDK.
 *
 * Title generation, instruction refinement, and inline edit now use direct
 * HTTP calls because the Reasonix ACP binary does not expose dedicated endpoints.
 */

import type ClaudianPlugin from "../../../main";
import type {
	InlineEditMode,
	TitleGenerationService,
	TitleGenerationCallback,
	InstructionRefineService,
	InlineEditService,
	InlineEditRequest,
	InlineEditResult,
	RefineProgressCallback,
} from "../../../core/providers/types";
import { getProviderConfig } from "../../../core/providers/providerConfig";
import type { InstructionRefineResult } from "../../../core/types";
import { AcpClient } from "../runtime/acpClient";

// ---------------------------------------------------------------------------
// Title Generation
// ---------------------------------------------------------------------------

export class AcpTitleGenerationService implements TitleGenerationService {
	private cancelled = false;
	private abortController: AbortController | null = null;
	private plugin: ClaudianPlugin;

	constructor(plugin: ClaudianPlugin) {
		this.plugin = plugin;
	}

	async generateTitle(
		conversationId: string,
		userMessage: string,
		callback: TitleGenerationCallback,
	): Promise<void> {
		this.cancelled = false;

		const settings = this.plugin.settings as Record<string, unknown>;
		const providerConfig = getProviderConfig(settings, "reasonix");
		const apiKey = typeof providerConfig.apiKey === "string"
			? providerConfig.apiKey
			: "";
		if (!apiKey) {
			await callback(conversationId, {
				success: false,
				error: "No API key configured for title generation",
			});
			return;
		}

		const selectedTitleModel = typeof this.plugin.settings.titleGenerationModel === "string"
			? this.plugin.settings.titleGenerationModel
			: "";
		const providerModel = typeof providerConfig.model === "string"
			? providerConfig.model
			: "";
		const model = selectedTitleModel || providerModel || "deepseek-v4-flash";
		const baseUrl = typeof providerConfig.baseUrl === "string" && providerConfig.baseUrl.trim()
			? providerConfig.baseUrl.trim()
			: "https://api.deepseek.com";

		this.abortController = new AbortController();
		const signal = this.abortController.signal;
		let timedOut = false;
		const timeoutId = setTimeout(() => {
			timedOut = true;
			this.abortController?.abort();
		}, 20_000);
		const promptText = userMessage.length > 200
			? `${userMessage.slice(0, 200)}...`
			: userMessage;

		try {
			const response = await fetch(
				`${baseUrl.replace(/\/+$/, "")}/v1/chat/completions`,
				{
					method: "POST",
					headers: {
						Authorization: `Bearer ${apiKey}`,
						"Content-Type": "application/json",
					},
					body: JSON.stringify({
						model,
						messages: [
							{
								role: "system",
								content:
									"Generate a short conversation title. Return only the title text with no quotes, labels, or explanation.",
							},
							{
								role: "user",
								content: promptText,
							},
						],
						max_tokens: 30,
						temperature: 0.3,
					}),
					signal,
				},
			);

			if (this.cancelled) return;

			if (!response.ok) {
				const errorBody = await response.text().catch(() => "");
				const suffix = errorBody ? `: ${errorBody.slice(0, 200)}` : "";
				await callback(conversationId, {
					success: false,
					error: `Title generation API error ${response.status} ${response.statusText}${suffix}`,
				});
				return;
			}

			const payload = (await response.json()) as {
				choices?: Array<{ message?: { content?: string } }>;
			};
			const rawTitle = payload.choices?.[0]?.message?.content?.trim() ?? "";
			if (!rawTitle) {
				await callback(conversationId, {
					success: false,
					error: "Empty title returned by API",
				});
				return;
			}

			let title = rawTitle.replace(/^["'\s]+|["'\s]+$/g, "");
			if (title.length > 80) {
				title = `${title.slice(0, 80)}...`;
			}

			await callback(conversationId, { success: true, title });
		} catch (error: unknown) {
			if (this.cancelled) return;
			if (
				typeof error === "object" &&
				error !== null &&
				"name" in error &&
				error.name === "AbortError"
			) {
				if (timedOut) {
					await callback(conversationId, {
						success: false,
						error: "Title generation timed out after 20 seconds",
					});
				}
				return;
			}

			const message = error instanceof Error ? error.message : String(error);
			await callback(conversationId, {
				success: false,
				error: `Title generation failed: ${message}`,
			});
		} finally {
			clearTimeout(timeoutId);
			this.abortController = null;
		}
	}

	cancel(): void {
		this.cancelled = true;
		this.abortController?.abort();
		this.abortController = null;
	}
}

// ---------------------------------------------------------------------------
// Instruction Refinement
// ---------------------------------------------------------------------------

export class AcpInstructionRefineService implements InstructionRefineService {
	private cancelled = false;
	private abortController: AbortController | null = null;
	private plugin: ClaudianPlugin;
	// Store conversation history for multi-turn refinement
	private conversationHistory: Array<{ role: string; content: string }> = [];

	constructor(plugin: ClaudianPlugin) {
		this.plugin = plugin;
	}

	resetConversation(): void {
		this.conversationHistory = [];
	}

	/**
	 * Classify the API reply as a refined instruction or a clarifying question.
	 * Uses a heuristic: presence of "?" combined with clarification-related keywords.
	 * The system prompt instructs the model to return only the refined instruction
	 * without commentary, so false positives are rare.
	 */
	private classifyReply(reply: string): InstructionRefineResult {
		const clarificationIndicators = [
			"?", "clarify", "what do you mean", "could you", "please specify",
			"more context", "more information", "what exactly", "which file",
			"what kind", "can you provide",
		];
		const lower = reply.toLowerCase();
		const isClarification =
			reply.includes("?") &&
			clarificationIndicators.some((ind) => lower.includes(ind));

		if (isClarification) {
			return { success: true, clarification: reply };
		}
		return { success: true, refinedInstruction: reply };
	}

	async refineInstruction(
		rawInstruction: string,
		_existingInstructions: string,
		_onProgress?: RefineProgressCallback,
	): Promise<InstructionRefineResult> {
		this.cancelled = false;
		this.conversationHistory = [];

		const settings = this.plugin.settings as Record<string, unknown>;
		const providerConfig = getProviderConfig(settings, "reasonix");
		const apiKey =
			typeof providerConfig.apiKey === "string" ? providerConfig.apiKey : "";
		if (!apiKey) {
			return { success: false, error: "No API key configured for instruction refinement" };
		}

		const model =
			typeof providerConfig.model === "string" && providerConfig.model
				? providerConfig.model
				: "deepseek-v4-flash";
		const baseUrl =
			typeof providerConfig.baseUrl === "string" && providerConfig.baseUrl.trim()
				? providerConfig.baseUrl.trim()
				: "https://api.deepseek.com";

		this.abortController = new AbortController();
		const signal = this.abortController.signal;
		let timedOut = false;
		const timeoutId = setTimeout(() => {
			timedOut = true;
			this.abortController?.abort();
		}, 30_000);

		try {
			const userMsg = `Please refine the following instruction for a coding agent:\n\n${rawInstruction}`;
			this.conversationHistory.push({ role: "user", content: userMsg });

			const response = await fetch(
				`${baseUrl.replace(/\/+$/, "")}/v1/chat/completions`,
				{
					method: "POST",
					headers: {
						Authorization: `Bearer ${apiKey}`,
						"Content-Type": "application/json",
					},
					body: JSON.stringify({
						model,
						messages: [
							{
								role: "system",
								content:
									"You are an instruction refinement assistant. Your task is to take a raw user instruction for a coding agent and refine it into a clear, specific, actionable request. " +
									"If the instruction is already clear and specific, return the refined instruction without commentary. " +
									"If the instruction is ambiguous or missing critical details, ask a clarifying question instead. " +
									"Return your response as plain text — do not use JSON, labels, or markup.",
							},
							{ role: "user", content: userMsg },
						],
						max_tokens: 512,
						temperature: 0.3,
					}),
					signal,
				},
			);

			if (this.cancelled) return { success: false, error: "Instruction refinement cancelled" };

			if (!response.ok) {
				const errorBody = await response.text().catch(() => "");
				const suffix = errorBody ? `: ${errorBody.slice(0, 200)}` : "";
				return {
					success: false,
					error: `Instruction refinement API error ${response.status}${suffix}`,
				};
			}

			const payload = (await response.json()) as {
				choices?: Array<{ message?: { content?: string } }>;
			};
			const reply = payload.choices?.[0]?.message?.content?.trim() ?? "";

			if (!reply) {
				return { success: false, error: "Empty response from API" };
			}

			this.conversationHistory.push({ role: "assistant", content: reply });

			return this.classifyReply(reply);
		} catch (error: unknown) {
			if (this.cancelled) return { success: false, error: "Instruction refinement cancelled" };
			if (
				typeof error === "object" &&
				error !== null &&
				"name" in error &&
				error.name === "AbortError"
			) {
				if (timedOut) {
					return { success: false, error: "Instruction refinement timed out after 30 seconds" };
				}
				return { success: false, error: "Instruction refinement cancelled" };
			}
			const message = error instanceof Error ? error.message : String(error);
			return { success: false, error: `Instruction refinement failed: ${message}` };
		} finally {
			clearTimeout(timeoutId);
			this.abortController = null;
		}
	}

	async continueConversation(
		message: string,
		_onProgress?: RefineProgressCallback,
	): Promise<InstructionRefineResult> {
		if (this.cancelled) return { success: false, error: "Instruction refinement cancelled" };

		const settings = this.plugin.settings as Record<string, unknown>;
		const providerConfig = getProviderConfig(settings, "reasonix");
		const apiKey =
			typeof providerConfig.apiKey === "string" ? providerConfig.apiKey : "";
		if (!apiKey) {
			return { success: false, error: "No API key configured for instruction refinement" };
		}

		const model =
			typeof providerConfig.model === "string" && providerConfig.model
				? providerConfig.model
				: "deepseek-v4-flash";
		const baseUrl =
			typeof providerConfig.baseUrl === "string" && providerConfig.baseUrl.trim()
				? providerConfig.baseUrl.trim()
				: "https://api.deepseek.com";

		this.abortController = new AbortController();
		const signal = this.abortController.signal;
		let timedOut = false;
		const timeoutId = setTimeout(() => {
			timedOut = true;
			this.abortController?.abort();
		}, 20_000);

		try {
			this.conversationHistory.push({ role: "user", content: message });
			const messages = [
				{
					role: "system" as const,
					content:
						"You are an instruction refinement assistant. Continue the conversation with the user to help refine their instruction. " +
						"If the user has provided enough detail, produce the refined instruction. " +
						"If you still need more information, ask another clarifying question. " +
						"Return your response as plain text — do not use JSON, labels, or markup.",
				},
				...this.conversationHistory.map((m) => ({
					role: m.role as "user" | "assistant",
					content: m.content,
				})),
			];

			const response = await fetch(
				`${baseUrl.replace(/\/+$/, "")}/v1/chat/completions`,
				{
					method: "POST",
					headers: {
						Authorization: `Bearer ${apiKey}`,
						"Content-Type": "application/json",
					},
					body: JSON.stringify({ model, messages, max_tokens: 512, temperature: 0.3 }),
					signal,
				},
			);

			if (this.cancelled) return { success: false, error: "Instruction refinement cancelled" };

			if (!response.ok) {
				const errorBody = await response.text().catch(() => "");
				const suffix = errorBody ? `: ${errorBody.slice(0, 200)}` : "";
				return {
					success: false,
					error: `Instruction refinement API error ${response.status}${suffix}`,
				};
			}

			const payload = (await response.json()) as {
				choices?: Array<{ message?: { content?: string } }>;
			};
			const reply = payload.choices?.[0]?.message?.content?.trim() ?? "";

			if (!reply) {
				return { success: false, error: "Empty response from API" };
			}

			this.conversationHistory.push({ role: "assistant", content: reply });

			return this.classifyReply(reply);
		} catch (error: unknown) {
			// Roll back the user message on failure to keep history coherent
			this.conversationHistory.pop();
			if (this.cancelled) return { success: false, error: "Instruction refinement cancelled" };
			if (
				typeof error === "object" &&
				error !== null &&
				"name" in error &&
				error.name === "AbortError"
			) {
				if (timedOut) {
					return { success: false, error: "Instruction refinement timed out after 20 seconds" };
				}
				return { success: false, error: "Instruction refinement cancelled" };
			}
			const message = error instanceof Error ? error.message : String(error);
			return { success: false, error: `Instruction refinement failed: ${message}` };
		} finally {
			clearTimeout(timeoutId);
			this.abortController = null;
		}
	}

	cancel(): void {
		this.cancelled = true;
		this.abortController?.abort();
		this.abortController = null;
	}
}

// ---------------------------------------------------------------------------
// Inline Edit
// ---------------------------------------------------------------------------

export class AcpInlineEditService implements InlineEditService {
	private cancelled = false;
	private abortController: AbortController | null = null;
	private plugin: ClaudianPlugin;
	// Store conversation history for multi-turn inline edit
	private conversationHistory: Array<{ role: string; content: string }> = [];
	// Remember the original mode and context for prompt construction
	private currentMode: InlineEditMode = "selection";
	private currentNotePath = "";

	constructor(plugin: ClaudianPlugin) {
		this.plugin = plugin;
	}

	resetConversation(): void {
		this.conversationHistory = [];
	}

	async editText(request: InlineEditRequest): Promise<InlineEditResult> {
		this.cancelled = false;
		this.conversationHistory = [];
		this.currentMode = request.mode;
		this.currentNotePath = request.notePath;

		const settings = this.plugin.settings as Record<string, unknown>;
		const providerConfig = getProviderConfig(settings, "reasonix");
		const apiKey =
			typeof providerConfig.apiKey === "string" ? providerConfig.apiKey : "";
		if (!apiKey) {
			return { success: false, error: "No API key configured for inline editing" };
		}

		const model =
			typeof providerConfig.model === "string" && providerConfig.model
				? providerConfig.model
				: "deepseek-v4-flash";

		this.abortController = new AbortController();
		const signal = this.abortController.signal;
		let timedOut = false;
		const timeoutId = setTimeout(() => {
			timedOut = true;
			this.abortController?.abort();
		}, 30_000);

		try {
			const prompt = this.buildEditPrompt(request);
			this.conversationHistory.push({ role: "user", content: prompt });

			const response = await this.callApi(model, signal, prompt);

			if (this.cancelled) return { success: false, error: "Inline edit cancelled" };

			if (!response.ok) {
				const errorBody = await response.text().catch(() => "");
				const suffix = errorBody ? `: ${errorBody.slice(0, 200)}` : "";
				return {
					success: false,
					error: `Inline edit API error ${response.status}${suffix}`,
				};
			}

			const reply = await this.parseReply(response);

			if (!reply) {
				return { success: false, error: "Empty response from API" };
			}

			this.conversationHistory.push({ role: "assistant", content: reply });

			return this.classifyInlineEditReply(reply, request.mode);
		} catch (error: unknown) {
			if (this.cancelled) return { success: false, error: "Inline edit cancelled" };
			if (
				typeof error === "object" &&
				error !== null &&
				"name" in error &&
				error.name === "AbortError"
			) {
				if (timedOut) {
					return { success: false, error: "Inline edit timed out after 30 seconds" };
				}
				return { success: false, error: "Inline edit cancelled" };
			}
			const message = error instanceof Error ? error.message : String(error);
			return { success: false, error: `Inline edit failed: ${message}` };
		} finally {
			clearTimeout(timeoutId);
			this.abortController = null;
		}
	}

	async continueConversation(
		message: string,
		contextFiles?: string[],
	): Promise<InlineEditResult> {
		if (this.cancelled) return { success: false, error: "Inline edit cancelled" };

		const settings = this.plugin.settings as Record<string, unknown>;
		const providerConfig = getProviderConfig(settings, "reasonix");
		const apiKey =
			typeof providerConfig.apiKey === "string" ? providerConfig.apiKey : "";
		if (!apiKey) {
			return { success: false, error: "No API key configured for inline editing" };
		}

		const model =
			typeof providerConfig.model === "string" && providerConfig.model
				? providerConfig.model
				: "deepseek-v4-flash";

		this.abortController = new AbortController();
		const signal = this.abortController.signal;
		let timedOut = false;
		const timeoutId = setTimeout(() => {
			timedOut = true;
			this.abortController?.abort();
		}, 20_000);

		try {
			this.conversationHistory.push({ role: "user", content: message });

			const contextSection =
				contextFiles && contextFiles.length > 0
					? `\n\nContext files:\n${contextFiles.map((f) => `- ${f}`).join("\n")}`
					: "";
			const userContent = contextSection ? `${message}\n${contextSection}` : message;

			const messages = [
				{
					role: "system" as const,
					content:
						"You are an inline editing assistant. Continue working with the user to edit the text. " +
						"If the user has provided enough detail, return the final edited/inserted text directly. " +
						"If you still need more information, ask a clarifying question. " +
						"Return your response as plain text — do not use JSON, labels, or markup.",
				},
				...this.conversationHistory.map((m) => ({
					role: m.role as "user" | "assistant",
					content: m.content,
				})),
			];

			const response = await fetch(
				`${this.getBaseUrl().replace(/\/+$/, "")}/v1/chat/completions`,
				{
					method: "POST",
					headers: {
						Authorization: `Bearer ${apiKey}`,
						"Content-Type": "application/json",
					},
					body: JSON.stringify({ model, messages, max_tokens: 2048, temperature: 0.3 }),
					signal,
				},
			);

			if (this.cancelled) return { success: false, error: "Inline edit cancelled" };

			if (!response.ok) {
				const errorBody = await response.text().catch(() => "");
				const suffix = errorBody ? `: ${errorBody.slice(0, 200)}` : "";
				return {
					success: false,
					error: `Inline edit API error ${response.status}${suffix}`,
				};
			}

			const payload = (await response.json()) as {
				choices?: Array<{ message?: { content?: string } }>;
			};
			const reply = payload.choices?.[0]?.message?.content?.trim() ?? "";

			if (!reply) {
				return { success: false, error: "Empty response from API" };
			}

			this.conversationHistory.push({ role: "assistant", content: reply });

			return this.classifyInlineEditReply(reply, this.currentMode);
		} catch (error: unknown) {
			// Roll back the user message on failure to keep history coherent
			this.conversationHistory.pop();
			if (this.cancelled) return { success: false, error: "Inline edit cancelled" };
			if (
				typeof error === "object" &&
				error !== null &&
				"name" in error &&
				error.name === "AbortError"
			) {
				if (timedOut) {
					return { success: false, error: "Inline edit timed out after 20 seconds" };
				}
				return { success: false, error: "Inline edit cancelled" };
			}
			const message = error instanceof Error ? error.message : String(error);
			return { success: false, error: `Inline edit failed: ${message}` };
		} finally {
			clearTimeout(timeoutId);
			this.abortController = null;
		}
	}

	cancel(): void {
		this.cancelled = true;
		this.abortController?.abort();
		this.abortController = null;
	}

	// -----------------------------------------------------------------------
	// Private helpers
	// -----------------------------------------------------------------------

	private getBaseUrl(): string {
		const settings = this.plugin.settings as Record<string, unknown>;
		const providerConfig = getProviderConfig(settings, "reasonix");
		const baseUrl =
			typeof providerConfig.baseUrl === "string" && providerConfig.baseUrl.trim()
				? providerConfig.baseUrl.trim()
				: "https://api.deepseek.com";
		return baseUrl;
	}

	private buildEditPrompt(request: InlineEditRequest): string {
		const contextSection =
			request.contextFiles && request.contextFiles.length > 0
				? `\n\nContext files:\n${request.contextFiles.map((f) => `- ${f}`).join("\n")}`
				: "";

		if (request.mode === "selection") {
			return [
				`Edit the following selected text in note "${request.notePath}".`,
				``,
				`Instruction: ${request.instruction}`,
				`Selected text to replace:`,
				`\`\`\`\n${request.selectedText}\n\`\`\``,
				request.startLine ? `Starting at line ${request.startLine}` : "",
				contextSection,
			]
				.filter(Boolean)
				.join("\n");
		}

		return [
			`Insert text at the cursor in note "${request.notePath}".`,
			``,
			`Instruction: ${request.instruction}`,
			`Text before cursor: "${request.cursorContext.beforeCursor}"`,
			`Text after cursor: "${request.cursorContext.afterCursor}"`,
			`Line number: ${(request.cursorContext.line ?? 0) + 1}`,
			request.cursorContext.isInbetween ? "(Between lines)" : "",
			contextSection,
		]
			.filter(Boolean)
			.join("\n");
	}

	private async callApi(model: string, signal: AbortSignal, prompt: string): Promise<Response> {
		return fetch(
			`${this.getBaseUrl().replace(/\/+$/, "")}/v1/chat/completions`,
			{
				method: "POST",
				headers: {
					Authorization: `Bearer ${this.getApiKey()}`,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					model,
					messages: [
						{
							role: "system",
							content:
								"You are an inline editing assistant for Obsidian notes. You help users edit text in their notes. " +
								"Given an instruction and the selected text or cursor context, produce the edited or inserted text directly. " +
								"Return ONLY the edited/inserted text with no labels, quotes, or explanation. " +
								"If the instruction is ambiguous or you need more information, ask a clarifying question instead.",
						},
						{ role: "user", content: prompt },
					],
					max_tokens: 2048,
					temperature: 0.3,
				}),
				signal,
			},
		);
	}

	private getApiKey(): string {
		const settings = this.plugin.settings as Record<string, unknown>;
		const providerConfig = getProviderConfig(settings, "reasonix");
		return typeof providerConfig.apiKey === "string" ? providerConfig.apiKey : "";
	}

	private async parseReply(response: Response): Promise<string> {
		const payload = (await response.json()) as {
			choices?: Array<{ message?: { content?: string } }>;
		};
		return payload.choices?.[0]?.message?.content?.trim() ?? "";
	}

	private classifyInlineEditReply(reply: string, mode: InlineEditMode): InlineEditResult {
		const clarificationIndicators = [
			"?", "clarify", "what do you mean", "could you", "please specify",
			"more context", "more information", "what exactly", "which file",
			"what kind", "can you provide",
		];
		const lower = reply.toLowerCase();
		const isClarification =
			reply.includes("?") &&
			clarificationIndicators.some((ind) => lower.includes(ind));

		if (isClarification) {
			return { success: true, clarification: reply };
		}

		if (mode === "cursor") {
			return { success: true, insertedText: reply };
		}

		return { success: true, editedText: reply };
	}
}

// ---------------------------------------------------------------------------
// Connectivity check
// ---------------------------------------------------------------------------

/**
 * Test ACP binary connectivity (replaces old runReasonixAuxiliaryChat).
 * Spawns the Reasonix binary and performs an initialize handshake.
 * Only tests binary and port availability, not actual API connectivity.
 */
export async function testAcpConnectivity(apiKey?: string): Promise<string> {
	const client = new AcpClient({
		clientInfo: { name: "Reasonian", version: "2.0.0" },
		requestTimeoutMs: 10_000,
		spawnTimeoutMs: 10_000,
		apiKey,
	});

	try {
		const result = await client.initialize();
		await client.shutdown();
		return `ACP Reasonix ${result.agentInfo.version ?? "unknown"} — binary connected`;
	} catch (error) {
		await client.shutdown().catch(() => {});
		throw new Error(`ACP connection failed: ${(error as Error).message}`);
	}
}
