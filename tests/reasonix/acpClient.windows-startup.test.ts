jest.mock("child_process", () => ({
	spawn: jest.fn(),
}));

import fs from "fs";
import path from "path";
import { spawn, type ChildProcess } from "child_process";
import { EventEmitter } from "events";
import { PassThrough } from "stream";
import { AcpClient } from "../../src/providers/reasonix/runtime/acpClient";

const mockedSpawn = spawn as jest.MockedFunction<typeof spawn>;

function setProcessPlatform(platform: NodeJS.Platform): () => void {
	const original = Object.getOwnPropertyDescriptor(process, "platform");
	Object.defineProperty(process, "platform", {
		configurable: true,
		value: platform,
	});
	return () => {
		if (original) {
			Object.defineProperty(process, "platform", original);
		}
	};
}

function createMockChildProcess(): ChildProcess {
	const proc = new EventEmitter() as ChildProcess & EventEmitter & {
		stdin: PassThrough;
		stdout: PassThrough;
		stderr: PassThrough;
		kill: jest.Mock<boolean, [signal?: NodeJS.Signals | number]>;
		exitCode: number | null;
	};
	proc.stdin = new PassThrough();
	proc.stdout = new PassThrough();
	proc.stderr = new PassThrough();
	proc.exitCode = null;
	proc.kill = jest.fn((signal?: NodeJS.Signals | number) => {
		proc.exitCode = typeof signal === "number" ? signal : 0;
		process.nextTick(() => proc.emit("exit", proc.exitCode, null));
		return true;
	});
	return proc;
}

describe("ACP client Windows startup regressions", () => {
	afterEach(() => {
		jest.restoreAllMocks();
		mockedSpawn.mockReset();
	});

	it("prefers the nested npm-installed Reasonix binary on Windows", () => {
		const restorePlatform = setProcessPlatform("win32");
		const originalAppData = process.env.APPDATA;
		process.env.APPDATA = "C:\\Users\\tester\\AppData\\Roaming";
		const expectedBinary = path.join(
			process.env.APPDATA,
			"npm",
			"node_modules",
			"reasonix",
			"node_modules",
			`@reasonix/cli-${process.platform}-${process.arch}`,
			"bin",
			"reasonix.exe",
		);
		jest.spyOn(fs, "existsSync").mockImplementation((candidate) => {
			return candidate === expectedBinary;
		});

		try {
			const client = new AcpClient();
			expect((client as unknown as { binaryPath: string }).binaryPath).toBe(
				expectedBinary,
			);
		} finally {
			process.env.APPDATA = originalAppData;
			restorePlatform();
		}
	});

	it("spawns npm .cmd shims with shell=true and forwards model plus API key", async () => {
		const restorePlatform = setProcessPlatform("win32");
		const binaryPath = "C:\\Users\\tester\\AppData\\Roaming\\npm\\reasonix.cmd";
		jest.spyOn(fs, "existsSync").mockImplementation((candidate) => {
			return candidate === binaryPath;
		});
		mockedSpawn.mockImplementation(() => {
			const proc = createMockChildProcess();
			process.nextTick(() => proc.emit("spawn"));
			return proc as unknown as ReturnType<typeof spawn>;
		});

		const client = new AcpClient({
			binaryPath,
			apiKey: "sk-test",
			model: "deepseek-v4-flash",
			spawnTimeoutMs: 1000,
		});

		try {
			await (client as unknown as { spawnBinary(): Promise<void> }).spawnBinary();
			expect(mockedSpawn).toHaveBeenCalledWith(
				binaryPath,
				["acp", "--model", "deepseek-v4-flash"],
				expect.objectContaining({
					stdio: ["pipe", "pipe", "pipe"],
					shell: true,
					env: expect.objectContaining({
						DEEPSEEK_API_KEY: "sk-test",
						ELECTRON_RUN_AS_NODE: "1",
					}),
				}),
			);
		} finally {
			await client.shutdown();
			restorePlatform();
		}
	});
});
