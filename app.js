import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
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
      const superAdminsSnap = await getDocs(
        query(collection(db, "users"), where("rol", "==", "superadmin"))
      );
      const assignedRole = superAdminsSnap.empty ? "superadmin" : "cliente";

      const newProfile = {
        uid: user.uid,
        nombre: user.email.split("@")[0],
        email: user.email,
        rol: assignedRole,
        flotaId: assignedRole === "cliente" ? (urlFlotaId || "") : ""
      };

      await setDoc(doc(db, "users", user.uid), {
        ...newProfile,
        creadoEn: serverTimestamp()
      });

      state.profile = newProfile;

      if (assignedRole === "superadmin") {
        notify("Primer ingreso detectado: quedaste registrado como SuperAdmin.", "success");
      }
    }
  } catch (err) {
    console.error("Error cargando perfil:", err);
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
function subscribeGerente() {
  const flotaId = state.profile?.flotaId;
  if (!flotaId) {
    notify("Tu perfil de Gerente no tiene una flotaId asignada.", "error");
    return;
  }

  const unsubFleet = onSnapshot(doc(db, "flotas", flotaId), (snap) => {
    if (!snap.exists()) return;
    state.gerenteFleetDoc = { id: snap.id, ...snap.data() };
    renderGerenteHeaderAndQR();
    renderGerenteCorte();
  });

  const unsubDrivers = onSnapshot(
    query(collection(db, "users"), where("flotaId", "==", flotaId), where("rol", "==", "domiciliario")),
    (snap) => {
      state.gerenteDrivers = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderGerenteDriversList();
      renderGerenteOrders();
    }
  );

  const unsubOrders = onSnapshot(
    query(collection(db, "pedidos"), where("flotaId", "==", flotaId)),
    (snap) => {
      state.gerenteOrders = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (b.creadoEn?.seconds || 0) - (a.creadoEn?.seconds || 0));
      renderGerenteOrders();
      renderGerenteCorte();
    }
  );

  state.unsubscribers.push(unsubFleet, unsubDrivers, unsubOrders);
}

function renderGerenteHeaderAndQR() {
  const f = state.gerenteFleetDoc;
  if (!f) return;

  const saldo = Number(f.saldo || 0);
  $("gerenteSaldoVal").textContent = formatCOP(saldo);
  $("gerenteBonoEstado").textContent = f.bonoPrimeraRecargaUsado ? "Ya utilizado (1:1)" : "Disponible (2x saldo)";
  $("commissionInput").value = f.porcentajeDomiciliario ?? 80;

  const alertBox = $("gerenteSaldoAlert");
  if (saldo <= BLOCKED_BALANCE_THRESHOLD) {
    alertBox.className = "rounded-2xl p-4 border bg-rose-950/80 border-rose-500 text-rose-200 text-sm font-bold";
    alertBox.textContent = `Saldo en ${formatCOP(saldo)}: se han bloqueado nuevos pedidos para tu flota hasta que realices una recarga.`;
    alertBox.classList.remove("hidden");
  } else if (saldo <= 0) {
    alertBox.className = "rounded-2xl p-4 border bg-amber-950/80 border-amber-500 text-amber-200 text-sm font-bold";
    alertBox.textContent = `Saldo en ${formatCOP(saldo)}: solo queda margen para 1 pedido adicional (hasta -$1,000). Recarga pronto.`;
    alertBox.classList.remove("hidden");
  } else if (saldo <= LOW_BALANCE_WARNING_THRESHOLD) {
    alertBox.className = "rounded-2xl p-4 border bg-amber-950/60 border-amber-400/60 text-amber-200 text-sm font-bold";
    alertBox.textContent = `Alerta de saldo bajo (${formatCOP(saldo)}): tu saldo es menor o igual a $5,000. Considera recargar.`;
    alertBox.classList.remove("hidden");
  } else {
    alertBox.classList.add("hidden");
  }

  const shareUrl = getFleetShareUrl(f.id);
  $("gerenteShareUrlText").textContent = shareUrl;

  const qrBox = $("gerenteQrBox");
  qrBox.innerHTML = "";
  if (typeof QRCode !== "undefined") {
    new QRCode(qrBox, {
      text: shareUrl,
      width: 148,
      height: 148,
      colorDark: "#0f172a",
      colorLight: "#ffffff"
    });
  }
}

