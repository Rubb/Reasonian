/**
 * Tests for FS proxy security — vault-scoped path validation.
 *
 * Part 1: Tests the `isPathWithinVault` utility (pure function).
 * Part 2: Tests that ReasonixChatRuntime FS proxy handlers enforce
 *          vault-scoped path validation via `isPathWithinVault`.
 */

import path from "path";
import { FileSystemAdapter } from "obsidian";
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

/** Create a minimal mock plugin that satisfies `getVaultPath()` and FS handler calls. */
function makeMockPlugin(vaultPath: string) {
	const adapter = Object.assign(new FileSystemAdapter(vaultPath), {
		exists: jest.fn<Promise<boolean>, [string]>().mockResolvedValue(true),
		read: jest.fn<Promise<string>, [string]>().mockResolvedValue("file content"),
		write: jest.fn<Promise<void>, [string, string]>().mockResolvedValue(undefined),
		mkdir: jest.fn<Promise<void>, [string]>().mockResolvedValue(undefined),
		stat: jest.fn<Promise<unknown>, [string]>().mockResolvedValue({ type: "file", mtime: 1000, size: 10 }),
	});
	// Vault methods for visible file operations
	const mockTFile = { path: "notes/daily.md", name: "daily.md" };
	const vault = {
		adapter,
		getFileByPath: jest.fn<unknown, [string]>()
			.mockImplementation((path: string) => {
				// Return a TFile only for existing files
				if (path === "notes/daily.md" || path === ".") {
					return mockTFile;
				}
				return null;
			}),
		cachedRead: jest.fn<Promise<string>, [unknown]>().mockResolvedValue("file content"),
		process: jest.fn<Promise<string>, [unknown, (content: string) => string]>()
			.mockImplementation(async (_file, updater) => updater("old content")),
		create: jest.fn<Promise<unknown>, [string, string]>().mockResolvedValue(mockTFile),
		createFolder: jest.fn<Promise<unknown>, [string]>().mockResolvedValue(undefined),
		getFolderByPath: jest.fn<unknown, [string]>().mockReturnValue(null),
	};
	return {
		app: {
			vault,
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

		it("reads visible files via Vault API", async () => {
			const result = await (runtime as any).handleFsReadRequest({
				sessionId: "test",
				path: "notes/daily.md",
			});
			expect(result.content).toBe("file content");
			// Visible file: Vault API is used, not Adapter
			expect(mockPlugin.app.vault.getFileByPath).toHaveBeenCalledWith("notes/daily.md");
			expect(mockPlugin.app.vault.cachedRead).toHaveBeenCalled();
			expect(mockPlugin.adapter.read).not.toHaveBeenCalled();
		});

		it("reads hidden files via DataAdapter", async () => {
			const result = await (runtime as any).handleFsReadRequest({
				sessionId: "test",
				path: ".reasonix/config.toml",
			});
			expect(result.content).toBe("file content");
			// Hidden file: Adapter API is used
			expect(mockPlugin.adapter.read).toHaveBeenCalledWith(".reasonix/config.toml");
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

		it("writes visible files via Vault API (existing file uses process)", async () => {
			await (runtime as any).handleFsWriteRequest({
				sessionId: "test",
				path: "notes/daily.md",
				content: "# Updated Note",
			});
			expect(mockPlugin.app.vault.getFileByPath).toHaveBeenCalledWith("notes/daily.md");
			expect(mockPlugin.app.vault.process).toHaveBeenCalledWith(
				expect.anything(),
				expect.any(Function),
			);
			expect(mockPlugin.adapter.write).not.toHaveBeenCalled();
		});

		it("writes visible new files via Vault.create()", async () => {
			await (runtime as any).handleFsWriteRequest({
				sessionId: "test",
				path: "notes/new.md",
				content: "# New Note",
			});
			// getFileByPath returns null for new file → should create
			expect(mockPlugin.app.vault.create).toHaveBeenCalledWith("notes/new.md", "# New Note");
			expect(mockPlugin.adapter.write).not.toHaveBeenCalled();
		});

		it("creates each missing visible parent folder", async () => {
			await (runtime as any).handleFsWriteRequest({
				sessionId: "test",
				path: "projects/reasonian/notes/new.md",
				content: "# New Note",
			});

			expect(mockPlugin.app.vault.createFolder.mock.calls).toEqual([
				["projects"],
				["projects/reasonian"],
				["projects/reasonian/notes"],
			]);
		});

		it("writes hidden files via DataAdapter", async () => {
			await (runtime as any).handleFsWriteRequest({
				sessionId: "test",
				path: ".reasonix/settings.toml",
				content: "key = value",
			});
			expect(mockPlugin.adapter.write).toHaveBeenCalledWith(
				".reasonix/settings.toml",
				"key = value",
			);
		});

		it("creates each missing hidden parent folder", async () => {
			mockPlugin.adapter.exists.mockResolvedValue(false);

			await (runtime as any).handleFsWriteRequest({
				sessionId: "test",
				path: ".reasonix/plans/archive/plan.md",
				content: "# Plan",
			});

			expect(mockPlugin.adapter.mkdir.mock.calls).toEqual([
				[".reasonix"],
				[".reasonix/plans"],
				[".reasonix/plans/archive"],
			]);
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

	it("reads visible non-existent file returns not found", async () => {
		// getFileByPath returns null for unknown path
		const result = await (runtime as any).handleFsReadRequest({
			sessionId: "test",
			path: "nonexistent/file.md",
		});
		expect(result.content).toContain("File not found");
	});
});
