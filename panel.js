/* ============================================================
   Panel de Escucha — consolida los reportes de la bitácora
   Fuentes: IndexedDB local de la app · archivos CSV/JSON
   exportados por brigadistas · URL remota opcional
   ============================================================ */

const DB_PANEL = "portilla-panel";
const STORE_PANEL = "registros";
const DB_APP = "portilla-campo"; // base de datos de la app de captura
const TIPOS = { dolencia: "🩹 Dolencia", escasez: "🪣 Escasez", inquietud: "💬 Inquietud", propuesta: "💡 Propuesta", contacto: "🤝 Contacto" };

const $ = (id) => document.getElementById(id);
const norm = (v) => String(v ?? "").trim().replace(/\s+/g, " ");
const keyOf = (r) => `${norm(r.brigadista).toLowerCase()}|${r.fecha}|${norm(r.localidad).toLowerCase()}|${norm(r.descripcion).toLowerCase().slice(0, 80)}`;

/* ---------- IndexedDB (panel) ---------- */
function openPanelDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_PANEL, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE_PANEL, { keyPath: "key" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
const panelGetAll = () => openPanelDB().then((db) => new Promise((res, rej) => {
  const req = db.transaction(STORE_PANEL, "readonly").objectStore(STORE_PANEL).getAll();
  req.onsuccess = () => res(req.result);
  req.onerror = () => rej(req.error);
}));
async function panelPutMany(recs) {
  const db = await openPanelDB();
  return new Promise((res, rej) => {
    const t = db.transaction(STORE_PANEL, "readwrite");
    recs.forEach((r) => t.objectStore(STORE_PANEL).put(r));
    t.oncomplete = res;
    t.onerror = () => rej(t.error);
  });
}
const panelClear = () => openPanelDB().then((db) => new Promise((res, rej) => {
  const t = db.transaction(STORE_PANEL, "readwrite");
  t.objectStore(STORE_PANEL).clear();
  t.oncomplete = res;
  t.onerror = () => rej(t.error);
}));

/* ---------- Normalización de registros ---------- */
function normalize(r) {
  const lat = r.geo?.lat ?? r.lat ?? null;
  const lng = r.geo?.lng ?? r.lng ?? null;
  return {
    fecha: r.fecha || "",
    brigadista: norm(r.brigadista) || "sin nombre",
    tipo: r.tipo || "otro",
    localidad: norm(r.localidad),
    tema: r.tema || "otro",
    descripcion: norm(r.descripcion),
    vecino: norm(r.vecino),
    telefono: norm(r.telefono),
    lat: lat === "" ? null : lat,
    lng: lng === "" ? null : lng,
    tiene_foto: Boolean(r.tiene_foto),
  };
}

/* ---------- Importadores ---------- */
async function importRecords(rawList) {
  const recs = rawList.map(normalize).map((r) => ({ ...r, key: keyOf(r) }));
  await panelPutMany(recs);
  $("sourceMsg").textContent = `${recs.length} registro${recs.length !== 1 ? "s" : ""} procesado${recs.length !== 1 ? "s" : ""} (duplicados se fusionan solos).`;
  render();
}

function parseCSV(text) {
  const rows = [];
  let row = [], field = "", inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQ = false;
      } else field += c;
    } else if (c === '"') inQ = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((v) => v !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((v) => v !== "")) rows.push(row);
  if (rows.length < 2) return [];
  const cols = rows[0].map((h) => h.replace(/^﻿/, "").trim());
  return rows.slice(1).map((r) => Object.fromEntries(cols.map((c, i) => [c, r[i] ?? ""])));
}

$("importFiles").addEventListener("change", async (e) => {
  for (const file of e.target.files) {
    const text = await file.text();
    try {
      const data = file.name.endsWith(".csv") ? parseCSV(text) : JSON.parse(text);
      await importRecords(Array.isArray(data) ? data : [data]);
    } catch {
      $("sourceMsg").textContent = `No pude leer ${file.name} — ¿es CSV o JSON de la app?`;
    }
  }
  e.target.value = "";
});

/* ---------- Este teléfono (base de la app) ---------- */
$("loadLocalBtn").addEventListener("click", async () => {
  try {
    const db = await new Promise((res, rej) => {
      const req = indexedDB.open(DB_APP, 1);
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
      req.onupgradeneeded = () => { req.transaction.abort(); rej(new Error("sin datos")); };
    });
    const recs = await new Promise((res, rej) => {
      const req = db.transaction("reportes", "readonly").objectStore("reportes").getAll();
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
    });
    if (!recs.length) return ($("sourceMsg").textContent = "Este teléfono no tiene reportes en la app.");
    await importRecords(recs);
  } catch {
    $("sourceMsg").textContent = "Este teléfono no tiene la base de la app todavía.";
  }
});

/* ---------- URL remota ---------- */
$("remoteUrl").value = localStorage.getItem("panel_remote_url") || "";
$("saveRemoteBtn").addEventListener("click", () => {
  localStorage.setItem("panel_remote_url", $("remoteUrl").value.trim());
  $("sourceMsg").textContent = "URL guardada en este navegador.";
});
$("loadRemoteBtn").addEventListener("click", async () => {
  const url = $("remoteUrl").value.trim();
  if (!url) return ($("sourceMsg").textContent = "Pega primero la URL remota y guárdala.");
  $("sourceMsg").textContent = "Descargando…";
  try {
    const res = await fetch(url);
    const text = await res.text();
    const data = text.trimStart().startsWith("[") || text.trimStart().startsWith("{") ? JSON.parse(text) : parseCSV(text);
    await importRecords(Array.isArray(data) ? data : [data]);
  } catch {
    $("sourceMsg").textContent = "No se pudo descargar o leer la URL remota.";
  }
});

