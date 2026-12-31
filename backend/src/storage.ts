import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..", "..");

const STORAGE_DIR = process.env.LOCAL_STORAGE_DIR || path.join(projectRoot, "storage");
const SIGNING_SECRET = process.env.SIGNING_SECRET || "local-dev-private-storage-secret";
const LINK_TTL_SECONDS = 300; // 5 minutes per V1 spec

fs.mkdirSync(STORAGE_DIR, { recursive: true });

export interface SignedTokenPayload {
  id: number;
  key: string;
  mime: string;
  name: string;
  exp: number;
}

export function getStorageDir(): string {
  return STORAGE_DIR;
}

export async function savePrivateFile(
  buffer: Buffer,
  originalName: string
): Promise<{ storageKey: string; fullPath: string }> {
  const ext = path.extname(originalName).toLowerCase() || ".bin";
  const key = `${Date.now()}-${crypto.randomBytes(8).toString("hex")}${ext}`;
  const fullPath = path.join(STORAGE_DIR, key);
  await fs.promises.writeFile(fullPath, buffer);
  return { storageKey: key, fullPath };
}

export function resolvePrivatePath(storageKey: string): string {
  const safeKey = path.basename(storageKey);
  return path.join(STORAGE_DIR, safeKey);
}

export function createSignedViewToken(
  evidenceId: number,
  storageKey: string,
  mimeType: string,
  originalName: string
): { token: string; expiresAt: string; ttlSeconds: number } {
  const exp = Math.floor(Date.now() / 1000) + LINK_TTL_SECONDS;
  const payload = Buffer.from(
    JSON.stringify({ id: evidenceId, key: path.basename(storageKey), mime: mimeType, name: originalName, exp })
  ).toString("base64url");
  const sig = crypto.createHmac("sha256", SIGNING_SECRET).update(payload).digest("base64url");
  return { token: `${payload}.${sig}`, expiresAt: new Date(exp * 1000).toISOString(), ttlSeconds: LINK_TTL_SECONDS };
}

export function verifySignedViewToken(
  token: string
): { valid: true; data: SignedTokenPayload } | { valid: false; error: string } {
  if (!token || !token.includes(".")) return { valid: false, error: "Malformed token." };
  const [payload, sig] = token.split(".");
  const expected = crypto.createHmac("sha256", SIGNING_SECRET).update(payload).digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false, error: "Invalid signature." };
  }
  const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as SignedTokenPayload;
  if (Math.floor(Date.now() / 1000) > data.exp) {
    return { valid: false, error: "Secure link expired (5-minute limit)." };
  }
  return { valid: true, data };
}
