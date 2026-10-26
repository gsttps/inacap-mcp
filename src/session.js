// Gestión de la sesión del navegador. El usuario inicia sesión a mano (ADFS/SSO, posible MFA);
// aquí solo se guarda y reutiliza el estado de cookies. Nunca se escriben credenciales.
import { chromium } from "playwright-core";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const BASE = process.env.INACAP_BASE_URL || "https://aai.inacap.cl";
export const STATE_DIR = process.env.INACAP_STATE_DIR || path.join(os.homedir(), ".inacap-mcp");
export const STATE_FILE = path.join(STATE_DIR, "state.json");
export const CACHE_DIR = path.join(STATE_DIR, "cache");
const ALLOWED_SUFFIX = ".inacap.cl";

fs.mkdirSync(CACHE_DIR, { recursive: true, mode: 0o700 });

let browser = null;
let context = null;

export function assertAllowedUrl(url) {
  const u = new URL(url, BASE);
  if (u.protocol !== "https:" || !(u.hostname === "inacap.cl" || u.hostname.endsWith(ALLOWED_SUFFIX))) {
    throw new Error(`URL fuera de inacap.cl no permitida: ${u.hostname}`);
  }
  return u.toString();
}

export function isLoginUrl(url) {
  const u = new URL(url);
  return u.hostname.startsWith("adfs.") || /\/login\//.test(u.pathname) || u.hostname.includes("login.microsoftonline");
}

/** Navegador a usar: INACAP_CHROMIUM > chromium/chrome en el PATH > Chrome instalado en rutas estándar (macOS/Windows). */
export function findBrowser() {
  if (process.env.INACAP_CHROMIUM) return { executablePath: process.env.INACAP_CHROMIUM };
  const which = process.platform === "win32" ? "where" : "which";
  for (const name of ["chromium", "chromium-browser", "google-chrome-stable", "google-chrome"]) {
    const r = spawnSync(which, [name], { encoding: "utf8" });
    if (r.status === 0 && r.stdout.trim()) return { executablePath: r.stdout.split(/\r?\n/)[0] };
  }
  return { channel: "chrome" };
}
const BROWSER = findBrowser();

const launchOpts = (headless) => ({
  ...BROWSER,
  headless,
  args: ["--disable-blink-features=AutomationControlled", "--autoplay-policy=no-user-gesture-required"],
});

export function hasState() {
  return fs.existsSync(STATE_FILE);
}

export async function saveState(ctx = context) {
  if (!ctx) return;
  const state = await ctx.storageState();
  fs.writeFileSync(STATE_FILE, JSON.stringify(state), { mode: 0o600 });
}

export async function getContext() {
  if (context) return context;
  browser = await chromium.launch(launchOpts(true));
  context = await browser.newContext({
    storageState: hasState() ? STATE_FILE : undefined,
    locale: "es-CL",
    viewport: { width: 1366, height: 900 },
  });
  context.setDefaultTimeout(30000);
  return context;
}

export async function closeContext() {
  try { await context?.close(); } catch {}
  try { await browser?.close(); } catch {}
  context = null;
  browser = null;
}

/** Abre una página, navega y verifica que la sesión siga activa. */
export async function openPage(url, { waitUntil = "domcontentloaded" } = {}) {
  const ctx = await getContext();
  const page = await ctx.newPage();
  try {
    await page.goto(assertAllowedUrl(url), { waitUntil });
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    if (isLoginUrl(page.url())) {
      throw new Error("SESION_EXPIRADA: no hay sesión activa. Ejecuta la herramienta inacap_login y inicia sesión en la ventana que se abre.");
    }
    return page;
  } catch (e) {
    await page.close().catch(() => {});
    throw e;
  }
}

/** Abre una ventana visible para que el usuario inicie sesión; guarda cookies al terminar. */
export async function interactiveLogin(timeoutMs = 5 * 60 * 1000) {
  const b = await chromium.launch(launchOpts(false));
  const ctx = await b.newContext({
    storageState: hasState() ? STATE_FILE : undefined,
    locale: "es-CL",
    viewport: null,
  });
  const page = await ctx.newPage();
  try {
    await page.goto(`${BASE}/my/`);
    await page.waitForURL(
      (u) => u.hostname === new URL(BASE).hostname && u.pathname.startsWith("/my") && !isLoginUrl(u.toString()),
      { timeout: timeoutMs },
    );
    await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
    await saveState(ctx);
  } finally {
    await b.close().catch(() => {});
  }
  await closeContext(); // se recrea con las cookies nuevas en la próxima llamada
}

/** Cookies en formato Netscape (para yt-dlp). */
export async function exportCookiesTxt() {
  const ctx = await getContext();
  const cookies = await ctx.cookies();
  const lines = ["# Netscape HTTP Cookie File"];
  for (const c of cookies) {
    lines.push([
      c.httpOnly ? `#HttpOnly_${c.domain}` : c.domain,
      c.domain.startsWith(".") ? "TRUE" : "FALSE",
      c.path,
      c.secure ? "TRUE" : "FALSE",
      c.expires > 0 ? Math.floor(c.expires) : 0,
      c.name,
      c.value,
    ].join("\t"));
  }
  const file = path.join(CACHE_DIR, "cookies.txt");
  fs.writeFileSync(file, lines.join("\n") + "\n", { mode: 0o600 });
  return file;
}

process.on("exit", () => { try { browser?.process()?.kill(); } catch {} });
