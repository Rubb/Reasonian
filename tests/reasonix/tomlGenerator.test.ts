/**
 * Tests for reasonix.toml generation utility.
 */

import { parse } from "smol-toml";

import {
	generateReasonixTomlContent,
	getReasonixTomlPath,
	getReasonixTomlFilePath,
} from "../../src/providers/reasonix/auxiliary/tomlGenerator";

describe("generateReasonixTomlContent", () => {
	it("includes default_model setting", () => {
		const content = generateReasonixTomlContent("/vault");
		expect(content).toContain('default_model = "deepseek-v4-flash"');
	});

	it("includes system_prompt in agent section", () => {
		const content = generateReasonixTomlContent("/vault");
		expect(content).toContain("[agent]");
		expect(content).toContain("system_prompt");
	});

	it("includes permissions mode", () => {
		const content = generateReasonixTomlContent("/vault");
		expect(content).toContain("[permissions]");
		expect(content).toContain('mode = "ask"');
	});

	it("includes sandbox workspace_root with vault path", () => {
		const content = generateReasonixTomlContent("/my/vault");
		expect(content).toContain("[sandbox]");
		expect(content).toContain("workspace_root");
		expect(content).toContain("/my/vault");
	});

	it("includes tools section with bash timeout", () => {
		const content = generateReasonixTomlContent("/vault");
		expect(content).toContain("[tools]");
		expect(content).toContain("bash_timeout_seconds = 120");
	});

	it("properly escapes Windows backslashes in workspace_root", () => {
		const content = generateReasonixTomlContent("D:\\vault\\path");
		expect(content).toContain("D:\\\\vault\\\\path");
	});

	// -- Round-trip tests (DS6) --

	it("round-trip: simple Unix path", () => {
		const toml = generateReasonixTomlContent("/vault");
		const parsed = parse(toml);
		expect(parsed.sandbox.workspace_root).toBe("/vault");
	});

	it("round-trip: Windows path with backslashes", () => {
		const path = "D:\\vault\\path";
		const toml = generateReasonixTomlContent(path);
		const parsed = parse(toml);
		expect(parsed.sandbox.workspace_root).toBe(path);
	});

	it("round-trip: path with spaces", () => {
		const path = "/home/user/My Vault";
		const toml = generateReasonixTomlContent(path);
		const parsed = parse(toml);
		expect(parsed.sandbox.workspace_root).toBe(path);
	});

	it("round-trip: path with apostrophes", () => {
		const path = "/home/user/my'vault'here";
		const toml = generateReasonixTomlContent(path);
		const parsed = parse(toml);
		expect(parsed.sandbox.workspace_root).toBe(path);
	});

	it("round-trip: path with double quotes", () => {
		const path = '/vault/with"quotes"';
		const toml = generateReasonixTomlContent(path);
		const parsed = parse(toml);
		expect(parsed.sandbox.workspace_root).toBe(path);
	});

	it("round-trip: path with non-ASCII (Unicode)", () => {
		const path = "/vault/évaluation/中文";
		const toml = generateReasonixTomlContent(path);
		const parsed = parse(toml);
		expect(parsed.sandbox.workspace_root).toBe(path);
	});

	it("round-trip: path with control characters", () => {
		const path = "/vault/tab\tline\nbreak\rcontrol\u0001";
		const toml = generateReasonixTomlContent(path);
		const parsed = parse(toml);
		expect(parsed.sandbox.workspace_root).toBe(path);
	});

	it("preserves the established commented template", () => {
		const toml = generateReasonixTomlContent("/vault");
		expect(toml).toContain(
			'# Permission mode: "ask" (default), "yolo" (auto-allow), or "plan" (plan-first)',
		);
		expect(toml).toContain("system_prompt = \"\"\"You are Reasonix");
		expect(toml).toContain("# allow_write = true");
		expect(toml).toContain("# forbid_read = []");
	});

	it("round-trip: all keys present", () => {
		const toml = generateReasonixTomlContent("/vault");
		const parsed = parse(toml);
		expect(parsed.default_model).toBe("deepseek-v4-flash");
		expect(parsed.agent.system_prompt).toContain("Reasonix");
		expect(parsed.permissions.mode).toBe("ask");
		expect(parsed.sandbox.workspace_root).toBe("/vault");
		expect(parsed.tools.enabled).toEqual([]);
		expect(parsed.tools.bash_timeout_seconds).toBe(120);
	});
});

describe("getReasonixTomlPath", () => {
	it("returns .reasonix (vault-relative)", () => {
		expect(getReasonixTomlPath()).toBe(".reasonix");
	});
});

describe("getReasonixTomlFilePath", () => {
	it("returns .reasonix/reasonix.toml (vault-relative)", () => {
		expect(getReasonixTomlFilePath()).toBe(
			".reasonix/reasonix.toml",
		);
	});
});
