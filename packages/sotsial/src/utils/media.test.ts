import { describe, expect, it } from "bun:test";
import { openMediaStream, readableMediaStream } from "@/utils/media";

describe("openMediaStream (file source)", () => {
  it("reads sequential chunks and ends with an empty read", async () => {
    const file = new File(
      [new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])],
      "a.png",
      { type: "image/png" }
    );

    const stream = await openMediaStream({ file });

    expect(stream.size).toBe(10);
    expect(Array.from(await stream.read(4))).toEqual([0, 1, 2, 3]);
    expect(Array.from(await stream.read(4))).toEqual([4, 5, 6, 7]);
    expect(Array.from(await stream.read(4))).toEqual([8, 9]);
    expect((await stream.read(4)).byteLength).toBe(0);
  });
});

describe("readableMediaStream", () => {
  it("reassembles exact-size reads across mismatched chunk boundaries", async () => {
    const pieces = [
      new Uint8Array([0, 1, 2]),
      new Uint8Array([3, 4, 5, 6, 7]),
      new Uint8Array([8, 9]),
    ];

    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const piece of pieces) {
          controller.enqueue(piece);
        }
        controller.close();
      },
    });

    const stream = readableMediaStream(body, 10, "video/mp4");

    expect(Array.from(await stream.read(4))).toEqual([0, 1, 2, 3]);
    expect(Array.from(await stream.read(4))).toEqual([4, 5, 6, 7]);
    expect(Array.from(await stream.read(10))).toEqual([8, 9]);
    expect((await stream.read(4)).byteLength).toBe(0);
  });
});
