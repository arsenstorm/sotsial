/**
 * Normalises a single media item or an array of media items to an array.
 */
export function toMediaArray<T>(media?: T | T[]): T[] {
  if (Array.isArray(media)) {
    return media;
  }
  return media ? [media] : [];
}

/**
 * A sequential reader over a media item's bytes with its total size and
 * content type known upfront. Used by providers that require byte uploads
 * (Twitter, LinkedIn) instead of URL pulls, so large files stream through
 * in chunks rather than being buffered whole.
 */
export interface MediaStream {
  contentType: string;
  /**
   * Reads the next `byteCount` bytes. Returns fewer bytes only at the end
   * of the media, and an empty array once it is exhausted.
   */
  read(byteCount: number): Promise<Uint8Array<ArrayBuffer>>;
  size: number;
}

function bufferedMediaStream(
  bytes: Uint8Array<ArrayBuffer>,
  contentType: string
): MediaStream {
  let offset = 0;

  return {
    contentType,
    size: bytes.byteLength,
    read(byteCount: number): Promise<Uint8Array<ArrayBuffer>> {
      const chunk = bytes.subarray(offset, offset + byteCount);
      offset += chunk.byteLength;
      return Promise.resolve(chunk);
    },
  };
}

export function readableMediaStream(
  body: ReadableStream<Uint8Array<ArrayBuffer>>,
  size: number,
  contentType: string
): MediaStream {
  const reader = body.getReader();
  let leftover = new Uint8Array(0);
  let done = false;

  return {
    contentType,
    size,
    async read(byteCount: number): Promise<Uint8Array<ArrayBuffer>> {
      const parts: Uint8Array<ArrayBuffer>[] = [];
      let total = 0;

      while (total < byteCount) {
        if (leftover.byteLength === 0) {
          if (done) {
            break;
          }

          const result = await reader.read();

          if (result.done) {
            done = true;
            break;
          }

          leftover = result.value;
          continue;
        }

        const take = Math.min(byteCount - total, leftover.byteLength);
        parts.push(leftover.subarray(0, take));
        leftover = leftover.subarray(take);
        total += take;
      }

      const out = new Uint8Array(total);
      let position = 0;

      for (const part of parts) {
        out.set(part, position);
        position += part.byteLength;
      }

      return out;
    },
  };
}

/**
 * Opens a media item for sequential reading, either from an in-memory File
 * or by downloading the hosted URL. URL downloads stream chunk by chunk
 * when the host reports a Content-Length; otherwise the file is buffered
 * whole as a fallback.
 */
export async function openMediaStream(media: {
  file?: File;
  url?: string;
}): Promise<MediaStream> {
  if (media.file) {
    const file = media.file;
    const contentType = file.type || "application/octet-stream";
    let offset = 0;

    return {
      contentType,
      size: file.size,
      async read(byteCount: number): Promise<Uint8Array<ArrayBuffer>> {
        const chunk = new Uint8Array(
          await file.slice(offset, offset + byteCount).arrayBuffer()
        );
        offset += chunk.byteLength;
        return chunk;
      },
    };
  }

  if (!media.url) {
    throw new Error("Media item has neither a file nor a URL");
  }

  const response = await fetch(media.url);

  if (!response.ok) {
    throw new Error(`Failed to fetch media from URL: ${response.statusText}`);
  }

  const contentType =
    response.headers.get("content-type") ?? "application/octet-stream";
  const contentLength = Number(response.headers.get("content-length"));

  if (Number.isFinite(contentLength) && contentLength > 0 && response.body) {
    return readableMediaStream(response.body, contentLength, contentType);
  }

  // No Content-Length (or no streamable body) - buffer the whole file.
  // Fine for images; large videos need a host that reports its size.
  return bufferedMediaStream(
    new Uint8Array(await response.arrayBuffer()),
    contentType
  );
}
