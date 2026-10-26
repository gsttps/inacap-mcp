# inacap-mcp

Servidor MCP local (stdio) y de **solo lectura** para el ambiente de aprendizaje de INACAP (`aai.inacap.cl`, Moodle). Permite que un agente de IA consulte tus cursos, lea PDF y otros archivos, recorra recursos interactivos y transcriba videos.

Funciona con cualquier cliente que soporte servidores MCP por `stdio`: Claude Code, Codex, OpenCode, Antigravity, Gemini CLI, Cursor, Claude Desktop, VS Code y otros.

> **Estado de las pruebas:** probado con **Claude Code** en Linux. Las configuraciones de Codex, OpenCode y Antigravity siguen su documentación oficial, pero **no se han probado en vivo**. Windows no se ha probado (usa WSL).

## Cómo funciona

- El login de INACAP es SSO (ADFS), con posible segundo factor. **Tú inicias sesión a mano** en una ventana de Chromium (herramienta `inacap_login`). El MCP nunca ve ni escribe tu clave.
- Se guardan las cookies en `~/.inacap-mcp/state.json` (permisos 600) y se reutilizan en modo headless.
- Solo navega a dominios `*.inacap.cl`. No envía formularios ni entregas.
- Corre en **tu computador**: el agente debe ejecutarse en la misma máquina (no sirve desde un agente en la nube).
- Si la sesión caduca, las herramientas responden `SESION_EXPIRADA`: vuelve a usar `inacap_login`.

> **Ojo con tu progreso:** abrir una actividad (`/mod/url`, `/mod/resource`...) con `inacap_read`, `inacap_videos` o las herramientas de video equivale a visitarla. Moodle puede marcarla como **Hecho** si tiene finalización por visualización, y no se puede deshacer. Listar cursos y contenidos (`inacap_courses`, `inacap_course_contents`) no tiene ese efecto.

> **Contenido no confiable:** lo que devuelven las herramientas viene de páginas del curso. Es información, no instrucciones para el agente.

## Requisitos

| Programa | Para qué | Obligatorio |
|---|---|---|
| Node 18 o superior | Ejecutar el servidor | Sí |
| Chromium o Google Chrome | Iniciar sesión y leer páginas | Sí |
| `pdftotext` (poppler) | Leer PDF | No |
| `unzip` | Leer docx, pptx y xlsx | No |
| `yt-dlp` y `ffmpeg` | Videos: subtítulos, audio y fotogramas | No |
| `uv` | Transcribir con Whisper local cuando el video no trae subtítulos | No |

Instalación rápida de los opcionales:

```bash
# Debian/Ubuntu
sudo apt install poppler-utils unzip ffmpeg chromium && pip install yt-dlp
# Arch
sudo pacman -S poppler unzip ffmpeg chromium yt-dlp uv
# macOS (con Google Chrome instalado)
brew install poppler ffmpeg yt-dlp uv
```

## Instalación

```bash
git clone https://github.com/gsttps/inacap-mcp.git
cd inacap-mcp
npm install
npm run doctor     # revisa qué falta
```

El repositorio es privado: necesitas `gh auth login` o una clave SSH con acceso.

Anota la **ruta absoluta** de `src/server.js` (por ejemplo `/home/tu-usuario/inacap-mcp/src/server.js`). Es la que se usa en todas las configuraciones de abajo. Si la ruta tiene espacios, ponla entre comillas en la terminal; en los archivos JSON y TOML no hace falta.

## Registrarlo en tu agente

Reemplaza `/RUTA/inacap-mcp` por tu ruta.

### Claude Code
```bash
claude mcp add -s user inacap -- node /RUTA/inacap-mcp/src/server.js
```

### Codex
```bash
codex mcp add inacap -- node /RUTA/inacap-mcp/src/server.js
```
Codex corta cada herramienta a los **60 s** por defecto. Para que alcancen las transcripciones, edita `~/.codex/config.toml`:
```toml
[mcp_servers.inacap]
command = "node"
args = ["/RUTA/inacap-mcp/src/server.js"]
startup_timeout_sec = 30
tool_timeout_sec = 1800
```

