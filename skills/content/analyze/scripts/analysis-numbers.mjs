import { calendarDate, frameEvidence, framedShots, numberFrom, shotEvidence } from './fetch.mjs';

const small = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const tens = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const words = Object.fromEntries([...small.map((word, i) => [word, i]), ...tens.map((word, i) => [word, 20 + i * 10])]);
const scale = { hundred: 100, thousand: 1e3, million: 1e6, billion: 1e9, k: 1e3, m: 1e6, b: 1e9 };
const phrase = new RegExp('\\b(?:' + [...Object.keys(words), 'hundred', 'thousand', 'million', 'billion'].join('|') + ')(?:(?:[- ]| and )(?:' + [...Object.keys(words), 'hundred', 'thousand', 'million', 'billion'].join('|') + '))*\\b', 'gi');
const months = 'january february march april may june july august september october november december'.split(' ');
const dates = months.flatMap((month) => [month, month.slice(0, 3)]).join('|');
const quantity = new RegExp('(?<![\\p{L}\\p{N}_#])(?<n>\\d{4}-\\d{2}-\\d{2}|(?:' + dates + ')\\.?\\s+\\d{1,2},?\\s+\\d{4}|-?\\d+:\\d{2}(?:\\.\\d+)?|-?(?:\\d+(?:[.,]\\d+)*|\\.\\d+)(?:e[+-]?\\d+)?)(?<scale>\\s*(?:[kmb](?!\\p{L})|thousand\\b|million\\b|billion\\b))?', 'giu');
const counts = 'views|plays|likes|comments|shares|saves|followers|shots|cuts';
const afterCount = new RegExp('^\\s*(' + counts + ')\\b', 'i');
const beforeCount = new RegExp('\\b(' + counts + ')\\s*(?:was|were|reached|hit|totaled|at|[:=])\\s*$', 'i');
const rateName = '(engagement|like[s]?|comment[s]?|share[s]?|save[s]?|retention|watch time)';
const beforeRate = new RegExp('\\b' + rateName + '(?: rate)?\\s*(?:was|is|reached|hit|ranged? from|ranges from|from|of|at|[:=])\\s*$', 'i');
const afterRate = new RegExp('^(?:%|percent\\b)\\s*' + rateName + '\\b', 'i');

function spell(text) {
  const parts = text.toLowerCase().split(/[ -]/);
  if (parts.length > 1 && parts.includes('and') && !parts.some((part) => scale[part])) return text.toLowerCase().split(' and ').map(spell).join(' and ');
  const last = parts.at(-1);
  if (parts.length > 1 && scale[last] >= 1000) return spell(parts.slice(0, -1).join(' ')) + ' ' + last;
  let total = 0, n = 0;
  for (const part of parts) {
    if (part === 'hundred') n = (n || 1) * 100;
    else if (scale[part]) { total += (n || 1) * scale[part]; n = 0; }
    else n += words[part] ?? 0;
  }
  return String(total + n);
}

