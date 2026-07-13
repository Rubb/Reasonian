/**
 * Tests for reasonix.toml generation utility.
 */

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
});

describe("getReasonixTomlPath", () => {
	it("returns .reasonix subdirectory path", () => {
		expect(getReasonixTomlPath("/vault")).toBe("/vault/.reasonix");
	});
});

describe("getReasonixTomlFilePath", () => {
	it("returns full path to reasonix.toml", () => {
		expect(getReasonixTomlFilePath("/vault")).toBe(
			"/vault/.reasonix/reasonix.toml",
		);
	});
});
