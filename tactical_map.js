// tactical_map.js — 제국 전술기 전술 그리드 보드 & 렌더링 엔진 (Standalone ES Module)
// 외부 의존성: window.CardSchema (선택적 폴백 내장), #module-tactical 자동 마운트 금지

const TILE_SIZE = 60;
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 2.0;
const ZOOM_STEP = 0.15;
const STYLE_ELEMENT_ID = "tm-tactical-map-styles";
const SVG_NS = "http://www.w3.org/2000/svg";

const FALLBACK_CONSTANTS = Object.freeze({
  TERRAIN_HEIGHT: Object.freeze({
    WATER: "water",
    PLAIN: "plain",
    LOW_OBSTACLE: "low_obstacle",
    HIGH_WALL: "high_wall",
  }),
  MOVE_TRAITS: Object.freeze({
    GROUND: "ground",
    FLY: "fly",
    AQUATIC: "aquatic",
    AMPHIBIOUS: "amphibious",
    JUMP: "jump",
  }),
  TERRAFORM_TYPES: Object.freeze({
    BUILD_WALL: "build_wall",
    BREAK_WALL: "break_wall",
    RECLAIM_WATER: "reclaim_water",
    FILL_WATER: "fill_water",
    SPAWN_ZONE: "spawn_zone",
  }),
  UNIT_CLASSES: Object.freeze({
    FIGHTER: "fighter",
    SUPPORTER: "supporter",
    ALLROUNDER: "allrounder",
    TITAN: "titan",
    VEHICLE: "vehicle",
    BUILDING: "building",
  }),
});

const TERRAIN_LABELS = Object.freeze({
  water: "물",
  plain: "평지",
  low_obstacle: "낮은 지형",
  high_wall: "높은 벽",
});

const CLASS_ABBR = Object.freeze({
  fighter: "전",
  supporter: "지",
  allrounder: "만",
  titan: "거",
  vehicle: "기",
  building: "건",
});

const ZONE_META = Object.freeze({
  radiation: { label: "방", name: "방사능", color: "#8957e5" },
  fire: { label: "화", name: "화염", color: "#d9534f" },
  heal: { label: "치", name: "치유", color: "#2ea043" },
  slow: { label: "둔", name: "둔화", color: "#3b82f6" },
  custom: { label: "장", name: "특수장판", color: "#c9a227" },
});

const STATUS_TAG_MAP = Object.freeze({
  radiation: "방",
  chain: "사",
  chained: "사",
  stun: "스",
  stunned: "스",
  stagger: "경",
  staggered: "경",
  infect: "감",
  infected: "감",
  hook: "훅",
  hooked: "훅",
  burn: "화",
  slow: "둔",
  stealth: "은",
  shield: "막",
  mounted: "승",
  detected: "감지",
});

function getCardSchema() {
  const ext = typeof window !== "undefined" ? window.CardSchema : null;
  if (ext && ext.CONSTANTS) return ext;
  return {
    CONSTANTS: FALLBACK_CONSTANTS,
    canMoveOnTerrain(moveTrait, terrainHeightId) {
      if (moveTrait === "fly") return true;
      if (terrainHeightId === "high_wall") return false;
      if (terrainHeightId === "low_obstacle") return moveTrait === "jump";
      if (terrainHeightId === "water") {
        return moveTrait === "aquatic" || moveTrait === "amphibious";
      }
      if (terrainHeightId === "plain") {
        return (
          moveTrait === "ground" ||
          moveTrait === "amphibious" ||
          moveTrait === "jump"
        );
      }
      return false;
    },
  };
}

