#!/usr/bin/env node
// node fetch.mjs <outDir> <url> [url...] [options]; see ../SKILL.md
// Per video, writes <outDir>/<id>/: video.json (stats, transcript, shot cuts), hook.jpg (first 3 s), sheet.jpg (whole video).
// The mp4 is only needed for frames and is deleted afterwards unless --keep.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { downloadInstagramReel, instagramReels, instagramReelsUrl } from './instagram.mjs';

export function run(cmd, args, { stderr = false } = {}) {
  const result = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 28 });
  if (result.error?.code === 'ENOENT') throw new Error(`${cmd} not found; install it`);
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${cmd}: ${result.stderr.trim() || 'process failed'}`);
  return stderr ? result.stderr : result.stdout;
}

export function parseVtt(text) {
  const cues = [], said = [];
  let prevEnd = 0;
  const ts = (s) => s.replace(',', '.').split(':').reduce((a, p) => a * 60 + Number(p), 0);
  for (const block of text.replace(/\r/g, '').split(/\n\n+/)) {
    const lines = block.split('\n');
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) continue;
    const [a, b] = lines[i].split('-->').map((s) => ts(s.trim().split(' ')[0]));
    let w = lines.slice(i + 1).map(clean).join(' ').split(' ').filter(Boolean);
    if (!w.length || !Number.isFinite(a) || !Number.isFinite(b) || b < a) continue;
    const prev = cues.at(-1);
    // Rolling captions (YouTube) repeat the words already shown, a whole line or a word-by-word build.
    // For a cue that starts where the last one ended, drop its longest prefix that repeats the words said since the
    // last pause (a gap over 0.5 s starts a new run, so speech after a silence is never matched against older words).
    // shortcut: a genuine repeat right at a cue boundary ("no / no way") loses one copy; rare, accept it.
    if (!prev || a - prevEnd > 0.5) said.length = 0;
    else {
      let k = Math.min(w.length, said.length);
      while (k > 0 && said.slice(-k).join(' ') !== w.slice(0, k).join(' ')) k--;
      w = w.slice(k);
      if (!w.length) { prev.end = Math.max(prev.end, +b.toFixed(2)); prevEnd = Math.max(prevEnd, b); continue; }
    }
    said.push(...w);
    prevEnd = b; // unrounded, so the 0.5 s gap test isn't skewed by display rounding
    cues.push({ start: +a.toFixed(2), end: +b.toFixed(2), text: w.join(' ') });
  }
  return cues;
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', lrm: '', rlm: '', hellip: '…', mdash: '\u2014', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”' };
const clean = (l) => l.replace(/<[^>]+>/g, '')
  .replace(/&#x([0-9a-f]+);|&#(\d+);/gi, (m, h, d) => { const c = h ? parseInt(h, 16) : +d; return c <= 0x10ffff ? String.fromCodePoint(c) : m; })
  .replace(/&([a-z]+);/gi, (m, k) => ENT[k.toLowerCase()] ?? m).replace(/\s+/g, ' ').trim();

// Timestamped words -> caption-like lines, broken at pauses or every ~8 words.
export function wordsToLines(words) {
  const out = [];
  for (const w of words) {
    const cur = out.at(-1);
    if (cur && w.start - cur.end < 0.5 && cur.n < 8) { cur.text += ' ' + w.w.trim(); cur.end = w.end; cur.n++; }
    else out.push({ start: w.start, end: w.end, text: w.w.trim(), n: 1 });
  }
  return out.map(({ n, ...l }) => l);
}

const stage = /\s*(?:background music|music(?: playing| fades? (?:in|out))?|applause|clapping|laugh(?:s|ter|ing)?|cheering|sighs?|gasps?|silence|inaudible|crosstalk|sound effects?|beep(?:s|ing)?)\s*/i;
const stageCue = new RegExp(`\\[` + stage.source + `\\]|\\(` + stage.source + `\\)|[♪♫]+`, 'gi');

export function spokenLines(transcript, duration = Infinity) {
  return transcript.flatMap(({ text, start, end }) => {
    const spoken = String(text ?? '').replace(stageCue, ' ').trim();
    const words = spoken.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
    if (!words || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= duration || end < start) return [];
    return [{ text: spoken, start, end: Math.min(end, duration), words }];
  });
}

export function speechMetrics(transcript, mediaDuration) {
  let words = 0, start = Infinity, end = -Infinity;
  for (const line of spokenLines(transcript, mediaDuration ?? Infinity)) {
    words += line.words;
    start = Math.min(start, line.start);
    end = Math.max(end, line.end);
  }
  const span = end - start;
  return { words, speech_span: span > 0 ? { start, end } : null, wpm: span > 0 ? Math.round(words * 60 / span) : null };
}

const ptsSeconds = (time, start) => +(time - start).toFixed(6);

function probeMedia(mp4) {
  const { format, streams } = JSON.parse(run('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'format=start_time,duration:stream=avg_frame_rate', '-of', 'json', mp4]));
  const [frames, seconds] = streams?.[0]?.avg_frame_rate?.split('/').map(Number) ?? [];
  const averageFps = frames / seconds;
  const reported = Number(format.duration);
  return { start: Number(format.start_time) || 0, duration: reported > 0 ? reported : null,
    averageFps: Number.isFinite(averageFps) && averageFps > 0 ? averageFps : null };
}

function shotCuts(mp4, start) {
  // Use decoded presentation ticks for comparison with opening frames. showinfo's pts_time loses precision on longer clips.
  const log = run('ffmpeg', ['-hide_banner', '-copyts', '-i', mp4, '-map', '0:v:0',
    '-vf', "select='gt(scene,0.2)',showinfo", '-an', '-f', 'null', '-'], { stderr: true });
  const timeBase = /config in time_base: (\d+)\/(\d+)/.exec(log);
  if (!timeBase) return [];
  return [...log.matchAll(/\bpts:\s*(-?\d+)\s+pts_time:/g)]
    .map((m) => ptsSeconds(Number(m[1]) * Number(timeBase[1]) / Number(timeBase[2]), start))
    .filter((time) => time > 0);
}

// Sheet times: the middle of every shot, plus one every 4 s inside long shots; at most 48, spread evenly
// (past 48, some short shots get no frame; the report says so).
export const SHEET_FRAME_LIMIT = 48;
export const OPENING_WINDOW_SECONDS = 3;

export function sheetTimes(cuts, dur, max = SHEET_FRAME_LIMIT) {
  const edges = [0, ...cuts, dur], t = [];
  for (let i = 0; i + 1 < edges.length; i++) {
    const [a, b] = [edges[i], edges[i + 1]], n = Math.max(1, Math.round((b - a) / 4));
    for (let k = 0; k < n; k++) t.push(+(a + ((k + 0.5) * (b - a)) / n).toFixed(2));
  }
  return t.length <= max ? t : Array.from({ length: max }, (_, i) => t[Math.round((i * (t.length - 1)) / (max - 1))]);
}

export function nearestOpeningFrames(sourceTimes, duration) {
  const picked = [];
  for (let target = 0; target < Math.min(duration, OPENING_WINDOW_SECONDS); target += 0.5) {
    let best = null, distance = Infinity;
    for (const [index, time] of sourceTimes.entries()) {
      if (!Number.isFinite(time)) continue;
      const delta = Math.abs(Math.round((time - target) * 1e6));
      if (delta < distance) { best = { index, time }; distance = delta; }
    }
    if (best) picked.push(best);
  }
  return picked;
}

async function openingTimestamps(mp4, duration, start) {
  const target = Math.ceil(Math.min(duration, OPENING_WINDOW_SECONDS) * 2) / 2 - 0.5;
  // Decode from the start. A packet-based read interval can stop on a future reference frame
  // before the earlier B-frames have been decoded and put in presentation order.
  const probe = spawn('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'frame=best_effort_timestamp_time', '-of', 'compact=p=1:nk=0', mp4]);
  const closed = once(probe, 'close').then(([status]) => status, (error) => { return error; });
  const times = [];
  let stderr = '', bracketed = false;
  probe.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
  for await (const line of createInterface({ input: probe.stdout })) {
    if (!/^frame(?:\||$)/.test(line)) continue;
    const value = line.match(/\bbest_effort_timestamp_time=([^|]+)/)?.[1];
    const time = ptsSeconds(Number(value), start);
    times.push(time);
    if (time >= target) { bracketed = true; probe.kill(); break; }
  }
  const status = await closed;
  if (status instanceof Error) throw status;
  if (!bracketed && status !== 0) throw new Error(`ffprobe: ${stderr.trim() || 'opening frame probe failed'}`);
  return times;
}

async function openingFrames(mp4, dur, start, dir) {
  const times = await openingTimestamps(mp4, dur, start);
  const picks = nearestOpeningFrames(times, dur);
  if (!picks.length) throw new Error('no timestamped video frames in the opening');
  const indices = [...new Set(picks.map((p) => p.index))];
  const select = `select='${indices.map((i) => `eq(n,${i})`).join('+')}',scale=240:-2`;
  const out = path.join(dir, 'hook.jpg');
  if (indices.length === picks.length) {
    run('ffmpeg', ['-loglevel', 'error', '-y', '-i', mp4, '-map', '0:v:0', '-vf', `${select},tile=6x1`, '-frames:v', '1', out]);
  } else {
    const tmp = fs.mkdtempSync(path.join(dir, '.hook-'));
    try {
      const numbered = (prefix, i) => path.join(tmp, `${prefix}-${String(i + 1).padStart(3, '0')}.png`);
      run('ffmpeg', ['-loglevel', 'error', '-y', '-i', mp4, '-map', '0:v:0', '-vf', select, '-fps_mode', 'passthrough',
        '-frames:v', String(indices.length), path.join(tmp, 'source-%03d.png')]);
      for (const [i, p] of picks.entries()) fs.copyFileSync(numbered('source', indices.indexOf(p.index)), numbered('tile', i));
      run('ffmpeg', ['-loglevel', 'error', '-y', '-i', path.join(tmp, 'tile-%03d.png'), '-vf', 'tile=6x1', '-frames:v', '1', out]);
    } finally { fs.rmSync(tmp, { recursive: true }); }
  }
  return { every_s: 0.5, frames: picks.length, times: picks.map((p) => p.time) };
}

async function frames(mp4, cuts, dur, start, dir) {
  const hook = await openingFrames(mp4, dur, start, dir);
  const times = sheetTimes(cuts, dur), fd = fs.mkdtempSync(path.join(dir, '.f-'));
  // A seek within the last ~0.3 s can land past the final frame and write nothing; clamp it.
  times.forEach((t, i) => run('ffmpeg', ['-loglevel', 'error', '-y', '-ss', String(Math.min(t, Math.max(0, dur - 0.3))), '-i', mp4, '-frames:v', '1', '-vf', 'scale=240:-2', path.join(fd, `${String(i).padStart(3, '0')}.jpg`)]));
  const cols = 8, rows = Math.ceil(times.length / cols);
  run('ffmpeg', ['-loglevel', 'error', '-y', '-i', path.join(fd, '%03d.jpg'), '-vf', `tile=${cols}x${rows}`, '-frames:v', '1', path.join(dir, 'sheet.jpg')]);
  fs.rmSync(fd, { recursive: true });
  return { hook, sheet: { cols, times } };
}

// TikTok uses zero as a missing-count sentinel on its flat list. Instagram reports actual zero plays.
const eligiblePeer = (entry, targetId, nowSec, observedZeros) => String(entry.id) !== String(targetId)
  && Number.isFinite(entry.view_count) && entry.view_count >= (observedZeros ? 0 : 1)
  && !(entry.timestamp && nowSec - entry.timestamp < 3 * 86400);

export function baselineStats(entries, targetId, nowSec, views, { observedZeros = false } = {}) {
  const ok = entries.filter((e) => eligiblePeer(e, targetId, nowSec, observedZeros));
  if (ok.length < 5) return null;
  const med = (xs) => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const mv = med(ok.map((e) => e.view_count));
  // A rate needs at least 5 posts that report the count; missing counts stay missing, not 0%.
  const rate = (k, dp) => { const xs = ok.filter((e) => e.view_count > 0 && typeof e[k] === 'number' && !e.approximate_counts?.includes(k)); return xs.length >= 5 ? +med(xs.map((e) => (100 * e[k]) / e.view_count)).toFixed(dp) : null; };
  const dated = ok.filter((e) => e.timestamp), durs = ok.filter((e) => e.duration > 0).map((e) => e.duration);
  const times = entries.map((e) => e.timestamp).filter(Number.isFinite), span = (Math.max(...times) - Math.min(...times)) / (7 * 86400);
  const url = (e) => [e.webpage_url, e.url].find((u) => /^https:\/\//.test(String(u))) ?? null;
  return { posts: ok.length, median_views: mv, median_like_pct: rate('like_count', 2),
    multiple: Number.isFinite(views) && views >= 0 && mv > 0 ? views / mv : null, from: dated.length ? new Date(Math.min(...dated.map((e) => e.timestamp)) * 1000).toISOString().slice(0, 10) : null,
    median_comment_pct: rate('comment_count', 3), median_share_pct: rate('repost_count', 3), median_save_pct: rate('save_count', 3),
    median_duration_s: durs.length >= 5 ? med(durs) : null,
    posts_per_week: times.length >= 5 && span > 0 ? +((times.length - 1) / span).toFixed(1) : null,
    // The creator's other recent hits (2x their median or more): a free outlier list for ideas.
    outliers: ok.filter((e) => mv > 0 && e.view_count >= 2 * mv).sort((a, b) => b.view_count - a.view_count).slice(0, 5)
      .map((e) => ({ id: String(e.id), title: String(e.title || e.description || '').slice(0, 160), url: url(e), views: e.view_count, multiple: +(e.view_count / mv).toFixed(2),
        date: e.timestamp ? new Date(e.timestamp * 1000).toISOString().slice(0, 10) : null })) };
}

const supportedHost = /^(?:(?:www|m|vm|vt)\.)?(tiktok\.com|youtube\.com|youtu\.be|instagram\.com)$/;
export function platform(url) {
  const u = URL.canParse(url) && new URL(url);
  if (!u || /[\\\s]/.test(url) || !url.startsWith('https://') || u.protocol !== 'https:' || u.username || u.password || u.port || !supportedHost.test(u.hostname))
    throw new Error(`expected a supported HTTPS video URL: ${url}`);
  return u.hostname.match(supportedHost)[1];
}

const strictTransportArgs = [
  '--no-cookies', '--no-cookies-from-browser', '--no-plugin-dirs', '--downloader', 'native',
  '--plugin-dirs', fileURLToPath(new URL('./yt-dlp-plugins/', import.meta.url)),
  '--use-postprocessor', 'AnalyzeStrictCookies:when=pre_process',
];

export function downloaderArgs(options, url) {
  const host = platform(url);
  const youtube = host === 'youtube.com' || host === 'youtu.be';
  return ['--ignore-config', ...(youtube ? ['--js-runtimes', 'node', '--remote-components', 'ejs:github'] : []),
    ...options, ...strictTransportArgs,
    '--', new URL(url).href];
}

// The creator's 30 most recent posts from the flat channel list (no downloads). null when there is no list for this platform.
export function channelUrl(info) {
  return info.extractor_key === 'TikTok' && info.uploader ? `https://www.tiktok.com/@${info.uploader}`
    : info.extractor_key === 'Youtube' && info.channel_url ? `${info.channel_url}/shorts` : null;
}

