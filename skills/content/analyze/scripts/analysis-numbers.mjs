const cardinals = Object.fromEntries([
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ').map((word, n) => [word, n]),
  'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ').map((word, n) => [word, (n + 2) * 10]),
].flat());
const scales = { hundred: 100, thousand: 1000, million: 1000000, billion: 1000000000 };
const digit = /(?<![\p{L}\p{N}_@#])(?:(?<date>\d{4}-\d\d-\d\d)|(?<clock>\d+:[0-5]\d(?:\.\d+)?)|(?<number>-?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)(?<scale>[kmb])?(?=$|[^\p{L}\p{N}_.,]|[.,](?!\d)|(?:x|s|sec|min|wpm|st|nd|rd|th)\b))/giu;
const words = Object.keys({ ...cardinals, ...scales }).join('|');
const spelled = new RegExp(`\\b(?:${words})(?:(?:[ -]| and )(?:${words}))*\\b`, 'gi');

const units = [
  ['multiple', /^\s*(?:×|x\b|times?\b)/i],
  ['rate', /^\s*(?:%|percent\b)/i],
  ['wpm', /^\s*(?:wpm|words per minute)\b/i],
  ['seconds', /^(?:[ -]+)?(?:seconds?|secs?|s)\b/i],
  ['minutes', /^(?:[ -]+)?(?:minutes?|mins?|min)\b/i],
  ['days', /^(?:[ -]+)?days?\b/i],
  ['views_day', /^\s*views per day\b/i],
  ['views', /^\s*(?:(?:usual|median) )?views?\b/i],
  ['likes', /^\s*likes?\b/i], ['comments', /^\s*comments?\b/i],
  ['shares', /^\s*shares?\b/i], ['saves', /^\s*saves?\b/i],
  ['followers', /^\s*(?:followers?|subscribers?)\b/i],
  ['shots', /^\s*(?:detected )?shots?\b/i], ['cuts', /^\s*(?:detected )?cuts?\b/i],
  ['words', /^\s*words?\b/i], ['videos', /^\s*(?:videos?|reels?|shorts?)\b/i],
];
const metricName = /^(views|likes|comments|shares|saves|wpm|shots|cuts|followers)$/i;
const rateName = '(engagement|like|comment|share|save)';
const rateAfter = new RegExp(`^\\s*(?:%|percent\\b)\\s*${rateName}(?:\\s+rate)?\\b`, 'i');
const rateBefore = new RegExp(`\\b${rateName}\\s+rate\\s*(?:=|:|was|of)\\s*$`, 'i');

function spellAsDigits(phrase) {
  const first = phrase.toLowerCase().split(' and ')[0];
  if (first.length < phrase.length && !first.split(/[ -]/).some((word) => Object.hasOwn(scales, word))) {
    return phrase.split(/ and /i).map(spellAsDigits).join(' and ');
  }
  let total = 0, chunk = 0;
  for (const word of phrase.toLowerCase().split(/[ -]/)) {
    if (word === 'and') continue;
    else if (word === 'hundred') chunk = (chunk || 1) * 100;
    else if (Object.hasOwn(scales, word)) { total += (chunk || 1) * scales[word]; chunk = 0; }
    else chunk += cardinals[word];
  }
  return String(total + chunk);
}

function figuresIn(prose) {
  const text = prose.replace(/https?:\/\/\S+/gi, '').replace(spelled, spellAsDigits);
  const tokens = [...text.matchAll(digit)].map((m) => {
    const { date, clock, number, scale } = m.groups;
    const end = m.index + m[0].length;
    const before = text.slice(0, m.index), after = text.slice(end);
    let kind = date ? 'date' : clock ? 'seconds' : units.find(([, re]) => re.test(after))?.[0];
    if (kind === 'rate') {
      const name = after.match(rateAfter)?.[1] ?? before.match(rateBefore)?.[1];
      if (name) kind = name.toLowerCase() + '_rate';
    }
    if (!kind) {
      const introduced = before.match(/\b(\w+)\s*(?:=|:|was|were)\s*$/i)?.[1];
      if (introduced && metricName.test(introduced)) kind = introduced.toLowerCase();
      else if (/\bshots?\s+$/i.test(before)) kind = 'shot_index';
    }
    const factor = { k: 1e3, m: 1e6, b: 1e9 }[scale?.toLowerCase()] ?? 1;
    const raw = number?.replaceAll(',', '') ?? clock?.split(':')[1];
    const value = date ?? (clock ? Number(clock.split(':')[0]) * 60 + Number(raw) : Number(raw));
    return { label: m[0] + (text.slice(end).match(/^\s*(?:[×%]|x\b)/i)?.[0] ?? ''),
      kind, value, factor, clock, precision: Math.min(10, raw?.split('.')[1]?.length ?? 0), index: m.index, end };
  });
  // The last item can carry the unit for a range or list, as in "2.1 to 3.8 times".
  for (let i = tokens.length - 2; i >= 0; i--) {
    const current = tokens[i], next = tokens[i + 1];
    if (!current.kind && next.kind !== 'date' && /^\s*(?:to\b|or\b|and\b|,|[-–—])\s*$/.test(text.slice(current.end, next.index))) {
      current.kind = next.kind;
    }
  }
  for (let i = 1; i < tokens.length; i++) {
    const current = tokens[i], prev = tokens[i - 1];
    if (!current.kind && prev.kind === 'shot_index' && /^\s*[-–—]\s*$/.test(text.slice(prev.end, current.index))) current.kind = prev.kind;
  }
  return tokens;
}

function evidence(vids, measure, displayMultiple) {
  const byKind = new Map(), all = new Set(), dates = new Set(), textNumbers = new Set();
  function add(kind, ...values) {
    if (!byKind.has(kind)) byKind.set(kind, new Set());
    for (const v of values.filter(Number.isFinite)) {
      byKind.get(kind).add(v);
      all.add(v);
    }
  }
  function addDate(date) {
    const match = /^([0-9]{4})-?([0-9]{2})-?([0-9]{2})$/.exec(date ?? '');
    if (!match) return;
    dates.add(match.slice(1).join('-'));
    for (const part of match.slice(1)) textNumbers.add(Number(part));
  }
  add('videos', ...Array.from({ length: vids.length + 1 }, (_, i) => i));
  const rows = vids.map(measure);
  for (const [i, v] of vids.entries()) {
    const x = rows[i], b = v.baseline || {}, s = v.stats || {};
    add('views', s.views, b.median_views, ...(b.outliers || []).map((p) => p.views));
    for (const kind of ['likes', 'comments', 'shares', 'saves']) add(kind, s[kind]);
    add('views_day', x.views_per_day);
    add('followers', x.followers);
    add('multiple', x.multiple, x.multiple != null ? Number(displayMultiple(x.multiple).replace(/[<×]/g, '')) : null);
    add('rate', x.engagement_pct, x.like_pct, x.comment_pct, x.share_pct, x.save_pct,
      b.median_like_pct, b.median_comment_pct, b.median_share_pct, b.median_save_pct);
    add('engagement_rate', x.engagement_pct);
    for (const name of ['like', 'comment', 'share', 'save']) add(name + '_rate', x[name + '_pct'], b['median_' + name + '_pct']);
    const speech = v.speech_span;
    add('seconds', 0, x.duration_s, b.median_duration_s, x.avg_shot_s, x.first_word_s, speech?.start, speech?.end,
      speech ? speech.end - speech.start : null,
      ...(v.shots?.cuts || []), ...(v.frames?.hook?.times || []), ...(v.frames?.sheet?.times || []),
      ...v.transcript.flatMap((l) => [l.start, l.end]));
    add('days', x.age_days);
    add('shots', x.shots);
    add('cuts', v.shots?.cuts?.length);
    add('wpm', x.wpm);
    add('words', v.words, x.words_first_3s);
    add('count', b.posts, x.views_per_follower, b.posts_per_week, v.frames?.hook?.frames, v.frames?.sheet?.times?.length);
    for (let i = 1; i <= (v.shots?.cuts?.length ?? 0) + 1; i++) add('shot_index', i);
    for (const d of [v.upload_date, v.fetched_at, b.from]) addDate(d);
    for (const source of [v.caption, ...v.transcript.map((l) => l.text)]) {
      for (const t of figuresIn(source ?? '')) {
        if (typeof t.value === 'number') textNumbers.add(t.value * t.factor);
        else if (t.kind === 'date') dates.add(t.value);
      }
    }
  }
  return (t) => {
    if (t.kind === 'date') return dates.has(t.value);
    if (!t.kind && textNumbers.has(t.value * t.factor)) return true;
    const values = t.kind ? byKind.get(t.kind === 'minutes' ? 'seconds' : t.kind) ?? [] : all;
    const factor = t.factor * (t.kind === 'minutes' ? 60 : 1);
    for (const v of values) {
      const scaled = v / factor;
      if (scaled === t.value || (t.clock && t.precision === 0 && Math.floor(v) === t.value)
          || (t.kind !== 'multiple' && (t.precision > 0 || factor > 1 || t.kind === 'seconds')
          && Number(scaled.toFixed(t.precision)) === t.value)) return true;
    }
    return false;
  };
}

export function checkAnalysisNumbers(analysis, vids, measure, displayMultiple) {
  const problems = [];
  const batchEvidence = evidence(vids, measure, displayMultiple);
  function visit(value, path, supported) {
    if (typeof value === 'string') {
      for (const t of figuresIn(value)) {
        if (!supported(t)) problems.push(`${path}: "${t.label}" has no supporting number in this run's video.json data`);
      }
    } else if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        if ((path.endsWith('.hook') && key === 'spoken') || (path.includes('.structure.') && key === 't')) continue;
        visit(child, `${path}.${key}`, supported);
      }
    }
  }
  for (const key of ['title', 'tldr', 'headlines']) visit(analysis[key], key, batchEvidence);
  for (const key of ['summary', 'for_you']) visit(analysis.batch?.[key], `batch.${key}`, batchEvidence);
  for (const [i, pattern] of (analysis.batch?.patterns ?? []).entries()) {
    for (const key of ['title', 'detail', 'test']) visit(pattern[key], `batch.patterns.${i}.${key}`, batchEvidence);
  }
  for (const v of vids) visit(analysis.videos[v.id], `videos.${v.id}`, evidence([v], measure, displayMultiple));
  return problems;
}
