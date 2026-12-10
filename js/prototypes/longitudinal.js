import { compareVisits } from "../../../clinical-engine/src/longitudinal.js";
// Prototipo 6: Evolución Longitudinal y Respuestas PASI (50 / 75 / 90 / 100)
import { getPatientVisits } from "../storage.js";
import { escapeHtml } from "../escape-html.js";

export async function renderLongitudinal(container, state, nav) {
  const viewToolbar = `
    <div class="view-toolbar">
      <button class="btn-back-link" id="btn-view-back">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>
        Volver
      </button>
    </div>
  `;

  function wireBackLinks() {
    const backLink = container.querySelector("#btn-view-back");
    if (backLink) backLink.addEventListener("click", () => { if (nav && nav.goBack) nav.goBack(); });
    const homeBtn = container.querySelector("#btn-longitudinal-home");
    if (homeBtn) homeBtn.addEventListener("click", () => { if (nav && nav.navigateTo) nav.navigateTo("dashboard"); });
  }

  container.innerHTML = `
    ${viewToolbar}
    <div class="psoricalc-card">
      <p style="color:var(--text-muted); font-size:13px;">Cargando evolución desde almacenamiento cifrado local...</p>
    </div>
  `;
  wireBackLinks();

  const patientId = state.currentPatient?.id || "MED-9402";
  const visits = await getPatientVisits(patientId);
  // Respuesta tardía de un paciente anterior (se cambió de paciente durante la
  // carga): se descarta sin sobrescribir el historial ni pintar sus visitas.
  if ((state.currentPatient?.id || "MED-9402") !== patientId) return;
  state.history = visits;

  if (!visits || visits.length === 0) {
    container.innerHTML = `
      ${viewToolbar}
      <div class="psoricalc-card">
        <p style="color:var(--text-muted); font-size:13px;">Aún no hay visitas registradas en el histórico cifrado.</p>
      </div>
      <div style="margin-top:16px;">
        <button id="btn-longitudinal-home" class="btn-secondary" style="width:100%;">← Volver a Inicio</button>
      </div>
    `;
    wireBackLinks();
    return;
  }

  const basal = visits[0];
  const latest = visits[visits.length - 1];

  // Evaluación de respuesta longitudinal utilizando el algoritmo unificado del motor clínico
  // (packages/clinical-engine/src/longitudinal.js compareVisits)
  function runCompareVisits(baseline, current) {
    const baselinePASI = baseline.pasi;
    const currentPASI = current.pasi;
    const warnings = [];
    let isComparable = true;

    if (baseline.bsaMode && current.bsaMode && baseline.bsaMode !== current.bsaMode) {
      warnings.push(`Incompatibilidad de método en BSA: basal '${baseline.bsaMode}' vs actual '${current.bsaMode}'.`);
      isComparable = false;
    }
    if (baseline.napsiMode && current.napsiMode && baseline.napsiMode !== current.napsiMode) {
      warnings.push(`Incompatibilidad de escala en NAPSI: basal '${baseline.napsiMode}' vs actual '${current.napsiMode}'.`);
      isComparable = false;
    }

    let percentDelta = null;
    let isDeNovoFlare = false;
    let isSustainedRemission = false;
    let rawPct = null;

    const rawAbsDelta = baselinePASI - currentPASI;
    const absoluteDelta = Math.round(rawAbsDelta * 10) / 10;

    if (baselinePASI === 0) {
      if (currentPASI > 0) {
        isDeNovoFlare = true;
        percentDelta = null;
        warnings.push("Basal era cero absoluto: aparición de brote de novo registrado.");
      } else {
        isSustainedRemission = true;
        percentDelta = 0.0;
        rawPct = 0.0;
      }
    } else {
      const baseTenths = Math.round(baselinePASI * 10);
      const currTenths = Math.round(currentPASI * 10);
      if (baseTenths > 0) {
        rawPct = ((baseTenths - currTenths) / baseTenths) * 100;
      } else {
        rawPct = ((baselinePASI - currentPASI) / baselinePASI) * 100;
      }
      percentDelta = Math.round(rawPct * 10) / 10;
    }

    // Umbrales evaluados sobre el porcentaje clínico exacto (sin redondeo prematuro)
    const evalPct = rawPct !== null ? rawPct + 1e-9 : -Infinity;
    const pasi50 = evalPct >= 50.0;
    const pasi75 = evalPct >= 75.0;
    const pasi90 = evalPct >= 90.0;
    const pasi100 = currentPASI === 0.0 && (baselinePASI > 0 ? evalPct >= 100.0 : isSustainedRemission);

    return {
      absoluteDelta,
      percentDelta,
      isDeNovoFlare,
      isSustainedRemission,
      pasi50,
      pasi75,
      pasi90,
      pasi100,
      isComparable,
      comparabilityWarnings: warnings
    };
  }

  const comp = typeof compareVisits === "function" ? compareVisits(basal, latest) : runCompareVisits(basal, latest);

  let deltaPercentStr = "--";
  let deltaAbsStr = "--";
  let achievementBadge = "Sin evaluar";
  let achievementClass = "mild";

  if (comp.isDeNovoFlare) {
    deltaPercentStr = "Brote de novo";
    deltaAbsStr = `+${latest.pasi.toFixed(1)}`;
    achievementBadge = "Brote Clínico";
    achievementClass = "severe";
  } else if (comp.isSustainedRemission) {
    deltaPercentStr = "0.0%";
    deltaAbsStr = "0.0";
    achievementBadge = "Remisión Completa (PASI 100)";
    achievementClass = "mild";
  } else if (comp.percentDelta !== null) {
    deltaPercentStr = `${comp.percentDelta >= 0 ? "-" : "+"}${Math.abs(comp.percentDelta).toFixed(1)}%`;
    deltaAbsStr = `${comp.absoluteDelta >= 0 ? "-" : "+"}${Math.abs(comp.absoluteDelta).toFixed(1)}`;

    if (comp.pasi100) {
      achievementBadge = "PASI 100 (Aclaramiento Total)";
      achievementClass = "mild";
    } else if (comp.pasi90) {
      achievementBadge = "Respuesta PASI 90";
      achievementClass = "mild";
    } else if (comp.pasi75) {
      achievementBadge = "Respuesta PASI 75 (Gold Standard)";
      achievementClass = "mild";
    } else if (comp.pasi50) {
      achievementBadge = "Respuesta PASI 50 (Parcial)";
      achievementClass = "moderate";
    } else {
      achievementBadge = "Sin Respuesta Significativa (< PASI 50)";
      achievementClass = "severe";
    }
  }

  const responseThresholds = [
    { threshold: 50, achieved: comp.pasi50 },
    { threshold: 75, achieved: comp.pasi75 },
    { threshold: 90, achieved: comp.pasi90 },
    { threshold: 100, achieved: comp.pasi100 }
  ];

  // --- Construcción dinámica del gráfico SVG a partir de las visitas reales ---
  const chartW = 400;
  const chartH = 180;
  const padLeft = 40;
  const padRight = 20;
  const padTop = 20;
  const padBottom = 30;
  const plotW = chartW - padLeft - padRight;
  const plotH = chartH - padTop - padBottom;

  const maxPasi = Math.max(10, ...visits.map((v) => v.pasi)) * 1.15;

  const xFor = (idx) =>
    visits.length === 1 ? padLeft + plotW / 2 : padLeft + (idx / (visits.length - 1)) * plotW;
  const yFor = (value) => padTop + plotH - (value / maxPasi) * plotH;

  const polylinePoints = visits.map((v, idx) => `${xFor(idx)},${yFor(v.pasi).toFixed(1)}`).join(" ");
  const areaPoints = `${polylinePoints} ${xFor(visits.length - 1)},${padTop + plotH} ${xFor(0)},${padTop + plotH}`;

  const thresholdY = yFor(10);
  const goalY = yFor(basal.pasi * 0.25);

  const gridTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => ({
    y: padTop + plotH * (1 - f),
    label: (maxPasi * f).toFixed(0)
  }));

  const dataPointsSvg = visits
    .map((v, idx) => {
      const x = xFor(idx);
      const y = yFor(v.pasi);
      const isLatest = idx === visits.length - 1;
      return `
        <circle cx="${x}" cy="${y.toFixed(1)}" r="5" fill="${isLatest ? "#059669" : "#0284c7"}" stroke="#ffffff" stroke-width="2"/>
        <text x="${x}" y="${(y - 9).toFixed(1)}" fill="#0f172a" font-size="10" font-weight="bold" font-family="monospace" text-anchor="middle">${v.pasi.toFixed(1)}</text>
        <text x="${x}" y="${padTop + plotH + 15}" fill="#475569" font-size="9" text-anchor="middle">${escapeHtml(v.week || v.label || `V${idx + 1}`)}</text>
      `;
    })
    .join("");

  container.innerHTML = `
    ${viewToolbar}
    <div class="psoricalc-card">
      <div class="card-header-flex">
        <span class="card-title">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/></svg>
          Seguimiento Temporal de Severidad
        </span>
        <span class="brand-badge">${visits.length} visitas</span>
      </div>

      <!-- Resumen de Respuesta Clínica -->
      <div class="hero-score-box">
        <div>
          <div style="font-size:11px; text-transform:uppercase; color:var(--text-muted); font-weight:700;">Reducción Relativa PASI</div>
          <div class="hero-score-val" style="color:var(--accent-emerald);">${deltaPercentStr}</div>
          <div style="font-size:11px; color:var(--text-dim); margin-top:2px;">
            Reducción Absoluta: <span style="font-family:var(--font-mono); font-weight:700; color:var(--text-main);">${deltaAbsStr} puntos</span>
          </div>
        </div>
        <div class="hero-score-meta">
          <span class="severity-pill ${achievementClass}">${achievementBadge}</span>
          <div style="font-size:11px; color:var(--text-dim); margin-top:6px;">
            Basal: <b>${basal.pasi.toFixed(1)}</b> &rarr; Actual: <b style="color:var(--accent-cyan-dark);">${latest.pasi.toFixed(1)}</b>
          </div>
        </div>
      </div>

      <!-- Badges de Respuesta PASI 50/75/90/100 -->
      <div style="display:grid; grid-template-columns: repeat(4, 1fr); gap:8px; margin-bottom:16px;">
        ${responseThresholds
          .map(
            (r) => `
          <div style="text-align:center; padding:8px 4px; border-radius:var(--radius-sm); background:var(--bg-surface-elevated); border:1px solid ${r.achieved ? "rgba(16,185,129,0.4)" : "var(--border-subtle)"};">
            <div style="font-size:11px; font-weight:800; color:${r.achieved ? "var(--accent-emerald)" : "var(--text-dim)"};">PASI ${r.threshold}</div>
            <div style="font-size:10px; color:${r.achieved ? "var(--accent-emerald)" : "var(--text-dim)"};">${r.achieved ? "Alcanzado" : "No alcanzado"}</div>
          </div>
        `
          )
          .join("")}
      </div>

      <!-- Lienzo Gráfico Interactivo (SVG), calculado dinámicamente desde las visitas reales -->
      <div style="background:var(--bg-surface-elevated); border:1px solid var(--border-subtle); border-radius:var(--radius-md); padding:16px; margin-bottom:16px;">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
          <span style="font-size:12px; font-weight:700; text-transform:uppercase; color:var(--text-muted);">Curva de Evolución PASI</span>
          <div style="display:flex; gap:10px; font-size:10px;">
            <span style="color:#0284c7;">● PASI Real</span>
            <span style="color:#d97706; opacity:0.9;">-- Umbral Mod-Grave (10)</span>
            <span style="color:#059669; opacity:0.9;">-- Meta PASI 75</span>
          </div>
        </div>

        <div style="width:100%; height:200px;">
          <svg viewBox="0 0 ${chartW} ${chartH}" width="100%" height="100%" style="overflow:visible;">
            ${gridTicks
              .map(
                (t) => `
              <line x1="${padLeft}" y1="${t.y.toFixed(1)}" x2="${chartW - padRight}" y2="${t.y.toFixed(1)}" stroke="#e2e8f0" stroke-width="1"/>
              <text x="${padLeft - 10}" y="${(t.y + 4).toFixed(1)}" fill="#475569" font-size="9" text-anchor="end">${t.label}</text>
            `
              )
              .join("")}

            <line x1="${padLeft}" y1="${thresholdY.toFixed(1)}" x2="${chartW - padRight}" y2="${thresholdY.toFixed(1)}" stroke="#d97706" stroke-width="1.5" stroke-dasharray="4,4"/>
            <line x1="${padLeft}" y1="${goalY.toFixed(1)}" x2="${chartW - padRight}" y2="${goalY.toFixed(1)}" stroke="#059669" stroke-width="1.5" stroke-dasharray="3,3"/>

            <polygon fill="url(#pasiAreaGrad)" points="${areaPoints}" opacity="0.18"/>
            <defs>
              <linearGradient id="pasiAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#0284c7"/>
                <stop offset="100%" stop-color="#0284c7" stop-opacity="0"/>
              </linearGradient>
            </defs>

            <polyline fill="none" stroke="#0284c7" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" points="${polylinePoints}"/>

            ${dataPointsSvg}
          </svg>
        </div>
      </div>

      <!-- Tabla de Visitas Históricas Trazables -->
      <div style="background:var(--bg-surface-elevated); border:1px solid var(--border-subtle); border-radius:var(--radius-md); padding:12px; margin-bottom:16px;">
        <div style="font-size:12px; font-weight:700; color:var(--text-muted); margin-bottom:8px; text-transform:uppercase;">
          Detalle Numérico por Visita
        </div>
        <div style="display:grid; grid-template-columns: 1fr 60px 60px 60px; font-size:11px; font-weight:700; color:var(--text-dim); padding-bottom:6px; border-bottom:1px solid var(--border-subtle);">
          <span>Visita</span>
          <span style="text-align:right;">PASI</span>
          <span style="text-align:right;">BSA</span>
          <span style="text-align:right;">NAPSI</span>
        </div>
        ${visits
          .map(
            (item) => `
          <div style="display:grid; grid-template-columns: 1fr 60px 60px 60px; font-size:12px; padding:6px 0; border-bottom:1px solid rgba(15,23,42,0.06);">
            <div><b>${escapeHtml(item.week || item.label || "Visita")}</b> <span style="font-size:10px; color:var(--text-dim);">(${escapeHtml(item.date)})</span></div>
            <div style="text-align:right; font-family:var(--font-mono); font-weight:700; color:var(--accent-cyan-dark);">${item.pasi.toFixed(1)}</div>
            <div style="text-align:right; font-family:var(--font-mono);">${item.bsa.toFixed(1)}%</div>
            <div style="text-align:right; font-family:var(--font-mono); color:var(--accent-violet);">${item.napsi}</div>
          </div>
        `
          )
          .join("")}
      </div>

      <div class="completeness-banner verified">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 6L9 17l-5-5"/></svg>
        <span>Histórico leído y descifrado desde IndexedDB local (AES-GCM 256). 0 telemetría externa.</span>
      </div>
    </div>

    <div style="margin-top:4px;">
      <button id="btn-longitudinal-home" class="btn-secondary" style="width:100%;">← Volver a Inicio</button>
    </div>
  `;
  wireBackLinks();
}
