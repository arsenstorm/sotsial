import { createWorkersLogger, initWorkersLogger } from "evlog/workers";
import { Hono } from "hono";

initWorkersLogger({
  env: { service: "sotsial-proxy" },
});

const MAX_URL_LENGTH = 2048;
const CACHE_TTL_SECONDS = 3600;
// Bump when the shape of cached responses changes (header set, canonicalization
// rules, etc.) to force existing entries to be treated as misses. Deliberately
// independent from PAYLOAD_VERSION: one guards token validity, the other guards
// response shape. Don't merge them into a single constant.
const CACHE_NAMESPACE = "v1";

const FORWARDED_RESPONSE_HEADERS = new Set([
  "content-type",
  "content-length",
  "content-encoding",
  "content-disposition",
  "accept-ranges",
  "content-range",
  "last-modified",
  "etag",
]);

const PRIVATE_HOSTNAMES = new Set([
  "localhost",
  "ip6-localhost",
  "ip6-loopback",
  "metadata.google.internal",
]);

// Signing payload format is `v1:${expiresAt}:${canonicalUrl}`, with an empty
// `expiresAt` when no expiry is supplied (i.e. `v1::${canonicalUrl}`). The
// version prefix lets us change the payload shape later without silently
// accepting old tokens. Deliberately independent from CACHE_NAMESPACE.
const PAYLOAD_VERSION = "v1";

const encoder = new TextEncoder();

const IPV6_HEX_GROUP = /^[0-9a-f]{1,4}$/;
const TRAILING_DOTS = /\.+$/;

const hexToBytes = (hex: string): Uint8Array | null => {
  if (hex.length === 0 || hex.length % 2 !== 0) {
    return null;
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    const byte = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    if (Number.isNaN(byte)) {
      return null;
    }
    out[i] = byte;
  }
  return out;
};

const importHmacKey = (secret: string) =>
  crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"]
  );

