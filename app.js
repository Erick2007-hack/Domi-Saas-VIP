import { initializeApp, deleteApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  setDoc,
  addDoc,
  updateDoc,
  query,
  where,
  onSnapshot,
  serverTimestamp,
  runTransaction
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyCYoxqNn61VxJNtKmT9-Bp74y5Q9XQTpZo",
  authDomain: "domi-saas.firebaseapp.com",
  projectId: "domi-saas",
  storageBucket: "domi-saas.firebasestorage.app",
  messagingSenderId: "608109786098",
  appId: "1:608109786098:web:3d9ee392205a401c45f16b",
  measurementId: "G-JY8SWJX8LR"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

const VILLAVICENCIO_CENTER = [4.1420, -73.6266];
const DELIVERY_FEE_DEDUCTION = 1000;
const WELCOME_BONUS_AMOUNT = 25000;
const LOW_BALANCE_WARNING_THRESHOLD = 5000;
const BLOCKED_BALANCE_THRESHOLD = -1000;

const urlParams = new URLSearchParams(window.location.search);
const urlFlotaId = (urlParams.get("flota") || "").trim();

const state = {
  user: null,
  profile: null,
  urlFlota: null,
  fleets: [],
  unsubscribers: [],
  map: null,
  activePointMode: "pickup",
  pickup: null,
  dropoff: null,
  pickupMarker: null,
  dropoffMarker: null,
  routeLine: null,
  quotedKm: 0,
  quotedPrice: 8000,
  gerenteFleetDoc: null,
  gerenteOrders: [],
  gerenteDrivers: [],
  clientOrders: [],
  driverOrders: [],
  allMovements: []
};

const $ = (id) => document.getElementById(id);

function formatCOP(amount) {
  const num = Number(amount || 0);
  const sign = num < 0 ? "-" : "";
  return `${sign}$${Math.abs(Math.round(num)).toLocaleString("es-CO")}`;
}

function notify(message, type = "info") {
  const container = $("toastContainer");
  if (!container) return;
  const colorMap = {
    success: "bg-emerald-500 text-slate-950 border-emerald-400",
    error: "bg-rose-600 text-white border-rose-500",
    warn: "bg-amber-400 text-slate-950 border-amber-300",
    info: "bg-slate-800 text-white border-slate-700"
  };
  const el = document.createElement("div");
  el.className = `pointer-events-auto rounded-xl border px-4 py-3 text-xs font-bold shadow-lg transition ${colorMap[type] || colorMap.info}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    setTimeout(() => el.remove(), 250);
  }, 3800);
}

function getTodayBogotaKey() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bogota",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
}

function getDocDayKey(timestampField) {
  if (!timestampField) return getTodayBogotaKey();
  const dateObj = typeof timestampField.toDate === "function"
    ? timestampField.toDate()
    : new Date(timestampField);
  if (Number.isNaN(dateObj.getTime())) return getTodayBogotaKey();
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bogota",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(dateObj);
}

function cleanupSubscriptions() {
  state.unsubscribers.forEach((unsub) => {
    try {
      if (typeof unsub === "function") unsub();
    } catch (_) {}
  });
  state.unsubscribers = [];
}

function normalizePhoneForWhatsApp(phoneRaw) {
  let digits = String(phoneRaw || "").replace(/\D/g, "");
  if (digits.startsWith("57") && digits.length >= 12) return digits;
  if (digits.startsWith("0")) digits = digits.slice(1);
  if (!digits.startsWith("57")) digits = `57${digits}`;
  return digits;
}

function getFleetShareUrl(flotaId) {
  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}?flota=${encodeURIComponent(flotaId)}`;
}

async function createUserWithoutSigningOut(email, password) {
  const secondaryName = `Secondary_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const secondaryApp = initializeApp(firebaseConfig, secondaryName);
  const secondaryAuth = getAuth(secondaryApp);
  try {
    const cred = await createUserWithEmailAndPassword(secondaryAuth, email, password);
    return cred.user.uid;
  } finally {
    await signOut(secondaryAuth).catch(() => {});
    await deleteApp(secondaryApp).catch(() => {});
  }
}

async function loadUrlFleetContext() {
  const banner = $("fleetContextBanner");
  const fleetCodeEl = $("registerFleetCode");

  if (!urlFlotaId) {
    state.urlFlota = null;
    if (banner) banner.classList.add("hidden");
    if (fleetCodeEl) fleetCodeEl.textContent = "sin flota en URL";
    return;
  }

  if (fleetCodeEl) fleetCodeEl.textContent = urlFlotaId;

  try {
    const snap = await getDoc(doc(db, "flotas", urlFlotaId));
    if (snap.exists()) {
      state.urlFlota = { id: snap.id, ...snap.data() };
      if (banner) {
        banner.classList.remove("hidden");
        $("activeFleetName").textContent = state.urlFlota.nombre || state.urlFlota.id;
        $("activeFleetStatusText").textContent = "Cotizador y seguimiento exclusivos de esta flota en Villavicencio.";
      }
      $("brandTitle").textContent = state.urlFlota.nombre || "DomiSaaS Villavicencio";
    } else {
      state.urlFlota = null;
      if (banner) {
        banner.classList.remove("hidden");
        $("activeFleetName").textContent = `Flota (${urlFlotaId})`;
        $("activeFleetStatusText").textContent = "Enlace de flota detectado. Verifica que el ID exista en Firestore.";
      }
    }
  } catch (err) {
    console.error("Error cargando flota por URL:", err);
  }
}

function calculateQuoteFromKm(km) {
  const safeKm = Math.max(0, Number(km) || 0);
  const raw = safeKm * 2050;
  const rounded = Math.round(raw / 1000) * 1000;
  const finalPrice = Math.max(8000, rounded);
  return { km: safeKm, finalPrice };
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function initLeafletMap() {
  if (state.map || !$("villavicencioMap") || typeof L === "undefined") return;

  const map = L.map("villavicencioMap").setView(VILLAVICENCIO_CENTER, 13);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: "&copy; OpenStreetMap"
  }).addTo(map);

  map.on("click", async (e) => {
    const { lat, lng } = e.latlng;
    const label = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    setMapPoint(state.activePointMode, lat, lng, label);
  });

  state.map = map;
}

function setMapPoint(mode, lat, lng, label) {
  if (!state.map) return;

  if (mode === "pickup") {
    state.pickup = { lat, lng, label };
    if (state.pickupMarker) state.map.removeLayer(state.pickupMarker);
    state.pickupMarker = L.circleMarker([lat, lng], {
      radius: 9,
      color: "#059669",
      fillColor: "#10b981",
      fillOpacity: 0.95,
      weight: 3
    }).addTo(state.map).bindPopup(`Recogida: ${label}`).openPopup();

    $("pickupSummary").textContent = label;
    if (!state.dropoff) {
      setActivePointMode("dropoff");
    }
  } else {
    state.dropoff = { lat, lng, label };
    if (state.dropoffMarker) state.map.removeLayer(state.dropoffMarker);
    state.dropoffMarker = L.circleMarker([lat, lng], {
      radius: 9,
      color: "#e11d48",
      fillColor: "#f43f5e",
      fillOpacity: 0.95,
      weight: 3
    }).addTo(state.map).bindPopup(`Entrega: ${label}`).openPopup();

    $("dropoffSummary").textContent = label;
  }

  recalculateRouteAndQuote();
}

function setActivePointMode(mode) {
  state.activePointMode = mode;
  const btnPickup = $("btnSelectPickup");
  const btnDropoff = $("btnSelectDropoff");
  if (!btnPickup || !btnDropoff) return;

  if (mode === "pickup") {
    btnPickup.className = "px-3 py-1.5 rounded-lg bg-emerald-500 text-slate-950 text-xs font-extrabold";
    btnDropoff.className = "px-3 py-1.5 rounded-lg bg-slate-800 text-slate-200 text-xs font-bold border border-slate-700";
  } else {
    btnDropoff.className = "px-3 py-1.5 rounded-lg bg-rose-500 text-white text-xs font-extrabold";
    btnPickup.className = "px-3 py-1.5 rounded-lg bg-slate-800 text-slate-200 text-xs font-bold border border-slate-700";
  }
}

async function recalculateRouteAndQuote() {
  if (!state.pickup || !state.dropoff) {
    state.quotedKm = 0;
    state.quotedPrice = 8000;
    $("quotePriceDisplay").textContent = `Total estimado: ${formatCOP(8000)}`;
    $("quoteDistanceInfo").textContent = "Marca ambos puntos en el mapa para calcular la ruta.";
    return;
  }

  const { lat: lat1, lng: lng1 } = state.pickup;
  const { lat: lat2, lng: lng2 } = state.dropoff;

  let km = null;
  let routeCoords = null;

  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${lng1},${lat1};${lng2},${lat2}?overview=full&geometries=geojson`;
    const resp = await fetch(url);
    if (resp.ok) {
      const data = await resp.json();
      const route = data?.routes?.[0];
      if (route && typeof route.distance === "number") {
        km = route.distance / 1000;
        if (route.geometry?.coordinates?.length) {
          routeCoords = route.geometry.coordinates.map(([cLng, cLat]) => [cLat, cLng]);
        }
      }
    }
  } catch (_) {}

  if (km === null || Number.isNaN(km)) {
    km = haversineKm(lat1, lng1, lat2, lng2) * 1.25;
  }

  if (state.routeLine && state.map) {
    state.map.removeLayer(state.routeLine);
    state.routeLine = null;
  }

  if (state.map) {
    const coordsToDraw = routeCoords || [[lat1, lng1], [lat2, lng2]];
    state.routeLine = L.polyline(coordsToDraw, {
      color: "#10b981",
      weight: 4,
      opacity: 0.85,
      dashArray: routeCoords ? null : "6, 6"
    }).addTo(state.map);
    state.map.fitBounds(state.routeLine.getBounds(), { padding: [28, 28] });
  }

  const quote = calculateQuoteFromKm(km);
  state.quotedKm = quote.km;
  state.quotedPrice = quote.finalPrice;

  $("quotePriceDisplay").textContent = `Total estimado: ${formatCOP(quote.finalPrice)}`;
  $("quoteDistanceInfo").textContent = `Distancia calculada: ${quote.km.toFixed(2)} km`;
}

