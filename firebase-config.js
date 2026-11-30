import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyCYoxqNn61VxJNtKmT9-Bp74y5Q9XQTpZo",
  authDomain: "domi-saas.firebaseapp.com",
  projectId: "domi-saas",
  storageBucket: "domi-saas.firebasestorage.app",
  messagingSenderId: "608109786098",
  appId: "1:608109786098:web:3d9ee392205a401c45f16b",
  measurementId: "G-JY8SWJX8LR"
};

export const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

export const INITIAL_FLEET_BONUS = 25000;
export const DELIVERY_FEE_DEDUCTION = 1000;

export const $ = (id) => document.getElementById(id);

export const formatCOP = (n) =>
  new Intl.NumberFormat("es-CO", {
    style: "currency",
    currency: "COP",
    maximumFractionDigits: 0
  }).format(Number(n || 0));

export function notify(msg, type = "info") {
  const box = $("toastBox");
  if (!box) return;
  const colors = {
    success: "bg-emerald-950 border-emerald-500 text-emerald-200",
    error: "bg-rose-950 border-rose-500 text-rose-200",
    info: "bg-slate-900 border-sky-500 text-sky-200"
  };
  const div = document.createElement("div");
  div.className = `rounded-xl border px-4 py-2.5 text-xs font-bold shadow-lg ${colors[type] || colors.info}`;
  div.textContent = msg;
  box.appendChild(div);
  setTimeout(() => div.remove(), 3500);
}

export async function createAuthUserSecondary(email, password) {
  const secondaryApp = initializeApp(firebaseConfig, `sec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  const secondaryAuth = getAuth(secondaryApp);
  try {
    const cred = await createUserWithEmailAndPassword(secondaryAuth, email, password);
    await signOut(secondaryAuth);
    return cred.user.uid;
  } finally {
    await secondaryApp.delete().catch(() => {});
  }
}

export function showOnlyPanel(role) {
  $("authSection")?.classList.toggle("hidden", Boolean(role));
  $("panelSuperadmin")?.classList.toggle("hidden", role !== "superadmin");
  $("panelGerente")?.classList.toggle("hidden", role !== "gerente");
  $("panelCliente")?.classList.toggle("hidden", role !== "cliente");
  $("panelDomi")?.classList.toggle("hidden", role !== "domiciliario");

  const badge = $("roleBadge");
  const btnLogout = $("btnLogout");
  if (badge) {
    if (role) {
      badge.textContent = role.toUpperCase();
      badge.classList.remove("hidden");
    } else {
      badge.classList.add("hidden");
    }
  }
  btnLogout?.classList.toggle("hidden", !role);
}

$("loginForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await signInWithEmailAndPassword(auth, $("loginEmail").value.trim(), $("loginPassword").value);
  } catch (err) {
    notify(`Error al entrar: ${err.message}`, "error");
  }
});

$("btnLogout")?.addEventListener("click", async () => {
  await signOut(auth);
  notify("Sesión cerrada.", "info");
});
  
