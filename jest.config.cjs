module.exports = {
	testEnvironment: "node",
	roots: ["<rootDir>/tests"],
	testMatch: ["**/*.test.ts"],
	moduleFileExtensions: ["ts", "js", "json"],
	transform: {
		"^.+\\.ts$": ["ts-jest", { tsconfig: "<rootDir>/tsconfig.jest.json" }],
	},
	moduleNameMapper: {
		"^obsidian$": "<rootDir>/tests/mocks/obsidian.ts",
	},
	setupFiles: ["<rootDir>/tests/setup.ts"],
	collectCoverageFrom: [
		"src/providers/reasonix/**/*.ts",
		"src/utils/**/*.ts",
		"src/core/runtime/**/*.ts",
		"!src/**/*.d.ts",
	],
	coverageThreshold: {
		global: {
			lines: 20,
			functions: 20,
			branches: 15,
			statements: 20,
		},
	},
};
