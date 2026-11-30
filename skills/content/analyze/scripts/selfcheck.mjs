#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { channelCreator, instagramComparison, listingPeers, parseArgs, parseVtt,
  readTranscript, run, speechMetrics } from './fetch.mjs';
import { check, cheatsheet, csv, load, metrics, render } from './render.mjs';
import { parseInstagramReel, parseInstagramReels } from './instagram.mjs';
import { profileList, rank } from './scout.mjs';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'analyze-check-'));
const tests = new Map(), test = (name, verify, tools = []) => tests.set(name, { verify, tools });
const json = (dir, name) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
const write = (dir, name, value) => fs.writeFileSync(path.join(dir, name), JSON.stringify(value));
const work = (name) => fs.mkdtempSync(path.join(temp, name + '-'));
const cli = (name, args, options) => spawnSync(process.execPath, [fileURLToPath(new URL(name + '.mjs', import.meta.url)), ...args], { encoding: 'utf8', ...options });
const ok = (result) => assert.equal(result.status, 0, result.stderr);
const mediaTools = ['ffmpeg', 'ffprobe'];
const media = (name, input, options = []) => {
  const file = path.join(temp, name + '.mp4');
  run('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', input, ...options, '-c:v', 'libx264', '-threads', '1', file]);
  return file;
};
function preload(source) {
  const file = path.join(work('preload'), 'fixture.mjs');
  fs.writeFileSync(file, `import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module';\n${source}\nsyncBuiltinESMExports();\n`);
  return { env: { ...process.env, NODE_OPTIONS: '--import=' + pathToFileURL(file).href } };
}

const visual = { topic: 'A desk', format: 'Demo', idea: 'Show the setup', layout: 'Hands in frame',
  hook: { visual: 'Hands at a desk' }, structure: [{ t: '0:00-0:01', beat: 'Hands move' }] };
const photo = { id: 'clip', url: 'https://www.youtube.com/watch?v=clip', platform: 'Youtube', duration: 3,
  media_duration: 3, media_width: 64, media_height: 96, stats: { views: 400, likes: 50 }, transcript: [], shots: { cuts: [0.5] } };
const analysis = (...ids) => ({ videos: Object.fromEntries(ids.map((id) => [id, visual])) });
const table = (text) => {
  const [columns, ...lines] = text.trimEnd().replace(/^\uFEFF/, '').split('\n').map((line) => line.split(','));
  return Object.fromEntries(lines.map((line) => [line[0], Object.fromEntries(columns.map((key, i) => [key, line[i]]))]));
};

function youtubeFixture(posts, entries = []) {
  return preload(`
    import cp from 'node:child_process';
    const realSpawn = cp.spawnSync;
    const posts = ${JSON.stringify(posts)};
    cp.spawnSync = (cmd, args, opts) => {
      if (cmd !== 'yt-dlp') return realSpawn(cmd, args, opts);
      if (args.includes('--flat-playlist')) return { status: 0, stdout: ${JSON.stringify(JSON.stringify({ entries }))} };
      const url = args.at(-1), post = posts[url];
      if (!post) throw Error('unexpected fixture URL ' + url);
      if (post.error) return { status: 1, stderr: post.error };
      if (post.limited && args.includes('--write-subs') && args.includes('--write-auto-subs')) return { status: 1, stderr: 'Unable to download video subtitles: HTTP Error 429' };
      if (post.limited && args.some((arg) => /^(--write-(?:auto-)?subs|--sub-(?:langs|format))$/.test(arg))) throw Error('retry still requests captions');
      const stem = args[args.indexOf('-o') + 1].replace('%(id)s.%(ext)s', post.id);
      const stdout = JSON.stringify({
        id: post.id, webpage_url: url, extractor_key: 'Youtube',
        uploader_id: '@source.name', duration: 3, view_count: 800, ...post.info
      });
      fs.copyFileSync(post.file, stem + '.mp4');
      if (post.captions) fs.writeFileSync(stem + '.en.vtt', post.captions);
      return { status: 0, stdout };
    };
  `);
}

const profile = 'https://www.instagram.com/alice';
const reelUrl = (id) => 'https://www.instagram.com/reel/' + id + '/';
const reelNode = (code, play_count, extra = {}) => ({ code, product_type: 'clips', play_count, like_count: 50, comment_count: 0, ...extra });
const relay = (key, records) => '<script type="application/json">' + JSON.stringify(records.map((record) => ({ [key]: record }))) + '</script>';
const profilePage = (nodes) => relay('xig_user_by_username', [
  { pk: 'other', username: 'bob', polaris_clips_connection: { edges: [{ node: reelNode('wrong', 9) }] } },
  { pk: 'owner', username: 'Alice' }, { pk: 'owner', polaris_clips_connection: { edges: nodes.map((node) => ({ node })) } },
]);
const reelPage = (id, metadata = {}) => relay('xig_polaris_media', [{ code: id, if_not_gated_logged_out: {
  product_type: 'clips', user: { username: 'Alice', full_name: 'Stage Name' },
  video_versions: [{ url: 'https://video.cdninstagram.com/clip.mp4' }], ...metadata,
} }]);
function instagramFixture(pages, file) {
  return preload(`
    import https from 'node:https';
    import timers from 'node:timers/promises';
    import { EventEmitter } from 'node:events';
    import { Readable } from 'node:stream';
    const pages = ${JSON.stringify(pages)};
    timers.setTimeout = async () => {};
    https.get = (url, { headers }, callback) => {
      if (Object.keys(headers).some((header) => /^(cookie|authorization)$/i.test(header))) throw Error('private header');
      const target = new URL(url);
      const [status, body] = target.hostname === 'video.cdninstagram.com'
        ? [200, fs.readFileSync(${JSON.stringify(file ?? '')})] : pages[target.pathname]?.shift() ?? [404, ''];
      queueMicrotask(() => callback(Object.assign(Readable.from([body]), { statusCode: status, headers: { 'set-cookie': ['guest=1'] } })));
      return Object.assign(new EventEmitter(), { setTimeout() {} });
    };
  `);
}

