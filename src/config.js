import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_CLIENT_ID, DEFAULT_CLIENT_SECRET } from './oauth-client.js';

export const APP_NAME = 'youtube-scheduler-mcp';

// One scope covers uploads, metadata edits, scheduling and live broadcasts.
export const SCOPES = ['https://www.googleapis.com/auth/youtube'];

export function configDir() {
  if (process.env.YT_MCP_HOME) return process.env.YT_MCP_HOME;
  const home = os.homedir();
  if (process.platform === 'darwin') return path.join(home, 'Library', 'Application Support', APP_NAME);
  if (process.platform === 'win32') return path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), APP_NAME);
  return path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), APP_NAME);
}

function readConfigFile() {
  const file = path.join(configDir(), 'config.json');
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return {};
    throw new Error(`Could not read ${file}: ${err.message}`);
  }
}

// Resolution order: environment, config.json, built-in defaults.
export function oauthClient() {
  const file = readConfigFile();
  const clientId = process.env.YT_MCP_CLIENT_ID || file.clientId || DEFAULT_CLIENT_ID;
  const clientSecret = process.env.YT_MCP_CLIENT_SECRET ?? file.clientSecret ?? DEFAULT_CLIENT_SECRET;
  if (!clientId) {
    throw new Error(
      'No OAuth client ID configured. Set YT_MCP_CLIENT_ID, add "clientId" to ' +
        path.join(configDir(), 'config.json') +
        ', or install a release that ships the built-in client. See README.'
    );
  }
  return { clientId, clientSecret: clientSecret || undefined };
}
