import type { ProviderRegistration } from "../../core/providers/types";
import {
	AcpInlineEditService,
	AcpInstructionRefineService,
	AcpTitleGenerationService,
} from "./auxiliary/acpStubs";
import { REASONIX_PROVIDER_CAPABILITIES } from "./capabilities";
import { reasonixSettingsReconciler } from "./env/ReasonixSettingsReconciler";
import { ReasonixConversationHistoryService } from "./history/ReasonixConversationHistoryService";
import { ReasonixChatRuntime } from "./runtime/ReasonixChatRuntime";
import { ReasonixTaskResultInterpreter } from "./runtime/ReasonixTaskResultInterpreter";
import { reasonixChatUIConfig } from "./ui/ReasonixChatUIConfig";

export const reasonixProviderRegistration: ProviderRegistration = {
	displayName: "Reasonix",
	blankTabOrder: 10,
	isEnabled: () => true,
	capabilities: REASONIX_PROVIDER_CAPABILITIES,
	environmentKeyPatterns: [/^DEEPSEEK_/i, /^REASONIX_/i],
	chatUIConfig: reasonixChatUIConfig,
	settingsReconciler: reasonixSettingsReconciler,
	createRuntime: ({ plugin }) => {
		const runtime = new ReasonixChatRuntime();
		runtime.setPlugin(plugin);
		return runtime;
	},
	createTitleGenerationService: (plugin) => new AcpTitleGenerationService(plugin),
	createInstructionRefineService: (plugin) => new AcpInstructionRefineService(plugin),
	createInlineEditService: (plugin) => new AcpInlineEditService(plugin),
	historyService: new ReasonixConversationHistoryService(),
	taskResultInterpreter: new ReasonixTaskResultInterpreter(),
};
