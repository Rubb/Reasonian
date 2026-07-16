/**
 * Claudian — External Context Scanner
 *
 * Scans configured external context paths for files to include in @-mention dropdown.
 * Features: asynchronous bounded recursive scanning, caching, and error handling.
 * Uses async Node fs.promises for all filesystem operations.
 */

import * as fs from 'fs';
import * as path from 'path';

import { normalizePathForFilesystem } from './path';

export interface ExternalContextFile {
  path: string;
  name: string;
  relativePath: string;
  contextRoot: string;
  /** In milliseconds */
  mtime: number;
}

interface ScanCache {
  files: ExternalContextFile[];
  timestamp: number;
}

const CACHE_TTL_MS = 30000;
const MAX_FILES_PER_PATH = 1000;
const MAX_DEPTH = 10;

const SKIP_DIRECTORIES = new Set([
  'node_modules',
  '__pycache__',
  'venv',
  '.venv',
  '.git',
  '.svn',
  '.hg',
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  'target',
  'vendor',
  'Pods',
]);

class ExternalContextScanner {
  private cache = new Map<string, ScanCache>();

  async scanPaths(
    externalContextPaths: string[],
    signal?: AbortSignal,
  ): Promise<ExternalContextFile[]> {
    const allFiles: ExternalContextFile[] = [];
    const now = Date.now();

    for (const contextPath of externalContextPaths) {
      if (signal?.aborted) break;

      const expandedPath = normalizePathForFilesystem(contextPath);

      const cached = this.cache.get(expandedPath);
      if (cached && now - cached.timestamp < CACHE_TTL_MS) {
        allFiles.push(...cached.files);
        continue;
      }

      const files = await this.scanDirectory(expandedPath, expandedPath, 0, signal);
      this.cache.set(expandedPath, { files, timestamp: now });
      allFiles.push(...files);
    }

    return allFiles;
  }

  private async scanDirectory(
    dir: string,
    contextRoot: string,
    depth: number,
    signal?: AbortSignal,
  ): Promise<ExternalContextFile[]> {
    if (depth > MAX_DEPTH) return [];
    if (signal?.aborted) return [];

    const files: ExternalContextFile[] = [];

    try {
      let stat: fs.Stats;
      try {
        stat = await fs.promises.stat(dir);
      } catch {
        return [];
      }

      if (!stat.isDirectory()) return [];

      const entries = await fs.promises.readdir(dir, { withFileTypes: true });

      for (const entry of entries) {
        if (signal?.aborted) break;
        if (entry.name.startsWith('.')) continue;
        if (SKIP_DIRECTORIES.has(entry.name)) continue;
        // Symlinks can cause infinite recursion and directory escape
        if (entry.isSymbolicLink()) continue;

        const fullPath = path.join(dir, entry.name);

        if (entry.isDirectory()) {
          const subFiles = await this.scanDirectory(fullPath, contextRoot, depth + 1, signal);
          files.push(...subFiles);
        } else if (entry.isFile()) {
          try {
            const fileStat = await fs.promises.stat(fullPath);
            files.push({
              path: fullPath,
              name: entry.name,
              relativePath: path.relative(contextRoot, fullPath),
              contextRoot,
              mtime: fileStat.mtimeMs,
            });
          } catch {
            // Inaccessible file
          }
        }

        if (files.length >= MAX_FILES_PER_PATH) break;
      }
    } catch {
      // Inaccessible directory
    }

    return files;
  }

  invalidateCache(): void {
    this.cache.clear();
  }

  invalidatePath(contextPath: string): void {
    const expandedPath = normalizePathForFilesystem(contextPath);
    this.cache.delete(expandedPath);
  }
}

export const externalContextScanner = new ExternalContextScanner();