export function creatorHandle(info) {
  switch (info.extractor_key || info.ie_key) {
    case 'Instagram':
      return instagramReelsUrl(info.channel) ? info.channel : null;
    case 'TikTok':
      // This extractor's uploader is the author username. Its uploader_id is numeric.
      return typeof info.uploader === 'string' && /^[\w.]{1,24}$/.test(info.uploader) ? info.uploader : null;
    case 'Youtube':
    case 'YoutubeTab':
      return typeof info.uploader_id === 'string' && /^@[\p{L}\p{N}\p{M}_.·-]+$/u.test(info.uploader_id)
        ? info.uploader_id.slice(1) : null;
    default:
      return null;
  }
}

export function channelCreator(info) {
  if (info.extractor_key !== 'TikTokUser') return creatorHandle(info);
  // The playlist title can echo the input URL. Match author metadata to the playlist's account ID.
  const handles = new Set(info.entries?.filter((entry) => entry?.channel_id && entry.channel_id === info.id).map(creatorHandle).filter(Boolean));
  return handles.size === 1 ? [...handles][0] : null;
}

export function channelListing(list) {
  let best = { entries: [], creator_handle: null };
  for (let i = 0; i < 2; i++) { // TikTok's list intermittently zeroes many counts; retry once and keep the fuller answer
    try {
      const listing = JSON.parse(run('yt-dlp', downloaderArgs(['--flat-playlist', '--playlist-items', '1:30', '-J'], list)));
      const entries = listing.entries || [];
      const good = (xs) => xs.filter((x) => x.view_count > 0).length;
      if (good(entries) > good(best.entries)) best = { entries, creator_handle: channelCreator(listing) };
      if (best.entries.length && good(best.entries) >= 0.8 * best.entries.length) break;
    } catch { /* retry */ }
  }
  return best;
}

