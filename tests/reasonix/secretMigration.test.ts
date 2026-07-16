/**
 * Tests for SecretMigration — idempotent API key migration to SecretStorage.
 *
 * Covers:
 * - Normal migration: plaintext key → SecretStorage, apiKey cleared
 * - Idempotency: running twice is safe
 * - No-op when already migrated
 * - Failure recovery: SecretStorage throws, plaintext preserved
 * - No-op when no plaintext key
 * - readApiKey fallback behavior
 */

import { API_KEY_SECRET_ID, migrateApiKeyToSecretStorage, readApiKey } from "../../src/app/settings/SecretMigration";

describe("SecretMigration", () => {
	function makeMockPlugin(apiKey: string, apiKeySecretId: string) {
		const secretStore = new Map<string, string>();
		return {
			settings: {
				providerConfigs: {
					reasonix: {
						apiKey,
						apiKeySecretId,
					},
				},
			},
			app: {
				secretStorage: {
					getSecret: jest.fn((id: string) => secretStore.get(id) ?? null),
					setSecret: jest.fn(async (id: string, secret: string) => {
						secretStore.set(id, secret);
					}),
					listSecrets: jest.fn(() => Array.from(secretStore.keys())),
				},
			},
			saveSettings: jest.fn().mockResolvedValue(undefined),
		} as any;
	}

	describe("migrateApiKeyToSecretStorage", () => {
		it("migrates plaintext API key to SecretStorage", async () => {
			const plugin = makeMockPlugin("sk-test-key123", "");
			const result = await migrateApiKeyToSecretStorage(plugin);
			expect(result).toBe(true);
			// Secret stored
			expect(plugin.app.secretStorage.setSecret).toHaveBeenCalledWith(
				API_KEY_SECRET_ID,
				"sk-test-key123",
			);
			// Plaintext cleared from settings
			expect(plugin.settings.providerConfigs.reasonix.apiKey).toBe("");
			expect(plugin.settings.providerConfigs.reasonix.apiKeySecretId).toBe(API_KEY_SECRET_ID);
			expect(plugin.saveSettings).toHaveBeenCalled();
		});

		it("is idempotent — second run is a no-op", async () => {
			const plugin = makeMockPlugin("sk-key", "");
			// First migration
			await migrateApiKeyToSecretStorage(plugin);
			// Reset mocks
			plugin.app.secretStorage.setSecret.mockClear();
			plugin.saveSettings.mockClear();
			// Second migration
			const result = await migrateApiKeyToSecretStorage(plugin);
			expect(result).toBe(false);
			expect(plugin.app.secretStorage.setSecret).not.toHaveBeenCalled();
			expect(plugin.saveSettings).not.toHaveBeenCalled();
		});

		it("returns false when SecretStorage is unavailable", async () => {
			const plugin = makeMockPlugin("sk-key", "");
			plugin.app.secretStorage = undefined;
			const result = await migrateApiKeyToSecretStorage(plugin);
			expect(result).toBe(false);
		});

		it("preserves plaintext key when SecretStorage.setSecret fails", async () => {
			const plugin = makeMockPlugin("sk-key", "");
			plugin.app.secretStorage.setSecret.mockRejectedValue(new Error("storage full"));
			const result = await migrateApiKeyToSecretStorage(plugin);
			expect(result).toBe(false);
			// Plaintext preserved
			expect(plugin.settings.providerConfigs.reasonix.apiKey).toBe("sk-key");
			expect(plugin.settings.providerConfigs.reasonix.apiKeySecretId).toBe("");
		});

		it("restores plaintext settings when persisting the migration fails", async () => {
			const plugin = makeMockPlugin("sk-key", "");
			plugin.saveSettings.mockRejectedValue(new Error("save failed"));

			const result = await migrateApiKeyToSecretStorage(plugin);

			expect(result).toBe(false);
			expect(plugin.settings.providerConfigs.reasonix.apiKey).toBe("sk-key");
			expect(plugin.settings.providerConfigs.reasonix.apiKeySecretId).toBe("");
		});

		it("is no-op when no plaintext key and already migrated", async () => {
			const plugin = makeMockPlugin("", API_KEY_SECRET_ID);
			// Seed the secret store
			plugin.app.secretStorage.getSecret = jest.fn(() => "sk-existing");
			const result = await migrateApiKeyToSecretStorage(plugin);
			expect(result).toBe(false);
		});

		it("is no-op when no plaintext key and no secret exists", async () => {
			const plugin = makeMockPlugin("", "");
			const result = await migrateApiKeyToSecretStorage(plugin);
			expect(result).toBe(false);
		});
	});

	describe("readApiKey", () => {
		it("returns plaintext key when present (pre-migration)", async () => {
			const plugin = makeMockPlugin("sk-plaintext", "");
			const key = await readApiKey(plugin);
			expect(key).toBe("sk-plaintext");
		});

		it("returns secret from SecretStorage when migrated", async () => {
			const plugin = makeMockPlugin("", API_KEY_SECRET_ID);
			// Seed the secret
			plugin.app.secretStorage.getSecret = jest.fn((id: string) => {
				if (id === API_KEY_SECRET_ID) return "sk-from-secret";
				return null;
			});
			const key = await readApiKey(plugin);
			expect(key).toBe("sk-from-secret");
		});

		it("returns null when no key available", async () => {
			const plugin = makeMockPlugin("", "");
			const key = await readApiKey(plugin);
			expect(key).toBeNull();
		});
	});
});
