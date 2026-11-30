# Analyze

[Install Analyze](../../../README.md#install), then ask your agent to analyze one or more public HTTPS video links.
To find posts first, ask it to list posts from a public creator profile or YouTube channel. You can use a YouTube handle, channel ID, `/c/` or `/user/` link, or a legacy channel link such as `youtube.com/NetworkChuck`.

Analyze visits public pages anonymously. yt-dlp can use site-issued guest cookies in memory during a request.
A hosted agent can receive the frames and text it reads to write the analysis.

## Platforms

- **Instagram.** A public profile link lists Reels from the public grid with available views or plays, likes and comments. The grid can omit dates. For an individual Reel, Analyze saves the creator handle and upload date when available. The Reel page or grid can supply the public view or play count. The public Reel fetch supplies no timed captions.
- **TikTok.** A public profile link ranks up to 30 TikToks by performance against the creator’s usual views when enough posts have usable counts. An individual TikTok can supply views, likes, comments, shares, saves and English captions.
- **YouTube Shorts.** Scout ranks up to 30 Shorts from the channel links above when enough posts have usable durations and view counts. Undated posts can enter the comparison. Scout rows with public views and missing durations have blank comparison scores. If a subtitle download is rate-limited with HTTP 429, Analyze retries without requesting subtitles. Long uploads receive neither a Shorts score nor a Shorts rank.

## What you get

Look in `./analyze/<YYYY-MM-DD>-<short-slug>/` for the default run folder.

- `report.html` opens offline. Full video cards include source links, sampled opening frames, detected scene changes, any available transcript and the agent’s notes on the opening, layout and story beats. A shared copy carries the embedded images, any included transcript and source links.
- `metrics.csv` contains selected measurements for each video. Unavailable measurements have blank cells. Import `id` as text.
- `cheatsheet.html` is a printable sheet with up to three takeaways, three openings and three tests when available. Each opening shows a spoken quote, on-screen text or a visual description, in that order of preference. Openings can appear without a comparison score.
- Failed links appear in the report and CSV when some videos succeed. If every link fails, the agent reports the failures.

Each opening sample uses the frame nearest its half-second target in the first three seconds, labeled with the frame’s playback time. Scene changes are detected from the picture and can include graphics or transitions.

When public counts support a comparison, the report shows the creator’s usual views or plays and how many times that count the post got. The board ranks scored videos within the same creator, platform, comparison source and kind of count. The usual is the median count of eligible posts by that creator. In reports with multiple videos, the board shows posting dates when available. It shows each available usual count and labels it as views or plays. The CSV includes `usual_count` and `multiple`, with each blank when unavailable.

For Instagram, the usual uses 5 to 30 other Reels on the creator’s public grid, using the same kind of count (plays or views). It skips rounded counts, known creator pins and Reels less than three days old according to the grid or, for undated grid entries, Reel pages fetched in the same batch. Reels with unknown dates or pin status can enter the comparison. Analyze skips the comparison if fewer than five are eligible. The same Reel can get a different multiple on a later run as the grid changes.

Analyze uses available English captions. For local transcription, install a transcriber and supply a [compatible adapter](SKILL.md#workflow). Without either source, Analyze saves frames and leaves the transcript and words per minute empty. Analyze reports a missing transcriber executable and still saves the frames. Other adapter errors fail that video. When measurable, words per minute uses the span from the first timed speech to the last and skips bracketed sound cues such as `[door slams]`, including cues split across lines or adapter words. Pace from platform captions is an estimate. Analyze removes repeated display text from YouTube’s rolling captions.
