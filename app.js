// Firebase SDK para navegador (GitHub Pages / estático)
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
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
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  onSnapshot,
  serverTimestamp,
  increment
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// Configuración de tu proyecto Firebase (domi-saas)
export const firebaseConfig = {
  apiKey: "AIzaSyCYoxqNn61VxJNtKmT9-Bp74y5Q9XQTpZo",
  authDomain: "domi-saas.firebaseapp.com",
  projectId: "domi-saas",
  storageBucket: "domi-saas.firebasestorage.app",
  messagingSenderId: "608109786098",
  appId: "1:608109786098:web:3d9ee392205a401c45f16b",
  measurementId: "G-JY8SWJX8LR"
};

// Inicializar Firebase, Auth y Firestore
export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

// Analytics opcional y seguro en navegador
let analytics = null;
if (typeof window !== "undefined") {
  import("https://www.gstatic.com/firebasejs/10.12.2/firebase-analytics.js")
    .then(({ getAnalytics, isSupported }) => isSupported().then((ok) => {
      if (ok) analytics = getAnalytics(app);
    }))
    .catch(() => {});
}
export { analytics };
