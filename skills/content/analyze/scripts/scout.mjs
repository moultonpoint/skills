#!/usr/bin/env node
// node scout.mjs <profile-url>
// Ranks a creator's 30 most recent posts against their own median views. Reads the channel list only: no downloads, no frames.
// Prints one line per post (multiple, views, date, link, title) and a JSON summary on the last line.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { platform, channelListing } from './fetch.mjs';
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

export function rank(entries, nowSec) {
  // Posts under 3 days old are still collecting views: listed, but kept out of the median.
  const fresh = (e) => !!(e.timestamp && nowSec - e.timestamp < 3 * 86400), settled = entries.filter((e) => e.view_count > 0 && !fresh(e)).map((e) => e.view_count).sort((a, b) => a - b);
  // fetch.mjs needs 5 other posts for a usual, so each settled post needs 5 peers here too.
  if (settled.length < 6) return null;
  const med = (s) => { const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }, median = med(settled);
  // Like fetch.mjs, each post is measured against the others, so scout and the report agree on the same list.
  const usual = (e) => (fresh(e) ? median : med(settled.toSpliced(settled.indexOf(e.view_count), 1)));
  const posts = entries.filter((e) => e.view_count > 0).map((e) => ({ multiple: +(e.view_count / usual(e)).toFixed(2), views: e.view_count,
    date: e.timestamp ? new Date(e.timestamp * 1000).toISOString().slice(0, 10) : null, fresh: fresh(e),
    url: [e.webpage_url, e.url].find((x) => /^https:\/\//.test(String(x))) ?? null, title: String(e.title || e.description || '').replace(/\s+/g, ' ').slice(0, 120) }))
    .sort((a, b) => b.multiple - a.multiple);
  return { median_views: median, posts };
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
      console.log('url\tviews\tlikes\tcomments\tupload_date\tpinned');
      for (const p of reels) console.log([p.url, ...['view_count', 'like_count', 'comment_count'].map((field) => count(p, field)),
        p.timestamp == null ? '' : new Date(p.timestamp * 1000).toISOString().slice(0, 10), p.pinned ? 'yes' : ''].join('\t'));
      console.log(JSON.stringify({ creator_handle, posts: reels.length, order }));
    } else {
      const { entries, creator_handle } = channelListing(list);
      const r = rank(entries, Date.now() / 1000);
      if (!r) throw new Error('fewer than 6 settled posts with view counts; try again or check the link');
      for (const p of r.posts) console.log(`${p.multiple.toFixed(2).padStart(6)}x\t${p.views}\t${p.date ?? '?'}${p.fresh ? ' (new)' : ''}\t${p.url ?? ''}\t${p.title}`);
      console.log(JSON.stringify({ creator_handle, median_views: r.median_views, outliers: r.posts.filter((p) => p.multiple >= 2 && !p.fresh).length, posts: r.posts.length }));
    }
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
