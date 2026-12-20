#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { registerTools } from './tools.js';
import { startLogin, disconnect } from './auth.js';
import { listAccounts, resolveAccount, getDefaultId, setDefaultId } from './store.js';
import { configDir } from './config.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

const HELP = `youtube-scheduler-mcp ${pkg.version}

Usage:
  youtube-scheduler-mcp              Run the MCP server over stdio (what Claude launches)
  youtube-scheduler-mcp auth         Connect a YouTube channel in your browser
  youtube-scheduler-mcp accounts     List connected channels
  youtube-scheduler-mcp default <channel>   Set the default channel
  youtube-scheduler-mcp logout <channel>    Revoke and delete a channel's token
  youtube-scheduler-mcp where        Show where tokens are stored
`;

async function serve() {
  const server = new McpServer({ name: 'youtube-scheduler', version: pkg.version });
  registerTools(server);
  await server.connect(new StdioServerTransport());
}

async function main() {
  const [cmd, arg] = process.argv.slice(2);
  switch (cmd) {
    case undefined:
    case 'serve':
      return serve();
    case 'auth':
    case 'login': {
      const { ready, done } = startLogin({ open: true });
      const { url, opened } = await ready;
      console.log(opened ? 'Opened your browser for Google sign-in.' : 'Open this link to sign in:');
      console.log(`\n${url}\n`);
      const a = await done;
      console.log(`Connected ${a.title} (${a.id}).${getDefaultId() === a.id ? ' It is your default channel.' : ''}`);
      return;
    }
    case 'accounts': {
      const def = getDefaultId();
      const all = listAccounts();
      if (!all.length) console.log('No channels connected. Run: youtube-scheduler-mcp auth');
      for (const a of all) console.log(`${a.id === def ? '*' : ' '} ${a.title} ${a.handle || ''} (${a.id})`);
      return;
    }
    case 'default': {
      const a = resolveAccount(arg);
      setDefaultId(a.id);
      console.log(`Default channel: ${a.title}`);
      return;
    }
    case 'logout': {
      if (!arg) throw new Error('Name the channel: youtube-scheduler-mcp logout <channel id|title|@handle>');
      const a = resolveAccount(arg);
      await disconnect(a);
      console.log(`Disconnected ${a.title}.`);
      return;
    }
    case 'where':
      console.log(configDir());
      return;
    case '-v':
    case '--version':
      console.log(pkg.version);
      return;
    default:
      console.log(HELP);
      if (!['-h', '--help', 'help'].includes(cmd)) process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