test('instagram-scout', () => {
  const result = cli('scout', [profile], instagramFixture({ '/alice/reels/': [[200, profilePage([
    reelNode('older', '1.2K', { taken_at: 1700000000 }), reelNode('pinned', 800, { clips_tab_pinned_user_ids: ['owner'] }),
    reelNode('newer', 500, { taken_at: 1700000100, clips_tab_pinned_user_ids: ['other'] }),
    reelNode('hidden', 900, { like_and_view_counts_disabled: true, taken_at: 1700000001 }),
  ])]] }));
  ok(result);
  const [, ...rows] = result.stdout.trim().split('\n');
  assert.deepEqual(rows.slice(0, 4).map((line) => line.split('\t').slice(0, 4)), [
    [reelUrl('newer'), '500', '50', '0'], [reelUrl('hidden'), '', '', '0'],
    [reelUrl('older'), '~1200', '50', '0'], [reelUrl('pinned'), '800', '50', '0'],
  ]);
  assert.equal(JSON.parse(rows.at(-1)).creator_handle, 'Alice');
});

test('instagram-report', () => {
  const dir = work('instagram'), file = media('reel', 'color=s=32x48:r=4:d=3');
  const now = Math.floor(Date.now() / 1000);
  const grid = profilePage([
    reelNode('clip', 900, { taken_at: 1700000000 }), reelNode('rounded', '1K'),
    ...[0, 100, 200, 300].map((count) => reelNode('peer' + count, count)),
    reelNode('peer400', 400), reelNode('fresh', 9000, { taken_at: now - 10 }),
    reelNode('pinned', 9000, { clips_tab_pinned_user_ids: ['owner'] }),
    reelNode('another-metric', null, { view_count: 9900 }),
  ]);
  const options = instagramFixture({
    '/reel/clip/': [[200, reelPage('clip', { like_count: 44 })]],
    '/reel/rounded/': [[200, reelPage('rounded', { play_count: '1K' })]],
    '/alice/reels/': [[503, 'temporary'], [200, grid]],
  }, file);
  const result = cli('fetch', [dir, '--keep', reelUrl('rounded'), reelUrl('clip').slice(0, -1)], options);
  ok(result);
  assert.match(result.stdout, /~1000 plays/);
  const saved = json(dir, 'clip/video.json');
  assert.deepEqual([saved.creator_handle, saved.upload_date, saved.stats.views, saved.stats.likes, saved.stats.comments], ['Alice', '2023-11-14', 900, 44, 0]);
  assert.deepEqual([saved.baseline.posts, saved.baseline.median_views, saved.baseline.multiple], [5, 200, 4.5]);
  assert.ok(fs.existsSync(path.join(dir, 'clip/clip.mp4')));
  write(dir, 'analysis.json', analysis('clip', 'rounded'));
  ok(cli('render', [dir]));
  const html = fs.readFileSync(path.join(dir, 'report.html'), 'utf8');
  assert.match(html, /class="board"[^]*?4\.5×[^]*?900 plays · usual 200 plays[^]*?<\/section>/);
  assert.match(html, /@Alice · Nov 14, 2023/);
  const rows = table(fs.readFileSync(path.join(dir, 'metrics.csv'), 'utf8'));
  assert.deepEqual([rows.clip.plays, rows.clip.usual_count, rows.clip.multiple, rows.clip.likes, rows.clip.comments, rows.clip.wpm], ['900', '200', '4.5', '44', '0', '']);
  assert.deepEqual([rows.rounded.plays, rows.rounded.upload_date, rows.rounded.multiple], ['1000', '', '']);
  const alias = 'https://WWW.INSTAGRAM.COM/reel/clip/?igsh=guest';
  const retry = cli('fetch', [dir, '--replace', alias], instagramFixture({ '/reel/clip/': [[503, 'temporary']] }));
  assert.equal(retry.status, 1, retry.stderr);
  const ledger = json(dir, 'fetch-results.json');
  assert.deepEqual(ledger.filter(({ url }) => url.includes('/reel/clip')).map(({ id, status }) => [id, status]), [['clip', 'failed']]);
  // Older ledgers can already contain both spellings.
  write(dir, 'fetch-results.json', [{ id: 'clip', url: reelUrl('clip'), status: 'ok' }, ...ledger]);
  assert.deepEqual(load(dir).vids.map(({ id }) => id), ['rounded']);
  ok(cli('render', [dir]));
  const csvLines = fs.readFileSync(path.join(dir, 'metrics.csv'), 'utf8').split('\n');
  assert.equal(csvLines.filter((line) => line.includes('/reel/clip')).length, 1);
  assert.equal(table(csvLines.join('\n')).clip.status, 'failed');

  const offGrid = work('off-grid');
  const peers = [100, 200, 300, 400, 500].map((count) => reelNode('peer' + count, count));
  peers.push(reelNode('recent', 2000));
  ok(cli('fetch', [offGrid, reelUrl('offgrid'), reelUrl('recent')], instagramFixture({
    '/reel/offgrid/': [[200, reelPage('offgrid', { view_count: 800, play_count: 1200 })]],
    '/reel/recent/': [[200, reelPage('recent', { taken_at: now - 60 })]],
    '/alice/reels/': [[200, profilePage(peers)]],
  }, file)));
  write(offGrid, 'analysis.json', analysis('offgrid', 'recent'));
  ok(cli('render', [offGrid]));
  const scored = table(fs.readFileSync(path.join(offGrid, 'metrics.csv'), 'utf8')).offgrid;
  assert.deepEqual([scored.views, scored.plays, scored.usual_count, scored.multiple], ['', '1200', '300', '4']);
  assert.match(fs.readFileSync(path.join(offGrid, 'report.html'), 'utf8'), /5 other reels.*unknown pin status/);
}, mediaTools);

