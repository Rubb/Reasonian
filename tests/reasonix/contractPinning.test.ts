/**
 * Contract/pinning tests — verify persisted data formats don't change silently.
 *
 * If these tests break, it means a format change that could break existing
 * user data (sessions, settings, turn IDs). Review carefully before updating.
 */

import {
	makeReasonixUserTurnId,
	makeReasonixAssistantTurnId,
	parseReasonixUserTurnIndex,
	countReasonixUserTurns,
} from "../../src/providers/reasonix/turnIds";
import {
	DEFAULT_REASONIX_PROVIDER_SETTINGS,
	getReasonixProviderSettings,
} from "../../src/providers/reasonix/settings";
import {
	ACP_PROTOCOL_VERSION,
	type AcpInitializeParams,
	type AcpSessionNewParams,
	type AcpSessionPromptParams,
} from "../../src/providers/reasonix/runtime/acpTypes";

// ---------------------------------------------------------------------------
// Turn ID format pinning
// ---------------------------------------------------------------------------

describe("Turn ID format pinning", () => {
	it("user turn ID format is 'reasonix:user-turn:<index>'", () => {
		expect(makeReasonixUserTurnId(0)).toBe("reasonix:user-turn:0");
		expect(makeReasonixUserTurnId(1)).toBe("reasonix:user-turn:1");
		expect(makeReasonixUserTurnId(42)).toBe("reasonix:user-turn:42");
	});

	it("assistant turn ID format is 'reasonix:assistant-turn:<index>'", () => {
		expect(makeReasonixAssistantTurnId(0)).toBe("reasonix:assistant-turn:0");
		expect(makeReasonixAssistantTurnId(1)).toBe("reasonix:assistant-turn:1");
		expect(makeReasonixAssistantTurnId(42)).toBe("reasonix:assistant-turn:42");
	});

	it("parseReasonixUserTurnIndex extracts index from user turn ID", () => {
		expect(parseReasonixUserTurnIndex("reasonix:user-turn:5")).toBe(5);
		expect(parseReasonixUserTurnIndex("reasonix:user-turn:0")).toBe(0);
		expect(parseReasonixUserTurnIndex("reasonix:user-turn:42")).toBe(42);
	});

	it("parseReasonixUserTurnIndex returns null for invalid format", () => {
		expect(parseReasonixUserTurnIndex("invalid")).toBeNull();
		expect(parseReasonixUserTurnIndex("reasonix:assistant-turn:0")).toBeNull();
		expect(parseReasonixUserTurnIndex("")).toBeNull();
		expect(parseReasonixUserTurnIndex(undefined)).toBeNull();
	});

	it("countReasonixUserTurns counts user turns only", () => {
		const messages = [
			{
				id: "reasonix:user-turn:0",
				role: "user" as const,
				content: "hi",
				timestamp: 1000,
			},
			{
				id: "reasonix:assistant-turn:0",
				role: "assistant" as const,
				content: "hello",
				timestamp: 2000,
			},
			{
				id: "reasonix:user-turn:1",
				role: "user" as const,
				content: "bye",
				timestamp: 3000,
			},
		];
		expect(countReasonixUserTurns(messages)).toBe(2);
	});

	it("countReasonixUserTurns returns 0 for empty array", () => {
		expect(countReasonixUserTurns([])).toBe(0);
	});
});

// ---------------------------------------------------------------------------
// Settings defaults pinning
// ---------------------------------------------------------------------------

