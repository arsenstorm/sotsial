import { describe, expect, it } from "bun:test";
import { Facebook } from "@/providers/facebook";

const facebook = new Facebook({
  config: { clientId: "id", clientSecret: "secret" },
  accounts: { id: "page-1", access_token: "token" },
});

describe("Facebook.publish input validation", () => {
  it("rejects a reel without exactly one video", async () => {
    const { data, error } = await facebook.publish({
      post: {
        text: "hello",
        fb_type: "reel",
        media: [{ type: "image", url: "https://example.com/a.jpg" }],
      },
    });

    expect(data).toBeNull();
    expect(error?.message).toContain("exactly one video");
  });

  it("rejects mixing a video with other media in a feed post", async () => {
    const { error } = await facebook.publish({
      post: {
        text: "hello",
        media: [
          { type: "video", url: "https://example.com/a.mp4" },
          { type: "image", url: "https://example.com/b.jpg" },
        ],
      },
    });

    expect(error?.message).toContain("one video");
  });

  it("rejects publish_at outside Facebook's 10-minute/30-day window", async () => {
    const { error } = await facebook.publish({
      post: {
        text: "hello",
        options: { publish_at: new Date(Date.now() + 60 * 1000) },
      },
    });

    expect(error?.message).toContain("10 minutes");
  });
});
