import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const KEY_DIR = process.env.CLASS_GRABBER_KEY_DIR || path.join(os.homedir(), ".class-grabber-mcp");
const KEY_FILE = process.env.CLASS_GRABBER_KEY_FILE || path.join(KEY_DIR, "master.key");
const MARK = "class-grabber-mcp";

let keyPromise = null;

async function getKey() {
  if (keyPromise) return keyPromise;
  keyPromise = (async () => {
    try {
      const existing = await fs.readFile(KEY_FILE);
      if (existing.length === 32) return existing;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    await fs.mkdir(KEY_DIR, { recursive: true, mode: 0o700 });
    const key = crypto.randomBytes(32);
    await fs.writeFile(KEY_FILE, key, { mode: 0o600 });
    return key;
  })();
  try {
    return await keyPromise;
  } catch (error) {
    keyPromise = null;
    throw error;
  }
}

export async function encryptSecretText(text) {
  const key = await getKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(String(text), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  const data = Buffer.concat([iv, tag, ciphertext]).toString("base64");
  return JSON.stringify({ __secure: MARK, v: 1, alg: "aes-256-gcm", data });
}

export async function decryptSecretText(text) {
  let envelope;
  try {
    envelope = JSON.parse(text);
  } catch {
    return text;
  }
  if (!envelope || envelope.__secure !== MARK) return text;
  try {
    const key = await getKey();
    const raw = Buffer.from(envelope.data, "base64");
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const ciphertext = raw.subarray(28);
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch {
    throw new Error("无法解密本地数据：密钥不匹配或文件损坏");
  }
}

export async function parseSecretText(text) {
  const plain = await decryptSecretText(text);
  return JSON.parse(plain);
}

export async function readSecretJson(filePath) {
  const text = await fs.readFile(filePath, "utf8");
  return parseSecretText(text);
}

export async function writeSecretJson(filePath, value) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const text = await encryptSecretText(JSON.stringify(value));
  await fs.writeFile(filePath, text, "utf8");
  return text;
}
