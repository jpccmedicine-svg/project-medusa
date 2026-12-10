// Prototipo 3: Calculador PASI Visual (Psoriasis Area and Severity Index)
import { classifyAEDV } from "../../../clinical-engine/src/pasi.js";

const PASI_REGION_KEYS = ["head", "upper", "trunk", "lower"];

/** Detalle regional PASI vacío (todas las regiones a 0). Devuelve una copia nueva en cada llamada. */
export function createDefaultPasiData() {
  return {
    head: { e: 0, i: 0, d: 0, a: 0 },
    upper: { e: 0, i: 0, d: 0, a: 0 },
    trunk: { e: 0, i: 0, d: 0, a: 0 },
    lower: { e: 0, i: 0, d: 0, a: 0 }
  };
}

/** Grado entero acotado a [0, max]; cualquier valor no numérico o no finito cuenta como 0. */
function clampPasiGrade(value, max) {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.min(max, Math.max(0, Math.round(value)));
}

/**
 * Devuelve SIEMPRE un detalle regional PASI completo y válido (nunca null):
 * E, I y D acotados a 0-4 y A a 0-6 en las 4 regiones. Las regiones o
 * parámetros ausentes, nulos o corruptos se normalizan a 0, nunca a valores
 * precargados.
 */
export function normalizePasiData(data) {
  const normalized = createDefaultPasiData();
  if (!data || typeof data !== "object") return normalized;
  for (const key of PASI_REGION_KEYS) {
    const region = data[key];
    if (!region || typeof region !== "object") continue;
    normalized[key] = {
      e: clampPasiGrade(region.e, 4),
      i: clampPasiGrade(region.i, 4),
      d: clampPasiGrade(region.d, 4),
      a: clampPasiGrade(region.a, 6)
    };
  }
  return normalized;
}