test('instagram-counts', () => {
  assert.deepEqual(parseInstagramReels(profilePage([]), 'alice').reels, []);
  const { reels } = parseInstagramReels(profilePage([
    reelNode('clip', '1K', { view_count: '1,234' }),
    reelNode('hide', null, { view_count: 222, user: { user_dict: { views_on_grid_status: 'HIDE_VIEWS_ON_GRID' } } }),
    reelNode('bad', 'unknown'),
  ]), 'alice');
  assert.deepEqual(reels.map((r) => [r.view_count, r.view_metric]), [[1234, 'views'], [null, null], [null, null]]);
  assert.equal(instagramComparison({ id: 'clip', view_count: 4, view_metric: 'plays' }, reels, 100).views, 1234);
  assert.throws(() => parseInstagramReel(reelPage('clip', { video_versions: [{ url: 'https://elsewhere.example/clip.mp4' }] }), 'clip'), /no downloadable video/);
});

test('yt-download-and-rank', () => {
  const dir = work('youtube'), short = photo.url, long = 'https://www.youtube.com/watch?v=long', wide = 'https://www.youtube.com/watch?v=wide';
  const small = media('short', 'color=s=32x48:r=4:d=3');
  const longFile = media('long', 'color=s=32x48:r=1:d=181');
  const wideFile = media('wide', 'color=s=48x32:r=4:d=3');
  const guestMarker = 'synthetic-guest-cookie-marker';
  const peers = Array.from({ length: 5 }, (_, n) => ({ id: 'p' + n, view_count: 200, duration: 45 }));
  ok(cli('fetch', [dir, short, long, wide], youtubeFixture({
    [short]: { id: 'clip', file: small, limited: true, info: { channel_url: 'https://www.youtube.com/@source.name', cookies: guestMarker } },
    [long]: { id: 'long', file: longFile, info: { channel_url: 'https://www.youtube.com/@source.name' } },
    [wide]: { id: 'wide', file: wideFile, info: { channel_url: 'https://www.youtube.com/@source.name' } },
  }, [...peers, { id: 'clip', view_count: 800, duration: 3 }, { id: 'long', view_count: 800, duration: 3 }, { id: 'wide', view_count: 800, duration: 3 }])));
  const saved = json(dir, 'clip/video.json');
  assert.match(saved.transcript_note, /HTTP 429/);
  assert.equal(saved.creator_handle, 'source.name');
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) assert.ok(!fs.readFileSync(path.join(entry.parentPath, entry.name)).includes(guestMarker), entry.name);
  }
  assert.equal(json(dir, 'long/video.json').baseline.multiple, undefined);
  assert.equal(json(dir, 'wide/video.json').baseline.multiple, undefined);
  const oldLong = { ...json(dir, 'long/video.json'), baseline: saved.baseline };
  write(path.join(dir, 'long'), 'video.json', oldLong);
  write(dir, 'analysis.json', analysis('clip', 'long', 'wide'));
  ok(cli('render', [dir]));
  const rows = table(fs.readFileSync(path.join(dir, 'metrics.csv'), 'utf8'));
  assert.deepEqual([rows.clip.multiple, rows.clip.usual_count, rows.clip.rank, rows.long.usual_count, rows.long.multiple, rows.long.rank, rows.wide.multiple], ['4', '200', '1', '', '', '', '']);
  assert.deepEqual(listingPeers([...peers, { id: 'bad', duration: 181 }, { id: 'unknown' }], 'Youtube'), peers);
}, mediaTools);

