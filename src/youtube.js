import fs from 'node:fs';
import path from 'node:path';
import { getAccessToken } from './auth.js';

const API = 'https://www.googleapis.com/youtube/v3';
const UPLOAD = 'https://www.googleapis.com/upload/youtube/v3';

const VIDEO_TYPES = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo', '.wmv': 'video/x-ms-wmv', '.flv': 'video/x-flv', '.3gp': 'video/3gpp', '.mpg': 'video/mpeg', '.mpeg': 'video/mpeg',
};
const IMAGE_TYPES = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png' };

// Accepts ISO 8601 with an explicit offset or Z, and requires it to be in the future.
export function parseFutureTime(value, field = 'time', minLeadMs = 60_000) {
  if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(value.trim())) {
    throw new Error(`${field} must include a timezone offset, e.g. 2027-01-05T18:30:00+05:30 or 2027-01-05T13:00:00Z. Got "${value}".`);
  }
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) throw new Error(`${field} is not a valid ISO 8601 date-time: "${value}".`);
  if (ms < Date.now() + minLeadMs) throw new Error(`${field} must be in the future (got ${new Date(ms).toISOString()}).`);
  return new Date(ms).toISOString();
}

export class YouTube {
  constructor(account) {
    this.account = account;
  }

  async request(method, url, { query, body, headers = {}, raw = false, ...rest } = {}) {
    const token = await getAccessToken(this.account);
    const u = new URL(url.startsWith('http') ? url : `${API}${url}`);
    for (const [k, v] of Object.entries(query || {})) if (v !== undefined && v !== null) u.searchParams.set(k, String(v));
    const init = { method, headers: { authorization: `Bearer ${token}`, ...headers }, ...rest };
    if (body !== undefined && !(body instanceof Buffer) && typeof body?.pipe !== 'function') {
      init.headers['content-type'] = 'application/json';
      init.body = JSON.stringify(body);
    } else if (body !== undefined) {
      init.body = body;
    }
    const res = await fetch(u, init);
    if (raw) return res;
    if (res.status === 204) return null;
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const reason = json.error?.errors?.[0]?.reason;
      throw new Error(`YouTube API ${res.status}${reason ? ` ${reason}` : ''}: ${json.error?.message || res.statusText}`);
    }
    return json;
  }

  // ---- Videos ----

  async uploadsPlaylistId() {
    const r = await this.request('GET', '/channels', { query: { part: 'contentDetails', mine: true } });
    return r.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
  }

  async listVideos({ maxResults = 25, pageToken } = {}) {
    const playlistId = await this.uploadsPlaylistId();
    if (!playlistId) return { videos: [] };
    const items = await this.request('GET', '/playlistItems', { query: { part: 'contentDetails', playlistId, maxResults, pageToken } });
    const ids = items.items.map((i) => i.contentDetails.videoId);
    const videos = ids.length ? await this.getVideos(ids) : [];
    return { videos, nextPageToken: items.nextPageToken };
  }

  async getVideos(ids) {
    const r = await this.request('GET', '/videos', { query: { part: 'snippet,status,liveStreamingDetails', id: ids.join(',') } });
    return r.items;
  }

  async getVideo(id) {
    const [v] = await this.getVideos([id]);
    if (!v) throw new Error(`Video ${id} not found on this channel.`);
    return v;
  }

  async uploadVideo({ filePath, snippet, status, notifySubscribers = true }) {
    const abs = path.resolve(filePath);
    const stat = fs.statSync(abs);
    if (!stat.isFile()) throw new Error(`${abs} is not a file.`);
    const type = VIDEO_TYPES[path.extname(abs).toLowerCase()] || 'application/octet-stream';

    const init = await this.request('POST', `${UPLOAD}/videos`, {
      query: { uploadType: 'resumable', part: 'snippet,status', notifySubscribers },
      headers: { 'x-upload-content-length': String(stat.size), 'x-upload-content-type': type },
      body: { snippet, status },
      raw: true,
    });
    if (!init.ok) {
      const j = await init.json().catch(() => ({}));
      throw new Error(`YouTube upload init ${init.status}: ${j.error?.message || init.statusText}`);
    }
    const location = init.headers.get('location');
    if (!location) throw new Error('YouTube did not return an upload session URL.');

    const token = await getAccessToken(this.account);
    const res = await fetch(location, {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}`, 'content-type': type, 'content-length': String(stat.size) },
      body: fs.createReadStream(abs),
      duplex: 'half',
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`YouTube upload ${res.status}: ${json.error?.message || res.statusText}`);
    return json;
  }

  async setThumbnail(videoId, imagePath) {
    const abs = path.resolve(imagePath);
    const type = IMAGE_TYPES[path.extname(abs).toLowerCase()];
    if (!type) throw new Error('Thumbnail must be a .jpg, .jpeg or .png file.');
    const data = fs.readFileSync(abs);
    if (data.length > 2 * 1024 * 1024) throw new Error('Thumbnail must be 2 MB or smaller.');
    return this.request('POST', `${UPLOAD}/thumbnails/set`, {
      query: { videoId, uploadType: 'media' },
      headers: { 'content-type': type },
      body: data,
    });
  }

  // videos.update replaces whole parts, so merge changes onto the current values.
  async updateVideo(id, { snippet = {}, status = {} }) {
    const v = await this.getVideo(id);
    const parts = [];
    const body = { id };
    if (Object.keys(snippet).length) {
      const s = v.snippet;
      body.snippet = {
        title: s.title,
        description: s.description,
        tags: s.tags,
        categoryId: s.categoryId,
        defaultLanguage: s.defaultLanguage,
        ...snippet,
      };
      parts.push('snippet');
    }
    if (Object.keys(status).length) {
      const s = v.status;
      body.status = {
        privacyStatus: s.privacyStatus,
        publishAt: s.publishAt,
        embeddable: s.embeddable,
        license: s.license,
        publicStatsViewable: s.publicStatsViewable,
        selfDeclaredMadeForKids: s.madeForKids,
        ...status,
      };
      if (body.status.privacyStatus !== 'private') delete body.status.publishAt;
      parts.push('status');
    }
    if (!parts.length) throw new Error('Nothing to update.');
    return this.request('PUT', '/videos', { query: { part: parts.join(',') }, body });
  }

  // ---- Live ----

  async listBroadcasts({ broadcastStatus = 'upcoming', maxResults = 25, pageToken } = {}) {
    return this.request('GET', '/liveBroadcasts', {
      query: { part: 'snippet,status,contentDetails', broadcastStatus, broadcastType: 'all', maxResults, pageToken },
    });
  }

  async insertBroadcast(body) {
    return this.request('POST', '/liveBroadcasts', { query: { part: 'snippet,status,contentDetails' }, body });
  }

  async getBroadcast(id) {
    const r = await this.request('GET', '/liveBroadcasts', { query: { part: 'snippet,status,contentDetails', id } });
    if (!r.items?.[0]) throw new Error(`Live broadcast ${id} not found on this channel.`);
    return r.items[0];
  }

  async updateBroadcast(id, { snippet = {}, status = {}, contentDetails = {} }) {
    const b = await this.getBroadcast(id);
    const body = {
      id,
      snippet: {
        title: b.snippet.title,
        description: b.snippet.description,
        scheduledStartTime: b.snippet.scheduledStartTime,
        scheduledEndTime: b.snippet.scheduledEndTime,
        ...snippet,
      },
      status: { privacyStatus: b.status.privacyStatus, selfDeclaredMadeForKids: b.status.selfDeclaredMadeForKids, ...status },
      contentDetails: {
        monitorStream: b.contentDetails.monitorStream,
        enableAutoStart: b.contentDetails.enableAutoStart,
        enableAutoStop: b.contentDetails.enableAutoStop,
        enableDvr: b.contentDetails.enableDvr,
        enableEmbed: b.contentDetails.enableEmbed,
        recordFromStart: b.contentDetails.recordFromStart,
        enableClosedCaptions: b.contentDetails.enableClosedCaptions,
        ...contentDetails,
      },
    };
    return this.request('PUT', '/liveBroadcasts', { query: { part: 'snippet,status,contentDetails' }, body });
  }

  async deleteBroadcast(id) {
    return this.request('DELETE', '/liveBroadcasts', { query: { id } });
  }

  async insertStream(title) {
    return this.request('POST', '/liveStreams', {
      query: { part: 'snippet,cdn,contentDetails,status' },
      body: { snippet: { title }, cdn: { ingestionType: 'rtmp', resolution: 'variable', frameRate: 'variable' }, contentDetails: { isReusable: true } },
    });
  }

  async listStreams({ maxResults = 25, pageToken } = {}) {
    return this.request('GET', '/liveStreams', { query: { part: 'snippet,cdn,status', mine: true, maxResults, pageToken } });
  }

  async bind(broadcastId, streamId) {
    return this.request('POST', '/liveBroadcasts/bind', { query: { id: broadcastId, part: 'id,contentDetails', streamId } });
  }
}
