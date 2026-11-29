#!/usr/bin/env node
// node selfcheck.mjs: offline checks for fetch.mjs parsers and render.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseVtt, validWordTimings, wordsToLines, speechMetrics, sheetTimes, nearestOpeningFrames, baselineStats, instagramComparison, creatorHandle, channelCreator, promoSignals, parseArgs, downloaderArgs, downloadWithCaptions, isYoutubeShort, commitVideo, readTranscript, run, batchStatus } from './fetch.mjs';
import { render, load, esc, check, unframed, metrics, csv, prose, figures, cheatsheet, scale, shake, fx, cut } from './render.mjs';
import { profileList, rank } from './scout.mjs';
import { parseInstagramReel, parseInstagramReels } from './instagram.mjs';

const vtt = 'WEBVTT\n\n00:00:00.000 --> 00:00:01.500\nhello <c>there</c>\n\n00:00:01.500 --> 00:00:03.000\nhello there\n\n00:01:02.250 --> 00:01:04.000\nlater line\n';
assert.deepEqual(parseVtt(vtt), [
  { start: 0, end: 1.5, text: 'hello there' },
  { start: 1.5, end: 3, text: 'hello there' },
  { start: 62.25, end: 64, text: 'later line' },
]);

// YouTube rolling auto-captions: each cue repeats the previous line; a line can also build word by word
const roll = 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nwe build\n\n00:00:01.000 --> 00:00:02.000\nwe build\nthings fast\n\n00:00:02.000 --> 00:00:03.000\nthings fast\nand ship\n\n00:00:03.000 --> 00:00:04.000\nand ship it\n\n00:00:04.000 --> 00:00:05.000\nrock &amp; roll\n';
assert.deepEqual(parseVtt(roll.replace('we build', '<00:00:00.000>we build').replaceAll('\nwe build', '\n<00:00:01.000>we build').replaceAll('\nthings fast', '\n<00:00:02.000>things fast').replaceAll('\nand ship', '\n<00:00:03.000>and ship')).map((c) => c.text), ['we build', 'things fast', 'and ship', 'it', 'rock & roll']);
const cue = (a, b, t) => `\n\n00:00:0${a}.000 --> 00:00:0${b}.000\n${t}`;
// an unchanged two-line cue repeated, and a growing second line: no words counted twice
assert.deepEqual(parseVtt('WEBVTT' + cue(0, 1, '<00:00:00.000>A') + cue(1, 2, '<00:00:01.000>A\nB c') + cue(2, 3, '<00:00:02.000>A\nB c') + cue(3, 4, '<00:00:03.000>B c\nd') + cue(4, 5, '<00:00:04.000>B c\nd e')).map((c) => c.text), ['A', 'B c', 'd', 'e']);
// cues with a gap are separate speech, never merged; numeric and named entities decode
assert.deepEqual(parseVtt('WEBVTT' + cue(0, 1, 'So') + cue(5, 6, 'So what now') + cue(6, 7, 'it&#x27;s &#8217;ok&lrm; &hellip;')).map((c) => [c.start, c.text]), [[0, 'So'], [5, 'So what now'], [6, "it's ’ok …"]]);

const pace = (...args) => { const { words, wpm, speech_span } = speechMetrics(...args); return { words, wpm, speech_span }; };
const lines = wordsToLines([{ w: ' a', start: 0, end: 0.2 }, { w: ' b', start: 0.3, end: 0.5 }, { w: ' c', start: 2, end: 2.2 }]);
assert.deepEqual(lines, [{ start: 0, end: 0.5, text: 'a b' }, { start: 2, end: 2.2, text: 'c' }]); // pause splits
assert.deepEqual(pace(lines), { words: 3, speech_span: { start: 0, end: 2.2 }, wpm: 82 }, 'WPM uses transcribed word times');
assert.deepEqual(pace([
  { start: 0, end: 9, text: '[Music]' }, { start: 10, end: 11, text: "Let's build." },
  { start: 14, end: 15, text: 'A [laugh] test.' }, { start: 16, end: 30, text: '(Applause)' },
]), { words: 4, speech_span: { start: 10, end: 15 }, wpm: 48 }, 'WPM uses the first to last speech span, with internal pauses');
assert.deepEqual(pace([]), { words: 0, speech_span: null, wpm: null }, 'no transcript has no WPM');
assert.deepEqual(pace([{ start: 2, end: 2, text: 'Word' }]), { words: 1, speech_span: null, wpm: null }, 'a zero-length timed span cannot supply WPM');

// one frame mid-shot; a 10 s shot gets ~3 frames; capped and spread evenly
assert.deepEqual(sheetTimes([2], 4), [1, 3]);
assert.deepEqual(sheetTimes([], 10).map((time) => +time.toFixed(2)), [1.67, 5, 8.33]);
const many = sheetTimes(Array.from({ length: 99 }, (_, i) => i + 1), 100);
assert.equal(many.length, 48); assert.equal(many[0], 0.5); assert.equal(many.at(-1), 99.5);
{
  const ntsc = Array.from({ length: 91 }, (_, i) => +(i * 1001 / 30000).toFixed(6));
  assert.deepEqual(nearestOpeningFrames(ntsc, 3).map(({ index, time }) => [index, time]),
    [[0, 0], [15, 0.5005], [30, 1.001], [45, 1.5015], [60, 2.002], [75, 2.5025]], 'opening frames use original NTSC timestamps');
  assert.deepEqual(nearestOpeningFrames([0.1, 0.4, 0.6, 1.12], 1.2).map((p) => p.time),
    [0.1, 0.4, 1.12], 'opening picks the closest frame, with the earlier frame winning a tie');
  assert.deepEqual(nearestOpeningFrames([0, 1.3], 0.9).map((p) => p.index), [0, 0], 'sparse short clips can repeat a frame');
}

// baseline ignores the target, zero counts and posts under 3 days old
const now = 100 * 86400, old = (id, v) => ({ id, view_count: v, like_count: v / 10, timestamp: 10 * 86400 });
const b = baselineStats([old('t', 9e9), old(1, 100), old(2, 200), old(3, 300), old(4, 400), old(5, 0), old(6, 500), { ...old(7, 9e9), timestamp: now - 3600 }], 't', now, 600);
assert.deepEqual([b.posts, b.median_views, b.multiple, b.median_like_pct], [5, 300, 2, 10]);
assert.equal(baselineStats([old(1, 1)], 't', now, 5), null);
// missing likes stay missing (not 0%); undated entries (YouTube Shorts lists) still count
const nolike = [1, 2, 3, 4, 5].map((i) => ({ id: i, view_count: i * 100 }));
const nl = baselineStats(nolike, 't', now, 300);
assert.deepEqual([nl.posts, nl.median_views, nl.median_like_pct, nl.multiple, nl.from, nl.median_share_pct, nl.posts_per_week], [5, 300, null, 1, null, null, null]);
// rich TikTok lists: median rates, length, posting pace and the creator's other outliers (2x+ their median)
const rich = [1, 2, 3, 4, 5, 6].map((i) => ({ id: i, view_count: i === 6 ? 5000 : 100 * i, repost_count: i, save_count: 2 * i, duration: 20 + i, timestamp: now - (10 + i) * 86400, title: 't' + i, url: `https://www.tiktok.com/@u/video/${i}` }));
const rs = baselineStats(rich, 't', now, 700);
assert.deepEqual([rs.median_views, rs.median_share_pct, rs.median_duration_s, rs.posts_per_week, rs.outliers.length, rs.outliers[0].multiple, rs.outliers[0].url], [350, 1, 23.5, 7, 1, 5000 / 350, 'https://www.tiktok.com/@u/video/6']);

assert.deepEqual(promoSignals('Gemini 4 #googlepartner see https://x.y/z #AI'), ['#googlepartner', 'https://x.y/z']);
assert.deepEqual(promoSignals('no promo #adventure'), []);
assert.deepEqual(promoSignals('thanks #Gifted #sponsoredby #paid see https://a.b/c.'), ['#gifted', '#sponsoredby', '#paid', 'https://a.b/c']);
assert.deepEqual(promoSignals(null), []);
assert.deepEqual(promoSignals('arc. Kallaway.co/launch, or https://kallaway.co/x e.g. 3.5 @kallaway.marketing'), ['Kallaway.co/launch', 'https://kallaway.co/x']); // a link without https still counts; handles and decimals don't
assert.deepEqual(promoSignals('code at "https://x.co/aBc" and [https://y.co/Q].'), ['https://x.co/aBc', 'https://y.co/Q']); // case kept, quote and bracket off

// a bad numeric entity is left as text, not a crash; speech after a pause is never deduped against older words
assert.equal(parseVtt('WEBVTT' + cue(0, 1, 'x &#99999999; y'))[0].text, 'x &#99999999; y');
assert.deepEqual(parseVtt('WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nstop now\n\n00:00:05.000 --> 00:00:06.000\nok\n\n00:00:06.000 --> 00:00:07.000\nstop now please').map((c) => c.text), ['stop now', 'ok', 'stop now please']);
assert.deepEqual(parseVtt('WEBVTT\n\n00:00:00.000 --> 00:00:01.497\nstop\n\n00:00:02.000 --> 00:00:03.000\nstop now').map((c) => c.text), ['stop', 'stop now'], '503 ms is a pause');

assert.equal(esc('<b a="1">&\''), '&lt;b a=&quot;1&quot;&gt;&amp;&#39;');

const GOOD = { topic: 'tp', format: 'f', idea: 'i', layout: 'l', hook: { spoken: 'Hi there!' }, structure: [{ t: '0:00–0:10', beat: 'a' }, { t: '0:10–0:30', beat: 'b' }] };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'analyze-check-'));
fs.mkdirSync(path.join(dir, '1'));
fs.writeFileSync(path.join(dir, '1', 'video.json'), JSON.stringify({
  id: '1', platform: 'TikTok', uploader_url: 'https://www.tiktok.com/@u', fetched_at: '2027-03-01', url: 'https://x/1', uploader: 'u', upload_date: '20261101', caption: '<script>x</script>', duration: 30,
  stats: { views: 1000, likes: 50, comments: 5, shares: 1 }, rates: { like_pct: 5, comment_pct: 0.5 },
  shots: { count: 3, avg_len_s: 10, cuts: [10, 20] }, frames: { sheet: { cols: 8, times: [0.5] } }, baseline: { error: 'test' }, promo_signals: [], wpm: 200,
  transcript_source: 'platform captions', transcript: [{ start: 0, end: 1, text: 'hi there' }, { start: 20, end: 21, text: 'later words' }],
}));
fs.writeFileSync(path.join(dir, 'analysis.json'), JSON.stringify({ title: 'T', videos: { 1: GOOD } }));
const html = render(dir);
assert.ok(html.startsWith('<!DOCTYPE html>'));
const vid = JSON.parse(fs.readFileSync(path.join(dir, '1', 'video.json'), 'utf8'));
const probs = (a, fetched) => check({ videos: { 1: { ...GOOD, ...a } } }, [vid], fetched);
assert.deepEqual(probs({}), []);
assert.equal(probs({ hook: { spoken: 'later words' } }).length, 1, 'closing line is not the hook');
assert.equal(probs({ hook: { spoken: 'never said' } }).length, 1, 'unquoted hook');
assert.equal(probs({ structure: [{ t: '0:00–0:20', beat: 'a' }, { t: '0:05–0:10', beat: 'b' }] }).length, 1, 'overlap');
assert.equal(probs({ structure: [{ t: '0:00–0:70', beat: 'a' }] }).length, 1, 'seconds over 59');
assert.equal(probs({ structure: [{ t: '0:20–0:45', beat: 'a' }] }).length, 1, 'past the end');
assert.equal(probs({ structure: [{ t: '0:00–0:31', beat: 'a' }] }).length, 1, 'one second past a 30 s video');
assert.equal(probs({ structure: 'x' }).length, 1, 'structure not a list');
{ const over = { ...vid, duration: 30, transcript: [...vid.transcript, { start: 29.5, end: 30.93, text: 'last' }] }; // TikTok says 30 s, its captions run to 30.93 s
  assert.equal(check({ videos: { 1: { ...GOOD, structure: [{ t: '0:00–0:31', beat: 'a' }] } } }, [over  ]).length, 1, 'captions cannot extend playback');
  assert.equal(check({ videos: { 1: { ...GOOD, structure: [{ t: '0:00–0:32', beat: 'a' }] } } }, [over]).length, 1, 'but no later'); }
