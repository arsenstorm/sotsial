import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scryptSync,
} from "node:crypto";

const KEY_LENGTH = 32;
const SALT_LENGTH = 16;
const IV_LENGTH = 12;
const LEGACY_PART_COUNT = 2;
const LEGACY_IV_LENGTH = 16;

/**
 * Encrypt a string
 *
 * Uses AES-256-GCM (authenticated) with a random per-value salt and IV.
 * Output format: `salt:iv:tag:ciphertext` (hex).
 *
 * @param text - The text to encrypt
 * @param secret - The secret key to use for encryption
 *
 * @returns The encrypted text
 */
export function encrypt(
  text?: string | null,
  { secret = process.env.ENCRYPTION_KEY }: { secret?: string } = {}
): Promise<string | null> {
  if (!text) {
    return Promise.resolve(null);
  }
  if (!secret) {
    return Promise.reject(new Error("Encryption key is required"));
  }

  const salt = randomBytes(SALT_LENGTH);
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(
    "aes-256-gcm",
    scryptSync(secret, salt, KEY_LENGTH),
    iv
  );

  const encrypted = Buffer.concat([
    cipher.update(text, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();

  return Promise.resolve(
    [salt, iv, tag, encrypted].map((part) => part.toString("hex")).join(":")
  );
}

/**
 * Decrypts a legacy AES-256-CBC value (`iv:ciphertext`, static "salt").
 * Kept so values encrypted before the GCM migration still decrypt.
 */
function decryptLegacy(
  ivHex: string,
  encryptedText: string,
  secret: string
): string | null {
  const iv = Buffer.from(ivHex, "hex");
  if (iv.length !== LEGACY_IV_LENGTH) {
    return null;
  }

  const decipher = createDecipheriv(
    "aes-256-cbc",
    scryptSync(secret, "salt", KEY_LENGTH),
    iv
  );

  return decipher.update(encryptedText, "hex", "utf8") + decipher.final("utf8");
}

/**
 * Decrypt a string
 *
 * Supports both the current `salt:iv:tag:ciphertext` (AES-256-GCM) format
 * and the legacy `iv:ciphertext` (AES-256-CBC) format.
 *
 * @param text - The text to decrypt
 * @param secret - The secret key to use for decryption
 *
 * @returns The decrypted text
 */
export function decrypt(
  text: string,
  { secret = process.env.ENCRYPTION_KEY }: { secret?: string } = {}
): Promise<string | null> {
  if (!(text && secret)) {
    return Promise.resolve(null);
  }

  const parts = text.split(":");

  if (parts.length === LEGACY_PART_COUNT) {
    const [ivHex, encryptedText] = parts;
    if (!(ivHex && encryptedText)) {
      return Promise.resolve(null);
    }
    return Promise.resolve(decryptLegacy(ivHex, encryptedText, secret));
  }

  const [saltHex, ivHex, tagHex, encryptedHex] = parts;
  if (!(saltHex && ivHex && tagHex && encryptedHex)) {
    return Promise.resolve(null);
  }

  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      scryptSync(secret, Buffer.from(saltHex, "hex"), KEY_LENGTH),
      Buffer.from(ivHex, "hex")
    );
    decipher.setAuthTag(Buffer.from(tagHex, "hex"));

    return Promise.resolve(
      Buffer.concat([
        decipher.update(Buffer.from(encryptedHex, "hex")),
        decipher.final(),
      ]).toString("utf8")
    );
  } catch {
    // Authentication failure (tampered or wrong-key ciphertext)
    return Promise.resolve(null);
  }
}
