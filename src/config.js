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

// Reads a client JSON downloaded from Google Cloud Console
// ({"installed": {"client_id", "client_secret"}}) or a flat {clientId, clientSecret}.
export function readClientFile(file) {
  let json;
  try {
    json = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`Could not read OAuth client file ${file}: ${err.message}`);
  }
  const c = json.installed || json.web || json;
  return { clientId: c.client_id || c.clientId, clientSecret: c.client_secret || c.clientSecret };
}

// Resolution order: YT_MCP_CLIENT_ID/SECRET env, YT_MCP_CLIENT_FILE env,
// config.json ("clientFile" path, or inline clientId/clientSecret), built-in defaults.
export function oauthClient() {
  const cfg = readConfigFile();
  const clientFile = process.env.YT_MCP_CLIENT_FILE || cfg.clientFile;
  const fromFile = clientFile ? readClientFile(clientFile) : {};
  const clientId = process.env.YT_MCP_CLIENT_ID || fromFile.clientId || cfg.clientId || DEFAULT_CLIENT_ID;
  const clientSecret = process.env.YT_MCP_CLIENT_SECRET ?? fromFile.clientSecret ?? cfg.clientSecret ?? DEFAULT_CLIENT_SECRET;
  if (!clientId) {
    throw new Error(
      'No OAuth client ID configured. Set YT_MCP_CLIENT_ID or YT_MCP_CLIENT_FILE, add "clientId" or "clientFile" to ' +
        path.join(configDir(), 'config.json') +
        ', or install a release that ships the built-in client. See README.'
    );
  }
  return { clientId, clientSecret: clientSecret || undefined };
}
