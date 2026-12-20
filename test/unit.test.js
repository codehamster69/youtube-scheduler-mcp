import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.YT_MCP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'ytmcp-'));
process.env.YT_MCP_CLIENT_ID = 'test-client.apps.googleusercontent.com';

const { createPkce, buildAuthUrl, startLogin, getAccessToken } = await import('../src/auth.js');
const { parseFutureTime } = await import('../src/youtube.js');
const store = await import('../src/store.js');

test('PKCE challenge is S256 of verifier', () => {
  const { verifier, challenge } = createPkce();
  assert.match(verifier, /^[A-Za-z0-9_-]{43,128}$/);
  const expected = crypto.createHash('sha256').update(verifier).digest('base64url');
  assert.equal(challenge, expected);
});

test('auth URL carries PKCE, offline access and loopback redirect', () => {
  const u = new URL(buildAuthUrl({ clientId: 'c', redirectUri: 'http://127.0.0.1:5000', challenge: 'x', state: 's' }));
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(u.searchParams.get('access_type'), 'offline');
  assert.equal(u.searchParams.get('redirect_uri'), 'http://127.0.0.1:5000');
  assert.equal(u.searchParams.get('scope'), 'https://www.googleapis.com/auth/youtube');
});

test('parseFutureTime requires offset and future', () => {
  assert.throws(() => parseFutureTime('2099-01-01T10:00:00'), /timezone offset/);
  assert.throws(() => parseFutureTime('2001-01-01T10:00:00Z'), /future/);
  assert.equal(parseFutureTime('2099-01-01T10:00:00+05:30'), '2099-01-01T04:30:00.000Z');
});

test('full loopback login stores a 0600 token, then refreshes it', async () => {
  const realFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.startsWith('http://127.0.0.1')) return realFetch(url, init);
    calls.push({ u, body: init?.body?.toString() });
    if (u === 'https://oauth2.googleapis.com/token') {
      const body = new URLSearchParams(init.body.toString());
      if (body.get('grant_type') === 'authorization_code') {
        assert.ok(body.get('code_verifier'));
        return Response.json({ access_token: 'at1', refresh_token: 'rt1', expires_in: 3600, scope: 'youtube' });
      }
      assert.equal(body.get('refresh_token'), 'rt1');
      return Response.json({ access_token: 'at2', expires_in: 3600 });
    }
    if (u.startsWith('https://www.googleapis.com/youtube/v3/channels')) {
      return Response.json({ items: [{ id: 'UCtest_123', snippet: { title: 'Test Channel', customUrl: '@test' } }] });
    }
    throw new Error('unexpected fetch ' + u);
  };
  try {
    const { ready, done } = startLogin({ open: false, timeoutMs: 5000 });
    const { url } = await ready;
    const auth = new URL(url);
    const redirect = auth.searchParams.get('redirect_uri');
    const bad = await realFetch(`${redirect}/?code=abc&state=wrong`);
    assert.equal(bad.status, 400);
    const res = await realFetch(`${redirect}/?code=abc&state=${auth.searchParams.get('state')}`);
    assert.equal(res.status, 200);
    const acct = await done;
    assert.equal(acct.id, 'UCtest_123');

    const file = path.join(process.env.YT_MCP_HOME, 'accounts', 'UCtest_123.json');
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(store.resolveAccount('@test').id, 'UCtest_123');
    assert.equal(store.getDefaultId(), 'UCtest_123');

    // Force expiry, then refresh.
    store.saveAccount({ ...acct, expiresAt: Date.now() });
    assert.equal(await getAccessToken(acct), 'at2');
    assert.equal(store.loadAccount('UCtest_123').accessToken, 'at2');
    assert.equal(store.loadAccount('UCtest_123').refreshToken, 'rt1');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('invalid_grant on refresh removes the account', async () => {
  const realFetch = globalThis.fetch;
  store.saveAccount({ id: 'UCgone', title: 'Gone', refreshToken: 'dead', accessToken: 'x', expiresAt: 0 });
  globalThis.fetch = async () => Response.json({ error: 'invalid_grant' }, { status: 400 });
  try {
    await assert.rejects(getAccessToken({ id: 'UCgone' }), /revoked or expired/);
    assert.equal(store.loadAccount('UCgone'), null);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('account ids are sanitised', () => {
  assert.throws(() => store.loadAccount('../etc/passwd'), /Invalid account id/);
});

test('updateVideo merges onto current snippet/status and keeps publishAt only when private', async () => {
  const { YouTube } = await import('../src/youtube.js');
  const realFetch = globalThis.fetch;
  store.saveAccount({ id: 'UCvid', title: 'V', refreshToken: 'r', accessToken: 'tok', expiresAt: Date.now() + 3600e3 });
  let sent;
  globalThis.fetch = async (url, init) => {
    const u = new URL(url);
    if (init.method === 'GET') {
      return Response.json({ items: [{ id: 'v1', snippet: { title: 'Old', description: 'd', categoryId: '20', tags: ['a'] }, status: { privacyStatus: 'private', embeddable: true, license: 'youtube', publicStatsViewable: true, madeForKids: false } }] });
    }
    sent = JSON.parse(init.body);
    sent.part = u.searchParams.get('part');
    return Response.json({ id: 'v1', ...sent });
  };
  try {
    const yt = new YouTube({ id: 'UCvid' });
    await yt.updateVideo('v1', { snippet: { title: 'New' }, status: { publishAt: '2099-01-01T00:00:00.000Z' } });
    assert.equal(sent.part, 'snippet,status');
    assert.deepEqual(sent.snippet, { title: 'New', description: 'd', tags: ['a'], categoryId: '20' });
    assert.equal(sent.status.publishAt, '2099-01-01T00:00:00.000Z');
    assert.equal(sent.status.selfDeclaredMadeForKids, false);
    await yt.updateVideo('v1', { status: { privacyStatus: 'public' } });
    assert.equal(sent.part, 'status');
    assert.equal('publishAt' in sent.status, false);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('client JSON override: env file beats config.json, env id beats file', async () => {
  const { oauthClient } = await import('../src/config.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ytmcp-client-'));
  const f = path.join(dir, 'client_secret.json');
  fs.writeFileSync(f, JSON.stringify({ installed: { client_id: 'file-id', client_secret: 'file-secret' } }));
  const saved = { id: process.env.YT_MCP_CLIENT_ID, file: process.env.YT_MCP_CLIENT_FILE };
  try {
    delete process.env.YT_MCP_CLIENT_ID;
    process.env.YT_MCP_CLIENT_FILE = f;
    assert.deepEqual(oauthClient(), { clientId: 'file-id', clientSecret: 'file-secret' });
    process.env.YT_MCP_CLIENT_ID = 'env-id';
    assert.equal(oauthClient().clientId, 'env-id');
    delete process.env.YT_MCP_CLIENT_ID;
    delete process.env.YT_MCP_CLIENT_FILE;
    fs.writeFileSync(path.join(process.env.YT_MCP_HOME, 'config.json'), JSON.stringify({ clientFile: f }));
    assert.equal(oauthClient().clientId, 'file-id');
  } finally {
    fs.rmSync(path.join(process.env.YT_MCP_HOME, 'config.json'), { force: true });
    if (saved.id) process.env.YT_MCP_CLIENT_ID = saved.id;
    if (saved.file) process.env.YT_MCP_CLIENT_FILE = saved.file; else delete process.env.YT_MCP_CLIENT_FILE;
  }
});
