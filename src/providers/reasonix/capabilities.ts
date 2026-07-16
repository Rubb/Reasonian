import type { ProviderCapabilities } from "../../core/providers/types";

export const REASONIX_PROVIDER_CAPABILITIES: Readonly<ProviderCapabilities> =
	Object.freeze({
		providerId: "reasonix",
		supportsPersistentRuntime: true, // ACP binary is a persistent subprocess
		supportsNativeHistory: true, // JSONL session storage
		supportsPlanMode: true, // Binary supports plan mode natively
		supportsRewind: true, // Loop history can rewind to Reasonix user turns
		supportsFork: true, // Forks rebuild loop state from persisted messages
		supportsProviderCommands: true, // Static Reasonix command catalog
		supportsImageAttachments: false, // Reasonix chat messages are text-only for now
		supportsInstructionMode: false, // Stub only — no real refinement via ACP
		supportsMcpTools: true, // Binary accepts mcpServers in session/new — wiring pending in createAcpSession()
		supportsTurnSteer: false, // steer() sends new turn, not in-band steer
		reasoningControl: "effort", // DeepSeek uses reasoning_effort via session/set_config_option
		planPathPrefix: "/.reasonix/plans/",
	});
