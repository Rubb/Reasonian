/**
 * Tests for vaultPathResolver — centralised typed vault path resolution.
 *
 * Covers:
 * - Vault root resolution via FileSystemAdapter.getBasePath()
 * - classifyPath() Windows and POSIX
 * - classifyPath() traversal, drive-letter, hidden-path, external
 * - isHiddenVaultPath() classification
 * - ExtMounts/junction-safe logical path handling
 */

import { normalizePath } from "obsidian";
import {
	classifyPath,
	isHiddenVaultPath,
	VaultPathKind,
} from "../../src/core/path/vaultPathResolver";

// ---------------------------------------------------------------------------
// classifyPath
// ---------------------------------------------------------------------------

describe("classifyPath", () => {
	// Use Windows-style and POSIX-style vault roots
	const winVaultRoot = "C:\\Users\\test\\my-vault";
	const posixVaultRoot = "/Users/test/my-vault";

	// Helper: normalise vault root as the resolver would
	function normaliseVaultRoot(vaultRoot: string): string {
		return vaultRoot.replace(/\\/g, "/").replace(/\/+$/, "") + "/";
	}

	describe("with vault root (desktop)", () => {
		it("classifies relative visible path", () => {
			const result = classifyPath("MyNote.md", posixVaultRoot);
			expect(result.kind).toBe(VaultPathKind.Visible);
			expect(result.relativePath).toBe("MyNote.md");
		});

		it("classifies relative nested visible path", () => {
			const result = classifyPath("folder/subfolder/note.md", posixVaultRoot);
			expect(result.kind).toBe(VaultPathKind.Visible);
			expect(result.relativePath).toBe("folder/subfolder/note.md");
		});

		it("classifies hidden vault-relative path", () => {
			const result = classifyPath(".reasonix/reasonix.toml", posixVaultRoot);
			expect(result.kind).toBe(VaultPathKind.Hidden);
			expect(result.relativePath).toBe(".reasonix/reasonix.toml");
		});

		it("classifies .claudian path as hidden", () => {
			const result = classifyPath(".claudian/sessions/session.json", posixVaultRoot);
			expect(result.kind).toBe(VaultPathKind.Hidden);
		});

		it("classifies absolute path inside vault as visible (POSIX)", () => {
			const absPath = `${posixVaultRoot}/MyNote.md`;
			const result = classifyPath(absPath, posixVaultRoot);
			expect(result.kind).toBe(VaultPathKind.Visible);
			expect(result.relativePath).toBe("MyNote.md");
		});

		it("classifies absolute path inside vault as hidden (POSIX)", () => {
			const absPath = `${posixVaultRoot}/.reasonix/config.toml`;
			const result = classifyPath(absPath, posixVaultRoot);
			expect(result.kind).toBe(VaultPathKind.Hidden);
			expect(result.relativePath).toBe(".reasonix/config.toml");
		});

		it("classifies absolute path inside vault (Windows)", () => {
			const absPath = winVaultRoot + "\\MyNote.md";
			const result = classifyPath(absPath, winVaultRoot);
			expect(result.kind).toBe(VaultPathKind.Visible);
			expect(result.relativePath).toBe("MyNote.md");
		});

		it("matches Windows absolute paths case-insensitively", () => {
			const result = classifyPath(
				"c:\\USERS\\TEST\\MY-VAULT\\Notes\\Case.md",
				winVaultRoot,
			);
			expect(result.kind).toBe(VaultPathKind.Visible);
			expect(result.relativePath).toBe("Notes/Case.md");
		});

		it("rejects absolute path outside vault (POSIX)", () => {
			const result = classifyPath("/etc/passwd", posixVaultRoot);
			expect(result.kind).toBe(VaultPathKind.External);
			expect(result.relativePath).toBeNull();
		});

		it("rejects absolute path outside vault (Windows)", () => {
			const result = classifyPath(
				"D:\\other\\file.txt",
				winVaultRoot,
			);
			expect(result.kind).toBe(VaultPathKind.External);
			expect(result.relativePath).toBeNull();
		});

		it("rejects traversal '..'", () => {
			const result = classifyPath("../etc/passwd", posixVaultRoot);
			expect(result.kind).toBe(VaultPathKind.External);
			expect(result.relativePath).toBeNull();
		});

		it("rejects deep parent traversal", () => {
			const result = classifyPath("folder/../../etc/passwd", posixVaultRoot);
			expect(result.kind).toBe(VaultPathKind.External);
			expect(result.relativePath).toBeNull();
		});

		it("rejects empty string", () => {
			const result = classifyPath("", posixVaultRoot);
			expect(result.kind).toBe(VaultPathKind.External);
			expect(result.relativePath).toBeNull();
		});

		it("rejects whitespace-only string", () => {
			const result = classifyPath("   ", posixVaultRoot);
			expect(result.kind).toBe(VaultPathKind.External);
			expect(result.relativePath).toBeNull();
		});

		it("preserves original path in result", () => {
			const original = "/Users/test/my-vault/MyNote.md";
			const result = classifyPath(original, posixVaultRoot);
			expect(result.originalPath).toBe(original);
		});
	});

	describe("without vault root (mobile/unknown)", () => {
		it("classifies relative path as visible when no root", () => {
			const result = classifyPath("MyNote.md", null);
			expect(result.kind).toBe(VaultPathKind.Visible);
			expect(result.relativePath).toBe("MyNote.md");
		});

		it("classifies hidden relative path when no root", () => {
			const result = classifyPath(".reasonix/config.toml", null);
			expect(result.kind).toBe(VaultPathKind.Hidden);
			expect(result.relativePath).toBe(".reasonix/config.toml");
		});

		it("rejects absolute path when no vault root", () => {
			const result = classifyPath("/etc/passwd", null);
			expect(result.kind).toBe(VaultPathKind.External);
			expect(result.relativePath).toBeNull();
		});
	});

	describe("ExtMounts/junction-safe behaviour", () => {
		it("accepts logical path that resolves via ExtMounts junction", () => {
			// The vault root might contain a junction exposing an external path.
			// classifyPath must NOT call realpath() — it must accept the logical
			// vault-relative path.
			const result = classifyPath(
				"ExtMounts/ExternalFolder/note.md",
				posixVaultRoot,
			);
			expect(result.kind).toBe(VaultPathKind.Visible);
			expect(result.relativePath).toBe("ExtMounts/ExternalFolder/note.md");
		});

		it("rejects a path that has no vault-relative representation", () => {
			// This is a true external path with no logical vault presence
			const result = classifyPath(
				"/var/log/system.log",
				posixVaultRoot,
			);
			expect(result.kind).toBe(VaultPathKind.External);
			expect(result.relativePath).toBeNull();
		});
	});
});