test('frames-vfr', () => {
  const dir = work('frames'), file = media('reordered', 'testsrc2=s=64x96:r=1:d=5', [
    '-vf', "setpts='if(eq(N,4),10,2*N)'", '-fps_mode', 'vfr', '-x264-params', 'bframes=3:b-adapt=0:scenecut=0',
  ]);
  ok(cli('fetch', [dir, photo.url], youtubeFixture({ [photo.url]: { id: 'clip', file } })));
  const times = json(dir, 'clip/video.json').frames.hook.times;
  assert.deepEqual(times, [0, 0, 0, 2, 2, 2]);
  const pixels = (input, filter) => {
    const result = spawnSync('ffmpeg', ['-loglevel', 'error', '-i', input, '-vf', filter + ',scale=16:24,format=gray',
      '-frames:v', '1', '-threads', '1', '-f', 'rawvideo', '-']);
    ok(result);
    assert.equal(result.stdout.length, 16 * 24);
    return result.stdout;
  };
  const source = new Map([...new Set(times)].map((time) => [time, pixels(file, `select='eq(t,${time})'`)]));
  for (const [i, time] of times.entries()) {
    const tile = pixels(path.join(dir, 'clip/hook.jpg'), `crop=240:360:${i * 240}:0`);
    const difference = tile.reduce((sum, pixel, j) => sum + Math.abs(pixel - source.get(time)[j]), 0);
    assert.ok(difference / tile.length < 5, `tile ${i + 1} differs from the frame at ${time}s`);
  }
  write(dir, 'analysis.json', analysis('clip'));
  assert.match(render(dir), /opening frames at 0, 0, 0, 2, 2, 2 seconds/);
}, mediaTools);

test('last-shot', () => {
  const dir = work('sheet');
  const file = media('last-white', "color=black:s=64x96:r=25:d=1,drawbox=c=white:t=fill:enable='eq(n,24)'");
  ok(cli('fetch', [dir, photo.url], youtubeFixture({ [photo.url]: { id: 'clip', file } })));
  const video = json(dir, 'clip/video.json');
  assert.deepEqual(video.shots.cuts, [0.96]);
  assert.equal(video.frames.sheet.times.at(-1), 0.96);
  const crop = spawnSync('ffmpeg', ['-loglevel', 'error', '-i', path.join(dir, 'clip/sheet.jpg'),
    '-vf', 'format=gray,crop=1:1:360:90', '-threads', '1', '-f', 'rawvideo', '-']);
  ok(crop);
  assert.ok(crop.stdout[0] > 240, 'second tile must show the light last shot');
}, mediaTools);

test('speech', () => {
  const cue = (start, end, text) => `\n\n00:00:0${start}.000 --> 00:00:0${end}.000\n${text}`;
  const tx = parseVtt('WEBVTT' + cue(0, 1, '[Soft music]') + cue(2, 3, '<00:00:02.000>go now')
    + cue(3, 4, '<00:00:03.000>go now\nplease') + cue(5, 6, 'go now') + cue(6, 7, 'go now'));
  assert.deepEqual(tx.map((line) => line.text), ['[Soft music]', 'go now', 'please', 'go now', 'go now']);
  assert.deepEqual(speechMetrics(tx, 6.5), { words: 7, speech_span: { start: 2, end: 6.5 }, wpm: 93 });
  assert.equal(metrics({ ...photo, transcript: tx, media_duration: undefined, wpm: 300 }).wpm, null);
  const noise = { start: 0, end: 2, text: '[door slams]' };
  assert.deepEqual(speechMetrics([noise], 2), { words: null, speech_span: null, wpm: null });
  const speech = { start: 2, end: 4, text: 'yes (I mean it) [keys rattle]' };
  assert.deepEqual(speechMetrics([noise, speech, { ...noise, start: 4, end: 6 }], null, null, 4),
    { words: 4, speech_span: { start: 2, end: 4 }, wpm: 120 });
  const split = ['Hello', '[door', 'slams]', 'world'].map((text, i) => ({ text, start: 1 + i * 0.75, end: 1.75 + i * 0.75 }));
  const pace = { words: 2, speech_span: { start: 1, end: 4 }, wpm: 40 };
  assert.deepEqual(speechMetrics(split, 4), pace);
  assert.deepEqual(speechMetrics([], 4, split.map(({ text, ...timing }) => ({ w: text, ...timing }))), pace);
  // Opening cues from the YouTube audit’s public English caption track.
  const lines = ["Okay, we made it to Def Con, but we got", "lost. So, I don't know where we are.", "We're like so far from where we got to"];
  const rolling = parseVtt(`WEBVTT

00:00:00.880 --> 00:00:03.350 align:start position:0%
Okay,<00:00:01.080><c> we</c><00:00:01.160><c> made</c><00:00:01.320><c> it</c><00:00:01.440><c> to</c><00:00:01.960><c> Def</c><00:00:02.120><c> Con,</c><00:00:02.760><c> but</c><00:00:03.040><c> we</c><00:00:03.160><c> got</c>

00:00:03.350 --> 00:00:03.360 align:start position:0%
Okay, we made it to Def Con, but we got

00:00:03.360 --> 00:00:04.870 align:start position:0%
Okay, we made it to Def Con, but we got
lost.<00:00:03.760><c> So,</c><00:00:03.840><c> I</c><00:00:03.880><c> don't</c><00:00:04.000><c> know</c><00:00:04.040><c> where</c><00:00:04.160><c> we</c><00:00:04.240><c> are.</c>

00:00:04.870 --> 00:00:04.880 align:start position:0%
lost. So, I don't know where we are.

00:00:04.880 --> 00:00:06.190 align:start position:0%
lost. So, I don't know where we are.
We're<00:00:05.160><c> like</c><00:00:05.280><c> so</c><00:00:05.480><c> far</c><00:00:05.680><c> from</c><00:00:05.800><c> where</c><00:00:05.880><c> we</c><00:00:06.000><c> got</c><00:00:06.120><c> to</c>

00:00:06.190 --> 00:00:06.200 align:start position:0%
We're like so far from where we got to

00:00:06.200 --> 00:00:10.790 align:start position:0%
We're like so far from where we got to
be.`);
  assert.deepEqual(rolling.map(({ text }) => text), [...lines, 'be.']);
  assert.deepEqual(speechMetrics(rolling, 10.79), { words: 28, speech_span: { start: 0.88, end: 10.79 }, wpm: 170 });
  assert.deepEqual(check(analysis('clip'), [{ ...photo, transcript: [noise] }]), []);
});

