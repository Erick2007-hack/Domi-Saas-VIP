import {
  auth,
  db,
  $,
  formatCOP,
  notify,
  INITIAL_FLEET_BONUS,
  createAuthUserSecondary,
  showOnlyPanel
} from "./firebase-config.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection,
  doc,
  getDoc,
  setDoc,
  addDoc,
  query,
  orderBy,
  onSnapshot,
  runTransaction,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

let unsubFlotas = null;
let unsubMovs = null;
let fleetsCache = [];

function cleanupListeners() {
  if (unsubFlotas) { unsubFlotas(); unsubFlotas = null; }
  if (unsubMovs) { unsubMovs(); unsubMovs = null; }
}

function makeSlug(name) {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || `flota-${Date.now()}`;
}

function renderFleetsSelectAndList(fleets) {
  fleetsCache = fleets;
  const select = $("saRechargeFleet");
  if (select) {
    const prev = select.value;
    select.innerHTML = `<option value="">Selecciona una flota...</option>` + fleets.map((f) =>
      `<option value="${f.id}">${f.nombre} (${formatCOP(f.saldo || 0)})</option>`
    ).join("");
    if (prev) select.value = prev;
  }

  const listEl = $("saFleetsList");
  if (!listEl) return;
  if (!fleets.length) {
    listEl.innerHTML = `<p class="text-slate-400">Aún no has creado flotas.</p>`;
    return;
  }

  const baseUrl = `${window.location.origin}${window.location.pathname}`;
  listEl.innerHTML = fleets.map((f) => {
    const link = `${baseUrl}?flota=${encodeURIComponent(f.id)}`;
    return `
      <div class="rounded-xl bg-slate-950 border border-slate-800 p-3 space-y-1">
        <div class="flex items-center justify-between gap-2">
          <strong class="text-white">${f.nombre}</strong>
          <span class="font-bold text-emerald-400">${formatCOP(f.saldo || 0)}</span>
        </div>
        <p class="text-slate-400">Gerente: ${f.gerenteEmail || "—"} • Bono 1ª recarga: ${f.bonoPrimeraRecargaUsado ? "Usado" : "2x activo"}</p>
        <p class="font-mono text-[11px] text-sky-400 break-all">${link}</p>
      </div>
    `;
  }).join("");
}

function renderLedger(movs) {
  const el = $("saLedgerList");
  if ($("saTotalMovs")) $("saTotalMovs").textContent = String(movs.length);
  if (!el) return;
  if (!movs.length) {
    el.innerHTML = `<p class="text-slate-400">Sin movimientos registrados.</p>`;
    return;
  }

  el.innerHTML = movs.map((m) => {
    const acreditado = Number(m.montoAcreditado || 0);
    const color = acreditado >= 0 ? "text-emerald-400" : "text-rose-400";
    return `
      <div class="rounded-xl bg-slate-950 border border-slate-800 p-2.5 flex items-center justify-between gap-2">
        <div>
          <p class="font-bold text-white">${m.flotaNombre || m.flotaId} • <span class="uppercase text-[10px] text-slate-400">${m.tipo}</span></p>
          <p class="text-[11px] text-slate-400">${m.detalle || ""}</p>
        </div>
        <span class="font-extrabold ${color}">${acreditado >= 0 ? "+" : ""}${formatCOP(acreditado)}</span>
      </div>
    `;
  }).join("");
}

function startSuperAdminListeners(uid) {
  cleanupListeners();

  unsubFlotas = onSnapshot(collection(db, "flotas"), (snap) => {
    const fleets = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const totalSaldo = fleets.reduce((acc, f) => acc + Number(f.saldo || 0), 0);
    if ($("saTotalFlotas")) $("saTotalFlotas").textContent = String(fleets.length);
    if ($("saTotalSaldo")) $("saTotalSaldo").textContent = formatCOP(totalSaldo);
    renderFleetsSelectAndList(fleets);
  });

  unsubMovs = onSnapshot(query(collection(db, "movimientos_saldo"), orderBy("creadoEn", "desc")), (snap) => {
    const movs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderLedger(movs);
  });
}

