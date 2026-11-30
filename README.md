# moultonpoint/skills

[Analyze](./skills/content/analyze/) makes an HTML report from public TikToks, Instagram Reels and YouTube Shorts your agent can download.

## Install

Give your agent terminal, network and image-reading access. Install Node.js 20+ and FFmpeg with ffprobe. Instagram Reel fetches use native HTTPS. TikTok and YouTube also need yt-dlp. Check that your build accepts the [downloader flags](./skills/content/analyze/SKILL.md#downloader-check).
For YouTube, use Node.js 22+ or Deno 2.3+ with the [yt-dlp EJS solver](https://github.com/yt-dlp/yt-dlp/wiki/EJS). Official yt-dlp binaries bundle EJS. Analyze allows yt-dlp to get EJS from GitHub.

### Claude Code

Run inside Claude Code.

```text
/plugin marketplace add moultonpoint/skills
/plugin install moultonpoint-skills@moultonpoint
```

The plugin shortcut is `/moultonpoint-skills:analyze`.

### Codex

Run in your terminal.

```sh
codex plugin marketplace add moultonpoint/skills
codex plugin add moultonpoint-skills@moultonpoint
```

The installed plugin skill is `moultonpoint-skills:analyze`.

### Manual install

From a local copy of this repo, copy the whole `skills/content/analyze` folder into `~/.claude/skills/` for Claude Code or `~/.agents/skills/` for Codex.

## First run

Start your agent in the folder where you want the report. Replace the placeholder with a public video link.

> Use Analyze on `<public video link>`. Show me how it opens.

The skill needs no separate account or API key. Your agent may require its own account.

[MIT license for the code](./LICENSE) · [SIL OFL 1.1 notice for the bundled font](./skills/content/analyze/assets/SpaceGrotesk-OFL.txt)
