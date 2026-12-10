// Prototipo 2: Calculador BSA Táctil (Body Surface Area)

// Máximo fisiológico de unidades por método: 200 palmas (0.5%) o 100 manos (1.0%) = 100.0% BSA.
function getMaxUnits(mode) {
  return mode === "palm" ? 200 : 100;
}

export function renderBSA(container, state, onUpdate, nav) {
  const notifyUpdate = typeof onUpdate === "function" ? onUpdate : () => {};
  const goBack = () => {
    if (nav && typeof nav.goBack === "function") nav.goBack();
  };
  const goTo = (viewId) => {
    if (nav && typeof nav.navigateTo === "function") nav.navigateTo(viewId);
  };

  let mode = state.bsaMode === "hand" ? "hand" : "palm"; // "palm" (0.5%) o "hand" (1.0%)
  let count =
    typeof state.bsaUnits === "number" && Number.isFinite(state.bsaUnits)
      ? Math.min(getMaxUnits(mode), Math.max(0, Math.round(state.bsaUnits)))
      : 0;

  function calculateBSA() {
    const factor = mode === "palm" ? 0.5 : 1.0;
    const bsa = Math.min(100.0, +(count * factor).toFixed(1));
    return bsa;
  }

  /** Vuelca el cálculo actual (bsa, bsaMode, bsaUnits) al estado global en CADA
   * interacción, para que el BSA se conserve aunque el usuario cambie de pestaña
   * desde la barra inferior sin pulsar "Confirmar". */
  function syncStateAndNotify() {
    state.bsa = calculateBSA();
    state.bsaMode = mode;
    state.bsaUnits = count;
    notifyUpdate(state);
  }

  function getSeverity(bsa) {
    if (bsa === 0) return { label: "Sin Lesiones", class: "mild" };
    if (bsa <= 10.0) return { label: "Leve (≤ 10%)", class: "mild" };
    return { label: "Moderada a Grave (> 10%)", class: "severe" };
  }

  function render() {
    const bsaVal = calculateBSA();
    const severity = getSeverity(bsaVal);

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
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm0 18a8 8 0 1 1 8-8 8 8 0 0 1-8 8z"/></svg>
            Superficie Corporal Afectada (BSA)
          </span>
          <span class="brand-badge">Regla de la Palma (Thomas 2007)</span>
        </div>

        <div class="hero-score-box">
          <div>
            <div style="font-size:11px; text-transform:uppercase; color:var(--text-muted); font-weight:700;">BSA Calculado</div>
            <div class="hero-score-val" id="bsa-display">${bsaVal.toFixed(1)}%</div>
          </div>
          <div class="hero-score-meta">
            <span class="severity-pill ${severity.class}" id="bsa-severity">${severity.label}</span>
            <div style="font-size:11px; color:var(--text-dim); margin-top:4px;">
              ${count} ${mode === "palm" ? "Palmas" : "Manos completas"}
            </div>
          </div>
        </div>

        <!-- Selector Clínico de Método: Palma vs Mano Completa -->
        <div class="control-group">
          <div class="control-label">
            <span>Método de Estimación de Regla de la Mano</span>
            <span style="color:var(--accent-cyan-dark); font-weight:700;">${mode === "palm" ? "Palma = 0.5% BSA" : "Mano Completa = 1.0% BSA"}</span>
          </div>
          <div class="button-radio-row">
            <button id="btn-mode-palm" class="tactile-btn ${mode === "palm" ? "selected" : ""}" style="font-size:13px;">
              ✋ Palma sin dedos (0.5%)
            </button>
            <button id="btn-mode-hand" class="tactile-btn ${mode === "hand" ? "selected" : ""}" style="font-size:13px;">
              🖐️ Mano con dedos (1.0%)
            </button>
          </div>
          <div style="font-size:11px; color:var(--text-dim); margin-top:6px; line-height:1.4;">
            *Nota clínica: La palma cerrada del paciente sin dedos equivale aprox. al 0.5% de su superficie corporal total (Thomas et al. 2007).
          </div>
        </div>

        <!-- Controles Táctiles Amplios (+ / -) para uso con una sola mano -->
        <div class="control-group" style="margin-top:20px;">
          <div class="control-label">
            <span>Unidades Contabilizadas</span>
            <button id="btn-reset-bsa" style="background:none; border:none; color:var(--accent-rose); font-size:11px; cursor:pointer; font-weight:600;">Reiniciar a 0</button>
          </div>
          <div style="display:grid; grid-template-columns: 80px 1fr 80px; gap:12px; align-items:center;">
            <button id="btn-bsa-minus" class="tactile-btn" style="height:60px; font-size:24px;" aria-label="Disminuir unidades">-1</button>
            <div style="text-align:center; background:var(--bg-surface-elevated); padding:10px; border-radius:var(--radius-md); border:1px solid var(--border-subtle);">
              <span id="bsa-count-text" style="font-family:var(--font-mono); font-size:32px; font-weight:800; color:var(--text-main);">${count}</span>
              <div style="font-size:11px; color:var(--text-dim);">${mode === "palm" ? "palmas contadas" : "manos contadas"}</div>
            </div>
            <button id="btn-bsa-plus" class="tactile-btn selected" style="height:60px; font-size:24px;" aria-label="Aumentar unidades">+1</button>
          </div>
        </div>

        <!-- Atajos táctiles rápidos para consulta ágil -->
        <div style="margin-top:16px;">
          <div class="control-label"><span>Atajos Frecuentes</span></div>
          <div style="display:grid; grid-template-columns: repeat(4, 1fr); gap:6px;">
            <button class="tactile-btn bsa-quick-btn" data-val="1" style="height:42px; font-size:12px;">+1</button>
            <button class="tactile-btn bsa-quick-btn" data-val="5" style="height:42px; font-size:12px;">+5</button>
            <button class="tactile-btn bsa-quick-btn" data-val="10" style="height:42px; font-size:12px;">+10</button>
            <button class="tactile-btn bsa-quick-btn" data-val="20" style="height:42px; font-size:12px;">+20</button>
          </div>
        </div>

        <!-- Guardar valoración -->
        <div style="margin-top:24px;">
          <button id="btn-save-bsa" class="btn-primary">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M20 6L9 17l-5-5"/></svg>
            Confirmar y Aplicar a la Visita
          </button>
        </div>

        <!-- Navegación entre pantallas: nunca deja al usuario atrapado -->
        <div class="action-nav-row">
          <button id="btn-bsa-back" class="btn-secondary">← Volver</button>
          <button id="btn-bsa-continue" class="btn-secondary" style="color:var(--accent-cyan-dark); border-color:var(--accent-cyan);">Continuar a PASI →</button>
        </div>
      </div>
    `;

    // Event Listeners: cada interacción sincroniza el estado global al instante.
    container.querySelector("#btn-mode-palm").addEventListener("click", () => {
      mode = "palm";
      syncStateAndNotify();
      render();
    });

    container.querySelector("#btn-mode-hand").addEventListener("click", () => {
      mode = "hand";
      // Máximo fisiológico: 100 manos completas = 100.0% BSA.
      count = Math.min(100, count);
      syncStateAndNotify();
      render();
    });

    container.querySelector("#btn-bsa-minus").addEventListener("click", () => {
      if (count > 0) count--;
      syncStateAndNotify();
      render();
    });

    container.querySelector("#btn-bsa-plus").addEventListener("click", () => {
      if (count < getMaxUnits(mode)) count++;
      syncStateAndNotify();
      render();
    });

    container.querySelector("#btn-reset-bsa").addEventListener("click", () => {
      count = 0;
      syncStateAndNotify();
      render();
    });

    container.querySelectorAll(".bsa-quick-btn").forEach(btn => {
      btn.addEventListener("click", (e) => {
        const val = parseInt(e.currentTarget.dataset.val, 10) || 0;
        count = Math.min(getMaxUnits(mode), count + val);
        syncStateAndNotify();
        render();
      });
    });

    container.querySelector("#btn-save-bsa").addEventListener("click", () => {
      syncStateAndNotify();
      alert(`BSA registrado con éxito: ${state.bsa}% (${mode === "palm" ? "Palma 0.5%" : "Mano 1.0%"})`);
    });

    container.querySelector("#btn-view-back").addEventListener("click", () => {
      syncStateAndNotify();
      goBack();
    });

    container.querySelector("#btn-bsa-back").addEventListener("click", () => {
      syncStateAndNotify();
      goBack();
    });

    container.querySelector("#btn-bsa-continue").addEventListener("click", () => {
      syncStateAndNotify();
      goTo("pasi");
    });
  }

  render();
}
