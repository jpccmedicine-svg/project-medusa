// Prototipo 4: Calculador NAPSI Ungueal (Nail Psoriasis Severity Index)
// Rich & Scher 2003: cada uña se divide en 4 cuadrantes y en cada uno se puntúa
// la presencia (1) o ausencia (0) de cualquier signo de matriz (0-4) y de
// cualquier signo de lecho (0-4): 0-8 por uña; 10 uñas de las manos: 0-80.
import { escapeHtml } from "../escape-html.js";

// Índices del modelo: [Q1 Prox-Izq, Q2 Prox-Der, Q3 Dist-Izq, Q4 Dist-Der].
// Geometría en el viewBox 0 0 120 160 del dibujo (borde libre distal arriba,
// lúnula proximal abajo): `hit` es la zona táctil (una cuarta parte completa
// del dibujo) y `shape` el cuadrante visible de la lámina ungueal.
const NAIL_QUADRANTS = [
  { code: "Q1", position: "proximal izquierdo", hit: { x: 0, y: 78, w: 60, h: 82 }, shape: "M60 78 H14 V128 Q14 140 26 140 H60 Z", labelX: 37, labelY: 104 },
  { code: "Q2", position: "proximal derecho", hit: { x: 60, y: 78, w: 60, h: 82 }, shape: "M60 78 H106 V128 Q106 140 94 140 H60 Z", labelX: 83, labelY: 104 },
  { code: "Q3", position: "distal izquierdo", hit: { x: 0, y: 0, w: 60, h: 78 }, shape: "M60 16 H36 Q14 16 14 38 V78 H60 Z", labelX: 37, labelY: 59 },
  { code: "Q4", position: "distal derecho", hit: { x: 60, y: 0, w: 60, h: 78 }, shape: "M60 16 H84 Q106 16 106 38 V78 H60 Z", labelX: 83, labelY: 59 }
];

const NAIL_LAYERS = {
  matrix: {
    title: "Matriz ungueal",
    signs: "Pitting, leuconiquia, manchas rojas en la lúnula, desmoronamiento",
    activeFill: "#7c3aed",
    activeStroke: "#5b21b6"
  },
  bed: {
    title: "Lecho ungueal",
    signs: "Onicólisis, hemorragias en astilla, mancha de aceite, hiperqueratosis subungueal",
    activeFill: "#dc2626",
    activeStroke: "#991b1b"
  }
};

const QUADRANT_INACTIVE_FILL = "#f8fafc";
const QUADRANT_INACTIVE_STROKE = "#94a3b8";

const FINGER_NAMES = ["Pulgar", "Índice", "Medio", "Anular", "Meñique"];
// NAPSI 10 uñas: índices 0-4 = Mano Derecha, 5-9 = Mano Izquierda.
const HANDS = [
  { label: "Mano Derecha", start: 0 },
  { label: "Mano Izquierda", start: 5 }
];

function countQuadrants(flags) {
  return flags.filter(Boolean).length;
}

/**
 * Array de exactamente 4 booleanos de cuadrantes. Si no existe pero hay una
 * puntuación numérica previa (formato antiguo 0-4), se marca ese número de
 * cuadrantes para conservar exactamente la puntuación.
 */
function toQuadrantFlags(flags, legacyScore) {
  if (Array.isArray(flags)) return [0, 1, 2, 3].map((q) => flags[q] === true);
  const score =
    typeof legacyScore === "number" && Number.isFinite(legacyScore)
      ? Math.min(4, Math.max(0, Math.round(legacyScore)))
      : 0;
  return [0, 1, 2, 3].map((q) => q < score);
}

export function createDefaultTargetNail() {
  return { matrixQ: [false, false, false, false], bedQ: [false, false, false, false] };
}

function createDefaultNail() {
  return {
    evaluated: true,
    matrixQ: [false, false, false, false],
    bedQ: [false, false, false, false],
    matrix: 0,
    bed: 0
  };
}

export function createDefaultTenNailsData() {
  return Array.from({ length: 10 }, createDefaultNail);
}

