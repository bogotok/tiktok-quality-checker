# TikTok Video Quality Checker — Public Website

This is the public website conversion of the v2.1.4 browser extension.

## What it does
- Accepts public TikTok video URLs, including `vt.tiktok.com` and `vm.tiktok.com` links.
- Resolves the media using TikWM on the server.
- Inspects MP4 metadata using byte-range requests; it does not download or play the full video.
- Reports resolution, frame rate, video codec, estimated bitrate, file size, duration, audio codec/sample rate, and HDR / Dolby Vision metadata when exposed.
- Keeps the red / blue / green viewer-quality verdicts from v2.1.4.

## Deploy free with Cloudflare Workers

1. Create a free Cloudflare account at https://dash.cloudflare.com/sign-up.
2. Install Node.js on a computer, then extract this ZIP.
3. Open a terminal in this folder and run:

   ```bash
   npm install
   npx wrangler login
   npm run deploy
   ```

4. Follow the Cloudflare login prompt. When deployment finishes, Wrangler prints your public `*.workers.dev` URL. Share that URL; visitors do not need an extension or account.

## Test locally

```bash
npm install
npm run dev
```

Open the local URL Wrangler prints.

## Important notes
- The report describes the rendition returned by TikWM, not a guarantee of the exact adaptive stream served to every TikTok viewer.
- TikWM is a third-party dependency; availability, API behavior, and TikTok compatibility can change.
- This public API has no user authentication. Before promoting it widely, consider adding Cloudflare rate limiting / Turnstile to reduce automated abuse.
- Cloudflare may apply usage limits under its free plan. Check current Cloudflare plan limits before high-volume public use.
