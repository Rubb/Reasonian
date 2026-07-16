/**
 * Tests for VaultFileAdapter — native Adapter/Vault atomic operations.
 *
 * Covers:
 * - append() uses native DataAdapter.append() (not read-concatenate-rewrite)
 * - append() errors propagate (no silent swallowing)
 * - process() uses DataAdapter.process()
 * - normalizePath() applied at every entry
 * - write() ensures parent folder
 * - delete and other operations unchanged
 */

import { VaultFileAdapter } from "../../src/core/storage/VaultFileAdapter";

describe("VaultFileAdapter", () => {
	let mockApp: any;
	let mockAdapter: any;
	let adapter: VaultFileAdapter;

	beforeEach(() => {
		mockAdapter = {
			exists: jest.fn().mockResolvedValue(true),
			read: jest.fn().mockResolvedValue("existing content"),
			write: jest.fn().mockResolvedValue(undefined),
			append: jest.fn().mockResolvedValue(undefined),
			process: jest.fn().mockImplementation(
				(_path: string, fn: (data: string) => string) => {
					return Promise.resolve(fn("existing content"));
				},
			),
			remove: jest.fn().mockResolvedValue(undefined),
			mkdir: jest.fn().mockResolvedValue(undefined),
			list: jest.fn().mockResolvedValue({ files: ["file1.md"], folders: [] }),
			rename: jest.fn().mockResolvedValue(undefined),
			stat: jest.fn().mockResolvedValue({ mtime: 1000, size: 10, type: "file" }),
			rmdir: jest.fn().mockResolvedValue(undefined),
		};
		mockApp = {
			vault: {
				adapter: mockAdapter,
			},
		};
		adapter = new VaultFileAdapter(mockApp);
	});

	// -----------------------------------------------------------------------
	// append — native DataAdapter.append()
	// -----------------------------------------------------------------------

	describe("append", () => {
		it("calls native adapter.append() with normalized path", async () => {
			await adapter.append(".reasonix/log.txt", "new line");
			expect(mockAdapter.append).toHaveBeenCalledWith(
				".reasonix/log.txt",
				"new line",
			);
		});

		it("normalizes path before adapter.append()", async () => {
			await adapter.append(".reasonix//log.txt", "data");
			expect(mockAdapter.append).toHaveBeenCalledWith(
				".reasonix/log.txt",
				"data",
			);
		});

		it("propagates errors (no silent swallowing)", async () => {
			mockAdapter.append.mockRejectedValue(new Error("disk full"));
			await expect(
				adapter.append(".reasonix/log.txt", "data"),
			).rejects.toThrow("disk full");
		});

		it("does not call read-concatenate-write pattern", async () => {
			await adapter.append(".reasonix/log.txt", "data");
			expect(mockAdapter.read).not.toHaveBeenCalled();
			expect(mockAdapter.write).not.toHaveBeenCalled();
		});
	});

	// -----------------------------------------------------------------------
	// process — DataAdapter.process()
	// -----------------------------------------------------------------------

	describe("process", () => {
		it("calls adapter.process() with normalized path", async () => {
			const fn = (data: string) => data + "\nappended";
			await adapter.process(".reasonix/config.toml", fn);
			expect(mockAdapter.process).toHaveBeenCalledWith(
				".reasonix/config.toml",
				fn,
			);
		});

		it("returns the processed content", async () => {
			const result = await adapter.process(
				".reasonix/config.toml",
				(data) => data + "\nnew-line",
			);
			expect(result).toBe("existing content\nnew-line");
		});
	});

	// -----------------------------------------------------------------------
	// write — ensure parent folder
	// -----------------------------------------------------------------------

	describe("write", () => {
		it("calls adapter.write() with normalized path", async () => {
			mockAdapter.exists.mockResolvedValue(true);
			await adapter.write(".reasonix/file.md", "content");
			expect(mockAdapter.write).toHaveBeenCalledWith(
				".reasonix/file.md",
				"content",
			);
		});

		it("normalizes path before write", async () => {
			mockAdapter.exists.mockResolvedValue(true);
			await adapter.write(".reasonix\\file.md", "content");
			expect(mockAdapter.write).toHaveBeenCalledWith(
				".reasonix/file.md",
				"content",
			);
		});

		it("ensures parent folder when it does not exist", async () => {
			mockAdapter.exists
				.mockResolvedValueOnce(false) // parent exists check
				.mockResolvedValueOnce(false) // ensureFolder first exists
				.mockResolvedValueOnce(false) // ensureFolder iter: current exists
				.mockResolvedValueOnce(true); // final exists for write (not called)
			await adapter.write(".reasonix/sub/file.md", "content");
			expect(mockAdapter.mkdir).toHaveBeenCalled();
		});
	});

	// -----------------------------------------------------------------------
	// read / exists
	// -----------------------------------------------------------------------

	describe("read", () => {
		it("reads with normalized path", async () => {
			const content = await adapter.read(".reasonix//file.md");
			expect(content).toBe("existing content");
			expect(mockAdapter.read).toHaveBeenCalledWith(".reasonix/file.md");
		});
	});

	describe("exists", () => {
		it("checks with normalized path", async () => {
			await adapter.exists(".reasonix//folder");
			expect(mockAdapter.exists).toHaveBeenCalledWith(".reasonix/folder");
		});
	});
});
