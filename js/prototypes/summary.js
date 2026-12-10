// Prototipo 5: Resumen Clínico, Ficha de Visita (Consenso AEDV), Fotografías Sanitizadas y Exportación PDF
import { saveVisitRecord, saveClinicalPhoto } from "../storage.js";
import { classifyAEDV } from "../../../clinical-engine/src/pasi.js";
import { sanitizeAndProcessImage } from "../imaging.js";
import { escapeHtml } from "../escape-html.js";
import { normalizePasiData } from "./pasi.js";
import { normalizeTargetNail, normalizeTenNailsData } from "./napsi.js";

// Turno del último render del Resumen: un callback asíncrono de un render
// anterior nunca repinta la ficha con métricas obsoletas.
let summaryRenderSeq = 0;
// Guardado de visita en curso, compartido entre renders: impide registrar dos
// veces la misma visita si la ficha se repinta mientras se cifra.
let visitSaveInFlight = false;

function toIsoDate(displayDate) {
  const [day, month, year] = (displayDate || "").split("/");
  if (!day || !month || !year) return new Date().toISOString().slice(0, 10);
  return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
}

/** Métrica clínica válida: número finito ≥ 0; cualquier otro valor cuenta como 0. */
function toSummaryMetric(value) {
  return Number.isFinite(value) && value >= 0 ? value : 0;
}

