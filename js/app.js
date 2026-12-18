import { initializeApp } from "https://www.gstatic.com/firebasejs/11.1.0/firebase-app.js";
import { getAuth, signInAnonymously, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.1.0/firebase-auth.js";
import {
  initializeFirestore, getFirestore, persistentLocalCache, persistentMultipleTabManager,
  doc, getDoc, setDoc, updateDoc, collection, query, where, onSnapshot,
  writeBatch, serverTimestamp,
} from "https://www.gstatic.com/firebasejs/11.1.0/firebase-firestore.js";
import { firebaseConfig, bebidasIniciales, ZONA, SEGUNDOS_DESHACER } from "./config.js";

/* ---------- Firebase ---------- */
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
let fs;
try {
  fs = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
} catch (e) {
  fs = getFirestore(app);
}

/* ---------- Utilidades ---------- */
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const eur = (n) => (+n || 0).toLocaleString("es-ES", { style: "currency", currency: "EUR" });
const aleatorio = (bytes) => {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return btoa(String.fromCharCode(...a)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const nuevoToken = () => aleatorio(18); // 144 bits
const nuevoId = () => aleatorio(8).replace(/[-_]/g, "x");
const diaDe = (d) => d.toLocaleDateString("sv-SE", { timeZone: ZONA }); // AAAA-MM-DD
const hoy = () => diaDe(new Date());
const fmtDia = (s) => new Date(s + "T12:00:00").toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long" });
const fmtHora = (d) => d.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit", timeZone: ZONA });
const base = () => location.origin + location.pathname;
const enlaceDe = (token) => base() + "?t=" + encodeURIComponent(token);
const porOrden = (a, b) => (a.order ?? 0) - (b.order ?? 0) || String(a.name).localeCompare(String(b.name), "es");

/* ---------- Estado ---------- */
const S = {
  uid: null, token: null, pid: null, role: null,
  members: {}, seasons: {}, season: null, drinks: {}, taps: [],
  vista: "me", dia: "todos", hPersona: "todos",
  subs: {}, tapsKey: "",
};
const esAdmin = () => S.role === "admin";
const yo = () => S.members[S.pid];
const miembros = () => Object.entries(S.members).map(([id, m]) => ({ id, ...m })).sort(porOrden);
const activos = () => miembros().filter((m) => m.active !== false);
const bebidas = () => Object.entries(S.drinks).map(([id, d]) => ({ id, ...d })).sort(porOrden);
const bebidasVisibles = () => bebidas().filter((d) => !d.hidden);
const hijosDe = (pid) => miembros().filter((m) => m.payer === pid && m.id !== pid);
const pagador = (m) => (m.payer && S.members[m.payer] ? m.payer : m.id);
const precio = (did) => +(S.drinks[did]?.price) || 0;
const validos = () => S.taps.filter((t) => !t.undone);
const nombre = (pid) => S.members[pid]?.name ?? "¿?";

/* ---------- URL y token ---------- */
const url = new URL(location.href);
const modoSetup = url.searchParams.has("setup");
S.token = url.searchParams.get("t");
try {
  if (S.token) localStorage.setItem("cd-token", S.token);
  else S.token = localStorage.getItem("cd-token");
} catch (e) { /* sin almacenamiento: vale con la URL */ }
// El token se queda en la URL para que "Añadir a pantalla de inicio" lo conserve.
if (S.token && !url.searchParams.get("t") && !modoSetup) {
  url.searchParams.set("t", S.token);
  history.replaceState(null, "", url);
}

/* ---------- Vistas ---------- */
function mostrar(v) {
  document.querySelectorAll(".vista").forEach((s) => (s.hidden = s.id !== "v-" + v));
  document.querySelectorAll("#pestanas button").forEach((b) => b.classList.toggle("on", b.dataset.v === v));
  if (["me", "cuentas", "historial", "ajustes"].includes(v)) S.vista = v;
}
function fallo(texto) {
  $("#error-texto").textContent = texto;
  mostrar("error");
}

let toastTimer = null;
function toast(texto, boton, accion, ms = 3000) {
  const t = $("#toast"), b = $("#toast-btn");
  $("#toast-texto").textContent = texto;
  b.hidden = !boton;
  b.textContent = boton || "";
  b.onclick = boton ? () => { ocultar(); accion(); } : null;
  t.hidden = false;
  clearTimeout(toastTimer);
  const ocultar = () => { t.hidden = true; clearTimeout(toastTimer); };
  toastTimer = setTimeout(ocultar, ms);
}

/* ---------- Arranque ---------- */
mostrar("cargando");
let arrancado = false;
onAuthStateChanged(auth, (user) => {
  if (!user) {
    signInAnonymously(auth).catch((e) => fallo("No se pudo conectar (" + e.code + "). Revisa la conexión."));
    return;
  }
  if (arrancado) return;
  arrancado = true;
  S.uid = user.uid;
  (modoSetup ? setup() : entrar()).catch((e) => {
    console.error(e);
    fallo("No se pudo cargar (" + (e.code || e.message) + ").");
  });
});

async function entrar() {
  if (!S.token) return mostrar("sinqr");
  try {
    await setDoc(doc(fs, "sessions", S.uid), { token: S.token });
  } catch (e) {
    if (e.code === "permission-denied") return mostrar("revocado");
    throw e;
  }
  const k = await getDoc(doc(fs, "keys", S.token));
  if (!k.exists()) return mostrar("revocado");
  S.pid = k.data().pid;
  S.role = k.data().role;
  if (esAdmin()) $("#pestanas").hidden = false;
  escuchar();
  pistaInstalar();
}

/* ---------- Suscripciones ---------- */
function escuchar() {
  const errorLectura = (e) => {
    console.error(e);
    if (e.code === "permission-denied") mostrar("revocado");
  };

  S.subs.members = onSnapshot(collection(fs, "members"), (snap) => {
    S.members = {};
    snap.forEach((d) => (S.members[d.id] = d.data()));
    if (!yo() || yo().active === false) return mostrar("revocado");
    suscribirToques();
    pintar();
  }, errorLectura);

  const qTemp = esAdmin() ? collection(fs, "seasons") : query(collection(fs, "seasons"), where("active", "==", true));
  S.subs.seasons = onSnapshot(qTemp, (snap) => {
    S.seasons = {};
    snap.forEach((d) => (S.seasons[d.id] = d.data()));
    const act = Object.entries(S.seasons)
      .filter(([, s]) => s.active)
      .sort((a, b) => (b[1].year ?? 0) - (a[1].year ?? 0))[0];
    const nueva = act ? act[0] : null;
    if (nueva !== S.season) {
      S.season = nueva;
      suscribirTemporada();
    }
    pintar();
  }, errorLectura);
}

function suscribirTemporada() {
  S.subs.drinks?.();
  S.subs.taps?.();
  S.drinks = {};
  S.taps = [];
  S.tapsKey = "";
  if (!S.season) return pintar();
  S.subs.drinks = onSnapshot(collection(fs, "seasons", S.season, "drinks"), (snap) => {
    S.drinks = {};
    snap.forEach((d) => (S.drinks[d.id] = d.data()));
    pintar();
  });
  suscribirToques();
}

// Los admins leen todos los toques; cada persona solo los suyos y los de sus hijos.
function suscribirToques() {
  if (!S.season || !S.pid) return;
  const pids = esAdmin() ? ["*"] : [S.pid, ...hijosDe(S.pid).map((m) => m.id)].slice(0, 30);
  const key = S.season + "|" + pids.join(",");
  if (key === S.tapsKey) return;
  S.tapsKey = key;
  S.subs.taps?.();
  const col = collection(fs, "seasons", S.season, "taps");
  const q = esAdmin() ? col : query(col, where("pid", "in", pids));
  S.subs.taps = onSnapshot(q, (snap) => {
    S.taps = snap.docs.map((d) => {
      const x = d.data({ serverTimestamps: "estimate" });
      const fecha = x.ts?.toDate?.() ?? new Date();
      return { id: d.id, ...x, fecha, dia: diaDe(fecha) };
    }).sort((a, b) => b.fecha - a.fecha);
    pintar();
  });
}

/* ---------- Pintado ---------- */
function pintar() {
  if (!S.pid || !yo()) return;
  const temp = S.season ? S.seasons[S.season] : null;
  $("#temporada").textContent = temp ? temp.name : "";
  $("#saludo").textContent = "Hola, " + yo().name + (esAdmin() ? " · admin" : "");
  if (document.querySelector("#v-cargando:not([hidden])")) mostrar("me");
  pintarMe();
  if (esAdmin()) {
    pintarCuentas();
    pintarHistorial();
    pintarAjustes();
  }
}

function cuenta(pid, filtroDia) {
  const lista = validos().filter((t) => t.pid === pid && (!filtroDia || t.dia === filtroDia));
  return { n: lista.length, eur: lista.reduce((s, t) => s + precio(t.did), 0), lista };
}

function pintarMe() {
  const box = $("#me-botones");
  if (!S.season) {
    box.innerHTML = '<div class="tarjeta">No hay ninguna temporada activa. Un admin tiene que crearla.</div>';
    $("#me-resumen").innerHTML = $("#me-hijos").innerHTML = $("#me-ultimas").innerHTML = "";
    return;
  }
  const lista = bebidasVisibles();
  const d = hoy();
  const hoyMio = cuenta(S.pid, d).lista;
  box.innerHTML = lista.length
    ? lista.map((b) => {
        const n = hoyMio.filter((t) => t.did === b.id).length;
        return `<button class="bebida" data-did="${esc(b.id)}" aria-label="Apuntar una ${esc(b.name)}">
          <span class="n">${n}</span><span class="nm">${esc(b.name)}</span>
          <span class="pr">${precio(b.id) ? eur(precio(b.id)) : "Sin precio aún"}</span>
          <span class="mas" aria-hidden="true">+</span></button>`;
      }).join("") + '<p class="leyenda" style="grid-column:1/-1">El número es lo que llevas hoy.</p>'
    : '<div class="tarjeta">Todavía no hay bebidas en esta temporada.</div>';

  const h = cuenta(S.pid, d), t = cuenta(S.pid);
  const hijos = hijosDe(S.pid);
  const totalHijos = hijos.reduce((s, m) => s + cuenta(m.id).eur, 0);
  $("#me-resumen").innerHTML =
    `<div><small>Hoy</small><b>${h.n}</b><small>${eur(h.eur)}</small></div>
     <div><small>Toda la temporada</small><b>${t.n}</b><small>${eur(t.eur)}</small></div>
     <div class="total"><small>Te toca pagar</small><b>${eur(t.eur + totalHijos)}</b>${hijos.length ? "<small>con lo de tus hijos</small>" : ""}</div>`;

  $("#me-hijos").innerHTML = hijos.length
    ? `<h2>Lo de tus hijos</h2><ul class="lista tarjeta">${hijos.map((m) => {
        const c = cuenta(m.id), ch = cuenta(m.id, d);
        return `<li><span>${esc(m.name)}</span><span>hoy ${ch.n} · temporada ${c.n} · <b>${eur(c.eur)}</b></span></li>`;
      }).join("")}</ul>`
    : "";

  const ult = validos().filter((x) => x.pid === S.pid).slice(0, 6);
  $("#me-ultimas").innerHTML = ult.length
    ? `<h2>Lo último que te has apuntado</h2><ul class="lista tarjeta">${ult.map((x) =>
        `<li><span>${esc(S.drinks[x.did]?.name ?? "Bebida")}</span><small>${x.dia === d ? "hoy" : esc(fmtDia(x.dia))}, ${fmtHora(x.fecha)}</small></li>`).join("")}</ul>`
    : "";
}

/* ---------- Apuntarse una bebida ---------- */
const enfriando = new Set();
$("#me-botones").addEventListener("click", (e) => {
  const b = e.target.closest(".bebida");
  if (!b) return;
  const did = b.dataset.did;
  if (enfriando.has(did)) return; // evita dobles toques sin querer
  enfriando.add(did);
  setTimeout(() => enfriando.delete(did), 600);
  b.classList.add("flash");
  setTimeout(() => b.classList.remove("flash"), 300);
  navigator.vibrate?.(25);
  apuntar(S.pid, did);
});

function apuntar(pid, did) {
  const ref = doc(collection(fs, "seasons", S.season, "taps"));
  setDoc(ref, { pid, did, ts: serverTimestamp(), undone: false, by: S.pid })
    .catch((e) => toast("No se pudo apuntar: " + (e.code || e.message)));
  const quien = pid === S.pid ? "" : " a " + nombre(pid);
  toast(`+1 ${S.drinks[did]?.name ?? ""}${quien}`, "Deshacer", () => {
    updateDoc(ref, { undone: true })
      .then(() => toast("Quitada"))
      .catch(() => toast("Ya no se puede deshacer. Avisa a Jose o al tito."));
  }, SEGUNDOS_DESHACER * 1000);
}

/* ---------- Pestañas (admin) ---------- */
$("#pestanas").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (b) mostrar(b.dataset.v);
});

/* ---------- Cuentas ---------- */
function diasConToques() {
  return [...new Set(validos().map((t) => t.dia))].sort().reverse();
}

function pintarCuentas() {
  const sel = $("#c-dia");
  const dias = diasConToques();
  if (S.dia !== "todos" && !dias.includes(S.dia)) S.dia = "todos";
  sel.innerHTML = `<option value="todos">Toda la temporada</option>` +
    dias.map((d) => `<option value="${d}"${d === S.dia ? " selected" : ""}>${esc(fmtDia(d))}</option>`).join("");
  const f = S.dia === "todos" ? null : S.dia;

  const gente = miembros().filter((m) => m.active !== false || cuenta(m.id).n);
  const lista = bebidas().filter((b) => !b.hidden || validos().some((t) => t.did === b.id));
  const filas = gente.map((m) => {
    const c = cuenta(m.id, f);
    return { m, c, por: lista.map((b) => c.lista.filter((t) => t.did === b.id).length) };
  });
  const totCol = lista.map((_, i) => filas.reduce((s, r) => s + r.por[i], 0));
  const total = filas.reduce((s, r) => s + r.c.eur, 0);
  $("#c-tabla").innerHTML =
    `<thead><tr><th>Persona</th>${lista.map((b) => `<th>${esc(b.name)}</th>`).join("")}<th>€</th></tr></thead>
     <tbody>${filas.map((r) => `<tr><td>${esc(r.m.name)}</td>${r.por.map((n) => `<td>${n || "·"}</td>`).join("")}<td class="tot">${eur(r.c.eur)}</td></tr>`).join("")}</tbody>
     <tfoot><tr><td>Total</td>${totCol.map((n) => `<td>${n}</td>`).join("")}<td>${eur(total)}</td></tr></tfoot>`;

  const grupos = {};
  for (const r of filas) {
    const p = pagador(r.m);
    (grupos[p] ??= { eur: 0, incluye: [] }).eur += r.c.eur;
    if (p !== r.m.id && r.c.n) grupos[p].incluye.push(r.m.name);
  }
  $("#c-pagos").innerHTML = Object.entries(grupos)
    .filter(([, g]) => g.eur > 0)
    .sort((a, b) => b[1].eur - a[1].eur)
    .map(([p, g]) => `<div>${esc(nombre(p))}<b>${eur(g.eur)}</b>${g.incluye.length ? `<small>Incluye a ${esc(g.incluye.join(", "))}</small>` : ""}</div>`)
    .join("") || '<p class="sub">Aún no hay nada apuntado.</p>';
}
$("#c-dia").addEventListener("change", (e) => { S.dia = e.target.value; pintarCuentas(); });

function csvCelda(v) {
  const s = String(v ?? "");
  return /[";\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
$("#c-csv").addEventListener("click", () => {
  const temp = S.seasons[S.season]?.name ?? "temporada";
  const filas = [["Fecha", "Hora", "Persona", "Bebida", "Precio", "Lo paga", "Apuntado por", "Anulado"]];
  for (const t of [...S.taps].reverse()) {
    const m = S.members[t.pid];
    filas.push([t.dia, fmtHora(t.fecha), nombre(t.pid), S.drinks[t.did]?.name ?? t.did,
      precio(t.did).toFixed(2).replace(".", ","), m ? nombre(pagador({ id: t.pid, ...m })) : "",
      nombre(t.by), t.undone ? "sí" : ""]);
  }
  const csv = "\ufeff" + filas.map((f) => f.map(csvCelda).join(";")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  a.download = `bebidas-${temp.replace(/[^\w\- ]/g, "").replace(/ /g, "-")}-${hoy()}.csv`;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
});

/* ---------- Historial ---------- */
function opcionesPersonas(sel, conTodos, valor) {
  sel.innerHTML = (conTodos ? `<option value="todos">Todas</option>` : "") +
    activos().map((m) => `<option value="${esc(m.id)}"${m.id === valor ? " selected" : ""}>${esc(m.name)}</option>`).join("");
}

function pintarHistorial() {
  if (!$("#v-historial").contains(document.activeElement)) {
    opcionesPersonas($("#a-persona"), false, $("#a-persona").value);
    $("#a-bebida").innerHTML = bebidasVisibles().map((b) => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join("");
    opcionesPersonas($("#h-persona"), true, S.hPersona);
  }
  const lista = S.taps.filter((t) => S.hPersona === "todos" || t.pid === S.hPersona).slice(0, 300);
  $("#h-lista").innerHTML = lista.map((t) => `<li>
      <span class="${t.undone ? "anulado" : ""}">
        <span class="quien">${esc(nombre(t.pid))}</span> · ${esc(S.drinks[t.did]?.name ?? "Bebida")}<br>
        <small>${esc(fmtDia(t.dia))}, ${fmtHora(t.fecha)}${t.by && t.by !== t.pid ? " · apuntado por " + esc(nombre(t.by)) : ""}</small>
      </span>
      <button class="btn mini ${t.undone ? "sec" : "peligro"}" data-tap="${esc(t.id)}" data-undone="${t.undone ? 1 : 0}">${t.undone ? "Recuperar" : "Anular"}</button>
    </li>`).join("") || '<li class="sub">Sin toques todavía.</li>';
}
$("#h-persona").addEventListener("change", (e) => { S.hPersona = e.target.value; pintarHistorial(); });
$("#h-lista").addEventListener("click", (e) => {
  const b = e.target.closest("[data-tap]");
  if (!b) return;
  updateDoc(doc(fs, "seasons", S.season, "taps", b.dataset.tap), { undone: b.dataset.undone !== "1" })
    .catch((er) => toast("Error: " + er.code));
});
$("#f-apuntar").addEventListener("submit", (e) => {
  e.preventDefault();
  if (!S.season || !$("#a-persona").value || !$("#a-bebida").value) return;
  apuntar($("#a-persona").value, $("#a-bebida").value);
});

/* ---------- Ajustes ---------- */
let editando = null;

function pintarAjustes() {
  const enfoque = $("#v-ajustes").contains(document.activeElement) && document.activeElement.matches("input,select");
  if (enfoque) return; // no machacar lo que se está escribiendo

  // Personas
  $("#aj-personas").innerHTML = miembros().map((m) => {
    const inactiva = m.active === false;
    const paga = m.payer && S.members[m.payer] ? "Lo paga " + esc(nombre(m.payer)) : "";
    let html = `<div class="persona${inactiva ? " inactiva" : ""}" data-pid="${esc(m.id)}">
      <span class="nombre">${esc(m.name)}${m.admin ? '<span class="etq admin">admin</span>' : ""}${m.kid ? '<span class="etq">niño/a</span>' : ""}${paga ? `<br><small class="sub">${paga}</small>` : ""}</span>
      ${inactiva ? `<button class="btn mini sec" data-acc="activar">Reactivar</button>`
                 : `<button class="btn mini" data-acc="qr">QR</button><button class="btn mini sec" data-acc="editar">Editar</button>`}
    </div>`;
    if (editando === m.id && !inactiva) {
      const otros = activos().filter((o) => o.id !== m.id);
      const yoMismo = m.id === S.pid;
      html += `<div class="editor" data-pid="${esc(m.id)}">
        <label>Nombre <input class="e-nombre" value="${esc(m.name)}" maxlength="30"></label>
        <label>Lo paga <select class="e-paga"><option value="">Él/ella</option>${otros.map((o) => `<option value="${esc(o.id)}"${o.id === m.payer ? " selected" : ""}>${esc(o.name)}</option>`).join("")}</select></label>
        <label class="check"><input type="checkbox" class="e-nino"${m.kid ? " checked" : ""}> Niño/a</label>
        <label class="check"><input type="checkbox" class="e-admin"${m.admin ? " checked" : ""}${yoMismo ? " disabled" : ""}> Admin</label>
        <button class="btn mini" data-acc="guardar">Guardar</button>
        <button class="btn mini sec" data-acc="regenerar">Nuevo QR</button>
        ${yoMismo ? "" : `<button class="btn mini peligro" data-acc="desactivar">Quitar acceso</button>`}
        <button class="btn mini sec" data-acc="cancelar">Cerrar</button>
      </div>`;
    }
    return html;
  }).join("");
  const pagaSel = $("#p-paga");
  const prev = pagaSel.value;
  pagaSel.innerHTML = `<option value="">Él/ella</option>` + activos().filter((m) => !m.kid)
    .map((m) => `<option value="${esc(m.id)}"${m.id === prev ? " selected" : ""}>${esc(m.name)}</option>`).join("");

  // Bebidas
  $("#aj-bebidas").innerHTML = S.season ? bebidas().map((b) => `<div class="fila-bebida" data-did="${esc(b.id)}">
      <input class="nm" value="${esc(b.name)}" maxlength="40" aria-label="Nombre">
      <input class="pr" type="number" inputmode="decimal" step="0.01" min="0" value="${b.price ? b.price : ""}" placeholder="€" aria-label="Precio">
      <button class="btn mini sec" data-acc="ocultar">${b.hidden ? "Mostrar" : "Ocultar"}</button>
    </div>`).join("") : '<p class="sub">Crea antes una temporada.</p>';

  // Temporadas
  $("#aj-temporadas").innerHTML = Object.entries(S.seasons)
    .sort((a, b) => (b[1].year ?? 0) - (a[1].year ?? 0))
    .map(([id, s]) => `<div class="fila-temp" data-sid="${esc(id)}"><span class="nombre">${esc(s.name)}${s.active ? ' <span class="etq admin">activa</span>' : ""}</span>
      ${s.active ? "" : `<button class="btn mini sec" data-acc="activar">Activar</button>`}</div>`).join("");
}

async function tokenDe(pid) {
  const s = await getDoc(doc(fs, "secrets", pid));
  return s.exists() ? s.data().token : "";
}

$("#aj-personas").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-acc]");
  if (!b) return;
  const pid = b.closest("[data-pid]").dataset.pid;
  const m = S.members[pid];
  const acc = b.dataset.acc;
  try {
    if (acc === "qr") return verQR(pid, await tokenDe(pid));
    if (acc === "editar") { editando = pid; return pintarAjustes(); }
    if (acc === "cancelar") { editando = null; document.activeElement?.blur(); return pintarAjustes(); }
    if (acc === "guardar") {
      const ed = b.closest(".editor");
      const nombreN = ed.querySelector(".e-nombre").value.trim();
      if (!nombreN) return;
      const admin = ed.querySelector(".e-admin").checked;
      const batch = writeBatch(fs);
      batch.update(doc(fs, "members", pid), {
        name: nombreN, payer: ed.querySelector(".e-paga").value,
        kid: ed.querySelector(".e-nino").checked, admin,
      });
      if (admin !== !!m.admin && pid !== S.pid) {
        const tk = await tokenDe(pid);
        if (tk) batch.update(doc(fs, "keys", tk), { role: admin ? "admin" : "member" });
      }
      await batch.commit();
      editando = null;
      document.activeElement?.blur();
      toast("Guardado");
      return;
    }
    if (acc === "regenerar" || acc === "activar") {
      if (acc === "regenerar" && !confirmar(b, "¿Seguro? El QR viejo deja de valer")) return;
      const viejo = await tokenDe(pid);
      const nuevo = nuevoToken();
      const batch = writeBatch(fs);
      if (viejo) batch.delete(doc(fs, "keys", viejo));
      batch.set(doc(fs, "keys", nuevo), { pid, role: m.admin ? "admin" : "member" });
      batch.set(doc(fs, "secrets", pid), { token: nuevo });
      if (acc === "activar") batch.update(doc(fs, "members", pid), { active: true });
      await batch.commit();
      editando = null;
      document.activeElement?.blur();
      verQR(pid, nuevo);
      return;
    }
    if (acc === "desactivar") {
      if (!confirmar(b, "¿Seguro? Pulsa otra vez")) return;
      const viejo = await tokenDe(pid);
      const batch = writeBatch(fs);
      if (viejo) batch.delete(doc(fs, "keys", viejo));
      batch.set(doc(fs, "secrets", pid), { token: "" });
      batch.update(doc(fs, "members", pid), { active: false });
      await batch.commit();
      editando = null;
      document.activeElement?.blur();
      toast("Acceso quitado");
    }
  } catch (er) {
    console.error(er);
    toast("Error: " + (er.code || er.message));
  }
});

// Confirmación en dos toques (los diálogos del navegador molestan en el móvil).
function confirmar(boton, texto) {
  if (boton.classList.contains("seguro")) return true;
  const antes = boton.textContent;
  boton.classList.add("seguro", "peligro");
  boton.textContent = texto;
  setTimeout(() => { boton.classList.remove("seguro"); boton.textContent = antes; }, 3500);
  return false;
}

$("#f-persona").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("#p-nombre").value.trim();
  if (!name) return;
  const pid = nuevoId(), token = nuevoToken();
  const batch = writeBatch(fs);
  batch.set(doc(fs, "members", pid), {
    name, payer: $("#p-paga").value, kid: $("#p-nino").checked, admin: false, active: true, order: Date.now(),
  });
  batch.set(doc(fs, "keys", token), { pid, role: "member" });
  batch.set(doc(fs, "secrets", pid), { token });
  try {
    await batch.commit();
    e.target.reset();
    document.activeElement?.blur();
    toast(name + " añadido");
  } catch (er) { toast("Error: " + er.code); }
});

