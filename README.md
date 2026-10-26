# inacap-mcp

MCP local (stdio) de **solo lectura** para el ambiente de aprendizaje de INACAP (`aai.inacap.cl`, Moodle).

## Cómo funciona
- El login es SSO (ADFS), así que **tú inicias sesión a mano** en una ventana de Chromium (`inacap_login`). El MCP nunca ve ni escribe tu clave.
- Se guardan las cookies en `~/.inacap-mcp/state.json` (permisos 600) y se reutilizan en modo headless.
- Solo navega a dominios `*.inacap.cl`.
- Si la sesión caduca, las herramientas responden `SESION_EXPIRADA`; vuelve a ejecutar `inacap_login`.

> **Ojo:** abrir una actividad (`/mod/url`, `/mod/resource`…) con `inacap_read`, `inacap_videos` o las herramientas de video equivale a visitarla: Moodle puede marcarla como **Hecho** en tu progreso si tiene finalización por visualización. No se puede deshacer. Listar cursos y contenidos (`inacap_courses`, `inacap_course_contents`) no tiene este efecto.

## Herramientas
| Herramienta | Qué hace |
|---|---|
| `inacap_login` | Abre ventana para iniciar sesión (5 min) |
| `inacap_status` | Comprueba la sesión |
| `inacap_courses` | Cursos matriculados |
| `inacap_course_contents` | Secciones y actividades de un curso |
| `inacap_read` | Lee una URL: páginas, PDF/docx/pptx/xlsx (extrae texto), recursos interactivos |
| `inacap_upcoming` | Calendario / entregas próximas |
| `inacap_videos` | Detecta videos en una actividad |
| `inacap_video_info` | Título y duración |
| `inacap_video_transcript` | Subtítulos o Whisper local (`uv`, faster-whisper) |
| `inacap_video_frames` | Fotogramas cada N segundos como imágenes |

## Requisitos del sistema
`node`, `chromium` (`INACAP_CHROMIUM` para otra ruta), `yt-dlp`, `ffmpeg`, `pdftotext`, `unzip`, `uv`.

## Registro
```bash
claude mcp add -s user inacap -- node "/home/gonza/mcp local/inacap-mcp/src/server.js"
```
