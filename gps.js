import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, doc, setDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyCYoxqNn61VxJNtKmT9-Bp74y5Q9XQTpZo",
  authDomain: "domi-saas.firebaseapp.com",
  projectId: "domi-saas",
  storageBucket: "domi-saas.firebasestorage.app",
  messagingSenderId: "608109786098",
  appId: "1:608109786098:web:3d9ee392205a401c45f16b",
  measurementId: "G-JY8SWJX8LR"
};

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

let watchId = null;
const $ = (id) => document.getElementById(id);

function setGpsStatus(text, isActive = false) {
  const el = $("gpsStatus");
  if (!el) return;
  el.textContent = text;
  el.className = isActive ? "text-xs font-bold text-emerald-400" : "text-xs font-bold text-slate-400";
}

export function startGpsTracking() {
  if (!("geolocation" in navigator)) {
    setGpsStatus("GPS no compatible");
    return;
  }
  if (watchId !== null) return;

  setGpsStatus("Buscando señal...", true);

  watchId = navigator.geolocation.watchPosition(
    async (pos) => {
      const lat = Number(pos.coords.latitude.toFixed(6));
      const lng = Number(pos.coords.longitude.toFixed(6));
      if ($("gpsCoords")) {
        $("gpsCoords").textContent = `Lat: ${lat} | Lng: ${lng}`;
      }
      setGpsStatus("GPS activo", true);

      const user = auth.currentUser;
      if (user) {
        await setDoc(doc(db, "ubicaciones", user.uid), {
          uid: user.uid,
          lat,
          lng,
          precision: pos.coords.accuracy || null,
          actualizadoEn: serverTimestamp()
        }, { merge: true }).catch(() => {});
      }
    },
    (err) => {
      setGpsStatus(`Error GPS: ${err.message}`);
    },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
  );
}

export function stopGpsTracking() {
  if (watchId !== null) {
    navigator.geolocation.clearWatch(watchId);
    watchId = null;
  }
  setGpsStatus("Inactivo", false);
}

$("btnStartGps")?.addEventListener("click", startGpsTracking);
$("btnStopGps")?.addEventListener("click", stopGpsTracking);
