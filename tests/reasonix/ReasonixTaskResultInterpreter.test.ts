/**
 * Tests for ReasonixTaskResultInterpreter.
 *
 * Covers all parsing branches: async launch detection, agent ID extraction
 * from multiple formats, structured result extraction, tagged result parsing,
 * terminal status resolution, tag extraction, and envelope unwrapping.
 */

import { ReasonixTaskResultInterpreter } from "../../src/providers/reasonix/runtime/ReasonixTaskResultInterpreter";

let interpreter: ReasonixTaskResultInterpreter;

beforeEach(() => {
	interpreter = new ReasonixTaskResultInterpreter();
});

describe("hasAsyncLaunchMarker", () => {
	it("returns true when object has agentId and non-terminal status", () => {
		const result = interpreter.hasAsyncLaunchMarker({
			agentId: "sub-task-1",
			status: "running",
		});
		expect(result).toBe(true);
	});

	it("returns false when object has no agentId", () => {
		const result = interpreter.hasAsyncLaunchMarker({
			status: "running",
		});
		expect(result).toBe(false);
	});

	it("returns false when object has terminal status", () => {
		const result = interpreter.hasAsyncLaunchMarker({
			agentId: "sub-task-1",
			status: "completed",
		});
		expect(result).toBe(false);
	});

	it("returns false when object has error status", () => {
		const result = interpreter.hasAsyncLaunchMarker({
			agentId: "sub-task-1",
			status: "error",
		});
		expect(result).toBe(false);
	});

	it("returns false for null input", () => {
		expect(interpreter.hasAsyncLaunchMarker(null)).toBe(false);
	});

	it("returns false for undefined input", () => {
		expect(interpreter.hasAsyncLaunchMarker(undefined)).toBe(false);
	});

	it("returns false for primitive string input", () => {
		expect(interpreter.hasAsyncLaunchMarker("just a string")).toBe(false);
	});
});

describe("extractAgentId", () => {
	it("extracts agentId from a plain object", () => {
		expect(interpreter.extractAgentId({ agentId: "task-42" })).toBe("task-42");
	});

	it("extracts agent_id from a plain object", () => {
		expect(interpreter.extractAgentId({ agent_id: "task-99" })).toBe("task-99");
	});

	it("extracts runId from a plain object", () => {
		expect(interpreter.extractAgentId({ runId: "run-001" })).toBe("run-001");
	});

	it("extracts agentId from a nested data object", () => {
		expect(interpreter.extractAgentId({
			data: { agentId: "nested-agent" },
		})).toBe("nested-agent");
	});

	it("extracts agentId from a nested task object", () => {
		expect(interpreter.extractAgentId({
			task: { agentId: "task-agent" },
		})).toBe("task-agent");
	});

	it("extracts agentId from a JSON string", () => {
		expect(interpreter.extractAgentId(
			'{"agentId": "json-agent"}',
		)).toBe("json-agent");
	});

	it("extracts agent_id from a JSON string", () => {
		expect(interpreter.extractAgentId(
			'{"agent_id": "json-id-1"}',
		)).toBe("json-id-1");
	});

	it("extracts agentId from a plain string using regex patterns", () => {
		expect(interpreter.extractAgentId(
			"agentId=my-agent-123",
		)).toBe("my-agent-123");
	});

	it("extracts agent_id from non-JSON text using regex", () => {
		expect(interpreter.extractAgentId(
			'agent_id: "abc-123-def"',
		)).toBe("abc-123-def");
	});

	it("returns null when no agent ID is found", () => {
		expect(interpreter.extractAgentId({ foo: "bar" })).toBeNull();
	});

	it("returns null for empty object", () => {
		expect(interpreter.extractAgentId({})).toBeNull();
	});

	it("returns null for null input", () => {
		expect(interpreter.extractAgentId(null)).toBeNull();
	});

	it("returns null for undefined input", () => {
		expect(interpreter.extractAgentId(undefined)).toBeNull();
	});

	it("extracts agentId from text envelope array", () => {
		expect(interpreter.extractAgentId([
			{ text: '{"agentId": "envelope-agent"}' },
		])).toBe("envelope-agent");
	});

	it("extracts agentId from text envelope object", () => {
		expect(interpreter.extractAgentId({
			text: '{"agentId": "text-envelope-agent"}',
		})).toBe("text-envelope-agent");
	});
});

