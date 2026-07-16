#!/usr/bin/env node
import { createInterface } from 'readline';

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
let sessionId = 'slow-session-' + Date.now();

rl.on('line', (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  const reply = (result) => {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, result }) + '\n');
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
      }, 50);
      break;
    case 'session/close':
      reply({});
      break;
    default:
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        id: req.id,
        error: { code: -32601, message: 'Method not found: ' + req.method }
      }) + '\n');
  }
});

process.on('exit', () => rl.close());
