import {
  auth,
  db,
  $,
  formatCOP,
  notify,
  DELIVERY_FEE_DEDUCTION,
  showOnlyPanel
} from "./firebase-config.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  addDoc,
  query,
  where,
  onSnapshot,
  runTransaction,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

let currentProfile = null;
let unsubOrders = null;
let watchId = null;
let isAvailable = false;

function stopGpsWatch() {
  if (watchId !== null) {
    navigator.geolocation.clearWatch(watchId);
    watchId = null;
  }
}

function cleanupDomi() {
  if (unsubOrders) {
    unsubOrders();
    unsubOrders = null;
  }
  stopGpsWatch();
  isAvailable = false;
  currentProfile = null;
}

function updateAvailabilityUi(active) {
  isAvailable = active;
  const label = $("domiStatusText");
  const btn = $("domiBtnToggle");

  if (label) {
    label.textContent = active ? "En línea (GPS activo)" : "Desconectado";
    label.className = active ? "text-lg font-black text-emerald-400" : "text-lg font-black text-slate-300";
  }
  if (btn) {
    btn.textContent = active ? "Desactivar Turno y GPS" : "Activar Turno y GPS";
    btn.className = active
      ? "px-4 py-2.5 rounded-xl bg-rose-500 hover:bg-rose-400 text-white text-xs font-extrabold"
      : "px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold";
  }
}

function startGpsWatch(uid, flotaId) {
  if (!("geolocation" in navigator)) {
    notify("Este dispositivo no soporta geolocalización.", "error");
    return;
  }
  if (watchId !== null) return;

  watchId = navigator.geolocation.watchPosition(
    async (pos) => {
      const lat = Number(pos.coords.latitude.toFixed(6));
      const lng = Number(pos.coords.longitude.toFixed(6));
      await setDoc(
        doc(db, "ubicaciones", uid),
        {
          uid,
          flotaId: flotaId || "",
          lat,
          lng,
          precision: pos.coords.accuracy || null,
          actualizadoEn: serverTimestamp()
        },
        { merge: true }
      ).catch(() => {});
    },
    (err) => {
      notify(`Error GPS: ${err.message}`, "error");
    },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
  );
}

async function completeOrder(order) {
  if (!auth.currentUser || !currentProfile) return;
  const flotaId = order.flotaId || currentProfile.flotaId;
  if (!flotaId) {
    notify("El pedido no tiene flota asignada.", "error");
    return;
  }

  try {
    const fleetRef = doc(db, "flotas", flotaId);
    const orderRef = doc(db, "pedidos", order.id);
    let fleetName = flotaId;

    await runTransaction(db, async (tx) => {
      const fleetSnap = await tx.get(fleetRef);
      if (!fleetSnap.exists()) throw new Error("La flota no existe.");
      const currentSaldo = Number(fleetSnap.data().saldo || 0);
      fleetName = fleetSnap.data().nombre || flotaId;

      if (currentSaldo < DELIVERY_FEE_DEDUCTION) {
        throw new Error("Saldo insuficiente en la flota para descontar $1.000.");
      }

      tx.update(fleetRef, {
        saldo: currentSaldo - DELIVERY_FEE_DEDUCTION
      });

      tx.update(orderRef, {
        estado: "entregado",
        entregadoEn: serverTimestamp(),
        cobroFlota: DELIVERY_FEE_DEDUCTION
      });
    });

    await addDoc(collection(db, "movimientos_saldo"), {
      flotaId,
      flotaNombre: fleetName,
      tipo: "descuento_entrega",
      pedidoId: order.id,
      montoIngresado: 0,
      montoAcreditado: -DELIVERY_FEE_DEDUCTION,
      detalle: `Entrega completada (${order.referencia || order.id}) - Comisión plataforma`,
      operadoPorUid: auth.currentUser.uid,
      creadoEn: serverTimestamp()
    });

    notify("Pedido marcado como entregado (-$1.000 en saldo de flota).", "success");
  } catch (err) {
    notify(`No se pudo completar entrega: ${err.message}`, "error");
  }
}

function renderDomiOrders(orders) {
  const el = $("domiOrdersList");
  if (!el) return;
  if (!orders.length) {
    el.innerHTML = `<div class="rounded-2xl bg-slate-900 border border-slate-800 p-4 text-xs text-slate-400">No tienes pedidos asignados por ahora.</div>`;
    return;
  }

  el.innerHTML = orders.map((o) => {
    const isDelivered = o.estado === "entregado";
    return `
      <div class="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-2 text-xs">
        <div class="flex items-center justify-between gap-2">
          <strong class="text-white text-sm">${o.referencia || "Pedido"}</strong>
          <span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold ${isDelivered ? "bg-emerald-500/15 text-emerald-300" : "bg-amber-400/15 text-amber-300"}">
            ${o.estado || "asignado"}
          </span>
        </div>
        <p class="text-slate-300">${o.descripcion || ""}</p>
        <p class="text-slate-400">Tarifa: <strong class="text-emerald-400">${formatCOP(o.tarifa || 0)}</strong> • Pago: ${o.metodoPago || "—"} • Recibe: ${o.telefonoReceptor || "—"}</p>
        ${
          !isDelivered
            ? `<button type="button" data-complete-order="${o.id}" class="mt-2 w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold">
                Marcar como Entregado
              </button>`
            : ""
        }
      </div>
    `;
  }).join("");

  el.querySelectorAll("[data-complete-order]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-complete-order");
      const target = orders.find((item) => item.id === id);
      if (target) completeOrder(target);
    });
  });
}

function startDomiListeners(uid, flotaId) {
  cleanupDomi();
  updateAvailabilityUi(Boolean(currentProfile?.disponible));
  if (currentProfile?.disponible) {
    startGpsWatch(uid, flotaId);
  }

  unsubOrders = onSnapshot(
    query(collection(db, "pedidos"), where("domiciliarioId", "==", uid)),
    (snap) => {
      const orders = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderDomiOrders(orders);
    }
  );
}

$("domiBtnToggle")?.addEventListener("click", async () => {
  if (!auth.currentUser || !currentProfile) return;
  const nextState = !isAvailable;

  try {
    await updateDoc(doc(db, "users", auth.currentUser.uid), {
      disponible: nextState,
      actualizadoEn: serverTimestamp()
    });
    currentProfile.disponible = nextState;

    if (nextState) {
      startGpsWatch(auth.currentUser.uid, currentProfile.flotaId);
      notify("Turno activado y GPS en marcha.", "success");
    } else {
      stopGpsWatch();
      notify("Turno desactivado.", "info");
    }
    updateAvailabilityUi(nextState);
  } catch (err) {
    notify(`Error al cambiar disponibilidad: ${err.message}`, "error");
  }
});

onAuthStateChanged(auth, async (user) => {
  cleanupDomi();
  if (!user) return;

  const snap = await getDoc(doc(db, "users", user.uid));
  if (snap.exists() && snap.data().rol === "domiciliario") {
    currentProfile = { uid: user.uid, ...snap.data() };
    showOnlyPanel("domi");
    startDomiListeners(user.uid, currentProfile.flotaId);
  }
});
        
