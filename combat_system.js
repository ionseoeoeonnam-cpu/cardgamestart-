// ============================================================================
// combat_system.js — 제국 전술기 그리드 턴제 전술 전투(TBS) 총괄 컨트롤러
// 연동: GameCore, CardSchema, RuleEngine, TacticalMapAPI, TacticalPhysicsAPI,
//       WorldMapAPI, PopBuildingAPI, NavalArmyAPI, DevStudioAPI
// ============================================================================

const MODULE_VERSION = "2.1.0";
const DEFAULT_BOARD_W = 28;
const DEFAULT_BOARD_H = 18;
const SANDBOX_BOARD_W = 20;
const SANDBOX_BOARD_H = 14;
const BASE_SHARED_AP = 12;
const AI_STEP_DELAY_MS = 260;

// ----------------------------------------------------------------------------
// 0. 외부 모듈 안전 접근자 & Web Audio 효과음 합성기
// ----------------------------------------------------------------------------
const getCore = () => (typeof window !== "undefined" ? window.GameCore : null);
const getSchema = () => (typeof window !== "undefined" ? window.CardSchema : null);
const getRuleEngine = () => (typeof window !== "undefined" ? window.RuleEngine : null);
const getMapAPI = () => (typeof window !== "undefined" ? window.TacticalMapAPI : null);
const getPhysicsAPI = () => (typeof window !== "undefined" ? window.TacticalPhysicsAPI : null);
const getWorldAPI = () => (typeof window !== "undefined" ? window.WorldMapAPI : null);
const getPopAPI = () => (typeof window !== "undefined" ? window.PopBuildingAPI : null);
const getNavalAPI = () => (typeof window !== "undefined" ? window.NavalArmyAPI : null);
const getDevAPI = () => (typeof window !== "undefined" ? window.DevStudioAPI : null);

let _audioCtx = null;
function getAudioCtx() {
  if (typeof window === "undefined") return null;
  if (!_audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) _audioCtx = new Ctx();
  }
  if (_audioCtx && _audioCtx.state === "suspended") {
    _audioCtx.resume().catch(() => {});
  }
  return _audioCtx;
}

function playSfx(kind, comboIdx = 0) {
  if (!state.sfxEnabled) return;
  const ctx = getAudioCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  const pitchBoost = Math.pow(1.12, Math.min(comboIdx, 6));

  const playTone = (freqStart, freqEnd, dur, type = "triangle", gainPeak = 0.14, delay = 0) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now + delay);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + delay + dur);
    g.gain.setValueAtTime(0.0001, now + delay);
    g.gain.linearRampToValueAtTime(gainPeak, now + delay + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, now + delay + dur);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(now + delay);
    osc.stop(now + delay + dur + 0.02);
  };

  const playNoise = (dur, gainPeak = 0.12, filterFreq = 1200, delay = 0) => {
    const bufSize = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buffer = ctx.createBuffer(1, bufSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufSize; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / bufSize);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(filterFreq, now + delay);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gainPeak, now + delay);
    g.gain.exponentialRampToValueAtTime(0.0001, now + delay + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(ctx.destination);
    src.start(now + delay);
  };

  try {
    switch (kind) {
      case "hit":
        playTone(170 * pitchBoost, 52, 0.13, "sawtooth", 0.15);
        playNoise(0.09, 0.11, 1400 * pitchBoost);
        break;
      case "heavy":
        playTone(150 * pitchBoost, 36, 0.24, "sawtooth", 0.22);
        playTone(280 * pitchBoost, 75, 0.18, "square", 0.12);
        playNoise(0.16, 0.16, 900);
        break;
      case "projectile":
        playTone(760 * pitchBoost, 190, 0.12, "triangle", 0.11);
        break;
      case "shieldBreak":
        playTone(980, 320, 0.16, "square", 0.13);
        playTone(1420, 480, 0.22, "sawtooth", 0.08, 0.04);
        playNoise(0.22, 0.16, 2600);
        break;
      case "kill":
        playTone(130, 28, 0.42, "sawtooth", 0.24);
        playNoise(0.35, 0.22, 520);
        playTone(520, 120, 0.28, "triangle", 0.1, 0.05);
        break;
      case "heal":
        playTone(440, 660, 0.14, "sine", 0.12, 0);
        playTone(660, 880, 0.18, "sine", 0.12, 0.08);
        break;
      case "move":
        playTone(240, 310, 0.06, "triangle", 0.06);
        break;
      case "victory":
        playTone(523.25, 523.25, 0.14, "triangle", 0.14, 0);
        playTone(659.25, 659.25, 0.14, "triangle", 0.14, 0.12);
        playTone(783.99, 783.99, 0.16, "triangle", 0.14, 0.24);
        playTone(1046.5, 1046.5, 0.4, "triangle", 0.16, 0.36);
        break;
      case "defeat":
        playTone(310, 250, 0.22, "sawtooth", 0.1, 0);
        playTone(240, 160, 0.4, "sawtooth", 0.12, 0.2);
        break;
      default:
        playTone(420, 520, 0.05, "sine", 0.05);
        break;
    }
  } catch (_) {
    // ignore audio failures
  }
}

// ----------------------------------------------------------------------------
// 1. 유틸리티
// ----------------------------------------------------------------------------
function clamp(v, min, max) {
  const n = Number(v);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function escHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function uidGen(prefix = "u") {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function tileKeyOf(x, y) {
  return `${x},${y}`;
}

function parseTileKey(key) {
  const [x, y] = String(key).split(",").map(Number);
  return { x, y };
}

function manhattan(ax, ay, bx, by) {
  return Math.abs(ax - bx) + Math.abs(ay - by);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function toSet(val) {
  if (!val) return new Set();
  if (val instanceof Set) return val;
  if (Array.isArray(val)) return new Set(val);
  if (val instanceof Map) return new Set(val.keys());
  if (typeof val === "object") return new Set(Object.keys(val));
  return new Set();
}

function getPresetsList() {
  const schema = getSchema();
  const raw = schema?.PRESET_CARDS;
  if (!raw) return [];
  return Array.isArray(raw) ? raw : Object.values(raw);
}

function getAllUnitsSafe(board, includeDead = false) {
  const mapAPI = getMapAPI();
  if (mapAPI?.getAllUnits) {
    try {
      const list = mapAPI.getAllUnits(includeDead);
      if (Array.isArray(list)) return list;
    } catch (_) {
      // fallback below
    }
  }
  if (!board) return [];
  let arr = [];
  if (Array.isArray(board.units)) arr = board.units;
  else if (board.units instanceof Map) arr = Array.from(board.units.values());
  else if (board.units && typeof board.units === "object") arr = Object.values(board.units);
  if (includeDead && Array.isArray(board.graveyard)) {
    const ids = new Set(arr.map((u) => u.uid));
    for (const g of board.graveyard) {
      if (g && !ids.has(g.uid)) arr.push(g);
    }
  }
  return includeDead ? arr : arr.filter((u) => u && u.alive !== false && (u.hp ?? 1) > 0);
}

function getUnitByUidSafe(board, uid) {
  if (!uid) return null;
  const mapAPI = getMapAPI();
  if (mapAPI?.getUnitByUid) {
    try {
      const u = mapAPI.getUnitByUid(uid);
      if (u) return u;
    } catch (_) {
      // fallback
    }
  }
  return getAllUnitsSafe(board, true).find((u) => u.uid === uid) || null;
}

function getUnitAtSafe(board, x, y) {
  const mapAPI = getMapAPI();
  if (mapAPI?.getUnitAt) {
    try {
      return mapAPI.getUnitAt(x, y) || null;
    } catch (_) {
      // fallback
    }
  }
  return getAllUnitsSafe(board, false).find((u) => u.x === x && u.y === y) || null;
}

function getTileSafe(board, x, y) {
  const mapAPI = getMapAPI();
  if (mapAPI?.getTile) {
    try {
      return mapAPI.getTile(x, y) || null;
    } catch (_) {
      // fallback
    }
  }
  if (board?.tiles?.[y]?.[x]) return board.tiles[y][x];
  return null;
}

function inBoundsSafe(board, x, y) {
  const mapAPI = getMapAPI();
  if (mapAPI?.inBounds) {
    try {
      return Boolean(mapAPI.inBounds(x, y));
    } catch (_) {
      // fallback
    }
  }
  const w = board?.width || DEFAULT_BOARD_W;
  const h = board?.height || DEFAULT_BOARD_H;
  return x >= 0 && y >= 0 && x < w && y < h;
}

function notify(msg, type = "info") {
  const core = getCore();
  if (core?.toast) core.toast(msg, type);
  else console.log(`[Combat:${type}]`, msg);
}

// ----------------------------------------------------------------------------
// 2. 모듈 내부 상태
// ----------------------------------------------------------------------------
const state = {
  rootEl: null,
  boardHostEl: null,
  styleInjected: false,
  bootstrapped: false,
  worldSlotRegistered: false,
  keyListenerBound: false,
  sfxEnabled: true,
  battle: null,
  lastStartPayload: null,
  customSkillHandlers: new Map(),
  // 대기 화면 설정 상태
  mockConfig: {
    armyId: "",
    shipId: "",
    combatType: "land",
    terrain: "plains",
    boardPreset: "compact",
    fogEnabled: false,
    manualEnemyControl: true, // 본인 대국: 모의전에서도 적군 직접 조종 가능
    allySelectedIds: [],
    enemySelectedIds: [],
    commanderCardId: "",
    enemyCommanderCardId: "",
    applyRealOutcome: false,
    initialized: false,
  },
  sandboxConfig: {
    combatType: "land",
    terrain: "plains",
    boardPreset: "compact", // "compact" (14x9) | "large" (24x16)
    fogEnabled: false,
    manualEnemyControl: true, // 본인 대국: 테스트 전투에서 적군도 직접 선택/조종
    selectedIds: [],
    enemySelectedIds: [],
    commanderCardId: "",
    enemyCommanderCardId: "",
    initialized: false,
  },
};

// ----------------------------------------------------------------------------
// 3. 노-네온 클린 무광 다크 테마 스타일 주입
// ----------------------------------------------------------------------------
function injectStyles() {
  if (state.styleInjected || typeof document === "undefined") return;
  state.styleInjected = true;
  const style = document.createElement("style");
  style.id = "combat-system-matte-styles";
  style.textContent = `
    .cs-root {
      display: flex;
      flex-direction: column;
      gap: 14px;
      color: #e6edf3;
      background: #12151a;
      min-height: 700px;
      padding: 14px;
      box-sizing: border-box;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans KR", sans-serif;
      font-size: 15px;
    }
    .cs-topbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      background: #1a1f27;
      border: 1px solid #2b323e;
      border-radius: 10px;
      padding: 12px 16px;
    }
    .cs-top-group {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
    }
    .cs-badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 12px;
      border-radius: 6px;
      font-size: 14px;
      font-weight: 700;
      background: #232a35;
      border: 1px solid #384454;
      color: #e6edf3;
    }
    .cs-badge.ally { background: #1a2b3d; border-color: #3b82f6; color: #93c5fd; }
    .cs-badge.enemy { background: #361e22; border-color: #ef4444; color: #fca5a5; }
    .cs-badge.phase { background: #2d261a; border-color: #eab308; color: #fde047; }
    .cs-ap-box {
      display: flex;
      align-items: center;
      gap: 10px;
      background: #151920;
      border: 1px solid #384454;
      border-radius: 8px;
      padding: 6px 14px;
      min-width: 210px;
    }
    .cs-ap-bar {
      flex: 1;
      height: 10px;
      background: #252c37;
      border-radius: 5px;
      overflow: hidden;
    }
    .cs-ap-fill {
      height: 100%;
      background: #3b82f6;
      transition: width 0.2s ease;
    }
    .cs-btn {
      appearance: none;
      border: 1px solid #445166;
      background: #242b36;
      color: #f0f6fc;
      padding: 9px 15px;
      border-radius: 8px;
      font-size: 14px;
      font-weight: 700;
      cursor: pointer;
      min-height: 40px;
      transition: background 0.15s ease, border-color 0.15s ease, transform 0.1s ease;
    }
    .cs-btn:hover:not(:disabled) { background: #313b4b; border-color: #5b6d88; }
    .cs-btn:active:not(:disabled) { transform: scale(0.97); }
    .cs-btn:disabled { opacity: 0.45; cursor: not-allowed; }
    .cs-btn.primary { background: #2563eb; border-color: #60a5fa; color: #ffffff; }
    .cs-btn.primary:hover:not(:disabled) { background: #1d4ed8; }
    .cs-btn.success { background: #15803d; border-color: #22c55e; color: #ffffff; }
    .cs-btn.success:hover:not(:disabled) { background: #166534; }
    .cs-btn.danger { background: #991b1b; border-color: #ef4444; color: #ffffff; }
    .cs-btn.danger:hover:not(:disabled) { background: #7f1d1d; }
    .cs-btn.warn { background: #92400e; border-color: #f59e0b; color: #ffffff; }
    .cs-btn.active { background: #1e40af; border-color: #60a5fa; color: #ffffff; }

    .cs-main {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 420px;
      gap: 14px;
      align-items: stretch;
    }
    @media (max-width: 1080px) {
      .cs-main {
        grid-template-columns: 1fr;
      }
    }
    .cs-board-wrap {
      background: #161b22;
      border: 1px solid #2b323e;
      border-radius: 10px;
      min-height: 600px;
      position: relative;
      overflow: hidden;
      display: flex;
      flex-direction: column;
    }
    .cs-board-host {
      flex: 1;
      min-height: 560px;
      width: 100%;
      position: relative;
    }
    .cs-banner {
      padding: 10px 16px;
      font-size: 14px;
      font-weight: 600;
      background: #1f2631;
      border-bottom: 1px solid #2b323e;
      color: #e2e8f0;
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 10px;
    }
    .cs-sidepanel {
      background: #1a1f27;
      border: 1px solid #2b323e;
      border-radius: 10px;
      padding: 14px;
      display: flex;
      flex-direction: column;
      gap: 12px;
      max-height: 760px;
      overflow-y: auto;
      box-sizing: border-box;
    }
    .cs-section {
      background: #14181f;
      border: 1px solid #2a3342;
      border-radius: 8px;
      padding: 12px;
    }
    .cs-section-title {
      font-size: 14px;
      font-weight: 800;
      color: #cbd5e1;
      margin: 0 0 10px 0;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
    }
    .cs-unit-head {
      display: flex;
      gap: 12px;
      align-items: center;
      margin-bottom: 10px;
    }
    .cs-unit-avatar {
      width: 64px;
      height: 64px;
      border-radius: 8px;
      background: #232a35;
      border: 2px solid #3f4d63;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 30px;
      overflow: hidden;
      flex-shrink: 0;
    }
    .cs-unit-avatar img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
    .cs-action-pips {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin: 8px 0;
    }
    .cs-pip {
      font-size: 12.5px;
      font-weight: 700;
      padding: 4px 9px;
      border-radius: 6px;
      border: 1px solid #334155;
      background: #1e293b;
      color: #93c5fd;
    }
    .cs-pip.ready {
      background: #143326;
      border-color: #2ea043;
      color: #86efac;
    }
    .cs-pip.done {
      background: #1a1f27;
      border-color: #334155;
      color: #64748b;
      text-decoration: line-through;
    }
    .cs-stat-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
      font-size: 13.5px;
    }
    .cs-stat-item {
      background: #1b212b;
      border: 1px solid #2e3848;
      border-radius: 6px;
      padding: 7px 10px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 6px;
    }
    .cs-stat-item.is-warn {
      border-color: #ef4444;
      background: #2f1a1c;
      color: #fca5a5;
    }
    .cs-bar {
      height: 8px;
      background: #252c37;
      border-radius: 4px;
      overflow: hidden;
      margin-top: 6px;
    }
    .cs-bar-hp { background: #22c55e; height: 100%; transition: width 0.2s ease; }
    .cs-bar-armor { background: #eab308; height: 100%; transition: width 0.2s ease; }
    .cs-bar-rad { background: #a855f7; height: 100%; transition: width 0.2s ease; }
    .cs-bar-energy { background: linear-gradient(90deg, #06b6d4, #38bdf8); height: 100%; transition: width 0.2s ease; }
    .cs-tags {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-top: 8px;
    }
    .cs-tag {
      font-size: 12.5px;
      font-weight: 700;
      padding: 3px 8px;
      border-radius: 5px;
      background: #252d3a;
      border: 1px solid #3d4a60;
      color: #e2e8f0;
    }
    .cs-tag.cc { background: #3b2024; border-color: #6b2f38; color: #fca5a5; }
    .cs-tag.dot { background: #382819; border-color: #694827; color: #fdba74; }
    .cs-tag.inf { background: #2c1e38; border-color: #553570; color: #d8b4fe; }
    .cs-tag.buff { background: #193226; border-color: #295942; color: #86efac; }

    .cs-skill-list {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .cs-skill-btn {
      width: 100%;
      text-align: left;
      background: #1c222c;
      border: 1px solid #354154;
      border-radius: 8px;
      padding: 11px 13px;
      color: #f0f6fc;
      cursor: pointer;
      display: flex;
      flex-direction: column;
      gap: 5px;
      transition: background 0.14s ease, border-color 0.14s ease;
    }
    .cs-skill-btn:hover:not(:disabled) { background: #283242; border-color: #60a5fa; }
    .cs-skill-btn.selected { background: #1d3557; border-color: #60a5fa; box-shadow: inset 0 0 0 1px #60a5fa; }
    .cs-skill-btn:disabled { opacity: 0.5; cursor: not-allowed; }
    .cs-skill-top {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 15px;
      font-weight: 800;
      gap: 8px;
    }
    .cs-skill-meta {
      font-size: 13px;
      color: #a8b7ca;
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    .cs-skill-reason {
      font-size: 13px;
      font-weight: 700;
      color: #f87171;
    }
    .cs-log-box {
      max-height: 220px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 6px;
      font-size: 13px;
      line-height: 1.45;
    }
    .cs-log-entry {
      padding: 6px 9px;
      border-radius: 5px;
      background: #1a2029;
      border-left: 3px solid #475569;
      color: #e2e8f0;
    }
    .cs-log-entry.dmg { border-left-color: #ef4444; background: #24191c; }
    .cs-log-entry.heal { border-left-color: #22c55e; background: #17231d; }
    .cs-log-entry.sys { border-left-color: #3b82f6; }
    .cs-log-entry.status { border-left-color: #f59e0b; }

    .cs-launcher {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(360px, 1fr));
      gap: 16px;
    }
    .cs-card {
      background: #1a1f27;
      border: 1px solid #303a4a;
      border-radius: 10px;
      padding: 20px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .cs-card h3 {
      margin: 0;
      font-size: 18px;
      color: #f8fafc;
    }
    .cs-field {
      display: flex;
      flex-direction: column;
      gap: 6px;
      font-size: 14px;
      font-weight: 600;
      color: #cbd5e1;
    }
    .cs-select, .cs-input {
      background: #12161d;
      border: 1px solid #3c485c;
      border-radius: 8px;
      color: #f0f6fc;
      padding: 10px 12px;
      font-size: 14.5px;
    }
    .cs-preset-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(185px, 1fr));
      gap: 8px;
      max-height: 280px;
      overflow-y: auto;
    }
    .cs-preset-item {
      display: flex;
      align-items: flex-start;
      gap: 8px;
      background: #14181f;
      border: 1px solid #334054;
      border-radius: 8px;
      padding: 10px 12px;
      font-size: 13.5px;
      cursor: pointer;
    }
    .cs-preset-item.checked {
      border-color: #3b82f6;
      background: #18263b;
    }
    .cs-preset-item input[type="checkbox"] {
      width: 18px;
      height: 18px;
      margin-top: 2px;
      accent-color: #3b82f6;
    }
    .cs-modal-backdrop {
      position: fixed;
      inset: 0;
      background: rgba(8, 10, 14, 0.78);
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 9999;
      padding: 16px;
    }
    .cs-modal {
      background: #1a1f27;
      border: 1px solid #3b4759;
      border-radius: 12px;
      width: 100%;
      max-width: 540px;
      max-height: 82vh;
      overflow-y: auto;
      padding: 20px;
      display: flex;
      flex-direction: column;
      gap: 12px;
      color: #f0f6fc;
      font-size: 15px;
    }
    .cs-grave-item {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 10px;
      background: #14181f;
      border: 1px solid #303b4d;
      border-radius: 8px;
      padding: 10px 12px;
      font-size: 14px;
    }
    .cs-outcome-overlay {
      position: absolute;
      inset: 0;
      background: rgba(9, 12, 16, 0.78);
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 30;
      padding: 16px;
    }
    .cs-outcome-card {
      background: #181e28;
      border: 2px solid #22c55e;
      border-radius: 14px;
      padding: 24px 28px;
      max-width: 440px;
      width: 100%;
      text-align: center;
      display: flex;
      flex-direction: column;
      gap: 12px;
      box-shadow: 0 20px 50px rgba(0, 0, 0, 0.55);
    }
    .cs-outcome-card.defeat {
      border-color: #ef4444;
    }
    .cs-outcome-card h2 {
      font-size: 28px;
      margin: 0;
    }
  `;
  document.head.appendChild(style);
}

// ----------------------------------------------------------------------------
// 4. 카드 정규화 및 보드 유닛 변환
// ----------------------------------------------------------------------------
function syncUnitStats(unit) {
  if (!unit) return unit;
  const maxHp = Math.max(1, Number(unit.maxHp ?? unit.stats?.maxHp ?? 100));
  const hp = clamp(Number(unit.hp ?? unit.stats?.hp ?? maxHp), 0, maxHp);
  const atk = Math.max(0, Number(unit.atk ?? unit.stats?.atk ?? 0));
  const def = Math.max(0, Number(unit.def ?? unit.stats?.def ?? 0));
  const speed = Math.max(0, Number(unit.speed ?? unit.stats?.speed ?? 10));
  unit.hp = hp;
  unit.maxHp = maxHp;
  unit.atk = atk;
  unit.def = def;
  unit.speed = speed;
  unit.stats = { hp, maxHp, atk, def, speed };
  unit.isDead = unit.alive === false || hp <= 0;
  return unit;
}

function createEmptyTurnApi() {
  return { moveUsed: false, attackUsed: false, skillUsed: false };
}

function getSideTurnApi(side) {
  const b = state.battle;
  if (!b) return createEmptyTurnApi();
  if (!b.turnApi) b.turnApi = { ally: createEmptyTurnApi(), enemy: createEmptyTurnApi() };
  const key = side === "enemy" ? "enemy" : "ally";
  if (!b.turnApi[key]) b.turnApi[key] = createEmptyTurnApi();
  return b.turnApi[key];
}

function resetSideTurnApi(side) {
  const b = state.battle;
  if (!b) return;
  if (!b.turnApi) b.turnApi = { ally: createEmptyTurnApi(), enemy: createEmptyTurnApi() };
  if (!side || side === "ally") b.turnApi.ally = createEmptyTurnApi();
  if (!side || side === "enemy") b.turnApi.enemy = createEmptyTurnApi();
}

function resetUnitTurnFlags(side) {
  const b = state.battle;
  if (!b) return;
  resetSideTurnApi(side);
  const units = getAllUnitsSafe(b.board, false).filter((u) => !side || u.controlSide === side);
  for (const u of units) {
    u.movedThisTurn = false;
    u.attackedThisTurn = false;
    u.skillUsedThisTurn = false;
  }
}

function fallbackNormalizeCard(raw = {}) {
  const maxHp = Math.max(1, Number(raw.maxHp ?? raw.stats?.maxHp ?? raw.hp ?? raw.stats?.hp ?? 100));
  const atk = Math.max(0, Number(raw.atk ?? raw.stats?.atk ?? raw.attack ?? 18));
  const def = Math.max(0, Number(raw.def ?? raw.stats?.def ?? 5));
  const speed = Math.max(0, Number(raw.speed ?? raw.stats?.speed ?? 10));
  const basicAttack = raw.basicAttack || {
    id: "basic_attack",
    name: "기본 공격",
    apCost: 1,
    range: raw.range ?? 1,
    delivery: (raw.range ?? 1) > 1 ? "projectile" : "melee",
    hits: 1,
    damage: 0,
    damageScalePct: 100,
    useAmmo: false,
    ammoCost: 0,
    useDurability: false,
    durabilityCost: 0,
    effects: [],
  };
  const maxAmmoRaw = raw.maxAmmo ?? raw.ammo ?? 0;
  const maxAmmo = Math.max(0, Number(maxAmmoRaw) || 0);
  const useAmmo = raw.useAmmo !== undefined ? Boolean(raw.useAmmo) : maxAmmo > 0;
  const maxDurRaw = raw.maxDurability ?? raw.durability ?? 0;
  const maxDur = Math.max(0, Number(maxDurRaw) || 0);
  const useDurability = raw.useDurability !== undefined ? Boolean(raw.useDurability) : maxDur > 0;
  const maxEnergyRaw = raw.maxEnergy ?? raw.energy ?? 0;
  const maxEnergy = Math.max(0, Number(maxEnergyRaw) || 0);
  const useEnergy = raw.useEnergy !== undefined ? Boolean(raw.useEnergy) : maxEnergy > 0;
  return {
    id: raw.id || raw.templateId || uidGen("card"),
    templateId: raw.templateId || raw.id || null,
    name: raw.name || "전술 부대",
    icon: raw.icon || "⚔️",
    imageUrl: raw.imageUrl || raw.pngUrl || raw.portrait || "",
    unitClass: raw.unitClass || "fighter",
    stats: { hp: Number(raw.hp ?? raw.stats?.hp ?? maxHp), maxHp, atk, def, speed },
    hp: Number(raw.hp ?? raw.stats?.hp ?? maxHp),
    maxHp,
    atk,
    def,
    speed,
    armor: Number(raw.armor ?? raw.maxArmor ?? 0),
    maxArmor: Number(raw.maxArmor ?? raw.armor ?? 0),
    resistPct: Number(raw.resistPct ?? 0),
    maxResistPct: Number(raw.maxResistPct ?? raw.resistPct ?? 0),
    moveRange: Math.max(0, Number(raw.moveRange ?? 4)),
    moveTrait: raw.moveTrait || "ground",
    apCostMove: Number(raw.apCostMove ?? raw.apMoveCost ?? 1),
    useAmmo,
    ammo: useAmmo ? Number(raw.ammo ?? maxAmmo) : 0,
    maxAmmo: useAmmo ? maxAmmo : 0,
    useDurability,
    durability: useDurability ? Number(raw.durability ?? maxDur) : 0,
    maxDurability: useDurability ? maxDur : 0,
    useEnergy,
    energy: useEnergy ? Number(raw.energy ?? 0) : 0,
    maxEnergy: useEnergy ? maxEnergy : 0,
    basicAttack,
    skills: Array.isArray(raw.skills) ? raw.skills : [],
    passives: Array.isArray(raw.passives) ? raw.passives : [],
    immunities: raw.immunities || {},
    vehicle: raw.vehicle || null,
    building: raw.building || null,
  };
}

function mergeWithLatestTemplate(rawCard) {
  if (!rawCard) return {};
  const devAPI = getDevAPI();
  const tplId = rawCard.templateId || rawCard.cardTemplateId || rawCard.id;
  let tpl = null;
  if (tplId && devAPI?.getCardTemplateById) {
    try {
      tpl = devAPI.getCardTemplateById(tplId);
    } catch (_) {
      tpl = null;
    }
  }
  if (tplId && !tpl) {
    const presets = getPresetsList();
    tpl = presets.find((p) => (p.id && p.id === tplId) || (p.templateId && p.templateId === tplId)) || null;
  }
  if (!tpl) return { ...rawCard };
  const mergedStats = {
    ...(rawCard.stats || {}),
    ...(tpl.stats || {}),
  };
  const mergedImmunities =
    tpl.immunities !== undefined
      ? Array.isArray(tpl.immunities)
        ? [...tpl.immunities]
        : { ...(tpl.immunities || {}) }
      : rawCard.immunities || {};
  return {
    ...rawCard,
    ...tpl,
    id: tpl.templateId || tpl.id || rawCard.templateId || rawCard.id,
    templateId: tpl.templateId || tpl.id || rawCard.templateId || rawCard.id,
    uid: rawCard.uid ?? tpl.uid,
    cardUid: rawCard.cardUid ?? rawCard.uid ?? null,
    instanceId: rawCard.instanceId ?? tpl.instanceId,
    assignedArmyId: rawCard.assignedArmyId ?? null,
    acquiredAt: rawCard.acquiredAt ?? tpl.acquiredAt,
    isHospitalized: Boolean(rawCard.isHospitalized ?? false),
    hospitalKey: rawCard.hospitalKey ?? null,
    recoveryTurnsLeft: Number(rawCard.recoveryTurnsLeft || 0),
    isCommander: Boolean(rawCard.isCommander ?? tpl.isCommander ?? false),
    ownerUid: rawCard.ownerUid ?? null,
    stats: mergedStats,
    basicAttack: tpl.basicAttack || rawCard.basicAttack,
    skills: Array.isArray(tpl.skills) ? tpl.skills : Array.isArray(rawCard.skills) ? rawCard.skills : [],
    passives: Array.isArray(tpl.passives) ? tpl.passives : Array.isArray(rawCard.passives) ? rawCard.passives : [],
    armor: tpl.armor ?? rawCard.armor ?? 0,
    maxArmor: tpl.maxArmor ?? tpl.armor ?? rawCard.maxArmor ?? rawCard.armor ?? 0,
    resistPct: tpl.resistPct ?? rawCard.resistPct ?? 0,
    useAmmo: tpl.useAmmo !== undefined ? tpl.useAmmo : rawCard.useAmmo,
    useDurability: tpl.useDurability !== undefined ? tpl.useDurability : rawCard.useDurability,
    useEnergy: tpl.useEnergy !== undefined ? tpl.useEnergy : rawCard.useEnergy,
    maxEnergy: tpl.maxEnergy ?? rawCard.maxEnergy ?? 0,
    moveTrait: tpl.moveTrait || rawCard.moveTrait || "ground",
    immunities: mergedImmunities,
    vehicle: tpl.vehicle !== undefined ? tpl.vehicle : rawCard.vehicle || null,
    building: tpl.building !== undefined ? tpl.building : rawCard.building || null,
    reviveRule: tpl.reviveRule !== undefined ? tpl.reviveRule : rawCard.reviveRule,
    canRevive: tpl.canRevive !== undefined ? tpl.canRevive : rawCard.canRevive,
  };
}

function normalizeSkillRuntime(skill, idx = 0) {
  const copy = JSON.parse(JSON.stringify(skill || {}));
  copy.id = copy.id || `skill_${idx}_${uidGen("sk")}`;
  copy.name = copy.name || `스킬 ${idx + 1}`;
  copy.desc = String(copy.desc ?? copy.description ?? "");
  copy.apCost = Number(copy.apCost ?? copy.costAp ?? 1);
  copy.cooldown = Number(copy.cooldown ?? copy.maxCooldown ?? 0);
  copy.cooldownLeft = Number(copy.cooldownLeft ?? 0);
  copy.range = Number(copy.range ?? 1);
  copy.hits = Math.max(1, Number(copy.hits ?? 1));
  copy.delivery = copy.delivery || "melee";
  copy.damage = Number(copy.damage ?? 0);
  copy.damageScalePct = copy.damageScalePct !== undefined ? Number(copy.damageScalePct) : (copy.isBasic ? 100 : 0);
  copy.ammoCost = Math.max(0, Number(copy.ammoCost ?? 0));
  copy.durabilityCost = Math.max(0, Number(copy.durabilityCost ?? 0));
  copy.energyCost = Math.max(0, Number(copy.energyCost ?? 0));
  copy.useAmmo = copy.useAmmo !== undefined ? Boolean(copy.useAmmo) : copy.ammoCost > 0;
  copy.useDurability = copy.useDurability !== undefined ? Boolean(copy.useDurability) : copy.durabilityCost > 0;
  copy.useEnergy = copy.useEnergy !== undefined ? Boolean(copy.useEnergy) : copy.energyCost > 0;
  copy.usageLimitMode = ["none", "repeat", "block"].includes(copy.usageLimitMode) ? copy.usageLimitMode : "none";
  copy.repeatMaxUses = Math.max(0, Number(copy.repeatMaxUses ?? 0));
  copy.repeatCooldownStep = Math.max(0, Number(copy.repeatCooldownStep ?? 1));
  copy.repeatEnergyStep = Math.max(0, Number(copy.repeatEnergyStep ?? 0));
  copy.repeatHpPctStep = clamp(Number(copy.repeatHpPctStep ?? 0), 0, 50);
  copy.blockMaxUses = Math.max(1, Number(copy.blockMaxUses ?? 1));
  copy.blockCooldownTurns = Math.max(0, Number(copy.blockCooldownTurns ?? 0));
  copy.blockLockAllSkills = Boolean(copy.blockLockAllSkills ?? false);
  copy.splitHits = Boolean(copy.splitHits ?? false);
  copy.doubleAttack = Boolean(copy.doubleAttack ?? false);
  copy.usesCount = Math.max(0, Number(copy.usesCount ?? 0));
  copy.effects = Array.isArray(copy.effects)
    ? copy.effects.map((e) => (e ? { ...e, effectType: e.effectType || e.type || "damage", type: e.type || e.effectType || "damage" } : e))
    : [];
  copy.afterEffects = Array.isArray(copy.afterEffects)
    ? copy.afterEffects.map((e) => (e ? { ...e, effectType: e.effectType || e.type || "resource_ops", type: e.type || e.effectType || "resource_ops" } : e))
    : [];
  copy.perTurnChanges = Array.isArray(copy.perTurnChanges) ? copy.perTurnChanges : [];
  const mergedPierce = copy.pierce || copy.pierceFlags || {};
  copy.pierce = mergedPierce;
  copy.pierceFlags = mergedPierce;
  return copy;
}

function cardToBoardUnit(rawCard, side, index = 0, overrides = {}) {
  const schema = getSchema();
  const merged = mergeWithLatestTemplate(rawCard);
  let norm;
  if (schema?.normalizeCard) {
    try {
      norm = schema.normalizeCard(merged);
    } catch (_) {
      norm = fallbackNormalizeCard(merged);
    }
  } else {
    norm = fallbackNormalizeCard(merged);
  }

  const allSkills = Array.isArray(norm.skills) ? norm.skills : [];
  const activeSkills = [];
  const passiveList = Array.isArray(norm.passives) ? [...norm.passives] : [];
  allSkills.forEach((sk, idx) => {
    if (sk && (sk.kind === "passive" || sk.kind === "move_passive" || sk.isPassive || sk.type === "passive" || (sk.trigger && sk.trigger !== "onManual" && sk.trigger !== "active" && !sk.apCost))) {
      passiveList.push(normalizeSkillRuntime(sk, idx));
    } else if (sk) {
      activeSkills.push(normalizeSkillRuntime(sk, idx));
    }
  });

  const isSkillCard = Boolean(overrides.isSkillCard || merged.isSkillCard || norm.isSkillCard || false);
  const hasStats = isSkillCard
    ? Boolean(
        overrides.hasStats !== undefined
          ? overrides.hasStats
          : merged.hasStats !== undefined
          ? merged.hasStats
          : norm.hasStats !== false
      )
    : true;
  const maxHp = hasStats
    ? Math.max(1, Number(overrides.maxHp ?? norm.stats?.maxHp ?? norm.maxHp ?? norm.stats?.hp ?? norm.hp ?? 100))
    : 1;
  const hp = hasStats ? clamp(overrides.hp ?? norm.stats?.hp ?? norm.hp ?? maxHp, 1, maxHp) : 1;
  const atk = Math.max(0, Number(overrides.atk ?? norm.stats?.atk ?? norm.atk ?? (hasStats ? 18 : 0)));
  const def = hasStats ? Math.max(0, Number(overrides.def ?? norm.stats?.def ?? norm.def ?? 5)) : 0;
  const speed = Math.max(0, Number(overrides.speed ?? norm.stats?.speed ?? norm.speed ?? 10));
  const maxArmor = hasStats ? Math.max(0, Number(overrides.maxArmor ?? norm.maxArmor ?? norm.armor ?? 0)) : 0;
  const armor = hasStats ? clamp(overrides.armor ?? norm.armor ?? maxArmor, 0, maxArmor) : 0;
  const maxResist = hasStats ? clamp(overrides.maxResistPct ?? norm.maxResistPct ?? norm.resistPct ?? 0, 0, 95) : 0;

  const rawMaxAmmo = Math.max(0, Number(norm.maxAmmo ?? norm.ammo ?? 0));
  const useAmmo = norm.useAmmo !== undefined ? Boolean(norm.useAmmo) : rawMaxAmmo > 0;
  const maxAmmo = useAmmo ? rawMaxAmmo : 0;
  const ammo = useAmmo ? clamp(Number(norm.ammo ?? maxAmmo), 0, maxAmmo) : 0;

  const rawMaxDur = Math.max(0, Number(norm.maxDurability ?? norm.durability ?? 0));
  const useDurability = norm.useDurability !== undefined ? Boolean(norm.useDurability) : rawMaxDur > 0;
  const maxDurability = useDurability ? rawMaxDur : 0;
  const durability = useDurability ? clamp(Number(norm.durability ?? maxDurability), 0, maxDurability) : 0;

  const rawMaxEnergy = Math.max(0, Number(overrides.maxEnergy ?? norm.maxEnergy ?? norm.energy ?? 0));
  const useEnergy = norm.useEnergy !== undefined ? Boolean(norm.useEnergy) : rawMaxEnergy > 0;
  const maxEnergy = useEnergy ? rawMaxEnergy : 0;
  const energy = useEnergy ? clamp(Number(overrides.energy ?? norm.energy ?? 0), 0, Math.max(maxEnergy, Number(overrides.energy ?? norm.energy ?? 0))) : 0;

  const basicRaw = norm.basicAttack || {
    id: "basic_attack",
    name: "기본 공격",
    apCost: 1,
    range: norm.range ?? 1,
    delivery: (norm.range ?? 1) > 1 ? "projectile" : "melee",
    hits: 1,
    damage: 0,
    damageScalePct: 100,
    effects: [],
  };
  const basicAttack = normalizeSkillRuntime({ ...basicRaw, isBasic: true, apCost: 1 }, 0);
  const immObj = Array.isArray(norm.immunities)
    ? norm.immunities.reduce((acc, k) => ({ ...acc, [k]: true }), {})
    : { ...(norm.immunities || {}) };

  const rawRevRule = merged.reviveRule || norm.reviveRule || {};
  const reviveRule = {
    enabled: Boolean(rawRevRule.enabled ?? false),
    useMaxRevives: Boolean(rawRevRule.useMaxRevives ?? false),
    maxRevives: Math.max(1, Number(rawRevRule.maxRevives ?? 2)),
    useDecayPerRevive: Boolean(rawRevRule.useDecayPerRevive ?? false),
    hpDecayPctPerRevive: clamp(Number(rawRevRule.hpDecayPctPerRevive ?? 20), 0, 90),
    atkDecayPctPerRevive: clamp(Number(rawRevRule.atkDecayPctPerRevive ?? 10), 0, 90),
  };

  const unit = {
    uid: overrides.uid || uidGen(side === "ally" ? "ally" : "enemy"),
    cardUid: overrides.cardUid || rawCard.uid || norm.uid || null,
    cardId: norm.id || rawCard.id || `card_${index}`,
    templateId: norm.templateId || rawCard.templateId || norm.id || null,
    name: overrides.name || norm.name || `전술 유닛 ${index + 1}`,
    icon: overrides.icon || norm.icon || (side === "ally" ? "🛡️" : "⚔️"),
    imageUrl: overrides.imageUrl || norm.imageUrl || norm.pngUrl || "",
    unitClass: overrides.unitClass || norm.unitClass || "fighter",
    side,
    controlSide: overrides.controlSide || side,
    isSkillCard,
    hasStats,
    isCommander: Boolean(overrides.isCommander || norm.isCommander || false),
    isShip: Boolean(overrides.isShip || false),
    ownerUid: overrides.ownerUid || null,
    hp,
    maxHp,
    atk,
    def,
    speed,
    stats: { hp, maxHp, atk, def, speed },
    armor,
    maxArmor,
    resistPct: hasStats ? clamp(overrides.resistPct ?? norm.resistPct ?? maxResist, 0, 95) : 0,
    maxResistPct: maxResist,
    radiation: hasStats ? clamp(overrides.radiation ?? norm.radiation ?? 0, 0, 100) : 0,
    radiationNoReviveThreshold: Number(norm.radiationNoReviveThreshold ?? 1),
    canRevive: norm.canRevive !== false && merged.canRevive !== false,
    reviveRule,
    reviveCount: 0,
    allSkillsBlockedTurns: 0,
    moveRange: Math.max(0, Number(overrides.moveRange ?? norm.moveRange ?? 4)),
    moveTrait: ((t) => (t === "flying" ? "fly" : t || "ground"))(overrides.moveTrait || norm.moveTrait || "ground"),
    apCostMove: Math.max(0, Number(overrides.apCostMove ?? norm.apCostMove ?? norm.apMoveCost ?? 1)),
    apMoveCost: Math.max(0, Number(overrides.apCostMove ?? norm.apCostMove ?? norm.apMoveCost ?? 1)),
    useAmmo,
    ammo,
    maxAmmo,
    useDurability,
    durability,
    maxDurability,
    useEnergy,
    energy,
    maxEnergy,
    basicAttack,
    skills: activeSkills,
    passives: passiveList,
    immunities: immObj,
    statuses: [],
    damageLogThisTurn: [],
    damageLogPrevTurn: [],
    vehicle: norm.vehicle ? JSON.parse(JSON.stringify(norm.vehicle)) : null,
    passengers: [],
    mountedVehicleUid: null,
    building: norm.building ? JSON.parse(JSON.stringify(norm.building)) : null,
    movedThisTurn: false,
    attackedThisTurn: false,
    skillUsedThisTurn: false,
    alive: true,
    isDead: false,
    x: -1,
    y: -1,
  };
  return syncUnitStats(unit);
}

function createRegularArmyTokens(army, side) {
  const mp = Math.max(10, Number(army?.manpower ?? 50));
  const count = mp >= 120 ? 2 : 1;
  const hpEach = clamp(Math.round(80 + mp * 0.6), 90, 260);
  const atkEach = clamp(Math.round(20 + mp * 0.1), 20, 48);
  const tokens = [];
  for (let i = 0; i < count; i++) {
    tokens.push(
      cardToBoardUnit(
        {
          id: `regular_infantry_${i}`,
          name: count > 1 ? `제국 정규 부대 ${i + 1}중대` : "제국 정규 부대",
          icon: side === "ally" ? "🛡️" : "⚔️",
          unitClass: "fighter",
          stats: { hp: hpEach, maxHp: hpEach, atk: atkEach, def: 8, speed: 10 },
          hp: hpEach,
          maxHp: hpEach,
          atk: atkEach,
          def: 8,
          armor: 25,
          maxArmor: 25,
          resistPct: 10,
          moveRange: 4,
          moveTrait: "ground",
          useAmmo: false,
          useDurability: false,
          basicAttack: {
            id: "regular_strike",
            name: "제식 돌격",
            apCost: 1,
            range: 1,
            delivery: "melee",
            hits: 1,
            damage: 0,
            damageScalePct: 100,
            effects: [],
          },
          skills: [
            {
              id: "shield_brace",
              name: "방진 전개",
              kind: "active",
              trigger: "onManual",
              apCost: 1,
              cooldown: 2,
              range: 0,
              delivery: "status_only",
              targetSelf: true,
              effects: [{ effectType: "resource_ops", type: "resource_ops", armorDelta: 25, chancePct: 100 }],
            },
          ],
        },
        side,
        i
      )
    );
  }
  return tokens;
}

function createShipBoardUnit(ship, side) {
  const isWarship = (ship?.type || "warship") === "warship";
  const maxHp = Math.max(100, Number(ship?.maxHp ?? ship?.hp ?? (isWarship ? 320 : 220)));
  const hp = clamp(Number(ship?.hp ?? maxHp), 1, maxHp);
  const atk = isWarship ? 42 : 20;
  return cardToBoardUnit(
    {
      id: ship?.id || uidGen("ship"),
      name: ship?.name || (isWarship ? "제국 전함" : "제국 수송선"),
      icon: isWarship ? "🚢" : "⛵",
      unitClass: "titan",
      stats: { hp, maxHp, atk, def: 15, speed: 8 },
      hp,
      maxHp,
      atk,
      def: 15,
      armor: isWarship ? 80 : 40,
      maxArmor: isWarship ? 80 : 40,
      resistPct: 15,
      moveRange: isWarship ? 4 : 5,
      moveTrait: "aquatic",
      useAmmo: false,
      useDurability: false,
      basicAttack: {
        id: "naval_broadside",
        name: isWarship ? "현측 함포 사격" : "경포 사격",
        apCost: 1,
        range: isWarship ? 5 : 3,
        delivery: "projectile",
        hits: isWarship ? 2 : 1,
        damage: 0,
        damageScalePct: 100,
        pierce: { terrainPierce: false },
        effects: [],
      },
      skills: isWarship
        ? [
            {
              id: "naval_barrage",
              name: "집중 포격",
              kind: "active",
              trigger: "onManual",
              apCost: 1,
              cooldown: 2,
              range: 6,
              aoeRadius: 1,
              delivery: "aoe_projectile",
              hits: 1,
              effects: [
                { effectType: "damage", type: "damage", damage: 34, damageScalePct: 110, chancePct: 100 },
                { effectType: "cc", type: "cc", ccType: "stagger", duration: 1, chancePct: 60 },
              ],
            },
          ]
        : [],
    },
    side,
    0,
    { isShip: true, moveTrait: "aquatic" }
  );
}

// ----------------------------------------------------------------------------
// 5. 초기 배치 로직
// ----------------------------------------------------------------------------
function isTileWalkableForUnit(tile, unit) {
  if (!tile) return false;
  const trait = unit?.moveTrait === "flying" ? "fly" : (unit?.moveTrait || "ground");
  if (trait === "fly" || trait === "phase") return true;
  const h = tile.height;
  const isHighWall = Boolean(tile.blocked || tile.wall || tile.type === "wall" || tile.type === "obstacle" || h === "high_wall");
  if (isHighWall) return false;
  const isWater = Boolean(tile.type === "water" || tile.isWater || tile.terrain === "water" || h === "water" || h === -1);
  if (trait === "aquatic") return isWater;
  if (isWater) return trait === "amphibious";
  if (h === "low_obstacle") return trait === "jump";
  return true;
}

function autoPlaceUnits(board, units, zoneName) {
  const mapAPI = getMapAPI();
  const w = board.width || DEFAULT_BOARD_W;
  const h = board.height || DEFAULT_BOARD_H;

  const preferred = [];
  const fallback = [];
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      const tile = getTileSafe(board, x, y);
      if (!tile) continue;
      if (tile.deployZone === zoneName) preferred.push({ x, y, tile });
      else if (zoneName === "ally" && x < Math.floor(w * 0.3)) fallback.push({ x, y, tile });
      else if (zoneName === "enemy" && x >= Math.floor(w * 0.7)) fallback.push({ x, y, tile });
    }
  }

  // 중앙 행 우선 정렬
  const midY = Math.floor(h / 2);
  const sortFn = (a, b) => {
    const dx = zoneName === "ally" ? b.x - a.x : a.x - b.x;
    if (Math.abs(a.y - midY) !== Math.abs(b.y - midY)) return Math.abs(a.y - midY) - Math.abs(b.y - midY);
    return dx;
  };
  preferred.sort(sortFn);
  fallback.sort(sortFn);

  const pool = preferred.length > 0 ? preferred : fallback;

  for (const unit of units) {
    let placed = false;
    for (const cand of pool) {
      if (getUnitAtSafe(board, cand.x, cand.y)) continue;
      if (!isTileWalkableForUnit(cand.tile, unit)) continue;
      if (mapAPI?.placeUnit) mapAPI.placeUnit(unit, cand.x, cand.y);
      else {
        unit.x = cand.x;
        unit.y = cand.y;
      }
      placed = true;
      break;
    }
    if (!placed) {
      // 최후 방어: 빈 타일 아무 곳이나 배치
      for (let x = 0; x < w && !placed; x++) {
        const cx = zoneName === "ally" ? x : w - 1 - x;
        for (let y = 0; y < h && !placed; y++) {
          if (getUnitAtSafe(board, cx, y)) continue;
          const tile = getTileSafe(board, cx, y);
          if (!tile || tile.wall || tile.blocked) continue;
          if (mapAPI?.placeUnit) mapAPI.placeUnit(unit, cx, y);
          else {
            unit.x = cx;
            unit.y = y;
          }
          placed = true;
        }
      }
    }
  }
}

// ----------------------------------------------------------------------------
// 6. 전투 로그 & AP 계산
// ----------------------------------------------------------------------------
function pushLog(text, kind = "sys") {
  const b = state.battle;
  if (!b) return;
  b.logs.unshift({
    round: b.round,
    side: b.activeSide,
    text,
    kind,
    ts: Date.now(),
  });
  if (b.logs.length > 120) b.logs.length = 120;
}

function computeSideMaxAp(side) {
  const b = state.battle;
  if (!b) return BASE_SHARED_AP;
  const units = getAllUnitsSafe(b.board, false);
  const actorCount = units.filter((u) => u.controlSide === side && !u.isSkillCard && u.unitClass !== "building").length;
  // 1 AP = 이동 1회(이동력 전체) / 공격 1회(전 타수) / 스킬 1회
  let total = Math.max(3, actorCount * 3);
  for (const u of units) {
    if (u.controlSide === side && u.unitClass === "building" && u.building?.supplyPerTurn) {
      total += Number(u.building.supplyPerTurn) || 0;
    }
  }
  if (side === "ally" && b.tileKey) {
    const popAPI = getPopAPI();
    if (popAPI?.getActiveSynergies) {
      try {
        const syns = popAPI.getActiveSynergies(b.tileKey) || [];
        const hasFortress = Array.isArray(syns)
          ? syns.some((s) => s === "military_fortress" || s?.id === "military_fortress")
          : Boolean(syns?.military_fortress);
        if (hasFortress) total += 2;
      } catch (_) {
        // ignore
      }
    }
  }
  return Math.max(3, total);
}

function getSideAp(side) {
  const b = state.battle;
  if (!b) return 0;
  return side === "ally" ? b.allyAp : b.enemyAp;
}

function setSideAp(side, val) {
  const b = state.battle;
  if (!b) return;
  const max = side === "ally" ? b.allyMaxAp : b.enemyMaxAp;
  const next = clamp(val, 0, Math.max(max, val));
  if (side === "ally") b.allyAp = next;
  else b.enemyAp = next;
}

function spendSideAp(side, amount) {
  setSideAp(side, Math.max(0, getSideAp(side) - Math.max(0, Number(amount) || 0)));
}

// ----------------------------------------------------------------------------
// 7. 전투 시작 (startCombat)
// ----------------------------------------------------------------------------
async function startCombat(payload = {}) {
  const core = getCore();
  const mapAPI = getMapAPI();
  const navalAPI = getNavalAPI();
  const worldAPI = getWorldAPI();

  if (!mapAPI?.createBoardState) {
    notify("전술 맵 엔진(TacticalMapAPI)이 아직 로드되지 않았습니다.", "error");
    return false;
  }

  const mode = payload.mode || (payload.isPvp ? "pvp" : payload.isSandbox ? "sandbox" : "real");
  const combatType = payload.combatType || "land"; // "land" | "river" | "naval"
  const terrain = payload.terrain || (combatType === "naval" ? "ocean" : combatType === "river" ? "river" : "plains");
  const applyRealOutcome = payload.applyRealOutcome !== undefined ? Boolean(payload.applyRealOutcome) : mode === "real" || mode === "pvp";

  // 1) 진입 검증
  if ((mode === "sandbox" || mode === "mock") && core?.state?.isDev !== true && !payload.allowNonDevTest) {
    notify("기본 AI 국가/모의전 테스트 배틀은 DEV 계정 전용입니다. 멀티플레이 교전을 이용하세요.", "warn");
    return false;
  }
  if (mode === "pvp" && core?.state?.isOutdated === true) {
    notify("클라이언트 버전이 구버전입니다. 새로고침 후 PvP에 참가하세요.", "error");
    return false;
  }

  let army = null;
  let ship = null;
  const attackerArmyId = payload.attackerArmyId || payload.armyId || null;
  const attackerShipId = payload.attackerShipId || payload.shipId || null;

  if (mode !== "sandbox") {
    if (attackerArmyId && navalAPI?.getArmyById) {
      army = navalAPI.getArmyById(attackerArmyId);
    }
    if (attackerShipId && navalAPI?.getShipById) {
      ship = navalAPI.getShipById(attackerShipId);
    }

    if (applyRealOutcome && combatType !== "naval") {
      const minMp = Number(army?.minWarManpower ?? payload.minWarManpower ?? 10);
      if (!army) {
        notify("출전할 아군 부대를 찾을 수 없습니다.", "error");
        return false;
      }
      if (army.isTrained !== true) {
        notify("훈련이 완료되지 않은 부대는 실전에 투입할 수 없습니다.", "error");
        return false;
      }
      if ((Number(army.manpower) || 0) < minMp) {
        notify(`병력이 부족합니다. (최소 ${minMp}명 필요)`, "error");
        return false;
      }
    }

    if (applyRealOutcome && combatType === "naval") {
      if (!ship || (Number(ship.hp) || 0) <= 0) {
        notify("출전 가능한 내구도의 아군 선박이 없습니다.", "error");
        return false;
      }
    }
  }

  // 2) 아군 유닛 구성 (군대 귀속 카드 엄격 적용)
  const allyUnits = [];
  if (mode === "sandbox") {
    const chosen = Array.isArray(payload.sandboxCards) && payload.sandboxCards.length > 0
      ? payload.sandboxCards
      : getPresetsList().slice(0, 4);
    chosen.forEach((c, idx) => allyUnits.push(cardToBoardUnit(c, "ally", idx)));
  } else {
    if (combatType === "naval" && ship) {
      allyUnits.push(createShipBoardUnit(ship, "ally"));
    }
    let assigned = [];
    if (!applyRealOutcome && Array.isArray(payload.mockAllyCards) && payload.mockAllyCards.length > 0) {
      // 모의전에서는 보유하지 않은 카드(DEV제작/프리셋 포함)도 자유 선택 가능
      assigned = payload.mockAllyCards;
    } else if (attackerArmyId && navalAPI?.getAssignedCards) {
      try {
        assigned = navalAPI.getAssignedCards(attackerArmyId) || [];
      } catch (_) {
        assigned = [];
      }
    }
    const isFreeMockDeck = !applyRealOutcome && Array.isArray(payload.mockAllyCards) && payload.mockAllyCards.length > 0;
    if (isFreeMockDeck) {
      assigned.forEach((card, idx) => allyUnits.push(cardToBoardUnit(card, "ally", idx)));
    } else if (assigned.length > 0) {
      const popAPI = window.PopBuildingAPI || null;
      const readyCards = assigned.filter((card) => {
        const cid = card?.uid || card?.id;
        if (popAPI?.isCardHospitalized?.(cid) || card?.isHospitalized) {
          notify(`[${card.name || cid}] 카드는 메인 병원에서 회복 중이라 출전할 수 없습니다.`, "warn");
          return false;
        }
        return true;
      });
      readyCards.forEach((card, idx) => allyUnits.push(cardToBoardUnit(card, "ally", idx)));
    } else if (combatType !== "naval" || army) {
      const regulars = createRegularArmyTokens(army || { manpower: 60 }, "ally");
      allyUnits.push(...regulars);
    }
  }

  if (allyUnits.length === 0) {
    allyUnits.push(...createRegularArmyTokens({ manpower: 60 }, "ally"));
  }

  // 3) 적군 유닛 구성
  const enemyUnits = [];
  if (Array.isArray(payload.enemyCards) && payload.enemyCards.length > 0) {
    payload.enemyCards.forEach((c, idx) => enemyUnits.push(cardToBoardUnit(c, "enemy", idx)));
  } else {
    let worldEnemy = null;
    if (payload.tileX !== undefined && payload.tileY !== undefined && worldAPI?.getEnemyAt) {
      try {
        worldEnemy = worldAPI.getEnemyAt(payload.tileX, payload.tileY);
      } catch (_) {
        worldEnemy = null;
      }
    }
    if (worldEnemy?.cards?.length) {
      worldEnemy.cards.forEach((c, idx) => enemyUnits.push(cardToBoardUnit(c, "enemy", idx)));
    } else {
      if (combatType === "naval") {
        enemyUnits.push(createShipBoardUnit({ name: "적 함대 전함", type: "warship", hp: 280, maxHp: 280 }, "enemy"));
      }
      const presets = getPresetsList();
      if (presets.length > 0) {
        const count = Math.min(Math.max(2, allyUnits.length), presets.length);
        for (let i = 0; i < count; i++) {
          const p = presets[i % presets.length];
          enemyUnits.push(
            cardToBoardUnit(p, "enemy", i, {
              name: `적 ${p.name || `부대 ${i + 1}`}`,
            })
          );
        }
      } else {
        enemyUnits.push(...createRegularArmyTokens({ manpower: 80 }, "enemy"));
      }
    }
  }

  // 4) 전술 그리드 보드 생성
  const seed = Number(payload.seed ?? Date.now());
  const useCompact = payload.boardPreset === "compact" || (mode === "sandbox" && payload.boardPreset !== "large");
  const boardW = Number(payload.boardWidth ?? (useCompact ? SANDBOX_BOARD_W : DEFAULT_BOARD_W));
  const boardH = Number(payload.boardHeight ?? (useCompact ? SANDBOX_BOARD_H : DEFAULT_BOARD_H));
  const fogEnabled =
    payload.fogEnabled !== undefined
      ? Boolean(payload.fogEnabled)
      : mode === "sandbox"
      ? false
      : true;
  const board = mapAPI.createBoardState({
    combatType,
    terrain,
    width: boardW,
    height: boardH,
    seed,
    fogEnabled,
  });

  if (mapAPI.setBoardState) mapAPI.setBoardState(board);

  autoPlaceUnits(board, allyUnits, "ally");
  autoPlaceUnits(board, enemyUnits, "enemy");

  const roomId = payload.roomId || `room_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const tileKey =
    payload.tileKey ||
    (payload.tileX !== undefined && payload.tileY !== undefined ? tileKeyOf(payload.tileX, payload.tileY) : null);

  const initialAllyTotalHp = allyUnits.reduce((acc, u) => acc + (u.hp || 0), 0);
  const shipUnit = allyUnits.find((u) => u.isShip);
  state.lastStartPayload = { ...payload };

  // 사령관 초기 지정 (전투 시작 전 payload.commanderCardId / commanderUnitUid 지원)
  let allyCommanderUid = null;
  if (payload.commanderUnitUid || payload.commanderCardId) {
    const matchAlly = allyUnits.find(
      (u) =>
        !u.isSkillCard &&
        ((payload.commanderUnitUid && u.uid === payload.commanderUnitUid) ||
          (payload.commanderCardId && (u.cardId === payload.commanderCardId || u.templateId === payload.commanderCardId)))
    );
    if (matchAlly) {
      matchAlly.isCommander = true;
      allyCommanderUid = matchAlly.uid;
    }
  }
  let enemyCommanderUid = null;
  if (payload.enemyCommanderCardId) {
    const matchEnemy = enemyUnits.find(
      (u) =>
        !u.isSkillCard &&
        (u.cardId === payload.enemyCommanderCardId || u.templateId === payload.enemyCommanderCardId)
    );
    if (matchEnemy) {
      matchEnemy.isCommander = true;
      enemyCommanderUid = matchEnemy.uid;
    }
  }

  state.battle = {
    roomId,
    mode,
    combatType,
    terrain,
    applyRealOutcome,
    attackerArmyId,
    attackerShipId,
    defenderArmyId: payload.defenderArmyId || null,
    allyCommanderUid,
    enemyCommanderUid,
    tileKey,
    tileX: payload.tileX ?? null,
    tileY: payload.tileY ?? null,
    phase: mode === "sandbox" ? "battle" : "deploy",
    round: 1,
    activeSide: "ally",
    turnApi: {
      ally: createEmptyTurnApi(),
      enemy: createEmptyTurnApi(),
    },
    allyAp: BASE_SHARED_AP,
    allyMaxAp: BASE_SHARED_AP,
    enemyAp: BASE_SHARED_AP,
    enemyMaxAp: BASE_SHARED_AP,
    board,
    selectedUnitUid: allyUnits[0]?.uid || null,
    targeting: null,
    reachableMap: new Map(),
    quickEnemySet: new Set(),
    reviveModal: null,
    graveyardOpen: false,
    manualEnemyControl: Boolean(
      payload.manualEnemyControl !== undefined ? payload.manualEnemyControl : mode === "sandbox"
    ),
    aiBusy: false,
    logs: [],
    rngRolls: [],
    activeDurations: [],
    initialAllyTotalHp,
    initialShipHp: shipUnit ? shipUnit.hp : 0,
    initialEnemyCount: enemyUnits.length,
    combatStats: { totalDamage: 0, totalHits: 0, kills: 0 },
    outcome: null,
    seed,
    fogEnabled: board.fogEnabled !== false,
  };

  state.battle.allyMaxAp = computeSideMaxAp("ally");
  state.battle.allyAp = state.battle.allyMaxAp;
  state.battle.enemyMaxAp = computeSideMaxAp("enemy");
  state.battle.enemyAp = state.battle.enemyMaxAp;

  pushLog(
    mode === "sandbox"
      ? `🔥 즉시 교전 개시! (${boardW}×${boardH}) — 아군 ${allyUnits.length}기 vs 적군 ${enemyUnits.length}기 (유저당 턴당 이동 1 · 공격 1 · 스킬 1 / 스킬카드 독립 작동)`
      : `전투 개시 준비 (${combatType.toUpperCase()} / ${terrain}) — 아군 ${allyUnits.length}기 vs 적군 ${enemyUnits.length}기`,
    "sys"
  );

  if (core?.savePlayerPatch) {
    try {
      await core.savePlayerPatch({
        combat: { activeRoomId: roomId, inCombat: true, combatType, mode },
      });
    } catch (_) {
      // non-fatal
    }
  }

  if (core?.switchTab && core.state?.activeTab !== "tactical") {
    core.switchTab("tactical");
  }

  if (mapAPI.recomputeFog) mapAPI.recomputeFog();
  renderAll(true);
  return true;
}

// ----------------------------------------------------------------------------
// 8. 상태이상 / CC / 면역 / 조건 판정 헬퍼
// ----------------------------------------------------------------------------
function getStatuses(unit, type) {
  if (!unit || !Array.isArray(unit.statuses)) return [];
  return type ? unit.statuses.filter((s) => s.type === type) : unit.statuses;
}

function hasCC(unit, ccType) {
  return getStatuses(unit, "cc").some((s) => s.ccType === ccType && (s.remainingTurns ?? 1) > 0);
}

function isImmunityBlocked(unit, key) {
  if (!unit?.immunities || !key) return false;
  if (Array.isArray(unit.immunities)) return unit.immunities.includes(key);
  return Boolean(unit.immunities[key]);
}

function getEffectiveApForUnit(unit) {
  const b = state.battle;
  if (!b || !unit) return 0;
  const sideAp = getSideAp(unit.controlSide);
  if (unit.isSkillCard) {
    const physics = getPhysicsAPI();
    if (physics?.getSkillCardActionCost) {
      const check = physics.getSkillCardActionCost(unit, 1);
      if (check && check.separateApCost > 0 && unit.separateAp !== undefined) {
        return Number(unit.separateAp) || 0;
      }
    }
  }
  return sideAp;
}

function getEffectiveSkillCosts(unit, actionDef) {
  const mode = actionDef?.usageLimitMode || "none";
  const uses = Math.max(0, Number(actionDef?.usesCount || 0));
  const baseEnergy = actionDef?.useEnergy !== false ? Math.max(0, Number(actionDef?.energyCost ?? 0)) : 0;
  const baseHp = Math.max(0, Number(actionDef?.hpCost ?? 0));
  const baseCd = Math.max(0, Number(actionDef?.cooldown ?? 0));

  if (mode === "repeat") {
    return {
      mode,
      uses,
      energyCost: baseEnergy + Math.max(0, Number(actionDef?.repeatEnergyStep ?? 0)) * uses,
      hpCost: baseHp + Math.round((unit?.maxHp || 100) * ((Math.max(0, Number(actionDef?.repeatHpPctStep ?? 0)) * uses) / 100)),
      nextCooldown: baseCd + Math.max(0, Number(actionDef?.repeatCooldownStep ?? 1)) * uses,
    };
  }
  if (mode === "block") {
    const blockTurns = Math.max(0, Number(actionDef?.blockCooldownTurns ?? 0));
    return {
      mode,
      uses,
      energyCost: baseEnergy,
      hpCost: baseHp,
      nextCooldown: Math.max(baseCd, blockTurns),
    };
  }
  return { mode: "none", uses, energyCost: baseEnergy, hpCost: baseHp, nextCooldown: baseCd };
}

function checkActionAvailability(unit, actionDef) {
  const b = state.battle;
  if (!b || !unit || !unit.alive) return { ok: false, reason: "유닛 행동 불가" };
  if (b.phase !== "battle") return { ok: false, reason: "배치 단계" };
  if (unit.controlSide !== b.activeSide) return { ok: false, reason: "상대 턴" };

  if (hasCC(unit, "chain")) return { ok: false, reason: "사슬 속박(행동 불가)" };
  if (hasCC(unit, "stagger")) return { ok: false, reason: "경직(행동 정지)" };
  // 탈것 탑승 중에는 탈것의 일반 공격만 가능, 주인은 스킬만 사용 가능
  if (unit.ridingVehicleUid && actionDef.isBasic) {
    return { ok: false, reason: "탑승 중에는 탈것의 일반 공격만 가능 (주인은 스킬만 사용 가능)" };
  }
  if (unit.chargingState) {
    const cs = unit.chargingState;
    const minReq = Number(cs.minTurns ?? 1);
    const curChg = Number(cs.chargedTurns ?? (cs.ready ? minReq : 0));
    if (cs.skillId === actionDef.id && (cs.ready || curChg >= minReq)) {
      // 최소 차징 턴 이상 모았으면 언제든 발사 가능
    } else if (cs.skillId === actionDef.id) {
      return { ok: false, reason: `⚡ 차징 부족 (${curChg}/${minReq}턴 이상 필요 · [차징] 버튼으로 모으세요)` };
    } else if (!actionDef.isBasic && cs.requirement === "consume_skill") {
      return { ok: false, reason: `⚡ [${cs.skillName}] 차징 중 (스킬 API 소모)` };
    } else if (actionDef.isBasic && cs.requirement === "consume_attack") {
      return { ok: false, reason: `⚡ [${cs.skillName}] 차징 중 (공격 API 소모)` };
    } else if (cs.requirement === "consume_all") {
      return { ok: false, reason: `⚡ [${cs.skillName}] 차징 중 (모든 API 소모)` };
    }
  } else if (!actionDef.isBasic && actionDef.useCharge) {
    const minReq = Math.max(0, Number(actionDef.chargeMinTurns ?? Math.min(1, Number(actionDef.chargeMaxTurns ?? actionDef.chargeTurns ?? 1))));
    if (minReq > 0) {
      return { ok: false, reason: `⚡ 최소 ${minReq}턴 차징 후 발사 가능 (아래 [차징] 버튼 클릭)` };
    }
  }
  if (actionDef.isBasic && hasCC(unit, "disarm")) return { ok: false, reason: "무장해제(공격 불가)" };
  if (!unit.isSkillCard && !actionDef.isBasic && hasCC(unit, "silence")) return { ok: false, reason: "침묵(스킬 불가)" };
  const restr = isSkillBannedByRestriction(unit, actionDef);
  if (restr.blocked) return { ok: false, reason: restr.reason };
  if (!actionDef.isBasic && (unit.allSkillsBlockedTurns || 0) > 0) {
    return { ok: false, reason: `장기 스킬 블록 중 (${unit.allSkillsBlockedTurns}턴 남음)` };
  }

  const sideApi = getSideTurnApi(unit.controlSide);
  if (actionDef.isBasic) {
    if (unit.isSkillCard) {
      if (unit.attackedThisTurn) return { ok: false, reason: "이번 턴 스킬카드 공격 완료 (독립 1회)" };
    } else if (unit.attackedThisTurn) {
      return { ok: false, reason: "이 유닛은 이번 턴 공격 불가/완료 상태입니다." };
    } else if (sideApi.attackUsed) {
      return { ok: false, reason: "이번 턴 유저 공격 API(1회)를 이미 사용했습니다." };
    }
  } else {
    if (unit.isSkillCard) {
      if (unit.skillUsedThisTurn) return { ok: false, reason: "이번 턴 스킬카드 스킬 완료 (독립 1회)" };
    } else if (unit.skillUsedThisTurn) {
      return { ok: false, reason: "이 유닛은 이번 턴 스킬 불가/완료 상태입니다." };
    } else if (sideApi.skillUsed) {
      return { ok: false, reason: "이번 턴 유저 스킬 API(1회)를 이미 사용했습니다." };
    }
  }
  if ((actionDef.cooldownLeft || 0) > 0) return { ok: false, reason: `쿨타임 ${actionDef.cooldownLeft}턴` };

  const lim = getEffectiveSkillCosts(unit, actionDef);
  if (!actionDef.isBasic && lim.mode === "repeat") {
    const rMax = Number(actionDef.repeatMaxUses ?? 0);
    if (rMax > 0 && lim.uses >= rMax) {
      return { ok: false, reason: `반복형 제한 도달 (${lim.uses}/${rMax}회)` };
    }
  }
  if (!actionDef.isBasic && lim.mode === "block") {
    const bMax = Math.max(1, Number(actionDef.blockMaxUses ?? 1));
    if (lim.uses >= bMax) {
      return { ok: false, reason: `단일·블록형 횟수 소진 (${lim.uses}/${bMax}회)` };
    }
  }

  // 종속 스킬카드는 공용 AP나 본체 슬롯을 쓰지 않고 독립적으로 작동(1회성 소환 옵션만 예외 체크)
  if (unit.isSkillCard && unit.costMode === "one_time_free" && unit.oneTimeUsed) {
    return { ok: false, reason: "1회성 스킬카드 이미 작동 완료" };
  }

  const usesAmmo = Boolean(unit.useAmmo && unit.maxAmmo > 0);
  const ammoCost = Number(actionDef.ammoCost ?? 0);
  if (usesAmmo && actionDef.useAmmo !== false && ammoCost > 0 && unit.ammo < ammoCost) {
    return { ok: false, reason: `탄창 부족 (${unit.ammo}/${ammoCost} 필요)` };
  }

  // 내구도 규칙: 카드가 내구도를 사용하는 경우, 0이 되면 일반 공격 불가!
  // 스킬은 해당 스킬에 내구도 설정(useDurability)이 켜져 있을 때만 체크합니다.
  const cardUsesDur = Boolean(unit.useDurability && unit.maxDurability > 0);
  const durCost = Number(actionDef.durabilityCost ?? 0);
  if (actionDef.isBasic && cardUsesDur && unit.durability <= 0) {
    return { ok: false, reason: "내구도 고갈 (일반 공격 불가)" };
  }
  const actionChecksDur = cardUsesDur && (actionDef.useDurability === true || durCost > 0);
  if (actionChecksDur && durCost > 0 && unit.durability < durCost) {
    return { ok: false, reason: `내구도 부족 (${unit.durability}/${durCost} 필요)` };
  }

  if (lim.energyCost > 0 && (unit.energy || 0) < lim.energyCost) {
    return { ok: false, reason: `에너지 부족 (${unit.energy || 0}/${lim.energyCost} 필요 · 서포터/발전소 주입 필요)` };
  }

  if (lim.hpCost > 0 && unit.hp <= lim.hpCost) {
    return { ok: false, reason: `HP 부족 (${lim.hpCost} 초과 필요)` };
  }

  // 전턴 피해 반사 전용 스킬(duration=0 즉시형)은 사망 시(위에서 차단됨) 또는 전턴 해당 피해가 0이면 사용 불가
  // duration > 0 인 기간제 반사 버프형은 언제든 시전 가능
  if (!actionDef.isBasic && Array.isArray(actionDef.effects) && actionDef.effects.length > 0) {
    const reflectEffs = actionDef.effects.filter(
      (e) => (e?.effectType || e?.type) === "reflect_prev_turn" && Number(e?.duration ?? e?.turns ?? 0) <= 0
    );
    const hasTempReflect = actionDef.effects.some(
      (e) => (e?.effectType || e?.type) === "reflect_prev_turn" && Number(e?.duration ?? e?.turns ?? 0) > 0
    );
    const hasOtherPrimary =
      hasTempReflect ||
      Number(actionDef.damage || 0) > 0 ||
      actionDef.effects.some((e) => {
        const t = e?.effectType || e?.type;
        return t && t !== "reflect_prev_turn" && !["armor_break", "resist_break", "pierce_rule", "range_mod"].includes(t);
      });
    if (reflectEffs.length > 0 && !hasOtherPrimary) {
      const anyReflectable = reflectEffs.some((ef) => computeReflectableDamage(unit, ef).total > 0);
      if (!anyReflectable) {
        return { ok: false, reason: "전턴에 입은 해당 종류의 피해가 없어 반사 불가" };
      }
    }
  }

  const schema = getSchema();
  if (Array.isArray(actionDef.conditions) && actionDef.conditions.length > 0 && schema?.evaluateConditions) {
    const allUnits = getAllUnitsSafe(b.board, false);
    const allies = allUnits.filter((u) => u.controlSide === unit.controlSide);
    const enemies = allUnits.filter((u) => u.controlSide !== unit.controlSide);
    const ctx = { ...buildConditionContext(unit, null, actionDef), units: allUnits, allies, enemies };
    try {
      const evalRes = schema.evaluateConditions(actionDef.conditions, ctx);
      const passed = typeof evalRes === "boolean" ? evalRes : Boolean(evalRes?.passed ?? true);
      if (!passed) return { ok: false, reason: "발동 조건 미충족" };
    } catch (_) {
      // ignore evaluation errors
    }
  }

  return { ok: true, reason: "" };
}

function buildConditionContext(caster, target, actionDef) {
  const b = state.battle;
  return {
    caster,
    unit: caster,
    attacker: caster,
    target,
    defender: target,
    skill: actionDef,
    board: b?.board,
    round: b?.round || 1,
    activeSide: b?.activeSide || "ally",
    allyAp: b?.allyAp || 0,
    enemyAp: b?.enemyAp || 0,
    tile: caster ? getTileSafe(b?.board, caster.x, caster.y) : null,
  };
}

// ----------------------------------------------------------------------------
// 9. 이동 & 충돌 처리
// ----------------------------------------------------------------------------
function checkZoneTriggerAtTile(unit, x, y) {
  const b = state.battle;
  if (!b || !unit || !unit.alive) return { hit: false };
  const tile = getTileSafe(b.board, x, y);
  const zone = tile?.zone;
  if (!zone) return { hit: false };
  if (zone.ownerSide === unit.controlSide && !(zone.damage > 0 && zone.affectsAlly)) {
    return { hit: false };
  }
  let hit = false;
  if (zone.damage > 0) {
    applyDamagePipelineToUnit(null, unit, { id: "zone", name: zone.name || "장판" }, {
      type: "damage",
      effectType: "damage",
      power: zone.damage,
      flatDamage: zone.damage,
    }, 50);
    hit = true;
  }
  if (zone.heal > 0 && zone.ownerSide === unit.controlSide) {
    applyHealPipelineToUnit(null, unit, zone.heal, false);
    hit = true;
  }
  if (zone.radiation > 0) {
    unit.radiation = clamp((unit.radiation || 0) + zone.radiation, 0, 100);
    hit = true;
  }
  if (hit) {
    pushLog(`⚠️ [이동 중 장판 밟음] ${unit.name} → (${x}, ${y}) [${zone.name || zone.zoneType || "장판"}] 발동!`, "status");
  }
  return { hit };
}

function checkProjectileInterceptAtTile(unit, x, y) {
  const b = state.battle;
  const mapAPI = getMapAPI();
  const physics = getPhysicsAPI();
  if (!b || !unit || !unit.alive || !Array.isArray(b.board?.flyingProjectiles) || b.board.flyingProjectiles.length === 0) {
    return { hitCount: 0, shouldStop: false };
  }
  let hitCount = 0;
  let shouldStop = false;

  for (const proj of b.board.flyingProjectiles) {
    if (!proj || proj.resolved) continue;
    if (proj.casterUid === unit.uid) continue;
    if (proj.delivery === "aoe_heal_projectile" && unit.controlSide !== proj.controlSide) continue;
    if (Array.isArray(proj.hitUids) && proj.hitUids.includes(unit.uid)) continue;
    if (proj.curX !== x || proj.curY !== y) continue;

    if (!Array.isArray(proj.hitUids)) proj.hitUids = [];
    proj.hitUids.push(unit.uid);
    hitCount += 1;

    const pierce = proj.pierce || {};
    const soulPierce = Boolean(pierce.soulPierce || pierce.absolutePierce);
    const rawCaster = getUnitByUidSafe(b.board, proj.casterUid) || {
      uid: proj.casterUid,
      name: proj.casterName || "투사체",
      controlSide: proj.controlSide,
      side: proj.controlSide,
      atk: proj.casterAtk || 0,
      stats: { atk: proj.casterAtk || 0 },
      alive: false,
    };
    const caster =
      proj.redirected && Number(proj.casterAtk || 0) > Number(rawCaster.atk || 0)
        ? {
            ...rawCaster,
            atk: Number(proj.casterAtk),
            stats: { ...(rawCaster.stats || {}), atk: Number(proj.casterAtk) },
          }
        : rawCaster;

    let targets = [unit];
    let affectedTiles = [{ x, y }];
    if (proj.delivery !== "projectile") {
      affectedTiles = physics?.computeAoeTiles
        ? physics.computeAoeTiles(b.board, proj.originX, proj.originY, x, y, proj.aoeRadius, proj.aoeShape)
        : [{ x, y }];
      targets = collectUnitsOnTiles(b.board, affectedTiles);
      if (!targets.some((t) => t.uid === unit.uid)) targets.push(unit);
      if (proj.delivery === "aoe_heal_projectile") {
        targets = targets.filter((u) => u.controlSide === proj.controlSide);
      }
    }

    if (!soulPierce || proj.delivery !== "projectile") {
      proj.resolved = true;
    }

    mapAPI?.flashImpact?.({ x, y, color: proj.color || "#f59e0b", isHeavy: proj.delivery !== "projectile" });
    mapAPI?.showFloatingText?.(x, y, "투사체 충돌!", "dmg");
    pushLog(`💥 [이동 중 투사체 피격!] ${unit.name}이(가) (${x}, ${y})에서 비행 중인 [${proj.actionDef?.name || "투사체"}]와 충돌!`, "dmg");

    resolveActionImpactAndEffects(caster, proj.actionDef, x, y, x, y, targets, affectedTiles, proj.rngRoll, {
      dmgBoostMult: proj.dmgBoostMult || 1,
      syncImpact: true,
    });

    if (!unit.alive || hasCC(unit, "chain") || hasCC(unit, "stagger")) {
      shouldStop = true;
      break;
    }
    if (!soulPierce) {
      shouldStop = true;
      break;
    }
  }

  if (hitCount > 0) {
    b.board.flyingProjectiles = b.board.flyingProjectiles.filter((p) => p && !p.resolved);
  }
  return { hitCount, shouldStop };
}

// ----------------------------------------------------------------------------
// 9-B. 공간 포탈 구역 (A ↔ B 연결, 지정 턴까지 유지, 유닛/투사체/스킬 통과)
// ----------------------------------------------------------------------------
function isPortalActive(portal, board) {
  if (!portal) return false;
  const curTurn = Number(state.battle?.turn || board?.turn || 1);
  if (portal.untilTurn > 0 && curTurn > portal.untilTurn) return false;
  if (portal.turnsLeft !== undefined && portal.turnsLeft <= 0) return false;
  return true;
}

function getBoardPortalRegistry(board) {
  if (!board) return {};
  if (!board.portals || typeof board.portals !== "object") board.portals = {};
  return board.portals;
}

function findPortalExitTile(board, x, y, skipPairId = null, passKind = "unit", moverUnit = null) {
  if (!board) return null;
  const tile = getTileSafe(board, x, y);
  const p = tile?.portal;
  if (!p || !isPortalActive(p, board)) return null;
  if (skipPairId && p.pairId === skipPairId) return null;
  if (passKind === "unit" && p.allowUnits === false) return null;
  if (passKind === "projectile" && p.allowProjectiles === false) return null;
  if (passKind === "skill" && p.allowSkills === false) return null;

  const registry = getBoardPortalRegistry(board);
  const pair = registry[p.pairId];
  if (!pair || !isPortalActive(pair, board)) return null;
  if (!pair.bidirectional && p.label === "B") return null;

  const exitTiles = p.label === "A" ? pair.tilesB : pair.tilesA;
  if (!Array.isArray(exitTiles) || exitTiles.length === 0) return null;

  // 유닛 통과 시 빈 타일 우선, 투사체/스킬은 중심(첫 타일) 우선
  if (passKind === "unit") {
    const empty = exitTiles.find((pt) => {
      const t = getTileSafe(board, pt.x, pt.y);
      if (!t || getUnitAtSafe(board, pt.x, pt.y)) return false;
      return moverUnit ? isTileWalkableForUnit(t, moverUnit) : (t.height !== "high_wall" && t.height !== "water");
    });
    if (empty) return { x: empty.x, y: empty.y, pairId: p.pairId, fromLabel: p.label, toLabel: p.label === "A" ? "B" : "A", name: pair.name };
    return null;
  }
  const primary = exitTiles.find((pt) => getTileSafe(board, pt.x, pt.y)) || exitTiles[0];
  return { x: primary.x, y: primary.y, pairId: p.pairId, fromLabel: p.label, toLabel: p.label === "A" ? "B" : "A", name: pair.name };
}

function collectPortalAreaTiles(board, cx, cy, radius = 0, shape = "circle") {
  const r = Math.max(0, Math.min(3, Math.trunc(Number(radius || 0))));
  const out = [];
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (!getTileSafe(board, nx, ny)) continue;
      if (shape === "cross" && dx !== 0 && dy !== 0) continue;
      if (shape === "circle" && Math.abs(dx) + Math.abs(dy) > r) continue;
      out.push({ x: nx, y: ny });
    }
  }
  return out.length > 0 ? out : (getTileSafe(board, cx, cy) ? [{ x: cx, y: cy }] : []);
}

function createPortalPair(board, caster, ax, ay, bx, by, eff = {}) {
  if (!board) return null;
  const w = Number(board.width || 16);
  const h = Number(board.height || 16);
  const clampX = (v) => clamp(Math.trunc(Number(v || 0)), 0, Math.max(0, w - 1));
  const clampY = (v) => clamp(Math.trunc(Number(v || 0)), 0, Math.max(0, h - 1));
  const safeAx = clampX(ax);
  const safeAy = clampY(ay);
  const safeBx = clampX(bx);
  const safeBy = clampY(by);
  if (safeAx === safeBx && safeAy === safeBy) return null;

  const pairId = uidGen("portal");
  const curTurn = Number(state.battle?.turn || 1);
  const untilInput = Math.trunc(Number(eff.portalUntilTurn || 0));
  const duration = untilInput > 0 ? Math.max(1, untilInput - curTurn + 1) : Math.max(1, Math.trunc(Number(eff.portalDuration || 4)));
  const untilTurn = untilInput > 0 ? untilInput : curTurn + duration - 1;
  const radius = Math.max(0, Math.min(3, Math.trunc(Number(eff.portalRadius || 0))));
  const shape = eff.portalShape === "cross" ? "cross" : "circle";
  const tilesA = collectPortalAreaTiles(board, safeAx, safeAy, radius, shape);
  const tilesB = collectPortalAreaTiles(board, safeBx, safeBy, radius, shape);

  const pair = {
    pairId,
    name: String(eff.portalName || "공간 포탈"),
    ownerSide: caster?.controlSide || "ally",
    turnsLeft: duration,
    untilTurn,
    bidirectional: eff.portalBidirectional !== false,
    allowUnits: eff.portalAllowUnits !== false,
    allowProjectiles: eff.portalAllowProjectiles !== false,
    allowSkills: eff.portalAllowSkills !== false,
    tilesA,
    tilesB,
    centerA: { x: safeAx, y: safeAy },
    centerB: { x: safeBx, y: safeBy },
  };
  getBoardPortalRegistry(board)[pairId] = pair;

  const attach = (tiles, label) => {
    for (const pt of tiles) {
      const t = getTileSafe(board, pt.x, pt.y);
      if (!t) continue;
      t.portal = {
        pairId,
        label,
        name: pair.name,
        ownerSide: pair.ownerSide,
        turnsLeft: pair.turnsLeft,
        untilTurn: pair.untilTurn,
        bidirectional: pair.bidirectional,
        allowUnits: pair.allowUnits,
        allowProjectiles: pair.allowProjectiles,
        allowSkills: pair.allowSkills,
      };
    }
  };
  attach(tilesA, "A");
  attach(tilesB, "B");
  pushLog(`🌀 [포탈 생성] ${pair.name}: A(${safeAx},${safeAy}) ↔ B(${safeBx},${safeBy}) · ${duration}턴 유지 (${untilTurn}턴 종료)`, "sys");
  return pair;
}

function tickPortalsForSide(side) {
  const b = state.battle;
  if (!b?.board?.portals) return;
  const registry = b.board.portals;
  let changed = false;
  for (const pairId of Object.keys(registry)) {
    const pair = registry[pairId];
    if (!pair) {
      delete registry[pairId];
      continue;
    }
    if (side && pair.ownerSide && pair.ownerSide !== side) continue;
    pair.turnsLeft = Math.max(0, Number(pair.turnsLeft || 0) - 1);
    const expired = pair.turnsLeft <= 0 || (pair.untilTurn > 0 && Number(b.turn || 1) > pair.untilTurn);
    for (const pt of [...(pair.tilesA || []), ...(pair.tilesB || [])]) {
      const t = getTileSafe(b.board, pt.x, pt.y);
      if (!t?.portal || t.portal.pairId !== pairId) continue;
      if (expired) t.portal = null;
      else t.portal.turnsLeft = pair.turnsLeft;
    }
    if (expired) {
      delete registry[pairId];
      pushLog(`🌀 [포탈 소멸] ${pair.name} (A:${pair.centerA?.x},${pair.centerA?.y} ↔ B:${pair.centerB?.x},${pair.centerB?.y})`, "status");
    }
    changed = true;
  }
  if (changed) getMapAPI()?.render?.();
}

function buildPortalContinuedPath(board, exitX, exitY, dirX, dirY, remainingSteps) {
  const path = [{ x: exitX, y: exitY }];
  const steps = Math.max(1, Number(remainingSteps || 1));
  const stepX = dirX === 0 && dirY === 0 ? 1 : Math.sign(dirX);
  const stepY = dirX === 0 && dirY === 0 ? 0 : Math.sign(dirY);
  let cx = exitX;
  let cy = exitY;
  for (let i = 0; i < steps; i++) {
    const nx = cx + stepX;
    const ny = cy + stepY;
    if (!getTileSafe(board, nx, ny)) break;
    cx = nx;
    cy = ny;
    path.push({ x: cx, y: cy });
  }
  return path;
}

function handleStandardMove(unit, destX, destY) {
  const b = state.battle;
  const physics = getPhysicsAPI();
  const mapAPI = getMapAPI();
  if (!b || !unit || !unit.alive || !physics) return false;

  const sideApi = getSideTurnApi(unit.controlSide);
  if (unit.isSkillCard) {
    if (unit.movedThisTurn) {
      notify("이번 턴 스킬카드 독립 이동을 이미 사용했습니다.", "warn");
      return false;
    }
  } else if (unit.movedThisTurn) {
    notify("이 유닛은 이번 턴 이동 불가/완료 상태입니다.", "warn");
    return false;
  } else if (sideApi.moveUsed) {
    notify("이번 턴 유저 이동 API(1회)를 이미 사용했습니다.", "warn");
    return false;
  }
  if (hasCC(unit, "chain") || hasCC(unit, "stagger") || physics.isUnitImmobile?.(unit)) {
    notify("이동 불가 상태입니다.", "warn");
    return false;
  }

  let interceptedByProj = false;
  let usedPortalPairId = null;
  const res = physics.executeStandardMove(b.board, unit.uid, destX, destY, {
    availableAp: 99,
    skipCostCheck: true,
    onCollisionDamage: (col) => applyCollisionEntry(unit, col),
    onStep: ({ to }) => {
      const projHit = checkProjectileInterceptAtTile(unit, to.x, to.y);
      if (projHit.hitCount > 0) {
        interceptedByProj = true;
        if (projHit.shouldStop) return { stop: true, reason: "projectile_intercept" };
      }
      if (!unit.alive) return { stop: true, reason: "dead" };
      checkZoneTriggerAtTile(unit, to.x, to.y);
      if (!unit.alive || hasCC(unit, "chain") || hasCC(unit, "stagger")) {
        return { stop: true, reason: !unit.alive ? "dead" : "zone_cc" };
      }
      const exit = findPortalExitTile(b.board, to.x, to.y, usedPortalPairId, "unit", unit);
      if (exit) {
        usedPortalPairId = exit.pairId;
        const wdx = exit.x - to.x;
        const wdy = exit.y - to.y;
        if (physics.safeMoveUnit) physics.safeMoveUnit(b.board, unit, exit.x, exit.y);
        else { unit.x = exit.x; unit.y = exit.y; }
        if (physics.processHookedTow && (wdx !== 0 || wdy !== 0)) {
          physics.processHookedTow(b.board, unit.uid, wdx, wdy, {
            onCollisionDamage: (col) => applyCollisionEntry(unit, col),
          });
        }
        mapAPI?.showFloatingText?.(exit.x, exit.y, `포탈 ${exit.fromLabel}→${exit.toLabel}!`, "info");
        pushLog(`🌀 [유닛 포탈 통과] ${unit.name}: (${to.x},${to.y}) → (${exit.x},${exit.y}) [${exit.name}]`, "sys");
        return { stop: true, reason: "portal_warp" };
      }
      return { stop: false };
    },
  });

  if (!res || res.ok === false) {
    if (res?.reason) notify(res.reason, "warn");
    return false;
  }

  unit.movedThisTurn = true;
  if (!unit.isSkillCard) {
    sideApi.moveUsed = true;
  }

  // 충돌 피해 정산
  if (Array.isArray(res.collisions) && res.collisions.length > 0) {
    res.collisions.forEach((c) => applyCollisionEntry(unit, c));
  }
  if (mapAPI?.setHookLinks && b.board.hookLinks) {
    mapAPI.setHookLinks(b.board.hookLinks);
  }

  const stepCount = Array.isArray(res.path) ? Math.max(0, res.path.length - 1) : 0;
  const pathStr = Array.isArray(res.path) && res.path.length > 1
    ? res.path.map((p) => `(${p.x},${p.y})`).join("→")
    : `(${unit.x},${unit.y})`;

  mapAPI?.flashMovePath?.(res.path || [], interceptedByProj ? "#ef4444" : "#38bdf8");
  playSfx("move");
  if (unit.isSkillCard) {
    pushLog(`✨ [스킬카드 작동] ${unit.name} 한 칸씩 독립 이동 (${stepCount}칸): ${pathStr}${res.stoppedEarly ? " [중간 정지]" : ""}`, "sys");
  } else {
    pushLog(`🥾 ${unit.name} 한 칸씩 이동 (${stepCount}칸): ${pathStr}${res.stoppedEarly ? " [중간 정지]" : ""} [이동 API 사용]`, "sys");
  }
  if (unit.alive) {
    triggerPassives(unit, "onMove", { fromX: res.from?.x ?? unit.x, fromY: res.from?.y ?? unit.y, toX: unit.x, toY: unit.y });
  }

  if (mapAPI?.recomputeFog) mapAPI.recomputeFog();
  if (mapAPI?.render) mapAPI.render();
  refreshUnitSelectionHighlights();
  checkVictoryCondition();
  renderUI();
  return true;
}

function applyCollisionEntry(sourceUnit, col) {
  const b = state.battle;
  if (!b || !col) return;
  const victim = getUnitByUidSafe(b.board, col.victimUid);
  const dmg = Number(col.wallSlamDamage ?? col.damage ?? 0);
  if (!victim || !victim.alive || dmg <= 0) return;

  applyDamagePipelineToUnit(sourceUnit || victim, victim, { id: "collision", name: "충돌 피해" }, {
    type: "damage",
    power: dmg,
    flatDamage: dmg,
    isCollision: true,
  }, 50);

  if (col.colliderType === "unit" && col.colliderUid) {
    const other = getUnitByUidSafe(b.board, col.colliderUid);
    if (other && other.alive) {
      applyDamagePipelineToUnit(sourceUnit || victim, other, { id: "collision", name: "유닛 충돌" }, {
        type: "damage",
        power: Math.round(dmg * 0.6),
        flatDamage: Math.round(dmg * 0.6),
        isCollision: true,
      }, 50);
    }
  }
}

// ----------------------------------------------------------------------------
// 10. 피해 / 치유 파이프라인 & 사망 처리
// ----------------------------------------------------------------------------
function applyDamagePipelineToUnit(attacker, defender, skill, effect, rngRoll, opts = {}) {
  const b = state.battle;
  const schema = getSchema();
  const mapAPI = getMapAPI();
  const physics = getPhysicsAPI();
  if (!b || !defender || !defender.alive) return null;

  const comboIdx = Number(opts.comboIdx || 0);
  if (attacker) syncUnitStats(attacker);
  syncUnitStats(defender);

  // 종속 스킬카드 피격 예외 규칙
  if (defender.isSkillCard && physics?.isSkillCardVulnerable) {
    const vuln = physics.isSkillCardVulnerable(defender, { attacker, skill, effect });
    if (vuln && vuln.canTakeDamage === false) {
      mapAPI?.showFloatingText?.(defender.x, defender.y, "피격불가", "immune");
      pushLog(`${defender.name}: 종속 스킬카드 보호로 피해 무효`, "status");
      return { finalHpDamage: 0, blockedByImmunity: true };
    }
  }

  const tile = getTileSafe(b.board, defender.x, defender.y);
  // 다단히트는 executeAction에서 타수별 순차 호출하므로 파이프라인 내부는 1타(hits: 1)로 계산해 중복 곱셈 방지
  const singleSkill = skill ? { ...skill, hits: 1 } : { id: "attack", name: "공격", hits: 1 };
  const singleEffect = effect ? { ...effect, hits: 1, effectType: effect.effectType || effect.type || "damage" } : null;

  let res;
  if (schema?.calculateDamagePipeline) {
    res = schema.calculateDamagePipeline({
      attacker,
      defender,
      skill: singleSkill,
      effect: singleEffect,
      terrain: tile,
      rngRoll: null,
      context: buildConditionContext(attacker, defender, singleSkill),
    });
  } else {
    const rawDmg = Math.max(0, Number(effect?.damage ?? effect?.flatDamage ?? effect?.power ?? (skill?.isBasic ? attacker?.atk ?? 15 : 0)));
    const radMult = 1 + (defender.radiation || 0) * 0.005;
    const afterRes = Math.round(rawDmg * radMult * (1 - (defender.resistPct || 0) / 100));
    const armorDmg = Math.min(defender.armor || 0, afterRes);
    const hpDmg = Math.max(0, afterRes - armorDmg);
    res = {
      finalHpDamage: hpDmg,
      armorDamage: armorDmg,
      armorBroken: (defender.armor || 0) > 0 && (defender.armor || 0) - armorDmg <= 0,
      resistReduced: 0,
      resistDelta: Number(effect?.resistShred ?? 0),
      radiationBonus: radMult > 1 ? Math.round(rawDmg * (radMult - 1)) : 0,
      blockedByImmunity: false,
      logs: [],
    };
  }

  if (res.blockedByImmunity) {
    playSfx("ui");
    mapAPI?.showFloatingText?.(defender.x, defender.y, "면역!", "immune");
    pushLog(`${defender.name}이(가) [${skill?.name || "공격"}]에 면역되었습니다.`, "status");
    return res;
  }

  if (res.armorDamage > 0) {
    let remArmDmg = Number(res.armorDamage);
    if (Array.isArray(defender.statuses)) {
      for (const st of defender.statuses) {
        if (remArmDmg <= 0) break;
        if (!st || st.type !== "temp_armor" || !(st.amount > 0)) continue;
        const absorbed = Math.min(st.amount, remArmDmg);
        st.amount -= absorbed;
        remArmDmg -= absorbed;
      }
    }
    defender.armor = Math.max(0, (defender.armor || 0) - res.armorDamage);
  }
  if (res.armorBroken) {
    playSfx("shieldBreak", comboIdx);
    mapAPI?.shakeBoard?.("heavy");
    mapAPI?.flashImpact?.({ x: defender.x, y: defender.y, color: "#facc15", isHeavy: true });
    mapAPI?.showFloatingText?.(defender.x, defender.y, "💥 실드 파쇄!", "armor");
    pushLog(`💥 ${defender.name} 방어막(실드) 붕괴!`, "status");
  }
  if (res.resistDelta) {
    defender.resistPct = clamp((defender.resistPct || 0) - Math.abs(res.resistDelta), 0, 95);
  }

  const hpDmg = Math.max(0, Math.round(res.finalHpDamage || 0));
  const totalImpact = hpDmg + (res.armorDamage || 0);
  const isHeavy = Boolean(res.armorBroken || hpDmg >= Math.max(30, defender.maxHp * 0.25));

  if (b.combatStats && totalImpact > 0 && attacker?.controlSide === "ally") {
    b.combatStats.totalDamage += totalImpact;
    b.combatStats.totalHits += 1;
  }

  if (totalImpact > 0 && !opts.isReflectDamage) {
    if (!Array.isArray(defender.damageLogThisTurn)) defender.damageLogThisTurn = [];
    const skDelivery = String(skill?.delivery || singleEffect?.delivery || (skill?.id === "zone" ? "aoe" : "melee"));
    const skJudgment = String(skill?.judgment || singleEffect?.judgment || (skDelivery === "melee" ? "melee" : "ranged"));
    const isDotHit = Boolean(
      skill?.id === "dot" ||
        (skill?.name && /출혈|도트/.test(String(skill.name))) ||
        singleEffect?.isDot
    );
    defender.damageLogThisTurn.push({
      amount: totalImpact,
      hpDamage: hpDmg,
      armorDamage: res.armorDamage || 0,
      delivery: isDotHit ? "dot" : skDelivery,
      judgment: isDotHit ? "dot" : skJudgment,
      isDot: isDotHit,
      attackerUid: attacker?.uid || null,
      attackerName: attacker?.name || "전장",
      skillName: skill?.name || "공격",
    });
  }

  if (hpDmg > 0) {
    defender.hp = Math.max(0, defender.hp - hpDmg);
    syncUnitStats(defender);
    mapAPI?.animateUnitHit?.(defender.uid, "hit");
    mapAPI?.flashImpact?.({
      x: defender.x,
      y: defender.y,
      color: isHeavy ? "#f97316" : "#ef4444",
      isHeavy,
    });
    mapAPI?.shakeBoard?.(isHeavy ? "heavy" : "light");
    if (!res.armorBroken) playSfx(isHeavy ? "heavy" : "hit", comboIdx);
    mapAPI?.showFloatingText?.(
      defender.x,
      defender.y,
      isHeavy ? `강타! -${hpDmg}` : `-${hpDmg}`,
      isHeavy ? "heavy" : "damage"
    );
    pushLog(
      `💥 ${attacker?.name || "전장"} → ${defender.name} [${skill?.name || "공격"}] HP -${hpDmg}` +
        (res.armorDamage ? ` (실드 -${res.armorDamage})` : "") +
        (res.radiationBonus ? ` (방사능 +${res.radiationBonus})` : ""),
      "dmg"
    );
    triggerPassives(defender, "onHit", { attacker, damage: hpDmg, skill });
  } else if (res.armorDamage > 0) {
    mapAPI?.animateUnitHit?.(defender.uid, "hit");
    mapAPI?.flashImpact?.({ x: defender.x, y: defender.y, color: "#eab308", isHeavy: Boolean(res.armorBroken) });
    mapAPI?.shakeBoard?.("light");
    if (!res.armorBroken) playSfx("hit", comboIdx);
    mapAPI?.showFloatingText?.(defender.x, defender.y, `실드 -${res.armorDamage}`, "armor");
    pushLog(`🛡️ ${defender.name} 방어막(실드) 흡수 (-${res.armorDamage})`, "dmg");
  } else {
    mapAPI?.showFloatingText?.(defender.x, defender.y, "피해 0", "immune");
    pushLog(`${defender.name}: 피해 없음 (저항/공격력 확인)`, "status");
  }

  if (hpDmg > 0 && defender.chargingState && defender.chargingState.cancelOnHit) {
    const canceledName = defender.chargingState.skillName;
    defender.chargingState = null;
    mapAPI?.showFloatingText?.(defender.x, defender.y, "차징 취소!", "status");
    pushLog(`⚠️ ${defender.name}: 피격으로 [${canceledName}] 차징이 취소되었습니다!`, "status");
  }

  // 탈것 탑승 피해 규칙: 탈것 100% 피격 + 탑승자에게 50% 피해 전달
  const isVehicleUnit =
    defender.unitClass === "vehicle" || Boolean(defender.vehicle?.isVehicle);
  if (
    !opts.isPassengerSplash &&
    isVehicleUnit &&
    Array.isArray(defender.passengers) &&
    defender.passengers.length > 0 &&
    (hpDmg > 0 || (res.armorDamage || 0) > 0)
  ) {
    const splashRaw = Math.max(
      1,
      Math.round((hpDmg + (res.armorDamage || 0)) * 0.5)
    );
    const passengerUids = [...defender.passengers];
    for (const pUid of passengerUids) {
      const passenger = getUnitByUidSafe(b.board, pUid);
      if (!passenger || !passenger.alive) continue;
      pushLog(`🚗→🧑 탈것 피격 연동: 탑승자 ${passenger.name}에게 50% 피해(${splashRaw}) 전이`, "dmg");
      applyDamagePipelineToUnit(
        attacker,
        passenger,
        { id: `${skill?.id || "atk"}_splash`, name: `${skill?.name || "공격"} (탑승 피격 50%)` },
        { effectType: "damage", flatDamage: splashRaw, pierce: {} },
        rngRoll,
        { comboIdx, isPassengerSplash: true }
      );
    }
  }

  // 기간제 피해 반사 버프(temp_reflect) 발동: 반사 성공 시 내 체력 100% 전부 회복 (생존 상태 & 피반사 루프 방지)
  if (
    !opts.isReflectDamage &&
    totalImpact > 0 &&
    defender.alive &&
    defender.hp > 0 &&
    attacker &&
    attacker.alive &&
    attacker.uid !== defender.uid &&
    Array.isArray(defender.statuses)
  ) {
    const reflectBuffs = defender.statuses.filter((s) => s && s.type === "temp_reflect" && s.remainingTurns > 0);
    if (reflectBuffs.length > 0) {
      const skDelivery = String(skill?.delivery || singleEffect?.delivery || (skill?.id === "zone" ? "aoe" : "melee"));
      const skJudgment = String(skill?.judgment || singleEffect?.judgment || (skDelivery === "melee" ? "melee" : "ranged"));
      const isDotHit = Boolean(
        skill?.id === "dot" ||
          (skill?.name && /출혈|도트/.test(String(skill.name))) ||
          singleEffect?.isDot
      );
      const entryMeta = {
        delivery: isDotHit ? "dot" : skDelivery,
        judgment: isDotHit ? "dot" : skJudgment,
        isDot: isDotHit,
      };
      for (const st of reflectBuffs) {
        if (!attacker.alive || defender.hp <= 0) break;
        if (!matchesReflectType(entryMeta, st.reflectTypes)) continue;
        const rawRef = st.includeArmorDamage !== false ? totalImpact : hpDmg;
        if (rawRef <= 0) continue;
        const refPct = clamp(Number(st.reflectPct ?? 100), 1, 500) / 100;
        const refDmg = Math.max(1, Math.round(rawRef * refPct));
        pushLog(`🪞 ${defender.name} → ${attacker.name} 기간제 피해 반사 발동! (${refDmg})`, "dmg");
        mapAPI?.flashProjectile?.({ fromX: defender.x, fromY: defender.y, toX: attacker.x, toY: attacker.y, color: "#c084fc", pierce: true, kind: "attack" });
        applyDamagePipelineToUnit(
          defender,
          attacker,
          { id: "temp_reflect", name: `${st.name || "피해 반사"} (반사)` },
          {
            effectType: "damage",
            flatDamage: refDmg,
            pierce: {
              armorPierce: Boolean(st.ignoreArmor),
              resistIgnore: Boolean(st.ignoreResist),
            },
          },
          rngRoll,
          { isReflectDamage: true }
        );
        if (st.healFullOnReflect !== false && defender.alive && defender.hp > 0) {
          fullHealOnReflect(defender, st.name || "피해 반사");
        }
      }
    }
  }

  if (defender.hp <= 0) {
    handleUnitDeath(defender, attacker);
  }

  return res;
}

function applyHealPipelineToUnit(healer, target, baseHeal, ignoreRadiation = false) {
  const schema = getSchema();
  const mapAPI = getMapAPI();
  if (!target || !target.alive) return null;

  let res;
  if (schema?.calculateHealPipeline) {
    res = schema.calculateHealPipeline({ healer, target, baseHeal, ignoreRadiation });
  } else {
    const red = ignoreRadiation ? 0 : (target.radiation || 0) * 0.008;
    const finalHeal = Math.max(0, Math.round(baseHeal * Math.max(0, 1 - red)));
    res = { finalHeal, radiationReduced: baseHeal - finalHeal, canRevive: (target.radiation || 0) < 80, logs: [] };
  }

  const amount = Math.max(0, Math.round(res.finalHeal || 0));
  if (amount > 0) {
    const before = target.hp;
    target.hp = Math.min(target.maxHp, target.hp + amount);
    syncUnitStats(target);
    const gained = target.hp - before;
    playSfx("heal");
    mapAPI?.animateUnitHit?.(target.uid, "heal");
    mapAPI?.flashImpact?.({ x: target.x, y: target.y, isHeal: true });
    mapAPI?.showFloatingText?.(target.x, target.y, `+${gained}`, "heal");
    pushLog(`💚 ${healer?.name || "치유"} → ${target.name} HP +${gained}`, "heal");
  } else if (res.radiationReduced > 0) {
    mapAPI?.showFloatingText?.(target.x, target.y, "방사능 치유차단", "status");
    pushLog(`${target.name}: 방사능으로 치유 효과가 차단되었습니다.`, "status");
  }
  return res;
}

function handleUnitDeath(unit, killer) {
  const b = state.battle;
  const mapAPI = getMapAPI();
  const physics = getPhysicsAPI();
  if (!b || !unit || !unit.alive) return;

  unit.alive = false;
  unit.isDead = true;
  unit.hp = 0;
  unit.damageLogThisTurn = [];
  unit.damageLogPrevTurn = [];
  syncUnitStats(unit);

  if (b.combatStats && killer?.controlSide === "ally") {
    b.combatStats.kills += 1;
  }

  playSfx("kill");
  mapAPI?.shakeBoard?.("heavy");
  mapAPI?.flashImpact?.({ x: unit.x, y: unit.y, color: "#ef4444", isHeavy: true });
  pushLog(`☠️ ${unit.name} 격파!`, "dmg");
  mapAPI?.showFloatingText?.(unit.x, unit.y, "☠️ 격파!", "heavy");

  // onDeath / onKill 패시브
  triggerPassives(unit, "onDeath", { killer });
  if (killer && killer.alive) {
    triggerPassives(killer, "onKill", { victim: unit });
  }

  // 시전자 사망 해제형(caster_death) 감염 즉시 해제
  const allLiving = getAllUnitsSafe(b.board, false);
  for (const other of allLiving) {
    if (!Array.isArray(other.statuses)) continue;
    const hadCasterDeathInf = other.statuses.some(
      (s) => s.type === "infection" && s.casterUid === unit.uid && s.releaseMode === "caster_death"
    );
    if (hadCasterDeathInf) {
      other.statuses = other.statuses.filter(
        (s) => !(s.type === "infection" && s.casterUid === unit.uid && s.releaseMode === "caster_death")
      );
      revertInfectionControlIfNone(other);
      pushLog(`${other.name}: 시전자 사망으로 감염이 해제되었습니다.`, "status");
    }
  }

  // 종속 스킬카드 정리
  if (physics?.cleanupSkillCardsByOwner) {
    try {
      physics.cleanupSkillCardsByOwner(b.board, unit.uid);
    } catch (_) {
      // ignore
    }
  }

  // 후킹 링크 파괴
  if (physics?.breakHookLinksForUnit) {
    try {
      physics.breakHookLinksForUnit(b.board, unit.uid);
      if (mapAPI?.setHookLinks && b.board.hookLinks) mapAPI.setHookLinks(b.board.hookLinks);
    } catch (_) {
      // ignore
    }
  }

  // 탈것 파괴 처리
  if ((unit.vehicle || unit.passengers?.length > 0) && physics?.handleVehicleDestroyed) {
    try {
      physics.handleVehicleDestroyed(b.board, unit.uid);
    } catch (_) {
      // ignore
    }
  }

  // 보드에서 제거 (비-스킬카드는 무덤으로 이동)
  if (mapAPI?.removeUnit) {
    mapAPI.removeUnit(unit.uid, !unit.isSkillCard);
  }

  if (b.selectedUnitUid === unit.uid) {
    b.selectedUnitUid = null;
    b.targeting = null;
    mapAPI?.clearHighlights?.();
  }

  // 사령관 전사 시 전투 즉시 종료
  if (unit.isCommander || unit.uid === b.allyCommanderUid || unit.uid === b.enemyCommanderUid) {
    pushLog(`👑 ${unit.side === "ally" ? "아군" : "적"} 사령관 [${unit.name}] 전사! 전투가 즉시 종료됩니다.`, "dmg");
    checkVictoryCondition();
  }
}

// ----------------------------------------------------------------------------
// 11. 스킬 / 기본공격 실행, 차징, 반턴 비행 투사체 및 전체 효과 체인
// ----------------------------------------------------------------------------
function getChargeConfig(actionDef = {}) {
  const maxTurns = Math.max(1, Number(actionDef.chargeMaxTurns ?? actionDef.chargeTurns ?? 1));
  const minTurns = clamp(Number(actionDef.chargeMinTurns ?? Math.min(1, maxTurns)), 0, maxTurns);
  const afterDebuffTurns = Math.max(0, Number(actionDef.chargeAfterDebuffTurns ?? 1));
  const requirement = actionDef.chargeRequirement || "consume_skill";
  const autoFire = Boolean(actionDef.chargeAutoFire);
  return { maxTurns, minTurns, afterDebuffTurns, requirement, autoFire };
}

function isSkillBannedByRestriction(unit, actionDef) {
  if (!unit || !actionDef || !Array.isArray(unit.statuses)) return { blocked: false, reason: "" };
  const active = unit.statuses.filter((s) => s && s.type === "self_restriction" && Number(s.remainingTurns ?? 1) > 0);
  if (active.length === 0) return { blocked: false, reason: "" };
  const isChargingSame = Boolean(unit.chargingState && unit.chargingState.skillId === actionDef.id);
  const actEffects = Array.isArray(actionDef.effects) ? actionDef.effects : [];
  const hasDashMobility =
    Boolean(actionDef.isTempMobility) ||
    actEffects.some((ef) => {
      const t = ef?.effectType || ef?.type;
      return t === "mobility" && ["dash", "charge", "teleport"].includes(ef?.mobilityType || ef?.mode || "dash");
    });
  const hasHook = actEffects.some((ef) => (ef?.effectType || ef?.type) === "hook");
  const actId = String(actionDef.id || "");
  const actNameLower = String(actionDef.name || "").toLowerCase();

  for (const st of active) {
    if (st.excludeSkillId && st.excludeSkillId === actId) continue;
    if (actionDef.isBasic && st.banAttack) {
      return { blocked: true, reason: "🚫 자가 디버프: 기본 공격 금지 중" };
    }
    if (!actionDef.isBasic && st.banAllSkills && !isChargingSame) {
      return { blocked: true, reason: "🚫 자가 디버프: 전체 스킬 금지 중" };
    }
    if (!actionDef.isBasic && st.banDash && hasDashMobility) {
      return { blocked: true, reason: "🚫 자가 디버프: 대쉬·돌진·순간이동 불가" };
    }
    if (!actionDef.isBasic && st.banHook && hasHook) {
      return { blocked: true, reason: "🚫 자가 디버프: 후킹 스킬 금지 중" };
    }
    if (!actionDef.isBasic && Array.isArray(st.bannedSkills) && st.bannedSkills.length > 0 && !isChargingSame) {
      const hit = st.bannedSkills.find((tok) => {
        const clean = String(tok || "").trim();
        if (!clean) return false;
        return clean === actId || actNameLower.includes(clean.toLowerCase());
      });
      if (hit) {
        return { blocked: true, reason: `🚫 자가 디버프: [${actionDef.name}] 스킬 사용 금지 중` };
      }
    }
  }
  return { blocked: false, reason: "" };
}

function applySelfDebuffBundle(caster, target, sd, opts = {}) {
  const b = state.battle;
  const mapAPI = getMapAPI();
  if (!b || !target || !target.alive || !sd) return false;

  const sourceName = String(opts.sourceName || "자가 디버프");
  const isFromCharge = Boolean(opts.isFromCharge);
  const excludeSkillId = opts.excludeSkillId || null;
  const dur = Math.max(1, Math.trunc(Number(opts.durationOverride ?? sd.duration ?? 1)));
  const markOwnTurn =
    opts.markOwnTurn !== undefined
      ? Boolean(opts.markOwnTurn)
      : Boolean(b.activeSide === target.controlSide && (!caster || caster.uid === target.uid));
  const summary = [];

  // 1) 스킬 쿨타임 증가
  const cdInc = Math.max(0, Math.trunc(Number(sd.cooldownIncrease || 0)));
  if (cdInc > 0 && Array.isArray(target.skills)) {
    let affectedCount = 0;
    for (const sk of target.skills) {
      if (!sk) continue;
      if (excludeSkillId && sk.id === excludeSkillId) continue;
      sk.cooldownLeft = Math.max(0, Number(sk.cooldownLeft || 0)) + cdInc;
      affectedCount += 1;
    }
    if (affectedCount > 0) summary.push(`쿨타임+${cdInc}T`);
  }

  // 2) HP 감소 (최소 1 유지)
  const hpDrain = Math.max(0, Number(sd.hpDrainFlat || 0));
  if (hpDrain > 0) {
    const before = Number(target.hp || 0);
    target.hp = Math.max(1, before - hpDrain);
    syncUnitStats(target);
    summary.push(`HP-${Math.max(0, before - target.hp)}`);
  }

  // 3) 스턴 / 경직 부여
  target.statuses = Array.isArray(target.statuses) ? target.statuses : [];
  if (sd.selfStun) {
    const stacks = Math.max(1, Math.trunc(Number(sd.selfStunStacks || 1)));
    const exStun = target.statuses.find((s) => s.type === "cc" && s.ccType === "stun" && Boolean(s.fromCharge) === isFromCharge);
    if (exStun) {
      exStun.remainingTurns = Math.max(exStun.remainingTurns || 1, dur);
      exStun.stacks = Math.max(Number(exStun.stacks || 1), stacks);
    } else {
      target.statuses.push({
        type: "cc",
        ccType: "stun",
        stacks,
        movePenalty: 1,
        remainingTurns: dur,
        fromCharge: isFromCharge,
        ...(markOwnTurn && !isFromCharge ? { justAppliedOnOwnTurn: true } : {}),
      });
    }
    summary.push(`스턴×${stacks}`);
  }
  if (sd.selfStagger) {
    const exStag = target.statuses.find((s) => s.type === "cc" && s.ccType === "stagger" && Boolean(s.fromCharge) === isFromCharge);
    if (exStag) {
      exStag.remainingTurns = Math.max(exStag.remainingTurns || 1, dur);
    } else {
      target.statuses.push({
        type: "cc",
        ccType: "stagger",
        remainingTurns: dur,
        fromCharge: isFromCharge,
        ...(markOwnTurn && !isFromCharge ? { justAppliedOnOwnTurn: true } : {}),
      });
    }
    summary.push("경직");
  }

  // 4) 이동력 감소 및 행동 제한 상태 부여
  const movePen = Math.max(0, Math.trunc(Number(sd.movePenalty || 0)));
  const bannedList = Array.isArray(sd.bannedSkills)
    ? sd.bannedSkills.map((s) => String(s).trim()).filter(Boolean)
    : String(sd.bannedSkills || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
  const hasRestriction =
    movePen > 0 ||
    Boolean(sd.banDash) ||
    Boolean(sd.banHook) ||
    Boolean(sd.banAttack) ||
    Boolean(sd.banAllSkills) ||
    bannedList.length > 0;

  if (hasRestriction) {
    target.statuses.push({
      type: "self_restriction",
      id: uidGen("sres"),
      name: sourceName,
      movePenalty: movePen,
      banDash: Boolean(sd.banDash),
      banHook: Boolean(sd.banHook),
      banAttack: Boolean(sd.banAttack),
      banAllSkills: Boolean(sd.banAllSkills),
      bannedSkills: bannedList,
      excludeSkillId,
      fromCharge: isFromCharge,
      remainingTurns: dur,
      ...(markOwnTurn ? { justAppliedOnOwnTurn: true } : {}),
    });
    if (movePen > 0) summary.push(`이동-${movePen}`);
    if (sd.banDash) summary.push("대쉬불가");
    if (sd.banHook) summary.push("후킹금지");
    if (sd.banAttack) summary.push("공격금지");
    if (sd.banAllSkills) summary.push("전체스킬금지");
    if (bannedList.length > 0) summary.push(`금지[${bannedList.join(",")}]`);
  }

  if (summary.length > 0) {
    mapAPI?.showFloatingText?.(target.x, target.y, `⚠️ ${summary[0]}`, "status");
    pushLog(`⚠️ ${target.name}: [${sourceName}] 자가 디버프 적용 (${summary.join(" · ")} / ${dur}턴)`, "status");
  }
  return summary.length > 0;
}

function applyPostChargeDebuff(caster, postDebuffSpec) {
  if (!caster || !caster.alive || !postDebuffSpec) return;
  if (postDebuffSpec.req && postDebuffSpec.req !== "free") {
    applyChargeRequirementPenalty(caster, postDebuffSpec.req);
  }
  if (postDebuffSpec.selfDebuff?.enabled && postDebuffSpec.selfDebuff.applyAfterCharge !== false) {
    applySelfDebuffBundle(caster, caster, postDebuffSpec.selfDebuff, {
      sourceName: `${postDebuffSpec.skillName} (발사 후유증)`,
      isFromCharge: true,
      durationOverride: 1,
    });
  }
  if (postDebuffSpec.turnsLeft > 1) {
    caster.postChargeDebuff = {
      req: postDebuffSpec.req,
      turnsLeft: postDebuffSpec.turnsLeft - 1,
      skillName: postDebuffSpec.skillName,
      selfDebuff: postDebuffSpec.selfDebuff || null,
    };
  }
}

function canChargeMore(unit, actionDef) {
  const b = state.battle;
  if (!b || !unit || !unit.alive || !actionDef || actionDef.isBasic || !actionDef.useCharge) {
    return { ok: false, reason: "차징 불가" };
  }
  if (b.phase !== "battle") return { ok: false, reason: "배치 단계" };
  if (unit.controlSide !== b.activeSide) return { ok: false, reason: "상대 턴" };
  if (hasCC(unit, "chain")) return { ok: false, reason: "사슬 속박(행동 불가)" };
  if (hasCC(unit, "stagger")) return { ok: false, reason: "경직(행동 정지)" };
  if (!unit.isSkillCard && hasCC(unit, "silence")) return { ok: false, reason: "침묵(스킬 불가)" };
  const restr = isSkillBannedByRestriction(unit, actionDef);
  if (restr.blocked) return { ok: false, reason: restr.reason };
  if ((unit.allSkillsBlockedTurns || 0) > 0) return { ok: false, reason: `장기 스킬 블록 중 (${unit.allSkillsBlockedTurns}턴 남음)` };
  if (unit.isSkillCard) {
    if (unit.skillUsedThisTurn) return { ok: false, reason: "이번 턴 스킬카드 행동/차징 완료" };
  } else {
    if (unit.skillUsedThisTurn) return { ok: false, reason: "이 유닛은 이번 턴 행동/차징 완료 상태" };
    if (getSideTurnApi(unit.controlSide).skillUsed) return { ok: false, reason: "이번 턴 유저 스킬 API(1회)를 이미 사용했습니다." };
  }
  if ((actionDef.cooldownLeft || 0) > 0) return { ok: false, reason: `쿨타임 ${actionDef.cooldownLeft}턴` };
  if (unit.chargingState && unit.chargingState.skillId !== actionDef.id) {
    return { ok: false, reason: `다른 스킬 [${unit.chargingState.skillName}] 차징 중` };
  }
  const cfg = getChargeConfig(actionDef);
  const cur = unit.chargingState?.skillId === actionDef.id ? Number(unit.chargingState.chargedTurns || 0) : 0;
  if (cur >= cfg.maxTurns) {
    return { ok: false, reason: `최대 차징 도달 (${cur}/${cfg.maxTurns}) · [발사] 가능` };
  }
  return { ok: true, reason: "", cur, ...cfg };
}

function applyChargeRequirementPenalty(caster, req, opts = {}) {
  if (!caster || req === "free") return;
  const consumeSide = opts.consumeSideApi !== false && !caster.isSkillCard;
  const sideApi = consumeSide ? getSideTurnApi(caster.controlSide) : null;
  if (req === "consume_skill") {
    caster.skillUsedThisTurn = true;
    if (sideApi) sideApi.skillUsed = true;
  } else if (req === "consume_attack") {
    caster.attackedThisTurn = true;
    if (sideApi) sideApi.attackUsed = true;
  } else if (req === "consume_move") {
    caster.movedThisTurn = true;
    if (sideApi) sideApi.moveUsed = true;
  } else if (req === "consume_all") {
    caster.movedThisTurn = true;
    caster.attackedThisTurn = true;
    caster.skillUsedThisTurn = true;
    if (sideApi) {
      sideApi.moveUsed = true;
      sideApi.attackUsed = true;
      sideApi.skillUsed = true;
    }
  } else if (req === "self_stun") {
    caster.movedThisTurn = true;
    caster.attackedThisTurn = true;
    caster.skillUsedThisTurn = true;
    if (sideApi) sideApi.skillUsed = true;
    caster.statuses = Array.isArray(caster.statuses) ? caster.statuses : [];
    const existing = caster.statuses.find((s) => s.type === "cc" && s.ccType === "stagger" && s.fromCharge);
    if (existing) {
      existing.remainingTurns = Math.max(existing.remainingTurns || 1, 1);
    } else {
      caster.statuses.push({ type: "cc", ccType: "stagger", remainingTurns: 1, fromCharge: true });
    }
  }
}

function performChargeStep(caster, actionDef, tx = null, ty = null) {
  const b = state.battle;
  const mapAPI = getMapAPI();
  const check = canChargeMore(caster, actionDef);
  if (!check.ok) {
    if (caster?.controlSide === "ally") notify(check.reason, "warn");
    return false;
  }
  const cfg = getChargeConfig(actionDef);
  if (caster.chargingState && caster.chargingState.skillId === actionDef.id) {
    caster.chargingState.chargedTurns = Math.min(cfg.maxTurns, Number(caster.chargingState.chargedTurns || 0) + 1);
    caster.chargingState.turnsLeft = Math.max(0, cfg.maxTurns - caster.chargingState.chargedTurns);
    caster.chargingState.ready = caster.chargingState.chargedTurns >= cfg.minTurns;
    if (tx !== null && ty !== null) {
      caster.chargingState.tx = tx;
      caster.chargingState.ty = ty;
    }
  } else {
    caster.chargingState = {
      skillId: actionDef.id,
      skillName: actionDef.name,
      chargedTurns: 1,
      minTurns: cfg.minTurns,
      maxTurns: cfg.maxTurns,
      turnsLeft: Math.max(0, cfg.maxTurns - 1),
      totalTurns: cfg.maxTurns,
      requirement: cfg.requirement,
      afterDebuffTurns: cfg.afterDebuffTurns,
      autoFire: cfg.autoFire,
      cancelOnHit: Boolean(actionDef.chargeCancelOnHit),
      ready: 1 >= cfg.minTurns,
      tx,
      ty,
    };
  }
  const cs = caster.chargingState;
  const physics = getPhysicsAPI();
  if (physics?.breakNonPersistentHooksForCaster) {
    const broken = physics.breakNonPersistentHooksForCaster(b.board, caster.uid);
    if (broken?.removed?.length > 0) {
      if (mapAPI?.setHookLinks && b.board.hookLinks) mapAPI.setHookLinks(b.board.hookLinks);
      pushLog(`⛓️ ${caster.name}: 차징 시작/유지로 비유지 후킹 연결 ${broken.removed.length}건 해제`, "status");
    }
  }
  applyChargeRequirementPenalty(caster, cfg.requirement);
  if (actionDef.selfDebuff?.enabled && actionDef.selfDebuff.applyWhileCharging !== false) {
    applySelfDebuffBundle(caster, caster, actionDef.selfDebuff, {
      sourceName: `${actionDef.name} (차징 중)`,
      isFromCharge: true,
      excludeSkillId: actionDef.id,
      durationOverride: 1,
    });
  }
  const reqText = cfg.requirement === "self_stun" ? "자가스턴 1턴" : cfg.requirement;
  mapAPI?.showFloatingText?.(caster.x, caster.y, `⚡ 차징 ${cs.chargedTurns}/${cfg.maxTurns}`, "info");
  pushLog(
    `⚡ ${caster.name}: [${actionDef.name}] 차징 (${cs.chargedTurns}/${cfg.maxTurns} · 최소 ${cfg.minTurns}턴${cs.ready ? " · 발사 가능!" : ""} · 너프: ${reqText})`,
    "sys"
  );
  b.targeting = null;
  if (mapAPI?.render) mapAPI.render();
  refreshUnitSelectionHighlights();
  renderUI();
  return true;
}

async function advanceFlyingProjectiles(onlyProjId = null, sideFilter = null) {
  const b = state.battle;
  const mapAPI = getMapAPI();
  const physics = getPhysicsAPI();
  if (!b || b.phase !== "battle" || !Array.isArray(b.board?.flyingProjectiles) || b.board.flyingProjectiles.length === 0) {
    return;
  }

  for (const proj of b.board.flyingProjectiles) {
    if (!proj || proj.resolved) continue;
    if (onlyProjId && proj.id !== onlyProjId) continue;
    if (sideFilter && proj.controlSide !== sideFilter) continue;

    const rawCaster = getUnitByUidSafe(b.board, proj.casterUid) || {
      uid: proj.casterUid,
      name: proj.casterName || "투사체",
      controlSide: proj.controlSide,
      side: proj.controlSide,
      atk: proj.casterAtk || 0,
      stats: { atk: proj.casterAtk || 0 },
      alive: false,
    };
    const caster =
      proj.redirected && Number(proj.casterAtk || 0) > Number(rawCaster.atk || 0)
        ? {
            ...rawCaster,
            atk: Number(proj.casterAtk),
            stats: { ...(rawCaster.stats || {}), atk: Number(proj.casterAtk) },
          }
        : rawCaster;
    const pierce = proj.pierce || {};
    const terrainPierce = Boolean(pierce.terrainPierce || pierce.absolutePierce);
    const soulPierce = Boolean(pierce.soulPierce || pierce.absolutePierce);
    const steps = Math.max(1, Number(proj.speed || 1));
    let impacted = false;
    const hitUnits = [];

    if (!Array.isArray(proj.stepHistory)) {
      proj.stepHistory = [{ x: proj.curX, y: proj.curY, step: 0 }];
    }
    const isLiveBrowserStep = typeof document !== "undefined" && !b._fastForwardProjectiles && Boolean(mapAPI?.render);

    for (let s = 0; s < steps; s++) {
      const nextIdx = proj.pathIndex + 1;
      if (nextIdx >= proj.path.length) {
        impacted = true;
        break;
      }
      const prevX = proj.curX;
      const prevY = proj.curY;
      const pt = proj.path[nextIdx];
      const tile = getTileSafe(b.board, pt.x, pt.y);
      if (!tile) {
        impacted = true;
        break;
      }
      const isWall = tile.height === "high_wall" || (tile.height === "low_obstacle" && !proj.ignoreLowObstacle);
      if (isWall && !terrainPierce) {
        impacted = true;
        break;
      }

      // 1칸씩 전진 + 매 칸마다 개별 판정/표시
      proj.pathIndex = nextIdx;
      proj.curX = pt.x;
      proj.curY = pt.y;
      proj.stepHistory.push({ x: pt.x, y: pt.y, step: proj.stepHistory.length });

      mapAPI?.flashProjectile?.({
        fromX: prevX,
        fromY: prevY,
        toX: pt.x,
        toY: pt.y,
        color: proj.color || "#f59e0b",
        pierce: terrainPierce || soulPierce,
        kind: proj.delivery === "aoe_heal_projectile" ? "heal" : "attack",
        singleTile: true,
      });
      if (isLiveBrowserStep) {
        mapAPI.render();
        await new Promise((r) => setTimeout(r, 75));
      }

      // 포탈 구역 통과 판정 (A → B / B → A)
      const portalExit = findPortalExitTile(b.board, pt.x, pt.y, proj._lastPortalId || null, "projectile");
      if (portalExit) {
        const remaining = Math.max(1, (proj.path.length - 1) - proj.pathIndex);
        const dirX = proj.dirX !== undefined ? proj.dirX : Math.sign(pt.x - prevX);
        const dirY = proj.dirY !== undefined ? proj.dirY : Math.sign(pt.y - prevY);
        proj._lastPortalId = portalExit.pairId;
        proj.path = buildPortalContinuedPath(b.board, portalExit.x, portalExit.y, dirX, dirY, remaining);
        proj.pathIndex = 0;
        proj.curX = portalExit.x;
        proj.curY = portalExit.y;
        proj.stepHistory.push({ x: portalExit.x, y: portalExit.y, step: proj.stepHistory.length, portalWarp: true });
        mapAPI?.showFloatingText?.(portalExit.x, portalExit.y, `포탈 ${portalExit.fromLabel}→${portalExit.toLabel}`, "info");
        pushLog(`🌀 [투사체 포탈 통과] ${proj.actionDef.name}: (${pt.x},${pt.y}) → (${portalExit.x},${portalExit.y}) [${portalExit.name}]`, "sys");
        if (isLiveBrowserStep) {
          mapAPI.render();
          await new Promise((r) => setTimeout(r, 75));
        }
        const exitOcc = getUnitAtSafe(b.board, portalExit.x, portalExit.y);
        if (exitOcc && exitOcc.alive && exitOcc.uid !== proj.casterUid && !(Array.isArray(proj.hitUids) && proj.hitUids.includes(exitOcc.uid))) {
          const skipAllyExit = proj.delivery === "aoe_heal_projectile" && exitOcc.controlSide !== proj.controlSide;
          if (!skipAllyExit) {
            if (!Array.isArray(proj.hitUids)) proj.hitUids = [];
            proj.hitUids.push(exitOcc.uid);
            hitUnits.push(exitOcc);
            if (!soulPierce) {
              impacted = true;
              break;
            }
          }
        }
        continue;
      }

      const occ = getUnitAtSafe(b.board, pt.x, pt.y);
      if (occ && occ.alive && occ.uid !== proj.casterUid && !(Array.isArray(proj.hitUids) && proj.hitUids.includes(occ.uid))) {
        const skipAlly = proj.delivery === "aoe_heal_projectile" && occ.controlSide !== proj.controlSide;
        if (!skipAlly) {
          if (!Array.isArray(proj.hitUids)) proj.hitUids = [];
          proj.hitUids.push(occ.uid);
          hitUnits.push(occ);
          if (!soulPierce) {
            impacted = true;
            break;
          }
        }
      }

      if (proj.pathIndex >= proj.path.length - 1) {
        impacted = true;
        break;
      }
    }

    if (impacted) {
      proj.resolved = true;
      let targets = [];
      let affectedTiles = [{ x: proj.curX, y: proj.curY }];
      if (proj.delivery === "projectile") {
        targets = hitUnits.filter((u) => u && u.alive);
        if (targets.length === 0) {
          const atImp = getUnitAtSafe(b.board, proj.curX, proj.curY);
          if (atImp && atImp.alive && atImp.uid !== proj.casterUid) targets = [atImp];
        }
      } else {
        const effAoeR = Math.max(1, Number(proj.aoeRadius || 0));
        affectedTiles = physics?.computeAoeTiles
          ? physics.computeAoeTiles(b.board, proj.originX, proj.originY, proj.curX, proj.curY, effAoeR, proj.aoeShape)
          : [{ x: proj.curX, y: proj.curY }];
        targets = collectUnitsOnTiles(b.board, affectedTiles);
        if (proj.delivery === "aoe_heal_projectile") {
          targets = targets.filter((u) => u.controlSide === proj.controlSide);
        } else {
          targets = targets.filter((u) => u.uid !== proj.casterUid || proj.actionDef?.allowFriendly);
        }
      }
      mapAPI?.flashImpact?.({
        x: proj.curX,
        y: proj.curY,
        color: proj.color || "#f59e0b",
        isHeavy: proj.delivery !== "projectile",
      });
      if (proj.delivery !== "projectile") {
        for (const at of affectedTiles) {
          if (at.x === proj.curX && at.y === proj.curY) continue;
          mapAPI?.flashImpact?.({ x: at.x, y: at.y, color: proj.color || "#f59e0b", isHeavy: false });
        }
        mapAPI?.shakeBoard?.("light");
        playSfx("heavy");
      }
      pushLog(`💥 [비행 투사체 착탄] ${proj.actionDef.name} → (${proj.curX}, ${proj.curY})`, "sys");
      await resolveActionImpactAndEffects(caster, proj.actionDef, proj.curX, proj.curY, proj.curX, proj.curY, targets, affectedTiles, proj.rngRoll, {
        dmgBoostMult: proj.dmgBoostMult || 1,
        singleHitOnly: Boolean(proj.singleHitOnly),
      });
    } else {
      pushLog(`🚀 [투사체 이동] ${proj.actionDef.name}: (${proj.curX}, ${proj.curY}) [${proj.pathIndex}/${proj.path.length - 1}칸 · 속도 ${proj.speed}/반턴]`, "status");
    }
  }

  b.board.flyingProjectiles = b.board.flyingProjectiles.filter((p) => p && !p.resolved);
}

function recomputeEffectiveMoveTrait(unit) {
  if (!unit) return;
  if (!unit.baseMoveTrait) unit.baseMoveTrait = unit.moveTrait || "ground";
  const activeTraits = (Array.isArray(unit.statuses) ? unit.statuses : []).filter(
    (s) => s && s.type === "temp_trait" && s.trait
  );
  if (activeTraits.length > 0) {
    const latest = activeTraits[activeTraits.length - 1];
    unit.moveTrait = latest.trait === "flying" ? "fly" : latest.trait;
  } else {
    unit.moveTrait = unit.baseMoveTrait === "flying" ? "fly" : (unit.baseMoveTrait || "ground");
  }
}

function fullHealOnReflect(unit, label = "피해 반사") {
  if (!unit || !unit.alive) return 0;
  const mapAPI = getMapAPI();
  const maxHp = Math.max(1, Number(unit.maxHp || unit.hp || 1));
  const before = Number(unit.hp || 0);
  const missing = Math.max(0, maxHp - before);
  if (before < maxHp) {
    unit.hp = maxHp;
    syncUnitStats(unit);
    playSfx("heal");
    mapAPI?.showFloatingText?.(unit.x, unit.y, `반사 완치! +${missing}`, "heal");
    pushLog(`💚 ${unit.name}: [${label}] 반사 발동으로 체력 전부 회복! (+${missing} → ${unit.hp}/${maxHp})`, "heal");
  } else {
    pushLog(`💚 ${unit.name}: [${label}] 반사 발동 (이미 체력 최대 ${unit.hp}/${maxHp})`, "heal");
  }
  return missing;
}

function buildTempMobilityActions(unit) {
  if (!unit || !Array.isArray(unit.statuses)) return [];
  const labelMap = { teleport: "순간이동", dash: "돌진", charge: "돌격" };
  return unit.statuses
    .filter((s) => s && s.type === "temp_mobility" && s.remainingTurns > 0)
    .map((s) => {
      const mType = ["teleport", "dash", "charge"].includes(s.mobilityType) ? s.mobilityType : "teleport";
      const rng = Math.max(1, Number(s.range ?? s.teleportRange ?? s.distance ?? 6));
      return {
        id: `temp_mob_act_${s.id}`,
        name: `[임시] ${labelMap[mType] || mType} (${s.remainingTurns}T)`,
        desc: `임시 부여된 기동 스킬 (${s.remainingTurns}턴 남음 · 만료 시 자동 삭제)`,
        isBasic: false,
        isTempMobility: true,
        delivery: "status_only",
        judgment: "melee",
        range: rng,
        minRange: 0,
        directionMode: "any",
        aoeRadius: Math.max(0, Number(s.areaRadius || 0)),
        cooldown: 0,
        cooldownLeft: 0,
        apCost: 0,
        energyCost: 0,
        ammoCost: 0,
        durabilityCost: 0,
        hpCost: 0,
        damage: 0,
        damageScalePct: 0,
        effects: [
          {
            effectType: "mobility",
            type: "mobility",
            target: "self",
            mobilityType: mType,
            distance: Math.max(1, Number(s.distance ?? rng)),
            teleportRange: rng,
            areaRadius: Math.max(0, Number(s.areaRadius || 0)),
            wallSlamDamage: Math.max(0, Number(s.wallSlamDamage || 0)),
            selfHpPctDamage: Math.max(0, Number(s.selfHpPctDamage || 0)),
            allowPortalPass: s.allowPortalPass !== false,
            grantDuration: 0,
          },
        ],
        afterEffects: [],
      };
    });
}

function getUnitAllActions(unit) {
  if (!unit) return [];
  return [unit.basicAttack, ...(unit.skills || []), ...buildTempMobilityActions(unit)].filter(Boolean);
}

function matchesReflectType(entry, reflectTypes) {
  if (!Array.isArray(reflectTypes) || reflectTypes.length === 0) return true;
  if (!entry) return false;
  const deliv = String(entry.delivery || "");
  const judge = String(entry.judgment || "");
  const isDot = Boolean(entry.isDot || deliv === "dot");
  return reflectTypes.some((rt) => {
    if (rt === "dot") return isDot;
    if (rt === "ranged") return judge === "ranged" || deliv === "projectile" || deliv === "aoe_projectile";
    if (rt === "true") return judge === "true";
    return deliv === rt || judge === rt;
  });
}

function computeReflectableDamage(unit, eff = {}) {
  if (!unit || !unit.alive) return { total: 0, matched: [], byAttacker: new Map() };
  const log = Array.isArray(unit.damageLogPrevTurn) ? unit.damageLogPrevTurn : [];
  const reflectTypes = Array.isArray(eff.reflectTypes) ? eff.reflectTypes.filter(Boolean) : [];
  const includeArmor = eff.includeArmorDamage !== false;
  const pct = clamp(Number(eff.reflectPct ?? eff.pct ?? 100), 1, 500) / 100;
  const matched = [];
  const byAttacker = new Map();
  let totalRaw = 0;

  for (const entry of log) {
    if (!entry || !matchesReflectType(entry, reflectTypes)) continue;
    const val = includeArmor
      ? Number(entry.amount ?? (Number(entry.hpDamage || 0) + Number(entry.armorDamage || 0)))
      : Number(entry.hpDamage || 0);
    if (val <= 0) continue;
    matched.push(entry);
    totalRaw += val;
    if (entry.attackerUid) {
      byAttacker.set(entry.attackerUid, (byAttacker.get(entry.attackerUid) || 0) + val);
    }
  }
  const total = Math.max(0, Math.round(totalRaw * pct));
  return { total, totalRaw, matched, byAttacker, pct };
}

function applyReflectPrevTurnEffect(caster, actionDef, eff, effTargetList, rngRoll) {
  const b = state.battle;
  const mapAPI = getMapAPI();
  if (!b || !caster || !caster.alive) {
    if (caster && !caster.alive) pushLog(`⚠️ ${caster.name}: 사망 상태에서는 피해 반사 스킬을 사용할 수 없습니다.`, "status");
    return false;
  }
  const info = computeReflectableDamage(caster, eff);
  if (info.total <= 0) {
    mapAPI?.showFloatingText?.(caster.x, caster.y, "반사 피해 없음", "status");
    pushLog(`🪞 ${caster.name}: 전턴에 입은 해당 종류의 피해가 없어 반사가 발동되지 않았습니다.`, "status");
    return false;
  }

  const pierceFlags = {
    armorPierce: Boolean(eff.ignoreArmor),
    resistIgnore: Boolean(eff.ignoreResist),
  };
  const mode = eff.reflectTargetMode === "selected" ? "selected" : "attackers";
  let dealtAny = false;

  if (mode === "attackers" && info.byAttacker.size > 0) {
    for (const [attUid, rawSum] of info.byAttacker.entries()) {
      const att = getUnitByUidSafe(b.board, attUid);
      if (!att || !att.alive || att.uid === caster.uid) continue;
      const dmg = Math.max(1, Math.round(rawSum * info.pct));
      pushLog(`🪞 ${caster.name} → ${att.name} 전턴 피해 반사! (${dmg})`, "dmg");
      mapAPI?.flashProjectile?.({ fromX: caster.x, fromY: caster.y, toX: att.x, toY: att.y, color: "#c084fc", pierce: true, kind: "attack" });
      applyDamagePipelineToUnit(caster, att, { ...actionDef, name: `${actionDef.name} (반사)` }, {
        effectType: "damage",
        flatDamage: dmg,
        pierce: pierceFlags,
      }, rngRoll, { isReflectDamage: true });
      dealtAny = true;
    }
  } else {
    const targets = effTargetList.filter((u) => u && u.alive && u.controlSide !== caster.controlSide);
    for (const tgt of targets) {
      pushLog(`🪞 ${caster.name} → ${tgt.name} 전턴 피해 합산 반사! (${info.total})`, "dmg");
      mapAPI?.flashProjectile?.({ fromX: caster.x, fromY: caster.y, toX: tgt.x, toY: tgt.y, color: "#c084fc", pierce: true, kind: "attack" });
      applyDamagePipelineToUnit(caster, tgt, { ...actionDef, name: `${actionDef.name} (반사)` }, {
        effectType: "damage",
        flatDamage: info.total,
        pierce: pierceFlags,
      }, rngRoll, { isReflectDamage: true });
      dealtAny = true;
    }
  }

  if (dealtAny && eff.healFullOnReflect !== false && caster.alive) {
    fullHealOnReflect(caster, actionDef?.name || "피해 반사");
  }

  if (eff.consumeLog !== false && dealtAny) {
    const matchedSet = new Set(info.matched);
    caster.damageLogPrevTurn = (caster.damageLogPrevTurn || []).filter((e) => !matchedSet.has(e));
  }
  return dealtAny;
}

function checkGatherCondition(unit, cond, val, targetClasses) {
  if (!unit || !unit.alive) return false;
  if (Array.isArray(targetClasses) && targetClasses.length > 0 && !targetClasses.includes(unit.unitClass)) {
    return false;
  }
  if (!cond || cond === "none" || cond === "min_unit_count") return true;
  const hpPct = (Number(unit.hp || 0) / Math.max(1, Number(unit.maxHp || 1))) * 100;
  if (cond === "target_hp_below_pct") return hpPct <= Number(val ?? 50);
  if (cond === "target_hp_above_pct") return hpPct >= Number(val ?? 50);
  if (cond === "target_has_cc") return Array.isArray(unit.statuses) && unit.statuses.some((s) => s.type === "cc");
  if (cond === "target_has_status") {
    return (
      (unit.radiation || 0) > 0 ||
      (Array.isArray(unit.statuses) && unit.statuses.some((s) => ["cc", "dot", "bleed", "debuff", "infection"].includes(s.type)))
    );
  }
  return true;
}

function applyVortexGatherEffect(caster, actionDef, eff, impactX, impactY, rngRoll) {
  const b = state.battle;
  const mapAPI = getMapAPI();
  if (!b || !b.board || !caster) return 0;

  const cx = eff.centerMode === "self" ? caster.x : impactX;
  const cy = eff.centerMode === "self" ? caster.y : impactY;
  const radius = Math.max(1, Number(eff.radius ?? 3));
  const cond = eff.gatherCondition || "none";
  const condVal = Number(eff.conditionValue ?? 50);
  const tgtScope = eff.target || "enemy";
  const excludeBuilding = eff.excludeBuilding !== false;
  const excludeTitan = Boolean(eff.excludeTitan);
  const terrainPierce = Boolean(eff.terrainPierce);
  const pullDmg = Math.max(0, Number(eff.pullDamage ?? 0));
  const pullCcType = String(eff.pullCcType || "");
  const pullCcDur = Math.max(1, Number(eff.pullCcDuration ?? 1));

  // 수집 후보 필터링
  const candidates = getAllUnitsSafe(b.board, false).filter((u) => {
    if (!u || !u.alive) return false;
    if (excludeBuilding && u.unitClass === "building") return false;
    if (excludeTitan && u.unitClass === "titan") return false;
    if (tgtScope === "enemy" && u.controlSide === caster.controlSide) return false;
    if (tgtScope === "ally" && u.controlSide !== caster.controlSide) return false;
    if (tgtScope !== "all" && u.uid === caster.uid) return false;
    const dist = Math.max(Math.abs(u.x - cx), Math.abs(u.y - cy));
    if (dist > radius) return false;
    return checkGatherCondition(u, cond, condVal, eff.targetClasses);
  });

  if (cond === "min_unit_count" && candidates.length < Math.max(1, Math.floor(condVal || 1))) {
    pushLog(`🌪️ [${actionDef.name}] 집결 조건 미충족 (${candidates.length}/${Math.max(1, Math.floor(condVal || 1))}명)`, "status");
    return 0;
  }
  if (candidates.length === 0) {
    pushLog(`🌪️ [${actionDef.name}] 반경 ${radius}칸 내 조건에 맞는 모을 대상이 없습니다.`, "status");
    return 0;
  }

  // 중심에서 가까운 순으로 정렬 (먼저 가운데 빈칸부터 채우기)
  candidates.sort((a, z) => {
    const da = Math.abs(a.x - cx) + Math.abs(a.y - cy);
    const dz = Math.abs(z.x - cx) + Math.abs(z.y - cy);
    return da - dz;
  });

  // 중심 타일부터 BFS 나선형으로 사용 가능한 집결 좌석 생성
  const seats = [];
  const visited = new Set([`${cx},${cy}`]);
  const q = [{ x: cx, y: cy }];
  while (q.length > 0 && seats.length < candidates.length + 12) {
    const cur = q.shift();
    seats.push(cur);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      const k = `${nx},${ny}`;
      if (visited.has(k)) continue;
      const tile = getTileSafe(b.board, nx, ny);
      if (!tile) continue;
      visited.add(k);
      q.push({ x: nx, y: ny });
    }
  }

  let movedCount = 0;
  for (const u of candidates) {
    // 자신과 겹치지 않는 가장 가까운 빈 집결 타일 찾기
    let dest = null;
    for (const s of seats) {
      const t = getTileSafe(b.board, s.x, s.y);
      if (!t || (t.height === "high_wall" && !terrainPierce)) continue;
      const occ = getUnitAtSafe(b.board, s.x, s.y);
      if (!occ || occ.uid === u.uid) {
        dest = s;
        break;
      }
    }
    if (!dest) continue;

    // 한 칸씩 중심 좌석까지 끌어오며 중간 투사체/장판/벽 체크!
    const pullPath = [{ x: u.x, y: u.y }];
    let guard = 0;
    while ((u.x !== dest.x || u.y !== dest.y) && guard < 20 && u.alive) {
      guard += 1;
      const stepX = u.x + Math.sign(dest.x - u.x);
      const stepY = u.y + Math.sign(dest.y - u.y);
      const nextTile = getTileSafe(b.board, stepX, stepY);
      if (!nextTile) break;
      if (nextTile.height === "high_wall" && !terrainPierce) break;
      const blocker = getUnitAtSafe(b.board, stepX, stepY);
      if (blocker && blocker.uid !== u.uid) break;
      u.x = stepX;
      u.y = stepY;
      pullPath.push({ x: stepX, y: stepY });

      const projHit = checkProjectileInterceptAtTile(u, stepX, stepY);
      if (!u.alive || projHit.shouldStop) break;
      checkZoneTriggerAtTile(u, stepX, stepY);
      if (!u.alive) break;
    }

    if (pullPath.length > 1) {
      mapAPI?.flashMovePath?.(pullPath, "#a855f7");
      movedCount += 1;
    }

    if (u.alive && pullDmg > 0) {
      applyDamagePipelineToUnit(caster, u, actionDef, { effectType: "damage", flatDamage: pullDmg, pierce: {} }, rngRoll);
    }
    if (u.alive && pullCcType && !isImmunityBlocked(u, pullCcType) && !isImmunityBlocked(u, "cc")) {
      const ex = u.statuses.find((s) => s.type === "cc" && s.ccType === pullCcType);
      if (ex) ex.remainingTurns = Math.max(ex.remainingTurns, pullCcDur);
      else u.statuses.push({ type: "cc", ccType: pullCcType, remainingTurns: pullCcDur, casterUid: caster.uid });
      mapAPI?.showFloatingText?.(u.x, u.y, ccLabel(pullCcType), "cc");
    }
  }

  mapAPI?.flashImpact?.({ x: cx, y: cy, color: "#a855f7", isHeavy: true });
  pushLog(`🌪️ [${actionDef.name}] (${cx}, ${cy}) 중심으로 유닛 ${movedCount}/${candidates.length}기 집결 완료!`, "sys");
  return movedCount;
}

function getRedirectProjectilesEff(actionDef) {
  if (!actionDef) return null;
  const fromEff = Array.isArray(actionDef.effects)
    ? actionDef.effects.find((ef) => (ef?.effectType || ef?.type) === "redirect_projectiles")
    : null;
  if (fromEff) return fromEff;
  return Array.isArray(actionDef.afterEffects)
    ? actionDef.afterEffects.find((ef) => (ef?.effectType || ef?.type) === "redirect_projectiles") || null
    : null;
}

function getAllBoardTileKeys(board) {
  const keys = new Set();
  if (!board) return keys;
  const w = Number(board.width || 0);
  const h = Number(board.height || 0);
  if (w > 0 && h > 0) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        keys.add(tileKeyOf(x, y));
      }
    }
    return keys;
  }
  if (Array.isArray(board.tiles)) {
    for (const row of board.tiles) {
      if (Array.isArray(row)) {
        for (const t of row) if (t) keys.add(tileKeyOf(t.x, t.y));
      } else if (row) {
        keys.add(tileKeyOf(row.x, row.y));
      }
    }
  }
  return keys;
}

function findMatchingProjectilesForRedirect(board, caster, eff, cx, cy, allowCasterFallback = false) {
  if (!board || !Array.isArray(board.flyingProjectiles)) return [];
  const radius = Math.max(1, Number(eff?.radius ?? 4));
  const sideFilter = eff?.projSideFilter || "enemy";
  const sideOk = (proj) => {
    if (!proj || proj.resolved) return false;
    if (sideFilter === "enemy" && proj.controlSide === caster.controlSide) return false;
    if (sideFilter === "ally" && proj.controlSide !== caster.controlSide) return false;
    return true;
  };
  let matched = board.flyingProjectiles.filter(
    (proj) => sideOk(proj) && Math.max(Math.abs(proj.curX - cx), Math.abs(proj.curY - cy)) <= radius
  );
  if (matched.length === 0 && allowCasterFallback && caster && (cx !== caster.x || cy !== caster.y)) {
    matched = board.flyingProjectiles.filter(
      (proj) => sideOk(proj) && Math.max(Math.abs(proj.curX - caster.x), Math.abs(proj.curY - caster.y)) <= radius
    );
  }
  return matched;
}

function applyRedirectProjectilesEffect(caster, actionDef, eff, impactX, impactY, opts = {}) {
  const b = state.battle;
  const mapAPI = getMapAPI();
  const physics = getPhysicsAPI();
  if (!b || !b.board || !Array.isArray(b.board.flyingProjectiles)) return 0;

  const destOverride = opts.secondaryTarget || null;
  const forceReflectToCaster = Boolean(opts.forceReflectToCaster);
  const mode = eff.redirectMode || "chosen_tile";
  const minCount = Math.max(1, Number(eff.minProjCount ?? 1));

  // 탐색 중심(cx, cy)과 조종 목표 지점(destX, destY)을 분리!
  const cx = eff.centerMode === "self" ? caster.x : impactX;
  const cy = eff.centerMode === "self" ? caster.y : impactY;
  const matched = findMatchingProjectilesForRedirect(
    b.board,
    caster,
    eff,
    cx,
    cy,
    mode !== "destroy"
  );

  if (matched.length < minCount) {
    pushLog(`🌀 [${actionDef.name}] 조종 조건 미충족 (투사체 ${matched.length}/${minCount}개)`, "status");
    return 0;
  }

  const rebuildLinePath = (x0, y0, x1, y1) => {
    if (physics?.traceProjectile) {
      const tr = physics.traceProjectile(b.board, x0, y0, x1, y1, { terrainPierce: true, soulPierce: true });
      if (Array.isArray(tr?.path) && tr.path.length > 0) return tr.path;
    }
    const pts = [{ x: x0, y: y0 }];
    let px = x0;
    let py = y0;
    let guard = 0;
    while ((px !== x1 || py !== y1) && guard < 40) {
      guard += 1;
      px += Math.sign(x1 - px);
      py += Math.sign(y1 - py);
      pts.push({ x: px, y: py });
    }
    return pts;
  };

  let count = 0;
  for (const proj of matched) {
    if (mode === "destroy") {
      proj.resolved = true;
      mapAPI?.flashImpact?.({ x: proj.curX, y: proj.curY, color: "#38bdf8", isHeavy: false });
      pushLog(`🌀 [${actionDef.name}] 비행 투사체 [${proj.actionDef?.name || "투사체"}] 요격 소멸!`, "sys");
      count += 1;
      continue;
    }

    const origCaster = getUnitByUidSafe(b.board, proj.casterUid);
    let tx;
    let ty;
    if (destOverride && !forceReflectToCaster) {
      tx = Number(destOverride.x);
      ty = Number(destOverride.y);
    } else if (forceReflectToCaster) {
      tx = origCaster && origCaster.alive ? origCaster.x : proj.originX;
      ty = origCaster && origCaster.alive ? origCaster.y : proj.originY;
    } else if (mode === "chosen_tile" || mode === "pull_to_tile") {
      tx = Number(impactX);
      ty = Number(impactY);
    } else if (eff.centerMode === "self" && (impactX !== caster.x || impactY !== caster.y)) {
      tx = Number(impactX);
      ty = Number(impactY);
    } else {
      tx = origCaster && origCaster.alive ? origCaster.x : proj.originX;
      ty = origCaster && origCaster.alive ? origCaster.y : proj.originY;
    }

    proj.origCasterUid = proj.origCasterUid || proj.casterUid;
    proj.origSide = proj.origSide || proj.controlSide;
    proj.casterAtk = Math.max(
      Number(proj.casterAtk || 0),
      Number(origCaster?.atk ?? origCaster?.stats?.atk ?? 0),
      Number(caster.atk || 0)
    );
    proj.originX = proj.curX;
    proj.originY = proj.curY;
    proj.casterUid = caster.uid;
    proj.casterName = caster.name;
    proj.controlSide = caster.controlSide;
    proj.redirected = true;
    proj._lastPortalId = null;
    proj.dirX = Math.sign(tx - proj.curX);
    proj.dirY = Math.sign(ty - proj.curY);
    proj.path = rebuildLinePath(proj.curX, proj.curY, tx, ty);
    proj.pathIndex = 0;
    proj.hitUids = [];
    proj.color = mode === "pull_to_tile" ? "#a855f7" : "#c084fc";
    mapAPI?.flashProjectile?.({ fromX: proj.curX, fromY: proj.curY, toX: tx, toY: ty, color: proj.color, pierce: true });
    pushLog(`🌀 [${actionDef.name}] 투사체 [${proj.actionDef?.name || "투사체"}] 소유권 전환(${caster.controlSide}) → (${tx},${ty})로 조종/반사!`, "sys");
    count += 1;
  }

  b.board.flyingProjectiles = b.board.flyingProjectiles.filter((p) => p && !p.resolved);
  return count;
}

async function resolveActionImpactAndEffects(caster, actionDef, tx, ty, impactX, impactY, targets, affectedTiles, rngRoll, opts = {}) {
  const b = state.battle;
  const mapAPI = getMapAPI();
  const delivery = actionDef.delivery || "melee";
  const effects = Array.isArray(actionDef.effects) ? actionDef.effects : [];
  const rawHits = Math.max(1, Number(actionDef.hits ?? 1));
  const totalHits = opts.singleHitOnly ? 1 : rawHits * (actionDef.doubleAttack ? 2 : 1);
  const splitCoords = !opts.singleHitOnly && Array.isArray(opts.splitTargets) && opts.splitTargets.length > 0 ? opts.splitTargets : null;
  const dmgBoostMult = Math.max(0.1, Number(opts.dmgBoostMult ?? 1));
  const isNonDamageDelivery = ["status_only", "heal", "aoe_heal", "aoe_heal_projectile", "terraform", "summon_skill_card"].includes(delivery);
  const hasExplicitDamageEffect = effects.some((e) => e && (e.effectType || e.type) === "damage");
  const hasNonDamageEffectsOnly = !actionDef.isBasic && effects.length > 0 && !hasExplicitDamageEffect;
  const hasBaseAttackPower =
    !isNonDamageDelivery &&
    !hasExplicitDamageEffect &&
    (actionDef.isBasic
      ? Number(actionDef.damage || 0) > 0 || Number(actionDef.damageScalePct ?? 100) > 0
      : Number(actionDef.damage || 0) > 0 || (!hasNonDamageEffectsOnly && Number(actionDef.damageScalePct ?? 0) > 0));
  const dealtByTargetUid = new Map();
  const recordDealt = (tgt, res) => {
    if (!tgt || !res) return;
    const prev = dealtByTargetUid.get(tgt.uid) || 0;
    dealtByTargetUid.set(tgt.uid, prev + Math.max(0, Number(res.finalHpDamage || 0)));
  };

  let effTargetList = targets;
  if (splitCoords) {
    const splitUnits = [];
    const seenSplit = new Set();
    for (const pt of splitCoords) {
      const u = pt?.uid ? getUnitByUidSafe(b.board, pt.uid) : getUnitAtSafe(b.board, pt.x, pt.y);
      if (u && !seenSplit.has(u.uid)) {
        seenSplit.add(u.uid);
        splitUnits.push(u);
      }
    }
    if (splitUnits.length > 0) effTargetList = splitUnits;
  }

  const defaultActionScalePct = actionDef.isBasic ? 100 : 0;
  if (hasBaseAttackPower) {
    const baseDmgEff = {
      effectType: "damage",
      type: "damage",
      damage: Number(actionDef.damage || 0) * dmgBoostMult,
      damageScalePct: Number(actionDef.damageScalePct ?? defaultActionScalePct) * dmgBoostMult,
      pierce: actionDef.pierce || actionDef.pierceFlags || {},
      chancePct: 100,
    };

    if (splitCoords) {
      let splitHitCount = 0;
      for (let h = 0; h < splitCoords.length; h++) {
        const pt = splitCoords[h];
        const tgt = pt?.uid ? getUnitByUidSafe(b.board, pt.uid) : getUnitAtSafe(b.board, pt.x, pt.y);
        if (!tgt || !tgt.alive || (!actionDef.allowFriendly && tgt.controlSide === caster.controlSide)) continue;
        splitHitCount += 1;
        const dmgRes = applyDamagePipelineToUnit(caster, tgt, actionDef, baseDmgEff, rngRoll, { comboIdx: h });
        recordDealt(tgt, dmgRes);
        if (splitCoords.length > 1 && h < splitCoords.length - 1) {
          mapAPI?.render?.();
          renderUI();
          await sleep(140);
        }
      }
      if (splitHitCount > 0) pushLog(`🎯 타수 분할 ${splitHitCount}타 완료!`, "sys");
    } else {
      const dmgTargets = effTargetList.filter(
        (tgt) => tgt && tgt.alive && (actionDef.allowFriendly || tgt.controlSide !== caster.controlSide)
      );
      if (dmgTargets.length === 0) {
        mapAPI?.showFloatingText?.(tx, ty, "빗나감", "immune");
        pushLog(`${caster.name}: 공격 범위에 적이 없습니다.`, "status");
      } else {
        for (let h = 0; h < totalHits; h++) {
          let hitAny = false;
          for (const tgt of dmgTargets) {
            if (!tgt.alive) continue;
            hitAny = true;
            const dmgRes = applyDamagePipelineToUnit(caster, tgt, actionDef, baseDmgEff, rngRoll, { comboIdx: h });
            recordDealt(tgt, dmgRes);
          }
          if (hitAny && totalHits > 1 && h < totalHits - 1) {
            mapAPI?.render?.();
            renderUI();
            await sleep(175);
          }
        }
        if (actionDef.doubleAttack) pushLog(`⚡ 두번공격! (${totalHits}타 적중)`, "sys");
        else if (totalHits > 1) pushLog(`🔥 ${totalHits}연타 콤보 완료!`, "sys");
      }
    }
  }

  // 효과 리스트(effects[]) 순차 실행 (armor_break/resist_break/pierce_rule/range_mod는 파이프라인·지오메트리에서 이미 반영)
  for (let ei = 0; ei < effects.length; ei++) {
    const eff = effects[ei];
    if (!eff) continue;
    const effType = eff.effectType || eff.type || "damage";
    if (["armor_break", "resist_break", "pierce_rule", "range_mod"].includes(effType)) continue;
    const chance = Number(eff.chancePct ?? 100);
    const derivedRoll = (rngRoll + ei * 17.31) % 100;
    if (chance < 100 && derivedRoll >= chance) {
      pushLog(`[${actionDef.name}] ${effType} 확률 미발동 (${chance}%)`, "status");
      continue;
    }

    if (effType === "terraform") {
      for (const pt of affectedTiles) {
        mapAPI?.applyTerraform?.(pt.x, pt.y, eff.terraformType || "build_wall", {
          ownerSide: caster.controlSide,
          casterUid: caster.uid,
          ...(eff.options || {}),
          zoneType: eff.zoneType,
          turnsLeft: eff.zoneDuration || eff.duration || 3,
        });
      }
      continue;
    }
    if (effType === "summon_skill_card") {
      if (delivery !== "summon_skill_card") {
        summonSkillCardOnBoard(caster, resolveSummonSkillCardDef(eff, actionDef), impactX, impactY);
      }
      continue;
    }
    if (effType === "revive") {
      handleReviveEffect(caster, actionDef, eff);
      continue;
    }
    if (effType === "reflect_prev_turn") {
      if (Number(eff.duration ?? eff.turns ?? 0) > 0) {
        const refTargets =
          eff.target === "ally"
            ? effTargetList.filter((u) => u && u.alive && u.controlSide === caster.controlSide)
            : eff.target === "enemy"
            ? effTargetList.filter((u) => u && u.alive && u.controlSide !== caster.controlSide)
            : [caster];
        for (const rt of refTargets.length > 0 ? refTargets : [caster]) {
          applySingleEffectToTarget(caster, rt, actionDef, { ...eff, effectType: "reflect_prev_turn", type: "reflect_prev_turn" }, rt.x, rt.y, rngRoll);
        }
      } else {
        applyReflectPrevTurnEffect(caster, actionDef, eff, effTargetList, rngRoll);
      }
      continue;
    }
    if (effType === "vortex_gather") {
      applyVortexGatherEffect(caster, actionDef, eff, impactX, impactY, rngRoll);
      continue;
    }
    if (effType === "redirect_projectiles") {
      applyRedirectProjectilesEffect(caster, actionDef, eff, impactX, impactY, {
        secondaryTarget: opts.secondaryTarget || null,
        forceReflectToCaster: Boolean(opts.forceReflectToCaster),
      });
      continue;
    }
    if (effType === "portal_zone") {
      const sec = opts.secondaryTarget;
      const bx = sec ? sec.x : (eff.portalExitX !== null && eff.portalExitX !== undefined && eff.portalExitX !== "" ? Number(eff.portalExitX) : impactX + Number(eff.portalExitOffsetX ?? 3));
      const by = sec ? sec.y : (eff.portalExitY !== null && eff.portalExitY !== undefined && eff.portalExitY !== "" ? Number(eff.portalExitY) : impactY + Number(eff.portalExitOffsetY ?? 0));
      createPortalPair(b.board, caster, impactX, impactY, bx, by, eff);
      continue;
    }
    if (effType === "mobility" && (eff.mobilityType === "teleport" || eff.mobilityType === "dash" || eff.mobilityType === "charge")) {
      if (Number(eff.grantDuration ?? eff.tempDuration ?? 0) > 0) {
        const mobTargets =
          eff.target === "ally"
            ? effTargetList.filter((u) => u && u.alive && u.controlSide === caster.controlSide)
            : eff.target === "enemy"
            ? effTargetList.filter((u) => u && u.alive && u.controlSide !== caster.controlSide)
            : [caster];
        for (const mt of mobTargets.length > 0 ? mobTargets : [caster]) {
          applySingleEffectToTarget(caster, mt, actionDef, { ...eff, effectType: "mobility", type: "mobility" }, mt.x, mt.y, rngRoll);
        }
      } else {
        applyMobilityEffect(caster, effTargetList[0] || null, eff, impactX, impactY, rngRoll);
      }
      continue;
    }

    const wantsSelf = Boolean(eff.targetSelf || eff.target === "self");
    const effTargets = wantsSelf
      ? [caster]
      : eff.target === "enemy"
      ? effTargetList.filter((u) => u && u.alive && u.controlSide !== caster.controlSide)
      : eff.target === "ally"
      ? effTargetList.filter((u) => u && u.alive && u.controlSide === caster.controlSide)
      : effTargetList;
    if (effTargets.length === 0) continue;

    if (effType === "lifesteal") {
      const pct = clamp(Number(eff.lifestealPct ?? eff.pct ?? eff.value ?? 30), 1, 200);
      let totalDealt = 0;
      for (const tgt of effTargets) {
        if (!tgt) continue;
        totalDealt += dealtByTargetUid.get(tgt.uid) || 0;
      }
      if (totalDealt > 0 && caster.alive) {
        const healAmt = Math.max(1, Math.round(totalDealt * (pct / 100)));
        applyHealPipelineToUnit(caster, caster, healAmt, Boolean(eff.ignoreRadiation));
        pushLog(`🩸 ${caster.name} 흡혈 발동! (피해 ${totalDealt}의 ${pct}% → HP +${healAmt})`, "heal");
      }
      continue;
    }

    if (effType === "damage" && splitCoords) {
      const effScaleDefault = actionDef.isBasic ? 100 : 0;
      const boostedEff = {
        ...eff,
        effectType: "damage",
        type: "damage",
        damage: Number(eff.damage ?? eff.amount ?? 0) * dmgBoostMult,
        damageScalePct: Number(eff.damageScalePct ?? eff.scalePct ?? effScaleDefault) * dmgBoostMult,
      };
      for (let h = 0; h < splitCoords.length; h++) {
        const pt = splitCoords[h];
        const tgt = pt?.uid ? getUnitByUidSafe(b.board, pt.uid) : getUnitAtSafe(b.board, pt.x, pt.y);
        if (!tgt || !tgt.alive) continue;
        if (!eff.allowFriendly && !actionDef.allowFriendly && !wantsSelf && tgt.controlSide === caster.controlSide) continue;
        const dmgRes = applyDamagePipelineToUnit(caster, tgt, actionDef, boostedEff, rngRoll, { comboIdx: h });
        recordDealt(tgt, dmgRes);
        if (!opts.syncImpact && splitCoords.length > 1 && h < splitCoords.length - 1) {
          mapAPI?.render?.();
          renderUI();
          await sleep(140);
        }
      }
    } else {
      for (const tgt of effTargets) {
        if (!tgt || !tgt.alive) continue;
        if (effType === "damage") {
          if (!eff.allowFriendly && !actionDef.allowFriendly && !wantsSelf && tgt.controlSide === caster.controlSide) {
            continue;
          }
          const effHits = opts.singleHitOnly ? 1 : Math.max(1, Number(eff.hits ?? rawHits ?? 1)) * (actionDef.doubleAttack ? 2 : 1);
          const effScaleDefault = actionDef.isBasic ? 100 : 0;
          const boostedEff = {
            ...eff,
            effectType: "damage",
            type: "damage",
            damage: Number(eff.damage ?? eff.amount ?? 0) * dmgBoostMult,
            damageScalePct: Number(eff.damageScalePct ?? eff.scalePct ?? effScaleDefault) * dmgBoostMult,
          };
          for (let h = 0; h < effHits; h++) {
            if (!tgt.alive) break;
            const dmgRes = applyDamagePipelineToUnit(caster, tgt, actionDef, boostedEff, rngRoll, { comboIdx: h });
            recordDealt(tgt, dmgRes);
            if (!opts.syncImpact && effHits > 1 && h < effHits - 1) {
              mapAPI?.render?.();
              renderUI();
              await sleep(175);
            }
          }
        } else {
          applySingleEffectToTarget(caster, tgt, actionDef, { ...eff, effectType: effType, type: effType }, impactX, impactY, rngRoll);
        }
      }
    }
  }

  if (Array.isArray(actionDef.afterEffects) && actionDef.afterEffects.length > 0) {
    for (const after of actionDef.afterEffects) {
      if (!after) continue;
      const aType = after.effectType || after.type || "resource_ops";
      if (aType === "reflect_prev_turn") {
        if (Number(after.duration ?? after.turns ?? 0) > 0) {
          const refTargets =
            after.target === "ally"
              ? effTargetList.filter((u) => u && u.alive && u.controlSide === caster.controlSide)
              : [caster];
          for (const rt of refTargets.length > 0 ? refTargets : [caster]) {
            applySingleEffectToTarget(caster, rt, actionDef, { ...after, effectType: "reflect_prev_turn", type: "reflect_prev_turn" }, rt.x, rt.y, rngRoll);
          }
        } else {
          applyReflectPrevTurnEffect(caster, actionDef, after, effTargetList, rngRoll);
        }
        continue;
      }
      if (aType === "vortex_gather") {
        applyVortexGatherEffect(caster, actionDef, after, impactX, impactY, rngRoll);
        continue;
      }
      if (aType === "redirect_projectiles") {
        applyRedirectProjectilesEffect(caster, actionDef, after, impactX, impactY, {
          secondaryTarget: opts.secondaryTarget || null,
          forceReflectToCaster: Boolean(opts.forceReflectToCaster),
        });
        continue;
      }
      const isSelfAfter = Boolean(after.targetSelf || after.target === "self");
      let aTargets = [];
      if (isSelfAfter) {
        aTargets = caster && caster.alive ? [caster] : [];
      } else if (after.target === "ally") {
        aTargets = effTargetList.filter((u) => u && u.alive && u.controlSide === caster.controlSide);
      } else if (after.target === "enemy" || after.target === "target" || after.target === "hit") {
        // 적중한 상대에게만 적용 (시전자 본인에게 잘못 떨어지지 않도록 caster 폴백 제거!)
        aTargets = effTargetList.filter((u) => u && u.alive && u.controlSide !== caster.controlSide);
      } else {
        // target 미지정 시: 자가버프 계열만 caster, 해로운 효과(CC/피해/도트/출혈 등)는 적중한 대상만
        const harmfulSet = new Set(["damage", "dot", "bleed", "cc", "radiation", "hook", "infection", "armor_break", "resist_break", "armor_steal", "resist_steal"]);
        aTargets = harmfulSet.has(aType)
          ? effTargetList.filter((u) => u && u.alive && u.controlSide !== caster.controlSide)
          : effTargetList.filter((u) => u && u.alive);
      }
      if (aTargets.length === 0) continue;
      for (const aTarget of aTargets) {
        if (!aTarget || !aTarget.alive) continue;
        if (aType === "damage") {
          applyDamagePipelineToUnit(caster, aTarget, actionDef, { ...after, effectType: "damage", type: "damage" }, rngRoll);
        } else {
          applySingleEffectToTarget(caster, aTarget, actionDef, { ...after, effectType: aType, type: aType }, aTarget.x, aTarget.y, rngRoll);
        }
      }
    }
  }

  const durTotal = Math.max(0, Math.trunc(Number(actionDef.duration || 0)));
  const hasPerTurnChanges = Array.isArray(actionDef.perTurnChanges) && actionDef.perTurnChanges.length > 0;
  const isNonRepeatableDelivery = ["summon_skill_card", "terraform"].includes(delivery);
  const hasNonRepeatableOnly =
    Array.isArray(actionDef.effects) &&
    actionDef.effects.length > 0 &&
    actionDef.effects.every((e) => {
      const t = e?.effectType || e?.type;
      if (["portal_zone", "summon_skill_card", "revive", "terraform", "self_armor", "self_resist", "temp_trait", "self_debuff", "hook", "redirect_projectiles"].includes(t)) {
        return true;
      }
      if (t === "reflect_prev_turn" && Number(e?.duration ?? e?.turns ?? 0) > 0) return true;
      if (t === "mobility" && Number(e?.grantDuration ?? e?.tempDuration ?? 0) > 0) return true;
      return false;
    });
  const shouldRegisterRepeatSkill =
    !opts.fromDurationTick &&
    !actionDef.isBasic &&
    durTotal > 1 &&
    !isNonRepeatableDelivery &&
    !hasNonRepeatableOnly;

  if (!opts.fromDurationTick && actionDef.selfDebuff?.enabled) {
    const sd = actionDef.selfDebuff;
    if (shouldRegisterRepeatSkill && sd.applyWhileDuration !== false) {
      applySelfDebuffBundle(caster, caster, sd, {
        sourceName: `${actionDef.name} (지속 중)`,
        isFromCharge: false,
        durationOverride: 1,
      });
    } else if (sd.applyOnCast) {
      applySelfDebuffBundle(caster, caster, sd, {
        sourceName: actionDef.name,
        isFromCharge: false,
        durationOverride: Math.max(1, Number(sd.duration || 1)),
      });
    }
  }

  if (!opts.fromDurationTick && durTotal > 0 && (hasPerTurnChanges || shouldRegisterRepeatSkill)) {
    const primaryTarget = effTargetList.find((u) => u && u.alive && u.uid !== caster.uid) || effTargetList.find((u) => u && u.alive) || null;
    if (shouldRegisterRepeatSkill) {
      b.activeDurations.push({
        id: uidGen("dur_skill"),
        mode: "repeat_skill",
        casterUid: caster.uid,
        casterSide: caster.controlSide,
        targetUid: primaryTarget?.uid || null,
        tx: impactX,
        ty: impactY,
        skillName: actionDef.name,
        remainingTurns: durTotal - 1,
        actionSnapshot: JSON.parse(JSON.stringify(actionDef)),
        perTurnChanges: hasPerTurnChanges ? JSON.parse(JSON.stringify(actionDef.perTurnChanges)) : [],
        selfDebuff: actionDef.selfDebuff?.enabled ? JSON.parse(JSON.stringify(actionDef.selfDebuff)) : null,
      });
      pushLog(`🔁 [${actionDef.name}] ${durTotal}턴 지속 등록 — 앞으로 ${durTotal - 1}턴 동안 내 턴마다 자동 발사됩니다!`, "status");
    } else if (hasPerTurnChanges) {
      const durTargets = effTargetList.length > 0 ? effTargetList : [caster];
      for (const dt of durTargets) {
        if (!dt.alive) continue;
        b.activeDurations.push({
          id: uidGen("dur"),
          mode: "per_turn_changes",
          casterUid: caster.uid,
          casterSide: caster.controlSide,
          targetUid: dt.uid,
          skillName: actionDef.name,
          remainingTurns: durTotal,
          perTurnChanges: JSON.parse(JSON.stringify(actionDef.perTurnChanges)),
        });
      }
    }
  }
}

async function executeAction(caster, actionDef, tx, ty, opts = {}) {
  const b = state.battle;
  const mapAPI = getMapAPI();
  const physics = getPhysicsAPI();
  const schema = getSchema();
  if (!b || !caster || !caster.alive || !actionDef) return false;

  const isDurationTick = Boolean(opts.fromDurationTick);
  const avail = (opts.fromChargeRelease || isDurationTick) ? { ok: true, reason: "" } : checkActionAvailability(caster, actionDef);
  if (!avail.ok) {
    if (isManualControlSide(b, caster.controlSide)) notify(avail.reason, "warn");
    return false;
  }

  // 차징 개시 / 자율 발사 분기
  let chargedTurns = Number(opts.chargedTurns || 0);
  let postDebuffSpec = null;
  if (!opts.fromChargeRelease && !isDurationTick && !actionDef.isBasic && actionDef.useCharge) {
    const cfg = getChargeConfig(actionDef);
    const cs = caster.chargingState && caster.chargingState.skillId === actionDef.id ? caster.chargingState : null;
    const curCharged = cs ? Number(cs.chargedTurns || 0) : 0;
    if (curCharged >= cfg.minTurns || (opts.fromChargeFireBtn && curCharged >= cfg.minTurns)) {
      chargedTurns = curCharged;
      caster.chargingState = null;
      const hasCustomAfter = Boolean(actionDef.selfDebuff?.enabled && actionDef.selfDebuff.applyAfterCharge !== false);
      if (cfg.afterDebuffTurns > 0 && (cfg.requirement !== "free" || hasCustomAfter)) {
        postDebuffSpec = {
          req: cfg.requirement,
          turnsLeft: cfg.afterDebuffTurns,
          skillName: actionDef.name,
          selfDebuff: hasCustomAfter ? JSON.parse(JSON.stringify(actionDef.selfDebuff)) : null,
        };
      }
    } else if (caster.chargingState && caster.chargingState.skillId !== actionDef.id) {
      if (caster.controlSide === "ally") notify(`이미 [${caster.chargingState.skillName}] 차징 중입니다.`, "warn");
      return false;
    } else {
      return performChargeStep(caster, actionDef, tx, ty);
    }
  } else if (opts.fromChargeRelease && !actionDef.isBasic && actionDef.useCharge) {
    const cfg = getChargeConfig(actionDef);
    const hasCustomAfter = Boolean(actionDef.selfDebuff?.enabled && actionDef.selfDebuff.applyAfterCharge !== false);
    if (cfg.afterDebuffTurns > 0 && (cfg.requirement !== "free" || hasCustomAfter)) {
      postDebuffSpec = {
        req: cfg.requirement,
        turnsLeft: cfg.afterDebuffTurns,
        skillName: actionDef.name,
        selfDebuff: hasCustomAfter ? JSON.parse(JSON.stringify(actionDef.selfDebuff)) : null,
      };
    }
  }

  // 외부 커스텀 스킬 핸들러 우선 확인
  if (state.customSkillHandlers.has(actionDef.id)) {
    try {
      const customRes = await state.customSkillHandlers.get(actionDef.id)({
        battle: b,
        board: b.board,
        caster,
        actionDef,
        tx,
        ty,
      });
      if (customRes?.handled) {
        mapAPI?.render?.();
        checkVictoryCondition();
        renderUI();
        return true;
      }
    } catch (err) {
      console.error("[CombatSystem] customSkillHandler error:", err);
    }
  }

  // 1) 코스트 차감 (유저당 이동 1 · 공격 1 · 스킬 1 / 스킬카드는 독립 작동)
  if (caster.isSkillCard && caster.costMode === "one_time_free") {
    caster.oneTimeUsed = true;
  }
  const execSideApi = getSideTurnApi(caster.controlSide);
  const lim = getEffectiveSkillCosts(caster, actionDef);
  const energyCost = isDurationTick ? 0 : lim.energyCost;
  if (!isDurationTick) {
    if (actionDef.isBasic) {
      caster.attackedThisTurn = true;
      if (!caster.isSkillCard) execSideApi.attackUsed = true;
    } else {
      caster.skillUsedThisTurn = true;
      if (!caster.isSkillCard) execSideApi.skillUsed = true;
    }
    if (caster.useAmmo && caster.maxAmmo > 0 && actionDef.useAmmo !== false && actionDef.ammoCost > 0) {
      caster.ammo = Math.max(0, caster.ammo - Number(actionDef.ammoCost));
    }
    const durCost = Number(actionDef.durabilityCost ?? 0);
    const chargeDur = caster.useDurability && caster.maxDurability > 0 && (actionDef.useDurability === true || durCost > 0);
    if (chargeDur && durCost > 0) {
      caster.durability = Math.max(0, caster.durability - durCost);
    }
    if (energyCost > 0) {
      caster.energy = Math.max(0, (caster.energy || 0) - energyCost);
    }
    if (lim.hpCost > 0) {
      caster.hp = Math.max(1, caster.hp - lim.hpCost);
      syncUnitStats(caster);
    }
    if (!actionDef.isBasic) {
      if (lim.nextCooldown > 0) actionDef.cooldownLeft = lim.nextCooldown;
      actionDef.usesCount = lim.uses + 1;
      if (lim.mode === "block" && actionDef.blockLockAllSkills && Number(actionDef.blockCooldownTurns || 0) > 0) {
        caster.allSkillsBlockedTurns = Math.max(caster.allSkillsBlockedTurns || 0, Number(actionDef.blockCooldownTurns));
        pushLog(`🔒 ${caster.name}: 장기 블록형 스킬 사용으로 모든 스킬이 ${caster.allSkillsBlockedTurns}턴 동안 봉인됩니다.`, "status");
      }
    }
  }
  if (caster.isSkillCard) {
    pushLog(`✨ [스킬카드 작동] ${caster.name} → ${actionDef.name}`, "sys");
  }

  // 2) 단일 RNG 롤 기록
  const rngRoll = Math.floor(Math.random() * 10000) / 100;
  b.rngRolls.push({ round: b.round, casterUid: caster.uid, skillId: actionDef.id, tx, ty, rngRoll });

  const originUnit = caster.ridingVehicleUid ? getUnitByUidSafe(b.board, caster.ridingVehicleUid) || caster : caster;
  const geom = schema?.resolveActionGeometry ? schema.resolveActionGeometry(actionDef) : {
    range: Number(actionDef.range ?? 1),
    aoeRadius: Number(actionDef.aoeRadius ?? 0),
    aoeShape: actionDef.aoeShape || "circle",
    projectileSpeed: Number(actionDef.projectileSpeed || 0),
    delivery: actionDef.delivery || "melee",
  };
  const pierceFlags = schema?.resolveActionPierceEffects
    ? schema.resolveActionPierceEffects(actionDef).flags
    : actionDef.pierce || actionDef.pierceFlags || {};

  const boostDmgMult = Number(opts.boostDmgMult ?? (1 + (chargedTurns * Number(actionDef.chargeBoostDamagePctPerTurn || 0)) / 100));
  const boostSpeed = Number(opts.boostSpeed ?? chargedTurns * Number(actionDef.chargeBoostSpeedPerTurn || 0));
  const effProjSpeed = Math.max(0, Number(geom.projectileSpeed || 0) + boostSpeed);
  const effRange = Math.max(0, Number(geom.range || 0) + Number(opts.boostRange ?? chargedTurns * Number(actionDef.chargeBoostRangePerTurn || 0)));

  mapAPI?.animateUnitAttack?.(originUnit.uid, tx, ty);
  pushLog(
    `⚡ ${caster.name}: [${actionDef.name}] 시전 → (${tx}, ${ty})` +
      (chargedTurns > 0 ? ` [차징 ${chargedTurns}T 강화]` : "") +
      (energyCost > 0 ? ` [에너지 -${energyCost}]` : ""),
    "sys"
  );
  triggerPassives(caster, "onAttack", { actionDef, tx, ty });

  const hasHookEffInCast =
    (Array.isArray(actionDef.effects) && actionDef.effects.some((ef) => (ef?.effectType || ef?.type) === "hook")) ||
    (Array.isArray(actionDef.afterEffects) && actionDef.afterEffects.some((ef) => (ef?.effectType || ef?.type) === "hook"));
  if (!isDurationTick && !actionDef.isBasic && !hasHookEffInCast && physics?.breakNonPersistentHooksForCaster) {
    const broken = physics.breakNonPersistentHooksForCaster(b.board, caster.uid);
    if (broken?.removed?.length > 0) {
      if (mapAPI?.setHookLinks && b.board.hookLinks) mapAPI.setHookLinks(b.board.hookLinks);
      pushLog(`⛓️ ${caster.name}: 다른 스킬 [${actionDef.name}] 사용으로 비유지 후킹 연결 ${broken.removed.length}건 해제`, "status");
    }
  }

  // 3) 전달 방식(delivery 10종) + 반턴 비행 투사체 분기
  const delivery = geom.delivery || actionDef.delivery || "melee";
  let impactX = tx;
  let impactY = ty;
  let targets = [];
  let affectedTiles = [{ x: tx, y: ty }];

  const execSplitList = Array.isArray(opts.splitTargets) && opts.splitTargets.length > 0 ? opts.splitTargets : null;

  const isRedirectOnly =
    Array.isArray(actionDef.effects) &&
    actionDef.effects.length > 0 &&
    actionDef.effects.every((e) => (e?.effectType || e?.type) === "redirect_projectiles");
  if (!isRedirectOnly && (delivery === "projectile" || delivery === "aoe_projectile" || delivery === "aoe_heal_projectile")) {
    playSfx("projectile");
    if (effProjSpeed > 0) {
      if (execSplitList) {
        if (!Array.isArray(b.board.flyingProjectiles)) b.board.flyingProjectiles = [];
        for (let si = 0; si < execSplitList.length; si++) {
          const sp = execSplitList[si];
          const sx = Number(sp.x ?? tx);
          const sy = Number(sp.y ?? ty);
          const spRay = physics?.traceProjectile
            ? physics.traceProjectile(b.board, originUnit.x, originUnit.y, sx, sy, { terrainPierce: true, soulPierce: true }, {
                casterUid: caster.uid,
                maxRange: Math.max(effRange, 1),
                visual: false,
              }).path
            : [{ x: originUnit.x, y: originUnit.y }, { x: sx, y: sy }];
          const spProj = {
            id: uidGen("proj"),
            casterUid: caster.uid,
            casterName: caster.name,
            casterAtk: caster.atk || caster.stats?.atk || 0,
            controlSide: caster.controlSide,
            originX: originUnit.x,
            originY: originUnit.y,
            curX: originUnit.x,
            curY: originUnit.y,
            path: spRay,
            pathIndex: 0,
            speed: effProjSpeed,
            actionDef,
            delivery,
            aoeRadius: delivery === "projectile" ? Number(geom.aoeRadius ?? 0) : Math.max(1, Number(geom.aoeRadius || 0)),
            aoeShape: geom.aoeShape || "circle",
            pierce: pierceFlags,
            ignoreLowObstacle: Boolean(actionDef.ignoreLowObstacle),
            color: delivery === "aoe_heal_projectile" ? "#4ade80" : "#f59e0b",
            dirX: Math.sign(sx - originUnit.x),
            dirY: Math.sign(sy - originUnit.y),
            stepHistory: [{ x: originUnit.x, y: originUnit.y, step: 0 }],
            _lastPortalId: null,
            rngRoll: (rngRoll + si * 11.3) % 100,
            dmgBoostMult: boostDmgMult,
            singleHitOnly: true,
            resolved: false,
          };
          b.board.flyingProjectiles.push(spProj);
          await advanceFlyingProjectiles(spProj.id);
        }
        if (postDebuffSpec && caster.alive) {
          applyChargeRequirementPenalty(caster, postDebuffSpec.req);
          if (postDebuffSpec.turnsLeft > 1) {
            caster.postChargeDebuff = { req: postDebuffSpec.req, turnsLeft: postDebuffSpec.turnsLeft - 1, skillName: postDebuffSpec.skillName };
          }
          pushLog(`⚠️ ${caster.name}: [${postDebuffSpec.skillName}] 발사 후 너프 유지 (${postDebuffSpec.req} · ${postDebuffSpec.turnsLeft}턴)`, "status");
        }
        b.targeting = null;
        if (mapAPI?.recomputeFog) mapAPI.recomputeFog();
        if (mapAPI?.render) mapAPI.render();
        refreshUnitSelectionHighlights();
        checkVictoryCondition();
        renderUI();
        return true;
      }
      // 반턴마다 effProjSpeed 칸씩 비행하는 투사체 생성!
      const rawRay = physics?.traceProjectile
        ? physics.traceProjectile(b.board, originUnit.x, originUnit.y, tx, ty, { terrainPierce: true, soulPierce: true }, {
            casterUid: caster.uid,
            maxRange: Math.max(effRange, 1),
            visual: false,
          }).path
        : [{ x: originUnit.x, y: originUnit.y }, { x: tx, y: ty }];
      if (!Array.isArray(b.board.flyingProjectiles)) b.board.flyingProjectiles = [];
      const proj = {
        id: uidGen("proj"),
        casterUid: caster.uid,
        casterName: caster.name,
        casterAtk: caster.atk || caster.stats?.atk || 0,
        controlSide: caster.controlSide,
        originX: originUnit.x,
        originY: originUnit.y,
        curX: originUnit.x,
        curY: originUnit.y,
        path: rawRay,
        pathIndex: 0,
        speed: effProjSpeed,
        actionDef,
        delivery,
        aoeRadius: delivery === "projectile" ? Number(geom.aoeRadius ?? 0) : Math.max(1, Number(geom.aoeRadius || 0)),
        aoeShape: geom.aoeShape || "circle",
        pierce: pierceFlags,
        ignoreLowObstacle: Boolean(actionDef.ignoreLowObstacle),
        color: delivery === "aoe_heal_projectile" ? "#4ade80" : "#f59e0b",
        dirX: Math.sign(tx - originUnit.x),
        dirY: Math.sign(ty - originUnit.y),
        stepHistory: [{ x: originUnit.x, y: originUnit.y, step: 0 }],
        _lastPortalId: null,
        rngRoll,
        dmgBoostMult: boostDmgMult,
        resolved: false,
      };
      b.board.flyingProjectiles.push(proj);
      await advanceFlyingProjectiles(proj.id);
      if (postDebuffSpec && caster.alive) {
        applyPostChargeDebuff(caster, postDebuffSpec);
        pushLog(`⚠️ ${caster.name}: [${postDebuffSpec.skillName}] 발사 후 너프 유지 (${postDebuffSpec.req} · ${postDebuffSpec.turnsLeft}턴)`, "status");
      }
      b.targeting = null;
      if (mapAPI?.recomputeFog) mapAPI.recomputeFog();
      if (mapAPI?.render) mapAPI.render();
      refreshUnitSelectionHighlights();
      checkVictoryCondition();
      renderUI();
      return true;
    }

    if (execSplitList) {
      for (let si = 0; si < execSplitList.length; si++) {
        const sp = execSplitList[si];
        const sx = Number(sp.x ?? tx);
        const sy = Number(sp.y ?? ty);
        const spTrace = physics?.traceProjectile
          ? physics.traceProjectile(b.board, originUnit.x, originUnit.y, sx, sy, pierceFlags, {
              casterUid: caster.uid,
              maxRange: Math.max(effRange, 1),
              visual: false,
            })
          : { path: [{ x: originUnit.x, y: originUnit.y }, { x: sx, y: sy }], hitUnits: [getUnitAtSafe(b.board, sx, sy)].filter(Boolean), impactX: sx, impactY: sy };
        let spImpX = spTrace.impactX ?? sx;
        let spImpY = spTrace.impactY ?? sy;
        if (Array.isArray(spTrace.path) && spTrace.path.length > 1) {
          let lastPid = null;
          for (let pi = 1; pi < spTrace.path.length; pi++) {
            const pt = spTrace.path[pi];
            const pExit = findPortalExitTile(b.board, pt.x, pt.y, lastPid, "projectile");
            if (pExit) {
              lastPid = pExit.pairId;
              const rem = Math.max(1, (spTrace.path.length - 1) - pi);
              const contPath = buildPortalContinuedPath(b.board, pExit.x, pExit.y, Math.sign(sx - originUnit.x), Math.sign(sy - originUnit.y), rem);
              let finalPt = contPath[contPath.length - 1];
              const extraHits = [];
              for (const cp of contPath) {
                const cu = getUnitAtSafe(b.board, cp.x, cp.y);
                if (cu && cu.alive && cu.uid !== caster.uid) {
                  extraHits.push(cu);
                  finalPt = cp;
                  if (!pierceFlags.soulPierce && !pierceFlags.absolutePierce) break;
                }
              }
              spImpX = finalPt.x;
              spImpY = finalPt.y;
              spTrace.hitUnits = extraHits;
              break;
            }
          }
        }
        mapAPI?.flashProjectile?.({
          fromX: originUnit.x,
          fromY: originUnit.y,
          toX: spImpX,
          toY: spImpY,
          color: delivery === "aoe_heal_projectile" ? "#4ade80" : "#f59e0b",
          pierce: Boolean(pierceFlags.absolutePierce || pierceFlags.terrainPierce || pierceFlags.soulPierce),
          kind: delivery === "aoe_heal_projectile" ? "heal" : "attack",
        });
        let spTargets = [];
        let spTiles = [{ x: spImpX, y: spImpY }];
        if (delivery === "projectile") {
          const pickedUnit = sp.uid ? getUnitByUidSafe(b.board, sp.uid) : null;
          spTargets = Array.isArray(spTrace.hitUnits) ? spTrace.hitUnits.filter((u) => u && u.alive && u.uid !== caster.uid) : [];
          if (spTargets.length === 0) {
            const atImp = getUnitAtSafe(b.board, spImpX, spImpY);
            if (atImp && atImp.alive && atImp.uid !== caster.uid) spTargets = [atImp];
          }
          if (spTargets.length === 0 && pickedUnit && pickedUnit.alive && pickedUnit.uid !== caster.uid) {
            spTargets = [pickedUnit];
          }
        } else {
          const effAoeR = Math.max(1, Number(geom.aoeRadius || 0));
          spTiles = physics?.computeAoeTiles
            ? physics.computeAoeTiles(b.board, originUnit.x, originUnit.y, spImpX, spImpY, effAoeR, geom.aoeShape || "circle")
            : [{ x: spImpX, y: spImpY }];
          spTargets = collectUnitsOnTiles(b.board, spTiles);
          if (delivery === "aoe_heal_projectile") {
            spTargets = spTargets.filter((u) => u.controlSide === caster.controlSide);
          } else {
            spTargets = spTargets.filter((u) => u.uid !== caster.uid || actionDef.allowFriendly);
          }
          for (const at of spTiles) {
            mapAPI?.flashImpact?.({ x: at.x, y: at.y, color: delivery === "aoe_heal_projectile" ? "#4ade80" : "#f59e0b", isHeavy: at.x === spImpX && at.y === spImpY });
          }
          mapAPI?.shakeBoard?.("light");
        }
        await resolveActionImpactAndEffects(caster, actionDef, sx, sy, spImpX, spImpY, spTargets, spTiles, (rngRoll + si * 11.3) % 100, {
          dmgBoostMult: boostDmgMult,
          singleHitOnly: true,
        });
        if (execSplitList.length > 1 && si < execSplitList.length - 1 && typeof document !== "undefined" && !b._fastForwardProjectiles) {
          mapAPI?.render?.();
          renderUI();
          await sleep(120);
        }
      }
      pushLog(`🎯 분할 발사 ${execSplitList.length}타 완료!`, "sys");
      if (postDebuffSpec && caster.alive) {
        applyPostChargeDebuff(caster, postDebuffSpec);
        pushLog(`⚠️ ${caster.name}: [${postDebuffSpec.skillName}] 발사 후 너프 유지 (${postDebuffSpec.req} · ${postDebuffSpec.turnsLeft}턴)`, "status");
      }
      b.targeting = null;
      if (mapAPI?.recomputeFog) mapAPI.recomputeFog();
      if (mapAPI?.render) mapAPI.render();
      refreshUnitSelectionHighlights();
      checkVictoryCondition();
      renderUI();
      return true;
    }

    const trace = physics?.traceProjectile
      ? physics.traceProjectile(b.board, originUnit.x, originUnit.y, tx, ty, pierceFlags, {
          casterUid: caster.uid,
          maxRange: Math.max(effRange, 1),
          visual: false,
        })
      : { path: [{ x: originUnit.x, y: originUnit.y }, { x: tx, y: ty }], hitUnits: [getUnitAtSafe(b.board, tx, ty)].filter(Boolean), impactX: tx, impactY: ty };

    impactX = trace.impactX ?? tx;
    impactY = trace.impactY ?? ty;
    if (Array.isArray(trace.path) && trace.path.length > 1) {
      let lastPortalId = null;
      for (let pi = 1; pi < trace.path.length; pi++) {
        const pt = trace.path[pi];
        const pExit = findPortalExitTile(b.board, pt.x, pt.y, lastPortalId, "projectile");
        if (pExit) {
          lastPortalId = pExit.pairId;
          const rem = Math.max(1, (trace.path.length - 1) - pi);
          const dirX = Math.sign(tx - originUnit.x);
          const dirY = Math.sign(ty - originUnit.y);
          const contPath = buildPortalContinuedPath(b.board, pExit.x, pExit.y, dirX, dirY, rem);
          let finalPt = contPath[contPath.length - 1];
          const extraHits = [];
          for (let ci = 0; ci < contPath.length; ci++) {
            const cp = contPath[ci];
            const cu = getUnitAtSafe(b.board, cp.x, cp.y);
            if (cu && cu.alive && cu.uid !== caster.uid) {
              extraHits.push(cu);
              finalPt = cp;
              if (!pierceFlags.soulPierce && !pierceFlags.absolutePierce) break;
            }
          }
          impactX = finalPt.x;
          impactY = finalPt.y;
          trace.hitUnits = extraHits;
          pushLog(`🌀 [즉발 투사체 포탈 통과] ${actionDef.name}: (${pt.x},${pt.y}) → (${pExit.x},${pExit.y}) → 착탄 (${impactX},${impactY})`, "sys");
          break;
        }
      }
    }

    mapAPI?.flashProjectile?.({
      fromX: originUnit.x,
      fromY: originUnit.y,
      toX: impactX,
      toY: impactY,
      color: delivery === "aoe_heal_projectile" ? "#4ade80" : "#f59e0b",
      pierce: Boolean(pierceFlags.absolutePierce || pierceFlags.terrainPierce || pierceFlags.soulPierce),
      kind: delivery === "aoe_heal_projectile" ? "heal" : "attack",
    });

    if (delivery === "projectile") {
      targets = Array.isArray(trace.hitUnits) ? trace.hitUnits.filter((u) => u && u.alive && u.uid !== caster.uid) : [];
      if (targets.length === 0) {
        const atImp = getUnitAtSafe(b.board, impactX, impactY);
        if (atImp && atImp.alive && atImp.uid !== caster.uid) targets = [atImp];
      }
      if (targets.length === 0) {
        const atClick = getUnitAtSafe(b.board, tx, ty);
        if (atClick && atClick.alive && atClick.uid !== caster.uid) targets = [atClick];
      }
    } else {
      const effAoeR = Math.max(1, Number(geom.aoeRadius || 0));
      affectedTiles = physics?.computeAoeTiles
        ? physics.computeAoeTiles(b.board, originUnit.x, originUnit.y, impactX, impactY, effAoeR, geom.aoeShape || "circle")
        : [{ x: impactX, y: impactY }];
      targets = collectUnitsOnTiles(b.board, affectedTiles);
      if (delivery !== "aoe_heal_projectile") {
        targets = targets.filter((u) => u.uid !== caster.uid || actionDef.allowFriendly);
      }
      for (const at of affectedTiles) {
        mapAPI?.flashImpact?.({
          x: at.x,
          y: at.y,
          color: delivery === "aoe_heal_projectile" ? "#4ade80" : "#f59e0b",
          isHeavy: at.x === impactX && at.y === impactY,
        });
      }
      mapAPI?.shakeBoard?.("light");
      playSfx("heavy");
    }
  } else if (delivery === "aoe" || delivery === "aoe_heal") {
    affectedTiles = physics?.computeAoeTiles
      ? physics.computeAoeTiles(b.board, originUnit.x, originUnit.y, tx, ty, Number(geom.aoeRadius ?? 1), geom.aoeShape || "circle")
      : [{ x: tx, y: ty }];
    targets = collectUnitsOnTiles(b.board, affectedTiles);
  } else if (delivery === "terraform") {
    if ((geom.aoeRadius ?? 0) > 0 && physics?.computeAoeTiles) {
      affectedTiles = physics.computeAoeTiles(b.board, originUnit.x, originUnit.y, tx, ty, Number(geom.aoeRadius), geom.aoeShape || "circle");
    }
    const tType = actionDef.terraformType || actionDef.effects?.[0]?.terraformType || "build_wall";
    for (const pt of affectedTiles) {
      mapAPI?.applyTerraform?.(pt.x, pt.y, tType, {
        ownerSide: caster.controlSide,
        casterUid: caster.uid,
        ...(actionDef.terraformOptions || actionDef.effects?.[0]?.options || {}),
      });
    }
    pushLog(`지형 변형 [${tType}] 적용 (${affectedTiles.length}칸)`, "status");
  } else if (delivery === "summon_skill_card") {
    const scEff = actionDef.effects?.find((e) => (e?.effectType || e?.type) === "summon_skill_card");
    const scDef = resolveSummonSkillCardDef(scEff, actionDef);
    summonSkillCardOnBoard(caster, scDef, tx, ty);
  } else {
    if (actionDef.targetSelf || (tx === originUnit.x && ty === originUnit.y)) {
      targets = [caster];
    } else {
      const u = getUnitAtSafe(b.board, tx, ty);
      if (u && u.alive) targets = [u];
    }
  }

  if (delivery === "heal" || delivery === "aoe_heal" || delivery === "aoe_heal_projectile") {
    targets = targets.filter((u) => u.controlSide === caster.controlSide);
  }

  await resolveActionImpactAndEffects(caster, actionDef, tx, ty, impactX, impactY, targets, affectedTiles, rngRoll, {
    splitTargets: opts.splitTargets,
    dmgBoostMult: boostDmgMult,
    secondaryTarget: opts.secondaryTarget || null,
    forceReflectToCaster: Boolean(opts.forceReflectToCaster),
    fromDurationTick: Boolean(opts.fromDurationTick),
  });

  if (postDebuffSpec && caster.alive) {
    applyPostChargeDebuff(caster, postDebuffSpec);
    pushLog(`⚠️ ${caster.name}: [${postDebuffSpec.skillName}] 발사 후 너프 유지 (${postDebuffSpec.req} · ${postDebuffSpec.turnsLeft}턴)`, "status");
  }

  b.targeting = null;
  if (mapAPI?.recomputeFog) mapAPI.recomputeFog();
  if (mapAPI?.render) mapAPI.render();
  refreshUnitSelectionHighlights();
  checkVictoryCondition();
  renderUI();
  return true;
}

function collectUnitsOnTiles(board, tiles) {
  const seen = new Set();
  const out = [];
  for (const pt of tiles || []) {
    const u = getUnitAtSafe(board, pt.x, pt.y);
    if (u && u.alive && !seen.has(u.uid)) {
      seen.add(u.uid);
      out.push(u);
    }
  }
  return out;
}

function resolveSummonSkillCardDef(eff, actionDef) {
  const linkedId = String(eff?.skillCardTemplateId || actionDef?.skillCardTemplateId || "").trim();
  if (linkedId) {
    const devAPI = getDevAPI();
    let tpl = null;
    if (devAPI?.getCardTemplateById) {
      try { tpl = devAPI.getCardTemplateById(linkedId); } catch (_) { tpl = null; }
    }
    if (!tpl) {
      const presets = getPresetsList();
      tpl = presets.find((p) => p && (p.templateId === linkedId || p.id === linkedId)) || null;
    }
    if (tpl) return JSON.parse(JSON.stringify(tpl));
  }
  return eff?.skillCardTemplate || eff?.skillCard || eff?.skillCardDef || actionDef?.skillCardDef || null;
}

function summonSkillCardOnBoard(caster, scDef, tx, ty) {
  const b = state.battle;
  const physics = getPhysicsAPI();
  const mapAPI = getMapAPI();
  if (!b || !caster) return null;

  const def = scDef || {
    id: uidGen("sc"),
    name: `${caster.name}의 소환체`,
    icon: "✨",
    hp: 60,
    maxHp: 60,
    atk: 16,
    moveRange: 3,
    unitClass: "fighter",
    isSkillCard: true,
    basicAttack: {
      id: "sc_strike",
      name: "소환체 타격",
      apCost: 1,
      range: 1,
      delivery: "melee",
      hits: 1,
      effects: [{ type: "damage", power: 16, scaleAtk: 1, chancePct: 100 }],
    },
  };

  let summoned = null;
  if (physics?.summonSkillCard) {
    try {
      const res = physics.summonSkillCard(b.board, caster.uid, def, tx, ty);
      summoned = res?.unit || res || null;
    } catch (_) {
      summoned = null;
    }
  }

  if (!summoned || !summoned.uid) {
    summoned = cardToBoardUnit(def, caster.side, 0, {
      isSkillCard: true,
      ownerUid: caster.uid,
      controlSide: caster.controlSide,
    });
    mapAPI?.placeUnit?.(summoned, tx, ty);
  } else {
    // 소환된 스킬카드가 즉시 조종 가능하도록 필수 필드 보강
    const scHasStats = def.hasStats !== false && summoned.hasStats !== false;
    summoned.isSkillCard = true;
    summoned.hasStats = scHasStats;
    summoned.ownerUid = summoned.ownerUid || caster.uid;
    summoned.side = summoned.side || caster.side;
    summoned.controlSide = caster.controlSide;
    summoned.alive = true;
    if (!scHasStats) {
      summoned.hp = 1;
      summoned.maxHp = 1;
      summoned.armor = 0;
      summoned.maxArmor = 0;
      summoned.resistPct = 0;
      summoned.radiation = 0;
      summoned.stats = { ...(summoned.stats || {}), hp: 1, maxHp: 1, def: 0 };
      summoned.vulnerability = {
        ...(summoned.vulnerability || {}),
        canBeStunned: false,
        damageCondition: "invulnerable",
      };
    }
    if (scHasStats) {
      summoned.atk = Math.max(0, Number(def.stats?.atk ?? def.atk ?? summoned.stats?.atk ?? summoned.atk ?? 15));
      summoned.def = Math.max(0, Number(def.stats?.def ?? def.def ?? summoned.stats?.def ?? summoned.def ?? 5));
      summoned.speed = Math.max(0, Number(def.stats?.speed ?? def.speed ?? summoned.stats?.speed ?? summoned.speed ?? 10));
      summoned.isDead = false;
      syncUnitStats(summoned);
      if (!summoned.vulnerability || typeof summoned.vulnerability !== "object") {
        summoned.vulnerability = { canBeStunned: true, inflictsStun: false, damageCondition: "always" };
      }
      if (!summoned.vulnerability.damageCondition) {
        summoned.vulnerability.damageCondition = "always";
      }
    }
    if (!summoned.basicAttack) {
      summoned.basicAttack = normalizeSkillRuntime(
        {
          id: "sc_basic",
          name: "소환체 공격",
          isBasic: true,
          apCost: 1,
          range: summoned.range ?? 1,
          delivery: (summoned.range ?? 1) > 1 ? "projectile" : "melee",
          damage: 0,
          damageScalePct: 100,
          effects: [],
        },
        0
      );
    } else {
      summoned.basicAttack = normalizeSkillRuntime({ ...summoned.basicAttack, isBasic: true }, 0);
    }
    summoned.skills = Array.isArray(summoned.skills)
      ? summoned.skills.map((sk, idx) => normalizeSkillRuntime({ ...sk, isBasic: false }, idx))
      : [];
    if (!Array.isArray(summoned.statuses)) summoned.statuses = [];
  }

  pushLog(`✨ 종속 스킬카드 [${summoned.name}] 소환 (${tx}, ${ty}) — 직접 조종 가능`, "sys");
  return summoned;
}

function applySingleEffectToTarget(caster, target, actionDef, eff, tx, ty, rngRoll) {
  const b = state.battle;
  const mapAPI = getMapAPI();
  const physics = getPhysicsAPI();
  if (!b || !target || !target.alive || !eff) return;

  const effType = eff.effectType || eff.type;
  switch (effType) {
    case "heal": {
      const flatHeal = Number(eff.heal ?? eff.power ?? eff.value ?? eff.amount ?? 25);
      const scaleHeal = Math.round((caster?.atk || 0) * (Number(eff.healScalePct ?? eff.scalePct ?? 0) / 100));
      applyHealPipelineToUnit(caster, target, flatHeal + scaleHeal, Boolean(eff.ignoreRadiation));
      if (eff.healArmor) {
        target.maxArmor = Math.max(target.maxArmor || 0, (target.armor || 0) + Number(eff.healArmor));
        target.armor = Math.min(target.maxArmor, (target.armor || 0) + Number(eff.healArmor));
      }
      break;
    }

    case "dot": {
      if (isImmunityBlocked(target, "dot")) {
        mapAPI?.showFloatingText?.(target.x, target.y, "도트 면역!", "immune");
        break;
      }
      const dotId = eff.dotId || eff.id || `${actionDef.id}_dot`;
      const dotName = eff.dotName || eff.name || "지속 피해";
      const stackRule = eff.stackRule || eff.stackMode || "refresh"; // "stack" | "extend" | "refresh"
      const duration = Math.max(1, Number(eff.totalTicks ?? eff.ticks ?? eff.duration ?? eff.turns ?? 2));
      const perTurnTicks = Math.max(1, Number(eff.ticksPerTurn ?? eff.perTurnTicks ?? 1));
      const dotMode = eff.dotMode || eff.mode || "flat";
      const dotValue = Number(eff.dotValue ?? eff.value ?? eff.power ?? 5);
      const existing = target.statuses.find((s) => s.type === "dot" && s.id === dotId);

      if (existing && stackRule === "extend") {
        existing.remainingTicks += duration;
      } else if (existing && stackRule === "refresh") {
        existing.remainingTicks = Math.max(existing.remainingTicks, duration);
      } else {
        target.statuses.push({
          type: "dot",
          id: dotId,
          name: dotName,
          mode: dotMode,
          value: dotValue,
          remainingTicks: duration,
          perTurnTicks,
          casterUid: caster.uid,
          ignoreArmor: Boolean(eff.ignoreArmor),
        });
      }
      mapAPI?.showFloatingText?.(target.x, target.y, `${dotName}!`, "status");
      pushLog(`${target.name}에게 도트 [${dotName}] 부여 (${duration}틱)`, "status");
      break;
    }

    case "radiation": {
      if (isImmunityBlocked(target, "radiation")) {
        mapAPI?.showFloatingText?.(target.x, target.y, "방사능 면역!", "immune");
        break;
      }
      const delta = Number(eff.radiationDelta ?? eff.delta ?? eff.value ?? eff.amount ?? 15);
      target.radiation = clamp((target.radiation || 0) + delta, 0, 100);
      mapAPI?.showFloatingText?.(target.x, target.y, `방사능 ${delta >= 0 ? "+" : ""}${delta}`, "status");
      pushLog(`${target.name} 방사능 ${target.radiation}/100`, "status");
      break;
    }

    case "cc": {
      const ccType = eff.ccType || eff.cc || "stun";
      if (target.isSkillCard && physics?.isSkillCardVulnerable) {
        const vuln = physics.isSkillCardVulnerable(target, { attacker: caster, skill: actionDef, effect: eff });
        if (vuln && vuln.canBeStunned === false) {
          mapAPI?.showFloatingText?.(target.x, target.y, "CC 면역", "immune");
          break;
        }
      }
      if (isImmunityBlocked(target, ccType) || isImmunityBlocked(target, "cc")) {
        mapAPI?.showFloatingText?.(target.x, target.y, "CC 면역!", "immune");
        break;
      }
      const dur = Math.max(1, Number(eff.duration ?? eff.turns ?? 1));
      const movePenalty = ccType === "stun" ? Math.max(1, Number(eff.movePenalty ?? 1)) : 0;
      const apPenalty = Math.max(0, Number(eff.apPenalty ?? 0));
      const stackRule = ["stack", "extend", "refresh"].includes(eff.stackRule) ? eff.stackRule : "stack";
      const isSelfOnOwnTurn = Boolean(caster && target && caster.uid === target.uid && b.activeSide === target.controlSide);
      const existing = target.statuses.find((s) => s.type === "cc" && s.ccType === ccType && !s.fromCharge);
      let statusSummary = `${dur}턴`;
      if (existing) {
        if (stackRule === "stack") {
          existing.stacks = (Number(existing.stacks) > 0 ? Number(existing.stacks) : 1) + 1;
          existing.remainingTurns = Math.max(existing.remainingTurns || 0, dur);
          existing.movePenalty = Math.max(Number(existing.movePenalty || 0), movePenalty);
          statusSummary = `${existing.remainingTurns}턴 · ×${existing.stacks}중첩`;
        } else if (stackRule === "extend") {
          existing.remainingTurns = Math.max(1, Number(existing.remainingTurns || 0) + dur);
          existing.movePenalty = Math.max(Number(existing.movePenalty || 0), movePenalty);
          statusSummary = `${existing.remainingTurns}턴(연장)`;
        } else {
          existing.remainingTurns = Math.max(existing.remainingTurns || 0, dur);
          existing.movePenalty = Math.max(Number(existing.movePenalty || 0), movePenalty);
          statusSummary = `${existing.remainingTurns}턴(갱신)`;
        }
        if (isSelfOnOwnTurn) existing.justAppliedOnOwnTurn = true;
      } else {
        target.statuses.push({
          type: "cc",
          ccType,
          remainingTurns: dur,
          stacks: 1,
          movePenalty,
          apPenalty,
          stackRule,
          casterUid: caster?.uid || null,
          ...(isSelfOnOwnTurn ? { justAppliedOnOwnTurn: true } : {}),
        });
      }
      mapAPI?.showFloatingText?.(target.x, target.y, `${ccLabel(ccType)}${ccType === "stun" ? " (이동-1)" : ""}`, "cc");
      pushLog(`${target.name}에게 [${ccLabel(ccType)}] ${statusSummary} 부여${isSelfOnOwnTurn ? " (자가 디버프)" : ""}`, "status");
      break;
    }

    case "cleanse": {
      const scope = eff.cleanseScope;
      const cats = Array.isArray(eff.categories) && eff.categories.length > 0
        ? eff.categories
        : scope && scope !== "all"
        ? [scope]
        : ["cc", "dot", "radiation", "infection"];
      if (cats.includes("cc") || eff.removeCc) {
        target.statuses = target.statuses.filter((s) => s.type !== "cc");
      }
      if (cats.includes("dot") || eff.removeDot) {
        target.statuses = target.statuses.filter((s) => s.type !== "dot");
      }
      if (cats.includes("radiation") || eff.radiationReduce > 0) {
        target.radiation = Math.max(0, (target.radiation || 0) - Number(eff.radiationReduce || 100));
      }
      if (cats.includes("infection") || eff.removeInfection) {
        target.statuses = target.statuses.filter((s) => s.type !== "infection");
        revertInfectionControlIfNone(target);
      }
      playSfx("heal");
      mapAPI?.showFloatingText?.(target.x, target.y, "정화!", "heal");
      pushLog(`${target.name} 상태이상 정화 완료`, "heal");
      break;
    }

    case "mobility": {
      const grantDur = Math.max(0, Math.trunc(Number(eff.grantDuration ?? eff.tempDuration ?? 0)));
      const mType = eff.mobilityType || eff.mode || "teleport";
      if (grantDur > 0 && ["teleport", "dash", "charge"].includes(mType)) {
        const isSelfOnOwnTurn = Boolean(caster && target && caster.uid === target.uid && b.activeSide === target.controlSide);
        const labelMap = { teleport: "순간이동", dash: "돌진", charge: "돌격" };
        target.statuses = Array.isArray(target.statuses) ? target.statuses : [];
        target.statuses.push({
          type: "temp_mobility",
          id: uidGen("tmob"),
          name: eff.label || actionDef?.name || `임시 ${labelMap[mType] || mType}`,
          mobilityType: mType,
          range: Math.max(1, Number(eff.teleportRange ?? eff.range ?? eff.distance ?? 6)),
          distance: Math.max(1, Number(eff.distance ?? eff.teleportRange ?? 6)),
          teleportRange: Math.max(1, Number(eff.teleportRange ?? eff.distance ?? 6)),
          areaRadius: Math.max(0, Math.min(5, Math.trunc(Number(eff.areaRadius ?? 0)))),
          wallSlamDamage: Math.max(0, Number(eff.wallSlamDamage ?? 0)),
          selfHpPctDamage: Math.max(0, Number(eff.selfHpPctDamage ?? 0)),
          allowPortalPass: eff.allowPortalPass !== false,
          remainingTurns: grantDur,
          ...(isSelfOnOwnTurn ? { justAppliedOnOwnTurn: true } : {}),
        });
        playSfx("heal");
        mapAPI?.showFloatingText?.(target.x, target.y, `🌀 임시 ${labelMap[mType] || mType} (${grantDur}T)`, "heal");
        pushLog(`🌀 ${target.name}: [${labelMap[mType] || mType}] 임시 이동기 부여 (${grantDur}턴 후 자동 삭제)`, "heal");
      } else {
        applyMobilityEffect(caster, target, eff, tx, ty, rngRoll);
      }
      break;
    }

    case "hook": {
      if (physics?.createHookLink) {
        const dur = Math.max(1, Number(eff.duration ?? eff.turns ?? 2));
        const slamDmg = eff.wallSlamDamage === undefined || eff.wallSlamDamage === null || eff.wallSlamDamage === "" ? 0 : Math.max(0, Number(eff.wallSlamDamage) || 0);
        const persistOnOther = eff.persistOnOtherSkill !== false;
        physics.createHookLink(b.board, caster.uid, target.uid, {
          duration: dur,
          wallSlamDamage: slamDmg,
          persistOnOtherSkill: persistOnOther,
          casterSide: caster.controlSide,
          ...(eff.options || {}),
        });
        if (mapAPI?.setHookLinks && b.board.hookLinks) mapAPI.setHookLinks(b.board.hookLinks);
        mapAPI?.showFloatingText?.(target.x, target.y, `후킹 추적 ${dur}턴!`, "status");
        pushLog(`⛓️ ${caster.name} → ${target.name} 후킹 추적 연결 (${dur}턴 · ${persistOnOther ? "다른 스킬/차징 시 유지" : "다른 스킬/차징 시 해제"})`, "status");
      }
      break;
    }

    case "infection": {
      if (isImmunityBlocked(target, "infection")) {
        mapAPI?.showFloatingText?.(target.x, target.y, "감염 면역!", "immune");
        break;
      }
      const rawTrig = eff.triggerMode || "instant";
      const triggerMode = rawTrig === "immediate" ? "instant" : rawTrig === "latent_unslain" ? "latent_survive_turns" : rawTrig;
      const rawEffMode = eff.effectMode || "steal_control";
      const effectMode = rawEffMode === "steal_ownership" ? "steal_control" : rawEffMode;
      const releaseMode = eff.cureMode || eff.releaseMode || "turns";
      const latentTurns = triggerMode === "latent_survive_turns" ? Math.max(1, Number(eff.latentTurns ?? 1)) : 0;
      const duration = Math.max(1, Number(eff.duration ?? 2));

      const infObj = {
        type: "infection",
        id: eff.infectionId || eff.id || uidGen("inf"),
        casterUid: caster.uid,
        casterSide: caster.controlSide,
        triggerMode,
        effectMode,
        releaseMode,
        latentTurns,
        active: triggerMode === "instant",
        remainingTurns: duration,
        statDelta: eff.statDelta || { atk: -5, def: -3 },
        appliedStatDelta: false,
      };
      target.statuses.push(infObj);
      if (infObj.active) {
        activateInfection(target, infObj);
      } else {
        mapAPI?.showFloatingText?.(target.x, target.y, `잠복 감염(${latentTurns}턴)`, "status");
        pushLog(`☣️ ${target.name}에게 잠복 감염 부여 (${latentTurns}턴 후 발현)`, "status");
      }
      break;
    }

    case "resource_ops": {
      if (eff.reloadAmmoFull && target.useAmmo && target.maxAmmo > 0) {
        target.ammo = target.maxAmmo;
      } else if ((eff.reloadAmmo || eff.ammoDelta) && target.useAmmo && target.maxAmmo > 0) {
        target.ammo = clamp((target.ammo || 0) + Number(eff.reloadAmmo || eff.ammoDelta), 0, target.maxAmmo);
      }
      if (eff.rechargeDurabilityFull && target.useDurability && target.maxDurability > 0) {
        target.durability = target.maxDurability;
      } else if ((eff.rechargeDurability || eff.durabilityDelta) && target.useDurability && target.maxDurability > 0) {
        target.durability = clamp((target.durability || 0) + Number(eff.rechargeDurability || eff.durabilityDelta), 0, target.maxDurability);
      }
      if (eff.energyDelta) {
        const prevE = Number(target.energy || 0);
        const capE = target.maxEnergy > 0 ? target.maxEnergy : Math.max(10, prevE + Number(eff.energyDelta));
        target.energy = clamp(prevE + Number(eff.energyDelta), 0, capE);
        if (target.energy > 0 && target.maxEnergy <= 0) target.useEnergy = true;
      }
      if (eff.apDelta) {
        setSideAp(target.controlSide, getSideAp(target.controlSide) + Number(eff.apDelta));
      }
      if (eff.armorDelta) {
        target.maxArmor = Math.max(target.maxArmor || 0, (target.armor || 0) + Number(eff.armorDelta));
        target.armor = Math.max(0, (target.armor || 0) + Number(eff.armorDelta));
      }
      if (eff.resistDelta) {
        target.resistPct = clamp((target.resistPct || 0) + Number(eff.resistDelta), 0, 95);
      }
      if (eff.atkDelta) target.atk = Math.max(0, (target.atk || 0) + Number(eff.atkDelta));
      if (eff.defDelta) target.def = Math.max(0, (target.def || 0) + Number(eff.defDelta));
      if (eff.moveDelta) target.moveRange = Math.max(0, (target.moveRange || 0) + Number(eff.moveDelta));
      if (eff.statBuffs && typeof eff.statBuffs === "object") {
        if (eff.statBuffs.atk) target.atk = Math.max(0, target.atk + Number(eff.statBuffs.atk));
        if (eff.statBuffs.def) target.def = Math.max(0, target.def + Number(eff.statBuffs.def));
        if (eff.statBuffs.armor) {
          target.maxArmor = Math.max(target.maxArmor || 0, target.armor + Number(eff.statBuffs.armor));
          target.armor = Math.max(0, target.armor + Number(eff.statBuffs.armor));
        }
        if (eff.statBuffs.resistPct) target.resistPct = clamp(target.resistPct + Number(eff.statBuffs.resistPct), 0, 95);
        if (eff.statBuffs.moveRange) target.moveRange = Math.max(0, target.moveRange + Number(eff.statBuffs.moveRange));
      }
      if (eff.statKey && eff.statDelta) {
        const d = Number(eff.statDelta);
        if (eff.statKey === "atk") target.atk = Math.max(0, target.atk + d);
        else if (eff.statKey === "def") target.def = Math.max(0, target.def + d);
        else if (eff.statKey === "armor") {
          target.maxArmor = Math.max(target.maxArmor || 0, target.armor + d);
          target.armor = Math.max(0, target.armor + d);
        } else if (eff.statKey === "resistPct") target.resistPct = clamp(target.resistPct + d, 0, 95);
        else if (eff.statKey === "moveRange") target.moveRange = Math.max(0, target.moveRange + d);
      }
      syncUnitStats(target);
      playSfx("heal");
      mapAPI?.showFloatingText?.(target.x, target.y, eff.label || "강화/보급", "heal");
      pushLog(`${target.name}: 자원/능력치 변동 적용`, "heal");
      break;
    }

    case "self_armor": {
      const flat = Math.max(0, Number(eff.amount ?? eff.armorGain ?? eff.value ?? 20));
      const pctBase = Math.max(Number(target.maxArmor || 0), Number(target.maxHp || 0));
      const pctAmt = Number(eff.pct ?? eff.armorPct ?? 0) > 0 ? Math.round(pctBase * (Number(eff.pct ?? eff.armorPct) / 100)) : 0;
      const gain = Math.max(0, flat + pctAmt);
      const dur = Math.max(0, Math.trunc(Number(eff.duration ?? eff.turns ?? 0)));
      if (gain > 0) {
        const prevArmor = Math.max(0, Number(target.armor || 0));
        const prevMaxArmor = Math.max(0, Number(target.maxArmor || 0));
        const nextArmor = prevArmor + gain;
        const shouldRaiseMax = eff.raiseMaxArmor !== false || nextArmor > prevMaxArmor;
        const nextMaxArmor = shouldRaiseMax ? Math.max(prevMaxArmor, nextArmor) : prevMaxArmor;
        const actualAdded = Math.max(0, Math.min(nextMaxArmor, nextArmor) - prevArmor);
        const maxArmorBonus = Math.max(0, nextMaxArmor - prevMaxArmor);
        target.maxArmor = nextMaxArmor;
        target.armor = prevArmor + actualAdded;
        if (dur > 0 && actualAdded > 0) {
          const isSelfOnOwnTurn = Boolean(caster && target && caster.uid === target.uid && b.activeSide === target.controlSide);
          target.statuses = Array.isArray(target.statuses) ? target.statuses : [];
          target.statuses.push({
            type: "temp_armor",
            id: uidGen("tarm"),
            name: eff.label || actionDef?.name || "임시 방어막",
            amount: actualAdded,
            originalAmount: actualAdded,
            maxArmorBonus,
            remainingTurns: dur,
            ...(isSelfOnOwnTurn ? { justAppliedOnOwnTurn: true } : {}),
          });
        }
        syncUnitStats(target);
        playSfx("heal");
        mapAPI?.showFloatingText?.(target.x, target.y, `🛡️ 실드 +${actualAdded}${dur > 0 ? ` (${dur}T)` : ""}`, "heal");
        pushLog(`🛡️ ${target.name}: 방어력(실드) +${actualAdded} → ${target.armor}/${target.maxArmor}${dur > 0 ? ` (${dur}턴 후 추가분만 제거)` : ""}`, "heal");
      }
      break;
    }

    case "self_resist": {
      const raw = Math.max(0, Number(eff.amount ?? eff.resistGain ?? eff.value ?? 15));
      const prev = Number(target.resistPct || 0);
      target.resistPct = clamp(prev + raw, 0, 95);
      const actualGain = target.resistPct - prev;
      const dur = Math.max(0, Number(eff.duration ?? eff.turns ?? 0));
      if (dur > 0 && actualGain > 0) {
        target.statuses = Array.isArray(target.statuses) ? target.statuses : [];
        target.statuses.push({
          type: "buff",
          stat: "resistPct",
          delta: actualGain,
          remainingTurns: dur,
          name: `저항+${actualGain}%p`,
        });
      }
      syncUnitStats(target);
      playSfx("heal");
      mapAPI?.showFloatingText?.(target.x, target.y, `🔰 저항 +${actualGain}%p`, "heal");
      pushLog(`🔰 ${target.name}: 상시 저항 +${actualGain}%p → ${target.resistPct}%${dur > 0 ? ` (${dur}턴 유지)` : " (전투 내 유지)"}`, "heal");
      break;
    }

    case "temp_trait": {
      const rawTrait = String(eff.trait || "fly");
      const nextTrait = rawTrait === "flying" ? "fly" : rawTrait;
      const dur = Math.max(0, Math.trunc(Number(eff.duration ?? eff.turns ?? 2)));
      const traitNames = { fly: "비행", jump: "도약", amphibious: "수륙양용", aquatic: "수상", ground: "지상", phase: "위상" };
      if (!target.baseMoveTrait) target.baseMoveTrait = target.moveTrait || "ground";
      if (dur > 0) {
        const isSelfOnOwnTurn = Boolean(caster && target && caster.uid === target.uid && b.activeSide === target.controlSide);
        target.statuses = Array.isArray(target.statuses) ? target.statuses : [];
        target.statuses.push({
          type: "temp_trait",
          id: uidGen("ttr"),
          name: eff.label || actionDef?.name || `임시 ${traitNames[nextTrait] || nextTrait}`,
          trait: nextTrait,
          remainingTurns: dur,
          ...(isSelfOnOwnTurn ? { justAppliedOnOwnTurn: true } : {}),
        });
        recomputeEffectiveMoveTrait(target);
        playSfx("heal");
        mapAPI?.showFloatingText?.(target.x, target.y, `🪽 임시 ${traitNames[nextTrait] || nextTrait} (${dur}T)`, "heal");
        pushLog(`🪽 ${target.name}: 이동 특성 [${traitNames[nextTrait] || nextTrait}] 임시 부여 (${dur}턴 후 원래 [${traitNames[target.baseMoveTrait] || target.baseMoveTrait}] 복귀)`, "heal");
      } else {
        target.baseMoveTrait = nextTrait;
        recomputeEffectiveMoveTrait(target);
        playSfx("heal");
        mapAPI?.showFloatingText?.(target.x, target.y, `🪽 특성: ${traitNames[nextTrait] || nextTrait}`, "heal");
        pushLog(`🪽 ${target.name}: 이동 특성 [${traitNames[nextTrait] || nextTrait}] 영구 변경`, "heal");
      }
      refreshUnitSelectionHighlights();
      break;
    }

    case "self_debuff": {
      applySelfDebuffBundle(caster, target, eff, {
        sourceName: eff.label || actionDef?.name || "자가 디버프",
        isFromCharge: false,
        durationOverride: Math.max(1, Number(eff.duration ?? eff.turns ?? 1)),
      });
      break;
    }

    case "reflect_prev_turn": {
      const dur = Math.max(0, Math.trunc(Number(eff.duration ?? eff.turns ?? 0)));
      if (dur > 0) {
        const isSelfOnOwnTurn = Boolean(caster && target && caster.uid === target.uid && b.activeSide === target.controlSide);
        const pct = clamp(Number(eff.reflectPct ?? eff.pct ?? 100), 1, 500);
        const rTypes = Array.isArray(eff.reflectTypes) ? [...new Set(eff.reflectTypes.map(String).filter(Boolean))] : [];
        const healFull = eff.healFullOnReflect !== false;
        target.statuses = Array.isArray(target.statuses) ? target.statuses : [];
        target.statuses.push({
          type: "temp_reflect",
          id: uidGen("tref"),
          name: eff.label || actionDef?.name || "피해 반사",
          reflectPct: pct,
          reflectTypes: rTypes,
          includeArmorDamage: eff.includeArmorDamage !== false,
          ignoreArmor: Boolean(eff.ignoreArmor),
          ignoreResist: Boolean(eff.ignoreResist),
          healFullOnReflect: healFull,
          remainingTurns: dur,
          ...(isSelfOnOwnTurn ? { justAppliedOnOwnTurn: true } : {}),
        });
        playSfx("heal");
        mapAPI?.showFloatingText?.(target.x, target.y, `🪞 반사 ${pct}% (${dur}T)`, "heal");
        pushLog(`🪞 ${target.name}: 기간제 피해 반사 ${pct}%${healFull ? " + 반사 시 체력 전부 회복" : ""} 부여 (${dur}턴 후 자동 삭제)`, "heal");
      }
      break;
    }

    case "energy_inject":
    case "energy": {
      const amt = Math.max(1, Number(eff.amount ?? eff.energyDelta ?? eff.value ?? 2));
      const allowOverflow = Boolean(eff.allowOverflow);
      const prev = Number(target.energy || 0);
      const cap =
        target.maxEnergy > 0
          ? allowOverflow
            ? Math.max(target.maxEnergy + amt, prev + amt)
            : target.maxEnergy
          : Math.max(10, prev + amt);
      target.energy = clamp(prev + amt, 0, cap);
      if (target.maxEnergy <= 0 && target.energy > 0) target.useEnergy = true;
      const gained = target.energy - prev;
      playSfx("heal");
      mapAPI?.showFloatingText?.(target.x, target.y, `⚡ +${gained} 에너지`, "heal");
      pushLog(
        `⚡ ${caster?.name || "지원"} → ${target.name} 에너지 주입 +${gained} (${target.energy}/${target.maxEnergy || "∞"})`,
        "heal"
      );
      break;
    }

    case "armor_steal": {
      const pct = clamp(Number(eff.stealPct ?? eff.pct ?? 50), 0, 100);
      const flat = Math.max(0, Number(eff.stealFlat ?? eff.amount ?? 0));
      const curArmor = Math.max(0, Number(target.armor || 0));
      const stealAmt = clamp(Math.round(curArmor * (pct / 100)) + flat, 0, curArmor);
      if (stealAmt > 0 && caster && caster.alive) {
        target.armor = Math.max(0, curArmor - stealAmt);
        caster.armor = Math.max(0, Number(caster.armor || 0)) + stealAmt;
        caster.maxArmor = Math.max(Number(caster.maxArmor || 0), caster.armor);
        syncUnitStats(target);
        syncUnitStats(caster);
        playSfx("heal");
        mapAPI?.showFloatingText?.(target.x, target.y, `실드 -${stealAmt} 흡수`, "armor");
        mapAPI?.showFloatingText?.(caster.x, caster.y, `실드 +${stealAmt}`, "heal");
        pushLog(`🛡️ ${caster.name}: ${target.name}의 방어력(실드) ${stealAmt} 흡수! (${caster.armor}/${caster.maxArmor})`, "heal");
      } else {
        pushLog(`${caster?.name || "공격자"}: ${target.name}에게 흡수할 실드가 없습니다.`, "status");
      }
      break;
    }

    case "resist_steal": {
      const reqAmt = clamp(Number(eff.stealAmount ?? eff.amount ?? eff.value ?? 15), 1, 95);
      const curRes = Math.max(0, Number(target.resistPct || 0));
      const stolen = Math.min(curRes, reqAmt);
      if (stolen > 0 && caster && caster.alive) {
        target.resistPct = Math.max(0, curRes - stolen);
        caster.resistPct = clamp(Number(caster.resistPct || 0) + stolen, 0, 95);
        playSfx("heal");
        mapAPI?.showFloatingText?.(target.x, target.y, `저항 -${stolen}%`, "status");
        mapAPI?.showFloatingText?.(caster.x, caster.y, `저항 +${stolen}%`, "heal");
        pushLog(`💠 ${caster.name}: ${target.name}의 저항 ${stolen}%p 흡수! (내 저항 ${caster.resistPct}%)`, "heal");
      } else {
        pushLog(`${caster?.name || "공격자"}: ${target.name}에게 흡수할 저항이 없습니다.`, "status");
      }
      break;
    }

    case "bleed": {
      if (isImmunityBlocked(target, "dot")) {
        mapAPI?.showFloatingText?.(target.x, target.y, "출혈(DoT) 면역!", "immune");
        break;
      }
      const bId = eff.bleedId || eff.id || `${actionDef?.id || "atk"}_bleed`;
      const pct = clamp(Number(eff.bleedPct ?? eff.pct ?? eff.value ?? 5), 0.5, 100);
      const baseMode = eff.bleedBase === "currentHp" ? "currentHp" : "maxHp";
      const dur = Math.max(1, Number(eff.duration ?? eff.turns ?? 3));
      const ignoreArmor = eff.ignoreArmor !== false;
      const existing = (target.statuses || []).find((s) => s.type === "bleed" && s.id === bId);
      if (existing && eff.stackRule !== "stack") {
        existing.pct = Math.max(existing.pct, pct);
        existing.remainingTurns = Math.max(existing.remainingTurns, dur);
      } else {
        target.statuses.push({
          type: "bleed",
          id: bId,
          name: eff.bleedName || eff.name || "출혈",
          casterUid: caster?.uid || null,
          pct,
          base: baseMode,
          remainingTurns: dur,
          ignoreArmor,
        });
      }
      mapAPI?.showFloatingText?.(target.x, target.y, `🩸 출혈 ${pct}%`, "dmg");
      pushLog(`🩸 ${target.name}: 출혈 부여 (${baseMode === "currentHp" ? "현재HP" : "최대HP"}의 ${pct}% / ${dur}턴)`, "status");
      break;
    }

    case "buff":
    case "debuff": {
      const stat = eff.stat || "atk";
      const val = Number(eff.value ?? eff.delta ?? (eff.type === "buff" ? 5 : -5));
      if (stat === "atk") target.atk = Math.max(0, (target.atk || 0) + val);
      else if (stat === "def") target.def = Math.max(0, (target.def || 0) + val);
      else if (stat === "armor") target.armor = Math.max(0, (target.armor || 0) + val);
      else if (stat === "resistPct") target.resistPct = clamp((target.resistPct || 0) + val, 0, 95);
      else if (stat === "moveRange") target.moveRange = Math.max(0, (target.moveRange || 0) + val);
      syncUnitStats(target);
      target.statuses.push({
        type: effType,
        stat,
        value: val,
        remainingTurns: Math.max(1, Number(eff.duration ?? 2)),
      });
      mapAPI?.showFloatingText?.(target.x, target.y, `${stat} ${val >= 0 ? "+" : ""}${val}`, effType === "buff" ? "heal" : "status");
      break;
    }

    default:
      break;
  }
}

function applyMobilityEffect(caster, target, eff, tx, ty, rngRoll) {
  const b = state.battle;
  const physics = getPhysicsAPI();
  const mapAPI = getMapAPI();
  if (!b || !physics) return;

  const mType = eff.mobilityType || eff.mode || "knockback";
  let res = null;

  if (mType === "teleport") {
    const maxTpRange = Math.max(1, Number(eff.teleportRange ?? eff.distance ?? 99));
    const areaR = Math.max(0, Math.min(5, Math.trunc(Number(eff.areaRadius ?? 0))));
    let destX = tx;
    let destY = ty;
    const distFromCaster = Math.max(Math.abs(destX - caster.x), Math.abs(destY - caster.y));
    if (distFromCaster > maxTpRange) {
      const ratio = maxTpRange / Math.max(1, distFromCaster);
      destX = Math.round(caster.x + (destX - caster.x) * ratio);
      destY = Math.round(caster.y + (destY - caster.y) * ratio);
    }
    const isLandable = (x, y) => {
      const t = getTileSafe(b.board, x, y);
      if (!t || !isTileWalkableForUnit(t, caster)) return false;
      const occ = getUnitAtSafe(b.board, x, y);
      return !occ || occ.uid === caster.uid;
    };
    if (!isLandable(destX, destY) && areaR > 0) {
      let best = null;
      let bestD = Infinity;
      for (let dy = -areaR; dy <= areaR; dy++) {
        for (let dx = -areaR; dx <= areaR; dx++) {
          if (Math.abs(dx) + Math.abs(dy) > areaR) continue;
          const nx = destX + dx;
          const ny = destY + dy;
          if (!isLandable(nx, ny)) continue;
          const d = Math.abs(dx) + Math.abs(dy);
          if (d < bestD) { bestD = d; best = { x: nx, y: ny }; }
        }
      }
      if (best) { destX = best.x; destY = best.y; }
    }
    res = physics.executeTeleport?.(b.board, caster.uid, destX, destY, eff.options || {});
    if (res?.ok && eff.allowPortalPass !== false) {
      const exit = findPortalExitTile(b.board, destX, destY, null, "unit", caster);
      if (exit) {
        if (physics.safeMoveUnit) physics.safeMoveUnit(b.board, caster, exit.x, exit.y);
        else { caster.x = exit.x; caster.y = exit.y; }
        pushLog(`🌀 [순간이동→포탈 연계] ${caster.name}: (${destX},${destY}) → (${exit.x},${exit.y})`, "sys");
      }
    }
  } else if (mType === "dash") {
    res = physics.executeDash?.(b.board, caster.uid, tx, ty, eff.options || {});
  } else if (mType === "charge") {
    res = physics.executeCharge?.(b.board, caster.uid, tx, ty, {
      ...(eff.options || {}),
      wallSlamDamage: Number(eff.wallSlamDamage ?? 30),
    });
    if (res?.chargeHits?.length) {
      const rawPct = Number(eff.selfHpPctDamage ?? eff.selfHpPct ?? 20);
      const pct = rawPct > 1 ? rawPct / 100 : rawPct;
      const chargeDmg = Math.max(1, Math.round((caster.maxHp || caster.hp) * pct));
      for (const hitUid of res.chargeHits) {
        const hitUnit = typeof hitUid === "string" ? getUnitByUidSafe(b.board, hitUid) : hitUid;
        if (hitUnit && hitUnit.alive && hitUnit.uid !== caster.uid) {
          applyDamagePipelineToUnit(caster, hitUnit, { id: "charge_hit", name: "돌진 충격" }, {
            effectType: "damage",
            type: "damage",
            flatDamage: chargeDmg,
          }, rngRoll);
        }
      }
    }
  } else if (mType === "pull" && target) {
    if (Array.isArray(eff.allowedClasses) && eff.allowedClasses.length > 0 && !eff.allowedClasses.includes(target.unitClass)) {
      mapAPI?.showFloatingText?.(target.x, target.y, "체급 면역!", "immune");
      return;
    }
    res = physics.executePull?.(b.board, caster.uid, [target.uid], {
      ...(eff.options || {}),
      pullDist: Number(eff.pullDist ?? eff.pullDistance ?? eff.distance ?? 2),
      wallSlamDamage: Number(eff.wallSlamDamage ?? 20),
    });
  } else if (mType === "knockback" && target) {
    const dist = Math.max(1, Number(eff.distance ?? 2));
    res = physics.executeKnockback?.(b.board, caster.x, caster.y, target.uid, {
      ...(eff.options || {}),
      dist,
      wallSlamDamage: Number(eff.wallSlamDamage ?? 25),
    });
  }

  if (res?.collisions?.length) {
    res.collisions.forEach((col) => applyCollisionEntry(caster, col));
  }
  if (mapAPI?.setHookLinks && b.board.hookLinks) {
    mapAPI.setHookLinks(b.board.hookLinks);
  }
}

function activateInfection(target, infObj) {
  const mapAPI = getMapAPI();
  infObj.active = true;
  if (infObj.effectMode === "steal_control") {
    target.controlSide = infObj.casterSide;
    mapAPI?.showFloatingText?.(target.x, target.y, "지배 감염!", "status");
    pushLog(`☣️ ${target.name} 감염 발현 — 제어권이 [${infObj.casterSide}] 진영으로 넘어갔습니다!`, "status");
  } else if (infObj.effectMode === "friendly_fire") {
    mapAPI?.showFloatingText?.(target.x, target.y, "광란 감염!", "status");
    pushLog(`☣️ ${target.name} 광란 감염 발현 — 매 턴 아군을 공격합니다!`, "status");
  } else if (infObj.effectMode === "stat_mutate" && !infObj.appliedStatDelta) {
    infObj.appliedStatDelta = true;
    const d = infObj.statDelta || {};
    if (d.atk) target.atk = Math.max(0, target.atk + d.atk);
    if (d.def) target.def = Math.max(0, target.def + d.def);
    syncUnitStats(target);
    mapAPI?.showFloatingText?.(target.x, target.y, "변이 감염!", "status");
    pushLog(`☣️ ${target.name} 변이 감염 발현`, "status");
  }
}

function revertInfectionControlIfNone(target) {
  const stillStolen = getStatuses(target, "infection").find((s) => s.active && s.effectMode === "steal_control");
  if (!stillStolen) {
    target.controlSide = target.side;
  }
}

// ----------------------------------------------------------------------------
// 12. 무덤 클릭 부활 (Revive)
// ----------------------------------------------------------------------------
function handleReviveEffect(caster, actionDef, effect) {
  const b = state.battle;
  const schema = getSchema();
  if (!b) return;
  const deadList = (b.board.graveyard || []).filter((u) => u && u.side === caster.controlSide && !u.isSkillCard);
  if (deadList.length === 0) {
    pushLog(`${caster.name}: 무덤에 부활시킬 아군이 없습니다.`, "status");
    return;
  }

  if (caster.controlSide === "ally") {
    b.reviveModal = { casterUid: caster.uid, actionDef, effect };
    renderUI();
    return;
  }

  // AI는 부활 가능한 최대 HP 유닛 자동 부활
  const revivable = deadList
    .filter((u) => {
      if (!schema?.canUnitRevive) return (u.radiation || 0) < 80;
      const r = schema.canUnitRevive(u, effect);
      return typeof r === "object" && r !== null ? Boolean(r.allowed) : Boolean(r);
    })
    .sort((a, z) => (z.maxHp || 0) - (a.maxHp || 0));
  if (revivable[0]) {
    performUnitRevive(caster, revivable[0].uid, effect);
  }
}

function performUnitRevive(caster, deadUid, effect = {}) {
  const b = state.battle;
  const mapAPI = getMapAPI();
  const schema = getSchema();
  if (!b || !caster) return false;

  const idx = (b.board.graveyard || []).findIndex((u) => u.uid === deadUid);
  if (idx < 0) return false;
  const deadUnit = b.board.graveyard[idx];

  const revCheck = schema?.canUnitRevive ? schema.canUnitRevive(deadUnit, effect) : { allowed: (deadUnit.radiation || 0) < 80 };
  const canRev = typeof revCheck === "object" && revCheck !== null ? Boolean(revCheck.allowed) : Boolean(revCheck);
  if (!canRev) {
    notify(revCheck?.reason || "방사능 오염 등의 사유로 부활할 수 없는 유닛입니다.", "error");
    return false;
  }

  // 시전자 인접 빈 칸 탐색
  const spot = findNearestEmptyTile(b.board, caster.x, caster.y, deadUnit);
  if (!spot) {
    notify("부활시킬 인접 빈 칸이 없습니다.", "warn");
    return false;
  }

  b.board.graveyard.splice(idx, 1);
  deadUnit.reviveCount = Math.max(0, Number(deadUnit.reviveCount || 0)) + 1;

  // 부활 약화 패널티 (카드/스킬에서 ON 한 경우에만 적용)
  const rr = deadUnit.reviveRule || {};
  const cardHpDecay = rr.enabled && rr.useDecayPerRevive ? clamp(Number(rr.hpDecayPctPerRevive || 0), 0, 90) : 0;
  const cardAtkDecay = rr.enabled && rr.useDecayPerRevive ? clamp(Number(rr.atkDecayPctPerRevive || 0), 0, 90) : 0;
  const effHpDecay = effect.useReviveLimit ? clamp(Number(effect.hpDecayPctPerRevive || 0), 0, 90) : 0;
  const effAtkDecay = effect.useReviveLimit ? clamp(Number(effect.atkDecayPctPerRevive || 0), 0, 90) : 0;
  const totalHpDecay = clamp(cardHpDecay + effHpDecay, 0, 90);
  const totalAtkDecay = clamp(cardAtkDecay + effAtkDecay, 0, 90);
  if (totalHpDecay > 0) {
    deadUnit.maxHp = Math.max(1, Math.round(deadUnit.maxHp * (1 - totalHpDecay / 100)));
  }
  if (totalAtkDecay > 0) {
    deadUnit.atk = Math.max(0, Math.round((deadUnit.atk || 0) * (1 - totalAtkDecay / 100)));
  }

  const rawPct = Number(effect.reviveHpPct ?? effect.hpPct ?? 0.5);
  const hpPct = clamp(rawPct > 1 ? rawPct / 100 : rawPct, 0.1, 1);
  deadUnit.alive = true;
  deadUnit.isDead = false;
  deadUnit.hp = Math.max(1, Math.round(deadUnit.maxHp * hpPct));
  deadUnit.controlSide = deadUnit.side;
  deadUnit.statuses = [];
  syncUnitStats(deadUnit);
  if (effect.keepPassives === false) {
    deadUnit.passives = [];
  }

  if (mapAPI?.placeUnit) mapAPI.placeUnit(deadUnit, spot.x, spot.y);
  else {
    deadUnit.x = spot.x;
    deadUnit.y = spot.y;
  }

  b.reviveModal = null;
  mapAPI?.showFloatingText?.(spot.x, spot.y, "부활!", "heal");
  const decayNote =
    totalHpDecay > 0 || totalAtkDecay > 0
      ? ` (부활 ${deadUnit.reviveCount}회차 · 패널티: 최대HP -${totalHpDecay}% / ATK -${totalAtkDecay}%)`
      : ` (부활 ${deadUnit.reviveCount}회차)`;
  pushLog(`✨ ${caster.name}이(가) ${deadUnit.name}을(를) HP ${deadUnit.hp}로 부활시켰습니다!${decayNote}`, "heal");
  mapAPI?.recomputeFog?.();
  mapAPI?.render?.();
  renderUI();
  return true;
}

function findNearestEmptyTile(board, ox, oy, unit) {
  const dirs = [
    [1, 0], [-1, 0], [0, 1], [0, -1],
    [1, 1], [1, -1], [-1, 1], [-1, -1],
    [2, 0], [-2, 0], [0, 2], [0, -2],
  ];
  for (const [dx, dy] of dirs) {
    const nx = ox + dx;
    const ny = oy + dy;
    if (!inBoundsSafe(board, nx, ny)) continue;
    if (getUnitAtSafe(board, nx, ny)) continue;
    const tile = getTileSafe(board, nx, ny);
    if (isTileWalkableForUnit(tile, unit)) return { x: nx, y: ny };
  }
  return null;
}

// ----------------------------------------------------------------------------
// 13. 패시브 평가 & 탈것 / 건물 처리
// ----------------------------------------------------------------------------
function triggerPassives(unit, triggerName, extra = {}) {
  const b = state.battle;
  const ruleEngine = getRuleEngine();
  if (!b || !unit || !Array.isArray(unit.passives) || unit.passives.length === 0) return;

  for (const p of unit.passives) {
    if (!p) continue;
    const pTrig = p.trigger || p.triggers;
    const matched = Array.isArray(pTrig) ? pTrig.includes(triggerName) : pTrig === triggerName;
    if (!matched) continue;

    if (ruleEngine?.evaluate) {
      try {
        ruleEngine.evaluate(p, {
          ...buildConditionContext(unit, extra.attacker || extra.victim || null, p),
          trigger: triggerName,
          extra,
        });
      } catch (_) {
        // fallback below
      }
    }

    if (Array.isArray(p.effects)) {
      for (const eff of p.effects) {
        const tgt = eff.target === "attacker" && extra.attacker ? extra.attacker : unit;
        if (!tgt || !tgt.alive) continue;
        if (eff.type === "damage") {
          applyDamagePipelineToUnit(unit, tgt, p, eff, 50);
        } else {
          applySingleEffectToTarget(unit, tgt, p, eff, tgt.x, tgt.y, 50);
        }
      }
    }
  }
}

function handleBoardVehicle(passengerUid, vehicleUid) {
  const b = state.battle;
  const physics = getPhysicsAPI();
  const mapAPI = getMapAPI();
  if (!b || !physics?.boardVehicle) return;
  const res = physics.boardVehicle(b.board, passengerUid, vehicleUid);
  if (res?.ok !== false) {
    pushLog(`탈것 탑승 완료`, "sys");
    b.selectedUnitUid = vehicleUid;
    mapAPI?.render?.();
    refreshUnitSelectionHighlights();
    renderUI();
  } else {
    notify(res.reason || "탑승할 수 없습니다.", "warn");
  }
}

function handleDisembarkVehicle(vehicleUid, passengerUid) {
  const b = state.battle;
  const physics = getPhysicsAPI();
  const mapAPI = getMapAPI();
  if (!b || !physics?.disembarkVehicle) return;
  const vehicle = getUnitByUidSafe(b.board, vehicleUid);
  if (!vehicle) return;
  const spot = findNearestEmptyTile(b.board, vehicle.x, vehicle.y, { moveTrait: "ground" });
  if (!spot) {
    notify("하차할 인접 빈 칸이 없습니다.", "warn");
    return;
  }
  const res = physics.disembarkVehicle(b.board, vehicleUid, passengerUid, spot.x, spot.y);
  if (res?.ok !== false) {
    pushLog(`탈것 하차 완료 → (${spot.x}, ${spot.y})`, "sys");
    mapAPI?.render?.();
    refreshUnitSelectionHighlights();
    renderUI();
  } else {
    notify(res.reason || "하차할 수 없습니다.", "warn");
  }
}

function runAutoTurretsForSide(side) {
  const b = state.battle;
  const physics = getPhysicsAPI();
  const mapAPI = getMapAPI();
  if (!b || !physics?.findAutoTurretTarget) return;

  const buildings = getAllUnitsSafe(b.board, false).filter(
    (u) => u.controlSide === side && u.unitClass === "building"
  );
  for (const bld of buildings) {
    const tgt = physics.findAutoTurretTarget(b.board, bld);
    if (!tgt || !tgt.alive) continue;
    mapAPI?.flashProjectile?.({ fromX: bld.x, fromY: bld.y, toX: tgt.x, toY: tgt.y, kind: "attack" });
    const turretPower = Number(bld.building?.turretDamage ?? bld.atk ?? 15);
    applyDamagePipelineToUnit(bld, tgt, { id: "auto_turret", name: "자동 포탑" }, {
      type: "damage",
      power: turretPower,
      scaleAtk: 1,
    }, 50);
  }
}

// ----------------------------------------------------------------------------
// 14. 턴 시작/종료 틱 & AI 전술 턴
// ----------------------------------------------------------------------------
function tickZonesForSide(side) {
  tickPortalsForSide(side);
  const b = state.battle;
  const mapAPI = getMapAPI();
  if (!b || !mapAPI?.tickZones) return;
  const hits = mapAPI.tickZones(side) || [];
  for (const item of hits) {
    const { unit, zone } = item || {};
    if (!unit || !unit.alive || !zone) continue;
    if (zone.damage > 0) {
      applyDamagePipelineToUnit(null, unit, { id: "zone", name: zone.name || "장판" }, {
        type: "damage",
        power: zone.damage,
        flatDamage: zone.damage,
      }, 50);
    }
    if (zone.heal > 0) {
      applyHealPipelineToUnit(null, unit, zone.heal, false);
    }
    if (zone.radiation > 0) {
      unit.radiation = clamp((unit.radiation || 0) + zone.radiation, 0, 100);
    }
  }
}

function processTurnStartTicks(side) {
  const b = state.battle;
  if (!b) return;
  const mapAPI = getMapAPI();
  resetUnitTurnFlags(side);
  const units = getAllUnitsSafe(b.board, false).filter((u) => u.controlSide === side);

  // 전턴 피격 피해 기록 회전 (반사 스킬용 — 이번 턴 도트/출혈 틱 이전에 회전)
  for (const u of units) {
    if (!u || !u.alive) continue;
    u.damageLogPrevTurn = Array.isArray(u.damageLogThisTurn) ? u.damageLogThisTurn : [];
    u.damageLogThisTurn = [];
  }

  // 특수 전장 건물 자동 에너지 주입
  const energyBuildings = units.filter(
    (u) => u.alive && u.unitClass === "building" && Number(u.building?.energyInjectPerTurn || 0) > 0
  );
  for (const bld of energyBuildings) {
    const amt = Math.max(0, Number(bld.building.energyInjectPerTurn || 0));
    const radius = Math.max(0, Number(bld.building.energyInjectRadius ?? 2));
    for (const ally of units) {
      if (!ally.alive || ally.uid === bld.uid || ally.unitClass === "building") continue;
      const allyUsesEnergy = Boolean(
        ally.useEnergy ||
          ally.maxEnergy > 0 ||
          (ally.basicAttack?.energyCost || 0) > 0 ||
          (ally.skills || []).some((s) => (s.energyCost || 0) > 0)
      );
      if (!allyUsesEnergy) continue;
      if (radius > 0 && manhattan(bld.x, bld.y, ally.x, ally.y) > radius) continue;
      const prev = Number(ally.energy || 0);
      const cap = ally.maxEnergy > 0 ? ally.maxEnergy : Math.max(10, prev + amt);
      ally.energy = clamp(prev + amt, 0, cap);
      if (ally.maxEnergy <= 0 && ally.energy > 0) ally.useEnergy = true;
      const gained = ally.energy - prev;
      if (gained > 0) {
        mapAPI?.showFloatingText?.(ally.x, ally.y, `⚡ +${gained} 에너지`, "heal");
        pushLog(`⚡ [${bld.name}] → ${ally.name} 에너지 자동 주입 +${gained} (${ally.energy}/${ally.maxEnergy || "∞"})`, "heal");
      }
    }
  }

  for (const u of units) {
    if (!u.alive) continue;

    // 쿨타임 감소 & 장기 블록형 봉인 감소
    if ((u.allSkillsBlockedTurns || 0) > 0) {
      u.allSkillsBlockedTurns = Math.max(0, u.allSkillsBlockedTurns - 1);
    }
    for (const sk of u.skills || []) {
      if ((sk.cooldownLeft || 0) > 0) sk.cooldownLeft = Math.max(0, sk.cooldownLeft - 1);
    }

    // turnStart 패시브
    triggerPassives(u, "turnStart");
    if (!u.alive) continue;

    // 커스텀 도트 틱 (perTurnTicks 횟수 반복)
    const nextStatuses = [];
    for (const st of u.statuses || []) {
      if (!u.alive) break;
      if (st.type === "dot") {
        const ticks = Math.max(1, Number(st.perTurnTicks ?? 1));
        for (let t = 0; t < ticks; t++) {
          if (!u.alive) break;
          const raw = st.mode === "pct" ? Math.max(1, Math.round(u.maxHp * (st.value / 100))) : Math.max(1, Math.round(st.value));
          applyDamagePipelineToUnit(getUnitByUidSafe(b.board, st.casterUid), u, { id: st.id, name: st.name || "도트" }, {
            type: "damage",
            power: raw,
            flatDamage: raw,
            ignoreArmor: st.ignoreArmor,
          }, 50);
        }
        st.remainingTicks -= 1;
        if (st.remainingTicks > 0) nextStatuses.push(st);
      } else if (st.type === "bleed") {
        const baseHp = st.base === "currentHp" ? Math.max(1, Number(u.hp || 1)) : Math.max(1, Number(u.maxHp || 1));
        const raw = Math.max(1, Math.round(baseHp * (Number(st.pct || 5) / 100)));
        applyDamagePipelineToUnit(getUnitByUidSafe(b.board, st.casterUid), u, { id: st.id, name: st.name || "출혈" }, {
          type: "damage",
          effectType: "damage",
          power: raw,
          flatDamage: raw,
          pierce: st.ignoreArmor !== false ? { armorPierce: true } : {},
        }, 50);
        pushLog(`🩸 ${u.name}: 출혈 피해 -${raw} (${st.base === "currentHp" ? "현재HP" : "최대HP"} ${st.pct}%)`, "dmg");
        st.remainingTurns -= 1;
        if (st.remainingTurns > 0) nextStatuses.push(st);
      } else if (st.type === "cc") {
        if (st.justAppliedOnOwnTurn && !st.fromCharge) {
          st.justAppliedOnOwnTurn = false;
          nextStatuses.push(st);
        } else {
          st.remainingTurns -= 1;
          if (st.remainingTurns > 0) nextStatuses.push(st);
        }
      } else if (st.type === "infection") {
        if (!st.active) {
          const casterAlive = Boolean(getUnitByUidSafe(b.board, st.casterUid)?.alive);
          st.latentTurns -= 1;
          if (st.latentTurns <= 0) {
            if (casterAlive) {
              activateInfection(u, st);
              nextStatuses.push(st);
            } else {
              pushLog(`${u.name}: 시전자 사망으로 잠복 감염이 무산되었습니다.`, "status");
            }
          } else {
            nextStatuses.push(st);
          }
        } else {
          // 광란(friendly_fire) 자동 공격
          if (st.effectMode === "friendly_fire" && u.alive) {
            const origAllies = getAllUnitsSafe(b.board, false).filter((x) => x.side === u.side && x.uid !== u.uid);
            origAllies.sort((a, z) => manhattan(u.x, u.y, a.x, a.y) - manhattan(u.x, u.y, z.x, z.y));
            if (origAllies[0]) {
              pushLog(`☣️ ${u.name} 광란 감염으로 아군 ${origAllies[0].name} 공격!`, "dmg");
              applyDamagePipelineToUnit(u, origAllies[0], u.basicAttack, {
                type: "damage",
                power: u.atk,
                scaleAtk: 1,
              }, 50);
            }
          }
          if (st.releaseMode === "turns") {
            st.remainingTurns -= 1;
            if (st.remainingTurns > 0) nextStatuses.push(st);
            else {
              pushLog(`${u.name}: 감염 지속 시간 종료`, "status");
            }
          } else {
            nextStatuses.push(st);
          }
        }
      } else if (st.type === "temp_armor") {
        if (st.justAppliedOnOwnTurn) {
          st.justAppliedOnOwnTurn = false;
          nextStatuses.push(st);
          continue;
        }
        st.remainingTurns -= 1;
        if (st.remainingTurns > 0) {
          nextStatuses.push(st);
        } else {
          const removeAmt = Math.max(0, Number(st.amount || 0));
          const removeMax = Math.max(0, Number(st.maxArmorBonus || 0));
          u.armor = Math.max(0, Number(u.armor || 0) - removeAmt);
          if (removeMax > 0) {
            u.maxArmor = Math.max(u.armor, Number(u.maxArmor || 0) - removeMax);
          }
          syncUnitStats(u);
          pushLog(`ℹ️ ${u.name}: [${st.name || "임시 방어막"}] 만료 — 추가 방어력 -${removeAmt} 제거 (잔여 ${u.armor}/${u.maxArmor})`, "status");
        }
      } else if (st.type === "temp_trait") {
        if (st.justAppliedOnOwnTurn) {
          st.justAppliedOnOwnTurn = false;
          nextStatuses.push(st);
          continue;
        }
        st.remainingTurns -= 1;
        if (st.remainingTurns > 0) {
          nextStatuses.push(st);
        } else {
          u._needRecomputeTrait = true;
          pushLog(`ℹ️ ${u.name}: [${st.name || "임시 이동 특성"}] 만료 — 원래 이동 특성으로 복귀합니다.`, "status");
        }
      } else if (st.type === "temp_mobility") {
        if (st.justAppliedOnOwnTurn) {
          st.justAppliedOnOwnTurn = false;
          nextStatuses.push(st);
          continue;
        }
        st.remainingTurns -= 1;
        if (st.remainingTurns > 0) {
          nextStatuses.push(st);
        } else {
          pushLog(`ℹ️ ${u.name}: [${st.name || "임시 이동기"}] 만료 — 임시 이동 스킬이 삭제되었습니다.`, "status");
        }
      } else if (st.type === "temp_reflect") {
        if (st.justAppliedOnOwnTurn) {
          st.justAppliedOnOwnTurn = false;
          nextStatuses.push(st);
          continue;
        }
        st.remainingTurns -= 1;
        if (st.remainingTurns > 0) {
          nextStatuses.push(st);
        } else {
          pushLog(`ℹ️ ${u.name}: [${st.name || "피해 반사"}] 만료 — 반사 버프가 삭제되었습니다.`, "status");
        }
      } else if (st.type === "self_restriction") {
        if (st.justAppliedOnOwnTurn) {
          st.justAppliedOnOwnTurn = false;
          nextStatuses.push(st);
          continue;
        }
        st.remainingTurns -= 1;
        if (st.remainingTurns > 0) {
          nextStatuses.push(st);
        } else {
          pushLog(`ℹ️ ${u.name}: [${st.name || "자가 디버프"}] 해제`, "status");
        }
      } else if (st.type === "buff" || st.type === "debuff") {
        if (st.justAppliedOnOwnTurn) {
          st.justAppliedOnOwnTurn = false;
          nextStatuses.push(st);
          continue;
        }
        st.remainingTurns -= 1;
        if (st.remainingTurns > 0) {
          nextStatuses.push(st);
        } else if (st.stat && Number.isFinite(Number(st.delta))) {
          const d = Number(st.delta);
          if (st.stat === "resistPct") u.resistPct = clamp((u.resistPct || 0) - d, 0, 95);
          else if (st.stat === "atk") u.atk = Math.max(0, (u.atk || 0) - d);
          else if (st.stat === "def") u.def = Math.max(0, (u.def || 0) - d);
          syncUnitStats(u);
          pushLog(`ℹ️ ${u.name}: [${st.name || st.stat}] 지속 종료`, "status");
        }
      } else {
        nextStatuses.push(st);
      }
    }
    u.statuses = nextStatuses;
    if (u._needRecomputeTrait) {
      delete u._needRecomputeTrait;
      recomputeEffectiveMoveTrait(u);
    }
    revertInfectionControlIfNone(u);

    if (!u.alive) continue;

    // 이전 턴 상태이상(stagger 등) 만료 후, 차징 발사 후 잔여 너프 유지 틱 적용 (해당 유닛만 경직, 유저 공용 API는 유지)
    if (u.postChargeDebuff && u.postChargeDebuff.turnsLeft > 0) {
      applyChargeRequirementPenalty(u, u.postChargeDebuff.req, { consumeSideApi: false });
      if (u.postChargeDebuff.selfDebuff?.enabled && u.postChargeDebuff.selfDebuff.applyAfterCharge !== false) {
        applySelfDebuffBundle(u, u, u.postChargeDebuff.selfDebuff, {
          sourceName: `${u.postChargeDebuff.skillName} (후유증)`,
          isFromCharge: true,
          durationOverride: 1,
          markOwnTurn: false,
        });
      }
      pushLog(`⚠️ ${u.name}: [${u.postChargeDebuff.skillName}] 차징 후유증 너프 (${u.postChargeDebuff.req} · 남은 ${u.postChargeDebuff.turnsLeft}턴)`, "status");
      u.postChargeDebuff.turnsLeft -= 1;
      if (u.postChargeDebuff.turnsLeft <= 0) u.postChargeDebuff = null;
    }

    // 차징 상태 틱 (autoFire=true: 자동 누적·발사 / autoFire=false: 자율 [⚡ 차징]/[🔥 발사] 대기)
    if (u.chargingState) {
      const cs = u.chargingState;
      const chargeSk = (u.skills || []).find((s) => s.id === cs.skillId);
      if (cs.autoFire) {
        if (!cs.ready || cs.chargedTurns < cs.maxTurns) {
          cs.chargedTurns = Math.min(cs.maxTurns || cs.totalTurns || 1, Number(cs.chargedTurns || 0) + 1);
          cs.turnsLeft = Math.max(0, Number(cs.maxTurns ?? cs.totalTurns ?? 1) - cs.chargedTurns);
          cs.ready = cs.chargedTurns >= Number(cs.minTurns ?? 1);
        }
        if (cs.turnsLeft <= 0 && chargeSk) {
          if (Array.isArray(u.statuses)) {
            u.statuses = u.statuses.filter((s) => !(s.type === "cc" && s.ccType === "stagger" && s.fromCharge));
          }
          const firedTurns = Math.max(1, Number(cs.chargedTurns || cs.totalTurns || 1));
          const ftx = cs.tx ?? u.x;
          const fty = cs.ty ?? u.y;
          u.chargingState = null;
          pushLog(`🔥 ${u.name}: [${chargeSk.name}] 최대 차징(${firedTurns}T) 완료 → (${ftx}, ${fty}) 자동 발사!`, "sys");
          executeAction(u, chargeSk, ftx, fty, {
            fromChargeRelease: true,
            chargedTurns: firedTurns,
          });
        } else {
          applyChargeRequirementPenalty(u, cs.requirement, { consumeSideApi: true });
          if (chargeSk?.selfDebuff?.enabled && chargeSk.selfDebuff.applyWhileCharging !== false) {
            applySelfDebuffBundle(u, u, chargeSk.selfDebuff, {
              sourceName: `${chargeSk.name} (차징 중)`,
              isFromCharge: true,
              excludeSkillId: chargeSk.id,
              durationOverride: 1,
              markOwnTurn: false,
            });
          }
          pushLog(`⚡ ${u.name}: [${cs.skillName}] 자동 차징 중... (${cs.chargedTurns}/${cs.maxTurns ?? cs.totalTurns}턴)`, "status");
        }
      } else {
        // 자율형: 이전 턴의 자가스턴(1턴)이 자연 해제되고, 플레이어가 [⚡ 차징] 또는 [🔥 발사] 선택 가능
        cs.ready = Number(cs.chargedTurns || 0) >= Number(cs.minTurns ?? 1);
        pushLog(`⚡ ${u.name}: [${cs.skillName}] 차징 유지 (${cs.chargedTurns}/${cs.maxTurns}턴 · ${cs.ready ? "발사 가능!" : `최소 ${cs.minTurns}턴 필요`})`, "status");
      }
    }
  }

  // 지속 턴 스킬 (repeat_skill + perTurnChanges[]) 틱
  const remainDur = [];
  for (const d of b.activeDurations) {
    const caster = getUnitByUidSafe(b.board, d.casterUid);
    const tgt = d.targetUid ? getUnitByUidSafe(b.board, d.targetUid) : null;
    if (d.mode === "repeat_skill") {
      if (!caster || !caster.alive) continue;
      if ((d.casterSide || caster.controlSide) === side) {
        const fireX = tgt && tgt.alive ? tgt.x : (d.tx ?? caster.x);
        const fireY = tgt && tgt.alive ? tgt.y : (d.ty ?? caster.y);
        const nextRem = d.remainingTurns - 1;
        pushLog(`🔁 [지속 발사] ${caster.name}: [${d.skillName}] → (${fireX}, ${fireY}) (남은 ${Math.max(0, nextRem)}턴)`, "sys");
        if (d.selfDebuff?.enabled && d.selfDebuff.applyWhileDuration !== false) {
          applySelfDebuffBundle(caster, caster, d.selfDebuff, {
            sourceName: `${d.skillName} (지속 중)`,
            isFromCharge: false,
            durationOverride: 1,
            markOwnTurn: false,
          });
        }
        if (Array.isArray(d.perTurnChanges) && d.perTurnChanges.length > 0 && tgt && tgt.alive) {
          for (const chg of d.perTurnChanges) {
            if (!tgt.alive) break;
            if ((chg.effectType || chg.type) === "damage") applyDamagePipelineToUnit(caster, tgt, { name: d.skillName }, chg, null);
            else applySingleEffectToTarget(caster, tgt, { name: d.skillName }, chg, tgt.x, tgt.y, null);
          }
        }
        executeAction(caster, { ...d.actionSnapshot, duration: 0 }, fireX, fireY, {
          fromDurationTick: true,
        });
        d.remainingTurns = nextRem;
      }
      if (d.remainingTurns > 0) remainDur.push(d);
      continue;
    }

    if (!tgt || !tgt.alive) continue;
    if (tgt.controlSide === side) {
      for (const chg of d.perTurnChanges || []) {
        if (!tgt.alive) break;
        if ((chg.effectType || chg.type) === "damage") applyDamagePipelineToUnit(caster, tgt, { name: d.skillName }, chg, null);
        else applySingleEffectToTarget(caster || tgt, tgt, { name: d.skillName }, chg, tgt.x, tgt.y, null);
      }
      d.remainingTurns -= 1;
    }
    if (d.remainingTurns > 0) remainDur.push(d);
  }
  b.activeDurations = remainDur;
}

function isManualControlSide(b, side) {
  if (!b) return false;
  if (side === "ally") return true;
  if (side === "enemy") return Boolean(b.manualEnemyControl);
  return false;
}

async function finishSideAndStartNext(side) {
  const b = state.battle;
  const mapAPI = getMapAPI();
  const physics = getPhysicsAPI();
  if (!b) return;
  const units = getAllUnitsSafe(b.board, false).filter((u) => u.controlSide === side);
  units.forEach((u) => triggerPassives(u, "turnEnd"));
  runAutoTurretsForSide(side);
  tickZonesForSide(side);
  if (physics?.tickHookLinks) {
    physics.tickHookLinks(b.board, side);
    if (mapAPI?.setHookLinks && b.board.hookLinks) mapAPI.setHookLinks(b.board.hookLinks);
  }
}

async function endAllyTurn() {
  const b = state.battle;
  const mapAPI = getMapAPI();
  if (!b || b.phase !== "battle" || b.aiBusy) return;
  if (!isManualControlSide(b, b.activeSide)) return;

  b.targeting = null;
  mapAPI?.clearHighlights?.();

  // A) 본인 대국 적군 턴 종료 -> 다음 라운드 아군 턴 시작
  if (b.activeSide === "enemy") {
    await finishSideAndStartNext("enemy");
    if (checkVictoryCondition()) return;
    b.round += 1;
    b.activeSide = "ally";
    resetSideTurnApi("ally");
    b.allyMaxAp = computeSideMaxAp("ally");
    b.allyAp = b.allyMaxAp;
    const firstAlly = getAllUnitsSafe(b.board, false).find((u) => u.controlSide === "ally");
    if (firstAlly) {
      b.selectedUnitUid = firstAlly.uid;
      mapAPI?.setSelectedUnit?.(firstAlly.uid);
    }
    pushLog(`=== 라운드 ${b.round} 아군 턴 개시 (유저당 이동 1 · 공격 1 · 스킬 1) ===`, "sys");
    await advanceFlyingProjectiles(null, "ally");
    processTurnStartTicks("ally");
    mapAPI?.recomputeFog?.();
    mapAPI?.render?.();
    refreshUnitSelectionHighlights();
    checkVictoryCondition();
    renderUI();
    return;
  }

  // B) 아군 턴 종료 -> 적군 턴 개시
  await finishSideAndStartNext("ally");
  if (checkVictoryCondition()) return;

  b.activeSide = "enemy";
  resetSideTurnApi("enemy");
  b.enemyMaxAp = computeSideMaxAp("enemy");
  b.enemyAp = b.enemyMaxAp;

  // 본인 대국(수동 적군 조종): AI를 실행하지 않고 유저에게 적군 턴 제어권 전달!
  if (b.manualEnemyControl) {
    const firstEnemy = getAllUnitsSafe(b.board, false).find((u) => u.controlSide === "enemy");
    if (firstEnemy) {
      b.selectedUnitUid = firstEnemy.uid;
      mapAPI?.setSelectedUnit?.(firstEnemy.uid);
    }
    pushLog(`--- 라운드 ${b.round} 적군 턴 개시 (본인 대국 · 직접 조종) ---`, "sys");
    await advanceFlyingProjectiles(null, "enemy");
    processTurnStartTicks("enemy");
    mapAPI?.recomputeFog?.();
    mapAPI?.render?.();
    refreshUnitSelectionHighlights();
    checkVictoryCondition();
    renderUI();
    return;
  }

  b.aiBusy = true;
  pushLog(`--- 라운드 ${b.round} 적군 턴 개시 (유저당 이동 1 · 공격 1 · 스킬 1) ---`, "sys");
  await advanceFlyingProjectiles(null, "enemy");
  processTurnStartTicks("enemy");
  mapAPI?.render?.();
  renderUI();

  if (checkVictoryCondition()) {
    b.aiBusy = false;
    return;
  }

  // AI 적군 자동 전술 행동
  await runAiTurn();

  if (!state.battle || state.battle.phase === "ended") return;

  await finishSideAndStartNext("enemy");
  b.aiBusy = false;
  if (checkVictoryCondition()) return;

  // 다음 라운드 아군 턴 시작
  b.round += 1;
  b.activeSide = "ally";
  resetSideTurnApi("ally");
  b.allyMaxAp = computeSideMaxAp("ally");
  b.allyAp = b.allyMaxAp;
  pushLog(`=== 라운드 ${b.round} 아군 턴 개시 (유저당 이동 1 · 공격 1 · 스킬 1) ===`, "sys");
  await advanceFlyingProjectiles(null, "ally");
  processTurnStartTicks("ally");
  mapAPI?.recomputeFog?.();
  mapAPI?.render?.();
  refreshUnitSelectionHighlights();
  checkVictoryCondition();
  renderUI();
}

async function runAiTurn() {
  const b = state.battle;
  const physics = getPhysicsAPI();
  const mapAPI = getMapAPI();
  if (!b || !physics) return;

  const enemyApi = getSideTurnApi("enemy");
  const actors = getAllUnitsSafe(b.board, false).filter((u) => u.controlSide === "enemy" && u.unitClass !== "building");
  for (const actor of actors) {
    if (!state.battle || state.battle.phase === "ended") return;
    if (!actor.alive) continue;
    if (hasCC(actor, "chain")) continue;
    // 일반 유닛은 팀 공용 API(이동 1 · 공격 1 · 스킬 1) 모두 소진 시 즉시 중단 (스킬카드는 독립 작동)
    if (!actor.isSkillCard && enemyApi.moveUsed && enemyApi.attackUsed && enemyApi.skillUsed) {
      continue;
    }

    const enemies = getAllUnitsSafe(b.board, false).filter((u) => u.controlSide === "ally");
    if (enemies.length === 0) break;

    // 가장 가까운 아군 탐색
    enemies.sort((a, z) => manhattan(actor.x, actor.y, a.x, a.y) - manhattan(actor.x, actor.y, z.x, z.y));
    const nearest = enemies[0];

    // 사거리 밖이면 접근 이동 (유저당 1턴 1회 이동 API / 스킬카드 독립)
    const canActorMoveApi = actor.isSkillCard ? !actor.movedThisTurn : !enemyApi.moveUsed && !actor.movedThisTurn;
    const desiredRange = Math.max(1, actor.basicAttack?.range || 1);
    if (canActorMoveApi && manhattan(actor.x, actor.y, nearest.x, nearest.y) > desiredRange && !hasCC(actor, "stagger") && !physics.isUnitImmobile?.(actor)) {
      const reach = physics.computeReachableTiles?.(b.board, actor, 99);
      const keys = toSet(reach?.keys || reach?.tileMap);
      let bestTile = null;
      let bestDist = manhattan(actor.x, actor.y, nearest.x, nearest.y);
      for (const k of keys) {
        const pt = parseTileKey(k);
        if (getUnitAtSafe(b.board, pt.x, pt.y)) continue;
        const d = manhattan(pt.x, pt.y, nearest.x, nearest.y);
        if (d < bestDist) {
          bestDist = d;
          bestTile = pt;
        }
      }
      if (bestTile) {
        handleStandardMove(actor, bestTile.x, bestTile.y);
        await sleep(AI_STEP_DELAY_MS);
      }
    }

    if (!actor.alive || !state.battle || state.battle.phase === "ended") break;

    // 공격/스킬 시전 시도 (유저당 기본 공격 1회 + 스킬 1회, 스킬카드는 독립)
    const candidateActions = [...(actor.skills || []), actor.basicAttack].filter(Boolean);
    for (const act of candidateActions) {
      if (!actor.alive || !state.battle || state.battle.phase === "ended") break;
      if (act.isBasic) {
        if (actor.attackedThisTurn || (!actor.isSkillCard && enemyApi.attackUsed)) continue;
      } else {
        if (actor.skillUsedThisTurn || (!actor.isSkillCard && enemyApi.skillUsed)) continue;
      }
      if (!checkActionAvailability(actor, act).ok) continue;

      const atkSet = toSet(physics.computeAttackableTiles?.(b.board, actor, act));
      const isHeal = act.delivery === "heal" || act.delivery === "aoe_heal" || act.delivery === "aoe_heal_projectile";
      const isEnergyInject = Array.isArray(act.effects) && act.effects.some((e) => (e?.effectType || e?.type) === "energy_inject");

      let targetUnit = null;
      if (isEnergyInject) {
        const needy = getAllUnitsSafe(b.board, false)
          .filter(
            (u) =>
              u.controlSide === "enemy" &&
              u.unitClass !== "building" &&
              u.uid !== actor.uid &&
              (u.useEnergy || u.maxEnergy > 0) &&
              (u.maxEnergy <= 0 || (u.energy || 0) < u.maxEnergy) &&
              atkSet.has(tileKeyOf(u.x, u.y))
          )
          .sort((a, z) => (a.energy || 0) - (z.energy || 0));
        targetUnit = needy[0] || null;
      } else if (isHeal) {
        const injured = getAllUnitsSafe(b.board, false)
          .filter((u) => u.controlSide === "enemy" && u.hp < u.maxHp * 0.85 && atkSet.has(tileKeyOf(u.x, u.y)))
          .sort((a, z) => a.hp / a.maxHp - z.hp / z.maxHp);
        targetUnit = injured[0] || null;
      } else {
        const inRangeTargets = getAllUnitsSafe(b.board, false)
          .filter((u) => u.controlSide === "ally" && atkSet.has(tileKeyOf(u.x, u.y)))
          .sort((a, z) => a.hp - z.hp);
        targetUnit = inRangeTargets[0] || null;
      }

      if (targetUnit) {
        await executeAction(actor, act, targetUnit.x, targetUnit.y);
        mapAPI?.focusTile?.(targetUnit.x, targetUnit.y);
        await sleep(AI_STEP_DELAY_MS);
        if (actor.isSkillCard) {
          if (actor.attackedThisTurn && actor.skillUsedThisTurn) break;
        } else if ((actor.attackedThisTurn || enemyApi.attackUsed) && (actor.skillUsedThisTurn || enemyApi.skillUsed)) {
          break;
        }
      }
    }
  }
}

// ----------------------------------------------------------------------------
// 15. 승패 판정 및 정산 (finalizeCombat)
// ----------------------------------------------------------------------------
function setUnitCommander(side, unitUid) {
  const b = state.battle;
  if (!b || b.phase === "ended") return false;
  const allUnits = getAllUnitsSafe(b.board, true).filter((u) => u && u.side === side && !u.isSkillCard);
  const target = unitUid ? allUnits.find((u) => u.uid === unitUid && u.alive) : null;
  for (const u of allUnits) {
    u.isCommander = Boolean(target && u.uid === target.uid);
  }
  if (side === "ally") {
    b.allyCommanderUid = target ? target.uid : null;
  } else {
    b.enemyCommanderUid = target ? target.uid : null;
  }
  if (target) {
    pushLog(`👑 ${side === "ally" ? "아군" : "적"} 사령관 지정: ${target.name}`, "sys");
  }
  getMapAPI()?.render?.();
  renderUI();
  return true;
}

function checkVictoryCondition() {
  const b = state.battle;
  if (!b || b.phase === "ended") return false;

  const allWithDead = getAllUnitsSafe(b.board, true).filter((u) => u && !u.isSkillCard);

  // 1) 사령관 전사 즉시 종료 판정 (다른 유닛이 살아 있어도 즉시 승패 결정)
  const deadEnemyCmd = allWithDead.find(
    (u) =>
      u.side === "enemy" &&
      (u.isCommander || (b.enemyCommanderUid && u.uid === b.enemyCommanderUid)) &&
      (!u.alive || u.isDead || (u.hp ?? 0) <= 0)
  );
  if (deadEnemyCmd) {
    finalizeCombat(true, `적 사령관 [${deadEnemyCmd.name}] 격파`);
    return true;
  }

  const deadAllyCmd = allWithDead.find(
    (u) =>
      u.side === "ally" &&
      (u.isCommander || (b.allyCommanderUid && u.uid === b.allyCommanderUid)) &&
      (!u.alive || u.isDead || (u.hp ?? 0) <= 0)
  );
  if (deadAllyCmd) {
    finalizeCombat(false, `아군 사령관 [${deadAllyCmd.name}] 전사`);
    return true;
  }

  // 2) 일반 전멸 판정
  const living = getAllUnitsSafe(b.board, false).filter((u) => !u.isSkillCard);
  const allyAlive = living.filter((u) => u.side === "ally").length;
  const enemyAlive = living.filter((u) => u.side === "enemy").length;

  if (enemyAlive === 0) {
    finalizeCombat(true, "적군 전멸");
    return true;
  }
  if (allyAlive === 0) {
    finalizeCombat(false, "아군 전멸");
    return true;
  }
  return false;
}

async function finalizeCombat(victory, reason = "") {
  const b = state.battle;
  const core = getCore();
  const navalAPI = getNavalAPI();
  const worldAPI = getWorldAPI();
  const mapAPI = getMapAPI();
  if (!b || b.phase === "ended") return;

  b.phase = "ended";
  b.aiBusy = false;
  b.targeting = null;
  mapAPI?.clearHighlights?.();

  const livingAllies = getAllUnitsSafe(b.board, false).filter((u) => u.side === "ally" && !u.isSkillCard);
  const remainHp = livingAllies.reduce((sum, u) => sum + (u.hp || 0), 0);
  const hpLostRatio = clamp(1 - remainHp / Math.max(1, b.initialAllyTotalHp), 0, 1);

  const army = b.attackerArmyId && navalAPI?.getArmyById ? navalAPI.getArmyById(b.attackerArmyId) : null;
  const manpowerLost = army ? Math.round((Number(army.manpower) || 0) * hpLostRatio * (victory ? 0.45 : 0.85)) : Math.round(hpLostRatio * 40);

  const shipUnit = getAllUnitsSafe(b.board, true).find((u) => u.side === "ally" && u.isShip);
  const shipHpLost = shipUnit ? Math.max(0, Math.round(b.initialShipHp - (shipUnit.alive ? shipUnit.hp : 0))) : 0;

  const lootGold = victory ? Math.round(120 + b.initialEnemyCount * 55) : 0;
  const lootFood = victory ? Math.round(60 + b.initialEnemyCount * 25) : 0;

  const result = {
    roomId: b.roomId,
    mode: b.mode,
    combatType: b.combatType,
    terrain: b.terrain,
    victory,
    reason,
    rounds: b.round,
    applyRealOutcome: b.applyRealOutcome,
    attackerArmyId: b.attackerArmyId,
    attackerShipId: b.attackerShipId,
    manpowerLost,
    shipHpLost,
    lootGold,
    lootFood,
    finishedAt: Date.now(),
  };
  b.outcome = result;

  playSfx(victory ? "victory" : "defeat");
  pushLog(
    victory
      ? `🏆 승리! (${reason}) — 총 피해 ${b.combatStats?.totalDamage || 0} · 격파 ${b.combatStats?.kills || 0}기`
      : `💀 패배 (${reason}) — 손실 병력 ${manpowerLost}`,
    victory ? "heal" : "dmg"
  );

  // 실전 결과 반영
  if (b.applyRealOutcome) {
    // 전사한 아군 전투 카드를 가장 가까운 메인 병원(T1~T3)으로 이송 (기본 10턴 회복)
    const popAPI = window.PopBuildingAPI || null;
    if (popAPI?.evacuateFallenCardsToHospital) {
      const fallenCards = (b.board?.graveyard || []).filter(
        (u) => u && u.side === "ally" && !u.isSkillCard && !u.isShip
      );
      if (fallenCards.length > 0) {
        const allAllies = getAllUnitsSafe(b.board, true).filter((u) => u && u.side === "ally");
        const hasMedic =
          Boolean(army?.isMedicUnit) ||
          allAllies.some(
            (u) =>
              u.role === "medic" ||
              u.role === "supporter" ||
              String(u.name || "").includes("구급")
          );
        try {
          await popAPI.evacuateFallenCardsToHospital(
            fallenCards.map((u) => ({
              cardUid: u.cardUid || u.sourceCardUid || u.uid || null,
              cardId: u.cardId || u.templateId || u.sourceCardId || u.id || null,
              name: u.name,
            })),
            b.tileX ?? army?.x ?? 4,
            b.tileY ?? army?.y ?? 4,
            { hasMedic }
          );
        } catch (err) {
          console.error("[CombatSystem] evacuateFallenCardsToHospital error:", err);
        }
      }
    }

    if (navalAPI?.applyCombatOutcome && (b.attackerArmyId || b.attackerShipId)) {
      try {
        await navalAPI.applyCombatOutcome({
          armyId: b.attackerArmyId,
          shipId: b.attackerShipId,
          manpowerLost,
          shipHpLost,
          destroyed: !victory && livingAllies.length === 0,
          victory,
        });
      } catch (err) {
        console.error("[CombatSystem] applyCombatOutcome error:", err);
      }
    }

    if (core?.getPlayer && core?.savePlayerPatch) {
      try {
        const player = core.getPlayer() || {};
        const profile = { ...(player.profile || {}) };
        if (victory) profile.winCount = (Number(profile.winCount) || 0) + 1;
        else profile.lossCount = (Number(profile.lossCount) || 0) + 1;

        const resources = { ...(player.resources || {}) };
        resources.gold = (Number(resources.gold) || 0) + lootGold;
        resources.food_t1 = (Number(resources.food_t1) || 0) + lootFood;

        await core.savePlayerPatch({
          profile,
          resources,
          combat: { activeRoomId: null, inCombat: false, lastResult: result },
        });
      } catch (_) {
        // ignore
      }
    }
  } else if (core?.savePlayerPatch) {
    try {
      await core.savePlayerPatch({
        combat: { activeRoomId: null, inCombat: false, lastResult: result },
      });
    } catch (_) {
      // ignore
    }
  }

  // 공유 DB rooms/{roomId} 기록
  if (core?.writeNode) {
    try {
      await core.writeNode(`rooms/${b.roomId}`, {
        result,
        logs: b.logs.slice(0, 60),
        rngRolls: b.rngRolls.slice(0, 100),
      });
    } catch (_) {
      // ignore
    }
  }

  core?.emit?.("combat:finished", result);
  worldAPI?.refresh?.();
  renderUI();
}

// ----------------------------------------------------------------------------
// 16. 보드 콜백 및 하이라이트 제어
// ----------------------------------------------------------------------------
function selectUnit(uid) {
  const b = state.battle;
  const mapAPI = getMapAPI();
  if (!b) return;
  b.selectedUnitUid = uid;
  b.targeting = null;
  mapAPI?.setSelectedUnit?.(uid);
  refreshUnitSelectionHighlights();
  renderUI();
}

function refreshUnitSelectionHighlights() {
  const b = state.battle;
  const mapAPI = getMapAPI();
  const physics = getPhysicsAPI();
  if (!b || !mapAPI) return;

  if (b.phase === "ended") {
    b.quickEnemySet = new Set();
    mapAPI.clearHighlights?.();
    return;
  }

  const unit = getUnitByUidSafe(b.board, b.selectedUnitUid);
  if (!unit || !unit.alive) {
    b.reachableMap = new Map();
    b.quickEnemySet = new Set();
    mapAPI.clearHighlights?.();
    return;
  }

  if (b.phase === "deploy") {
    b.quickEnemySet = new Set();
    const deployable = new Set();
    if (unit.controlSide === "ally") {
      const w = b.board.width || DEFAULT_BOARD_W;
      const h = b.board.height || DEFAULT_BOARD_H;
      for (let x = 0; x < w; x++) {
        for (let y = 0; y < h; y++) {
          const t = getTileSafe(b.board, x, y);
          if (t?.deployZone === "ally" && !getUnitAtSafe(b.board, x, y) && isTileWalkableForUnit(t, unit)) {
            deployable.add(tileKeyOf(x, y));
          }
        }
      }
    }
    mapAPI.setHighlights?.({ deployable, movable: new Set(), attackable: new Set(), quickEnemy: new Set() });
    return;
  }

  if (b.targeting) {
    b.quickEnemySet = new Set();
    mapAPI.setHighlights?.({
      attackable: b.targeting.attackableKeys,
      deadzone: b.targeting.deadzoneKeys || new Set(),
      movable: new Set(),
      quickEnemy: new Set(),
    });
    return;
  }

  const movableKeys = new Set();
  const quickEnemies = new Set();

  if (isManualControlSide(b, b.activeSide) && unit.controlSide === b.activeSide) {
    const activeApi = getSideTurnApi(b.activeSide);
    const canMoveThisUnit = unit.isSkillCard ? !unit.movedThisTurn : !activeApi.moveUsed && !unit.movedThisTurn;
    if (
      canMoveThisUnit &&
      physics?.computeReachableTiles &&
      !hasCC(unit, "chain") &&
      !hasCC(unit, "stagger") &&
      !physics.isUnitImmobile?.(unit)
    ) {
      const res = physics.computeReachableTiles(b.board, unit, 99);
      toSet(res?.keys || res?.tileMap).forEach((k) => movableKeys.add(k));
    }

    // 즉시 기본 공격 가능한 상대 진영 하이라이트 (상대 클릭 시 바로 공격!)
    if (unit.basicAttack && checkActionAvailability(unit, unit.basicAttack).ok && physics?.computeAttackableTiles) {
      const isHealBasic = ["heal", "aoe_heal", "aoe_heal_projectile"].includes(unit.basicAttack.delivery);
      if (!isHealBasic && unit.basicAttack.delivery !== "status_only") {
        const atkSet = toSet(physics.computeAttackableTiles(b.board, unit, unit.basicAttack));
        const enemies = getAllUnitsSafe(b.board, false).filter((e) => e.controlSide !== b.activeSide);
        for (const en of enemies) {
          const k = tileKeyOf(en.x, en.y);
          if (atkSet.has(k)) quickEnemies.add(k);
        }
      }
    }

    b.reachableMap = new Map();
    movableKeys.forEach((k) => b.reachableMap.set(k, true));
    b.quickEnemySet = quickEnemies;
    mapAPI.setHighlights?.({
      movable: movableKeys,
      quickEnemy: quickEnemies,
      attackable: new Set(),
      deadzone: new Set(),
      aoePreview: new Set(),
      pathPreview: [],
    });
    return;
  }

  b.reachableMap = new Map();
  b.quickEnemySet = new Set();
  mapAPI.clearHighlights?.();
}

function enterTargetingMode(unit, actionDef, opts = {}) {
  const b = state.battle;
  const physics = getPhysicsAPI();
  const mapAPI = getMapAPI();
  if (!b || !unit || !actionDef) return;

  const avail = checkActionAvailability(unit, actionDef);
  if (!avail.ok) {
    notify(avail.reason, "warn");
    return;
  }

  const cs = unit.chargingState && unit.chargingState.skillId === actionDef.id ? unit.chargingState : null;
  const curCharged = cs ? Number(cs.chargedTurns || 0) : 0;
  const rangeBoost = !actionDef.isBasic && actionDef.useCharge ? curCharged * Number(actionDef.chargeBoostRangePerTurn || 0) : 0;
  const effAction = rangeBoost > 0 ? { ...actionDef, range: Number(actionDef.range ?? 1) + rangeBoost } : actionDef;

  const redirectEff = getRedirectProjectilesEff(actionDef);
  const isRedirectPickDest = Boolean(redirectEff && redirectEff.redirectMode !== "destroy");

  // 자가 즉시 시전 스킬 처리 (단, 투사체 반사/조종 스킬은 원하는 목표 타일을 클릭해야 하므로 건너뛰지 않음)
  if (!isRedirectPickDest && (effAction.targetSelf || Number(effAction.range ?? 1) === 0)) {
    executeAction(unit, actionDef, unit.x, unit.y, { fromChargeFireBtn: Boolean(opts.fromChargeFireBtn) });
    return;
  }

  let attackable;
  let deadzone;
  let redirectStep = 0;
  let redirectFirstPoint = null;
  let redirectMatchedCount = 0;
  if (isRedirectPickDest) {
    // 적·아군·빈 칸 어디든 클릭 가능! (사거리/방향 제한으로 취소되는 버그 완전 차단)
    attackable = getAllBoardTileKeys(b.board);
    deadzone = new Set();
    const nearCaster = findMatchingProjectilesForRedirect(b.board, unit, redirectEff, unit.x, unit.y, false);
    if (redirectEff.centerMode === "self" || redirectEff.redirectMode === "chosen_tile") {
      redirectStep = 2;
      redirectFirstPoint = { x: unit.x, y: unit.y };
      redirectMatchedCount = nearCaster.length;
    } else if (nearCaster.length > 0 && findMatchingProjectilesForRedirect(b.board, unit, redirectEff, unit.x, unit.y, true).length === (b.board.flyingProjectiles || []).filter((p) => p && !p.resolved).length) {
      redirectStep = 2;
      redirectFirstPoint = { x: unit.x, y: unit.y };
      redirectMatchedCount = nearCaster.length;
    } else {
      redirectStep = 1;
      redirectMatchedCount = (b.board.flyingProjectiles || []).filter((p) => {
        if (!p || p.resolved) return false;
        const sf = redirectEff.projSideFilter || "enemy";
        if (sf === "enemy" && p.controlSide === unit.controlSide) return false;
        if (sf === "ally" && p.controlSide !== unit.controlSide) return false;
        return true;
      }).length;
    }
  } else {
    attackable = toSet(physics?.computeAttackableTiles?.(b.board, unit, effAction));
    deadzone = toSet(physics?.computeDeadzoneTiles?.(b.board, unit, effAction));
  }
  if (attackable.size === 0) {
    notify("사거리·방향 제한 내에 시전 가능한 대상/타일이 없습니다.", "warn");
    return;
  }

  const splitTotal = actionDef.splitHits ? Math.max(1, Number(actionDef.hits ?? 1)) * (actionDef.doubleAttack ? 2 : 1) : 1;
  b.targeting = {
    casterUid: unit.uid,
    actionDef,
    attackableKeys: attackable,
    deadzoneKeys: deadzone,
    hoverTile: null,
    fromChargeFireBtn: Boolean(opts.fromChargeFireBtn),
    splitTotal: splitTotal > 1 ? splitTotal : 0,
    splitTargets: [],
    redirectEff: isRedirectPickDest ? redirectEff : null,
    redirectStep,
    redirectFirstPoint,
    redirectMatchedCount,
  };
  b.quickEnemySet = new Set();
  mapAPI?.setHighlights?.({
    attackable,
    deadzone,
    movable: new Set(),
    quickEnemy: new Set(),
    aoePreview: new Set(),
    pathPreview: [],
  });
  renderUI();
}

function cancelTargeting() {
  const b = state.battle;
  if (!b) return;
  b.targeting = null;
  refreshUnitSelectionHighlights();
  renderUI();
}

function onBoardTileClick({ x, y, tile, unit }) {
  const b = state.battle;
  const mapAPI = getMapAPI();
  if (!b || b.phase === "ended" || b.aiBusy) return;

  mapAPI?.setSelectedTile?.(x, y);

  // 배치 페이즈
  if (b.phase === "deploy") {
    if (unit && unit.alive && unit.controlSide === "ally") {
      selectUnit(unit.uid);
      return;
    }
    const sel = getUnitByUidSafe(b.board, b.selectedUnitUid);
    if (sel && sel.controlSide === "ally" && tile?.deployZone === "ally" && !unit && isTileWalkableForUnit(tile, sel)) {
      mapAPI?.moveUnitOnBoard?.(sel.uid, x, y);
      mapAPI?.recomputeFog?.();
      mapAPI?.render?.();
      refreshUnitSelectionHighlights();
      renderUI();
    }
    return;
  }

  // 교전 페이즈 (아군 턴 또는 본인 대국 적군 턴)
  if (!isManualControlSide(b, b.activeSide)) return;
  const activeSide = b.activeSide;

  if (b.targeting) {
    const key = tileKeyOf(x, y);
    if (b.targeting.redirectEff) {
      const caster = getUnitByUidSafe(b.board, b.targeting.casterUid);
      if (caster) {
        const rEff = b.targeting.redirectEff;
        if (b.targeting.redirectStep === 1) {
          const matched = findMatchingProjectilesForRedirect(b.board, caster, rEff, x, y, true);
          if (matched.length === 0) {
            notify("해당 위치(및 시전자 주변)에 조종할 투사체가 없습니다. 투사체 근처나 [내 주변 투사체 선택]을 눌러주세요.", "warn");
            return;
          }
          b.targeting.redirectFirstPoint = { x, y };
          b.targeting.redirectStep = 2;
          b.targeting.redirectMatchedCount = matched.length;
          notify(`🌀 투사체 ${matched.length}개 포착! 이제 보낼 목표 타일(적·빈 칸 어디든)을 클릭하세요.`, "info");
          renderBanner();
          mapAPI?.render?.();
          return;
        }
        const first = b.targeting.redirectFirstPoint || { x: caster.x, y: caster.y };
        executeAction(caster, b.targeting.actionDef, first.x, first.y, {
          secondaryTarget: { x, y },
          fromChargeFireBtn: Boolean(b.targeting.fromChargeFireBtn),
        });
      }
      return;
    }
    if (b.targeting.attackableKeys.has(key)) {
      const caster = getUnitByUidSafe(b.board, b.targeting.casterUid);
      if (caster) {
        if ((b.targeting.splitTotal || 0) > 1) {
          b.targeting.splitTargets = Array.isArray(b.targeting.splitTargets) ? b.targeting.splitTargets : [];
          b.targeting.splitTargets.push({ x, y, uid: unit?.uid || null });
          if (b.targeting.splitTargets.length >= b.targeting.splitTotal) {
            const chosen = [...b.targeting.splitTargets];
            executeAction(caster, b.targeting.actionDef, x, y, { splitTargets: chosen });
          } else {
            mapAPI?.showFloatingText?.(x, y, `분할 #${b.targeting.splitTargets.length}`, "info");
            renderBanner();
          }
          return;
        }
        const hasPortalEff = Array.isArray(b.targeting.actionDef?.effects) && b.targeting.actionDef.effects.some((ef) => (ef?.effectType || ef?.type) === "portal_zone");
        if (hasPortalEff && !b.targeting.portalFirstPoint) {
          b.targeting.portalFirstPoint = { x, y };
          notify(`🌀 포탈 입구 A (${x},${y}) 지정! 이제 출구 B 타일을 클릭하세요.`, "info");
          mapAPI?.render?.();
          return;
        }
        if (hasPortalEff && b.targeting.portalFirstPoint) {
          const first = b.targeting.portalFirstPoint;
          b.targeting.portalFirstPoint = null;
          executeAction(caster, b.targeting.actionDef, first.x, first.y, { secondaryTarget: { x, y } });
        } else {
          executeAction(caster, b.targeting.actionDef, x, y);
        }
      }
    } else {
      cancelTargeting();
    }
    return;
  }

  if (unit && unit.alive && unit.controlSide === activeSide) {
    selectUnit(unit.uid);
    return;
  }

  const sel = getUnitByUidSafe(b.board, b.selectedUnitUid);
  const key = tileKeyOf(x, y);

  // 사거리 내 상대 직접 클릭 시 즉시 기본 공격!
  if (sel && sel.alive && sel.controlSide === activeSide && unit && unit.alive && unit.controlSide !== activeSide && b.quickEnemySet?.has(key)) {
    executeAction(sel, sel.basicAttack, x, y);
    return;
  }

  if (sel && sel.alive && sel.controlSide === activeSide && b.reachableMap.has(key) && !unit) {
    handleStandardMove(sel, x, y);
    return;
  }

  // 적 유닛 정보 조회
  if (unit && unit.alive) {
    b.selectedUnitUid = unit.uid;
    b.reachableMap = new Map();
    b.quickEnemySet = new Set();
    mapAPI?.setSelectedUnit?.(unit.uid);
    mapAPI?.clearHighlights?.();
    renderUI();
  }
}

function onBoardTileHover({ x, y }) {
  const b = state.battle;
  const physics = getPhysicsAPI();
  const mapAPI = getMapAPI();
  const schema = getSchema();
  if (!b || !b.targeting || !mapAPI) return;

  if (b.targeting.redirectEff && b.targeting.redirectStep === 2) {
    const caster = getUnitByUidSafe(b.board, b.targeting.casterUid);
    const first = b.targeting.redirectFirstPoint || (caster ? { x: caster.x, y: caster.y } : { x, y });
    const matched = caster
      ? findMatchingProjectilesForRedirect(b.board, caster, b.targeting.redirectEff, first.x, first.y, true)
      : [];
    const originPt = matched[0] ? { x: matched[0].curX, y: matched[0].curY } : first;
    let previewLine = [originPt, { x, y }];
    if (physics?.traceProjectile) {
      const tr = physics.traceProjectile(b.board, originPt.x, originPt.y, x, y, { terrainPierce: true, soulPierce: true }, { visual: false });
      if (Array.isArray(tr?.path) && tr.path.length > 0) previewLine = tr.path;
    }
    mapAPI.setHighlights?.({
      attackable: b.targeting.attackableKeys,
      deadzone: new Set(),
      aoePreview: new Set([tileKeyOf(x, y)]),
      pathPreview: previewLine,
    });
    return;
  }

  const key = tileKeyOf(x, y);
  if (!b.targeting.attackableKeys.has(key)) {
    mapAPI.setHighlights?.({
      attackable: b.targeting.attackableKeys,
      deadzone: b.targeting.deadzoneKeys || new Set(),
      aoePreview: new Set(),
      pathPreview: [],
    });
    return;
  }
  const caster = getUnitByUidSafe(b.board, b.targeting.casterUid);
  const originUnit = caster?.ridingVehicleUid ? getUnitByUidSafe(b.board, caster.ridingVehicleUid) || caster : caster;
  const act = b.targeting.actionDef;
  const geom = schema?.resolveActionGeometry ? schema.resolveActionGeometry(act) : {
    aoeRadius: Number(act.aoeRadius ?? 0),
    aoeShape: act.aoeShape || "circle",
    delivery: act.delivery || "melee",
  };
  const pierce = schema?.resolveActionPierceEffects ? schema.resolveActionPierceEffects(act).flags : act.pierce || {};
  const isProj = ["projectile", "aoe_projectile", "aoe_heal_projectile"].includes(geom.delivery);

  let impactX = x;
  let impactY = y;
  let pathPreview = [];
  if (isProj && originUnit && physics?.traceProjectile) {
    const tr = physics.traceProjectile(b.board, originUnit.x, originUnit.y, x, y, pierce, { visual: false });
    pathPreview = Array.isArray(tr.path) ? tr.path : [];
    impactX = tr.impactX ?? x;
    impactY = tr.impactY ?? y;
  }

  const radius = Number(geom.aoeRadius ?? 0);
  const effectiveRadius =
    radius > 0
      ? radius
      : geom.delivery === "aoe" || geom.delivery === "aoe_projectile" || geom.delivery === "aoe_heal" || geom.delivery === "aoe_heal_projectile"
      ? 1
      : 0;
  let preview = new Set([tileKeyOf(impactX, impactY)]);
  if (effectiveRadius > 0 && physics?.computeAoeTiles && originUnit) {
    const tiles = physics.computeAoeTiles(b.board, originUnit.x, originUnit.y, impactX, impactY, effectiveRadius, geom.aoeShape || "circle");
    preview = new Set(tiles.map((pt) => tileKeyOf(pt.x, pt.y)));
  }

  mapAPI.setHighlights?.({
    attackable: b.targeting.attackableKeys,
    deadzone: b.targeting.deadzoneKeys || new Set(),
    aoePreview: preview,
    pathPreview,
  });
}

function onBoardUnitClick(payload) {
  onBoardTileClick(payload);
}

function onBoardTileRightClick() {
  if (state.battle?.targeting) {
    cancelTargeting();
  } else if (state.battle) {
    state.battle.selectedUnitUid = null;
    getMapAPI()?.clearHighlights?.();
    renderUI();
  }
}

// ----------------------------------------------------------------------------
// 17. UI 렌더링 (전투 화면 + 대기 런처 + 무덤/부활 모달)
// ----------------------------------------------------------------------------
function ccLabel(cc) {
  const map = { stun: "둔화", stagger: "경직", chain: "사슬", disarm: "공격 금지(무장해제)", silence: "침묵" };
  return map[cc] || cc;
}

function renderAll(remountBoard = false) {
  const core = getCore();
  if (core?.state?.activeTab && core.state.activeTab !== "tactical") return;
  if (!state.rootEl) return;

  if (!state.battle) {
    getMapAPI()?.unmountBoard?.();
    state.boardHostEl = null;
    renderLauncherUI();
    return;
  }

  const needsScaffold = remountBoard || !state.rootEl.querySelector(".cs-board-host");
  if (needsScaffold) {
    state.rootEl.innerHTML = `
      <div class="cs-root">
        <div class="cs-topbar" id="cs-topbar"></div>
        <div class="cs-main">
          <div class="cs-board-wrap">
            <div class="cs-banner" id="cs-banner"></div>
            <div style="display:flex;flex-wrap:wrap;gap:10px;padding:6px 12px;font-size:12px;color:#cbd5e1;background:#10151d;border-bottom:1px solid #242c38;">
              <span><i style="display:inline-block;width:11px;height:11px;background:rgba(59,130,246,0.35);border:1px dashed #3b82f6;vertical-align:-1px;margin-right:4px;"></i>이동 가능</span>
              <span><i style="display:inline-block;width:11px;height:11px;background:rgba(239,68,68,0.3);border:1px solid #ef4444;vertical-align:-1px;margin-right:4px;"></i>공격/스킬 사거리</span>
              <span><i style="display:inline-block;width:11px;height:11px;background:rgba(100,116,139,0.4);border:1px dashed #94a3b8;vertical-align:-1px;margin-right:4px;"></i>최소사거리 불가(1×1)</span>
              <span><i style="display:inline-block;width:11px;height:11px;background:rgba(56,189,248,0.35);border:1px dashed #38bdf8;vertical-align:-1px;margin-right:4px;"></i>발사체 궤적</span>
              <span><i style="display:inline-block;width:11px;height:11px;background:rgba(245,158,11,0.45);border:1px solid #f59e0b;vertical-align:-1px;margin-right:4px;"></i>범위(AoE) 착탄</span>
              <span>🚀 숫자 = 반턴당 이동 칸수</span>
            </div>
            <div class="cs-board-host" id="cs-board-host"></div>
            <div id="cs-outcome-slot"></div>
          </div>
          <div class="cs-sidepanel" id="cs-sidepanel"></div>
        </div>
        <div id="cs-modal-slot"></div>
      </div>
    `;
    state.boardHostEl = state.rootEl.querySelector("#cs-board-host");
    const mapAPI = getMapAPI();
    if (mapAPI?.mountBoard && state.boardHostEl) {
      mapAPI.mountBoard(state.boardHostEl, state.battle.board, {
        onTileClick: onBoardTileClick,
        onTileHover: onBoardTileHover,
        onUnitClick: onBoardUnitClick,
        onTileRightClick: onBoardTileRightClick,
      });
      refreshUnitSelectionHighlights();
    }
  }

  renderUI();
}

function renderOutcomeOverlay() {
  const b = state.battle;
  const slot = state.rootEl?.querySelector("#cs-outcome-slot");
  if (!slot || !b) return;

  if (b.phase !== "ended" || !b.outcome) {
    slot.innerHTML = "";
    return;
  }

  const o = b.outcome;
  const stats = b.combatStats || { totalDamage: 0, totalHits: 0, kills: 0 };
  slot.innerHTML = `
    <div class="cs-outcome-overlay">
      <div class="cs-outcome-card ${o.victory ? "" : "defeat"}">
        <h2>${o.victory ? "🏆 전투 승리!" : "💀 전투 패배"}</h2>
        <div style="font-size:15px;color:#cbd5e1;">${escHtml(o.reason)} · 총 ${o.rounds}라운드</div>
        <div class="cs-stat-grid" style="text-align:left;">
          <div class="cs-stat-item"><span>누적 피해량</span><strong>${stats.totalDamage}</strong></div>
          <div class="cs-stat-item"><span>유효 타격수</span><strong>${stats.totalHits}회</strong></div>
          <div class="cs-stat-item"><span>격파한 적</span><strong>${stats.kills}기</strong></div>
          <div class="cs-stat-item"><span>병력 손실</span><strong>${o.manpowerLost}${o.shipHpLost ? ` (함선 -${o.shipHpLost})` : ""}</strong></div>
        </div>
        ${o.victory ? `<div style="font-size:14.5px;color:#fde68a;font-weight:700;">전리품: 교역 황금 +${o.lootGold} · 유지보수 식량 +${o.lootFood}</div>` : ""}
        <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;margin-top:6px;">
          ${state.lastStartPayload ? `<button class="cs-btn success" id="cs-overlay-retry">🔄 다시 전투</button>` : ""}
          <button class="cs-btn primary" id="cs-overlay-return">로비/월드맵 복귀</button>
        </div>
      </div>
    </div>
  `;

  slot.querySelector("#cs-overlay-retry")?.addEventListener("click", () => {
    if (state.lastStartPayload) startCombat({ ...state.lastStartPayload });
  });
  slot.querySelector("#cs-overlay-return")?.addEventListener("click", closeCombatAndReturn);
}

function renderUI() {
  const core = getCore();
  if (core?.state?.activeTab && core.state.activeTab !== "tactical") return;
  if (!state.rootEl) return;

  if (!state.battle) {
    renderLauncherUI();
    return;
  }
  if (!state.rootEl.querySelector("#cs-topbar")) {
    renderAll(true);
    return;
  }

  renderTopBar();
  renderBanner();
  renderSidePanel();
  renderOutcomeOverlay();
  renderModals();
}

function renderTopBar() {
  const b = state.battle;
  const el = state.rootEl.querySelector("#cs-topbar");
  if (!el || !b) return;

  const typeLabel = b.combatType === "naval" ? "해상전" : b.combatType === "river" ? "강변전" : "육지전";
  const phaseLabel = b.phase === "deploy" ? "배치 단계" : b.phase === "ended" ? "전투 종료" : "교전 중";
  const curSide = b.activeSide === "enemy" ? "enemy" : "ally";
  const allyActors = getAllUnitsSafe(b.board, false).filter((u) => u.controlSide === curSide && !u.isSkillCard && u.unitClass !== "building");
  const activeApi = getSideTurnApi(curSide);
  const skillCardsAlive = getAllUnitsSafe(b.board, false).filter((u) => u.controlSide === curSide && u.isSkillCard).length;
  const allyCmd = b.allyCommanderUid ? getUnitByUidSafe(b.board, b.allyCommanderUid) : getAllUnitsSafe(b.board, false).find((u) => u.side === "ally" && u.isCommander);
  const cmdBadgeHtml = allyCmd
    ? `<span class="cs-badge" style="color:#fde047;border-color:#ca8a04;background:#291f0a;">👑 사령관: ${escHtml(allyCmd.name)}</span>`
    : b.phase === "deploy"
    ? `<span class="cs-badge" style="color:#fde68a;border-color:#78350f;background:#1c160c;">👑 사령관: 미지정</span>`
    : "";
  const apiOwnerLabel = b.activeSide === "enemy" ? "적군 API" : "내 턴 API";
  const pipStyle = (used) =>
    used
      ? "color:#64748b;border-color:#334155;background:#11161d;text-decoration:line-through;"
      : "color:#86efac;border-color:#15803d;background:#0d2318;font-weight:700;";

  el.innerHTML = `
    <div class="cs-top-group">
      <span class="cs-badge">⚔️ ${escHtml(typeLabel)} · ${escHtml(b.terrain)} (${b.board.width}×${b.board.height})</span>
      <span class="cs-badge phase">라운드 ${b.round} · ${phaseLabel}</span>
      <span class="cs-badge ${b.activeSide === "ally" ? "ally" : "enemy"}">
        ${b.activeSide === "ally" ? "아군 턴" : b.manualEnemyControl ? "적군 턴 (본인 대국 · 직접 조종)" : "적군 턴 (AI 진행중)"}
      </span>
      <span class="cs-badge" style="color:#93c5fd;border-color:#2d4f7c;background:#101f33;">
        ${apiOwnerLabel}: ${curSide === "enemy" ? "적군" : "아군"} ${allyActors.length}기${skillCardsAlive > 0 ? ` · 스킬카드 ${skillCardsAlive}기(독립)` : ""}
      </span>
      <span class="cs-badge" style="${pipStyle(activeApi.moveUsed)}">${activeApi.moveUsed ? "✓ 이동 소진" : "● 이동 1"}</span>
      <span class="cs-badge" style="${pipStyle(activeApi.attackUsed)}">${activeApi.attackUsed ? "✓ 공격 소진" : "● 공격 1"}</span>
      <span class="cs-badge" style="${pipStyle(activeApi.skillUsed)}">${activeApi.skillUsed ? "✓ 스킬 소진" : "● 스킬 1"}</span>
      ${cmdBadgeHtml}
      <span class="cs-badge" style="color:#cbd5e1;font-size:12.5px;">유저당 턴당 이동 1 · 공격 1 · 스킬 1 (스킬카드 이동/공격은 별도 작동)</span>
    </div>
    <div class="cs-top-group">
      <button class="cs-btn" id="cs-btn-guide">❓ 전투·규칙 설명서</button>
      <button class="cs-btn" id="cs-btn-sfx">${state.sfxEnabled ? "🔊 효과음 ON" : "🔇 효과음 OFF"}</button>
      ${
        b.phase === "deploy"
          ? `<button class="cs-btn success" id="cs-btn-start-battle">전투 개시</button>`
          : b.phase === "battle"
          ? `<button class="cs-btn primary" id="cs-btn-end-turn" ${!isManualControlSide(b, b.activeSide) || b.aiBusy ? "disabled" : ""}>${b.activeSide === "enemy" ? "적군 턴 종료 (Space)" : "아군 턴 종료 (Space)"}</button>`
          : `<button class="cs-btn primary" id="cs-btn-return-world">복귀</button>`
      }
      <button class="cs-btn" id="cs-btn-grave">무덤 (${(b.board.graveyard || []).length})</button>
      ${
        b.phase !== "ended"
          ? `<button class="cs-btn danger" id="cs-btn-retreat">전술 퇴각</button>`
          : ""
      }
    </div>
  `;

  el.querySelector("#cs-btn-guide")?.addEventListener("click", () => {
    window.GameGuideAPI?.open?.("combat");
  });
  el.querySelector("#cs-btn-sfx")?.addEventListener("click", () => {
    state.sfxEnabled = !state.sfxEnabled;
    if (state.sfxEnabled) playSfx("ui");
    renderTopBar();
  });
  el.querySelector("#cs-btn-start-battle")?.addEventListener("click", () => {
    b.phase = "battle";
    playSfx("ui");
    pushLog("🔔 배치 완료! 교전을 개시합니다.", "sys");
    refreshUnitSelectionHighlights();
    getMapAPI()?.render?.();
    renderUI();
  });
  el.querySelector("#cs-btn-end-turn")?.addEventListener("click", () => endAllyTurn());
  el.querySelector("#cs-btn-grave")?.addEventListener("click", () => {
    b.graveyardOpen = !b.graveyardOpen;
    renderModals();
  });
  el.querySelector("#cs-btn-retreat")?.addEventListener("click", () => {
    finalizeCombat(false, "전술 퇴각");
  });
  el.querySelector("#cs-btn-return-world")?.addEventListener("click", () => {
    closeCombatAndReturn();
  });
}

function renderBanner() {
  const b = state.battle;
  const el = state.rootEl.querySelector("#cs-banner");
  if (!el || !b) return;

  if (b.phase === "deploy") {
    el.innerHTML = `<span>좌측 아군 배치 구역에서 유닛을 재배치하고 우측에서 <strong style="color:#fde047;">[👑 사령관으로 지정]</strong>(전사 시 즉시 종료)을 선택한 뒤 [전투 개시]를 누르세요.</span>`;
  } else if (b.targeting) {
    const splitTotal = Number(b.targeting.splitTotal || 0);
    const splitPicked = Array.isArray(b.targeting.splitTargets) ? b.targeting.splitTargets.length : 0;
    if (b.targeting.redirectEff) {
      const step = Number(b.targeting.redirectStep || 1);
      if (step === 1) {
        el.innerHTML = `
          <span>🌀 [${escHtml(b.targeting.actionDef.name)}] ① 조종할 투사체 주변 타일을 클릭하세요! (전체 맵 클릭 가능 · 적/빈 칸 무관)</span>
          <div style="display:flex;gap:8px;">
            <button class="cs-btn primary" id="cs-btn-redirect-self">내 주변 투사체 선택</button>
            <button class="cs-btn" id="cs-btn-cancel-target">취소</button>
          </div>
        `;
        el.querySelector("#cs-btn-redirect-self")?.addEventListener("click", () => {
          const caster = getUnitByUidSafe(b.board, b.targeting.casterUid);
          if (!caster) return;
          const matched = findMatchingProjectilesForRedirect(b.board, caster, b.targeting.redirectEff, caster.x, caster.y, false);
          if (matched.length === 0) {
            notify("시전자 주변에 조종 가능한 투사체가 없습니다. 투사체 근처 타일을 클릭하세요.", "warn");
            return;
          }
          b.targeting.redirectFirstPoint = { x: caster.x, y: caster.y };
          b.targeting.redirectStep = 2;
          b.targeting.redirectMatchedCount = matched.length;
          renderBanner();
        });
      } else {
        el.innerHTML = `
          <span>🌀 [${escHtml(b.targeting.actionDef.name)}] ② 탈취한 투사체${b.targeting.redirectMatchedCount > 0 ? `(${b.targeting.redirectMatchedCount}개)` : ""}를 보낼 목표 타일(적·빈 칸 어디든)을 클릭하세요!</span>
          <div style="display:flex;gap:8px;">
            <button class="cs-btn warn" id="cs-btn-redirect-reflect">↩ 원 발사자에게 즉시 반사</button>
            <button class="cs-btn" id="cs-btn-cancel-target">취소</button>
          </div>
        `;
        el.querySelector("#cs-btn-redirect-reflect")?.addEventListener("click", () => {
          const caster = getUnitByUidSafe(b.board, b.targeting.casterUid);
          if (!caster) return;
          const first = b.targeting.redirectFirstPoint || { x: caster.x, y: caster.y };
          executeAction(caster, b.targeting.actionDef, first.x, first.y, {
            forceReflectToCaster: true,
            fromChargeFireBtn: Boolean(b.targeting.fromChargeFireBtn),
          });
        });
      }
    } else if (splitTotal > 1) {
      el.innerHTML = `
        <span>🎯 [${escHtml(b.targeting.actionDef.name)}] 타수 분할 선택 (${splitPicked}/${splitTotal}타) — 대상을 나눠 클릭하세요!</span>
        <div style="display:flex;gap:8px;">
          ${splitPicked > 0 ? `<button class="cs-btn success" id="cs-btn-fire-split">즉시 발사 (${splitPicked}타)</button>` : ""}
          <button class="cs-btn" id="cs-btn-cancel-target">취소</button>
        </div>
      `;
      el.querySelector("#cs-btn-fire-split")?.addEventListener("click", () => {
        const caster = getUnitByUidSafe(b.board, b.targeting.casterUid);
        const chosen = [...(b.targeting.splitTargets || [])];
        if (caster && chosen.length > 0) {
          const last = chosen[chosen.length - 1];
          executeAction(caster, b.targeting.actionDef, last.x, last.y, { splitTargets: chosen });
        }
      });
    } else {
      el.innerHTML = `
        <span>🎯 [${escHtml(b.targeting.actionDef.name)}] 대상 타일/유닛을 클릭하세요. (우클릭 또는 ESC 취소)</span>
        <button class="cs-btn" id="cs-btn-cancel-target">타게팅 취소</button>
      `;
    }
    el.querySelector("#cs-btn-cancel-target")?.addEventListener("click", cancelTargeting);
  } else if (b.phase === "ended" && b.outcome) {
    el.innerHTML = `
      <span>${b.outcome.victory ? "🏆 승리" : "💀 패배"} — ${escHtml(b.outcome.reason)} (총 ${b.outcome.rounds}라운드)</span>
      <button class="cs-btn primary" id="cs-banner-return">복귀</button>
    `;
    el.querySelector("#cs-banner-return")?.addEventListener("click", closeCombatAndReturn);
  } else {
    el.innerHTML = `<span>파란 칸 클릭 = 이동(유저당 턴 1회) · <strong style="color:#fca5a5;">빨간 테두리 적 클릭 = 즉시 기본공격(유저당 턴 1회)!</strong> · 종속 스킬카드는 본체와 별도 작동</span>`;
  }
}

function renderSidePanel() {
  const b = state.battle;
  const el = state.rootEl.querySelector("#cs-sidepanel");
  if (!el || !b) return;

  const unit = getUnitByUidSafe(b.board, b.selectedUnitUid);
  const isControllable = Boolean(unit && unit.alive && b.phase === "battle" && unit.controlSide === b.activeSide && isManualControlSide(b, b.activeSide) && !b.aiBusy);

  let unitHtml = `<div class="cs-section"><div style="font-size:14px;color:#94a3b8;">유닛을 선택하면 상세 정보와 스킬이 표시됩니다.</div></div>`;
  if (unit) {
    const hpPct = clamp((unit.hp / Math.max(1, unit.maxHp)) * 100, 0, 100);
    const armorPct = unit.maxArmor > 0 ? clamp((unit.armor / unit.maxArmor) * 100, 0, 100) : 0;
    const radPct = clamp(unit.radiation || 0, 0, 100);
    const usesAmmo = Boolean(unit.useAmmo && unit.maxAmmo > 0);
    const usesDur = Boolean(unit.useDurability && unit.maxDurability > 0);
    const durEmpty = usesDur && (unit.durability ?? 0) <= 0;
    const showsEnergy = Boolean(
      unit.useEnergy ||
        unit.maxEnergy > 0 ||
        (unit.energy || 0) > 0 ||
        (unit.basicAttack?.energyCost || 0) > 0 ||
        (unit.skills || []).some((s) => (s.energyCost || 0) > 0)
    );
    const energyDenom = unit.maxEnergy > 0 ? unit.maxEnergy : Math.max(5, unit.energy || 0);
    const energyPct = showsEnergy ? clamp(((unit.energy || 0) / Math.max(1, energyDenom)) * 100, 0, 100) : 0;
    const basicHits = Math.max(1, Number(unit.basicAttack?.hits ?? 1));

    const statusTags = (unit.statuses || []).map((st) => {
      if (st.type === "cc") {
        const stx = Number(st.stacks) > 1 ? ` ×${st.stacks}` : "";
        const mvNote = st.ccType === "stun" ? ` · 이동-${(Number(st.stacks) > 0 ? Number(st.stacks) : 1) * Math.max(1, Number(st.movePenalty ?? 1))}` : "";
        return `<span class="cs-tag cc">${escHtml(ccLabel(st.ccType))}${stx}${mvNote} (${st.remainingTurns}T)</span>`;
      }
      if (st.type === "dot") return `<span class="cs-tag dot">${escHtml(st.name || "도트")} ${st.remainingTicks}T</span>`;
      if (st.type === "bleed") return `<span class="cs-tag dot">🩸 출혈 ${st.pct}% ${st.remainingTurns}T</span>`;
      if (st.type === "temp_armor") return `<span class="cs-tag">🛡️ 임시방어 +${st.amount} (${st.remainingTurns}T)</span>`;
      if (st.type === "temp_trait") {
        const tMap = { fly: "비행", jump: "도약", amphibious: "수륙", aquatic: "수상", ground: "지상", phase: "위상" };
        return `<span class="cs-tag buff">🪽 임시특성:${escHtml(tMap[st.trait] || st.trait)} (${st.remainingTurns}T)</span>`;
      }
      if (st.type === "temp_mobility") {
        const mMap = { teleport: "순간이동", dash: "돌진", charge: "돌격" };
        return `<span class="cs-tag buff">🌀 임시이동:${escHtml(mMap[st.mobilityType] || st.mobilityType)} (${st.remainingTurns}T)</span>`;
      }
      if (st.type === "temp_reflect") {
        return `<span class="cs-tag buff">🪞 피해반사 ${st.reflectPct}%${st.healFullOnReflect !== false ? "+완치" : ""} (${st.remainingTurns}T)</span>`;
      }
      if (st.type === "self_restriction") {
        const parts = [];
        if (Number(st.movePenalty || 0) > 0) parts.push(`이동-${st.movePenalty}`);
        if (st.banDash) parts.push("대쉬금지");
        if (st.banHook) parts.push("후킹금지");
        if (st.banAttack) parts.push("공격금지");
        if (st.banAllSkills) parts.push("스킬금지");
        if (Array.isArray(st.bannedSkills) && st.bannedSkills.length > 0) parts.push(`금지[${st.bannedSkills.join(",")}]`);
        const lbl = parts.length > 0 ? parts.join("·") : "행동제한";
        return `<span class="cs-tag cc">⚠️ ${escHtml(lbl)} (${st.remainingTurns}T)</span>`;
      }
      if (st.type === "infection") {
        const lbl = st.active ? `감염(${st.effectMode})` : `잠복감염 ${st.latentTurns}T`;
        return `<span class="cs-tag inf">${escHtml(lbl)}</span>`;
      }
      return `<span class="cs-tag buff">${escHtml(st.stat || st.type)} ${st.remainingTurns || ""}T</span>`;
    });

    // 인접 탈것 탑승 / 하차 버튼 계산
    let vehicleCtrlHtml = "";
    if (isControllable) {
      const adjVehicles = getAllUnitsSafe(b.board, false).filter(
        (v) => v.uid !== unit.uid && v.controlSide === unit.controlSide && isManualControlSide(b, unit.controlSide) && v.vehicle && manhattan(unit.x, unit.y, v.x, v.y) === 1
      );
      if (adjVehicles.length > 0 && !unit.vehicle) {
        vehicleCtrlHtml += adjVehicles
          .map((v) => `<button class="cs-btn" data-board-veh="${escHtml(v.uid)}">🚗 ${escHtml(v.name)} 탑승</button>`)
          .join(" ");
      }
      if (unit.vehicle && Array.isArray(unit.passengers) && unit.passengers.length > 0) {
        vehicleCtrlHtml += unit.passengers
          .map((pUid) => {
            const p = getUnitByUidSafe(b.board, pUid);
            return `<button class="cs-btn warn" data-disembark="${escHtml(pUid)}">하차: ${escHtml(p?.name || pUid)}</button>`;
          })
          .join(" ");
      }
    }

    const allyApi = getSideTurnApi("ally");
    const moveDone = unit.movedThisTurn || (!unit.isSkillCard && allyApi.moveUsed);
    const atkDone = unit.attackedThisTurn || (!unit.isSkillCard && allyApi.attackUsed);
    const skDone = unit.skillUsedThisTurn || (!unit.isSkillCard && allyApi.skillUsed);
    const actionPipsHtml =
      unit.alive && isManualControlSide(b, unit.controlSide)
        ? unit.isSkillCard
          ? `
          <div class="cs-action-pips">
            <span class="cs-pip ${unit.movedThisTurn ? "done" : "ready"}">${unit.movedThisTurn ? "✓ 독립 이동 완료" : "✨ 독립 이동 (스킬 작동)"}</span>
            <span class="cs-pip ${unit.attackedThisTurn ? "done" : "ready"}">${unit.attackedThisTurn ? "✓ 독립 공격 완료" : `✨ 독립 공격 (스킬 작동·${basicHits}타)`}</span>
            ${(unit.skills || []).length > 0 ? `<span class="cs-pip ${unit.skillUsedThisTurn ? "done" : "ready"}">${unit.skillUsedThisTurn ? "✓ 독립 스킬 완료" : "✨ 독립 스킬"}</span>` : ""}
          </div>`
          : `
          <div class="cs-action-pips">
            <span class="cs-pip ${moveDone ? "done" : "ready"}">${unit.movedThisTurn ? "✓ 이동 완료/불가" : allyApi.moveUsed ? "✓ 턴 이동 소진" : "● 턴 이동 1회"}</span>
            <span class="cs-pip ${atkDone ? "done" : "ready"}">${unit.attackedThisTurn ? "✓ 공격 완료/불가" : allyApi.attackUsed ? "✓ 턴 공격 소진" : `● 턴 공격 1회 (${basicHits}타)`}</span>
            <span class="cs-pip ${skDone ? "done" : "ready"}">${unit.skillUsedThisTurn ? "✓ 스킬 완료/불가" : allyApi.skillUsed ? "✓ 턴 스킬 소진" : "● 턴 스킬 1회"}</span>
          </div>`
        : "";

    const isStatlessSkillCard = Boolean(unit.isSkillCard && unit.hasStats === false);
    const cmdCtrlHtml =
      unit.alive && unit.side === "ally" && !unit.isSkillCard && b.phase === "deploy"
        ? unit.isCommander
          ? `<button class="cs-btn warn" data-clear-cmd="1" style="width:100%;margin-top:8px;">👑 사령관 지정 해제 (현재 사령관)</button>`
          : `<button class="cs-btn" data-set-cmd="${escHtml(unit.uid)}" style="width:100%;margin-top:8px;border-color:#ca8a04;color:#fde047;">👑 이 카드를 사령관으로 지정 (전사 시 즉시 패배)</button>`
        : "";

    unitHtml = `
      <div class="cs-section">
        <div class="cs-unit-head">
          <div class="cs-unit-avatar">
            ${unit.imageUrl ? `<img src="${escHtml(unit.imageUrl)}" alt="">` : escHtml(unit.icon || "🛡️")}
          </div>
          <div style="flex:1;min-width:0;">
            <div style="font-weight:700;font-size:17px;display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
              <span>${unit.isCommander ? "👑 " : ""}${escHtml(unit.name)}</span>
              <span class="cs-badge ${unit.controlSide === "ally" ? "ally" : "enemy"}" style="padding:3px 8px;font-size:12px;">
                ${unit.isCommander ? "사령관 · " : ""}${unit.controlSide === "ally" ? "아군 제어" : "적군 제어"}
              </span>
            </div>
            <div style="font-size:13px;color:#94a3b8;margin-top:3px;">
              분류: ${escHtml(unit.unitClass)} · 이동력: ${unit.moveRange}칸 (${escHtml(unit.moveTrait)})
              ${unit.isSkillCard ? (isStatlessSkillCard ? " · 종속 스킬카드(스탯 없음/무적)" : " · 종속 스킬카드(본체와 별도 행동)") : ""}
            </div>
          </div>
        </div>
        ${cmdCtrlHtml}
        ${actionPipsHtml}
        <div class="cs-stat-grid">
          ${
            isStatlessSkillCard
              ? `<div class="cs-stat-item" style="grid-column:1/-1;border-color:#0891b2;background:#082028;color:#cffafe;"><span>스탯 / 피격 여부</span><strong>스탯 없음 (비피격 · 무적)</strong></div>
                 <div class="cs-stat-item"><span>공격력 (ATK · 선택)</span><strong>${unit.atk}</strong></div>
                 <div class="cs-stat-item"><span>이동력</span><strong>${unit.moveRange}칸</strong></div>`
              : `<div class="cs-stat-item"><span>체력 (HP)</span><strong>${unit.hp}/${unit.maxHp}</strong></div>
                 <div class="cs-stat-item"><span>실드 (방어막)</span><strong>${unit.armor}/${unit.maxArmor}</strong></div>
                 <div class="cs-stat-item"><span>공격력 (ATK)</span><strong>${unit.atk}</strong></div>
                 <div class="cs-stat-item"><span>상시 저항 / 방사능</span><strong>${unit.resistPct}% / ${unit.radiation || 0}</strong></div>`
          }
          ${usesAmmo ? `<div class="cs-stat-item ${(unit.ammo ?? 0) <= 0 ? "is-warn" : ""}"><span>탄창</span><strong>${unit.ammo}/${unit.maxAmmo}</strong></div>` : `<div class="cs-stat-item"><span>탄창</span><strong>무제한</strong></div>`}
          ${usesDur ? `<div class="cs-stat-item ${durEmpty ? "is-warn" : ""}"><span>내구도${durEmpty ? " (일반공격 불가)" : ""}</span><strong>${unit.durability}/${unit.maxDurability}</strong></div>` : `<div class="cs-stat-item"><span>내구도</span><strong>미사용</strong></div>`}
          ${showsEnergy ? `<div class="cs-stat-item" style="grid-column:1/-1;border-color:#0891b2;background:#0c222c;color:#cffafe;"><span>⚡ 에너지 (서포터/건물 주입)</span><strong>${unit.energy || 0}${unit.maxEnergy > 0 ? `/${unit.maxEnergy}` : " (무제한 상한)"}</strong></div>` : ""}
          ${unit.unitClass === "building" && Number(unit.building?.energyInjectPerTurn || 0) > 0 ? `<div class="cs-stat-item" style="grid-column:1/-1;border-color:#0891b2;"><span>⚡ 턴당 자동 주입</span><strong>+${unit.building.energyInjectPerTurn} (반경 ${unit.building.energyInjectRadius === 0 ? "전체" : `${unit.building.energyInjectRadius}칸`})</strong></div>` : ""}
          ${(unit.reviveCount || 0) > 0 || (unit.reviveRule?.enabled && unit.reviveRule?.useMaxRevives) ? `<div class="cs-stat-item" style="grid-column:1/-1;border-color:#7c3aed;background:#1e1330;color:#e9d5ff;"><span>🔄 부활 이력</span><strong>${unit.reviveCount || 0}${unit.reviveRule?.enabled && unit.reviveRule?.useMaxRevives ? `/${unit.reviveRule.maxRevives}` : ""}회</strong></div>` : ""}
          ${(unit.allSkillsBlockedTurns || 0) > 0 ? `<div class="cs-stat-item is-warn" style="grid-column:1/-1;"><span>🔒 전체 스킬 블록</span><strong>${unit.allSkillsBlockedTurns}턴 남음</strong></div>` : ""}
        </div>
        ${!isStatlessSkillCard ? `<div class="cs-bar"><div class="cs-bar-hp" style="width:${hpPct}%"></div></div>` : ""}
        ${!isStatlessSkillCard && unit.maxArmor > 0 ? `<div class="cs-bar"><div class="cs-bar-armor" style="width:${armorPct}%"></div></div>` : ""}
        ${showsEnergy ? `<div class="cs-bar"><div class="cs-bar-energy" style="width:${energyPct}%"></div></div>` : ""}
        ${!isStatlessSkillCard && radPct > 0 ? `<div class="cs-bar"><div class="cs-bar-rad" style="width:${radPct}%"></div></div>` : ""}
        ${unit.chargingState ? `<div style="margin-top:6px;padding:6px 8px;border-radius:6px;border:1px solid #f59e0b;background:#291d06;color:#fde68a;font-size:12.5px;font-weight:700;">⚡ [${escHtml(unit.chargingState.skillName)}] ${unit.chargingState.chargedTurns ?? 0}/${unit.chargingState.maxTurns ?? unit.chargingState.totalTurns ?? 1}턴 차징됨 · ${unit.chargingState.ready ? "발사 가능! ([🔥 발사] 또는 추가 차징)" : `최소 ${unit.chargingState.minTurns ?? 1}턴 필요`}</div>` : ""}
        ${unit.postChargeDebuff && unit.postChargeDebuff.turnsLeft > 0 ? `<div style="margin-top:6px;padding:5px 8px;border-radius:6px;border:1px solid #ef4444;background:#2c1012;color:#fca5a5;font-size:12px;font-weight:700;">⚠️ [${escHtml(unit.postChargeDebuff.skillName)}] 차징 후유증 너프 (${escHtml(unit.postChargeDebuff.req)} · 남은 ${unit.postChargeDebuff.turnsLeft}턴)</div>` : ""}
        ${
          unit.alive && Array.isArray(unit.damageLogPrevTurn) && unit.damageLogPrevTurn.length > 0
            ? (() => {
                const byDel = {};
                let sum = 0;
                for (const e of unit.damageLogPrevTurn) {
                  const v = Number(e?.amount ?? (Number(e?.hpDamage || 0) + Number(e?.armorDamage || 0)));
                  if (v <= 0) continue;
                  sum += v;
                  const lbl = e.isDot ? "도트" : e.delivery === "melee" ? "근접" : e.delivery === "projectile" ? "발사체" : e.delivery === "aoe_projectile" ? "범위발사체" : e.delivery === "aoe" ? "범위" : e.delivery || "기타";
                  byDel[lbl] = (byDel[lbl] || 0) + v;
                }
                if (sum <= 0) return "";
                const brk = Object.entries(byDel).map(([k, v]) => `${k} ${v}`).join(" · ");
                return `<div style="margin-top:6px;padding:5px 8px;border-radius:6px;border:1px solid #a855f7;background:#1e1330;color:#e9d5ff;font-size:12px;font-weight:700;">🪞 전턴 피격 합계: ${sum} (${escHtml(brk)})</div>`;
              })()
            : ""
        }
        ${statusTags.length ? `<div class="cs-tags">${statusTags.join("")}</div>` : ""}
        ${vehicleCtrlHtml ? `<div style="margin-top:8px;display:flex;flex-wrap:wrap;gap:6px;">${vehicleCtrlHtml}</div>` : ""}
      </div>
    `;
  }

  // 기본 공격 + 무제한 스킬 목록 (내 유닛 & 상대 유닛 모두 설명/남은 쿨타임 표시)
  let actionsHtml = "";
  let passengerActionsHtml = "";
  if (unit && unit.alive) {
    const isEnemyView = !isManualControlSide(b, unit.controlSide);
    const schema = getSchema();
    const allActions = getUnitAllActions(unit);
    const items = allActions
      .map((act, idx) => {
        const avail = isControllable
          ? checkActionAvailability(unit, act)
          : { ok: false, reason: isEnemyView ? "상대 유닛 정보 (읽기 전용)" : "대기 중" };
        const isSel = b.targeting?.actionDef?.id === act.id && b.targeting?.casterUid === unit.uid;
        const hotkey = !isEnemyView && idx < 9 ? `[${idx + 1}] ` : "";
        const usesActAmmo = Boolean(act.useAmmo !== false && (act.ammoCost || 0) > 0);
        const usesActDur = Boolean(act.useDurability === true || (act.durabilityCost || 0) > 0);
        const lim = getEffectiveSkillCosts(unit, act);
        const usesActEnergy = lim.energyCost > 0;
        const slotTag = unit.isSkillCard ? "스킬카드 작동" : act.isBasic ? "공격 1회" : "스킬 1회";
        const geom = schema?.resolveActionGeometry ? schema.resolveActionGeometry(act) : {
          range: Number(act.range ?? 1),
          minRange: Number(act.minRange ?? 0),
          directionMode: act.directionMode || "any",
          projectileSpeed: Number(act.projectileSpeed ?? 0),
          aoeRadius: Number(act.aoeRadius ?? 0),
          delivery: act.delivery || "melee",
        };
        const dirTag = geom.directionMode === "8dir" ? "8방향" : geom.directionMode === "4dir" ? "4방향" : "전방위";
        const cdMax = Number(act.cooldown || 0);
        const cdLeft = Number(act.cooldownLeft || 0);
        const cdBadge =
          cdMax > 0 || cdLeft > 0
            ? cdLeft > 0
              ? `<span style="color:#fca5a5;font-weight:700;">⏳ 쿨 ${cdLeft}턴 남음${cdMax > 0 ? ` (기본 ${cdMax}턴)` : ""}</span>`
              : `<span style="color:#86efac;font-weight:700;">✅ 사용 가능 (쿨 ${cdMax}턴)</span>`
            : "";
        const limBadge =
          !act.isBasic && lim.mode === "repeat"
            ? `<span style="color:#fde68a;font-weight:700;">🔁 반복형 (${lim.uses}/${act.repeatMaxUses > 0 ? act.repeatMaxUses : "∞"}${act.repeatCooldownStep > 0 ? ` · 쿨+${act.repeatCooldownStep}T` : ""})</span>`
            : !act.isBasic && lim.mode === "block"
            ? `<span style="color:#f9a8d4;font-weight:700;">🔒 블록형 (${lim.uses}/${Math.max(1, act.blockMaxUses || 1)}회${act.blockCooldownTurns > 0 ? ` · ${act.blockCooldownTurns}T 봉인` : ""}${act.blockLockAllSkills ? "·전체" : ""})</span>`
            : "";
        const chargeBadge =
          !act.isBasic && act.useCharge
            ? (() => {
                const cfg = getChargeConfig(act);
                const reqShort = cfg.requirement === "self_stun" ? "자가스턴1T" : cfg.requirement === "consume_all" ? "전API소모" : cfg.requirement === "consume_attack" ? "공격소모" : cfg.requirement === "consume_move" ? "이동소모" : cfg.requirement === "free" ? "무조건" : "스킬소모";
                return `<span style="color:#fcd34d;font-weight:700;">⚡ 차징 ${cfg.minTurns}~${cfg.maxTurns}T (${reqShort}${cfg.afterDebuffTurns > 0 ? ` · 발사후+${cfg.afterDebuffTurns}T` : ""})${act.chargeBoostSpeedPerTurn ? ` · 속도+${act.chargeBoostSpeedPerTurn}/T` : ""}${act.chargeBoostDamagePctPerTurn ? ` · 위력+${act.chargeBoostDamagePctPerTurn}%/T` : ""}${act.chargeBoostRangePerTurn ? ` · 사거리+${act.chargeBoostRangePerTurn}/T` : ""}</span>`;
              })()
            : "";
        const descText = String(act.desc || act.description || "").trim();

        if (!act.isBasic && act.useCharge) {
          const cfg = getChargeConfig(act);
          const curChg = unit.chargingState?.skillId === act.id ? Number(unit.chargingState.chargedTurns || 0) : 0;
          const chgAvail = isControllable
            ? canChargeMore(unit, act)
            : { ok: false, reason: isEnemyView ? "읽기 전용" : "대기 중" };
          const fireAvail = isControllable
            ? checkActionAvailability(unit, act)
            : { ok: false, reason: isEnemyView ? "읽기 전용" : "대기 중" };
          const boostSummary = [
            act.chargeBoostDamagePctPerTurn > 0 && curChg > 0 ? `위력+${curChg * act.chargeBoostDamagePctPerTurn}%` : "",
            act.chargeBoostSpeedPerTurn > 0 && curChg > 0 ? `속도+${curChg * act.chargeBoostSpeedPerTurn}` : "",
            act.chargeBoostRangePerTurn > 0 && curChg > 0 ? `사거리+${curChg * act.chargeBoostRangePerTurn}` : "",
          ].filter(Boolean).join("·");
          const chgBtnLabel =
            curChg >= cfg.maxTurns
              ? `⚡ 최대 차징 (${curChg}/${cfg.maxTurns})`
              : curChg > 0
              ? `⚡ 더 차징 (${curChg}/${cfg.maxTurns}→${curChg + 1})`
              : `⚡ 차징 (${curChg}/${cfg.maxTurns})`;
          const fireBtnLabel =
            curChg >= cfg.minTurns
              ? `🔥 발사 (${curChg}/${cfg.maxTurns}${boostSummary ? ` · ${boostSummary}` : ""})`
              : `🔥 발사 (최소 ${cfg.minTurns}턴 필요)`;
          return `
            <div class="cs-skill-btn ${isSel ? "selected" : ""}" style="cursor:default;${isEnemyView ? "opacity:0.92;" : ""}">
              <div class="cs-skill-top">
                <span>${hotkey}✨ ${escHtml(act.name)}</span>
                <span>차징 스킬 (${curChg}/${cfg.maxTurns}T)</span>
              </div>
              ${descText ? `<div style="font-size:13px;color:#cbd5e1;line-height:1.4;margin:3px 0;text-align:left;">${escHtml(descText)}</div>` : ""}
              <div class="cs-skill-meta">
                <span>사거리 ${geom.minRange > 0 ? `${geom.minRange}~` : ""}${geom.range + curChg * Number(act.chargeBoostRangePerTurn || 0)}</span>
                <span>방향: ${dirTag}</span>
                <span>전달: ${escHtml(geom.delivery || "melee")}</span>
                ${geom.aoeRadius > 0 ? `<span style="color:#fbbf24;">범위 ${geom.aoeRadius}칸</span>` : ""}
                ${geom.projectileSpeed > 0 ? `<span style="color:#38bdf8;font-weight:700;">🚀 속도 ${geom.projectileSpeed + curChg * Number(act.chargeBoostSpeedPerTurn || 0)}/반턴</span>` : ""}
                ${cdBadge}
                ${chargeBadge}
                ${limBadge}
                ${usesActEnergy ? `<span style="color:#67e8f9;font-weight:700;">⚡ 에너지 -${lim.energyCost}</span>` : ""}
              </div>
              ${
                !isEnemyView
                  ? `<div style="display:flex;gap:8px;margin-top:8px;">
                      <button type="button" class="cs-btn warn" data-charge-idx="${idx}" style="flex:1;padding:8px 10px;font-weight:800;" ${chgAvail.ok ? "" : "disabled"} title="${escHtml(chgAvail.reason || "")}">${escHtml(chgBtnLabel)}</button>
                      <button type="button" class="cs-btn ${fireAvail.ok ? "success" : ""}" data-fire-idx="${idx}" style="flex:1;padding:8px 10px;font-weight:800;${fireAvail.ok ? "background:#ea580c;border-color:#fb923c;color:#fff;" : ""}" ${fireAvail.ok ? "" : "disabled"} title="${escHtml(fireAvail.reason || "")}">${escHtml(fireBtnLabel)}</button>
                    </div>`
                  : ""
              }
              ${!chgAvail.ok && !fireAvail.ok && isControllable ? `<div class="cs-skill-reason">${escHtml(chgAvail.reason || fireAvail.reason)}</div>` : ""}
            </div>
          `;
        }

        return `
          <button class="cs-skill-btn ${isSel ? "selected" : ""}" data-act-idx="${idx}" ${avail.ok ? "" : "disabled"} style="${isEnemyView ? "opacity:0.92;cursor:default;" : ""}">
            <div class="cs-skill-top">
              <span>${hotkey}${act.isBasic ? "⚔️" : "✨"} ${escHtml(act.name)}</span>
              <span>${slotTag}</span>
            </div>
            ${descText ? `<div style="font-size:13px;color:#cbd5e1;line-height:1.4;margin:3px 0;text-align:left;">${escHtml(descText)}</div>` : ""}
            <div class="cs-skill-meta">
              <span>사거리 ${geom.minRange > 0 ? `${geom.minRange}~` : ""}${geom.range}</span>
              <span>방향: ${dirTag}</span>
              <span>전달: ${escHtml(geom.delivery || "melee")}</span>
              ${geom.aoeRadius > 0 ? `<span style="color:#fbbf24;">범위 ${geom.aoeRadius}칸</span>` : ""}
              ${geom.projectileSpeed > 0 ? `<span style="color:#38bdf8;font-weight:700;">🚀 속도 ${geom.projectileSpeed}/반턴</span>` : ""}
              ${(act.hits ?? 1) > 1 ? `<span>${act.hits}타</span>` : ""}
              ${cdBadge}
              ${chargeBadge}
              ${limBadge}
              ${act.splitHits ? `<span style="color:#a5f3fc;font-weight:700;">🎯 타수 분할</span>` : ""}
              ${act.doubleAttack ? `<span style="color:#fde047;font-weight:700;">⚡ 두번공격</span>` : ""}
              ${usesActAmmo ? `<span>탄창 -${act.ammoCost}</span>` : ""}
              ${usesActDur ? `<span>내구도 -${act.durabilityCost || 1}</span>` : ""}
              ${usesActEnergy ? `<span style="color:#67e8f9;font-weight:700;">⚡ 에너지 -${lim.energyCost}</span>` : ""}
              ${lim.hpCost > 0 ? `<span style="color:#fca5a5;">HP -${lim.hpCost}</span>` : ""}
            </div>
            ${!avail.ok && isControllable ? `<div class="cs-skill-reason">${escHtml(avail.reason)}</div>` : ""}
          </button>
        `;
      })
      .join("");

    // 탈것 탑승자 스킬 노출 (피해는 탈것 100% + 탑승자 50%, 일반공격은 탈것 전용, 주인은 스킬만 사용 가능)
    if (
      (unit.unitClass === "vehicle" || unit.vehicle?.isVehicle) &&
      Array.isArray(unit.passengers) &&
      unit.passengers.length > 0
    ) {
      const pBlocks = unit.passengers
        .map((pUid) => {
          const pax = getUnitByUidSafe(b.board, pUid);
          if (!pax || !pax.alive) return "";
          const pSkills = (pax.skills || []).filter(Boolean);
          const pBtns = pSkills.length
            ? pSkills
                .map((sk, sIdx) => {
                  const pAvail = isControllable
                    ? checkActionAvailability(pax, sk)
                    : { ok: false, reason: "읽기 전용" };
                  return `<button class="cs-skill-btn" data-pax-uid="${escHtml(pax.uid)}" data-pax-skill-idx="${sIdx}" ${pAvail.ok ? "" : "disabled"}>
                    <div class="cs-skill-top"><span>✨ ${escHtml(sk.name)}</span><span>탑승자 스킬</span></div>
                    ${sk.desc ? `<div style="font-size:12.5px;color:#cbd5e1;text-align:left;">${escHtml(sk.desc)}</div>` : ""}
                    ${!pAvail.ok && isControllable ? `<div class="cs-skill-reason">${escHtml(pAvail.reason)}</div>` : ""}
                  </button>`;
                })
                .join("")
            : `<div style="font-size:12.5px;color:#94a3b8;">보유 스킬 없음 (일반 공격은 탈것만 가능)</div>`;
          return `
            <div style="margin-top:8px;padding-top:8px;border-top:1px dashed #334155;">
              <div style="font-size:13px;font-weight:700;color:#bae6fd;margin-bottom:4px;">🧑 탑승자: ${escHtml(pax.name)} (HP ${pax.hp}/${pax.maxHp} · 피격 50% 전이)</div>
              <div class="cs-skill-list">${pBtns}</div>
            </div>`;
        })
        .join("");
      passengerActionsHtml = pBlocks;
    }

    const passiveHtml =
      unit.passives?.length > 0
        ? `<div style="margin-top:8px;font-size:13px;color:#94a3b8;">패시브: ${unit.passives.map((p) => escHtml(p.name || p.id)).join(", ")}</div>`
        : "";

    actionsHtml = `
      <div class="cs-section">
        <div class="cs-section-title">
          <span>${isEnemyView ? `상대 스킬 & 쿨타임 확인 (${allActions.length})` : `기본 공격 & 스킬 (${allActions.length})`}</span>
          ${b.targeting ? `<button class="cs-btn" id="cs-side-cancel" style="padding:4px 10px;font-size:12.5px;">취소</button>` : ""}
        </div>
        <div class="cs-skill-list">${items}</div>
        ${passengerActionsHtml}
        ${passiveHtml}
      </div>
    `;
  }

  // 결과 요약 카드 (전투 종료 시)
  let outcomeHtml = "";
  if (b.phase === "ended" && b.outcome) {
    const o = b.outcome;
    const stats = b.combatStats || { totalDamage: 0, totalHits: 0, kills: 0 };
    outcomeHtml = `
      <div class="cs-section" style="border-color:${o.victory ? "#16a34a" : "#dc2626"};">
        <div class="cs-section-title"><span>${o.victory ? "🏆 전투 승리 정산" : "💀 전투 패배 정산"}</span></div>
        <div style="font-size:14px;line-height:1.65;">
          <div>사유: ${escHtml(o.reason)} (${o.rounds}라운드)</div>
          <div>누적 피해: ${stats.totalDamage} · 유효 타격: ${stats.totalHits}회 · 격파: ${stats.kills}기</div>
          <div>병력 손실: ${o.manpowerLost}${o.shipHpLost ? ` · 선박 피해: ${o.shipHpLost}` : ""}</div>
          ${o.victory ? `<div>전리품: 교역 황금 +${o.lootGold}, 유지보수 식량 +${o.lootFood}</div>` : ""}
          <div>모드: ${o.applyRealOutcome ? "실전 반영됨" : "모의전/샌드박스 (미반영)"}</div>
        </div>
        <div style="display:flex;gap:8px;margin-top:10px;">
          ${state.lastStartPayload ? `<button class="cs-btn success" id="cs-outcome-retry" style="flex:1;">다시 전투</button>` : ""}
          <button class="cs-btn primary" id="cs-outcome-return" style="flex:1;">복귀</button>
        </div>
      </div>
    `;
  }

  // 전투 로그
  const logHtml = `
    <div class="cs-section">
      <div class="cs-section-title"><span>전투 로그</span><span>${b.logs.length}건</span></div>
      <div class="cs-log-box">
        ${b.logs
          .slice(0, 40)
          .map((l) => `<div class="cs-log-entry ${escHtml(l.kind)}">[R${l.round}] ${escHtml(l.text)}</div>`)
          .join("")}
      </div>
    </div>
  `;

  el.innerHTML = outcomeHtml + unitHtml + actionsHtml + logHtml;

  // 이벤트 바인딩
  el.querySelector("#cs-side-cancel")?.addEventListener("click", cancelTargeting);
  el.querySelector("#cs-outcome-retry")?.addEventListener("click", () => {
    if (state.lastStartPayload) startCombat({ ...state.lastStartPayload });
  });
  el.querySelector("#cs-outcome-return")?.addEventListener("click", closeCombatAndReturn);
  el.querySelector("[data-set-cmd]")?.addEventListener("click", (e) => {
    const uid = e.currentTarget.getAttribute("data-set-cmd");
    if (uid) setUnitCommander("ally", uid);
  });
  el.querySelector("[data-clear-cmd]")?.addEventListener("click", () => {
    setUnitCommander("ally", null);
  });

  if (unit && isControllable) {
    const allActions = getUnitAllActions(unit);
    el.querySelectorAll("[data-act-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-act-idx"));
        if (allActions[idx]) enterTargetingMode(unit, allActions[idx]);
      });
    });
    el.querySelectorAll("[data-charge-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-charge-idx"));
        if (allActions[idx]) performChargeStep(unit, allActions[idx]);
      });
    });
    el.querySelectorAll("[data-fire-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-fire-idx"));
        if (allActions[idx]) enterTargetingMode(unit, allActions[idx], { fromChargeFireBtn: true });
      });
    });
    el.querySelectorAll("[data-pax-uid]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const pUid = btn.getAttribute("data-pax-uid");
        const sIdx = Number(btn.getAttribute("data-pax-skill-idx"));
        const pax = pUid ? getUnitByUidSafe(b.board, pUid) : null;
        if (pax && pax.skills?.[sIdx]) enterTargetingMode(pax, pax.skills[sIdx]);
      });
    });
    el.querySelectorAll("[data-board-veh]").forEach((btn) => {
      btn.addEventListener("click", () => handleBoardVehicle(unit.uid, btn.getAttribute("data-board-veh")));
    });
    el.querySelectorAll("[data-disembark]").forEach((btn) => {
      btn.addEventListener("click", () => handleDisembarkVehicle(unit.uid, btn.getAttribute("data-disembark")));
    });
  }
}

function renderModals() {
  const b = state.battle;
  const slot = state.rootEl?.querySelector("#cs-modal-slot");
  if (!slot || !b) return;

  const schema = getSchema();

  // 부활 선택 모달 우선
  if (b.reviveModal) {
    const { casterUid, effect } = b.reviveModal;
    const caster = getUnitByUidSafe(b.board, casterUid);
    const deadAllies = (b.board.graveyard || []).filter((u) => u && u.side === "ally" && !u.isSkillCard);
    slot.innerHTML = `
      <div class="cs-modal-backdrop">
        <div class="cs-modal">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong>✨ 부활 대상 선택 (무덤)</strong>
            <button class="cs-btn" id="cs-revive-close">닫기</button>
          </div>
          <div style="font-size:14px;color:#94a3b8;">부활시킬 아군 유닛을 클릭하세요. (고방사능 오염 유닛은 부활 불가)</div>
          ${deadAllies
            .map((u) => {
              const revR = schema?.canUnitRevive ? schema.canUnitRevive(u, effect) : { allowed: (u.radiation || 0) < 80, reason: "방사능 초과" };
              const ok = typeof revR === "object" && revR !== null ? Boolean(revR.allowed) : Boolean(revR);
              const reasonTxt = !ok && revR?.reason ? ` · ${escHtml(revR.reason)}` : "";
              const revCap =
                u.reviveRule?.enabled && u.reviveRule?.useMaxRevives ? `/${u.reviveRule.maxRevives}` : "";
              return `
                <div class="cs-grave-item">
                  <div>
                    <strong>${escHtml(u.name)}</strong>
                    <div style="font-size:13px;color:#94a3b8;">최대 HP ${u.maxHp} · 방사능 ${u.radiation || 0} · 부활 ${u.reviveCount || 0}${revCap}회${reasonTxt}</div>
                  </div>
                  <button class="cs-btn ${ok ? "success" : ""}" data-revive-uid="${escHtml(u.uid)}" ${ok ? "" : "disabled"}>
                    ${ok ? "부활 선택" : "부활 불가"}
                  </button>
                </div>
              `;
            })
            .join("")}
        </div>
      </div>
    `;
    slot.querySelector("#cs-revive-close")?.addEventListener("click", () => {
      b.reviveModal = null;
      renderModals();
    });
    slot.querySelectorAll("[data-revive-uid]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (caster) performUnitRevive(caster, btn.getAttribute("data-revive-uid"), effect);
      });
    });
    return;
  }

  // 무덤 열람 모달
  if (b.graveyardOpen) {
    const dead = b.board.graveyard || [];
    slot.innerHTML = `
      <div class="cs-modal-backdrop">
        <div class="cs-modal">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong>⚰️ 전장 무덤 (${dead.length})</strong>
            <button class="cs-btn" id="cs-grave-close">닫기</button>
          </div>
          ${
            dead.length === 0
              ? `<div style="font-size:14px;color:#94a3b8;">전사한 유닛이 없습니다.</div>`
              : dead
                  .map(
                    (u) => `
                  <div class="cs-grave-item">
                    <span>${u.side === "ally" ? "🛡️" : "⚔️"} <strong>${escHtml(u.name)}</strong> (${escHtml(u.unitClass)})</span>
                    <span style="font-size:13px;color:#94a3b8;">방사능 ${u.radiation || 0}</span>
                  </div>`
                  )
                  .join("")
          }
        </div>
      </div>
    `;
    slot.querySelector("#cs-grave-close")?.addEventListener("click", () => {
      b.graveyardOpen = false;
      renderModals();
    });
    return;
  }

  slot.innerHTML = "";
}

function closeCombatAndReturn() {
  getMapAPI()?.unmountBoard?.();
  state.battle = null;
  state.boardHostEl = null;
  getCore()?.switchTab?.("world");
  renderLauncherUI();
}

// ----------------------------------------------------------------------------
// 18. 전술전투 대기 화면 (내 군대 AI 모의전 + 초자유도 프리셋 샌드박스)
// ----------------------------------------------------------------------------
function getAvailableSandboxCards() {
  const byKey = new Map();
  const canonOf = (c, fallback) => {
    const tid = String(c?.templateId || c?.id || "").trim();
    const nm = String(c?.name || "").trim();
    return tid || nm || fallback;
  };
  const registerCard = (c, source, idx) => {
    if (!c || typeof c !== "object") return;
    const merged = mergeWithLatestTemplate(c);
    const key = canonOf(merged, `${source}_${idx}`);
    // 이미 더 높은 우선순위(DEV제작 > 보유 > 프리셋)가 등록되어 있으면 스킵
    if (byKey.has(key)) return;
    byKey.set(key, { ...merged, id: key, templateId: merged.templateId || key, _key: key, _source: source });
  };

  // 1) 최신 DB 템플릿 (DEV제작) 우선
  const devCardsObj = getDevAPI()?.getCustomCatalogs?.()?.cards;
  if (devCardsObj && typeof devCardsObj === "object") {
    const devCards = Array.isArray(devCardsObj) ? devCardsObj : Object.values(devCardsObj);
    devCards.forEach((c, idx) => registerCard(c, "DEV제작", idx));
  }
  // 2) 보유 카드 (templateId/id 기준으로 중복 제거 + 최신 DB 병합)
  const player = getCore()?.getPlayer?.();
  const rawOwned = player?.cards || player?.customCards || [];
  if (Array.isArray(rawOwned)) {
    rawOwned.forEach((c, idx) => registerCard(c, "보유", idx));
  }
  // 3) 기본 프리셋
  getPresetsList().forEach((c, idx) => registerCard(c, "프리셋", idx));

  return Array.from(byKey.values());
}

function renderLauncherUI() {
  if (!state.rootEl) return;
  const player = getCore()?.getPlayer?.() || {};
  const armies = Array.isArray(player.armies) ? player.armies : Object.values(player.armies || {});
  const ships = Array.isArray(player.ships) ? player.ships : Object.values(player.ships || {});
  const sandboxPool = getAvailableSandboxCards();

  if (!state.sandboxConfig.initialized && sandboxPool.length > 0) {
    state.sandboxConfig.selectedIds = sandboxPool.slice(0, 4).map((c) => c._key);
    state.sandboxConfig.enemySelectedIds = sandboxPool.slice(0, 4).map((c) => c._key);
    state.sandboxConfig.initialized = true;
  }
  if (!Array.isArray(state.sandboxConfig.enemySelectedIds)) {
    state.sandboxConfig.enemySelectedIds = [];
  }
  if (!state.mockConfig.initialized && sandboxPool.length > 0) {
    state.mockConfig.allySelectedIds = sandboxPool.slice(0, 4).map((c) => c._key);
    state.mockConfig.enemySelectedIds = sandboxPool.slice(0, 4).map((c) => c._key);
    state.mockConfig.initialized = true;
  }
  if (!Array.isArray(state.mockConfig.allySelectedIds)) state.mockConfig.allySelectedIds = [];
  if (!Array.isArray(state.mockConfig.enemySelectedIds)) state.mockConfig.enemySelectedIds = [];
  if (!state.mockConfig.armyId && armies[0]?.id) {
    state.mockConfig.armyId = armies[0].id;
  }
  if (!state.mockConfig.shipId && ships[0]?.id) {
    state.mockConfig.shipId = ships[0].id;
  }

  const isDev = getCore()?.state?.isDev === true;
  if (!isDev) {
    state.rootEl.innerHTML = `
      <div class="cs-root">
        <div class="cs-topbar">
          <div class="cs-top-group">
            <span class="cs-badge">⚔️ 전술 전투 지휘소 (멀티플레이)</span>
            <span style="font-size:14px;color:#94a3b8;">유저당 턴당 이동 1 · 공격 1 · 스킬 1 (종속 스킬카드는 이동/공격 별도 작동)</span>
          </div>
          <div class="cs-top-group">
            <button class="cs-btn" id="cs-launcher-sfx">${state.sfxEnabled ? "🔊 효과음 ON" : "🔇 효과음 OFF"}</button>
          </div>
        </div>
        <div class="cs-card" style="max-width:680px;margin:28px auto;text-align:center;">
          <h3>🌐 멀티플레이 교전 전용</h3>
          <div style="font-size:15px;color:#cbd5e1;line-height:1.6;">
            기본 AI 국가 모의전과 샌드박스 테스트 배틀은 <strong>DEV 계정 전용</strong>입니다.<br>
            일반 플레이어는 <strong>월드맵</strong>에서 다른 플레이어 국가와 직접 교전할 수 있습니다.
          </div>
        </div>
      </div>
    `;
    state.rootEl.querySelector("#cs-launcher-sfx")?.addEventListener("click", () => {
      state.sfxEnabled = !state.sfxEnabled;
      if (state.sfxEnabled) playSfx("ui");
      renderLauncherUI();
    });
    return;
  }

  state.rootEl.innerHTML = `
    <div class="cs-root">
      <div class="cs-topbar">
        <div class="cs-top-group">
          <span class="cs-badge">⚔️ 전술 전투 지휘소 (DEV 테스트 배틀)</span>
          <span style="font-size:14px;color:#94a3b8;">유저당 턴당 이동 1 · 공격 1 · 스킬 1 (종속 스킬카드는 이동/공격 별도 작동) / 빨간 테두리 적 클릭 즉시 공격!</span>
        </div>
        <div class="cs-top-group">
          <button class="cs-btn" id="cs-launcher-sfx">${state.sfxEnabled ? "🔊 효과음 ON" : "🔇 효과음 OFF"}</button>
        </div>
      </div>

      <div class="cs-launcher">
        <!-- 모드 1: 내 군대 모의전 / 본인 대국 -->
        <div class="cs-card">
          <h3>1. 내 군대 모의전 / 본인 대국 (DEV 전용)</h3>
          <div style="font-size:14px;color:#94a3b8;">
            보유하지 않은 카드(DEV제작·프리셋 포함)까지 아군·적군 양쪽 모두 자유롭게 골라 AI전 또는 본인 대국으로 테스트합니다.
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
            <div class="cs-field">
              <label>전투 유형</label>
              <select class="cs-select" id="cs-mock-type">
                <option value="land" ${state.mockConfig.combatType === "land" ? "selected" : ""}>육지전 (평야)</option>
                <option value="river" ${state.mockConfig.combatType === "river" ? "selected" : ""}>강변전 (도하)</option>
                <option value="naval" ${state.mockConfig.combatType === "naval" ? "selected" : ""}>해상전 (함대)</option>
              </select>
            </div>
            <div class="cs-field">
              <label>전장 크기</label>
              <select class="cs-select" id="cs-mock-size">
                <option value="compact" ${state.mockConfig.boardPreset !== "large" ? "selected" : ""}>표준 20×14 (추천)</option>
                <option value="large" ${state.mockConfig.boardPreset === "large" ? "selected" : ""}>대형 28×18 (원거리)</option>
              </select>
            </div>
          </div>
          <div class="cs-field">
            <label>출전 군대 선택 (실전 결과 반영 시 필수)</label>
            <select class="cs-select" id="cs-mock-army">
              ${
                armies.length > 0
                  ? armies
                      .map(
                        (a) =>
                          `<option value="${escHtml(a.id)}" ${state.mockConfig.armyId === a.id ? "selected" : ""}>${escHtml(
                            a.name || a.id
                          )} (병력 ${a.manpower ?? 0} · ${a.isTrained ? "훈련완료" : "미훈련"})</option>`
                      )
                      .join("")
                  : `<option value="">보유 군대 없음 (아래 자유 카드 선택으로 즉시 편성)</option>`
              }
            </select>
          </div>
          ${
            state.mockConfig.combatType === "naval"
              ? `
            <div class="cs-field">
              <label>출전 선박 선택</label>
              <select class="cs-select" id="cs-mock-ship">
                ${
                  ships.length > 0
                    ? ships
                        .map(
                          (s) =>
                            `<option value="${escHtml(s.id)}" ${state.mockConfig.shipId === s.id ? "selected" : ""}>${escHtml(
                              s.name || s.id
                            )} (HP ${s.hp ?? 0})</option>`
                        )
                        .join("")
                    : `<option value="">보유 선박 없음 (기본 전함 투입)</option>`
                }
              </select>
            </div>`
              : ""
          }
          <label style="display:flex;align-items:center;gap:8px;font-size:14px;cursor:pointer;">
            <input type="checkbox" id="cs-mock-fog" style="width:17px;height:17px;" ${state.mockConfig.fogEnabled ? "checked" : ""}>
            시야 안개 사용 (끄면 1턴부터 양측 전체 시야)
          </label>
          <label style="display:flex;align-items:center;gap:8px;font-size:14px;cursor:pointer;color:#fde68a;">
            <input type="checkbox" id="cs-mock-manual-enemy" style="width:17px;height:17px;" ${state.mockConfig.manualEnemyControl !== false ? "checked" : ""}>
            <strong>🎮 상대(적군) 직접 조종 (본인 대국 모드 — 끄면 AI 조종)</strong>
          </label>
          <label style="display:flex;align-items:center;gap:8px;font-size:14px;cursor:pointer;">
            <input type="checkbox" id="cs-mock-real" style="width:17px;height:17px;" ${state.mockConfig.applyRealOutcome ? "checked" : ""}>
            실전 결과 반영 (체크 시 실제 보유 군대·귀속 카드만 출전)
          </label>
          ${
            !state.mockConfig.applyRealOutcome
              ? `
          <div class="cs-field" style="padding-top:8px;border-top:1px dashed #334155;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
              <label>🔵 아군 카드 자유 선택 (미보유 포함 · ${state.mockConfig.allySelectedIds.length}장)</label>
              <div style="display:flex;gap:4px;">
                <button type="button" class="cs-btn" style="padding:2px 7px;font-size:11px;" id="cs-mock-ally-all">전체</button>
                <button type="button" class="cs-btn" style="padding:2px 7px;font-size:11px;" id="cs-mock-ally-clear">해제</button>
              </div>
            </div>
            <div class="cs-preset-grid" id="cs-mock-ally-grid">
              ${sandboxPool
                .map((c) => {
                  const checked = state.mockConfig.allySelectedIds.includes(c._key);
                  return `
                    <label class="cs-preset-item ${checked ? "checked" : ""}">
                      <input type="checkbox" style="width:17px;height:17px;" data-mock-ally-id="${escHtml(c._key)}" ${checked ? "checked" : ""}>
                      <div>
                        <div style="font-weight:700;">${escHtml(c.name || c._key)}</div>
                        <div style="color:#93c5fd;font-size:12px;">${escHtml(c.unitClass || "fighter")} · ${escHtml(c._source)}</div>
                      </div>
                    </label>
                  `;
                })
                .join("")}
            </div>
          </div>
          <div class="cs-field">
            <label>👑 아군 사령관 지정 (전사 시 즉시 종료)</label>
            <select class="cs-select" id="cs-mock-cmd">
              <option value="">지정 안함 (전멸 시 종료)</option>
              ${sandboxPool
                .filter((c) => state.mockConfig.allySelectedIds.includes(c._key))
                .map((c) => {
                  const cid = c.id || c.templateId || c._key;
                  return `<option value="${escHtml(cid)}" ${state.mockConfig.commanderCardId === cid ? "selected" : ""}>${escHtml(c.name || cid)}</option>`;
                })
                .join("")}
            </select>
          </div>
          <div class="cs-field" style="padding-top:8px;border-top:1px dashed #334155;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
              <label>🔴 적군 카드 자유 선택 (미보유 포함 · ${state.mockConfig.enemySelectedIds.length}장)</label>
              <div style="display:flex;gap:4px;">
                <button type="button" class="cs-btn" style="padding:2px 7px;font-size:11px;" id="cs-mock-enemy-all">전체</button>
                <button type="button" class="cs-btn" style="padding:2px 7px;font-size:11px;" id="cs-mock-enemy-clear">해제</button>
              </div>
            </div>
            <div class="cs-preset-grid" id="cs-mock-enemy-grid">
              ${sandboxPool
                .map((c) => {
                  const checked = state.mockConfig.enemySelectedIds.includes(c._key);
                  return `
                    <label class="cs-preset-item ${checked ? "checked" : ""}">
                      <input type="checkbox" style="width:17px;height:17px;" data-mock-enemy-id="${escHtml(c._key)}" ${checked ? "checked" : ""}>
                      <div>
                        <div style="font-weight:700;">${escHtml(c.name || c._key)}</div>
                        <div style="color:#fca5a5;font-size:12px;">${escHtml(c.unitClass || "fighter")} · ${escHtml(c._source)}</div>
                      </div>
                    </label>
                  `;
                })
                .join("")}
            </div>
          </div>
          <div class="cs-field">
            <label>👑 적군 사령관 지정 (전사 시 즉시 종료)</label>
            <select class="cs-select" id="cs-mock-enemy-cmd">
              <option value="">지정 안함 (전멸 시 종료)</option>
              ${sandboxPool
                .filter((c) => state.mockConfig.enemySelectedIds.includes(c._key))
                .map((c) => {
                  const cid = c.id || c.templateId || c._key;
                  return `<option value="${escHtml(cid)}" ${state.mockConfig.enemyCommanderCardId === cid ? "selected" : ""}>${escHtml(c.name || cid)}</option>`;
                })
                .join("")}
            </select>
          </div>`
              : (() => {
                  const armyCards =
                    state.mockConfig.armyId && getNavalAPI()?.getAssignedCards
                      ? getNavalAPI().getAssignedCards(state.mockConfig.armyId) || []
                      : [];
                  if (!armyCards.length) return "";
                  return `
                  <div class="cs-field">
                    <label>👑 사령관 지정 (전사 시 즉시 패배)</label>
                    <select class="cs-select" id="cs-mock-cmd">
                      <option value="">지정 안함 (전멸 시 종료)</option>
                      ${armyCards
                        .map((c) => {
                          const cid = c.id || c.templateId || "";
                          return `<option value="${escHtml(cid)}" ${state.mockConfig.commanderCardId === cid ? "selected" : ""}>${escHtml(c.name || cid)}</option>`;
                        })
                        .join("")}
                    </select>
                  </div>`;
                })()
          }
          <button class="cs-btn primary" id="cs-btn-launch-mock">내 군대 모의전 시작</button>
        </div>

        <!-- 모드 2: 초자유도 프리셋 샌드박스 -->
        <div class="cs-card">
          <h3>2. 초자유도 프리셋 샌드박스 (즉시 체험)</h3>
          <div style="font-size:14px;color:#94a3b8;">
            군대/카드가 없어도 프리셋과 DEV 제작소 카드로 즉시 교전과 타격감을 테스트합니다.
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
            <div class="cs-field">
              <label>전장 유형</label>
              <select class="cs-select" id="cs-sb-type">
                <option value="land" ${state.sandboxConfig.combatType === "land" ? "selected" : ""}>육지 전장</option>
                <option value="river" ${state.sandboxConfig.combatType === "river" ? "selected" : ""}>강변 전장</option>
                <option value="naval" ${state.sandboxConfig.combatType === "naval" ? "selected" : ""}>해상 전장</option>
              </select>
            </div>
            <div class="cs-field">
              <label>전장 크기</label>
              <select class="cs-select" id="cs-sb-size">
                <option value="compact" ${state.sandboxConfig.boardPreset !== "large" ? "selected" : ""}>표준 20×14 (추천·전술 교전)</option>
                <option value="large" ${state.sandboxConfig.boardPreset === "large" ? "selected" : ""}>대형 28×18 (원거리·우회)</option>
              </select>
            </div>
          </div>
          <label style="display:flex;align-items:center;gap:8px;font-size:14px;cursor:pointer;">
            <input type="checkbox" id="cs-sb-fog" style="width:17px;height:17px;" ${state.sandboxConfig.fogEnabled ? "checked" : ""}>
            시야 안개(전장의 안개) 사용 (끄면 1턴부터 적이 모두 보임)
          </label>
          <label style="display:flex;align-items:center;gap:8px;font-size:14px;cursor:pointer;color:#fde68a;">
            <input type="checkbox" id="cs-sb-manual-enemy" style="width:17px;height:17px;" ${state.sandboxConfig.manualEnemyControl !== false ? "checked" : ""}>
            <strong>🎮 상대(적군) 직접 조종 (본인 대국 모드 — 끄면 AI가 조종)</strong>
          </label>
          <div class="cs-field">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
              <label>🔵 아군 출전 카드 선택 (${state.sandboxConfig.selectedIds.length}장 선택됨)</label>
              <div style="display:flex;gap:4px;">
                <button type="button" class="cs-btn" style="padding:2px 7px;font-size:11px;" id="cs-sb-ally-all">전체</button>
                <button type="button" class="cs-btn" style="padding:2px 7px;font-size:11px;" id="cs-sb-ally-clear">해제</button>
              </div>
            </div>
            <div class="cs-preset-grid" id="cs-sb-grid">
              ${sandboxPool
                .map((c) => {
                  const checked = state.sandboxConfig.selectedIds.includes(c._key);
                  return `
                    <label class="cs-preset-item ${checked ? "checked" : ""}">
                      <input type="checkbox" style="width:17px;height:17px;" data-sb-id="${escHtml(c._key)}" ${checked ? "checked" : ""}>
                      <div>
                        <div style="font-weight:700;">${escHtml(c.name || c._key)}</div>
                        <div style="color:#94a3b8;font-size:12.5px;">${escHtml(c.unitClass || "fighter")} · ${escHtml(c._source)}</div>
                      </div>
                    </label>
                  `;
                })
                .join("")}
            </div>
          </div>
          <div class="cs-field">
            <label>👑 아군 사령관 지정 (전사 시 즉시 종료)</label>
            <select class="cs-select" id="cs-sb-cmd">
              <option value="">지정 안함 (전멸 시 종료)</option>
              ${sandboxPool
                .filter((c) => state.sandboxConfig.selectedIds.includes(c._key))
                .map((c) => {
                  const cid = c.id || c.templateId || c._key;
                  return `<option value="${escHtml(cid)}" ${state.sandboxConfig.commanderCardId === cid ? "selected" : ""}>${escHtml(c.name || cid)}</option>`;
                })
                .join("")}
            </select>
          </div>
          <div class="cs-field" style="margin-top:6px;padding-top:10px;border-top:1px dashed #334155;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
              <label>🔴 상대(적군) 출전 카드 선택 (${state.sandboxConfig.enemySelectedIds.length}장 선택됨 · 미선택 시 자동 구성)</label>
              <div style="display:flex;gap:4px;">
                <button type="button" class="cs-btn" style="padding:2px 7px;font-size:11px;" id="cs-sb-enemy-all">전체</button>
                <button type="button" class="cs-btn" style="padding:2px 7px;font-size:11px;" id="cs-sb-enemy-clear">해제</button>
              </div>
            </div>
            <div class="cs-preset-grid" id="cs-sb-enemy-grid">
              ${sandboxPool
                .map((c) => {
                  const checked = state.sandboxConfig.enemySelectedIds.includes(c._key);
                  return `
                    <label class="cs-preset-item ${checked ? "checked" : ""}">
                      <input type="checkbox" style="width:17px;height:17px;" data-sb-enemy-id="${escHtml(c._key)}" ${checked ? "checked" : ""}>
                      <div>
                        <div style="font-weight:700;">${escHtml(c.name || c._key)}</div>
                        <div style="color:#fca5a5;font-size:12.5px;">${escHtml(c.unitClass || "fighter")} · ${escHtml(c._source)}</div>
                      </div>
                    </label>
                  `;
                })
                .join("")}
            </div>
          </div>
          <div class="cs-field">
            <label>👑 적군 사령관 지정 (전사 시 즉시 종료)</label>
            <select class="cs-select" id="cs-sb-enemy-cmd">
              <option value="">지정 안함 (전멸 시 종료)</option>
              ${sandboxPool
                .filter((c) => state.sandboxConfig.enemySelectedIds.includes(c._key))
                .map((c) => {
                  const cid = c.id || c.templateId || c._key;
                  return `<option value="${escHtml(cid)}" ${state.sandboxConfig.enemyCommanderCardId === cid ? "selected" : ""}>${escHtml(c.name || cid)}</option>`;
                })
                .join("")}
            </select>
          </div>
          <button class="cs-btn success" id="cs-btn-launch-sb">샌드박스 전술전 즉시 시작</button>
        </div>
      </div>
    </div>
  `;

  state.rootEl.querySelector("#cs-launcher-sfx")?.addEventListener("click", () => {
    state.sfxEnabled = !state.sfxEnabled;
    if (state.sfxEnabled) playSfx("ui");
    renderLauncherUI();
  });
  state.rootEl.querySelector("#cs-mock-type")?.addEventListener("change", (e) => {
    state.mockConfig.combatType = e.target.value;
    renderLauncherUI();
  });
  state.rootEl.querySelector("#cs-mock-army")?.addEventListener("change", (e) => {
    state.mockConfig.armyId = e.target.value;
    state.mockConfig.commanderCardId = "";
    renderLauncherUI();
  });
  state.rootEl.querySelector("#cs-mock-cmd")?.addEventListener("change", (e) => {
    state.mockConfig.commanderCardId = e.target.value;
  });
  state.rootEl.querySelector("#cs-mock-ship")?.addEventListener("change", (e) => {
    state.mockConfig.shipId = e.target.value;
  });
  state.rootEl.querySelector("#cs-mock-size")?.addEventListener("change", (e) => {
    state.mockConfig.boardPreset = e.target.value;
  });
  state.rootEl.querySelector("#cs-mock-fog")?.addEventListener("change", (e) => {
    state.mockConfig.fogEnabled = e.target.checked;
  });
  state.rootEl.querySelector("#cs-mock-manual-enemy")?.addEventListener("change", (e) => {
    state.mockConfig.manualEnemyControl = e.target.checked;
  });
  state.rootEl.querySelector("#cs-mock-enemy-cmd")?.addEventListener("change", (e) => {
    state.mockConfig.enemyCommanderCardId = e.target.value;
  });
  state.rootEl.querySelector("#cs-mock-real")?.addEventListener("change", (e) => {
    state.mockConfig.applyRealOutcome = e.target.checked;
    renderLauncherUI();
  });
  state.rootEl.querySelector("#cs-mock-ally-all")?.addEventListener("click", () => {
    state.mockConfig.allySelectedIds = sandboxPool.map((c) => c._key);
    renderLauncherUI();
  });
  state.rootEl.querySelector("#cs-mock-ally-clear")?.addEventListener("click", () => {
    state.mockConfig.allySelectedIds = [];
    state.mockConfig.commanderCardId = "";
    renderLauncherUI();
  });
  state.rootEl.querySelector("#cs-mock-enemy-all")?.addEventListener("click", () => {
    state.mockConfig.enemySelectedIds = sandboxPool.map((c) => c._key);
    renderLauncherUI();
  });
  state.rootEl.querySelector("#cs-mock-enemy-clear")?.addEventListener("click", () => {
    state.mockConfig.enemySelectedIds = [];
    state.mockConfig.enemyCommanderCardId = "";
    renderLauncherUI();
  });
  state.rootEl.querySelectorAll("[data-mock-ally-id]").forEach((chk) => {
    chk.addEventListener("change", () => {
      const id = chk.getAttribute("data-mock-ally-id");
      if (chk.checked) {
        if (!state.mockConfig.allySelectedIds.includes(id)) state.mockConfig.allySelectedIds.push(id);
      } else {
        state.mockConfig.allySelectedIds = state.mockConfig.allySelectedIds.filter((x) => x !== id);
        if (state.mockConfig.commanderCardId === id) state.mockConfig.commanderCardId = "";
      }
      renderLauncherUI();
    });
  });
  state.rootEl.querySelectorAll("[data-mock-enemy-id]").forEach((chk) => {
    chk.addEventListener("change", () => {
      const id = chk.getAttribute("data-mock-enemy-id");
      if (chk.checked) {
        if (!state.mockConfig.enemySelectedIds.includes(id)) state.mockConfig.enemySelectedIds.push(id);
      } else {
        state.mockConfig.enemySelectedIds = state.mockConfig.enemySelectedIds.filter((x) => x !== id);
        if (state.mockConfig.enemyCommanderCardId === id) state.mockConfig.enemyCommanderCardId = "";
      }
      renderLauncherUI();
    });
  });
  state.rootEl.querySelector("#cs-btn-launch-mock")?.addEventListener("click", () => {
    playSfx("ui");
    const isReal = Boolean(state.mockConfig.applyRealOutcome);
    const mockAllyCards = !isReal
      ? sandboxPool.filter((c) => state.mockConfig.allySelectedIds.includes(c._key))
      : [];
    const mockEnemyCards = !isReal
      ? sandboxPool.filter((c) => state.mockConfig.enemySelectedIds.includes(c._key))
      : [];
    startCombat({
      mode: isReal ? "real" : "mock",
      combatType: state.mockConfig.combatType,
      boardPreset: state.mockConfig.boardPreset || "compact",
      fogEnabled: Boolean(state.mockConfig.fogEnabled),
      manualEnemyControl: !isReal && state.mockConfig.manualEnemyControl !== false,
      attackerArmyId: state.mockConfig.armyId || null,
      attackerShipId: state.mockConfig.shipId || null,
      commanderCardId: state.mockConfig.commanderCardId || null,
      enemyCommanderCardId: !isReal ? state.mockConfig.enemyCommanderCardId || null : null,
      applyRealOutcome: isReal,
      ...(mockAllyCards.length > 0 ? { mockAllyCards } : {}),
      ...(mockEnemyCards.length > 0 ? { enemyCards: mockEnemyCards } : {}),
    });
  });

  state.rootEl.querySelector("#cs-sb-type")?.addEventListener("change", (e) => {
    state.sandboxConfig.combatType = e.target.value;
  });
  state.rootEl.querySelector("#cs-sb-size")?.addEventListener("change", (e) => {
    state.sandboxConfig.boardPreset = e.target.value;
  });
  state.rootEl.querySelector("#cs-sb-fog")?.addEventListener("change", (e) => {
    state.sandboxConfig.fogEnabled = e.target.checked;
  });
  state.rootEl.querySelector("#cs-sb-manual-enemy")?.addEventListener("change", (e) => {
    state.sandboxConfig.manualEnemyControl = e.target.checked;
  });
  state.rootEl.querySelector("#cs-sb-cmd")?.addEventListener("change", (e) => {
    state.sandboxConfig.commanderCardId = e.target.value;
  });
  state.rootEl.querySelector("#cs-sb-enemy-cmd")?.addEventListener("change", (e) => {
    state.sandboxConfig.enemyCommanderCardId = e.target.value;
  });
  state.rootEl.querySelector("#cs-sb-ally-all")?.addEventListener("click", () => {
    state.sandboxConfig.selectedIds = sandboxPool.map((c) => c._key);
    renderLauncherUI();
  });
  state.rootEl.querySelector("#cs-sb-ally-clear")?.addEventListener("click", () => {
    state.sandboxConfig.selectedIds = [];
    state.sandboxConfig.commanderCardId = "";
    renderLauncherUI();
  });
  state.rootEl.querySelector("#cs-sb-enemy-all")?.addEventListener("click", () => {
    state.sandboxConfig.enemySelectedIds = sandboxPool.map((c) => c._key);
    renderLauncherUI();
  });
  state.rootEl.querySelector("#cs-sb-enemy-clear")?.addEventListener("click", () => {
    state.sandboxConfig.enemySelectedIds = [];
    state.sandboxConfig.enemyCommanderCardId = "";
    renderLauncherUI();
  });
  state.rootEl.querySelectorAll("[data-sb-enemy-id]").forEach((chk) => {
    chk.addEventListener("change", () => {
      const id = chk.getAttribute("data-sb-enemy-id");
      if (chk.checked) {
        if (!state.sandboxConfig.enemySelectedIds.includes(id)) state.sandboxConfig.enemySelectedIds.push(id);
      } else {
        state.sandboxConfig.enemySelectedIds = state.sandboxConfig.enemySelectedIds.filter((x) => x !== id);
        if (state.sandboxConfig.enemyCommanderCardId === id) state.sandboxConfig.enemyCommanderCardId = "";
      }
      renderLauncherUI();
    });
  });
  state.rootEl.querySelectorAll("[data-sb-id]").forEach((chk) => {
    chk.addEventListener("change", () => {
      const id = chk.getAttribute("data-sb-id");
      if (chk.checked) {
        if (!state.sandboxConfig.selectedIds.includes(id)) state.sandboxConfig.selectedIds.push(id);
      } else {
        state.sandboxConfig.selectedIds = state.sandboxConfig.selectedIds.filter((x) => x !== id);
        if (state.sandboxConfig.commanderCardId === id) state.sandboxConfig.commanderCardId = "";
      }
      renderLauncherUI();
    });
  });
  state.rootEl.querySelector("#cs-btn-launch-sb")?.addEventListener("click", () => {
    const chosen = sandboxPool.filter((c) => state.sandboxConfig.selectedIds.includes(c._key));
    if (chosen.length === 0) {
      notify("최소 1장의 카드를 선택하세요.", "warn");
      return;
    }
    playSfx("ui");
    const enemyChosen = sandboxPool.filter((c) => state.sandboxConfig.enemySelectedIds.includes(c._key));
    startCombat({
      mode: "sandbox",
      isSandbox: true,
      combatType: state.sandboxConfig.combatType,
      boardPreset: state.sandboxConfig.boardPreset || "compact",
      fogEnabled: Boolean(state.sandboxConfig.fogEnabled),
      manualEnemyControl: state.sandboxConfig.manualEnemyControl !== false,
      commanderCardId: state.sandboxConfig.commanderCardId || null,
      enemyCommanderCardId: state.sandboxConfig.enemyCommanderCardId || null,
      applyRealOutcome: false,
      sandboxCards: chosen,
      ...(enemyChosen.length > 0 ? { enemyCards: enemyChosen } : {}),
    });
  });
}

// ----------------------------------------------------------------------------
// 19. 월드맵 `#world-slot-combat` 슬롯 렌더러
// ----------------------------------------------------------------------------
function renderWorldCombatSlot(containerOrCtx, maybeCtx = {}) {
  let container = containerOrCtx;
  let ctx = maybeCtx;
  if (containerOrCtx && typeof containerOrCtx.querySelector !== "function" && containerOrCtx.slots) {
    ctx = containerOrCtx;
    container = ctx.slots?.combat || document.getElementById("world-slot-combat");
  }
  if (!container || typeof container.querySelector !== "function") return;
  const b = state.battle;
  const worldAPI = getWorldAPI();
  const tileX = ctx.x ?? ctx.tile?.x;
  const tileY = ctx.y ?? ctx.tile?.y;
  const enemyHere = tileX !== undefined && tileY !== undefined ? worldAPI?.getEnemyAt?.(tileX, tileY) : null;

  if (b && b.phase !== "ended") {
    container.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:8px;padding:12px;background:#1a1f27;border:1px solid #2b323e;border-radius:8px;">
        <div style="font-size:14px;font-weight:700;color:#93c5fd;">⚔️ 전술 전투 진행 중 (라운드 ${b.round})</div>
        <button class="cs-btn primary" id="wsc-resume">전장으로 복귀</button>
      </div>
    `;
    container.querySelector("#wsc-resume")?.addEventListener("click", () => {
      getCore()?.switchTab?.("tactical");
    });
    return;
  }

  container.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:8px;padding:12px;background:#1a1f27;border:1px solid #2b323e;border-radius:8px;">
      <div style="font-size:14px;font-weight:700;color:#e6edf3;">전술 교전 명령</div>
      ${
        enemyHere
          ? `<button class="cs-btn danger" id="wsc-engage">⚔️ 시야 내 적과 교전 (${escHtml(enemyHere.name || "적 부대")})</button>`
          : `<div style="font-size:13.5px;color:#94a3b8;">선택 타일에 교전 가능한 적이 없습니다.</div>`
      }
      <button class="cs-btn" id="wsc-quick-mock">빠른 AI 모의전 / 샌드박스</button>
    </div>
  `;

  container.querySelector("#wsc-engage")?.addEventListener("click", () => {
    const player = getCore()?.getPlayer?.() || {};
    const armies = Array.isArray(player.armies) ? player.armies : Object.values(player.armies || {});
    const readyArmy = armies.find((a) => a.isTrained && (a.manpower || 0) >= 10) || armies[0];
    startCombat({
      mode: "real",
      combatType: ctx.tile?.isWater ? "naval" : ctx.tile?.isRiver ? "river" : "land",
      terrain: ctx.tile?.terrain || "plains",
      tileX,
      tileY,
      tileKey: tileX !== undefined && tileY !== undefined ? tileKeyOf(tileX, tileY) : null,
      attackerArmyId: readyArmy?.id || null,
      applyRealOutcome: true,
    });
  });

  container.querySelector("#wsc-quick-mock")?.addEventListener("click", () => {
    getCore()?.switchTab?.("tactical");
  });
}

// ----------------------------------------------------------------------------
// 20. 외부 공용 API & 모듈 부트스트랩 (로딩 순서 방어)
// ----------------------------------------------------------------------------
const CombatSystemAPI = {
  version: MODULE_VERSION,
  startCombat,
  setUnitCommander,
  isInCombat() {
    return Boolean(state.battle && state.battle.phase !== "ended");
  },
  getActiveBattle() {
    return state.battle;
  },
  registerCardSkillHandler(skillId, fn) {
    if (!skillId || typeof fn !== "function") return () => {};
    state.customSkillHandlers.set(skillId, fn);
    return () => {
      if (state.customSkillHandlers.get(skillId) === fn) {
        state.customSkillHandlers.delete(skillId);
      }
    };
  },
};

function bindKeyboardShortcuts() {
  if (state.keyListenerBound || typeof window === "undefined") return;
  state.keyListenerBound = true;
  window.addEventListener("keydown", (e) => {
    const tag = (e.target?.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select" || e.target?.isContentEditable) return;
    const core = getCore();
    if (core?.state?.activeTab && core.state.activeTab !== "tactical") return;
    const b = state.battle;
    if (!b || b.phase !== "battle" || !isManualControlSide(b, b.activeSide) || b.aiBusy) return;

    if (e.key === "Escape") {
      if (b.targeting) {
        e.preventDefault();
        cancelTargeting();
      } else if (b.graveyardOpen) {
        b.graveyardOpen = false;
        renderModals();
      }
      return;
    }

    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      endAllyTurn();
      return;
    }

    if (e.key >= "1" && e.key <= "9") {
      const idx = Number(e.key) - 1;
      const unit = getUnitByUidSafe(b.board, b.selectedUnitUid);
      if (!unit || !unit.alive || unit.controlSide !== b.activeSide || !isManualControlSide(b, b.activeSide)) return;
      const allActions = getUnitAllActions(unit);
      const act = allActions[idx];
      if (act && checkActionAvailability(unit, act).ok) {
        e.preventDefault();
        enterTargetingMode(unit, act);
      }
    }
  });
}

function mount(container) {
  injectStyles();
  bindKeyboardShortcuts();
  state.rootEl = container;
  renderAll(true);
}

function onEnter() {
  injectStyles();
  bindKeyboardShortcuts();
  renderAll(Boolean(state.battle && !state.rootEl?.querySelector(".cs-board-host")));
}

function tryBootstrap(attempt = 0) {
  const core = getCore();
  const worldAPI = getWorldAPI();

  bindKeyboardShortcuts();

  if (core && !state.bootstrapped) {
    state.bootstrapped = true;
    core.registerModule?.("tactical", { mount, onEnter });
    core.on?.("combat:request", (payload) => {
      startCombat(payload || {});
    });
  }

  if (worldAPI?.registerPanelRenderer && !state.worldSlotRegistered) {
    state.worldSlotRegistered = true;
    worldAPI.registerPanelRenderer("combat", renderWorldCombatSlot);
  }

  if ((!state.bootstrapped || !state.worldSlotRegistered) && attempt < 50) {
    setTimeout(() => tryBootstrap(attempt + 1), 100);
  }
}

if (typeof window !== "undefined") {
  window.CombatSystemAPI = CombatSystemAPI;
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => tryBootstrap(0), { once: true });
  } else {
    tryBootstrap(0);
  }
}

export { CombatSystemAPI };
export default CombatSystemAPI;