function renderGerenteDriversList() {
  const el = $("gerenteDriversList");
  if (!state.gerenteDrivers.length) {
    el.innerHTML = `<p class="text-slate-400">Aún no has registrado domiciliarios.</p>`;
    return;
  }
  el.innerHTML = "";
  state.gerenteDrivers.forEach((d) => {
    const avail = Boolean(d.disponible);
    const row = document.createElement("div");
    row.className = "flex items-center justify-between rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5";
    row.innerHTML = `
      <span class="font-semibold text-white truncate">${d.nombre || d.email}</span>
      <span class="px-2 py-0.5 rounded text-[10px] font-bold ${avail ? "bg-emerald-500/20 text-emerald-300" : "bg-slate-800 text-slate-400"}">
        ${avail ? "Disponible" : "No disponible"}
      </span>
    `;
    el.appendChild(row);
  });
}

function renderGerenteOrders() {
  const el = $("gerenteOrdersList");
  if (!state.gerenteOrders.length) {
    el.innerHTML = `<p class="text-slate-400">No hay pedidos en esta flota todavía.</p>`;
    return;
  }

  const availableDrivers = state.gerenteDrivers.filter((d) => Boolean(d.disponible));
  const driverPool = availableDrivers.length ? availableDrivers : state.gerenteDrivers;

  el.innerHTML = "";
  state.gerenteOrders.forEach((ped) => {
    const currentPrice = Number(ped.precio || 8000);
    const card = document.createElement("div");
    card.className = "rounded-xl bg-slate-950 border border-slate-800 p-3.5 space-y-2.5";

    const canApproveOrAssign = ped.estado === "pendiente_aprobacion" || ped.estado === "aprobado_cliente";

    card.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p class="font-extrabold text-white text-sm">${ped.referencia || "Envío"} — <span class="text-emerald-400">${formatCOP(currentPrice)}</span></p>
          <p class="text-[11px] text-slate-400">${ped.descripcion || ""} • Pago: <strong class="text-slate-200">${ped.metodoPago || "Efectivo origen"}</strong> • Recibe: ${ped.telefonoRecibe || ""}</p>
        </div>
        <span class="px-2.5 py-1 rounded-full text-[11px] font-bold bg-slate-800 text-sky-300">${ped.estado}</span>
      </div>

      <div class="text-[11px] text-slate-400 grid sm:grid-cols-2 gap-1">
        <p class="truncate">📍 Recoge: ${ped.pickup?.label || ""}</p>
        <p class="truncate">🏁 Entrega: ${ped.dropoff?.label || ""}</p>
      </div>

      ${ped.domiciliarioNombre ? `<p class="text-[11px] text-emerald-300">Domiciliario asignado: <strong>${ped.domiciliarioNombre}</strong></p>` : ""}

      <div class="flex flex-wrap items-center gap-2 pt-1">
        ${canApproveOrAssign ? `
          <input type="number" min="8000" step="500" value="${currentPrice}" data-price-input="${ped.id}" title="Confirmar o rebajar tarifa" class="w-28 rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-xs text-white font-bold" />
          <select data-driver-select="${ped.id}" class="rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-xs text-white">
            <option value="">Asignar domiciliario...</option>
            ${driverPool.map((d) => `<option value="${d.id}">${d.nombre || d.email} ${d.disponible ? "(Libre)" : ""}</option>`).join("")}
          </select>
          <button type="button" data-action="confirm-assign" data-id="${ped.id}" class="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold">
            Confirmar / Rebajar y Asignar
          </button>
        ` : ""}

        ${ped.estado !== "entregado" && ped.estado !== "cancelado" ? `
          <button type="button" data-action="open-appeal" data-id="${ped.id}" class="px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 text-xs font-bold">
            Apelar Tarifa
          </button>
        ` : ""}
      </div>
    `;
    el.appendChild(card);
  });

  el.querySelectorAll("button[data-action]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const action = btn.getAttribute("data-action");
      const orderId = btn.getAttribute("data-id");
      const pedido = state.gerenteOrders.find((o) => o.id === orderId);
      if (!pedido) return;

      if (action === "confirm-assign") {
        const priceInput = el.querySelector(`input[data-price-input="${orderId}"]`);
        const driverSelect = el.querySelector(`select[data-driver-select="${orderId}"]`);
        const requestedPrice = Number(priceInput?.value ?? pedido.precio);
        const currentPrice = Number(pedido.precio || requestedPrice);

        if (requestedPrice > currentPrice) {
          notify("En este botón solo puedes confirmar o rebajar el precio. Para subirlo usa 'Apelar Tarifa'.", "warn");
          return;
        }

        const driverId = driverSelect?.value || "";
        const driverDoc = state.gerenteDrivers.find((d) => d.id === driverId);
        if (!driverId || !driverDoc) {
          notify("Selecciona un domiciliario para asignar el pedido.", "warn");
          return;
        }

        try {
          await updateDoc(doc(db, "pedidos", orderId), {
            precio: requestedPrice,
            domiciliarioId: driverDoc.id,
            domiciliarioNombre: driverDoc.nombre || driverDoc.email,
            domiciliarioWhatsapp: driverDoc.whatsapp || "",
            estado: "asignado",
            asignadoEn: serverTimestamp()
          });
          notify(`Pedido asignado a ${driverDoc.nombre || driverDoc.email}.`, "success");
        } catch (err) {
          notify(`Error asignando pedido: ${err.message}`, "error");
        }
      } else if (action === "open-appeal") {
        $("appealOrderId").value = pedido.id;
        $("appealOrderInfo").textContent = `Pedido: ${pedido.referencia || pedido.id} • Tarifa actual: ${formatCOP(pedido.precio)}`;
        $("appealNewPrice").value = Number(pedido.precio || 8000);
        $("appealReason").value = "";
        $("appealModal").classList.remove("hidden");
      }
    });
  });
}

function renderGerenteCorte() {
  const todayKey = getTodayBogotaKey();
  const pct = Number(state.gerenteFleetDoc?.porcentajeDomiciliario ?? 80) / 100;

  const deliveredToday = state.gerenteOrders.filter((p) => {
    if (p.estado !== "entregado") return false;
    return getDocDayKey(p.entregadoEn || p.actualizadoEn || p.creadoEn) === todayKey;
  });

  const totalRecaudado = deliveredToday.reduce((sum, p) => sum + Number(p.precio || 0), 0);
  const gananciaDomis = Math.round(totalRecaudado * pct);
  const gananciaFlota = totalRecaudado - gananciaDomis;

  $("gerenteCorteFecha").textContent = `Fecha: ${todayKey} • Entregas hoy: ${deliveredToday.length}`;
  $("gerenteCorteTotal").textContent = formatCOP(totalRecaudado);
  $("gerenteCorteFlota").textContent = formatCOP(gananciaFlota);
  $("gerenteCorteDomis").textContent = formatCOP(gananciaDomis);

  const itemsEl = $("gerenteCorteItems");
  if (!deliveredToday.length) {
    itemsEl.innerHTML = `<p class="text-slate-400 py-2">Aún no hay pedidos entregados hoy.</p>`;
    return;
  }

  itemsEl.innerHTML = "";
  deliveredToday.forEach((p) => {
    const val = Number(p.precio || 0);
    const domiShare = Math.round(val * pct);
    const fleetShare = val - domiShare;
    const row = document.createElement("div");
    row.className = "py-2 flex flex-wrap items-center justify-between gap-2";
    row.innerHTML = `
      <div>
        <p class="font-bold text-white">${p.referencia || "Envío"} - ${formatCOP(val)}</p>
        <p class="text-[11px] text-slate-400">Domiciliario: ${p.domiciliarioNombre || "N/A"}</p>
      </div>
      <div class="text-right text-[11px]">
        <span class="text-emerald-400 font-bold">Domi: ${formatCOP(domiShare)}</span> •
        <span class="text-sky-400 font-bold">Flota: ${formatCOP(fleetShare)}</span>
      </div>
    `;
    itemsEl.appendChild(row);
  });
}

$("commissionForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const flotaId = state.profile?.flotaId;
  const pct = Number($("commissionInput").value);
  if (!flotaId || pct < 1 || pct > 99) return;

  try {
    await updateDoc(doc(db, "flotas", flotaId), {
      porcentajeDomiciliario: pct
    });
    notify(`Porcentaje de domiciliario actualizado al ${pct}%.`, "success");
  } catch (err) {
    notify(`Error guardando porcentaje: ${err.message}`, "error");
  }
});

$("createDriverForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const flotaId = state.profile?.flotaId;
  if (!flotaId) return;

  const nombre = $("driverNombre").value.trim();
  const whatsapp = $("driverWhatsapp").value.trim();
  const email = $("driverEmail").value.trim();
  const password = $("driverPassword").value;

  try {
    const uid = await createUserWithoutSigningOut(email, password);
    await setDoc(doc(db, "users", uid), {
      nombre,
      whatsapp,
      email,
      rol: "domiciliario",
      flotaId,
      disponible: false,
      creadoEn: serverTimestamp()
    });
    $("createDriverForm").reset();
    notify(`Domiciliario "${nombre}" creado en tu flota.`, "success");
  } catch (err) {
    notify(`Error creando domiciliario: ${err.message}`, "error");
  }
});

$("btnCancelAppealModal").addEventListener("click", () => {
  $("appealModal").classList.add("hidden");
});

$("appealForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const orderId = $("appealOrderId").value;
  const nuevoPrecio = Number($("appealNewPrice").value);
  const motivo = $("appealReason").value.trim();
  const pedido = state.gerenteOrders.find((o) => o.id === orderId);
  if (!pedido) return;

  try {
    await updateDoc(doc(db, "pedidos", orderId), {
      estado: "en_apelacion",
      apelacion: {
        precioAnterior: Number(pedido.precio || 8000),
        nuevoPrecio,
        motivo,
        creadaEn: new Date().toISOString()
      }
    });
    $("appealModal").classList.add("hidden");
    notify("Apelación enviada al cliente.", "warn");
  } catch (err) {
    notify(`Error enviando apelación: ${err.message}`, "error");
  }
});

function subscribeDomiciliario() {
  const uid = state.user.uid;
  const flotaId = state.profile?.flotaId;

  const unsubUser = onSnapshot(doc(db, "users", uid), (snap) => {
    if (!snap.exists()) return;
    const uData = snap.data();
    state.profile = { ...state.profile, ...uData };
    const isAvail = Boolean(uData.disponible);
    $("driverAvailabilityLabel").textContent = isAvail ? "Disponible para recibir pedidos" : "Desconectado";
    $("driverAvailabilityLabel").className = `text-lg font-black ${isAvail ? "text-emerald-400" : "text-slate-300"}`;
    $("btnToggleAvailability").textContent = isAvail ? "Desactivar Disponibilidad" : "Activar Disponibilidad";
    $("btnToggleAvailability").className = isAvail
      ? "px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-extrabold transition"
      : "px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-extrabold transition";
  });

  if (flotaId) {
    const unsubFleet = onSnapshot(doc(db, "flotas", flotaId), (snap) => {
      if (snap.exists()) {
        state.gerenteFleetDoc = { id: snap.id, ...snap.data() };
        renderDriverCorte();
      }
    });
    state.unsubscribers.push(unsubFleet);
  }

  const unsubOrders = onSnapshot(
    query(collection(db, "pedidos"), where("domiciliarioId", "==", uid)),
    (snap) => {
      state.driverOrders = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (b.creadoEn?.seconds || 0) - (a.creadoEn?.seconds || 0));
      renderDriverOrders();
      renderDriverCorte();
    }
  );

  state.unsubscribers.push(unsubUser, unsubOrders);
}

$("btnToggleAvailability").addEventListener("click", async () => {
  const nextVal = !Boolean(state.profile?.disponible);
  try {
    await updateDoc(doc(db, "users", state.user.uid), { disponible: nextVal });
    notify(nextVal ? "Ahora estás disponible." : "Disponibilidad desactivada.", "info");
  } catch (err) {
    notify(`Error cambiando disponibilidad: ${err.message}`, "error");
  }
});
        async function markOrderPickedUp(orderId) {
  await updateDoc(doc(db, "pedidos", orderId), {
    estado: "recogido",
    recogidoEn: serverTimestamp()
  });
  notify("Pedido marcado como RECOGIDO.", "success");
}

async function markOrderDeliveredAndCharged(pedido) {
  const orderRef = doc(db, "pedidos", pedido.id);
  const fleetRef = doc(db, "flotas", pedido.flotaId);
  const movRef = doc(collection(db, "movimientos_saldo"));

  await runTransaction(db, async (transaction) => {
    const orderSnap = await transaction.get(orderRef);
    const fleetSnap = await transaction.get(fleetRef);
    if (!orderSnap.exists()) throw new Error("El pedido no existe.");
    if (!fleetSnap.exists()) throw new Error("La flota del pedido no existe.");

    const currentOrderData = orderSnap.data();
    if (currentOrderData.estado === "entregado") {
      throw new Error("Este pedido ya fue marcado como entregado.");
    }

    const saldoActual = Number(fleetSnap.data().saldo || 0);
    const nuevoSaldo = saldoActual - DELIVERY_FEE_DEDUCTION;

    transaction.update(orderRef, {
      estado: "entregado",
      cobrado: true,
      cobroRegistradoAutomaticamente: true,
      entregadoEn: serverTimestamp()
    });

    transaction.update(fleetRef, {
      saldo: nuevoSaldo
    });

    transaction.set(movRef, {
      tipo: "descuento_entrega",
      flotaId: pedido.flotaId,
      flotaNombre: fleetSnap.data().nombre || pedido.flotaId,
      pedidoId: pedido.id,
      pedidoRef: pedido.referencia || "Envío",
      valorPedido: Number(currentOrderData.precio || 0),
      montoAcreditado: -DELIVERY_FEE_DEDUCTION,
      saldoResultante: nuevoSaldo,
      domiciliarioId: state.user.uid,
      creadoEn: serverTimestamp()
    });
  });
}

function renderDriverOrders() {
  const el = $("driverOrdersList");
  const active = state.driverOrders.filter((p) => p.estado !== "entregado" && p.estado !== "cancelado");

  if (!active.length) {
    el.innerHTML = `<div class="rounded-xl bg-slate-900 border border-slate-800 p-4 text-slate-400">No tienes pedidos activos asignados en este momento.</div>`;
    return;
  }

  el.innerHTML = "";
  active.forEach((ped) => {
    const isDropoffStage = ped.estado === "recogido";
    const targetCoords = isDropoffStage ? ped.dropoff : ped.pickup;
    const lat = targetCoords?.lat ?? VILLAVICENCIO_CENTER[0];
    const lng = targetCoords?.lng ?? VILLAVICENCIO_CENTER[1];
    const mapsUrl = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
    const waPhone = normalizePhoneForWhatsApp(ped.telefonoRecibe || ped.clienteWhatsapp || "");
    const waUrl = `https://wa.me/${waPhone}?text=${encodeURIComponent(`Hola, soy tu domiciliario de ${ped.referencia || "tu envío"} en Villavicencio.`)}`;

    const card = document.createElement("div");
    card.className = "rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-3";
    card.innerHTML = `
      <div class="flex items-start justify-between gap-2">
        <div>
          <p class="font-black text-white text-base">${ped.referencia || "Envío"} • <span class="text-emerald-400">${formatCOP(ped.precio)}</span></p>
          <p class="text-xs text-slate-300">${ped.descripcion || ""}</p>
          <p class="text-[11px] text-amber-300 font-bold mt-0.5">Cobro: ${ped.metodoPago || "Efectivo origen"} (registrado automáticamente)</p>
        </div>
        <span class="px-2.5 py-1 rounded-full bg-sky-500/15 text-sky-300 text-[11px] font-bold uppercase">${ped.estado}</span>
      </div>

      <div class="text-xs text-slate-300 space-y-1 bg-slate-950 rounded-xl p-3 border border-slate-800">
        <p><strong class="text-emerald-400">Recogida:</strong> ${ped.pickup?.label || ""}</p>
        <p><strong class="text-rose-400">Entrega:</strong> ${ped.dropoff?.label || ""}</p>
        <p><strong class="text-slate-400">Teléfono recibe:</strong> ${ped.telefonoRecibe || ""}</p>
      </div>

      <div class="grid grid-cols-2 gap-2">
        <a href="${mapsUrl}" target="_blank" rel="noopener noreferrer" class="py-2.5 px-3 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-extrabold text-center">
          Abrir Google Maps
        </a>
        <a href="${waUrl}" target="_blank" rel="noopener noreferrer" class="py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold text-center">
          WhatsApp Cliente
        </a>
      </div>

      <div class="pt-1">
        ${ped.estado === "asignado" ? `
          <button type="button" data-step="pickup" data-id="${ped.id}" class="w-full py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-sm font-black">
            Marcar Recogido
          </button>
        ` : ""}
        ${ped.estado === "recogido" ? `
          <button type="button" data-step="deliver" data-id="${ped.id}" class="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-black">
            Marcar Entregado y Cobrado
          </button>
        ` : ""}
      </div>
    `;
    el.appendChild(card);
  });

  el.querySelectorAll("button[data-step]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const step = btn.getAttribute("data-step");
      const orderId = btn.getAttribute("data-id");
      const pedido = state.driverOrders.find((p) => p.id === orderId);
      if (!pedido) return;
      btn.disabled = true;
      try {
        if (step === "pickup") {
          await markOrderPickedUp(orderId);
        } else if (step === "deliver") {
          await markOrderDeliveredAndCharged(pedido);
          notify("Pedido ENTREGADO y cobrado. Se descontaron $1,000 al saldo de la flota.", "success");
        }
      } catch (err) {
        notify(err.message, "error");
        btn.disabled = false;
      }
    });
  });
}

