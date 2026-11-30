---
name: analyze
description: Analyze public TikToks, Instagram Reels and YouTube Shorts. Use for requests to break down video links, compare openings or story structure, or find posts from a creator profile or channel.
---

# Analyze

Check Node.js 20+, FFmpeg and ffprobe.
Ask for public HTTPS links. Analyze visits public pages anonymously. yt-dlp can use site-issued guest cookies in memory during a request.

## Downloader check

For TikTok and YouTube, run the matching command to check that yt-dlp accepts Analyze’s flags. Update yt-dlp if it rejects a flag.

```sh
yt-dlp --ignore-config --no-plugin-dirs --version
yt-dlp --ignore-config --no-plugin-dirs --js-runtimes node --remote-components ejs:github --version
```

For YouTube, verify Node.js 22+ and the [yt-dlp EJS solver](https://github.com/yt-dlp/yt-dlp/wiki/EJS) with a real public Short download. In the YouTube command above, replace `--version` with `--verbose --no-playlist "<public Shorts URL>"`. Check that the log shows a Node challenge solve without a solver error and that the download succeeds. If yt-dlp selects a different runtime, remove that runtime from its PATH and repeat the check.

## Workflow

Use the absolute path to the `scripts` folder beside this file for `$S`.

1. For a profile or channel, run `node "$S/scout.mjs" "<profile-or-channel-url>"`. YouTube accepts handle, channel ID, `/c/`, `/user/` and legacy channel links such as `https://www.youtube.com/NetworkChuck`. Show the results, pick relevant posts if the user leaves the choice to you, and explain your picks. Treat missing dates as unknown.
2. Use `./analyze/<YYYY-MM-DD>-<short-slug>/` for a new run unless the user names a folder. Run `node "$S/fetch.mjs" "<folder>" "<video-url>"` with each additional URL quoted separately. A successful fetch writes `video.json`, `hook.jpg` and `sheet.jpg` under the video ID. Add `--keep` to retain the video file. Report each failed link and continue with any successful videos.
   - If timed speech is unavailable, describe the opening from the frames. For local transcription with an installed transcriber, pass `--transcribe "<adapter>"`. The adapter is a Node script that receives the media path and output JSON path and writes ordered timestamped words, for example `{"words":[{"w":"hello","start":0,"end":0.4}]}`.
3. Read each `video.json` and inspect both images. Use frame timestamps for visual observations and distinguish on-screen text from speech. Write `<folder>/analysis.json` with an entry for each successful video. For a batch, use optional `batch.patterns` entries with `title`, `detail`, cited video IDs in `videos` and an optional `test`. Use `batch.for_you` for takeaways.
4. Run `node "$S/render.mjs" "<folder>"`. Fix validation errors in `analysis.json` and rerun if needed. Use `--force` to replace existing exports. If a forced render fails, the renderer reports the error and preserves the previous exports. Return the absolute path to `report.html` after the renderer writes it, `metrics.csv` and `cheatsheet.html`.

## Analysis example

```json
{
  "videos": {
    "<video-id>": {
      "topic": "Desk setup",
      "format": "Demo",
      "idea": "Show the finished desk first",
      "layout": "Hands and desk fill the frame",
      "hook": { "visual": "Hands slide a laptop onto the desk" },
      "structure": [{ "t": "0:00-0:01", "beat": "The laptop comes into view" }]
    }
  }
}
```

- With timed speech, put a contiguous opening excerpt in `hook.spoken`. Use at least three whole words when available from speech lines starting in the first ten seconds, or from the first three speech lines if speech starts later. Without timed speech, describe the opening in `hook.visual` or `hook.text_on_screen`.
- Use ordered, non-overlapping `m:ss-m:ss` ranges within playback, rounding the end of the clip up to a whole second if needed.
- The renderer checks recognized numbers in the written analysis against values anywhere in the run, allowing supported rounding and number words. It rejects and names unmatched numbers. The surrounding statement still needs to be checked against the sources.