assert.equal(probs({ hook: { spoken: 's' } }).length, 1, 'fragment, not a quote');
assert.equal(probs({ hook: { spoken: 'hi' } }).length, 1, 'too short when the opening has more words');
const late = { ...vid, transcript: [{ start: 12, end: 13, text: 'first words here' }, { start: 14, end: 15, text: 'more' }] };
assert.equal(check({ videos: { 1: { ...GOOD, hook: { spoken: 'invented hook line' } } } }, [late]).length, 1, 'speech after 10 s still checked');
assert.equal(check({ videos: { 1: { ...GOOD, hook: { spoken: 'first words here' } } } }, [late]).length, 0);
assert.equal(check({ videos: { 1: { ...GOOD, hook: { spoken: '日本語 の フック' } } } }, [{ ...vid, transcript: [{ start: 0, end: 1, text: '日本語のフック' }] }]).length, 1, 'non-Latin is compared, not treated as empty');
assert.equal(check({ videos: { 1: { ...GOOD, hook: { spoken: '日本語のフック' } } } }, [{ ...vid, transcript: [{ start: 0, end: 1, text: '日本語のフック' }] }]).length, 0);
const tx1 = (text) => [{ ...vid, transcript: [{ start: 0, end: 1, text }] }];
assert.equal(check({ videos: { 1: { ...GOOD, hook: { spoken: 'cafe\u0301 au lait' } } } }, tx1('café au lait')).length, 0, 'NFC');
assert.equal(check({ videos: { 1: { ...GOOD, hook: { spoken: 'क म ज' } } } }, tx1('की मी जी')).length, 1, 'vowel signs count');
// no speech: no quote possible, the on-screen hook is required instead
const silent = [{ ...vid, transcript: [] }];
assert.equal(check({ videos: { 1: { ...GOOD, hook: { text_on_screen: 'WAIT FOR IT' } } } }, silent).length, 0);
assert.equal(check({ videos: { 1: { ...GOOD, hook: { spoken: 'made up' } } } }, silent).length, 2);
assert.equal(check({ videos: { 1: null } }, [vid]).length, 1, 'null entry listed, not thrown');
assert.equal(probs({ structure: [null] }).length, 1, 'null beat listed');
// frames vs shots: report shots the 48-frame cap left without a frame
assert.equal(unframed({ duration: 30, shots: { cuts: [10, 20] }, frames: { sheet: { times: [5, 15, 25], presentation_timestamps: true } } }), 0);
assert.equal(unframed({ duration: 30, shots: { cuts: [10, 11, 20] }, frames: { sheet: { times: [5, 15, 25], presentation_timestamps: true } } }), 1);
assert.equal(probs({ topic: '', structure: [] }).length, 2, 'empty fields');
assert.equal(probs({}, ['1', '2']).length, 1, 'fetched video left out');
assert.equal(check({ videos: { 1: GOOD }, batch: { patterns: [{ title: 'p', detail: 'd', videos: ['9'] }] } }, [vid]).length, 1, 'unknown id');
{
  const measured = { ...vid, stats: { ...vid.stats, views: 999, likes: 52 }, baseline: { multiple: 2.57, median_views: 389, posts: 11 } };
  const v2 = { ...vid, id: '2', baseline: { multiple: 4.21, median_views: 238, posts: 11 } };
  const good = { videos: { 1: { ...GOOD, layout: '3 shots, with a cut at 10 s.' }, 2: GOOD },
    tldr: ['The two videos got 2.6 to 4.2 times their usual views.', 'One video got 999 views and 52 likes.'],
    headlines: { numbers: 'The median was 389 views' } };
  assert.deepEqual(check(good, [measured, v2]), [], 'numbers can be traced to their proper metric, including rounded results and ranges');
  for (const madeUp of ['999× usual', '999x usual', '1e3× usual', 'nine hundred and ninety-nine times usual',
    '2.6 to 55 times their usual', '7.5% of views', '5.21% save rate', 'WPM was 999']) {
    assert.match(check({ ...good, tldr: [madeUp] }, [measured, v2]).join(), /tldr\.0: .*no supporting number/, madeUp);
  }
  assert.match(check({ ...good, videos: { 1: { ...GOOD, idea: '1,000 views' }, 2: GOOD } }, [measured, v2]).join(),
    /videos\.1\.idea: "1,000"/, 'another video’s count cannot support a per-video claim');
  assert.match(check({ ...good, batch: { patterns: [{ title: 'Common opener', detail: 'Got 999 likes', videos: ['1'] }] } }, [measured, v2]).join(),
    /batch\.patterns\.0\.detail: "999"/, 'the correct unit is required');
}
fs.mkdirSync(path.join(dir, '2')); fs.writeFileSync(path.join(dir, '2', 'video.json'), JSON.stringify({ ...vid, id: '2' }));
assert.throws(() => render(dir), /2: fetched but missing/);
assert.ok(html.includes('&lt;script&gt;x&lt;/script&gt;') && !html.includes('<script>x'), 'caption escaped');
assert.ok(html.includes('1.0K') && html.includes('tp') && !html.includes('Across'), 'single video: stats, no batch');
{
  const frameDir = fs.mkdtempSync(path.join(os.tmpdir(), 'analyze-opening-'));
  try {
    fs.mkdirSync(path.join(frameDir, '1'));
    fs.writeFileSync(path.join(frameDir, '1', 'hook.jpg'), 'opening strip fixture');
    const loaded = { dir: frameDir, an: { videos: { 1: GOOD } }, vids: [{ ...vid, frames: {
      ...vid.frames, hook: { times: [0.017, 0.517] },
    } }] };
    const labels = render(frameDir, loaded);
    assert.match(labels, /opening frames at 0\.017, 0\.517 seconds/);
    assert.match(labels, /0\.517\u00a0s<\/span>/, 'the displayed label is the source frame time, not the sampling target');
    loaded.vids[0].frames = vid.frames;
    assert.doesNotMatch(render(frameDir, loaded), /<\/i>0\.5(?:\u00a0s)?<\/span>/, 'legacy strips have no claimed timestamps');
  } finally { fs.rmSync(frameDir, { recursive: true }); }
}