// ---------------------------------------------------------------------------
// isHiddenVaultPath
// ---------------------------------------------------------------------------

describe("isHiddenVaultPath", () => {
	it("detects .reasonix as hidden", () => {
		expect(isHiddenVaultPath(".reasonix")).toBe(true);
	});

	it("detects .claudian/sessions/ as hidden", () => {
		expect(isHiddenVaultPath(".claudian/sessions/")).toBe(true);
	});

	it("detects .hidden-folder/file.md as hidden", () => {
		expect(isHiddenVaultPath(".hidden-folder/file.md")).toBe(true);
	});

	it("returns false for visible path", () => {
		expect(isHiddenVaultPath("Notes")).toBe(false);
	});

	it("returns false for nested visible path", () => {
		expect(isHiddenVaultPath("Notes/MyNote.md")).toBe(false);
	});

	it("returns false for empty string", () => {
		expect(isHiddenVaultPath("")).toBe(false);
	});

	it("detects .hidden-file.md as hidden (hidden file at root)", () => {
		expect(isHiddenVaultPath(".hidden-file.md")).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// normalizePath import sanity (Obsidian API dependency)
// ---------------------------------------------------------------------------

describe("normalizePath (Obsidian API)", () => {
	it("normalises forward slashes", () => {
		expect(normalizePath("folder//note.md")).toBe("folder/note.md");
	});

	it("normalises backslashes to forward slashes", () => {
		expect(normalizePath("folder\\note.md")).toBe("folder/note.md");
	});

	it("preserves trailing slashes (Obsidian normalizePath does not strip them)", () => {
		expect(normalizePath("folder/")).toBe("folder/");
	});

	it("handles relative path", () => {
		expect(normalizePath("a/b/c")).toBe("a/b/c");
	});

	it("preserves '..' segments (Obsidian normalizePath does not resolve them)", () => {
		expect(normalizePath("a/../b")).toBe("a/../b");
	});
});