const isPrivateIPv4 = (host: string): boolean => {
  // Load-bearing: the 4-part check rejects shorthand IPv4 forms like
  // `https://2130706433/` (decimal 127.0.0.1) and `https://0x7f000001/` before
  // they reach the per-octet private-range checks. Don't "simplify" this.
  const parts = host.split(".");
  if (parts.length !== 4) {
    return false;
  }
  const octets = parts.map((p) => Number.parseInt(p, 10));
  if (octets.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = octets as [number, number, number, number];
  if (a === 10 || a === 127) {
    return true;
  }
  if (a === 172 && b >= 16 && b <= 31) {
    return true;
  }
  if (a === 192 && b === 168) {
    return true;
  }
  if (a === 169 && b === 254) {
    return true;
  }
  // CGNAT 100.64.0.0/10 — used for cloud-internal services.
  if (a === 100 && b >= 64 && b <= 127) {
    return true;
  }
  if (a === 0) {
    return true;
  }
  return false;
};

// Expand a canonical IPv6 address (hex groups, optional `::`) into its eight
// 16-bit groups. The URL parser has already canonicalized the address — no
// embedded dotted-quads, lowercase hex — so that's the only shape handled.
const expandIPv6 = (addr: string): number[] | null => {
  const halves = addr.split("::");
  if (halves.length > 2) {
    return null;
  }
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - tail.length;
  if (missing < 0 || (halves.length === 1 && missing !== 0)) {
    return null;
  }
  const parts = [...head, ...new Array(missing).fill("0"), ...tail];
  const groups: number[] = [];
  for (const part of parts) {
    if (!IPV6_HEX_GROUP.test(part)) {
      return null;
    }
    groups.push(Number.parseInt(part, 16));
  }
  return groups;
};

// `addr` is the hostname with the surrounding brackets already removed.
const isPrivateIPv6 = (addr: string): boolean => {
  const groups = expandIPv6(addr.toLowerCase());
  if (!groups) {
    // Bracketed hostname that isn't parseable IPv6 — fail closed.
    return true;
  }
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const leadingZeros = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0;
  // Unspecified :: and loopback ::1.
  if (leadingZeros && g5 === 0 && g6 === 0 && (g7 === 0 || g7 === 1)) {
    return true;
  }
  // Unique local fc00::/7 and link-local fe80::/10.
  if (g0 >= 0xfc_00 && g0 <= 0xfd_ff) {
    return true;
  }
  if (g0 >= 0xfe_80 && g0 <= 0xfe_bf) {
    return true;
  }
  // IPv4-mapped (::ffff:a.b.c.d), IPv4-compatible (::a.b.c.d), and NAT64
  // (64:ff9b::a.b.c.d) all embed an IPv4 tail in the last two groups. If that
  // tail points into a private range, treat the whole address as private.
  const embedsIPv4 =
    (leadingZeros && (g5 === 0xff_ff || g5 === 0)) ||
    (g0 === 0x64 &&
      g1 === 0xff_9b &&
      g2 === 0 &&
      g3 === 0 &&
      g4 === 0 &&
      g5 === 0);
  if (embedsIPv4) {
    // biome-ignore lint/suspicious/noBitwiseOperators: splitting 16-bit groups into IPv4 octets
    const ipv4 = `${g6 >> 8}.${g6 & 0xff}.${g7 >> 8}.${g7 & 0xff}`;
    return isPrivateIPv4(ipv4);
  }
  return false;
};

export const parseSafeTargetUrl = (raw: string): URL | null => {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:") {
    return null;
  }

  // URL userinfo would get forwarded to the origin as Basic auth credentials
  // by `fetch`. Not our job to pass those along.
  if (parsed.username !== "" || parsed.password !== "") {
    return null;
  }

  // Strip trailing dots: `https://localhost./` resolves like `localhost` but
  // would slip past every hostname check below.
  const host = parsed.hostname.toLowerCase().replace(TRAILING_DOTS, "");
  if (host.length === 0 || PRIVATE_HOSTNAMES.has(host)) {
    return null;
  }
  if (host.endsWith(".localhost") || host.endsWith(".internal")) {
    return null;
  }
  // Literal IPv6 hostnames keep their brackets in URL.hostname.
  if (host.startsWith("[") && host.endsWith("]")) {
    if (isPrivateIPv6(host.slice(1, -1))) {
      return null;
    }
  } else if (isPrivateIPv4(host)) {
    return null;
  }

  return parsed;
};

const toError = (value: unknown): Error =>
  value instanceof Error ? value : new Error(String(value));

const MAXAGE_ZERO = /(?:^|[,\s])s?-?maxage\s*=\s*0(?:\s|,|$)/;

const isUncacheable = (upstream: Headers): boolean => {
  const cc = upstream.get("cache-control")?.toLowerCase() ?? "";
  if (
    cc.includes("no-store") ||
    cc.includes("private") ||
    cc.includes("no-cache")
  ) {
    return true;
  }
  return MAXAGE_ZERO.test(cc);
};

const buildResponseHeaders = (
  upstream: Headers,
  { cacheable }: { cacheable: boolean }
): Headers => {
  const headers = new Headers();
  for (const [key, value] of upstream) {
    if (FORWARDED_RESPONSE_HEADERS.has(key.toLowerCase())) {
      headers.set(key, value);
    }
  }
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set(
    "Cache-Control",
    cacheable ? `public, max-age=${CACHE_TTL_SECONDS}` : "no-store"
  );
  headers.set("X-Content-Type-Options", "nosniff");
  // Signed URLs can point at arbitrary user-supplied content; sandbox stops
  // scripts running under the proxy's sotsial.com subdomain when navigated
  // to directly. Doesn't affect <img>/<video> embedding or API fetchers.
  headers.set("Content-Security-Policy", "sandbox");
  return headers;
};

type VerifyResult =
  | { ok: true; canonicalUrl: string }
  | { ok: false; status: 400 | 401; message: string };

type ExpiresResult = { ok: true; value: number | null } | { ok: false };

const parseExpires = (raw: string | undefined): ExpiresResult => {
  if (raw === undefined) {
    return { ok: true, value: null };
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return { ok: false };
  }
  return { ok: true, value: parsed };
};

