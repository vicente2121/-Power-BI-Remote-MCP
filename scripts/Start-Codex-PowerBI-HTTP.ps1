[CmdletBinding()]
param(
  [string]$TenantId = "",
  [string]$Resource = "https://api.fabric.microsoft.com",
  [int]$Port = 39397,
  [switch]$UseDeviceCode,
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$CodexArguments
)

$ErrorActionPreference = "Stop"

$ProxyStarter = Join-Path $PSScriptRoot "Start-PowerBI-MCP-HTTP-Proxy.ps1"
$ProxyUrl = "http://127.0.0.1:$Port/mcp"

if (-not (Get-Command "codex" -ErrorAction SilentlyContinue)) {
  throw "Required command 'codex' was not found in PATH."
}

$proxyArgs = @("-ExecutionPolicy", "Bypass", "-File", $ProxyStarter, "-Resource", $Resource, "-Port", [string]$Port)
if (-not [string]::IsNullOrWhiteSpace($TenantId)) {
  $proxyArgs += @("-TenantId", $TenantId)
}
if ($UseDeviceCode) {
  $proxyArgs += "-UseDeviceCode"
}

& powershell @proxyArgs
if ($LASTEXITCODE -ne 0) {
  exit $LASTEXITCODE
}

$codexConfig = @(
  "--config", "mcp_servers.powerbi_remote.enabled=true",
  "--config", "mcp_servers.powerbi_remote.url=`"$ProxyUrl`"",
  "--config", "mcp_servers.powerbi_remote_stdio_fallback.enabled=false"
)

& codex @codexConfig @CodexArguments
exit $LASTEXITCODE