// Bebidas: se guardan al salir del campo.
$("#aj-bebidas").addEventListener("change", (e) => {
  const fila = e.target.closest(".fila-bebida");
  if (!fila || !S.season) return;
  const ref = doc(fs, "seasons", S.season, "drinks", fila.dataset.did);
  if (e.target.classList.contains("nm")) {
    const v = e.target.value.trim();
    if (v) updateDoc(ref, { name: v }).then(() => toast("Guardado")).catch((er) => toast("Error: " + er.code));
  } else if (e.target.classList.contains("pr")) {
    const v = Math.max(0, Math.round((parseFloat(String(e.target.value).replace(",", ".")) || 0) * 100) / 100);
    updateDoc(ref, { price: v }).then(() => toast("Precio guardado")).catch((er) => toast("Error: " + er.code));
  }
});
$("#aj-bebidas").addEventListener("click", (e) => {
  const b = e.target.closest("[data-acc=ocultar]");
  if (!b) return;
  const did = b.closest(".fila-bebida").dataset.did;
  updateDoc(doc(fs, "seasons", S.season, "drinks", did), { hidden: !S.drinks[did]?.hidden })
    .catch((er) => toast("Error: " + er.code));
});
$("#f-bebida").addEventListener("submit", (e) => {
  e.preventDefault();
  if (!S.season) return;
  const name = $("#b-nombre").value.trim();
  if (!name) return;
  const price = Math.max(0, parseFloat(String($("#b-precio").value).replace(",", ".")) || 0);
  setDoc(doc(collection(fs, "seasons", S.season, "drinks")), { name, price, order: Date.now(), hidden: false })
    .then(() => { e.target.reset(); toast(name + " añadida"); })
    .catch((er) => toast("Error: " + er.code));
  document.activeElement?.blur();
});

