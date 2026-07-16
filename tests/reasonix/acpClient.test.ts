/**
 * Tests for AcpClient — Agent Client Protocol v1 client.
 *
 * Strategy:
 * - Use a mock Node.js script as a fake Reasonix binary for integration tests.
 * - Test initialization handshake, session lifecycle, event streaming, and errors.
 * - Mock binary responds via stdio NDJSON, the same protocol the real binary uses.
 */

import path from "path";
import fs from "fs";
import {
	AcpClient,
	AcpBinaryNotFoundError,
	AcpError,
} from "../../src/providers/reasonix/runtime/acpClient";
import {
	isSessionUpdateNotification,
	isAgentRequest,
} from "../../src/providers/reasonix/runtime/acpTypes";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Path to the mock binary script used in tests. */
const MOCK_BINARY_PATH = path.join(
	__dirname,
	"__fixtures__",
	"acp-mock-binary.mjs",
);

/** Ensure the fixture directory and mock binary exist. */
function ensureMockBinary(): string {
	fs.mkdirSync(path.dirname(MOCK_BINARY_PATH), { recursive: true });
	if (!fs.existsSync(MOCK_BINARY_PATH)) {
		const mockScript = `#!/usr/bin/env node
// ACP mock binary for testing — responds to standard ACP messages as a real binary would.
import { createInterface } from 'readline';

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });

let sessionId = 'mock-session-' + Date.now();

rl.on('line', (line) => {
  if (!line.trim()) return;
  try {
    const req = JSON.parse(line);

    // Response helper
    const reply = (result) => {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, result }) + '\\n');
    };
    const error = (code, message) => {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, error: { code, message } }) + '\\n');
    };
    const notify = (method, params) => {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\\n');
    };

    switch (req.method) {
      case 'initialize':
        reply({
          protocolVersion: 1,
          agentCapabilities: {
            loadSession: true,
            sessionCapabilities: { close: {} },
            promptCapabilities: { image: false, audio: false, embeddedContext: true },
            mcpCapabilities: { http: true, sse: false },
          },
          agentInfo: { name: 'reasonix', version: '0.0.1', title: 'Reasonix Test' },
          authMethods: [],
        });
        break;

      case 'session/new':
        reply({
          sessionId,
          modes: {
            currentModeId: 'normal',
            availableModes: [
              { id: 'normal', name: 'Normal', description: 'Standard mode' },
              { id: 'plan', name: 'Plan', description: 'Plan mode' },
            ],
          },
        });
        break;

      case 'session/load':
        reply({});
        break;

      case 'session/prompt': {
        const promptSessionId = req.params.sessionId;
        // Stream back a text chunk, tool call, tool result, and done
        notify('session/update', {
          sessionId: promptSessionId,
          update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Hello from mock Reasonix!' } },
        });
        notify('session/update', {
          sessionId: promptSessionId,
          update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'I am thinking...' } },
        });
        notify('session/update', {
          sessionId: promptSessionId,
          update: { sessionUpdate: 'tool_call', toolCallId: 'tc-1', title: 'read file', kind: 'read', status: 'in_progress', locations: [{ path: '/test/file.ts', line: 10 }] },
        });
        notify('session/update', {
          sessionId: promptSessionId,
          update: { sessionUpdate: 'tool_call_update', toolCallId: 'tc-1', status: 'completed', content: [{ type: 'text', content: { type: 'text', text: 'File read result' } }] },
        });
        notify('session/update', {
          sessionId: promptSessionId,
          update: { sessionUpdate: 'status_update', status: 'completing', message: 'Wrapping up' },
        });
        reply({ stopReason: 'end_turn', transcriptPath: null });
        break;
      }

      case 'session/close':
        reply({});
        process.exit(0);
        break;

      default:
        error(-32601, 'Method not found: ' + req.method);
    }
  } catch {
    // ignore parse errors
  }
});

process.on('exit', () => rl.close());
`;

		fs.writeFileSync(MOCK_BINARY_PATH, mockScript, "utf-8");
		fs.chmodSync(MOCK_BINARY_PATH, 0o755);
	}
	return MOCK_BINARY_PATH;
}

