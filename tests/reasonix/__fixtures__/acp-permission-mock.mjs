#!/usr/bin/env node
// ACP mock binary that sends a permission request during session/prompt
import { createInterface } from 'readline';

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on('line', (line) => {
  if (!line.trim()) return;
  try {
    const req = JSON.parse(line);

    const reply = (result) => {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, result }) + '\n');
    };
    const requestPermission = (toolCallId, title, kind, rawInput) => {
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0', id: 100, method: 'session/request_permission',
        params: {
          sessionId: 'perm-test-session',
          toolCall: { toolCallId, title, kind, rawInput, content: [] },
          options: [
            { optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' },
            { optionId: 'reject_once', name: 'Reject once', kind: 'reject_once' },
          ],
        },
      }) + '\n');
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
          agentInfo: { name: 'reasonix-perm-test', version: '0.0.1' },
          authMethods: [],
        });
        break;

      case 'session/new':
        reply({ sessionId: 'perm-test-session' });
        break;

      case 'session/prompt': {
        // Send a permission request
        requestPermission('perm-tc-1', 'Read file', 'read', { path: '/test/file.txt' });
        // After permission request is handled, the response is sent
        reply({ stopReason: 'end_turn', transcriptPath: null });
        break;
      }

      case 'session/permission_response': {
        // Permission response received — just ack
        break;
      }

      case 'session/close':
        reply({});
        process.exit(0);
        break;

      default:
        reply({});
    }
  } catch {
    // ignore
  }
});
process.on('exit', () => rl.close());
