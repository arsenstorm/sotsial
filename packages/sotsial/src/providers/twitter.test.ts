import { describe, expect, it } from "bun:test";
import { Twitter } from "@/providers/twitter";

const twitter = new Twitter({
  config: { clientId: "id", clientSecret: "secret" },
  accounts: { id: "acc-1", access_token: "token" },
});

describe("Twitter.publish input validation", () => {
  it("rejects an empty post", async () => {
    const { data, error } = await twitter.publish({
      post: { text: "" },
    });

    expect(data).toBeNull();
    expect(error?.message).toContain("text, media, or a poll");
  });

  it("rejects more than 4 images", async () => {
    const media = Array.from({ length: 5 }, (_, index) => ({
      type: "image" as const,
      url: `https://example.com/${index}.jpg`,
    }));

    const { error } = await twitter.publish({
      post: { text: "hello", media },
    });

    expect(error?.message).toContain("at most 4 images");
  });

  it("rejects mixing a video with other media", async () => {
    const { error } = await twitter.publish({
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

  it("rejects a poll combined with media", async () => {
    const { error } = await twitter.publish({
      post: {
        text: "hello",
        media: [{ type: "image", url: "https://example.com/a.jpg" }],
        options: {
          poll: { options: ["a", "b"], duration_minutes: 60 },
        },
      },
    });

    expect(error?.message).toContain("both a poll and media");
  });

  it("rejects polls with bad option counts or durations", async () => {
    const onePollOption = await twitter.publish({
      post: {
        text: "hello",
        options: { poll: { options: ["a"], duration_minutes: 60 } },
      },
    });

    expect(onePollOption.error?.message).toContain("2-4 options");

    const badDuration = await twitter.publish({
      post: {
        text: "hello",
        options: { poll: { options: ["a", "b"], duration_minutes: 1 } },
      },
    });

    expect(badDuration.error?.message).toContain("5-10080 minutes");
  });
});
