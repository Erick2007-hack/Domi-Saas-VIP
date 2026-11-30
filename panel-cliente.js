import {
  auth,
  db,
  $,
  formatCOP,
  notify,
  showOnlyPanel
} from "./firebase-config.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection,
  doc,
  getDoc,
  addDoc,
  query,
  where,
  onSnapshot,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const VILLAVICENCIO_CENTER = [4.142, -73.6266];
const MIN_FARE = 8000;
const RATE_PER_KM = 2050;

let map = null;
let pickupMarker = null;
let dropoffMarker = null;
let selectMode = "pickup";
let pickupCoord = null;
let dropoffCoord = null;
let currentQuote = { distanceKm: 0, tarifa: MIN_FARE };
let currentProfile = null;
let unsubOrders = null;

function cleanupCliente() {
  if (unsubOrders) {
    unsubOrders();
    unsubOrders = null;
  }
  currentProfile = null;
}

function haversineKm(a, b) {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const x =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}

function recalculateQuote() {
  if (!pickupCoord || !dropoffCoord) {
    currentQuote = { distanceKm: 0, tarifa: MIN_FARE };
    if ($("cliQuotePrice")) $("cliQuotePrice").textContent = `Total: ${formatCOP(MIN_FARE)}`;
    if ($("cliQuoteKm")) $("cliQuoteKm").textContent = "Mínimo $8.000 • $2.050 por km";
    return;
  }

  const dist = Number(haversineKm(pickupCoord, dropoffCoord).toFixed(2));
  const rawFare = dist * RATE_PER_KM;
  const tarifa = rawFare < MIN_FARE ? MIN_FARE : Math.round(rawFare / 1000) * 1000;

  currentQuote = { distanceKm: dist, tarifa };
  if ($("cliQuotePrice")) $("cliQuotePrice").textContent = `Total: ${formatCOP(tarifa)}`;
  if ($("cliQuoteKm")) {
    $("cliQuoteKm").textContent = `Distancia aprox: ${dist} km • $2.050/km (mín. $8.000)`;
  }
}

function setPoint(type, lat, lng) {
  const coord = { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
  if (type === "pickup") {
    pickupCoord = coord;
    if ($("cliPickupText")) $("cliPickupText").textContent = `${coord.lat}, ${coord.lng}`;
    if (!pickupMarker && map) {
      pickupMarker = L.marker([coord.lat, coord.lng]).addTo(map).bindPopup("Recogida");
    } else if (pickupMarker) {
      pickupMarker.setLatLng([coord.lat, coord.lng]);
    }
  } else {
    dropoffCoord = coord;
    if ($("cliDropoffText")) $("cliDropoffText").textContent = `${coord.lat}, ${coord.lng}`;
    if (!dropoffMarker && map) {
      dropoffMarker = L.marker([coord.lat, coord.lng]).addTo(map).bindPopup("Entrega");
    } else if (dropoffMarker) {
      dropoffMarker.setLatLng([coord.lat, coord.lng]);
    }
  }
  recalculateQuote();
}

function initClientMap() {
  if (typeof L === "undefined" || !$("cliMap")) return;
  if (!map) {
    map = L.map("cliMap").setView(VILLAVICENCIO_CENTER, 13);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap"
    }).addTo(map);

    map.on("click", (e) => {
      setPoint(selectMode, e.latlng.lat, e.latlng.lng);
    });
  }
  setTimeout(() => map.invalidateSize(), 150);
}

function renderClientOrders(orders) {
  const el = $("cliOrdersList");
  if (!el) return;
  if (!orders.length) {
    el.innerHTML = `<p class="text-slate-400">Aún no has solicitado domicilios.</p>`;
    return;
  }

  el.innerHTML = orders.map((o) => `
    <div class="rounded-xl bg-slate-950 border border-slate-800 p-3 flex flex-wrap items-center justify-between gap-2">
      <div>
        <strong class="text-white">${o.referencia || "Pedido"}</strong>
        <span class="text-slate-400">• ${o.descripcion || ""}</span>
        <p class="text-[11px] text-slate-400">Estado: <strong class="text-sky-400">${o.estado || "pendiente_aprobacion"}</strong> • Domi: ${o.domiciliarioNombre || "Por asignar"}</p>
      </div>
      <span class="font-extrabold text-emerald-400">${formatCOP(o.tarifa || 0)}</span>
    </div>
  `).join("");
}

function startClienteListeners(uid) {
  cleanupCliente();
  initClientMap();

  unsubOrders = onSnapshot(
    query(collection(db, "pedidos"), where("clienteId", "==", uid)),
    (snap) => {
      const orders = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderClientOrders(orders);
    }
  );
}

$("cliBtnPickup")?.addEventListener("click", () => {
  selectMode = "pickup";
  $("cliBtnPickup").className = "px-3 py-1.5 rounded-lg bg-emerald-500 text-slate-950 text-xs font-extrabold";
  $("cliBtnDropoff").className = "px-3 py-1.5 rounded-lg bg-slate-800 text-slate-200 text-xs font-bold border border-slate-700";
});

$("cliBtnDropoff")?.addEventListener("click", () => {
  selectMode = "dropoff";
  $("cliBtnDropoff").className = "px-3 py-1.5 rounded-lg bg-rose-500 text-slate-950 text-xs font-extrabold";
  $("cliBtnPickup").className = "px-3 py-1.5 rounded-lg bg-slate-800 text-slate-200 text-xs font-bold border border-slate-700";
});

$("cliOrderForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!auth.currentUser || !currentProfile) return;
  if (!pickupCoord || !dropoffCoord) {
    notify("Marca el punto de recogida y el de entrega en el mapa.", "error");
    return;
  }

  try {
    await addDoc(collection(db, "pedidos"), {
      clienteId: auth.currentUser.uid,
      clienteNombre: currentProfile.nombre || auth.currentUser.email,
      flotaId: currentProfile.flotaId || "",
      referencia: $("cliOrderRef").value.trim(),
      descripcion: $("cliOrderDesc").value.trim(),
      telefonoReceptor: $("cliOrderPhone").value.trim(),
      metodoPago: $("cliOrderPay").value,
      recogida: pickupCoord,
      entrega: dropoffCoord,
      distanciaKm: currentQuote.distanceKm,
      tarifa: currentQuote.tarifa,
      estado: "pendiente_aprobacion",
      creadoEn: serverTimestamp()
    });

    $("cliOrderForm").reset();
    recalculateQuote();
    notify("Pedido enviado. Esperando aprobación y asignación.", "success");
  } catch (err) {
    notify(`Error al solicitar domicilio: ${err.message}`, "error");
  }
});

onAuthStateChanged(auth, async (user) => {
  cleanupCliente();
  if (!user) return;

  const snap = await getDoc(doc(db, "users", user.uid));
  if (snap.exists() && snap.data().rol === "cliente") {
    currentProfile = { uid: user.uid, ...snap.data() };
    showOnlyPanel("cliente");
    startClienteListeners(user.uid);
  }
});
    
