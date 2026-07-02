import { describe, expect, it } from "bun:test";
import { LinkedIn } from "@/providers/linkedin";

const linkedin = new LinkedIn({
  config: { clientId: "id", clientSecret: "secret" },
  accounts: { id: "acc-1", access_token: "token" },
});

describe("LinkedIn.publish input validation", () => {
  it("rejects empty text", async () => {
    const { data, error } = await linkedin.publish({
      post: { text: "  " },
    });

    expect(data).toBeNull();
    expect(error?.message).toContain("require text");
  });

  it("rejects an article combined with media", async () => {
    const { error } = await linkedin.publish({
      post: {
        text: "hello",
        media: [{ type: "image", url: "https://example.com/a.jpg" }],
        options: { article: { source: "https://example.com" } },
      },
    });

    expect(error?.message).toContain("article link and media");
  });

  it("rejects mixing a video with other media", async () => {
    const { error } = await linkedin.publish({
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

  it("rejects media with neither url nor file", async () => {
    const { error } = await linkedin.publish({
      post: {
        text: "hello",
        media: [{ type: "image" } as { type: "image"; url: string }],
      },
    });

    expect(error?.message).toContain("url or a file");
  });
});
