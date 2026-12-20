import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

test('server starts over stdio and lists tools', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ytmcp-'));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [new URL('../src/index.js', import.meta.url).pathname],
    env: { ...process.env, YT_MCP_HOME: home, YT_MCP_CLIENT_ID: 'x' },
  });
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(transport);
  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name).sort();
  for (const n of ['youtube_connect_account', 'youtube_upload_video', 'youtube_schedule_video', 'youtube_schedule_live', 'youtube_list_live_broadcasts']) {
    assert.ok(names.includes(n), `missing ${n}`);
  }
  const r = await client.callTool({ name: 'youtube_list_videos', arguments: {} });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /No YouTube channel connected/);
  await client.close();
});
