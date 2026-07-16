/**
 * VaultPathResolver — centralised typed vault path resolution.
 *
 * Distinguishes visible vault paths, hidden vault paths, and true external
 * paths.  Used by every file I/O operation so no vault operation receives an
 * absolute OS path and ExtMounts logical paths are not rejected merely because
 * their physical target is external.
 *
 * Architecture rule:
 *   1. Visible vault file/folder → Vault/TFile/TFolder/FileManager APIs.
 *   2. Hidden vault path (starts with ".") → DataAdapter with normalised
 *      vault-relative path.
 *   3. True external path → isolated async Node filesystem access, only for
 *      features that explicitly require external access.
 *   4. Reasonix process/protocol → child process, stdio, executable discovery,
 *      temporary output, and protocol transports may use Node APIs.
 */

import type { App } from "obsidian";
import { normalizePath, FileSystemAdapter } from "obsidian";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * Kind of vault path after classification.
 */
export const enum VaultPathKind {
	/** A visible file/folder inside the vault (e.g. "MyNote.md", "folder/"). */
	Visible = "visible",
	/** A hidden vault path (starts with ".") such as ".reasonix/". */
	Hidden = "hidden",
	/** A path outside the vault that has no logical vault-relative form. */
	External = "external",
}

/**
 * Result of classifying and converting an ACP-provided path.
 */
export interface ClassifiedPath {
	readonly kind: VaultPathKind;
	/**
	 * Obsidian-normalised vault-relative path.
	 * `null` when the path is external.
	 */
	readonly relativePath: string | null;
	/**
	 * The original path as supplied by ACP.
	 */
	readonly originalPath: string;
}

// ---------------------------------------------------------------------------
// Vault root resolution
// ---------------------------------------------------------------------------

/**
 * Get the OS-level vault root path using `FileSystemAdapter.getBasePath()`.
 *
 * Uses `instanceof FileSystemAdapter` (not a structural `.basePath` cast) so
 * it works correctly on desktop and safely returns `null` on mobile (where
 * the adapter is a `CapacitorAdapter`).
 *
 * @returns The vault root as an OS absolute path, or `null` if the adapter is
 *          not a `FileSystemAdapter` (e.g. mobile/obsidian.md).
 */
export function getVaultRoot(app: App): string | null {
	const adapter = app.vault.adapter;
	// Guard: FileSystemAdapter may be undefined in test environments where
	// the obsidian module is not fully loaded.
	if (typeof FileSystemAdapter === "function" && adapter instanceof FileSystemAdapter) {
		return adapter.getBasePath();
	}
	return null;
}

// ---------------------------------------------------------------------------
// Path classification
// ---------------------------------------------------------------------------

/**
 * Classify an ACP-provided path and convert it to a vault-relative path.
 *
 * Steps:
 *  1. Normalise with Obsidian `normalizePath()`.
 *  2. If the supplied path is absolute, resolve it relative to the vault root
 *     and reject it if it escapes or is outside the vault.
 *  3. If the supplied path is relative, use it as-is (it is already
 *     vault-relative in ACP semantics).
 *  4. Classify as hidden if the first path component starts with ".".
 *  5. Reject empty paths, traversal attempts (`..`), and mismatched drive
 *     roots (Windows).
 *
 * @param acpPath  The path as received from ACP (may be absolute or relative).
 * @param vaultRoot  The OS-level vault root path from `getVaultRoot()`.
 * @returns A `ClassifiedPath` describing the kind, normalised relative path,
 *          and the original input.
 */
