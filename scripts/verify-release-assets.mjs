#!/usr/bin/env node
import { existsSync, readFileSync, statSync } from "fs";
import { join } from "path";
import { dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");

const requiredAssets = ["main.js", "styles.css", "manifest.json"];

const missing = [];
const empty = [];

for (const asset of requiredAssets) {
	const absolutePath = join(ROOT, asset);
	if (!existsSync(absolutePath)) {
		missing.push(asset);
		continue;
	}

	if (statSync(absolutePath).size === 0) {
		empty.push(asset);
	}
}

if (missing.length > 0 || empty.length > 0) {
	if (missing.length > 0) {
		console.error(`Missing release asset${missing.length === 1 ? "" : "s"}:`);
		for (const asset of missing) {
			console.error(`- ${asset}`);
		}
	}

	if (empty.length > 0) {
		console.error(`Empty release asset${empty.length === 1 ? "" : "s"}:`);
		for (const asset of empty) {
			console.error(`- ${asset}`);
		}
	}

	process.exit(1);
}

const packageJson = JSON.parse(
	readFileSync(join(ROOT, "package.json"), "utf8"),
);
const manifestJson = JSON.parse(
	readFileSync(join(ROOT, "manifest.json"), "utf8"),
);
const packageLock = JSON.parse(
	readFileSync(join(ROOT, "package-lock.json"), "utf8"),
);
const versions = [
	["package.json", packageJson.version],
	["manifest.json", manifestJson.version],
	["package-lock.json", packageLock.version],
	["package-lock.json packages root", packageLock.packages?.[""]?.version],
];
const mismatchedVersions = versions.filter(
	([, version]) => version !== packageJson.version,
);

if (mismatchedVersions.length > 0) {
	console.error(`Release version mismatch; expected ${packageJson.version}:`);
	for (const [source, version] of mismatchedVersions) {
		console.error(`- ${source}: ${String(version)}`);
	}
	process.exit(1);
}

console.log(`Verified ${requiredAssets.length} release assets.`);
console.log(`Verified release version ${packageJson.version}.`);