export const YOUTUBE_SHORT_MAX_SECONDS = 180;

export function isYoutubeShort(info, entries, duration) {
  return duration > 0 && duration <= YOUTUBE_SHORT_MAX_SECONDS
    && !(info.width > info.height)
    && entries.some((entry) => String(entry?.id) === info.id);
}

function baseline(info, duration) {
  const youtube = info.extractor_key === 'Youtube';
  if (youtube && duration > YOUTUBE_SHORT_MAX_SECONDS) return { error: 'YouTube video exceeds Shorts length' };
  const list = channelUrl(info);
  if (!list) return { error: `no channel list for ${info.extractor_key}` };
  const { entries: best } = channelListing(list);
  if (!best.length) return { error: 'channel list fetch failed' };
  if (youtube && !isYoutubeShort(info, best, duration)) return { error: 'not confirmed as a YouTube Short' };
  return baselineStats(best, info.id, Date.now() / 1000, info.view_count) ?? { error: 'fewer than 5 usable posts' };
}

function instagramCounts(info, grid) {
  const hidden = info.hidden_counts || grid?.hidden_counts;
  const approximate_counts = [], unreadable_counts = [];
  const result = {};
  for (const [name, field] of [['views', 'view_count'], ['likes', 'like_count'], ['comments', 'comment_count']]) {
    if (hidden && name !== 'comments') { result[name] = null; continue; }
    const candidates = (name === 'views' ? [grid, info] : [info, grid]).filter(Boolean);
    const found = candidates.find((x) => x[field] != null && !x.approximate_counts?.includes(field))
      ?? candidates.find((x) => x[field] != null);
    result[name] = found?.[field] ?? null;
    if (found?.approximate_counts?.includes(field)) approximate_counts.push(name);
    if (!found && candidates.some((x) => x.unreadable_counts?.includes(field))) unreadable_counts.push(name);
    if (name === 'views' && found) result.views_source = found === grid ? 'Instagram public Reels grid' : info.views_source;
  }
  return { ...result, ...(approximate_counts.length ? { approximate_counts } : {}), ...(unreadable_counts.length ? { unreadable_counts } : {}) };
}

