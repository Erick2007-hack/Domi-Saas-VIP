import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  addDoc,
  updateDoc,
  collection,
  query,
  where,
  orderBy,
  onSnapshot,
  serverTimestamp,
  increment,
  getDocs
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// PEGA AQUÍ TU CONFIGURACIÓN DE FIREBASE (PLAN SPARK)
const firebaseConfig = {
  apiKey: "PEGA_AQUI_TU_API_KEY",
  authDomain: "PEGA_AQUI_TU_PROYECTO.firebaseapp.com",
  projectId: "PEGA_AQUI_TU_PROJECT_ID",
  storageBucket: "PEGA_AQUI_TU_PROYECTO.appspot.com",
  messagingSenderId: "PEGA_AQUI_TU_SENDER_ID",
  appId: "PEGA_AQUI_TU_APP_ID"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

const secondaryApp = initializeApp(firebaseConfig, "SecondaryAuthApp");
const secondaryAuth = getAuth(secondaryApp);

const VILLAVO_LAT = 4.1420;
const VILLAVO_LNG = -73.6266;
const VILLAVO_VIEWBOX = "-73.7200,4.0500,-73.5200,4.2200";

let usuarioActual = null;
let perfilUsuario = null;
let flotaIdActual = null;

let mapa = null;
let marcadorA = null;
let marcadorB = null;
let capaRuta = null;
let modoMarcado = "origen";

let puntoOrigen = null;
let puntoDestino = null;
let distanciaCalculadaKm = 0;
let precioFinalCotizado = 0;

function toast(mensaje) {
  const el = document.getElementById("toast");
  el.textContent = mensaje;
  el.classList.remove("hidden");
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => el.classList.add("hidden"), 3200);
}

function pesosCOP(valor) {
  return new Intl.NumberFormat("es-CO", {
    style: "currency",
    currency: "COP",
    maximumFractionDigits: 0
  }).format(valor);
}

function mostrarVista(idVista) {
  ["viewCliente", "viewGerente", "viewDomiciliario", "viewCajero", "viewSuperAdmin"].forEach(id => {
    document.getElementById(id).classList.toggle("hidden", id !== idVista);
  });
}

function calcularDistanciaHaversineFactorUrbano(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const toRad = deg => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c * 1.25;
}

function calcularPrecioDesdeKm(km) {
  const raw = km * 2050;
  const rounded = Math.round(raw / 1000) * 1000;
  return Math.max(8000, rounded);
}

async function cargarFlotaDesdeURL() {
  const params = new URLSearchParams(window.location.search);
  const idParam = params.get("flota");

  if (!idParam) {
    document.getElementById("flotaCard").classList.add("hidden");
    document.getElementById("clienteWorkspace").classList.add("hidden");
    document.getElementById("flotaMissingAlert").classList.remove("hidden");
    return;
  }

  flotaIdActual = idParam.trim();

  try {
    const snap = await getDoc(doc(db, "flotas", flotaIdActual));
    if (!snap.exists()) {
      document.getElementById("flotaNombreDisplay").textContent = "Flota no disponible";
      document.getElementById("clienteWorkspace").classList.add("hidden");
      document.getElementById("flotaMissingAlert").classList.remove("hidden");
      return;
    }

    const flota = snap.data();
    document.getElementById("flotaNombreDisplay").textContent = flota.nombre;
    document.getElementById("headerTitle").textContent = flota.nombre;
    document.getElementById("flotaCard").classList.remove("hidden");
    document.getElementById("flotaMissingAlert").classList.add("hidden");
    document.getElementById("clienteWorkspace").classList.remove("hidden");
  } catch (err) {
    console.error(err);
    toast("No se pudo cargar la flota.");
  }
}

