import { z } from 'zod';
import { startLogin, disconnect } from './auth.js';
import { listAccounts, resolveAccount, getDefaultId, setDefaultId } from './store.js';
import { YouTube, parseFutureTime } from './youtube.js';

const ok = (data) => ({ content: [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }] });
const fail = (err) => ({ isError: true, content: [{ type: 'text', text: err.message || String(err) }] });
const wrap = (fn) => async (args) => {
  try {
    return ok(await fn(args ?? {}));
  } catch (err) {
    return fail(err);
  }
};

const account = z.string().optional().describe('Channel to act on: channel id, title or @handle. Defaults to the default connected channel.');
const when = (what) =>
  z.string().describe(`${what}, ISO 8601 with a timezone offset, e.g. 2027-01-05T18:30:00+05:30. Convert the user's local time; never omit the offset.`);
const privacy = z.enum(['private', 'unlisted', 'public']);

const videoSummary = (v) => ({
  id: v.id,
  title: v.snippet?.title,
  privacy: v.status?.privacyStatus,
  uploadStatus: v.status?.uploadStatus,
  publishAt: v.status?.publishAt || null,
  publishedAt: v.snippet?.publishedAt,
  isLive: v.snippet?.liveBroadcastContent !== 'none' ? v.snippet?.liveBroadcastContent : undefined,
  url: `https://youtu.be/${v.id}`,
  studio: `https://studio.youtube.com/video/${v.id}/edit`,
});

const broadcastSummary = (b) => ({
  id: b.id,
  title: b.snippet?.title,
  scheduledStartTime: b.snippet?.scheduledStartTime,
  scheduledEndTime: b.snippet?.scheduledEndTime,
  lifeCycleStatus: b.status?.lifeCycleStatus,
  privacy: b.status?.privacyStatus,
  boundStreamId: b.contentDetails?.boundStreamId || null,
  enableAutoStart: b.contentDetails?.enableAutoStart,
  enableAutoStop: b.contentDetails?.enableAutoStop,
  url: `https://youtu.be/${b.id}`,
  studio: `https://studio.youtube.com/video/${b.id}/livestreaming`,
});

const streamSummary = (s, withKey) => ({
  id: s.id,
  title: s.snippet?.title,
  status: s.status?.streamStatus,
  health: s.status?.healthStatus?.status,
  ingestUrl: s.cdn?.ingestionInfo?.ingestionAddress,
  ...(withKey ? { streamKey: s.cdn?.ingestionInfo?.streamName } : {}),
});

let pendingLogin = null;