/** Uña diana siempre válida (4 + 4 cuadrantes booleanos). */
export function normalizeTargetNail(nail) {
  const source = nail && typeof nail === "object" ? nail : {};
  return { matrixQ: toQuadrantFlags(source.matrixQ), bedQ: toQuadrantFlags(source.bedQ) };
}

/**
 * Devuelve SIEMPRE 10 uñas válidas con el modelo por cuadrantes, manteniendo
 * matrix = matrixQ marcados y bed = bedQ marcados (0-4 cada uno). Conserva
 * `evaluated` (ausente = evaluada): una uña no evaluada queda sin cuadrantes
 * marcados (matrix 0, bed 0) y no puntúa. Convierte el formato numérico previo
 * ({ matrix, bed } sin cuadrantes) si existiera.
 */
export function normalizeTenNailsData(arr) {
  const source = Array.isArray(arr) ? arr : [];
  return Array.from({ length: 10 }, (_, idx) => {
    const nail = source[idx] && typeof source[idx] === "object" ? source[idx] : {};
    const evaluated = nail.evaluated !== false;
    const matrixQ = evaluated ? toQuadrantFlags(nail.matrixQ, nail.matrix) : [false, false, false, false];
    const bedQ = evaluated ? toQuadrantFlags(nail.bedQ, nail.bed) : [false, false, false, false];
    return { evaluated, matrixQ, bedQ, matrix: countQuadrants(matrixQ), bed: countQuadrants(bedQ) };
  });
}

/**
 * Dibujo SVG anatómico de una uña (contorno del dedo, lámina ungueal con borde
 * libre distal arriba y lúnula proximal abajo) dividido en 4 cuadrantes
 * pulsables por clic o teclado. Reutilizado por Uña Diana y por 10 Uñas.
 * `values` = [Q1 Prox-Izq, Q2 Prox-Der, Q3 Dist-Izq, Q4 Dist-Der].
 */
export function renderNailQuadrantsSVG({ layer, values, nailLabel }) {
  const layerKey = layer === "bed" ? "bed" : "matrix";
  const info = NAIL_LAYERS[layerKey];
  const flags = toQuadrantFlags(values);
  const context = nailLabel || "Uña";

  const quadrants = NAIL_QUADRANTS.map((quadrant, q) => {
    const active = flags[q];
    const label = `${info.title}, ${quadrant.code} ${quadrant.position} — ${context}`;
    return `
        <g class="nail-quadrant-hit layer-${layerKey}${active ? " is-active" : ""}" role="button" tabindex="0" aria-pressed="${active ? "true" : "false"}" aria-label="${escapeHtml(label)}" data-layer="${layerKey}" data-q="${q}">
          <rect class="nail-quadrant-hitbox" x="${quadrant.hit.x}" y="${quadrant.hit.y}" width="${quadrant.hit.w}" height="${quadrant.hit.h}" fill="transparent"/>
          <path class="nail-quadrant-shape" d="${quadrant.shape}" fill="${active ? info.activeFill : QUADRANT_INACTIVE_FILL}" stroke="${active ? info.activeStroke : QUADRANT_INACTIVE_STROKE}" stroke-width="${active ? 2.5 : 1.5}"/>
          <text class="nail-quadrant-label" x="${quadrant.labelX}" y="${quadrant.labelY}" text-anchor="middle" font-size="13" font-weight="800" fill="${active ? "#ffffff" : "#0f172a"}">${quadrant.code}${active ? " ✓" : ""}</text>
        </g>`;
  }).join("");

  return `
      <svg class="nail-svg" viewBox="0 0 120 160" xmlns="http://www.w3.org/2000/svg" role="group" aria-label="${escapeHtml(`${info.title} — ${context}`)}">
        <path class="nail-finger" d="M4 160 V50 C4 22 28 4 60 4 C92 4 116 22 116 50 V160" fill="#e2e8f0" stroke="#94a3b8" stroke-width="2"/>
        ${quadrants}
        <path class="nail-free-edge" d="M14 38 Q14 16 36 16 H84 Q106 16 106 38 Q60 24 14 38 Z" fill="#ffffff" fill-opacity="0.6" stroke="#64748b" stroke-width="1.2" pointer-events="none"/>
        <path class="nail-lunula" d="M32 140 Q32 120 60 120 Q88 120 88 140 Z" fill="#ffffff" fill-opacity="0.45" stroke="#64748b" stroke-width="1.2" stroke-dasharray="3 2" pointer-events="none"/>
        <path class="nail-fold" d="M10 146 Q60 156 110 146" fill="none" stroke="#94a3b8" stroke-width="2" stroke-linecap="round" pointer-events="none"/>
        <path class="nail-divider" d="M60 12 V144 M12 78 H108" fill="none" stroke="#1e293b" stroke-width="2" pointer-events="none"/>
      </svg>`;
}

