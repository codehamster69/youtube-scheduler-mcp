import fs from 'node:fs';
import path from 'node:path';
import { configDir } from './config.js';

// Tokens live only on this machine, one file per connected channel, readable
// by the current OS user only (0600; directory 0700).

function accountsDir() {
  return path.join(configDir(), 'accounts');
}

function ensureDir() {
  fs.mkdirSync(accountsDir(), { recursive: true, mode: 0o700 });
}

function safeId(id) {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error(`Invalid account id: ${id}`);
  return id;
}

function fileFor(id) {
  return path.join(accountsDir(), `${safeId(id)}.json`);
}

export function saveAccount(account) {
  ensureDir();
  const file = fileFor(account.id);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(account, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
  fs.chmodSync(file, 0o600);
  if (!getDefaultId()) setDefaultId(account.id);
}

export function loadAccount(id) {
  try {
    return JSON.parse(fs.readFileSync(fileFor(id), 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

export function listAccounts() {
  let names;
  try {
    names = fs.readdirSync(accountsDir());
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
  return names
    .filter((n) => n.endsWith('.json'))
    .map((n) => loadAccount(n.slice(0, -5)))
    .filter(Boolean);
}

export function removeAccount(id) {
  fs.rmSync(fileFor(id), { force: true });
  if (getDefaultId() === id) {
    const next = listAccounts()[0];
    setDefaultId(next ? next.id : null);
  }
}

const defaultFile = () => path.join(configDir(), 'default-account');

export function getDefaultId() {
  try {
    return fs.readFileSync(defaultFile(), 'utf8').trim() || null;
  } catch {
    return null;
  }
}

export function setDefaultId(id) {
  fs.mkdirSync(configDir(), { recursive: true, mode: 0o700 });
  if (id) fs.writeFileSync(defaultFile(), id, { mode: 0o600 });
  else fs.rmSync(defaultFile(), { force: true });
}

// Accepts a channel id, a channel title, or a @handle. Falls back to the default.
export function resolveAccount(ref) {
  const accounts = listAccounts();
  if (accounts.length === 0) {
    throw new Error('No YouTube channel connected yet. Call youtube_connect_account (or run `npx youtube-scheduler-mcp auth`).');
  }
  if (!ref) {
    const id = getDefaultId();
    return accounts.find((a) => a.id === id) || accounts[0];
  }
  const needle = ref.toLowerCase();
  const hit = accounts.find(
    (a) => a.id === ref || a.title?.toLowerCase() === needle || a.handle?.toLowerCase() === needle || `@${a.handle?.replace(/^@/, '')}`.toLowerCase() === needle
  );
  if (!hit) throw new Error(`No connected channel matches "${ref}". Connected: ${accounts.map((a) => `${a.title} (${a.id})`).join(', ')}`);
  return hit;
}
