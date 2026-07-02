# Sotsial

[![npm](https://img.shields.io/npm/v/sotsial)](https://www.npmjs.com/package/sotsial)
[![Socket](https://socket.dev/api/badge/npm/package/sotsial)](https://socket.dev/npm/package/sotsial)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/arsenstorm/sotsial/badge)](https://scorecard.dev/viewer/?uri=github.com/arsenstorm/sotsial)

Social media cross-posting for developers.

Sotsial is a TypeScript library (and platform) for connecting to social media
platforms and publishing to all of them through one API — OAuth grant,
token exchange, refresh, validation, and publishing included.

If you're looking for a managed solution, check out
[sotsial.com](https://sotsial.com).

## Supported platforms

| Platform    | OAuth | Publish | Highlights                                              |
| ----------- | :---: | :-----: | ------------------------------------------------------- |
| Facebook    |  ✅   |   ✅    | Pages, videos, Reels, scheduled posts                    |
| Instagram   |  ✅   |   ✅    | Images, videos, carousels                                |
| Threads     |  ✅   |   ✅    | Carousels, reply control, topic tags, quotes             |
| TikTok      |  ✅   |   ✅    | Videos, photo posts, creator settings                    |
| Twitter (X) |  ✅   |   ✅    | Media uploads, polls, quotes, replies                    |
| LinkedIn    |  ✅   |   ✅    | Images, multi-image, videos, articles                    |
| YouTube     |  ✅   |   ✅    | Video uploads, scheduling, notify subscribers            |

## Quick start

```bash
bun add sotsial # or npm/pnpm/yarn
```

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
    account: { id: "...", access_token: "..." },
  },
  // ...more providers
});

// Publish to every configured provider at once
const result = await sotsial.publish({
  post: {
    text: "Hello, world!",
    media: [{ type: "image", url: "https://example.com/image.jpg" }],
  },
});
```

See the [package README](./packages/sotsial/README.md) for the full API:
granting access, exchanging codes, refreshing tokens, and provider-specific
publishing options.

## Repository layout

- [`packages/sotsial`](./packages/sotsial) — the published npm package (MIT)
- `packages/*` — shared libraries (MIT)
- `apps/*` — the Sotsial platform: API, web, proxy (AGPL-3.0)

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md). Please report security issues
privately per [SECURITY.md](./SECURITY.md), never in public issues.

## License

This project uses a dual-license approach:

- All packages in the `packages/` directory are licensed under the MIT
  License — see [packages/LICENSE](packages/LICENSE).
- All apps in the `apps/` directory are licensed under the GNU Affero General
  Public License v3.0 unless otherwise specified — see
  [apps/LICENSE](apps/LICENSE).

This means you can freely use and modify packages under the MIT license, while
all apps remain under the AGPL-3.0 license.

<sub>Copyright © 2025-2026 Arsen Shkrumelyak. All rights reserved.</sub>