test('local-transcriber', () => {
  const dir = work('adapter'), adapter = path.join(dir, 'adapter.mjs');
  const words = [{ w: 'go', start: 0.95, end: 1.1 }, { w: 'now', start: 1.2, end: 1.64 }];
  const set = (timings) => fs.writeFileSync(adapter, `import fs from 'node:fs'; fs.writeFileSync(process.argv[3], ${JSON.stringify(JSON.stringify({ words: timings }))});`);
  set(words);
  const { transcript, transcript_words } = readTranscript(dir, 'unused.mp4', adapter);
  assert.deepEqual(transcript_words, words);
  assert.deepEqual(speechMetrics(transcript, 4, transcript_words).speech_span, { start: 0.95, end: 1.64 });
  set(words.toReversed());
  assert.deepEqual(readTranscript(dir, 'unused.mp4', adapter),
    { transcript: [], transcript_source: 'none: local transcription failed' });
});

test('numbers', () => {
  const captions = (length) => Array.from({ length }, (_, i) => ({ start: 0, end: 1, text: i ? '[Music]' : 'I got 997 likes' }));
  const video = { ...photo, duration: 12, media_duration: 12, media_width: 608, shots: { cuts: [0.868, 11.044378] }, transcript: captions(64),
    transcript_note: 'YouTube subtitle request returned HTTP 429; some or all English captions are unavailable',
    baseline: { from: '2026-11-26' }, sound: { track: 'Intro at 2:34.567' },
    creator_handle: 'alice', fetched_at: '2026-11-29', upload_date: '20251117', stats: { views: 400, likes: 101 } };
  const other = { ...video, id: 'other', creator_handle: 'bob', transcript: captions(101), stats: { views: 800, likes: 88 } };
  const visualQuote = { ...visual, hook: { spoken: 'I got 997 likes' } };
  const prose = (summary) => ({ videos: { clip: visualQuote, other: visualQuote }, batch: { summary } });
  const checkNumbers = (summary, videos = [video, other]) => check(prose(summary), videos);
  for (const figure of ['64 and 101 caption lines', 'They said “I got 997 likes”', 'HTTP 429', 'the first 3 seconds',
    'Likes reached 101', 'The like rate was 25.25%', 'The like rate was 25%', 'On the one hand, the creator points at the screen.',
    'Both videos got 101 likes', 'Eighty-eight likes', 'A scene change was detected at 11.044378 seconds.',
    '608 pixels wide', 'The next detected scene change is at 0.868 seconds.', 'Logos replace one another.',
    'The comparison starts on 2026-11-26.', 'Posted on 2025-11-17.', 'The saved clock reads 2:34.567.']) {
    assert.deepEqual(checkNumbers(figure), [], figure);
  }
  for (const [figure, unsupported] of [['Likes reached 998', '998'], ['４０１ views', '401'], ['#999 overall', '999'],
    ['one million views', 'one million'], ['January 29, 2025', '29'], ['HTTP 428', '428'],
    ['The comparison starts on 2026-11-25.', '2026-11-25'], ['The saved clock reads 2:34.4.', '2:34.4']]) {
    assert.ok(checkNumbers(figure).some((problem) => problem.includes('unsupported number') && problem.includes(unsupported)), figure);
  }
  const big = { ...video, stats: { views: 1234567 } }, bigger = { ...other, stats: { views: 1345678 } };
  for (const figure of ['1.2M views', '1.2 million views', '1.2–1.3M views', '1.2 to 1.3 million views']) assert.deepEqual(checkNumbers(figure, [big, bigger]), [], figure);
  const rates = [{ ...video, stats: { views: 400, likes: 100 } }, { ...other, stats: { views: 400, likes: 120 } }];
  assert.deepEqual(checkNumbers('The like rate ranges from 25 to 30%.', rates), []);
  assert.deepEqual(checkNumbers('The like rate was 25–30%.', rates), []);
  const rounded = { ...big, stats: { views: 1200000, approximate_counts: ['views'] } };
  assert.deepEqual(checkNumbers('About 1.2M views', [rounded, other]), []);
  assert.match(checkNumbers('1,200,000 views', [rounded, other]).join('\n'), /unsupported number "1,200,000"/);
  assert.equal(metrics(rounded).like_pct, null);
  assert.deepEqual(checkNumbers('Across 2 videos, the setup is visible.'), []);
  assert.deepEqual(checkNumbers('Across 17 videos, the setup is visible.').length, 1);
});