function inicializarMapa() {
  if (mapa) {
    setTimeout(() => mapa.invalidateSize(), 150);
    return;
  }

  mapa = L.map("mapVillavo", {
    center: [VILLAVO_LAT, VILLAVO_LNG],
    zoom: 13
  });

  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "&copy; OpenStreetMap"
  }).addTo(mapa);

  mapa.on("click", e => {
    const { lat, lng } = e.latlng;
    const etiqueta = `Punto (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
    if (modoMarcado === "origen") {
      asignarOrigen(lat, lng, etiqueta);
      cambiarModoMarcado("destino");
    } else {
      asignarDestino(lat, lng, etiqueta);
    }
  });
}

function cambiarModoMarcado(nuevoModo) {
  modoMarcado = nuevoModo;
  const btnO = document.getElementById("btnModoOrigen");
  const btnD = document.getElementById("btnModoDestino");

  if (nuevoModo === "origen") {
    btnO.className = "text-xs font-bold px-2.5 py-1 rounded-lg bg-emerald-600 text-white";
    btnD.className = "text-xs font-bold px-2.5 py-1 rounded-lg bg-slate-200 text-slate-700";
  } else {
    btnD.className = "text-xs font-bold px-2.5 py-1 rounded-lg bg-slate-900 text-white";
    btnO.className = "text-xs font-bold px-2.5 py-1 rounded-lg bg-slate-200 text-slate-700";
  }
}

document.getElementById("btnModoOrigen").addEventListener("click", () => cambiarModoMarcado("origen"));
document.getElementById("btnModoDestino").addEventListener("click", () => cambiarModoMarcado("destino"));

function asignarOrigen(lat, lng, label) {
  puntoOrigen = { lat, lng, label };
  document.getElementById("inputOrigen").value = label;

  if (marcadorA) mapa.removeLayer(marcadorA);
  marcadorA = L.marker([lat, lng], {
    icon: L.divIcon({ className: "marker-a", html: "A", iconSize: [28, 28] })
  }).addTo(mapa);

  actualizarCotizacion();
}

function asignarDestino(lat, lng, label) {
  puntoDestino = { lat, lng, label };
  document.getElementById("inputDestino").value = label;

  if (marcadorB) mapa.removeLayer(marcadorB);
  marcadorB = L.marker([lat, lng], {
    icon: L.divIcon({ className: "marker-b", html: "B", iconSize: [28, 28] })
  }).addTo(mapa);

  actualizarCotizacion();
}

async function buscarEnVillavicencio(consulta, tipo) {
  const lista = document.getElementById(tipo === "origen" ? "listaOrigen" : "listaDestino");
  if (!consulta || consulta.trim().length < 3) {
    toast("Escribe al menos 3 caracteres.");
    return;
  }

  lista.innerHTML = `<li class="p-2.5 text-slate-400">Buscando en Villavicencio...</li>`;
  lista.classList.remove("hidden");

  try {
    const qUrl = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(
      consulta + ", Villavicencio, Meta"
    )}&viewbox=${VILLAVO_VIEWBOX}&bounded=1&limit=5`;
    const resp = await fetch(qUrl);
    const resultados = await resp.json();

    lista.innerHTML = "";
    if (!resultados.length) {
      lista.innerHTML = `<li class="p-2.5 text-slate-500">Sin coincidencias. Marca directamente en el mapa.</li>`;
      return;
    }

    resultados.forEach(item => {
      const li = document.createElement("li");
      li.className = "p-2.5 hover:bg-emerald-50 cursor-pointer border-b border-slate-100 last:border-none";
      const nombreCorto = item.display_name.split(",").slice(0, 3).join(",");
      li.textContent = nombreCorto;

      li.addEventListener("click", () => {
        lista.classList.add("hidden");
        const lat = parseFloat(item.lat);
        const lng = parseFloat(item.lon);
        mapa.setView([lat, lng], 15);
        if (tipo === "origen") {
          asignarOrigen(lat, lng, nombreCorto);
          cambiarModoMarcado("destino");
        } else {
          asignarDestino(lat, lng, nombreCorto);
        }
      });
      lista.appendChild(li);
    });
  } catch (err) {
    lista.classList.add("hidden");
    toast("Error al buscar dirección.");
  }
}

document.getElementById("btnBuscarOrigen").addEventListener("click", () => {
  buscarEnVillavicencio(document.getElementById("inputOrigen").value, "origen");
});
document.getElementById("btnBuscarDestino").addEventListener("click", () => {
  buscarEnVillavicencio(document.getElementById("inputDestino").value, "destino");
});

