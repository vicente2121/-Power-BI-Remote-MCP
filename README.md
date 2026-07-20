# Power BI Remote MCP para Codex y VS Code

Este repo contiene una forma portable de usar el MCP remoto de Power BI desde
Codex, especialmente cuando se usa la extension de VS Code.

La idea es levantar un proxy local en la laptop del usuario. Codex llama a ese
proxy como MCP local, y el proxy llama al MCP remoto real de Microsoft usando el
token de la sesion del usuario en Azure CLI.

```text
Codex en VS Code
  -> http://127.0.0.1:39397/mcp
  -> proxy local Node.js
  -> az account get-access-token
  -> https://api.fabric.microsoft.com/v1/mcp/powerbi
  -> Power BI / Fabric
```

## Archivos incluidos

Esta seccion explica que hace cada archivo y por que existe.

```text
scripts/powerbi-remote-http-proxy.mjs
```

Proxy HTTP local. Expone `http://127.0.0.1:39397/mcp`, obtiene un token con
Azure CLI y reenvia las llamadas al MCP remoto de Power BI.

Por que existe: Codex en VS Code puede leer un MCP HTTP local desde
`config.toml`, pero en este escenario no queremos depender de que Codex haga el
OAuth directo contra Microsoft. El proxy pone la autenticacion usando el usuario
ya conectado con `az login`.

```text
scripts/Start-PowerBI-MCP-HTTP-Proxy.ps1
```

Script recomendado para VS Code. Valida Azure CLI, hace login si hace falta,
levanta el proxy local y comprueba que esta listo.

Por que existe: la extension de VS Code no debe lanzar `codex` CLI. Solo
necesita que el proxy local este vivo antes de que Codex intente usar
`powerbi_remote`.

```text
scripts/Start-Codex-PowerBI-HTTP.ps1
```

Script opcional para usar Codex desde terminal. Hace lo mismo que el script de
proxy, y despues abre `codex`.

Por que existe: sirve para demos o uso desde terminal donde quieres abrir Codex
CLI con todo preparado en un solo comando.

```text
config/codex-config-snippet.toml
```

Bloque que se debe pegar en `%USERPROFILE%\.codex\config.toml`.

Por que existe: le dice a Codex que hay un MCP llamado `powerbi_remote` y que su
URL es el proxy local `http://127.0.0.1:39397/mcp`.

```text
config/vscode-copilot-direct-mcp.example.json
```

Ejemplo de configuracion para **GitHub Copilot de VS Code** usando directamente
el MCP remoto oficial de Microsoft.

Por que existe: es el camino estandar si el cliente MCP de **VS Code con GitHub
Copilot** gestiona OAuth correctamente.

```text
config/vscode-github-copilot-local-proxy-mcp.example.json
```

Ejemplo de configuracion para **GitHub Copilot de VS Code** usando el mismo
proxy local que usamos con Codex.

Por que existe: permite que GitHub Copilot de VS Code lea el servidor desde
`mcp.json`, pero la autenticacion la resuelve el proxy local con Azure CLI.

```text
config/vscode-copilot-stdio-bridge.example.json
```

Ejemplo de configuracion para **GitHub Copilot de VS Code** usando el bridge
`stdio` local.

Por que existe: sirve cuando quieres que **GitHub Copilot de VS Code** use Azure
CLI como fuente de token, en vez de abrir OAuth directo contra Microsoft.

```text
copilot-stdio-bridge/
```

Bridge opcional para **GitHub Copilot de VS Code** si se quiere usar transporte
`stdio` en vez del servidor remoto HTTP directo.

Por que existe: GitHub Copilot dentro de VS Code suele trabajar bien con
servidores `stdio`. Este bridge actua como traductor entre `stdio` y el MCP
remoto HTTP de Microsoft.

## Requisitos

En cada laptop:

1. Windows con PowerShell.
2. VS Code.
3. Extension de Codex instalada en VS Code.
4. Node.js 18 o superior. Node.js 20 o superior recomendado.
5. Azure CLI.
6. Acceso al workspace y al semantic model de Power BI.
7. Permiso Build sobre el semantic model.
8. El administrador de Power BI debe habilitar el tenant setting del endpoint
   MCP de Power BI en preview.

No subas ni copies credenciales:

```text
%USERPROFILE%\.codex\auth.json
tokens
.env
```

## Caso A: Codex en la extension de VS Code

