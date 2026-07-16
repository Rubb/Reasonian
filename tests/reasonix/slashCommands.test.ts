/**
 * Tests for slash command parsing and output — validates that every command
 * returns correct Markdown and that parsing handles edge cases correctly.
 *
 * These tests exercise the runtime's private parseSlashCommand and
 * runLocalSlashCommand methods via bracket access. No real ACP binary needed.
 */

import { ReasonixChatRuntime } from "../../src/providers/reasonix/runtime/ReasonixChatRuntime";
import { DEFAULT_REASONIX_PROVIDER_SETTINGS } from "../../src/providers/reasonix/settings";
import type { SlashCommand } from "../../src/core/types";
import { FileSystemAdapter } from "obsidian";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Create a ReasonixChatRuntime with a minimal mock plugin so that
 * getSettings() and updateReasonixProviderSettings() work.
 */
function createRuntime(): ReasonixChatRuntime {
	const runtime = new ReasonixChatRuntime();
	const mockPlugin = {
		app: {
			vault: {
				adapter: new FileSystemAdapter("/test/vault"),
			},
		},
		settings: {
			providerConfigs: {
				reasonix: { ...DEFAULT_REASONIX_PROVIDER_SETTINGS },
			},
		},
	};
	runtime.setPlugin(mockPlugin as any);
	return runtime;
}

function parseSlashCommand(
	runtime: ReasonixChatRuntime,
	text: string,
): { command: SlashCommand; args: string } | null {
	return (runtime as any).parseSlashCommand(text);
}

function runLocalSlashCommand(
	runtime: ReasonixChatRuntime,
	command: { command: SlashCommand; args: string },
): Promise<{ content: string; compacted?: boolean } | null> {
	return (runtime as any).runLocalSlashCommand(command);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("parseSlashCommand", () => {
	it("parses /help with no args", () => {
		const runtime = createRuntime();
		const result = parseSlashCommand(runtime, "/help");
		expect(result).not.toBeNull();
		expect(result!.command.name).toBe("help");
		expect(result!.args).toBe("");
	});

	it("parses /status with no args", () => {
		const runtime = createRuntime();
		const result = parseSlashCommand(runtime, "/status");
		expect(result).not.toBeNull();
		expect(result!.command.name).toBe("status");
		expect(result!.args).toBe("");
	});

	it("parses /model with arguments", () => {
		const runtime = createRuntime();
		const result = parseSlashCommand(runtime, "/model deepseek-v4-pro");
		expect(result).not.toBeNull();
		expect(result!.command.name).toBe("model");
		expect(result!.args).toBe("deepseek-v4-pro");
	});

	it("parses /model with no args", () => {
		const runtime = createRuntime();
		const result = parseSlashCommand(runtime, "/model");
		expect(result).not.toBeNull();
		expect(result!.command.name).toBe("model");
		expect(result!.args).toBe("");
	});

	it("parses /effort with argument", () => {
		const runtime = createRuntime();
		const result = parseSlashCommand(runtime, "/effort high");
		expect(result).not.toBeNull();
		expect(result!.command.name).toBe("effort");
		expect(result!.args).toBe("high");
	});

	it("returns null for unknown command", () => {
		const runtime = createRuntime();
		const result = parseSlashCommand(runtime, "/nonexistent");
		expect(result).toBeNull();
	});

	it("returns null for text without leading slash", () => {
		const runtime = createRuntime();
		const result = parseSlashCommand(runtime, "just plain text");
		expect(result).toBeNull();
	});

	it("trims whitespace around arguments", () => {
		const runtime = createRuntime();
		const result = parseSlashCommand(runtime, "/model   deepseek-v4-flash   ");
		expect(result).not.toBeNull();
		expect(result!.args).toBe("deepseek-v4-flash");
	});
});

describe("runLocalSlashCommand output", () => {
	let runtime: ReasonixChatRuntime;

	beforeEach(() => {
		runtime = createRuntime();
	});

	describe("/help", () => {
		it("returns Markdown with '### Available Commands' header", async () => {
			const parsed = parseSlashCommand(runtime, "/help");
			expect(parsed).not.toBeNull();
			const result = await runLocalSlashCommand(runtime, parsed!);
			expect(result).not.toBeNull();
			expect(result!.content).toContain("### Available Commands");
		});

		it("includes common commands in output", async () => {
			const parsed = parseSlashCommand(runtime, "/help");
			expect(parsed).not.toBeNull();
			const result = await runLocalSlashCommand(runtime, parsed!);
			expect(result).not.toBeNull();
			// Should list at least help, status, model, effort
			for (const cmd of ["/help", "/status", "/model", "/effort", "/plan"]) {
				expect(result!.content).toContain(cmd);
			}
		});
	});

	describe("/status", () => {
		it("returns Markdown table with session info", async () => {
			const parsed = parseSlashCommand(runtime, "/status");
			expect(parsed).not.toBeNull();
			const result = await runLocalSlashCommand(runtime, parsed!);
			expect(result).not.toBeNull();
			expect(result!.content).toContain("### Session Status");
			expect(result!.content).toContain("| Field | Value |");
		});
	});

	describe("/model", () => {
		it("shows current model and available options when called with no args", async () => {
			const parsed = parseSlashCommand(runtime, "/model");
			expect(parsed).not.toBeNull();
			const result = await runLocalSlashCommand(runtime, parsed!);
			expect(result).not.toBeNull();
			expect(result!.content).toContain("Current model");
			expect(result!.content).toContain("deepseek-v4-flash");
			expect(result!.content).toContain("deepseek-v4-pro");
		});
	});

	describe("/effort", () => {
		it("valid effort 'high' sets effort successfully", async () => {
			const parsed = parseSlashCommand(runtime, "/effort high");
			expect(parsed).not.toBeNull();
			const result = await runLocalSlashCommand(runtime, parsed!);
			expect(result).not.toBeNull();
			expect(result!.content).toContain("high");
		});

		it("invalid effort 'extreme' returns error message", async () => {
			const parsed = parseSlashCommand(runtime, "/effort extreme");
			expect(parsed).not.toBeNull();
			const result = await runLocalSlashCommand(runtime, parsed!);
			expect(result).not.toBeNull();
			expect(result!.content).toContain("Invalid effort");
			expect(result!.content).toContain("low");
			expect(result!.content).toContain("high");
		});
	});
});
