/**
 * TOML generation utility for reasonix.toml.
 * Creates a vault-safe Reasonix config file with sensible defaults.
 *
 * Uses smol-toml to encode the dynamic workspace path while preserving the
 * established, human-oriented template and comments.
 */

import { stringify } from "smol-toml";

/**
 * Generate the content of a reasonix.toml file with vault-safe defaults.
 */
export function generateReasonixTomlContent(vaultPath: string): string {
	const workspaceRoot = stringify({ workspace_root: vaultPath }).trim();

	return `# Reasonix configuration
# This file controls the Reasonix binary's behavior.
# See https://github.com/esengine/DeepSeek-Reasonix for full documentation.
#
# Resolution order: CLI flags/ACP messages > local reasonix.toml
#   > ~/.reasonix/config.toml > built-in defaults

default_model = "deepseek-v4-flash"

[agent]
# The agent's core identity and behavior rules
system_prompt = """You are Reasonix, a coding agent inside Obsidian.
You help users write, edit, and understand their vault notes and code.
Be concise, use plain language, and ask before making destructive changes."""

# Model used for planning phase (if auto_plan is enabled)
# planner_model = "deepseek-v4-pro"

# Whether to plan before executing
# auto_plan = true

# Maximum tool-call steps per turn
# max_steps = 30

[permissions]
# Permission mode: "ask" (default), "yolo" (auto-allow), or "plan" (plan-first)
mode = "ask"

# Pattern-based rules complement the Obsidian permission UI
# deny = ["Bash(rm -rf *)"]

[sandbox]
# Restrict the agent's filesystem access to the vault root
${workspaceRoot}

# Allow the agent to write anywhere within the workspace
# allow_write = true

# Directories the agent is forbidden from reading
# forbid_read = []

[tools]
# Tools explicitly enabled (empty = all available)
enabled = []

# Bash timeout in seconds (default 120)
bash_timeout_seconds = 120
`;
}

/**
 * Get the vault-relative path for the .reasonix directory.
 * This is a vault-relative path suitable for DataAdapter operations.
 */
export function getReasonixTomlPath(): string {
	return ".reasonix";
}

/**
 * Get the vault-relative path for the reasonix.toml file within the vault.
 * This is a vault-relative path suitable for DataAdapter operations.
 */
export function getReasonixTomlFilePath(): string {
	return ".reasonix/reasonix.toml";
}
