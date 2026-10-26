#!/usr/bin/env node
// Revisa los programas externos que usa el MCP. Uso: npm run doctor
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { findBrowser, hasState, STATE_FILE } from "./session.js";

const has = (cmd, args = ["--version"]) => !spawnSync(cmd, args, { stdio: "ignore" }).error;
const browser = findBrowser();
const browserOk = browser.executablePath ? fs.existsSync(browser.executablePath) : null;

// [nombre, ok (true/false/null = sin confirmar), obligatorio, qué falla si falta / cómo instalarlo]
const checks = [
  ["Node 18+", Number(process.versions.node.split(".")[0]) >= 18, true, "instala Node 18 o superior"],
  ["Navegador", browserOk, true, browser.executablePath ? `no existe ${browser.executablePath}` : "no hallé chromium/chrome en el PATH; si tienes Google Chrome instalado debería funcionar, y si no define INACAP_CHROMIUM=/ruta/al/navegador"],
  ["yt-dlp", has("yt-dlp"), false, "videos: pip install yt-dlp (o brew/pacman/apt)"],
  ["ffmpeg", has("ffmpeg", ["-version"]), false, "videos (audio y fotogramas): instala ffmpeg"],
  ["pdftotext", has("pdftotext", ["-v"]), false, "leer PDF: poppler-utils (apt), poppler (brew/pacman)"],
  ["unzip", has("unzip", ["-v"]), false, "leer docx/pptx/xlsx: instala unzip"],
  ["uv", has("uv"), false, "transcribir con Whisper: https://docs.astral.sh/uv/"],
];

let fail = false;
for (const [name, ok, required, hint] of checks) {
  const mark = ok === true ? "OK   " : ok === null ? "?    " : required ? "FALTA" : "falta";
  console.log(`${mark}  ${name}${ok === true ? "" : `  ->  ${hint}`}`);
  if (ok === false && required) fail = true;
}
console.log(`\nSesión INACAP: ${hasState() ? `guardada (${STATE_FILE})` : "no iniciada: usa la herramienta inacap_login desde tu agente"}`);
process.exit(fail ? 1 : 0);