export function instagramComparison(info, reels, nowSec) {
  const counts = instagramCounts(info, reels.find((r) => r.id === info.id));
  const peers = reels.filter((r) => !r.pinned && !r.approximate_counts?.includes('view_count'));
  const exactViews = counts.approximate_counts?.includes('views') ? null : counts.views;
  const usual = baselineStats(peers, info.id, nowSec, exactViews, { observedZeros: true });
  return {
    ...counts, baseline: usual ? {
      ...usual, source: 'Instagram public Reels grid',
      undated_posts: peers.filter((r) => eligiblePeer(r, info.id, nowSec, true) && !r.timestamp).length,
      ...(usual.median_views === 0 ? { error: 'the median peer view count is zero' }
        : exactViews == null ? { error: 'exact reel view count unavailable from public sources' } : {}),
    } : { error: 'fewer than 5 usable peers on the public Reels grid' },
  };
}

async function viewComparison(info, grids, duration) {
  if (info.extractor_key !== 'Instagram') return { views: info.view_count, likes: info.like_count, comments: info.comment_count, baseline: baseline(info, duration) };
  const list = instagramReelsUrl(info.channel);
  let lookup = grids.get(list);
  try {
    if (!list) throw new Error('creator handle unavailable');
    if (!lookup || lookup.retry) {
      lookup = { promise: instagramReels(list), attempts: (lookup?.attempts ?? 0) + 1 };
      grids.set(list, lookup);
    }
    const { reels } = await lookup.promise;
    return instagramComparison(info, reels, Date.now() / 1000);
  } catch (e) {
    // The public request pacing still applies. Retry once on the next reel, then report the failure.
    if (lookup && lookup.attempts < 2 && (e.status >= 500 || ['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN'].includes(e.code))) lookup.retry = true;
    return { ...instagramCounts(info), baseline: { error: `Instagram comparison unavailable: ${e.message}` } };
  }
}