export function registerTools(server) {
  // ---------- Accounts ----------

  server.registerTool(
    'youtube_connect_account',
    {
      title: 'Connect a YouTube channel',
      description:
        'Start Google sign-in to connect a YouTube channel. Opens the browser on this computer and returns the sign-in link. ' +
        'Waits briefly for the user to finish; if they have not, tell them to finish in the browser and then call youtube_list_accounts.',
      inputSchema: { waitSeconds: z.number().int().min(0).max(120).default(45).describe('How long to wait for sign-in before returning the link.') },
      annotations: { openWorldHint: true },
    },
    wrap(async ({ waitSeconds = 45 }) => {
      if (!pendingLogin) {
        pendingLogin = startLogin({ open: true });
        pendingLogin.done.finally(() => (pendingLogin = null)).catch(() => {});
      }
      const { url, opened } = await pendingLogin.ready;
      const timeout = new Promise((r) => setTimeout(() => r(null), waitSeconds * 1000).unref());
      const acct = await Promise.race([pendingLogin.done.catch((e) => ({ error: e.message })), timeout]);
      if (acct?.error) throw new Error(acct.error);
      if (acct) return { connected: true, channel: { id: acct.id, title: acct.title, handle: acct.handle }, default: getDefaultId() === acct.id };
      return {
        connected: false,
        browserOpened: opened,
        signInUrl: url,
        next: 'Finish signing in with Google in the browser (pick the channel you want), then call youtube_list_accounts. The link works for 5 minutes on this computer only.',
      };
    })
  );

  server.registerTool(
    'youtube_list_accounts',
    { title: 'List connected channels', description: 'List YouTube channels connected on this computer.', inputSchema: {}, annotations: { readOnlyHint: true } },
    wrap(async () => {
      const def = getDefaultId();
      return listAccounts().map((a) => ({ id: a.id, title: a.title, handle: a.handle, default: a.id === def, connectedAt: a.connectedAt }));
    })
  );

  server.registerTool(
    'youtube_set_default_account',
    { title: 'Set default channel', description: 'Choose which connected channel tools use when no account is given.', inputSchema: { account: z.string() } },
    wrap(async ({ account: ref }) => {
      const a = resolveAccount(ref);
      setDefaultId(a.id);
      return `Default channel is now ${a.title} (${a.id}).`;
    })
  );

  server.registerTool(
    'youtube_disconnect_account',
    {
      title: 'Disconnect a channel',
      description: 'Revoke access and delete the stored token for a connected channel on this computer.',
      inputSchema: { account: z.string() },
      annotations: { destructiveHint: true },
    },
    wrap(async ({ account: ref }) => {
      const a = resolveAccount(ref);
      await disconnect(a);
      return `Disconnected ${a.title} (${a.id}) and deleted its token.`;
    })
  );

  // ---------- Videos ----------

  server.registerTool(
    'youtube_list_videos',
    {
      title: 'List uploads',
      description: 'List recent uploads on the channel with privacy and scheduled publish time. Set scheduledOnly to see only videos waiting to go public.',
      inputSchema: {
        account,
        maxResults: z.number().int().min(1).max(50).default(25),
        pageToken: z.string().optional(),
        scheduledOnly: z.boolean().default(false),
      },
      annotations: { readOnlyHint: true },
    },
    wrap(async ({ account: ref, maxResults, pageToken, scheduledOnly }) => {
      const yt = new YouTube(resolveAccount(ref));
      const { videos, nextPageToken } = await yt.listVideos({ maxResults, pageToken });
      let list = videos.map(videoSummary);
      if (scheduledOnly) list = list.filter((v) => v.publishAt);
      return { videos: list, nextPageToken };
    })
  );

  server.registerTool(
    'youtube_upload_video',
    {
      title: 'Upload (and optionally schedule) a video',
      description:
        'Upload a local video file. Give publishAt to schedule it: it is uploaded as private and YouTube makes it public at that time. ' +
        'Quota-heavy; only call when the user asked to upload.',
      inputSchema: {
        account,
        filePath: z.string().describe('Absolute path to the video file on this computer.'),
        title: z.string().max(100),
        description: z.string().max(5000).default(''),
        tags: z.array(z.string()).optional(),
        categoryId: z.string().default('22').describe('YouTube category id. 22 = People & Blogs, 20 = Gaming, 27 = Education, 28 = Science & Tech.'),
        privacy: privacy.default('private').describe('Ignored when publishAt is set (scheduled videos must start private).'),
        publishAt: when('When the video goes public').optional(),
        madeForKids: z.boolean().default(false),
        thumbnailPath: z.string().optional().describe('Optional .jpg/.png (max 2 MB). Needs a verified channel.'),
        notifySubscribers: z.boolean().default(true),
      },
      annotations: { openWorldHint: true },
    },
    wrap(async (a) => {
      const yt = new YouTube(resolveAccount(a.account));
      const status = { privacyStatus: a.privacy, selfDeclaredMadeForKids: a.madeForKids };
      if (a.publishAt) {
        status.privacyStatus = 'private';
        status.publishAt = parseFutureTime(a.publishAt, 'publishAt');
      }
      const video = await yt.uploadVideo({
        filePath: a.filePath,
        snippet: { title: a.title, description: a.description, tags: a.tags, categoryId: a.categoryId },
        status,
        notifySubscribers: a.notifySubscribers,
      });
      const result = { video: videoSummary(video) };
      if (a.thumbnailPath) {
        try {
          await yt.setThumbnail(video.id, a.thumbnailPath);
          result.thumbnail = 'set';
        } catch (err) {
          result.thumbnail = `not set: ${err.message}`;
        }
      }
      return result;
    })
  );

  server.registerTool(
    'youtube_schedule_video',
    {
      title: 'Schedule an existing video',
      description:
        'Schedule an already uploaded, never-published video to go public at a set time (sets it private with publishAt). Pass publishAt null to cancel the schedule and keep it private.',
      inputSchema: { account, videoId: z.string(), publishAt: when('When the video goes public').nullable() },
    },
    wrap(async ({ account: ref, videoId, publishAt }) => {
      const yt = new YouTube(resolveAccount(ref));
      const status = publishAt ? { privacyStatus: 'private', publishAt: parseFutureTime(publishAt, 'publishAt') } : { privacyStatus: 'private', publishAt: null };
      const v = await yt.updateVideo(videoId, { status });
      return videoSummary(v);
    })
  );

  server.registerTool(
    'youtube_update_video',
    {
      title: 'Edit video details',
      description: 'Change title, description, tags, category, privacy or made-for-kids on an existing video. Only the fields given change.',
      inputSchema: {
        account,
        videoId: z.string(),
        title: z.string().max(100).optional(),
        description: z.string().max(5000).optional(),
        tags: z.array(z.string()).optional(),
        categoryId: z.string().optional(),
        privacy: privacy.optional(),
        madeForKids: z.boolean().optional(),
      },
    },
    wrap(async (a) => {
      const yt = new YouTube(resolveAccount(a.account));
      const snippet = Object.fromEntries(Object.entries({ title: a.title, description: a.description, tags: a.tags, categoryId: a.categoryId }).filter(([, v]) => v !== undefined));
      const status = Object.fromEntries(Object.entries({ privacyStatus: a.privacy, selfDeclaredMadeForKids: a.madeForKids }).filter(([, v]) => v !== undefined));
      return videoSummary(await yt.updateVideo(a.videoId, { snippet, status }));
    })
  );

  server.registerTool(
    'youtube_set_thumbnail',
    {
      title: 'Set a custom thumbnail',
      description: 'Upload a custom thumbnail (.jpg/.png, max 2 MB) for a video or live broadcast. The channel must be verified for custom thumbnails.',
      inputSchema: { account, videoId: z.string(), imagePath: z.string() },
    },
    wrap(async ({ account: ref, videoId, imagePath }) => {
      const yt = new YouTube(resolveAccount(ref));
      await yt.setThumbnail(videoId, imagePath);
      return `Thumbnail set for ${videoId}.`;
    })
  );

  // ---------- Live ----------

  server.registerTool(
    'youtube_schedule_live',
    {
      title: 'Schedule a live stream',
      description:
        'Create a scheduled live broadcast (shows as Upcoming on the channel). By default also creates a reusable RTMP stream and binds it, returning the ingest URL for OBS. ' +
        'The channel must have live streaming enabled (YouTube requires a one-time 24h activation).',
      inputSchema: {
        account,
        title: z.string().max(100),
        description: z.string().max(5000).default(''),
        scheduledStartTime: when('Planned start'),
        scheduledEndTime: when('Planned end').optional(),
        privacy: privacy.default('public'),
        madeForKids: z.boolean().default(false),
        enableAutoStart: z.boolean().default(false).describe('Go live automatically when the encoder starts sending.'),
        enableAutoStop: z.boolean().default(false).describe('End the broadcast when the encoder stops.'),
        enableDvr: z.boolean().default(true),
        streamId: z.string().optional().describe('Bind to this existing stream (see youtube_list_live_streams) instead of creating one.'),
        createStream: z.boolean().default(true),
        thumbnailPath: z.string().optional(),
      },
      annotations: { openWorldHint: true },
    },
    wrap(async (a) => {
      const yt = new YouTube(resolveAccount(a.account));
      const start = parseFutureTime(a.scheduledStartTime, 'scheduledStartTime');
      const end = a.scheduledEndTime ? parseFutureTime(a.scheduledEndTime, 'scheduledEndTime') : undefined;
      if (end && Date.parse(end) <= Date.parse(start)) throw new Error('scheduledEndTime must be after scheduledStartTime.');

      const broadcast = await yt.insertBroadcast({
        snippet: { title: a.title, description: a.description, scheduledStartTime: start, scheduledEndTime: end },
        status: { privacyStatus: a.privacy, selfDeclaredMadeForKids: a.madeForKids },
        contentDetails: { enableAutoStart: a.enableAutoStart, enableAutoStop: a.enableAutoStop, enableDvr: a.enableDvr, monitorStream: { enableMonitorStream: true } },
      });
      const result = { broadcast: broadcastSummary(broadcast) };

      let streamId = a.streamId;
      if (!streamId && a.createStream) {
        const stream = await yt.insertStream(`${a.title} stream`);
        streamId = stream.id;
        result.stream = { ...streamSummary(stream, false), note: 'Call youtube_list_live_streams with includeStreamKey to reveal the stream key for your encoder.' };
      }
      if (streamId) {
        const bound = await yt.bind(broadcast.id, streamId);
        result.broadcast.boundStreamId = bound.contentDetails?.boundStreamId || streamId;
      }
      if (a.thumbnailPath) {
        try {
          await yt.setThumbnail(broadcast.id, a.thumbnailPath);
          result.thumbnail = 'set';
        } catch (err) {
          result.thumbnail = `not set: ${err.message}`;
        }
      }
      return result;
    })
  );

  server.registerTool(
    'youtube_list_live_broadcasts',
    {
      title: 'List live broadcasts',
      description: 'List live broadcasts by status: upcoming (scheduled), active (live now), completed, or all.',
      inputSchema: {
        account,
        status: z.enum(['upcoming', 'active', 'completed', 'all']).default('upcoming'),
        maxResults: z.number().int().min(1).max(50).default(25),
        pageToken: z.string().optional(),
      },
      annotations: { readOnlyHint: true },
    },
    wrap(async ({ account: ref, status, maxResults, pageToken }) => {
      const yt = new YouTube(resolveAccount(ref));
      const r = await yt.listBroadcasts({ broadcastStatus: status, maxResults, pageToken });
      return { broadcasts: r.items.map(broadcastSummary), nextPageToken: r.nextPageToken };
    })
  );

  server.registerTool(
    'youtube_update_live_broadcast',
    {
      title: 'Reschedule or edit a live broadcast',
      description: 'Change the title, description, times, privacy or auto start/stop of a scheduled live broadcast. Only the fields given change.',
      inputSchema: {
        account,
        broadcastId: z.string(),
        title: z.string().max(100).optional(),
        description: z.string().max(5000).optional(),
        scheduledStartTime: when('New planned start').optional(),
        scheduledEndTime: when('New planned end').optional(),
        privacy: privacy.optional(),
        enableAutoStart: z.boolean().optional(),
        enableAutoStop: z.boolean().optional(),
      },
    },
    wrap(async (a) => {
      const yt = new YouTube(resolveAccount(a.account));
      const pick = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
      const snippet = pick({
        title: a.title,
        description: a.description,
        scheduledStartTime: a.scheduledStartTime && parseFutureTime(a.scheduledStartTime, 'scheduledStartTime'),
        scheduledEndTime: a.scheduledEndTime && parseFutureTime(a.scheduledEndTime, 'scheduledEndTime'),
      });
      const b = await yt.updateBroadcast(a.broadcastId, {
        snippet,
        status: pick({ privacyStatus: a.privacy }),
        contentDetails: pick({ enableAutoStart: a.enableAutoStart, enableAutoStop: a.enableAutoStop }),
      });
      return broadcastSummary(b);
    })
  );

  server.registerTool(
    'youtube_delete_live_broadcast',
    {
      title: 'Delete a live broadcast',
      description: 'Permanently delete a scheduled or completed live broadcast. Confirm with the user first.',
      inputSchema: { account, broadcastId: z.string() },
      annotations: { destructiveHint: true },
    },
    wrap(async ({ account: ref, broadcastId }) => {
      const yt = new YouTube(resolveAccount(ref));
      await yt.deleteBroadcast(broadcastId);
      return `Deleted live broadcast ${broadcastId}.`;
    })
  );

  server.registerTool(
    'youtube_list_live_streams',
    {
      title: 'List live streams (encoder settings)',
      description: 'List the channel\'s RTMP streams with ingest URL. Set includeStreamKey only when the user asks for the key: anyone with it can stream to the channel.',
      inputSchema: { account, includeStreamKey: z.boolean().default(false), maxResults: z.number().int().min(1).max(50).default(25) },
      annotations: { readOnlyHint: true },
    },
    wrap(async ({ account: ref, includeStreamKey, maxResults }) => {
      const yt = new YouTube(resolveAccount(ref));
      const r = await yt.listStreams({ maxResults });
      return r.items.map((s) => streamSummary(s, includeStreamKey));
    })
  );
}