Este es el flujo recomendado.

### 1. Clonar o copiar el repo

Para que sirve este paso: coloca en la laptop los scripts y plantillas que
necesita el usuario. No contiene credenciales ni tokens.

Ejemplo:

```powershell
cd $HOME\Documents
git clone <URL_DEL_REPO> powerbi-remote-mcp-codex-kit
```

Si no usas Git, copia la carpeta completa a:

```text
%USERPROFILE%\Documents\powerbi-remote-mcp-codex-kit
```

### 2. Comprobar Node.js y Azure CLI

Para que sirve este paso: Node.js ejecuta el proxy local, y Azure CLI proporciona
el token del usuario para llamar a Power BI/Fabric.

```powershell
node --version
az --version
```

### 3. Iniciar sesion en Azure

Para que sirve este paso: deja una sesion de usuario en Azure CLI. El proxy no
guarda contrasenas; simplemente llama a `az account get-access-token` cuando
necesita firmar una llamada hacia Power BI.

Si sabes el tenant ID:

```powershell
az login --tenant <tenantId> --allow-no-subscriptions
```

Si no lo sabes:

```powershell
az login --allow-no-subscriptions
```

Validar la cuenta:

Para que sirve: confirma que Azure CLI sabe que usuario y tenant estan activos.

```powershell
az account show
```

Validar que se puede obtener token para Fabric:

Para que sirve: confirma que la laptop puede conseguir un token para el recurso
`https://api.fabric.microsoft.com`, que es el recurso usado por el MCP remoto de
Power BI.

```powershell
az account get-access-token --resource https://api.fabric.microsoft.com --query accessToken -o tsv
```

### 4. Configurar Codex

Para que sirve este paso: registra el MCP en Codex. El nombre visible sera
`powerbi_remote`, pero la URL no apunta directamente a Microsoft; apunta al proxy
local.

Abrir o crear:

```text
%USERPROFILE%\.codex\config.toml
```

Pegar:

```toml
[mcp_servers.powerbi_remote]
url = "http://127.0.0.1:39397/mcp"
enabled = true
startup_timeout_sec = 20.0
tool_timeout_sec = 120.0
```

Tambien puedes copiar el bloque desde:

```text
config/codex-config-snippet.toml
```

### 5. Levantar el proxy local

Para que sirve este paso: arranca el proceso Node.js que queda escuchando en
`127.0.0.1:39397`. Codex hablara con este proceso, y este proceso hablara con
Microsoft usando el token del usuario.

Desde la carpeta del repo:

```powershell
powershell -ExecutionPolicy Bypass -File ".\scripts\Start-PowerBI-MCP-HTTP-Proxy.ps1"
```

Con tenant especifico:

Para que sirve: evita que Azure CLI use un tenant equivocado cuando el usuario
tiene acceso a varias organizaciones.

```powershell
powershell -ExecutionPolicy Bypass -File ".\scripts\Start-PowerBI-MCP-HTTP-Proxy.ps1" -TenantId "<tenantId>"
```

Si el navegador/callback falla, usar device code:

Para que sirve: permite iniciar sesion copiando un codigo en el navegador, util
en entornos donde el callback local de OAuth no funciona bien.

```powershell
powershell -ExecutionPolicy Bypass -File ".\scripts\Start-PowerBI-MCP-HTTP-Proxy.ps1" -TenantId "<tenantId>" -UseDeviceCode
```

Si quieres forzar reinicio del proxy:

Para que sirve: corta el proxy anterior y levanta uno nuevo, util si cambiaste
puerto, tenant, token o codigo.

```powershell
powershell -ExecutionPolicy Bypass -File ".\scripts\Start-PowerBI-MCP-HTTP-Proxy.ps1" -Restart
```

### 6. Validar el proxy

Para que sirve este paso: separa dos problemas. `/health` prueba que el proceso
esta vivo; `/ready` prueba que tambien puede obtener token con Azure CLI.

```powershell
Invoke-WebRequest http://127.0.0.1:39397/health
Invoke-WebRequest http://127.0.0.1:39397/ready
```

`/health` valida que el proxy esta escuchando.

`/ready` valida que el proxy puede obtener token con Azure CLI.

### 7. Recargar VS Code

Para que sirve este paso: la extension de Codex carga los MCPs al iniciar o
recargar la ventana. Si cambiaste `config.toml` o levantaste el proxy despues,
conviene recargar.

