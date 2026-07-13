/**
 * Tests for McpServerManager — manages MCP server lifecycle, filtering, and tool visibility.
 */

import { McpServerManager } from "../../src/core/mcp/McpServerManager";
import type {
	ManagedMcpServer,
	McpStdioServerConfig,
} from "../../src/core/types/mcp";

function createMockStorage(servers: ManagedMcpServer[]) {
	return {
		load: jest.fn().mockResolvedValue(servers),
	};
}

const stdioConfig: McpStdioServerConfig = {
	command: "node",
	args: ["server.js"],
};

function makeServer(overrides: Partial<ManagedMcpServer>): ManagedMcpServer {
	return {
		name: "test-server",
		config: stdioConfig,
		enabled: true,
		contextSaving: false,
		disabledTools: [],
		...overrides,
	};
}

describe("McpServerManager", () => {
	describe("loadServers", () => {
		it("loads servers from storage", async () => {
			const storage = createMockStorage([
				makeServer({ name: "s1" }),
				makeServer({ name: "s2" }),
			]);
			const manager = new McpServerManager(storage);

			expect(manager.getServers()).toHaveLength(0);
			await manager.loadServers();
			expect(manager.getServers()).toHaveLength(2);
		});

		it("handles empty storage", async () => {
			const storage = createMockStorage([]);
			const manager = new McpServerManager(storage);

			await manager.loadServers();
			expect(manager.getServers()).toHaveLength(0);
		});
	});

	describe("getEnabledCount", () => {
		it("counts only enabled servers", async () => {
			const storage = createMockStorage([
				makeServer({ name: "s1", enabled: true }),
				makeServer({ name: "s2", enabled: false }),
				makeServer({ name: "s3", enabled: true }),
			]);
			const manager = new McpServerManager(storage);
			await manager.loadServers();

			expect(manager.getEnabledCount()).toBe(2);
		});

		it("returns 0 when no servers enabled", async () => {
			const storage = createMockStorage([
				makeServer({ name: "s1", enabled: false }),
			]);
			const manager = new McpServerManager(storage);
			await manager.loadServers();

			expect(manager.getEnabledCount()).toBe(0);
		});
	});

	describe("getActiveServers", () => {
		it("returns all enabled servers when no contextSaving and no mentions", async () => {
			const storage = createMockStorage([
				makeServer({ name: "s1" }),
				makeServer({ name: "s2" }),
			]);
			const manager = new McpServerManager(storage);
			await manager.loadServers();

			const active = manager.getActiveServers(new Set());
			expect(Object.keys(active)).toHaveLength(2);
		});

		it("excludes disabled servers", async () => {
			const storage = createMockStorage([
				makeServer({ name: "s1", enabled: false }),
				makeServer({ name: "s2", enabled: true }),
			]);
			const manager = new McpServerManager(storage);
			await manager.loadServers();

			const active = manager.getActiveServers(new Set());
			expect(Object.keys(active)).toEqual(["s2"]);
		});

		it("excludes contextSaving servers not @-mentioned", async () => {
			const storage = createMockStorage([
				makeServer({ name: "s1", contextSaving: true }),
				makeServer({ name: "s2", contextSaving: false }),
			]);
			const manager = new McpServerManager(storage);
			await manager.loadServers();

			const active = manager.getActiveServers(new Set());
			expect(Object.keys(active)).toEqual(["s2"]);
		});

		it("includes contextSaving servers when @-mentioned", async () => {
			const storage = createMockStorage([
				makeServer({ name: "s1", contextSaving: true }),
				makeServer({ name: "s2", contextSaving: true }),
			]);
			const manager = new McpServerManager(storage);
			await manager.loadServers();

			const active = manager.getActiveServers(new Set(["s1"]));
			expect(Object.keys(active)).toEqual(["s1"]);
		});
	});

	describe("getDisallowedMcpTools", () => {
		it("returns disabled tools from active servers", async () => {
			const storage = createMockStorage([
				makeServer({
					name: "s1",
					disabledTools: ["tool_a", "tool_b"],
					contextSaving: false,
				}),
				makeServer({
					name: "s2",
					disabledTools: ["tool_c"],
					contextSaving: false,
				}),
			]);
			const manager = new McpServerManager(storage);
			await manager.loadServers();

			const disallowed = manager.getDisallowedMcpTools(new Set());
			expect(disallowed).toEqual([
				"mcp__s1__tool_a",
				"mcp__s1__tool_b",
				"mcp__s2__tool_c",
			]);
		});

		it("excludes disabled tools from contextSaving servers not @-mentioned", async () => {
			const storage = createMockStorage([
				makeServer({
					name: "s1",
					disabledTools: ["tool_x"],
					contextSaving: true,
				}),
			]);
			const manager = new McpServerManager(storage);
			await manager.loadServers();

			const disallowed = manager.getDisallowedMcpTools(new Set());
			expect(disallowed).toEqual([]);
		});

		it("includes disabled tools from contextSaving servers when @-mentioned", async () => {
			const storage = createMockStorage([
				makeServer({
					name: "s1",
					disabledTools: ["tool_y"],
					contextSaving: true,
				}),
			]);
			const manager = new McpServerManager(storage);
			await manager.loadServers();

			const disallowed = manager.getDisallowedMcpTools(new Set(["s1"]));
			expect(disallowed).toEqual(["mcp__s1__tool_y"]);
		});

		it("returns empty array when no disabled tools", async () => {
			const storage = createMockStorage([
				makeServer({ name: "s1", disabledTools: [] }),
			]);
			const manager = new McpServerManager(storage);
			await manager.loadServers();

			expect(manager.getDisallowedMcpTools(new Set())).toEqual([]);
		});
	});

	describe("getAllDisallowedMcpTools", () => {
		it("returns sorted disabled tools from all enabled servers", async () => {
			const storage = createMockStorage([
				makeServer({ name: "s1", disabledTools: ["z_tool", "a_tool"] }),
				makeServer({ name: "s2", disabledTools: ["m_tool"] }),
			]);
			const manager = new McpServerManager(storage);
			await manager.loadServers();

			const all = manager.getAllDisallowedMcpTools();
			expect(all).toEqual([
				"mcp__s1__a_tool",
				"mcp__s1__z_tool",
				"mcp__s2__m_tool",
			]);
		});

		it("excludes disabled tools from disabled servers", async () => {
			const storage = createMockStorage([
				makeServer({ name: "s1", disabledTools: ["tool_x"], enabled: false }),
			]);
			const manager = new McpServerManager(storage);
			await manager.loadServers();

			expect(manager.getAllDisallowedMcpTools()).toEqual([]);
		});
	});

	describe("constructor", () => {
		it("initializes with empty servers list", () => {
			const storage = createMockStorage([]);
			const manager = new McpServerManager(storage);

			expect(manager.getServers()).toEqual([]);
			expect(manager.getEnabledCount()).toBe(0);
		});
	});
});