// Caption hints worth a look: disclosure tags or an outbound link. A link alone proves nothing about payment.
export const promoSignals = (cap) => [...new Set((String(cap ?? '').match(/#(ad|ads|paid\w*|sponsor\w*|\w*partner\w*|\w*ambassador\w*|affiliate\w*|gifted|collab\w*)\b|https?:\/\/\S*[^\s.,;:!?)\]"'>]|\b(?:[a-z0-9-]+\.)+[a-z]{2,}\/\S*[^\s.,;:!?)\]"'>]/gi) || []).map((m) => (m[0] === '#' ? m.toLowerCase() : m)))]; // URLs keep their case

// Move only completed results into view. A failed build leaves prior evidence intact.
export function commitVideo(tmp, dir, replace) {
  const existing = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (!existing) return fs.renameSync(tmp, dir);
  if (!replace) throw new Error(`${dir} already exists; use a new folder or --replace`);
  const meta = path.join(dir, 'video.json');
  if (!existing.isDirectory() || !fs.lstatSync(meta, { throwIfNoEntry: false })?.isFile()
      || JSON.parse(fs.readFileSync(meta, 'utf8')).id !== path.basename(dir))
    throw new Error(`refusing to replace unrelated path: ${dir}`);
  const backup = fs.mkdtempSync(path.join(path.dirname(dir), '.old-'));
  const old = path.join(backup, 'video');
  fs.renameSync(dir, old);
  try { fs.renameSync(tmp, dir); }
  catch (e) { fs.renameSync(old, dir); fs.rmdirSync(backup); throw e; }
  fs.rmSync(backup, { recursive: true });
}

async function one(url, outDir, opts, grids) {
  const tmp = fs.mkdtempSync(path.join(outDir, '.dl-'));
  try {
    const video = await build(url, tmp, opts, grids);
    commitVideo(tmp, path.join(outDir, video.id), opts.replace);
    return video;
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

export function readTranscript(dir, media, transcribe) {
  const tracks = fs.readdirSync(dir).filter(f => /\.(en(?:g)?(?:[-.][\w-]+)*)\.(vtt|srt)$/i.test(f));
  // Prefer VTT, then the alphabetically first usable English track.
  tracks.sort().sort((a, b) => Number(/\.srt$/i.test(a)) - Number(/\.srt$/i.test(b)));
  for (const f of tracks) {
    const transcript = parseVtt(fs.readFileSync(path.join(dir, f), 'utf8'));
    if (transcript.length) return { transcript, transcript_source: 'platform captions' };
  }
  // No captions (every Instagram Reel, music-only or non-English videos): keep the frames and stats, describe the hook from the screen.
  if (!transcribe) return { transcript: [], transcript_source: 'none: no English platform captions' };
  const output = path.join(dir, 'transcript-words.json');
  run(process.execPath, [transcribe, media, output]);
  const { words } = JSON.parse(fs.readFileSync(output, 'utf8'));
  if (!Array.isArray(words) || !words.every(x => typeof x?.w === 'string' && x.w.trim() && Number.isFinite(x.start) && Number.isFinite(x.end) && x.end >= x.start))
    throw new Error('invalid transcriber output: expected timestamped words');
  fs.unlinkSync(output);
  return { transcript: wordsToLines(words), transcript_source: words.length ? 'local transcriber' : 'none: local transcriber found no words' };
}

const pctOf = (n, of, dp) => (typeof n === 'number' ? +(100 * n / of).toFixed(dp) : null);

const captionArgs = ['--write-subs', '--write-auto-subs', '--sub-langs', 'en.*,eng.*', '--sub-format', 'vtt/srt'];

export function downloadWithCaptions(download, youtube) {
  try {
    download(captionArgs);
    return undefined;
  } catch (error) {
    if (!youtube || !/Unable to download video subtitles[^\r\n]*(?:\b429\b|Too Many Requests)/i.test(error.message)) throw error;
    download(['--no-write-subs', '--no-write-auto-subs']);
    return 'YouTube subtitle request returned HTTP 429; some or all English captions are unavailable';
  }
}

function downloadWithYtDlp(url, dir) {
  const args = ['--no-playlist', '--playlist-items', '1', '--write-info-json', '-f', 'bv*[height<=1080]+ba/b[height<=1080]/b',
    '-o', path.join(dir, '%(id)s.%(ext)s')];
  const host = platform(url), youtube = host === 'youtube.com' || host === 'youtu.be';
  if (youtube) args.push('--sleep-requests', '1', '--sleep-subtitles', '2');
  let transcript_note;
  try {
    transcript_note = downloadWithCaptions((subs) => run('yt-dlp', downloaderArgs([...args, ...subs], url)), youtube);
  } catch (error) {
    if (host === 'tiktok.com' && /unable to download video data[^\r\n]*\b403\b/i.test(error.message)) {
      throw new Error('TikTok refused the video download (HTTP 403) without cookies. Public profile listing, views, likes, comment counts and captions are still available when TikTok exposes them. This link could not produce a video report.');
    }
    throw error;
  }
  const files = fs.readdirSync(dir);
  if (files.filter((f) => f.endsWith('.info.json')).length > 1) throw new Error('this is a profile or playlist link; paste a link to one video');
  const infoFile = files.find((f) => f.endsWith('.info.json')), media = files.find((f) => /\.(mp4|webm|mov|mkv)$/.test(f));
  if (!infoFile || !media) throw new Error(`yt-dlp gave no ${infoFile ? 'video file' : 'metadata'}`);
  const info = JSON.parse(fs.readFileSync(path.join(dir, infoFile), 'utf8'));
  if (info.playlist_id || info.playlist) throw new Error('this is a profile or playlist link; paste a link to one video');
  if (typeof info.id !== 'string' || !/^[\w-]+$/.test(info.id)) throw new Error(`unexpected video id ${JSON.stringify(info.id)}`); // it becomes a folder name
  return { info, media: path.join(dir, media), transcript_note };
}

async function build(url, dir, { keep, transcribe }, grids) {
  const reelId = platform(url) === 'instagram.com' && new URL(url).pathname.match(/^\/reel\/([\w-]+)\/?$/)?.[1];
  const output = reelId && path.join(dir, `${reelId}.mp4`);
  const { info, media: mp4, transcript_note } = reelId
    ? { info: await downloadInstagramReel(reelId, output), media: output }
    : downloadWithYtDlp(url, dir);
  const { transcript, transcript_source } = readTranscript(dir, mp4, transcribe);

  const media = probeMedia(mp4);
  const dur = info.duration || media.duration;
  if (!dur) throw new Error('video duration is unavailable');
  const playback = media.duration ?? dur;
  const cuts = shotCuts(mp4, media.start);
  const fr = await frames(mp4, cuts, playback, media.start, dir);
  const { views, likes, comments, baseline: usual, ...countEvidence } = await viewComparison(info, grids, dur);
  const v = views || 0;
  const video = {
    // yt-dlp's canonical link drops share-tracking parameters (?igsh=, ?_t=) that identify whoever shared it.
    url: info.webpage_url || url, id: String(info.id), platform: info.extractor_key, uploader: info.uploader || info.channel, uploader_url: info.uploader_url || info.channel_url,
    creator_handle: creatorHandle(info),
    upload_date: info.upload_date, duration: dur, media_duration: media.duration, media_average_fps: media.averageFps, caption: info.description || info.title,
    stats: { views, likes, comments, ...countEvidence, shares: info.repost_count, saves: info.save_count ?? null },
    // TikTok rounds big counts (1.1M, 91.1K), so rates and multiples on large videos are approximate.
    rates: v ? { like_pct: pctOf(likes, v, 2), comment_pct: pctOf(comments, v, 3), share_pct: pctOf(info.repost_count, v, 3), save_pct: pctOf(info.save_count, v, 3) } : null,
    followers: info.channel_follower_count ?? null, fetched_at: new Date().toISOString().slice(0, 10),
    sound: info.track ? { track: info.track, artist: [].concat(info.artists ?? info.artist ?? []).join(', ') || null } : null,
    baseline: usual, promo_signals: promoSignals(info.description || info.title),
    shots: { count: cuts.length + 1, avg_len_s: +(playback / (cuts.length + 1)).toFixed(2), cuts },
    frames: fr, transcript_source: !transcript.length && transcript_note ? `none: ${transcript_note}` : transcript_source,
    transcript_note, transcript, ...speechMetrics(transcript, media.duration),
  };
  fs.writeFileSync(path.join(dir, 'video.json'), JSON.stringify(video, null, 2));
  for (const f of fs.readdirSync(dir)) if (/\.(vtt|srt|info\.json)$/.test(f) || (!keep && path.join(dir, f) === mp4)) fs.rmSync(path.join(dir, f));
  return video;
}

export function parseArgs(args) {
  const positional = [], opts = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg.startsWith('-')) positional.push(arg);
    else if (arg === '--keep' || arg === '--replace') opts[arg.slice(2)] = true;
    else if (arg === '--transcribe') {
      const value = args[++i];
      if (!value || value.startsWith('-')) throw new Error('--transcribe requires a value');
      if (!fs.statSync(value, { throwIfNoEntry: false })?.isFile()) throw new Error('--transcribe requires an existing script file');
      opts.transcribe = path.resolve(value);
    } else throw new Error(`unknown option: ${arg}`);
  }
  const [outDir, ...urls] = positional;
  if (outDir?.includes('%')) throw new Error('the output folder name cannot contain % (yt-dlp and ffmpeg read it as a pattern)');
  if (!outDir || !urls.length) throw new Error('usage: fetch.mjs <outDir> <url...> [--keep] [--replace] [--transcribe script]');
  urls.forEach(platform);
  return { outDir, urls, opts };
}

export const batchStatus = (failed, total) => failed === 0 ? 0 : failed === total ? 1 : 3;

const isMain = () => { try { return pathToFileURL(fs.realpathSync(process.argv[1])).href === import.meta.url; } catch { return false; } };
if (isMain()) {
  let args;
  try { args = parseArgs(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(2); }
  const { outDir, urls, opts } = args;
  fs.mkdirSync(outDir, { recursive: true });
  const grids = new Map();
  let failed = 0;
  for (const u of urls) {
    try { const v = await one(u, outDir, opts, grids); console.log(`${v.id}\t${v.uploader}\t${v.stats.views ?? '?'} views\t${v.baseline.multiple ?? '?'}x usual\t${v.transcript_source}\t${v.shots.count} shots`); }
    catch (e) { failed++; console.error(`FAILED ${u}: ${e.message}`); }
  }
  process.exitCode = batchStatus(failed, urls.length);
}
