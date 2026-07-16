import * as path from "path";
import { Notice, SecretComponent, Setting } from "obsidian";

import type { McpServerManager } from "../../../core/mcp/McpServerManager";
import type {
	AppMcpStorage,
	ProviderSettingsTabRenderer,
	ProviderSettingsTabRendererContext,
} from "../../../core/providers/types";
import { renderEnvironmentSettingsSection } from "../../../features/settings/ui/EnvironmentSettingsSection";
import { McpSettingsManager } from "../../../features/settings/ui/McpSettingsManager";
import { getVaultPath } from "../../../utils/path";
import type { ReasonixCommandCatalog } from "../app/ReasonixCommandCatalog";
import { testAcpConnectivity } from "../auxiliary/acpStubs";
import {
	generateReasonixTomlContent,
	getReasonixTomlFilePath,
	getReasonixTomlPath,
} from "../auxiliary/tomlGenerator";
import { ReasonixCommandSettingsManager } from "./ReasonixCommandSettingsManager";
import { reasonixChatUIConfig } from "./ReasonixChatUIConfig";
import { trReasonix } from "./reasonixI18n";
import {
	getReasonixProviderSettings,
	updateReasonixProviderSettings,
} from "../settings";
import { readApiKey } from "../../../app/settings/SecretMigration";

