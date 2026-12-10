// Prototipo 1: Dashboard / Inicio Clínico y Gestión de Pacientes
import { getAllPatients, savePatient, getPatientPhotos, getPatientVisits } from "../storage.js";
import { classifyAEDV } from "../../../clinical-engine/src/pasi.js";
import { escapeHtml } from "../escape-html.js";
import { createDefaultPasiData, normalizePasiData } from "./pasi.js";
import { createDefaultTargetNail, createDefaultTenNailsData, normalizeTargetNail, normalizeTenNailsData } from "./napsi.js";

// Turnos para descartar respuestas asíncronas tardías: cada render del Dashboard
// y cada cambio de paciente invalidan a los anteriores que sigan pendientes.
let dashboardRenderSeq = 0;
let patientSwitchSeq = 0;

function toMetricValue(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

/**
 * Activa `patient` y (re)inicializa toda la evaluación en curso a partir de su
 * histórico cifrado `visits` (orden cronológico). Única fuente de verdad tanto
 * al arrancar (populateState) como al cambiar o crear paciente:
 * - history, PASI, BSA (modo y unidades) y NAPSI se recargan desde la última
 *   visita, o se reinician a 0 si el paciente no tiene visitas.
 * - El detalle regional PASI solo se restaura si la visita lo guardó; si no,
 *   createDefaultPasiData() con pasiDataIsDefault = true.
 * - Los cuadrantes NAPSI (uña diana y 10 uñas) se restauran normalizados si la
 *   visita los guardó; si no, se reinician a sus valores por defecto.
 * - Las fotografías pendientes se reinician SIEMPRE.
 * Nunca se arrastran datos del paciente anterior.
 */
export function applyPatientContext(state, patient, visits) {
  const history = Array.isArray(visits) ? visits : [];
  const latest = history.length > 0 ? history[history.length - 1] : null;

  state.currentPatient = patient;
  state.history = history;
  state.pasi = latest ? toMetricValue(latest.pasi) : 0;
  state.bsa = latest ? toMetricValue(latest.bsa) : 0;
  state.bsaMode = latest && latest.bsaMode === "hand" ? "hand" : "palm";
  state.bsaUnits =
    latest && typeof latest.bsaUnits === "number" && Number.isFinite(latest.bsaUnits)
      ? latest.bsaUnits
      : Math.round(state.bsa / (state.bsaMode === "palm" ? 0.5 : 1.0));
  state.napsi = latest ? toMetricValue(latest.napsi) : 0;
  state.napsiMode = latest && latest.napsiMode === "ten" ? "ten" : "target";
  state.pasiData = latest && latest.pasiData ? normalizePasiData(latest.pasiData) : createDefaultPasiData();
  state.pasiDataIsDefault = !(latest && latest.pasiData);
  state.targetNail = latest && latest.targetNail ? normalizeTargetNail(latest.targetNail) : createDefaultTargetNail();
  state.tenNailsData = latest && latest.tenNailsData ? normalizeTenNailsData(latest.tenNailsData) : createDefaultTenNailsData();
  state.pendingPhotos = [];
}

export async function renderDashboard(container, state, navigateTo, onStateChange) {
  const renderSeq = ++dashboardRenderSeq;
  const notifyStateChange = typeof onStateChange === "function" ? onStateChange : () => {};
  const hasHistory = state.history && state.history.length > 0;
  const lastVisit = hasHistory ? state.history[state.history.length - 1] : null;
  // Métricas vigentes de la sesión: applyPatientContext las inicializa desde la
  // última visita y BSA, PASI y NAPSI las actualizan en vivo al editarlas.
  const currentPasi = toMetricValue(state.pasi);
  const currentBsa = toMetricValue(state.bsa);
  const currentNapsi = toMetricValue(state.napsi);
  // Escala NAPSI de la modalidad vigente: 10 uñas de las manos (0-80) o uña diana (0-8).
  const isNapsiTen = state.napsiMode === "ten";
  const patient = state.currentPatient || { id: "MED-9402", age: 44, gender: "M" };
  const patientId = state.currentPatient?.id;
  const recentVisits = state.history ? [...state.history].slice(-2).reverse() : [];
  const isAedvSevere = classifyAEDV(currentPasi, currentBsa) === "moderate_to_severe";
  const isBsaSevere = currentBsa > 10.0;

  // Cargar fotos clínicas del paciente si existen
  let patientPhotos = [];
  try {
    patientPhotos = await getPatientPhotos(patient.id);
  } catch {
    patientPhotos = [];
  }
  // Respuesta tardía (un render posterior o un cambio de paciente durante la
  // carga): se descarta sin pintar fotos ni datos de un paciente anterior.
  if (renderSeq !== dashboardRenderSeq || state.currentPatient?.id !== patientId) return;

  container.innerHTML = `
    <!-- Tarjeta del Paciente Activo -->
    <div class="psoricalc-card">
      <div class="card-header-flex">
        <span class="card-title">
          <span style="display:inline-block; width:8px; height:8px; border-radius:50%; background:var(--accent-cyan)"></span>
          Paciente Activo
        </span>
        <div style="display:flex; gap:8px; align-items:center;">
          <button id="btn-switch-patient" class="btn-secondary" style="padding:4px 10px; font-size:11px; height:auto;">
            Cambiar / Nuevo
          </button>
          <span class="brand-badge" title="Cifrado AES-256 GCM Local-First">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" style="vertical-align:-1px; margin-right:3px;"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
            ID: ${escapeHtml(patient.id)}
          </span>
        </div>
      </div>

      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
        <div>
          <h2 style="font-size:18px; font-weight:700;">${patient.gender === "F" ? "Mujer" : "Varón"}, ${patient.age ?? "--"} años</h2>
          <p style="color:var(--text-muted); font-size:13px;">${escapeHtml(patient.diagnosis || "Psoriasis en placas en seguimiento")}</p>
        </div>
        <div style="text-align:right;">
          <div style="font-size:12px; color:var(--text-dim);">Última visita</div>
          <div style="font-family:var(--font-mono); font-weight:700; color:var(--text-main);">${escapeHtml(lastVisit ? lastVisit.date : (patient.currentVisitDate || "--"))}</div>
        </div>
      </div>

      <div class="completeness-banner verified">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 6L9 17l-5-5"/></svg>
        <span>Modo Local Cifrado Activo: 0 telemetría, datos aislados en sandbox de consulta.</span>
      </div>
    </div>

    <!-- Quick Status Cards -->
    <div style="display:grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-bottom:16px;">
      <div class="psoricalc-card" style="margin-bottom:0; padding:14px; text-align:center;">
        <div style="font-size:11px; color:var(--text-dim); text-transform:uppercase; font-weight:700;">PASI Actual</div>
        <div style="font-family:var(--font-mono); font-size:26px; font-weight:800; color:var(--accent-cyan); margin:4px 0;">${currentPasi.toFixed(1)}</div>
        <span class="severity-pill ${isAedvSevere ? "severe" : "mild"}">${isAedvSevere ? "Mod-Grave" : "Leve"}</span>
      </div>

      <div class="psoricalc-card" style="margin-bottom:0; padding:14px; text-align:center;">
        <div style="font-size:11px; color:var(--text-dim); text-transform:uppercase; font-weight:700;">BSA Afectada</div>
        <div style="font-family:var(--font-mono); font-size:26px; font-weight:800; color:var(--accent-teal); margin:4px 0;">${currentBsa.toFixed(1)}%</div>
        <span class="severity-pill ${isBsaSevere ? "severe" : "mild"}">${isBsaSevere ? "> 10% BSA" : "<= 10% BSA"}</span>
      </div>

      <div class="psoricalc-card" style="margin-bottom:0; padding:14px; text-align:center;">
        <div style="font-size:11px; color:var(--text-dim); text-transform:uppercase; font-weight:700;">${isNapsiTen ? "NAPSI-10" : "NAPSI Diana"}</div>
        <div style="font-family:var(--font-mono); font-size:26px; font-weight:800; color:var(--accent-violet); margin:4px 0;">${currentNapsi}<span style="font-size:13px; font-weight:600; color:var(--text-dim);">/${isNapsiTen ? 80 : 8}</span></div>
        <span class="severity-pill moderate">Ungueal</span>
      </div>
    </div>

    <!-- Galería Fotográfica de la Historia si existen fotos -->
    ${patientPhotos.length > 0 ? `
      <div class="psoricalc-card">
        <div class="card-header-flex">
          <span class="card-title">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
            Registro Fotográfico Cifrado (${patientPhotos.length})
          </span>
          <span class="exif-badge-pill">0 Metadatos EXIF</span>
        </div>
        <div class="photo-grid" style="margin-top:8px;">
          ${patientPhotos.slice(0, 4).map(photo => `
            <div class="photo-card">
              <img src="${photo.dataBase64}" class="photo-thumb" alt="Foto clínica" />
              <div class="photo-card-info">
                <span class="photo-region-badge">${escapeHtml(photo.regionName || photo.region)}</span>
                <span style="font-size:10px; color:var(--text-dim);">${escapeHtml(photo.date)}</span>
              </div>
            </div>
          `).join("")}
        </div>
      </div>
    ` : ""}

    <!-- Action Center -->
    <div class="psoricalc-card">
      <div class="card-header-flex">
        <span class="card-title">Acciones Clínicas Rápidas</span>
        <span style="font-size:11px; color:var(--text-dim);">Optimizado pulgar</span>
      </div>

      <button id="btn-start-pasi" class="btn-primary" style="margin-bottom:12px;">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 5v14M5 12h14"/></svg>
        Nueva Valoración PASI Visual
      </button>

      <div style="display:grid; grid-template-columns: 1fr 1fr; gap:10px;">
        <button id="btn-start-bsa" class="btn-secondary" style="display:flex; align-items:center; justify-content:center; gap:8px;">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/></svg>
          Calcular BSA Táctil
        </button>
        <button id="btn-start-napsi" class="btn-secondary" style="display:flex; align-items:center; justify-content:center; gap:8px;">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/></svg>
          Evaluar NAPSI
        </button>
      </div>
    </div>

    <!-- Resumen Histórico Rápido -->
    <div class="psoricalc-card">
      <div class="card-header-flex">
        <span class="card-title">Historial de Visitas (Trazable)</span>
        <button id="btn-view-longitudinal" style="background:none; border:none; color:var(--accent-cyan-dark); font-size:12px; font-weight:700; cursor:pointer;">Ver Gráfica Completa &rarr;</button>
      </div>
      <div style="font-size:13px; color:var(--text-muted); display:flex; flex-direction:column; gap:8px;">
        ${recentVisits.length > 0
          ? recentVisits
              .map(
                (v) => `
          <div style="display:flex; justify-content:space-between; padding:6px 0; border-bottom:1px solid var(--border-subtle);">
            <span>${escapeHtml(v.week || v.label || "Visita")} (${escapeHtml(v.date)})</span>
            <span style="font-family:var(--font-mono); font-weight:700; color:var(--text-main);">PASI ${v.pasi.toFixed(1)} | BSA ${v.bsa.toFixed(1)}%</span>
          </div>
        `
              )
              .join("")
          : `<div style="padding:6px 0; color:var(--text-dim);">Sin visitas registradas todavía.</div>`}
      </div>
    </div>

    <!-- Información de Versión Beta y Privacidad -->
    <div style="padding:14px; text-align:center; font-size:11px; color:var(--text-dim); line-height:1.6;">
      <div style="font-weight:700; color:var(--text-muted);">Psoricalc Beta v0.1 — Software Clínico Dermatológico</div>
      <div>Almacenamiento Local Cifrado AES-GCM 256 bits | 0 Telemetría | Exclusión estricta de prescripción farmacológica</div>
    </div>

    <!-- Modal contenedor para cambio/creación de paciente -->
    <div id="patient-modal-slot"></div>
  `;

  // Listeners de navegación básica
  container.querySelector("#btn-start-pasi").addEventListener("click", () => navigateTo("pasi"));
  container.querySelector("#btn-start-bsa").addEventListener("click", () => navigateTo("bsa"));
  container.querySelector("#btn-start-napsi").addEventListener("click", () => navigateTo("napsi"));
  container.querySelector("#btn-view-longitudinal").addEventListener("click", () => navigateTo("longitudinal"));

  // Modal para cambiar o registrar paciente
  container.querySelector("#btn-switch-patient").addEventListener("click", async () => {
    const allPatients = await getAllPatients();
    const modalSlot = container.querySelector("#patient-modal-slot");

    modalSlot.innerHTML = `
      <div class="modal-overlay" id="modal-overlay">
        <div class="modal-card">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:16px;">
            <h3 style="font-size:16px; font-weight:800; color:var(--text-main);">Gestión de Pacientes Clínicos</h3>
            <button id="btn-close-modal" style="background:none; border:none; font-size:18px; cursor:pointer; color:var(--text-muted);">✕</button>
          </div>

          <!-- Selector de Pacientes Existentes -->
          ${allPatients.length > 0 ? `
            <div class="form-group">
              <label class="form-label">Seleccionar Paciente Existente</label>
              <select id="select-existing-patient" class="form-select">
                ${allPatients.map(p => `
                  <option value="${escapeHtml(p.id)}" ${p.id === patient.id ? "selected" : ""}>
                    ${escapeHtml(p.id)} — ${p.gender === "F" ? "Mujer" : "Varón"}, ${escapeHtml(p.age || "--")} años (${escapeHtml(p.diagnosis || "Seguimiento")})
                  </option>
                `).join("")}
              </select>
            </div>
            <button id="btn-activate-selected-patient" class="btn-secondary" style="width:100%; margin-bottom:18px;">
              Activar Paciente Seleccionado
            </button>
          ` : ""}

          <div style="border-top:1px solid var(--border-subtle); padding-top:14px; margin-top:8px;">
            <div style="font-size:13px; font-weight:700; color:var(--text-main); margin-bottom:12px;">Crear Nuevo Paciente Anonimizado</div>
            
            <div class="form-group">
              <label class="form-label">Identificador / Pseudónimo</label>
              <input type="text" id="input-new-id" class="form-input" placeholder="ej. MED-9403" value="MED-${Math.floor(1000 + Math.random() * 9000)}" />
            </div>

            <div style="display:grid; grid-template-columns: 1fr 1fr; gap:10px;">
              <div class="form-group">
                <label class="form-label">Edad (años)</label>
                <input type="number" id="input-new-age" class="form-input" placeholder="45" value="45" />
              </div>
              <div class="form-group">
                <label class="form-label">Sexo</label>
                <select id="input-new-gender" class="form-select">
                  <option value="M">Varón</option>
                  <option value="F">Mujer</option>
                </select>
              </div>
            </div>

            <div class="form-group">
              <label class="form-label">Diagnóstico Clínico Descriptivo</label>
              <input type="text" id="input-new-diag" class="form-input" value="Psoriasis en placas en seguimiento" />
            </div>

            <button id="btn-submit-new-patient" class="btn-primary" style="width:100%; margin-top:6px;">
              Crear y Activar Paciente
            </button>
          </div>
        </div>
      </div>
    `;

    modalSlot.querySelector("#btn-close-modal").addEventListener("click", () => {
      modalSlot.innerHTML = "";
    });

    if (allPatients.length > 0) {
      modalSlot.querySelector("#btn-activate-selected-patient").addEventListener("click", async () => {
        const selectedId = modalSlot.querySelector("#select-existing-patient").value;
        const target = allPatients.find(p => p.id === selectedId);
        if (!target) return;
        const switchSeq = ++patientSwitchSeq;
        const previousPatientId = state.currentPatient?.id;
        try {
          // Recarga el histórico cifrado del paciente y reinicia la evaluación en curso.
          const visits = await getPatientVisits(target.id);
          // Respuesta tardía: si entretanto se activó o creó otro paciente, se
          // descarta sin sobrescribir el contexto ni el historial del vigente.
          if (switchSeq !== patientSwitchSeq || state.currentPatient?.id !== previousPatientId) return;
          applyPatientContext(state, target, visits);
        } catch (err) {
          if (switchSeq === patientSwitchSeq) alert("No se pudo cargar el paciente seleccionado: " + err.message);
          return;
        }
        modalSlot.innerHTML = "";
        notifyStateChange(state);
        renderDashboard(container, state, navigateTo, onStateChange);
      });
    }

    modalSlot.querySelector("#btn-submit-new-patient").addEventListener("click", async (e) => {
      const submitBtn = e.currentTarget;
      const id = modalSlot.querySelector("#input-new-id").value.trim();
      const age = parseInt(modalSlot.querySelector("#input-new-age").value) || 45;
      const gender = modalSlot.querySelector("#input-new-gender").value;
      const diagnosis = modalSlot.querySelector("#input-new-diag").value.trim();

      if (!id) {
        alert("El identificador del paciente no puede estar vacío.");
        return;
      }
      // Un identificador ya registrado nunca se sobrescribe ni se activa con un
      // historial vacío: su ficha y su histórico cifrado quedan intactos.
      if (allPatients.some((p) => p.id === id)) {
        alert(`Ya existe un paciente con el identificador ${id}. Selecciónelo en "Seleccionar Paciente Existente" o use otro identificador: no se ha modificado su ficha ni su histórico.`);
        return;
      }

      const newPatient = { id, age, gender, diagnosis, createdAt: new Date().toISOString() };
      const switchSeq = ++patientSwitchSeq;
      const previousPatientId = state.currentPatient?.id;
      // Sin doble alta (y doble escritura) mientras se cifra el registro.
      submitBtn.disabled = true;
      try {
        await savePatient(newPatient);
      } catch (err) {
        alert(`No se pudo registrar el paciente ${id}: ${err?.message || err}`);
        submitBtn.disabled = false;
        return;
      }
      // Si entretanto se activó otro paciente, el nuevo queda registrado pero no
      // se activa por encima de la elección más reciente.
      if (switchSeq !== patientSwitchSeq || state.currentPatient?.id !== previousPatientId) return;
      // Paciente nuevo: historial vacío y evaluación en curso reiniciada a 0.
      applyPatientContext(state, newPatient, []);
      modalSlot.innerHTML = "";
      notifyStateChange(state);
      alert(`Paciente ${id} registrado con éxito en la bóveda cifrada.`);
      renderDashboard(container, state, navigateTo, onStateChange);
    });
  });
}