test('analysis-shape', () => {
  const pair = [photo, { ...photo, id: 'other' }];
  const batch = analysis('clip', 'other');
  batch.videos.other = { ...visual, hook: { text_on_screen: 'Look at the routers' } };
  assert.deepEqual(check(batch, pair), []);
  const sheet = cheatsheet(temp, { an: batch, vids: pair });
  assert.ok(sheet.includes('Visual: Hands at a desk') && sheet.includes('On screen: Look at the routers'));
  assert.equal([...sheet.matchAll(/<li class="solo">/g)].length, 2);
  const scored = { ...photo, platform: 'Instagram', baseline: { posts: 5, median_views: 100 } };
  const scoredSheet = cheatsheet(temp, { an: batch, vids: [scored, pair[1]] });
  assert.match(scoredSheet, /<b>4×<\/b><span>Visual: Hands at a desk/);
  Object.assign(pair[0], { platform: 'Instagram', upload_date: '2026-11-29', fetched_at: '2026-11-30' });
  const run = { dir: temp, an: batch, vids: pair, failures: [] };
  const board = render(temp, run).match(/class="board flat"[^]*?<\/section>/)[0];
  assert.match(board, /Posted Nov 29, 2026/);
  assert.doesNotMatch(board, /1 day old/);
  assert.doesNotMatch(csv(temp, run).split('\n')[0], /age_days|views_per_day|plays_per_day/);
  const video = { ...photo, duration: 2.7, media_duration: 2.7, transcript: [{ start: 0, end: 2, text: 'See my desk' }] };
  const an = { videos: { clip: { ...visual, hook: { spoken: 'See my desk' }, structure: [{ t: '0:00-0:03', beat: 'Hands move' }] } } };
  assert.deepEqual(check(an, [video]), []);
  an.videos.clip.structure[0].t = '0:00-0:04';
  an.videos.clip.hook.spoken = 'See my lamp';
  assert.match(check(an, [video]).join('\n'), /exact quote[^]*passes the video/);
});

