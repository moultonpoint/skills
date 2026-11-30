import { calendarDate, OPENING_WINDOW_SECONDS } from './fetch.mjs';

const small = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const tens = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const scales = { k: 1e3, m: 1e6, b: 1e9, hundred: 1e2, thousand: 1e3, million: 1e6, billion: 1e9, trillion: 1e12 };
const multiples = { half: 0.5, twice: 2, thrice: 3, double: 2, doubled: 2, doubles: 2, triple: 3, tripled: 3, triples: 3, quadruple: 4, quadrupled: 4, quadruples: 4 };
const wordValues = { ...Object.fromEntries(small.map((word, i) => [word, i])), ...tens, ...scales, ...multiples };
const word = `(?:${Object.keys(tens).join('|')})(?:[- ](?:${small.slice(1, 10).join('|')}))?|${Object.keys(wordValues).filter((key) => key.length > 1).join('|')}`;
const dateOrClock = String.raw`(?<date>\d{4}-\d{2}-\d{2})|(?<minutes>\d+):(?<seconds>[0-5]\d(?:\.\d+)?)`;
const digit = String.raw`(?<digit>(?:(?<![\p{L}\p{N}.])[+\-−])?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|(?<![\d.])\.\d+)(?:e[+-]?\d+)?)`;
const token = new RegExp(String.raw`${dateOrClock}|(?:${digit}|\b(?<word>${word})(?:-?fold)?\b)(?<unit>\s*(?:${Object.keys(scales).join('|')})\b|\s*%)?`, 'giu');
const references = /https?:\/\/\S+|@[\p{L}\p{N}_.-]+|#[\p{L}_][\p{L}\p{N}_.-]*/gu;

function numbers(text) {
  const prose = text.normalize('NFKC').replace(references, '').replace(/\b(?:on the one hand|one another)\b/gi, '');
  const matches = [...prose.matchAll(token)];
  return matches.map((match, i) => {
    const { date, minutes, seconds, digit, word, unit } = match.groups;
    const next = matches[i + 1];
    const sharedUnit = next && /^\s*(?:[-–—]|to)\s*$/i.test(prose.slice(match.index + match[0].length, next.index)) ? next.groups.unit : '';
    const suffix = (unit || sharedUnit || '').trim().toLowerCase();
    const scale = scales[suffix] ?? 1, raw = digit ?? seconds ?? '';
    const precision = Math.min(10, raw.split('.')[1]?.split(/e/i)[0].length ?? 0);
    const [lead, tail] = word?.toLowerCase().split(/[- ]/) ?? [];
    const value = date ?? (minutes != null ? Number(minutes) * 60 + Number(seconds)
      : digit ? Number(digit.replaceAll(',', '').replace('−', '-')) : wordValues[lead] + (tail ? wordValues[tail] : 0));
    return { text: match[0], value, scale, precision, round: scale !== 1 || precision > 0 || suffix === '%', clock: minutes != null };
  });
}

export function checkAnalysisNumbers(analysis, videos, measure) {
  const measured = [], rounded = [], problems = [];
  const collect = (value, into = measured) => {
    if (Number.isFinite(value)) into.push(value);
    else if (value && typeof value === 'object') Object.values(value).forEach((child) => collect(child, into));
  };
  for (const { stats, ...video } of videos) {
    const row = measure({ ...video, stats });
    collect(video);
    for (const [key, value] of Object.entries(stats ?? {})) collect(value, stats.approximate_counts?.includes(key) ? rounded : measured);
    measured.push(row.baseline.posts, row.baseline.median_views, video.transcript?.length, video.frames?.hook?.times?.length, video.frames?.sheet?.times?.length,
      row.duration_s == null ? null : Math.min(row.duration_s, OPENING_WINDOW_SECONDS),
      calendarDate(video.upload_date, { platform: true }), calendarDate(video.fetched_at, { platform: true }),
      Number(video.transcript_note?.match(/\bHTTP (\d{3})\b/)?.[1]));
    for (const [key, value] of Object.entries(row)) {
      if (Number.isFinite(value)) (row.observations[key === 'plays' ? 'views' : key]?.approximate ? rounded : measured).push(value);
    }
    const sources = [video.caption, ...(video.transcript ?? []).map(({ text }) => text)].filter((text) => typeof text === 'string');
    for (const { value, scale } of sources.flatMap(numbers)) measured.push(typeof value === 'string' ? value : value * scale);
  }

  const structured = /^(?:date|videos\.[^.]+\.hook\.spoken|videos\.[^.]+\.structure\.\d+\.t|batch\.patterns\.\d+\.videos)$/;
  // shortcut: Every number in the written analysis must match a run data value, allowing rounding and supported number words. The surrounding sentence is unchecked.
  function visit(value, path = '') {
    if (structured.test(path)) return;
    if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) visit(child, path ? path + '.' + key : key);
    } else if (typeof value === 'string') {
      for (const { text, value: n, scale, precision, round, clock } of numbers(value)) {
        const supported = typeof n === 'string' ? measured.includes(n)
          : Number.isFinite(n) && (scale === 1 ? measured : [...measured, ...rounded]).some((observed) => Number.isFinite(observed) && (
            observed === n * scale || (round && n !== 0 && +(observed / scale).toFixed(precision) === n)
            || (clock && !precision && Math.floor(observed) === n)));
        if (!supported) problems.push(path + ': unsupported number ' + JSON.stringify(text));
      }
    }
  }
  visit(analysis);
  return problems;
}