function renderDriverCorte() {
  const todayKey = getTodayBogotaKey();
  const pctNum = Number(state.gerenteFleetDoc?.porcentajeDomiciliario ?? 80);
  const pct = pctNum / 100;

  const deliveredToday = state.driverOrders.filter((p) => {
    if (p.estado !== "entregado") return false;
    return getDocDayKey(p.entregadoEn || p.actualizadoEn || p.creadoEn) === todayKey;
  });

  const totalCobrado = deliveredToday.reduce((acc, p) => acc + Number(p.precio || 0), 0);
  const gananciaDomi = Math.round(totalCobrado * pct);

  $("driverCorteComisionBadge").textContent = `${pctNum}% comisión`;
  $("driverCorteTotal").textContent = formatCOP(totalCobrado);
  $("driverCorteGanancia").textContent = formatCOP(gananciaDomi);

  const itemsEl = $("driverCorteItems");
  if (!deliveredToday.length) {
    itemsEl.innerHTML = `<p class="text-slate-400 py-2">Aún no tienes entregas registradas hoy.</p>`;
    return;
  }

  itemsEl.innerHTML = "";
  deliveredToday.forEach((p) => {
    const val = Number(p.precio || 0);
    const miParte = Math.round(val * pct);
    const row = document.createElement("div");
    row.className = "py-2 flex items-center justify-between gap-2";
    row.innerHTML = `
      <span class="font-bold text-white">${p.referencia || "Envío"} - ${formatCOP(val)}</span>
      <span class="font-bold text-emerald-400">Tu parte: ${formatCOP(miParte)}</span>
    `;
    itemsEl.appendChild(row);
  });
}

