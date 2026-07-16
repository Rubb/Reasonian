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

		it("reads all 16 fields from config", () => {
			const config = {
				apiKey: "sk-123",
				apiKeySecretId: "",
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

	describe("DS4: validated settings boundary", () => {
		it("returns defaults when providerConfigs is null", () => {
			const result = getReasonixProviderSettings({
				providerConfigs: null,
			} as any);
			expect(result).toEqual(DEFAULT_REASONIX_PROVIDER_SETTINGS);
		});

		it("returns defaults when providerConfigs.reasonix is a string", () => {
			const result = getReasonixProviderSettings({
				providerConfigs: { reasonix: "invalid" },
			} as any);
			expect(result).toEqual(DEFAULT_REASONIX_PROVIDER_SETTINGS);
		});

		it("apiKey as number falls back to empty string", () => {
			const result = getReasonixProviderSettings({
				providerConfigs: { reasonix: { apiKey: 12345 } },
			});
			expect(result.apiKey).toBe("");
		});

		it("model as number falls back to default", () => {
			const result = getReasonixProviderSettings({
				providerConfigs: { reasonix: { model: true } },
			});
			expect(result.model).toBe("deepseek-v4-flash");
		});

		it("reasoningEffort invalid value falls back to default", () => {
			const result = getReasonixProviderSettings({
				providerConfigs: { reasonix: { reasoningEffort: "ultra" } },
			});
			expect(result.reasoningEffort).toBe("high");
		});

		it("maxOutputTokens NaN/Infinity/negative falls back to default", () => {
			const r1 = getReasonixProviderSettings({
				providerConfigs: { reasonix: { maxOutputTokens: NaN } },
			});
			expect(r1.maxOutputTokens).toBe(0);

			const r2 = getReasonixProviderSettings({
				providerConfigs: { reasonix: { maxOutputTokens: Infinity } },
			});
			expect(r2.maxOutputTokens).toBe(0);

			const r3 = getReasonixProviderSettings({
				providerConfigs: { reasonix: { maxOutputTokens: -5 } },
			});
			expect(r3.maxOutputTokens).toBe(0);
		});

		it("budgetUsd preserves null and rejects invalid types", () => {
			// null is valid
			const r1 = getReasonixProviderSettings({
				providerConfigs: { reasonix: { budgetUsd: null } },
			});
			expect(r1.budgetUsd).toBeNull();

			// string -> null
			const r2 = getReasonixProviderSettings({
				providerConfigs: { reasonix: { budgetUsd: "10" } },
			});
			expect(r2.budgetUsd).toBeNull();

			// valid number preserved
			const r3 = getReasonixProviderSettings({
				providerConfigs: { reasonix: { budgetUsd: 5.5 } },
			});
			expect(r3.budgetUsd).toBe(5.5);
		});

		it("preserves valid falsy values: false, 0, empty string", () => {
			const result = getReasonixProviderSettings({
				providerConfigs: {
					reasonix: {
						memoryEnabled: false,
						maxOutputTokens: 0,
						baseUrl: "",
						apiKey: "",
					},
				},
			});
			expect(result.memoryEnabled).toBe(false);
			expect(result.maxOutputTokens).toBe(0);
			expect(result.baseUrl).toBe("");
			expect(result.apiKey).toBe("");
		});

		it("memoryEnabled non-boolean falls back to default true", () => {
			const r1 = getReasonixProviderSettings({
				providerConfigs: { reasonix: { memoryEnabled: "yes" } },
			});
			expect(r1.memoryEnabled).toBe(true);

			const r2 = getReasonixProviderSettings({
				providerConfigs: { reasonix: { memoryEnabled: 1 } },
			});
			expect(r2.memoryEnabled).toBe(true);
		});

		it("webToolsEnabled non-boolean falls back to default false", () => {
			const result = getReasonixProviderSettings({
				providerConfigs: { reasonix: { webToolsEnabled: "true" } },
			});
			expect(result.webToolsEnabled).toBe(false);
		});

		it("maxIterPerTurn non-positive falls back to default", () => {
			const r1 = getReasonixProviderSettings({
				providerConfigs: { reasonix: { maxIterPerTurn: 0 } },
			});
			expect(r1.maxIterPerTurn).toBe(50);

			const r2 = getReasonixProviderSettings({
				providerConfigs: { reasonix: { maxIterPerTurn: -1 } },
			});
			expect(r2.maxIterPerTurn).toBe(50);
		});

		it("valid configs are unchanged", () => {
			const config = {
				apiKey: "sk-custom",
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
			const result = getReasonixProviderSettings({
				providerConfigs: { reasonix: config },
			});
			expect(result.apiKey).toBe("sk-custom");
			expect(result.model).toBe("deepseek-v4-pro");
			expect(result.maxOutputTokens).toBe(4096);
			expect(result.budgetUsd).toBe(10.5);
			expect(result.memoryEnabled).toBe(false);
			expect(result.webToolsEnabled).toBe(true);
		});
	});
});
