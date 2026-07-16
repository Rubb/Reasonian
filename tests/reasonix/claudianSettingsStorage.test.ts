import {
	CLAUDIAN_SETTINGS_PATH,
	ClaudianSettingsStorage,
	LEGACY_CLAUDIAN_SETTINGS_PATH,
} from "../../src/app/settings/ClaudianSettingsStorage";

describe("ClaudianSettingsStorage", () => {
	function makeHarness(options?: {
		pluginData?: Record<string, unknown>;
		legacyPath?: string;
		legacySettings?: Record<string, unknown>;
		saveError?: Error;
	}) {
		let pluginData = options?.pluginData ?? {};
		const existingPaths = new Set(
			options?.legacyPath ? [options.legacyPath] : [],
		);
		const adapter = {
			exists: jest.fn(async (path: string) => existingPaths.has(path)),
			read: jest.fn(async () => JSON.stringify(options?.legacySettings ?? {})),
			delete: jest.fn(async (path: string) => {
				existingPaths.delete(path);
			}),
		};
		const plugin = {
			loadData: jest.fn(async () => pluginData),
			saveData: jest.fn(async (data: Record<string, unknown>) => {
				if (options?.saveError) throw options.saveError;
				pluginData = data;
			}),
		};

		return {
			storage: new ClaudianSettingsStorage(adapter as any, plugin as any),
			adapter,
			plugin,
			getPluginData: () => pluginData,
		};
	}

	it("loads normal settings from plugin data without reading a vault file", async () => {
		const harness = makeHarness({
			pluginData: {
				tabManagerState: { activeTabId: "tab-1", openTabs: [] },
				claudianSettings: {
					userName: "Vault user",
					providerConfigs: {
						reasonix: { model: "deepseek-v4-pro" },
					},
				},
			},
		});

		const settings = await harness.storage.load();

		expect(settings.userName).toBe("Vault user");
		expect(harness.adapter.read).not.toHaveBeenCalled();
		expect(harness.plugin.saveData).not.toHaveBeenCalled();
	});

	it.each([CLAUDIAN_SETTINGS_PATH, LEGACY_CLAUDIAN_SETTINGS_PATH])(
		"migrates %s only after plugin data persistence succeeds",
		async (legacyPath) => {
			const harness = makeHarness({
				pluginData: {
					tabManagerState: { activeTabId: "tab-1", openTabs: [] },
				},
				legacyPath,
				legacySettings: {
					userName: "Migrated user",
					providerConfigs: {
						reasonix: { apiKey: "sk-legacy" },
					},
				},
			});

			const settings = await harness.storage.load();

			expect(settings.userName).toBe("Migrated user");
			expect(harness.getPluginData()).toMatchObject({
				tabManagerState: { activeTabId: "tab-1", openTabs: [] },
				claudianSettings: {
					userName: "Migrated user",
				},
			});
			expect(harness.adapter.delete).toHaveBeenCalledWith(legacyPath);
			expect(
				harness.plugin.saveData.mock.invocationCallOrder[0],
			).toBeLessThan(harness.adapter.delete.mock.invocationCallOrder[0]);
		},
	);

	it("does not delete the legacy settings file when plugin saveData fails", async () => {
		const harness = makeHarness({
			legacyPath: CLAUDIAN_SETTINGS_PATH,
			legacySettings: { userName: "Still legacy" },
			saveError: new Error("disk full"),
		});

		await expect(harness.storage.load()).rejects.toThrow("disk full");
		expect(harness.adapter.delete).not.toHaveBeenCalled();
	});

	it("preserves unrelated plugin data when saving settings", async () => {
		const harness = makeHarness({
			pluginData: {
				tabManagerState: { activeTabId: "tab-2", openTabs: [] },
			},
		});

		await harness.storage.save({ userName: "Saved user" } as any);

		expect(harness.getPluginData()).toEqual({
			tabManagerState: { activeTabId: "tab-2", openTabs: [] },
			claudianSettings: { userName: "Saved user" },
		});
	});
});
