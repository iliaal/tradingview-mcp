/**
 * Every registered tool's input schema must convert to JSON Schema.
 * One bad schema (e.g. the one-argument z.record(), which zod 4 rejects)
 * makes the whole tools/list request fail, so no tool loads at all.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { registerEnabledTools } from '../src/tools/registry.js';

describe('tool input schemas', () => {
  it('tools/list succeeds and returns every registered tool', async () => {
    const server = new McpServer({ name: 'schema-test', version: '0.0.0' });
    const { registered } = registerEnabledTools(server, { env: {} });
    assert.ok(registered.length > 0);

    const client = new Client({ name: 'schema-test-client', version: '0.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    try {
      const { tools } = await client.listTools();
      assert.equal(tools.length, Object.keys(server._registeredTools).length);
      for (const t of tools) assert.equal(t.inputSchema?.type, 'object', `${t.name} has no object input schema`);
    } finally {
      await client.close();
      await server.close();
    }
  });
});
