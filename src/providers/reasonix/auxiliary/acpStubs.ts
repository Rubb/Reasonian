/**
 * ACP-compatible services for features that previously used the V1 SDK.
 *
 * Title generation, instruction refinement, and inline edit now use direct
 * HTTP calls because the Reasonix ACP binary does not expose dedicated endpoints.
 */

import type ClaudianPlugin from "../../../main";
import { readApiKey } from "../../../app/settings/SecretMigration";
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
import { getReasonixProviderSettings } from "../settings";
import type { InstructionRefineResult } from "../../../core/types";
import {
	DeepSeekRequestError,
	isAbortError,
	sendDeepSeekRequest,
} from "./deepseekClient";
import { AcpClient } from "../runtime/acpClient";

// ---------------------------------------------------------------------------
// Shared marker-based reply classification
// ---------------------------------------------------------------------------

/**
 * Parse a RESULT / CLARIFICATION marker from the first non-empty line of a reply.
 *
 * - A first non-empty line matching "RESULT" (case-insensitive) marks a result.
 * - A first non-empty line matching "CLARIFICATION" (case-insensitive) marks a clarification.
 * - An empty marker body returns null (caller treats as error).
 * - Unmarked (legacy) replies use a conservative keyword heuristic that does NOT
 *   check for question marks, preventing punctuation-based false positives.
 */
