import { get } from 'node:https';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { setTimeout as pause } from 'node:timers/promises';

const reserved = new Set(['accounts', 'direct', 'explore', 'p', 'reel', 'reels', 'stories', 'tv']);

export function instagramReelsUrl(handle) {
  return typeof handle === 'string' && /^[\w.]{1,30}$/.test(handle) && /[a-z\d_]/i.test(handle) && !reserved.has(handle.toLowerCase())
    ? `https://www.instagram.com/${handle.toLowerCase()}/reels/` : null;
}

const count = (value) => Number.isSafeInteger(value) && value >= 0 ? value : null;

function* relayData(html, key) {
  for (const [, json] of html.matchAll(/<script\b[^>]*\btype=["']application\/json["'][^>]*>([^]*?)<\/script>/gi)) {
    if (!json.includes(JSON.stringify(key))) continue;
    const stack = [JSON.parse(json)];
    while (stack.length) {
      const value = stack.pop();
      if (value === null || typeof value !== 'object') continue;
      if (Object.hasOwn(value, key)) yield value[key];
      stack.push(...Object.values(value).reverse());
    }
  }
}

export function parseInstagramReels(html) {
  const reels = new Map();
  const users = [...relayData(html, 'xig_user_by_username')].filter(Boolean);
  let creator_handle = null;
  for (const user of users) {
    const edges = user?.polaris_clips_connection?.edges;
    if (!Array.isArray(edges)) continue;
    const owner = users.find((profile) => (profile === user || (user.pk != null && profile.pk === user.pk)) && instagramReelsUrl(profile.username));
    creator_handle ??= owner?.username ?? null;
    for (const { node } of edges.filter(Boolean)) {
      const id = node?.code;
      if (node?.product_type !== 'clips' || typeof id !== 'string' || !/^[\w-]+$/.test(id) || reels.has(id)) continue;
      const hidden = node.like_and_view_counts_disabled === true;
      const viewsHidden = node.user?.user_dict?.views_on_grid_status === 'HIDE_VIEWS_ON_GRID';
      reels.set(id, {
        id, url: `https://www.instagram.com/reel/${id}/`,
        view_count: hidden || viewsHidden ? null : count(node.play_count),
        like_count: hidden ? null : count(node.like_count), comment_count: count(node.comment_count),
        timestamp: count(node.taken_at), pinned: !!node.clips_tab_pinned_user_ids?.length,
      });
    }
  }
  return { reels: [...reels.values()], creator_handle };
}

const navigation = {
  'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml',
  'Accept-Language': 'en-US,en;q=0.9',
  'Sec-Fetch-Site': 'none', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document',
};

let lastRequest = 0;
async function publicResponse(url, headers) {
  await pause(Math.max(0, lastRequest + 2000 - Date.now()));
  lastRequest = Date.now();
  return new Promise((resolve, reject) => {
    const req = get(url, { headers }, (res) => {
      if (res.statusCode === 200) resolve(res);
      else {
        res.resume();
        reject(new Error(`Instagram public request returned HTTP ${res.statusCode}`));
      }
    });
    req.setTimeout(20000, () => req.destroy(new Error('Instagram public request timed out')));
    req.on('error', reject);
  });
}

async function publicPage(url) {
  const response = await publicResponse(url, navigation);
  let html = '';
  for await (const chunk of response.setEncoding('utf8')) {
    html += chunk;
    if (html.length > 8 * 1024 * 1024) throw new Error('Instagram public page exceeded 8 MB');
  }
  return html;
}

export async function instagramReels(list) {
  const listing = parseInstagramReels(await publicPage(list));
  if (!listing.reels.length) throw new Error('Instagram public Reels page exposed no reels');
  return listing;
}

function instagramCdn(url) {
  if (typeof url !== 'string' || !URL.canParse(url)) return false;
  const u = new URL(url);
  return u.protocol === 'https:' && !u.username && !u.password && !u.port && /\.(?:cdninstagram\.com|fbcdn\.net)$/.test(u.hostname);
}

export function parseInstagramReel(html, id) {
  const reel = [...relayData(html, 'xig_polaris_media')].find((p) => p?.code === id)?.if_not_gated_logged_out;
  const source = reel?.video_versions?.find((v) => instagramCdn(v?.url))?.url;
  if (!source || reel.product_type !== 'clips') throw new Error('Instagram public Reel page exposed no downloadable video');
  const timestamp = count(reel.taken_at);
  return { source, info: {
    id, extractor_key: 'Instagram', webpage_url: `https://www.instagram.com/reel/${id}/`,
    channel: reel.user?.username, uploader: reel.user?.full_name || reel.user?.username,
    upload_date: timestamp && timestamp <= 253402300799 ? new Date(timestamp * 1000).toISOString().slice(0, 10).replaceAll('-', '') : undefined,
    description: reel.caption?.text,
    view_count: reel.like_and_view_counts_disabled ? null : count(reel.view_count),
    like_count: reel.like_and_view_counts_disabled ? null : count(reel.like_count), comment_count: count(reel.comment_count),
  } };
}

export async function downloadInstagramReel(id, output) {
  const page = `https://www.instagram.com/reel/${id}/`;
  const { info, source } = parseInstagramReel(await publicPage(page), id);
  const stream = await publicResponse(source, { Referer: page });
  await pipeline(stream, createWriteStream(output, { flags: 'wx' }));
  return info;
}