async function actualizarCotizacion() {
  if (!puntoOrigen || !puntoDestino) return;

  if (capaRuta) {
    mapa.removeLayer(capaRuta);
    capaRuta = null;
  }

  let km = 0;

  try {
    const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${puntoOrigen.lng},${puntoOrigen.lat};${puntoDestino.lng},${puntoDestino.lat}?overview=full&geometries=geojson`;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3500);

    const res = await fetch(osrmUrl, { signal: controller.signal });
    clearTimeout(timeoutId);
    const data = await res.json();

    if (data.code === "Ok" && data.routes && data.routes.length > 0) {
      km = data.routes[0].distance / 1000;
      capaRuta = L.geoJSON(data.routes[0].geometry, {
        style: { color: "#059669", weight: 5, opacity: 0.85 }
      }).addTo(mapa);
      mapa.fitBounds(capaRuta.getBounds(), { padding: [25, 25] });
    } else {
      throw new Error("OSRM sin ruta");
    }
  } catch (_) {
    km = calcularDistanciaHaversineFactorUrbano(
      puntoOrigen.lat,
      puntoOrigen.lng,
      puntoDestino.lat,
      puntoDestino.lng
    );
    capaRuta = L.polyline(
      [
        [puntoOrigen.lat, puntoOrigen.lng],
        [puntoDestino.lat, puntoDestino.lng]
      ],
      { color: "#059669", weight: 4, dashArray: "6,6" }
    ).addTo(mapa);
    mapa.fitBounds(capaRuta.getBounds(), { padding: [25, 25] });
  }

  distanciaCalculadaKm = km;
  precioFinalCotizado = calcularPrecioDesdeKm(km);

  document.getElementById("textoDistancia").textContent = `Distancia: ${km.toFixed(1)} km`;
  document.getElementById("textoTotalEstimado").textContent = `Total estimado: ${pesosCOP(precioFinalCotizado)}`;
  document.getElementById("cotizacionResultado").classList.remove("hidden");

  evaluarEstadoBotonPedido();
}

function evaluarEstadoBotonPedido() {
  const btn = document.getElementById("btnEnviarPedido");
  const aviso = document.getElementById("avisoSesionPedido");
  const listo = Boolean(
    usuarioActual &&
    perfilUsuario?.rol === "cliente" &&
    flotaIdActual &&
    puntoOrigen &&
    puntoDestino &&
    precioFinalCotizado >= 8000
  );

  btn.disabled = !listo;
  aviso.classList.toggle("hidden", listo);
        }
document.getElementById("formPedido").addEventListener("submit", async e => {
  e.preventDefault();
  if (!usuarioActual || !flotaIdActual || !puntoOrigen || !puntoDestino) return;

  const btn = document.getElementById("btnEnviarPedido");
  btn.disabled = true;
  btn.textContent = "Guardando pedido...";

  try {
    await addDoc(collection(db, "pedidos"), {
      flotaId: flotaIdActual,
      clienteId: usuarioActual.uid,
      clienteNombre: perfilUsuario.nombre || "",
      clienteWhatsapp: perfilUsuario.whatsapp || "",
      origen: puntoOrigen,
      destino: puntoDestino,
      distanciaKm: Number(distanciaCalculadaKm.toFixed(2)),
      precioEstimado: precioFinalCotizado,
      referencia: document.getElementById("campoReferencia").value.trim(),
      descripcion: document.getElementById("campoDescripcion").value.trim(),
      telefonoRecibe: document.getElementById("campoTelefonoRecibe").value.trim(),
      metodoPago: document.getElementById("campoMetodoPago").value,
      estado: "pendiente_aprobacion",
      domiciliarioId: null,
      domiciliarioNombre: null,
      creadoEn: serverTimestamp()
    });

    toast("Pedido enviado en estado pendiente_aprobacion.");
    document.getElementById("formPedido").reset();
    document.getElementById("cotizacionResultado").classList.add("hidden");
    precioFinalCotizado = 0;
  } catch (err) {
    console.error(err);
    toast("Error al enviar el pedido.");
  } finally {
    btn.textContent = "Confirmar Pedido";
    evaluarEstadoBotonPedido();
  }
});

const modalAuth = document.getElementById("authModal");
document.getElementById("btnOpenAuth").addEventListener("click", () => modalAuth.classList.remove("hidden"));
document.getElementById("btnCloseAuth").addEventListener("click", () => modalAuth.classList.add("hidden"));

document.getElementById("tabIngresar").addEventListener("click", () => {
  document.getElementById("formLogin").classList.remove("hidden");
  document.getElementById("formRegistroCliente").classList.add("hidden");
  document.getElementById("tabIngresar").className = "py-2 rounded-lg bg-white shadow text-slate-900";
  document.getElementById("tabRegistrar").className = "py-2 rounded-lg text-slate-500";
});

document.getElementById("tabRegistrar").addEventListener("click", () => {
  document.getElementById("formRegistroCliente").classList.remove("hidden");
  document.getElementById("formLogin").classList.add("hidden");
  document.getElementById("tabRegistrar").className = "py-2 rounded-lg bg-white shadow text-slate-900";
  document.getElementById("tabIngresar").className = "py-2 rounded-lg text-slate-500";
});

document.getElementById("formLogin").addEventListener("submit", async e => {
  e.preventDefault();
  try {
    await signInWithEmailAndPassword(
      auth,
      document.getElementById("loginCorreo").value.trim(),
      document.getElementById("loginClave").value
    );
    modalAuth.classList.add("hidden");
    toast("Sesión iniciada");
  } catch (err) {
    toast("Correo o contraseña incorrectos.");
  }
});

document.getElementById("formRegistroCliente").addEventListener("submit", async e => {
  e.preventDefault();
  const nombre = document.getElementById("regNombre").value.trim();
  const whatsapp = document.getElementById("regWhatsapp").value.trim();
  const email = document.getElementById("regCorreo").value.trim();
  const password = document.getElementById("regClave").value;

  try {
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    await setDoc(doc(db, "users", cred.user.uid), {
      nombre,
      whatsapp,
      email,
      rol: "cliente",
      flotaId: flotaIdActual || null,
      creadoEn: serverTimestamp()
    });
    modalAuth.classList.add("hidden");
    toast("Registro completado");
  } catch (err) {
    toast("Error al registrar: " + err.message);
  }
});

document.getElementById("btnLogout").addEventListener("click", () => signOut(auth));

onAuthStateChanged(auth, async user => {
  usuarioActual = user;

  if (!user) {
    perfilUsuario = null;
    document.getElementById("btnOpenAuth").classList.remove("hidden");
    document.getElementById("btnLogout").classList.add("hidden");
    document.getElementById("headerSubtitle").textContent = "Meta, Colombia";
    mostrarVista("viewCliente");
    inicializarMapa();
    evaluarEstadoBotonPedido();
    return;
  }

  document.getElementById("btnOpenAuth").classList.add("hidden");
  document.getElementById("btnLogout").classList.remove("hidden");

  const userSnap = await getDoc(doc(db, "users", user.uid));
  if (!userSnap.exists()) {
    toast("Perfil no encontrado en users.");
    return;
  }

  perfilUsuario = userSnap.data();
  document.getElementById("headerSubtitle").textContent = `${perfilUsuario.rol.toUpperCase()} • ${perfilUsuario.nombre}`;

  switch (perfilUsuario.rol) {
    case "cliente":
      mostrarVista("viewCliente");
      inicializarMapa();
      evaluarEstadoBotonPedido();
      escucharPedidosCliente(user.uid);
      break;
    case "gerente":
      mostrarVista("viewGerente");
      iniciarPanelGerente(perfilUsuario.flotaId);
      break;
    case "domiciliario":
      mostrarVista("viewDomiciliario");
      iniciarPanelDomiciliario(user.uid);
      break;
    case "cajero":
      mostrarVista("viewCajero");
      break;
    case "superadmin":
      mostrarVista("viewSuperAdmin");
      break;
    default:
      mostrarVista("viewCliente");
      inicializarMapa();
  }
});

function iniciarPanelGerente(flotaId) {
  if (!flotaId) return;

  const urlBase = `${window.location.origin}${window.location.pathname}`;
  const enlaceFlota = `${urlBase}?flota=${encodeURIComponent(flotaId)}`;
  document.getElementById("inputLinkFlota").value = enlaceFlota;

  const qrBox = document.getElementById("qrBox");
  qrBox.innerHTML = "";
  new QRCode(qrBox, {
    text: enlaceFlota,
    width: 124,
    height: 124,
    colorDark: "#0f172a",
    colorLight: "#ffffff"
  });

  document.getElementById("btnCopiarLinkWhatsapp").onclick = async () => {
    await navigator.clipboard.writeText(enlaceFlota);
    toast("Enlace copiado para WhatsApp Business.");
  };

  onSnapshot(doc(db, "flotas", flotaId), snap => {
    if (!snap.exists()) return;
    const f = snap.data();
    document.getElementById("headerTitle").textContent = f.nombre;
    document.getElementById("gerenteSaldoTexto").textContent = pesosCOP(f.saldo || 0);
    document.getElementById("gerenteComisionInput").value = f.porcentajeComision ?? 80;
  });

  document.getElementById("btnGuardarComision").onclick = async () => {
    const pct = Number(document.getElementById("gerenteComisionInput").value);
    if (pct < 0 || pct > 100) return toast("Porcentaje entre 0 y 100.");
    await updateDoc(doc(db, "flotas", flotaId), { porcentajeComision: pct });
    toast("Comisión actualizada.");
  };

  const qPedidos = query(
    collection(db, "pedidos"),
    where("flotaId", "==", flotaId),
    orderBy("creadoEn", "desc")
  );

  onSnapshot(qPedidos, async snapshot => {
    const cont = document.getElementById("gerentePedidosLista");
    cont.innerHTML = "";

    if (snapshot.empty) {
      cont.innerHTML = `<p class="text-xs text-slate-500 text-center py-4">Sin pedidos registrados aún.</p>`;
      return;
    }

    const domsSnap = await getDocs(
      query(
        collection(db, "users"),
        where("rol", "==", "domiciliario"),
        where("flotaId", "==", flotaId),
        where("disponible", "==", true)
      )
    );
    const domsDisponibles = domsSnap.docs.map(d => ({ id: d.id, ...d.data() }));

    snapshot.forEach(docPedido => {
      const p = docPedido.data();
      const id = docPedido.id;
      const opts = domsDisponibles
        .map(d => `<option value="${d.id}|${d.nombre}">${d.nombre}</option>`)
        .join("");

      const div = document.createElement("div");
      div.className = "border border-slate-200 bg-slate-50 rounded-xl p-3.5 space-y-2";
      div.innerHTML = `
        <div class="flex items-start justify-between gap-2">
          <div>
            <span class="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded bg-amber-100 text-amber-800">${p.estado}</span>
            <h3 class="font-bold text-sm text-slate-900 mt-1">${p.referencia}</h3>
            <p class="text-xs text-slate-600">${p.descripcion}</p>
          </div>
          <p class="font-black text-base text-emerald-700 shrink-0">${pesosCOP(p.precioEstimado)}</p>
        </div>
        <div class="text-[11px] text-slate-600 space-y-0.5">
          <p><strong>A:</strong> ${p.origen?.label || ""}</p>
          <p><strong>B:</strong> ${p.destino?.label || ""}</p>
          <p><strong>Cliente:</strong> ${p.clienteNombre} (${p.clienteWhatsapp}) • <strong>Recibe:</strong> ${p.telefonoRecibe} • <strong>Pago:</strong> ${p.metodoPago}</p>
        </div>
        ${
          p.estado === "pendiente_aprobacion"
            ? `<div class="pt-2 flex flex-col sm:flex-row gap-2">
                <select id="selectDom_${id}" class="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white flex-1">
                  <option value="">Asignar domiciliario disponible...</option>
                  ${opts}
                </select>
                <button data-pedido="${id}" class="btnAprobarPedido bg-slate-900 text-white text-xs font-bold px-3.5 py-2 rounded-lg">Aprobar y Despachar</button>
              </div>`
            : `<p class="text-xs font-semibold text-slate-700">Domiciliario: ${p.domiciliarioNombre || "Pendiente"}</p>`
        }
      `;
      cont.appendChild(div);
    });

    cont.querySelectorAll(".btnAprobarPedido").forEach(btn => {
      btn.addEventListener("click", async () => {
        const pedidoId = btn.getAttribute("data-pedido");
        const val = document.getElementById(`selectDom_${pedidoId}`).value;
        if (!val) return toast("Selecciona un domiciliario disponible.");
        const [domId, domNombre] = val.split("|");

        await updateDoc(doc(db, "pedidos", pedidoId), {
          estado: "en_curso",
          domiciliarioId: domId,
          domiciliarioNombre: domNombre
        });
        toast("Pedido despachado.");
      });
    });
  });

  document.getElementById("formNuevoDomiciliario").onsubmit = async e => {
    e.preventDefault();
    const nombre = document.getElementById("domNombre").value.trim();
    const whatsapp = document.getElementById("domWhatsapp").value.trim();
    const email = document.getElementById("domEmail").value.trim();
    const password = document.getElementById("domPassword").value;

    try {
      const cred = await createUserWithEmailAndPassword(secondaryAuth, email, password);
      await setDoc(doc(db, "users", cred.user.uid), {
        nombre,
        whatsapp,
        email,
        rol: "domiciliario",
        flotaId,
        disponible: false,
        creadoEn: serverTimestamp()
      });
      await signOut(secondaryAuth);
      e.target.reset();
      toast("Domiciliario creado.");
    } catch (err) {
      toast("Error al crear domiciliario: " + err.message);
    }
  };
}

function escucharPedidosCliente(clienteId) {
  const panel = document.getElementById("misPedidosPanel");
  const lista = document.getElementById("misPedidosLista");
  panel.classList.remove("hidden");

  const q = query(collection(db, "pedidos"), where("clienteId", "==", clienteId), orderBy("creadoEn", "desc"));
  onSnapshot(q, snap => {
    lista.innerHTML = "";
    snap.forEach(d => {
      const p = d.data();
      lista.innerHTML += `
        <div class="p-3 border border-slate-200 rounded-xl flex items-center justify-between">
          <div>
            <p class="font-bold text-slate-900">${p.referencia}</p>
            <p class="text-[11px] text-slate-500">Estado: <strong>${p.estado}</strong></p>
          </div>
          <span class="font-extrabold text-emerald-700">${pesosCOP(p.precioEstimado)}</span>
        </div>
      `;
    });
  });
}

function iniciarPanelDomiciliario(domId) {
  const btn = document.getElementById("btnToggleTurno");
  const lbl = document.getElementById("domEstadoLabel");

  onSnapshot(doc(db, "users", domId), snap => {
    const activo = Boolean(snap.data()?.disponible);
    lbl.textContent = activo ? "Disponible" : "No disponible";
    btn.textContent = activo ? "Desactivar" : "Activar";
    btn.className = activo
      ? "bg-emerald-500 text-slate-950 font-bold text-xs px-4 py-2.5 rounded-xl"
      : "bg-slate-200 text-slate-800 font-bold text-xs px-4 py-2.5 rounded-xl";

    btn.onclick = () => updateDoc(doc(db, "users", domId), { disponible: !activo });
  });

  const q = query(collection(db, "pedidos"), where("domiciliarioId", "==", domId), orderBy("creadoEn", "desc"));
  onSnapshot(q, snap => {
    const cont = document.getElementById("domPedidosLista");
    cont.innerHTML = "";
    snap.forEach(d => {
      const p = d.data();
      const id = d.id;
      cont.innerHTML += `
        <div class="bg-white border border-slate-200 rounded-2xl p-4 space-y-2">
          <div class="flex justify-between">
            <span class="font-bold text-sm">${p.referencia}</span>
            <span class="font-extrabold text-emerald-700">${pesosCOP(p.precioEstimado)}</span>
          </div>
          <p class="text-xs text-slate-600"><strong>A:</strong> ${p.origen?.label}</p>
          <p class="text-xs text-slate-600"><strong>B:</strong> ${p.destino?.label}</p>
          <p class="text-xs text-slate-600"><strong>Recibe:</strong> ${p.telefonoRecibe} • ${p.metodoPago}</p>
          <div class="pt-1">
            ${p.estado === "en_curso" ? `<button onclick="actualizarEstadoPedido('${id}','recogido')" class="w-full bg-amber-500 text-white font-bold text-xs py-2.5 rounded-xl">Marcar Recogido</button>` : ""}
            ${p.estado === "recogido" ? `<button onclick="actualizarEstadoPedido('${id}','entregado')" class="w-full bg-emerald-600 text-white font-bold text-xs py-2.5 rounded-xl">Marcar Entregado</button>` : ""}
            ${p.estado === "entregado" ? `<span class="text-xs font-bold text-emerald-700">Entregado</span>` : ""}
          </div>
        </div>
      `;
    });
  });
}

window.actualizarEstadoPedido = async (pedidoId, estado) => {
  await updateDoc(doc(db, "pedidos", pedidoId), { estado });
  toast(`Estado actualizado a ${estado}`);
};

document.getElementById("formCrearFlota").addEventListener("submit", async e => {
  e.preventDefault();
  const nombreFlota = document.getElementById("saFlotaNombre").value.trim();
  const nombreGerente = document.getElementById("saGerenteNombre").value.trim();
  const email = document.getElementById("saGerenteEmail").value.trim();
  const password = document.getElementById("saGerentePass").value;

  try {
    const flotaRef = await addDoc(collection(db, "flotas"), {
      nombre: nombreFlota,
      saldo: 0,
      porcentajeComision: 80,
      creadoEn: serverTimestamp()
    });

    const cred = await createUserWithEmailAndPassword(secondaryAuth, email, password);
    await setDoc(doc(db, "users", cred.user.uid), {
      nombre: nombreGerente,
      email,
      rol: "gerente",
      flotaId: flotaRef.id,
      creadoEn: serverTimestamp()
    });
    await signOut(secondaryAuth);
    e.target.reset();
    toast(`Flota creada: ${flotaRef.id}`);
  } catch (err) {
    toast("Error: " + err.message);
  }
});

document.getElementById("formCrearCajero").addEventListener("submit", async e => {
  e.preventDefault();
  const nombre = document.getElementById("saCajeroNombre").value.trim();
  const email = document.getElementById("saCajeroEmail").value.trim();
  const password = document.getElementById("saCajeroPass").value;

  try {
    const cred = await createUserWithEmailAndPassword(secondaryAuth, email, password);
    await setDoc(doc(db, "users", cred.user.uid), {
      nombre,
      email,
      rol: "cajero",
      creadoEn: serverTimestamp()
    });
    await signOut(secondaryAuth);
    e.target.reset();
    toast("Cajero creado.");
  } catch (err) {
    toast("Error: " + err.message);
  }
});

document.getElementById("btnRegistrarRecarga").addEventListener("click", async () => {
  const email = document.getElementById("cajeroCorreoGerente").value.trim();
  const monto = Number(document.getElementById("cajeroMonto").value);
  if (!email || !monto || monto <= 0) return toast("Ingresa correo y monto válido.");

  const snap = await getDocs(
    query(collection(db, "users"), where("email", "==", email), where("rol", "==", "gerente"))
  );
  if (snap.empty) return toast("Gerente no encontrado.");

  const gerente = snap.docs[0].data();
  await updateDoc(doc(db, "flotas", gerente.flotaId), {
    saldo: increment(monto)
  });

  await addDoc(collection(db, "recargas"), {
    flotaId: gerente.flotaId,
    gerenteEmail: email,
    cajeroId: usuarioActual.uid,
    monto,
    creadoEn: serverTimestamp()
  });

  document.getElementById("cajeroMonto").value = "";
  toast(`Recarga de ${pesosCOP(monto)} registrada.`);
});

cargarFlotaDesdeURL();
                                                                
