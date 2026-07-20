#!/usr/bin/env node

import { execFileSync, execSync } from "node:child_process";
import { existsSync } from "node:fs";
import http from "node:http";

const port = Number(process.env.POWERBI_MCP_PROXY_PORT || "39397");
const host = process.env.POWERBI_MCP_PROXY_HOST || "127.0.0.1";
const remoteUrl =
  process.env.POWERBI_MCP_URL ||
  "https://api.fabric.microsoft.com/v1/mcp/powerbi";
const tokenResource =
  process.env.POWERBI_MCP_RESOURCE || "https://api.fabric.microsoft.com";
const azCandidates = [
  process.env.AZ_CLI_PATH,
  "az",
  "az.cmd",
  "C:\\Program Files (x86)\\Microsoft SDKs\\Azure\\CLI2\\wbin\\az.cmd",
  "C:\\Program Files\\Microsoft SDKs\\Azure\\CLI2\\wbin\\az.cmd",
].filter(Boolean);

let tokenCache = { token: null, expiresAt: 0 };

function truncate(value, maxLength = 1200) {
  if (!value || value.length <= maxLength) return value || "";
  return `${value.slice(0, maxLength)}...`;
}

function quoteCmdArg(value) {
  return `"${String(value).replace(/"/g, '""')}"`;
}

function parseExpiresAt(payload) {
  if (payload.expires_on) {
    const numeric = Number(payload.expires_on);
    if (!Number.isNaN(numeric)) return numeric * 1000;
  }

  if (payload.expiresOn) {
    const normalized = String(payload.expiresOn)
      .replace(" ", "T")
      .replace(/\.\d+$/, "");
    const parsed = Date.parse(normalized);
    if (!Number.isNaN(parsed)) return parsed;
  }

  return Date.now() + 50 * 60 * 1000;
}

function getAzureToken() {
  const now = Date.now();
  if (tokenCache.token && tokenCache.expiresAt - now > 5 * 60 * 1000) {
    return tokenCache.token;
  }

  const azureCliArgs = [
    "account",
    "get-access-token",
    "--resource",
    tokenResource,
    "--output",
    "json",
  ];

  let raw = "";
  let lastError;
  for (const candidate of azCandidates) {
    try {
      if (candidate.includes("\\") && !existsSync(candidate)) continue;

      if (process.platform === "win32" && candidate.toLowerCase().endsWith(".cmd")) {
        raw = execSync(
          ["call", quoteCmdArg(candidate), ...azureCliArgs.map(quoteCmdArg)].join(" "),
          { encoding: "utf8", windowsHide: true },
        );
      } else {
        raw = execFileSync(candidate, azureCliArgs, {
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
    const message =
      lastError?.stderr?.toString?.() ||
      lastError?.stdout?.toString?.() ||
      lastError?.message ||
      "Azure CLI did not return a token";
    throw new Error(`az account get-access-token failed: ${truncate(message)}`);
  }

  const payload = JSON.parse(raw);
  const token = payload.accessToken?.trim();
  if (!token) throw new Error("Azure CLI did not return accessToken.");

  tokenCache = {
    token,
    expiresAt: parseExpiresAt(payload),
  };
  return tokenCache.token;
}

function readRequestBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => resolve(Buffer.concat(chunks)));
    request.on("error", reject);
  });
}

function jsonRpcErrorFromRequest(body, message) {
  let id = null;
  try {
    const payload = JSON.parse(body.toString("utf8"));
    id = payload?.id ?? null;
  } catch {
    // Keep id null for malformed or non-JSON requests.
  }

  return JSON.stringify({
    jsonrpc: "2.0",
    id,
    error: {
      code: -32603,
      message,
    },
  });
}

async function forwardToRemote(body, request, forceTokenRefresh = false) {
  if (forceTokenRefresh) tokenCache = { token: null, expiresAt: 0 };

  return fetch(remoteUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${getAzureToken()}`,
      Accept:
        request.headers.accept || "application/json, text/event-stream",
      "Content-Type": request.headers["content-type"] || "application/json",
      "MCP-Protocol-Version":
        request.headers["mcp-protocol-version"] || "2025-06-18",
    },
    body,
  });
}

const server = http.createServer(async (request, response) => {
  if (request.method === "GET" && request.url === "/health") {
    response.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
    response.end("ok");
    return;
  }

  if (request.method === "GET" && request.url === "/ready") {
    try {
      getAzureToken();
      response.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
      response.end("ready");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      response.writeHead(503, { "content-type": "text/plain; charset=utf-8" });
      response.end(message);
    }
    return;
  }

  if (request.method !== "POST" || !request.url?.startsWith("/mcp")) {
    response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    response.end("not found");
    return;
  }

  const body = await readRequestBody(request);

  try {
    let remoteResponse = await forwardToRemote(body, request);
    if (remoteResponse.status === 401) {
      remoteResponse = await forwardToRemote(body, request, true);
    }

    const responseBody = Buffer.from(await remoteResponse.arrayBuffer());
    const headers = {};
    for (const [key, value] of remoteResponse.headers) {
      if (
        ![
          "connection",
          "content-encoding",
          "content-length",
          "keep-alive",
          "transfer-encoding",
        ].includes(key.toLowerCase())
      ) {
        headers[key] = value;
      }
    }

    response.writeHead(remoteResponse.status, headers);
    response.end(responseBody);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const errorBody = jsonRpcErrorFromRequest(body, message);
    response.writeHead(200, { "content-type": "application/json" });
    response.end(errorBody);
  }
});

server.listen(port, host, () => {
  process.stderr.write(
    `Power BI MCP HTTP proxy listening on http://${host}:${port}/mcp\n`,
  );
});
