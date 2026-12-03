# TikTok Video Quality Checker

A Cloudflare Worker and static website that inspects the MP4 rendition exposed by TikTok's public playback metadata.

## What it reports

- Video resolution and dimensions
- Average frame rate from MP4 sample timing
- Video and audio codec
- Audio sample rate
- Estimated bitrate, calculated from total file size and duration
- File size and duration
- HDR / Dolby Vision markers when present in the MP4 metadata

The checker resolves a TikTok link, requests small HTTP byte ranges from the media host, and parses the MP4 metadata. It does not play or intentionally download the full video.

## Important limitations

TikTok can limit anonymous page and playback metadata access, and its page structure or CDN behavior can change. A public post may therefore be impossible to inspect from an unauthenticated Worker. A failed resolver request is not proof that the post is private or age-restricted.

The report describes the rendition discovered from public playback metadata. TikTok can serve different adaptive renditions depending on device, connection, region, and account. The bitrate is an estimate based on total file size and duration; it includes audio and container overhead and is not an exact video-track bitrate.

## Local development

Requirements: Node.js 20 or newer.

```sh
npm install
npm run check
npm run dev
```

## Deploy

Configure the GitHub repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. A push to `main` that changes this project or its deployment workflow runs the deployment workflow.

Manual deployment:

```sh
npm install
npm run check
npm run deploy
```

The Worker serves the website and the `/api/health` and `/api/check` endpoints.