export class ReasonixSettingsTabRenderer
	implements ProviderSettingsTabRenderer
{
	constructor(
		private readonly mcpStorage: AppMcpStorage,
		private readonly mcpServerManager: McpServerManager,
		private readonly commandCatalog: ReasonixCommandCatalog,
	) {}

	render(
		container: HTMLElement,
		context: ProviderSettingsTabRendererContext,
	): void {
		container.empty();

		new Setting(container).setName(trReasonix("workspaceHeading")).setHeading();
		const settings = getReasonixProviderSettings(
			context.plugin.settings as unknown as Record<string, unknown>,
		);
		const vaultPath = getVaultPath(context.plugin.app) ?? "";
		const pluginDirName =
			context.plugin.manifest.dir || context.plugin.manifest.id || "reasonian";
		const mcpConfigPath = vaultPath
			? path.join(vaultPath, ".reasonix", "mcp.json")
			: ".reasonix/mcp.json";
		const grammarPath = vaultPath
			? path.join(vaultPath, ".obsidian", "plugins", pluginDirName, "grammars")
			: ".obsidian/plugins/<plugin>/grammars";
		const projectMemoryRoot =
			settings.projectMemoryRoot.trim() || vaultPath || "(vault root)";
		const reasonixHome = settings.memoryHomeDir.trim() || "~/.reasonix";
		const reloadReasonixSettings = async (): Promise<void> => {
			for (const view of context.plugin.getAllViews()) {
				const tabManager = view.getTabManager();
				if (!tabManager) {
					continue;
				}

				await tabManager.broadcastToAllTabs(async (service) => {
					if (service.providerId !== "reasonix") {
						return;
					}

					const reload = (
						service as { reloadProviderSettings?: () => Promise<void> }
					).reloadProviderSettings;
					if (reload) {
						await reload.call(service);
					}
				});
			}
		};
		const saveSettings = async (
			updates: Partial<typeof settings>,
		): Promise<void> => {
			updateReasonixProviderSettings(
				context.plugin.settings as unknown as Record<string, unknown>,
				updates,
			);
			await context.plugin.saveSettings();
		};

		const runtimeSection = container.createDiv({
			cls: "claudian-provider-settings-section claudian-provider-settings-section--runtime",
		});
		new Setting(runtimeSection)
			.setName("Reasonix Runtime")
			.setDesc(
				settings.apiKey || settings.apiKeySecretId
					? `Ready to start sessions. Default model: ${settings.model}.`
					: "Setup required. Add a DeepSeek API key to enable Reasonix chat.",
			);

		new Setting(runtimeSection)
			.setName("API Key")
			.setDesc(
				"Select or create the Obsidian secret used by Reasonix chat and auxiliary services.",
			)
			.addComponent((containerEl) =>
				new SecretComponent(context.plugin.app, containerEl)
					.setValue(settings.apiKeySecretId)
					.onChange(async (secretId) => {
						await saveSettings({
							apiKeySecretId: secretId,
							apiKey: "",
						});
						await reloadReasonixSettings();
					}),
			);

		new Setting(runtimeSection)
			.setName("Model")
			.setDesc("Default model used for new Reasonix turns.")
			.addDropdown((dropdown) => {
				for (const option of reasonixChatUIConfig.getModelOptions({})) {
					dropdown.addOption(option.value, option.label);
				}
				dropdown.setValue(settings.model).onChange(async (value) => {
					await saveSettings({ model: value, lastModel: value });
					context.refreshModelSelectors();
					await reloadReasonixSettings();
				});
			});

		new Setting(runtimeSection)
			.setName("Reasoning Effort")
			.setDesc("Controls how much deliberate reasoning Reasonix uses per turn.")
			.addDropdown((dropdown) => {
				for (const option of reasonixChatUIConfig.getReasoningOptions(
					settings.model,
				)) {
					dropdown.addOption(option.value, option.label);
				}
				dropdown.setValue(settings.reasoningEffort).onChange(async (value) => {
					await saveSettings({
						reasoningEffort: value as typeof settings.reasoningEffort,
					});
					context.refreshModelSelectors();
					await reloadReasonixSettings();
				});
			});

		new Setting(runtimeSection)
			.setName("Binary path")
			.setDesc(
				"Path to the Reasonix binary. Leave empty for auto-resolution (searches npm global, dev repo, PATH).",
			)
			.addText((text) =>
				text
					.setPlaceholder("auto-resolve")
					.setValue(settings.binaryPath)
					.onChange(async (value) => {
						await saveSettings({ binaryPath: value.trim() });
					}),
			);

		new Setting(runtimeSection)
			.setName("Runtime info")
			.setDesc(
				[
					`MCP config: ${mcpConfigPath}`,
					`Grammar assets: ${grammarPath}`,
					`Project memory root: ${projectMemoryRoot} (set in reasonix.toml)`,
					`Reasonix home: ${reasonixHome} (set in reasonix.toml)`,
				].join("\n"),
			);

		new Setting(runtimeSection)
			.setName("Generate reasonix.toml")
			.setDesc(
				`Generate a vault-safe reasonix.toml in .reasonix/. This file controls binary-level settings that the plugin cannot set via ACP, such as system_prompt, permissions mode, sandbox workspace root, and tool timeouts. Already-existing files will not be overwritten.`,
			)
			.addButton((button) => {
				button.setButtonText("Generate").onClick(async () => {
					const vaultPath = getVaultPath(context.plugin.app);
					if (!vaultPath) {
						new Notice("Cannot determine vault path.");
						return;
					}

					const filePath = getReasonixTomlFilePath();
					const adapter = context.plugin.app.vault.adapter;
					try {
						if (await adapter.exists(filePath)) {
							new Notice(
								`reasonix.toml already exists at ${filePath}. Delete it first to regenerate.`,
								6000,
							);
							return;
						}

						const dirPath = getReasonixTomlPath();
						if (!(await adapter.exists(dirPath))) {
							await adapter.mkdir(dirPath);
						}

						const content = generateReasonixTomlContent(vaultPath);
						await adapter.write(filePath, content);
						new Notice(`Generated reasonix.toml at ${filePath}`, 6000);
					} catch (error) {
						const message = error instanceof Error ? error.message : String(error);
						new Notice(`Failed to generate ${filePath}: ${message}`, 8000);
					}
				});
			});

		const runConnectivityCheck = async (
			mode: "api" | "model",
			triggerEl: HTMLButtonElement,
		): Promise<void> => {
			const latestSettings = getReasonixProviderSettings(
				context.plugin.settings as unknown as Record<string, unknown>,
			);
			const apiKey = readApiKey(context.plugin);
			if (!apiKey) {
				new Notice(
					"Add an API key before running the Reasonix connectivity check.",
				);
				return;
			}

			const idleLabel = mode === "api" ? "Test API Key" : "Test Model";
			const runningLabel =
				mode === "api" ? "Testing API Key..." : "Testing Model...";
			triggerEl.disabled = true;
			triggerEl.setText(runningLabel);

			try {
				const reply = await testAcpConnectivity(apiKey);
				const successMessage =
					mode === "api"
						? `Reasonix API check passed. ${reply}`
						: `Reasonix model check passed for ${latestSettings.model}. ${reply}`;
				new Notice(successMessage, 6000);
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				const failureMessage =
					mode === "api"
						? `Reasonix API check failed: ${message}`
						: `Reasonix model check failed: ${message}`;
				new Notice(failureMessage, 8000);
			} finally {
				triggerEl.disabled = false;
				triggerEl.setText(idleLabel);
			}
		};

		new Setting(runtimeSection)
			.setName("Connectivity Checks")
			.setDesc(
				"Validate the current API key, base URL, and selected model without opening a chat tab.",
			)
			.addButton((button) => {
				button.setButtonText("Test API Key").onClick(async () => {
					await runConnectivityCheck("api", button.buttonEl);
				});
			})
			.addButton((button) => {
				button
					.setButtonText("Test Model")
					.setCta()
					.onClick(async () => {
						await runConnectivityCheck("model", button.buttonEl);
					});
			});

		const commandSection = container.createDiv({
			cls: "claudian-provider-settings-section claudian-provider-settings-section--commands",
		});
		new Setting(commandSection)
			.setName("Vault prompt templates")
			.setDesc(
				"Manage lightweight vault-local prompt templates that help launch Reasonix with Obsidian context. This is intentionally simpler than a native Reasonix skill runtime.",
			);

		const commandManagerContainer = commandSection.createDiv({
			cls: "claudian-mcp-container",
		});
		new ReasonixCommandSettingsManager(
			commandManagerContainer,
			context.plugin.app,
			this.commandCatalog,
		);

		const mcpSection = container.createDiv({
			cls: "claudian-provider-settings-section claudian-provider-settings-section--mcp",
		});
		new Setting(mcpSection)
			.setName("MCP integration")
			.setDesc(
				"Configure MCP servers that Reasonix can access through the Obsidian host. Reasonian provides the host-side wiring and status surface; server behavior remains owned by Reasonix and the MCP servers themselves.",
			);

		const mcpManagerContainer = mcpSection.createDiv({
			cls: "claudian-provider-mcp-settings",
		});
		new McpSettingsManager(mcpManagerContainer, {
			app: context.plugin.app,
			mcpStorage: this.mcpStorage,
			broadcastMcpReload: async () => {
				await this.mcpServerManager.loadServers();

				for (const view of context.plugin.getAllViews()) {
					const tabManager = view.getTabManager();
					if (!tabManager) {
						continue;
					}

					await tabManager.broadcastToAllTabs((service) =>
						service.reloadMcpServers(),
					);

					for (const tab of tabManager.getAllTabs()) {
						tab.ui.mcpServerSelector?.setMcpManager(this.mcpServerManager);
						tab.ui.fileContextManager?.setMcpManager(this.mcpServerManager);
					}
				}
			},
		});

		renderEnvironmentSettingsSection({
			container,
			plugin: context.plugin,
			scope: "provider:reasonix",
			heading: trReasonix("environmentHeading"),
			name: trReasonix("environmentName"),
			desc: trReasonix("environmentDesc"),
			placeholder: trReasonix("environmentPlaceholder"),
			renderCustomContextLimits: (target) =>
				context.renderCustomContextLimits(target, "reasonix"),
		});
	}
}