export function renderSummary(container, state, nav) {
  const renderSeq = ++summaryRenderSeq;
  const pasi = toSummaryMetric(state.pasi);
  const bsa = toSummaryMetric(state.bsa);
  const napsi = toSummaryMetric(state.napsi);
  const visitDate = state.currentVisitDate || new Date().toLocaleDateString("es-ES");
  const patient = state.currentPatient || { id: "MED-9402" };
  // Visita ya cifrada desde esta ficha cuyas fotos no llegaron a guardarse: el
  // reintento solo persiste esas fotos en la misma visita, sin duplicarla.
  let savedVisit = null;

  if (!state.pendingPhotos) {
    state.pendingPhotos = [];
  }

  /** true mientras el paciente de esta ficha siga siendo el activo (comprobar tras cada await). */
  function isPatientActive() {
    return state.currentPatient?.id === patient.id;
  }

  /** Repinta la ficha; si se reabrió durante un await, la repinta desde el estado vigente. */
  function refreshView() {
    if (renderSeq === summaryRenderSeq) renderView();
    else renderSummary(container, state, nav);
  }

  // Criterios de consenso AEDV (Carrascosa / Puig): única fuente de verdad (classifyAEDV)
  const aedvSeverity = classifyAEDV(pasi, bsa);
  const isSevere = aedvSeverity === "moderate_to_severe";
  const aedvClassification = isSevere ? "Psoriasis en Placas Moderada a Grave" : "Psoriasis Leve";
  const aedvClassColor = isSevere ? "severe" : "mild";

  function getClinicalReportText() {
    let pasiBreakdown = "";
    // Un PASI > 0 sin detalle regional introducido (p. ej. heredado de una visita
    // sin desglose) nunca se acompaña de subtotales 0.0 inconsistentes.
    if (state.pasiDataIsDefault && pasi > 0) {
      pasiBreakdown = `     * Detalle regional no desglosado en este registro (Puntuación global: PASI ${pasi.toFixed(1)}).`;
    } else {
      const pasiData = normalizePasiData(state.pasiData);
      const headSub = (pasiData.head.e + pasiData.head.i + pasiData.head.d) * pasiData.head.a;
      const upperSub = (pasiData.upper.e + pasiData.upper.i + pasiData.upper.d) * pasiData.upper.a;
      const trunkSub = (pasiData.trunk.e + pasiData.trunk.i + pasiData.trunk.d) * pasiData.trunk.a;
      const lowerSub = (pasiData.lower.e + pasiData.lower.i + pasiData.lower.d) * pasiData.lower.a;
      pasiBreakdown = `     * Cabeza:     0.1 x ${headSub} = ${(0.1 * headSub).toFixed(1)}\n     * Miembros S: 0.2 x ${upperSub} = ${(0.2 * upperSub).toFixed(1)}\n     * Tronco:     0.3 x ${trunkSub} = ${(0.3 * trunkSub).toFixed(1)}\n     * Miembros I: 0.4 x ${lowerSub} = ${(0.4 * lowerSub).toFixed(1)}`;
    }

    const ageStr = patient.age ? `${patient.age} años` : "No registrada";
    const genderStr = patient.gender ? (patient.gender === "M" ? "Masculino" : patient.gender === "F" ? "Femenino" : patient.gender) : "No registrado";
    const totalPhotos = state.pendingPhotos ? state.pendingPhotos.length : 0;

    return `=============================================================
INFORME CLÍNICO DE VALORACIÓN CUANTITATIVA - PSORIASIS
Psoricalc Beta v0.1 | Algoritmo Clínico Determinista (Trazable)
=============================================================
Fecha de Consulta: ${visitDate}
Paciente: ID anonimizado ${patient.id} | Edad: ${ageStr} | Sexo: ${genderStr}
Ámbito: Dermatología / Consulta Monográfica Psoriasis

1. ESCALAS DE GRAVEDAD CUANTITATIVA:
   - PASI (Psoriasis Area & Severity Index): ${pasi.toFixed(1)} / 72.0
${pasiBreakdown}
   - BSA (Superficie Corporal Afectada): ${bsa.toFixed(1)}% (${state.bsaMode === "palm" ? "Método Palma 0.5%" : "Método Mano 1.0%"})
   - NAPSI (Afectación Ungueal): ${napsi} (${state.napsiMode === "target" ? "Uña Diana /8" : "10 Uñas /80"})

2. ESTRATIFICACIÓN SEGÚN CONSENSO ESPAÑOL AEDV:
   - Categoría: ${aedvClassification.toUpperCase()}
   - Criterio: ${isSevere ? "PASI > 10 y/o BSA > 10% (Estratificación cuantitativa AEDV; excluye recomendación terapéutica/prescripción)" : "PASI ≤ 10 y BSA ≤ 10% (Estratificación cuantitativa AEDV)"}

3. FOTOGRAFÍAS CLÍNICAS ASOCIADAS:
   - Total imágenes: ${totalPhotos} adjuntas en esta consulta.
   - Estado de privacidad: Sanitización EXIF/GPS completada en cliente.

4. TRAZABILIDAD Y PRIVACIDAD:
   - Algoritmo: Fredriksson & Pettersson 1978 / Thomas 2007 (Regla de la Palma) / Rich & Scher 2003 / Consenso AEDV
   - Almacenamiento: Local Cifrado AES-GCM 256 bits (PsoricalcDB_v2). Cero datos en la nube.
=============================================================`;
  }

  function renderView() {
    const reportText = getClinicalReportText();
    container.innerHTML = `
      <div class="view-toolbar">
        <button class="btn-back-link" id="btn-view-back">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>
          Volver
        </button>
        <span style="font-size:12px; color:var(--text-muted); font-weight:600;">Resumen y Cierre de Consulta</span>
      </div>

      <div class="psoricalc-card">
        <div class="card-header-flex">
          <span class="card-title">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>
            Ficha Resumen de Visita Clínica
          </span>
          <span class="brand-badge">${visitDate}</span>
        </div>

        <!-- Semáforo de Estratificación AEDV -->
        <div style="background:var(--bg-surface-elevated); border:1px solid var(--border-subtle); border-radius:var(--radius-md); padding:16px; margin-bottom:16px;">
          <div style="font-size:11px; text-transform:uppercase; color:var(--text-dim); font-weight:700; margin-bottom:4px;">
            Clasificación Consenso Español de Psoriasis (AEDV)
          </div>
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <h3 style="font-size:18px; font-weight:800; color:var(--text-main);">${aedvClassification}</h3>
            <span class="severity-pill ${aedvClassColor}" style="font-size:12px; padding:6px 14px;">${isSevere ? "MODERADA - GRAVE" : "LEVE"}</span>
          </div>
        </div>

        <!-- Desglose de Escalas Métricas -->
        <div style="display:grid; grid-template-columns: repeat(3, 1fr); gap:10px; margin-bottom:16px;">
          <div style="background:var(--bg-surface-elevated); padding:12px; border-radius:var(--radius-sm); border:1px solid var(--border-subtle); text-align:center;">
            <div style="font-size:11px; color:var(--text-muted); font-weight:600;">PASI</div>
            <div style="font-family:var(--font-mono); font-size:24px; font-weight:800; color:var(--accent-cyan);">${pasi.toFixed(1)}</div>
            <div style="font-size:10px; color:var(--text-dim);">Rango 0-72</div>
          </div>

          <div style="background:var(--bg-surface-elevated); padding:12px; border-radius:var(--radius-sm); border:1px solid var(--border-subtle); text-align:center;">
            <div style="font-size:11px; color:var(--text-muted); font-weight:600;">BSA</div>
            <div style="font-family:var(--font-mono); font-size:24px; font-weight:800; color:var(--accent-teal);">${bsa.toFixed(1)}%</div>
            <div style="font-size:10px; color:var(--text-dim);">${state.bsaMode === "palm" ? "0.5% Palma" : "1.0% Mano"}</div>
          </div>

          <div style="background:var(--bg-surface-elevated); padding:12px; border-radius:var(--radius-sm); border:1px solid var(--border-subtle); text-align:center;">
            <div style="font-size:11px; color:var(--text-muted); font-weight:600;">NAPSI</div>
            <div style="font-family:var(--font-mono); font-size:24px; font-weight:800; color:var(--accent-violet);">${napsi}</div>
            <div style="font-size:10px; color:var(--text-dim);">${state.napsiMode === "target" ? "Uña /8" : "Manos /80"}</div>
          </div>
        </div>

        <!-- Módulo Fotográfico Clínico con Sanitización EXIF -->
        <div style="margin-bottom:16px; border:1px solid var(--border-subtle); border-radius:var(--radius-md); padding:14px; background:var(--bg-surface);">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
            <span style="font-size:13px; font-weight:700; color:var(--text-main); display:flex; align-items:center; gap:6px;">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
              Fotografías Clínicas de la Visita
            </span>
            <span class="exif-badge-pill">✓ Sanitización EXIF Automática</span>
          </div>

          <div class="photo-upload-zone" id="btn-trigger-upload">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="var(--accent-cyan)" stroke-width="2" style="margin-bottom:6px;"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
            <div style="font-size:13px; font-weight:700; color:var(--text-main);">Adjuntar Fotografía Clínica</div>
            <div style="font-size:11px; color:var(--text-dim); margin-top:2px;">Purga estricta de GPS, modelo de cámara y fecha antes de cifrar</div>
            <input type="file" id="input-clinical-photo" accept="image/*" style="display:none;" />
          </div>

          <div id="photos-container" class="photo-grid">
            ${state.pendingPhotos.map((photo, idx) => `
              <div class="photo-card" data-idx="${idx}">
                <button class="btn-remove-photo" data-idx="${idx}" title="Eliminar foto">✕</button>
                <img src="${photo.dataBase64}" class="photo-thumb" alt="Foto clínica" />
                <div class="photo-card-info">
                  <span class="photo-region-badge">${escapeHtml(photo.regionName || "Lesión")}</span>
                  <div style="color:var(--text-dim); font-size:10px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">
                    ${escapeHtml(photo.notes || "Sin notas")}
                  </div>
                  <span class="exif-badge-pill" style="font-size:9px;">0 EXIF</span>
                </div>
              </div>
            `).join("")}
          </div>
        </div>

        <!-- Previsualización de Informe Clínico para Historia Electrónica -->
        <div class="control-group">
          <div class="control-label">
            <span>Informe para Historia Clínica Hospitalaria</span>
            <div style="display:flex; gap:12px;">
              <button id="btn-copy-report" style="background:none; border:none; color:var(--accent-cyan-dark); font-weight:700; cursor:pointer; font-size:11px;">
                Copiar Texto EHR
              </button>
              <button id="btn-print-report" style="background:none; border:none; color:var(--accent-teal); font-weight:700; cursor:pointer; font-size:11px; display:flex; align-items:center; gap:4px;">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>
                Imprimir / Guardar PDF
              </button>
            </div>
          </div>
          <pre class="clinical-report-preview" id="report-text">${escapeHtml(reportText)}</pre>
        </div>

        <!-- Navegación entre pantallas: nunca deja al usuario atrapado -->
        <div style="margin-top:20px;">
          <button id="btn-summary-back" class="btn-secondary" style="width:100%;">← Volver a Evaluaciones</button>
        </div>

        <!-- Acciones de Cierre de Visita -->
        <div style="display:grid; grid-template-columns: 1fr 1fr; gap:10px; margin-top:10px;">
          <button id="btn-save-to-history" class="btn-primary"${visitSaveInFlight ? " disabled" : ""}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>
            Añadir a Histórico
          </button>
          <button id="btn-goto-evolution" class="btn-secondary" style="display:flex; align-items:center; justify-content:center; gap:6px;">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/></svg>
            Ver Gráfica Temporal
          </button>
        </div>
      </div>
    `;

    // Event Listeners
    const fileInput = container.querySelector("#input-clinical-photo");
    container.querySelector("#btn-trigger-upload").addEventListener("click", () => {
      fileInput.click();
    });

    fileInput.addEventListener("change", async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;

      try {
        const processed = await sanitizeAndProcessImage(file);
        // Si durante el procesado cambió el paciente activo, la foto se descarta:
        // nunca se adjunta ni se pinta en la ficha de otro paciente.
        if (!isPatientActive()) {
          alert("Fotografía descartada: el paciente activo cambió mientras se procesaba.");
          return;
        }
        const region = prompt("Indique la región anatómica (ej. Cabeza, Codo derecho, Uñas, Tronco):", "Lesión cutánea") || "Lesión";
        const notes = prompt("Notas clínicas de la fotografía (opcional):", "") || "";

        state.pendingPhotos.push({
          photoId: `photo-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          patientId: patient.id,
          regionName: region,
          region: "general",
          notes,
          dataBase64: processed.dataBase64,
          mimeType: processed.mimeType,
          byteSize: processed.byteSize,
          width: processed.width,
          height: processed.height,
          sanitized: true
        });

        refreshView();
      } catch (err) {
        alert("Error al procesar la fotografía: " + err.message);
      }
    });

    container.querySelectorAll(".btn-remove-photo").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        // Mientras se guarda, las fotos ya cifradas salen de las pendientes: no se
        // retira nada por un índice de la galería que podría estar desfasado.
        if (visitSaveInFlight) return;
        const idx = parseInt(e.currentTarget.dataset.idx);
        state.pendingPhotos.splice(idx, 1);
        renderView();
      });
    });

    container.querySelector("#btn-copy-report").addEventListener("click", () => {
      navigator.clipboard.writeText(getClinicalReportText()).then(() => {
        alert("Informe clínico copiado al portapapeles.");
      }).catch(() => {
        alert("Texto seleccionado listo para copiar.");
      });
    });

    container.querySelector("#btn-print-report").addEventListener("click", () => {
      window.print();
    });

    container.querySelector("#btn-save-to-history").addEventListener("click", async () => {
      // Un único guardado a la vez (aunque la ficha se repinte mientras se cifra) y
      // nunca desde la ficha de un paciente que ya no es el activo.
      if (visitSaveInFlight || !isPatientActive()) return;
      visitSaveInFlight = true;
      const saveBtn = container.querySelector("#btn-save-to-history");
      saveBtn.disabled = true;
      // Instantánea inmutable, tomada antes del primer await, de las fotos a cifrar.
      const photosToSave = Array.isArray(state.pendingPhotos) ? [...state.pendingPhotos] : [];
      let completed = false;

      try {
        const isoDate = toIsoDate(visitDate);

        if (!savedVisit) {
          const napsiMode = state.napsiMode || "target";
          const targetNail = normalizeTargetNail(state.targetNail);
          const tenNailsData = normalizeTenNailsData(state.tenNailsData);
          // El desglose por cuadrantes solo se guarda si respalda el NAPSI de la
          // modalidad activa: un NAPSI heredado (> 0 sin cuadrantes marcados) se
          // guarda sin desglose (null) para no contradecir el entero registrado.
          const quadrantsTotal =
            napsiMode === "ten"
              ? tenNailsData.reduce((sum, nail) => sum + nail.matrix + nail.bed, 0)
              : [...targetNail.matrixQ, ...targetNail.bedQ].filter(Boolean).length;
          const napsiHasBreakdown = quadrantsTotal === napsi;

          savedVisit = await saveVisitRecord({
            visitId: `visit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            patientId: patient.id,
            date: visitDate,
            isoDate,
            week: `Control ${state.history.length + 1}`,
            pasi,
            bsa,
            bsaUnits: state.bsaUnits,
            napsi,
            bsaMode: state.bsaMode || "palm",
            // Mismo método BSA con el nombre que lee compareVisits (clinical-engine).
            bsaMethod: state.bsaMode || "palm",
            napsiMode,
            // Sin desglose regional introducido se guarda null (no ceros inventados
            // que contradirían el PASI global al recargar la visita).
            pasiData: state.pasiDataIsDefault ? null : normalizePasiData(state.pasiData),
            targetNail: napsiHasBreakdown ? targetNail : null,
            tenNailsData: napsiHasBreakdown ? tenNailsData : null
          });
          // Al histórico en memoria solo si este paciente sigue activo, sin duplicar.
          if (isPatientActive() && !state.history.some((v) => v === savedVisit || v?.visitId === savedVisit.visitId)) {
            state.history.push(savedVisit);
          }
        }

        for (const photo of photosToSave) {
          // Cambió el paciente activo: ni se mezclan pacientes ni se toca su estado.
          if (!isPatientActive()) return;
          await saveClinicalPhoto({
            ...photo,
            visitId: savedVisit.visitId,
            patientId: patient.id,
            date: isoDate,
            sanitized: true
          });
          // Foto ya cifrada: deja de estar pendiente, así un fallo en una posterior
          // no la vuelve a guardar al reintentar.
          if (isPatientActive()) {
            state.pendingPhotos = state.pendingPhotos.filter(
              (p) => p !== photo && (!photo.photoId || p.photoId !== photo.photoId)
            );
          }
        }

        if (isPatientActive()) {
          savedVisit = null;
          completed = true;
          alert("Visita y fotografías cifradas (AES-GCM 256) consolidadas en el registro local.");
          if (nav && nav.navigateTo) nav.navigateTo("longitudinal");
        }
      } catch (err) {
        if (isPatientActive() && !completed) {
          const reason = err?.message || err;
          alert(
            savedVisit
              ? `La visita quedó registrada, pero no se pudieron cifrar todas sus fotografías (${reason}).\nPulse de nuevo "Añadir a Histórico" para reintentar solo las fotografías pendientes, sin duplicar la visita.`
              : `No se pudo guardar la visita en el registro local cifrado (${reason}).\nPulse de nuevo "Añadir a Histórico" para reintentarlo.`
          );
        }
      } finally {
        visitSaveInFlight = false;
        // Sin completar y con la ficha aún en pantalla: se repinta desde el estado
        // vigente (botón rehabilitado; galería solo con las fotos aún pendientes,
        // sin índices desfasados tras un guardado parcial).
        if (!completed && isPatientActive() && container.querySelector("#btn-save-to-history")) refreshView();
      }
    });

    container.querySelector("#btn-goto-evolution").addEventListener("click", () => {
      if (nav && nav.navigateTo) nav.navigateTo("longitudinal");
    });

    container.querySelector("#btn-view-back").addEventListener("click", () => {
      if (nav && nav.goBack) nav.goBack();
    });

    container.querySelector("#btn-summary-back").addEventListener("click", () => {
      if (nav && nav.goBack) nav.goBack();
    });
  }

  renderView();
}
