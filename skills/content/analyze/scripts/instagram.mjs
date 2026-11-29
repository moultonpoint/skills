import { get } from 'node:https';
import { setTimeout as pause } from 'node:timers/promises';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';

const reserved = new Set(['accounts', 'direct', 'explore', 'p', 'reel', 'reels', 'stories', 'tv']);

export function instagramReelsUrl(handle) {
  return typeof handle === 'string' && /^[\w.]{1,30}$/.test(handle) && /[a-z\d_]/i.test(handle) && !reserved.has(handle.toLowerCase())
    ? `https://www.instagram.com/${handle.toLowerCase()}/reels/` : null;
}

const whole = (value) => Number.isSafeInteger(value) && value >= 0 && value <= 100e9 ? value : null;
const timestamp = (value) => Number.isSafeInteger(value) && value > 0 && value <= 4102444799 ? value : null;
export const utcDate = (value) => value == null ? null : new Date(value * 1000).toISOString().slice(0, 10);

function publicCount(value) {
  if (typeof value === 'string') {
    const text = value.trim();
    if (/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text)) return { value: whole(Number(text.replaceAll(',', ''))) };
    const scaled = /^(\d+(?:[.,]\d{1,2})?)\s*([KMB])$/i.exec(text);
    if (scaled) {
      const factor = { k: 1e3, m: 1e6, b: 1e9 }[scaled[2].toLowerCase()];
      return { value: whole(Math.round(Number(scaled[1].replace(',', '.')) * factor)), approximate: true };
    }
  }
  return { value: whole(value) };
}

function observedCounts(node, source, fields, hideViewsOnGrid = false) {
  const hidden = node.like_and_view_counts_disabled === true;
  const candidates = hidden || hideViewsOnGrid ? [] : fields.map((field) => ({ field, ...publicCount(node[field]) }));
  const view = candidates.find((count) => count.value != null && !count.approximate)
    ?? candidates.find((count) => count.value != null);
  const counts = { view_count: view, like_count: publicCount(hidden ? null : node.like_count), comment_count: publicCount(node.comment_count) };
  const approximate = Object.keys(counts).filter((field) => counts[field]?.value != null && counts[field].approximate);
  return { view_count: view?.value ?? null, like_count: counts.like_count.value, comment_count: counts.comment_count.value,
    view_metric: view ? (view.field === 'play_count' ? 'plays' : 'views') : null,
    views_source: view ? source + ' ' + view.field : null,
    ...(approximate.length ? { approximate_counts: approximate } : {}),
    ...(hidden ? { hidden_counts: true } : {}),
  };
}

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

export function parseInstagramReels(html, requested) {
  const users = [...relayData(html, 'xig_user_by_username')].filter(Boolean);
  const grids = users.filter((user) => Array.isArray(user.polaris_clips_connection?.edges));
  const selected = [];
  for (const grid of grids) {
    const owners = users.filter((user) => (user === grid || (grid.pk != null && String(user.pk) === String(grid.pk))) && instagramReelsUrl(user.username));
    const names = new Set(owners.map((user) => user.username.toLowerCase()));
    if (requested && !names.has(requested.toLowerCase())) continue;
    if (names.size > 1) throw new Error('Instagram public Reels grid has ambiguous ownership');
    selected.push({ grid, owner: owners[0]?.username ?? null });
  }
  const accounts = new Set(selected.map(({ grid, owner }) => String(grid.pk ?? owner)));
  if (accounts.size > 1) throw new Error('Instagram public Reels grid has ambiguous ownership');
  if (!selected.length) return { reels: [], creator_handle: null };

  const reels = new Map();
  for (const { grid } of selected) {
    for (const { node } of grid.polaris_clips_connection.edges.filter(Boolean)) {
      const id = node?.code;
      if (node?.product_type !== 'clips' || typeof id !== 'string' || !/^[\w-]+$/.test(id) || reels.has(id)) continue;
      const viewsHidden = node.user?.user_dict?.views_on_grid_status === 'HIDE_VIEWS_ON_GRID';
      reels.set(id, {
        id, url: `https://www.instagram.com/reel/${id}/`,
        ...observedCounts(node, 'Instagram public Reels grid', ['play_count', 'view_count'], viewsHidden),
        timestamp: timestamp(node.taken_at), pinned: Array.isArray(node.clips_tab_pinned_user_ids) && grid.pk != null
          ? node.clips_tab_pinned_user_ids.some((id) => String(id) === String(grid.pk)) : null,
      });
    }
  }
  const all = [...reels.values()], unpinned = all.filter((p) => p.pinned !== true);
  const datesKnown = unpinned.length > 0 && unpinned.every((p) => p.timestamp != null);
  if (datesKnown) unpinned.sort((a, b) => b.timestamp - a.timestamp);
  return { reels: [...unpinned, ...all.filter((p) => p.pinned === true)], creator_handle: selected[0].owner,
    order: datesKnown ? 'upload date (known pins last)' : 'grid order (some dates unavailable; known pins last)' };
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
    // Node HTTPS has no cookie jar. Only this file's fixed navigation and Referer headers are used.
    const req = get(url, { headers }, (res) => {
      if (res.statusCode === 200) resolve(res);
      else {
        res.resume();
        reject(Object.assign(new Error(`Instagram public request returned HTTP ${res.statusCode}`), { status: res.statusCode }));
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
  const requested = new URL(list).pathname.split('/')[1];
  const listing = parseInstagramReels(await publicPage(list), requested);
  if (!listing.creator_handle) throw new Error('Instagram public Reels grid is unavailable for the requested profile');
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
  const date = utcDate(timestamp(reel.taken_at));
  const counts = observedCounts(reel, 'Instagram public Reel', ['view_count', 'play_count']);
  const alternate = observedCounts(reel, 'Instagram public Reel', [counts.view_metric === 'plays' ? 'view_count' : 'play_count']);
  const profile = instagramReelsUrl(reel.user?.username);
  return { source, info: {
    id, extractor_key: 'Instagram', webpage_url: `https://www.instagram.com/reel/${id}/`,
    channel: reel.user?.username, uploader: reel.user?.full_name || reel.user?.username,
    uploader_url: profile?.replace(/reels\/$/, ''),
    upload_date: date, description: reel.caption?.text,
    ...counts, alternate,
  } };
}

export async function downloadInstagramReel(id, output) {
  const page = `https://www.instagram.com/reel/${id}/`;
  const { info, source } = parseInstagramReel(await publicPage(page), id);
  const stream = await publicResponse(source, { Referer: page });
  await pipeline(stream, createWriteStream(output, { flags: 'wx' }));
  return info;
}
