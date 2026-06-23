// ===== Calibración AccuLoad — Lógica de cálculo =====
// Fórmula base: Manual Smith Meter AccuLoad, Bulletin TP06004, sección 1.15 (Meter Factor)
//   Factor de Corrida = Volumen Patrón / Volumen AccuLoad
//   Nuevo Meter Factor = Promedio(Factor de Corrida) x Meter Factor Inicial

const STORAGE_KEY = "calib_accuload_v1";
const DEVIATION_THRESHOLD = 0.005; // 0.5%, mismo umbral usado en la plantilla Excel

let state = {
  header: { brazo: "", producto: "", tecnico: "", terminal: "" },
  setup: { mfInicial: null, volNominal: 500, galXLinea: null },
  runs: [], // { id, gv, t, tPatron, ctl, lineas }
};

// ---------- Persistencia local (offline-first) ----------
function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (e) {
    console.warn("No se pudo guardar el estado localmente:", e);
  }
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      state = { ...state, ...parsed };
    }
  } catch (e) {
    console.warn("No se pudo cargar el estado guardado:", e);
  }
}

// ---------- Navegación entre pantallas ----------
function goToScreen(name) {
  document.querySelectorAll(".screen").forEach(s => s.classList.remove("active"));
  document.getElementById(`screen-${name}`).classList.add("active");
  document.querySelectorAll(".nav-btn").forEach(b => b.classList.remove("active"));
  document.querySelector(`.nav-btn[data-screen="${name}"]`).classList.add("active");

  if (name === "corridas") renderRuns();
  if (name === "resultado") renderResultado();
}

// ---------- Captura de campos de encabezado ----------
function bindHeaderFields() {
  const map = {
    f_brazo: ["header", "brazo"],
    f_producto: ["header", "producto"],
    f_tecnico: ["header", "tecnico"],
    f_terminal: ["header", "terminal"],
    f_mfinicial: ["setup", "mfInicial"],
    f_volnominal: ["setup", "volNominal"],
    f_galxlinea: ["setup", "galXLinea"],
  };
  for (const [id, [group, key]] of Object.entries(map)) {
    const el = document.getElementById(id);
    const val = state[group][key];
    if (val !== null && val !== undefined && val !== "") el.value = val;
    el.addEventListener("input", () => {
      const isNumeric = el.type === "number";
      state[group][key] = isNumeric ? (el.value === "" ? null : parseFloat(el.value)) : el.value;
      saveState();
    });
  }
}

// ---------- Gestión de corridas ----------
let runIdCounter = 0;

function addRun() {
  const id = `run_${Date.now()}_${runIdCounter++}`;
  state.runs.push({ id, gv: null, t: null, tPatron: null, ctl: null, lineas: null });
  saveState();
  renderRuns();
  setTimeout(() => {
    const el = document.querySelector(`[data-run="${id}"] input[data-field="gv"]`);
    if (el) el.focus();
  }, 50);
}

function removeRun(id) {
  state.runs = state.runs.filter(r => r.id !== id);
  saveState();
  renderRuns();
}

function updateRun(id, field, value) {
  const run = state.runs.find(r => r.id === id);
  if (!run) return;
  run[field] = value === "" ? null : parseFloat(value);
  saveState();
  patchRunResults(); // actualiza solo los resultados calculados, sin recrear los inputs
}

function volumenPatron(run) {
  const { volNominal, galXLinea } = state.setup;
  if (volNominal == null || galXLinea == null || run.lineas == null) return null;
  return volNominal + run.lineas * galXLinea;
}

function factorCorrida(run) {
  const vPatron = volumenPatron(run);
  if (vPatron == null || run.gv == null || run.gv === 0) return null;
  return vPatron / run.gv;
}

function validRuns() {
  return state.runs.filter(r => factorCorrida(r) !== null);
}

function consistencyStats() {
  const valid = validRuns();
  if (valid.length === 0) return { n: 0, avg: null, dev: null, status: null };
  const factors = valid.map(factorCorrida);
  const avg = factors.reduce((a, b) => a + b, 0) / factors.length;
  const dev = valid.length >= 2 ? Math.max(...factors) - Math.min(...factors) : null;
  const status = dev === null ? null : (dev > DEVIATION_THRESHOLD ? "warn" : "ok");
  return { n: valid.length, avg, dev, status };
}

function nuevoMeterFactor() {
  const { avg } = consistencyStats();
  const { mfInicial } = state.setup;
  if (avg == null || mfInicial == null) return null;
  return avg * mfInicial;
}

// ---------- Render: pantalla Corridas ----------
function renderRuns() {
  buildRunCards();
  patchRunResults();
}