function subscribeCliente() {
  const targetFleetId = state.profile?.flotaId || urlFlotaId;
  if (!targetFleetId) return;

  const unsubFleet = onSnapshot(doc(db, "flotas", targetFleetId), (snap) => {
    if (snap.exists()) {
      const f = snap.data();
      const saldo = Number(f.saldo || 0);
      $("activeFleetName").textContent = f.nombre || targetFleetId;
      if (saldo <= BLOCKED_BALANCE_THRESHOLD) {
        $("activeFleetStatusText").textContent = "Esta flota tiene temporalmente pausados los nuevos pedidos por saldo.";
        $("fleetOperationalPill").textContent = "Pausada";
        $("fleetOperationalPill").className = "px-3 py-1.5 rounded-xl bg-rose-500/20 border border-rose-500/40 text-rose-300 text-xs font-bold";
      } else {
        $("activeFleetStatusText").textContent = "Solicita tu domicilio dentro de Villavicencio con cotización inmediata.";
        $("fleetOperationalPill").textContent = "Canal activo";
        $("fleetOperationalPill").className = "px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-bold";
      }
    }
  });

  const unsubOrders = onSnapshot(
    query(collection(db, "pedidos"), where("clienteId", "==", state.user.uid)),
    (snap) => {
      state.clientOrders = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (b.creadoEn?.seconds || 0) - (a.creadoEn?.seconds || 0));
      renderClientOrders();
    }
  );

  state.unsubscribers.push(unsubFleet, unsubOrders);
}