function field(before, after, clock) {
  if (/\bHTTP(?: status)?\s*$/i.test(before)) return 'http';
  if (/^\s*(?:×|x\b|times?\b)/i.test(after)) return /\busual\b|\bincrease\b/i.test(before + after) ? 'multiple' : 'unsupported';
  if (/^\s*(?:%|percent\b)/i.test(after) || (beforeRate.test(before) && /^\s*(?:to|[-–—])[^.!?]*%/.test(after))) {
    const rate = beforeRate.exec(before)?.[1] ?? afterRate.exec(after.trim())?.[1];
    if (!rate) return 'rate';
    return (/\b(?:usual|median|peer)\b/i.test(before) ? 'peer_' : '') + rate.toLowerCase().replace(/s$/, '') + '_pct';
  }
  if (/^\s*words per minute\b|^\s*wpm\b/i.test(after)) return 'wpm';
  if (/^\s*fps\b|^\s*frames per second\b/i.test(after)) return /\b(?:filmed|shot|recorded)\s+at\s*$/i.test(before) ? 'capture_fps' : 'fps';
  if (clock || /^[- ]*(?:seconds?|secs?|s|minutes?|mins?|min)\b/i.test(after)) {
    if (/\bfirst\s*$/i.test(before)) return 'opening_window';
    return [
      ['first_cut', /first (?:detected )?(?:cut|scene change)/i], ['first_word', /first (?:spoken )?word/i],
      ['avg_shot_s', /average shot/i], ['cuts_time', /(?:cut|scene change) (?:at|after|by)/i],
      ['hook_time', /(?:opening|hook) (?:frame|sample)/i], ['sheet_time', /sheet (?:frame|sample)/i],
      ['caption_time', /(?:caption|cue|transcript).*(?:time|end|start)/i], ['speech_span', /speech (?:span|duration)/i],
    ].find(([, re]) => re.test(before.slice(-75)))?.[0] ?? 'duration_s';
  }
  if (/^\s*(?:daily views|views (?:per|a|each) day)\b/i.test(after)) return 'views_per_day';
  if (/^\s*(?:daily plays|plays (?:per|a|each) day)\b/i.test(after)) return 'plays_per_day';
  if (/^\s*views per (?:follower|subscriber)\b/i.test(after)) return 'views_per_follower';
  if (/^\s*days?\b/i.test(after)) return 'age_days';
  if (/^\s*(?:usual|median)\s+(?:views|plays)\b/i.test(after)
    || /\b(?:usual|median)(?: (?:views|plays))?\s+(?:was|were|is|of)\s*$/i.test(before)) return /^\s*(?:usual |median )?plays\b/i.test(after) ? 'peer_plays' : 'peer_views';
  if (/^\s*views?\s+(?:combined|in total|altogether)\b/i.test(after)) return 'total_views';
  if (/^\s*(?:detected )?shots?\s+(?:have|had|with) (?:a )?(?:sheet )?frames?\b/i.test(after)) return 'framed';
  if (/^\s*(?:other|comparison|baseline|peer)\s+(?:posts?|reels?|shorts?)\b/i.test(after)) return 'peer_posts';
  if (/^\s*(?:videos?|reels?|shorts?|posts?)\b/i.test(after)) return /\b(?:beat|outperformed|exceeded)\b/i.test(after) ? 'beats' : 'videos';
  if (/^\s*(?:caption|transcript) (?:lines?|cues?)\b/i.test(after)) return 'caption_lines';
  if (/^\s*words?\b/i.test(after)) return /\b(?:first 3 s|first 3 seconds|opening)\b/i.test(before + after) ? 'words_first_3s' : 'words';
  if (/^\s*opening frames?\b/i.test(after)) return 'hook_frames';
  if (/^\s*(?:contact )?sheet frames?\b/i.test(after)) return 'sheet_frames';
  if (/^[- ]*frame (?:cap|limit)\b/i.test(after)) return 'frame_cap';
  if (/\bshot\s*$/i.test(before)) return 'shot_index';
  return (afterCount.exec(after)?.[1] ?? beforeCount.exec(before)?.[1])?.toLowerCase();
}

function tokens(text) {
  const prose = text.replace(/\b(?:a|an)\s+(?=hundred\b|thousand\b|million\b|billion\b)/gi, '')
    .replace(/\b(doubled|tripled|quadrupled|twice|thrice|once|[a-z]+[- ]?fold)\b/gi, (word) =>
      (words[word.toLowerCase().replace(/[- ]?fold$/, '')] ?? { doubled: 2, tripled: 3, quadrupled: 4, twice: 2, thrice: 3, once: 1 }[word.toLowerCase()] ?? 'unparsed') + '×')
    .replace(phrase, (value, at, text) => /^(?:thousand|million|billion)$/i.test(value) && /\d\s+$/.test(text.slice(0, at)) ? value : spell(value));
  const figures = [...prose.matchAll(quantity)].map((match) => {
    const before = prose.slice(0, match.index), after = prose.slice(match.index + match[0].length);
    const { n, scale: suffix } = match.groups;
    if (/^\d{4}-|^[a-z]/i.test(n)) {
      const pieces = n.toLowerCase().replace(/[.,]/g, '').split(/\s+/);
      const month = months.findIndex((name) => [name, name.slice(0, 3)].includes(pieces[0]));
      const date = calendarDate(month < 0 ? n : [pieces[2], String(month + 1).padStart(2, '0'), pieces[1].padStart(2, '0')].join('-'));
      return { match, kind: /\b(?:uploaded|published|posted)(?: on)?\s*$/i.test(before) ? 'upload'
        : /\b(?:fetched|recorded|captured)(?: on)?\s*$/i.test(before) ? 'fetch' : 'date',
        value: date ?? n };
    }
    const clock = n.includes(':'), parts = n.split(':'), compact = suffix?.trim().toLowerCase();
    const raw = /^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(n) ? n.replaceAll(',', '') : compact ? n.replace(',', '.') : n;
    const minutes = /^\s*(?:minutes?|mins?|min)\b/i.test(after);
    return { match, kind: field(before, after, clock), precision: raw.split('.')[1]?.length ?? 0,
      value: clock ? +parts[0] * 60 + +parts[1] : Number(raw), scale: scale[compact] ?? 1, clock, minutes,
      below: /(?:<|less than)\s*$/i.test(before), explicitExact: /\b(?:exactly|precisely)\b/i.test(before),
      estimate: /(?:\b(?:about|around|roughly|approximately)\s*|~\s*)$/i.test(before) };
  });
  for (const [i, a] of figures.entries()) {
    const b = figures[i + 1];
    if (!b) continue;
    const between = prose.slice(a.match.index + a.match[0].length, b.match.index).replace(/^\s*(?:%|percent)\s*/i, '');
    if (!/^\s*(?:to|or|and|,|[-–—])\s*$/i.test(between) && !(b.match[0].startsWith('-') && !between)) continue;
    if (b.match[0].startsWith('-') && !between) b.value = Math.abs(b.value);
    if (!a.kind || a.kind === 'rate') a.kind = b.kind;
    if (!b.kind || b.kind === 'rate') b.kind = a.kind;
    if (a.scale === 1) a.scale = b.scale;
    if (b.minutes) a.minutes = true;
  }
  return figures;
}