describe("Settings defaults pinning", () => {
	it("default model is 'deepseek-v4-flash'", () => {
		expect(DEFAULT_REASONIX_PROVIDER_SETTINGS.model).toBe("deepseek-v4-flash");
	});

	it("default reasoning effort is 'high'", () => {
		expect(DEFAULT_REASONIX_PROVIDER_SETTINGS.reasoningEffort).toBe("high");
	});

	it("default maxOutputTokens is 0 (no limit)", () => {
		expect(DEFAULT_REASONIX_PROVIDER_SETTINGS.maxOutputTokens).toBe(0);
	});

	it("default budgetUsd is null (no limit)", () => {
		expect(DEFAULT_REASONIX_PROVIDER_SETTINGS.budgetUsd).toBeNull();
	});

	it("default maxIterPerTurn is 50", () => {
		expect(DEFAULT_REASONIX_PROVIDER_SETTINGS.maxIterPerTurn).toBe(50);
	});

	it("default memoryEnabled is true", () => {
		expect(DEFAULT_REASONIX_PROVIDER_SETTINGS.memoryEnabled).toBe(true);
	});

	it("default webToolsEnabled is false", () => {
		expect(DEFAULT_REASONIX_PROVIDER_SETTINGS.webToolsEnabled).toBe(false);
	});

	it("default apiKey is empty string", () => {
		expect(DEFAULT_REASONIX_PROVIDER_SETTINGS.apiKey).toBe("");
	});

	it("default binaryPath is empty string", () => {
		expect(DEFAULT_REASONIX_PROVIDER_SETTINGS.binaryPath).toBe("");
	});

	it("default lastModel matches default model", () => {
		expect(DEFAULT_REASONIX_PROVIDER_SETTINGS.lastModel).toBe(
			DEFAULT_REASONIX_PROVIDER_SETTINGS.model,
		);
	});

	it("defaults object has exactly 16 fields", () => {
		expect(Object.keys(DEFAULT_REASONIX_PROVIDER_SETTINGS)).toHaveLength(16);
	});

	it("getReasonixProviderSettings returns all 16 fields for empty input", () => {
		const result = getReasonixProviderSettings({});
		expect(Object.keys(result)).toHaveLength(16);
	});
});

// ---------------------------------------------------------------------------
// ACP protocol version pinning
// ---------------------------------------------------------------------------

describe("ACP protocol version pinning", () => {
	it("protocol version is 1", () => {
		expect(ACP_PROTOCOL_VERSION).toBe(1);
	});

	it("AcpInitializeParams shape has required fields", () => {
		// Type-level check: this compiles only if the shape matches
		const params: AcpInitializeParams = {
			protocolVersion: 1,
			clientInfo: { name: "test", version: "1.0" },
			clientCapabilities: { fs: { readTextFile: true, writeTextFile: true } },
		};
		expect(params.protocolVersion).toBe(1);
		expect(params.clientInfo?.name).toBe("test");
	});

	it("AcpSessionNewParams shape has cwd field", () => {
		const params: AcpSessionNewParams = { cwd: "/vault" };
		expect(params.cwd).toBe("/vault");
	});

	it("AcpSessionPromptParams shape has sessionId and prompt", () => {
		const params: AcpSessionPromptParams = {
			sessionId: "abc-123",
			prompt: [{ type: "text", text: "hello" }],
		};
		expect(params.sessionId).toBe("abc-123");
		expect(params.prompt).toHaveLength(1);
	});
});

// ---------------------------------------------------------------------------
// Provider capabilities pinning
// ---------------------------------------------------------------------------

import { REASONIX_PROVIDER_CAPABILITIES } from "../../src/providers/reasonix/capabilities";

describe("Provider capabilities pinning", () => {
	it("has expected capability flags", () => {
		expect(REASONIX_PROVIDER_CAPABILITIES.providerId).toBe("reasonix");
		expect(REASONIX_PROVIDER_CAPABILITIES.supportsPersistentRuntime).toBe(true);
		expect(REASONIX_PROVIDER_CAPABILITIES.supportsNativeHistory).toBe(true);
		expect(REASONIX_PROVIDER_CAPABILITIES.supportsImageAttachments).toBe(false);
		expect(REASONIX_PROVIDER_CAPABILITIES.supportsMcpTools).toBe(true);
		expect(REASONIX_PROVIDER_CAPABILITIES.supportsInstructionMode).toBe(false);
		expect(REASONIX_PROVIDER_CAPABILITIES.supportsTurnSteer).toBe(false);
		expect(REASONIX_PROVIDER_CAPABILITIES.supportsPlanMode).toBe(true);
		expect(REASONIX_PROVIDER_CAPABILITIES.supportsRewind).toBe(true);
		expect(REASONIX_PROVIDER_CAPABILITIES.supportsFork).toBe(true);
		expect(REASONIX_PROVIDER_CAPABILITIES.reasoningControl).toBe("effort");
	});

	it("capabilities object is frozen", () => {
		expect(Object.isFrozen(REASONIX_PROVIDER_CAPABILITIES)).toBe(true);
	});
});
