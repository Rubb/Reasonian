/**
 * Tests for context mention resolver utilities.
 *
 * Covers: isMentionStart, normalizeMentionPath, normalizeForPlatformLookup,
 * buildExternalContextLookup, findBestMentionLookupMatch.
 */

import {
	isMentionStart,
	normalizeMentionPath,
	normalizeForPlatformLookup,
	buildExternalContextLookup,
	findBestMentionLookupMatch,
} from "../../src/utils/contextMentionResolver";
import type { ExternalContextFile } from "../../src/utils/externalContextScanner";

describe("isMentionStart", () => {
	it("returns true at start of string", () => {
		expect(isMentionStart("@file", 0)).toBe(true);
	});

	it("returns true after whitespace", () => {
		expect(isMentionStart("hello @file", 6)).toBe(true);
	});

	it("returns false after non-whitespace", () => {
		expect(isMentionStart("hello@file", 5)).toBe(false);
	});

	it("returns false for non-@ character", () => {
		expect(isMentionStart("hello", 0)).toBe(false);
	});

	it("returns true after newline", () => {
		expect(isMentionStart("line1\n@file", 6)).toBe(true);
	});
});

describe("normalizeMentionPath", () => {
	it("converts backslashes to forward slashes", () => {
		expect(normalizeMentionPath("folder\\file.md")).toBe("folder/file.md");
	});

	it("removes leading ./", () => {
		expect(normalizeMentionPath("./folder/file.md")).toBe("folder/file.md");
	});

	it("removes leading /", () => {
		expect(normalizeMentionPath("/folder/file.md")).toBe("folder/file.md");
	});

	it("collapses multiple slashes", () => {
		expect(normalizeMentionPath("folder//file.md")).toBe("folder/file.md");
	});

	it("removes trailing slash", () => {
		expect(normalizeMentionPath("folder/")).toBe("folder");
	});

	it("handles empty string", () => {
		expect(normalizeMentionPath("")).toBe("");
	});
});

describe("normalizeForPlatformLookup", () => {
	it("returns lowercase on Windows", () => {
		const original = process.platform;
		// We can't actually change process.platform, so just test current behavior
		const result = normalizeForPlatformLookup("Test");
		if (process.platform === "win32") {
			expect(result).toBe("test");
		} else {
			expect(result).toBe("Test");
		}
	});
});

describe("buildExternalContextLookup", () => {
	it("builds map from files", () => {
		const files: ExternalContextFile[] = [
			{ path: "/abs/src/index.ts", name: "index.ts", relativePath: "src/index.ts", contextRoot: "/abs", mtime: 0 },
			{ path: "/abs/lib/utils.ts", name: "utils.ts", relativePath: "lib/utils.ts", contextRoot: "/abs", mtime: 0 },
		];
		const lookup = buildExternalContextLookup(files);
		expect(lookup.size).toBe(2);
	});

	it("skips empty relative paths", () => {
		const files: ExternalContextFile[] = [
			{ path: "/abs/file.ts", name: "file.ts", relativePath: "", contextRoot: "/abs", mtime: 0 },
		];
		const lookup = buildExternalContextLookup(files);
		expect(lookup.size).toBe(0);
	});

	it("normalizes paths", () => {
		const files: ExternalContextFile[] = [
			{ path: "/abs/src/file.ts", name: "file.ts", relativePath: "./src/file.ts", contextRoot: "/abs", mtime: 0 },
		];
		const lookup = buildExternalContextLookup(files);
		expect(lookup.size).toBe(1);
	});
});

describe("findBestMentionLookupMatch", () => {
	const normalizePath = (p: string) => p.replace(/\\/g, "/");
	const normalizeKey = (v: string) => (process.platform === "win32" ? v.toLowerCase() : v);

	it("finds exact match", () => {
		const lookup = new Map([["src/index.ts", "/abs/src/index.ts"]]);
		const match = findBestMentionLookupMatch(
			"@src/index.ts",
			1,
			lookup,
			normalizePath,
			normalizeKey,
		);
		expect(match).not.toBeNull();
		expect(match!.resolvedPath).toBe("/abs/src/index.ts");
	});

	it("returns null for no match", () => {
		const lookup = new Map([["src/index.ts", "/abs/src/index.ts"]]);
		const match = findBestMentionLookupMatch(
			"@nonexistent.ts",
			1,
			lookup,
			normalizePath,
			normalizeKey,
		);
		expect(match).toBeNull();
	});

	it("returns null for empty lookup", () => {
		const lookup = new Map<string, string>();
		const match = findBestMentionLookupMatch(
			"@src/index.ts",
			1,
			lookup,
			normalizePath,
			normalizeKey,
		);
		expect(match).toBeNull();
	});

	it("strips trailing punctuation", () => {
		const lookup = new Map([["src/index.ts", "/abs/src/index.ts"]]);
		const match = findBestMentionLookupMatch(
			"@src/index.ts,",
			1,
			lookup,
			normalizePath,
			normalizeKey,
		);
		expect(match).not.toBeNull();
		expect(match!.trailingPunctuation).toBe(",");
	});

	it("finds longest match", () => {
		const lookup = new Map([
			["src", "/abs/src"],
			["src/index.ts", "/abs/src/index.ts"],
		]);
		const match = findBestMentionLookupMatch(
			"@src/index.ts",
			1,
			lookup,
			normalizePath,
			normalizeKey,
		);
		expect(match).not.toBeNull();
		expect(match!.resolvedPath).toBe("/abs/src/index.ts");
	});
});
