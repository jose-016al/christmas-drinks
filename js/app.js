import { initializeApp } from "https://www.gstatic.com/firebasejs/11.1.0/firebase-app.js";
import { getAuth, signInAnonymously, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.1.0/firebase-auth.js";
import {
  initializeFirestore, getFirestore, persistentLocalCache, persistentMultipleTabManager,
  doc, getDoc, setDoc, updateDoc, deleteDoc, collection, query, where, onSnapshot,
  writeBatch, serverTimestamp,
} from "https://www.gstatic.com/firebasejs/11.1.0/firebase-firestore.js";
import { firebaseConfig, bebidasIniciales, ZONA, SEGUNDOS_DESHACER, SEGUNDOS_BLOQUEO, MINUTOS_DUPLICADO } from "./config.js";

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
const ayer = () => diaDe(new Date(Date.now() - 864e5));
const fmtDia = (s) => new Date(s + "T12:00:00").toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long" });
const fmtDiaCorto = (s) => s === hoy() ? "Hoy" : s === ayer() ? "Ayer"
  : new Date(s + "T12:00:00").toLocaleDateString("es-ES", { weekday: "short", day: "numeric" }).replace(/^./, (c) => c.toUpperCase());
const fmtHora = (d) => d.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit", timeZone: ZONA });
const cuando = (t) => (t.dia === hoy() ? "hoy" : t.dia === ayer() ? "ayer" : fmtDia(t.dia)) + ", " + fmtHora(t.fecha);
const haceCuanto = (d) => {
  const s = Math.max(0, Math.round((Date.now() - d) / 1000));
  return s < 60 ? "hace un momento" : `hace ${Math.round(s / 60)} min`;
};
const base = () => location.origin + location.pathname;
const enlaceDe = (token) => base() + "?t=" + encodeURIComponent(token);
const porOrden = (a, b) => (a.order ?? 0) - (b.order ?? 0) || String(a.name).localeCompare(String(b.name), "es");
const inicial = (n) => String(n || "?").replace(/^(tía|tío|tita|tito)\s+/i, "").charAt(0).toUpperCase();
const ICONO_MAS = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#16213e" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';

/* ---------- Estado ---------- */
const S = {
  uid: null, token: null, pid: null, role: null,
  members: {}, seasons: {}, season: null, drinks: {}, taps: [],
  vista: "me", dia: "todos", hPersona: "todos", para: null,
  bloqueoHasta: 0, subs: {}, tapsKey: "",
};
const esAdmin = () => S.role === "admin";
const yo = () => S.members[S.pid];
const miembros = () => Object.entries(S.members).map(([id, m]) => ({ id, ...m })).sort(porOrden);
const activos = () => miembros().filter((m) => m.active !== false);
const bebidas = () => Object.entries(S.drinks).map(([id, d]) => ({ id, ...d })).sort(porOrden);
const bebidasVisibles = () => bebidas().filter((d) => !d.hidden);
const precio = (did) => +(S.drinks[did]?.price) || 0;
const validos = () => S.taps.filter((t) => !t.undone);
const nombre = (pid) => S.members[pid]?.name ?? "¿?";

/* ---------- Familias ----------
   Cada persona tiene un campo family. Las personas con el mismo valor son una
   familia: pagan juntas y los adultos pueden apuntar a cualquiera de ella. */
function famId(pid) {
  const m = S.members[pid];
  if (!m) return pid;
  if (m.family) return m.family;
  if (m.payer && S.members[m.payer]) return S.members[m.payer].family || m.payer; // datos antiguos
  return pid;
}
const deFamilia = (fid) => miembros().filter((m) => famId(m.id) === fid);
const adultos = (fid) => deFamilia(fid).filter((m) => !m.kid);
function nombreFamilia(fid) {
  const ad = adultos(fid).filter((m) => m.active !== false).map((m) => m.name);
  const lista = ad.length ? ad : deFamilia(fid).map((m) => m.name);
  return lista.length <= 1 ? (lista[0] ?? "¿?") : lista.slice(0, -1).join(", ") + " y " + lista.at(-1);
}
const familias = () => [...new Set(miembros().map((m) => famId(m.id)))];
const puedoApuntarA = (pid) => pid === S.pid || esAdmin() || (!yo()?.kid && famId(pid) === famId(S.pid));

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
const VISTAS_ADMIN = ["cuentas", "historial", "ajustes"];
function mostrar(v) {
  document.querySelectorAll(".vista").forEach((s) => (s.hidden = s.id !== "v-" + v));
  document.querySelectorAll("#nav button").forEach((b) => b.classList.toggle("on", b.dataset.v === v));
  const admin = VISTAS_ADMIN.includes(v);
  $("#h-me").hidden = admin;
  for (const a of VISTAS_ADMIN) $("#h-" + a).hidden = a !== v;
  $("#cabecera").classList.toggle("corta", admin);
  if (v === "me" || admin) S.vista = v;
  window.scrollTo(0, 0);
}
function fallo(texto) {
  $("#error-texto").textContent = texto;
  mostrar("error");
}

let toastTimer = null;
function toast(texto, { sub = "", boton = "", accion = null, ms = 3000, barra = false } = {}) {
  const t = $("#toast"), b = $("#toast-btn"), bar = $("#toast-barra");
  $("#toast-texto").textContent = texto;
  $("#toast-sub").textContent = sub;
  const ocultar = () => { t.hidden = true; clearTimeout(toastTimer); };
  b.hidden = !boton;
  b.textContent = boton;
  b.onclick = boton ? () => { ocultar(); accion(); } : null;
  bar.hidden = !barra;
  if (barra) {
    const d = bar.firstElementChild;
    d.style.transition = "none";
    d.style.transform = "scaleX(1)";
    requestAnimationFrame(() => requestAnimationFrame(() => {
      d.style.transition = `transform ${ms}ms linear`;
      d.style.transform = "scaleX(0)";
    }));
  }
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(ocultar, ms);
}

/* ---------- Arranque ---------- */
mostrar("cargando");
let arrancado = false;
onAuthStateChanged(auth, (user) => {
  if (!user) {
    signInAnonymously(auth).catch((e) => fallo(
      e.code === "auth/admin-restricted-operation"
        ? "El inicio de sesión anónimo no está activado en Firebase."
        : "No se pudo conectar (" + e.code + "). Revisa la conexión."));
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
  S.para = S.pid;
  if (esAdmin()) {
    $("#nav").hidden = false;
    document.body.classList.add("con-nav");
  }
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
    if (!S.members[S.para] || !puedoApuntarA(S.para)) S.para = S.pid;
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

// Los admins leen todos los toques; los demás, los de su familia
// (los niños, solo los suyos).
function suscribirToques() {
  if (!S.season || !S.pid || !yo()) return;
  const pids = esAdmin() ? ["*"]
    : yo().kid ? [S.pid]
    : deFamilia(famId(S.pid)).map((m) => m.id).slice(0, 30);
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
  $("#temporada").hidden = !temp;
  $("#temporada").textContent = temp ? temp.name : "";
  document.querySelectorAll(".temp-admin").forEach((e) => (e.textContent = (temp ? temp.name + " · " : "") + "admin"));
  $("#saludo").textContent = "Hola, " + yo().name;
  $("#saludo-sub").textContent = "Toca una bebida cada vez que cojas una.";
  if (!document.querySelector("#v-cargando").hidden) mostrar("me");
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
function cuentaFamilia(fid, filtroDia) {
  return deFamilia(fid).reduce((acc, m) => {
    const c = cuenta(m.id, filtroDia);
    acc.n += c.n; acc.eur += c.eur;
    return acc;
  }, { n: 0, eur: 0 });
}
function pastillas(lista) {
  const por = {};
  for (const t of lista) por[t.did] = (por[t.did] || 0) + 1;
  return Object.entries(por)
    .sort((a, b) => b[1] - a[1])
    .map(([did, n]) => `<span>${esc(S.drinks[did]?.name ?? "Bebida")} ×${n}</span>`).join("");
}

function pintarMe() {
  const d = hoy();
  const nino = !!yo().kid;
  const fid = famId(S.pid);
  const fam = deFamilia(fid).filter((m) => m.active !== false);
  const conFamilia = !nino && fam.length > 1;

  // Lo que toca pagar
  const mio = cuenta(S.pid), mioHoy = cuenta(S.pid, d);
  const tf = cuentaFamilia(fid), tfHoy = cuentaFamilia(fid, d);
  const total = conFamilia ? tf : mio, totalHoy = conFamilia ? tfHoy : mioHoy;
  $("#me-pago").innerHTML = `
    <div class="pago-fila">
      <div class="dos"><span class="lbl">${conFamilia ? "Os toca pagar" : nino ? "Llevas" : "Te toca pagar"}</span>
        <span class="grande">${eur(total.eur)}</span></div>
      ${conFamilia ? `<span class="nota">familia de<br>${esc(nombreFamilia(fid))}</span>` : ""}
    </div>
    <div class="mini-stats">
      <div><span>Hoy</span><b>${totalHoy.n} · ${eur(totalHoy.eur)}</b></div>
      <div><span>Total</span><b>${total.n} · ${eur(total.eur)}</b></div>
    </div>`;

  // Para quién
  const para = $("#me-para");
  if (conFamilia) {
    para.hidden = false;
    const orden = [yo(), ...fam.filter((m) => m.id !== S.pid)].map((m) => ({ ...m, id: m.id ?? S.pid }));
    para.innerHTML = orden.map((m) => `<button data-pid="${esc(m.id)}" class="${m.id === S.para ? "on" : ""}" aria-pressed="${m.id === S.para}">${m.id === S.pid ? "Yo" : esc(m.name)}</button>`).join("");
  } else {
    para.hidden = true;
    S.para = S.pid;
  }
  $("#me-tit").textContent = S.para === S.pid ? "Apúntate una" : "Apuntar a " + nombre(S.para);

  // Botones
  const box = $("#me-botones");
  if (!S.season) {
    box.innerHTML = '<div class="tarjeta" style="grid-column:1/-1">No hay ninguna temporada activa. Un admin tiene que crearla.</div>';
  } else {
    const hoyPara = cuenta(S.para, d).lista;
    const bloq = Date.now() < S.bloqueoHasta;
    box.innerHTML = bebidasVisibles().map((b) => {
      const n = hoyPara.filter((t) => t.did === b.id).length;
      return `<button class="bebida" data-did="${esc(b.id)}"${bloq ? " disabled" : ""} aria-label="Apuntar una ${esc(b.name)}${S.para !== S.pid ? " a " + esc(nombre(S.para)) : ""}">
        <span class="arriba"><span class="n${n ? "" : " cero"}">${n}</span><span class="mas">${ICONO_MAS}</span></span>
        <span class="abajo"><span class="nm">${esc(b.name)}</span><span class="pr">${precio(b.id) ? eur(precio(b.id)) : "Sin precio aún"}</span></span>
      </button>`;
    }).join("") || '<div class="tarjeta" style="grid-column:1/-1">Todavía no hay bebidas en esta temporada.</div>';
  }

  // Familia
  $("#me-familia-sec").hidden = !conFamilia;
  if (conFamilia) {
    $("#me-familia").innerHTML = fam.map((m) => {
      const c = cuenta(m.id), ch = cuenta(m.id, d);
      return `<li><span class="quien"><span class="avatar${m.kid ? " nino" : ""}">${esc(inicial(m.name))}</span>
        <span class="dos"><span>${m.id === S.pid ? "Tú" : esc(m.name)}</span><small>hoy ${ch.n} · total ${c.n}</small></span></span>
        <span class="importe">${eur(c.eur)}</span></li>`;
    }).join("");
  }

  // Últimos
  const ids = conFamilia ? new Set(fam.map((m) => m.id)) : new Set([S.pid]);
  const ult = validos().filter((x) => ids.has(x.pid)).slice(0, 6);
  $("#me-ultimas-sec").hidden = !ult.length;
  $("#me-ultimas").innerHTML = ult.map((x) => {
    const quien = conFamilia ? (x.pid === S.pid ? "Tú" : nombre(x.pid)) + " · " : "";
    const por = x.by && x.by !== x.pid ? ` · apuntó ${x.by === S.pid ? "tú" : esc(nombre(x.by))}` : "";
    return `<li><span class="dos"><span>${quien}${esc(S.drinks[x.did]?.name ?? "Bebida")}</span><small>${esc(cuando(x))}${por}</small></span></li>`;
  }).join("");
}

$("#me-para").addEventListener("click", (e) => {
  const b = e.target.closest("[data-pid]");
  if (!b) return;
  S.para = b.dataset.pid;
  pintarMe();
});

/* ---------- Apuntarse una bebida ---------- */
let pendiente = null;
$("#me-botones").addEventListener("click", (e) => {
  const b = e.target.closest(".bebida");
  if (!b || b.disabled || Date.now() < S.bloqueoHasta) return;
  const did = b.dataset.did, pid = S.para;
  const dup = duplicado(pid, did);
  if (dup) {
    pendiente = { pid, did };
    const para = pid === S.pid ? "Ya tienes" : nombre(pid) + " ya tiene";
    const quien = dup.by === pid ? (pid === S.pid ? "te la apuntaste tú" : "se la apuntó " + nombre(pid))
      : (dup.by === S.pid ? "se la apuntaste tú" : "la apuntó " + nombre(dup.by));
    $("#dup-tit").textContent = `¿Otra ${S.drinks[did]?.name ?? "bebida"}?`;
    $("#dup-texto").textContent = `${para} una ${S.drinks[did]?.name ?? ""} apuntada ${haceCuanto(dup.fecha)} (${quien}). ¿Es otra distinta?`;
    $("#dup").showModal();
    return;
  }
  confirmarToque(pid, did, b);
});
$("#dup-si").addEventListener("click", () => {
  $("#dup").close();
  if (pendiente) confirmarToque(pendiente.pid, pendiente.did);
  pendiente = null;
});
$("#dup-no").addEventListener("click", () => { $("#dup").close(); pendiente = null; });

// La misma bebida para la misma persona hace poco, apuntada por OTRO
// (su pareja, su hijo, su padre...). Lo que repite uno mismo lo frena el bloqueo.
function duplicado(pid, did) {
  const limite = Date.now() - MINUTOS_DUPLICADO * 60 * 1000;
  return validos().find((t) => t.pid === pid && t.did === did && t.fecha >= limite && t.by !== S.pid) || null;
}

function confirmarToque(pid, did, boton) {
  S.bloqueoHasta = Date.now() + SEGUNDOS_BLOQUEO * 1000;
  setTimeout(() => pintarMe(), SEGUNDOS_BLOQUEO * 1000 + 50);
  navigator.vibrate?.(25);
  apuntar(pid, did);
  if (pid !== S.pid) S.para = S.pid; // vuelve a "Yo" para no apuntarle de más
  pintarMe();
  const b = boton && document.querySelector(`.bebida[data-did="${CSS.escape(did)}"]`);
  if (b) { b.classList.add("flash"); setTimeout(() => b.classList.remove("flash"), 400); }
}

function apuntar(pid, did) {
  const ref = doc(collection(fs, "seasons", S.season, "taps"));
  setDoc(ref, { pid, did, ts: serverTimestamp(), undone: false, by: S.pid })
    .catch((e) => toast("No se pudo apuntar", { sub: e.code || e.message }));
  const quien = pid === S.pid ? "" : " a " + nombre(pid);
  toast(`+1 ${S.drinks[did]?.name ?? ""}${quien}`, {
    sub: `Puedes deshacerlo durante ${SEGUNDOS_DESHACER} s`,
    boton: "Deshacer",
    ms: SEGUNDOS_DESHACER * 1000,
    barra: true,
    accion: () => updateDoc(ref, { undone: true })
      .then(() => toast("Quitada"))
      .catch(() => toast("Ya no se puede deshacer", { sub: "Avisa a Jose o al tito." })),
  });
}

/* ---------- Navegación (admins) ---------- */
$("#nav").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (b) mostrar(b.dataset.v);
});

/* ---------- Cuentas ---------- */
function pintarCuentas() {
  const dias = [...new Set(validos().map((t) => t.dia))].sort().reverse();
  if (S.dia !== "todos" && !dias.includes(S.dia)) S.dia = "todos";
  $("#c-dias").innerHTML = `<button data-dia="todos" class="${S.dia === "todos" ? "on" : ""}">Total</button>` +
    dias.map((d) => `<button data-dia="${d}" class="${d === S.dia ? "on" : ""}">${esc(fmtDiaCorto(d))}</button>`).join("");
  const f = S.dia === "todos" ? null : S.dia;

  let totalEur = 0, totalN = 0;
  const filas = familias().map((fid) => {
    const gente = deFamilia(fid).filter((m) => m.active !== false || cuenta(m.id, f).n);
    const c = gente.map((m) => ({ m, c: cuenta(m.id, f) }));
    const eurF = c.reduce((s, x) => s + x.c.eur, 0), nF = c.reduce((s, x) => s + x.c.n, 0);
    totalEur += eurF; totalN += nF;
    return { fid, c, eurF, nF };
  }).filter((x) => x.c.length).sort((a, b) => b.eurF - a.eurF);

  $("#c-stats").innerHTML = `<div><span>Total gastado</span><b>${eur(totalEur)}</b></div><div><span>Bebidas</span><b>${totalN}</b></div>`;
  $("#c-familias").innerHTML = filas.map(({ fid, c, eurF, nF }) => `
    <div class="familia">
      <div class="cab">
        <span class="quien"><span class="avatar">${esc(inicial(nombreFamilia(fid)))}</span>
          <span class="dos" style="display:flex;flex-direction:column;gap:2px"><b>${esc(nombreFamilia(fid))}</b><span class="sub">${c.length > 1 ? c.length + " personas · " : ""}${nF} ${nF === 1 ? "bebida" : "bebidas"}</span></span></span>
        <span class="tot">${eur(eurF)}</span>
      </div>
      ${c.length === 1 ? `<div class="miembro"><div class="pastillas">${pastillas(c[0].c.lista)}</div></div>` : c.filter((x) => x.c.n).map((x) => `<div class="miembro">
        <div class="lin"><span>${esc(x.m.name)}</span><span>${eur(x.c.eur)}</span></div>
        <div class="pastillas">${pastillas(x.c.lista)}</div></div>`).join("")}
    </div>`).join("") || '<p class="sub" style="padding:18px">Aún no hay nada apuntado.</p>';
}
$("#c-dias").addEventListener("click", (e) => {
  const b = e.target.closest("[data-dia]");
  if (!b) return;
  S.dia = b.dataset.dia;
  pintarCuentas();
});

function csvCelda(v) {
  const s = String(v ?? "");
  return /[";\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
$("#c-csv").addEventListener("click", () => {
  const temp = S.seasons[S.season]?.name ?? "temporada";
  const filas = [["Fecha", "Hora", "Persona", "Familia", "Bebida", "Precio", "Apuntado por", "Anulado"]];
  for (const t of [...S.taps].reverse()) {
    filas.push([t.dia, fmtHora(t.fecha), nombre(t.pid), nombreFamilia(famId(t.pid)), S.drinks[t.did]?.name ?? t.did,
      precio(t.did).toFixed(2).replace(".", ","), nombre(t.by), t.undone ? "sí" : ""]);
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
  $("#h-lista").innerHTML = lista.map((t) => `<li class="${t.undone ? "anulado" : ""}">
      <span class="quien"><span class="avatar">${esc(inicial(nombre(t.pid)))}</span>
        <span class="dos"><span><b>${esc(nombre(t.pid))}</b> · ${esc(S.drinks[t.did]?.name ?? "bebida borrada")}</span>
        <small>${esc(cuando(t))}${t.by && t.by !== t.pid ? " · apuntó " + esc(nombre(t.by)) : ""}</small></span></span>
      <button class="btn mini ${t.undone ? "suave" : "peligro"}" data-tap="${esc(t.id)}" data-undone="${t.undone ? 1 : 0}">${t.undone ? "Recuperar" : "Anular"}</button>
    </li>`).join("") || '<li class="sub">Sin toques todavía.</li>';
}
$("#h-persona").addEventListener("change", (e) => { S.hPersona = e.target.value; pintarHistorial(); });
$("#h-lista").addEventListener("click", (e) => {
  const b = e.target.closest("[data-tap]");
  if (!b) return;
  updateDoc(doc(fs, "seasons", S.season, "taps", b.dataset.tap), { undone: b.dataset.undone !== "1" })
    .catch((er) => toast("Error", { sub: er.code }));
});
$("#f-apuntar").addEventListener("submit", (e) => {
  e.preventDefault();
  if (!S.season || !$("#a-persona").value || !$("#a-bebida").value) return;
  apuntar($("#a-persona").value, $("#a-bebida").value);
});

/* ---------- Ajustes ---------- */
let editando = null;

function opcionesFamilia(actual, propio) {
  const fams = familias().filter((f) => deFamilia(f).some((m) => m.active !== false && m.id !== propio));
  return `<option value="__nueva"${actual === propio && !fams.includes(actual) ? " selected" : ""}>Familia propia</option>` +
    fams.map((f) => `<option value="${esc(f)}"${f === actual ? " selected" : ""}>Con ${esc(nombreFamilia(f))}</option>`).join("");
}

function pintarAjustes() {
  const enfoque = $("#v-ajustes").contains(document.activeElement) && document.activeElement.matches("input,select");
  if (enfoque) return; // no machacar lo que se está escribiendo

  // Personas, agrupadas por familia
  const orden = familias().flatMap((f) => deFamilia(f));
  $("#aj-personas").innerHTML = orden.map((m) => {
    const inactiva = m.active === false;
    const fid = famId(m.id);
    const otros = deFamilia(fid).length > 1 ? "familia de " + nombreFamilia(fid) : "";
    let html = `<div class="persona${inactiva ? " inactiva" : ""}" data-pid="${esc(m.id)}">
      <span class="avatar${m.kid ? " nino" : ""}">${esc(inicial(m.name))}</span>
      <span class="dos"><span class="nombre">${esc(m.name)}</span>
        <span class="etqs">${m.admin ? '<span class="etq admin">admin</span>' : ""}${m.kid ? '<span class="etq">niño/a</span>' : ""}${otros ? `<span class="etq">${esc(otros)}</span>` : ""}</span></span>
      ${inactiva ? `<button class="btn mini suave" data-acc="activar">Reactivar</button>`
        : `<button class="btn mini suave" data-acc="qr" aria-label="QR de ${esc(m.name)}"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM18 18h3v3h-3z"/></svg>QR</button>
           <button class="btn icono" data-acc="editar" aria-label="Editar a ${esc(m.name)}"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg></button>`}
    </div>`;
    if (editando === m.id && !inactiva) {
      const yoMismo = m.id === S.pid;
      html += `<div class="editor" data-pid="${esc(m.id)}">
        <label>Nombre <input class="e-nombre" value="${esc(m.name)}" maxlength="30"></label>
        <label>Familia <select class="e-familia">${opcionesFamilia(fid, m.id)}</select></label>
        <label class="check"><input type="checkbox" class="e-nino"${m.kid ? " checked" : ""}> Niño/a</label>
        <label class="check"><input type="checkbox" class="e-admin"${m.admin ? " checked" : ""}${yoMismo ? " disabled" : ""}> Admin</label>
        <div class="acciones">
          <button class="btn mini" data-acc="guardar">Guardar</button>
          <button class="btn mini sec" data-acc="regenerar">Nuevo QR</button>
          ${yoMismo ? "" : `<button class="btn mini peligro" data-acc="desactivar">Quitar acceso</button>`}
          <button class="btn mini sec" data-acc="cancelar">Cerrar</button>
        </div>
      </div>`;
    }
    return html;
  }).join("");
  const sel = $("#p-familia"), prev = sel.value;
  sel.innerHTML = `<option value="__nueva">Familia propia</option>` +
    familias().filter((f) => deFamilia(f).some((m) => m.active !== false))
      .map((f) => `<option value="${esc(f)}"${f === prev ? " selected" : ""}>Con ${esc(nombreFamilia(f))}</option>`).join("");

  // Bebidas
  $("#aj-bebidas").innerHTML = S.season ? bebidas().map((b) => `<div class="fila-bebida${b.hidden ? " oculta" : ""}" data-did="${esc(b.id)}">
      <input class="nm" value="${esc(b.name)}" maxlength="40" aria-label="Nombre">
      <span class="precio"><input class="pr" inputmode="decimal" value="${b.price ? (+b.price).toFixed(2).replace(".", ",") : ""}" placeholder="0,00" aria-label="Precio de ${esc(b.name)}"><span class="sub">€</span></span>
      <button class="btn icono" data-acc="ocultar" aria-label="${b.hidden ? "Mostrar" : "Ocultar"} ${esc(b.name)}">${b.hidden
        ? '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18M10.6 5.1A9.7 9.7 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.1 6.1A17 17 0 0 0 2 12s3.5 7 10 7a9.6 9.6 0 0 0 5.4-1.6"/></svg>'
        : '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>'}</button>
      ${validos().some((t) => t.did === b.id) ? "" : `<button class="btn icono" data-acc="borrar" aria-label="Borrar ${esc(b.name)}"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg></button>`}
    </div>`).join("") : '<p class="sub" style="padding:16px">Crea antes una temporada.</p>';

  // Temporadas
  $("#aj-temporadas").innerHTML = Object.entries(S.seasons)
    .sort((a, b) => (b[1].year ?? 0) - (a[1].year ?? 0))
    .map(([id, s]) => `<div class="persona" data-sid="${esc(id)}"><span class="dos"><span class="nombre">${esc(s.name)}</span>
      ${s.active ? '<span class="etqs"><span class="etq admin">activa</span></span>' : ""}</span>
      ${s.active ? "" : `<button class="btn mini suave" data-acc="activar">Activar</button>`}</div>`).join("");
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
    if (acc === "editar") { editando = editando === pid ? null : pid; return pintarAjustes(); }
    if (acc === "cancelar") { editando = null; document.activeElement?.blur(); return pintarAjustes(); }
    if (acc === "guardar") {
      const ed = b.closest(".editor");
      const nombreN = ed.querySelector(".e-nombre").value.trim();
      if (!nombreN) return;
      const admin = ed.querySelector(".e-admin").checked;
      let family = ed.querySelector(".e-familia").value;
      if (family === "__nueva") family = pid;
      const batch = writeBatch(fs);
      batch.update(doc(fs, "members", pid), {
        name: nombreN, family, payer: "", kid: ed.querySelector(".e-nino").checked, admin,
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
    toast("Error", { sub: er.code || er.message });
  }
});

// Confirmación en dos toques (los diálogos del navegador molestan en el móvil).
function confirmar(boton, texto) {
  if (boton.classList.contains("seguro")) return true;
  const antes = boton.innerHTML, eraPeligro = boton.classList.contains("peligro");
  boton.classList.add("seguro", "peligro");
  boton.textContent = texto;
  setTimeout(() => {
    boton.classList.remove("seguro");
    if (!eraPeligro) boton.classList.remove("peligro");
    boton.innerHTML = antes;
  }, 3500);
  return false;
}

$("#f-persona").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("#p-nombre").value.trim();
  if (!name) return;
  const pid = nuevoId(), token = nuevoToken();
  let family = $("#p-familia").value;
  if (!family || family === "__nueva") family = pid;
  const batch = writeBatch(fs);
  batch.set(doc(fs, "members", pid), {
    name, family, payer: "", kid: $("#p-nino").checked, admin: false, active: true, order: Date.now(),
  });
  batch.set(doc(fs, "keys", token), { pid, role: "member" });
  batch.set(doc(fs, "secrets", pid), { token });
  try {
    await batch.commit();
    e.target.reset();
    document.activeElement?.blur();
    toast(name + " añadido");
  } catch (er) { toast("Error", { sub: er.code }); }
});

// Bebidas: se guardan al salir del campo.
$("#aj-bebidas").addEventListener("change", (e) => {
  const fila = e.target.closest(".fila-bebida");
  if (!fila || !S.season) return;
  const ref = doc(fs, "seasons", S.season, "drinks", fila.dataset.did);
  if (e.target.classList.contains("nm")) {
    const v = e.target.value.trim();
    if (v) updateDoc(ref, { name: v }).then(() => toast("Guardado")).catch((er) => toast("Error", { sub: er.code }));
  } else if (e.target.classList.contains("pr")) {
    const v = Math.max(0, Math.round((parseFloat(String(e.target.value).replace(",", ".")) || 0) * 100) / 100);
    updateDoc(ref, { price: v }).then(() => toast("Precio guardado")).catch((er) => toast("Error", { sub: er.code }));
  }
});
$("#aj-bebidas").addEventListener("click", (e) => {
  const borrar = e.target.closest("[data-acc=borrar]");
  if (borrar) {
    const did = borrar.closest(".fila-bebida").dataset.did;
    // Solo se puede borrar si nadie la tiene apuntada; si no, hay que ocultarla.
    if (validos().some((t) => t.did === did)) return toast("No se puede borrar", { sub: "Alguien ya la tiene apuntada. Puedes ocultarla." });
    if (!confirmar(borrar, "¿Borrar?")) return;
    const nombreB = S.drinks[did]?.name ?? "Bebida";
    return deleteDoc(doc(fs, "seasons", S.season, "drinks", did))
      .then(() => toast(nombreB + " borrada"))
      .catch((er) => toast("Error", { sub: er.code }));
  }
  const b = e.target.closest("[data-acc=ocultar]");
  if (!b) return;
  const did = b.closest(".fila-bebida").dataset.did;
  updateDoc(doc(fs, "seasons", S.season, "drinks", did), { hidden: !S.drinks[did]?.hidden })
    .catch((er) => toast("Error", { sub: er.code }));
});
$("#f-bebida").addEventListener("submit", (e) => {
  e.preventDefault();
  if (!S.season) return;
  const name = $("#b-nombre").value.trim();
  if (!name) return;
  const price = Math.max(0, parseFloat(String($("#b-precio").value).replace(",", ".")) || 0);
  setDoc(doc(collection(fs, "seasons", S.season, "drinks")), { name, price, order: Date.now(), hidden: false })
    .then(() => { e.target.reset(); toast(name + " añadida"); })
    .catch((er) => toast("Error", { sub: er.code }));
  document.activeElement?.blur();
});

// Temporadas
function desactivarOtras(sid, batch) {
  for (const [id, s] of Object.entries(S.seasons)) {
    if (id !== sid && s.active) batch.update(doc(fs, "seasons", id), { active: false });
  }
}
$("#aj-temporadas").addEventListener("click", (e) => {
  const b = e.target.closest("[data-acc=activar]");
  if (!b) return;
  const sid = b.closest("[data-sid]").dataset.sid;
  const batch = writeBatch(fs);
  desactivarOtras(sid, batch);
  batch.update(doc(fs, "seasons", sid), { active: true });
  batch.commit().catch((er) => toast("Error", { sub: er.code }));
});
$("#f-temporada").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("#t-nombre").value.trim();
  if (!name) return;
  const sid = nuevoId();
  const batch = writeBatch(fs);
  desactivarOtras(sid, batch);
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
  } catch (er) { toast("Error", { sub: er.code }); }
});

/* ---------- QR ---------- */
function verQR(pid, token) {
  if (!token) return toast("Esta persona no tiene QR", { sub: "Dale a Editar → Nuevo QR." });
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
    box.innerHTML = `<h3>Tenla a mano</h3><p class="sub">Añádela a tu pantalla de inicio y ábrela como una app.</p>
      <div class="filtros"><button class="btn oro" id="btn-instalar">Añadir a la pantalla de inicio</button><button class="btn sec" id="btn-no">Ahora no</button></div>`;
  } else if (ios) {
    box.innerHTML = `<h3>Tenla a mano</h3><p class="sub">Pulsa el botón de compartir de Safari y luego "Añadir a pantalla de inicio".</p>
      <div><button class="btn sec" id="btn-no">Entendido</button></div>`;
  } else return;
  box.hidden = false;
  $("#btn-instalar")?.addEventListener("click", async () => { eventoInstalar.prompt(); await eventoInstalar.userChoice; box.hidden = true; });
  $("#btn-no").addEventListener("click", () => { box.hidden = true; try { localStorage.setItem("cd-instalar-no", "1"); } catch (e) {} });
}

/* ---------- Puesta en marcha (solo la primera vez: ?setup) ---------- */
async function setup() {
  mostrar("setup");
  $("#saludo-sub").textContent = "";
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
      b1.set(doc(fs, "members", pid), { name, family: pid, payer: "", kid: false, admin: true, active: true, order: Date.now() });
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
