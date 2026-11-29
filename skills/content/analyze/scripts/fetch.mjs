#!/usr/bin/env node
// node fetch.mjs <outDir> <url> [url...] [options]; see ../SKILL.md
// Per video, writes <outDir>/<id>/: video.json (stats, transcript, shot cuts), hook.jpg (first 3 s), sheet.jpg (whole video).
// The mp4 is only needed for frames and is deleted afterwards unless --keep.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { downloadInstagramReel, instagramReels, instagramReelsUrl } from './instagram.mjs';

export function run(cmd, args, { stderr = false } = {}) {
  const result = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 28 });
  if (result.error?.code === 'ENOENT') throw new Error(`${cmd} not found; install it`);
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${cmd}: ${result.stderr.trim() || 'process failed'}`);
  return stderr ? result.stderr : result.stdout;
}

const supportedHost = /^(?:(?:www|m|vm|vt)\.)?(tiktok\.com|youtube\.com|youtu\.be|instagram\.com)$/;
export function platform(url) {
  const u = URL.canParse(url) && new URL(url);
  if (!u || /[\\\s]/.test(url) || !url.startsWith('https://') || u.protocol !== 'https:' || u.username || u.password || u.port || !supportedHost.test(u.hostname))
    throw new Error(`expected a supported HTTPS video URL: ${url}`);
  return u.hostname.match(supportedHost)[1];
}

function publicLink(input) {
  const host = platform(input), url = new URL(input);
  const youtubeId = host === 'youtu.be' ? url.pathname.slice(1)
    : host === 'youtube.com' && (url.pathname.match(/^\/shorts\/([\w-]+)\/?$/)?.[1] ?? url.searchParams.get('v'));
  if (youtubeId && /^[\w-]+$/.test(youtubeId)) return 'https://www.youtube.com/watch?v=' + youtubeId;
  url.search = '';
  url.hash = '';
  if (host === 'instagram.com' || (host === 'tiktok.com' && /^\/@[\w.-]+\/video\/\d+\/?$/.test(url.pathname))) url.hostname = 'www.' + host;
  return url.href;
}

const strictTransportArgs = [
  '--no-plugin-dirs', '--downloader', 'native',
  '--plugin-dirs', fileURLToPath(new URL('./yt-dlp-plugins/', import.meta.url)),
  '--use-postprocessor', 'AnalyzeStrictCookies:when=pre_process',
];

export function downloaderArgs(options, url) {
  if (options.some((arg) => /^--(?:no-)?cookies?(?:[-=]|$)/i.test(arg))) throw new Error('cookie options are forbidden');
  const host = platform(url);
  const youtube = host === 'youtube.com' || host === 'youtu.be';
  return ['--ignore-config', ...(youtube ? ['--js-runtimes', 'node', '--remote-components', 'ejs:github'] : []),
    ...options, ...strictTransportArgs,
    '--', new URL(url).href];
}

const publicTransport = (url, options) => run('yt-dlp', downloaderArgs(options, url));

// Each numeric observation names a field. Keep coercion at upstream parsers, before validation.
const NUMBER_FIELDS = {
  count: { min: 0, max: 100e9, integer: true },
  medianCount: { min: 0, max: 100e9 },
  posts: { min: 0, max: 30, integer: true },
  duration: { min: 0.001, max: 86400 },
  time: { min: 0, max: 86400 },
  fps: { min: 0.01, max: 1000 },
  shots: { min: 1, max: 86400, integer: true },
  rate: { min: 0, max: 100 },
  age: { min: 0, max: 366 * 100, integer: true },
  wpm: { min: 1, max: 1000 },
  ratio: { min: 0, max: 100e9 },
  timestamp: { min: 1, max: 4102444799, integer: true },
};

export function numericEvidence(source, value, kind, approximate = false) {
  const { min, max, integer } = NUMBER_FIELDS[kind];
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
    && (!integer || Number.isSafeInteger(value)) ? { source, value, approximate } : null;
}
export const numberFrom = (...args) => numericEvidence(...args)?.value ?? null;

export function calendarDate(value, { platform = false } = {}) {
  if (typeof value !== 'string') return null;
  const date = value.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || (platform && (date < '2005-01-01' || date > '2099-12-31'))) return null;
  const timestamp = Date.parse(date);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === date ? date : null;
}

const YOUTUBE_SHORT_MAX_SECONDS = 180;
export const MIN_COMPARISON_PEERS = 5;

// Compare the same platform and feed format, with at least five usable peers. For YouTube,
// a target needs verified Shorts-list membership and portrait/square playback of at most 180 s;
// a peer must be from that list and have a verified listing duration within the same limit.
export function comparisonEligible({ platform, format, duration, width, height, peers, knownShort, playback = false }) {
  if (numberFrom('baseline.posts', peers, 'posts') == null || peers < MIN_COMPARISON_PEERS) return false;
  if (platform === 'Youtube') return format === 'short' && knownShort === true
    && numberFrom('duration', duration, 'duration') != null && duration <= YOUTUBE_SHORT_MAX_SECONDS
    && (!playback || (Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0))
    && !(width > height);
  return (platform === 'Instagram' && format === 'reel') || (platform === 'TikTok' && format === 'video');
}

export const comparisonFormat = (platform) => ({ Youtube: 'short', Instagram: 'reel', TikTok: 'video' })[platform];

export function viewMultiple(views, median) {
  const count = numberFrom('stats.views', views, 'count');
  const usual = numberFrom('baseline.median_views', median, 'medianCount');
  return count != null && usual > 0 ? numberFrom('stats.views / baseline.median_views', count / usual, 'ratio') : null;
}

export const playbackDuration = (video) => numberFrom('media_duration', video.media_duration, 'duration')
  ?? numberFrom('duration', video.duration, 'duration');

export function viewCount(video, field = 'views') {
  return numericEvidence('stats.' + field, video.stats?.[field], 'count', video.stats?.approximate_counts?.includes(field));
}

export function metricRate(count, views) {
  return count != null && views > 0 ? numberFrom('public counts / matching public view or play count', count / views * 100, 'rate') : null;
}

export function countAge(video) {
  const upload = calendarDate(video.upload_date, { platform: true });
  const capture = calendarDate(video.fetched_at, { platform: true });
  if (!upload || !capture) return null;
  return numberFrom('fetched_at minus upload_date', (Date.parse(capture) - Date.parse(upload)) / 864e5, 'age');
}

export const tinyMultiple = (multiple) => multiple > 0 && multiple < 0.01 ? '<0.01' : null;

export function shotEvidence(video) {
  const duration = playbackDuration(video), cuts = video.shots?.cuts;
  if (!duration || !Array.isArray(cuts) || !cuts.every((time, i) => numberFrom('shots.cuts[]', time, 'time') != null
    && time > (cuts[i - 1] ?? 0) && time < duration)) return { cuts: null, shots: null, average: null };
  const shots = numberFrom('shots.cuts.length plus one', cuts.length + 1, 'shots');
  return { cuts, shots, average: shots == null ? null : duration / shots };
}

export function frameEvidence(video, kind) {
  const frames = video.frames?.[kind], duration = playbackDuration(video);
  const times = frames?.times, max = kind === 'hook' ? 6 : 48;
  if (kind === 'sheet' && frames?.presentation_timestamps !== true) return null;
  return duration && Array.isArray(times) && times.length && times.length <= max
    && times.every((time, i) => numberFrom('frames.' + kind + '.times[]', time, 'time') != null
      && time < duration && time >= (times[i - 1] ?? 0)) ? times : null;
}

export function framedShots(cuts, duration, times) {
  if (!cuts || !times || !duration) return null;
  const edges = [0, ...cuts, duration];
  return edges.slice(0, -1).filter((edge, i) => times.some((time) => time >= edge && time < edges[i + 1])).length;
}

export function parseVtt(text) {
  const cues = [], said = [];
  let prevEnd = 0, previousTimed = false;
  const ts = (s) => s.replace(',', '.').split(':').reduce((a, p) => a * 60 + Number(p), 0);
  for (const block of text.replace(/\r/g, '').split(/\n\n+/)) {
    const lines = block.split('\n');
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) continue;
    const [a, b] = lines[i].split('-->').map((s) => ts(s.trim().split(' ')[0]));
    const body = lines.slice(i + 1), timed = body.some((line) => /<\d{2}:\d{2}(?::\d{2})?\.\d{3}>/.test(line));
    let w = body.map(clean).join(' ').split(' ').filter(Boolean);
    if (!w.length || !Number.isFinite(a) || !Number.isFinite(b) || b < a) continue;
    const prev = cues.at(-1);
    const overlap = a < prevEnd;
    // Overlapping cues or inline word timestamps can identify rolling captions.
    // Consecutive ordinary subtitle cues may contain genuine repeated speech.
    if (!prev || a - prevEnd > 0.5 || !(overlap || timed || previousTimed)) said.length = 0;
    else {
      let k = Math.min(w.length, said.length);
      while (k > 0 && said.slice(-k).join(' ') !== w.slice(0, k).join(' ')) k--;
      w = w.slice(k);
      if (!w.length) { previousTimed = timed; prev.end = Math.max(prev.end, +b.toFixed(2)); prevEnd = Math.max(prevEnd, b); continue; }
    }
    said.push(...w);
    previousTimed = timed;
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
    if (cur && w.start - cur.end < 0.5 && cur.n < 8) { cur.text += ' ' + w.w.trim(); cur.end = Math.max(cur.end, w.end); cur.n++; }
    else out.push({ start: w.start, end: w.end, text: w.w.trim(), n: 1 });
  }
  return out.map(({ n, ...l }) => l);
}

const stage = /\s*(?:(?:(?:background|upbeat|soft|dramatic|instrumental|tense|ominous|gentle|classical|cheerful|ambient|sad|slow|fast) )?music(?: playing| fades? (?:in|out))?|applause|clapping|laugh(?:s|ter|ing)?|cheering|sighs?|gasps?|silence|inaudible|crosstalk|sound effects?|beep(?:s|ing)?)\s*/i;
const stageCue = new RegExp(`\\[` + stage.source + `\\]|\\(` + stage.source + `\\)|[♪♫]+`, 'gi');

export function spokenLines(transcript, duration = Infinity) {
  return transcript.flatMap(({ text, start, end }) => {
    const spoken = String(text ?? '').replace(stageCue, ' ').trim();
    const words = spoken.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
    if (!words || numberFrom('transcript[].start', start, 'time') == null || numberFrom('transcript[].end', end, 'time') == null || start < 0 || start >= duration || end < start) return [];
    return [{ text: spoken, start, end: Math.min(end, duration), words }];
  });
}

export function validWordTimings(words) {
  return Array.isArray(words) && words.every((word, i) => typeof word?.w === 'string' && word.w.trim()
    && numberFrom('transcript_words[].start', word.start, 'time') != null
    && numberFrom('transcript_words[].end', word.end, 'time') != null
    && word.end >= word.start && (!i || word.start >= words[i - 1].start));
}

export function speechMetrics(transcript, mediaDuration, wordTimings, { known = true, cutoff = mediaDuration } = {}) {
  const exact = validWordTimings(wordTimings);
  const source = exact ? wordTimings.map(({ w, start, end }) => ({ text: w, start, end })) : transcript;
  const lines = spokenLines(source, cutoff ?? Infinity);
  const words = lines.reduce((total, line) => total + line.words, 0);
  const start = Math.min(...lines.map((line) => line.start)), end = Math.max(...lines.map((line) => line.end));
  const span = end - start;
  const hasUnknownPace = mediaDuration == null && source.some((line) => line.end > cutoff);
  const opening = lines.reduce((total, line) => total + (line.start >= 3 ? 0 : exact ? line.words
    : line.words * Math.min(1, (3 - line.start) / Math.max(line.end - line.start, 0.01))), 0);
  return { words: known ? words : null, speech_span: span > 0 ? { start, end } : null,
    wpm: span > 0 && !hasUnknownPace ? numberFrom('timed words / speech span', Math.round(words * 60 / span), 'wpm') : null,
    first_word_s: lines.length ? start : null, words_first_3s: lines.length ? Math.round(opening) : null };
}

const ptsSeconds = (time, start) => +(time - start).toFixed(6);

function probeMedia(mp4) {
  const { format, streams } = JSON.parse(run('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'format=start_time,duration:stream=avg_frame_rate,width,height', '-of', 'json', mp4]));
  const [frames, seconds] = streams?.[0]?.avg_frame_rate?.split('/').map(Number) ?? [];
  const averageFps = frames / seconds;
  const reported = Number(format?.duration);
  return { start: Number(format?.start_time) || 0, duration: numberFrom('ffprobe format.duration', reported, 'duration'),
    width: streams?.[0]?.width, height: streams?.[0]?.height,
    averageFps: numberFrom('ffprobe stream.avg_frame_rate', averageFps, 'fps') };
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
    for (let k = 0; k < n; k++) t.push(a + ((k + 0.5) * (b - a)) / n);
  }
  return t.length <= max ? t : Array.from({ length: max }, (_, i) => t[Math.round((i * (t.length - 1)) / (max - 1))]);
}

export function nearestOpeningFrames(sourceTimes, duration) {
  const picked = [];
  for (let target = 0; target < Math.min(duration, OPENING_WINDOW_SECONDS); target += 0.5) {
    let best = null, distance = Infinity;
    for (const [index, time] of sourceTimes.entries()) {
      if (!(time >= 0 && time < duration)) continue;
      const delta = Math.abs(Math.round((time - target) * 1e6));
      if (delta < distance) { best = { index, time }; distance = delta; }
    }
    if (best) picked.push(best);
  }
  return picked;
}

function presentationTimes(mp4, start) {
  const log = run('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'frame=best_effort_timestamp_time', '-of', 'compact=p=1:nk=0', mp4]);
  return log.split('\n').filter((line) => /^frame(?:\||$)/.test(line)).map((line) => {
    const value = line.match(/\bbest_effort_timestamp_time=([^|]+)/)?.[1];
    return ptsSeconds(Number(value), start);
  });
}

function writeFrameTiles(mp4, picks, dir, name, cols) {
  const rows = Math.ceil(picks.length / cols);
  const grid = `tile=${cols}x${rows}`;
  const indices = [...new Set(picks.map((p) => p.index))];
  const select = `select='${indices.map((i) => `eq(n,${i})`).join('+')}',scale=240:-2`;
  const out = path.join(dir, name + '.jpg');
  if (indices.length === picks.length) {
    run('ffmpeg', ['-loglevel', 'error', '-y', '-i', mp4, '-map', '0:v:0', '-vf', `${select},${grid}`, '-frames:v', '1', out]);
  } else {
    const tmp = fs.mkdtempSync(path.join(dir, '.hook-'));
    try {
      const numbered = (prefix, i) => path.join(tmp, `${prefix}-${String(i + 1).padStart(3, '0')}.png`);
      run('ffmpeg', ['-loglevel', 'error', '-y', '-i', mp4, '-map', '0:v:0', '-vf', select, '-fps_mode', 'passthrough',
        '-frames:v', String(indices.length), path.join(tmp, 'source-%03d.png')]);
      for (const [i, p] of picks.entries()) fs.copyFileSync(numbered('source', indices.indexOf(p.index)), numbered('tile', i));
      run('ffmpeg', ['-loglevel', 'error', '-y', '-i', path.join(tmp, 'tile-%03d.png'), '-vf', grid, '-frames:v', '1', out]);
    } finally { fs.rmSync(tmp, { recursive: true }); }
  }
}

export function selectSheetFrames(times, cuts, dur) {
  const edges = [0, ...cuts, dur];
  return sheetTimes(cuts, dur).flatMap((target) => {
    const shot = edges.findIndex((edge, i) => edge <= target && target < edges[i + 1]);
    let best = null;
    for (const [index, time] of times.entries()) {
      if (!(time >= edges[shot] && time < edges[shot + 1])) continue;
      if (!best || Math.abs(time - target) < Math.abs(best.time - target)) best = { index, time };
    }
    return best ? [best] : [];
  });
}

function frames(mp4, cuts, dur, start, dir) {
  const times = presentationTimes(mp4, start);
  const opening = nearestOpeningFrames(times, dur);
  const sheet = selectSheetFrames(times, cuts, dur);
  if (!opening.length || !sheet.length) throw new Error('no timestamped frames inside playback');
  writeFrameTiles(mp4, opening, dir, 'hook', 6);
  writeFrameTiles(mp4, sheet, dir, 'sheet', 8);
  return { hook: { every_s: 0.5, frames: opening.length, times: opening.map((p) => p.time) },
    sheet: { cols: 8, times: sheet.map((p) => p.time), presentation_timestamps: true } };
}

// TikTok uses zero as a missing-count sentinel on its flat list. Instagram reports actual zero plays.
export const eligiblePeer = (entry, targetId, nowSec, observedZeros) => String(entry.id) !== String(targetId)
  && numberFrom('view_count', entry.view_count, 'count') != null && entry.view_count >= (observedZeros ? 0 : 1)
  && !freshPost(entry, nowSec);

export function freshPost(entry, nowSec) {
  const timestamp = numberFrom('entry.timestamp', entry.timestamp, 'timestamp');
  return timestamp != null && nowSec - timestamp < 3 * 86400;
}

export function baselineStats(entries, targetId, nowSec, views, { observedZeros = false } = {}) {
  const ok = entries.filter((e) => eligiblePeer(e, targetId, nowSec, observedZeros)).slice(0, 30);
  if (ok.length < MIN_COMPARISON_PEERS) return null;
  const med = (xs) => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const mv = med(ok.map((e) => e.view_count));
  // A rate needs at least 5 posts that report the count; missing counts stay missing, not 0%.
  const rate = (k, dp) => {
    const xs = ok.filter((e) => !e.approximate_counts?.includes(k))
      .map((e) => metricRate(numberFrom(k, e[k], 'count'), e.view_count)).filter((value) => value != null);
    return xs.length >= MIN_COMPARISON_PEERS ? +med(xs).toFixed(dp) : null;
  };
  const validTime = (entry) => numberFrom('entry.timestamp', entry.timestamp, 'timestamp');
  const dated = ok.map(validTime).filter((time) => time != null);
  const durs = ok.map((e) => numberFrom('entry.duration', e.duration, 'duration')).filter((duration) => duration != null);
  const times = entries.map(validTime).filter((time) => time != null), span = (Math.max(...times) - Math.min(...times)) / (7 * 86400);
  const url = (e) => [e.webpage_url, e.url].find((u) => /^https:\/\//.test(String(u))) ?? null;
  return { posts: ok.length, median_views: mv, median_like_pct: rate('like_count', 2),
    multiple: viewMultiple(views, mv), from: dated.length ? new Date(Math.min(...dated) * 1000).toISOString().slice(0, 10) : null,
    median_comment_pct: rate('comment_count', 3), median_share_pct: rate('repost_count', 3), median_save_pct: rate('save_count', 3),
    median_duration_s: durs.length >= 5 ? med(durs) : null,
    posts_per_week: times.length >= 5 && span > 0 ? +((times.length - 1) / span).toFixed(1) : null,
    // The creator's other recent hits (2x their median or more): a free outlier list for ideas.
    outliers: ok.filter((e) => mv > 0 && e.view_count >= 2 * mv).sort((a, b) => b.view_count - a.view_count).slice(0, 5)
      .map((e) => ({ id: String(e.id), title: String(e.title || e.description || '').slice(0, 160), url: url(e), views: e.view_count, multiple: viewMultiple(e.view_count, mv),
        date: validTime(e) != null ? new Date(e.timestamp * 1000).toISOString().slice(0, 10) : null })) };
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
      const listing = JSON.parse(publicTransport(list, ['--flat-playlist', '--playlist-items', '1:30', '-J']));
      const entries = listing.entries || [];
      const good = (xs) => xs.filter((x) => x.view_count > 0).length;
      if (good(entries) > good(best.entries)) best = { entries, creator_handle: channelCreator(listing) };
      if (best.entries.length && good(best.entries) >= 0.8 * best.entries.length) break;
    } catch { /* retry */ }
  }
  return best;
}

export { YOUTUBE_SHORT_MAX_SECONDS };
export function isYoutubeShort(info, entries, duration, peers = MIN_COMPARISON_PEERS) {
  return comparisonEligible({ platform: 'Youtube', format: 'short', duration, width: info.width, height: info.height,
    peers, playback: true, knownShort: entries.some((entry) => String(entry?.id) === String(info.id)) });
}

export function listingPeers(entries, platform) {
  const format = comparisonFormat(platform);
  return entries.filter(({ duration, width, height }) => comparisonEligible({
    platform, format, duration, width, height, knownShort: true, peers: MIN_COMPARISON_PEERS,
  }));
}

function baseline(info, media) {
  const platform = info.extractor_key, format = comparisonFormat(platform);
  if (platform === 'Youtube' && !comparisonEligible({ platform, format, ...media, knownShort: true, playback: true, peers: MIN_COMPARISON_PEERS }))
    return { error: media.duration > YOUTUBE_SHORT_MAX_SECONDS ? 'YouTube video exceeds Shorts length' : 'YouTube Shorts playback was not verified' };
  const list = channelUrl(info);
  if (!list) return { error: `no channel list for ${platform}` };
  const { entries } = channelListing(list);
  if (!entries.length) return { error: 'channel list fetch failed' };
  if (platform === 'Youtube' && !isYoutubeShort({ ...info, ...media }, entries, media.duration)) return { error: 'not confirmed as a YouTube Short' };
  const peers = listingPeers(entries, platform);
  return { ...(baselineStats(peers, info.id, Date.now() / 1000, info.view_count) ?? { error: 'fewer than 5 usable posts' }), format };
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
    if (name === 'views' && found) {
      result.views_source = found.views_source ?? (found === grid ? 'Instagram public Reels grid' : undefined);
      result.view_metric = found.view_metric;
      result.view_observations = { page: info.view_observations, grid: grid?.view_observations };
    }
  }
  return { ...result, ...(approximate_counts.length ? { approximate_counts } : {}), ...(unreadable_counts.length ? { unreadable_counts } : {}) };
}

export function instagramComparison(info, reels, nowSec) {
  const counts = instagramCounts(info, reels.find((r) => r.id === info.id));
  const usable = reels.filter((r) => r.pinned !== true);
  const matching = usable.filter((r) => !counts.view_metric || r.view_metric === counts.view_metric);
  const peers = matching.filter((r) => !r.approximate_counts?.includes('view_count'));
  const peerMetric = counts.view_metric ?? peers[0]?.view_metric;
  const sameField = peers.filter((r) => r.view_metric === peerMetric);
  const exactViews = counts.approximate_counts?.includes('views') ? null : counts.views;
  const usual = baselineStats(sameField, info.id, nowSec, exactViews, { observedZeros: true });
  return {
    ...counts, baseline: usual ? {
      ...usual, format: 'reel', source: 'Instagram public Reels grid',
      view_metric: peerMetric,
      undated_posts: sameField.filter((r) => eligiblePeer(r, info.id, nowSec, true) && r.timestamp == null).length,
      unknown_pin_posts: sameField.filter((r) => eligiblePeer(r, info.id, nowSec, true) && r.pinned == null).length,
      ...(usual.median_views === 0 ? { error: 'the median peer view count is zero' }
        : exactViews == null ? { error: 'exact reel view count unavailable from public sources' } : {}),
    } : { error: 'fewer than 5 usable peers on the public Reels grid' },
  };
}

async function viewComparison(info, grids, media) {
  if (info.extractor_key !== 'Instagram') return { views: info.view_count, likes: info.like_count, comments: info.comment_count, baseline: baseline(info, media) };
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
  if (!validWordTimings(words)) throw new Error('invalid transcriber output: expected ordered timestamped words');
  fs.unlinkSync(output);
  return { transcript: wordsToLines(words), transcript_words: words, transcript_source: words.length ? 'local transcriber' : 'none: local transcriber found no words' };
}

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
    transcript_note = downloadWithCaptions((subs) => publicTransport(url, [...args, ...subs]), youtube);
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
  const { transcript, transcript_source, transcript_words } = readTranscript(dir, mp4, transcribe);

  const media = probeMedia(mp4);
  const platformDuration = numberFrom('duration', info.duration, 'duration');
  const playback = media.duration ?? platformDuration;
  if (!playback) throw new Error('video duration is unavailable');
  const cuts = shotCuts(mp4, media.start).filter((time) => time < playback);
  const fr = frames(mp4, cuts, playback, media.start, dir);
  const { views, likes, comments, baseline: usual, ...countEvidence } = await viewComparison(info, grids, media);
  const v = numberFrom('stats.views', views, 'count');
  const video = {
    // yt-dlp's canonical link drops share-tracking parameters (?igsh=, ?_t=) that identify whoever shared it.
    url: publicLink(info.webpage_url || url), id: String(info.id), platform: info.extractor_key, uploader: info.uploader || info.channel, uploader_url: info.uploader_url || info.channel_url,
    creator_handle: creatorHandle(info),
    upload_date: info.upload_date, duration: playback, platform_duration: platformDuration, media_duration: media.duration, media_width: media.width, media_height: media.height, media_average_fps: media.averageFps, caption: info.description || info.title,
    stats: { views: v, likes: numberFrom('like_count', likes, 'count'), comments: numberFrom('comment_count', comments, 'count'),
      ...countEvidence, shares: numberFrom('repost_count', info.repost_count, 'count'), saves: numberFrom('save_count', info.save_count, 'count') },
    followers: numberFrom('channel_follower_count', info.channel_follower_count, 'count'), fetched_at: new Date().toISOString().slice(0, 10),
    sound: info.track ? { track: info.track, artist: [].concat(info.artists ?? info.artist ?? []).join(', ') || null } : null,
    baseline: usual, promo_signals: promoSignals(info.description || info.title),
    shots: { count: cuts.length + 1, avg_len_s: +(playback / (cuts.length + 1)).toFixed(2), cuts },
    frames: fr, transcript_source: !transcript.length && transcript_note ? `none: ${transcript_note}` : transcript_source,
    transcript_note, transcript, transcript_words, ...speechMetrics(transcript, media.duration, transcript_words,
      { known: transcript.length > 0, cutoff: playback }),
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
const reports = ['report.html', 'metrics.csv', 'cheatsheet.html'];
const exists = (file) => fs.lstatSync(file, { throwIfNoEntry: false });
const statePath = (dir) => path.join(dir, 'fetch-results.json');

export function readFetchResults(dir) {
  return exists(statePath(dir)) ? JSON.parse(fs.readFileSync(statePath(dir), 'utf8')) : [];
}

function saveFetchResults(dir, attempts) {
  const staged = fs.mkdtempSync(path.join(dir, '.fetch-results-'));
  try {
    const file = path.join(staged, 'state.json');
    fs.writeFileSync(file, JSON.stringify(attempts, null, 2) + '\n');
    fs.renameSync(file, statePath(dir));
  } finally {
    fs.rmSync(staged, { recursive: true, force: true });
  }
}

// The fetch and render CLIs share this lock so they cannot publish over each other.
export function lockRun(dir) {
  const lock = path.join(dir, '.analyze-lock');
  fs.mkdirSync(lock);
  return () => fs.rmdirSync(lock);
}

// Move any previous shareable files out of their public paths before starting a new fetch.
// A failed fetch leaves its attempt status and the old evidence available for inspection.
function retireReports(dir) {
  const seen = reports.filter((name) => exists(path.join(dir, name)));
  if (!seen.length) return;
  const previous = fs.mkdtempSync(path.join(dir, '.previous-results-'));
  const moved = [];
  try {
    for (const name of seen) {
      if (exists(path.join(dir, name))?.isDirectory()) throw new Error(name + ' is a directory');
      fs.renameSync(path.join(dir, name), path.join(previous, name));
      moved.push(name);
    }
  } catch (error) {
    for (const name of moved) fs.renameSync(path.join(previous, name), path.join(dir, name));
    fs.rmdirSync(previous);
    throw error;
  }
}

// Stage the entire set first. On ordinary write/rename errors restore every completed
// replacement to its old content. The caller holds the run lock throughout publication.
export function publishReportFiles(dir, contents, force) {
  if (!force && exists(path.join(dir, reports[0]))) throw new Error('report.html exists; use --force to replace it');
  const staged = fs.mkdtempSync(path.join(dir, '.render-'));
  const published = [];
  let keepBackups = false;
  try {
    for (const [i, name] of reports.entries()) {
      const file = path.join(dir, name), old = exists(file);
      if (old?.isDirectory()) throw new Error(name + ' exists and is a folder');
      if (old?.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(file), path.join(staged, 'old-' + name));
      else if (old) fs.copyFileSync(file, path.join(staged, 'old-' + name));
      fs.writeFileSync(path.join(staged, name), contents[i]);
    }
    for (const name of reports) {
      fs.renameSync(path.join(staged, name), path.join(dir, name));
      published.push(name);
    }
  } catch (error) {
    try {
      for (const name of published.reverse()) {
        const backup = path.join(staged, 'old-' + name), dest = path.join(dir, name);
        if (exists(backup)) fs.renameSync(backup, dest);
        else fs.unlinkSync(dest);
      }
    } catch (rollback) {
      // Retain the originals if an independent filesystem error also prevents rollback.
      keepBackups = true;
      throw new AggregateError([error, rollback], 'Report publication and restoration failed; backups are in ' + staged);
    }
    throw error;
  } finally {
    if (!keepBackups) fs.rmSync(staged, { recursive: true, force: true });
  }
}

if (isMain()) {
  let args;
  try { args = parseArgs(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(2); }
  const { outDir, urls, opts } = args;
  fs.mkdirSync(outDir, { recursive: true });
  let unlock;
  try {
    unlock = lockRun(outDir);
    const previous = readFetchResults(outDir);
    const requested = new Map(urls.map((input) => {
      const url = publicLink(input);
      return [url, { input, id: previous.find((attempt) => attempt.url === url)?.id }];
    }));
    const attempts = [...previous.filter((attempt) => !requested.has(attempt.url)),
      ...[...requested].map(([url, { id }]) => ({ url, id, status: 'pending' }))];
    retireReports(outDir);
    saveFetchResults(outDir, attempts);
    const grids = new Map();
    let failed = 0;
    for (const attempt of attempts.filter((item) => item.status === 'pending' && requested.has(item.url))) {
      try {
        const v = await one(requested.get(attempt.url).input, outDir, opts, grids);
        Object.assign(attempt, { status: 'ok', id: v.id });
        console.log(`${v.id}	${v.uploader}	${v.stats.views ?? '?'} ${v.stats.view_metric ?? 'views'}	${v.baseline.multiple ?? '?'}x usual	${v.transcript_source}	${v.shots.count} shots`);
      } catch (error) {
        failed++;
        const reason = error.message.replace(/https?:\/\/[^\s"'<>]+/g, (value) => value.split(/[?#]/, 1)[0])
          .replaceAll(outDir, '[run folder]');
        Object.assign(attempt, { status: 'failed', reason });
        console.error(`FAILED ${attempt.url}: ${attempt.reason}`);
      }
      saveFetchResults(outDir, attempts);
    }
    process.exitCode = batchStatus(failed, requested.size);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    unlock?.();
  }
}
