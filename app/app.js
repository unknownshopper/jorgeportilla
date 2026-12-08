/* ============================================================
   Bitácora de Campo — Campaña Portilla
   Captura offline-first: IndexedDB + cola de sincronización
   ============================================================ */

/* ---------- Configuración ----------
   Pegar aquí el endpoint de sincronización:
   - Google Apps Script (doPost): "https://script.google.com/.../exec"
   - Formspree: "https://formspree.io/f/xxxx"
   Si está vacío, los reportes se quedan en el teléfono y se
   respaldan con los botones CSV / JSON / WhatsApp. */
const SYNC_ENDPOINT = "";

const DB_NAME = "portilla-campo";
const STORE = "reportes";
const TIPOS = { dolencia: "🩹 Dolencia", escasez: "🪣 Escasez", inquietud: "💬 Inquietud", propuesta: "💡 Propuesta", contacto: "🤝 Contacto" };

const $ = (id) => document.getElementById(id);

/* ---------- IndexedDB ---------- */
function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id", autoIncrement: true });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx(mode, fn) {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const t = db.transaction(STORE, mode);
        const result = fn(t.objectStore(STORE));
        t.oncomplete = () => resolve(result?.result ?? result);
        t.onerror = () => reject(t.error);
      })
  );
}

const addRecord = (rec) =>
  openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const req = db.transaction(STORE, "readwrite").objectStore(STORE).add(rec);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      })
  );
const getAll = () => openDB().then((db) => new Promise((res, rej) => {
  const req = db.transaction(STORE, "readonly").objectStore(STORE).getAll();
  req.onsuccess = () => res(req.result);
  req.onerror = () => rej(req.error);
}));
const putRecord = (rec) => tx("readwrite", (s) => s.put(rec));
const delRecord = (id) => tx("readwrite", (s) => s.delete(id));

/* ---------- Perfil ---------- */
const profileCard = $("profileCard");
function loadProfile() {
  const name = localStorage.getItem("brigadista") || "";
  $("brigadistaInput").value = name;
  profileCard.hidden = Boolean(name);
}
$("saveProfileBtn").addEventListener("click", () => {
  const name = $("brigadistaInput").value.trim();
  if (!name) return;
  localStorage.setItem("brigadista", name);
  profileCard.hidden = true;
});

/* ---------- Tipo (selector segmentado) ---------- */
let tipoSel = "";
$("tipoSeg").addEventListener("click", (e) => {
  const btn = e.target.closest(".seg__opt");
  if (!btn) return;
  tipoSel = btn.dataset.tipo;
  document.querySelectorAll(".seg__opt").forEach((b) => b.classList.toggle("is-active", b === btn));
});

/* ---------- Ubicación y foto ---------- */
let geo = null;
let foto = null;
$("geoBtn").addEventListener("click", () => {
  if (!navigator.geolocation) return ($("geoHint").textContent = "Este teléfono no permite ubicación.");
  $("geoHint").textContent = "Buscando ubicación…";
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      geo = { lat: +pos.coords.latitude.toFixed(6), lng: +pos.coords.longitude.toFixed(6) };
      $("geoHint").textContent = `📍 ${geo.lat}, ${geo.lng}`;
    },
    () => ($("geoHint").textContent = "No se pudo obtener la ubicación."),
    { enableHighAccuracy: true, timeout: 15000 }
  );
});
$("foto").addEventListener("change", (e) => {
  foto = e.target.files[0] || null;
  $("fotoHint").textContent = foto ? `📷 ${foto.name}` : "";
});

/* ---------- Guardar reporte ---------- */
$("reportForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!tipoSel) return alert("Elige el tipo de registro.");
  const rec = {
    fecha: new Date().toISOString(),
    brigadista: localStorage.getItem("brigadista") || "sin nombre",
    tipo: tipoSel,
    localidad: $("localidad").value.trim(),
    tema: $("tema").value,
    descripcion: $("descripcion").value.trim(),
    vecino: $("vecino").value.trim(),
    telefono: $("telefono").value.trim(),
    geo,
    tiene_foto: Boolean(foto),
    foto_blob: foto || null,
    synced: 0,
  };
  await addRecord(rec);
  e.target.reset();
  tipoSel = "";
  geo = null;
  foto = null;
  document.querySelectorAll(".seg__opt").forEach((b) => b.classList.remove("is-active"));
  $("geoHint").textContent = "";
  $("fotoHint").textContent = "";
  await renderQueue();
  syncAll();
});

