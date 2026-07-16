/**
 * Stateless shared mechanics for DeepSeek chat-completions HTTP calls.
 *
 * Each service owns its own AbortController, cancelled flag, and
 * conversation history. This module provides pure utility functions
 * that accept all their dependencies explicitly.
 */

// ---------------------------------------------------------------------------
// Response parsing
// ---------------------------------------------------------------------------

/** Parse the content from a chat-completions response JSON payload. */
export function parseChatCompletionResponse(payload: unknown): string {
	if (typeof payload !== "object" || payload === null) return "";

	const choices = (payload as { choices?: unknown }).choices;
	if (!Array.isArray(choices) || choices.length === 0) return "";

	const firstChoice = choices[0];
	if (typeof firstChoice !== "object" || firstChoice === null) return "";

	const message = (firstChoice as { message?: unknown }).message;
	if (typeof message !== "object" || message === null) return "";

	const content = (message as { content?: unknown }).content;
	return typeof content === "string" ? content.trim() : "";
}

// ---------------------------------------------------------------------------
// URL / headers
// ---------------------------------------------------------------------------

/** Normalize base URL: strip trailing slash, default to api.deepseek.com. */
export function normalizeBaseUrl(raw?: string): string {
	const url = (raw ?? "").trim();
	return url ? url.replace(/\/+$/, "") : "https://api.deepseek.com";
}

/** Build standard auth and content-type headers for the DeepSeek API. */
export function buildAuthHeaders(apiKey: string): Record<string, string> {
	return {
		Authorization: `Bearer ${apiKey}`,
		"Content-Type": "application/json",
	};
}

// ---------------------------------------------------------------------------
// Error utilities
// ---------------------------------------------------------------------------

/** A user-facing request error that already includes the task label. */
export class DeepSeekRequestError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "DeepSeekRequestError";
	}
}

/** Format an HTTP error with an optional clamped error body. */
export function formatHttpError(
	status: number,
	errorBody: string,
	maxBodyLen = 200,
): string {
	if (!errorBody) return `API error ${status}`;
	const clamped = errorBody.slice(0, maxBodyLen);
	return `API error ${status}: ${clamped}`;
}

/** Check whether an unknown error is an AbortError. */
export function isAbortError(error: unknown): boolean {
	return (
		typeof error === "object" &&
		error !== null &&
		"name" in error &&
		(error as Error).name === "AbortError"
	);
}

// ---------------------------------------------------------------------------
// Request options
// ---------------------------------------------------------------------------

export interface DeepSeekRequestOptions {
	model: string;
	messages: Array<{ role: string; content: string }>;
	maxTokens?: number;
	temperature?: number;
	/** Timeout in milliseconds. */
	timeoutMs: number;
	/** Human-readable label used in error messages (e.g. "Title generation"). */
	errorLabel: string;
}

// ---------------------------------------------------------------------------
// Core request sender
// ---------------------------------------------------------------------------

/**
 * Send a chat-completions request to the DeepSeek (OpenAI-compatible) API.
 *
 * @param options - Request parameters (model, messages, timeout, label).
 * @param apiKey  - API key for Bearer auth.
 * @param baseUrl - Base URL (will be normalized and have /v1/chat/completions appended).
 * @param abortController - The caller-owned AbortController for this request.
 * @param onTimedOut - Callback invoked when the internal setTimeout fires the abort.
 * @returns The parsed content string from the response.
 * @throws If the request fails (HTTP error, network error, empty response, or timeout).
 */
export async function sendDeepSeekRequest(
	options: DeepSeekRequestOptions,
	apiKey: string,
	baseUrl: string,
	abortController: AbortController,
	onTimedOut: () => void,
): Promise<string> {
	const { model, messages, maxTokens, temperature, timeoutMs, errorLabel } =
		options;
	const signal = abortController.signal;

	const timeoutId = setTimeout(() => {
		onTimedOut();
		abortController.abort();
	}, timeoutMs);

	try {
		const url = `${normalizeBaseUrl(baseUrl)}/v1/chat/completions`;
		const body: Record<string, unknown> = {
			model,
			messages,
			temperature: temperature ?? 0.3,
		};
		if (maxTokens !== undefined) {
			body.max_tokens = maxTokens;
		}

		const response = await fetch(url, {
			method: "POST",
			headers: buildAuthHeaders(apiKey),
			body: JSON.stringify(body),
			signal,
		});

		if (!response.ok) {
			const errorBody = await response.text().catch(() => "");
			throw new DeepSeekRequestError(
				`${errorLabel} ${formatHttpError(response.status, errorBody)}`,
			);
		}

		const payload = (await response.json()) as Record<string, unknown>;
		const content = parseChatCompletionResponse(payload);

		if (!content) {
			throw new DeepSeekRequestError(`${errorLabel}: Empty response from API`);
		}

		return content;
	} finally {
		clearTimeout(timeoutId);
	}
}