test('retry-failures', () => {
  const dir = work('retry'), file = media('retry', 'color=s=32x48:r=4:d=3');
  const bad = 'https://www.tiktok.com/@alice/video/42', first = 'https://www.youtube.com/watch?v=first';
  const fetch = (urls, fail) => {
    const post = fail ? { error: 'Unable to download video data: HTTP 403' } : { id: '42', file, info: { extractor_key: 'TikTok' } };
    return cli('fetch', [dir, ...urls, '--replace'], youtubeFixture({
      [photo.url]: { id: 'clip', file }, [first]: { id: 'first', file }, [bad]: post, [bad + '/']: post,
    }));
  };
  const mixed = fetch([photo.url, bad], true);
  assert.equal(mixed.status, 3, mixed.stderr);
  write(dir, 'analysis.json', analysis('clip'));
  ok(cli('render', [dir]));
  assert.match(fs.readFileSync(path.join(dir, 'report.html'), 'utf8'), /Incomplete batch.*Public request failed \(HTTP 403\)/);
  assert.match(fs.readFileSync(path.join(dir, 'metrics.csv'), 'utf8'), /video\/42[^\n]*,failed,[^\n]*HTTP 403/);
  const exports = ['metrics.csv', 'cheatsheet.html', 'report.html'];
  const readExports = () => exports.map((name) => fs.readFileSync(path.join(dir, name), 'utf8'));
  const before = readExports();
  write(dir, 'analysis.json', {});
  assert.match(cli('render', [dir]).stderr, /use --force/);
  const invalid = cli('render', [dir, '--force']);
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /videos must be an object/);
  assert.deepEqual(readExports(), before);
  assert.match(invalid.stderr, /Previous exports remain in place/);
  const updated = analysis('clip');
  updated.videos.clip = { ...visual, hook: { visual: 'A different look' } };
  write(dir, 'analysis.json', updated);
  const options = preload(`
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => {
      if (from.includes('.render-') && to.endsWith('cheatsheet.html')) throw Error('simulated EBUSY');
      return rename(from, to);
    };
  `);
  const busy = cli('render', [dir, '--force'], options);
  assert.equal(busy.status, 1);
  assert.match(busy.stderr, /simulated EBUSY[^]*Previous exports remain in place/);
  assert.deepEqual(readExports(), before);
  ok(cli('render', [dir, '--force']));
  assert.notDeepEqual(readExports(), before);
  const archives = fs.readdirSync(dir).filter((name) => name.startsWith('.previous-results-'));
  assert.deepEqual(archives.map((name) => exports.map((file) => fs.readFileSync(path.join(dir, name, file), 'utf8'))), [before]);
  const ledger = json(dir, 'fetch-results.json');
  ledger[1].url += '/';
  write(dir, 'fetch-results.json', ledger);
  ok(fetch([first, bad], false));
  write(dir, 'analysis.json', analysis('clip', 'first', '42'));
  ok(cli('render', [dir]));
  assert.equal(table(fs.readFileSync(path.join(dir, 'metrics.csv'), 'utf8'))['42'].status, 'ok');
  assert.equal(fetch([bad + '/'], true).status, 1);
  for (const name of ['report.html', 'cheatsheet.html', 'metrics.csv']) assert.ok(!fs.existsSync(path.join(dir, name)));
  assert.ok(fs.existsSync(path.join(dir, '42/video.json')));
  assert.deepEqual(json(dir, 'fetch-results.json').filter((item) => item.url.startsWith(bad)).map(({ url, status }) => [url, status]), [[bad, 'failed']]);
  assert.deepEqual(load(dir).vids.map((video) => video.id), ['clip', 'first']);
  ok(cli('render', [dir]));
  assert.equal(table(fs.readFileSync(path.join(dir, 'metrics.csv'), 'utf8'))['42'].status, 'failed');

  const mixedDir = work('transcription-failure'), adapter = path.join(work('external-adapter'), 'adapter.mjs');
  fs.writeFileSync(adapter, "import './missing.mjs';");
  const transcript = 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nSee my desk\n';
  const transcription = cli('fetch', [mixedDir, photo.url, first, '--transcribe', adapter], youtubeFixture({
    [photo.url]: { id: 'clip', file, captions: transcript }, [first]: { id: 'first', file },
  }));
  ok(transcription);
  assert.equal(transcription.stdout.match(/local transcription failed/g)?.length, 1);
  assert.equal(json(mixedDir, 'clip/video.json').transcript_source, 'platform captions');
  assert.deepEqual(json(mixedDir, 'fetch-results.json').map(({ status }) => status), ['ok', 'ok']);
  const an = analysis('clip', 'first');
  an.videos.clip = { ...visual, hook: { spoken: 'See my desk' } };
  write(mixedDir, 'analysis.json', an);
  ok(cli('render', [mixedDir]));
  const report = fs.readFileSync(path.join(mixedDir, 'report.html'), 'utf8');
  assert.ok(!report.includes(adapter));
  assert.match(report, /Local transcription failed/);
  const missingEngines = ["execFileSync('whisper-selfcheck-missing')"];
  if (process.platform !== 'win32') missingEngines.push("execFileSync('/bin/sh', ['-c', 'exec whisper-selfcheck-missing'])");
  for (const invocation of missingEngines) {
    fs.writeFileSync(adapter, `import { execFileSync } from 'node:child_process'; ${invocation};`);
    const noEngine = cli('fetch', [mixedDir, first, '--replace', '--transcribe', adapter], youtubeFixture({ [first]: { id: 'first', file } }));
    ok(noEngine);
    assert.equal(noEngine.stdout.match(/local transcription failed/g)?.length, 1);
    assert.equal(noEngine.stderr, '');
    const saved = json(mixedDir, 'first/video.json');
    assert.deepEqual([saved.transcript, saved.words, saved.wpm], [[], null, null]);
    assert.match(saved.transcript_note, /Local transcription failed/);
    for (const name of ['hook.jpg', 'sheet.jpg']) assert.ok(fs.statSync(path.join(mixedDir, 'first', name)).size > 0);
  }
}, mediaTools);

