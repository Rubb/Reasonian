/**
 * SecretMigration — idempotent migration of plaintext API keys to SecretStorage.
 *
 * Phase OA6: moves the API key from ReasonixProviderSettings `apiKey` field to
 * Obsidian's `SecretStorage`, storing only the secret ID in settings.
 *
 * The migration is:
 *   - Idempotent: re-running is safe (checks for existing secret).
 *   - Failure-safe: if SecretStorage throws, plaintext is preserved.
 *   - Non-destructive: legacy file is deleted only after new settings persist.
 *   - Silent on subsequent runs: no duplicate Notices.
 */

import { Notice } from "obsidian";
import type ClaudianPlugin from "../../main";
import {
	getReasonixProviderSettings,
	updateReasonixProviderSettings,
} from "../../providers/reasonix/settings";

/** Stable secret ID used for the DeepSeek API key. */
export const API_KEY_SECRET_ID = "reasonian-api-key";

/**
 * Run the idempotent API-key migration.
 *
 * Steps:
 *   1. Load current Reasonix settings.
 *   2. If `apiKeySecretId` is already set and the secret exists → skip (already migrated).
 *   3. If `apiKey` is non-empty → store to SecretStorage, set secret ID.
 *   4. Clear plaintext `apiKey` from settings.
 *   5. Notify the user once.
 *
 * @returns `true` if migration happened, `false` if already migrated or no key.
 */
export async function migrateApiKeyToSecretStorage(
	plugin: ClaudianPlugin,
): Promise<boolean> {
	const secretStorage = plugin.app.secretStorage;
	if (!secretStorage) {
		// SecretStorage not available (< Obsidian 1.11.4)
		return false;
	}

	const settings = getReasonixProviderSettings(
		plugin.settings as unknown as Record<string, unknown>,
	);

	// Already migrated?
	if (settings.apiKeySecretId === API_KEY_SECRET_ID && settings.apiKey === "") {
		const existingSecret = secretStorage.getSecret(API_KEY_SECRET_ID);
		if (existingSecret !== null) {
			return false; // Already migrated
		}
	}

	// No plaintext key to migrate?
	if (!settings.apiKey || settings.apiKey.trim() === "") {
		// Mark as migrated if secret already exists (cleanup state)
		if (
			settings.apiKeySecretId !== API_KEY_SECRET_ID &&
			secretStorage.getSecret(API_KEY_SECRET_ID) !== null
		) {
			updateReasonixProviderSettings(
				plugin.settings as unknown as Record<string, unknown>,
				{ apiKeySecretId: API_KEY_SECRET_ID, apiKey: "" },
			);
			try {
				await plugin.saveSettings();
			} catch {
				updateReasonixProviderSettings(
					plugin.settings as unknown as Record<string, unknown>,
					{
						apiKeySecretId: settings.apiKeySecretId,
						apiKey: settings.apiKey,
					},
				);
				return false;
			}
		}
		return false;
	}

	try {
		// Store to SecretStorage
		await secretStorage.setSecret(API_KEY_SECRET_ID, settings.apiKey);
	} catch {
		// SecretStorage failed — keep plaintext key, log warning
		console.warn(
			"[Reasonian] SecretStorage.setSecret failed; keeping plaintext API key.",
		);
		return false;
	}

	// Update settings: store only the secret ID, clear the plaintext key
	updateReasonixProviderSettings(
		plugin.settings as unknown as Record<string, unknown>,
		{
			apiKeySecretId: API_KEY_SECRET_ID,
			apiKey: "",
		},
	);
	try {
		await plugin.saveSettings();
	} catch {
		// Keep the in-memory state consistent with the still-persisted plaintext
		// settings. The already-created secret is harmless and makes a later
		// retry possible without losing the key.
		updateReasonixProviderSettings(
			plugin.settings as unknown as Record<string, unknown>,
			{
				apiKeySecretId: settings.apiKeySecretId,
				apiKey: settings.apiKey,
			},
		);
		return false;
	}

	new Notice(
		"Reasonian API key migrated to SecretStorage for improved security.",
		8000,
	);

	return true;
}

/**
 * Read the API key from SecretStorage, falling back to plaintext settings.
 *
 * Used by the runtime to get the actual API key value regardless of
 * migration state.
 */
export function readApiKey(
	plugin: ClaudianPlugin,
): string | null {
	const settings = getReasonixProviderSettings(
		plugin.settings as unknown as Record<string, unknown>,
	);

	// If plaintext key exists (pre-migration or fallback), use it
	if (settings.apiKey) {
		return settings.apiKey;
	}

	// Try SecretStorage
	if (settings.apiKeySecretId) {
		try {
			const secret = plugin.app.secretStorage?.getSecret(
				settings.apiKeySecretId,
			);
			if (secret !== null && secret !== undefined) {
				return secret;
			}
		} catch {
			// SecretStorage unavailable
		}
	}

	return null;
}
