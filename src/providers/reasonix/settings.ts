import {
	getProviderConfig,
	setProviderConfig,
} from "../../core/providers/providerConfig";

export type ReasonixSafeMode = "acceptEdits" | "default";

export interface ReasonixProviderSettings {
	/** DeepSeek API key — passed via DEEPSEEK_API_KEY env var. */
	apiKey: string;
	/**
	 * SecretStorage ID for the API key.
	 * When non-empty, the runtime reads the actual key from SecretStorage.
	 * Migration moves plaintext apiKey to SecretStorage and stores only the ID.
	 */
	apiKeySecretId: string;
	/** Base URL — binary-controlled via reasonix.toml (not wired to ACP). */
	baseUrl: string;
	/** Model name — passed via --model CLI flag. */
	model: string;
	/** Reasoning effort — wired via session/set_config_option after session creation. */
	reasoningEffort: "low" | "medium" | "high" | "max";
	/** Max output tokens — binary-controlled via reasonix.toml (not wired to ACP). */
	maxOutputTokens: number;
	/** Budget in USD — binary-controlled via reasonix.toml (not wired to ACP). */
	budgetUsd: number | null;
	/** Max iterations per turn — binary-controlled via reasonix.toml (not wired to ACP). */
	maxIterPerTurn: number;
	/** Last used model — UI state only, not sent to binary. */
	lastModel: string;
	/** Environment variables — UI state only. */
	environmentVariables: string;
	/** Environment hash — UI state only. */
	environmentHash: string;
	/** Memory enabled — binary-controlled via reasonix.toml (not wired to ACP). */
	memoryEnabled: boolean;
	/** Project memory root — binary-controlled via reasonix.toml (not wired to ACP). */
	projectMemoryRoot: string;
	/** Memory home dir — binary-controlled via reasonix.toml (not wired to ACP). */
	memoryHomeDir: string;
	/** Web tools enabled — binary-controlled via reasonix.toml (not wired to ACP). */
	webToolsEnabled: boolean;
	/** Path to the Reasonix binary. Auto-resolved if empty. */
	binaryPath: string;
}

export const DEFAULT_REASONIX_PROVIDER_SETTINGS: Readonly<ReasonixProviderSettings> =
	Object.freeze({
		apiKey: "",
		apiKeySecretId: "",
		baseUrl: "",
		model: "deepseek-v4-flash",
		reasoningEffort: "high",
		maxOutputTokens: 0,
		budgetUsd: null,
		maxIterPerTurn: 50,
		lastModel: "deepseek-v4-flash",
		environmentVariables: "",
		environmentHash: "",
		memoryEnabled: true,
		projectMemoryRoot: "",
		memoryHomeDir: "",
		webToolsEnabled: false,
		binaryPath: "",
	});

export function getReasonixProviderSettings(
	settings: Record<string, unknown>,
): ReasonixProviderSettings {
	const config = getProviderConfig(settings, "reasonix");
	const D = DEFAULT_REASONIX_PROVIDER_SETTINGS;

	/** Helper: validate string field. */
	const str = (key: string, fallback: string): string =>
		typeof config[key] === "string" ? (config[key] as string) : fallback;

	/** Helper: validate finite non-negative number. */
	const nonNegNum = (key: string, fallback: number): number => {
		const v = config[key];
		return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : fallback;
	};

	/** Helper: validate finite positive number. */
	const posNum = (key: string, fallback: number): number => {
		const v = config[key];
		return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : fallback;
	};

	/** Helper: validate boolean. */
	const bool = (key: string, fallback: boolean): boolean =>
		typeof config[key] === "boolean" ? (config[key] as boolean) : fallback;

	/** Helper: validate nullable non-negative number (null is preserved). */
	const nullableNonNegNum = (key: string): number | null => {
		const v = config[key];
		if (v === null) return null;
		return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
	};

	const effort = config.reasoningEffort;
	const validEffort =
		typeof effort === "string" &&
		(["low", "medium", "high", "max"] as const).includes(
			effort as "low" | "medium" | "high" | "max",
		)
			? (effort as "low" | "medium" | "high" | "max")
			: D.reasoningEffort;

	return {
		apiKey: str("apiKey", D.apiKey),
		apiKeySecretId: str("apiKeySecretId", D.apiKeySecretId),
		baseUrl: str("baseUrl", D.baseUrl),
		model: str("model", D.model),
		reasoningEffort: validEffort,
		maxOutputTokens: nonNegNum("maxOutputTokens", D.maxOutputTokens),
		budgetUsd: nullableNonNegNum("budgetUsd"),
		maxIterPerTurn: posNum("maxIterPerTurn", D.maxIterPerTurn),
		lastModel: str("lastModel", D.lastModel),
		environmentVariables: str("environmentVariables", D.environmentVariables),
		environmentHash: str("environmentHash", D.environmentHash),
		memoryEnabled: bool("memoryEnabled", D.memoryEnabled),
		projectMemoryRoot: str("projectMemoryRoot", D.projectMemoryRoot),
		memoryHomeDir: str("memoryHomeDir", D.memoryHomeDir),
		webToolsEnabled: bool("webToolsEnabled", D.webToolsEnabled),
		binaryPath: str("binaryPath", D.binaryPath),
	};
}

export function updateReasonixProviderSettings(
	settings: Record<string, unknown>,
	updates: Partial<ReasonixProviderSettings>,
): ReasonixProviderSettings {
	const next = {
		...getReasonixProviderSettings(settings),
		...updates,
	};
	setProviderConfig(
		settings,
		"reasonix",
		next as unknown as Record<string, unknown>,
	);
	return next;
}
