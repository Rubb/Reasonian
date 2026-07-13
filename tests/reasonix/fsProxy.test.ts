/**
 * Tests for FS proxy security — vault-scoped path validation.
 *
 * Part 1: Tests the `isPathWithinVault` utility (pure function).
 * Part 2: Tests that ReasonixChatRuntime FS proxy handlers enforce
 *          vault-scoped path validation via `isPathWithinVault`.
 */

import path from "path";
import { isPathWithinVault, isPathWithinDirectory } from "../../src/utils/path";

describe("isPathWithinVault", () => {
	// Use a fixed vault path for deterministic tests
	const vaultPath = process.platform === "win32"
		? "C:\\Users\\test\\vault"
		: "/Users/test/vault";

	describe("accepts paths inside vault", () => {
		it("relative path 'note.md'", () => {
			expect(isPathWithinVault("note.md", vaultPath)).toBe(true);
		});

		it("relative nested path 'folder/note.md'", () => {
			expect(isPathWithinVault("folder/note.md", vaultPath)).toBe(true);
		});

		it("relative deeply nested path 'a/b/c/note.md'", () => {
			expect(isPathWithinVault("a/b/c/note.md", vaultPath)).toBe(true);
		});

		it("absolute path inside vault", () => {
			const absPath = path.join(vaultPath, "note.md");
			expect(isPathWithinVault(absPath, vaultPath)).toBe(true);
		});

		it("absolute nested path inside vault", () => {
			const absPath = path.join(vaultPath, "folder", "subfolder", "note.md");
			expect(isPathWithinVault(absPath, vaultPath)).toBe(true);
		});

		it("vault root itself", () => {
			expect(isPathWithinVault(vaultPath, vaultPath)).toBe(true);
		});
	});

	describe("rejects paths outside vault", () => {
		it("absolute path outside vault", () => {
			const outside = process.platform === "win32"
				? "C:\\Users\\test\\other\\note.md"
				: "/Users/test/other/note.md";
			expect(isPathWithinVault(outside, vaultPath)).toBe(false);
		});

		it("parent directory traversal via relative path", () => {
			// ../note.md resolves outside vault
			expect(isPathWithinVault("../note.md", vaultPath)).toBe(false);
		});

		it("deep parent traversal", () => {
			expect(isPathWithinVault("../../etc/passwd", vaultPath)).toBe(false);
		});

		it("sibling directory", () => {
			const sibling = process.platform === "win32"
				? "C:\\Users\\test\\sibling\\note.md"
				: "/Users/test/sibling/note.md";
			expect(isPathWithinVault(sibling, vaultPath)).toBe(false);
		});

		it("system directory", () => {
			const sysPath = process.platform === "win32"
				? "C:\\Windows\\System32\\drivers\\etc\\hosts"
				: "/etc/passwd";
			expect(isPathWithinVault(sysPath, vaultPath)).toBe(false);
		});
	});

	describe("edge cases", () => {
		it("empty path returns false", () => {
			expect(isPathWithinVault("", vaultPath)).toBe(false);
		});

		it("empty vault path returns false", () => {
			expect(isPathWithinVault("note.md", "")).toBe(false);
		});

		it("dot path '.' is vault root", () => {
			expect(isPathWithinVault(".", vaultPath)).toBe(true);
		});
	});
});