export function renderNAPSI(container, state, onUpdate, nav) {
  const notifyUpdate = typeof onUpdate === "function" ? onUpdate : () => {};
  const goBack = () => {
    if (nav && typeof nav.goBack === "function") nav.goBack();
  };
  const goTo = (viewId) => {
    if (nav && typeof nav.navigateTo === "function") nav.navigateTo(viewId);
  };

  let mode = state.napsiMode === "ten" ? "ten" : "target"; // "target" (0-8) o "ten" (0-80)
  let activeNailIdx = 0;

  // Normalización defensiva al entrar: nunca valores precargados inventados.
  state.targetNail = normalizeTargetNail(state.targetNail);
  state.tenNailsData = normalizeTenNailsData(state.tenNailsData);

  function getNailLabel(idx) {
    const hand = idx < 5 ? HANDS[0] : HANDS[1];
    return `${hand.label} — ${FINGER_NAMES[idx - hand.start]}`;
  }

  function calculateTargetScore() {
    const m = countQuadrants(state.targetNail.matrixQ);
    const b = countQuadrants(state.targetNail.bedQ);
    return { matrix: m, bed: b, total: m + b };
  }

  function calculateTenNailsScore() {
    let totalM = 0;
    let totalB = 0;
    let evalCount = 0;
    const handTotals = [0, 0];

    state.tenNailsData.forEach((n, idx) => {
      if (!n.evaluated) return;
      evalCount++;
      totalM += n.matrix;
      totalB += n.bed;
      handTotals[idx < 5 ? 0 : 1] += n.matrix + n.bed;
    });
    return {
      total: totalM + totalB,
      matrix: totalM,
      bed: totalB,
      rightHand: handTotals[0],
      leftHand: handTotals[1],
      evaluatedCount: evalCount,
      isComplete: evalCount === 10
    };
  }

  /** Vuelca al estado global la puntuación de la modalidad activa (en cada toque y cambio de modo). */
  function syncNapsiState() {
    state.napsiMode = mode;
    state.napsi = mode === "target" ? calculateTargetScore().total : calculateTenNailsScore().total;
    notifyUpdate(state);
  }

  /** NAPSI > 0 heredado de la última visita sin ningún cuadrante marcado aún en ninguna modalidad. */
  function hasUnmarkedInheritedNapsi() {
    return (
      Number.isFinite(state.napsi) &&
      state.napsi > 0 &&
      calculateTargetScore().total === 0 &&
      calculateTenNailsScore().total === 0
    );
  }

  /**
   * Cambio de pestaña de modalidad. Inspeccionar la otra pestaña no sustituye un
   * NAPSI heredado sin cuadrantes por 0 ni lo reetiqueta con la otra escala (/8
   * frente a /80): valor y modalidad heredados se conservan juntos hasta marcar
   * un cuadrante o pulsar "Confirmar NAPSI".
   */
  function switchMode(nextMode) {
    if (mode !== nextMode) {
      mode = nextMode;
      if (!hasUnmarkedInheritedNapsi()) syncNapsiState();
    }
    render();
  }

  function toggleQuadrant(layer, q, restoreFocus) {
    if ((layer !== "matrix" && layer !== "bed") || !Number.isInteger(q) || q < 0 || q > 3) return;
    const key = layer === "matrix" ? "matrixQ" : "bedQ";
    if (mode === "target") {
      state.targetNail[key][q] = !state.targetNail[key][q];
    } else {
      const nail = state.tenNailsData[activeNailIdx];
      nail[key][q] = !nail[key][q];
      // Marcar un cuadrante es evaluar la uña: su puntuación siempre cuenta en el total.
      nail.evaluated = true;
      nail.matrix = countQuadrants(nail.matrixQ);
      nail.bed = countQuadrants(nail.bedQ);
    }
    syncNapsiState();
    render();
    // Al repintar se recrea el SVG: el foco de teclado vuelve al mismo cuadrante.
    if (restoreFocus) {
      const target = container.querySelector(`.nail-quadrant-hit[data-layer="${layer}"][data-q="${q}"]`);
      if (target && typeof target.focus === "function") target.focus({ preventScroll: true });
    }
  }

  function clearActiveNail() {
    if (mode === "target") {
      state.targetNail = createDefaultTargetNail();
    } else {
      state.tenNailsData[activeNailIdx] = createDefaultNail();
    }
    syncNapsiState();
    render();
  }

  function renderLayerCard(layer, flags, nailLabel) {
    const info = NAIL_LAYERS[layer];
    return `
      <section class="nail-layer-card layer-${layer}">
        <div class="nail-layer-head">
          <span class="nail-layer-title">${info.title}</span>
          <span class="nail-layer-score">${countQuadrants(flags)}/4</span>
        </div>
        <div class="nail-layer-signs">${info.signs}</div>
        <div class="nail-svg-caption">▲ Distal · borde libre</div>
        ${renderNailQuadrantsSVG({ layer, values: flags, nailLabel })}
        <div class="nail-svg-caption">▼ Proximal · lúnula</div>
      </section>`;
  }

  function renderNailPair(nail, nailLabel) {
    return `
      <div class="nail-dual-grid">
        ${renderLayerCard("matrix", nail.matrixQ, nailLabel)}
        ${renderLayerCard("bed", nail.bedQ, nailLabel)}
      </div>`;
  }

  function renderTargetPanel(calc) {
    return `
      <!-- Uña Diana: dibujo interactivo de 4 cuadrantes (Matriz + Lecho) -->
      <div class="napsi-nail-panel">
        <div class="napsi-nail-panel-head">
          <div>
            <div class="napsi-nail-panel-title">Uña diana</div>
            <div class="napsi-score-breakdown">Matriz ${calc.matrix}/4 · Lecho ${calc.bed}/4 · Total ${calc.total}/8</div>
          </div>
          <button id="btn-clear-nail" class="btn-secondary napsi-clear-btn">Limpiar uña</button>
        </div>
        <div class="napsi-hint">Toca cada cuadrante con signos presentes: cada cuadrante afectado suma 1 punto.</div>
        ${renderNailPair(state.targetNail, "Uña diana")}
      </div>`;
  }

  function renderTenNailsPanel(calc) {
    const activeNail = state.tenNailsData[activeNailIdx];
    const activeLabel = getNailLabel(activeNailIdx);
    return `
      <!-- 10 Uñas: selector agrupado por manos con puntuación individual -->
      <div class="napsi-hands">
        ${HANDS.map((hand, handIdx) => `
          <div class="napsi-hand-group">
            <div class="napsi-hand-head">
              <span>${hand.label}</span>
              <span class="napsi-hand-subtotal">${handIdx === 0 ? calc.rightHand : calc.leftHand}/40</span>
            </div>
            <div class="napsi-finger-grid">
              ${FINGER_NAMES.map((finger, fingerIdx) => {
                const idx = hand.start + fingerIdx;
                const nail = state.tenNailsData[idx];
                const score = nail.matrix + nail.bed;
                const isActive = idx === activeNailIdx;
                return `
                  <button class="napsi-finger-btn${isActive ? " is-active" : ""}${score > 0 ? " is-affected" : ""}" data-nail-idx="${idx}" ${isActive ? 'aria-current="true"' : ""} aria-label="${hand.label}, ${finger}: ${score} de 8">
                    <span class="napsi-finger-name">${finger}</span>
                    <span class="napsi-finger-score">${score}/8</span>
                  </button>`;
              }).join("")}
            </div>
          </div>
        `).join("")}
      </div>

      <!-- Uña activa: mismo dibujo interactivo de 4 cuadrantes (Matriz + Lecho) -->
      <div class="napsi-nail-panel">
        <div class="napsi-nail-panel-head">
          <div>
            <div class="napsi-nail-panel-title">${activeLabel}</div>
            <div class="napsi-score-breakdown">Matriz ${activeNail.matrix}/4 · Lecho ${activeNail.bed}/4 · Total ${activeNail.matrix + activeNail.bed}/8</div>
          </div>
          <button id="btn-clear-nail" class="btn-secondary napsi-clear-btn">Limpiar uña</button>
        </div>
        ${renderNailPair(activeNail, activeLabel)}
        <div class="napsi-nail-stepper">
          <button id="btn-prev-nail" class="btn-secondary" ${activeNailIdx === 0 ? "disabled" : ""}>← Uña anterior</button>
          <button id="btn-next-nail" class="btn-secondary" ${activeNailIdx === 9 ? "disabled" : ""}>Siguiente uña →</button>
        </div>
      </div>

      <!-- Totales globales NAPSI 10 uñas -->
      <div class="napsi-totals-grid">
        <div class="napsi-total-tile"><span>Mano Derecha</span><b>${calc.rightHand}/40</b></div>
        <div class="napsi-total-tile"><span>Mano Izquierda</span><b>${calc.leftHand}/40</b></div>
        <div class="napsi-total-tile"><span>Matriz</span><b>${calc.matrix}/40</b></div>
        <div class="napsi-total-tile"><span>Lecho</span><b>${calc.bed}/40</b></div>
        <div class="napsi-total-tile napsi-total-main"><span>Total NAPSI 10 Uñas</span><b>${calc.total}/80</b></div>
      </div>`;
  }

  function render() {
    const targetCalc = calculateTargetScore();
    const tenCalc = calculateTenNailsScore();
    const currentScore = mode === "target" ? targetCalc.total : tenCalc.total;
    const maxScore = mode === "target" ? 8 : 80;
    const hasInheritedNapsi =
      typeof state.napsi === "number" && Number.isFinite(state.napsi) && state.napsi > 0 && state.napsi !== currentScore;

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
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 21V9"/></svg>
            Evaluador de Psoriasis Ungueal (NAPSI)
          </span>
          <span class="brand-badge">Rich & Scher 2003</span>
        </div>

        <div class="hero-score-box">
          <div>
            <div style="font-size:11px; text-transform:uppercase; color:var(--text-muted); font-weight:700;">
              ${mode === "target" ? "NAPSI Uña Diana" : "NAPSI 10 Uñas"}
            </div>
            <div class="hero-score-val" style="color:var(--accent-violet);">${currentScore} <span style="font-size:18px; color:var(--text-dim); font-weight:400;">/ ${maxScore}</span></div>
          </div>
          <div class="hero-score-meta">
            <span class="severity-pill ${currentScore > 0 ? 'moderate' : 'mild'}">
              ${currentScore === 0 ? 'Sin Afectación' : (currentScore > (maxScore / 2) ? 'Grave' : 'Moderada')}
            </span>
            <div style="font-size:11px; color:var(--text-dim); margin-top:4px;">
              Matriz: <b style="color:var(--accent-violet)">${mode === "target" ? targetCalc.matrix : tenCalc.matrix}</b> | Lecho: <b style="color:var(--accent-rose)">${mode === "target" ? targetCalc.bed : tenCalc.bed}</b>
            </div>
          </div>
        </div>

        ${hasInheritedNapsi ? `
          <div class="completeness-banner warning" role="note">
            <span>NAPSI vigente <b>${state.napsi}</b> (${state.napsiMode === "ten" ? "10 Uñas /80" : "Uña Diana /8"}) heredado de la última visita, sin desglose por cuadrantes. Cualquier marcado o confirmación en esta pantalla lo sustituirá por la nueva evaluación.</span>
          </div>
        ` : ""}

        <!-- Modo de Evaluación -->
        <div class="control-group">
          <div class="control-label"><span>Modalidad NAPSI</span></div>
          <div class="button-radio-row">
            <button id="btn-mode-target" class="tactile-btn ${mode === "target" ? "selected" : ""}" style="font-size:13px;">
              🎯 Uña Diana (Target 0-8)
            </button>
            <button id="btn-mode-ten" class="tactile-btn ${mode === "ten" ? "selected" : ""}" style="font-size:13px;">
              👐 10 Uñas Manos (0-80)
            </button>
          </div>
        </div>

        ${mode === "target" ? renderTargetPanel(targetCalc) : renderTenNailsPanel(tenCalc)}

        <!-- Guardar NAPSI -->
        <div style="margin-top:20px;">
          <button id="btn-save-napsi" class="btn-primary">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M20 6L9 17l-5-5"/></svg>
            Confirmar NAPSI y Aplicar a Visita
          </button>
        </div>

        <!-- Navegación entre pantallas: nunca deja al usuario atrapado -->
        <div class="action-nav-row">
          <button id="btn-napsi-back" class="btn-secondary">← Volver</button>
          <button id="btn-napsi-summary" class="btn-secondary" style="color:var(--accent-violet); border-color:var(--accent-violet);">Ver Resumen →</button>
        </div>
      </div>
    `;

    // Event Listeners
    container.querySelector("#btn-mode-target").addEventListener("click", () => switchMode("target"));
    container.querySelector("#btn-mode-ten").addEventListener("click", () => switchMode("ten"));

    // Cuadrantes: clic/toque y teclado (Enter / Espacio)
    container.querySelectorAll(".nail-quadrant-hit").forEach((el) => {
      const layer = el.getAttribute("data-layer");
      const q = parseInt(el.getAttribute("data-q"), 10);
      el.addEventListener("click", () => toggleQuadrant(layer, q, false));
      el.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " " || e.key === "Spacebar") {
          e.preventDefault();
          toggleQuadrant(layer, q, true);
        }
      });
    });

    container.querySelector("#btn-clear-nail").addEventListener("click", clearActiveNail);

    if (mode === "ten") {
      container.querySelectorAll(".napsi-finger-btn").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          const idx = parseInt(e.currentTarget.dataset.nailIdx, 10);
          if (Number.isInteger(idx) && idx >= 0 && idx <= 9) {
            activeNailIdx = idx;
            render();
          }
        });
      });

      container.querySelector("#btn-prev-nail").addEventListener("click", () => {
        if (activeNailIdx > 0) {
          activeNailIdx--;
          render();
        }
      });

      container.querySelector("#btn-next-nail").addEventListener("click", () => {
        if (activeNailIdx < 9) {
          activeNailIdx++;
          render();
        }
      });
    }

    container.querySelector("#btn-save-napsi").addEventListener("click", () => {
      syncNapsiState();
      render();
      alert(`NAPSI guardado: ${state.napsi} (${mode === "target" ? "Uña Diana /8" : "10 Uñas /80"})`);
    });

    container.querySelector("#btn-view-back").addEventListener("click", goBack);
    container.querySelector("#btn-napsi-back").addEventListener("click", goBack);

    container.querySelector("#btn-napsi-summary").addEventListener("click", () => {
      // Cada toque ya sincronizó state.napsi; sin cuadrantes marcados no se
      // sustituye un NAPSI heredado de la última visita por un 0 vacío.
      notifyUpdate(state);
      goTo("summary");
    });
  }

  render();
}
