// Psoricalc - Controlador Principal de la Aplicación
import { renderDashboard, applyPatientContext } from "./prototypes/dashboard.js";
import { renderBSA } from "./prototypes/bsa.js";
import { renderPASI, createDefaultPasiData } from "./prototypes/pasi.js";
import { renderNAPSI, createDefaultTargetNail, createDefaultTenNailsData } from "./prototypes/napsi.js";
import { renderSummary } from "./prototypes/summary.js";
import { renderLongitudinal } from "./prototypes/longitudinal.js";
import { initStorage, getCurrentPatient, getPatientVisits, getSessionPassphrase } from "./storage.js";

// Estado reactivo global de la sesión. Se rellena desde IndexedDB cifrado
// (ver storage.js) durante la inicialización; los valores por defecto aquí
// son solo un placeholder visual mientras se completa la carga asíncrona.
const appState = {
  currentPatient: {
    id: "MED-9402",
    name: "",
    age: null,
    gender: null,
    diagnosis: "",
    currentVisitDate: ""
  },
  bsa: 0,
  bsaMode: "palm",
  bsaUnits: 0,
  pasi: 0,
  pasiData: createDefaultPasiData(),
  // true mientras el detalle regional PASI no proceda de datos reales (visita
  // guardada o edición del usuario); pasa a false en cuanto se edita PASI.
  pasiDataIsDefault: true,
  napsi: 0,
  napsiMode: "target",
  targetNail: createDefaultTargetNail(),
  tenNailsData: createDefaultTenNailsData(),
  pendingPhotos: [],
  history: []
};

/**
 * Muestra el diálogo de desbloqueo de la bóveda. La promesa devuelta solo se
 * resuelve (y el overlay solo se elimina) cuando `unlock(pin)` termina sin
 * error; si falla (PIN incorrecto, bóveda bloqueada...), el overlay permanece
 * abierto con el error visible para reintentar.
 */
