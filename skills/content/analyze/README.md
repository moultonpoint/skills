# Analyze

[Install Analyze](../../../README.md#install), then ask your agent to analyze one or more public HTTPS video links.
To find posts first, ask it to list posts from a public creator profile or channel.

Analyze visits public pages anonymously and keeps any site-issued guest cookies in process memory for the current run.
A hosted agent can receive the frames and text it reads to write the analysis.

## Platforms

- **Instagram.** A public profile link lists Reels from the public grid with available views or plays, likes and comments. The grid can omit dates. For an individual Reel, Analyze saves the creator handle and upload date when available. The Reel page or grid can supply the public view or play count. The public Reel fetch supplies no timed captions.
- **TikTok.** A public profile link ranks up to 30 TikToks by performance against the creator’s usual views when enough posts have usable counts. An individual TikTok can supply views, likes, comments, shares, saves and English captions.
- **YouTube Shorts.** A public channel link ranks up to 30 Shorts when enough posts have usable durations and view counts. Undated posts can enter the comparison. If a subtitle download is rate-limited with HTTP 429, Analyze retries without requesting subtitles. Long uploads receive neither a Shorts score nor a Shorts rank.

## What you get

Look in `./analyze/<YYYY-MM-DD>-<short-slug>/` for the default run folder.

- `report.html` opens offline. Full video cards include source links, sampled opening frames, detected scene changes, any available transcript and the agent’s notes on the opening, layout and story beats. A shared copy carries the embedded images, any included transcript and source links.
- `metrics.csv` contains selected measurements for each video. Unavailable measurements have blank cells. Import `id` as text.
- `cheatsheet.html` is a printable sheet with available takeaways, openings and tests.
- Failed links appear in the report and CSV when some videos succeed. If every link fails, the agent reports the failures.

Each opening sample uses the frame nearest its half-second target in the first three seconds, labeled with the frame’s playback time. Scene changes are detected from the picture and can include graphics or transitions.

When public counts support a comparison, the report shows the creator’s usual views or plays and how many times that count the post got. The board ranks scored videos within the same creator, platform, comparison source and kind of count. The usual is the median count of eligible posts by that creator. The CSV includes the multiple when available.

For Instagram, the usual uses 5 to 30 other Reels on the creator’s public grid, using the same kind of count (plays or views). It skips rounded counts, known creator pins and Reels known to be less than three days old. Analyze skips the comparison if fewer than five are eligible. The same Reel can get a different multiple on a later run as the grid changes.

Analyze uses available English captions. For local transcription, install a transcriber and supply a [compatible adapter](SKILL.md#workflow). Without either, the visual breakdown still works and the transcript and words per minute are empty. When measurable, words per minute covers the span from the first timed speech to the last. Pace from platform captions is an estimate. Words per minute skips bracketed sound cues such as `[door slams]`.
