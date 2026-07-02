import { describe, expect, it } from "bun:test";
import { createCipheriv, randomBytes, scryptSync } from "node:crypto";
import { baseGrant } from "@/base/grant";
import { Provider } from "@/base/provider";
import { generateCodeChallenge } from "@/utils/code-challenge";
import { decrypt, encrypt } from "@/utils/encryption";
import { timestamp } from "@/utils/timestamp";

const SECRET = "test-secret";

describe("encryption", () => {
  it("round-trips with GCM format", async () => {
    const encrypted = await encrypt("hello world", { secret: SECRET });
    expect(encrypted).not.toBeNull();
    expect(encrypted?.split(":")).toHaveLength(4);
    expect(await decrypt(encrypted as string, { secret: SECRET })).toBe(
      "hello world"
    );
  });

  it("rejects tampered ciphertext", async () => {
    const encrypted = (await encrypt("hello", { secret: SECRET })) as string;
    const parts = encrypted.split(":");
    const flipped = parts[3].startsWith("0") ? "1" : "0";
    parts[3] = flipped + parts[3].slice(1);
    expect(await decrypt(parts.join(":"), { secret: SECRET })).toBeNull();
  });

  it("still decrypts legacy CBC values", async () => {
    // Simulate a value written by the old CBC implementation
    const iv = randomBytes(16);
    const cipher = createCipheriv(
      "aes-256-cbc",
      scryptSync(SECRET, "salt", 32),
      iv
    );
    const legacy = `${iv.toString("hex")}:${
      cipher.update("legacy token", "utf8", "hex") + cipher.final("hex")
    }`;

    expect(await decrypt(legacy, { secret: SECRET })).toBe("legacy token");
  });
});

describe("baseGrant", () => {
  it("does not leak the PKCE verifier in the URL", async () => {
    const { data } = await baseGrant({
      base: "https://example.com/oauth",
      client_id: "id",
      redirect_uri: "https://app.test/callback",
      scopes: ["a", "b"],
    });

    expect(data?.csrf_token).toBeTruthy();
    const url = new URL(data?.url as string);
    const csrf = data?.csrf_token as string;
    const challenge = await generateCodeChallenge({ code: csrf });

    expect(url.toString()).not.toContain(csrf);
    expect(url.searchParams.get("state")).toBe(challenge);
    expect(url.searchParams.get("code_challenge")).toBe(challenge);
  });
});

describe("Provider.local_validate", () => {
  it("accepts extra granted scopes (subset check)", () => {
    const provider = new Provider({
      config: {
        clientId: "id",
        clientSecret: "secret",
        scopes: ["profile", "email"],
      },
    });

    const { data } = provider.local_validate({
      scopes: ["openid", "profile", "email"],
    });
    expect(data?.valid).toBe(true);

    const { error } = provider.local_validate({ scopes: ["profile"] });
    expect(error).not.toBeNull();
  });
});

describe("timestamp", () => {
  it("throws on non-finite seconds instead of producing an invalid date", () => {
    expect(() => timestamp(Number.NaN)).toThrow();
    expect(() => timestamp(undefined as unknown as number)).toThrow();
    expect(timestamp(60).getTime()).toBeGreaterThan(Date.now());
  });
});
