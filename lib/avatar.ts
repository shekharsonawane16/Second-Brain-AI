export const AVATAR_BUCKET = "avatars";
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
export const AVATAR_SIGNED_URL_TTL = 60 * 60 * 24 * 7;

const EXTENSION_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp"
};

const MIME_BY_EXTENSION: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp"
};

type AvatarFileLike = { name?: string; type?: string; size?: number };

function normalizeMime(value: string | undefined): string {
  const mime = (value || "").trim().toLowerCase();
  return mime === "image/jpg" ? "image/jpeg" : mime;
}

/** Detect an allowed avatar MIME type from the first bytes of the file. */
export function detectAvatarMime(bytes: Uint8Array | ArrayBuffer): string | null {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return "image/jpeg";
  if (
    data.length >= 8 &&
    data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47 &&
    data[4] === 0x0d && data[5] === 0x0a && data[6] === 0x1a && data[7] === 0x0a
  ) return "image/png";
  if (
    data.length >= 12 &&
    data[0] === 0x52 && data[1] === 0x49 && data[2] === 0x46 && data[3] === 0x46 &&
    data[8] === 0x57 && data[9] === 0x45 && data[10] === 0x42 && data[11] === 0x50
  ) return "image/webp";
  return null;
}

/** Validate type, size and magic bytes before uploading a profile picture. */
export function validateAvatarFile(file: AvatarFileLike, bytes: Uint8Array | ArrayBuffer): { ok: true; mime: string; ext: string } | { ok: false; error: string } {
  const rawType = normalizeMime(file.type);
  const declared = rawType && rawType !== "application/octet-stream" ? rawType : "";
  const extension = (file.name || "").toLowerCase().split(".").pop() || "";
  const inferred = MIME_BY_EXTENSION[extension] || "";
  if (declared ? !EXTENSION_BY_MIME[declared] : !inferred) {
    return { ok: false, error: "Use a JPG, PNG or WebP image." };
  }
  const size = typeof file.size === "number" ? file.size : bytes.byteLength;
  if (size <= 0) return { ok: false, error: "That image is empty. Choose another file." };
  if (size > AVATAR_MAX_BYTES) return { ok: false, error: "Image must be 2 MB or smaller." };
  const actual = detectAvatarMime(bytes);
  if (!actual) return { ok: false, error: "That file isn't a valid JPG, PNG or WebP image." };
  if (declared && declared !== actual) return { ok: false, error: "The image file looks damaged or mislabeled. Choose another file." };
  if (!declared && inferred && inferred !== actual) return { ok: false, error: "The image file looks damaged or mislabeled. Choose another file." };
  return { ok: true, mime: actual, ext: EXTENSION_BY_MIME[actual] };
}

export function avatarObjectPath(userId: string, mime: string, stamp = Date.now()): string {
  const ext = EXTENSION_BY_MIME[normalizeMime(mime)] || "jpg";
  return `${userId}/avatar-${stamp}.${ext}`;
}
