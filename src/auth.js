import crypto from 'node:crypto';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { oauthClient, SCOPES } from './config.js';
import { saveAccount, loadAccount, removeAccount } from './store.js';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const CHANNELS_URL = 'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true';

const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export function createPkce() {
  const verifier = b64url(crypto.randomBytes(48));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

export function buildAuthUrl({ clientId, redirectUri, challenge, state }) {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPES.join(' '),
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
    access_type: 'offline',
    prompt: 'consent select_account',
  });
  return `${AUTH_URL}?${params}`;
}

async function tokenRequest(body) {
  const { clientId, clientSecret } = oauthClient();
  const form = new URLSearchParams({ client_id: clientId, ...body });
  if (clientSecret) form.set('client_secret', clientSecret);
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(`Google token endpoint: ${json.error || res.status}${json.error_description ? ` (${json.error_description})` : ''}`);
    err.code = json.error;
    throw err;
  }
  return json;
}

export function openInBrowser(url) {
  const [cmd, args] =
    process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  try {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
    child.on('error', () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
}

const page = (title, msg) =>
  `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font-family:system-ui;max-width:32rem;margin:4rem auto;line-height:1.5"><h2>${title}</h2><p>${msg}</p></body>`;

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Starts the loopback flow. Resolves `ready` with the consent URL once the local
// server is listening; `done` resolves with the saved account after consent.
export function startLogin({ open = true, timeoutMs = 5 * 60 * 1000 } = {}) {
  const { clientId } = oauthClient();
  const { verifier, challenge } = createPkce();
  const state = b64url(crypto.randomBytes(16));
  let resolveReady, rejectReady;
  const ready = new Promise((res, rej) => ((resolveReady = res), (rejectReady = rej)));

  const done = new Promise((resolve, reject) => {
    let redirectUri;
    let finished = false;
    const finish = (err, value) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      server.close();
      err ? reject(err) : resolve(value);
    };

    const server = http.createServer(async (req, res) => {
      const url = new URL(req.url, redirectUri);
      if (url.pathname !== '/') {
        res.writeHead(404).end();
        return;
      }
      const error = url.searchParams.get('error');
      const code = url.searchParams.get('code');
      if (url.searchParams.get('state') !== state) {
        res.writeHead(400, { 'content-type': 'text/html' }).end(page('Sign-in failed', 'State mismatch. Start the connection again.'));
        return;
      }
      if (error || !code) {
        res.writeHead(400, { 'content-type': 'text/html' }).end(page('Sign-in cancelled', escapeHtml(error || 'No code returned.')));
        finish(new Error(`Google sign-in failed: ${error || 'no code'}`));
        return;
      }
      try {
        const tokens = await tokenRequest({ code, code_verifier: verifier, grant_type: 'authorization_code', redirect_uri: redirectUri });
        const account = await accountFromTokens(tokens);
        res.writeHead(200, { 'content-type': 'text/html' }).end(page('YouTube connected', `Connected <b>${escapeHtml(account.title)}</b>. You can close this tab and go back to Claude.`));
        finish(null, account);
      } catch (err) {
        res.writeHead(500, { 'content-type': 'text/html' }).end(page('Sign-in failed', escapeHtml(err.message)));
        finish(err);
      }
    });

    const timer = setTimeout(() => finish(new Error('Timed out waiting for Google sign-in.')), timeoutMs);
    timer.unref();

    server.on('error', (err) => {
      rejectReady(err);
      finish(err);
    });
    server.listen(0, '127.0.0.1', () => {
      redirectUri = `http://127.0.0.1:${server.address().port}`;
      const authUrl = buildAuthUrl({ clientId, redirectUri, challenge, state });
      const opened = open ? openInBrowser(authUrl) : false;
      resolveReady({ url: authUrl, opened });
    });
  });
  done.catch(() => {});
  return { ready, done };
}

async function accountFromTokens(tokens) {
  if (!tokens.refresh_token) throw new Error('Google did not return a refresh token. Remove the app at myaccount.google.com/permissions and connect again.');
  const res = await fetch(CHANNELS_URL, { headers: { authorization: `Bearer ${tokens.access_token}` } });
  const json = await res.json();
  if (!res.ok) throw new Error(`Could not read your channel: ${json.error?.message || res.status}`);
  const ch = json.items?.[0];
  if (!ch) throw new Error('This Google account has no YouTube channel. Create one in YouTube Studio first.');
  const account = {
    id: ch.id,
    title: ch.snippet.title,
    handle: ch.snippet.customUrl || null,
    scope: tokens.scope,
    refreshToken: tokens.refresh_token,
    accessToken: tokens.access_token,
    expiresAt: Date.now() + (tokens.expires_in ?? 3600) * 1000,
    connectedAt: new Date().toISOString(),
  };
  saveAccount(account);
  return account;
}

const inflight = new Map();

// Returns a valid access token, refreshing it (and persisting it) when it is
// within a minute of expiry. Concurrent callers share one refresh.
export async function getAccessToken(account) {
  const current = loadAccount(account.id) || account;
  if (current.accessToken && current.expiresAt - Date.now() > 60_000) return current.accessToken;
  if (inflight.has(current.id)) return inflight.get(current.id);
  const p = (async () => {
    try {
      const t = await tokenRequest({ refresh_token: current.refreshToken, grant_type: 'refresh_token' });
      const next = { ...current, accessToken: t.access_token, expiresAt: Date.now() + (t.expires_in ?? 3600) * 1000 };
      if (t.refresh_token) next.refreshToken = t.refresh_token;
      saveAccount(next);
      return next.accessToken;
    } catch (err) {
      if (err.code === 'invalid_grant') {
        removeAccount(current.id);
        throw new Error(`Access to "${current.title}" was revoked or expired. Connect it again with youtube_connect_account.`);
      }
      throw err;
    } finally {
      inflight.delete(current.id);
    }
  })();
  inflight.set(current.id, p);
  return p;
}

export async function disconnect(account) {
  try {
    await fetch(REVOKE_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: account.refreshToken }),
    });
  } catch {
    // Revocation is best effort; the local token is deleted regardless.
  }
  removeAccount(account.id);
}