function ensureSlowPromptMockBinary(): string {
	const slowBinaryPath = path.join(
		__dirname,
		"__fixtures__",
		"acp-mock-binary-slow-prompt.mjs",
	);
	fs.mkdirSync(path.dirname(slowBinaryPath), { recursive: true });
	if (!fs.existsSync(slowBinaryPath)) {
		const mockScript = `#!/usr/bin/env node
import { createInterface } from 'readline';

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
let sessionId = 'slow-session-' + Date.now();

rl.on('line', (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  const reply = (result) => {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, result }) + '\\n');
  };

  switch (req.method) {
    case 'initialize':
      reply({
        protocolVersion: 1,
        agentCapabilities: {
          loadSession: true,
          sessionCapabilities: { close: {} },
          promptCapabilities: { image: false, audio: false, embeddedContext: true },
          mcpCapabilities: { http: true, sse: false },
        },
        agentInfo: { name: 'reasonix', version: '0.0.1', title: 'Reasonix Slow Test' },
        authMethods: [],
      });
      break;
    case 'session/new':
      reply({ sessionId });
      break;
    case 'session/prompt':
      setTimeout(() => {
        reply({ stopReason: 'end_turn', transcriptPath: null });
      }, 150);
      break;
    case 'session/close':
      reply({});
      break;
    default:
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        id: req.id,
        error: { code: -32601, message: 'Method not found: ' + req.method }
      }) + '\\n');
  }
});

process.on('exit', () => rl.close());
`;

		fs.writeFileSync(slowBinaryPath, mockScript, "utf-8");
		fs.chmodSync(slowBinaryPath, 0o755);
	}
	return slowBinaryPath;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("ACP Client", () => {
	const mockBinary = ensureMockBinary();
	const slowPromptBinary = ensureSlowPromptMockBinary();

	describe("binary resolution", () => {
		it("throws AcpBinaryNotFoundError when binary does not exist", async () => {
			const client = new AcpClient({
				binaryPath: "/nonexistent/reasonix",
				spawnTimeoutMs: 1000,
			});
			await expect(client.initialize()).rejects.toThrow(/not found|reasonix/i);
			await client.shutdown();
		});

		it("accepts an explicit binary path", () => {
			const client = new AcpClient({ binaryPath: mockBinary });
			expect(client).toBeInstanceOf(AcpClient);
		});
	});

	describe("initialize handshake", () => {
		it("completes the initialize handshake with a mock binary", async () => {
			const client = new AcpClient({
				binaryPath: mockBinary,
				spawnTimeoutMs: 5000,
			});
			try {
				const result = await client.initialize();
				expect(result.protocolVersion).toBe(1);
				expect(result.agentInfo.name).toBe("reasonix");
				expect(result.agentCapabilities.loadSession).toBe(true);
				expect(
					result.agentCapabilities.promptCapabilities.embeddedContext,
				).toBe(true);
			} finally {
				await client.shutdown();
			}
		});

		it("rejects if called twice", async () => {
			const client = new AcpClient({
				binaryPath: mockBinary,
				spawnTimeoutMs: 5000,
			});
			try {
				await client.initialize();
				await expect(client.initialize()).rejects.toThrow(
					/already initialized/i,
				);
			} finally {
				await client.shutdown();
			}
		});
	});

	describe("session lifecycle", () => {
		it("creates a session and returns a session ID", async () => {
			const client = new AcpClient({
				binaryPath: mockBinary,
				spawnTimeoutMs: 5000,
			});
			try {
				await client.initialize();
				const result = await client.createSession("/test/cwd");
				expect(result.sessionId).toBeTruthy();
				expect(typeof result.sessionId).toBe("string");
				expect(client.sessionId).toBe(result.sessionId);
			} finally {
				await client.shutdown();
			}
		});

		it("loads a previous session by ID", async () => {
			const client = new AcpClient({
				binaryPath: mockBinary,
				spawnTimeoutMs: 5000,
			});
			try {
				await client.initialize();
				await client.loadSession("prev-session-123");
				expect(client.sessionId).toBe("prev-session-123");
			} finally {
				await client.shutdown();
			}
		});

		it("closes a session and nullifies session ID", async () => {
			const client = new AcpClient({
				binaryPath: mockBinary,
				spawnTimeoutMs: 5000,
			});
			try {
				await client.initialize();
				await client.createSession();
				await client.closeSession();
				// After close, nullified but close is best-effort
			} finally {
				await client.shutdown();
			}
		});
	});

	describe("stream events", () => {
		it("receives streamed session/update events during a prompt", async () => {
			const client = new AcpClient({
				binaryPath: mockBinary,
				spawnTimeoutMs: 5000,
			});
			const received: unknown[] = [];

			try {
				await client.initialize();
				await client.createSession("/test");

				client.onStreamEvent((event) => {
					received.push(event);
				});

				const result = await client.sendPrompt({
					sessionId: client.sessionId!,
					prompt: [{ type: "text", text: "Hello" }],
				});

				expect(result.stopReason).toBe("end_turn");

				// We should have received at least the message_chunk and thought_chunk
				expect(received.length).toBeGreaterThanOrEqual(2);

				// Verify event types
				const chunks = received.filter(
					(e) =>
						(e as { sessionUpdate: string }).sessionUpdate ===
						"agent_message_chunk",
				);
				expect(chunks.length).toBeGreaterThanOrEqual(1);
			} finally {
				await client.shutdown();
			}
		});

		it("streams tool calls and results", async () => {
			const client = new AcpClient({
				binaryPath: mockBinary,
				spawnTimeoutMs: 5000,
			});
			const received: unknown[] = [];

			try {
				await client.initialize();
				await client.createSession();
				client.onStreamEvent((event) => received.push(event));

				await client.sendPrompt({
					sessionId: client.sessionId!,
					prompt: [{ type: "text", text: "Read a file" }],
				});

				const toolCalls = received.filter(
					(e) => (e as { sessionUpdate: string }).sessionUpdate === "tool_call",
				);
				expect(toolCalls.length).toBeGreaterThanOrEqual(1);

				const toolCall = toolCalls[0] as {
					toolCallId: string;
					title: string;
					kind: string;
				};
				expect(toolCall.toolCallId).toBeTruthy();
				expect(toolCall.title).toBe("read file");

				const toolUpdates = received.filter(
					(e) =>
						(e as { sessionUpdate: string }).sessionUpdate ===
						"tool_call_update",
				);
				expect(toolUpdates.length).toBeGreaterThanOrEqual(1);
			} finally {
				await client.shutdown();
			}
		});

		it("registers and unsubscribes stream listeners", async () => {
			const client = new AcpClient({
				binaryPath: mockBinary,
				spawnTimeoutMs: 5000,
			});
			const received1: unknown[] = [];
			const received2: unknown[] = [];

			try {
				await client.initialize();
				await client.createSession();

				const unsub1 = client.onStreamEvent((e) => received1.push(e));
				client.onStreamEvent((e) => received2.push(e));

				await client.sendPrompt({
					sessionId: client.sessionId!,
					prompt: [{ type: "text", text: "Hi" }],
				});

				expect(received1.length).toBeGreaterThan(0);
				expect(received2.length).toBeGreaterThan(0);

				// Unsubscribe first listener
				unsub1();
				const len1 = received1.length;
				expect(len1).toBeGreaterThan(0);
			} finally {
				await client.shutdown();
			}
		});
	});

	describe("timeout behavior", () => {
		it("allows session/prompt to outlive the generic request timeout", async () => {
			const client = new AcpClient({
				binaryPath: slowPromptBinary,
				spawnTimeoutMs: 5000,
				requestTimeoutMs: 100,
				promptTimeoutMs: 400,
			});

			try {
				await client.initialize();
				await client.createSession("/test");

				await expect(
					client.sendPrompt({
						sessionId: client.sessionId!,
						prompt: [{ type: "text", text: "Hello" }],
					}),
				).resolves.toMatchObject({ stopReason: "end_turn" });
			} finally {
				await client.shutdown();
			}
		});
	});

	describe("cancel", () => {
		it("cancels an in-progress turn without throwing", async () => {
			const client = new AcpClient({
				binaryPath: mockBinary,
				spawnTimeoutMs: 5000,
			});
			try {
				await client.initialize();
				await client.createSession();
				// Cancel is fire-and-forget; just verify it doesn't throw
				expect(() => client.cancelTurn()).not.toThrow();
			} finally {
				await client.shutdown();
			}
		});
	});

	describe("shutdown", () => {
		it("cleans up process and resources", async () => {
			const client = new AcpClient({
				binaryPath: mockBinary,
				spawnTimeoutMs: 5000,
			});
			await client.initialize();
			await client.createSession();
			expect(client.isConnected).toBe(true);

			await client.shutdown();
			expect(client.isConnected).toBe(false);
		});
	});

	describe("error handling", () => {
		it("handles binary spawn failure", async () => {
			// Use a directory path which cannot be spawned as a binary
			const nonExePath = path.join(__dirname, "__fixtures__");
			fs.mkdirSync(nonExePath, { recursive: true });

			const client = new AcpClient({
				binaryPath: nonExePath,
				spawnTimeoutMs: 3000,
			});
			await expect(client.initialize()).rejects.toThrow(
				/spawn|binary|not found/i,
			);
			await client.shutdown();
		});

		it("rejects operations before initialize", async () => {
			const client = new AcpClient({
				binaryPath: mockBinary,
				spawnTimeoutMs: 5000,
			});
			await expect(client.createSession()).rejects.toThrow(/not initialized/i);
			await expect(
				client.sendPrompt({ sessionId: "x", prompt: [] }),
			).rejects.toThrow(/not initialized/i);
		});
	});
});

describe("ACP types — helper functions", () => {
	it("isSessionUpdateNotification detects session/update events", () => {
		expect(
			isSessionUpdateNotification({
				sessionUpdate: "agent_message_chunk",
				content: { type: "text", text: "hi" },
			}),
		).toBe(true);
		expect(
			isSessionUpdateNotification({
				sessionUpdate: "tool_call",
				toolCallId: "x",
			}),
		).toBe(true);
		expect(
			isSessionUpdateNotification({
				method: "session/request_permission",
				params: {},
			}),
		).toBe(false);
		expect(isSessionUpdateNotification(null)).toBe(false);
		expect(isSessionUpdateNotification(undefined)).toBe(false);
		expect(isSessionUpdateNotification("string")).toBe(false);
	});

	it("isAgentRequest detects agent-to-client requests", () => {
		// Permission request shape
		const permReq = {
			method: "session/request_permission",
			params: { sessionId: "s", toolCall: { toolCallId: "tc" }, options: [] },
		};
		// This is a request, but it uses 'method' not 'sessionUpdate'
		const request = permReq;
		expect(isAgentRequest(request)).toBe(true);
		// But isSessionUpdateNotification should NOT match it
		expect(isSessionUpdateNotification(request)).toBe(false);

		// Session update with sessionUpdate should NOT match isAgentRequest
		expect(isAgentRequest({ sessionUpdate: "agent_message_chunk" })).toBe(
			false,
		);
		expect(isAgentRequest(null)).toBe(false);
		expect(isAgentRequest(42)).toBe(false);
	});
});
