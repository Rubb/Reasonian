#!/usr/bin/env node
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
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, result }) + '\n');
    };
    const error = (code, message) => {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, error: { code, message } }) + '\n');
    };
    const notify = (method, params) => {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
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