describe("isPathWithinDirectory", () => {
	const baseDir = process.platform === "win32"
		? "C:\\project\\src"
		: "/project/src";

	it("accepts file inside directory", () => {
		expect(isPathWithinDirectory("file.ts", baseDir)).toBe(true);
	});

	it("accepts subdirectory path", () => {
		expect(isPathWithinDirectory("lib/utils.ts", baseDir)).toBe(true);
	});

	it("rejects parent traversal", () => {
		expect(isPathWithinDirectory("../secret.ts", baseDir)).toBe(false);
	});

	it("rejects absolute path outside", () => {
		const outside = process.platform === "win32"
			? "C:\\other\\file.ts"
			: "/other/file.ts";
		expect(isPathWithinDirectory(outside, baseDir)).toBe(false);
	});

	it("returns false for empty inputs", () => {
		expect(isPathWithinDirectory("", baseDir)).toBe(false);
		expect(isPathWithinDirectory("file.ts", "")).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// Part 2: Handler-level security — ReasonixChatRuntime FS proxy
// ---------------------------------------------------------------------------

import { ReasonixChatRuntime } from "../../src/providers/reasonix/runtime/ReasonixChatRuntime";

/** Create a minimal mock plugin that satisfies `getVaultPath()` and adapter calls. */
function makeMockPlugin(vaultPath: string) {
	const adapter = {
		basePath: vaultPath,
		exists: jest.fn<Promise<boolean>, [string]>().mockResolvedValue(true),
		read: jest.fn<Promise<string>, [string]>().mockResolvedValue("file content"),
		write: jest.fn<Promise<void>, [string, string]>().mockResolvedValue(undefined),
	};
	return {
		app: {
			vault: { adapter },
			fileManager: {},
		},
		settings: {},
		adapter,
	};
}

describe("FS proxy handler security", () => {
	const vaultPath = process.platform === "win32"
		? "C:\\Users\\test\\vault"
		: "/Users/test/vault";

	let runtime: ReasonixChatRuntime;
	let mockPlugin: ReturnType<typeof makeMockPlugin>;

	beforeEach(() => {
		runtime = new ReasonixChatRuntime();
		mockPlugin = makeMockPlugin(vaultPath);
		(runtime as any).setPlugin(mockPlugin);
	});

	describe("handleFsReadRequest", () => {
		const readPath = process.platform === "win32"
			? "C:\\Windows\\System32\\drivers\\etc\\hosts"
			: "/etc/passwd";

		it("allows reading files inside vault", async () => {
			const result = await (runtime as any).handleFsReadRequest({
				sessionId: "test",
				path: "notes/daily.md",
			});
			expect(result.content).toBe("file content");
			expect(mockPlugin.adapter.read).toHaveBeenCalledWith("notes/daily.md");
		});

		it("rejects paths outside vault", async () => {
			const result = await (runtime as any).handleFsReadRequest({
				sessionId: "test",
				path: readPath,
			});
			expect(result.content).toContain("Access denied");
			expect(result.content).toContain("outside the vault");
			expect(mockPlugin.adapter.read).not.toHaveBeenCalled();
		});

		it("rejects parent traversal paths", async () => {
			const result = await (runtime as any).handleFsReadRequest({
				sessionId: "test",
				path: "../secret.md",
			});
			expect(result.content).toContain("Access denied");
			expect(mockPlugin.adapter.read).not.toHaveBeenCalled();
		});

		it("rejects empty path", async () => {
			const result = await (runtime as any).handleFsReadRequest({
				sessionId: "test",
				path: "",
			});
			expect(result.content).toContain("Access denied");
			expect(mockPlugin.adapter.read).not.toHaveBeenCalled();
		});
	});

	describe("handleFsWriteRequest", () => {
		const writePath = process.platform === "win32"
			? "C:\\Windows\\malware.exe"
			: "/etc/crontab";

		it("allows writing files inside vault", async () => {
			await (runtime as any).handleFsWriteRequest({
				sessionId: "test",
				path: "notes/new.md",
				content: "# New Note",
			});
			expect(mockPlugin.adapter.write).toHaveBeenCalledWith(
				"notes/new.md",
				"# New Note",
			);
		});

		it("rejects paths outside vault", async () => {
			await expect(
				(runtime as any).handleFsWriteRequest({
					sessionId: "test",
					path: writePath,
					content: "malicious",
				}),
			).rejects.toThrow("Access denied");
			expect(mockPlugin.adapter.write).not.toHaveBeenCalled();
		});

		it("rejects parent traversal paths", async () => {
			await expect(
				(runtime as any).handleFsWriteRequest({
					sessionId: "test",
					path: "../../etc/passwd",
					content: "malicious",
				}),
			).rejects.toThrow("Access denied");
			expect(mockPlugin.adapter.write).not.toHaveBeenCalled();
		});

		it("rejects empty path", async () => {
			await expect(
				(runtime as any).handleFsWriteRequest({
					sessionId: "test",
					path: "",
					content: "data",
				}),
			).rejects.toThrow("Access denied");
			expect(mockPlugin.adapter.write).not.toHaveBeenCalled();
		});
	});
});
