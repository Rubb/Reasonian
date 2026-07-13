/**
 * TOML generation utility for reasonix.toml.
 * Creates a vault-safe Reasonix config file with sensible defaults.
 */

/**
 * Generate the content of a reasonix.toml file with vault-safe defaults.
 */
export function generateReasonixTomlContent(vaultPath: string): string {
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
workspace_root = "${vaultPath.replace(/\\/g, "\\\\")}"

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
 * Get the target path for reasonix.toml within the vault.
 */
export function getReasonixTomlPath(vaultPath: string): string {
	return `${vaultPath}/.reasonix`.replace(/\\/g, "/");
}

export function getReasonixTomlFilePath(vaultPath: string): string {
	return `${getReasonixTomlPath(vaultPath)}/reasonix.toml`;
}
