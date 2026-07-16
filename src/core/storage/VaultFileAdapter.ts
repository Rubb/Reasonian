/**
 * VaultFileAdapter — Wrapper around Obsidian DataAdapter for hidden vault file operations.
 *
 * All paths passed to this adapter must be vault-relative and normalised.
 * The adapter uses `normalizePath()` at every entry point.
 *
 * Visible vault files must use the Vault/TFile API directly, not this adapter.
 */
import type { App } from 'obsidian';
import { normalizePath } from 'obsidian';

export class VaultFileAdapter {
  constructor(private app: App) {}

  // -----------------------------------------------------------------------
  // Read / write / append
  // -----------------------------------------------------------------------

  async exists(path: string): Promise<boolean> {
    return this.app.vault.adapter.exists(normalizePath(path));
  }

  async read(path: string): Promise<string> {
    return this.app.vault.adapter.read(normalizePath(path));
  }

  async write(path: string, content: string): Promise<void> {
    const normalized = normalizePath(path);
    await this.ensureParentFolder(normalized);
    await this.app.vault.adapter.write(normalized, content);
  }

  /**
   * Append text to a file using native `DataAdapter.append()`.
   *
   * Replaces the previous read-concatenate-rewrite pattern.
   * Errors propagate to the caller — they are not silently swallowed.
   */
  async append(path: string, content: string): Promise<void> {
    const normalized = normalizePath(path);
    await this.app.vault.adapter.append(normalized, content);
  }

  /**
   * Atomically read, modify, and write a hidden file using `DataAdapter.process()`.
   *
   * The `fn` callback receives the current file content and must return the
   * new content synchronously.
   */
  async process(path: string, fn: (data: string) => string): Promise<string> {
    const normalized = normalizePath(path);
    return this.app.vault.adapter.process(normalized, fn);
  }

  // -----------------------------------------------------------------------
  // Delete
  // -----------------------------------------------------------------------

  async delete(path: string): Promise<void> {
    const normalized = normalizePath(path);
    if (await this.exists(normalized)) {
      await this.app.vault.adapter.remove(normalized);
    }
  }

  /**
   * Delete an empty folder. Fails silently if non-empty or missing.
   * Destructive operations are limited to plugin-owned hidden data.
   */
  async deleteFolder(path: string): Promise<void> {
    try {
      const normalized = normalizePath(path);
      if (await this.exists(normalized)) {
        await this.app.vault.adapter.rmdir(normalized, false);
      }
    } catch {
      // Non-critical: directory may not be empty
    }
  }

  // -----------------------------------------------------------------------
  // Folder management
  // -----------------------------------------------------------------------

  /** Ensure a folder exists, creating it and parent folders if needed. */
  async ensureFolder(path: string): Promise<void> {
    const normalized = normalizePath(path);
    if (await this.exists(normalized)) return;

    // Create parent folders recursively
    const parts = normalized.split('/').filter(Boolean);
    let current = '';
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      if (!(await this.exists(current))) {
        await this.app.vault.adapter.mkdir(current);
      }
    }
  }

  // -----------------------------------------------------------------------
  // List
  // -----------------------------------------------------------------------

  async listFiles(folder: string): Promise<string[]> {
    const normalized = normalizePath(folder);
    if (!(await this.exists(normalized))) {
      return [];
    }
    const listing = await this.app.vault.adapter.list(normalized);
    return listing.files;
  }

  /** List subfolders in a folder. Returns relative paths from the folder. */
  async listFolders(folder: string): Promise<string[]> {
    const normalized = normalizePath(folder);
    if (!(await this.exists(normalized))) {
      return [];
    }
    const listing = await this.app.vault.adapter.list(normalized);
    return listing.folders;
  }

  /** Recursively list all files in a folder and subfolders. */
  async listFilesRecursive(folder: string): Promise<string[]> {
    const allFiles: string[] = [];
    const normalized = normalizePath(folder);

    const processFolder = async (currentFolder: string) => {
      if (!(await this.exists(currentFolder))) return;
      const listing = await this.app.vault.adapter.list(currentFolder);
      allFiles.push(...listing.files);
      for (const subfolder of listing.folders) {
        await processFolder(subfolder);
      }
    };

    await processFolder(normalized);
    return allFiles;
  }

  // -----------------------------------------------------------------------
  // Rename / stat
  // -----------------------------------------------------------------------

  /** Rename/move a file. */
  async rename(oldPath: string, newPath: string): Promise<void> {
    await this.app.vault.adapter.rename(
      normalizePath(oldPath),
      normalizePath(newPath),
    );
  }

  async stat(path: string): Promise<{ mtime: number; size: number } | null> {
    try {
      const normalized = normalizePath(path);
      const stat = await this.app.vault.adapter.stat(normalized);
      if (!stat) return null;
      return { mtime: stat.mtime, size: stat.size };
    } catch {
      return null;
    }
  }

  // -----------------------------------------------------------------------
  // Internal helpers
  // -----------------------------------------------------------------------

  private async ensureParentFolder(filePath: string): Promise<void> {
    const folder = filePath.substring(0, filePath.lastIndexOf('/'));
    if (folder && !(await this.exists(folder))) {
      await this.ensureFolder(folder);
    }
  }
}
