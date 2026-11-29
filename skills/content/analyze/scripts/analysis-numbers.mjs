import { calendarDate, frameEvidence } from './fetch.mjs';

// shortcut: prose quantities use digits followed by one of these labels, expand only when a new measured field is needed.
const labels = {
  'views per day': 'views_per_day', 'plays per day': 'plays_per_day',
  'usual views': 'usual_views', 'usual plays': 'usual_plays', 'comparison posts': 'peer_posts',
  'views': 'views', 'plays': 'plays', 'likes': 'likes', 'comments': 'comments', 'shares': 'shares', 'saves': 'saves',
  'followers': 'followers', 'shots': 'shots', 'words': 'words', 'caption lines': 'caption_lines',
  'opening frames': 'opening_frames', 'sheet frames': 'sheet_frames',
  'words per minute': 'wpm', 'wpm': 'wpm', 'days old': 'age_days',
  's duration': 'duration_s', 'duration': 'duration_s', 's first cut': 'first_cut_s', 'first cut': 'first_cut_s',
  's average shot': 'avg_shot_s',
  '% like rate': 'like_pct', '% comment rate': 'comment_pct', '% share rate': 'share_pct', '% save rate': 'save_pct',
  '× usual': 'multiple', 'x usual': 'multiple', 'times typical': 'multiple', 'times usual': 'multiple',
  'upload date': 'upload_date', 'capture date': 'capture_date',
};
const label = new RegExp('^\\s*(' + Object.keys(labels).join('|') + ')(?![\\p{L}\\p{N}_])', 'iu');
const digits = /[+\-−]?(?:\d{4}-\d{2}-\d{2}|\d+:\d{2}(?:\.\d+)?|(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?/giu;
const written = /\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|trillion|twice|thrice|double[ds]?|triple[ds]?|quadruple[ds]?|(?:two|three|four|five|six|seven|eight|nine|ten|hundred|thousand)-?fold)\b/i;
const scale = { k: 1e3, m: 1e6, b: 1e9 };

function measurements(video, x) {
  const b = x.baseline;
  const counts = Object.fromEntries(Object.entries(x.observations)
    .filter(([key]) => key !== 'views')
    .map(([key, count]) => [key, count?.approximate ? null : count?.value]));
  const exact = !x.observations.views?.approximate;
  return { ...x, ...counts, views: exact ? x.views : null, plays: exact ? x.plays : null,
    usual_views: b.view_metric === 'views' ? b.median_views : null,
    usual_plays: b.view_metric === 'plays' ? b.median_views : null, peer_posts: b.posts,
    caption_lines: video.transcript?.length || null,
    opening_frames: frameEvidence(video, 'hook')?.length, sheet_frames: frameEvidence(video, 'sheet')?.length,
    upload_date: calendarDate(video.upload_date, { platform: true }), capture_date: calendarDate(video.fetched_at, { platform: true }),
  };
}

function supported(raw, suffix, values) {
  const compact = /^\s*([kmb])\b/i.exec(suffix);
  const metric = label.exec(compact ? suffix.slice(compact[0].length) : suffix);
  if (!metric || /^\s+(?:per|combined|in total|altogether|across|each|higher|lower|more|less)\b/i.test(suffix.slice((compact?.[0].length ?? 0) + metric[0].length))) return false;
  const key = labels[metric[1].toLowerCase()], measured = values[key];
  if (key.endsWith('_date')) return measured === raw;
  if (!Number.isFinite(measured)) return false;
  if (raw.includes(':')) {
    if (!['duration_s', 'first_cut_s'].includes(key)) return false;
    const [min, sec] = raw.split(':').map(Number);
    const seconds = min * 60 + sec;
    return min >= 0 && sec < 60 && !raw.startsWith('-')
      && (measured === seconds || (Number.isInteger(sec) && Math.floor(measured) === seconds));
  }
  const value = Number(raw.replaceAll(',', '')), unit = scale[compact?.[1].toLowerCase()] ?? 1;
  if (compact && !['views', 'plays', 'likes', 'comments', 'shares', 'saves', 'followers', 'usual_views', 'usual_plays'].includes(key)) return false;
  const precision = raw.split('.')[1]?.length ?? 0;
  return Number.isFinite(value) && (measured === value * unit
    || ((compact || precision) && +(measured / unit).toFixed(Math.min(precision, 10)) === value));
}

// Every quantity in a sentence must name a measurement from the same eligible video.
export function checkAnalysisNumbers(analysis, videos, measure) {
  const rows = videos.map((video) => ({ video, values: measurements(video, measure(video)) })), problems = [];
  const references = /https?:\/\/\S+|[@#][\p{L}\p{N}_.-]+/gu;

  function visit(value, path, scope) {
    if (typeof value === 'string') {
      for (const sentence of value.normalize('NFKC').split(/(?<=[.!?])\s+|\n+/u)) {
        const handles = [...sentence.matchAll(/@([\p{L}\p{N}_.-]+)/gu)].map(([, handle]) => handle.replace(/\.$/, '').toLowerCase());
        const local = handles.length ? scope.filter(({ video }) => handles.every((handle) => video.creator_handle?.toLowerCase() === handle)) : scope;
        const prose = sentence.replace(references, '');
        const figures = [...prose.matchAll(digits)];
        if (written.test(prose) || (figures.length && !local.some(({ values }) => figures.every((m) =>
          !/(?:[<>=~]|\bminus|\bnegative)\s*$/i.test(prose.slice(0, m.index)) && supported(m[0], prose.slice(m.index + m[0].length), values))))) {
          problems.push(path + ': unsupported number. Use digits and a measured label (e.g. "120 views") or omit the figure.');
        }
      }
    } else if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        if ((path.endsWith('.hook') && key === 'spoken') || (path.includes('.structure.') && key === 't') || (path === 'headlines' && key === 'winners')) continue;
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
