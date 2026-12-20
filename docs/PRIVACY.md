# Privacy Policy: YouTube Scheduler MCP

_Last updated: [DATE]_

YouTube Scheduler MCP ("the app") is open-source software that runs on your own computer and connects an AI assistant to your YouTube channel through the YouTube API Services.

## What the app accesses

When you connect a channel, you grant the app the Google OAuth scope `https://www.googleapis.com/auth/youtube`. The app uses it only to do what you ask: list your videos and live broadcasts, upload videos, set publish times, edit video details and thumbnails, and create, update or delete scheduled live broadcasts and streams.

## Where your data goes

- Your OAuth tokens and channel id and name are stored only on your computer, in a file readable only by your user account.
- The app talks directly from your computer to Google's servers. The app's authors run no servers and receive none of your data, tokens or videos.
- Video files and thumbnails you choose are sent only to YouTube.
- Information returned by YouTube is passed to the AI assistant you run the app in, under that assistant's own privacy terms.

The app does not sell, share or use your data for advertising, and does not use it to train models.

## Retention and deletion

Tokens stay on your computer until you disconnect the channel (`logout` command or the disconnect tool), which revokes the token with Google and deletes the local file. Deleting the app's folder also removes all stored data.

## Revoking access

You can revoke the app's access at any time at [Google security settings](https://myaccount.google.com/permissions).

## Google and YouTube

By using the app you agree to the [YouTube Terms of Service](https://www.youtube.com/t/terms). Google's handling of your data is described in the [Google Privacy Policy](https://policies.google.com/privacy). The app's use of information received from Google APIs adheres to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements.

## Contact

[NAME], [EMAIL] · https://github.com/codehamster69/youtube-scheduler-mcp/issues
