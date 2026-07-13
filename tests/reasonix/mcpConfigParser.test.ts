/**
 * Tests for McpConfigParser — parses MCP JSON from clipboard in multiple formats.
 */

import {
	parseClipboardConfig,
	tryParseClipboardConfig,
} from "../../src/core/mcp/McpConfigParser";

describe("McpConfigParser", () => {
	describe("parseClipboardConfig", () => {
		it("parses full Claude Code format with mcpServers wrapper", () => {
			const json = JSON.stringify({
				mcpServers: {
					"my-server": {
						command: "node",
						args: ["server.js"],
						env: { KEY: "value" },
					},
				},
			});

			const result = parseClipboardConfig(json);
			expect(result.servers).toHaveLength(1);
			expect(result.servers[0].name).toBe("my-server");
			expect(result.servers[0].config).toEqual({
				command: "node",
				args: ["server.js"],
				env: { KEY: "value" },
			});
			expect(result.needsName).toBe(false);
		});

		it("parses multiple servers in mcpServers wrapper", () => {
			const json = JSON.stringify({
				mcpServers: {
					server1: { command: "cmd1", args: [] },
					server2: { command: "cmd2" },
				},
			});

			const result = parseClipboardConfig(json);
			expect(result.servers).toHaveLength(2);
			expect(result.servers[0].name).toBe("server1");
			expect(result.servers[1].name).toBe("server2");
		});

		it("parses a single server config without a name", () => {
			const json = JSON.stringify({
				command: "node",
				args: ["index.js"],
				env: { PATH: "/usr/bin" },
			});

			const result = parseClipboardConfig(json);
			expect(result.servers).toHaveLength(1);
			expect(result.servers[0].name).toBe("");
			expect(result.needsName).toBe(true);
		});

		it("parses a single named server (format 3)", () => {
			const json = JSON.stringify({
				"my-tool": {
					command: "uvx",
					args: ["mcp-tool"],
				},
			});

			const result = parseClipboardConfig(json);
			expect(result.servers).toHaveLength(1);
			expect(result.servers[0].name).toBe("my-tool");
			expect(result.needsName).toBe(false);
		});

		it("parses multiple named servers without mcpServers wrapper", () => {
			const json = JSON.stringify({
				server1: { command: "cmd1", args: [] },
				server2: { command: "cmd2" },
			});

			const result = parseClipboardConfig(json);
			expect(result.servers).toHaveLength(2);
			expect(result.servers[0].name).toBe("server1");
			expect(result.servers[1].name).toBe("server2");
		});

		it("parses SSE server config", () => {
			const json = JSON.stringify({
				mcpServers: {
					"sse-server": {
						type: "sse",
						url: "https://example.com/sse",
						headers: { Authorization: "Bearer token" },
					},
				},
			});

			const result = parseClipboardConfig(json);
			expect(result.servers).toHaveLength(1);
			expect(result.servers[0].config).toMatchObject({
				type: "sse",
				url: "https://example.com/sse",
			});
		});

		it("parses HTTP server config", () => {
			const json = JSON.stringify({
				mcpServers: {
					"http-server": {
						type: "http",
						url: "https://example.com/api",
					},
				},
			});

			const result = parseClipboardConfig(json);
			expect(result.servers).toHaveLength(1);
			expect(result.servers[0].config).toMatchObject({
				type: "http",
				url: "https://example.com/api",
			});
		});

		it("throws on invalid JSON", () => {
			expect(() => parseClipboardConfig("not json")).toThrow("Invalid JSON");
		});

		it("throws on empty object", () => {
			expect(() => parseClipboardConfig("{}")).toThrow(
				"Invalid MCP configuration format",
			);
		});

		it("throws on non-object top-level value", () => {
			expect(() => parseClipboardConfig('"string"')).toThrow(
				"Invalid JSON object",
			);
		});

		it("throws on null top-level value", () => {
			expect(() => parseClipboardConfig("null")).toThrow("Invalid JSON object");
		});

		it("filters out invalid server configs in mcpServers", () => {
			const json = JSON.stringify({
				mcpServers: {
					valid: { command: "node" },
					invalid: { notACommand: true },
				},
			});

			const result = parseClipboardConfig(json);
			expect(result.servers).toHaveLength(1);
			expect(result.servers[0].name).toBe("valid");
		});

		it("throws when mcpServers has no valid configs", () => {
			const json = JSON.stringify({
				mcpServers: {
					bad: { unknownField: "value" },
				},
			});

			expect(() => parseClipboardConfig(json)).toThrow(
				"No valid server configs",
			);
		});

		it("preserves env variables in stdio config", () => {
			const json = JSON.stringify({
				"server-with-env": {
					command: "my-tool",
					args: ["--flag"],
					env: {
						API_KEY: "sk-123",
						BASE_URL: "https://api.example.com",
					},
				},
			});

			const result = parseClipboardConfig(json);
			expect(result.servers[0].config).toMatchObject({
				command: "my-tool",
				args: ["--flag"],
				env: { API_KEY: "sk-123", BASE_URL: "https://api.example.com" },
			});
		});
	});

	describe("tryParseClipboardConfig", () => {
		it("returns parsed config for valid JSON", () => {
			const result = tryParseClipboardConfig(
				'{"command":"node","args":["test.js"]}',
			);
			expect(result).not.toBeNull();
			expect(result!.servers).toHaveLength(1);
		});

		it("returns null for non-JSON text", () => {
			expect(tryParseClipboardConfig("just plain text")).toBeNull();
		});

		it("returns null for text not starting with {", () => {
			expect(tryParseClipboardConfig("  not json  ")).toBeNull();
		});

		it("returns null for valid JSON but invalid MCP config", () => {
			const result = tryParseClipboardConfig('{"foo":"bar"}');
			expect(result).toBeNull();
		});

		it("handles whitespace trimming", () => {
			const result = tryParseClipboardConfig('  \n  {"command":"node"}  ');
			expect(result).not.toBeNull();
			expect(result!.servers).toHaveLength(1);
		});
	});
});
