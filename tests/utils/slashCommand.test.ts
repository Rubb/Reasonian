/**
 * Tests for slash command parsing utilities.
 *
 * Covers: extractFirstParagraph, validateCommandName, isSkill,
 * parseSlashCommandContent, normalizeArgumentHint, yamlString.
 */

import {
	extractFirstParagraph,
	validateCommandName,
	isSkill,
	parseSlashCommandContent,
	normalizeArgumentHint,
	yamlString,
} from "../../src/utils/slashCommand";
import type { SlashCommand } from "../../src/core/types";

describe("extractFirstParagraph", () => {
	it("extracts single paragraph", () => {
		expect(extractFirstParagraph("Hello world")).toBe("Hello world");
	});

	it("extracts first of multiple paragraphs", () => {
		expect(extractFirstParagraph("First paragraph.\n\nSecond paragraph.")).toBe("First paragraph.");
	});

	it("joins multiline first paragraph", () => {
		expect(extractFirstParagraph("Line one\nLine two\n\nNext.")).toBe("Line one Line two");
	});

	it("returns undefined for empty string", () => {
		expect(extractFirstParagraph("")).toBeUndefined();
	});

	it("returns undefined for whitespace-only", () => {
		expect(extractFirstParagraph("   \n  ")).toBeUndefined();
	});
});

describe("validateCommandName", () => {
	it("accepts valid slug names", () => {
		expect(validateCommandName("my-command")).toBeNull();
		expect(validateCommandName("test")).toBeNull();
		expect(validateCommandName("cmd-123")).toBeNull();
	});

	it("rejects empty name", () => {
		expect(validateCommandName("")).not.toBeNull();
	});

	it("rejects names with spaces", () => {
		expect(validateCommandName("my command")).not.toBeNull();
	});

	it("rejects names with special chars", () => {
		expect(validateCommandName("my@command")).not.toBeNull();
	});
});

describe("isSkill", () => {
	it("returns true for skill kind", () => {
		const cmd = { id: "any", name: "test", content: "", source: "vault" as const, kind: "skill" as const };
		expect(isSkill(cmd as unknown as SlashCommand)).toBe(true);
	});

	it("returns true for skill- prefix", () => {
		const cmd = { id: "skill-my-skill", name: "test", content: "", source: "vault" as const };
		expect(isSkill(cmd as unknown as SlashCommand)).toBe(true);
	});

	it("returns false for non-skill", () => {
		const cmd = { id: "reasonix:help", name: "help", content: "", source: "sdk" as const, kind: "command" as const };
		expect(isSkill(cmd as unknown as SlashCommand)).toBe(false);
	});
});

describe("parseSlashCommandContent", () => {
	it("returns raw content when no frontmatter", () => {
		const result = parseSlashCommandContent("Just a prompt");
		expect(result.promptContent).toBe("Just a prompt");
		expect(result.description).toBeUndefined();
	});

	it("parses frontmatter with description", () => {
		const content = "---\ndescription: My command\n---\nPrompt body";
		const result = parseSlashCommandContent(content);
		expect(result.description).toBe("My command");
		expect(result.promptContent).toBe("Prompt body");
	});

	it("parses argument-hint (kebab-case)", () => {
		const content = "---\nargument-hint: [file]\n---\nBody";
		const result = parseSlashCommandContent(content);
		expect(result.argumentHint).toBe("[file]");
	});

	it("parses allowed-tools array", () => {
		const content = "---\nallowed-tools:\n  - read_file\n  - write_file\n---\nBody";
		const result = parseSlashCommandContent(content);
		expect(result.allowedTools).toEqual(["read_file", "write_file"]);
	});

	it("parses disable-model-invocation", () => {
		const content = "---\ndisable-model-invocation: true\n---\nBody";
		const result = parseSlashCommandContent(content);
		expect(result.disableModelInvocation).toBe(true);
	});
});

describe("normalizeArgumentHint", () => {
	it("wraps plain text in brackets", () => {
		expect(normalizeArgumentHint("file")).toBe("[file]");
	});

	it("preserves existing brackets", () => {
		expect(normalizeArgumentHint("[file]")).toBe("[file]");
	});

	it("preserves existing angle brackets", () => {
		expect(normalizeArgumentHint("<file>")).toBe("<file>");
	});

	it("returns empty string unchanged", () => {
		expect(normalizeArgumentHint("")).toBe("");
	});
});

describe("yamlString", () => {
	it("returns simple string unchanged", () => {
		expect(yamlString("hello")).toBe("hello");
	});

	it("quotes string with colon", () => {
		expect(yamlString("key: value")).toBe('"key: value"');
	});

	it("quotes string with hash", () => {
		expect(yamlString("before # after")).toBe('"before # after"');
	});

	it("quotes string with newline", () => {
		// yamlString wraps in quotes but does NOT escape newlines
		const result = yamlString("line1\nline2");
		expect(result).toBe('"line1\nline2"');
	});

	it("escapes internal quotes when quoting", () => {
		// String with colon triggers quoting, then escapes internal quotes
		const result = yamlString('say "hello": ok');
		expect(result).toBe('"say \\"hello\\": ok"');
	});

	it("quotes string starting with space", () => {
		expect(yamlString(" leading")).toBe('" leading"');
	});

	it("quotes string ending with space", () => {
		expect(yamlString("trailing ")).toBe('"trailing "');
	});
});