// Temporadas
async function activarTemporada(sid, batch) {
  for (const [id, s] of Object.entries(S.seasons)) {
    if (id !== sid && s.active) batch.update(doc(fs, "seasons", id), { active: false });
  }
}
$("#aj-temporadas").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-acc=activar]");
  if (!b) return;
  const sid = b.closest("[data-sid]").dataset.sid;
  const batch = writeBatch(fs);
  await activarTemporada(sid, batch);
  batch.update(doc(fs, "seasons", sid), { active: true });
  batch.commit().catch((er) => toast("Error: " + er.code));
});
$("#f-temporada").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("#t-nombre").value.trim();
  if (!name) return;
  const sid = nuevoId();
  const batch = writeBatch(fs);
  await activarTemporada(sid, batch);
  batch.set(doc(fs, "seasons", sid), { name, active: true, year: new Date().getFullYear(), created: serverTimestamp() });
  if ($("#t-copiar").checked) {
    for (const d of bebidas()) {
      batch.set(doc(collection(fs, "seasons", sid, "drinks")), { name: d.name, price: d.price || 0, order: d.order ?? 0, hidden: !!d.hidden });
    }
  }
  try {
    await batch.commit();
    e.target.reset();
    document.activeElement?.blur();
    toast("Temporada creada");
  } catch (er) { toast("Error: " + er.code); }
});

