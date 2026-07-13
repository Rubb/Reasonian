/**
 * ACP stub implementations for services that previously used the V1 SDK.
 *
 * These features (title generation, instruction refinement, inline editing)
 * are handled natively by the Reasonix Go binary via ACP. The stubs allow
 * the plugin to compile and run without the V1 SDK while these features
 * await proper ACP reimplementation.
 */

import type {
	TitleGenerationService,
	TitleGenerationCallback,
	InstructionRefineService,
	InlineEditService,
	InlineEditRequest,
	InlineEditResult,
	RefineProgressCallback,
} from "../../../core/providers/types";
import type { InstructionRefineResult } from "../../../core/types";
import { AcpClient } from "../runtime/acpClient";

// ---------------------------------------------------------------------------
// Title Generation
// ---------------------------------------------------------------------------

export class AcpTitleGenerationService implements TitleGenerationService {
	private cancelled = false;

	async generateTitle(
		_conversationId: string,
		_userMessage: string,
		callback: TitleGenerationCallback,
	): Promise<void> {
		if (this.cancelled) return;
		// Title generation is handled natively by Reasonix via ACP.
		// Fallback: use a generic title until ACP integration is done.
		callback(_conversationId, {
			success: true,
			title: "Chat with Reasonix",
		});
	}

	cancel(): void {
		this.cancelled = true;
	}
}

// ---------------------------------------------------------------------------
// Instruction Refinement
// ---------------------------------------------------------------------------

export class AcpInstructionRefineService implements InstructionRefineService {
	resetConversation(): void {
		// No conversation state to reset — ACP binary manages sessions
	}

	async refineInstruction(
		rawInstruction: string,
		_existingInstructions: string,
		_onProgress?: RefineProgressCallback,
	): Promise<InstructionRefineResult> {
		// Instruction refinement is handled natively by Reasonix via ACP.
		// Pass through the raw instruction unchanged.
		return {
			success: true,
			refinedInstruction: rawInstruction,
		};
	}

	async continueConversation(
		_message: string,
		_onProgress?: RefineProgressCallback,
	): Promise<InstructionRefineResult> {
		return {
			success: false,
			error: "Instruction refinement conversation not available in stub mode.",
		};
	}

	cancel(): void {
		// No-op — ACP binary manages cancellation
	}
}

// ---------------------------------------------------------------------------
// Inline Edit
// ---------------------------------------------------------------------------

export class AcpInlineEditService implements InlineEditService {
	resetConversation(): void {
		// No conversation state to reset
	}

	async editText(_request: InlineEditRequest): Promise<InlineEditResult> {
		// Inline editing is handled natively by Reasonix via ACP.
		// Return a message indicating the feature needs reimplementation.
		return {
			success: false,
			error:
				"Inline editing is handled natively by Reasonix. Use the Reasonix CLI or enable ACP mode.",
		};
	}

	async continueConversation(
		_message: string,
		_contextFiles?: string[],
	): Promise<InlineEditResult> {
		return {
			success: false,
			error: "Inline editing conversation not available in stub mode.",
		};
	}

	cancel(): void {
		// No-op
	}
}

// ---------------------------------------------------------------------------
// Connectivity check
// ---------------------------------------------------------------------------

/**
 * Test ACP binary connectivity (replaces old runReasonixAuxiliaryChat).
 * Spawns the Reasonix binary and performs an initialize handshake.
 * Only tests binary and port availability, not actual API connectivity.
 */
export async function testAcpConnectivity(_apiKey?: string): Promise<string> {
	const client = new AcpClient({
		clientInfo: { name: "Reasonian", version: "0.1.1" },
		requestTimeoutMs: 10_000,
		spawnTimeoutMs: 10_000,
	});

	try {
		const result = await client.initialize();
		await client.shutdown();
		return `ACP Reasonix ${result.agentInfo.version ?? "unknown"} — binary connected`;
	} catch (error) {
		await client.shutdown().catch(() => {});
		throw new Error(`ACP connection failed: ${(error as Error).message}`);
	}
}