export function classifyPath(
	acpPath: string,
	vaultRoot: string | null,
): ClassifiedPath {
	// --- Reject empty ---
	if (!acpPath || !acpPath.trim()) {
		return {
			kind: VaultPathKind.External,
			relativePath: null,
			originalPath: acpPath,
		};
	}

	const trimmedPath = acpPath.trim();
	const normalised = normalizePath(trimmedPath);

	// --- Reject traversal ---
	if (normalised === ".." || normalised.startsWith("../") || normalised.endsWith("/..") || normalised.includes("/../")) {
		return {
			kind: VaultPathKind.External,
			relativePath: null,
			originalPath: acpPath,
		};
	}

	// --- No vault root means we cannot resolve absolute paths ---
	if (!vaultRoot) {
		// Without a vault root, treat relative paths as hidden vault paths
		// and absolute paths as external.
		const isAbsolute = isOsAbsolute(normalised);
		if (isAbsolute) {
			return {
				kind: VaultPathKind.External,
				relativePath: null,
				originalPath: acpPath,
			};
		}
		// Relative path — classify by first component
		const kind = isHiddenVaultPath(normalised) ? VaultPathKind.Hidden : VaultPathKind.Visible;
		return { kind, relativePath: normalised, originalPath: acpPath };
	}

	const normalisedVaultRoot = normaliseVaultRoot(vaultRoot);

	// --- Convert to vault-relative path ---
	let relativePath: string | null;

	if (isOsAbsolute(normalised)) {
		// ACP supplied an absolute path — verify it is inside the vault root.
		relativePath = absoluteToVaultRelative(normalised, normalisedVaultRoot);
	} else {
		// Already relative — use as-is (normalised by normalizePath).
		relativePath = normalised;
	}

	if (relativePath === null) {
		return {
			kind: VaultPathKind.External,
			relativePath: null,
			originalPath: acpPath,
		};
	}

	const kind = isHiddenVaultPath(relativePath)
		? VaultPathKind.Hidden
		: VaultPathKind.Visible;

	return { kind, relativePath, originalPath: acpPath };
}

/**
 * Check whether a vault-relative path is a hidden path (first component starts
 * with ".").
 *
 * Examples:
 *   - ".reasonix/" → hidden
 *   - ".claudian/sessions/" → hidden
 *   - "MyNote.md" → visible
 *   - "folder/note.md" → visible
 *   - ".hidden-folder/file.md" → hidden
 */
export function isHiddenVaultPath(relativePath: string): boolean {
	if (!relativePath) return false;
	const firstComponent = relativePath.split("/")[0];
	return firstComponent.startsWith(".");
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Check whether a path looks OS-absolute (starts with "/" or a Windows drive
 * letter like "C:\").
 */
function isOsAbsolute(p: string): boolean {
	if (p.startsWith("/")) return true;
	// Windows drive-letter absolute: "C:\..." or "C:/..."
	if (p.length >= 3 && /^[A-Za-z]:[/\\]/.test(p)) return true;
	return false;
}

/**
 * Normalise a vault root path to a consistent trailing-slash form for
 * prefix matching.
 */
function normaliseVaultRoot(vaultRoot: string): string {
	let normalised = vaultRoot.replace(/\\/g, "/");
	// Ensure trailing slash for prefix matching
	if (!normalised.endsWith("/")) {
		normalised += "/";
	}
	return normalised;
}

/**
 * Convert an absolute OS path to a vault-relative path.
 *
 * Returns `null` if the path is not inside the vault root.  Does NOT call
 * `realpath()` — the logical vault-relative membership is decided purely by
 * prefix comparison on the normalised OS paths.  This preserves ExtMounts
 * and symlink/junction behaviour.
 */
function absoluteToVaultRelative(
	absolutePath: string,
	normalisedVaultRoot: string,
): string | null {
	// Normalise the absolute path for prefix comparison
	const normalisedAbs = normaliseVaultRoot(absolutePath);
	const isWindowsPath = /^[A-Za-z]:\//.test(normalisedAbs)
		&& /^[A-Za-z]:\//.test(normalisedVaultRoot);
	const comparableAbs = isWindowsPath ? normalisedAbs.toLowerCase() : normalisedAbs;
	const comparableRoot = isWindowsPath
		? normalisedVaultRoot.toLowerCase()
		: normalisedVaultRoot;

	// Direct prefix match: the absolute path is inside the vault
	if (comparableAbs.startsWith(comparableRoot)) {
		const relative = normalisedAbs.slice(normalisedVaultRoot.length);
		// Remove trailing slash from the directory result
		return relative.endsWith("/") ? relative.slice(0, -1) : relative;
	}

	// Windows drive-letter mismatch
	if (isWindowsPath) {
		const absDrive = absolutePath.match(/^[A-Za-z]:/)?.[0]?.toUpperCase() ?? "";
		const vaultDrive = normalisedVaultRoot.match(/^[A-Za-z]:/)?.[0]?.toUpperCase() ?? "";
		if (absDrive && vaultDrive && absDrive !== vaultDrive) {
			return null;
		}
	}

	// Not a prefix match → outside vault
	return null;
}
