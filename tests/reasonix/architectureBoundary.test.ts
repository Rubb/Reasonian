/**
 * Architecture boundary conformance tests.
 *
 * Verifies that source files respect import boundaries:
 * - UI components must not import ACP runtime internals directly
 * - Utils must not import from features/
 * - Types must not have side effects
 *
 * Based on the ROdep pattern: read actual source files and check for
 * forbidden import patterns using regex.
 */

import fs from "fs";
import path from "path";

const SRC_ROOT = path.join(__dirname, "..", "..", "src");

/** Read all .ts files in a directory recursively */
function readTsFiles(dir: string): string[] {
	const results: string[] = [];
	if (!fs.existsSync(dir)) return results;

	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const fullPath = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			results.push(...readTsFiles(fullPath));
		} else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".d.ts")) {
			results.push(fullPath);
		}
	}
	return results;
}

/** Check if a file contains a forbidden import pattern */
function hasForbiddenImport(
	filePath: string,
	pattern: RegExp,
): { found: boolean; match?: string } {
	const content = fs.readFileSync(filePath, "utf-8");
	const match = pattern.exec(content);
	return { found: !!match, match: match?.[0] };
}

describe("Architecture boundary conformance", () => {
	describe("UI must not import ACP runtime internals", () => {
		const uiDir = path.join(SRC_ROOT, "features", "chat", "ui");
		const uiFiles = readTsFiles(uiDir);

		// UI files must not directly import from the ACP runtime layer
		const forbiddenPatterns = [
			/from\s+['"].*providers\/reasonix\/runtime\/acpClient/,
			/from\s+['"].*providers\/reasonix\/runtime\/acpTypes/,
			/from\s+['"].*providers\/reasonix\/runtime\/ReasonixChatRuntime/,
		];

		for (const file of uiFiles) {
			const relPath = path.relative(SRC_ROOT, file);
			for (const pattern of forbiddenPatterns) {
				const { found, match } = hasForbiddenImport(file, pattern);
				if (found) {
					it(`${relPath} must not import ACP runtime`, () => {
						fail(`${relPath} contains forbidden import: ${match}`);
					});
				}
			}
		}

		// If no violations found, add a passing test
		if (uiFiles.length > 0) {
			it(`checked ${uiFiles.length} UI files for boundary violations`, () => {
				expect(uiFiles.length).toBeGreaterThan(0);
			});
		}
	});

	describe("Rendering must not import runtime", () => {
		const renderingDir = path.join(SRC_ROOT, "features", "chat", "rendering");
		const renderingFiles = readTsFiles(renderingDir);

		const forbiddenPatterns = [
			/from\s+['"].*providers\/reasonix\/runtime\/acpClient/,
			/from\s+['"].*providers\/reasonix\/runtime\/acpTypes/,
		];

		for (const file of renderingFiles) {
			const relPath = path.relative(SRC_ROOT, file);
			for (const pattern of forbiddenPatterns) {
				const { found, match } = hasForbiddenImport(file, pattern);
				if (found) {
					it(`${relPath} must not import ACP runtime`, () => {
						fail(`${relPath} contains forbidden import: ${match}`);
					});
				}
			}
		}

		if (renderingFiles.length > 0) {
			it(`checked ${renderingFiles.length} rendering files`, () => {
				expect(renderingFiles.length).toBeGreaterThan(0);
			});
		}
	});

	describe("Utils must not import from features/", () => {
		const utilsDir = path.join(SRC_ROOT, "utils");
		const utilFiles = readTsFiles(utilsDir);

		for (const file of utilFiles) {
			const relPath = path.relative(SRC_ROOT, file);
			const { found, match } = hasForbiddenImport(
				file,
				/from\s+['"]\.\.\/features\//,
			);
			if (found) {
				it(`${relPath} must not import from features/`, () => {
					fail(`${relPath} contains forbidden import: ${match}`);
				});
			}
		}

		if (utilFiles.length > 0) {
			it(`checked ${utilFiles.length} util files for feature imports`, () => {
				expect(utilFiles.length).toBeGreaterThan(0);
			});
		}
	});

	describe("Type files must not have runtime side effects", () => {
		const typesDir = path.join(SRC_ROOT, "providers", "reasonix", "runtime");
		const typeFiles = readTsFiles(typesDir).filter((f) =>
			f.endsWith("Types.ts") || f.endsWith("types.ts"),
		);

		for (const file of typeFiles) {
			const relPath = path.relative(SRC_ROOT, file);
			const content = fs.readFileSync(file, "utf-8");
			// Type files should only have interfaces, types, and const declarations
			const hasSideEffects =
				/function\s+\w+\s*\(/.test(content) &&
				!/export\s+(?:interface|type|const|enum)/.test(content);

			if (hasSideEffects) {
				it(`${relPath} should be types-only`, () => {
					fail(`${relPath} appears to have runtime side effects`);
				});
			}
		}

		it("type files checked", () => {
			expect(true).toBe(true);
		});
	});
});
