import { get } from 'node:https';

const reserved = new Set(['accounts', 'direct', 'explore', 'p', 'reel', 'reels', 'stories', 'tv']);

export function instagramReelsUrl(handle) {
  return typeof handle === 'string' && /^[\w.]{1,30}$/.test(handle) && /[a-z\d_]/i.test(handle) && !reserved.has(handle.toLowerCase())
    ? `https://www.instagram.com/${handle.toLowerCase()}/reels/` : null;
}

const count = (value) => Number.isSafeInteger(value) && value >= 0 ? value : null;

export function parseInstagramReels(html) {
  const reels = new Map();
  // Instagram embeds the logged-out grid in a Relay JSON script. Read that connection only.
  for (const [, json] of html.matchAll(/<script\b[^>]*\btype=["']application\/json["'][^>]*>([^]*?)<\/script>/gi)) {
    if (!json.includes('"polaris_clips_connection"')) continue;
    const stack = [JSON.parse(json)];
    while (stack.length) {
      const value = stack.pop();
      if (value === null || typeof value !== 'object') continue;
      const edges = value.xig_user_by_username?.polaris_clips_connection?.edges;
      if (!Array.isArray(edges)) {
        stack.push(...Object.values(value).reverse());
        continue;
      }
      for (const { node } of edges.filter(Boolean)) {
        const id = node?.code;
        if (node?.product_type !== 'clips' || typeof id !== 'string' || !/^[\w-]+$/.test(id) || reels.has(id)) continue;
        const hidden = node.like_and_view_counts_disabled === true;
        const viewsHidden = node.user?.user_dict?.views_on_grid_status === 'HIDE_VIEWS_ON_GRID';
        reels.set(id, {
          id, url: `https://www.instagram.com/reel/${id}/`,
          view_count: hidden || viewsHidden ? null : count(node.play_count),
          like_count: hidden ? null : count(node.like_count), comment_count: count(node.comment_count),
          timestamp: count(node.taken_at), pinned: !!node.clips_tab_pinned_user_ids?.length,
        });
      }
    }
  }
  return [...reels.values()];
}

export async function instagramReels(list) {
  const html = await new Promise((resolve, reject) => {
    // These navigation headers select the public document instead of Instagram's error shell.
    const req = get(list, { headers: {
      'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml',
      'Accept-Language': 'en-US,en;q=0.9',
      'Sec-Fetch-Site': 'none', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document',
    } }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`Instagram public Reels page returned HTTP ${res.statusCode}`));
        return;
      }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        body += chunk;
        if (body.length > 8 * 1024 * 1024) req.destroy(new Error('Instagram public Reels page exceeded 8 MB'));
      });
      res.on('end', () => resolve(body));
      res.on('error', reject);
    });
    req.setTimeout(20000, () => req.destroy(new Error('Instagram public Reels page timed out')));
    req.on('error', reject);
  });
  const reels = parseInstagramReels(html);
  if (!reels.length) throw new Error('Instagram public Reels page exposed no reels');
  return reels;
}