async function searchVillavicencioAddress() {
  const input = $("addressSearchInput");
  const resultsEl = $("addressResultsList");
  const qText = (input?.value || "").trim();
  if (!qText) return;

  resultsEl.innerHTML = `<p class="text-slate-400 py-1">Buscando en Villavicencio...</p>`;

  try {
    const queryEncoded = encodeURIComponent(`${qText}, Villavicencio, Meta, Colombia`);
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=5&countrycodes=co&q=${queryEncoded}`;
    const resp = await fetch(url, {
      headers: { "Accept": "application/json" }
    });
    const list = await resp.json();

    if (!Array.isArray(list) || list.length === 0) {
      resultsEl.innerHTML = `<p class="text-amber-300 py-1">Sin resultados en Villavicencio. Intenta con otro término o toca el mapa.</p>`;
      return;
    }

    resultsEl.innerHTML = "";
    list.forEach((item) => {
      const lat = parseFloat(item.lat);
      const lng = parseFloat(item.lon);
      const shortName = item.display_name.split(",").slice(0, 3).join(",");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "w-full text-left px-3 py-2 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-200 transition";
      btn.textContent = shortName;
      btn.addEventListener("click", () => {
        setMapPoint(state.activePointMode, lat, lng, shortName);
        if (state.map) state.map.setView([lat, lng], 15);
        resultsEl.innerHTML = "";
      });
      resultsEl.appendChild(btn);
    });
  } catch (err) {
    console.error(err);
    resultsEl.innerHTML = `<p class="text-rose-400 py-1">No se pudo consultar el buscador de direcciones.</p>`;
  }
    }
function hideAllRoleViews() {
  $("authSection").classList.add("hidden");
  $("superadminView").classList.add("hidden");
  $("cajeroView").classList.add("hidden");
  $("gerenteView").classList.add("hidden");
  $("domiciliarioView").classList.add("hidden");
  $("clientQuoterSection").classList.add("hidden");
}

function renderRoleInterface() {
  cleanupSubscriptions();
  hideAllRoleViews();

  const badge = $("roleBadge");
  const btnOpenAuth = $("btnOpenAuth");
  const btnLogout = $("btnLogout");

  if (!state.user || !state.profile) {
    badge.classList.add("hidden");
    btnOpenAuth.classList.remove("hidden");
    btnLogout.classList.add("hidden");
    $("authSection").classList.remove("hidden");

    if (urlFlotaId) {
      $("clientQuoterSection").classList.remove("hidden");
      initLeafletMap();
      setTimeout(() => state.map && state.map.invalidateSize(), 150);
    }
    return;
  }

  const rol = (state.profile.rol || "cliente").toLowerCase();
  badge.textContent = rol.toUpperCase();
  badge.classList.remove("hidden");
  btnOpenAuth.classList.add("hidden");
  btnLogout.classList.remove("hidden");

  if (rol === "superadmin") {
    $("superadminView").classList.remove("hidden");
    subscribeSuperAdmin();
  } else if (rol === "cajero") {
    $("cajeroView").classList.remove("hidden");
    subscribeCajero();
  } else if (rol === "gerente") {
    $("gerenteView").classList.remove("hidden");
    subscribeGerente();
  } else if (rol === "domiciliario") {
    $("domiciliarioView").classList.remove("hidden");
    subscribeDomiciliario();
  } else {
    $("clientQuoterSection").classList.remove("hidden");
    initLeafletMap();
    setTimeout(() => state.map && state.map.invalidateSize(), 150);
    subscribeCliente();
  }
}

onAuthStateChanged(auth, async (user) => {
  state.user = user || null;
  state.profile = null;

  if (!user) {
    renderRoleInterface();
    return;
  }

  try {
    const snap = await getDoc(doc(db, "users", user.uid));
    if (snap.exists()) {
      state.profile = { uid: user.uid, ...snap.data() };
    } else {
      const fallbackProfile = {
        uid: user.uid,
        nombre: user.email.split("@")[0],
        email: user.email,
        rol: "cliente",
        flotaId: urlFlotaId || ""
      };
      await setDoc(doc(db, "users", user.uid), {
        ...fallbackProfile,
        creadoEn: serverTimestamp()
      });
      state.profile = fallbackProfile;
    }
  } catch (err) {
    console.error("Error leyendo perfil:", err);
    notify("Error cargando tu perfil de usuario.", "error");
  }

  renderRoleInterface();
});

$("tabLogin").addEventListener("click", () => {
  $("tabLogin").className = "flex-1 py-2 rounded-lg text-xs font-bold bg-emerald-500 text-slate-950 transition";
  $("tabRegister").className = "flex-1 py-2 rounded-lg text-xs font-bold text-slate-400 hover:text-white transition";
  $("loginForm").classList.remove("hidden");
  $("registerForm").classList.add("hidden");
});

$("tabRegister").addEventListener("click", () => {
  $("tabRegister").className = "flex-1 py-2 rounded-lg text-xs font-bold bg-emerald-500 text-slate-950 transition";
  $("tabLogin").className = "flex-1 py-2 rounded-lg text-xs font-bold text-slate-400 hover:text-white transition";
  $("registerForm").classList.remove("hidden");
  $("loginForm").classList.add("hidden");
});

$("btnOpenAuth").addEventListener("click", () => {
  $("authSection").classList.remove("hidden");
  $("authSection").scrollIntoView({ behavior: "smooth" });
});

$("btnLogout").addEventListener("click", async () => {
  await signOut(auth);
  notify("Sesión cerrada.", "info");
});

$("loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = $("loginEmail").value.trim();
  const password = $("loginPassword").value;
  try {
    await signInWithEmailAndPassword(auth, email, password);
    notify("Bienvenido de vuelta.", "success");
  } catch (err) {
    notify(`Error al ingresar: ${err.message}`, "error");
  }
});

$("registerForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const nombre = $("regNombre").value.trim();
  const whatsapp = $("regWhatsapp").value.trim();
  const email = $("regEmail").value.trim();
  const password = $("regPassword").value;

  if (!urlFlotaId) {
    notify("Abre el enlace o QR de la flota (?flota=ID_FLOTA) para registrarte como Cliente.", "warn");
    return;
  }

  try {
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    await setDoc(doc(db, "users", cred.user.uid), {
      nombre,
      whatsapp,
      email,
      rol: "cliente",
      flotaId: urlFlotaId,
      creadoEn: serverTimestamp()
    });
    notify("Cuenta de Cliente creada con éxito.", "success");
  } catch (err) {
    notify(`No se pudo registrar: ${err.message}`, "error");
  }
});

async function applyFleetRecharge({ flotaId, rawAmount, origenRol }) {
  const montoIngresado = Number(rawAmount);
  if (!flotaId || Number.isNaN(montoIngresado) || montoIngresado <= 0) {
    throw new Error("Monto de recarga inválido.");
  }

  let bonoAplicado = false;
  let acreditado = montoIngresado;
  let nuevoSaldo = 0;
  let nombreFlota = flotaId;

  await runTransaction(db, async (transaction) => {
    const flotaRef = doc(db, "flotas", flotaId);
    const flotaSnap = await transaction.get(flotaRef);
    if (!flotaSnap.exists()) {
      throw new Error("La flota seleccionada no existe.");
    }

    const fData = flotaSnap.data();
    nombreFlota = fData.nombre || flotaId;
    const saldoActual = Number(fData.saldo || 0);
    const yaUsoBono = Boolean(fData.bonoPrimeraRecargaUsado);

    if (!yaUsoBono) {
      bonoAplicado = true;
      acreditado = montoIngresado * 2;
    } else {
      bonoAplicado = false;
      acreditado = montoIngresado;
    }

    nuevoSaldo = saldoActual + acreditado;

    transaction.update(flotaRef, {
      saldo: nuevoSaldo,
      bonoPrimeraRecargaUsado: true
    });

    const movRef = doc(collection(db, "movimientos_saldo"));
    transaction.set(movRef, {
      tipo: "recarga",
      flotaId,
      flotaNombre: nombreFlota,
      montoIngresado,
      montoAcreditado: acreditado,
      bonoDobleAplicado: bonoAplicado,
      saldoResultante: nuevoSaldo,
      realizadoPorUid: state.user?.uid || "",
      realizadoPorRol: origenRol || state.profile?.rol || "cajero",
      creadoEn: serverTimestamp()
    });
  });

  return { bonoAplicado, acreditado, nuevoSaldo, nombreFlota };
}

function subscribeSuperAdmin() {
  const unsubFleets = onSnapshot(collection(db, "flotas"), (snap) => {
    state.fleets = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderSuperAdminFleets();
  });

  const unsubOrders = onSnapshot(collection(db, "pedidos"), (snap) => {
    const orders = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const appeals = orders.filter((o) => o.estado === "en_apelacion" || Boolean(o.apelacion));
    $("saApelacionesCount").textContent = String(appeals.length);
    renderSuperAdminAppeals(appeals);
  });

  const unsubMovs = onSnapshot(collection(db, "movimientos_saldo"), (snap) => {
    const movs = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.creadoEn?.seconds || 0) - (a.creadoEn?.seconds || 0));
    state.allMovements = movs;
    $("saMovimientosCount").textContent = String(movs.length);
    renderSuperAdminLedger(movs);
  });

  state.unsubscribers.push(unsubFleets, unsubOrders, unsubMovs);
}

function renderSuperAdminFleets() {
  const listEl = $("saFleetsList");
  const selectEl = $("saRechargeFleetSelect");
  const totalSaldo = state.fleets.reduce((acc, f) => acc + Number(f.saldo || 0), 0);

  $("saTotalFlotas").textContent = String(state.fleets.length);
  $("saTotalSaldo").textContent = formatCOP(totalSaldo);

  const prevSelect = selectEl.value;
  selectEl.innerHTML = `<option value="">Selecciona una flota...</option>`;
  listEl.innerHTML = "";

  state.fleets.forEach((flota) => {
    const opt = document.createElement("option");
    opt.value = flota.id;
    opt.textContent = `${flota.nombre || flota.id} (${formatCOP(flota.saldo)})`;
    selectEl.appendChild(opt);

    const saldoNum = Number(flota.saldo || 0);
    const saldoClass = saldoNum < 0 ? "text-rose-400" : saldoNum <= LOW_BALANCE_WARNING_THRESHOLD ? "text-amber-300" : "text-emerald-400";
    const card = document.createElement("div");
    card.className = "rounded-xl bg-slate-950 border border-slate-800 p-3.5 space-y-1.5";
    card.innerHTML = `
      <div class="flex items-center justify-between gap-2">
        <p class="font-extrabold text-white truncate">${flota.nombre || flota.id}</p>
        <span class="font-black ${saldoClass}">${formatCOP(saldoNum)}</span>
      </div>
      <p class="text-[11px] text-slate-400 truncate">Gerente: ${flota.gerenteEmail || flota.gerenteUid || "N/A"}</p>
      <p class="text-[11px] text-slate-400">Comisión domi: <strong class="text-slate-200">${flota.porcentajeDomiciliario ?? 80}%</strong> • Bono 1ª recarga: <strong class="text-slate-200">${flota.bonoPrimeraRecargaUsado ? "Usado" : "Disponible (2x)"}</strong></p>
      <p class="text-[10px] font-mono text-emerald-400 break-all pt-1">${getFleetShareUrl(flota.id)}</p>
    `;
    listEl.appendChild(card);
  });

  if (prevSelect) selectEl.value = prevSelect;
}

function renderSuperAdminAppeals(appeals) {
  const el = $("saAppealsList");
  if (!appeals.length) {
    el.innerHTML = `<p class="text-slate-400">Sin apelaciones registradas.</p>`;
    return;
  }
  el.innerHTML = "";
  appeals.forEach((ped) => {
    const ap = ped.apelacion || {};
    const div = document.createElement("div");
    div.className = "rounded-xl bg-slate-950 border border-amber-500/30 p-3 space-y-1";
    div.innerHTML = `
      <div class="flex items-center justify-between">
        <span class="font-bold text-white">${ped.referencia || ped.id}</span>
        <span class="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 font-bold">${ped.estado}</span>
      </div>
      <p class="text-slate-300">Anterior: <strong>${formatCOP(ap.precioAnterior ?? ped.precio)}</strong> → Propuesto: <strong class="text-amber-300">${formatCOP(ap.nuevoPrecio ?? ped.precio)}</strong></p>
      <p class="text-slate-400">Motivo: ${ap.motivo || "Sin motivo"}</p>
    `;
    el.appendChild(div);
  });
}

function renderSuperAdminLedger(movs) {
  const el = $("saLedgerList");
  if (!movs.length) {
    el.innerHTML = `<p class="text-slate-400">Aún no hay movimientos registrados.</p>`;
    return;
  }
  el.innerHTML = "";
  movs.slice(0, 40).forEach((m) => {
    const isRecharge = m.tipo === "recarga";
    const div = document.createElement("div");
    div.className = "rounded-xl bg-slate-950 border border-slate-800 p-2.5 flex items-center justify-between gap-2";
    div.innerHTML = `
      <div class="min-w-0">
        <p class="font-bold text-white truncate">${isRecharge ? `Recarga • ${m.flotaNombre || m.flotaId}` : `Cobro entrega • ${m.pedidoRef || m.pedidoId}`}</p>
        <p class="text-[11px] text-slate-400">${isRecharge ? `Ingresó ${formatCOP(m.montoIngresado)}${m.bonoDobleAplicado ? " (Bono 2x)" : ""}` : `Flota ID: ${m.flotaId}`}</p>
      </div>
      <div class="text-right shrink-0">
        <p class="font-black ${isRecharge ? "text-emerald-400" : "text-rose-400"}">${isRecharge ? `+${formatCOP(m.montoAcreditado)}` : `-${formatCOP(Math.abs(m.montoAcreditado || DELIVERY_FEE_DEDUCTION))}`}</p>
        <p class="text-[10px] text-slate-400">Saldo: ${formatCOP(m.saldoResultante)}</p>
      </div>
    `;
    el.appendChild(div);
  });
}

$("createFleetForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const nombreFlota = $("fleetNombre").value.trim();
  const gerenteNombre = $("gerenteNombre").value.trim();
  const gerenteWhatsapp = $("gerenteWhatsapp").value.trim();
  const gerenteEmail = $("gerenteEmail").value.trim();
  const gerentePassword = $("gerentePassword").value;

  try {
    const gerenteUid = await createUserWithoutSigningOut(gerenteEmail, gerentePassword);
    const slugBase = nombreFlota.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") || "flota";
    const flotaId = `${slugBase}-${Date.now().toString(36).slice(-4)}`;

    await setDoc(doc(db, "flotas", flotaId), {
      nombre: nombreFlota,
      gerenteUid,
      gerenteEmail,
      saldo: WELCOME_BONUS_AMOUNT,
      bonoPrimeraRecargaUsado: false,
      porcentajeDomiciliario: 80,
      creadoEn: serverTimestamp()
    });

    await setDoc(doc(db, "users", gerenteUid), {
      nombre: gerenteNombre,
      whatsapp: gerenteWhatsapp,
      email: gerenteEmail,
      rol: "gerente",
      flotaId,
      creadoEn: serverTimestamp()
    });

    await addDoc(collection(db, "movimientos_saldo"), {
      tipo: "recarga",
      flotaId,
      flotaNombre: nombreFlota,
      montoIngresado: 0,
      montoAcreditado: WELCOME_BONUS_AMOUNT,
      bonoDobleAplicado: false,
      bonoBienvenida: true,
      saldoResultante: WELCOME_BONUS_AMOUNT,
      realizadoPorUid: state.user.uid,
      realizadoPorRol: "superadmin",
      creadoEn: serverTimestamp()
    });

    $("createFleetForm").reset();
    notify(`Flota "${nombreFlota}" creada con $25,000 de bono.`, "success");
  } catch (err) {
    notify(`Error creando flota: ${err.message}`, "error");
  }
});

$("createCashierForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const nombre = $("cajeroNombre").value.trim();
  const email = $("cajeroEmail").value.trim();
  const password = $("cajeroPassword").value;

  try {
    const uid = await createUserWithoutSigningOut(email, password);
    await setDoc(doc(db, "users", uid), {
      nombre,
      email,
      rol: "cajero",
      creadoEn: serverTimestamp()
    });
    $("createCashierForm").reset();
    notify(`Cajero "${nombre}" creado.`, "success");
  } catch (err) {
    notify(`Error creando cajero: ${err.message}`, "error");
  }
});

$("saRechargeForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const flotaId = $("saRechargeFleetSelect").value;
  const monto = Number($("saRechargeAmount").value);
  try {
    const res = await applyFleetRecharge({ flotaId, rawAmount: monto, origenRol: "superadmin" });
    $("saRechargeAmount").value = "";
    notify(
      `Recarga en ${res.nombreFlota}: acreditados ${formatCOP(res.acreditado)}${res.bonoAplicado ? " (BONO DOBLE 1ª RECARGA)" : ""}. Nuevo saldo: ${formatCOP(res.nuevoSaldo)}`,
      "success"
    );
  } catch (err) {
    notify(err.message, "error");
  }
});

function subscribeCajero() {
  const unsubFleets = onSnapshot(collection(db, "flotas"), (snap) => {
    state.fleets = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderCajeroFleetOptions();
  });

  const unsubMovs = onSnapshot(collection(db, "movimientos_saldo"), (snap) => {
    const movs = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((m) => m.tipo === "recarga")
      .sort((a, b) => (b.creadoEn?.seconds || 0) - (a.creadoEn?.seconds || 0));
    renderCajeroLedger(movs);
  });

  state.unsubscribers.push(unsubFleets, unsubMovs);
}

function renderCajeroFleetOptions() {
  const term = ($("cajeroSearchInput")?.value || "").trim().toLowerCase();
  const selectEl = $("cajeroFleetSelect");
  const prev = selectEl.value;

  const filtered = state.fleets.filter((f) => {
    if (!term) return true;
    const n = (f.nombre || "").toLowerCase();
    const em = (f.gerenteEmail || "").toLowerCase();
    return n.includes(term) || em.includes(term);
  });

  selectEl.innerHTML = `<option value="">Selecciona una flota (${filtered.length})...</option>`;
  filtered.forEach((f) => {
    const opt = document.createElement("option");
    opt.value = f.id;
    opt.textContent = `${f.nombre || f.id} — ${f.gerenteEmail || "sin correo"} (${formatCOP(f.saldo)})`;
    selectEl.appendChild(opt);
  });

  if (prev && filtered.some((f) => f.id === prev)) {
    selectEl.value = prev;
  }
  updateCajeroSelectedInfo();
}

function updateCajeroSelectedInfo() {
  const id = $("cajeroFleetSelect").value;
  const infoEl = $("cajeroSelectedFleetInfo");
  const f = state.fleets.find((item) => item.id === id);
  if (!f) {
    infoEl.textContent = "Selecciona una flota para ver su saldo actual y si aplica bono doble.";
    return;
  }
  const dobleTxt = f.bonoPrimeraRecargaUsado
    ? "Ya usó el bono doble (acredita 1:1)."
    : "Aplica BONO 50% OFF: acreditará el DOBLE del monto ingresado.";
  infoEl.innerHTML = `Saldo actual: <strong class="text-emerald-400">${formatCOP(f.saldo)}</strong> • ${dobleTxt}`;
}

function renderCajeroLedger(movs) {
  const el = $("cajeroLedgerList");
  if (!movs.length) {
    el.innerHTML = `<p class="text-slate-400">No hay recargas registradas aún.</p>`;
    return;
  }
  el.innerHTML = "";
  movs.forEach((m) => {
    const div = document.createElement("div");
    div.className = "rounded-xl bg-slate-950 border border-slate-800 p-3 flex items-center justify-between gap-2";
    div.innerHTML = `
      <div>
        <p class="font-bold text-white">${m.flotaNombre || m.flotaId}</p>
        <p class="text-[11px] text-slate-400">Ingresado: ${formatCOP(m.montoIngresado)} ${m.bonoDobleAplicado ? "• <span class='text-emerald-400 font-bold'>Doble 1ª recarga</span>" : ""}</p>
      </div>
      <div class="text-right">
        <p class="font-black text-emerald-400">+${formatCOP(m.montoAcreditado)}</p>
        <p class="text-[10px] text-slate-400">Saldo: ${formatCOP(m.saldoResultante)}</p>
      </div>
    `;
    el.appendChild(div);
  });
}

$("cajeroSearchInput").addEventListener("input", renderCajeroFleetOptions);
$("cajeroFleetSelect").addEventListener("change", updateCajeroSelectedInfo);

$("cajeroRechargeForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const flotaId = $("cajeroFleetSelect").value;
  const monto = Number($("cajeroAmountInput").value);
  try {
    const res = await applyFleetRecharge({ flotaId, rawAmount: monto, origenRol: "cajero" });
    $("cajeroAmountInput").value = "";
    notify(
      `Recarga acreditada: ${formatCOP(res.acreditado)} en ${res.nombreFlota}. Saldo actual: ${formatCOP(res.nuevoSaldo)}`,
      "success"
    );
  } catch (err) {
    notify(err.message, "error");
  }
});
