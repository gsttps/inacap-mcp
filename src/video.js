// Videos de cursos: detección de fuentes, transcripción (subtítulos o Whisper local) y fotogramas.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { BASE, CACHE_DIR, openPage, getContext, saveState, exportCookiesTxt, assertAllowedUrl } from "./session.js";

const run = promisify(execFile);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const MEDIA_RE = /\.(m3u8|mpd|mp4|webm|m4a|mp3)(\?|$)|mpegurl|dash\+xml/i;
const PLAYER_HOSTS = /youtu|vimeo|kaltura|panopto|zoom\.us|teams|microsoftstream|sharepoint|mediasite|loom|wistia|vidyard|drive\.google|h5p/i;

const hash = (s) => crypto.createHash("sha1").update(s).digest("hex").slice(0, 10);
const dirFor = (url) => {
  const d = path.join(CACHE_DIR, "video", hash(url));
  fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  return d;
};

/** Busca videos en una página: etiquetas, iframes de reproductores y flujos de red que aparecen al reproducir. */
export async function findVideos(url) {
  const page = await openPage(url);
  const sniffed = new Set();
  page.on("response", (r) => {
    const ct = r.headers()["content-type"] || "";
    if (MEDIA_RE.test(r.url()) || /^(video|audio)\//.test(ct)) sniffed.add(r.url());
  });
  try {
    // intentar reproducir en la página y en cada iframe para provocar la carga del flujo
    for (const frame of page.frames()) {
      await frame.evaluate(() => {
        document.querySelectorAll("video, audio").forEach((m) => { m.muted = true; m.play?.().catch(() => {}); });
        document.querySelectorAll(".vjs-big-play-button, .ytp-large-play-button, button[aria-label*='play' i], button[title*='play' i], button[aria-label*='reproducir' i]")
          .forEach((b) => b.click());
      }).catch(() => {});
    }
    await page.waitForTimeout(6000);
    const dom = await page.evaluate(() => {
      const items = [];
      const root = document.querySelector("#region-main") || document;
      root.querySelectorAll("video, audio").forEach((m) => items.push({ tipo: m.tagName.toLowerCase(), src: m.currentSrc || m.src }));
      root.querySelectorAll("iframe").forEach((f) => items.push({ tipo: "iframe", src: f.src || f.dataset.src }));
      root.querySelectorAll("a[href]").forEach((a) => items.push({ tipo: "enlace", src: a.href, texto: a.textContent.trim().slice(0, 80) }));
      return items.filter((i) => i.src);
    });
    const candidatos = dom.filter((i) => i.tipo !== "enlace" || PLAYER_HOSTS.test(i.src) || MEDIA_RE.test(i.src))
      .filter((i) => i.tipo !== "iframe" || !/^about:|moodle.*\/theme\//.test(i.src));
    await saveState();
    return {
      pagina: page.url(),
      titulo: await page.title(),
      candidatos,
      flujos_detectados: [...sniffed],
    };
  } finally { await page.close(); }
}

async function ytdlp(args, opts = {}) {
  const cookies = await exportCookiesTxt();
  return run("yt-dlp", ["--cookies", cookies, "--referer", BASE + "/", "--no-warnings", "--no-playlist", ...args], { maxBuffer: 64e6, timeout: 25 * 60 * 1000, ...opts });
}

/** Devuelve fuentes a probar: la URL tal cual y, si es una página de Moodle, los flujos detectados. */
async function candidateSources(url) {
  const list = [url];
  if (/inacap\.cl\/(mod|course|pluginfile)/.test(url) && !MEDIA_RE.test(url)) {
    const found = await findVideos(url).catch(() => null);
    if (found) {
      list.push(...found.flujos_detectados);
      list.push(...found.candidatos.filter((c) => c.tipo === "iframe" || PLAYER_HOSTS.test(c.src) || MEDIA_RE.test(c.src)).map((c) => c.src));
    }
  }
  return [...new Set(list)];
}

async function downloadMedia(url, kind) {
  const dir = dirFor(url);
  const existing = fs.readdirSync(dir).find((f) => f.startsWith(kind + "."));
  if (existing) return path.join(dir, existing);
  const fmt = kind === "audio" ? ["-f", "bestaudio/best", "-x", "--audio-format", "mp3", "--audio-quality", "5"]
    : ["-S", "res:480", "-f", "bv*/b"];
  let lastErr;
  for (const src of await candidateSources(url)) {
    try {
      await ytdlp([...fmt, "-o", path.join(dir, `${kind}.%(ext)s`), src]);
      const f = fs.readdirSync(dir).find((n) => n.startsWith(kind + "."));
      if (f) return path.join(dir, f);
    } catch (e) { lastErr = e; }
  }
  throw new Error(`No pude descargar el ${kind} (${lastErr?.stderr?.toString().slice(-300) || lastErr?.message || "sin fuentes"}). Prueba inacap_videos para ver las fuentes disponibles.`);
}

function parseVtt(vtt) {
  // Los subtítulos automáticos de YouTube son "rodantes": cada cue repite la línea anterior. Se conserva solo lo nuevo.
  const decode = (t) => t.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
  const out = [];
  let prev = [];
  let last = "";
  for (const block of vtt.replace(/\r/g, "").split(/\n\n+/)) {
    const lines = block.split("\n");
    const ti = lines.findIndex((l) => l.includes("-->"));
    if (ti < 0) continue;
    const t = lines[ti].split("-->")[0].trim().replace(/\.\d+$/, "");
    const cur = lines.slice(ti + 1).map(decode).filter(Boolean);
    const text = cur.filter((l) => !prev.includes(l)).join(" ").trim();
    prev = cur;
    if (text && text !== last) { out.push(`[${t}] ${text}`); last = text; }
  }
  return out.join("\n");
}

/** Transcripción: 1) subtítulos existentes, 2) Whisper local (faster-whisper vía uv). */
export async function transcript(url, { lang = "es", model = "small", forceWhisper = false } = {}) {
  const dir = dirFor(url);
  const cache = path.join(dir, `transcript_${model}.txt`);
  if (fs.existsSync(cache) && !forceWhisper) return { fuente: "cache", texto: fs.readFileSync(cache, "utf8") };

  if (!forceWhisper) {
    for (const src of await candidateSources(url)) {
      try {
        await ytdlp(["--skip-download", "--write-subs", "--write-auto-subs", "--sub-langs", `${lang}.*,${lang},en.*`, "--convert-subs", "vtt", "-o", path.join(dir, "subs.%(ext)s"), src]);
      } catch {}
      const vtt = fs.readdirSync(dir).find((f) => f.endsWith(".vtt"));
      if (vtt) {
        const texto = parseVtt(fs.readFileSync(path.join(dir, vtt), "utf8"));
        if (texto) { fs.writeFileSync(cache, texto); return { fuente: `subtítulos (${vtt})`, texto }; }
      }
    }
  }
  const audio = await downloadMedia(url, "audio");
  const { stdout } = await run("uv", ["run", "--quiet", "--with", "faster-whisper", "--with", "av>=15,<17", path.join(HERE, "transcribe.py"), audio, model, lang], {
    maxBuffer: 64e6, timeout: 60 * 60 * 1000,
  });
  fs.writeFileSync(cache, stdout);
  return { fuente: `whisper (${model}, local)`, texto: stdout };
}

/** Fotogramas cada `every` segundos (máx `max`), como imágenes base64 con su marca de tiempo. */
export async function frames(url, { every = 60, max = 12, from = 0 } = {}) {
  const video = await downloadMedia(url, "video");
  const dir = dirFor(url);
  const out = path.join(dir, `frames_${from}_${every}`);
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  await run("ffmpeg", ["-v", "error", "-ss", String(from), "-i", video, "-vf", `fps=1/${every},scale=960:-2`, "-frames:v", String(max), "-q:v", "4", path.join(out, "f_%03d.jpg")]);
  const files = fs.readdirSync(out).sort();
  return files.map((f, i) => ({
    segundo: from + i * every,
    archivo: path.join(out, f),
    data: fs.readFileSync(path.join(out, f)).toString("base64"),
  }));
}

export async function mediaInfo(url) {
  for (const src of await candidateSources(url)) {
    try {
      const { stdout } = await ytdlp(["--skip-download", "--print", "%(title)s|%(duration)s|%(uploader)s", src]);
      const [titulo, duracion, autor] = stdout.trim().split("\n")[0].split("|");
      return { fuente: src, titulo, duracion_seg: Number(duracion) || null, autor };
    } catch {}
  }
  throw new Error("yt-dlp no pudo leer ninguna fuente de esa URL");
}