function renderClientOrders() {
  const el = $("clientOrdersList");
  if (!state.clientOrders.length) {
    el.innerHTML = `<p class="text-slate-400">Aún no has realizado pedidos en esta sesión.</p>`;
    return;
  }

  el.innerHTML = "";
  state.clientOrders.forEach((ped) => {
    const isAppealed = ped.estado === "en_apelacion" && ped.apelacion;
    const card = document.createElement("div");
    card.className = "rounded-xl bg-slate-950 border border-slate-800 p-3.5 space-y-2";
    card.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p class="font-extrabold text-white text-sm">${ped.referencia || "Envío"} — <span class="text-emerald-400">${formatCOP(ped.precio)}</span></p>
          <p class="text-[11px] text-slate-400">${ped.descripcion || ""} • Pago: ${ped.metodoPago || ""}</p>
        </div>
        <span class="px-2.5 py-1 rounded-full text-[11px] font-bold bg-slate-800 text-emerald-300">${ped.estado}</span>
      </div>

      ${ped.domiciliarioNombre ? `<p class="text-xs text-sky-300">Domiciliario asignado: <strong>${ped.domiciliarioNombre}</strong></p>` : ""}

      ${isAppealed ? `
        <div class="rounded-xl bg-amber-950/70 border border-amber-500/50 p-3 space-y-2">
          <p class="text-xs font-bold text-amber-200">
            Apelación de tarifa: nuevo valor propuesto ${formatCOP(ped.apelacion.nuevoPrecio)} (antes ${formatCOP(ped.apelacion.precioAnterior)}).
          </p>
          <p class="text-[11px] text-amber-100/90">Motivo: ${ped.apelacion.motivo || "Ajuste de ruta"}</p>
          <div class="flex gap-2">
            <button type="button" data-appeal-choice="accept" data-id="${ped.id}" class="px-3 py-1.5 rounded-lg bg-emerald-500 text-slate-950 text-xs font-extrabold">
              Aceptar nuevo valor
            </button>
            <button type="button" data-appeal-choice="cancel" data-id="${ped.id}" class="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-bold">
              Cancelar pedido
            </button>
          </div>
        </div>
      ` : ""}
    `;
    el.appendChild(card);
  });

  el.querySelectorAll("button[data-appeal-choice]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const choice = btn.getAttribute("data-appeal-choice");
      const orderId = btn.getAttribute("data-id");
      const pedido = state.clientOrders.find((o) => o.id === orderId);
      if (!pedido?.apelacion) return;

      try {
        if (choice === "accept") {
          await updateDoc(doc(db, "pedidos", orderId), {
            precio: Number(pedido.apelacion.nuevoPrecio),
            estado: "aprobado_cliente",
            respondidoApelacionEn: serverTimestamp()
          });
          notify("Has aceptado la nueva tarifa.", "success");
        } else {
          await updateDoc(doc(db, "pedidos", orderId), {
            estado: "cancelado",
            respondidoApelacionEn: serverTimestamp()
          });
          notify("Pedido cancelado.", "info");
        }
      } catch (err) {
        notify(`Error respondiendo apelación: ${err.message}`, "error");
      }
    });
  });
}

$("createOrderForm").addEventListener("submit", async (e) => {
  e.preventDefault();

  if (!state.user || !state.profile) {
    notify("Inicia sesión o regístrate como Cliente para solicitar el domicilio.", "warn");
    $("authSection").classList.remove("hidden");
    $("tabRegister").click();
    return;
  }

  const targetFleetId = state.profile.flotaId || urlFlotaId;
  if (!targetFleetId) {
    notify("Debes entrar desde el enlace o QR de una flota (?flota=ID_FLOTA).", "warn");
    return;
  }

  if (!state.pickup || !state.dropoff) {
    notify("Marca el punto de recogida y el punto de entrega en Villavicencio.", "warn");
    return;
  }

  const referencia = $("orderRefName").value.trim();
  const descripcion = $("orderDesc").value.trim();
  const telefonoRecibe = $("orderRecipientPhone").value.trim();
  const metodoPago = $("orderPaymentMethod").value;

  try {
    const fleetSnap = await getDoc(doc(db, "flotas", targetFleetId));
    if (!fleetSnap.exists()) {
      notify("La flota no existe.", "error");
      return;
    }
    const saldoActual = Number(fleetSnap.data().saldo || 0);
    if (saldoActual <= BLOCKED_BALANCE_THRESHOLD) {
      notify("Esta flota tiene saldo insuficiente para recibir nuevos pedidos por ahora.", "error");
      return;
    }

    await addDoc(collection(db, "pedidos"), {
      flotaId: targetFleetId,
      clienteId: state.user.uid,
      clienteNombre: state.profile.nombre || state.user.email,
      clienteWhatsapp: state.profile.whatsapp || "",
      referencia,
      descripcion,
      telefonoRecibe,
      metodoPago,
      pickup: state.pickup,
      dropoff: state.dropoff,
      distanciaKm: Number(state.quotedKm.toFixed(2)),
      precio: Number(state.quotedPrice),
      estado: "pendiente_aprobacion",
      creadoEn: serverTimestamp()
    });

    $("createOrderForm").reset();
    notify("Pedido enviado. Esperando confirmación del gerente.", "success");
  } catch (err) {
    notify(`No se pudo crear el pedido: ${err.message}`, "error");
  }
});

$("btnSelectPickup").addEventListener("click", () => setActivePointMode("pickup"));
$("btnSelectDropoff").addEventListener("click", () => setActivePointMode("dropoff"));
$("btnSearchAddress").addEventListener("click", searchVillavicencioAddress);
$("addressSearchInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    searchVillavicencioAddress();
  }
});

$("btnCopyFleetLink").addEventListener("click", async () => {
  const txt = $("gerenteShareUrlText").textContent;
  if (!txt) return;
  await navigator.clipboard?.writeText(txt).catch(() => {});
  notify("Enlace de la flota copiado.", "success");
});

$("btnCopyWhatsAppBusiness").addEventListener("click", async () => {
  const link = $("gerenteShareUrlText").textContent;
  const fleetName = state.gerenteFleetDoc?.nombre || "nuestra flota";
  if (!link) return;
  const msg = `Hola! Cotiza y pide tu domicilio en Villavicencio con *${fleetName}* aquí: ${link}`;
  await navigator.clipboard?.writeText(msg).catch(() => {});
  notify("Mensaje y enlace para WhatsApp Business copiados.", "success");
});

(async function initApp() {
  $("quotePriceDisplay").textContent = `Total estimado: ${formatCOP(8000)}`;
  await loadUrlFleetContext();
  if (!auth.currentUser) {
    renderRoleInterface();
  }
})();
        