const verifySignedRequest = async (
  query: {
    url: string | undefined;
    token: string | undefined;
    expires: string | undefined;
  },
  secret: string
): Promise<VerifyResult> => {
  if (!query.url) {
    return { ok: false, status: 400, message: "Missing URL parameter" };
  }
  if (query.url.length > MAX_URL_LENGTH) {
    return { ok: false, status: 400, message: "URL too long" };
  }
  if (!query.token) {
    return { ok: false, status: 400, message: "Missing token parameter" };
  }

  const parsed = parseSafeTargetUrl(query.url);
  if (!parsed) {
    return { ok: false, status: 400, message: "Invalid target URL" };
  }

  const expires = parseExpires(query.expires);
  if (!expires.ok) {
    return { ok: false, status: 400, message: "Invalid expires parameter" };
  }
  const expiresAt = expires.value;
  if (expiresAt !== null && Date.now() >= expiresAt * 1000) {
    return { ok: false, status: 401, message: "Signed URL expired" };
  }

  const signature = hexToBytes(query.token);
  if (!signature) {
    return { ok: false, status: 401, message: "Invalid token" };
  }

  const canonicalUrl = parsed.toString();
  const payload = `${PAYLOAD_VERSION}:${expiresAt ?? ""}:${canonicalUrl}`;
  const key = await importHmacKey(secret);
  const verified = await crypto.subtle.verify(
    "HMAC",
    key,
    signature,
    encoder.encode(payload)
  );
  if (!verified) {
    return { ok: false, status: 401, message: "Invalid token" };
  }

  return { ok: true, canonicalUrl };
};

// Loud failure mode by design: if the secret is missing, we want a log entry —
// but not on every request. Guard on a module-level flag.
let hasLoggedMissingSecret = false;

const app = new Hono<{ Bindings: CloudflareBindings }>();

app.options("/", () => {
  const headers = new Headers({
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Max-Age": "86400",
  });
  return new Response(null, { status: 204, headers });
});

app.get("/", async (c) => {
  const log = createWorkersLogger(c.req.raw);
  const secret = c.env.INTERNAL_PROXY_SECRET;
  if (!secret) {
    if (!hasLoggedMissingSecret) {
      hasLoggedMissingSecret = true;
      log.error(new Error("INTERNAL_PROXY_SECRET is not set"));
    }
    return c.text("Internal server error", 500);
  }

  let result: VerifyResult;
  try {
    result = await verifySignedRequest(
      {
        url: c.req.query("url"),
        token: c.req.query("token"),
        expires: c.req.query("expires"),
      },
      secret
    );
  } catch (error) {
    log.error(toError(error));
    return c.text("We couldn’t validate your token", 401);
  }

  if (!result.ok) {
    return c.text(result.message, result.status);
  }

  const { canonicalUrl } = result;
  const cache = caches.default;
  const cacheKey = new Request(
    `https://proxy-cache.invalid/${CACHE_NAMESPACE}/${encodeURIComponent(canonicalUrl)}`,
    { method: "GET" }
  );

  const cached = await cache.match(cacheKey);
  if (cached) {
    return cached;
  }

  let upstream: Response;
  try {
    upstream = await fetch(canonicalUrl, { redirect: "manual" });
  } catch (error) {
    log.error(toError(error));
    return c.text("Error fetching URL", 502);
  }

  if (upstream.status >= 300 && upstream.status < 400) {
    // Don't follow or forward redirects — the signed URL ties the token to a
    // specific target, and we don't want to become an open redirect.
    return c.text("Upstream redirected", 502);
  }

  if (upstream.status >= 400) {
    return c.text(`Upstream returned ${upstream.status}`, 502);
  }

  const cacheable = !isUncacheable(upstream.headers);
  const headers = buildResponseHeaders(upstream.headers, { cacheable });
  const response = new Response(upstream.body, {
    status: upstream.status,
    headers,
  });

  if (cacheable) {
    c.executionCtx.waitUntil(
      cache.put(cacheKey, response.clone()).catch((error) => {
        log.error(toError(error));
      })
    );
  }

  return response;
});

export default app;