describe("extractStructuredResult", () => {
	it("extracts result from a direct result key", () => {
		expect(interpreter.extractStructuredResult({
			result: "direct result text",
		})).toBe("direct result text");
	});

	it("extracts result from output key", () => {
		expect(interpreter.extractStructuredResult({
			output: "output text here",
		})).toBe("output text here");
	});

	it("extracts result from final_result key", () => {
		expect(interpreter.extractStructuredResult({
			final_result: "final value",
		})).toBe("final value");
	});

	it("extracts result from nested task.result", () => {
		expect(interpreter.extractStructuredResult({
			task: { result: "nested task result" },
		})).toBe("nested task result");
	});

	it("extracts result from nested agents object", () => {
		expect(interpreter.extractStructuredResult({
			agents: {
				agent1: { result: "agent1 result" },
			},
		})).toBe("agent1 result");
	});

	it("extracts tagged <result> from a plain string", () => {
		expect(interpreter.extractStructuredResult(
			"Some text <result>The answer</result> trailing",
		)).toBe("The answer");
	});

	it("extracts tagged <output> from a string", () => {
		expect(interpreter.extractStructuredResult(
			"<output>Important data</output>",
		)).toBe("Important data");
	});

	it("extracts from nested <output> containing <result>", () => {
		expect(interpreter.extractStructuredResult(
			"<output><result>nested result</result></output>",
		)).toBe("nested result");
	});

	it("extracts from JSON string fallback", () => {
		expect(interpreter.extractStructuredResult(
			'{"result": "json result text"}',
		)).toBe("json result text");
	});

	it("returns null for empty string", () => {
		expect(interpreter.extractStructuredResult("")).toBeNull();
	});

	it("returns null for null input", () => {
		expect(interpreter.extractStructuredResult(null)).toBeNull();
	});

	it("returns null for undefined input", () => {
		expect(interpreter.extractStructuredResult(undefined)).toBeNull();
	});

	it("returns null for empty object", () => {
		expect(interpreter.extractStructuredResult({})).toBeNull();
	});

	it("extracts from object with text envelope containing JSON", () => {
		expect(interpreter.extractStructuredResult({
			text: '{"result": "envelope result"}',
		})).toBe("envelope result");
	});

	it("extracts from array text envelope with JSON", () => {
		expect(interpreter.extractStructuredResult([
			{ text: '{"result": "array envelope result"}' },
		])).toBe("array envelope result");
	});

	it("returns null for array without text blocks", () => {
		expect(interpreter.extractStructuredResult([1, 2, 3])).toBeNull();
	});
});

describe("resolveTerminalStatus", () => {
	it("resolves 'error' status to 'error'", () => {
		expect(interpreter.resolveTerminalStatus(
			{ status: "error" }, "completed",
		)).toBe("error");
	});

	it("resolves 'failed' status to 'error'", () => {
		expect(interpreter.resolveTerminalStatus(
			{ status: "failed" }, "completed",
		)).toBe("error");
	});

	it("resolves 'completed' status to 'completed'", () => {
		expect(interpreter.resolveTerminalStatus(
			{ status: "completed" }, "running",
		)).toBe("completed");
	});

	it("resolves 'success' status to 'completed'", () => {
		expect(interpreter.resolveTerminalStatus(
			{ status: "success" }, "running",
		)).toBe("completed");
	});

	it("resolves 'retrieval_status' to error when tagged", () => {
		expect(interpreter.resolveTerminalStatus(
			"<retrieval_status>failed</retrieval_status>", "completed",
		)).toBe("error");
	});

	it("resolves 'retrieval_status' to completed when tagged", () => {
		expect(interpreter.resolveTerminalStatus(
			"<retrieval_status>completed</retrieval_status>", "running",
		)).toBe("completed");
	});

	it("resolves tagged <status> to completed", () => {
		expect(interpreter.resolveTerminalStatus(
			"<status>success</status>", "running",
		)).toBe("completed");
	});

	it("falls back to fallbackStatus when no status found", () => {
		expect(interpreter.resolveTerminalStatus(
			{ result: "some data" }, "running",
		)).toBe("running");
	});

	it("uses fallbackStatus for null input", () => {
		expect(interpreter.resolveTerminalStatus(null, "error")).toBe("error");
	});

	it("uses fallbackStatus for undefined input", () => {
		expect(interpreter.resolveTerminalStatus(undefined, "running")).toBe("running");
	});

	it("uses fallbackStatus for empty object", () => {
		expect(interpreter.resolveTerminalStatus({}, "completed")).toBe("completed");
	});

	it("extracts status from JSON string", () => {
		expect(interpreter.resolveTerminalStatus(
			'{"status": "error"}', "completed",
		)).toBe("error");
	});

	it("resolves 'state' key as status", () => {
		expect(interpreter.resolveTerminalStatus(
			{ state: "completed" }, "running",
		)).toBe("completed");
	});

	it("handles case-insensitive status values", () => {
		expect(interpreter.resolveTerminalStatus(
			{ status: "COMPLETED" }, "running",
		)).toBe("completed");
	});
});

describe("extractTagValue", () => {
	it("extracts value from a simple tag", () => {
		expect(interpreter.extractTagValue(
			"<result>hello world</result>", "result",
		)).toBe("hello world");
	});

	it("extracts value from a tag with attributes", () => {
		expect(interpreter.extractTagValue(
			'<result type="text">attribute result</result>', "result",
		)).toBe("attribute result");
	});

	it("extracts value from multi-line tag content", () => {
		expect(interpreter.extractTagValue(
			"<output>\nline1\nline2\n</output>", "output",
		)).toBe("line1\nline2");
	});

	it("returns null for missing opening tag", () => {
		expect(interpreter.extractTagValue(
			"just text", "result",
		)).toBeNull();
	});

	it("returns null for missing closing tag", () => {
		expect(interpreter.extractTagValue(
			"<result>no close", "result",
		)).toBeNull();
	});

	it("returns null for empty payload", () => {
		expect(interpreter.extractTagValue("", "result")).toBeNull();
	});

	it("handles nested tag names correctly", () => {
		expect(interpreter.extractTagValue(
			"<result><output>inner</output></result>", "result",
		)).toBe("<output>inner</output>");
	});

	it("handles tag names with special regex characters", () => {
		expect(interpreter.extractTagValue(
			"<my-tag.v1>value</my-tag.v1>", "my-tag.v1",
		)).toBe("value");
	});
});