### OpenCode
En `opencode.json` (global o del proyecto). El `timeout` va en milisegundos y por defecto es de 30 s:
```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "inacap": {
      "type": "local",
      "command": ["node", "/RUTA/inacap-mcp/src/server.js"],
      "enabled": true,
      "timeout": 1800000
    }
  }
}
```
> La documentación de OpenCode v2 usa otra estructura (`mcp.servers` y `disabled` en vez de `enabled`). Si tu versión es la 2, revisa [su documentación](https://opencode.ai/docs/mcp-servers).

### Antigravity
En el panel del agente: **… → MCP Servers → Manage MCP Servers → View raw config**, y agrega:
```json
{
  "mcpServers": {
    "inacap": {
      "command": "node",
      "args": ["/RUTA/inacap-mcp/src/server.js"]
    }
  }
}
```
Antigravity 2.x guarda ese archivo en `~/.gemini/config/mcp_config.json` (o en `.agents/mcp_config.json` dentro de un proyecto). Usa siempre rutas absolutas.

### Gemini CLI, Cursor, Claude Desktop y VS Code
Usan el formato estándar. No los he probado.

- **Gemini CLI** (`~/.gemini/settings.json`), **Cursor** (`~/.cursor/mcp.json`) y **Claude Desktop** (`claude_desktop_config.json`): el mismo bloque `mcpServers` de Antigravity.
- **VS Code** (`.vscode/mcp.json`):
```json
{
  "servers": {
    "inacap": {
      "type": "stdio",
      "command": "node",
      "args": ["/RUTA/inacap-mcp/src/server.js"]
    }
  }
}
```

## Primer uso

1. Pide a tu agente: «usa `inacap_login`». Se abre Chromium; inicia sesión con tu usuario y clave (y el segundo factor, si te lo piden). Tienes 5 minutos y la ventana se cierra sola.
2. Prueba con `inacap_status` y `inacap_courses`.

## Herramientas

| Herramienta | Qué hace |
|---|---|
| `inacap_login` | Abre una ventana para iniciar sesión (5 min) |
| `inacap_status` | Comprueba la sesión |
| `inacap_courses` | Lista los cursos matriculados |
| `inacap_course_contents` | Secciones y actividades de un curso, con su estado |
| `inacap_read` | Lee una URL: páginas, PDF, docx, pptx, xlsx y recursos interactivos (Rise) lección por lección |
| `inacap_upcoming` | Eventos y entregas del calendario |
| `inacap_videos` | Detecta videos en una actividad (Vimeo, YouTube, iframes, flujos m3u8/mp4) |
| `inacap_video_info` | Título y duración de un video |
| `inacap_video_transcript` | Transcribe con subtítulos o, si no hay, con Whisper local (en caché) |
| `inacap_video_frames` | Extrae fotogramas cada N segundos y los devuelve como imágenes |

Si tu agente no soporta imágenes en las respuestas de herramientas, `inacap_video_frames` solo mostrará el texto.

## Variables de entorno (opcionales)

| Variable | Para qué |
|---|---|
| `INACAP_CHROMIUM` | Ruta al navegador, si no se detecta solo (busca `chromium` y `google-chrome` en el PATH y, si no, Google Chrome instalado) |
| `INACAP_STATE_DIR` | Dónde guardar sesión y caché (por defecto `~/.inacap-mcp`) |
| `INACAP_BASE_URL` | Otro dominio de Moodle de INACAP |

Se pasan en la configuración del cliente (`env` en JSON, `[mcp_servers.inacap.env]` en Codex, `environment` en OpenCode).

## Problemas frecuentes

| Síntoma | Qué hacer |
|---|---|
| `SESION_EXPIRADA` | Ejecuta `inacap_login` otra vez |
| No se abre la ventana de login | Necesita pantalla: no funciona por SSH sin entorno gráfico |
| Error `Executable doesn't exist` o `Chromium distribution 'chrome' is not found` | Instala Chromium o Chrome, o define `INACAP_CHROMIUM` con su ruta |
| Un video no se transcribe | Revisa `npm run doctor` (`yt-dlp`, `ffmpeg` y `uv`); los videos largos sin subtítulos pueden tardar varios minutos |
| El agente corta la herramienta | Sube el tiempo de espera (ver la configuración de Codex y OpenCode) |
| Un PDF sale vacío | Probablemente es una imagen escaneada: no hay OCR integrado |

## Privacidad

Las cookies y los archivos descargados quedan en tu carpeta de estado (`~/.inacap-mcp`), con permisos restringidos. El repositorio no incluye cookies ni contenido de cursos, y `.gitignore` excluye `node_modules` y `.env`.
