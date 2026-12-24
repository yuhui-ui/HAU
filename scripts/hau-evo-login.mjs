import path from "node:path";
import { fileURLToPath } from "node:url";
import { loginEvo, normalizeEvoServer } from "../src/evo.js";
import { readSecretJson } from "../src/secrets.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CREDENTIALS_FILE = path.join(ROOT, "data", "hau-evo-credentials.json");

let saved = null;
if (
  !process.env.EVO_SERVER ||
  !process.env.EVO_USERNAME ||
  !process.env.EVO_PASSWORD
) {
  try {
    saved = await readSecretJson(CREDENTIALS_FILE);
  } catch {
    saved = null;
  }
}

const server = process.env.EVO_SERVER || saved?.server || "";
const port = process.env.EVO_PORT || "";
const username = process.env.EVO_USERNAME || saved?.username || "";
const password = process.env.EVO_PASSWORD || saved?.password || "";
const insecureTls =
  process.env.EVO_INSECURE_TLS !== undefined
    ? process.env.EVO_INSECURE_TLS === "1"
    : Boolean(saved?.insecureTls);

if (!server || !username || !password) {
  console.error("缺少门禁登录信息：需要 server、username、password");
  process.exit(1);
}

try {
  const status = await loginEvo({ server, port, username, password, insecureTls });
  console.log(
    `门禁登录成功：${status.user?.name || status.user?.code || username} @ ${normalizeEvoServer(
      server,
      port
    )}`
  );
  if (!status.personId) {
    console.warn("警告：服务器没有返回人员 ID，通行记录可能无法查询");
  }
} catch (error) {
  console.error("门禁登录失败：", error.message);
  process.exit(1);
}
