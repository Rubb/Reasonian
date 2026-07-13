module.exports = {
	testEnvironment: "node",
	roots: ["<rootDir>/tests"],
	testMatch: ["**/*.test.ts"],
	moduleFileExtensions: ["ts", "js", "json"],
	transform: {
		"^.+\\.ts$": ["ts-jest", { tsconfig: "<rootDir>/tsconfig.jest.json" }],
	},
	collectCoverageFrom: [
		"src/providers/reasonix/history/**/*.ts",
		"src/providers/reasonix/runtime/acpClient.ts",
		"src/providers/reasonix/runtime/acpTypes.ts",
		"src/providers/reasonix/runtime/ReasonixChatRuntime.ts",
		"src/providers/reasonix/auxiliary/acpStubs.ts",
	],
};
