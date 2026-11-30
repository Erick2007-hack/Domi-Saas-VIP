import {
  auth,
  db,
  $,
  formatCOP,
  notify,
  createAuthUserSecondary,
  showOnlyPanel
} from "./firebase-config.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  query,
  where,
  onSnapshot,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

let unsubFleet = null;
let unsubOrders = null;
let currentFlotaId = null;
let driversCache = [];

function cleanupGerente() {
  if (unsubFleet) { unsubFleet(); unsubFleet = null; }
  if (unsubOrders) { unsubOrders(); unsubOrders = null; }
  currentFlotaId = null;
}

async function loadFleetDrivers(flotaId) {
  const snap = await getDocs(
    query(collection(db, "users"), where("flotaId", "==", flotaId), where("rol", "==", "domiciliario"))
  );
  driversCache = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

function renderOrders(orders) {
  const el = $("gerOrdersList");
  if (!el) return;
  if (!orders.length) {
    el.innerHTML = `<p class="text-slate-400">No hay pedidos en esta flota todavía.</p>`;
    return;
  }

  el.innerHTML = orders.map((o) => {
    const options = `<option value="">Asignar domiciliario...</option>` + driversCache.map((d) =>
      `<option value="${d.uid || d.id}" ${o.domiciliarioId === (d.uid || d.id) ? "selected" : ""}>${d.nombre} (${d.disponible ? "En línea" : "Off"})</option>`
    ).join("");

    return `
      <div class="rounded-xl bg-slate-950 border border-slate-800 p-3.5 space-y-2">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <strong class="text-white">${o.referencia || "Pedido"}</strong>
            <span class="text-slate-400">• ${o.descripcion || ""}</span>
          </div>
          <span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-sky-500/15 text-sky-300 border border-sky-500/30">
            ${o.estado || "pendiente"}
          </span>
        </div>
        <div class="flex flex-wrap items-center justify-between gap-2 text-slate-400">
          <span>Tarifa: <strong class="text-emerald-400">${formatCOP(o.tarifa || 0)}</strong> • ${o.metodoPago || ""}</span>
          <span>Recibe: ${o.telefonoReceptor || "—"}</span>
        </div>
        <div class="flex flex-wrap items-center gap-2 pt-1">
          <select data-order-assign="${o.id}" class="flex-1 min-w-[180px] rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-xs text-white">
            ${options}
          </select>
          <button type="button" data-order-approve="${o.id}" class="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold">
            Aprobar / Asignar
          </button>
        </div>
      </div>
    `;
  }).join("");

  el.querySelectorAll("[data-order-approve]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const orderId = btn.getAttribute("data-order-approve");
      const sel = el.querySelector(`[data-order-assign="${orderId}"]`);
      const domiId = sel ? sel.value : "";
      if (!domiId) {
        notify("Selecciona un domiciliario antes de asignar.", "error");
        return;
      }
      const domiObj = driversCache.find((d) => (d.uid || d.id) === domiId);
      try {
        await updateDoc(doc(db, "pedidos", orderId), {
          domiciliarioId: domiId,
          domiciliarioNombre: domiObj?.nombre || "Domiciliario",
          estado: "asignado",
          asignadoEn: serverTimestamp()
        });
        notify("Pedido asignado al domiciliario.", "success");
      } catch (err) {
        notify(`Error asignando pedido: ${err.message}`, "error");
      }
    });
  });
}

function startGerenteListeners(flotaId) {
  cleanupGerente();
  currentFlotaId = flotaId;

  const baseUrl = `${window.location.origin}${window.location.pathname}`;
  const shareUrl = `${baseUrl}?flota=${encodeURIComponent(flotaId)}`;
  if ($("gerFleetLink")) $("gerFleetLink").textContent = shareUrl;

  loadFleetDrivers(flotaId);

  unsubFleet = onSnapshot(doc(db, "flotas", flotaId), (snap) => {
    if (!snap.exists()) return;
    const f = snap.data();
    if ($("gerFleetTitle")) $("gerFleetTitle").textContent = f.nombre || flotaId;
    if ($("gerSaldoVal")) $("gerSaldoVal").textContent = formatCOP(f.saldo || 0);
    if ($("gerBonoStatus")) {
      $("gerBonoStatus").textContent = f.bonoPrimeraRecargaUsado ? "Ya utilizado" : "Disponible (2x)";
    }
  });

  unsubOrders = onSnapshot(
    query(collection(db, "pedidos"), where("flotaId", "==", flotaId)),
    async (snap) => {
      await loadFleetDrivers(flotaId);
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderOrders(list);
    }
  );
}

$("gerCreateDriverForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!currentFlotaId) return;

  const nombre = $("gerDriverName").value.trim();
  const whatsapp = $("gerDriverPhone").value.trim();
  const email = $("gerDriverEmail").value.trim();
  const password = $("gerDriverPass").value;

  try {
    const uid = await createAuthUserSecondary(email, password);
    await setDoc(doc(db, "users", uid), {
      uid,
      nombre,
      whatsapp,
      email,
      rol: "domiciliario",
      flotaId: currentFlotaId,
      disponible: false,
      creadoEn: serverTimestamp()
    });
    $("gerCreateDriverForm").reset();
    await loadFleetDrivers(currentFlotaId);
    notify(`Domiciliario "${nombre}" registrado en tu flota.`, "success");
  } catch (err) {
    notify(`Error creando domiciliario: ${err.message}`, "error");
  }
});

$("gerCreateClientForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!currentFlotaId) return;

  const nombre = $("gerClientName").value.trim();
  const whatsapp = $("gerClientPhone").value.trim();
  const email = $("gerClientEmail").value.trim();
  const password = $("gerClientPass").value;

  try {
    const uid = await createAuthUserSecondary(email, password);
    await setDoc(doc(db, "users", uid), {
      uid,
      nombre,
      whatsapp,
      email,
      rol: "cliente",
      flotaId: currentFlotaId,
      creadoEn: serverTimestamp()
    });
    $("gerCreateClientForm").reset();
    notify(`Cliente "${nombre}" registrado en tu flota.`, "success");
  } catch (err) {
    notify(`Error creando cliente: ${err.message}`, "error");
  }
});

onAuthStateChanged(auth, async (user) => {
  cleanupGerente();
  if (!user) return;

  const snap = await getDoc(doc(db, "users", user.uid));
  if (snap.exists() && snap.data().rol === "gerente") {
    showOnlyPanel("gerente");
    startGerenteListeners(snap.data().flotaId);
  }
});
                      
