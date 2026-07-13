/**
 * Tests for Reasonix provider settings — get, update, defaults.
 */

import {
	getReasonixProviderSettings,
	updateReasonixProviderSettings,
	DEFAULT_REASONIX_PROVIDER_SETTINGS,
} from "../../src/providers/reasonix/settings";

describe("ReasonixProviderSettings", () => {
	describe("getReasonixProviderSettings", () => {
		it("returns defaults when no provider config exists", () => {
			const settings = {};
			const result = getReasonixProviderSettings(settings);
			expect(result).toEqual(DEFAULT_REASONIX_PROVIDER_SETTINGS);
		});

		it("returns defaults when providerConfigs is empty", () => {
			const settings = { providerConfigs: {} };
			const result = getReasonixProviderSettings(settings);
			expect(result).toEqual(DEFAULT_REASONIX_PROVIDER_SETTINGS);
		});

		it("merges partial config with defaults", () => {
			const settings = {
				providerConfigs: {
					reasonix: { model: "deepseek-v4-pro", apiKey: "sk-test" },
				},
			};
			const result = getReasonixProviderSettings(settings);
			expect(result.model).toBe("deepseek-v4-pro");
			expect(result.apiKey).toBe("sk-test");
			// Other fields should be defaults
			expect(result.reasoningEffort).toBe("high");
			expect(result.maxOutputTokens).toBe(0);
			expect(result.budgetUsd).toBeNull();
		});

		it("reads all 15 fields from config", () => {
			const config = {
				apiKey: "sk-123",
				baseUrl: "https://custom.api.com",
				model: "deepseek-v4-pro",
				reasoningEffort: "max" as const,
				maxOutputTokens: 4096,
				budgetUsd: 10.5,
				maxIterPerTurn: 100,
				lastModel: "deepseek-v4-pro",
				environmentVariables: "FOO=bar",
				environmentHash: "abc123",
				memoryEnabled: false,
				projectMemoryRoot: "/vault",
				memoryHomeDir: "/home/.reasonix",
				webToolsEnabled: true,
				binaryPath: "/usr/bin/reasonix",
			};
			const settings = {
				providerConfigs: { reasonix: config },
			};
			const result = getReasonixProviderSettings(settings);
			expect(result.apiKey).toBe("sk-123");
			expect(result.baseUrl).toBe("https://custom.api.com");
			expect(result.model).toBe("deepseek-v4-pro");
			expect(result.reasoningEffort).toBe("max");
			expect(result.maxOutputTokens).toBe(4096);
			expect(result.budgetUsd).toBe(10.5);
			expect(result.maxIterPerTurn).toBe(100);
			expect(result.lastModel).toBe("deepseek-v4-pro");
			expect(result.environmentVariables).toBe("FOO=bar");
			expect(result.environmentHash).toBe("abc123");
			expect(result.memoryEnabled).toBe(false);
			expect(result.projectMemoryRoot).toBe("/vault");
			expect(result.memoryHomeDir).toBe("/home/.reasonix");
			expect(result.webToolsEnabled).toBe(true);
			expect(result.binaryPath).toBe("/usr/bin/reasonix");
		});

		it("ignores non-reasonix provider configs", () => {
			const settings = {
				providerConfigs: {
					other: { model: "gpt-4" },
				},
			};
			const result = getReasonixProviderSettings(settings);
			expect(result.model).toBe("deepseek-v4-flash");
		});

		it("handles invalid providerConfigs type gracefully", () => {
			const settings = { providerConfigs: "invalid" };
			const result = getReasonixProviderSettings(settings);
			expect(result).toEqual(DEFAULT_REASONIX_PROVIDER_SETTINGS);
		});
	});

	describe("updateReasonixProviderSettings", () => {
		it("updates specified fields and preserves others", () => {
			const settings = {};
			const result = updateReasonixProviderSettings(settings, {
				model: "deepseek-v4-pro",
			});
			expect(result.model).toBe("deepseek-v4-pro");
			expect(result.apiKey).toBe("");
			expect(result.reasoningEffort).toBe("high");
		});

		it("persists changes to settings object", () => {
			const settings: Record<string, unknown> = {};
			updateReasonixProviderSettings(settings, { apiKey: "sk-new" });

			// Read back — should see the persisted value
			const readBack = getReasonixProviderSettings(settings);
			expect(readBack.apiKey).toBe("sk-new");
		});

		it("updates multiple fields at once", () => {
			const settings: Record<string, unknown> = {};
			updateReasonixProviderSettings(settings, {
				model: "deepseek-v4-pro",
				reasoningEffort: "max",
				maxOutputTokens: 8192,
			});

			const readBack = getReasonixProviderSettings(settings);
			expect(readBack.model).toBe("deepseek-v4-pro");
			expect(readBack.reasoningEffort).toBe("max");
			expect(readBack.maxOutputTokens).toBe(8192);
		});

		it("can clear a string field to empty", () => {
			const settings: Record<string, unknown> = {};
			updateReasonixProviderSettings(settings, { apiKey: "sk-123" });
			updateReasonixProviderSettings(settings, { apiKey: "" });

			const readBack = getReasonixProviderSettings(settings);
			expect(readBack.apiKey).toBe("");
		});

		it("can set budgetUsd to null", () => {
			const settings: Record<string, unknown> = {};
			updateReasonixProviderSettings(settings, { budgetUsd: 10 });
			updateReasonixProviderSettings(settings, { budgetUsd: null });

			const readBack = getReasonixProviderSettings(settings);
			expect(readBack.budgetUsd).toBeNull();
		});
	});

	describe("DEFAULT_REASONIX_PROVIDER_SETTINGS", () => {
		it("is frozen (immutable)", () => {
			expect(Object.isFrozen(DEFAULT_REASONIX_PROVIDER_SETTINGS)).toBe(true);
		});

		it("has expected default model", () => {
			expect(DEFAULT_REASONIX_PROVIDER_SETTINGS.model).toBe(
				"deepseek-v4-flash",
			);
		});

		it("has expected default reasoning effort", () => {
			expect(DEFAULT_REASONIX_PROVIDER_SETTINGS.reasoningEffort).toBe("high");
		});

		it("has empty apiKey by default", () => {
			expect(DEFAULT_REASONIX_PROVIDER_SETTINGS.apiKey).toBe("");
		});

		it("has memoryEnabled true by default", () => {
			expect(DEFAULT_REASONIX_PROVIDER_SETTINGS.memoryEnabled).toBe(true);
		});
	});
});
