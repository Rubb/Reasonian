#!/usr/bin/env node
/**
 * bump-build.mjs — Auto-bump PATCH version on every `npm run build`.
 *
 * Reads `package.json`, increments the third version segment (patch), and
 * synchronizes package.json, manifest.json, and package-lock.json.
 *
 * JSON is written with the repository's canonical two-space indentation and
 * LF line endings so a version bump changes only version fields.
 */
import { existsSync, readFileSync, writeFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "..");

const pkgPath = resolve(repoRoot, "package.json");
const manifestPath = resolve(repoRoot, "manifest.json");
const lockPath = resolve(repoRoot, "package-lock.json");

function readJson(filePath) {
	return JSON.parse(readFileSync(filePath, "utf8"));
}

function writeJson(filePath, value) {
	writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

const pkg = readJson(pkgPath);
const manifest = readJson(manifestPath);
const lock = existsSync(lockPath) ? readJson(lockPath) : null;

const versionMatch = /^(\d+)\.(\d+)\.(\d+)$/.exec(pkg.version);
if (!versionMatch) {
	throw new Error(
		`Cannot auto-bump non-release version "${String(pkg.version)}"; expected MAJOR.MINOR.PATCH`,
	);
}
if (manifest.version !== pkg.version) {
	throw new Error(
		`Version mismatch before build: package.json=${pkg.version}, manifest.json=${manifest.version}`,
	);
}

const next = `${versionMatch[1]}.${versionMatch[2]}.${Number(versionMatch[3]) + 1}`;

pkg.version = next;
manifest.version = next;
if (lock) {
	lock.version = next;
	if (lock.packages?.[""]) {
		lock.packages[""].version = next;
	}
}

writeJson(pkgPath, pkg);
writeJson(manifestPath, manifest);
if (lock) {
	writeJson(lockPath, lock);
}

console.log(`Build version: ${next}`);
