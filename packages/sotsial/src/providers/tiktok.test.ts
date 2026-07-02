import { describe, expect, it } from "bun:test";
import { TikTok } from "@/providers/tiktok";

const tiktok = new TikTok({
  config: { clientId: "id", clientSecret: "secret" },
  accounts: { id: "acc-1", access_token: "token" },
});

describe("TikTok.publish input validation", () => {
  it("rejects tk_type that does not match the media type", async () => {
    const { data, error } = await tiktok.publish({
      post: {
        text: "hello",
        tk_type: "video",
        privacy: "public",
        media: [{ type: "image", url: "https://example.com/a.jpg" }],
        options: { promotion: { self_promotion: false } },
      },
    });

    expect(data).toBeNull();
    expect(error?.message).toContain('tk_type is "video"');
  });

  it("rejects mixed image and video media", async () => {
    const { error } = await tiktok.publish({
      post: {
        text: "hello",
        tk_type: "image",
        privacy: "public",
        media: [
          { type: "image", url: "https://example.com/a.jpg" },
          { type: "video", url: "https://example.com/b.mp4" },
        ],
        options: { promotion: { self_promotion: false } },
      },
    });

    expect(error?.message).toContain("not a mix");
  });
});
