import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NODE = process.execPath;
const JWC_SERVER = path.join(ROOT, "src", "index.js");
const JWC_PROFILE = path.join(ROOT, "profiles", "hau.json");
const MSIGN_PROFILE = path.join(ROOT, "profiles", "hau-msign.json");
const PU_PROFILE = path.join(ROOT, "profiles", "hau-pu.json");
const XXT_PROFILE = path.join(ROOT, "profiles", "hau-xxt.json");
const EVO_PROFILE = path.join(ROOT, "profiles", "hau-evo.json");

const jsonConfig = {
  mcpServers: {
    "hau-jwc": {
      command: NODE,
      args: [JWC_SERVER],
      env: {
        CLASS_GRABBER_PROFILE: JWC_PROFILE
      }
    },
    "hau-msign": {
      command: NODE,
      args: [JWC_SERVER],
      env: {
        CLASS_GRABBER_PROFILE: MSIGN_PROFILE
      }
    },
    "hau-pu": {
      command: NODE,
      args: [JWC_SERVER],
      env: {
        CLASS_GRABBER_PROFILE: PU_PROFILE
      }
    },
    "hau-xxt": {
      command: NODE,
      args: [JWC_SERVER],
      env: {
        CLASS_GRABBER_PROFILE: XXT_PROFILE
      }
    },
    "hau-evo": {
      command: NODE,
      args: [JWC_SERVER],
      env: {
        CLASS_GRABBER_PROFILE: EVO_PROFILE
      }
    }
  }
};

function yamlQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

const yamlConfig = `# 把下面五段追加到本机 DSH 的 cordis.patch.yml 后重启 DSH
- id: mcp-hau-jwc
  name: "@deepseek-ai/dsh-mcp-client"
  config:
    serverName: hau-jwc
    transport: stdio
    command: ${yamlQuote(NODE)}
    args:
      - ${yamlQuote(JWC_SERVER)}
    cwd: ${yamlQuote(ROOT)}
    env:
      CLASS_GRABBER_PROFILE: ${yamlQuote(JWC_PROFILE)}
    toolCallTimeoutMs: 180000
- id: mcp-hau-msign
  name: "@deepseek-ai/dsh-mcp-client"
  config:
    serverName: hau-msign
    transport: stdio
    command: ${yamlQuote(NODE)}
    args:
      - ${yamlQuote(JWC_SERVER)}
    cwd: ${yamlQuote(ROOT)}
    env:
      CLASS_GRABBER_PROFILE: ${yamlQuote(MSIGN_PROFILE)}
    toolCallTimeoutMs: 180000
- id: mcp-hau-pu
  name: "@deepseek-ai/dsh-mcp-client"
  config:
    serverName: hau-pu
    transport: stdio
    command: ${yamlQuote(NODE)}
    args:
      - ${yamlQuote(JWC_SERVER)}
    cwd: ${yamlQuote(ROOT)}
    env:
      CLASS_GRABBER_PROFILE: ${yamlQuote(PU_PROFILE)}
    toolCallTimeoutMs: 180000
- id: mcp-hau-xxt
  name: "@deepseek-ai/dsh-mcp-client"
  config:
    serverName: hau-xxt
    transport: stdio
    command: ${yamlQuote(NODE)}
    args:
      - ${yamlQuote(JWC_SERVER)}
    cwd: ${yamlQuote(ROOT)}
    env:
      CLASS_GRABBER_PROFILE: ${yamlQuote(XXT_PROFILE)}
    toolCallTimeoutMs: 180000
- id: mcp-hau-evo
  name: "@deepseek-ai/dsh-mcp-client"
  config:
    serverName: hau-evo
    transport: stdio
    command: ${yamlQuote(NODE)}
    args:
      - ${yamlQuote(JWC_SERVER)}
    cwd: ${yamlQuote(ROOT)}
    env:
      CLASS_GRABBER_PROFILE: ${yamlQuote(EVO_PROFILE)}
    toolCallTimeoutMs: 180000
`;

await fs.writeFile(
  path.join(ROOT, "mcp-config.local.json"),
  `${JSON.stringify(jsonConfig, null, 2)}\n`,
  "utf8"
);
await fs.writeFile(path.join(ROOT, "dsh-mcp.local.yml"), yamlConfig, "utf8");
console.log("已生成：");
console.log(`  ${path.join(ROOT, "mcp-config.local.json")}`);
console.log(`  ${path.join(ROOT, "dsh-mcp.local.yml")}`);