/* ---------- QR ---------- */
function verQR(pid, token) {
  if (!token) return toast("Esta persona no tiene QR. Dale a Nuevo QR.");
  const enlace = enlaceDe(token);
  const qr = window.qrcode(0, "M");
  qr.addData(enlace);
  qr.make();
  $("#qr-nombre").textContent = nombre(pid);
  $("#qr-codigo").innerHTML = qr.createSvgTag({ cellSize: 8, margin: 2, scalable: true });
  const texto = `Hola ${nombre(pid)}, este es tu enlace para apuntarte las bebidas de Navidad. Ábrelo y guárdalo: ${enlace}`;
  $("#qr-wa").href = "https://wa.me/?text=" + encodeURIComponent(texto);
  $("#qr-copiar").onclick = () => navigator.clipboard?.writeText(enlace)
    .then(() => toast("Enlace copiado"))
    .catch(() => toast("No se pudo copiar"));
  $("#qr").showModal();
}
$("#qr-cerrar").addEventListener("click", () => $("#qr").close());

/* ---------- Añadir a la pantalla de inicio ---------- */
let eventoInstalar = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  eventoInstalar = e;
  pistaInstalar();
});
function pistaInstalar() {
  const box = $("#instalar");
  if (!box || matchMedia("(display-mode: standalone)").matches || navigator.standalone) return (box.hidden = true);
  try { if (localStorage.getItem("cd-instalar-no")) return; } catch (e) {}
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  if (eventoInstalar) {
    box.innerHTML = `<b>Tenla a mano</b><p class="sub">Añádela a tu pantalla de inicio y ábrela como una app.</p>
      <button class="btn" id="btn-instalar">Añadir a la pantalla de inicio</button> <button class="btn sec" id="btn-no">Ahora no</button>`;
  } else if (ios) {
    box.innerHTML = `<b>Tenla a mano</b><p class="sub">Pulsa el botón de compartir de Safari y luego "Añadir a pantalla de inicio".</p>
      <button class="btn sec" id="btn-no">Entendido</button>`;
  } else return;
  box.hidden = false;
  $("#btn-instalar")?.addEventListener("click", async () => { eventoInstalar.prompt(); await eventoInstalar.userChoice; box.hidden = true; });
  $("#btn-no").addEventListener("click", () => { box.hidden = true; try { localStorage.setItem("cd-instalar-no", "1"); } catch (e) {} });
}

