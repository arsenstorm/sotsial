# `sotsial`

[![npm](https://img.shields.io/npm/v/sotsial)](https://www.npmjs.com/package/sotsial)
[![Socket](https://socket.dev/api/badge/npm/package/sotsial)](https://socket.dev/npm/package/sotsial)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/arsenstorm/sotsial/badge)](https://scorecard.dev/viewer/?uri=github.com/arsenstorm/sotsial)

Social media cross-posting for developers — one API for OAuth and publishing
across Facebook, Instagram, Threads, TikTok, Twitter (X), LinkedIn, and
YouTube.

This package powers [Sotsial](https://sotsial.com). If you're looking for a
managed solution, start there.

## Install

```bash
bun add sotsial # or npm/pnpm/yarn
```

## Setup

```ts
import Sotsial from "sotsial";

const sotsial = new Sotsial({
  threads: {
    config: {
      clientId: process.env.THREADS_CLIENT_ID,
      clientSecret: process.env.THREADS_CLIENT_SECRET,
      redirectUri: "https://example.com/callback",
      scopes: ["threads_basic", "threads_content_publish"],
    },
    account: {
      id: "1234567890",
      access_token: "...",
    },
  },
  // Add more providers here: facebook, instagram, tiktok, twitter,
  // linkedin, youtube, threads
});
```

Every method returns `{ data, error }` — check `error` instead of wrapping
calls in try/catch.

## Granting access

Before you can publish, your user must grant access to your app:

```ts
const { data, error } = await sotsial.threads.grant();
// or: await sotsial.grant("threads");

// data.url — redirect your user here
// data.csrf_token — persist this to verify the callback
```

## Exchanging the code

After the user approves, exchange the callback code for an access token:

```ts
const { data, error } = await sotsial.threads.exchange({
  code,
  csrf_token,
});
// or: await sotsial.exchange("threads", { code, csrf_token });
```

## Refreshing and validating tokens

```ts
const refreshed = await sotsial.threads.refresh();
// Twitter and TikTok rotate refresh tokens — persist
// refreshed.data.refresh_token when it is returned.

const validity = await sotsial.threads.validate();
```

## Publishing

Publish to a single provider:

```ts
const post = await sotsial.threads.publish({
  post: {
    text: "Hello, world!",
    media: [{ type: "image", url: "https://example.com/image.jpg" }],
  },
});
```

Or cross-post the same content to every configured provider at once:

```ts
const post = await sotsial.publish({
  post: {
    text: "Hello, world!",
    media: [{ type: "image", url: "https://example.com/image.jpg" }],
  },
});
```

Media items accept a hosted `url` or an in-memory `File`. Platforms that
require byte uploads (Twitter, LinkedIn) are streamed in chunks, so large
videos work in serverless environments without buffering the whole file.

### Provider-specific options

Each provider accepts typed `options` for its platform features:

```ts
// Twitter (X): polls, replies, quotes
await sotsial.twitter.publish({
  post: {
    text: "Which one?",
    options: {
      poll: { options: ["This", "That"], duration_minutes: 60 },
      reply_settings: "following",
    },
  },
});

// YouTube: scheduling and subscriber notifications
await sotsial.youtube.publish({
  post: {
    text: "My video",
    media: [{ type: "video", url: "https://example.com/video.mp4" }],
    options: {
      publish_at: new Date("2026-08-01T12:00:00Z"),
      notify_subscribers: false,
    },
  },
});

// Threads: reply control, topic tags, quotes
await sotsial.threads.publish({
  post: {
    text: "Hello!",
    options: { reply_control: "mentioned_only", topic_tag: "sotsial" },
  },
});
```

LinkedIn supports articles, multi-image posts, and videos; Facebook supports
Reels and scheduled posts; TikTok exposes creator settings (privacy, duet,
stitch, comments). See the exported types for the full per-provider surface.

## License

MIT — see [LICENSE](./LICENSE).