function createPrng(seedInput) {
  let seed = 0;
  const str = String(seedInput);
  for (let i = 0; i < str.length; i += 1) {
    seed = (Math.imul(31, seed) + str.charCodeAt(i)) | 0;
  }
  let a = seed >>> 0;
  return function nextRandom() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function coordKey(x, y) {
  return `${x},${y}`;
}

function normalizeCoordSet(input) {
  const out = new Set();
  if (!input) return out;
  const iter = input instanceof Set ? Array.from(input) : Array.isArray(input) ? input : [];
  for (let i = 0; i < iter.length; i += 1) {
    const item = iter[i];
    if (typeof item === "string" && item.includes(",")) {
      out.add(item.trim());
    } else if (item && Number.isFinite(item.x) && Number.isFinite(item.y)) {
      out.add(coordKey(Math.trunc(item.x), Math.trunc(item.y)));
    }
  }
  return out;
}

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function resolveCombatType(combatType, terrain) {
  const raw = String(combatType || terrain || "land").toLowerCase();
  if (raw === "naval" || raw === "sea" || raw === "ocean" || raw === "maritime") {
    return "naval";
  }
  if (raw === "river" || raw === "stream" || raw === "ford") {
    return "river";
  }
  return "land";
}

function ensureUnitDefaults(unit, x, y) {
  if (!unit || typeof unit !== "object") return null;
  if (unit.uid == null) {
    unit.uid = `u_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }
  unit.side = unit.side === "enemy" ? "enemy" : "ally";
  if (!unit.controlSide) unit.controlSide = unit.side;
  if (Number.isFinite(x)) unit.x = Math.trunc(x);
  if (Number.isFinite(y)) unit.y = Math.trunc(y);
  if (!unit.name) unit.name = "유닛";
  if (!unit.unitClass) unit.unitClass = "fighter";
  if (!unit.stats || typeof unit.stats !== "object") {
    unit.stats = {
      hp: Number.isFinite(Number(unit.hp)) ? Number(unit.hp) : 100,
      maxHp: Number.isFinite(Number(unit.maxHp)) ? Number(unit.maxHp) : (Number.isFinite(Number(unit.hp)) ? Math.max(1, Number(unit.hp)) : 100),
      atk: Number.isFinite(Number(unit.atk)) ? Number(unit.atk) : 10,
      def: Number.isFinite(Number(unit.def)) ? Number(unit.def) : 5,
      speed: Number.isFinite(Number(unit.speed)) ? Number(unit.speed) : 5,
    };
  }
  if (!Number.isFinite(Number(unit.stats.maxHp))) {
    unit.stats.maxHp = Number.isFinite(Number(unit.maxHp)) ? Math.max(1, Number(unit.maxHp)) : (Number.isFinite(Number(unit.stats.hp)) ? Math.max(1, Number(unit.stats.hp)) : 100);
  }
  if (!Number.isFinite(Number(unit.stats.hp))) {
    unit.stats.hp = Number.isFinite(Number(unit.hp)) ? Number(unit.hp) : unit.stats.maxHp;
  }
  if (!Number.isFinite(Number(unit.hp))) unit.hp = unit.stats.hp;
  if (!Number.isFinite(Number(unit.maxHp))) unit.maxHp = unit.stats.maxHp;
  if (!Number.isFinite(unit.armor)) unit.armor = 0;
  if (!Number.isFinite(unit.maxArmor)) unit.maxArmor = Math.max(unit.armor, 0);
  if (!Number.isFinite(unit.radiation)) unit.radiation = 0;
  if (!Number.isFinite(unit.vision)) unit.vision = 4;
  if (!unit.moveTrait) unit.moveTrait = "ground";
  if (!Array.isArray(unit.statuses)) unit.statuses = [];
  if (typeof unit.isDead !== "boolean") unit.isDead = unit.alive === false;
  if (typeof unit.isSkillCard !== "boolean") unit.isSkillCard = false;
  return unit;
}

function injectStylesOnce() {
  if (typeof document === "undefined") return;
  if (document.getElementById(STYLE_ELEMENT_ID)) return;

  const style = document.createElement("style");
  style.id = STYLE_ELEMENT_ID;
  style.textContent = `
.tm-root {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 460px;
  background: #111418;
  color: #e6edf3;
  border: 1px solid #2d3540;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans KR", sans-serif;
  user-select: none;
  overflow: hidden;
  box-sizing: border-box;
}
.tm-root * {
  box-sizing: border-box;
}
.tm-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 14px;
  background: #181c22;
  border-bottom: 1px solid #2d3540;
  font-size: 14px;
  flex-shrink: 0;
  z-index: 5;
}
.tm-toolbar-group {
  display: flex;
  align-items: center;
  gap: 6px;
}
.tm-btn {
  background: #20262e;
  color: #e6edf3;
  border: 1px solid #3d4756;
  border-radius: 6px;
  padding: 6px 12px;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.4;
  cursor: pointer;
}
.tm-btn:hover {
  background: #2c3542;
  border-color: #556478;
}
.tm-btn.is-active {
  background: #263142;
  border-color: #3b82f6;
  color: #ffffff;
}
.tm-readout {
  color: #b7c4d4;
  font-size: 14px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.tm-viewport {
  position: relative;
  flex: 1;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: #111418;
  cursor: grab;
  touch-action: none;
}
.tm-viewport.is-dragging {
  cursor: grabbing;
}
.tm-stage {
  position: absolute;
  top: 0;
  left: 0;
  transform-origin: 0 0;
  will-change: transform;
}
.tm-grid {
  display: grid;
  background: #181c22;
  border: 1px solid #2d3540;
}
.tm-tile {
  position: relative;
  width: ${TILE_SIZE}px;
  height: ${TILE_SIZE}px;
  border-right: 1px solid #232a33;
  border-bottom: 1px solid #232a33;
  overflow: hidden;
  cursor: pointer;
}
.tm-tile.h-plain {
  background: #1c222a;
}
.tm-tile.h-water {
  background: #152534;
}
.tm-tile.h-low_obstacle {
  background: #282c32;
}
.tm-tile.h-high_wall {
  background: #353b44;
}
.tm-tile.h-low_obstacle::before {
  content: "";
  position: absolute;
  inset: 4px;
  border: 1px solid #454d58;
  pointer-events: none;
}
.tm-tile.h-high_wall::before {
  content: "";
  position: absolute;
  inset: 3px;
  background: #424954;
  border: 1px solid #596372;
  pointer-events: none;
}
.tm-tile.h-water::before {
  content: "≈";
  position: absolute;
  right: 4px;
  bottom: 1px;
  font-size: 11px;
  color: #365a7a;
  pointer-events: none;
}
.tm-tile.deploy-ally {
  box-shadow: inset 0 0 0 1px rgba(59, 130, 246, 0.35);
}
.tm-tile.deploy-enemy {
  box-shadow: inset 0 0 0 1px rgba(217, 83, 79, 0.35);
}
.tm-tile.is-bush::after {
  content: "♣";
  position: absolute;
  left: 3px;
  bottom: 1px;
  font-size: 11px;
  color: #2ea043;
  pointer-events: none;
  z-index: 2;
}
.tm-tile.fog-hidden {
  background: #0d1014 !important;
}
.tm-tile.fog-hidden::before,
.tm-tile.fog-hidden::after {
  opacity: 0.12;
}
.tm-tile.fog-explored {
  filter: brightness(0.55);
}
.tm-tile.hl-movable {
  background-color: rgba(59, 130, 246, 0.18);
  outline: 1px dashed #3b82f6;
  outline-offset: -2px;
}
.tm-tile.hl-attackable {
  background-color: rgba(239, 68, 68, 0.2);
  outline: 1.5px solid #ef4444;
  outline-offset: -2px;
}
.tm-tile.hl-deadzone {
  background: repeating-linear-gradient(
    -45deg,
    rgba(100, 116, 139, 0.2),
    rgba(100, 116, 139, 0.2) 5px,
    rgba(15, 23, 42, 0.35) 5px,
    rgba(15, 23, 42, 0.35) 10px
  );
  outline: 1px dashed rgba(148, 163, 184, 0.65);
  outline-offset: -2px;
}
.tm-tile.hl-aoe {
  background-color: rgba(245, 158, 11, 0.34);
  outline: 2px solid #f59e0b;
  outline-offset: -2px;
  z-index: 2;
}
.tm-tile.hl-deployable {
  background-color: rgba(46, 160, 67, 0.16);
  outline: 1px dashed #2ea043;
  outline-offset: -2px;
}
.tm-tile.hl-path {
  background-color: rgba(56, 189, 248, 0.28);
  outline: 1.5px dashed #38bdf8;
  outline-offset: -3px;
  z-index: 2;
}
.tm-tile.is-selected {
  outline: 2px solid #c9a227 !important;
  outline-offset: -2px;
  z-index: 3;
}
.tm-zone-badge {
  position: absolute;
  inset: 2px;
  border: 1px solid transparent;
  pointer-events: none;
  z-index: 1;
}
.tm-zone-label {
  position: absolute;
  right: 2px;
  top: 2px;
  font-size: 11px;
  font-weight: 700;
  line-height: 1;
  padding: 2px 4px;
  background: rgba(17, 20, 24, 0.85);
  border-radius: 3px;
  pointer-events: none;
}
.tm-tile.hl-quick-enemy {
  background-color: rgba(239, 68, 68, 0.22);
  outline: 2px solid #ef4444;
  outline-offset: -2px;
  box-shadow: inset 0 0 12px rgba(239, 68, 68, 0.35);
}
.tm-unit {
  position: absolute;
  inset: 3px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  background: #20262e;
  border: 2.5px solid #3b82f6;
  border-radius: 6px;
  z-index: 4;
  pointer-events: none;
  overflow: hidden;
  transition: transform 0.14s cubic-bezier(0.22, 1, 0.36, 1), filter 0.1s ease;
}
.tm-unit.side-ally {
  border-color: #3b82f6;
}
.tm-unit.side-enemy {
  border-color: #d9534f;
}
.tm-unit.is-infected {
  border-style: dashed;
  border-color: #8957e5;
}
.tm-unit.is-hit-flash {
  animation: tm-hit-flash 0.28s ease-out;
}
.tm-unit.is-heal-flash {
  animation: tm-heal-flash 0.36s ease-out;
}
@keyframes tm-hit-flash {
  0% { filter: brightness(2.8) saturate(1.4); transform: translate(-4px, -2px) scale(0.92); border-color: #fff; }
  30% { filter: brightness(2.0); transform: translate(4px, 2px) scale(1.06); }
  65% { filter: brightness(1.3); transform: translate(-2px, 1px) scale(0.98); }
  100% { filter: brightness(1); transform: translate(0, 0) scale(1); }
}
@keyframes tm-heal-flash {
  0% { filter: brightness(1.8); transform: scale(1.08); box-shadow: 0 0 14px rgba(46, 160, 67, 0.8); }
  100% { filter: brightness(1); transform: scale(1); box-shadow: none; }
}
.tm-viewport.is-shaking-light {
  animation: tm-shake-light 0.22s cubic-bezier(0.36, 0.07, 0.19, 0.97);
}
.tm-viewport.is-shaking-heavy {
  animation: tm-shake-heavy 0.36s cubic-bezier(0.36, 0.07, 0.19, 0.97);
}
@keyframes tm-shake-light {
  0%, 100% { transform: translate(0, 0); }
  20% { transform: translate(-4px, 2px); }
  45% { transform: translate(4px, -2px); }
  70% { transform: translate(-2px, 1px); }
}
@keyframes tm-shake-heavy {
  0%, 100% { transform: translate(0, 0); }
  15% { transform: translate(-8px, 5px); }
  30% { transform: translate(8px, -5px); }
  45% { transform: translate(-6px, -4px); }
  60% { transform: translate(6px, 4px); }
  78% { transform: translate(-3px, 2px); }
}
.tm-unit-img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
  padding-bottom: 10px;
}
.tm-unit-img.pixel-art {
  image-rendering: pixelated;
  image-rendering: crisp-edges;
}
.tm-unit-abbr {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  line-height: 1.1;
  padding-bottom: 8px;
  text-align: center;
}
.tm-unit-cls {
  font-size: 11px;
  color: #9aa7b8;
  font-weight: 700;
}
.tm-unit-name {
  font-size: 13px;
  color: #f0f6fc;
  font-weight: 800;
  letter-spacing: -0.2px;
}
.tm-sk-badge {
  position: absolute;
  top: 2px;
  right: 2px;
  font-size: 10px;
  font-weight: 800;
  line-height: 1;
  padding: 2px 3px;
  background: #c9a227;
  color: #111418;
  border-radius: 3px;
  z-index: 6;
}
.tm-cmd-badge {
  position: absolute;
  top: 2px;
  left: 2px;
  font-size: 12px;
  line-height: 1;
  padding: 1px 3px;
  background: rgba(15, 23, 42, 0.9);
  border: 1px solid #facc15;
  border-radius: 4px;
  z-index: 7;
  box-shadow: 0 0 6px rgba(250, 204, 21, 0.65);
}
.tm-status-row {
  position: absolute;
  top: 2px;
  left: 2px;
  right: 2px;
  display: flex;
  flex-wrap: nowrap;
  gap: 2px;
  overflow: hidden;
  z-index: 5;
}
.tm-status-tag {
  font-size: 10px;
  font-weight: 700;
  line-height: 1;
  padding: 2px 3px;
  border-radius: 3px;
  background: #111418;
  color: #e6edf3;
  border: 1px solid #3d4756;
  white-space: nowrap;
}
.tm-status-tag.kind-rad {
  color: #c5a3ff;
  border-color: #8957e5;
}
.tm-status-tag.kind-cc {
  color: #f0c95c;
  border-color: #c9a227;
}
.tm-status-tag.kind-mount {
  color: #7cc4fa;
  border-color: #3b82f6;
}
.tm-bars {
  position: absolute;
  left: 2px;
  right: 2px;
  bottom: 2px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  z-index: 5;
}
.tm-bar-track {
  width: 100%;
  height: 5px;
  background: #0d1014;
  border-radius: 2px;
  overflow: hidden;
}
.tm-bar-hp {
  height: 100%;
  background: #2ea043;
  transition: width 0.2s ease-out;
}
.tm-bar-armor {
  height: 100%;
  background: #e3b341;
  transition: width 0.2s ease-out;
}
.tm-svg-overlay {
  position: absolute;
  top: 0;
  left: 0;
  pointer-events: none;
  z-index: 8;
  overflow: visible;
}
.tm-fx-layer {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  z-index: 9;
  overflow: visible;
}
.tm-impact-ring {
  position: absolute;
  border-radius: 50%;
  border: 4px solid #f97316;
  transform: translate(-50%, -50%) scale(0.2);
  opacity: 1;
  pointer-events: none;
  animation: tm-ring-burst 0.42s ease-out forwards;
}
@keyframes tm-ring-burst {
  0% { transform: translate(-50%, -50%) scale(0.2); opacity: 1; border-width: 6px; }
  100% { transform: translate(-50%, -50%) scale(1.6); opacity: 0; border-width: 1px; }
}
.tm-impact-spark {
  position: absolute;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #fde047;
  pointer-events: none;
  transform: translate(-50%, -50%);
  animation: tm-spark-fly 0.42s ease-out forwards;
}
@keyframes tm-spark-fly {
  0% { opacity: 1; transform: translate(-50%, -50%) scale(1.2); }
  100% { opacity: 0; transform: translate(calc(-50% + var(--dx)), calc(-50% + var(--dy))) scale(0.2); }
}
.tm-float-text {
  position: absolute;
  transform: translate(-50%, -50%);
  font-size: 18px;
  font-weight: 900;
  letter-spacing: -0.3px;
  padding: 2px 8px;
  background: rgba(13, 17, 23, 0.92);
  border: 2px solid #2d3540;
  border-radius: 6px;
  text-shadow: 0 2px 4px rgba(0, 0, 0, 0.9);
  white-space: nowrap;
  pointer-events: none;
  animation: tm-float-pop 1.05s cubic-bezier(0.22, 1, 0.36, 1) forwards;
}
.tm-float-text.kind-damage { color: #ff6b6b; border-color: #ef4444; font-size: 20px; }
.tm-float-text.kind-heavy { color: #fde047; border-color: #f97316; font-size: 24px; background: rgba(67, 20, 7, 0.94); }
.tm-float-text.kind-heal { color: #56d364; border-color: #2ea043; }
.tm-float-text.kind-cc { color: #d8b4fe; border-color: #8957e5; }
.tm-float-text.kind-status { color: #fbbf24; border-color: #d97706; }
.tm-float-text.kind-immune { color: #94a3b8; border-color: #64748b; }
.tm-float-text.kind-armor { color: #facc15; border-color: #ca8a04; font-size: 17px; }
.tm-float-text.kind-info { color: #93c5fd; border-color: #3b82f6; }
@keyframes tm-float-pop {
  0% { opacity: 0; transform: translate(-50%, -40%) scale(0.5); }
  14% { opacity: 1; transform: translate(-50%, -70%) scale(1.28); }
  30% { opacity: 1; transform: translate(-50%, -82%) scale(1.0); }
  75% { opacity: 1; transform: translate(-50%, -125%) scale(1.0); }
  100% { opacity: 0; transform: translate(-50%, -165%) scale(0.92); }
}
.tm-minimap-wrap {
  position: absolute;
  right: 12px;
  bottom: 12px;
  background: #181c22;
  border: 1px solid #3d4756;
  padding: 4px;
  z-index: 10;
}
.tm-minimap {
  display: block;
  cursor: crosshair;
}
`;
  document.head.appendChild(style);
}

// ---------- 지형 프리셋 생성기 ----------

function createEmptyTiles(width, height, defaultHeight) {
  const tiles = new Array(height);
  for (let y = 0; y < height; y += 1) {
    const row = new Array(width);
    for (let x = 0; x < width; x += 1) {
      let deployZone = null;
      if (x <= 4) deployZone = "ally";
      else if (x >= width - 5) deployZone = "enemy";
      row[x] = {
        x,
        y,
        height: defaultHeight,
        isBush: false,
        zone: null,
        deployZone,
        visible: true,
        explored: false,
      };
    }
    tiles[y] = row;
  }
  return tiles;
}

function paintCluster(tiles, width, height, cx, cy, size, rng, mutator, predicate) {
  const queue = [[cx, cy]];
  const visited = new Set([coordKey(cx, cy)]);
  let painted = 0;

  while (queue.length > 0 && painted < size) {
    const [x, y] = queue.shift();
    if (x < 0 || y < 0 || x >= width || y >= height) continue;
    const tile = tiles[y][x];
    if (predicate && !predicate(tile, x, y)) continue;
    mutator(tile, x, y);
    painted += 1;

    const dirs = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];
    for (let i = dirs.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = dirs[i];
      dirs[i] = dirs[j];
      dirs[j] = tmp;
    }
    for (let i = 0; i < dirs.length; i += 1) {
      const nx = x + dirs[i][0];
      const ny = y + dirs[i][1];
      const key = coordKey(nx, ny);
      if (!visited.has(key) && nx >= 0 && ny >= 0 && nx < width && ny < height) {
        visited.add(key);
        queue.push([nx, ny]);
      }
    }
  }
}

function generateLandPreset(tiles, width, height, rng) {
  const minX = Math.min(5, Math.floor(width * 0.25));
  const maxX = Math.max(minX + 1, width - 6);

  // 측면 높은 벽 (상/하단 엄폐 성벽)
  const flankCount = 2 + Math.floor(rng() * 2);
  for (let i = 0; i < flankCount; i += 1) {
    const wx = minX + 1 + Math.floor(rng() * Math.max(1, maxX - minX - 2));
    const topWall = i % 2 === 0;
    const wy = topWall ? 1 + Math.floor(rng() * 2) : Math.max(0, height - 3 - Math.floor(rng() * 2));
    paintCluster(
      tiles,
      width,
      height,
      wx,
      wy,
      2 + Math.floor(rng() * 2),
      rng,
      (t) => {
        t.height = "high_wall";
        t.isBush = false;
      },
      (t, x) => x >= minX && x <= maxX
    );
  }

  // 중앙 엄폐용 낮은 지형
  const coverCount = 5 + Math.floor(rng() * 3);
  for (let i = 0; i < coverCount; i += 1) {
    const cx = minX + Math.floor(rng() * Math.max(1, maxX - minX + 1));
    const cy = 2 + Math.floor(rng() * Math.max(1, height - 4));
    paintCluster(
      tiles,
      width,
      height,
      cx,
      cy,
      2 + Math.floor(rng() * 3),
      rng,
      (t) => {
        t.height = "low_obstacle";
        t.isBush = false;
      },
      (t, x) => t.height === "plain" && x >= minX && x <= maxX
    );
  }

  // 작은 웅덩이 소량
  const puddleCount = 1 + Math.floor(rng() * 2);
  for (let i = 0; i < puddleCount; i += 1) {
    const px = minX + 1 + Math.floor(rng() * Math.max(1, maxX - minX - 1));
    const py = 2 + Math.floor(rng() * Math.max(1, height - 4));
    paintCluster(
      tiles,
      width,
      height,
      px,
      py,
      3 + Math.floor(rng() * 3),
      rng,
      (t) => {
        t.height = "water";
        t.isBush = false;
      },
      (t, x) => t.height === "plain" && x >= minX && x <= maxX
    );
  }

  // 매복용 수풀
  const bushCount = 5 + Math.floor(rng() * 4);
  for (let i = 0; i < bushCount; i += 1) {
    const bx = Math.max(3, minX - 1) + Math.floor(rng() * Math.max(1, maxX - minX + 3));
    const by = 1 + Math.floor(rng() * Math.max(1, height - 2));
    paintCluster(
      tiles,
      width,
      height,
      bx,
      by,
      2 + Math.floor(rng() * 3),
      rng,
      (t) => {
        if (t.height === "plain") t.isBush = true;
      },
      (t) => t.height === "plain"
    );
  }
}

function generateRiverPreset(tiles, width, height, rng) {
  let centerX = Math.floor(width / 2);
  const riverSpanByRow = new Array(height);

  // 중앙을 세로로 가로지르는 폭 2~3칸의 강
  for (let y = 0; y < height; y += 1) {
    if (y > 0 && rng() < 0.35) {
      centerX += rng() < 0.5 ? -1 : 1;
      const minCenter = Math.max(6, Math.floor(width * 0.38));
      const maxCenter = Math.min(width - 7, Math.floor(width * 0.62));
      centerX = Math.max(minCenter, Math.min(maxCenter, centerX));
    }
    const riverWidth = rng() < 0.45 ? 3 : 2;
    const startX = centerX - Math.floor(riverWidth / 2);
    riverSpanByRow[y] = { startX, endX: startX + riverWidth - 1 };

    for (let x = startX; x < startX + riverWidth; x += 1) {
      if (x >= 0 && x < width) {
        tiles[y][x].height = "water";
        tiles[y][x].isBush = false;
      }
    }
  }

  // 도하 가능한 다리/여울 2~3곳
  const bridgeCount = height >= 14 ? 3 : 2;
  const bridgeRows = [];
  for (let i = 0; i < bridgeCount; i += 1) {
    const baseRow = Math.floor(((i + 1) * height) / (bridgeCount + 1));
    const jitter = Math.floor(rng() * 2) - 1;
    const ry = Math.max(1, Math.min(height - 3, baseRow + jitter));
    bridgeRows.push(ry);
    for (let dy = 0; dy < 2; dy += 1) {
      const rowY = ry + dy;
      if (rowY >= height) continue;
      const span = riverSpanByRow[rowY];
      for (let x = span.startX - 1; x <= span.endX + 1; x += 1) {
        if (x >= 0 && x < width) {
          tiles[rowY][x].height = "plain";
          tiles[rowY][x].isBush = false;
        }
      }
    }
  }

  // 강안 방어용 low_obstacle & high_wall
  for (let y = 1; y < height - 1; y += 1) {
    const nearBridge = bridgeRows.some((by) => Math.abs(y - by) <= 1);
    const span = riverSpanByRow[y];
    const leftBank = span.startX - 2;
    const rightBank = span.endX + 2;

    if (!nearBridge && rng() < 0.28) {
      if (leftBank > 4 && tiles[y][leftBank].height === "plain") {
        tiles[y][leftBank].height = rng() < 0.3 ? "high_wall" : "low_obstacle";
      }
      if (rightBank < width - 5 && tiles[y][rightBank].height === "plain") {
        tiles[y][rightBank].height = rng() < 0.3 ? "high_wall" : "low_obstacle";
      }
    } else if (rng() < 0.22) {
      if (leftBank > 4 && tiles[y][leftBank].height === "plain") {
        tiles[y][leftBank].isBush = true;
      }
      if (rightBank < width - 5 && tiles[y][rightBank].height === "plain") {
        tiles[y][rightBank].isBush = true;
      }
    }
  }
}

function generateNavalPreset(tiles, width, height, rng) {
  // 좌우 함대 갑판 / 접안용 평지 거점 2~3줄 (육상 카드 선상 지원·상륙 교전 가능)
  const deckCols = Math.min(3, Math.max(2, Math.floor(width / 8)));
  for (let y = 1; y < height - 1; y += 1) {
    // 함대 사이 수로 1~2칸을 남겨 해상 유닛도 전개 용이
    const isChannel = y === Math.floor(height / 2);
    if (isChannel) continue;
    for (let x = 0; x < deckCols; x += 1) {
      tiles[y][x].height = "plain";
    }
    for (let x = width - deckCols; x < width; x += 1) {
      tiles[y][x].height = "plain";
    }
  }

  // 중앙 군도 (소규모 평지 상륙 섬 + 암초 low_obstacle + 절벽 high_wall)
  const islandCount = 2 + Math.floor(rng() * 2);
  const minX = Math.max(deckCols + 2, 5);
  const maxX = Math.min(width - deckCols - 3, width - 6);

  for (let i = 0; i < islandCount; i += 1) {
    const ix = minX + Math.floor(rng() * Math.max(1, maxX - minX + 1));
    const iy = 2 + Math.floor(rng() * Math.max(1, height - 4));
    paintCluster(
      tiles,
      width,
      height,
      ix,
      iy,
      3 + Math.floor(rng() * 3),
      rng,
      (t) => {
        t.height = "plain";
        if (rng() < 0.35) t.isBush = true;
      },
      (t, x) => x >= minX && x <= maxX
    );
  }

  // 암초 (low_obstacle) & 해상 바위/절벽 (high_wall)
  const reefCount = 6 + Math.floor(rng() * 4);
  for (let i = 0; i < reefCount; i += 1) {
    const rx = minX - 1 + Math.floor(rng() * Math.max(1, maxX - minX + 3));
    const ry = 1 + Math.floor(rng() * Math.max(1, height - 2));
    const isHigh = rng() < 0.25;
    paintCluster(
      tiles,
      width,
      height,
      rx,
      ry,
      isHigh ? 2 : 2 + Math.floor(rng() * 2),
      rng,
      (t) => {
        t.height = isHigh ? "high_wall" : "low_obstacle";
        t.isBush = false;
      },
      (t, x) => t.height === "water" && x >= deckCols + 1 && x <= width - deckCols - 2
    );
  }
}

// ---------- 시야(LOS) 레이캐스트 ----------

function hasLineOfSight(board, x0, y0, x1, y1, observerFlies) {
  if (observerFlies) return true;
  if (x0 === x1 && y0 === y1) return true;

  let cx = x0;
  let cy = y0;
  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;

  while (cx !== x1 || cy !== y1) {
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      cx += sx;
    }
    if (e2 < dx) {
      err += dx;
      cy += sy;
    }
    if (cx === x1 && cy === y1) return true;
    const tile = board.tiles[cy] && board.tiles[cy][cx];
    if (tile && tile.height === "high_wall") {
      return false;
    }
  }
  return true;
}

// ---------- 엔진 내부 상태 ----------

const state = {
  board: null,
  container: null,
  callbacks: {},
  mounted: false,
  mountedDims: { width: 0, height: 0 },

  // DOM 참조
  rootEl: null,
  toolbarEl: null,
  readoutEl: null,
  zoomLabelEl: null,
  fogBtnEl: null,
  viewportEl: null,
  stageEl: null,
  gridEl: null,
  svgEl: null,
  fxLayerEl: null,
  minimapCanvas: null,
  minimapCtx: null,
  tileEls: [],
  tileHashes: [],
  lastSvgHash: "",

  // 카메라
  camX: 0,
  camY: 0,
  zoom: 1,
  isPanning: false,
  panMoved: false,
  panStartClientX: 0,
  panStartClientY: 0,
  panStartCamX: 0,
  panStartCamY: 0,
  isMinimapDragging: false,

  // 스케줄러 & 정리 핸들
  rafId: 0,
  pendingTimers: new Set(),
  cleanupFns: [],
};

// ---------- 보드 상태 헬퍼 ----------

function isInBounds(board, x, y) {
  if (!board) return false;
  return (
    Number.isInteger(x) &&
    Number.isInteger(y) &&
    x >= 0 &&
    y >= 0 &&
    x < board.width &&
    y < board.height
  );
}

function getLivingAllyUnits(board) {
  if (!board || !Array.isArray(board.units)) return [];
  const list = [];
  for (let i = 0; i < board.units.length; i += 1) {
    const u = board.units[i];
    if (u && !u.isDead && (u.controlSide || u.side) === "ally") {
      list.push(u);
    }
  }
  return list;
}

function isUnitVisibleToAlly(board, unit) {
  if (!board || !unit || unit.isDead) return false;
  const control = unit.controlSide || unit.side;
  if (control === "ally") return true;
  if (!board.fogEnabled) return true;

  if (!isInBounds(board, unit.x, unit.y)) return false;
  const tile = board.tiles[unit.y][unit.x];
  if (!tile.visible) return false;

  if (tile.isBush) {
    if (unit.isDetected) return true;
    if (Array.isArray(unit.statuses)) {
      for (let i = 0; i < unit.statuses.length; i += 1) {
        const s = unit.statuses[i];
        const key = typeof s === "string" ? s : s && (s.id || s.type || s.name);
        if (key === "detected" || key === "감지") return true;
      }
    }
    const allies = getLivingAllyUnits(board);
    for (let i = 0; i < allies.length; i += 1) {
      const a = allies[i];
      const dist = Math.abs(a.x - unit.x) + Math.abs(a.y - unit.y);
      const detectRange = Number.isFinite(a.detectRange) ? Math.max(2, a.detectRange) : 2;
      if (dist <= detectRange) return true;
    }
    return false;
  }
  return true;
}

function computeFogOnBoard(board) {
  if (!board) return;
  const { width, height, tiles, fogEnabled } = board;

  if (!fogEnabled) {
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        tiles[y][x].visible = true;
        tiles[y][x].explored = true;
      }
    }
    return;
  }

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      tiles[y][x].visible = false;
    }
  }

  const allies = getLivingAllyUnits(board);
  if (allies.length === 0) {
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (tiles[y][x].deployZone === "ally") {
          tiles[y][x].visible = true;
          tiles[y][x].explored = true;
        }
      }
    }
    return;
  }

  for (let i = 0; i < allies.length; i += 1) {
    const unit = allies[i];
    if (!isInBounds(board, unit.x, unit.y)) continue;
    const vision = Math.max(1, Math.trunc(Number(unit.vision ?? 4)));
    const radiusSq = (vision + 0.35) * (vision + 0.35);
    const flies = unit.moveTrait === "fly";

    const minX = Math.max(0, unit.x - vision);
    const maxX = Math.min(width - 1, unit.x + vision);
    const minY = Math.max(0, unit.y - vision);
    const maxY = Math.min(height - 1, unit.y + vision);

    for (let ty = minY; ty <= maxY; ty += 1) {
      for (let tx = minX; tx <= maxX; tx += 1) {
        const dx = tx - unit.x;
        const dy = ty - unit.y;
        if (dx * dx + dy * dy > radiusSq) continue;
        if (tiles[ty][tx].visible) continue;
        if (hasLineOfSight(board, unit.x, unit.y, tx, ty, flies)) {
          tiles[ty][tx].visible = true;
          tiles[ty][tx].explored = true;
        }
      }
    }
  }
}

function buildStatusBadges(unit) {
  const badges = [];
  if (unit.radiation > 0) {
    badges.push({ text: `방${Math.round(unit.radiation)}`, kind: "rad" });
  }
  if (unit.mountedByUid || unit.ridingVehicleUid) {
    badges.push({ text: "승", kind: "mount" });
  }
  if (unit.chargingState) {
    const cur = unit.chargingState.chargedTurns;
    const max = unit.chargingState.maxTurns ?? unit.chargingState.totalTurns;
    badges.push({
      text: cur !== undefined && max ? `충${cur}/${max}` : unit.chargingState.ready ? "장전" : `충${unit.chargingState.turnsLeft}`,
      kind: "mount",
    });
  }
  if (Array.isArray(unit.statuses)) {
    for (let i = 0; i < unit.statuses.length && badges.length < 4; i += 1) {
      const s = unit.statuses[i];
      if (!s) continue;
      const rawKey = typeof s === "string" ? s : s.ccType || s.type || s.id || s.name || "";
      const norm = String(rawKey).toLowerCase();
      const mapped = STATUS_TAG_MAP[norm] || String(rawKey).slice(0, 2);
      if (!mapped) continue;
      if (badges.some((b) => b.text === mapped)) continue;
      const kind = norm.includes("rad") || norm.includes("infect") ? "rad" : "cc";
      const label = Number(s?.stacks) > 1 ? `${mapped}${s.stacks}` : mapped;
      badges.push({ text: label, kind });
    }
  }
  return badges;
}

function computeUnitHash(unit) {
  if (!unit) return "";
  const hp = Math.round(unit.hp ?? (unit.stats ? unit.stats.hp : 0));
  const maxHp = Math.round(unit.maxHp ?? (unit.stats ? unit.stats.maxHp : 1));
  const arm = Math.round(unit.armor || 0);
  const maxArm = Math.round(unit.maxArmor || 0);
  const rad = Math.round(unit.radiation || 0);
  const st = Array.isArray(unit.statuses)
    ? unit.statuses
        .map((s) => (typeof s === "string" ? s : `${s.type || s.id || s.name || ""}:${s.turnsLeft ?? s.remainingTurns ?? s.remainingTicks ?? ""}`))
        .join(",")
    : "";
  return [
    unit.uid,
    unit.side,
    unit.controlSide,
    unit.name,
    unit.unitClass,
    unit.imageUrl || "",
    unit.isPixelArt ? 1 : 0,
    hp,
    maxHp,
    arm,
    maxArm,
    rad,
    unit.isSkillCard ? 1 : 0,
    unit.isCommander ? 1 : 0,
    unit.hasStats === false ? 0 : 1,
    unit.mountedByUid || "",
    unit.ridingVehicleUid || "",
    unit.chargingState ? `${unit.chargingState.ready ? "R" : "C"}${unit.chargingState.chargedTurns ?? 0}/${unit.chargingState.maxTurns ?? unit.chargingState.turnsLeft}` : "",
    st,
  ].join("|");
}

function buildUnitInnerHtml(unit) {
  const sideClass = unit.side === "enemy" ? "side-enemy" : "side-ally";
  const infectedClass =
    unit.controlSide && unit.controlSide !== unit.side ? " is-infected" : "";
  const hp = Math.max(0, Number(unit.hp ?? unit.stats?.hp ?? 0));
  const maxHp = Math.max(1, Number(unit.maxHp ?? unit.stats?.maxHp ?? 1));
  const hpPct = Math.max(0, Math.min(100, (hp / maxHp) * 100));

  const armor = Math.max(0, Number(unit.armor ?? 0));
  const maxArmor = Math.max(armor, Number(unit.maxArmor ?? 0), 1);
  const armorPct = armor > 0 ? Math.max(0, Math.min(100, (armor / maxArmor) * 100)) : 0;

  const clsAbbr = CLASS_ABBR[unit.unitClass] || "유";
  const shortName = escapeHtml(String(unit.name || "유닛").slice(0, 2));

  const mediaHtml = unit.imageUrl
    ? `<img class="tm-unit-img${unit.isPixelArt ? " pixel-art" : ""}" src="${escapeHtml(
        unit.imageUrl
      )}" alt="${shortName}" draggable="false" />`
    : `<div class="tm-unit-abbr"><span class="tm-unit-cls">${clsAbbr}</span><span class="tm-unit-name">${shortName}</span></div>`;

  const skHtml = unit.isSkillCard ? `<span class="tm-sk-badge">SK</span>` : "";
  const cmdHtml = unit.isCommander ? `<span class="tm-cmd-badge" title="사령관">👑</span>` : "";
  const isStatlessSkillCard = unit.isSkillCard && unit.hasStats === false;

  const badges = buildStatusBadges(unit);
  const statusHtml =
    badges.length > 0
      ? `<div class="tm-status-row">${badges
          .map((b) => `<span class="tm-status-tag kind-${b.kind}">${escapeHtml(b.text)}</span>`)
          .join("")}</div>`
      : "";

  const armorBarHtml =
    !isStatlessSkillCard && armor > 0
      ? `<div class="tm-bar-track"><div class="tm-bar-armor" style="width:${armorPct.toFixed(1)}%"></div></div>`
      : "";

  const barsHtml = isStatlessSkillCard
    ? `<div class="tm-bars" style="text-align:center;font-size:9px;font-weight:800;color:#67e8f9;background:rgba(8,47,73,0.85);border-radius:3px;padding:1px 0;">무적</div>`
    : `<div class="tm-bars">` +
      `<div class="tm-bar-track"><div class="tm-bar-hp" style="width:${hpPct.toFixed(1)}%"></div></div>` +
      armorBarHtml +
      `</div>`;

  return (
    `<div class="tm-unit ${sideClass}${infectedClass}" data-uid="${escapeHtml(unit.uid)}">` +
    statusHtml +
    cmdHtml +
    skHtml +
    mediaHtml +
    barsHtml +
    `</div>`
  );
}

// ---------- 카메라 & 미니맵 ----------

function applyCameraTransform() {
  if (!state.stageEl) return;
  state.stageEl.style.transform = `translate3d(${Math.round(state.camX)}px, ${Math.round(
    state.camY
  )}px, 0) scale(${state.zoom})`;
  if (state.zoomLabelEl) {
    state.zoomLabelEl.textContent = `${Math.round(state.zoom * 100)}%`;
  }
  drawMinimap();
}

function centerCameraOnTile(x, y) {
  if (!state.viewportEl || !state.board) return;
  const vw = state.viewportEl.clientWidth || 640;
  const vh = state.viewportEl.clientHeight || 420;
  const targetPxX = (x + 0.5) * TILE_SIZE;
  const targetPxY = (y + 0.5) * TILE_SIZE;
  state.camX = vw / 2 - targetPxX * state.zoom;
  state.camY = vh / 2 - targetPxY * state.zoom;
  applyCameraTransform();
}

function centerBoard() {
  if (!state.board) return;
  centerCameraOnTile((state.board.width - 1) / 2, (state.board.height - 1) / 2);
}

function zoomAtViewportPoint(nextZoom, vpX, vpY) {
  const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoom));
  if (Math.abs(clamped - state.zoom) < 0.001) return;
  const worldX = (vpX - state.camX) / state.zoom;
  const worldY = (vpY - state.camY) / state.zoom;
  state.zoom = clamped;
  state.camX = vpX - worldX * state.zoom;
  state.camY = vpY - worldY * state.zoom;
  applyCameraTransform();
}

function drawMinimap() {
  if (!state.minimapCanvas || !state.minimapCtx || !state.board) return;
  const board = state.board;
  const ctx = state.minimapCtx;
  const scale = 6;
  const w = board.width * scale;
  const h = board.height * scale;

  if (state.minimapCanvas.width !== w || state.minimapCanvas.height !== h) {
    state.minimapCanvas.width = w;
    state.minimapCanvas.height = h;
  }

  for (let y = 0; y < board.height; y += 1) {
    for (let x = 0; x < board.width; x += 1) {
      const tile = board.tiles[y][x];
      let fill = "#1c222a";
      if (board.fogEnabled && !tile.visible) {
        fill = tile.explored ? "#12161b" : "#0b0e12";
      } else if (tile.height === "water") {
        fill = "#193247";
      } else if (tile.height === "low_obstacle") {
        fill = "#3a404a";
      } else if (tile.height === "high_wall") {
        fill = "#596372";
      }
      ctx.fillStyle = fill;
      ctx.fillRect(x * scale, y * scale, scale, scale);

      if ((!board.fogEnabled || tile.visible) && tile.isBush) {
        ctx.fillStyle = "#2ea043";
        ctx.fillRect(x * scale + 1, y * scale + 1, scale - 2, scale - 2);
      }
      if ((!board.fogEnabled || tile.visible) && tile.zone) {
        const zm = ZONE_META[tile.zone.type] || ZONE_META.custom;
        ctx.fillStyle = zm.color;
        ctx.fillRect(x * scale + 2, y * scale + 2, scale - 4, scale - 4);
      }
    }
  }

  for (let i = 0; i < board.units.length; i += 1) {
    const u = board.units[i];
    if (!isUnitVisibleToAlly(board, u)) continue;
    const infected = u.controlSide && u.controlSide !== u.side;
    ctx.fillStyle = infected ? "#8957e5" : u.side === "ally" ? "#3b82f6" : "#d9534f";
    ctx.fillRect(u.x * scale + 1, u.y * scale + 1, scale - 2, scale - 2);
  }

  if (state.viewportEl) {
    const vw = state.viewportEl.clientWidth || 0;
    const vh = state.viewportEl.clientHeight || 0;
    if (vw > 0 && vh > 0) {
      const rx = (-state.camX / state.zoom / TILE_SIZE) * scale;
      const ry = (-state.camY / state.zoom / TILE_SIZE) * scale;
      const rw = (vw / state.zoom / TILE_SIZE) * scale;
      const rh = (vh / state.zoom / TILE_SIZE) * scale;
      ctx.strokeStyle = "#c9a227";
      ctx.lineWidth = 1;
      ctx.strokeRect(rx + 0.5, ry + 0.5, rw, rh);
    }
  }
}

// ---------- SVG 오버레이 렌더링 ----------

function renderSvgOverlay(board) {
  if (!state.svgEl || !board) return;
  const path = board.highlights?.pathPreview || [];
  const links = board.hookLinks || [];

  const pathHash = path.map((p) => `${p.x},${p.y}`).join(";");
  const linkHash = links
    .map((l) => {
      const a = TacticalMapAPI.getUnitByUid(l.fromUid);
      const b = TacticalMapAPI.getUnitByUid(l.toUid);
      const ax = a && !a.isDead ? `${a.x},${a.y}` : "x";
      const bx = b && !b.isDead ? `${b.x},${b.y}` : "x";
      return `${l.fromUid}-${l.toUid}-${l.turnsLeft ?? ""}-${ax}-${bx}`;
    })
    .join(";");
  const fullHash = `${pathHash}|${linkHash}|${board.fogEnabled ? 1 : 0}`;
  if (fullHash === state.lastSvgHash) return;
  state.lastSvgHash = fullHash;

  let staticLayer = state.svgEl.querySelector("g[data-layer='static']");
  if (!staticLayer) {
    staticLayer = document.createElementNS(SVG_NS, "g");
    staticLayer.setAttribute("data-layer", "static");
    state.svgEl.insertBefore(staticLayer, state.svgEl.firstChild);
  }
  staticLayer.innerHTML = "";

  // 이동 경로 미리보기 라인
  if (path.length >= 2) {
    const points = path
      .map((p) => `${(p.x + 0.5) * TILE_SIZE},${(p.y + 0.5) * TILE_SIZE}`)
      .join(" ");
    const poly = document.createElementNS(SVG_NS, "polyline");
    poly.setAttribute("points", points);
    poly.setAttribute("fill", "none");
    poly.setAttribute("stroke", "#c9a227");
    poly.setAttribute("stroke-width", "2.5");
    poly.setAttribute("stroke-dasharray", "6 4");
    poly.setAttribute("stroke-linecap", "round");
    poly.setAttribute("stroke-linejoin", "round");
    staticLayer.appendChild(poly);

    const last = path[path.length - 1];
    const dot = document.createElementNS(SVG_NS, "circle");
    dot.setAttribute("cx", String((last.x + 0.5) * TILE_SIZE));
    dot.setAttribute("cy", String((last.y + 0.5) * TILE_SIZE));
    dot.setAttribute("r", "4");
    dot.setAttribute("fill", "#c9a227");
    staticLayer.appendChild(dot);
  }

  // 후킹 연결선
  for (let i = 0; i < links.length; i += 1) {
    const link = links[i];
    const fromU = TacticalMapAPI.getUnitByUid(link.fromUid);
    const toU = TacticalMapAPI.getUnitByUid(link.toUid);
    if (!fromU || !toU || fromU.isDead || toU.isDead) continue;
    if (!isUnitVisibleToAlly(board, fromU) && !isUnitVisibleToAlly(board, toU)) continue;

    const x1 = (fromU.x + 0.5) * TILE_SIZE;
    const y1 = (fromU.y + 0.5) * TILE_SIZE;
    const x2 = (toU.x + 0.5) * TILE_SIZE;
    const y2 = (toU.y + 0.5) * TILE_SIZE;

    const line = document.createElementNS(SVG_NS, "line");
    line.setAttribute("x1", String(x1));
    line.setAttribute("y1", String(y1));
    line.setAttribute("x2", String(x2));
    line.setAttribute("y2", String(y2));
    line.setAttribute("stroke", "#8957e5");
    line.setAttribute("stroke-width", "2.5");
    line.setAttribute("stroke-dasharray", "5 4");
    staticLayer.appendChild(line);

    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    const rect = document.createElementNS(SVG_NS, "rect");
    rect.setAttribute("x", String(mx - 14));
    rect.setAttribute("y", String(my - 8));
    rect.setAttribute("width", "28");
    rect.setAttribute("height", "16");
    rect.setAttribute("rx", "3");
    rect.setAttribute("fill", "#111418");
    rect.setAttribute("stroke", "#c9a227");
    rect.setAttribute("stroke-width", "1");
    staticLayer.appendChild(rect);

    const label = document.createElementNS(SVG_NS, "text");
    label.setAttribute("x", String(mx));
    label.setAttribute("y", String(my + 3.5));
    label.setAttribute("text-anchor", "middle");
    label.setAttribute("fill", "#e3c15b");
    label.setAttribute("font-size", "10");
    label.setAttribute("font-weight", "700");
    label.textContent = `훅${link.turnsLeft != null ? link.turnsLeft : ""}`;
    staticLayer.appendChild(label);
  }
}

// ---------- Dirty-Diff DOM 렌더링 ----------

function buildGridDom(board) {
  if (!state.gridEl || !state.svgEl || !board) return;
  const totalPxW = board.width * TILE_SIZE;
  const totalPxH = board.height * TILE_SIZE;

  state.gridEl.style.gridTemplateColumns = `repeat(${board.width}, ${TILE_SIZE}px)`;
  state.gridEl.style.gridTemplateRows = `repeat(${board.height}, ${TILE_SIZE}px)`;
  state.gridEl.style.width = `${totalPxW}px`;
  state.gridEl.style.height = `${totalPxH}px`;

  state.svgEl.setAttribute("width", String(totalPxW));
  state.svgEl.setAttribute("height", String(totalPxH));
  state.svgEl.setAttribute("viewBox", `0 0 ${totalPxW} ${totalPxH}`);
  state.svgEl.innerHTML = "";
  state.lastSvgHash = "";

  const frag = document.createDocumentFragment();
  const total = board.width * board.height;
  state.tileEls = new Array(total);
  state.tileHashes = new Array(total);

  for (let y = 0; y < board.height; y += 1) {
    for (let x = 0; x < board.width; x += 1) {
      const idx = y * board.width + x;
      const el = document.createElement("div");
      el.className = "tm-tile h-plain";
      el.dataset.x = String(x);
      el.dataset.y = String(y);
      frag.appendChild(el);
      state.tileEls[idx] = el;
      state.tileHashes[idx] = "";
    }
  }

  state.gridEl.innerHTML = "";
  state.gridEl.appendChild(frag);
  state.mountedDims = { width: board.width, height: board.height };
}

function flushRenderNow() {
  state.rafId = 0;
  if (!state.mounted || !state.board) return;
  const board = state.board;

  if (
    state.mountedDims.width !== board.width ||
    state.mountedDims.height !== board.height
  ) {
    buildGridDom(board);
  }

  // 좌표별 생존 유닛 인덱스 (O(U))
  const unitMap = new Map();
  for (let i = 0; i < board.units.length; i += 1) {
    const u = board.units[i];
    if (u && !u.isDead && isUnitVisibleToAlly(board, u)) {
      unitMap.set(coordKey(u.x, u.y), u);
    }
  }

  const hl = board.highlights || {};
  const pathSet = new Set();
  if (Array.isArray(hl.pathPreview)) {
    for (let i = 0; i < hl.pathPreview.length; i += 1) {
      pathSet.add(coordKey(hl.pathPreview[i].x, hl.pathPreview[i].y));
    }
  }

  const selTile = board.selectedTile;
  const selUnit = board.selectedUnitUid
    ? TacticalMapAPI.getUnitByUid(board.selectedUnitUid)
    : null;
  const selUnitKey =
    selUnit && !selUnit.isDead ? coordKey(selUnit.x, selUnit.y) : "";

  const projMap = new Map();
  if (Array.isArray(board.flyingProjectiles)) {
    for (let i = 0; i < board.flyingProjectiles.length; i += 1) {
      const fp = board.flyingProjectiles[i];
      if (!fp || fp.resolved) continue;
      const pk = coordKey(fp.curX, fp.curY);
      if (!projMap.has(pk)) projMap.set(pk, []);
      projMap.get(pk).push(fp);
    }
  }

  let anyTileDirty = false;

  for (let y = 0; y < board.height; y += 1) {
    const row = board.tiles[y];
    for (let x = 0; x < board.width; x += 1) {
      const idx = y * board.width + x;
      const tile = row[x];
      const key = coordKey(x, y);
      const unit = unitMap.get(key) || null;
      const projsHere = projMap.get(key) || null;

      const visState = !board.fogEnabled || tile.visible
        ? "v"
        : tile.explored
          ? "e"
          : "h";

      const isMov = hl.movable && hl.movable.has(key) ? 1 : 0;
      const isAtk = hl.attackable && hl.attackable.has(key) ? 1 : 0;
      const isDeadzone = hl.deadzone && hl.deadzone.has(key) ? 1 : 0;
      const isQuickEnemy = hl.quickEnemy && hl.quickEnemy.has(key) ? 1 : 0;
      const isAoe = hl.aoePreview && hl.aoePreview.has(key) ? 1 : 0;
      const isDep = hl.deployable && hl.deployable.has(key) ? 1 : 0;
      const isPath = pathSet.has(key) ? 1 : 0;
      const isSel =
        (selTile && selTile.x === x && selTile.y === y) || selUnitKey === key
          ? 1
          : 0;

      const zoneKey =
        tile.zone && visState === "v"
          ? `${tile.zone.type}:${tile.zone.turnsLeft}:${tile.zone.name || ""}`
          : "";
      const portalKey =
        tile.portal && visState === "v"
          ? `${tile.portal.pairId}:${tile.portal.label}:${tile.portal.turnsLeft}`
          : "";
      const projHash = projsHere ? projsHere.map((fp) => `${fp.id}:${fp.pathIndex}:${fp.speed}`).join(",") : "";
      const unitHash = unit ? computeUnitHash(unit) : "";

      const hash = `${tile.height}|${tile.isBush ? 1 : 0}|${
        tile.deployZone || ""
      }|${visState}|${isMov}${isAtk}${isDeadzone}${isQuickEnemy}${isAoe}${isDep}${isPath}${isSel}|${zoneKey}|${portalKey}|${projHash}|${unitHash}`;

      if (hash === state.tileHashes[idx]) continue;
      state.tileHashes[idx] = hash;
      anyTileDirty = true;

      const el = state.tileEls[idx];
      let cls = `tm-tile h-${tile.height}`;
      if (tile.deployZone === "ally") cls += " deploy-ally";
      else if (tile.deployZone === "enemy") cls += " deploy-enemy";
      if (tile.isBush && visState === "v") cls += " is-bush";
      if (visState === "h") cls += " fog-hidden";
      else if (visState === "e") cls += " fog-explored";
      if (isMov) cls += " hl-movable";
      if (isAtk) cls += " hl-attackable";
      if (isDeadzone) cls += " hl-deadzone";
      if (isQuickEnemy) cls += " hl-quick-enemy";
      if (isAoe) cls += " hl-aoe";
      if (isDep) cls += " hl-deployable";
      if (isPath) cls += " hl-path";
      if (isSel) cls += " is-selected";
      el.className = cls;

      let inner = "";
      if (tile.zone && visState === "v") {
        const zm = ZONE_META[tile.zone.type] || ZONE_META.custom;
        inner +=
          `<div class="tm-zone-badge" style="border-color:${zm.color};background:${zm.color}22">` +
          `<span class="tm-zone-label" style="color:${zm.color}">${zm.label}${
            tile.zone.turnsLeft ?? ""
          }</span></div>`;
      }
      if (tile.portal && visState === "v") {
        const pColor = tile.portal.label === "A" ? "#38bdf8" : "#c084fc";
        inner +=
          `<div class="tm-portal-badge" style="position:absolute;inset:2px;border:2px dashed ${pColor};border-radius:6px;background:${pColor}22;display:flex;align-items:flex-end;justify-content:flex-start;padding:1px 3px;pointer-events:none;z-index:2;box-shadow:inset 0 0 10px ${pColor}55;">` +
          `<span style="font-size:9px;font-weight:800;color:${pColor};text-shadow:0 1px 2px #000;">🌀${tile.portal.label}${tile.portal.turnsLeft ?? ""}</span></div>`;
      }
      if (unit) {
        inner += buildUnitInnerHtml(unit);
      }
      if (projsHere && visState === "v") {
        const fp = projsHere[0];
        inner += `<div style="position:absolute;top:2px;right:2px;z-index:6;padding:1px 4px;border-radius:999px;font-size:10px;font-weight:800;background:${fp.color || "#f59e0b"};color:#0b0f16;box-shadow:0 0 8px ${fp.color || "#f59e0b"};pointer-events:none;">🚀${projsHere.length > 1 ? `×${projsHere.length}` : fp.speed}</div>`;
      }
      el.innerHTML = inner;
    }
  }

  if (state.fogBtnEl) {
    state.fogBtnEl.classList.toggle("is-active", Boolean(board.fogEnabled));
    state.fogBtnEl.textContent = board.fogEnabled ? "시야 ON" : "시야 OFF";
  }

  renderSvgOverlay(board);
  if (anyTileDirty) {
    drawMinimap();
  }
}

function scheduleRender() {
  if (!state.mounted) return;
  if (state.rafId) return;
  if (typeof requestAnimationFrame === "function") {
    state.rafId = requestAnimationFrame(flushRenderNow);
  } else {
    flushRenderNow();
  }
}

// ---------- 이벤트 바인딩 ----------

function getTileFromEventTarget(target) {
  if (!target || !state.board) return null;
  const tileEl = target.closest ? target.closest(".tm-tile") : null;
  if (!tileEl) return null;
  const x = Number(tileEl.dataset.x);
  const y = Number(tileEl.dataset.y);
  if (!isInBounds(state.board, x, y)) return null;
  const tile = state.board.tiles[y][x];
  const rawUnit = TacticalMapAPI.getUnitAt(x, y);
  const unit = rawUnit && isUnitVisibleToAlly(state.board, rawUnit) ? rawUnit : null;
  return { x, y, tile, unit, board: state.board };
}

function updateReadout(info) {
  if (!state.readoutEl) return;
  if (!info) {
    state.readoutEl.textContent = "타일을 선택하세요";
    return;
  }
  const { x, y, tile, unit, board } = info;
  if (board.fogEnabled && !tile.visible) {
    state.readoutEl.textContent = `X:${String(x).padStart(2, "0")} Y:${String(y).padStart(
      2,
      "0"
    )} | 미확인 구역`;
    return;
  }
  const parts = [
    `X:${String(x).padStart(2, "0")} Y:${String(y).padStart(2, "0")}`,
    TERRAIN_LABELS[tile.height] || tile.height,
  ];
  if (tile.isBush) parts.push("수풀(은신)");
  if (tile.zone) {
    const zm = ZONE_META[tile.zone.type] || ZONE_META.custom;
    parts.push(`${tile.zone.name || zm.name}(${tile.zone.turnsLeft}T)`);
  }
  if (unit) {
    const hp = Math.round(unit.hp ?? unit.stats?.hp ?? 0);
    const maxHp = Math.round(unit.maxHp ?? unit.stats?.maxHp ?? 1);
    const arm = Math.round(unit.armor ?? 0);
    parts.push(
      `${unit.name} HP ${hp}/${maxHp}` + (arm > 0 ? ` · 실드 ${arm}` : "")
    );
  }
  state.readoutEl.textContent = parts.join(" | ");
}

function bindEvents() {
  const addListener = (target, type, fn, opts) => {
    target.addEventListener(type, fn, opts);
    state.cleanupFns.push(() => target.removeEventListener(type, fn, opts));
  };

  // 마우스 팬 & 클릭
  addListener(state.viewportEl, "mousedown", (e) => {
    if (e.button !== 0 && e.button !== 1) return;
    state.isPanning = true;
    state.panMoved = false;
    state.panStartClientX = e.clientX;
    state.panStartClientY = e.clientY;
    state.panStartCamX = state.camX;
    state.panStartCamY = state.camY;
  });

  addListener(window, "mousemove", (e) => {
    if (state.isPanning) {
      const dx = e.clientX - state.panStartClientX;
      const dy = e.clientY - state.panStartClientY;
      if (!state.panMoved && Math.hypot(dx, dy) > 5) {
        state.panMoved = true;
        if (state.viewportEl) state.viewportEl.classList.add("is-dragging");
      }
      if (state.panMoved) {
        state.camX = state.panStartCamX + dx;
        state.camY = state.panStartCamY + dy;
        applyCameraTransform();
      }
    }
    if (state.isMinimapDragging) {
      panFromMinimapEvent(e);
    }
  });

  addListener(window, "mouseup", () => {
    if (state.isPanning) {
      state.isPanning = false;
      if (state.viewportEl) state.viewportEl.classList.remove("is-dragging");
      if (state.panMoved) {
        setTimeout(() => {
          state.panMoved = false;
        }, 0);
      }
    }
    state.isMinimapDragging = false;
  });

  // 터치 팬
  addListener(
    state.viewportEl,
    "touchstart",
    (e) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      state.isPanning = true;
      state.panMoved = false;
      state.panStartClientX = t.clientX;
      state.panStartClientY = t.clientY;
      state.panStartCamX = state.camX;
      state.panStartCamY = state.camY;
    },
    { passive: true }
  );

  addListener(
    state.viewportEl,
    "touchmove",
    (e) => {
      if (!state.isPanning || e.touches.length !== 1) return;
      const t = e.touches[0];
      const dx = t.clientX - state.panStartClientX;
      const dy = t.clientY - state.panStartClientY;
      if (!state.panMoved && Math.hypot(dx, dy) > 6) {
        state.panMoved = true;
      }
      if (state.panMoved) {
        state.camX = state.panStartCamX + dx;
        state.camY = state.panStartCamY + dy;
        applyCameraTransform();
      }
    },
    { passive: true }
  );

  addListener(
    state.viewportEl,
    "touchend",
    () => {
      state.isPanning = false;
      if (state.panMoved) {
        setTimeout(() => {
          state.panMoved = false;
        }, 0);
      }
    },
    { passive: true }
  );

  // 휠 줌
  addListener(
    state.viewportEl,
    "wheel",
    (e) => {
      e.preventDefault();
      const rect = state.viewportEl.getBoundingClientRect();
      const vpX = e.clientX - rect.left;
      const vpY = e.clientY - rect.top;
      const delta = e.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP;
      zoomAtViewportPoint(state.zoom + delta, vpX, vpY);
    },
    { passive: false }
  );

  // 타일 클릭 / 호버 / 우클릭
  addListener(state.gridEl, "click", (e) => {
    if (state.panMoved) {
      state.panMoved = false;
      return;
    }
    const info = getTileFromEventTarget(e.target);
    if (!info) return;
    if (info.unit && typeof state.callbacks.onUnitClick === "function") {
      state.callbacks.onUnitClick(info);
    } else if (typeof state.callbacks.onTileClick === "function") {
      state.callbacks.onTileClick(info);
    }
  });

  addListener(state.gridEl, "contextmenu", (e) => {
    e.preventDefault();
    const info = getTileFromEventTarget(e.target);
    if (!info) return;
    if (typeof state.callbacks.onTileRightClick === "function") {
      state.callbacks.onTileRightClick(info);
    }
  });

  let lastHoverKey = "";
  addListener(state.gridEl, "mousemove", (e) => {
    if (state.isPanning && state.panMoved) return;
    const info = getTileFromEventTarget(e.target);
    if (!info) return;
    const key = coordKey(info.x, info.y);
    if (key === lastHoverKey) return;
    lastHoverKey = key;
    updateReadout(info);
    if (typeof state.callbacks.onTileHover === "function") {
      state.callbacks.onTileHover(info);
    }
  });

  // 미니맵 클릭/드래그
  function panFromMinimapEvent(e) {
    if (!state.minimapCanvas || !state.board) return;
    const rect = state.minimapCanvas.getBoundingClientRect();
    const rx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const ry = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    centerCameraOnTile(rx * state.board.width - 0.5, ry * state.board.height - 0.5);
  }

  addListener(state.minimapCanvas, "mousedown", (e) => {
    e.stopPropagation();
    state.isMinimapDragging = true;
    panFromMinimapEvent(e);
  });

  addListener(window, "resize", () => {
    drawMinimap();
  });
}

// ---------- 공용 API 구현 ----------

const TacticalMapAPI = {
  createBoardState({
    combatType = "land",
    terrain = null,
    width = 24,
    height = 16,
    seed = null,
    fogEnabled = true,
  } = {}) {
    const w = Math.max(8, Math.min(64, Math.trunc(Number(width) || 24)));
    const h = Math.max(8, Math.min(48, Math.trunc(Number(height) || 16)));
    const resolvedType = resolveCombatType(combatType, terrain);
    const resolvedSeed =
      seed != null ? String(seed) : `tm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const rng = createPrng(resolvedSeed);

    const baseHeight = resolvedType === "naval" ? "water" : "plain";
    const tiles = createEmptyTiles(w, h, baseHeight);

    if (resolvedType === "river") {
      generateRiverPreset(tiles, w, h, rng);
    } else if (resolvedType === "naval") {
      generateNavalPreset(tiles, w, h, rng);
    } else {
      generateLandPreset(tiles, w, h, rng);
    }

    const board = {
      width: w,
      height: h,
      combatType: resolvedType,
      terrain: terrain || resolvedType,
      seed: resolvedSeed,
      fogEnabled: Boolean(fogEnabled),
      tiles,
      units: [],
      graveyard: [],
      highlights: {
        movable: new Set(),
        attackable: new Set(),
        deadzone: new Set(),
        aoePreview: new Set(),
        deployable: new Set(),
        pathPreview: [],
      },
      hookLinks: [],
      selectedTile: null,
      selectedUnitUid: null,
      meta: {
        tileSize: TILE_SIZE,
        createdAt: Date.now(),
      },
    };

    computeFogOnBoard(board);
    return board;
  },

  mountBoard(container, boardState, callbacks = {}) {
    if (!container) {
      throw new Error("TacticalMapAPI.mountBoard: 유효한 container 요소가 필요합니다.");
    }
    if (state.mounted) {
      TacticalMapAPI.unmountBoard();
    }

    injectStylesOnce();
    state.container = container;
    state.board = boardState || TacticalMapAPI.createBoardState();
    state.callbacks = callbacks || {};
    state.mounted = true;
    state.zoom = 1;

    container.innerHTML = "";

    const rootEl = document.createElement("div");
    rootEl.className = "tm-root";

    // 상단 툴바
    const toolbarEl = document.createElement("div");
    toolbarEl.className = "tm-toolbar";

    const leftGroup = document.createElement("div");
    leftGroup.className = "tm-toolbar-group";

    const btnZoomOut = document.createElement("button");
    btnZoomOut.type = "button";
    btnZoomOut.className = "tm-btn";
    btnZoomOut.textContent = "-";
    btnZoomOut.addEventListener("click", () => {
      const vw = state.viewportEl ? state.viewportEl.clientWidth : 640;
      const vh = state.viewportEl ? state.viewportEl.clientHeight : 420;
      zoomAtViewportPoint(state.zoom - ZOOM_STEP, vw / 2, vh / 2);
    });

    const btnZoomReset = document.createElement("button");
    btnZoomReset.type = "button";
    btnZoomReset.className = "tm-btn";
    btnZoomReset.textContent = "100%";
    btnZoomReset.addEventListener("click", () => {
      const vw = state.viewportEl ? state.viewportEl.clientWidth : 640;
      const vh = state.viewportEl ? state.viewportEl.clientHeight : 420;
      zoomAtViewportPoint(1, vw / 2, vh / 2);
    });

    const btnZoomIn = document.createElement("button");
    btnZoomIn.type = "button";
    btnZoomIn.className = "tm-btn";
    btnZoomIn.textContent = "+";
    btnZoomIn.addEventListener("click", () => {
      const vw = state.viewportEl ? state.viewportEl.clientWidth : 640;
      const vh = state.viewportEl ? state.viewportEl.clientHeight : 420;
      zoomAtViewportPoint(state.zoom + ZOOM_STEP, vw / 2, vh / 2);
    });

    const btnCenter = document.createElement("button");
    btnCenter.type = "button";
    btnCenter.className = "tm-btn";
    btnCenter.textContent = "중앙 정렬";
    btnCenter.addEventListener("click", () => centerBoard());

    const btnFog = document.createElement("button");
    btnFog.type = "button";
    btnFog.className = "tm-btn";
    btnFog.addEventListener("click", () => {
      if (!state.board) return;
      TacticalMapAPI.setFogEnabled(!state.board.fogEnabled);
    });

    leftGroup.append(btnZoomOut, btnZoomReset, btnZoomIn, btnCenter, btnFog);

    const readoutEl = document.createElement("div");
    readoutEl.className = "tm-readout";
    readoutEl.textContent = "타일을 선택하세요";

    toolbarEl.append(leftGroup, readoutEl);

    // 뷰포트 & 스테이지
    const viewportEl = document.createElement("div");
    viewportEl.className = "tm-viewport";

    const stageEl = document.createElement("div");
    stageEl.className = "tm-stage";

    const gridEl = document.createElement("div");
    gridEl.className = "tm-grid";

    const svgEl = document.createElementNS(SVG_NS, "svg");
    svgEl.setAttribute("class", "tm-svg-overlay");

    const fxLayerEl = document.createElement("div");
    fxLayerEl.className = "tm-fx-layer";

    stageEl.append(gridEl, svgEl, fxLayerEl);

    // 미니맵
    const minimapWrap = document.createElement("div");
    minimapWrap.className = "tm-minimap-wrap";
    const minimapCanvas = document.createElement("canvas");
    minimapCanvas.className = "tm-minimap";
    minimapWrap.appendChild(minimapCanvas);

    viewportEl.append(stageEl, minimapWrap);
    rootEl.append(toolbarEl, viewportEl);
    container.appendChild(rootEl);

    state.rootEl = rootEl;
    state.toolbarEl = toolbarEl;
    state.readoutEl = readoutEl;
    state.zoomLabelEl = btnZoomReset;
    state.fogBtnEl = btnFog;
    state.viewportEl = viewportEl;
    state.stageEl = stageEl;
    state.gridEl = gridEl;
    state.svgEl = svgEl;
    state.fxLayerEl = fxLayerEl;
    state.minimapCanvas = minimapCanvas;
    state.minimapCtx = minimapCanvas.getContext("2d");

    buildGridDom(state.board);
    bindEvents();
    computeFogOnBoard(state.board);
    centerBoard();
    flushRenderNow();

    return TacticalMapAPI;
  },

  unmountBoard() {
    if (state.rafId && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(state.rafId);
    }
    state.rafId = 0;

    state.pendingTimers.forEach((id) => clearTimeout(id));
    state.pendingTimers.clear();

    for (let i = 0; i < state.cleanupFns.length; i += 1) {
      state.cleanupFns[i]();
    }
    state.cleanupFns = [];

    if (state.container) {
      state.container.innerHTML = "";
    }

    state.container = null;
    state.callbacks = {};
    state.mounted = false;
    state.mountedDims = { width: 0, height: 0 };
    state.rootEl = null;
    state.toolbarEl = null;
    state.readoutEl = null;
    state.zoomLabelEl = null;
    state.fogBtnEl = null;
    state.viewportEl = null;
    state.stageEl = null;
    state.gridEl = null;
    state.svgEl = null;
    state.fxLayerEl = null;
    state.minimapCanvas = null;
    state.minimapCtx = null;
    state.tileEls = [];
    state.tileHashes = [];
    state.lastSvgHash = "";
  },

  getBoardState() {
    return state.board;
  },

  setBoardState(nextState) {
    state.board = nextState || null;
    if (state.board) {
      if (!state.board.highlights) {
        state.board.highlights = {
          movable: new Set(),
          attackable: new Set(),
          aoePreview: new Set(),
          deployable: new Set(),
          pathPreview: [],
        };
      }
      if (!Array.isArray(state.board.units)) state.board.units = [];
      if (!Array.isArray(state.board.graveyard)) state.board.graveyard = [];
      if (!Array.isArray(state.board.hookLinks)) state.board.hookLinks = [];
      computeFogOnBoard(state.board);
    }
    if (state.mounted && state.board) {
      state.tileHashes.fill("");
      state.lastSvgHash = "";
      scheduleRender();
    }
    return state.board;
  },

  inBounds(x, y) {
    return isInBounds(state.board, x, y);
  },

  getTile(x, y) {
    if (!isInBounds(state.board, x, y)) return null;
    return state.board.tiles[y][x];
  },

  getUnitAt(x, y) {
    if (!state.board || !isInBounds(state.board, x, y)) return null;
    for (let i = 0; i < state.board.units.length; i += 1) {
      const u = state.board.units[i];
      if (u && !u.isDead && u.x === x && u.y === y) return u;
    }
    return null;
  },

  getUnitByUid(uid) {
    if (!state.board || uid == null) return null;
    for (let i = 0; i < state.board.units.length; i += 1) {
      if (state.board.units[i].uid === uid) return state.board.units[i];
    }
    for (let i = 0; i < state.board.graveyard.length; i += 1) {
      if (state.board.graveyard[i].uid === uid) return state.board.graveyard[i];
    }
    return null;
  },

  getAllUnits(includeDead = false) {
    if (!state.board) return [];
    const alive = state.board.units.filter((u) => u && !u.isDead);
    if (!includeDead) return alive;
    const deadInUnits = state.board.units.filter((u) => u && u.isDead);
    return [...alive, ...deadInUnits, ...state.board.graveyard];
  },

  placeUnit(unit, x, y) {
    if (!state.board) return { ok: false, reason: "no_board" };
    if (!isInBounds(state.board, x, y)) return { ok: false, reason: "out_of_bounds" };
    const occupant = TacticalMapAPI.getUnitAt(x, y);
    if (occupant && occupant.uid !== unit?.uid) {
      return { ok: false, reason: "occupied", occupant };
    }

    const normalized = ensureUnitDefaults(unit, x, y);
    if (!normalized) return { ok: false, reason: "invalid_unit" };
    normalized.isDead = false;
    normalized.x = Math.trunc(x);
    normalized.y = Math.trunc(y);

    // 무덤에 있던 유닛 부활 시 무덤에서 제거
    const graveIdx = state.board.graveyard.findIndex((u) => u.uid === normalized.uid);
    if (graveIdx !== -1) state.board.graveyard.splice(graveIdx, 1);

    const existingIdx = state.board.units.findIndex((u) => u.uid === normalized.uid);
    if (existingIdx === -1) {
      state.board.units.push(normalized);
    } else {
      state.board.units[existingIdx] = normalized;
    }

    computeFogOnBoard(state.board);
    scheduleRender();
    return { ok: true, unit: normalized };
  },

  moveUnitOnBoard(uid, nx, ny) {
    if (!state.board) return { ok: false, reason: "no_board" };
    if (!isInBounds(state.board, nx, ny)) return { ok: false, reason: "out_of_bounds" };
    const unit = state.board.units.find((u) => u.uid === uid && !u.isDead);
    if (!unit) return { ok: false, reason: "unit_not_found" };

    const occupant = TacticalMapAPI.getUnitAt(nx, ny);
    if (occupant && occupant.uid !== unit.uid) {
      return { ok: false, reason: "occupied", occupant };
    }

    const fromX = unit.x;
    const fromY = unit.y;
    unit.x = Math.trunc(nx);
    unit.y = Math.trunc(ny);

    computeFogOnBoard(state.board);
    scheduleRender();
    return { ok: true, unit, fromX, fromY, toX: unit.x, toY: unit.y };
  },

  removeUnit(uid, toGraveyard = true) {
    if (!state.board) return { ok: false, reason: "no_board" };
    const idx = state.board.units.findIndex((u) => u.uid === uid);
    if (idx === -1) return { ok: false, reason: "unit_not_found" };

    const [unit] = state.board.units.splice(idx, 1);
    unit.isDead = true;

    if (toGraveyard) {
      const existsInGrave = state.board.graveyard.some((g) => g.uid === unit.uid);
      if (!existsInGrave) state.board.graveyard.push(unit);
    }

    if (state.board.selectedUnitUid === uid) {
      state.board.selectedUnitUid = null;
    }
    if (Array.isArray(state.board.hookLinks)) {
      state.board.hookLinks = state.board.hookLinks.filter(
        (l) => l.fromUid !== uid && l.toUid !== uid
      );
    }

    computeFogOnBoard(state.board);
    scheduleRender();
    return { ok: true, unit, toGraveyard: Boolean(toGraveyard) };
  },

  applyTerraform(x, y, type, options = {}) {
    if (!state.board) return { ok: false, reason: "no_board" };
    if (!isInBounds(state.board, x, y)) return { ok: false, reason: "out_of_bounds" };

    const tile = state.board.tiles[y][x];
    const prevHeight = tile.height;
    const occupant = TacticalMapAPI.getUnitAt(x, y);
    const schema = getCardSchema();
    const T = schema.CONSTANTS.TERRAFORM_TYPES;

    if (type === T.BUILD_WALL || type === "build_wall") {
      if (occupant) return { ok: false, reason: "unit_occupied" };
      if (tile.height !== "plain" && tile.height !== "low_obstacle") {
        return { ok: false, reason: "invalid_terrain" };
      }
      tile.height = "high_wall";
      tile.isBush = false;
    } else if (type === T.BREAK_WALL || type === "break_wall") {
      if (tile.height !== "high_wall" && tile.height !== "low_obstacle") {
        return { ok: false, reason: "invalid_terrain" };
      }
      tile.height = "plain";
    } else if (type === T.RECLAIM_WATER || type === "reclaim_water") {
      if (tile.height !== "water") {
        return { ok: false, reason: "invalid_terrain" };
      }
      tile.height = "plain";
    } else if (type === T.FILL_WATER || type === "fill_water") {
      if (tile.height !== "plain" && tile.height !== "low_obstacle") {
        return { ok: false, reason: "invalid_terrain" };
      }
      tile.height = "water";
      tile.isBush = false;
    } else if (type === T.SPAWN_ZONE || type === "spawn_zone") {
      const zoneType = options.zoneType || options.type || "custom";
      const zm = ZONE_META[zoneType] || ZONE_META.custom;
      tile.zone = {
        id:
          options.id ||
          `z_${x}_${y}_${Date.now().toString(36)}`,
        type: zoneType,
        name: options.name || zm.name,
        ownerSide: options.ownerSide || "neutral",
        turnsLeft: Math.max(1, Math.trunc(Number(options.turnsLeft ?? 3))),
        effectData: options.effectData ? { ...options.effectData } : {},
      };
    } else {
      return { ok: false, reason: "unknown_terraform_type" };
    }

    computeFogOnBoard(state.board);
    scheduleRender();
    return {
      ok: true,
      x,
      y,
      type,
      prevHeight,
      nextHeight: tile.height,
      tile,
      occupant,
    };
  },

  tickZones(ownerSideFilter = null) {
    if (!state.board) return [];
    const triggered = [];
    let changed = false;

    for (let y = 0; y < state.board.height; y += 1) {
      for (let x = 0; x < state.board.width; x += 1) {
        const tile = state.board.tiles[y][x];
        const zone = tile.zone;
        if (!zone) continue;
        if (ownerSideFilter && zone.ownerSide !== ownerSideFilter) continue;

        const unit = TacticalMapAPI.getUnitAt(x, y);
        if (unit) {
          triggered.push({ unit, zone: { ...zone }, x, y });
        }

        zone.turnsLeft -= 1;
        changed = true;
        if (zone.turnsLeft <= 0) {
          tile.zone = null;
        }
      }
    }

    if (changed) scheduleRender();
    return triggered;
  },

  setSelectedTile(x, y) {
    if (!state.board) return;
    if (x == null || y == null || !isInBounds(state.board, x, y)) {
      state.board.selectedTile = null;
    } else {
      state.board.selectedTile = { x: Math.trunc(x), y: Math.trunc(y) };
    }
    scheduleRender();
  },

  setSelectedUnit(uid) {
    if (!state.board) return;
    state.board.selectedUnitUid = uid == null ? null : uid;
    scheduleRender();
  },

  setHighlights(map = {}) {
    if (!state.board) return;
    const prev = state.board.highlights || {};
    state.board.highlights = {
      movable:
        "movable" in map ? normalizeCoordSet(map.movable) : prev.movable || new Set(),
      attackable:
        "attackable" in map
          ? normalizeCoordSet(map.attackable)
          : prev.attackable || new Set(),
      deadzone:
        "deadzone" in map
          ? normalizeCoordSet(map.deadzone)
          : prev.deadzone || new Set(),
      quickEnemy:
        "quickEnemy" in map
          ? normalizeCoordSet(map.quickEnemy)
          : prev.quickEnemy || new Set(),
      aoePreview:
        "aoePreview" in map
          ? normalizeCoordSet(map.aoePreview)
          : prev.aoePreview || new Set(),
      deployable:
        "deployable" in map
          ? normalizeCoordSet(map.deployable)
          : prev.deployable || new Set(),
      pathPreview:
        "pathPreview" in map
          ? Array.isArray(map.pathPreview)
            ? map.pathPreview.map((p) => ({ x: Math.trunc(p.x), y: Math.trunc(p.y) }))
            : []
          : prev.pathPreview || [],
    };
    scheduleRender();
  },

  clearHighlights() {
    if (!state.board) return;
    state.board.highlights = {
      movable: new Set(),
      attackable: new Set(),
      deadzone: new Set(),
      quickEnemy: new Set(),
      aoePreview: new Set(),
      deployable: new Set(),
      pathPreview: [],
    };
    scheduleRender();
  },

  setHookLinks(links = []) {
    if (!state.board) return;
    state.board.hookLinks = Array.isArray(links)
      ? links.map((l) => ({
          fromUid: l.fromUid,
          toUid: l.toUid,
          turnsLeft: l.turnsLeft,
        }))
      : [];
    scheduleRender();
  },

  flashProjectile({ fromX, fromY, toX, toY, color = "#f59e0b", pierce = false, kind = "attack" } = {}) {
    if (!state.mounted || !state.svgEl) return;
    if (
      !Number.isFinite(fromX) ||
      !Number.isFinite(fromY) ||
      !Number.isFinite(toX) ||
      !Number.isFinite(toY)
    ) {
      return;
    }

    const strokeCol = kind === "heal" ? "#4ade80" : color;
    const x1 = (fromX + 0.5) * TILE_SIZE;
    const y1 = (fromY + 0.5) * TILE_SIZE;
    const x2 = (toX + 0.5) * TILE_SIZE;
    const y2 = (toY + 0.5) * TILE_SIZE;

    const g = document.createElementNS(SVG_NS, "g");
    const glowLine = document.createElementNS(SVG_NS, "line");
    glowLine.setAttribute("x1", String(x1));
    glowLine.setAttribute("y1", String(y1));
    glowLine.setAttribute("x2", String(x2));
    glowLine.setAttribute("y2", String(y2));
    glowLine.setAttribute("stroke", strokeCol);
    glowLine.setAttribute("stroke-opacity", "0.35");
    glowLine.setAttribute("stroke-width", pierce ? "14" : "10");
    glowLine.setAttribute("stroke-linecap", "round");

    const line = document.createElementNS(SVG_NS, "line");
    line.setAttribute("x1", String(x1));
    line.setAttribute("y1", String(y1));
    line.setAttribute("x2", String(x2));
    line.setAttribute("y2", String(y2));
    line.setAttribute("stroke", "#ffffff");
    line.setAttribute("stroke-width", pierce ? "4.5" : "3.5");
    line.setAttribute("stroke-linecap", "round");
    if (pierce) {
      line.setAttribute("stroke-dasharray", "10 4");
    }

    const muzzle = document.createElementNS(SVG_NS, "circle");
    muzzle.setAttribute("cx", String(x1));
    muzzle.setAttribute("cy", String(y1));
    muzzle.setAttribute("r", "9");
    muzzle.setAttribute("fill", strokeCol);
    muzzle.setAttribute("opacity", "0.8");

    const hit = document.createElementNS(SVG_NS, "circle");
    hit.setAttribute("cx", String(x2));
    hit.setAttribute("cy", String(y2));
    hit.setAttribute("r", pierce ? "16" : "12");
    hit.setAttribute("fill", strokeCol);
    hit.setAttribute("opacity", "0.85");

    g.append(glowLine, line, muzzle, hit);
    state.svgEl.appendChild(g);

    const timerId = setTimeout(() => {
      state.pendingTimers.delete(timerId);
      if (g.parentNode) g.parentNode.removeChild(g);
    }, 320);
    state.pendingTimers.add(timerId);
  },

  flashMovePath(path = [], color = "#38bdf8") {
    if (!state.mounted || !state.svgEl || !Array.isArray(path) || path.length < 2) return;
    const g = document.createElementNS(SVG_NS, "g");
    const pts = path
      .map((p) => `${(p.x + 0.5) * TILE_SIZE},${(p.y + 0.5) * TILE_SIZE}`)
      .join(" ");
    const poly = document.createElementNS(SVG_NS, "polyline");
    poly.setAttribute("points", pts);
    poly.setAttribute("fill", "none");
    poly.setAttribute("stroke", color);
    poly.setAttribute("stroke-opacity", "0.75");
    poly.setAttribute("stroke-width", "5");
    poly.setAttribute("stroke-linecap", "round");
    poly.setAttribute("stroke-linejoin", "round");
    poly.setAttribute("stroke-dasharray", "8 6");
    g.appendChild(poly);

    path.forEach((p, idx) => {
      const dot = document.createElementNS(SVG_NS, "circle");
      dot.setAttribute("cx", String((p.x + 0.5) * TILE_SIZE));
      dot.setAttribute("cy", String((p.y + 0.5) * TILE_SIZE));
      dot.setAttribute("r", idx === path.length - 1 ? "9" : "5");
      dot.setAttribute("fill", idx === path.length - 1 ? color : "#e0f2fe");
      dot.setAttribute("opacity", idx === 0 ? "0.45" : "0.9");
      g.appendChild(dot);
    });

    state.svgEl.appendChild(g);
    const timerId = setTimeout(() => {
      state.pendingTimers.delete(timerId);
      if (g.parentNode) g.parentNode.removeChild(g);
    }, 520);
    state.pendingTimers.add(timerId);
  },

  flashImpact({ x, y, color = "#f97316", isHeavy = false, isHeal = false } = {}) {
    if (!state.mounted || !state.fxLayerEl || !state.board) return;
    if (!isInBounds(state.board, Math.trunc(x), Math.trunc(y))) return;

    const cx = (x + 0.5) * TILE_SIZE;
    const cy = (y + 0.5) * TILE_SIZE;
    const ringSize = isHeavy ? TILE_SIZE * 1.45 : TILE_SIZE * 0.95;

    const ring = document.createElement("div");
    ring.className = "tm-impact-ring";
    ring.style.left = `${cx}px`;
    ring.style.top = `${cy}px`;
    ring.style.width = `${ringSize}px`;
    ring.style.height = `${ringSize}px`;
    ring.style.borderColor = isHeal ? "#4ade80" : color;
    state.fxLayerEl.appendChild(ring);

    const sparkCount = isHeavy ? 10 : isHeal ? 6 : 7;
    const sparkNodes = [];
    for (let i = 0; i < sparkCount; i += 1) {
      const ang = (Math.PI * 2 * i) / sparkCount + (Math.random() - 0.5) * 0.45;
      const dist = (isHeavy ? 52 : 34) + Math.random() * 18;
      const sp = document.createElement("div");
      sp.className = "tm-impact-spark";
      sp.style.left = `${cx}px`;
      sp.style.top = `${cy}px`;
      sp.style.background = isHeal ? "#86efac" : i % 2 === 0 ? "#fde047" : color;
      sp.style.setProperty("--dx", `${Math.round(Math.cos(ang) * dist)}px`);
      sp.style.setProperty("--dy", `${Math.round(Math.sin(ang) * dist)}px`);
      state.fxLayerEl.appendChild(sp);
      sparkNodes.push(sp);
    }

    const timerId = setTimeout(() => {
      state.pendingTimers.delete(timerId);
      if (ring.parentNode) ring.parentNode.removeChild(ring);
      sparkNodes.forEach((n) => n.parentNode && n.parentNode.removeChild(n));
    }, 450);
    state.pendingTimers.add(timerId);
  },

  shakeBoard(intensity = "light") {
    if (!state.mounted || !state.viewportEl) return;
    const cls = intensity === "heavy" ? "is-shaking-heavy" : "is-shaking-light";
    state.viewportEl.classList.remove("is-shaking-light", "is-shaking-heavy");
    // reflow to restart animation reliably
    void state.viewportEl.offsetWidth;
    state.viewportEl.classList.add(cls);
    const timerId = setTimeout(() => {
      state.pendingTimers.delete(timerId);
      state.viewportEl?.classList.remove(cls);
    }, intensity === "heavy" ? 380 : 240);
    state.pendingTimers.add(timerId);
  },

  animateUnitHit(uid, kind = "hit") {
    if (!state.mounted || !state.gridEl || !uid) return;
    const unitEl = state.gridEl.querySelector(`.tm-unit[data-uid="${CSS.escape ? CSS.escape(uid) : uid}"]`);
    if (!unitEl) return;
    const cls = kind === "heal" ? "is-heal-flash" : "is-hit-flash";
    unitEl.classList.remove("is-hit-flash", "is-heal-flash");
    void unitEl.offsetWidth;
    unitEl.classList.add(cls);
    const timerId = setTimeout(() => {
      state.pendingTimers.delete(timerId);
      unitEl.classList.remove(cls);
    }, 380);
    state.pendingTimers.add(timerId);
  },

  animateUnitAttack(uid, toX, toY) {
    if (!state.mounted || !state.gridEl || !uid) return;
    const unit = TacticalMapAPI.getUnitByUid(uid);
    const unitEl = state.gridEl.querySelector(`.tm-unit[data-uid="${CSS.escape ? CSS.escape(uid) : uid}"]`);
    if (!unit || !unitEl) return;
    const dx = Math.sign((toX ?? unit.x) - unit.x) * 10;
    const dy = Math.sign((toY ?? unit.y) - unit.y) * 10;
    unitEl.style.transform = `translate(${dx}px, ${dy}px) scale(1.12)`;
    const timerId = setTimeout(() => {
      state.pendingTimers.delete(timerId);
      unitEl.style.transform = "";
    }, 170);
    state.pendingTimers.add(timerId);
  },

  showFloatingText(x, y, text, kind = "info") {
    if (!state.mounted || !state.fxLayerEl || !state.board) return;
    if (!isInBounds(state.board, Math.trunc(x), Math.trunc(y))) return;

    const jitterX = (Math.random() - 0.5) * 34;
    const jitterY = (Math.random() - 0.5) * 16;

    const el = document.createElement("div");
    el.className = `tm-float-text kind-${kind}`;
    el.textContent = String(text ?? "");
    el.style.left = `${(x + 0.5) * TILE_SIZE + jitterX}px`;
    el.style.top = `${(y + 0.25) * TILE_SIZE + jitterY}px`;

    state.fxLayerEl.appendChild(el);

    const timerId = setTimeout(() => {
      state.pendingTimers.delete(timerId);
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 1080);
    state.pendingTimers.add(timerId);
  },

  recomputeFog() {
    if (!state.board) return;
    computeFogOnBoard(state.board);
    scheduleRender();
  },

  setFogEnabled(enabled) {
    if (!state.board) return;
    state.board.fogEnabled = Boolean(enabled);
    computeFogOnBoard(state.board);
    scheduleRender();
  },

  focusTile(x, y) {
    if (!state.mounted || !state.board) return;
    if (!isInBounds(state.board, Math.trunc(x), Math.trunc(y))) return;
    centerCameraOnTile(Math.trunc(x), Math.trunc(y));
  },

  render() {
    scheduleRender();
  },
};

if (typeof window !== "undefined") {
  window.TacticalMapAPI = TacticalMapAPI;
}

export { TacticalMapAPI };
export default TacticalMapAPI;