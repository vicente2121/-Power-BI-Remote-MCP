import { execFileSync, execSync } from "node:child_process";
import { existsSync } from "node:fs";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from "@modelcontextprotocol/sdk/types.js";

const POWERBI_RESOURCE =
  process.env.POWERBI_MCP_RESOURCE || "https://analysis.windows.net/powerbi/api";
const POWERBI_MCP_URL =
  process.env.POWERBI_MCP_URL || "https://api.fabric.microsoft.com/v1/mcp/powerbi";
const AZ_CANDIDATES = [
  process.env.AZ_CLI_PATH,
  "az",
  "az.cmd",
  "C:\\Program Files (x86)\\Microsoft SDKs\\Azure\\CLI2\\wbin\\az.cmd",
  "C:\\Program Files\\Microsoft SDKs\\Azure\\CLI2\\wbin\\az.cmd",
].filter(Boolean);

let cachedToken = process.env.POWERBI_MCP_TOKEN?.trim() ?? "";
let tokenExpiresAt = 0;
let remoteInitialized = false;
let nextRequestId = 1;

function quoteCmdArg(value) {
  return `"${String(value).replace(/"/g, '""')}"`;
}

function getPowerBiToken(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && cachedToken && now < tokenExpiresAt - 60_000) {
    return cachedToken;
  }

  if (!forceRefresh && cachedToken && !tokenExpiresAt) {
    return cachedToken;
  }

  const azArgs = [
    "account",
    "get-access-token",
    "--resource",
    POWERBI_RESOURCE,
    "--query",
    "{accessToken:accessToken,expiresOn:expiresOn}",
    "-o",
    "json",
  ];

  let raw = "";
  let lastError;
  for (const candidate of AZ_CANDIDATES) {
    try {
      if (candidate.includes("\\") && !existsSync(candidate)) continue;

      if (process.platform === "win32" && candidate.toLowerCase().endsWith(".cmd")) {
        raw = execSync(
          ["call", quoteCmdArg(candidate), ...azArgs.map(quoteCmdArg)].join(" "),
          { encoding: "utf8", windowsHide: true },
        );
      } else {
        raw = execFileSync(candidate, azArgs, {
          encoding: "utf8",
          windowsHide: true,
        });
      }
      break;
    } catch (error) {
      lastError = error;
    }
  }

  if (!raw) {
    throw lastError ?? new Error("Azure CLI did not return a token.");
  }

  const tokenInfo = JSON.parse(raw);
  cachedToken = tokenInfo.accessToken?.trim();

  if (!cachedToken) {
    throw new Error("Azure CLI did not return accessToken.");
  }

  tokenExpiresAt = tokenInfo.expiresOn ? new Date(tokenInfo.expiresOn).getTime() : 0;
  return cachedToken;
}

function parseRemoteResponse(rawText) {
  const text = rawText.trim();
  if (!text) {
    throw new Error("Empty response from the remote Power BI MCP server.");
  }

  if (text.startsWith("event:") || text.startsWith("data:")) {
    const dataLines = text
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice("data:".length).trim());

    if (!dataLines.length) {
      throw new Error(`SSE response without data from remote Power BI MCP: ${text}`);
    }

    return JSON.parse(dataLines.join("\n"));
  }

  return JSON.parse(text);
}

async function remoteJsonRpc(method, params = {}, forceTokenRefresh = false) {
  const token = getPowerBiToken(forceTokenRefresh);
  const payload = {
    jsonrpc: "2.0",
    id: nextRequestId++,
    method,
    params,
  };

  const response = await fetch(POWERBI_MCP_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
      "MCP-Protocol-Version": "2025-06-18",
    },
    body: JSON.stringify(payload),
  });

  const responseText = await response.text();

  if (response.status === 401 && !forceTokenRefresh) {
    cachedToken = "";
    tokenExpiresAt = 0;
    remoteInitialized = false;
    return remoteJsonRpc(method, params, true);
  }

  if (!response.ok) {
    throw new Error(
      `Remote Power BI MCP returned HTTP ${response.status}: ${responseText}`,
    );
  }

  const message = parseRemoteResponse(responseText);
  if (message.error) {
    throw new Error(
      `Remote Power BI MCP returned error ${message.error.code}: ${message.error.message}`,
    );
  }

  return message.result ?? {};
}

async function ensureRemoteInitialized() {
  if (remoteInitialized) return;

  await remoteJsonRpc("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: {
      name: "powerbi-remote-mcp-stdio-bridge",
      version: "1.0.0",
    },
  });

  remoteInitialized = true;
}

const server = new Server(
  {
    name: "powerbi-remote-mcp-stdio-bridge",
    version: "1.0.0",
  },
  {
    capabilities: {
      tools: {
        listChanged: true,
      },
    },
  },
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  try {
    await ensureRemoteInitialized();
    const result = await remoteJsonRpc("tools/list", {});
    return { tools: result.tools ?? [] };
  } catch (error) {
    throw new McpError(ErrorCode.InternalError, error.message);
  }
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  try {
    await ensureRemoteInitialized();
    return await remoteJsonRpc("tools/call", request.params);
  } catch (error) {
    throw new McpError(ErrorCode.InternalError, error.message);
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
