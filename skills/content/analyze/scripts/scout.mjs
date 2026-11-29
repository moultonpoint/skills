#!/usr/bin/env node
// node scout.mjs <profile-url>
// Ranks a creator's 30 most recent posts against their own median views. Reads the channel list only: no downloads, no frames.
// Prints one line per post (multiple, views, date, link, title) and a JSON summary on the last line.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { platform, channelListing, baselineStats, eligiblePeer, freshPost, listingPeers, MIN_COMPARISON_PEERS, numberFrom, tinyMultiple } from './fetch.mjs';
import { instagramReels, instagramReelsUrl } from './instagram.mjs';

// A single video link belongs to fetch.mjs.
export function profileList(url) {
  const host = platform(url), u = new URL(url), seg = u.pathname.split('/').filter(Boolean);
  if (host === 'tiktok.com' && seg.length === 1 && /^@[\w.-]+$/.test(seg[0])) return `https://www.tiktok.com/${seg[0]}`;
  if (host === 'youtube.com' && (/^@[\w.-]+$/.test(seg[0]) || (['channel', 'c', 'user'].includes(seg[0]) && seg[1])) && !['watch', 'shorts'].includes(seg[0]))
    return `https://www.youtube.com/${seg.slice(0, seg[0].startsWith('@') ? 1 : 2).join('/')}/shorts`;
  if (host === 'instagram.com' && (seg.length === 1 || (seg.length === 2 && seg[1] === 'reels'))) {
    const list = instagramReelsUrl(seg[0]);
    if (list) return list;
  }
  throw new Error('expected a TikTok or Instagram profile or a YouTube channel link');
}

export function rank(entries, nowSec, platform = 'TikTok') {
  const comparable = listingPeers(entries, platform);
  const batch = baselineStats(comparable, '', nowSec, null);
  if (!batch || batch.posts <= MIN_COMPARISON_PEERS) return null;
  const posts = comparable.flatMap((entry, index) => {
    const id = entry.id ?? String(index);
    const views = numberFrom('entry.view_count', entry.view_count, 'count');
    if (!(views > 0)) return [];
    const peers = comparable.filter((other) => other !== entry && eligiblePeer(other, id, nowSec, false));
    const baseline = baselineStats(peers, id, nowSec, views);
    if (baseline?.multiple == null) return [];
    const timestamp = numberFrom('entry.timestamp', entry.timestamp, 'timestamp');
    return [{ multiple: baseline.multiple, views, date: timestamp == null ? null : new Date(timestamp * 1000).toISOString().slice(0, 10),
      fresh: freshPost(entry, nowSec), url: [entry.webpage_url, entry.url].find((x) => /^https:\/\//.test(String(x))) ?? null,
      title: String(entry.title || entry.description || '').replace(/\s+/g, ' ').slice(0, 120) }];
  }).sort((a, b) => b.multiple - a.multiple);
  return { median_views: batch.median_views, posts };
}

const isMain = () => { try { return pathToFileURL(fs.realpathSync(process.argv[1])).href === import.meta.url; } catch { return false; } };
if (isMain()) {
  const [url, ...extra] = process.argv.slice(2);
  let list;
  try {
    if (!url || extra.length || url.startsWith('-')) throw new Error('usage: scout.mjs <profile-url>');
    list = profileList(url);
  } catch (e) { console.error(e.message); process.exit(2); }
  try {
    if (platform(list) === 'instagram.com') {
      const { reels, creator_handle, order } = await instagramReels(list);
      const count = (reel, field) => reel[field] == null ? (reel.unreadable_counts?.includes(field) ? '?' : '')
        : (reel.approximate_counts?.includes(field) ? '~' : '') + reel[field];
      console.log('url\tcount\tlikes\tcomments\tupload_date\tpinned\tcount_metric');
      for (const p of reels) console.log([p.url, ...['view_count', 'like_count', 'comment_count'].map((field) => count(p, field)),
        p.timestamp == null ? '' : new Date(p.timestamp * 1000).toISOString().slice(0, 10), p.pinned == null ? '' : p.pinned ? 'yes' : 'no', p.view_metric ?? ''].join('\t'));
      console.log(JSON.stringify({ creator_handle, posts: reels.length, order }));
    } else {
      const { entries, creator_handle } = channelListing(list);
      const r = rank(entries, Date.now() / 1000, platform(list) === 'youtube.com' ? 'Youtube' : 'TikTok');
      if (!r) throw new Error('fewer than 6 settled posts with view counts; try again or check the link');
      for (const p of r.posts) console.log(`${(tinyMultiple(p.multiple) ?? p.multiple.toFixed(2)).padStart(6)}x\t${p.views}\t${p.date ?? '?'}${p.fresh ? ' (new)' : ''}\t${p.url ?? ''}\t${p.title}`);
      console.log(JSON.stringify({ creator_handle, median_views: r.median_views, outliers: r.posts.filter((p) => p.multiple >= 2 && !p.fresh).length, posts: r.posts.length }));
    }
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