/* ---------- Vaciar ---------- */
$("clearBtn").addEventListener("click", async () => {
  if (confirm("¿Vaciar todos los registros consolidados en este navegador?")) {
    await panelClear();
    render();
  }
});

/* ---------- Filtros ---------- */
const filters = { q: "", tipo: "", tema: "", colonia: "" };
for (const [id, k] of [["fBuscar", "q"], ["fTipo", "tipo"], ["fTema", "tema"], ["fColonia", "colonia"]]) {
  $(id).addEventListener("input", (e) => { filters[k] = e.target.value.toLowerCase(); render(); });
}

/* ---------- Render ---------- */
const countBy = (recs, fn) => recs.reduce((m, r) => { const k = fn(r) || "—"; m[k] = (m[k] || 0) + 1; return m; }, {});
const topEntries = (obj, n = 10) => Object.entries(obj).sort((a, b) => b[1] - a[1]).slice(0, n);

function renderBars(el, entries) {
  if (!entries.length) {
    el.innerHTML = `<p class="bars__empty">Sin datos.</p>`;
    return;
  }
  const max = entries[0][1];
  el.innerHTML = entries.map(([label, n]) => `
    <div class="bars__row">
      <span class="bars__label" title="${label}">${label}</span>
      <div class="bars__track"><div class="bars__fill" style="width:${(n / max) * 100}%"></div></div>
      <span class="bars__num">${n}</span>
    </div>`).join("");
}

async function render() {
  const recs = (await panelGetAll()).sort((a, b) => (b.fecha || "").localeCompare(a.fecha || ""));
  const hoy = new Date().toISOString().slice(0, 10);
  const hace7 = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);

  // Cifras
  const porColonia = countBy(recs, (r) => r.localidad);
  const topColonia = Object.entries(porColonia).sort((a, b) => b[1] - a[1])[0];
  $("statTotal").textContent = recs.length;
  $("statBrig").textContent = `${new Set(recs.map((r) => r.brigadista)).size} brigadistas`;
  $("statHoy").textContent = recs.filter((r) => r.fecha?.slice(0, 10) === hoy).length;
  $("statSemana").textContent = `${recs.filter((r) => r.fecha?.slice(0, 10) >= hace7).length} esta semana`;
  $("statColonias").textContent = Object.keys(porColonia).length;
  $("statTop").textContent = topColonia ? `${topColonia[0]} (${topColonia[1]})` : "— la más reportada";

  // Gráficas
  renderBars($("chartTipo"), topEntries(countBy(recs, (r) => TIPOS[r.tipo] || r.tipo)));
  renderBars($("chartTema"), topEntries(countBy(recs, (r) => r.tema)));
  renderBars($("chartColonia"), topEntries(porColonia));
  const porDia = {};
  for (let i = 13; i >= 0; i--) porDia[new Date(Date.now() - i * 864e5).toISOString().slice(5, 10)] = 0;
  recs.forEach((r) => { const d = r.fecha?.slice(5, 10); if (d in porDia) porDia[d]++; });
  renderBars($("chartDias"), Object.entries(porDia));

  // Opciones de filtros
  for (const [sel, values] of [
    ["fTipo", Object.keys(TIPOS)],
    ["fTema", [...new Set(recs.map((r) => r.tema))].sort()],
    ["fColonia", Object.keys(porColonia).sort()],
  ]) {
    const el = $(sel);
    const cur = el.value;
    el.innerHTML = el.options[0].outerHTML + values.map((v) => `<option value="${v}">${TIPOS[v] || v}</option>`).join("");
    el.value = cur;
  }

  // Tabla filtrada
  const filtrados = recs.filter((r) => {
    const texto = `${r.descripcion} ${r.localidad} ${r.vecino} ${r.brigadista}`.toLowerCase();
    return (!filters.q || texto.includes(filters.q)) &&
      (!filters.tipo || r.tipo === filters.tipo) &&
      (!filters.tema || r.tema === filters.tema) &&
      (!filters.colonia || r.localidad === filters.colonia);
  });
  $("regCount").textContent = filtrados.length;
  $("tableEmpty").hidden = filtrados.length > 0;
  $("tableBody").innerHTML = filtrados.map((r) => `
    <tr>
      <td style="white-space:nowrap">${r.fecha ? new Date(r.fecha).toLocaleString("es-MX", { dateStyle: "short", timeStyle: "short" }) : "—"}</td>
      <td><span class="tag">${TIPOS[r.tipo] || r.tipo}</span></td>
      <td>${r.localidad || "—"}</td>
      <td>${r.tema || "—"}</td>
      <td class="desc">${r.descripcion || ""}</td>
      <td>${[r.vecino, r.telefono].filter(Boolean).join("<br>") || "—"}</td>
      <td>${r.brigadista || "—"}</td>
    </tr>`).join("");
}

/* ---------- Exportar consolidado ---------- */
function download(name, text, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}
const stamp = () => new Date().toISOString().slice(0, 10);

$("expJsonBtn").addEventListener("click", async () => {
  const recs = await panelGetAll();
  download(`consolidado-${stamp()}.json`, JSON.stringify(recs, null, 2), "application/json");
});
$("expCsvBtn").addEventListener("click", async () => {
  const recs = await panelGetAll();
  const cols = ["fecha", "brigadista", "tipo", "localidad", "tema", "descripcion", "vecino", "telefono", "lat", "lng", "tiene_foto"];
  const esc = (v) => `"${String(v ?? "").replaceAll('"', '""')}"`;
  const rows = [cols.join(",")].concat(recs.map((r) => cols.map((c) => esc(r[c])).join(",")));
  download(`consolidado-${stamp()}.csv`, "﻿" + rows.join("\n"), "text/csv");
});

/* ---------- Inicio ---------- */
render();
