// Lectura de Moodle: cursos, contenidos, páginas. Todo es de solo lectura.
import { BASE, openPage, getContext, saveState, assertAllowedUrl } from "./session.js";
import { extractFile } from "./files.js";

/** Llama a un servicio AJAX de Moodle desde dentro de una página autenticada. */
async function ajax(page, methodname, args) {
  return page.evaluate(async ({ methodname, args }) => {
    const sesskey = window.M?.cfg?.sesskey;
    if (!sesskey) throw new Error("sin sesskey (¿la página no es de Moodle?)");
    const r = await fetch(`/lib/ajax/service.php?sesskey=${sesskey}&info=${methodname}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify([{ index: 0, methodname, args }]),
    });
    const j = await r.json();
    if (j[0]?.error) throw new Error(j[0].exception?.message || "error AJAX");
    return j[0].data;
  }, { methodname, args });
}

export async function status() {
  const page = await openPage(`${BASE}/my/`);
  try {
    const info = await page.evaluate(() => ({
      title: document.title,
      user: document.querySelector(".usermenu img")?.alt?.replace(/^Imagen de /, "") || document.querySelector(".usermenu .userbutton")?.textContent?.trim() || null,
      url: location.href,
    }));
    await saveState();
    return info;
  } finally { await page.close(); }
}

export async function listCourses(classification = "all") {
  const page = await openPage(`${BASE}/my/`);
  try {
    const data = await ajax(page, "core_course_get_enrolled_courses_by_timeline_classification", {
      offset: 0, limit: 0, classification, sort: "fullname", customfieldname: "", customfieldvalue: "",
    });
    await saveState();
    return data.courses.map((c) => ({
      id: c.id,
      nombre: c.fullname,
      corto: c.shortname,
      progreso: c.progress ?? null,
      fin: c.enddate ? new Date(c.enddate * 1000).toISOString().slice(0, 10) : null,
      url: c.viewurl,
    }));
  } finally { await page.close(); }
}

export async function upcoming(days = 30, limit = 50) {
  const page = await openPage(`${BASE}/my/`);
  try {
    const now = Math.floor(Date.now() / 1000);
    const data = await ajax(page, "core_calendar_get_action_events_by_timesort", {
      timesortfrom: now - 7 * 86400, timesortto: now + days * 86400, limitnum: limit, limittononsuspendedevents: true,
    });
    return data.events.map((e) => ({
      nombre: e.name,
      curso: e.course?.fullname,
      fecha: new Date(e.timesort * 1000).toLocaleString("es-CL", { timeZone: "America/Santiago" }),
      accion: e.action?.name || null,
      url: e.url,
    }));
  } finally { await page.close(); }
}

export async function courseContents(courseId) {
  const page = await openPage(`${BASE}/course/view.php?id=${Number(courseId)}`);
  try {
    const out = await page.evaluate(() => {
      const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
      const h1 = document.querySelector("h1");
      const title = clean(h1?.firstChild?.textContent) || clean(h1?.textContent) || document.title;
      const docente = clean(h1?.textContent).match(/Docente:\s*(.*)$/)?.[1];
      let sections = [...document.querySelectorAll("#region-main li.section")]
        .filter((s, i, arr) => !arr.some((o) => o !== s && o.contains(s)));
      const parseActivity = (a) => {
        const link = a.querySelector("a.aalink, .activityname a, a[href*='/mod/']");
        const mod = ([...a.classList].find((c) => c.startsWith("modtype_")) || "").replace("modtype_", "");
        return {
          tipo: mod,
          nombre: clean(link?.querySelector(".instancename")?.firstChild?.textContent || link?.textContent),
          url: link?.href || null,
          descripcion: clean(a.querySelector(".contentafterlink, .description, .activity-description")?.textContent) || undefined,
          estado: clean(a.querySelector(".completion-dropdown button, [data-region='completion-info']")?.textContent).match(/^(Hecho|Pendiente de hacer|Por hacer)/)?.[1] || undefined,
        };
      };
      if (!sections.length) {
        return { title, docente, secciones: [{ nombre: "(sin secciones detectadas)", actividades: [...document.querySelectorAll("a[href*='/mod/']")].map((l) => ({ nombre: clean(l.textContent), url: l.href })) }] };
      }
      return {
        title,
        docente,
        secciones: sections.map((s) => ({
          nombre: clean(s.getAttribute("data-sectionname") || s.querySelector(".sectionname, h3")?.textContent).replace(/^Seleccionar sección\s*/, "").split(/ Colapsar| Expandir/)[0],
          resumen: clean(s.querySelector(".summarytext, .course-description-item, .summary")?.textContent) || undefined,
          actividades: [...s.querySelectorAll("li.activity, .activity")].filter((a, i, arr) => !arr.some((o) => o !== a && o.contains(a))).map(parseActivity).filter((a) => a.nombre || a.url),
        })).filter((s) => s.nombre || s.actividades.length),
      };
    });
    await saveState();
    return out;
  } finally { await page.close(); }
}

/**
 * Lee cualquier URL de INACAP. Si es un archivo (PDF, docx...) lo descarga y extrae texto;
 * si es HTML devuelve el texto principal, enlaces útiles y medios incrustados.
 */
export async function readUrl(url, maxChars = 20000) {
  const ctx = await getContext();
  const safe = assertAllowedUrl(url);
  // ¿Es un archivo? Se pide sin renderizar para mirar content-type (comparte cookies con el contexto).
  const head = await ctx.request.get(safe, { maxRedirects: 10, timeout: 60000 });
  const ctype = head.headers()["content-type"] || "";
  if (head.url().includes("adfs.") || /\/login\//.test(head.url())) {
    throw new Error("SESION_EXPIRADA: ejecuta inacap_login.");
  }
  if (!ctype.includes("text/html")) {
    const body = await head.body();
    return { tipo: "archivo", ...(await extractFile(body, head.url(), ctype, maxChars)) };
  }
  const page = await openPage(safe);
  try {
    await settle(page);
    const lessons = await page.evaluate(() => [...new Set([...document.querySelectorAll("a[href*='#/lessons/']")].map((a) => a.getAttribute("href")))]);
    if (lessons.length) return { ...(await readLessons(page, lessons, maxChars)), origen: safe };
    const data = await page.evaluate(() => {
      const clean = (s) => (s || "").replace(/\n{3,}/g, "\n\n").replace(/[ \t]+/g, " ").trim();
      const main = document.querySelector("#region-main") || document.querySelector("main") || document.body;
      const links = [...main.querySelectorAll("a[href]")]
        .map((a) => ({ texto: clean(a.textContent).slice(0, 120), url: a.href, externo: !!a.closest(".urlworkaround, .resourceworkaround, .box.py-3.generalbox") || undefined }))
        .filter((l) => l.texto && (l.externo || /pluginfile|\/mod\/|\.pdf|\.docx?|\.pptx?|\.xlsx?|youtu|vimeo|kaltura|panopto|zoom|teams|drive\.google/i.test(l.url)));
      const media = [...main.querySelectorAll("video, audio, video source, iframe")]
        .map((m) => ({ etiqueta: m.tagName.toLowerCase(), src: m.currentSrc || m.src || m.getAttribute("src") }))
        .filter((m) => m.src);
      return { titulo: document.title, texto: clean(main.innerText), links, media };
    });
    await saveState();
    // Un recurso "archivo" que muestra una página intermedia: seguir el enlace al archivo.
    const file = /\/mod\/resource\//.test(safe) && data.links.find((l) => /pluginfile\.php/.test(l.url));
    if (file) return { ...(await readUrl(file.url, maxChars)), origen: safe };
    const truncado = data.texto.length > maxChars;
    return { tipo: "pagina", url: page.url(), titulo: data.titulo, texto: data.texto.slice(0, maxChars), truncado, links: dedupe(data.links), media: data.media };
  } finally { await page.close(); }
}

/** Recorre un curso interactivo tipo Rise (#/lessons/<id>): texto y medios de cada lección. */
async function readLessons(page, hrefs, maxChars) {
  const sniffed = new Set();
  page.on("response", (r) => { if (/\.(m3u8|mpd|mp4|webm|mp3)(\?|$)/i.test(r.url()) || /^(video|audio)\//.test(r.headers()["content-type"] || "")) sniffed.add(r.url()); });
  const base = page.url().split("#")[0];
  const lecciones = [];
  for (const href of hrefs) {
    sniffed.clear();
    await page.evaluate((h) => { location.hash = h.replace(/^.*#/, "#"); }, href);
    await page.waitForTimeout(1200);
    await settle(page);
    const item = await page.evaluate(() => {
      const clean = (t) => (t || "").replace(/\n{3,}/g, "\n\n").replace(/[ \t]+/g, " ").trim();
      const main = document.querySelector("main, [role=main], .lesson-main, #app") || document.body;
      const nav = document.querySelector("nav, .nav-sidebar, [class*=sidebar]");
      const txt = clean(main.innerText);
      const media = [...document.querySelectorAll("video, audio, video source, iframe")].map((m) => ({ etiqueta: m.tagName.toLowerCase(), src: m.currentSrc || m.src || m.getAttribute("src") })).filter((m) => m.src);
      const embeds = [...document.querySelectorAll("[data-src], [data-video-url], [class*=video] a[href], a[href*='vimeo'], a[href*='youtu']")].map((e) => e.getAttribute("data-src") || e.getAttribute("data-video-url") || e.href).filter(Boolean);
      return { titulo: clean(document.querySelector("h1, h2")?.textContent), texto: txt, media, embeds };
    });
    for (const f of page.frames().filter((f) => f !== page.mainFrame())) {
      const t = await f.evaluate(() => document.body?.innerText?.replace(/\n{3,}/g, "\n\n").trim() || "").catch(() => "");
      if (t.length > 80) item.texto += `\n\n--- iframe ${f.url().slice(0, 100)} ---\n${t}`;
    }
    lecciones.push({ ruta: href, ...item, flujos_red: [...sniffed] });
  }
  await saveState();
  let budget = maxChars;
  for (const l of lecciones) { l.texto = l.texto.slice(0, Math.max(500, Math.floor(budget / lecciones.length))); }
  return { tipo: "curso_interactivo", url: base, titulo: await page.title(), lecciones };
}

/** Espera a que una SPA (Rise/Storyline/H5P) renderice: recorre con scroll y espera a que el texto se estabilice. */
async function settle(page) {
  const size = () => page.evaluate(() => document.body?.innerText.length || 0).catch(() => 0);
  let prev = -1;
  for (let i = 0; i < 12; i++) {
    await page.evaluate(() => {
      const sc = [document.scrollingElement, ...document.querySelectorAll("*")].find((e) => e && e.scrollHeight > e.clientHeight + 200 && /auto|scroll/.test(getComputedStyle(e).overflowY || "scroll"));
      (sc || document.scrollingElement)?.scrollBy(0, 1500);
    }).catch(() => {});
    await page.waitForTimeout(700);
    const cur = await size();
    if (cur > 150 && cur === prev && i >= 3) break;
    prev = cur;
  }
  await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
}

function dedupe(list) {
  const seen = new Set();
  return list.filter((l) => (seen.has(l.url) ? false : seen.add(l.url)));
}
