import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSafeTargetUrl } from "./index";

test("parseSafeTargetUrl rejects unsafe targets", () => {
  const rejected = [
    "not a url",
    "http://example.com/a", // non-https
    "https://user:pass@example.com/a", // userinfo
    "https://localhost/a",
    "https://localhost./a", // trailing-dot bypass
    "https://sub.localhost/a",
    "https://metadata.google.internal/a",
    "https://metadata.google.internal./a",
    "https://foo.internal/a",
    "https://127.0.0.1/a",
    "https://2130706433/a", // decimal 127.0.0.1
    "https://0x7f000001/a", // hex 127.0.0.1
    "https://10.1.2.3/a",
    "https://172.16.0.1/a",
    "https://192.168.1.1/a",
    "https://169.254.169.254/a", // cloud metadata
    "https://100.64.0.1/a", // CGNAT
    "https://0.0.0.0/a",
    "https://[::1]/a",
    "https://[fd00::1]/a",
    "https://[fe80::1]/a",
    "https://[::ffff:127.0.0.1]/a",
    "https://[64:ff9b::10.0.0.1]/a", // NAT64 to private
  ];
  for (const url of rejected) {
    assert.equal(parseSafeTargetUrl(url), null, `should reject ${url}`);
  }

  const allowed = [
    "https://example.com/image.png",
    "https://cdn.example.com/v/1?sig=abc",
    "https://93.184.216.34/a", // public IPv4
    "https://[2606:4700::6810:84e5]/a", // public IPv6
    "https://100.128.0.1/a", // just past CGNAT range
  ];
  for (const url of allowed) {
    assert.ok(parseSafeTargetUrl(url) instanceof URL, `should allow ${url}`);
  }
});