En VS Code:

1. Abrir Command Palette.
2. Ejecutar `Developer: Reload Window`.
3. Abrir Codex.

### 8. Pedirle a Codex que use el MCP

Para que sirve este paso: aunque el MCP este configurado, conviene nombrarlo en
el prompt para que Codex elija esa fuente y no intente resolver la pregunta solo
con conocimiento general.

Ejemplo:

```text
Usa el MCP `powerbi_remote`.
Primero valida que el MCP este disponible y luego usa `GetSemanticModelSchema`
para el semantic model <semanticModelId>.
```

Ejemplo con generacion y ejecucion DAX:

```text
Usa `powerbi_remote`.
Obtén el esquema del semantic model <semanticModelId>, genera una consulta DAX
para ventas por mes con `GenerateQuery` y ejecutala con `ExecuteQuery`.
```

## Caso B: Codex CLI

Este caso es para usuarios que quieren iniciar Codex desde terminal.

### 1. Configurar Codex

Para que sirve este paso: igual que en VS Code, registra `powerbi_remote` como
MCP HTTP local.

Igual que en el caso A:

```toml
[mcp_servers.powerbi_remote]
url = "http://127.0.0.1:39397/mcp"
enabled = true
startup_timeout_sec = 20.0
tool_timeout_sec = 120.0
```

### 2. Abrir Codex con el proxy listo

Para que sirve este paso: usa un solo comando para autenticar Azure CLI, levantar
el proxy y abrir Codex CLI con `powerbi_remote` apuntando al proxy.

Desde el repo:

```powershell
powershell -ExecutionPolicy Bypass -File ".\scripts\Start-Codex-PowerBI-HTTP.ps1"
```

Con tenant:

```powershell
powershell -ExecutionPolicy Bypass -File ".\scripts\Start-Codex-PowerBI-HTTP.ps1" -TenantId "<tenantId>"
```

Ese script:

1. Valida `az`, `node` y `codex`.
2. Obtiene token de Fabric.
3. Abre `az login` si hace falta.
4. Levanta el proxy.
5. Abre Codex con `powerbi_remote` configurado.

## Caso C: GitHub Copilot de VS Code con MCP remoto directo

Este es el camino recomendado por Microsoft cuando el cliente MCP maneja OAuth
contra el servidor remoto.

Para que sirve este caso: no usa nuestro proxy. **GitHub Copilot de VS Code** se
conecta directamente al endpoint oficial
`https://api.fabric.microsoft.com/v1/mcp/powerbi` y el flujo OAuth lo gestiona
VS Code con GitHub Copilot.

Editar:

```text
%APPDATA%\Code\User\mcp.json
```

Ejemplo:

```json
{
  "servers": {
    "powerbi-remote": {
      "type": "http",
      "url": "https://api.fabric.microsoft.com/v1/mcp/powerbi"
    }
  }
}
```

Luego:

1. Reiniciar VS Code.
2. Abrir GitHub Copilot Chat.
3. Activar Agent Mode.
4. Autorizar el MCP cuando lo pida.
5. Iniciar sesion con Microsoft si lo pide.

## Caso D: GitHub Copilot de VS Code con mcp.json y proxy local

Este caso usa el fichero MCP de VS Code:

```text
%APPDATA%\Code\User\mcp.json
```

Para que sirve este caso: GitHub Copilot de VS Code usa `mcp.json` para descubrir
servidores MCP. En vez de apuntarlo directamente a Microsoft, lo apuntamos al
proxy local:

```text
http://127.0.0.1:39397/mcp
```

Asi GitHub Copilot de VS Code llama al proxy local, y el proxy usa Azure CLI para
autenticarse con Power BI.

### 1. Levantar el proxy local

Para que sirve este paso: deja activo el servidor local que GitHub Copilot de VS
Code va a leer desde `mcp.json`.

```powershell
powershell -ExecutionPolicy Bypass -File ".\scripts\Start-PowerBI-MCP-HTTP-Proxy.ps1"
```

### 2. Configurar mcp.json

Para que sirve este paso: registra el proxy local como servidor MCP disponible
para GitHub Copilot de VS Code.

Editar:

```text
%APPDATA%\Code\User\mcp.json
```

Pegar o adaptar:

```json
{
  "servers": {
    "powerbi-remote": {
      "type": "http",
      "url": "http://127.0.0.1:39397/mcp"
    }
  }
}
```

