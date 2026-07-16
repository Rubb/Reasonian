# Reasonian

**Reasonian** embeds [Reasonix](https://github.com/esengine/DeepSeek-Reasonix) — the native DeepSeek coding agent — into your Obsidian sidebar. It provides file read/write, search, shell commands, MCP tools, and multi-step workflows directly inside your vault.

> Based on [Claudian](https://github.com/YishenTu/claudian) (MIT License), with the Claude backend replaced by Reasonix.

![Preview](./效果图.png)

---

## Features

- 💬 **Sidebar Chat** — Multi-tab, streaming output, thinking block display
- 🧠 **DeepSeek V4** — Flash / Pro models with reasoning effort control
- 🔧 **Tool Set** — File read/write, shell commands, web search, MCP servers
- 📝 **Inline Editing** — Select any text in a note, let the agent edit it
- 🎯 **Plan Mode** — Plan first, then execute — safe and controlled
- 🔄 **Session Persistence** — Messages saved to vault, survive restarts
- 🎨 **Slash Commands** — `/compact`, `/new`, `/model`, `/clear` and more
- 🌍 **i18n** — 10 languages supported
- 🧩 **Custom System Prompt** — Edit agent instructions in settings
- 💾 **Long-Term Memory** — REASONIX.md and user memory for cross-session knowledge

## Installation

> Not yet published to the Obsidian community plugin marketplace. Install manually.

1. Download the latest `main.js`, `styles.css`, `manifest.json` from [Releases](https://github.com/Reject-Reality/Reasonian/releases)
2. Create a folder `.obsidian/plugins/reasonian/` in your vault
3. Copy the three files into that folder
4. Restart Obsidian
5. Go to Settings → Community plugins → Turn off Safe Mode → Enable **Reasonian**

---

## Configuration

1. Open Obsidian Settings → **Reasonian**
2. Enter your **API Key** (get one from [DeepSeek Platform](https://platform.deepseek.com/api_keys))
3. Optional settings:
   - **Model**: `deepseek-v4-flash` (fast) / `deepseek-v4-pro` (deep thinking)
   - **Reasoning Effort**: low / medium / high
   - **Custom System Prompt**: additional instructions appended to every turn (set in Obsidian Settings → Reasonian → Content section)
   - **reasonix.toml**: Advanced settings — agent identity (`system_prompt`), permissions mode (Review / YOLO / Plan), sandbox, long-term memory, and tool configuration — are configured via `reasonix.toml`. See [reasonix.toml Configuration](#reasonixtoml-configuration) below.

---

## reasonix.toml Configuration

Reasonian hosts the Reasonix binary and does **not** reimplement its runtime configuration in the plugin UI. Some settings are passed over ACP (Agent Client Protocol) to control the binary at session start; the rest must be configured directly in `reasonix.toml` (placed in your vault root, or in `~/.reasonix/config.toml`).

### ACP-Wired Settings (managed in the Obsidian plugin UI)

| Setting | How It Reaches the Binary |
|---|---|
| `apiKey` | Passed as `DEEPSEEK_API_KEY` environment variable when spawning the binary |
| `model` | Passed via `--model` CLI flag on binary launch |
| `reasoningEffort` | Sent via `session/set_config_option` ACP message after session creation |
| `binaryPath` | Path to the Reasonix binary (auto-resolved if empty); controls which binary is launched |
| MCP servers | Converted to `AcpMcpServerSpec[]` and sent in `session/new` ACP message |

### reasonix.toml-Controlled Settings (configured in a TOML file)

| Section | Key | Description |
|---|---|---|
| `[agent]` | `system_prompt` | **The agent's core identity.** Use this to override DeepSeek's built-in persona, add instructions, or change behavior. This is the primary way to customize how Reasonix behaves — distinct from the plugin-level "Custom system prompt" in Obsidian settings, which is _appended_ to every turn. |
| `[agent]` | `planner_model` | Model used for planning phase (if `auto_plan` is enabled) |
| `[agent]` | `auto_plan` | Whether to plan before executing (`true` / `false`) |
| `[agent]` | `max_steps` | Maximum tool-call steps per turn |
| `[agent]` | `max_output_tokens` | Maximum tokens per model response |
| `[permissions]` | `allow` | List of approved tools (e.g., `["explore"]`). See [Example `reasonix.toml`](#example-reasonixtoml). |
| `[sandbox]` | `enabled`, `work_dir`, `allowed_commands` | Sandbox and execution restrictions |
| `[tools]` | Various | Tool-specific configuration (web search, file I/O limits) |
| `[environment]` | `variables` | Environment variables injected into the Reasonix process |
| `[provider]` | `base_url` | API base URL override (e.g., for self-hosted endpoints) |
| `[memory]` | `enabled`, `project_root`, `home_dir` | Long-term memory settings |

> **Note:** Settings such as `baseUrl`, `maxOutputTokens`, `memoryEnabled`, `projectMemoryRoot`, `memoryHomeDir`, and `webToolsEnabled` still _exist_ in the plugin settings object (for internal state), but they are **not wired to ACP** — their values take effect only when the binary reads them from `reasonix.toml`. The Reasonix settings tab displays `projectMemoryRoot` and `memoryHomeDir` as read-only Runtime info; the other fields are not shown in the UI.

### Resolution Order

When Reasonian launches the Reasonix binary, configuration is resolved in this priority (highest first):

1. **CLI flags / ACP messages** — set by the plugin (model, API key, reasoning effort, MCP servers)
2. **Local `reasonix.toml`** — placed in the vault root directory
3. **`~/.reasonix/config.toml`** — user home directory global config
4. **Built-in defaults** — compiled into the Reasonix binary

### Changing Agent Identity / System Prompt

The `[agent].system_prompt` field in `reasonix.toml` controls the agent's core identity — who Reasonix says it is and how it behaves. This is distinct from the plugin-level "Custom system prompt" in Obsidian Settings → Reasonian, which is _appended_ to every turn as additional instructions.

Use `reasonix.toml` for identity-level changes (persona, rules, constraints) and the plugin's custom system prompt for session-specific or vault-specific instructions.

#### Example `reasonix.toml`

```toml
[agent]
system_prompt = """You are an expert Obsidian plugin developer.
You write clean TypeScript, prefer simple solutions, and always ask before destructive operations."""
planner_model = "deepseek-v4-pro"
auto_plan = true
max_steps = 30

[permissions]
allow = ["explore", "read", "edit", "command"]

[sandbox]
enabled = true
work_dir = "."

[environment]
variables = { NODE_ENV = "development" }
```

---

## Architecture

| Layer | Purpose | Details |
|---|---|---|
| **app** | Shared defaults & plugin storage | `defaultSettings`, `ClaudianSettingsStorage`, `SharedStorageService` |
| **core** | Provider-agnostic contracts | Runtime, registry, tools, types |
| **providers/reasonix** | Reasonix runtime adaptor | `ChatRuntime` impl, session service, tool registration, UI config |
| **features/chat** | Main sidebar chat UI | `ClaudianView`, controllers, renderers, state management |
| **features/inline-edit** | Inline edit modal | `InlineEditModal` |
| **features/settings** | Settings page | General + API config + system prompt |
| **shared** | Reusable UI components | Dropdowns, modals, mention UI, icons |
| **i18n** | Internationalization | 10 languages |
| **utils** | Cross-cutting utilities | Editor, path, markdown, diff, context, images |
| **style** | Modular CSS | Components, toolbar, features, settings, modals |

---

## Limitations

### External Context Paths

Reasonian supports **external context paths** — directories outside your vault that you can add via the folder icon in the chat toolbar. When you add an external directory, the plugin:

- Includes file paths from those directories in the prompt, so the agent can read them using its filesystem tools
- Persists the external paths with your conversation so they survive restarts
- Makes files from external directories available in the `@`-mention dropdown

**What the binary does not do:** The Reasonix agent binary runs with its working directory set to your vault root. It is **not** aware of external directories at the filesystem level. This means:

- The binary's file autocomplete and directory listing tools only see vault contents
- The agent can only read or edit files in external directories if the file paths were already included in the prompt context by the plugin
- The agent cannot discover new files in external directories on its own

In practice, this works well for most workflows: mention the external files you want the agent to work with, and the plugin ensures the binary sees them. The agent just cannot freely explore external directories the way it can explore your vault.

---

## Storage Layout

| Path | Contents |
|---|---|
| `.reasonix/sessions/{id}.messages.json` | Chat message persistence |
| `.reasonix/settings.json` | Plugin settings |
| `.reasonix/mcp.json` | MCP server configuration |
| `.reasonix/commands/**/*.md` | User slash commands |
| `.reasonix/skills/*/SKILL.md` | User skills |
| `~/.reasonix/memory/` | User memory (global + per-project) |
| `REASONIX.md` (vault root) | Project memory |

---

## Development

```bash
git clone https://github.com/Reject-Reality/Reasonian.git
cd reasonian

# Build Reasonix dependency first
cd ../DeepSeek-Reasonix
npm install --ignore-scripts
npx tsup src/index.ts --format esm --dts --clean --sourcemap --target node22 --outDir dist
cd ../reasonian

npm run dev         # Watch + auto-build
npm run build       # Production build
npm run typecheck   # TypeScript type checking
```

---

## Credits

- [Claudian](https://github.com/YishenTu/claudian) — Based on this excellent Obsidian plugin architecture
- [Reasonix](https://github.com/esengine/DeepSeek-Reasonix) — DeepSeek-native coding agent engine
- [DeepSeek](https://deepseek.com) — High-quality LLM API

## License

MIT
