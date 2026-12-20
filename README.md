# youtube-scheduler-mcp

An open-source [MCP](https://modelcontextprotocol.io) server that lets Claude (or any MCP client) upload, schedule and manage your YouTube videos and live streams.

You connect your channel with a normal Google sign-in. You do **not** need to create a Google Cloud project, enable APIs or copy keys around: the server ships with a shared, verified OAuth client, and your tokens stay on your own computer.

## What it can do

| Tool | What it does |
|---|---|
| `youtube_connect_account` | Opens Google sign-in in your browser and connects a channel |
| `youtube_list_accounts` / `youtube_set_default_account` / `youtube_disconnect_account` | Manage connected channels (several channels are fine) |
| `youtube_list_videos` | Recent uploads with privacy and scheduled publish time (`scheduledOnly` filter) |
| `youtube_upload_video` | Upload a local file, optionally scheduled with `publishAt` and a thumbnail |
| `youtube_schedule_video` | Schedule (or unschedule) an already uploaded video |
| `youtube_update_video` | Edit title, description, tags, category, privacy, made-for-kids |
| `youtube_set_thumbnail` | Set a custom thumbnail |
| `youtube_schedule_live` | Create an upcoming live stream, with a ready-to-use RTMP stream bound to it |
| `youtube_list_live_broadcasts` | Upcoming, live, or completed broadcasts |
| `youtube_update_live_broadcast` | Reschedule or edit a live stream |
| `youtube_delete_live_broadcast` | Delete a broadcast |
| `youtube_list_live_streams` | Ingest URL for OBS, and the stream key when you ask for it |

Ask things like:

- "Connect my YouTube channel."
- "Upload ~/Movies/ep12.mp4 as 'Episode 12', schedule it for Friday 6 pm my time."
- "Schedule a live stream called 'Q&A' next Sunday 8–9 pm IST and give me the OBS settings."
- "What's scheduled on my channel this week?"

## Install

You need [Node.js](https://nodejs.org) 18.18 or newer.

### Claude Desktop

Open **Settings → Developer → Edit Config** and add:

```json
{
  "mcpServers": {
    "youtube": {
      "command": "npx",
      "args": ["-y", "github:codehamster69/youtube-scheduler-mcp"]
    }
  }
}
```

Restart Claude Desktop. (Once the package is on npm you can use `"args": ["-y", "youtube-scheduler-mcp"]` instead.)

### Claude Code

```bash
claude mcp add youtube -- npx -y github:codehamster69/youtube-scheduler-mcp
```

### From a clone

```bash
git clone https://github.com/codehamster69/youtube-scheduler-mcp.git
cd youtube-scheduler-mcp && npm install
```

Then point your client at `node /path/to/youtube-scheduler-mcp/src/index.js`.

## Connect your channel

Ask Claude to "connect my YouTube channel". Your browser opens Google's consent screen; pick the Google account and the channel (brand accounts work), click **Allow**, and you're done.

You can also do it from a terminal:

```bash
npx -y github:codehamster69/youtube-scheduler-mcp auth
```

Other commands: `accounts`, `default <channel>`, `logout <channel>`, `where`.

### Where your tokens live

Tokens never leave your computer except to talk to Google. They are stored one file per channel, readable only by your OS user (`0600`):

- macOS: `~/Library/Application Support/youtube-scheduler-mcp/`
- Windows: `%APPDATA%\youtube-scheduler-mcp\`
- Linux: `~/.config/youtube-scheduler-mcp/`

Set `YT_MCP_HOME` to use another folder. Access tokens refresh automatically. `logout` (or `youtube_disconnect_account`) revokes the token with Google and deletes the file. You can also revoke access any time at [myaccount.google.com/permissions](https://myaccount.google.com/permissions).

The sign-in uses the OAuth 2.0 installed-app flow with PKCE (S256), a random `state`, and a one-time loopback redirect on `127.0.0.1`, as Google recommends for desktop apps.

## Things to know

- **Times need a timezone.** Tools take ISO 8601 times with an offset (`2027-01-05T18:30:00+05:30`). Claude converts "6 pm my time" for you.
- **Scheduled videos start private.** YouTube only allows `publishAt` on private videos that were never public. At that time YouTube makes them public.
- **Live streaming must be enabled** on the channel once (YouTube Studio → Go live; it can take 24 hours the first time).
- **Custom thumbnails** need a verified channel (phone verification in YouTube Studio).
- **Shared quota.** Everyone using the built-in client shares one daily YouTube API quota. If you hit `quotaExceeded`, try again tomorrow or use your own client (below).

## Use your own Google OAuth client (optional)

If you want your own quota, or you're running a fork:

1. Create a Google Cloud project, enable **YouTube Data API v3**, and create an OAuth client of type **Desktop app**.
2. Give the server its ID (and secret, if your client needs one), either as environment variables:

   ```json
   "env": { "YT_MCP_CLIENT_ID": "1234-abc.apps.googleusercontent.com", "YT_MCP_CLIENT_SECRET": "GOCSPX-..." }
   ```

   or in `config.json` inside the token folder above:

   ```json
   { "clientId": "1234-abc.apps.googleusercontent.com", "clientSecret": "GOCSPX-..." }
   ```

   or point at the client JSON you downloaded from Google Cloud Console, with `"env": { "YT_MCP_CLIENT_FILE": "/path/to/client_secret.json" }` or `{ "clientFile": "/path/to/client_secret.json" }` in `config.json`.

Order of precedence: `YT_MCP_CLIENT_ID`/`YT_MCP_CLIENT_SECRET`, then `YT_MCP_CLIENT_FILE`, then `config.json`, then the built-in client.

---

## For maintainers: publishing the shared Google OAuth app

This is the one-time setup that lets everyone else skip it. Budget a few days to a few weeks for Google's reviews.

### 1. Project and API

1. In [Google Cloud Console](https://console.cloud.google.com), create a project (e.g. "YouTube Scheduler MCP").
2. **APIs & Services → Library → YouTube Data API v3 → Enable.**

### 2. Consent screen (Google Auth Platform)

1. **Branding:** app name, user support email, logo (120×120), developer contact email.
   - App home page: this repo, or a GitHub Pages site for it.
   - Privacy policy URL: publish [`docs/PRIVACY.md`](docs/PRIVACY.md) (e.g. with GitHub Pages) after filling in the contact details.
   - Terms of service URL: optional.
   - Authorized domains: the domain of those pages (e.g. `codehamster69.github.io`). Verify it in [Google Search Console](https://search.google.com/search-console) with the same Google account.
2. **Audience:** user type **External**, then **Publish app** (status "In production"). In "Testing" mode only listed test users can sign in and refresh tokens expire after 7 days.
3. **Data access:** add the one scope this server uses:
   - `https://www.googleapis.com/auth/youtube` ("Manage your YouTube account"). It covers uploads, metadata edits, scheduling and live broadcasts. Google treats it as a **sensitive** scope, so the app needs verification.

### 3. OAuth client

**Clients → Create client → Desktop app.** Desktop clients accept loopback redirects on any port, so no redirect URI needs registering.

Put the client ID in [`src/oauth-client.js`](src/oauth-client.js) (`DEFAULT_CLIENT_ID`) when you cut a release. A client ID is public by design.

About the client secret: Google issues one for Desktop clients but documents that installed apps cannot keep it confidential, and its token endpoint has been known to still ask for it even with PKCE. Try the flow with `DEFAULT_CLIENT_SECRET` left empty first. If Google answers `client_secret is missing`, you'll need to ship it in `DEFAULT_CLIENT_SECRET`; that's standard practice for open-source desktop apps (it does not let anyone access users' data without their consent), but it is your call. Never commit anyone's tokens.

### 4. Brand and scope verification

In **Verification Center**, submit for verification. Prepare:

- **Scope justification** (example): "The app is a local MCP server that lets the signed-in user upload videos to their own channel, set scheduled publish times, edit video metadata and create, reschedule and delete scheduled live broadcasts. These operations require the youtube scope; narrower scopes (youtube.upload, youtube.readonly) do not allow videos.update or liveBroadcasts.insert. Data is processed only on the user's device; nothing is sent to our servers."
- **Demo video** (unlisted YouTube link): show the consent screen with the app name and scope, the browser returning to "YouTube connected", then Claude scheduling a video and a live stream and the result in YouTube Studio.
- Verified domain, working privacy policy, and a logo that matches the app name.

Until verification passes, users see an "unverified app" warning and the app is capped at 100 users.

### 5. YouTube API Services audit (separate from OAuth verification)

Two YouTube-specific limits apply to every new API project:

- **Uploads from unverified projects are locked to private.** Videos uploaded through an API project created after 28 July 2020 stay private until the project passes the YouTube API Services compliance audit. Scheduled publishing won't work for users until this passes.
- **Quota:** the default is 10,000 units per day for the whole project, shared by all users. Rough costs: list calls 1 unit; `videos.update`, `thumbnails.set`, `liveBroadcasts.insert/update/bind/delete` and `liveStreams.insert` about 50 each; `videos.insert` is listed at 100 units in current docs (older docs said 1,600). Check the [quota calculator](https://developers.google.com/youtube/v3/determine_quota_cost).

Apply through the [YouTube API Services Audit and Quota Extension Form](https://support.google.com/youtube/contact/yt_api_form). Read the [quota and compliance audit guide](https://developers.google.com/youtube/v3/guides/quota_and_compliance_audits) and the YouTube API Services Terms and Developer Policies first; the privacy policy must link to the Google Privacy Policy and YouTube Terms of Service and explain how users revoke access (the template does).

### 6. Release

1. Set `DEFAULT_CLIENT_ID` (and the secret, if needed) in `src/oauth-client.js`, bump the version, commit.
2. `npm test`, then `npm publish` if you want `npx youtube-scheduler-mcp` to work without `github:`.

## Development

```bash
npm install
npm test          # unit tests + a stdio smoke test, no Google account needed
YT_MCP_CLIENT_ID=... npm run auth
```

Code layout: `src/auth.js` (PKCE loopback flow, refresh, revoke), `src/store.js` (local token files), `src/youtube.js` (Data API calls), `src/tools.js` (MCP tools), `src/index.js` (CLI and stdio server).

## License

MIT