$("saCreateFleetForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (auth.currentUser?.uid) {
    const prof = await getDoc(doc(db, "users", auth.currentUser.uid));
    if (prof.data()?.rol !== "superadmin") return;
  }

  const fleetName = $("saFleetName").value.trim();
  const gerenteName = $("saGerenteName").value.trim();
  const gerentePhone = $("saGerentePhone").value.trim();
  const gerenteEmail = $("saGerenteEmail").value.trim();
  const gerentePass = $("saGerentePass").value;

  const baseSlug = makeSlug(fleetName);
  const flotaId = `${baseSlug}-${Math.random().toString(36).slice(2, 6)}`;

  try {
    const gerenteUid = await createAuthUserSecondary(gerenteEmail, gerentePass);

    await setDoc(doc(db, "flotas", flotaId), {
      nombre: fleetName,
      gerenteUid,
      gerenteEmail,
      saldo: INITIAL_FLEET_BONUS,
      bonoPrimeraRecargaUsado: false,
      porcentajeDomiciliario: 80,
      creadoEn: serverTimestamp()
    });

    await setDoc(doc(db, "users", gerenteUid), {
      uid: gerenteUid,
      nombre: gerenteName,
      whatsapp: gerentePhone,
      email: gerenteEmail,
      rol: "gerente",
      flotaId,
      creadoEn: serverTimestamp()
    });

    await addDoc(collection(db, "movimientos_saldo"), {
      flotaId,
      flotaNombre: fleetName,
      tipo: "bono_bienvenida",
      montoIngresado: 0,
      montoAcreditado: INITIAL_FLEET_BONUS,
      detalle: `Bono inicial de bienvenida (${formatCOP(INITIAL_FLEET_BONUS)})`,
      operadoPorUid: auth.currentUser.uid,
      creadoEn: serverTimestamp()
    });

    $("saCreateFleetForm").reset();
    notify(`Flota "${fleetName}" y gerente creados con ${formatCOP(INITIAL_FLEET_BONUS)} de bono.`, "success");
  } catch (err) {
    notify(`Error creando flota/gerente: ${err.message}`, "error");
  }
});

$("saRechargeForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const flotaId = $("saRechargeFleet").value;
  const amount = Number($("saRechargeAmount").value);
  if (!flotaId || !Number.isFinite(amount) || amount <= 0) return;

  try {
    const fleetRef = doc(db, "flotas", flotaId);
    let accredited = amount;
    let isFirstBonus = false;
    let fleetName = flotaId;

    await runTransaction(db, async (tx) => {
      const snap = await tx.get(fleetRef);
      if (!snap.exists()) throw new Error("La flota no existe.");
      const data = snap.data();
      fleetName = data.nombre || flotaId;
      isFirstBonus = !data.bonoPrimeraRecargaUsado;
      accredited = isFirstBonus ? amount * 2 : amount;
      const nextSaldo = Number(data.saldo || 0) + accredited;

      tx.update(fleetRef, {
        saldo: nextSaldo,
        bonoPrimeraRecargaUsado: true
      });
    });

    await addDoc(collection(db, "movimientos_saldo"), {
      flotaId,
      flotaNombre: fleetName,
      tipo: isFirstBonus ? "recarga_bono_doble" : "recarga",
      montoIngresado: amount,
      montoAcreditado: accredited,
      detalle: isFirstBonus
        ? `Primera recarga con bono 2x (${formatCOP(amount)} -> ${formatCOP(accredited)})`
        : `Recarga directa (${formatCOP(accredited)})`,
      operadoPorUid: auth.currentUser.uid,
      creadoEn: serverTimestamp()
    });

    $("saRechargeForm").reset();
    notify(`Recarga aplicada: +${formatCOP(accredited)} a ${fleetName}.`, "success");
  } catch (err) {
    notify(`Error en recarga: ${err.message}`, "error");
  }
});

onAuthStateChanged(auth, async (user) => {
  cleanupListeners();
  if (!user) return;

  const snap = await getDoc(doc(db, "users", user.uid));
  if (snap.exists() && snap.data().rol === "superadmin") {
    showOnlyPanel("superadmin");
    startSuperAdminListeners(user.uid);
  }
});