function showVaultUnlockDialog(unlock) {
  let overlay = document.getElementById("vault-unlock-overlay");
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.id = "vault-unlock-overlay";
    overlay.className = "modal-overlay";
    overlay.style.cssText = "position:fixed; top:0; left:0; width:100%; height:100%; background:rgba(15,23,42,0.65); backdrop-filter:blur(4px); display:flex; align-items:center; justify-content:center; z-index:9999;";
    overlay.innerHTML = `
      <div class="psoricalc-card" style="max-width:420px; width:90%; box-shadow:var(--shadow-xl); padding:24px; border-radius:var(--radius-lg); background:var(--bg-surface);">
        <div style="display:flex; align-items:center; gap:12px; margin-bottom:14px;">
          <div class="brand-logo-icon" style="width:36px; height:36px; font-size:18px;">P</div>
          <div>
            <h3 style="margin:0; font-size:16px; font-weight:800; color:var(--text-main);">Psoricalc Beta v0.1</h3>
            <span style="font-size:11px; color:var(--text-muted); font-weight:600;">Bóveda Médica Cifrada (AES-GCM 256)</span>
          </div>
        </div>
        <p style="font-size:12px; color:var(--text-muted); margin-bottom:14px; line-height:1.5;">
          Por arquitectura de privacidad y RGPD, la base de datos se cifra con su credencial exclusiva. Ingrese su clave o PIN de consulta médica:
        </p>
        <div style="margin-bottom:14px;">
          <input type="password" id="input-vault-pin" class="search-input" style="width:100%; box-sizing:border-box; font-size:14px;" placeholder="Ingrese PIN o clave clínica..." autofocus />
          <div id="vault-pin-error" style="color:var(--severity-severe); font-size:11px; margin-top:4px; display:none;">Credencial requerida para abrir la bóveda.</div>
        </div>
        <div style="display:flex; flex-direction:column; gap:8px;">
          <button id="btn-submit-vault-pin" class="btn-primary" style="justify-content:center; padding:10px;">
            Desbloquear Bóveda Clínica
          </button>
          <button id="btn-use-demo-pin" class="btn-secondary" style="justify-content:center; font-size:11px; padding:8px;">
            Usar PIN de Demostración (Evaluación Beta)
          </button>
        </div>
        <div style="margin-top:14px; font-size:10px; color:var(--text-dim); text-align:center;">
          Procesamiento 100% local en memoria · Cero telemetría · Cero nube
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
  }

  const pinInput = overlay.querySelector("#input-vault-pin");
  const errorMsg = overlay.querySelector("#vault-pin-error");
  const submitBtn = overlay.querySelector("#btn-submit-vault-pin");
  const demoBtn = overlay.querySelector("#btn-use-demo-pin");
  let unlocking = false;

  const setUnlocking = (busy) => {
    unlocking = busy;
    submitBtn.disabled = busy;
    demoBtn.disabled = busy;
  };

  const showError = (message) => {
    errorMsg.textContent = message;
    errorMsg.style.display = "block";
  };

  return new Promise((resolve) => {
    // Nunca rechaza: cualquier error de unlock() se captura aquí (sin rechazos
    // no manejados en los handlers de click/Enter).
    const submitPin = async (pin) => {
      if (unlocking) return;
      if (!pin || pin.trim().length === 0) {
        showError("Credencial requerida para abrir la bóveda.");
        return;
      }
      setUnlocking(true);
      errorMsg.style.display = "none";
      try {
        await unlock(pin.trim());
      } catch {
        // PIN incorrecto o bóveda bloqueada: el overlay sigue abierto para reintentar.
        setUnlocking(false);
        showError("PIN o clave clínica incorrecta. Inténtelo de nuevo.");
        pinInput.value = "";
        pinInput.focus();
        return;
      }
      overlay.remove();
      resolve();
    };

    submitBtn.onclick = () => submitPin(pinInput.value);
    demoBtn.onclick = () => submitPin("MED-CLINIC-DEMO-2026");
    pinInput.onkeydown = (e) => {
      if (e.key === "Enter") submitPin(pinInput.value);
    };
  });
}

/**
 * Carga el paciente activo y su histórico cifrado, y deriva de la última visita
 * el estado de trabajo (ver applyPatientContext en prototypes/dashboard.js):
 * - pasiData = latest.pasiData normalizado, o createDefaultPasiData() si la
 *   visita no lo guardó (pasiDataIsDefault = !latest.pasiData). Nunca null.
 * - bsaUnits = latest.bsaUnits si es numérico; si no, se calcula desde
 *   latest.bsa y bsaMode: Math.round(bsa / (palm ? 0.5 : 1.0)).
 */
async function populateState() {
  const patient = (await getCurrentPatient()) || appState.currentPatient;
  const visits = await getPatientVisits(patient.id);
  applyPatientContext(appState, patient, visits);
}

async function loadStateFromStorage() {
  const existing = getSessionPassphrase();
  if (existing) {
    try {
      await initStorage(existing);
      await populateState();
      return;
    } catch {
      // Si la clave guardada falló, solicitamos PIN
    }
  }

  // El overlay solo se cierra cuando initStorage y populateState han tenido
  // éxito; ante un PIN incorrecto permanece abierto hasta un desbloqueo válido.
  await showVaultUnlockDialog(async (pin) => {
    await initStorage(pin);
    await populateState();
  });
}

const viewContainers = {
  dashboard: document.getElementById("view-dashboard"),
  bsa: document.getElementById("view-bsa"),
  pasi: document.getElementById("view-pasi"),
  napsi: document.getElementById("view-napsi"),
  summary: document.getElementById("view-summary"),
  longitudinal: document.getElementById("view-longitudinal")
};

let currentView = "dashboard";

// Pila interna de navegación: fuente de verdad determinista de goBack(). Se
// sincroniza con history.pushState/replaceState (siempre en try/catch) para
// que el botón físico "Atrás" del navegador o del móvil también funcione,
// pero la UI nunca depende de que llegue un 'popstate' (file://, iframes
// sandboxed, WebViews...): '← Volver' regresa siempre a la vista anterior.
const navStack = ["dashboard"];
// Identifica las entradas del historial creadas en ESTA carga de la página;
// las anteriores a una recarga no se confunden con la pila actual.
const NAV_SESSION_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
let browserHistoryEnabled = true;
const headerBackBtn = document.getElementById("btn-header-back");

/** Refleja la cima de navStack en el historial del navegador (best-effort). */
function syncBrowserHistory(method) {
  if (!browserHistoryEnabled) return;
  const viewId = navStack[navStack.length - 1];
  try {
    window.history[method](
      { app: "psoricalc", session: NAV_SESSION_ID, view: viewId, depth: navStack.length - 1 },
      "",
      "#" + viewId
    );
  } catch {
    // History API bloqueada o no disponible: navStack sigue siendo la fuente de verdad.
    browserHistoryEnabled = false;
  }
}

function navigateTo(viewId, opts = {}) {
  if (!viewContainers[viewId]) return;

  if (opts.replace) {
    navStack[navStack.length - 1] = viewId;
    syncBrowserHistory("replaceState");
  } else if (viewId !== currentView) {
    navStack.push(viewId);
    syncBrowserHistory("pushState");
  }

  showView(viewId);
}

/** Muestra `viewId` (clases, barra táctil, botón '← Volver' del header) y la renderiza. */
function showView(viewId) {
  currentView = viewId;

  // Actualizar clases de vista
  Object.keys(viewContainers).forEach(key => {
    if (key === viewId) {
      viewContainers[key].classList.add("active");
    } else {
      viewContainers[key].classList.remove("active");
    }
  });

  // Actualizar estado activo en la barra táctil
  document.querySelectorAll(".nav-item-btn").forEach(btn => {
    if (btn.dataset.view === viewId) {
      btn.classList.add("active");
    } else {
      btn.classList.remove("active");
    }
  });

  // El botón '← Volver' del header solo es visible fuera del Dashboard, para
  // que ningún usuario quede atrapado en una pantalla sin salida visible.
  if (headerBackBtn) {
    headerBackBtn.style.display = viewId === "dashboard" ? "none" : "flex";
  }

  // Renderizar la vista activa
  renderActiveView();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

/**
 * Regresa de forma determinista a la vista anterior de navStack (o a
 * 'dashboard' si no hay ninguna). La vista se pinta de inmediato desde la pila
 * interna y la entrada actual del navegador se reescribe de forma síncrona
 * (replaceState). No se usa history.back(): su 'popstate' asíncrono podía
 * llegar después de un navigateTo() posterior y devolver al usuario a una
 * vista equivocada.
 */
function goBack() {
  if (navStack.length <= 1) {
    navigateTo("dashboard", { replace: true });
    return;
  }
  navStack.pop();
  showView(navStack[navStack.length - 1]);
  syncBrowserHistory("replaceState");
}

// Botón físico Atrás/Adelante (navegador o móvil): reconcilia navStack con la
// posición real del historial.
window.addEventListener("popstate", (event) => {
  const entry = event.state;
  const isOwnEntry =
    Boolean(entry) &&
    entry.app === "psoricalc" &&
    entry.session === NAV_SESSION_ID &&
    Number.isInteger(entry.depth) &&
    entry.depth >= 0 &&
    Boolean(viewContainers[entry.view]);

  if (!isOwnEntry) {
    // Entrada ajena a esta carga (previa a una recarga o editada a mano): se
    // mantiene la vista actual y se vuelve a sellar la entrada del navegador.
    syncBrowserHistory("replaceState");
    return;
  }

  navStack.length = Math.min(navStack.length, entry.depth + 1);
  while (navStack.length <= entry.depth) navStack.push(entry.view);
  navStack[entry.depth] = entry.view;
  if (entry.view !== currentView) showView(entry.view);
});

function renderActiveView() {
  const container = viewContainers[currentView];
  if (!container) return;

  const nav = { navigateTo, goBack };

  switch (currentView) {
    case "dashboard":
      renderDashboard(container, appState, navigateTo, () => updateGlobalMetrics());
      break;
    case "bsa":
      renderBSA(container, appState, () => updateGlobalMetrics(), nav);
      break;
    case "pasi":
      renderPASI(container, appState, () => updateGlobalMetrics(), nav);
      break;
    case "napsi":
      renderNAPSI(container, appState, () => updateGlobalMetrics(), nav);
      break;
    case "summary":
      renderSummary(container, appState, nav);
      break;
    case "longitudinal":
      renderLongitudinal(container, appState, nav);
      break;
  }
}

/** Actualización global del header: ID del paciente activo y PASI vigente. */
function updateGlobalMetrics() {
  const headerPatientId = document.getElementById("header-patient-id");
  if (headerPatientId) {
    headerPatientId.textContent = (appState.currentPatient && appState.currentPatient.id) || "—";
  }
  const headerPasi = document.getElementById("header-pasi-val");
  if (headerPasi) {
    const pasi = typeof appState.pasi === "number" && Number.isFinite(appState.pasi) ? appState.pasi : 0;
    headerPasi.textContent = `PASI ${pasi.toFixed(1)}`;
  }
}

// Inicialización de navegación
document.addEventListener("DOMContentLoaded", async () => {
  document.querySelectorAll(".nav-item-btn").forEach(btn => {
    btn.addEventListener("click", (e) => {
      const targetView = e.currentTarget.dataset.view;
      navigateTo(targetView);
    });
  });

  if (headerBackBtn) {
    headerBackBtn.addEventListener("click", () => goBack());
  }

  await loadStateFromStorage();
  updateGlobalMetrics();

  // Iniciar en dashboard, ya con los datos reales cargados desde el almacenamiento
  // cifrado. Se usa 'replace' para fijar la primera entrada del historial sin dejar
  // una entrada previa colgante a la que no se pueda volver.
  navigateTo("dashboard", { replace: true });
});