/* ---------- Puesta en marcha (solo la primera vez: ?setup) ---------- */
async function setup() {
  mostrar("setup");
  $("#s-temporada").value = "Navidad " + new Date().getFullYear();
  const ya = await getDoc(doc(fs, "config", "bootstrap"));
  if (ya.exists()) {
    $("#setup-estado").textContent = "Esto ya está configurado. Pide tu QR a un admin.";
    $("#f-setup").hidden = true;
    return;
  }
  $("#f-setup").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = $("#s-nombre").value.trim();
    const temporada = $("#s-temporada").value.trim();
    if (!name || !temporada) return;
    e.submitter && (e.submitter.disabled = true);
    try {
      const pid = nuevoId(), token = nuevoToken();
      const b1 = writeBatch(fs);
      b1.set(doc(fs, "config", "bootstrap"), { at: serverTimestamp() });
      b1.set(doc(fs, "members", pid), { name, payer: "", kid: false, admin: true, active: true, order: Date.now() });
      b1.set(doc(fs, "keys", token), { pid, role: "admin" });
      b1.set(doc(fs, "secrets", pid), { token });
      await b1.commit();

      try { localStorage.setItem("cd-token", token); } catch (er) {}
      await setDoc(doc(fs, "sessions", S.uid), { token });

      const sid = nuevoId();
      const b2 = writeBatch(fs);
      b2.set(doc(fs, "seasons", sid), { name: temporada, active: true, year: new Date().getFullYear(), created: serverTimestamp() });
      bebidasIniciales.forEach((n, i) => b2.set(doc(collection(fs, "seasons", sid, "drinks")), { name: n, price: 0, order: i, hidden: false }));
      await b2.commit();

      location.replace(enlaceDe(token));
    } catch (er) {
      console.error(er);
      $("#setup-estado").textContent = "No se pudo: " + (er.code || er.message) + ". ¿Has publicado las reglas de Firestore?";
      e.submitter && (e.submitter.disabled = false);
    }
  });
}