const asDate = (date) => calendarDate(date, { platform: true });
function evidence(v, x) {
  const b = x.baseline, { cuts } = shotEvidence(v);
  const hook = frameEvidence(v, 'hook'), sheet = frameEvidence(v, 'sheet');
  const cues = (v.transcript ?? []).filter((line) => typeof line.text === 'string'
    && numberFrom('transcript.start', line.start, 'time') != null && numberFrom('transcript.end', line.end, 'time') != null && line.end >= line.start);
  const values = { ...x, likes: x.observations.likes?.value, comments: x.observations.comments?.value,
    shares: x.observations.shares?.value, saves: x.observations.saves?.value, first_cut: x.first_cut_s, first_word: x.first_word_s,
    peer_views: (b.view_metric ?? x.view_label) === 'views' ? b.median_views : null,
    peer_plays: (b.view_metric ?? x.view_label) === 'plays' ? b.median_views : null, peer_posts: b.posts,
    cuts: cuts?.length, cuts_time: cuts, shot_index: cuts && Array.from({ length: cuts.length + 1 }, (_, i) => i + 1),
    speech_span: x.speech_span && x.speech_span.end - x.speech_span.start, caption_lines: cues.length,
    caption_time: cues.flatMap((line) => [line.start, line.end]).filter((time) => time <= x.duration_s),
    hook_time: hook, sheet_time: sheet, hook_frames: hook?.length, sheet_frames: sheet?.length,
    opening_window: hook && Math.min(3, x.duration_s), framed: framedShots(cuts, x.duration_s, sheet), frame_cap: sheet && 48,
    fps: numberFrom('media_average_fps', v.media_average_fps, 'fps'),
    http: [...String(v.transcript_note ?? v.transcript_source ?? '').matchAll(/\bHTTP ([45]\d\d)\b/g)].map((m) => +m[1]),
    upload: asDate(v.upload_date), fetch: asDate(v.fetched_at), date: [asDate(v.upload_date), asDate(v.fetched_at), b.from],
  };
  for (const key of ['like', 'comment', 'share', 'save']) values['peer_' + key + '_pct'] = b['median_' + key + '_pct'];
  return { video: v, values, source: [v.caption, ...cues.map((l) => l.text), cues.map((l) => l.text).join(' ')].map(normalize).filter(Boolean) };
}

const normalize = (text) => String(text ?? '').normalize('NFKC').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim();
const aggregate = new Set(['videos', 'beats', 'total_views']);
function matches(token, values, display, approximate = false) {
  if (approximate && (token.explicitExact || (!token.estimate && token.scale === 1 && !token.kind?.endsWith('_pct')))) return false;
  return [values].flat().some((value) => {
    if (typeof token.value === 'string') return value === token.value;
    if (!Number.isFinite(value)) return false;
    if (token.kind === 'multiple') return (token.below ? '<' : '') + token.value + '×' === display(value) || (!token.below && token.value === value);
    const shown = value / ((token.scale ?? 1) * (token.minutes ? 60 : 1));
    return shown === token.value || (token.clock ? Math.floor(shown) === token.value
      : (token.scale !== 1 || token.precision || token.kind?.endsWith('_pct') || ['fps', 'duration_s', 'first_cut', 'first_word'].includes(token.kind))
        && +shown.toFixed(Math.min(token.precision, 10)) === token.value);
  });
}

