const TOKEN_BYTES = 32;

/**
 * Generates a cryptographically random token.
 *
 * @returns The token as a hex string
 */
export function generate(): string {
  return Buffer.from(
    crypto.getRandomValues(new Uint8Array(TOKEN_BYTES))
  ).toString("hex");
}