test('trust-boundaries', () => {
  assert.throws(() => parseArgs([temp, 'https://youtube.com@somewhere.example/watch?v=clip']), /supported HTTPS/);
  const dir = work('untrusted'), outside = work('outside');
  fs.mkdirSync(path.join(dir, 'clip'));
  write(dir, 'clip/video.json', { ...photo, uploader: '=1+1' });
  write(dir, 'analysis.json', analysis('clip'));
  assert.match(csv(dir), /,'=1\+1,/);
  if (process.platform !== 'win32') {
    fs.renameSync(path.join(dir, 'analysis.json'), path.join(outside, 'analysis.json'));
    fs.symlinkSync(path.join(outside, 'analysis.json'), path.join(dir, 'analysis.json'));
    assert.throws(() => load(dir), /file outside run/);
  }
});

test('scout-peers', () => {
  const entries = Array.from({ length: 6 }, (_, id) => ({ id, view_count: 100, ie_key: 'TikTok', channel_id: 'account', uploader: 'verified' }));
  const listing = { extractor_key: 'TikTokUser', id: 'account', entries: [...entries, { ...entries[0], channel_id: 'other', uploader: 'different' }] };
  assert.equal(channelCreator(listing), 'verified');
  assert.equal(rank(entries.slice(0, 5), Date.now() / 1000), null);
  assert.equal(rank([...entries, { id: 9, view_count: 199 }], Date.now() / 1000).posts[0].multiple, 1.99);

  const shorts = Array.from({ length: 30 }, (_, i) => ({ id: 's' + i, view_count: 100 + i, url: 'https://www.youtube.com/shorts/s' + i }));
  assert.equal(profileList('https://www.youtube.com/@NetworkChuck/shorts'), 'https://www.youtube.com/@NetworkChuck/shorts');
  assert.equal(profileList('https://www.youtube.com/NetworkChuck'), 'https://www.youtube.com/NetworkChuck/shorts');
  assert.throws(() => profileList(photo.url), /YouTube channel link/);
  const scout = cli('scout', ['https://www.youtube.com/NetworkChuck'], youtubeFixture({}, shorts));
  ok(scout);
  assert.match(scout.stderr, /YouTube comparison unavailable.*durations/);
  const lines = scout.stdout.trimEnd().split('\n');
  assert.equal(lines.length, 31);
  assert.ok(lines.slice(0, 30).every((line) => /^\t\d+\t/.test(line)));
  assert.equal(JSON.parse(lines.at(-1)).median_views, null);
  const mixed = rank([...shorts.slice(0, 6).map((entry) => ({ ...entry, duration: 45 })),
    { ...shorts[6], duration: 181 }, { ...shorts[7], width: 90, height: 60 }, shorts[8]], Date.now() / 1000, 'Youtube');
  assert.deepEqual(mixed.posts.map(({ multiple }) => multiple != null), [true, true, true, true, true, true, false]);
  assert.equal(mixed.posts.at(-1).url, shorts[8].url);
});

test('guest-downloader', () => {
  for (const flag of ['--cookies', '--cookies-from-browser']) {
    assert.throws(() => parseArgs([temp, photo.url, flag, 'fixture']), /unknown option/);
  }
  const fixture = preload(`
    import cp from 'node:child_process';
    cp.spawnSync = (cmd, args) => {
      if (cmd !== 'yt-dlp') throw Error('unexpected downloader ' + cmd);
      console.log(JSON.stringify(args));
      return { status: 1, stderr: 'fixture download stopped' };
    };
  `);
  const fetch = cli('fetch', [work('guest'), photo.url, 'https://www.tiktok.com/@alice/video/42'], fixture);
  const scout = cli('scout', ['https://www.tiktok.com/@alice'], fixture);
  for (const result of [fetch, scout]) {
    assert.equal(result.status, 1, result.stderr);
    const calls = result.stdout.trim().split('\n');
    assert.equal(calls.length, 2, result.stderr);
    for (const line of calls) {
      const args = JSON.parse(line);
      assert.ok(args.includes('--ignore-config') && args.includes('--no-plugin-dirs'));
      assert.ok(!args.some((arg) => /^--write-(?:info-json|playlist-metafiles|description|comments)(?:=|$)/.test(arg)), line);
      if (result === fetch) assert.ok(args.includes('--dump-json') && args.includes('--no-simulate'));
      assert.ok(!args.some((arg) => /^(?:--(?:cookies?|config-locations|plugin-dirs|add-headers?|username|password|netrc)(?:[-=]|$)|-[unp])/.test(arg)), line);
    }
  }
  const oldDownloader = preload(`
    import cp from 'node:child_process';
    cp.spawnSync = () => ({ status: 2, stderr: 'yt-dlp: error: no such option: --no-plugin-dirs' });
  `);
  for (const result of [cli('fetch', [work('old-downloader'), photo.url], oldDownloader),
    cli('scout', ['https://www.tiktok.com/@alice'], oldDownloader)]) {
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /update yt-dlp/);
  }
});

try {
  const selected = process.env.ANALYZE_SELFCHECK_FINDING;
  if (selected && !tests.has(selected)) throw new Error('Unknown check: ' + selected);
  let skipped = 0;
  for (const [name, { verify, tools }] of tests) {
    if (selected && name !== selected) continue;
    const missing = tools.filter((tool) => spawnSync(tool, [tool === 'yt-dlp' ? '--version' : '-version']).error?.code === 'ENOENT');
    if (missing.length) {
      console.log('UNTESTED ' + name + ' (missing ' + missing.join(', ') + ')');
      skipped++;
    } else {
      await verify();
      console.log('PASS ' + name);
    }
  }
  if (process.argv[2] && !selected) run(process.execPath, [process.argv[2]]);
  if (skipped && process.env.ANALYZE_SELFCHECK_FULL === '1') process.exitCode = 1;
  else console.log(skipped ? 'selfcheck completed with ' + skipped + ' skipped integrations' : 'selfcheck ok');
} finally { fs.rmSync(temp, { recursive: true, force: true }); }
