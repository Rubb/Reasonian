#!/usr/bin/env node
import { createInterface } from 'readline';
const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  if (!line.trim()) return;
  try {
    const req = JSON.parse(line);
    const reply = (result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result }) + "\n");
    const notifyEvent = (update) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "stream-test", update } }) + "\n");
    switch (req.method) {
      case "initialize":
        reply({ protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: { close: {} }, promptCapabilities: { image: false, audio: false, embeddedContext: true }, mcpCapabilities: { http: true, sse: false } }, agentInfo: { name: "reasonix-stream-test", version: "0.0.1" }, authMethods: [] });
        break;
      case "session/new":
        reply({ sessionId: "stream-test" });
        break;
      case "session/prompt":
        notifyEvent({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Hello from stream mock!" } });
        notifyEvent({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "I am thinking about the code..." } });
        notifyEvent({ sessionUpdate: "tool_call", toolCallId: "tc-1", title: "read file", kind: "read", status: "in_progress", rawInput: { path: "/test.txt" }, locations: [{ path: "/test.txt", line: 1 }] });
        notifyEvent({ sessionUpdate: "tool_call_update", toolCallId: "tc-1", status: "completed", content: [{ type: "text", content: { type: "text", text: "File content: Hello World" } }] });
        notifyEvent({ sessionUpdate: "status_update", status: "completing", message: "Wrapping up" });
        reply({ stopReason: "end_turn", transcriptPath: null });
        break;
      case "session/close":
        reply({});
        process.exit(0);
        break;
      default:
        reply({});
    }
  } catch { /* ignore */ }
});