export function renderPASI(container, state, onUpdate, nav) {
  const notifyUpdate = typeof onUpdate === "function" ? onUpdate : () => {};
  const goBack = () => {
    if (nav && typeof nav.goBack === "function") nav.goBack();
  };
  const goTo = (viewId) => {
    if (nav && typeof nav.navigateTo === "function") nav.navigateTo(viewId);
  };

  const regions = [
    { id: "head", name: "Cabeza y Cuello", weight: 0.1, short: "Cab" },
    { id: "upper", name: "Extremidades Superiores", weight: 0.2, short: "Braz" },
    { id: "trunk", name: "Tronco", weight: 0.3, short: "Tron" },
    { id: "lower", name: "Extremidades Inferiores", weight: 0.4, short: "Pier" }
  ];

  let currentRegionIndex = 0;

  // Validar y normalizar SIEMPRE el detalle regional al entrar: null, undefined
  // o incompleto se normaliza a ceros (nunca a valores inventados).
  const hadRegionalData = Boolean(state.pasiData) && typeof state.pasiData === "object";
  state.pasiData = normalizePasiData(state.pasiData);
  if (typeof state.pasiDataIsDefault !== "boolean") {
    state.pasiDataIsDefault = !hadRegionalData;
  }

  function calculatePASI() {
    let total = 0;
    const details = {};
    for (const r of regions) {
      const data = state.pasiData[r.id];
      const intensity = (data.e || 0) + (data.i || 0) + (data.d || 0);
      const area = data.a !== undefined ? data.a : 0;
      const subscore = r.weight * intensity * area;
      details[r.id] = { intensity, area, subscore };
      total += subscore;
    }
    return {
      total: +total.toFixed(1),
      details
    };
  }

  function getSeverity(pasi) {
    if (pasi === 0) return { label: "Aclaramiento (0)", class: "mild" };
    if (classifyAEDV(pasi) === "moderate_to_severe") {
      return { label: "Psoriasis Moderada a Grave (> 10)", class: "severe" };
    }
    return { label: "Psoriasis Leve (≤ 10)", class: "mild" };
  }

  const bandDescriptions = [
    { grade: 0, range: "0%" },
    { grade: 1, range: "<10%" },
    { grade: 2, range: "10-29%" },
    { grade: 3, range: "30-49%" },
    { grade: 4, range: "50-69%" },
    { grade: 5, range: "70-89%" },
    { grade: 6, range: "90-100%" }
  ];

  /**
   * Aplica un grado E/I/D/A a la región activa y sincroniza el PASI global al
   * instante (state.pasi + onUpdate), para que el valor se conserve aunque se
   * cambie de pestaña sin pulsar "Finalizar".
   */
  function setRegionParam(param, value) {
    state.pasiData[regions[currentRegionIndex].id][param] = value;
    state.pasiDataIsDefault = false;
    state.pasi = calculatePASI().total;
    notifyUpdate(state);
    render();
  }

  function render() {
    const activeRegion = regions[currentRegionIndex];
    const regionState = state.pasiData[activeRegion.id];
    const calc = calculatePASI();
    const severity = getSeverity(calc.total);
    const hasInheritedPasi =
      state.pasiDataIsDefault && typeof state.pasi === "number" && Number.isFinite(state.pasi) && state.pasi > 0;

    container.innerHTML = `
      <div class="view-toolbar">
        <button class="btn-back-link" id="btn-view-back">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>
          Volver
        </button>
      </div>
      <div class="psoricalc-card">
        <div class="card-header-flex">
          <span class="card-title">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>
            Evaluador PASI Visual (Fredriksson & Pettersson)
          </span>
          <span class="brand-badge">Estándar Gold</span>
        </div>

        <div class="hero-score-box">
          <div>
            <div style="font-size:11px; text-transform:uppercase; color:var(--text-muted); font-weight:700;">PASI Global</div>
            <div class="hero-score-val" id="pasi-global-val">${calc.total.toFixed(1)}</div>
          </div>
          <div class="hero-score-meta">
            <span class="severity-pill ${severity.class}">${severity.label}</span>
            <div style="font-size:11px; color:var(--text-dim); margin-top:4px;">
              Subscore ${activeRegion.short}: <span style="color:var(--accent-cyan-dark); font-family:var(--font-mono); font-weight:700;">${calc.details[activeRegion.id].subscore.toFixed(1)}</span>
            </div>
          </div>
        </div>

        ${hasInheritedPasi ? `
          <div class="completeness-banner warning" role="note">
            <span>PASI vigente <b>${state.pasi.toFixed(1)}</b> heredado de la última visita, sin desglose regional. Al puntuar cualquier región, el PASI se recalculará a partir del desglose de esta pantalla.</span>
          </div>
        ` : ""}

        <!-- Pestañas Táctiles Rápidas de Regiones Anatómicas -->
        <div style="display:flex; gap:6px; margin-bottom:14px;">
          ${regions.map((r, idx) => `
            <button class="tactile-btn ${idx === currentRegionIndex ? "selected" : ""}" data-reg-idx="${idx}" title="${r.name} · ${r.weight * 100}%" style="height:44px; font-size:12px; padding:0 4px;">
              <div>${r.short}</div>
              <div style="font-size:9px; opacity:0.8;">(${calc.details[r.id].subscore.toFixed(1)})</div>
            </button>
          `).join("")}
        </div>

        <!-- Región Activa y Factor -->
        <div style="background:var(--bg-surface-elevated); padding:10px 14px; border-radius:var(--radius-md); border:1px solid var(--border-subtle); margin-bottom:14px; display:flex; justify-content:space-between; align-items:center;">
          <span style="font-weight:700; color:var(--text-main); font-size:14px;">${activeRegion.name}</span>
          <span style="font-size:12px; font-family:var(--font-mono); color:var(--accent-cyan-dark); background:rgba(2,132,199,0.1); padding:2px 8px; border-radius:var(--radius-full);">
            Ponderación: ${(activeRegion.weight * 100)}% (×${activeRegion.weight})
          </span>
        </div>

        <!-- Parámetro: Eritema (E) -->
        <div class="control-group">
          <div class="control-label">
            <span>Eritema (E) — Enrojecimiento</span>
            <span style="color:var(--accent-cyan-dark); font-family:var(--font-mono); font-weight:700;">${regionState.e}</span>
          </div>
          <div class="button-radio-row">
            ${[0, 1, 2, 3, 4].map(val => `
              <button class="tactile-btn btn-e ${regionState.e === val ? "selected" : ""}" data-val="${val}">
                ${val}
              </button>
            `).join("")}
          </div>
        </div>

        <!-- Parámetro: Induración (I) -->
        <div class="control-group">
          <div class="control-label">
            <span>Induración / Infiltración (I) — Grosor</span>
            <span style="color:var(--accent-cyan-dark); font-family:var(--font-mono); font-weight:700;">${regionState.i}</span>
          </div>
          <div class="button-radio-row">
            ${[0, 1, 2, 3, 4].map(val => `
              <button class="tactile-btn btn-i ${regionState.i === val ? "selected" : ""}" data-val="${val}">
                ${val}
              </button>
            `).join("")}
          </div>
        </div>

        <!-- Parámetro: Descamación (D) -->
        <div class="control-group">
          <div class="control-label">
            <span>Descamación (D) — Escamas</span>
            <span style="color:var(--accent-cyan-dark); font-family:var(--font-mono); font-weight:700;">${regionState.d}</span>
          </div>
          <div class="button-radio-row">
            ${[0, 1, 2, 3, 4].map(val => `
              <button class="tactile-btn btn-d ${regionState.d === val ? "selected" : ""}" data-val="${val}">
                ${val}
              </button>
            `).join("")}
          </div>
        </div>

        <!-- Parámetro: Superficie / Extensión Regional (A) -->
        <div class="control-group" style="margin-top:16px;">
          <div class="control-label">
            <span>Área Afectada de ${activeRegion.short} (A: 0 a 6)</span>
            <span style="color:var(--accent-cyan-dark); font-family:var(--font-mono); font-weight:700;">
              Grado ${regionState.a} (${bandDescriptions[regionState.a].range})
            </span>
          </div>
          <div class="button-grid-bands">
            ${bandDescriptions.map(b => `
              <button class="tactile-btn band-btn btn-a ${regionState.a === b.grade ? "selected" : ""}" data-val="${b.grade}">
                <div style="font-weight:700;">${b.grade}</div>
                <div class="band-pct">${b.range}</div>
              </button>
            `).join("")}
          </div>
        </div>

        <!-- Navegación anatómica rápida (Thumb-Zone) -->
        <div style="display:grid; grid-template-columns: 1fr 1fr; gap:10px; margin-top:20px;">
          <button id="btn-prev-region" class="btn-secondary" ${currentRegionIndex === 0 ? "disabled style='opacity:0.4'" : ""}>
            &larr; Anterior
          </button>
          <button id="btn-next-region" class="btn-secondary" ${currentRegionIndex === regions.length - 1 ? "disabled style='opacity:0.4'" : ""}>
            Siguiente &rarr;
          </button>
        </div>

        <!-- Navegación entre pantallas: nunca deja al usuario atrapado -->
        <div class="action-nav-row" style="margin-top:16px;">
          <button id="btn-pasi-back" class="btn-secondary">← Volver</button>
          <button id="btn-finish-pasi" class="btn-primary">Finalizar y Ver Resumen →</button>
        </div>
      </div>
    `;

    // Event listeners de cambio de región
    container.querySelectorAll("[data-reg-idx]").forEach(btn => {
      btn.addEventListener("click", (e) => {
        currentRegionIndex = parseInt(e.currentTarget.dataset.regIdx, 10);
        render();
      });
    });

    container.querySelector("#btn-prev-region").addEventListener("click", () => {
      if (currentRegionIndex > 0) {
        currentRegionIndex--;
        render();
      }
    });

    container.querySelector("#btn-next-region").addEventListener("click", () => {
      if (currentRegionIndex < regions.length - 1) {
        currentRegionIndex++;
        render();
      }
    });

    // Controladores de parámetros E, I, D (0-4) y A (0-6)
    container.querySelectorAll(".btn-e").forEach(btn => {
      btn.addEventListener("click", (e) => {
        setRegionParam("e", clampPasiGrade(parseInt(e.currentTarget.dataset.val, 10), 4));
      });
    });

    container.querySelectorAll(".btn-i").forEach(btn => {
      btn.addEventListener("click", (e) => {
        setRegionParam("i", clampPasiGrade(parseInt(e.currentTarget.dataset.val, 10), 4));
      });
    });

    container.querySelectorAll(".btn-d").forEach(btn => {
      btn.addEventListener("click", (e) => {
        setRegionParam("d", clampPasiGrade(parseInt(e.currentTarget.dataset.val, 10), 4));
      });
    });

    container.querySelectorAll(".btn-a").forEach(btn => {
      btn.addEventListener("click", (e) => {
        setRegionParam("a", clampPasiGrade(parseInt(e.currentTarget.dataset.val, 10), 6));
      });
    });

    // Finalizar y aplicar. Sin desglose regional introducido, el PASI vigente
    // (p. ej. heredado de la última visita) no se sustituye por un 0.0 vacío.
    container.querySelector("#btn-finish-pasi").addEventListener("click", () => {
      if (!state.pasiDataIsDefault) {
        state.pasi = calc.total;
      }
      notifyUpdate(state);
      goTo("summary");
    });

    container.querySelector("#btn-view-back").addEventListener("click", goBack);
    container.querySelector("#btn-pasi-back").addEventListener("click", goBack);
  }

  render();
}