function parseReplyKind(
	reply: string,
): { kind: "result" | "clarification"; content: string } | null {
	const trimmed = reply.trim();
	if (!trimmed) return null;

	const firstLf = trimmed.indexOf("\n");
	const firstLine =
		firstLf === -1 ? trimmed : trimmed.slice(0, firstLf).trim();
	const rest = firstLf === -1 ? "" : trimmed.slice(firstLf + 1);

	if (/^RESULT$/i.test(firstLine)) {
		return rest.trim() ? { kind: "result", content: rest } : null;
	}
	if (/^CLARIFICATION$/i.test(firstLine)) {
		return rest.trim() ? { kind: "clarification", content: rest } : null;
	}

	// Fallback — unmarked reply, no question-mark check
	const clarificationPhrases = [
		"could you",
		"please specify",
		"what do you mean",
		"more context",
		"what exactly",
		"which file",
		"what kind",
		"can you provide",
	];
	const lower = trimmed.toLowerCase();
	if (clarificationPhrases.some((p) => lower.includes(p))) {
		return { kind: "clarification", content: trimmed };
	}

	return { kind: "result", content: trimmed };
}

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

		const ps = getReasonixProviderSettings(this.plugin.settings as Record<string, unknown>);
		const apiKey = readApiKey(this.plugin);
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
		const model = selectedTitleModel || ps.model;
		const baseUrl = ps.baseUrl;

		this.abortController = new AbortController();
		let timedOut = false;
		const promptText = userMessage.length > 200
			? `${userMessage.slice(0, 200)}...`
			: userMessage;

		try {
			const reply = await sendDeepSeekRequest(
				{
					model,
					messages: [
						{
							role: "system",
							content:
								"Generate a short conversation title. Return only the title text with no quotes, labels, or explanation.",
						},
						{ role: "user", content: promptText },
					],
					maxTokens: 30,
					temperature: 0.3,
					timeoutMs: 20_000,
					errorLabel: "Title generation",
				},
				apiKey,
				baseUrl,
				this.abortController,
				() => { timedOut = true; },
			);

			if (this.cancelled) return;

			let title = reply.replace(/^["'\s]+|["'\s]+$/g, "");
			if (title.length > 80) {
				title = `${title.slice(0, 80)}...`;
			}

			await callback(conversationId, { success: true, title });
		} catch (error: unknown) {
			if (this.cancelled) return;
			if (isAbortError(error)) {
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
				error: error instanceof DeepSeekRequestError
					? message
					: `Title generation failed: ${message}`,
			});
		} finally {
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
	 * Uses the explicit RESULT / CLARIFICATION response marker, with the shared
	 * conservative compatibility fallback for unmarked legacy replies.
	 */
	private classifyReply(reply: string): InstructionRefineResult {
		const parsed = parseReplyKind(reply);
		if (!parsed) {
			return { success: false, error: "Empty RESULT/CLARIFICATION body" };
		}
		if (parsed.kind === "clarification") {
			return { success: true, clarification: parsed.content };
		}
		return { success: true, refinedInstruction: parsed.content };
	}

	async refineInstruction(
		rawInstruction: string,
		_existingInstructions: string,
		_onProgress?: RefineProgressCallback,
	): Promise<InstructionRefineResult> {
		this.cancelled = false;
		this.conversationHistory = [];

		const ps = getReasonixProviderSettings(this.plugin.settings as Record<string, unknown>);
		const apiKey = readApiKey(this.plugin);
		if (!apiKey) {
			return { success: false, error: "No API key configured for instruction refinement" };
		}

		const model = ps.model;
		const baseUrl = ps.baseUrl;

		this.abortController = new AbortController();
		let timedOut = false;
		const userMsg = `Please refine the following instruction for a coding agent:\n\n${rawInstruction}`;

		try {
			const reply = await sendDeepSeekRequest(
				{
					model,
					messages: [
						{
							role: "system",
							content:
								"You are an instruction refinement assistant. Your task is to take a raw user instruction for a coding agent and refine it into a clear, specific, actionable request. " +
								"If the instruction is already clear and specific, return the refined instruction without commentary. " +
								"If the instruction is ambiguous or missing critical details, ask a clarifying question instead. " +
								"Begin your response with exactly RESULT or CLARIFICATION on its own line, followed by the content.",
						},
						{ role: "user", content: userMsg },
					],
					maxTokens: 512,
					temperature: 0.3,
					timeoutMs: 30_000,
					errorLabel: "Instruction refinement",
				},
				apiKey,
				baseUrl,
				this.abortController,
				() => { timedOut = true; },
			);

			if (this.cancelled) return { success: false, error: "Instruction refinement cancelled" };

			const result = this.classifyReply(reply);
			if (!result.success) return result;

			this.conversationHistory.push(
				{ role: "user", content: userMsg },
				{ role: "assistant", content: reply },
			);

			return result;
		} catch (error: unknown) {
			if (this.cancelled) return { success: false, error: "Instruction refinement cancelled" };
			if (isAbortError(error)) {
				if (timedOut) {
					return { success: false, error: "Instruction refinement timed out after 30 seconds" };
				}
				return { success: false, error: "Instruction refinement cancelled" };
			}
			const message = error instanceof Error ? error.message : String(error);
			return {
				success: false,
				error: error instanceof DeepSeekRequestError
					? message
					: `Instruction refinement failed: ${message}`,
			};
		} finally {
			this.abortController = null;
		}
	}

	async continueConversation(
		message: string,
		_onProgress?: RefineProgressCallback,
	): Promise<InstructionRefineResult> {
		if (this.cancelled) return { success: false, error: "Instruction refinement cancelled" };

		const ps = getReasonixProviderSettings(this.plugin.settings as Record<string, unknown>);
		const apiKey = readApiKey(this.plugin);
		if (!apiKey) {
			return { success: false, error: "No API key configured for instruction refinement" };
		}

		const model = ps.model;
		const baseUrl = ps.baseUrl;

		this.abortController = new AbortController();
		let timedOut = false;
		const pendingUserTurn = { role: "user" as const, content: message };
		const messages = [
			{
				role: "system" as const,
				content:
					"You are an instruction refinement assistant. Continue the conversation with the user to help refine their instruction. " +
					"If the user has provided enough detail, produce the refined instruction. " +
					"If you still need more information, ask another clarifying question. " +
					"Begin your response with exactly RESULT or CLARIFICATION on its own line, followed by the content.",
			},
			...this.conversationHistory,
			pendingUserTurn,
		];

		try {
			const reply = await sendDeepSeekRequest(
				{
					model,
					messages,
					maxTokens: 512,
					temperature: 0.3,
					timeoutMs: 20_000,
					errorLabel: "Instruction refinement",
				},
				apiKey,
				baseUrl,
				this.abortController,
				() => { timedOut = true; },
			);

			if (this.cancelled) return { success: false, error: "Instruction refinement cancelled" };

			const result = this.classifyReply(reply);
			if (!result.success) return result;

			this.conversationHistory.push(pendingUserTurn, { role: "assistant", content: reply });

			return result;
		} catch (error: unknown) {
			if (this.cancelled) return { success: false, error: "Instruction refinement cancelled" };
			if (isAbortError(error)) {
				if (timedOut) {
					return { success: false, error: "Instruction refinement timed out after 20 seconds" };
				}
				return { success: false, error: "Instruction refinement cancelled" };
			}
			const message = error instanceof Error ? error.message : String(error);
			return {
				success: false,
				error: error instanceof DeepSeekRequestError
					? message
					: `Instruction refinement failed: ${message}`,
			};
		} finally {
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

		const ps = getReasonixProviderSettings(this.plugin.settings as Record<string, unknown>);
		const apiKey = readApiKey(this.plugin);
		if (!apiKey) {
			return { success: false, error: "No API key configured for inline editing" };
		}

		const model = ps.model;

		this.abortController = new AbortController();
		let timedOut = false;
		const prompt = this.buildEditPrompt(request);
		const pendingUserTurn = { role: "user" as const, content: prompt };
		const messages = [
			{
				role: "system" as const,
				content:
					"You are an inline editing assistant for Obsidian notes. You help users edit text in their notes. " +
					"Given an instruction and the selected text or cursor context, produce the edited or inserted text directly. " +
					"Begin your response with exactly RESULT or CLARIFICATION on its own line, followed by the content. " +
					"If the instruction is ambiguous or you need more information, ask a clarifying question instead.",
			},
			pendingUserTurn,
		];

		try {
			const reply = await sendDeepSeekRequest(
				{
					model,
					messages,
					maxTokens: 2048,
					temperature: 0.3,
					timeoutMs: 30_000,
					errorLabel: "Inline edit",
				},
				apiKey,
				ps.baseUrl,
				this.abortController,
				() => { timedOut = true; },
			);

			if (this.cancelled) return { success: false, error: "Inline edit cancelled" };

			const result = this.classifyInlineEditReply(reply, request.mode);
			if (!result.success) return result;

			this.conversationHistory.push(pendingUserTurn, { role: "assistant", content: reply });

			return result;
		} catch (error: unknown) {
			if (this.cancelled) return { success: false, error: "Inline edit cancelled" };
			if (isAbortError(error)) {
				if (timedOut) {
					return { success: false, error: "Inline edit timed out after 30 seconds" };
				}
				return { success: false, error: "Inline edit cancelled" };
			}
			const message = error instanceof Error ? error.message : String(error);
			return {
				success: false,
				error: error instanceof DeepSeekRequestError
					? message
					: `Inline edit failed: ${message}`,
			};
		} finally {
			this.abortController = null;
		}
	}

	async continueConversation(
		message: string,
		contextFiles?: string[],
	): Promise<InlineEditResult> {
		if (this.cancelled) return { success: false, error: "Inline edit cancelled" };

		const ps = getReasonixProviderSettings(this.plugin.settings as Record<string, unknown>);
		const apiKey = readApiKey(this.plugin);
		if (!apiKey) {
			return { success: false, error: "No API key configured for inline editing" };
		}

		const model = ps.model;

		this.abortController = new AbortController();
		let timedOut = false;

		try {
			const contextSection =
				contextFiles && contextFiles.length > 0
					? `\n\nContext files:\n${contextFiles.map((f) => `- ${f}`).join("\n")}`
					: "";
			const userContent = contextSection ? `${message}\n${contextSection}` : message;
			const pendingUserTurn = { role: "user" as const, content: userContent };

			const messages = [
				{
					role: "system" as const,
					content:
						"You are an inline editing assistant. Continue working with the user to edit the text. " +
						"If the user has provided enough detail, return the final edited/inserted text directly. " +
						"If you still need more information, ask a clarifying question. " +
						"Begin your response with exactly RESULT or CLARIFICATION on its own line, followed by the content.",
				},
				...this.conversationHistory,
				pendingUserTurn,
			];

			const reply = await sendDeepSeekRequest(
				{
					model,
					messages,
					maxTokens: 2048,
					temperature: 0.3,
					timeoutMs: 20_000,
					errorLabel: "Inline edit",
				},
				apiKey,
				ps.baseUrl,
				this.abortController,
				() => { timedOut = true; },
			);

			if (this.cancelled) return { success: false, error: "Inline edit cancelled" };

			const result = this.classifyInlineEditReply(reply, this.currentMode);
			if (!result.success) return result;

			this.conversationHistory.push(pendingUserTurn, { role: "assistant", content: reply });

			return result;
		} catch (error: unknown) {
			if (this.cancelled) return { success: false, error: "Inline edit cancelled" };
			if (isAbortError(error)) {
				if (timedOut) {
					return { success: false, error: "Inline edit timed out after 20 seconds" };
				}
				return { success: false, error: "Inline edit cancelled" };
			}
			const message = error instanceof Error ? error.message : String(error);
			return {
				success: false,
				error: error instanceof DeepSeekRequestError
					? message
					: `Inline edit failed: ${message}`,
			};
		} finally {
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
	private classifyInlineEditReply(reply: string, mode: InlineEditMode): InlineEditResult {
		const parsed = parseReplyKind(reply);
		if (!parsed) {
			return { success: false, error: "Empty RESULT/CLARIFICATION body" };
		}
		if (parsed.kind === "clarification") {
			return { success: true, clarification: parsed.content };
		}

		if (mode === "cursor") {
			return { success: true, insertedText: parsed.content };
		}

		return { success: true, editedText: parsed.content };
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
