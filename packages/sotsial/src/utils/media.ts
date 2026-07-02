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
 * Loads a media item's bytes, either from an in-memory File or by
 * downloading the hosted URL. Used by providers that require byte uploads
 * (Twitter, LinkedIn) instead of URL pulls.
 */
export async function fetchMediaBytes(media: {
  file?: File;
  url?: string;
}): Promise<{ bytes: ArrayBuffer; contentType: string }> {
  if (media.file) {
    return {
      bytes: await media.file.arrayBuffer(),
      contentType: media.file.type || "application/octet-stream",
    };
  }

  if (!media.url) {
    throw new Error("Media item has neither a file nor a URL");
  }

  const response = await fetch(media.url);

  if (!response.ok) {
    throw new Error(`Failed to fetch media from URL: ${response.statusText}`);
  }

  return {
    bytes: await response.arrayBuffer(),
    contentType:
      response.headers.get("content-type") ?? "application/octet-stream",
  };
}