/* ---------- Cola ---------- */
async function renderQueue() {
  const recs = (await getAll()).sort((a, b) => b.id - a.id);
  const list = $("queueList");
  list.innerHTML = "";
  let pending = 0, synced = 0;
  for (const r of recs) {
    r.synced ? synced++ : pending++;
    const li = document.createElement("li");
    li.className = "queue__item";
    li.dataset.synced = r.synced;
    li.innerHTML = `
      <div class="queue__meta">
        <span class="queue__tipo">${TIPOS[r.tipo] || r.tipo}</span>
        <span class="queue__status ${r.synced ? "queue__status--ok" : ""}">${r.synced ? "✓ sincronizado" : "pendiente"}</span>
      </div>
      <p class="queue__desc"><strong>${r.localidad}</strong> · ${r.tema} — ${r.descripcion}</p>
      <div class="queue__foot">
        <span>${new Date(r.fecha).toLocaleString("es-MX", { dateStyle: "short", timeStyle: "short" })}${r.tiene_foto ? " · 📷" : ""}${r.geo ? " · 📍" : ""}</span>
        <button class="queue__del" data-id="${r.id}">eliminar</button>
      </div>`;
    list.appendChild(li);
  }
  $("queueCount").textContent = recs.length;
  $("queueEmpty").hidden = recs.length > 0;
  $("clearSyncedBtn").hidden = synced === 0;
  updateBadge(pending);
}
$("queueList").addEventListener("click", async (e) => {
  const btn = e.target.closest(".queue__del");
  if (btn && confirm("¿Eliminar este reporte?")) {
    await delRecord(Number(btn.dataset.id));
    renderQueue();
  }
});
$("clearSyncedBtn").addEventListener("click", async () => {
  for (const r of await getAll()) if (r.synced) await delRecord(r.id);
  renderQueue();
});

/* ---------- Estado de red ---------- */
function updateBadge(pending = null) {
  const badge = $("syncBadge");
  if (!navigator.onLine) {
    badge.dataset.state = "offline";
    badge.textContent = "sin señal";
    return;
  }
  if (pending === null) getAll().then((rs) => updateBadge(rs.filter((r) => !r.synced).length));
  else if (pending > 0) {
    badge.dataset.state = SYNC_ENDPOINT ? "pending" : "offline";
    badge.textContent = `${pending} pendiente${pending > 1 ? "s" : ""}`;
  } else {
    badge.dataset.state = "synced";
    badge.textContent = SYNC_ENDPOINT ? "al día" : "local";
  }
}

/* ---------- Sincronización ---------- */
let syncing = false;
async function syncAll() {
  if (syncing || !navigator.onLine || !SYNC_ENDPOINT) return updateBadge();
  syncing = true;
  const pendientes = (await getAll()).filter((r) => !r.synced);
  let ok = 0;
  for (const r of pendientes) {
    try {
      const payload = { ...r, foto_blob: undefined };
      const isFormspree = SYNC_ENDPOINT.includes("formspree");
      const res = await fetch(SYNC_ENDPOINT, {
        method: "POST",
        headers: isFormspree ? { Accept: "application/json" } : { "Content-Type": "text/plain;charset=utf-8" },
        body: isFormspree ? new URLSearchParams(payload).toString() : JSON.stringify(payload),
      });
      if (res.ok) {
        r.synced = 1;
        await putRecord(r);
        ok++;
      }
    } catch { /* se reintenta después */ }
  }
  syncing = false;
  $("syncMsg").textContent = ok ? `${ok} reporte${ok > 1 ? "s" : ""} enviado${ok > 1 ? "s" : ""}.` : "";
  renderQueue();
}
$("syncNowBtn").addEventListener("click", () => {
  if (!SYNC_ENDPOINT) {
    $("syncMsg").textContent = "Sin endpoint configurado — usa CSV, JSON o WhatsApp para respaldar.";
  }
  syncAll();
});
window.addEventListener("online", syncAll);
window.addEventListener("offline", () => updateBadge());

/* ---------- Exportación ---------- */
function download(name, text, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}
const stamp = () => new Date().toISOString().slice(0, 10);

$("exportJsonBtn").addEventListener("click", async () => {
  const recs = (await getAll()).map(({ foto_blob, ...r }) => r);
  download(`bitacora-${stamp()}.json`, JSON.stringify(recs, null, 2), "application/json");
});
$("exportCsvBtn").addEventListener("click", async () => {
  const recs = await getAll();
  const cols = ["id", "fecha", "brigadista", "tipo", "localidad", "tema", "descripcion", "vecino", "telefono", "lat", "lng", "tiene_foto", "synced"];
  const esc = (v) => `"${String(v ?? "").replaceAll('"', '""')}"`;
  const rows = [cols.join(",")].concat(
    recs.map((r) => cols.map((c) => esc(c === "lat" ? r.geo?.lat : c === "lng" ? r.geo?.lng : r[c])).join(","))
  );
  download(`bitacora-${stamp()}.csv`, "﻿" + rows.join("\n"), "text/csv");
});
$("waBtn").addEventListener("click", async () => {
  const recs = await getAll();
  const hoy = recs.filter((r) => r.fecha.slice(0, 10) === stamp());
  const porTipo = Object.keys(TIPOS)
    .map((t) => `${TIPOS[t]}: ${hoy.filter((r) => r.tipo === t).length}`)
    .join("\n");
  const pend = recs.filter((r) => !r.synced).length;
  const text = `📋 Bitácora ${stamp()} — ${localStorage.getItem("brigadista") || ""}\nReportes de hoy: ${hoy.length}\n${porTipo}\nPendientes de sincronizar: ${pend}`;
  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank");
});

/* ---------- Inicio ---------- */
loadProfile();
renderQueue();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