// two videos: overview board (one with a baseline, one without), patterns linking to rank anchors (#v1), comparison table
const two = fs.mkdtempSync(path.join(os.tmpdir(), 'analyze-two-'));
for (const [id, base] of [['1', { multiple: 7.62, median_views: 131.25, posts: 29 }], ['2', { error: 'test' }]]) {
  fs.mkdirSync(path.join(two, id)); fs.writeFileSync(path.join(two, id, 'video.json'), JSON.stringify({ ...vid, id, uploader: 'Creator ' + id, creator_handle: 'u' + id, baseline: base, stats: { ...vid.stats, saves: 7 } }));
}
fs.writeFileSync(path.join(two, 'analysis.json'), JSON.stringify({ title: 'T2', videos: { 1: GOOD, 2: GOOD }, batch: { summary: 's', patterns: [{ title: 'Shared pattern', detail: 'd', videos: ['1', '2'] }], for_you: ['do x'] } }));
const h2 = render(two);
assert.ok(h2.includes('class="board"') && h2.includes('>7.6×<') && h2.includes('No usual') && h2.indexOf('id="v1"') < h2.indexOf('id="v2"'), 'overview board, best multiple first');
assert.ok(/<article class="pattern"><h4>Shared pattern<\/h4>/.test(h2) && h2.includes('href="#v1">#1 @u1 · 7.6×') && h2.includes('href="#v2">Nov 1, 2026 @u2') && h2.includes('do x') && h2.includes('<dt>Saves</dt><dd>7 <small>'), 'batch');
assert.ok(h2.includes('moultonpoint/skills') && h2.includes('font/woff2'), 'branding and embedded font');
assert.ok(h2.includes('class="bhead"') && h2.includes('class="one"') && h2.includes('>1×</i>'), 'board header with a scale, 1× marked');
assert.ok(!h2.includes('<p class="kicker">Views against') && h2.includes('<a href="#sheet">What to take (prints alone)</a>') && h2.includes('<a href="#take">Take</a>') && /<section class="foryou" id="take" aria-labelledby="sheet"><div><h2 id="sheet">[^]*class="moves"[^]*do x[^]*Best openings[^]*<\/section>/.test(h2) && (h2.match(/do x/g) || []).length === 1, 'the take box is the one-page sheet: moves, best openings and tests once, linked from the top, so the link survives sharing report.html alone');
assert.ok(h2.includes('body:has(#sheet:target)>:not(main),body:has(#sheet:target) main>:not(#take){display:none}') && h2.includes('.foryou{'), 'printing after the sheet link prints the take box alone; the nav link (#take) leaves a full print alone');
assert.ok(h2.includes('@media screen and (prefers-color-scheme:dark)') && h2.includes('@media print{:root{--chalk:#fff;--ink:#15171C;') && cheatsheet(two).includes('@media print{:root{--b:#fff;--f:#15171C;') && h2.includes('overflow-wrap:normal}'), 'dark colours stay on screen and print resets a host theme, so a print is ink on paper; table headings wrap only at spaces');
assert.ok(/<div class="lead"><a class="lt nf" href="#v1"><span><span class="k">The only one of 2 with a usual to compare<\/span>[^]*7\.6×[^]*@u1’s usual views[^]*“Hi there!”[^]*Usual: 131\.25\./.test(h2) && !h2.includes('class="low"'), 'first screen: the best video against its usual, computed; no lowest without a second measured video');
assert.ok(/<th scope="row"><a href="#v1"><b>#1 @u1<\/b><span class="ol">“Hi there!”/.test(h2), 'table rows name the video by its opening line');
const noVh = (h) => !/[\d.](?:d|s|l)?vh\b/i.test(h.replace(/url\(data:[^)]*\)/g, ''));
assert.ok(noVh(h2) && noVh(cheatsheet(two)), 'no viewport units in the report or the sheet: hosts that size the frame to the page (T3 Code preview) refuse them');
{ const cs = cheatsheet(two); assert.ok(cs.includes('Do this next') && cs.includes('do x') && cs.includes('Best openings') && cs.includes('7.6×') && !cs.includes('class="solo"') && !cs.includes('<script'), 'one-page sheet: openings from measured videos only'); }
{ const v1 = path.join(two, '1', 'video.json'), keep = fs.readFileSync(v1); fs.writeFileSync(v1, JSON.stringify({ ...JSON.parse(keep), baseline: { error: 'x' } }));
  const hf = render(two); assert.ok(hf.includes('class="board flat"') && !hf.includes('class="bar"') && !hf.includes('class="lead"') && hf.includes('so they are not ranked') && !hf.includes('<th>vs usual</th>') && !/class="board flat"[^]*?<b>#1<\/b>[^]*?<\/section>/.test(hf), 'no usual for any video: no scale, no lead, no ranking claimed or shown, no empty multiple column');
  assert.ok(/<section class="foryou" id="take"[^]*do x/.test(hf) && !hf.includes('Best openings') && hf.includes('<b>Nov 1, 2026 @u1</b>'), 'unrated: the take box keeps its moves; videos are named by date, not by a rank they do not have'); fs.writeFileSync(v1, keep); }
assert.match(check({ videos: { 1: GOOD }, headlines: { board: 'x', nope: 'y' } }, [vid]).join(), /headlines\.nope/);
{ const an2 = JSON.parse(fs.readFileSync(path.join(two, 'analysis.json'))); fs.writeFileSync(path.join(two, 'analysis.json'), JSON.stringify({ ...an2, headlines: { board: 'One video got 7.6× its usual' } }));
  const hh = render(two); assert.ok(hh.includes('<p class="kicker">Public counts against each creator’s usual</p><h2>One video got 7.6× its usual</h2>'), 'headline over the section label');
  fs.writeFileSync(path.join(two, 'analysis.json'), JSON.stringify(an2)); }
{ const v1 = path.join(two, '1', 'video.json'), v2 = path.join(two, '2', 'video.json'), k1 = fs.readFileSync(v1), k2 = fs.readFileSync(v2), even = { multiple: 1, median_views: 1000, posts: 9 };
  fs.writeFileSync(v1, JSON.stringify({ ...JSON.parse(k1), baseline: even })); fs.writeFileSync(v2, JSON.stringify({ ...JSON.parse(k2), creator_handle: 'u1', baseline: { ...even, median_views: 5000 }, stats: { ...vid.stats, views: 5000 } }));
  const ht = render(two);
  assert.ok(ht.includes('<span class="k">Highest of 2 videos</span>') && ht.includes('; none beat their usual by over\u00a010%') && ht.indexOf('id="v2"') < ht.indexOf('id="v1"'), 'a tie is not a "best": the lead says none beat their usual, and ties rank by views');
  fs.writeFileSync(v1, JSON.stringify({ ...JSON.parse(k1), baseline: { ...even, multiple: 0.004 }, stats: { ...vid.stats, views: 4 } }));
  { const hz = render(two); assert.ok(hz.includes('&lt;0.01×') && !hz.includes('<0.01'), 'a tiny multiple is escaped'); }
  for (const f of [v1, v2]) fs.writeFileSync(f, JSON.stringify({ ...vid, id: path.basename(path.dirname(f)), baseline: { error: 'x' } }));
  const hd = render(two);
  assert.ok(hd.includes('<b>Video 1</b>') && hd.includes('<b>Video 2</b>') && csv(two).split('\n')[1].startsWith('1,,u,'), 'unranked videos sharing a date go by "Video n", and the CSV leaves rank empty');
  fs.writeFileSync(v1, k1); fs.writeFileSync(v2, k2);
  const an2 = JSON.parse(fs.readFileSync(path.join(two, 'analysis.json'))); fs.writeFileSync(path.join(two, 'analysis.json'), JSON.stringify({ ...an2, date: '2027-03-01', batch: { ...an2.batch, patterns: [{ ...an2.batch.patterns[0], test: 'Test the opening that got 7.6x its usual' }] } }));
  for (const h of [render(two), cheatsheet(two)]) assert.ok(h.includes('<b>Shared pattern</b>Test the opening that got <b class="fig">7.6×</b> its usual') && h.includes('.tests :first-child{display:block}'), 'a test sets its title on its own line and keeps its bold figures inline');
  assert.ok(/<small class="age">4\u00a0months\u00a0old<\/small>[^]*\.age\{color:var\(--band-mute\)\}|\.age\{color:var\(--band-mute\)\}[^]*<small class="age">4\u00a0months\u00a0old<\/small>/.test(render(two)) && cheatsheet(two).includes('<small class="age">4\u00a0months\u00a0old</small>'), 'an opening 60 days old or more shows its age on the sheet');
  fs.writeFileSync(path.join(two, 'analysis.json'), JSON.stringify({ ...an2, date: '2026-00-10' }));
  assert.throws(() => render(two), /valid calendar date/);
  fs.writeFileSync(path.join(two, 'analysis.json'), JSON.stringify(an2)); }
// Card anchors: an id tail that spells a section's id (#videos) grows until it doesn't.
{ const d = fs.mkdtempSync(path.join(os.tmpdir(), 'analyze-ids-')), ids = ['abcXYZideos', 'fghXYZxdeos'];
  for (const id of ids) { fs.mkdirSync(path.join(d, id)); fs.writeFileSync(path.join(d, id, 'video.json'), JSON.stringify({ ...vid, id, baseline: { multiple: id[0] === 'a' ? 2 : 1, median_views: 100, posts: 9 } })); }
  fs.writeFileSync(path.join(d, 'analysis.json'), JSON.stringify({ title: 'A', videos: Object.fromEntries(ids.map((id) => [id, GOOD])) }));
  const h = render(d), all = [...h.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(new Set(all).size === all.length && h.includes('<article class="video" id="vZideos">') && h.includes('href="#vZideos"'), 'card anchors stay unique and clear of the page ids'); }
// 16 videos: full cards for the 5 best and 3 worst, a short entry for the middle 8
{ const many = fs.mkdtempSync(path.join(os.tmpdir(), 'analyze-many-')), ids = Array.from({ length: 16 }, (_, i) => String(i + 1));
  for (const id of ids) { fs.mkdirSync(path.join(many, id)); fs.writeFileSync(path.join(many, id, 'video.json'), JSON.stringify({ ...vid, id, stats: { ...vid.stats, views: id === '16' ? 15 : id === '15' ? 103 : (20 - +id) * 100 }, baseline: id === '9' ? { error: 'test' } : { multiple: id === '16' ? 0.15 : id === '15' ? 1.03 : 20 - +id, median_views: 100, posts: 9 } }));
    fs.writeFileSync(path.join(many, id, 'sheet.jpg'), 'x'.repeat(1000)); } // fetch always writes a contact sheet
  fs.writeFileSync(path.join(many, 'analysis.json'), JSON.stringify({ title: 'M', videos: Object.fromEntries(ids.map((id) => [id, GOOD])) }));
  const hm = render(many);
  assert.equal((hm.match(/<article class="video"/g) || []).length, 8); assert.equal((hm.match(/<article class="brief" id="v\d/g) || []).length, 8);
  assert.ok(/<a class="low nf" href="#v16">[^]*Lowest of the 15 with a usual; 13 beat their usual by over\u00a010%, 1 had no usual to compare<\/span><b>0\.15×<\/b>/.test(hm), 'the lead names the lowest measured video in its own row; 1.03× is inside the ±10% band, not a beat');
  assert.ok(/<article class="video" id="v16">/.test(hm) && /<article class="brief" id="v9">/.test(hm), 'full cards go to the lowest measured videos; the unrated one gets a brief');
  assert.deepEqual((hm.match(/<li><a href="#v(\d+)">/g) || []).map((m) => m.match(/\d+/)[0]), ['1', '2', '3', '4', '5', '6', '7', '8', '10', '11', '12', '13', '14', '15', '16', '9'], 'board rows in rank order, each linking to its own card by its id'); assert.ok(!hm.includes('class="more"'), '16 videos fold nothing');
  { const sc = scale([19, 18, 17, 16, 15, 14, 13, 12, 11, 9, 8, 7, 6, 1.03, 0.15]), at = (m) => `${+(sc.x(m) * 100).toFixed(1)}%`;
    assert.ok(hm.includes(`style="--b0:${at(0.9)};--b1:${at(1.1)};--one:${at(1)}"`) && !hm.includes('<u ') && hm.includes('.bar::after{content:"";'), 'the ±10% band runs from 0.90× to 1.10×; the 1× line is drawn once for every row');
    assert.ok(hm.includes(`<i style="left:${at(1)};width:`) && hm.includes(`<i class="below" style="left:${at(0.15)};width:`), 'bars start at 1×: right for a beat, left for a miss'); }
  assert.ok(hm.includes('* Some counts not reported.') && hm.includes('%*'), 'the * is explained on the board and in the card');
  assert.ok(hm.includes('Winners against the rest'));
  assert.ok(noVh(hm), 'no viewport units in the largest report shape either');
  { const cs16 = cheatsheet(many); assert.ok(cs16.indexOf('>19×<') > 0 && cs16.indexOf('>19×<') < cs16.indexOf('>18×<'), 'sheet openings best first'); }
  // 18 videos: the board folds its middle and the openings list compares measured extremes only
  for (const id of ['17', '18']) { fs.mkdirSync(path.join(many, id)); fs.writeFileSync(path.join(many, id, 'video.json'), JSON.stringify({ ...vid, id, stats: { ...vid.stats, views: 200 + +id }, baseline: { multiple: 2 + +id / 100, median_views: 100, posts: 9 } })); }
  fs.writeFileSync(path.join(many, 'analysis.json'), JSON.stringify({ title: 'M', videos: Object.fromEntries([...ids, '17', '18'].map((id) => [id, GOOD])) }));
  { const h18 = render(many), op = h18.match(/<section class="openers"[^]*?<\/section>/)?.[0] || '';
    assert.ok(h18.includes('class="more"') && op && !op.includes('href="#v9"') && op.includes('href="#v16"'), 'openings list: measured videos only (#18 has no usual)'); }
  assert.ok(hm.includes('>1.03×<'), 'near 1× keeps two decimals');
  assert.ok(hm.includes('%* engagement') && hm.includes('<th>Usual count</th>'), 'engagement from 3 of the 4 counts is marked');
  assert.ok(hm.includes('7 more, in brief') && hm.includes('1 more, in brief') && hm.indexOf('id="v5"') < hm.indexOf('id="v6"') && hm.indexOf('id="v12"') < hm.indexOf('id="v13"'), 'middle folded into briefs, in rank order');
  fs.rmSync(many, { recursive: true }); }
assert.ok(h2.indexOf('id="take"') < h2.indexOf('id="overview"') && h2.indexOf('id="overview"') < h2.indexOf('id="batch"'), 'what to take opens the page, before the board');
assert.ok(h2.includes('href="#overview">All videos</a>') && /<h2>“[^<]+”<\/h2>/.test(h2), 'cards lead with the opening line and link back to the board');
assert.ok(h2.includes('class="numbers"') && !h2.includes('class="openers"') && h2.includes('How to read') && h2.includes('href="#main"') && !h2.includes('<script'), 'numbers table and guide; short batches skip the openings list; no script');
assert.ok(!html.includes('class="numbers"') && !html.includes('class="winners"'), 'single video: no comparison tables');
assert.ok(!html.includes('class="board"') && !html.includes('<dt>Saves</dt>') && !html.includes('class="lead"') && html.includes('id="take"') && html.includes('>Opening line<') && (html.match(/>The opening</g) || []).length <= 1, 'single video: no board, unreported saves left out, no lead without a baseline, the sheet at the top with its opening line, no second "The opening" heading');
fs.rmSync(two, { recursive: true });

// CSS pruning: a rule stays when one of its selectors uses only classes on the page; :not() and tag rules don't count; @media pruned inside
assert.equal(shake('a{x:1}.a,.b .c{y:2}.d:not(.e){z:3}@media (w){.a{q:1}.f{r:1}}@media (v){.f{s:1}}@font-face{f:1}', new Set(['a', 'd'])), 'a{x:1}.a{y:2}.d:not(.e){z:3}@media (w){.a{q:1}}@font-face{f:1}');
{ const css = (h) => h.slice(h.indexOf('<style>'), h.indexOf('</style>')); assert.ok(!css(html).includes('.bhead') && css(h2).includes('.bhead') && css(h2).includes('.lead'), 'each report ships only the CSS it uses');
  assert.ok((h2.match(/<path /g) || []).length === 1 && h2.includes('<path id="m" ') && (h2.match(/<use href="#m"\/>/g) || []).length === 2, 'the logo path is drawn once and reused in the same viewBox'); }
// multiples never round across the lines the report draws; cuts never split an emoji; "5 x 4" is not a multiple
assert.deepEqual([1.49, 1.5, 0.999, 9.96, 0.15, 1.03, 57.37, 1.1, 1.11, 1.2e-7, 0.014].map(fx), ['1.49×', '1.5×', '0.99×', '10×', '0.15×', '1.03×', '57×', '1.1×', '1.11×', '<0.01×', '0.014×']);
assert.equal(cut('First, Microsoft has a huge outage. Then the FAA.', 44), 'First, Microsoft has a huge outage. Then…', 'cuts end on a word');
{ const s2 = scale([0.1, 10]); assert.ok(Math.abs(s2.x(10) - s2.x(1) - (s2.x(1) - s2.x(0.1))) < 1e-9 && s2.x(2) - s2.x(1) > s2.x(4) - s2.x(2) - 1e-9 && Math.abs(s2.x(2) - s2.x(1) - (s2.x(4) - s2.x(2))) < 1e-9, 'log scale: equal ratios sit equal distances apart'); }
assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(cut('Best setup ever 😀 for real', 17)) && cut('ab', 5) === 'ab');
assert.equal(cut('a\u0301'.repeat(6), 4), 'a\u0301'.repeat(3) + '…', 'a cut keeps each accent with its letter');
assert.equal(figures('a 5 x 4 grid'), 'a 5 x 4 grid');
// board scale: 1× between the ends, ends on 1-2-5 steps around the data, values clamped inside
{ const s = scale([0.15, 7.36]); assert.deepEqual([s.ticks[0], s.ticks.at(-1)], [0.1, 10]); assert.ok(s.x(1) > 0.4 && s.x(1) < 0.6 && s.x(0.15) < s.x(1) && s.x(0) === 0 && s.x(1e9) === 1);
  const up = scale([1.2, 57]); assert.deepEqual([up.ticks[0], up.ticks.at(-1)], [0.2, 100]); assert.deepEqual(scale([]).ticks, [0.2, 0.5, 1, 2, 5]); }

// one silent video, no images, a leftover batch block and a non-number stat: no batch, no empty image or transcript UI, escaped
const one = fs.mkdtempSync(path.join(os.tmpdir(), 'analyze-one-'));
fs.mkdirSync(path.join(one, '1')); fs.writeFileSync(path.join(one, '1', 'video.json'), JSON.stringify({ ...vid, transcript: [], wpm: 0, shots: { ...vid.shots, avg_len_s: '<b>x' }, baseline: { multiple: 2, median_views: 5, posts: 5, from: 'Q&A' } }));
fs.writeFileSync(path.join(one, 'analysis.json'), JSON.stringify({ title: 'T1', videos: { 1: { ...GOOD, hook: { text_on_screen: 'WAIT' } } }, batch: { summary: 's' } }));
const h1 = render(one);
assert.ok(!h1.includes('Across') && !h1.includes('0.5 s') && !h1.includes('Contact sheet') && !h1.includes('Full transcript') && !h1.includes('wpm'), 'silent, imageless single video');
assert.ok(!h1.includes('&lt;b&gt;x') && !h1.includes('<b>x'), 'invalid saved stat omitted');
assert.ok(!h1.includes('Q&amp;A'), 'invalid baseline date omitted');
fs.rmSync(one, { recursive: true });

// CLI entry must work through a symlink and a path with a space (how the skill is normally run)
const link = path.join(dir, 'link dir');
fs.symlinkSync(path.dirname(fileURLToPath(import.meta.url)), link, process.platform === 'win32' ? 'junction' : 'dir');
for (const f of ['render.mjs', 'fetch.mjs']) assert.equal(spawnSync(process.execPath, [path.join(link, f)]).status, 2, `${f} usage via symlink`);
const url = 'https://www.youtube.com/shorts/example';
const script = path.join(dir, 'custom transcriber.mjs');
fs.writeFileSync(script, `import fs from 'node:fs';
fs.writeFileSync(process.argv[3], JSON.stringify({ words: [{ w: process.argv[2], start: 0, end: 1 }] }));`);
assert.deepEqual(parseArgs([dir, url, '--keep', '--transcribe', script, '--replace']),
  { outDir: dir, urls: [url], opts: { keep: true, transcribe: script, replace: true } });
for (const args of [['--other'], ['--cookies-from-browser'], ['--transcribe', '--keep'], ['--cookies-from-browser', 'invalid'],
  ['--transcribe', dir], ['--transcribe', script + '.missing']]) assert.throws(() => parseArgs([dir, url, ...args]));
assert.throws(() => parseArgs(['out%d', url]), /cannot contain %/);
for (const bad of ['ftp://youtube.com/a', 'http://tiktok.com/a', 'https://youtube.com.example.com/a', 'https://user@youtube.com/a',
  'https://youtube.com:99/a', 'https://example.com/a', 'https://tiktok.com\\video', '--config-location'])
  assert.throws(() => parseArgs([dir, bad]));
for (const host of ['vm.tiktok.com', 'vt.tiktok.com', 'm.youtube.com', 'youtu.be', 'instagram.com'])
  assert.deepEqual(parseArgs([dir, `https://${host}/v`]).opts, {});
assert.throws(() => downloaderArgs(['-J'], 'https://example.org/channel/shorts'), /supported HTTPS/);
for (const options of [['--no-playlist'], ['--flat-playlist']]) {
  for (const link of [url, 'https://vm.tiktok.com/test', 'https://www.tiktok.com/@profile', 'https://www.instagram.com/reel/id/']) {
    const args = downloaderArgs(options, link);
    const root = args[args.indexOf('--plugin-dirs') + 1];
    const youtube = link === url ? ['--js-runtimes', 'node', '--remote-components', 'ejs:github'] : [];
    assert.deepEqual(args, ['--ignore-config', ...youtube, ...options, '--no-plugin-dirs',
      '--downloader', 'native', '--plugin-dirs', root, '--use-postprocessor', 'AnalyzeStrictCookies:when=pre_process', '--', link]);
    assert.ok(fs.existsSync(path.join(root, 'analyze/yt_dlp_plugins/postprocessor/analyze_strict_cookies.py')));
  }
}
assert.deepEqual([0, 1, 2].map(n => batchStatus(n, 2)), [0, 3, 1]);
assert.throws(() => run('analyze-missing-command', []), /analyze-missing-command not found; install it/);
assert.throws(() => run(process.execPath, ['-e', 'console.error("first diagnostic");process.exit(1)']), /first diagnostic/);
{
  const calls = [];
  const tooMany = new Error("yt-dlp: ERROR: Unable to download video subtitles for 'en': HTTP Error 429: Too Many Requests");
  const warning = downloadWithCaptions((flags) => {
    calls.push(flags);
    if (flags.includes('--write-subs')) throw tooMany;
  }, true);
  assert.match(warning, /HTTP 429/);
  assert.equal(calls.length, 2, 'subtitle rate limiting retries only the media, once');
  assert.deepEqual(calls[1], ['--no-write-subs', '--no-write-auto-subs']);
  assert.throws(() => downloadWithCaptions(() => { throw tooMany; }, false), /429/);
  assert.throws(() => downloadWithCaptions(() => { throw new Error('video download failed HTTP 429'); }, true), /video download failed/);
  const info = { id: 'abcd', width: 64, height: 96, webpage_url: 'https://www.youtube.com/watch?v=abcd' };
  assert.equal(isYoutubeShort(info, [], 180), false);
  assert.equal(isYoutubeShort(info, [{ id: 'abcd' }], 60), true);
  assert.equal(isYoutubeShort(info, [{ id: 'efgh' }], 60), false);
  assert.equal(isYoutubeShort(info, [{ id: 'abcd' }], 1021), false, 'a long video never qualifies, even through a Shorts URL');
  const longDir = fs.mkdtempSync(path.join(os.tmpdir(), 'analyze-long-'));
  try {
    fs.mkdirSync(path.join(longDir, '1'));
    fs.writeFileSync(path.join(longDir, '1', 'video.json'), JSON.stringify({
      ...vid, platform: 'Youtube', duration: 1021, baseline: { multiple: 9, median_views: 100, posts: 20 }, transcript_note: warning,
    }));
    fs.writeFileSync(path.join(longDir, 'analysis.json'), JSON.stringify({ videos: { 1: GOOD } }));
    const report = render(longDir);
    assert.match(report, /YouTube video exceeds Shorts length/);
    assert.match(report, /YouTube subtitle request returned HTTP 429/);
    assert.doesNotMatch(report, />9×<|>9\.0×</, 'legacy long YouTube videos render without their Shorts score');
  } finally { fs.rmSync(longDir, { recursive: true }); }
}

const tracks = fs.mkdtempSync(path.join(dir, '.captions-'));
const track = (name, data) => fs.writeFileSync(path.join(tracks, name), data);
track('id.fr.vtt', vtt);
track('id.en.vtt', 'WEBVTT' + cue(0, 1, '<c></c>'));
assert.deepEqual(readTranscript(tracks, 'media'), { transcript: [], transcript_source: 'none: no English platform captions' }, 'no captions: continue without a transcript');
assert.deepEqual(readTranscript(tracks, 'media with spaces', script).transcript, [{ start: 0, end: 1, text: 'media with spaces' }]);
fs.writeFileSync(script, `import fs from 'node:fs'; fs.writeFileSync(process.argv[3], '{"words":[{}]}');`);
assert.throws(() => readTranscript(tracks, 'media', script), /invalid transcriber output/);
track('id.en.srt', '1\r\n00:00:00,125 --> 00:00:01,500\r\nSRT text\r\n');
assert.deepEqual(readTranscript(tracks).transcript, [{ start: 0.13, end: 1.5, text: 'SRT text' }]);
track('id.en-US.vtt', vtt);
track('id.en-GB.vtt', 'WEBVTT' + cue(0, 1, 'first'));
assert.equal(readTranscript(tracks, 'media', script).transcript[0].text, 'first');
assert.deepEqual(parseVtt('WEBVTT\n\nbad --> 0\ntext\n\n00:04.000 --> 00:01.000\ntext'), []);

const target = path.join(dir, 'saved');
const stage = () => {
  const tmp = fs.mkdtempSync(path.join(dir, '.stage-'));
  fs.writeFileSync(path.join(tmp, 'video.json'), '{"id":"saved"}');
  return tmp;
};
commitVideo(stage(), target, false);
fs.writeFileSync(path.join(target, 'note'), 'original');
const retry = stage();
assert.throws(() => commitVideo(retry, target, false), /--replace/);
assert.throws(() => commitVideo(retry + '.missing', target, true), /ENOENT/);
assert.equal(fs.readFileSync(path.join(target, 'note'), 'utf8'), 'original');
commitVideo(retry, target, true);
assert.ok(!fs.existsSync(path.join(target, 'note')));
assert.throws(() => commitVideo(stage(), tracks, true), /unrelated/);

const checkBatch = batch => check({ videos: { 1: GOOD }, batch }, [vid]);
for (const batch of [[], { patterns: 'x' }, { for_you: [1] }, { summary: [] }, { patterns: [null] },
  { patterns: [{ title: 'p', detail: 'd', videos: '1' }] }]) assert.ok(checkBatch(batch).length);
assert.match(checkBatch({ patterns: [{ title: 'p', detail: 'd', videos: ['constructor'] }] }).join(), /unknown video/);
for (const a of [{ topic: 4 }, { hook: [] }, { hook: { spoken: 'hi there', visual: [] } }, { steal: 'x' },
  { structure: [{ t: '0:00-0:01', beat: ' ' }] }]) assert.ok(probs(a).length);
assert.ok(check({ title: 1, videos: { 1: GOOD } }, [vid]).length);
assert.ok(check({ videos: [] }, [vid]).length);
assert.match(check({ videos: {} }, [{ ...vid, id: 'constructor' }]).join(), /missing/);
const beats = (...times) => ({ videos: { 1: { ...GOOD, structure: times.map(t => ({ t, beat: 'x' })) } } });
assert.deepEqual(check(beats('0:00-0:04'), [{ ...vid, duration: 4.2 }]), []);
assert.ok(check(beats('0:00-0:05', '0:05-0:05'), [{ ...vid, duration: 4.2 }]).length);
assert.ok(check(beats('0:05-0:05'), [{ ...vid, duration: 4.2 }]).length, 'a beat may not start after the video ends');
{ const bad = beats('0:00-0:04'); bad.videos[1].hook = { ...GOOD.hook, spoken: { toString: 1 } }; assert.ok(check(bad, [{ ...vid, duration: 4.2 }]).some((p) => p.includes('hook')), 'a non-string hook is reported, not thrown'); }

const reportDir = fs.mkdtempSync(path.join(dir, '.report-'));
const writeAnalysis = videos => fs.writeFileSync(path.join(reportDir, 'analysis.json'), JSON.stringify({ videos }));
writeAnalysis({});
assert.throws(() => render(reportDir), /no fetched videos/);
const evidenceDir = path.join(reportDir, '1');
fs.mkdirSync(evidenceDir);
const meta = value => fs.writeFileSync(path.join(evidenceDir, 'video.json'), JSON.stringify(value));
meta({ ...vid, id: '../outside' });
writeAnalysis({ 1: GOOD });
assert.throws(() => render(reportDir), /match directory/);
meta({ ...vid, url: 'javascript:void(0)' });
assert.ok(!render(reportDir).includes('javascript:'));
writeAnalysis({ 1: GOOD, '../outside': GOOD });
assert.throws(() => render(reportDir), /unknown analysis video/);
writeAnalysis({ 1: GOOD });
fs.renameSync(evidenceDir, path.join(reportDir, 'unsafe id'));
assert.throws(() => render(reportDir), /invalid video directory/);
fs.renameSync(path.join(reportDir, 'unsafe id'), evidenceDir);
const frame = path.join(evidenceDir, 'hook.jpg');
if (process.platform !== 'win32') {
  fs.symlinkSync(script, frame);
  assert.throws(() => render(reportDir), /outside run/);
  fs.unlinkSync(frame);
}
fs.writeFileSync(frame, 'test frame');
const renderCli = (...args) => spawnSync(process.execPath, [path.join(link, 'render.mjs'), reportDir, ...args], { encoding: 'utf8' });
assert.equal(renderCli().status, 0);
assert.match(fs.readFileSync(path.join(reportDir, 'report.html'), 'utf8'), /data:image\/jpeg;base64/);
fs.writeFileSync(path.join(reportDir, 'report.html'), 'original');
assert.match(renderCli().stderr, /--force/);
assert.equal(fs.readFileSync(path.join(reportDir, 'report.html'), 'utf8'), 'original');
for (const f of ['metrics.csv', 'cheatsheet.html']) fs.rmSync(path.join(reportDir, f));
assert.equal(renderCli('--force').status, 0);
assert.ok(fs.readFileSync(path.join(reportDir, 'report.html'), 'utf8').includes('.strip :nth-child(6) i{background-position:100%}'), 'the six strip cells each show their own frame');
assert.ok(fs.readFileSync(path.join(reportDir, 'metrics.csv'), 'utf8').startsWith('\uFEFFid,rank,') && fs.readFileSync(path.join(reportDir, 'cheatsheet.html'), 'utf8').includes('One-page sheet'), 'the CLI writes all three files');
{ const r = path.join(reportDir, 'report.html'), keep = fs.readFileSync(r, 'utf8'); fs.rmSync(path.join(reportDir, 'metrics.csv')); fs.mkdirSync(path.join(reportDir, 'metrics.csv'));
  assert.equal(renderCli('--force').status, 1); assert.equal(fs.readFileSync(r, 'utf8'), keep, 'a blocked destination stops the run before any file changes'); fs.rmSync(path.join(reportDir, 'metrics.csv'), { recursive: true }); }
if (process.platform !== 'win32') { const r = path.join(reportDir, 'report.html'); fs.renameSync(r, r + '.keep'); fs.symlinkSync(path.join(reportDir, 'nowhere.html'), r);
  assert.match(renderCli().stderr, /--force/, 'a first render never replaces an existing name, not even a dangling link'); assert.ok(fs.lstatSync(r).isSymbolicLink()); fs.unlinkSync(r); fs.renameSync(r + '.keep', r); }
assert.equal(renderCli('--other').status, 2);
assert.ok(!fs.readdirSync(reportDir).some((f) => f.endsWith('.tmp')), 'no temp files are left behind, even after a refused render');

// CI supplies the repository checker explicitly. Installed skills can run standalone.
const inventoryChecker = process.argv[2];
if (inventoryChecker) {
  const fixture = fs.mkdtempSync(path.join(dir, '.inventory-'));
  const shipped = './skills/content/example';
  const skill = path.join(fixture, shipped);
  fs.mkdirSync(path.join(fixture, '.claude-plugin'));
  fs.mkdirSync(path.join(fixture, 'skills/in-progress/beta'), { recursive: true });
  const inventory = (skills, status) => {
    fs.writeFileSync(path.join(fixture, '.claude-plugin/plugin.json'), JSON.stringify({ skills }));
    const result = spawnSync(process.execPath, [path.resolve(inventoryChecker)], { cwd: fixture, encoding: 'utf8' });
    assert.equal(result.status, status, result.stderr);
  };
  inventory([], 1);
  fs.mkdirSync(skill, { recursive: true });
  inventory([shipped], 1); // missing SKILL.md
  fs.writeFileSync(path.join(skill, 'SKILL.md'), '---\nname: example\ndescription: example skill\n---\n');
  inventory([], 1);
  inventory(null, 1);
  inventory([shipped, shipped], 1);
  inventory(['./skills/in-progress/beta'], 1);
  inventory([shipped], 0);
}
// poster metrics from video.json alone: rates, views per day, hook speed (words in the first 3 s split by time)
const mx = metrics({ ...vid, upload_date: '20261101', fetched_at: '2026-11-11', followers: 500, stats: { views: 1000, likes: 50, comments: 5, shares: 10, saves: 20 }, caption: 'go #a #b #a' }, '2026-11-11');
assert.deepEqual([mx.age_days, mx.views_per_day, mx.views_per_follower, mx.engagement_pct, mx.share_pct, mx.first_cut_s, mx.first_word_s, mx.words_first_3s, mx.hashtags],
  [10, 100, 2, 8.5, 1, 10, 0, 2, ['#a', '#b']]);
assert.deepEqual([metrics({ ...vid, transcript: [], stats: {} }).engagement_pct, metrics({ ...vid, transcript: [] }).words_first_3s], [null, null]);
// metrics.csv: spreadsheet formulas from platform text are neutralised
{ const cd = fs.mkdtempSync(path.join(os.tmpdir(), 'analyze-csv-'));
  fs.mkdirSync(path.join(cd, '1')); fs.writeFileSync(path.join(cd, '1', 'video.json'), JSON.stringify({ ...vid, uploader: '=HYPERLINK("x")' }));
  fs.writeFileSync(path.join(cd, 'analysis.json'), JSON.stringify({ videos: { 1: GOOD }, tldr: ['one video'] }));
  const sheet = csv(cd);
  assert.ok(sheet.startsWith('\uFEFFid,rank,creator,') && sheet.includes('engagement_pct,engagement_counts,') && sheet.includes(`"'=HYPERLINK(""x"")"`) && !/,=/.test(sheet), 'csv escaped');
  assert.match(sheet, /"'=HYPERLINK\(""x""\)",,https:/, 'older runs have a blank verified handle');
  assert.doesNotMatch(render(cd), /@=HYPERLINK/, 'a display name does not become a handle');
  assert.ok(render(cd).includes('<ul class="tldr"><li>one video</li>'), 'tldr in header');
  assert.match(check({ videos: { 1: GOOD }, tldr: 'x' }, [vid]).join(), /tldr/);
  // a silent video whose opening is only visual still reaches the sheet and the spreadsheet
  fs.writeFileSync(path.join(cd, '1', 'video.json'), JSON.stringify({ ...vid, transcript: [] }));
  fs.writeFileSync(path.join(cd, 'analysis.json'), JSON.stringify({ videos: { 1: { ...GOOD, hook: { visual: 'Phone held up to camera' } } } }));
  assert.ok(cheatsheet(cd).includes('Visual: Phone held up to camera') && csv(cd).includes('Phone held up to camera,visual'), 'visual-only opening kept, with its source');
  fs.rmSync(cd, { recursive: true }); }

// prose: long paragraphs break every 2 sentences, blank lines are kept, figures with units go bold, entities stay intact
const long = Array.from({ length: 6 }, (_, i) => `Sentence ${i} has several words in it to pass the length limit easily.`).join(' ');
assert.equal((prose(long).match(/<p>/g) || []).length, 3);
assert.equal((prose('Short one. Short two.\n\nNew para.').match(/<p>/g) || []).length, 2);
assert.equal(figures(esc("got 7.36x and 12.8K views, 0.28% shares, Kallaway's 2026 post")), 'got <b class="fig">7.36×</b> and <b class="fig">12.8K</b> views, <b class="fig">0.28%</b> shares, Kallaway&#39;s 2026 post');
assert.ok(!prose('<script>x</script>').includes('<script>'), 'prose escapes');
assert.equal(prose('He said "go" and it\'s done.'), '<p>He said “go” and it’s done.</p>', 'curly quotes');
assert.equal(figures('1.1–1.2M views on 2026-11-24'), '<b class="fig">1.1–1.2M</b> views on 2026-11-24', 'ranges bold whole, dates untouched');

// scout: profile links only, ranked against the settled median, fresh posts flagged but kept out of it
assert.equal(profileList('https://www.tiktok.com/@kallaway.marketing?lang=en'), 'https://www.tiktok.com/@kallaway.marketing');
assert.equal(profileList('https://www.youtube.com/@moultonpoint/videos'), 'https://www.youtube.com/@moultonpoint/shorts');
assert.equal(profileList('https://www.instagram.com/NetworkChuck?hl=en'), 'https://www.instagram.com/networkchuck/reels/');
assert.equal(profileList('https://www.instagram.com/networkchuck/reels/'), 'https://www.instagram.com/networkchuck/reels/');
for (const bad of ['https://www.tiktok.com/@u/video/1', 'https://www.youtube.com/watch?v=x', 'https://www.instagram.com/reel/ABC/', 'https://www.instagram.com/explore/']) assert.throws(() => profileList(bad), /profile/);
const grid = (nodes, profiles = []) => `<script type="application/json" data-sjs>${JSON.stringify({ require: [
  ['RelayPrefetchedStreamCache', 'next', [], ['profile', { __bbox: { result: { data: {
    xig_user_by_username: { pk: '321', polaris_clips_connection: { edges: nodes.map((node) => ({ node })) } },
  } } } }]],
  ...profiles.map((xig_user_by_username) => ({ data: { xig_user_by_username } })),
] })}</script>`;
const reelNode = (code, play_count) => ({ product_type: 'clips', code, play_count, like_count: 25, comment_count: 0 });
const { reels: igReels, creator_handle: igHandle } = parseInstagramReels(grid([
  { ...reelNode('newest', 1200), clips_tab_pinned_user_ids: ['321'] }, reelNode('older', 300),
  { ...reelNode('hidden', 999), like_and_view_counts_disabled: true }, reelNode('older', 404),
  { code: 'photo', product_type: 'feed' },
], [{ pk: '123', username: 'different' }, { pk: '321', username: 'verified.name' }]));
assert.equal(igHandle, 'verified.name', 'the grid owner is matched against profile metadata by account ID');
assert.deepEqual(igReels.map((p) => [p.id, p.view_count, p.like_count, p.comment_count, p.pinned]), [
  ['older', 300, 25, 0, null], ['hidden', null, null, 0, null], ['newest', 1200, 25, 0, true],
], 'Instagram public grid counts retain order, zeros, missing fields and pin status');
assert.equal(igReels.at(-1).url, 'https://www.instagram.com/reel/newest/');
assert.deepEqual(parseInstagramReels('<title>Log in</title>'), { reels: [], creator_handle: null });
assert.equal(parseInstagramReels(grid([reelNode('one', 30)], [{ pk: '123', username: 'different' }])).creator_handle, null);
{
  const { reels } = parseInstagramReels(grid([
    reelNode('top', 900), reelNode('second', 600),
    ...[100, 200, 300, 400, 500].map((v) => reelNode('peer-' + v, v)),
    { ...reelNode('pinned', 10000), clips_tab_pinned_user_ids: ['321'] },
    { ...reelNode('fresh', 10000), taken_at: now - 60 },
  ]));
  const first = instagramComparison({ id: 'top' }, reels, now);
  assert.deepEqual([first.views, first.baseline.posts, first.baseline.median_views, first.baseline.multiple, first.baseline.undated_posts], [900, 6, 350, 900 / 350, 6], 'Instagram comparison uses the public grid, excluding target, pinned and known fresh reels');
  const missing = instagramComparison({ id: 'off-grid' }, reels, now);
  assert.equal(missing.views, null);
  assert.equal(missing.baseline.multiple, null);
  assert.match(missing.baseline.error, /view count unavailable/);
  assert.equal(instagramComparison({ id: 'off-grid', view_count: 777 }, reels, now).views, 777);
  const vs = ['top', 'second'].map((id) => {
    const { views, views_source, baseline } = instagramComparison({ id }, reels, now);
    return { ...vid, id, platform: 'Instagram', uploader: 'Display Name', creator_handle: 'actual', stats: { ...vid.stats, views, views_source }, baseline };
  });
  const loaded = { dir, an: { videos: { top: GOOD, second: GOOD } }, vids: vs };
  const report = render(dir, loaded);
  assert.match(report, /class="board"[^]*?2\.6×[^]*?900 plays[^]*?<\/section>/, 'Instagram views and multiple in the board');
  assert.match(report, /<dt>Plays<\/dt><dd>900<\/dd>/, 'Instagram views on the video card');
  assert.match(report, /class="date">@actual · /, 'the card credits the verified handle');
  assert.doesNotMatch(report, /@Display Name/);
  const [header, top] = csv(dir, loaded).split('\n').map(l => l.split(','));
  assert.deepEqual(['plays', 'multiple', 'creator', 'creator_handle'].map((key) => top[header.indexOf(key)]), ['900', String(900 / 350), 'Display Name', 'actual']);
  const post = (urls, metadata = { taken_at: 1795352274 }) => `<script type="application/json">${JSON.stringify({ xig_polaris_media: {
    code: 'top', if_not_gated_logged_out: { product_type: 'clips', user: { username: 'actual', full_name: 'Display Name' },
      ...metadata, like_count: 15, comment_count: 0, video_versions: urls.map((url) => ({ url })) },
  } })}</script>`;
  const cdn = 'https://instagram.example.fbcdn.net/v/reel.mp4';
  const data = parseInstagramReel(post(['https://other.example/download', cdn]), 'top');
  assert.deepEqual([data.info.channel, data.info.uploader, data.info.upload_date, data.info.comment_count, data.source], ['actual', 'Display Name', '20261122', 0, cdn], 'public Reel metadata supplies the creator handle and trusted media URL');
  assert.equal(creatorHandle(data.info), 'actual');
  assert.equal(creatorHandle({ extractor_key: 'Instagram', uploader: 'looks_like_a_handle' }), null);
  assert.throws(() => parseInstagramReel(post(['https://other.example/download']), 'top'), /no downloadable video/);
  for (const taken_at of [undefined, null, 0, '1795352274', -1, 253402300800]) {
    assert.equal(parseInstagramReel(post([cdn], { taken_at }), 'top').info.upload_date, null, 'missing or unusable public timestamp');
  }
  const dated = { ...vs[0], upload_date: data.info.upload_date, fetched_at: '2026-11-29' };
  for (const [upload_date, expected] of [[dated.upload_date, ['2026-11-22', '7', '129']], ['2026-11-22', ['2026-11-22', '7', '129']],
    [null, ['', '', '']], [undefined, ['', '', '']], ['20260230', ['', '', '']]]) {
    const single = { dir, an: { date: '2026-11-29', videos: { top: GOOD } }, vids: [{ ...dated, upload_date }] };
    const [columns, row] = csv(dir, single).split('\n').map((line) => line.split(','));
    assert.deepEqual(['upload_date', 'age_days', 'plays_per_day'].map((key) => row[columns.indexOf(key)]), expected);
    const html = render(dir, single);
    if (expected[0]) {
      assert.match(html, /class="date">@actual · Nov 22, 2026 · /);
      assert.match(html, /7 d old/);
    } else {
      assert.match(html, /class="date">@actual · <a /);
      assert.doesNotMatch(html, /\d+ (?:days?|months?) old|<dt>Views per day<\/dt>/);
    }
  }
}
assert.equal(creatorHandle({ extractor_key: 'Youtube', uploader_id: '@Handleé', uploader: 'Display Name' }), 'Handleé');
assert.equal(channelCreator({ extractor_key: 'YoutubeTab', webpage_url: 'https://www.youtube.com/@input/shorts', uploader: 'Title' }), null);
assert.equal(creatorHandle({ extractor_key: 'TikTok', uploader_id: '1234', uploader: 'actual.name' }), 'actual.name');
const ttList = { extractor_key: 'TikTokUser', title: 'input', id: 'account', entries: [
  { ie_key: 'TikTok', channel_id: 'other', uploader: 'another' }, { ie_key: 'TikTok', channel_id: 'account', uploader: 'verified' },
] };
assert.equal(channelCreator(ttList), 'verified');
assert.equal(channelCreator({ ...ttList, entries: ttList.entries.slice(0, 1) }), null);
assert.equal(rank([1, 2, 3, 4, 5].map((i) => ({ view_count: i * 100, timestamp: 1 })), 1e9), null, 'five settled posts leave each only 4 peers, short of the 5 fetch needs');
const ranked = rank([...[1, 2, 3, 4, 5, 6].map((i) => ({ view_count: i * 100, timestamp: 1, url: 'https://x/' + i, title: 'p' + i })), { view_count: 9000, timestamp: 1e9, url: 'javascript:x' }], 1e9 + 60);
assert.deepEqual([ranked.median_views, ranked.posts[0].multiple, ranked.posts[0].fresh, ranked.posts[0].url, ranked.posts[1].multiple], [350, 9000 / 350, true, null, 2]); // 600 against the other five (median 300), as fetch measures it
const round2 = [];
const regression = (name, test) => round2.push({ name, test });
const cli = (file, args, opts = {}) => spawnSync(process.execPath, [fileURLToPath(new URL(file, import.meta.url)), ...args], { encoding: 'utf8', ...opts });

regression('H1 cookie-free fetch and scout', async () => {
  const homes = ['https://www.instagram.com/alice/reels/', 'https://www.tiktok.com/@alice', 'https://www.youtube.com/@alice/shorts'];
  const failures = [];
  const verify = (fn) => { try { fn(); } catch (error) { failures.push(error.message); } };
  for (const home of homes) {
    verify(() => assert.throws(() => parseArgs([dir, home, '--cookies-from-browser', 'firefox']), /unknown option/));
    verify(() => assert.equal(cli('./scout.mjs', [home, '--cookies-from-browser', 'firefox'], { env: { ...process.env, PATH: '' } }).status, 2));
    verify(() => assert.equal(cli('./fetch.mjs', [dir, home, '--cookies', 'fake.txt']).status, 2));
  }
  if (!downloaderInstalled) return 'yt-dlp unavailable';
  {
    const { createServer } = await import('node:http');
    const { once } = await import('node:events');
    const { spawn } = await import('node:child_process');
    const requests = [];
    const server = createServer((req, res) => {
      requests.push([req.url, req.headers.cookie, req.headers.authorization]);
      if (req.url === '/public') res.writeHead(302, { Location: '/clip.mp4', 'Set-Cookie': 'synthetic_guest=1; Path=/' }).end();
      else res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': '3' }).end('xyz');
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      for (const [index, home] of homes.entries()) {
        requests.length = 0;
        const output = path.join(dir, 'strict-loopback-' + index + '.mp4');
        const args = downloaderArgs(['-o', output], home);
        const local = `http://127.0.0.1:${server.address().port}/public`;
        const proc = spawn('yt-dlp', [...args.slice(0, -2), '--add-header', 'Cookie:synthetic_input=1',
          '--add-header', 'Authorization:synthetic', '--', local]);
        let stderr = '';
        proc.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
        const [status] = await once(proc, 'close');
        verify(() => assert.equal(status, 0, stderr));
        verify(() => assert.equal(fs.readFileSync(output, 'utf8'), 'xyz'));
        verify(() => assert.ok(requests.some(([url]) => url === '/public') && requests.some(([url]) => url === '/clip.mp4')));
        verify(() => assert.ok(requests.every(([, cookie, auth]) => !cookie && !auth), `${home} sent ${JSON.stringify(requests)}`));
      }
    } finally { server.close(); }
  }
  assert.deepEqual(failures, []);
});

regression('H5 installed instructions match the supported routes', () => {
  const skill = fs.readFileSync(new URL('../SKILL.md', import.meta.url), 'utf8');
  const routing = skill.split('\n').find((line) => line.startsWith('0. '));
  const metadata = fs.readFileSync(new URL('../agents/openai.yaml', import.meta.url), 'utf8');
  assert.match(routing, /Profile link\? Scout first/);
  assert.match(skill, /For an Instagram profile, run the same scout command/);
  assert.doesNotMatch(metadata, /unsupported|cookies-from-browser|signed-in browser/i);
  assert.doesNotMatch(skill, /profiles aren't supported|has no baseline|doesn't check numbers|cookies-from-browser|signed-in browser/);
  assert.match(skill, /Instagram public Reels grid/);
  assert.match(skill, /unsupported numbers in prose/);
});

const tableRows = (loaded) => {
  const [columns, ...rows] = csv(loaded.dir, loaded).trimEnd().slice(1).split('\n').map((line) => line.split(','));
  return Object.fromEntries(rows.map((row) => [row[0], Object.fromEntries(columns.map((column, i) => [column, row[i]]))]));
};

regression('M2 a caller-provided Shorts path cannot classify landscape media', () => {
  const info = { id: 'cut', width: 640, height: 360, webpage_url: 'https://www.youtube.com/watch?v=cut' };
  assert.equal(isYoutubeShort({ ...info, original_url: 'https://www.youtube.com/shorts/cut' }, [{ id: 'other' }], 3), false);
  assert.equal(isYoutubeShort({ ...info, width: 360, height: 640 }, [{ id: 'cut' }], 3), true);
});

regression('M3 ranking stays within valid comparison groups', () => {
  const video = (id, platform, duration, multiple, creator_handle) => ({
    ...vid, id, platform, duration, media_duration: duration, media_width: 64, media_height: 96, creator_handle, stats: { views: multiple * 100 }, url: 'https://www.youtube.com/watch?v=' + id,
    baseline: { multiple, median_views: 100, posts: 8, format: platform === 'Youtube' ? 'short' : 'reel' },
  });
  const vids = [
    video('short', 'Youtube', 122, 2, 'alice'),
    video('long', 'Youtube', 1020, 9, 'alice'),
    video('reel', 'Instagram', 28, 4, 'alice'),
    video('short2', 'Youtube', 60, 1.5, 'alice'),
    video('short3', 'Youtube', 60, 8, 'bob'),
  ];
  const loaded = { dir, vids, an: { videos: Object.fromEntries(vids.map((v) => [v.id, GOOD])) } };
  const rows = tableRows(loaded);
  assert.deepEqual(Object.fromEntries(vids.map((v) => [v.id, rows[v.id].rank])), { short: '1', long: '', reel: '1', short2: '2', short3: '1' });
  assert.equal(rows.long.multiple, '');
  const report = render(dir, loaded);
  assert.doesNotMatch(report, /class="lead"/);
  const longRow = report.match(/<li><a href="#vlong"[^]*?<\/li>/)[0];
  assert.doesNotMatch(longRow, /<b>#\d/);
});

regression('L3 an unranked board keeps raw views', () => {
  const vids = [{ ...vid, baseline: {} }, { ...vid, id: '2', baseline: {}, stats: { views: 2222 } }];
  const report = render(dir, { dir, vids, an: { videos: { 1: GOOD, 2: GOOD } } });
  const board = report.match(/class="board flat"[\s\S]*?<\/section>/)[0];
  assert.match(board, /1\.0K views[\s\S]*2\.2K views/);
});

const relay = (key, records) => ' <script type="application/json">' +
  JSON.stringify(records.map((record) => ({ [key]: record }))) + '</script>';
const gridOwner = (username, pk, nodes) => ({
  username, pk, polaris_clips_connection: { edges: nodes.map((node) => ({ node })) },
});
const publicGrid = (...profiles) => relay('xig_user_by_username', profiles);
const publicReel = (id, metadata = {}) => relay('xig_polaris_media', [{
  code: id,
  if_not_gated_logged_out: { product_type: 'clips', user: { username: 'alice', full_name: 'Alice Example' },
    video_versions: [{ url: 'https://video.cdninstagram.com/' + id + '.mp4' }], ...metadata },
}]);
const withPreload = (source) => {
  const file = path.join(fs.mkdtempSync(path.join(dir, '.preload-')), 'fixture.mjs');
  fs.writeFileSync(file, source);
  return { env: { ...process.env, NODE_OPTIONS: '--import=' + pathToFileURL(file).href } };
};
const igUrl = 'https://www.instagram.com/alice';
function instagramFixture(pages, media) {
  return withPreload(`
    import https from 'node:https';
    import timers from 'node:timers/promises';
    import { readFileSync } from 'node:fs';
    import { Readable } from 'node:stream';
    import { EventEmitter } from 'node:events';
    import { syncBuiltinESMExports } from 'node:module';
    const pages = ${JSON.stringify(pages)};
    https.get = (request, options, callback) => {
      if (Object.keys(options.headers).some((header) => /^(cookie|authorization)$/i.test(header))) throw new Error('private header');
      const target = new URL(request);
      const response = new Readable({ read() {
        this.push(target.hostname === 'video.cdninstagram.com' ? readFileSync(${JSON.stringify(media ?? '')}) : html);
        this.push(null);
      } });
      const [status, html] = pages[target.pathname]?.shift() ?? [target.hostname === 'video.cdninstagram.com' ? 200 : 404, ''];
      response.statusCode = status;
      response.headers = { 'set-cookie': ['synthetic_guest=1; Path=/'] };
      queueMicrotask(() => callback(response));
      const req = new EventEmitter();
      req.setTimeout = () => {};
      return req;
    };
    timers.setTimeout = async () => {};
    syncBuiltinESMExports();
  `);
}
const gridPath = '/alice/reels/';
const fixtureScout = (html) => cli('./scout.mjs', [igUrl], instagramFixture({ [gridPath]: [[200, html]] }));
const downloaderInstalled = spawnSync('yt-dlp', ['--ignore-config', '--version']).status === 0;
const mediaTools = ['ffmpeg', 'ffprobe'].every((command) => spawnSync(command, ['-version']).status === 0);

regression('M1 requested Instagram owner controls the grid', () => {
  const alice = gridOwner('alice', '1', [reelNode('target', 1000)]);
  const bob = gridOwner('bob', '2', Array.from({ length: 5 }, (_, i) => reelNode('bob' + i, 100)));
  const out = fixtureScout(publicGrid(alice, bob));
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /"posts":1/);
  assert.doesNotMatch(out.stdout, /\/reel\/bob/);
  assert.equal(fixtureScout(publicGrid(alice, { ...bob, username: 'alice' })).status, 1, 'two account IDs claiming the requested name are ambiguous');
});

regression('M4 observed zeros and tiny multiples retain their meaning', () => {
  const peers = Array.from({ length: 5 }, (_, i) => old(i, 100000));
  assert.equal(baselineStats(peers, 'target', now, 0).multiple, 0);
  assert.equal(fx(baselineStats(peers, 'target', now, 1).multiple), '<0.01×');
  const zeroPeers = peers.map((peer, i) => ({ ...peer, view_count: i < 3 ? 0 : 100 }));
  const { baseline } = instagramComparison({ id: 'target', view_count: 1000 }, zeroPeers, now);
  assert.equal(baseline.posts, 5);
  assert.equal(baseline.median_views, 0);
  assert.equal(baseline.multiple, null);
  assert.deepEqual(baseline.outliers, []);
});

regression('M5 Instagram dates and pins qualify recency', () => {
  const pinned = { ...reelNode('oldpin', 100), taken_at: 100, clips_tab_pinned_user_ids: ['1'] };
  const newer = { ...reelNode('newer', 200), taken_at: 200 };
  const out = fixtureScout(publicGrid(gridOwner('alice', '1', [pinned, newer])));
  assert.equal(out.status, 0, out.stderr);
  assert.ok(out.stdout.indexOf('/newer/') < out.stdout.indexOf('/oldpin/'), out.stdout);
  assert.match(out.stdout, /"order":"upload date \(known pins last\)"/);
  const reels = Array.from({ length: 11 }, (_, i) => ({ id: 'p' + i, view_count: 100 }));
  const { baseline } = instagramComparison({ id: '1', view_count: 1000 }, reels, now);
  const report = render(dir, { dir, vids: [{ ...vid, platform: 'Instagram', baseline }], an: { videos: { 1: GOOD } } });
  assert.match(report, /11 of these reels have no upload date, so their freshness is unknown/);
  assert.doesNotMatch(report, /11 other recent posts/);
});

regression('M6 Instagram reconciles shortcode counts and hidden values', () => {
  const page = parseInstagramReel(publicReel('target', { play_count: 7034 }), 'target').info;
  assert.equal(page.view_count, 7034);
  const grid = [{ id: 'target', view_count: 9000, like_count: 12, comment_count: 3 }];
  const { views, likes, comments } = instagramComparison(page, grid, now);
  assert.deepEqual([views, likes, comments], [9000, 12, 3]);
  const hidden = parseInstagramReel(publicReel('target', { like_and_view_counts_disabled: true, play_count: 7034, like_count: 12 }), 'target').info;
  assert.deepEqual([instagramComparison(hidden, grid, now).views, instagramComparison(hidden, grid, now).likes], [null, null]);
  assert.equal(parseInstagramReel(publicReel('target', { view_count: 42, play_count: 7034 }), 'target').info.view_count, 42);
});

regression('M12 Instagram display name and verified handle have distinct fields', () => {
  const { info } = parseInstagramReel(publicReel('target'), 'target');
  assert.equal(info.uploader, 'Alice Example');
  assert.equal(creatorHandle(info), 'alice');
  assert.equal(info.uploader_url, 'https://www.instagram.com/alice/');
});

regression('L1 an empty public grid is a successful listing', () => {
  const empty = fixtureScout(publicGrid(gridOwner('alice', '1', [])));
  assert.equal(empty.status, 0, empty.stderr);
  assert.match(empty.stdout, /"posts":0/);
  const unavailable = fixtureScout('<title>Log in</title>');
  assert.equal(unavailable.status, 1);
  assert.match(unavailable.stderr, /unavailable/);
});

regression('L2 Instagram parses whole and approximate public counts', () => {
  const values = ['1234', '1.2M', '12,3 k', 0, 'mystery'];
  const out = fixtureScout(publicGrid(gridOwner('alice', '1', values.map((value, i) => reelNode('p' + i, value)))));
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(out.stdout.split('\n').slice(1, 6).map((row) => row.split('\t')[1]), ['1234', '~1200000', '~12300', '0', '?']);
});

regression('L5 transient Instagram grid failures retry across reels', () => {
  if (!mediaTools) return 'ffmpeg or ffprobe unavailable';
  const media = path.join(dir, 'grid-test.mp4');
  run('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=black:s=64x96:r=10:d=1', '-c:v', 'libx264', media]);
  const reels = ['a', 'b', 'c'];
  const page = publicGrid(gridOwner('alice', '1', Array.from({ length: 5 }, (_, i) => reelNode('peer' + i, 100))));
  const pages = Object.fromEntries(reels.map((id) => ['/reel/' + id + '/', [[200, publicReel(id, { play_count: 500 })]]]));
  pages[gridPath] = [[503, 'unavailable'], [200, page]];
  const output = path.join(dir, 'grid-retry');
  const result = cli('./fetch.mjs', [output, ...reels.map((id) => 'https://www.instagram.com/reel/' + id + '/')], instagramFixture(pages, media));
  assert.equal(result.status, 0, result.stderr);
  const baselines = reels.map((id) => JSON.parse(fs.readFileSync(path.join(output, id, 'video.json'))).baseline);
  assert.match(baselines[0].error, /503/);
  assert.deepEqual(baselines.slice(1).map((b) => b.multiple), [5, 5]);
});

function vfrMedia() {
  const file = path.join(dir, 'reordered.mp4');
  if (!fs.existsSync(file)) run('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=64x96:r=1:d=5',
    '-vf', "setpts='if(eq(N,4),10,2*N)'", '-fps_mode', 'vfr', '-c:v', 'libx264', '-threads', '1',
    '-x264-params', 'bframes=3:b-adapt=0:scenecut=0', file]);
  return file;
}
function fetchFixtureMedia(name, file, { extra = '', captions, metadata, listing, input } = {}) {
  const meta = { id: name, extractor_key: 'Youtube', webpage_url: 'https://www.youtube.com/watch?v=' + name, duration: 3, ...metadata };
  const preload = withPreload(`
    import subprocess from 'node:child_process';
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    const spawn = subprocess.spawnSync;
    subprocess.spawnSync = (cmd, args, opts) => {
      if (cmd !== 'yt-dlp') return spawn(cmd, args, opts);
      if (args.includes('--flat-playlist')) return { status: 0, stdout: ${JSON.stringify(JSON.stringify({ entries: listing ?? [] }))}, stderr: '' };
      const stem = args[args.indexOf('-o') + 1].replace('%(id)s.%(ext)s', ${JSON.stringify(name)});
      fs.writeFileSync(stem + '.info.json', ${JSON.stringify(JSON.stringify(meta))});
      fs.copyFileSync(${JSON.stringify(file)}, stem + '.mp4');
      const captions = ${JSON.stringify(captions ?? null)};
      if (captions) fs.writeFileSync(stem + '.en.vtt', captions);
      return { status: 0, stdout: '', stderr: '' };
    };
    ${extra}
    syncBuiltinESMExports();
  `);
  const output = path.join(dir, 'media-' + name);
  const result = cli('./fetch.mjs', [output, input ?? meta.webpage_url], preload);
  assert.equal(result.status, 0, result.stderr);
  const video = JSON.parse(fs.readFileSync(path.join(output, name, 'video.json')));
  return { dir: output, vids: [video], an: { videos: { [name]: GOOD } } };
}

regression('H6 presentation-order VFR opening uses the nearest actual frames', () => {
  if (!mediaTools) return 'ffmpeg or ffprobe unavailable';
  const file = vfrMedia();
  const packets = JSON.parse(run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time', '-of', 'json', file]));
  assert.deepEqual(packets.packets.map((p) => Number(p.pts_time)), [0, 10, 4, 2, 6]);
  const loaded = fetchFixtureMedia('vfr', file);
  assert.deepEqual(loaded.vids[0].frames.hook.times, [0, 0, 0, 2, 2, 2]);
  assert.match(render(loaded.dir, loaded), /opening frames at 0, 0, 0, 2, 2, 2 seconds/);
});

regression('M10 a precise cut marks its own opening tile', () => {
  if (!mediaTools) return 'ffmpeg or ffprobe unavailable';
  const file = path.join(dir, 'cut-29-7.mp4');
  run('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=black:s=64x96:r=297/10:d=3.03',
    '-vf', "drawbox=c=white:t=fill:enable='gte(n,15)'", '-c:v', 'libx264', file]);
  const loaded = fetchFixtureMedia('precise-cut', file);
  assert.equal(loaded.vids[0].shots.cuts[0], 0.505051);
  assert.match(render(loaded.dir, loaded), /<span class="cut"><i class="f1"><\/i>0\.505051\u00a0s/);
});

regression('L4 repeated opening tiles work without hard links', () => {
  if (!mediaTools) return 'ffmpeg or ffprobe unavailable';
  const file = path.join(dir, 'sparse.mp4');
  run('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=black:s=64x96:r=1:d=4', '-c:v', 'libx264', file]);
  const loaded = fetchFixtureMedia('no-hard-links', file, { extra: "fs.linkSync = () => { throw new Error('hard links not supported'); };" });
  assert.deepEqual(loaded.vids[0].frames.hook.times, [0, 0, 1, 1, 2, 2]);
  assert.ok(fs.statSync(path.join(loaded.dir, 'no-hard-links', 'hook.jpg')).size > 0);
});

regression('M7 spoken parentheses and stage cues use one speech definition', () => {
  assert.deepEqual(pace([{ start: 0, end: 2, text: 'yes (I mean it)' }]), { words: 4, speech_span: { start: 0, end: 2 }, wpm: 120 });
  const music = { ...vid, transcript: [{ start: 0, end: 3, text: '[Music]' }] };
  const visual = { ...GOOD, hook: { visual: 'Camera pans across a desk' } };
  assert.deepEqual(check({ videos: { 1: visual } }, [music]), []);
  assert.deepEqual([metrics(music).first_word_s, metrics(music).words_first_3s, metrics(music).wpm], [null, null, null]);
});

regression('M8 timed speech cannot exceed probed playback', () => {
  if (!mediaTools) return 'ffmpeg or ffprobe unavailable';
  const file = path.join(dir, 'speech-303.mp4');
  run('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=black:s=64x96:r=100:d=3.03', '-c:v', 'libx264', file]);
  const captions = 'WEBVTT\n\n00:00:02.000 --> 00:00:06.000\nyes I mean it';
  const { vids: [saved] } = fetchFixtureMedia('bounded', file, { captions });
  assert.equal(saved.speech_span.end, 3.03);
  assert.equal(saved.wpm, 233);
  assert.equal(metrics(saved).wpm, 233);
});

regression('M9 stale WPM is omitted when legacy captions exceed playback', () => {
  const work = fs.mkdtempSync(path.join(dir, '.legacy-wpm-'));
  fs.mkdirSync(path.join(work, '1'));
  // The reviewed archived Short contains 416 spoken words over 124.28 seconds of captions.
  const tx = [{ start: 0, end: 124.28, text: ['hi', 'there', 'now', ...Array(413).fill('word')].join(' ') }];
  fs.writeFileSync(path.join(work, '1', 'video.json'), JSON.stringify({ ...vid, duration: 122, wpm: 205, transcript: tx }));
  fs.writeFileSync(path.join(work, 'analysis.json'), JSON.stringify({ videos: { 1: { ...GOOD, hook: { spoken: 'hi there now' } } } }));
  const csvRow = tableRows({ ...load(work), dir: work })['1'];
  assert.equal(csvRow.wpm, '');
  assert.doesNotMatch(render(work), /<small>wpm<\/small>/);
});

const testVideo = (patch = {}) => ({
  ...vid, id: '1', upload_date: '20251117', fetched_at: '2026-11-29',
  stats: { views: 1234567, likes: 123, comments: 0 },
  baseline: { multiple: 2.57, median_views: 480376, posts: 11 },
  shots: { count: 2, cuts: [12], avg_len_s: 15 },
  frames: { hook: { times: [0, 0.5, 1, 1.5, 2, 2.5], frames: 6 }, sheet: { times: [6, 21] } },
  ...patch,
});
const perVideoNumber = (prose, video = testVideo()) => check({ videos: { [video.id]: { ...GOOD, idea: prose } } }, [video]);

regression('H2 the number guard consumes whole quantities, units and multiplicatives', () => {
  const stage = fs.mkdtempSync(path.join(dir, '.bad-fps-'));
  fs.mkdirSync(path.join(stage, '1'));
  fs.writeFileSync(path.join(stage, '1', 'video.json'), JSON.stringify(testVideo()));
  fs.writeFileSync(path.join(stage, 'analysis.json'), JSON.stringify({ videos: { 1: { ...GOOD, idea: 'Filmed at 999fps.' } } }));
  const result = cli('./render.mjs', [stage]);
  assert.equal(result.status, 1, result.stderr || 'render published unsupported fps');
  assert.match(result.stderr, /999.*no supporting number.*capture fps/);
  assert.ok(!fs.existsSync(path.join(stage, 'report.html')));
  for (const claim of ['twice their usual', 'fivefold increase', '12,3 k views', '12.3K views', 'Filmed at 123fps.']) {
    assert.match(perVideoNumber(claim).join(), /no supporting number/, claim);
  }
  assert.deepEqual(perVideoNumber('It got five times their usual views.', testVideo({ baseline: { multiple: 5, median_views: 246913.4, posts: 11 } })), []);
  assert.deepEqual(perVideoNumber('The playback rate averaged 29.97 fps.', testVideo({ media_average_fps: 30000 / 1001 })), []);
});

regression('H3 target, peer, cited-video, timing and rate evidence cannot be interchanged', () => {
  const rates = testVideo({ stats: { views: 400, likes: 100 } });
  assert.match(perVideoNumber('Viewer retention reached 25%', rates).join(), /no supporting number/);
  assert.deepEqual(perVideoNumber('The like rate reached 25%', rates), []);
  assert.match(perVideoNumber('They got 480,376 views').join(), /no supporting number/);
  assert.deepEqual(perVideoNumber('Their usual was 480,376 views.'), []);
  assert.match(perVideoNumber('The first cut is at 0.5 s').join(), /no supporting number/);
  assert.deepEqual(perVideoNumber('The first cut is at 12 s'), []);
  const alice = testVideo({ creator_handle: 'alice' });
  const other = testVideo({ id: '2', creator_handle: 'bob', stats: { views: 7777, likes: 456 } });
  const analysis = { videos: { 1: GOOD, 2: GOOD }, batch: { patterns: [{ title: 'Opening', detail: 'The post got 456 likes', videos: ['1'] }] } };
  assert.match(check(analysis, [testVideo(), other]).join(), /batch\.patterns\.0\.detail.*456.*no supporting number/);
  analysis.batch.patterns[0].videos = ['2'];
  assert.deepEqual(check(analysis, [alice, other]), []);
  const claims = { ...analysis, tldr: ['@alice got 456 likes, while @bob got 123 likes.'] };
  assert.equal(check(claims, [alice, other]).filter((p) => p.startsWith('tldr')).length, 2);
  claims.tldr = ['@alice got 123 likes, while @bob got 456 likes.'];
  assert.deepEqual(check(claims, [alice, other]), []);
  assert.deepEqual(check({ ...analysis, tldr: ['They got 1,242,344 views combined.'] }, [alice, other]), []);
  assert.deepEqual(perVideoNumber('The like rate ranged from 25% to 25%.', rates), []);
});

regression('H4 saved caption lengths, attributed quotations, HTTP statuses and opening windows support prose', () => {
  const tx = (length) => [vid.transcript[0], { start: 15, end: 16, text: 'I got 997 likes' }, ...Array(length - 2).fill(vid.transcript[1])];
  const vids = [testVideo({ transcript: tx(64), transcript_note: 'YouTube subtitle request returned HTTP 429' }),
    testVideo({ id: '2', transcript: tx(101) })];
  const analysis = { tldr: ['The videos have 64 and 101 caption lines.'], videos: {
    1: { ...GOOD, idea: 'The creator says “I got 997 likes”. The caption request returned HTTP 429. The interface appears within the first 3 seconds.' },
    2: GOOD,
  } };
  assert.deepEqual(check(analysis, vids), []);
  assert.match(perVideoNumber('The post got 997 likes.', vids[0]).join(), /no supporting number/);
  assert.match(perVideoNumber('The subtitle request returned HTTP 429.', vids[1]).join(), /no supporting number/);
  assert.match(perVideoNumber('The creator says “I got 998 likes”.', vids[0]).join(), /no supporting number/);
});

regression('M11 equivalent magnitude forms, ranges and full calendar dates are checked as units', () => {
  const other = testVideo({ id: '2', stats: { views: 1320000, likes: 42 } });
  const an = { videos: { 1: GOOD, 2: GOOD }, tldr: ['The videos got 1.2–1.3M views.', 'The videos got 1.2 to 1.3 million views.'] };
  assert.deepEqual(check(an, [testVideo(), other]), []);
  for (const claim of ['The post got 1.2M views.', 'The post got 1.2 million views.', 'Uploaded November 17, 2025.', 'Uploaded 2025-11-17.']) {
    assert.deepEqual(perVideoNumber(claim), [], claim);
  }
  assert.match(perVideoNumber('Uploaded January 29, 2025.').join(), /no supporting number/);
  assert.match(perVideoNumber('Uploaded November 29, 2026.').join(), /no supporting number/, 'fetch date is not upload date');
  assert.deepEqual(perVideoNumber('It got 12,3 k views.', testVideo({ stats: { views: 12345, likes: 1 } })), []);
});


regression('R3H1 the real YouTube extractor constructs no cookie before its first request', () => {
  if (!downloaderInstalled) return 'yt-dlp unavailable';
  const pluginDir = path.join(dir, 'probe/trace/yt_dlp_plugins/postprocessor');
  fs.mkdirSync(pluginDir, { recursive: true });
  fs.writeFileSync(path.join(pluginDir, 'trace.py'), [
    'from http.cookiejar import Cookie',
    'from yt_dlp.networking.common import RequestDirector',
    'from yt_dlp.postprocessor.common import PostProcessor',
    'class AnalyzeProbePP(PostProcessor):',
    '    def __init__(self, downloader=None):',
    '        super().__init__(downloader)',
    '        original = Cookie.__init__',
    '        def construct(self, version, name, *args, **kwargs):',
    '            print("COOKIE CONSTRUCTED " + name, flush=True)',
    '            return original(self, version, name, *args, **kwargs)',
    '        def stop(self, req):',
    '            print("FIRST REQUEST", ",".join(req.headers), flush=True)',
    '            raise SystemExit(77)',
    '        Cookie.__init__ = construct',
    '        RequestDirector.send = stop',
  ].join('\n'));
  const link = 'https://www.youtube.com/watch?v=5zyujD1gDc4';
  const args = downloaderArgs(['--skip-download'], link);
  assert.ok(!args.some((arg) => /^--(?:no-)?cookies?(?:[-=]|$)/.test(arg)));
  const trace = spawnSync('yt-dlp', [...args.slice(0, -2), '--plugin-dirs', path.join(dir, 'probe'),
    '--use-postprocessor', 'AnalyzeProbe:when=pre_process', '--', link], { encoding: 'utf8' });
  assert.match(trace.stdout, /FIRST REQUEST/);
  assert.doesNotMatch(trace.stdout, /COOKIE CONSTRUCTED|\bCookie2?\b/i);
  assert.equal(trace.status, 77, trace.stderr);
});

regression('R3H5 no published entry point suggests a signed-in session', () => {
  const files = ['../README.md', '../SKILL.md', '../agents/openai.yaml'];
  if (fs.existsSync(new URL('../../../../.claude-plugin/plugin.json', import.meta.url))) files.push('../../../../README.md');
  for (const file of files) {
    const contents = fs.readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.doesNotMatch(contents, /signed.in browser|cookies.from.browser|instagram (?:profiles? (?:aren.t|are not)|has no baseline)/i, file);
  }
});

function scoutFixture(url, entries) {
  return cli('./scout.mjs', [url], withPreload(`
    import cp from 'node:child_process';
    import { syncBuiltinESMExports } from 'node:module';
    cp.spawnSync = () => ({ status: 0, stdout: ${JSON.stringify(JSON.stringify({ entries }))}, stderr: '' });
    syncBuiltinESMExports();
  `));
}
const round3Peers = Array.from({ length: 6 }, (_, i) => ({ id: 'p' + i, duration: 60, view_count: 100 }));
function solid(name, input) {
  const file = path.join(dir, name + '.mp4');
  run('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', input, '-c:v', 'libx264', '-threads', '1', file]);
  return file;
}
const visual = { ...GOOD, hook: { visual: 'The opening image' }, structure: [{ t: '0:00–0:01', beat: 'The image appears' }] };
regression('R3M2 a caller-supplied Shorts path cannot score a real landscape upload', () => {
  if (!mediaTools) return 'ffmpeg or ffprobe unavailable';
  const file = solid('landscape-proof', 'color=black:s=96x64:r=4:d=3');
  const { vids: [video] } = fetchFixtureMedia('landscape', file, { input: 'https://www.youtube.com/shorts/landscape',
    metadata: { channel_url: 'https://www.youtube.com/@alice' }, listing: round3Peers });
  assert.ok(video.baseline.error);
  assert.equal(tableRows({ dir, vids: [video], an: { videos: { landscape: visual } } }).landscape.rank, '');
});
regression('N1 whole quantities and full-width digits are checked', () => {
  const video = testVideo({ stats: { views: 400, likes: 101 } });
  for (const statement of ['It got a million views.', 'The audience doubled.', 'The video got ９９９ likes.']) {
    assert.match(perVideoNumber(statement, video).join(), /no supporting number/, statement);
  }
});
regression('N2 quoting digits cannot supply an unrelated measurement', () => {
  const video = testVideo({ caption: 'The battery shows 99%.', stats: { views: 400, likes: 101 }, transcript: [
    ...vid.transcript, { start: 22, end: 24, text: 'I got 99 likes' },
  ] });
  for (const statement of ['Audience retention reached “99%”.', 'The post got “99” likes.']) {
    assert.match(perVideoNumber(statement, video).join(), /no supporting number/);
  }
  assert.deepEqual(perVideoNumber('The creator said “I got 99 likes”.', video), []);
});
const round3Rows = [testVideo({ stats: { views: 400, likes: 101 }, baseline: {} }),
  testVideo({ id: '2', stats: { views: 800, likes: 88 }, baseline: {} })];
