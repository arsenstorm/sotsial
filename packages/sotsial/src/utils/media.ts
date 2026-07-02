/**
 * Normalises a single media item or an array of media items to an array.
 */
export function toMediaArray<T>(media?: T | T[]): T[] {
  if (Array.isArray(media)) {
    return media;
  }
  return media ? [media] : [];
}