// Use named measurements from the relevant rows with ordinary display rounding.
// Source text can be quoted with attribution, but cannot supply a report measurement.
export function checkAnalysisNumbers(analysis, videos, measure, display) {
  const rows = videos.map((video) => evidence(video, measure(video))), problems = [];
  const handle = /@[\p{L}\p{N}_.-]+/gu;
  const approximate = (row, key) => key === 'plays' || key === 'views' || key?.endsWith('_per_day') ? row.values.observations.views?.approximate
    : key === 'engagement_pct' ? Object.values(row.values.estimated).some(Boolean)
      : row.values.observations[key]?.approximate || row.values.estimated[key?.replace(/_pct$/, 's')];
  function visit(value, path, scope) {
    if (typeof value === 'string') {
      for (const sentence of normalize(value).split(/(?<=[.!?;])\s+(?=[\p{L}"@])|(?:,?\s+(?:and|while|whereas)\s+)(?=@)/iu)) {
        const handles = [...sentence.matchAll(handle)].map(([name]) => name.slice(1).replace(/\.$/, '').toLowerCase());
        const local = handles.length ? scope.filter(({ video }) => handles.includes(video.creator_handle?.toLowerCase())) : scope;
        const prose = sentence.replace(/"([^"]+)"/g, (match, quote, index) => /\b(?:says?|said|writes?|wrote|reads?|caption(?: read| says)?)\s*:?\s*$/i.test(sentence.slice(0, index))
          && /\p{L}/u.test(quote) && local.some(({ source }) => source.some((line) => (' ' + line + ' ').includes(' ' + quote + ' ') || line === quote)) ? ' quote ' : match.replaceAll('"', ''))
          .replace(/https?:\/\/\S+/giu, '').replace(handle, '');
        const figures = tokens(prose);
        const individual = (token, row) => matches(token, row.values[token.kind], display, approximate(row, token.kind));
        const measurements = figures.filter((token) => !aggregate.has(token.kind));
        const isRange = /\bto\b|[–—]/i.test(prose);
        const subset = local.filter((row) => measurements.every((token) => individual(token, row)
          || (isRange && measurements.some((endpoint) => endpoint.kind === token.kind && individual(endpoint, row)))));
        for (const token of figures) {
          let ok;
          if (token.kind === 'videos') ok = matches(token, measurements.length && /\b(?:got|had|received|reached)\b/i.test(prose) ? subset.length : local.length, display);
          else if (token.kind === 'beats') ok = local.length > 0 && local.every((row) => row.values.multiple != null)
            && matches(token, local.filter((row) => row.values.multiple > 1.1).length, display);
          else if (token.kind === 'total_views') ok = local.length > 0 && local.every((row) => row.values.views != null)
            && matches(token, local.reduce((sum, row) => sum + row.values.views, 0), display, local.some((row) => approximate(row, 'views')));
          else ok = handles.length <= 1 && (/\b(?:same|one) (?:video|reel|short|post)\b/i.test(prose)
            ? subset.length > 0 : local.some((row) => individual(token, row)));
          if (!ok) problems.push(path + ': "' + token.match[0] + '" has no supporting number in this run\'s video.json data (' + (token.kind ?? 'name the metric').replaceAll('_', ' ') + ')');
        }
      }
    } else if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        if ((path.endsWith('.hook') && key === 'spoken') || (path.includes('.structure.') && key === 't')) continue;
        visit(child, path + '.' + key, scope);
      }
    }
  }
  for (const key of ['title', 'tldr', 'headlines']) visit(analysis[key], key, rows);
  for (const key of ['summary', 'for_you']) visit(analysis.batch?.[key], 'batch.' + key, rows);
  for (const [index, pattern] of (analysis.batch?.patterns ?? []).entries()) {
    const cited = rows.filter(({ video }) => pattern.videos.includes(video.id));
    for (const key of ['title', 'detail', 'test']) visit(pattern[key], 'batch.patterns.' + index + '.' + key, cited);
  }
  for (const row of rows) visit(analysis.videos[row.video.id], 'videos.' + row.video.id, [row]);
  return problems;
}