function buildRunCards() {
  const container = document.getElementById("runsContainer");
  if (state.runs.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="big">🧪</div>
        <div>Aún no hay corridas registradas.</div>
        <div style="font-size:12.5px;margin-top:4px">Toque "Agregar corrida" para empezar.</div>
      </div>`;
    return;
  }

  container.innerHTML = state.runs.map((run, idx) => `
    <div class="run-card" data-run="${run.id}">
      <div class="run-head">
        <span class="run-num">Corrida ${idx + 1}</span>
        <button class="del-btn" onclick="removeRun('${run.id}')">Eliminar ✕</button>
      </div>
      <div class="row2">
        <div class="field">
          <label>GV — Volumen AccuLoad (gal)</label>
          <input type="number" inputmode="decimal" step="0.01" data-field="gv" data-run="${run.id}"
            value="${run.gv ?? ""}" placeholder="Ej. 499.47">
        </div>
        <div class="field">
          <label>Líneas del visor</label>
          <input type="number" inputmode="decimal" step="1" data-field="lineas" data-run="${run.id}"
            value="${run.lineas ?? ""}" placeholder="Ej. 3">
        </div>
      </div>
      <div class="row3">
        <div class="field">
          <label>T. observada</label>
          <input type="number" inputmode="decimal" step="0.1" data-field="t" data-run="${run.id}"
            value="${run.t ?? ""}" placeholder="°F/°C">
        </div>
        <div class="field">
          <label>T. patrón</label>
          <input type="number" inputmode="decimal" step="0.1" data-field="tPatron" data-run="${run.id}"
            value="${run.tPatron ?? ""}" placeholder="°F/°C">
        </div>
        <div class="field">
          <label>CTL</label>
          <input type="number" inputmode="decimal" step="0.00001" data-field="ctl" data-run="${run.id}"
            value="${run.ctl ?? ""}" placeholder="0.99xxx">
        </div>
      </div>
      <div class="run-result-slot" data-run-result="${run.id}"></div>
    </div>`).join("");

  container.querySelectorAll("input[data-run]").forEach(input => {
    input.addEventListener("input", (e) => {
      updateRun(e.target.dataset.run, e.target.dataset.field, e.target.value);
    });
  });
}

// Actualiza solo el bloque de resultado de cada corrida + el card de consistencia,
// sin tocar los <input> — preserva el foco y la posición del cursor mientras se escribe.
function patchRunResults() {
  const stats = consistencyStats();

  state.runs.forEach(run => {
    const slot = document.querySelector(`[data-run-result="${run.id}"]`);
    if (!slot) return;
    const factor = factorCorrida(run);
    const vPatron = volumenPatron(run);
    const flagged = factor !== null && stats.avg !== null && Math.abs(factor - stats.avg) > DEVIATION_THRESHOLD;

    if (factor !== null) {
      slot.innerHTML = `
        <div class="run-result ${flagged ? "flagged" : ""}">
          <span>V. Patrón: ${vPatron.toFixed(4)} gal</span>
          <span class="factor-val">Factor: ${factor.toFixed(6)}</span>
        </div>
        ${flagged ? `<div class="hint" style="color:var(--warn);margin-top:4px">⚠ Se desvía más de 0.5% del promedio — revise esta corrida</div>` : ""}`;
    } else {
      slot.innerHTML = `<div class="hint" style="margin-top:8px">Complete GV y Líneas del visor para calcular el factor</div>`;
    }
  });

  // Consistency card
  const card = document.getElementById("consistencyCard");
  if (stats.n > 0) {
    card.style.display = "block";
    document.getElementById("stat_n").textContent = stats.n;
    document.getElementById("stat_avg").textContent = stats.avg.toFixed(6);
    document.getElementById("stat_dev").textContent = stats.dev !== null ? stats.dev.toFixed(6) : "—";
    const statusEl = document.getElementById("stat_status");
    if (stats.status === "warn") {
      statusEl.innerHTML = `<span class="status-pill warn">⚠ Revisar lecturas</span>`;
    } else if (stats.status === "ok") {
      statusEl.innerHTML = `<span class="status-pill ok">✓ OK</span>`;
    } else {
      statusEl.textContent = "—";
    }
  } else {
    card.style.display = "none";
  }
}

// ---------- Render: pantalla Resultado ----------
function renderResultado() {
  const content = document.getElementById("resultContent");
  const stats = consistencyStats();
  const mf = nuevoMeterFactor();
  const { mfInicial } = state.setup;

  if (mf === null) {
    let reason = "Complete los datos de partida y al menos 1 corrida para ver el resultado.";
    if (stats.n === 0) reason = "Aún no hay corridas válidas. Vaya a la pestaña Corridas.";
    else if (mfInicial == null) reason = "Falta el Meter Factor inicial en la pestaña Datos.";
    content.innerHTML = `<div class="empty-state"><div class="big">✓</div><div>${reason}</div></div>`;
    return;
  }

  const h = state.header;
  content.innerHTML = `
    <div class="result-box">
      <div class="label">Nuevo Meter Factor</div>
      <div class="value">${mf.toFixed(6)}</div>
      <div class="param">Cargar en Product Parameter 421 (Meter Factor 1)</div>
    </div>

    ${stats.status === "warn" ? `
      <div class="card" style="border-color:var(--warn)">
        <span class="status-pill warn">⚠ Revisar lecturas antes de cargar este valor</span>
        <div style="font-size:12.5px;color:#bcc0c5;margin-top:8px">
          La desviación entre corridas supera 0.5%. Revise las lecturas de volumen, temperatura o líneas
          del visor antes de programar el AccuLoad.
        </div>
      </div>` : ""}

    <div class="card">
      <div class="card-title">Resumen de la calibración</div>
      <div class="stat-row"><span class="k">Brazo</span><span class="v">${h.brazo || "—"}</span></div>
      <div class="stat-row"><span class="k">Producto</span><span class="v">${h.producto || "—"}</span></div>
      <div class="stat-row"><span class="k">Técnico</span><span class="v">${h.tecnico || "—"}</span></div>
      <div class="stat-row"><span class="k">Terminal</span><span class="v">${h.terminal || "—"}</span></div>
      <div class="stat-row"><span class="k">MF Inicial</span><span class="v">${mfInicial?.toFixed(4) ?? "—"}</span></div>
      <div class="stat-row"><span class="k">N° corridas</span><span class="v">${stats.n}</span></div>
      <div class="stat-row"><span class="k">Promedio Factor</span><span class="v">${stats.avg.toFixed(6)}</span></div>
    </div>

    <button class="btn primary" onclick="shareResult()">📤 Compartir / Guardar registro</button>
    <button class="btn ghost" style="margin-top:8px" onclick="confirmReset()">Nueva calibración (borrar todo)</button>
  `;
}

// ---------- Compartir resultado (Web Share API, con fallback a copiar texto) ----------
function buildReportText() {
  const h = state.header;
  const stats = consistencyStats();
  const mf = nuevoMeterFactor();
  const fecha = new Date().toLocaleString("es-EC");
  let txt = `CALIBRACIÓN ACCULOAD\n`;
  txt += `Fecha: ${fecha}\n`;
  txt += `Brazo: ${h.brazo || "-"}  |  Producto: ${h.producto || "-"}\n`;
  txt += `Técnico: ${h.tecnico || "-"}  |  Terminal: ${h.terminal || "-"}\n\n`;
  txt += `MF Inicial: ${state.setup.mfInicial ?? "-"}\n`;
  txt += `Volumen patrón nominal: ${state.setup.volNominal ?? "-"} gal\n`;
  txt += `Galones por línea del visor: ${state.setup.galXLinea ?? "-"}\n\n`;
  txt += `CORRIDAS:\n`;
  state.runs.forEach((r, i) => {
    const f = factorCorrida(r);
    txt += `  ${i + 1}. GV=${r.gv ?? "-"} gal, Líneas=${r.lineas ?? "-"}, T=${r.t ?? "-"}, T.Patrón=${r.tPatron ?? "-"}, CTL=${r.ctl ?? "-"}  →  Factor=${f !== null ? f.toFixed(6) : "-"}\n`;
  });
  txt += `\nN° corridas válidas: ${stats.n}\n`;
  txt += `Promedio Factor: ${stats.avg !== null ? stats.avg.toFixed(6) : "-"}\n`;
  txt += `Desviación máx: ${stats.dev !== null ? stats.dev.toFixed(6) : "-"}  (${stats.status === "warn" ? "REVISAR" : "OK"})\n\n`;
  txt += `NUEVO METER FACTOR: ${mf !== null ? mf.toFixed(6) : "-"}\n`;
  txt += `Cargar en Product Parameter 421 (Meter Factor 1)\n`;
  return txt;
}

async function shareResult() {
  const text = buildReportText();
  if (navigator.share) {
    try {
      await navigator.share({ title: "Calibración AccuLoad", text });
      return;
    } catch (e) { /* user cancelled or unsupported, fall through */ }
  }
  try {
    await navigator.clipboard.writeText(text);
    showToast("Registro copiado al portapapeles");
  } catch (e) {
    showToast("No se pudo compartir. Copie manualmente desde la pestaña Resultado.");
  }
}

// ---------- Reset ----------
function confirmReset() {
  if (confirm("¿Borrar todos los datos de esta calibración y empezar una nueva?")) {
    state = {
      header: { brazo: "", producto: "", tecnico: "", terminal: "" },
      setup: { mfInicial: null, volNominal: 500, galXLinea: null },
      runs: [],
    };
    saveState();
    document.querySelectorAll(".field input").forEach(el => {
      if (el.id === "f_volnominal") el.value = 500;
      else el.value = "";
    });
    goToScreen("datos");
    showToast("Calibración reiniciada");
  }
}

// ---------- Toast ----------
let toastTimer = null;
function showToast(msg) {
  const toast = document.getElementById("toast");
  toast.textContent = msg;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2600);
}

// ---------- Estado de conexión ----------
function updateOfflineBadge() {
  document.getElementById("offlineBadge").classList.toggle("show", !navigator.onLine);
}
window.addEventListener("online", updateOfflineBadge);
window.addEventListener("offline", updateOfflineBadge);

// ---------- Inicialización ----------
function init() {
  loadState();
  bindHeaderFields();
  updateOfflineBadge();
  if (state.runs.length === 0) addRun();
  else renderRuns();

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
}

document.addEventListener("DOMContentLoaded", init);
