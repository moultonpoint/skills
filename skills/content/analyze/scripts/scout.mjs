#!/usr/bin/env node
// node scout.mjs <profile-url>
// Ranks a creator's 30 most recent posts against their own median views. Reads the channel list only: no downloads, no frames.
// Prints one line per post (multiple, views, date, link, title) and a JSON summary on the last line.
import { platform, channelListing, baselineStats, freshPost, isMain, listingPeers, MIN_COMPARISON_PEERS, numberFrom, tinyMultiple, YOUTUBE_SHORT_MAX_SECONDS } from './fetch.mjs';
import { instagramReels, instagramReelsUrl } from './instagram.mjs';

// A single video link belongs to fetch.mjs.
export function profileList(url) {
  const host = platform(url), u = new URL(url), seg = u.pathname.split('/').filter(Boolean);
  if (host === 'tiktok.com' && seg.length === 1 && /^@[\w.-]+$/.test(seg[0])) return `https://www.tiktok.com/${seg[0]}`;
  const vanity = seg.length === 1 && /^[\w.-]+$/.test(seg[0]) && !/^(?:watch|shorts|playlist|live|clip|channel|c|user|feed|results|embed)$/i.test(seg[0]);
  if (host === 'youtube.com' && (vanity || /^@[\w.-]+$/.test(seg[0]) || (['channel', 'c', 'user'].includes(seg[0]) && seg[1])))
    return `https://www.youtube.com/${seg.slice(0, seg[0].startsWith('@') ? 1 : 2).join('/')}/shorts`;
  if (host === 'instagram.com' && (seg.length === 1 || (seg.length === 2 && seg[1] === 'reels'))) {
    const list = instagramReelsUrl(seg[0]);
    if (list) return list;
  }
  throw new Error('expected a TikTok or Instagram profile or a YouTube channel link');
}

export function rank(entries, nowSec, platform = 'TikTok') {
  const youtube = platform === 'Youtube';
  const candidates = entries.filter((entry) => entry && (typeof entry.id === 'string' && entry.id.trim() || Number.isSafeInteger(entry.id)));
  const comparable = listingPeers(candidates, platform), batch = baselineStats(comparable, '', nowSec, null);
  const canRank = batch?.posts > MIN_COMPARISON_PEERS;
  const posts = candidates.flatMap((entry) => {
    const views = numberFrom(entry.view_count, 'count'), eligible = comparable.includes(entry);
    if (!(views > 0)) return [];
    if (!eligible && (numberFrom(entry.duration, 'duration') != null || entry.duration > YOUTUBE_SHORT_MAX_SECONDS || entry.width > entry.height)) return [];
    const multiple = eligible && canRank ? baselineStats(comparable, entry.id, nowSec, views)?.multiple ?? null : null;
    if (multiple == null && !youtube) return [];
    return [{ multiple, views, date: entry.timestamp == null ? null : new Date(entry.timestamp * 1000).toISOString().slice(0, 10),
      fresh: freshPost(entry, nowSec), url: [entry.webpage_url, entry.url].find((x) => /^https:\/\//.test(String(x))) ?? null,
      title: String(entry.title || entry.description || '').replace(/\s+/g, ' ').slice(0, 120) }];
  }).sort((a, b) => (b.multiple ?? -1) - (a.multiple ?? -1));
  return posts.length ? { median_views: canRank ? batch.median_views : null, posts } : null;
}

if (isMain(import.meta.url)) {
  const [url, ...extra] = process.argv.slice(2);
  let list;
  try {
    if (!url || extra.length || url.startsWith('-')) throw new Error('usage: scout.mjs <profile-url>');
    list = profileList(url);
  } catch (e) { console.error(e.message); process.exit(2); }
  try {
    if (platform(list) === 'instagram.com') {
      const { reels, creator_handle, order } = await instagramReels(list);
      const count = (reel, field) => reel[field] == null ? ''
        : (reel.approximate_counts?.includes(field) ? '~' : '') + reel[field];
      console.log('url\tcount\tlikes\tcomments\tupload_date\tpinned\tcount_metric');
      for (const p of reels) console.log([p.url, ...['view_count', 'like_count', 'comment_count'].map((field) => count(p, field)),
        p.timestamp == null ? '' : new Date(p.timestamp * 1000).toISOString().slice(0, 10), p.pinned == null ? '' : p.pinned ? 'yes' : 'no', p.view_metric ?? ''].join('\t'));
      console.log(JSON.stringify({ creator_handle, posts: reels.length, order }));
    } else {
      const { entries, creator_handle } = channelListing(list);
      const r = rank(entries, Date.now() / 1000, platform(list) === 'youtube.com' ? 'Youtube' : 'TikTok');
      if (!r) throw new Error('fewer than 6 settled posts with view counts; try again or check the link');
      if (r.median_views == null) console.error('YouTube comparison unavailable: fewer than 6 settled Shorts with usable durations and view counts.');
      for (const p of r.posts) console.log(`${p.multiple == null ? '' : (tinyMultiple(p.multiple) ?? p.multiple.toFixed(2)).padStart(6) + 'x'}\t${p.views}\t${p.date ?? ''}${p.fresh ? ' (new)' : ''}\t${p.url ?? ''}\t${p.title}`);
      console.log(JSON.stringify({ creator_handle, median_views: r.median_views, outliers: r.posts.filter((p) => p.multiple >= 2 && !p.fresh).length, posts: r.posts.length }));
    }
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
