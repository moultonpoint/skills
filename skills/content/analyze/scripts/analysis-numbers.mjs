import { OPENING_WINDOW_SECONDS, SHEET_FRAME_LIMIT, YOUTUBE_SHORT_MAX_SECONDS } from './fetch.mjs';

const cardinals = Object.fromEntries([
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ').map((word, n) => [word, n]),
  'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ').map((word, n) => [word, (n + 2) * 10]),
].flat());
const scales = { hundred: 100, thousand: 1e3, million: 1e6, billion: 1e9, k: 1e3, m: 1e6, b: 1e9 };
const months = 'january february march april may june july august september october november december'.split(' ');
const monthNames = months.flatMap((month) => [month, month.slice(0, 3)]).join('|');
const dateWords = `(?:${monthNames})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,\\s*|\\s+)\\d{4}|\\d{1,2}\\s+(?:${monthNames})\\.?\\s+\\d{4}`;
const digit = new RegExp(
  `(?<![\\p{L}\\p{N}_@#])(?:(?<date>\\d{4}-\\d{2}-\\d{2}|${dateWords})|(?<clock>\\d+:[0-5]\\d(?:\\.\\d+)?)|(?<number>-?(?:\\d+(?:[.,]\\d+)*|\\.\\d+)(?:e[+-]?\\d+)?)(?<scale>\\s*[kmb](?!\\p{L})|\\s+(?:thousand|million|billion)\\b)?)`,
  'giu',
);
const words = [...Object.keys(cardinals), 'hundred', 'thousand', 'million', 'billion'].join('|');
const spelled = new RegExp(`\\b(?:${words})(?:(?:[ -]| and )(?:${words}))*\\b`, 'gi');
const folded = new RegExp(`\\b(?:(${Object.keys(cardinals).join('|')})[- ]?fold|(once|twice|thrice))\\b`, 'gi');
const normalize = (text) => String(text ?? '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();
const proseClause = /(?<=[.!?;])\s+(?=[\p{L}"“@])|(?:,?\s+(?:and|while|whereas)\s+)(?=@)/iu;
const handle = /@([\p{L}\p{N}\p{M}_.·-]+)/gu;
const preciseUnits = new Set(['duration', 'cut_time', 'first_cut', 'first_word', 'average_shot', 'opening_sample', 'sheet_sample', 'caption_time', 'speech_span']);
const rateWord = '(engagement|likes?|comments?|shares?|saves?|retention|watch time)';
const afterRate = new RegExp(`^(?:\\s*(?:%|percent\\b))\\s*(?:of views as )?${rateWord}\\b`, 'i');
const beforeRate = new RegExp(`\\b${rateWord}(?:\\s+rate)?\\s*(?:(?:is|was|of|at|reached|hit|averaged|from|(?:vary|varied|range[ds]?) from)\\s*|[:=]\\s*)$`, 'i');

function spellAsDigits(phrase) {
  const chunks = phrase.toLowerCase().split(' and ');
  if (chunks.length > 1 && !chunks[0].split(/[ -]/).some((word) => Object.hasOwn(scales, word))) return chunks.map(spellAsDigits).join(' and ');
  const parts = phrase.toLowerCase().split(/[ -]/);
  if (parts.length > 1 && ['thousand', 'million', 'billion'].includes(parts.at(-1))) return spellAsDigits(parts.slice(0, -1).join(' ')) + ' ' + parts.at(-1);
  let total = 0, chunk = 0;
  for (const word of parts) {
    if (word === 'and') continue;
    if (word === 'hundred') chunk = (chunk || 1) * 100;
    else if (Object.hasOwn(scales, word)) { total += (chunk || 1) * scales[word]; chunk = 0; }
    else chunk += cardinals[word];
  }
  return String(total + chunk);
}

function calendar(text) {
  const iso = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(text ?? '');
  let value = iso?.slice(1).join('-');
  if (!value && text) {
    const pieces = text.toLowerCase().replace(/[,.]/g, '').replace(/(\d)(?:st|nd|rd|th)\b/g, '$1').split(/\s+/);
    const month = months.findIndex((name) => pieces.includes(name) || pieces.includes(name.slice(0, 3)));
    const day = pieces.find((p) => /^\d{1,2}$/.test(p)), year = pieces.find((p) => /^\d{4}$/.test(p));
    if (month >= 0 && day && year) value = [year, String(month + 1).padStart(2, '0'), day.padStart(2, '0')].join('-');
  }
  const time = Date.parse(value ?? '');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? value : null;
}

function dateKind(before) {
  if (/\b(?:uploaded|published|posted)(?:\s+on)?\s*$/i.test(before)) return 'upload_date';
  if (/\b(?:fetched|captured|recorded|read)(?:\s+on)?\s*$/i.test(before)) return 'fetch_date';
  if (/\b(?:baseline|usual|peers?)\b[^.!?]*(?:since|from)\s*$/i.test(before)) return 'peer_date';
  return 'date';
}

function numeric(raw, scaled) {
  if (/^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(raw)) return raw.replaceAll(',', '');
  if (scaled && /^-?\d+,\d{1,2}$/.test(raw)) return raw.replace(',', '.');
  return raw;
}

const units = [
  ['multiple', /^\s*(?:×|x\b|times?\b)/i],
  ['rate', /^\s*(?:%|percent\b)/i], ['wpm', /^\s*(?:wpm|words per minute)\b/i],
  ['fps', /^\s*(?:fps|frames per second)\b/i],
  ['seconds', /^(?:[ -]+)?(?:seconds?|secs?|s)\b/i], ['minutes', /^(?:[ -]+)?(?:minutes?|mins?|min)\b/i],
  ['days', /^(?:[ -]+)?days?\b/i], ['views_day', /^\s*views per day\b/i],
  ['views_follower', /^\s*views per (?:follower|subscriber)\b/i], ['views', /^\s*(?:(?:usual|median) )?views?\b/i],
  ['likes', /^\s*likes?\b/i], ['comments', /^\s*comments?\b/i], ['shares', /^\s*shares?\b/i], ['saves', /^\s*saves?\b/i],
  ['followers', /^\s*(?:followers?|subscribers?)\b/i], ['shots', /^\s*(?:detected )?shots?\b/i],
  ['cuts', /^\s*(?:detected )?cuts?\b/i], ['words', /^\s*words?\b/i], ['caption_lines', /^\s*(?:caption|transcript) (?:lines?|cues?)\b/i],
  ['baseline_posts', /^\s*(?:other |comparison |baseline |peer )+(?:posts?|reels?|shorts?)\b/i],
  ['videos', /^\s*(?:completed |fetched )?(?:videos?|reels?|shorts?|posts?|openings?)\b/i],
  ['frame_cap', /^\s*-?frame (?:cap|limit)\b/i], ['sheet_frames', /^\s*(?:contact )?sheet frames?\b/i],
  ['hook_frames', /^\s*opening frames?\b/i],
];
const timing = [
  ['first_cut', /\bfirst (?:detected )?(?:cut|scene change)\b/i],
  ['first_word', /\bfirst (?:spoken )?word\b/i],
  ['average_shot', /\b(?:average|avg\.?) shot\b/i],
  ['cut_time', /\b(?:cut|scene change)\s+(?:(?:is |was |happened )?(?:at|after|by))\s*$/i],
  ['opening_sample', /\b(?:opening|hook) (?:frame|sample)\b/i],
  ['sheet_sample', /\b(?:sheet|contact sheet) (?:frame|sample)\b/i],
  ['caption_time', /\b(?:caption|cue|transcript) (?:time|timestamp|starts?|ends?)\b/i],
  ['speech_span', /\b(?:speech|spoken) (?:span|duration)\b/i],
];

function metric(before, after, clock, foldedNumber) {
  const unit = units.find(([, re]) => re.test(after))?.[0];
  if (foldedNumber) return /\busual\b/i.test(after) || /^\s*(?:increase|decrease)\b/i.test(after) ? 'multiple' : 'frequency';
  if (/\bHTTP(?:\s+status)?\s*$/i.test(before)) return 'http_status';
  if (unit === 'rate') {
    const beforeName = beforeRate.exec(before)?.[1], afterName = afterRate.exec(after)?.[1];
    if ([beforeName, afterName].some((word) => /^(?:retention|watch time)$/i.test(word ?? ''))) return 'retention_or_watch_time';
    const word = afterName ?? beforeName;
    if (!word) return 'rate';
    const kind = word.toLowerCase().replace(/s$/, '') + '_rate';
    return /\b(?:usual|median|peer)\b/i.test(before.slice(-60) + ' ' + after.slice(0, 30)) ? 'peer_' + kind : kind;
  }
  if (unit === 'seconds' || unit === 'minutes' || clock) {
    if (/\bfirst\s*$/i.test(before)) return 'opening_window';
    const context = before.slice(-75);
    return timing.find(([, re]) => re.test(context))?.[0] ?? 'duration';
  }
  if (unit === 'fps' && /\b(?:filmed|shot|recorded)\s+at\s*$/i.test(before)) return 'capture_fps';
  if (unit === 'views') {
    if (/^\s*(?:usual|median) views/i.test(after) || /\b(?:usual|median|peer median)(?: views)?\s*(?:(?:was|were|is|of)\s*|[:=]\s*)?$/i.test(before)) return 'peer_views';
    if (/\b(?:combined|total|in all|altogether)\s*$/i.test(before) || /^\s*views?\s+(?:combined|in total|altogether)\b/i.test(after)) return 'total_views';
  }
  if (unit === 'shots' && /^\s*(?:detected )?shots?\s+(?:have|had|with) (?:a )?(?:sheet )?frames?\b/i.test(after)) return 'framed_shots';
  if (unit === 'videos' && /^\s*(?:completed |fetched )?(?:videos?|reels?|shorts?|posts?)\s+(?:beat|exceed(?:ed)?|outperformed)\b/i.test(after)) return 'beats_usual';
  if (unit) return unit;
  if (/\bshots?\s+$/i.test(before)) return 'shot_index';
  if (/^\s+have (?:a )?sheet frames?\b/i.test(after)) return 'framed_shots';
  return before.match(/\b(views|likes|comments|shares|saves|wpm|shots|cuts|followers)\s*(?:=|:|was|were)\s*$/i)?.[1]?.toLowerCase();
}

function figuresIn(clause) {
  const multiplicatives = [];
  // Preserve the unit and detect multiplicatives even without a following unit.
  const normalized = clause.replace(/https?:\/\/\S+/giu, '').replace(handle, '')
    .replace(folded, (phrase, count, adverb) => {
      multiplicatives.push(phrase);
      return (cardinals[count?.toLowerCase()] ?? { once: 1, twice: 2, thrice: 3 }[adverb?.toLowerCase()]) + '~fold';
    }).replace(spelled, (phrase) => {
      if (Object.hasOwn(scales, phrase.toLowerCase())) return phrase;
      if (phrase.toLowerCase() === 'one' && /^(?:one|the one)[.!?]?$/i.test(clause.trim())) return phrase;
      return spellAsDigits(phrase);
    });
  let foldIndex = 0;
  const tokens = [...normalized.matchAll(digit)].map((m) => {
    const { date, clock, number, scale } = m.groups;
    const before = normalized.slice(0, m.index);
    const tail = normalized.slice(m.index + m[0].length);
    const foldedNumber = tail.startsWith('~fold');
    const end = m.index + m[0].length + (foldedNumber ? 5 : 0);
    const after = normalized.slice(end);
    const magnitude = scale?.trim().toLowerCase();
    const raw = number ? numeric(number, magnitude != null) : clock?.split(':')[1];
    const unitText = units.map(([, re]) => after.match(re)?.[0]).find(Boolean);
    return { index: m.index, end: end + (unitText?.length ?? 0), value: date ? calendar(date) : clock ? Number(clock.split(':')[0]) * 60 + Number(raw) : Number(raw),
      kind: date ? dateKind(before) : metric(before, after, clock, foldedNumber),
      scale: scales[magnitude] ?? 1,
      minute: /^\s*(?:minutes?|mins?|min)\b/i.test(after), clock, precision: Math.min(10, raw?.match(/\.(\d+)/)?.[1].length ?? 0),
      below: /(?:<\s*|\bless than\s+)$/i.test(before), scientific: /e/i.test(raw ?? ''),
      label: foldedNumber ? multiplicatives[foldIndex++] : m[0] + (after.match(/^\s*(?:[×%]|x\b|fps\b)/i)?.[0] ?? '') };
  });
  // A trailing unit and magnitude apply to otherwise unitless endpoints or list items.
  for (let i = tokens.length - 2; i >= 0; i--) {
    const a = tokens[i], b = tokens[i + 1];
    if (!/^\s*(?:to\b|or\b|and\b|,|[-–—])\s*$/i.test(normalized.slice(a.end, b.index)) || b.kind?.endsWith('date')) continue;
    if (!a.kind || a.kind === 'rate') a.kind = b.kind;
    if (a.scale === 1 && b.scale !== 1 && a.kind === b.kind && Math.abs(a.value) < 1000) a.scale = b.scale;
    if (b.minute && a.kind === b.kind) a.minute = true;
  }
  for (let i = 1; i < tokens.length; i++) {
    const a = tokens[i - 1], b = tokens[i];
    if (!/^\s*(?:to\b|or\b|and\b|,|[-–—])\s*$/i.test(normalized.slice(a.end, b.index))) continue;
    if ((!b.kind && a.kind === 'shot_index') || (b.kind === 'rate' && a.kind?.endsWith('_rate'))) b.kind = a.kind;
  }
  return tokens;
}

function videoEvidence(v, x) {
  const evidence = {};
  const add = (kind, source, ...values) => {
    (evidence[kind] ??= []).push(...values.filter((value) => Number.isFinite(value) || typeof value === 'string').map((value) => ({ value, source })));
  };
  const b = v.platform === 'Youtube' && v.duration > YOUTUBE_SHORT_MAX_SECONDS ? {} : v.baseline || {};
  const s = v.stats || {}, tx = v.transcript || [], cuts = v.shots?.cuts || [];
  for (const kind of ['views', 'likes', 'comments', 'shares', 'saves']) add(kind, 'stats.' + kind, s[kind]);
  for (const kind of ['engagement', 'like', 'comment', 'share', 'save']) {
    add(kind + '_rate', 'metrics.' + kind + '_pct (stats counts / stats.views)', x[kind + '_pct']);
    add('peer_' + kind + '_rate', 'baseline.median_' + kind + '_pct', b['median_' + kind + '_pct']);
  }
  add('followers', 'followers', x.followers);
  add('views_day', 'metrics.views_per_day (stats.views / age_days)', x.views_per_day);
  add('views_follower', 'metrics.views_per_follower (stats.views / followers)', x.views_per_follower);
  add('days', 'metrics.age_days (fetched_at minus upload_date)', x.age_days);
  add('peer_views', 'baseline.median_views', b.median_views);
  add('baseline_posts', 'baseline.posts', b.posts);
  add('multiple', 'baseline.multiple', x.multiple);
  add('duration', 'duration or media_duration', x.duration_s, v.media_duration);
  add('first_cut', 'shots.cuts[0]', cuts[0]);
  add('cut_time', 'shots.cuts', ...cuts);
  add('average_shot', 'shots.avg_len_s', x.avg_shot_s);
  add('shots', 'shots.count', x.shots);
  add('cuts', 'shots.cuts.length', cuts.length);
  add('shot_index', 'shots.count', ...Array.from({ length: x.shots ?? 0 }, (_, i) => i + 1));
  add('first_word', 'first spoken cue start', x.first_word_s);
  add('words', 'spoken transcript word count or metrics.words_first_3s', x.words, x.words_first_3s);
  add('wpm', 'timed transcript spoken words / speech span', x.wpm);
  if (x.speech_span) add('speech_span', 'timed transcript speech span', x.speech_span.end - x.speech_span.start);
  add('caption_time', 'transcript[].start/end', ...tx.flatMap((line) => [line.start, line.end]));
  add('caption_lines', 'transcript.length', tx.length);
  add('http_status', 'transcript_note or transcript_source', ...[v.transcript_note, v.transcript_source].flatMap((note) =>
    [...String(note ?? '').matchAll(/\bHTTP\s+(\d{3})\b/g)].map((match) => Number(match[1]))));
  const hook = v.frames?.hook, sheet = v.frames?.sheet;
  add('opening_sample', 'frames.hook.times', ...(hook?.times ?? []));
  add('sheet_sample', 'frames.sheet.times', ...(sheet?.times ?? []));
  add('hook_frames', 'frames.hook.frames or frames.hook.times.length', hook?.frames ?? hook?.times?.length);
  add('sheet_frames', 'frames.sheet.times.length', sheet?.times?.length);
  if (hook?.frames || hook?.times?.length) add('opening_window', 'opening strip sampling window and clip duration', Math.min(OPENING_WINDOW_SECONDS, v.media_duration ?? v.duration));
  if (sheet?.times) {
    const edges = [0, ...cuts, v.media_duration ?? v.duration];
    const framed = new Set(sheet.times.map((time) => edges.findIndex((edge, i) => time >= edge && time < edges[i + 1])).filter((index) => index >= 0));
    add('framed_shots', 'frames.sheet.times positioned within shots.cuts', framed.size);
    add('frame_cap', 'SHEET_FRAME_LIMIT', SHEET_FRAME_LIMIT);
  }
  add('fps', 'media_average_fps', v.media_average_fps);
  add('capture_fps', 'capture_fps', v.capture_fps);
  for (const [kind, field, date] of [['upload_date', 'upload_date', v.upload_date],
    ['fetch_date', 'fetched_at', v.fetched_at], ['peer_date', 'baseline.from', b.from]]) {
    add(kind, field, calendar(date));
    add('date', field, calendar(date));
  }
  return evidence;
}

function supports(token, value, displayMultiple) {
  if (token.kind?.endsWith('date')) return value === token.value;
  if (!Number.isFinite(token.value)) return false;
  if (token.below) return token.kind === 'multiple' && displayMultiple(value) === `<${token.value}×`;
  const scaled = value / (token.scale * (token.minute ? 60 : 1));
  if (scaled === token.value) return true;
  if (token.kind === 'multiple') return !displayMultiple(value).startsWith('<') && Number(displayMultiple(value).slice(0, -1)) === token.value;
  if (token.clock && token.precision === 0) return Math.floor(scaled) === token.value;
  return !token.scientific && (token.scale !== 1 || token.precision > 0 || preciseUnits.has(token.kind))
    && Number(scaled.toFixed(token.precision)) === token.value;
}

function evidenceFor(rows, kind) {
  if (kind === 'videos') return [{ value: rows.length, source: 'in-scope video IDs' }];
  if (kind === 'beats_usual') return [{ value: rows.filter(({ measured }) => measured.multiple > 1.1).length, source: 'in-scope baseline.multiple values above 1.1' }];
  if (kind === 'total_views' && rows.length && rows.every(({ video }) => Number.isFinite(video.stats?.views))) {
    return [{ value: rows.reduce((total, { video }) => total + video.stats.views, 0), source: 'sum of in-scope stats.views' }];
  }
  return rows.flatMap(({ evidence }) => evidence[kind] ?? []);
}

function quotedSource(quote, rows) {
  const text = normalize(quote);
  return rows.some(({ source }) => source.some((candidate) => {
    const at = candidate.indexOf(text);
    return at >= 0 && !/[\p{L}\p{N}]/u.test(candidate[at - 1] ?? '') && !/[\p{L}\p{N}]/u.test(candidate[at + text.length] ?? '');
  }));
}

export function checkAnalysisNumbers(analysis, vids, measure, displayMultiple) {
  const problems = [];
  const rows = vids.map((video) => {
    const measured = measure(video);
    return { video, measured, evidence: videoEvidence(video, measured),
      source: [video.caption, ...(video.transcript ?? []).map((line) => line.text), (video.transcript ?? []).map((line) => line.text).join(' ')].map(normalize) };
  });
  // Each numeric token needs an exact or display-rounded match to a named field or a defined
  // calculation on scoped rows. Rounding uses the written precision after any unit or magnitude
  // conversion. Multiples also accept the report's display, including its <0.01× label. Dates
  // match the whole calendar day. Range/list endpoints are checked separately after sharing a unit. Units and surrounding words select the metric; unlabeled
  // tokens never borrow unrelated values. Patterns use cited IDs, video fields use that video,
  // and batch text uses the run, narrowed by named handles. A quoted substring of those rows'
  // source text is evidence for what was said, independent of the post's metrics.
  function visit(value, path, scope) {
    if (typeof value === 'string') {
      for (const clause of normalize(value).split(proseClause)) {
        const handles = [...clause.matchAll(handle)].map((m) => m[1].replace(/[.]$/, '').toLowerCase());
        const local = handles.length ? scope.filter(({ video }) => handles.includes(video.creator_handle?.toLowerCase())) : scope;
        const prose = clause.replace(/"([^"]+)"/g, (match, quote) => quotedSource(quote, local) ? ' quoted text ' : match);
        const tokens = figuresIn(prose);
        const checkToken = (token, within = local) => evidenceFor(within, token.kind).some(({ value }) => supports(token, value, displayMultiple));
        for (const token of tokens) {
          if ((handles.length < 2 || new Set(handles).size === 1 || ['total_views', 'videos', 'beats_usual'].includes(token.kind)) && checkToken(token)) continue;
          // A counted subset such as "one video got 999 views" is supported only by the rows
          // matching every other measured figure in that same clause.
          const other = tokens.filter((item) => item !== token);
          if (token.kind === 'videos' && other.length && checkToken(token, local.filter((row) => other.every((item) => checkToken(item, [row]))))) continue;
          const sources = [...new Set(evidenceFor(local, token.kind).map(({ source }) => source))];
          const uncertain = token.value == null || Number.isNaN(token.value);
          const expected = uncertain ? 'unrecognized quantity' : sources.length ? sources.join(', ') : token.kind?.replaceAll('_', ' ') ?? 'name the metric';
          problems.push(`${path}: "${token.label}" has no supporting number in this run's video.json data (${expected})`);
        }
      }
    } else if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        if ((path.endsWith('.hook') && key === 'spoken') || (path.includes('.structure.') && key === 't')) continue;
        visit(child, `${path}.${key}`, scope);
      }
    }
  }
  for (const key of ['title', 'tldr', 'headlines']) visit(analysis[key], key, rows);
  for (const key of ['summary', 'for_you']) visit(analysis.batch?.[key], `batch.${key}`, rows);
  for (const [i, pattern] of (analysis.batch?.patterns ?? []).entries()) {
    const cited = rows.filter(({ video }) => pattern.videos.includes(video.id));
    for (const key of ['title', 'detail', 'test']) visit(pattern[key], `batch.patterns.${i}.${key}`, cited);
  }
  for (const row of rows) visit(analysis.videos[row.video.id], `videos.${row.video.id}`, [row]);
  return problems;
}