Tambien tienes esta plantilla:

```text
config/vscode-github-copilot-local-proxy-mcp.example.json
```

### 3. Reiniciar o recargar VS Code

Para que sirve este paso: VS Code carga `mcp.json` al iniciar o al recargar la
ventana.

Usa `Developer: Reload Window`.

### 4. Usarlo desde GitHub Copilot Chat

Abre GitHub Copilot Chat en Agent Mode y pide:

```text
Use the Power BI MCP server and get the schema for semantic model <semanticModelId>.
```

## Caso E: GitHub Copilot de VS Code con bridge stdio local

Este caso es opcional. Sirve si quieres que **GitHub Copilot de VS Code** use
Azure CLI como fuente de token, parecido al proxy de Codex, pero con transporte
`stdio`.

Para que sirve este caso: evita OAuth directo en GitHub Copilot de VS Code. El
bridge `stdio` recibe llamadas MCP desde GitHub Copilot, obtiene token con Azure
CLI y reenvia las llamadas al MCP remoto de Power BI.

### 1. Instalar dependencias

Para que sirve este paso: instala el SDK de MCP necesario para que el bridge
local pueda hablar `stdio` con VS Code y GitHub Copilot.

```powershell
cd .\copilot-stdio-bridge
npm install
```

### 2. Configurar VS Code MCP

Para que sirve este paso: le dice a VS Code que arranque el bridge local con
Node.js cuando GitHub Copilot necesite el MCP.

Editar:

```text
%APPDATA%\Code\User\mcp.json
```

Ejemplo:

```json
{
  "servers": {
    "powerbi-remote": {
      "type": "stdio",
      "command": "C:\\Program Files\\nodejs\\node.exe",
      "args": [
        "C:\\Users\\<usuario>\\Documents\\powerbi-remote-mcp-codex-kit\\copilot-stdio-bridge\\index.js"
      ]
    }
  }
}
```

Actualizar `<usuario>` con el usuario real de Windows.

### 3. Reiniciar VS Code

Para que sirve este paso: VS Code necesita recargar la lista de servidores MCP
despues de editar `mcp.json`.

Despues pide:

```text
Use the Power BI MCP server and list the tables in semantic model <semanticModelId>.
```

## Herramientas esperadas del MCP remoto

El MCP remoto de Power BI debe exponer herramientas similares a:

```text
GetSemanticModelSchema
GenerateQuery
ExecuteQuery
GetReportMetadata
```

## Troubleshooting

### Codex no ve `powerbi_remote`

1. Comprueba `config.toml`.
2. Levanta el proxy.
3. Recarga VS Code con `Developer: Reload Window`.
4. Inicia una conversacion nueva en Codex si sigue sin aparecer.

### `/ready` falla

Ejecuta:

```powershell
az login --allow-no-subscriptions
```

Luego:

```powershell
az account get-access-token --resource https://api.fabric.microsoft.com --query accessToken -o tsv
```

### Error 401

El proxy intenta refrescar token automaticamente. Si persiste:

```powershell
az logout
az login --allow-no-subscriptions
```

### Error de permisos en Power BI

Verifica:

1. El usuario tiene acceso al workspace.
2. El usuario tiene permiso Build sobre el semantic model.
3. El tenant setting de Power BI MCP esta habilitado.
4. El semantic model existe y el ID es correcto.

### Puerto ocupado

Usa otro puerto:

```powershell
powershell -ExecutionPolicy Bypass -File ".\scripts\Start-PowerBI-MCP-HTTP-Proxy.ps1" -Port 39497
```

Y cambia `config.toml`:

```toml
[mcp_servers.powerbi_remote]
url = "http://127.0.0.1:39497/mcp"
enabled = true
startup_timeout_sec = 20.0
tool_timeout_sec = 120.0
```

## Referencias oficiales

- Power BI MCP servers overview:
  https://learn.microsoft.com/en-us/power-bi/developer/mcp/mcp-servers-overview
- Remote Power BI MCP get started:
  https://learn.microsoft.com/en-us/power-bi/developer/mcp/remote-mcp-server-get-started
- Remote Power BI MCP tools:
  https://learn.microsoft.com/en-us/power-bi/developer/mcp/remote-mcp-server-tools
- Remote Power BI MCP external clients:
  https://learn.microsoft.com/en-us/power-bi/developer/mcp/remote-mcp-server-external-clients
