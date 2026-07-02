import { describe, expect, it } from "bun:test";
import { Threads } from "@/providers/threads";

const threads = new Threads({
  config: { clientId: "id", clientSecret: "secret" },
  accounts: { id: "acc-1", access_token: "token" },
});

describe("Threads.publish input validation", () => {
  it("rejects a link attachment combined with media", async () => {
    const { data, error } = await threads.publish({
      post: {
        text: "hello",
        media: [{ type: "image", url: "https://example.com/a.jpg" }],
        options: { link_attachment: "https://example.com" },
      },
    });

    expect(data).toBeNull();
    expect(error?.message).toContain("text-only posts");
  });

  it("rejects more than 20 carousel items", async () => {
    const media = Array.from({ length: 21 }, (_, index) => ({
      type: "image" as const,
      url: `https://example.com/${index}.jpg`,
    }));

    const { error } = await threads.publish({
      post: { text: "hello", media },
    });

    expect(error?.message).toContain("up to 20 media items");
  });
});
