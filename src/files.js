// Descarga de archivos de curso y extracción de texto (pdf, docx, pptx, xlsx, txt, imágenes).
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { CACHE_DIR } from "./session.js";

const run = promisify(execFile);
const MAX_BYTES = 80 * 1024 * 1024;

function fileNameFrom(url, ctype) {
  const u = new URL(url);
  let name = decodeURIComponent(path.basename(u.pathname)) || "archivo";
  if (!path.extname(name)) {
    const ext = { "application/pdf": ".pdf", "text/plain": ".txt" }[ctype.split(";")[0]] || "";
    name += ext;
  }
  return name.replace(/[^\w.\- áéíóúñÁÉÍÓÚÑ]/g, "_");
}

const stripXml = (xml) =>
  xml.replace(/<\/(w:p|a:p|row)>/g, "\n").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();

export async function extractFile(body, url, ctype, maxChars = 20000) {
  if (body.length > MAX_BYTES) throw new Error(`Archivo demasiado grande (${(body.length / 1e6).toFixed(0)} MB)`);
  const name = fileNameFrom(url, ctype);
  const dir = path.join(CACHE_DIR, "files");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const local = path.join(dir, `${crypto.createHash("sha1").update(url).digest("hex").slice(0, 8)}_${name}`);
  fs.writeFileSync(local, body);
  const ext = path.extname(name).toLowerCase();
  let text = "";
  let nota;

  try {
    if (ext === ".pdf" || ctype.includes("pdf")) {
      text = (await run("pdftotext", ["-layout", local, "-"], { maxBuffer: 64e6 })).stdout;
      if (text.trim().length < 50) nota = "PDF sin texto (probablemente escaneado). Se puede aplicar OCR con tesseract si lo necesitas.";
    } else if ([".docx", ".pptx", ".xlsx"].includes(ext)) {
      const member = { ".docx": "word/document.xml", ".pptx": "ppt/slides/*.xml", ".xlsx": "xl/sharedStrings.xml" }[ext];
      const { stdout } = await run("unzip", ["-p", local, member], { maxBuffer: 64e6 });
      text = stripXml(stdout);
    } else if (/^text\//.test(ctype) || [".txt", ".csv", ".md", ".json"].includes(ext)) {
      text = body.toString("utf8");
    } else if (/^image\//.test(ctype)) {
      return { archivo: local, nombre: name, imagen: { data: body.toString("base64"), mimeType: ctype.split(";")[0] }, texto: "" };
    } else {
      nota = `Formato no soportado para extracción de texto (${ctype || ext}). Archivo guardado en disco.`;
    }
  } catch (e) {
    nota = `Error extrayendo texto: ${e.message}`;
  }
  return {
    nombre: name,
    archivo: local,
    bytes: body.length,
    texto: text.slice(0, maxChars),
    truncado: text.length > maxChars,
    caracteres_totales: text.length,
    nota,
  };
}