regression('N3 aggregate claims count only matching, covered rows', () => {
  const problems = (text) => check({ videos: { 1: GOOD, 2: GOOD }, tldr: [text] }, round3Rows).join();
  for (const statement of ['Two videos got 101 likes.', 'The same video got 400 views and 88 likes.', 'Zero videos beat their usual.']) {
    assert.match(problems(statement), /no supporting number/, statement);
  }
  assert.equal(problems('One video got 400 views and 101 likes.'), '');
});
regression('N4 only recorded capture dates supply age and per-day rates', () => {
  const video = { ...testVideo(), upload_date: '2026-10-01', fetched_at: null };
  const an = { date: '2099-12-31', videos: { 1: GOOD } };
  const rows = tableRows({ dir, vids: [video], an });
  assert.equal(rows['1'].age_days, '');
  assert.equal(rows['1'].views_per_day, '');
  assert.match(perVideoNumber('It got 1,234,567 views a day.', video).join(), /no supporting number/);
  assert.match(check({ ...an, date: '999 million likes' }, [video]).join(), /valid calendar date/);
  for (const [captured, expected] of [['2026-10-01', 0], ['2026-09-30', null]]) {
    const values = metrics({ ...video, fetched_at: captured });
    assert.deepEqual([values.age_days, values.views_per_day], [expected, null]);
  }
});
regression('N5 probe and listing length both exclude long YouTube media', () => {
  if (!mediaTools) return 'ffmpeg or ffprobe unavailable';
  const file = solid('181sec', 'color=black:s=32x48:r=1:d=181');
  const listing = [...round3Peers, { id: 'target181', duration: 180, view_count: 1000 }];
  const { vids: [video] } = fetchFixtureMedia('target181', file, { metadata: { duration: 180, view_count: 1000,
    channel_url: 'https://www.youtube.com/@alice' }, listing });
  assert.equal(video.media_duration, 181);
  assert.equal(video.baseline.multiple ?? null, null);
  const stale = { ...video, duration: 180, baseline: { format: 'short', posts: 6, median_views: 100, multiple: 10 } };
  const row = tableRows({ dir, vids: [stale], an: { videos: { target181: visual } } }).target181;
  assert.deepEqual([row.rank, row.multiple], ['', '']);
  const listingResult = scoutFixture('https://www.youtube.com/@alice', [...round3Peers, { id: 'long', duration: 1020, view_count: 1000 }]);
  assert.equal(listingResult.status, 0, listingResult.stderr);
  assert.doesNotMatch(listingResult.stdout, /\t1000\t/);
  const short = fetchFixtureMedia('verified', solid('verified-short', 'color=black:s=32x48:r=4:d=3'), {
    metadata: { view_count: 1000, channel_url: 'https://www.youtube.com/@alice' }, listing: [...round3Peers, { id: 'verified' }],
  });
  assert.equal(short.vids[0].baseline.multiple, 10);
});
regression('N6 final-shot contact tile and timestamp identify the same frame', () => {
  if (!mediaTools) return 'ffmpeg or ffprobe unavailable';
  const file = solid('last-white', "color=black:s=64x96:r=25:d=1,drawbox=c=white:t=fill:enable='eq(n,24)'");
  const output = fetchFixtureMedia('last-white', file);
  const video = output.vids[0];
  assert.deepEqual(video.shots.cuts, [0.96]);
  const crop = spawnSync('ffmpeg', ['-loglevel', 'error', '-i', path.join(output.dir, video.id, 'sheet.jpg'),
    '-vf', 'format=gray,crop=1:1:360:90', '-threads', '1', '-f', 'rawvideo', '-']);
  assert.equal(crop.status, 0, crop.stderr.toString());
  assert.ok(crop.stdout[0] > 240, 'second tile must show white');
  assert.equal(video.frames.sheet.times.at(-1), 0.96);
  assert.match(render(output.dir, { ...output, an: { videos: { [video.id]: visual } } }), /0\.96 s/);
});
regression('N7 mixed failures are exported and failed replacements retire old reports', () => {
  if (!mediaTools) return 'ffmpeg or ffprobe unavailable';
  const media = solid('survivor', 'color=black:s=32x48:r=4:d=3');
  const link = 'https://www.tiktok.com/@alice/video/42', success = 'https://www.youtube.com/watch?v=survivor';
  const fetch = (output, urls, failTikTok) => cli('./fetch.mjs', [output, ...urls, '--replace'], withPreload(`
    import fs from 'node:fs'; import cp from 'node:child_process'; import { syncBuiltinESMExports } from 'node:module';
    const spawn = cp.spawnSync;
    cp.spawnSync = (cmd, args, options) => {
      if (cmd !== 'yt-dlp') return spawn(cmd, args, options);
      const url = args.at(-1), tiktok = url.includes('tiktok.com'), id = tiktok ? '42' : 'survivor';
      if (tiktok && ${failTikTok}) return { status: 1, stderr: 'unable to download video data: HTTP 403' };
      const stem = args[args.indexOf('-o') + 1].replace('%(id)s.%(ext)s', id);
      fs.writeFileSync(stem + '.info.json', JSON.stringify({ id, extractor_key: tiktok ? 'TikTok' : 'Youtube', webpage_url: url }));
      fs.copyFileSync(${JSON.stringify(media)}, stem + '.mp4');
      return { status: 0, stdout: '', stderr: '' };
    };
    syncBuiltinESMExports();
  `));
  const output = path.join(dir, 'mixed-retry');
  const mixed = fetch(output, [success, link], true);
  assert.equal(mixed.status, 3, mixed.stderr);
  const analyze = (videos) => fs.writeFileSync(path.join(output, 'analysis.json'), JSON.stringify({ videos }));
  const exported = (file) => fs.readFileSync(path.join(output, file), 'utf8');
  analyze({ survivor: visual });
  assert.equal(cli('./render.mjs', [output]).status, 0);
  assert.match(exported('report.html'), /Incomplete batch.*TikTok refused.*403/);
  assert.match(exported('metrics.csv'), /alice\/video\/42[^\n]*,failed,[^\n]*HTTP 403/);
  assert.equal(fetch(output, [link], false).status, 0);
  analyze({ survivor: visual, 42: visual });
  assert.equal(cli('./render.mjs', [output]).status, 0);
  assert.equal(fetch(output, [link], true).status, 1);
  assert.ok(!fs.existsSync(path.join(output, 'report.html')));
  assert.ok(fs.existsSync(path.join(output, '42', 'video.json')), 'previous source evidence is retained');
  assert.equal(cli('./render.mjs', [output]).status, 0);
  assert.equal(load(output).vids.length, 1);
  assert.match(exported('report.html'), /Incomplete batch.*TikTok refused.*403/);
});
regression('N8 ordinary rounding, range and count wording can render', () => {
  for (const statement of ['The like rate was 25%.', 'Likes reached 101.']) assert.deepEqual(perVideoNumber(statement, round3Rows[0]), []);
  const other = testVideo({ id: '2', stats: { views: 100, likes: 30 } });
  const result = check({ videos: { 1: GOOD, 2: GOOD }, tldr: ['The like rate ranges from 25 to 30%.'] }, [round3Rows[0], other]);
  assert.deepEqual(result, []);
});
regression('N9 opening words, total words and unavailable speech have distinct evidence', () => {
  const transcript = [{ start: 0, end: 2, text: 'hi there now' }, { start: 4, end: 6, text: 'four more words here' }];
  const video = testVideo({ transcript });
  const statement = (idea, v = video, hook = { spoken: 'hi there now' }) => check({ videos: { 1: { ...GOOD, idea, hook } } }, [v]);
  assert.match(statement('They spoke seven words in the first 3 seconds.').join(), /no supporting number/);
  assert.deepEqual(statement('They spoke three words in the first 3 seconds.'), []);
  assert.match(statement('They spoke zero words.', { ...video, transcript: [] }, visual.hook).join(), /no supporting number/);
});
regression('N10 pins are owner-specific and partly dated grids retain grid order', () => {
  const entries = [{ ...reelNode('older', 100), taken_at: 100, clips_tab_pinned_user_ids: ['2'] }, reelNode('undated', 100),
    { ...reelNode('newer', 100), taken_at: 200 }, ...round3Peers.map((p) => reelNode(p.id, 100))];
  const { reels, order } = parseInstagramReels(publicGrid(gridOwner('alice', '1', entries)), 'alice');
  assert.deepEqual(reels.slice(0, 3).map((reel) => [reel.id, reel.pinned]), [['older', false], ['undated', null], ['newer', null]]);
  assert.match(order, /grid order/);
  const { baseline } = instagramComparison({ id: '1' }, reels, now);
  assert.equal(baseline.unknown_pin_posts, 8);
});
regression('N11 Instagram retains view and play source precision', () => {
  const { reels: [entry] } = parseInstagramReels(publicGrid(gridOwner('alice', '1', [{ ...reelNode('target'), view_count: 987 }])), 'alice');
  assert.deepEqual([entry.view_count, entry.view_metric], [987, 'views']);
  const { info } = parseInstagramReel(publicReel('target', { view_count: '1.2M', play_count: 1234567 }), 'target');
  assert.deepEqual([info.view_count, info.view_metric, info.view_observations.view_count], [1234567, 'plays', { value: 1200000, approximate: true }]);
});
regression('N12 rounded counts cannot validate exact prose and their rates are marked', () => {
  const video = testVideo({ stats: { views: 1200000, likes: 42, approximate_counts: ['views'] } });
  assert.match(perVideoNumber('It got exactly 1,200,000 views.', video).join(), /no supporting number/);
  assert.deepEqual(perVideoNumber('It got about 1.2M views.', video), []);
  const row = tableRows({ dir, vids: [video], an: { videos: { 1: GOOD } } })['1'];
  assert.match(row.estimated_metrics, /like_pct/);
});
regression('N13 common qualified stage directions do not count as speech', () => {
  assert.equal(speechMetrics([{ start: 0, end: 2, text: '[upbeat music]' }]).wpm, null);
});
regression('N14 independent repeated subtitles count both spoken words', () => {
  assert.equal(speechMetrics(parseVtt('WEBVTT' + cue(0, 1, 'no') + cue(1, 2, 'no'))).wpm, 60);
});
regression('N15 raw captions cannot extend physical playback or legacy WPM', () => {
  const transcript = [{ start: 2, end: 6, text: 'hi there' }];
  const video = testVideo({ duration: 3, media_duration: 3.03, transcript });
  const analysis = { videos: { 1: { ...GOOD, structure: [{ t: '0:02–0:06', beat: 'caption ends at 6 s' }] } } };
  assert.match(check(analysis, [video]).join(), /passes the 3\.03 s video/);
  analysis.videos[1].structure[0].t = '0:02–0:03';
  assert.match(check(analysis, [video]).join(), /no supporting number/);
  assert.equal(metrics({ ...video, media_duration: null }).wpm, null);
});
regression('N16 exact adapter timestamps survive grouping and must be ordered', () => {
  const words = [2.90, 3, 3.10, 3.12].map((start) => ({ w: 'test', start, end: start + 0.03 }));
  const video = testVideo({ transcript: wordsToLines(words), transcript_words: words, media_duration: 5 });
  assert.equal(metrics(video).words_first_3s, 1);
  assert.equal(validWordTimings([...words].reverse()), false);
});
regression('N17 scout filters unrounded ratios and identifies tiny positives', () => {
  const peers = round3Peers.map((peer) => ({ ...peer, view_count: 1000 }));
  const entries = [...peers, { id: 'edge', view_count: 1996 }, { id: 'tiny', view_count: 1 }];
  const t = rank(entries, now);
  assert.equal(t.posts[0].multiple, 1.996);
  assert.equal(t.posts.filter((post) => post.multiple >= 2).length, 0);
  const listing = scoutFixture('https://www.tiktok.com/@alice', entries);
  assert.equal(listing.status, 0, listing.stderr);
  assert.match(listing.stdout, /<0\.01x\t1\t/);
  assert.match(listing.stdout, /"outliers":0/);
});
regression('N18 a known median is visible with a missing target count', () => {
  const video = testVideo({ stats: {}, baseline: { posts: 5, median_views: 100, error: 'target count unavailable' } });
  const report = render(dir, { dir, vids: [video], an: { videos: { 1: GOOD } } });
  assert.match(report, /<b>100<\/b><span>usual views · no target multiple/);
});
regression('N19 a busy CSV leaves all previous exports intact', () => {
  const output = fs.mkdtempSync(path.join(dir, '.publish-'));
  const saved = path.join(output, '1'); fs.mkdirSync(saved);
  fs.writeFileSync(path.join(saved, 'video.json'), JSON.stringify(testVideo()));
  const analysis = (title) => fs.writeFileSync(path.join(output, 'analysis.json'), JSON.stringify({ title, videos: { 1: GOOD } }));
  analysis('First');
  assert.equal(cli('./render.mjs', [output]).status, 0);
  const content = () => ['report.html', 'metrics.csv', 'cheatsheet.html'].map((file) => fs.readFileSync(path.join(output, file), 'utf8'));
  const original = content();
  analysis('Second');
  const busy = withPreload("import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module'; const rename = fs.renameSync; fs.renameSync = (from, to) => { if (to.endsWith('metrics.csv')) throw Error('simulated EBUSY'); return rename(from,to); }; syncBuiltinESMExports();");
  assert.match(cli('./render.mjs', [output, '--force'], busy).stderr, /simulated EBUSY/);
  assert.deepEqual(content(), original);
});
regression('N20 missing tools are skipped and make a full selfcheck fail', () => {
  const opts = { env: { ...process.env, PATH: '', ANALYZE_SELFCHECK_FINDING: 'R3H1', ANALYZE_SELFCHECK_FULL: '1' } };
  const result = cli('./selfcheck.mjs', [], opts);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /UNTESTED R3H1/);
  assert.doesNotMatch(result.stdout, /PASS R3H1|selfcheck ok/);
});
regression('N21 the table describes visual scene changes without implying camera cuts', () => {
  const report = render(dir, { dir, vids: round3Rows, an: { videos: { 1: GOOD, 2: GOOD } } });
  assert.match(report, /first detected scene change/);
  assert.doesNotMatch(report, /first detected camera change/);
});

let failedRegressions = 0, skipped = 0;
for (const { name, test } of round2) {
  if (process.env.ANALYZE_SELFCHECK_FINDING && !name.startsWith(process.env.ANALYZE_SELFCHECK_FINDING + ' ')) continue;
  try { const missing = await test(); if (missing) { skipped++; console.log('UNTESTED ' + name + ' (' + missing + ')'); continue; } console.log(`PASS ${name}`); }
  catch (error) { failedRegressions++; console.error(`FAIL ${name}\n${error.stack}`); }
}
fs.rmSync(dir, { recursive: true });
if (failedRegressions || (skipped && process.env.ANALYZE_SELFCHECK_FULL === '1')) process.exitCode = 1;
else console.log(skipped ? 'selfcheck completed with ' + skipped + ' skipped integrations' : 'selfcheck ok');
