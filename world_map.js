/**
 * ============================================================================
 * [1-A단계 전면 개편] world_map.js
 * - 48×30 고정 시드 대륙·해양 맵 (최초 1회 DOM 생성 + Dirty-Diff 부분 갱신)
 * - 슬래시 경로 부분 패치 전용 (world 객체 통째 덮어쓰기 원천 금지)
 * - rAF 1프레임 통합 + isRefreshing 재진입 가드 + 비활성 탭 차단 + presence 자기갱신 차단
 * - 점령한 모든 타일에서 정찰대·군대·선박 선택 후 [이동 모드] 1턴 1칸 직관 이동
 * - 이동과 전투의 완전 분리 (시야 내 적 조우 시 combat:request 이벤트만 발행)
 * - 4~6번 모듈 슬롯(#world-slot-pop-building / naval-army / combat) & WorldMapAPI 제공
 * ============================================================================
 */

import { GameCore as ImportedGameCore } from "./firebase_core.js";

/* ============================================================================
 * 1. 상수 및 지형/자원 메타데이터
 * ============================================================================ */
const MAP_WIDTH = 48;
const MAP_HEIGHT = 30;
const TILE_SIZE = 44;
const MIN_ZOOM = 0.45;
const MAX_ZOOM = 1.6;
const MAP_SEED = 202604830;

const TERRAIN_INFO = {
  plain: { name: "평지", short: "평지", color: "#556b45", land: true, naval: false },
  forest: { name: "숲", short: "숲", color: "#3b5938", land: true, naval: false },
  mountain: { name: "산맥", short: "산맥", color: "#5c6066", land: false, naval: false },
  river: { name: "강", short: "강", color: "#3d6b8e", land: true, naval: false },
  "shallow-sea": { name: "얕은 바다", short: "연안", color: "#2c5478", land: false, naval: true },
  "deep-sea": { name: "깊은 바다", short: "심해", color: "#1d3854", land: false, naval: true },
  port: { name: "항구/해안", short: "항구", color: "#7a6f52", land: true, naval: true },
  special: { name: "특수 지대", short: "특수", color: "#68557a", land: true, naval: false }
};

const RESOURCE_INFO = {
  food_t1: { name: "식량(농지)", tag: "식량", bucket: "resources", yield: 18, special: false },
  gold: { name: "황금(광산 구역)", tag: "황금", bucket: "resources", yield: 16, special: false, oreSite: true },
  wood: { name: "목재(삼림)", tag: "목재", bucket: "materials", yield: 14, special: false },
  stone: { name: "석재(채석 구역)", tag: "석재", bucket: "materials", yield: 12, special: false, oreSite: true },
  iron: { name: "철(철광산 구역)", tag: "철", bucket: "materials", yield: 10, special: false, oreSite: true },
  copper: { name: "구리(구리광산 구역)", tag: "구리", bucket: "materials", yield: 10, special: false, oreSite: true },
  clay: { name: "점토(점토 구역)", tag: "점토", bucket: "materials", yield: 10, special: false },
  tactical_crystal: { name: "전술 결정", tag: "결정", bucket: "materials", yield: 2, special: true },
  rad_core: { name: "방사능 코어", tag: "코어", bucket: "materials", yield: 2, special: true },
  ancient_relic: { name: "고대 유물", tag: "유물", bucket: "materials", yield: 1, special: true },
  sanctuary: { name: "성지/온천", tag: "성지", bucket: null, yield: 0, special: true }
};

/* ============================================================================
 * 2. 안전한 Core 참조 및 유틸리티
 * ============================================================================ */
function getCore() {
  return ImportedGameCore || window.GameCore || null;
}

function getNickname(player) {
  const core = getCore();
  return (
    player?.profile?.nickname ||
    core?.state?.nickname ||
    "commander"
  );
}

function notify(msg, type = "info") {
  const core = getCore();
  if (core?.toast) core.toast(msg, type);
  else console.log(`[WorldMap:${type}] ${msg}`);
}

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function tileKeyOf(x, y) {
  return `${x},${y}`;
}

function parseTileKey(key) {
  if (typeof key !== "string" || !key.includes(",")) return { x: 4, y: 4 };
  const [xs, ys] = key.split(",");
  const x = Number(xs);
  const y = Number(ys);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return { x: 4, y: 4 };
  return { x, y };
}

function inBounds(x, y) {
  return x >= 0 && x < MAP_WIDTH && y >= 0 && y < MAP_HEIGHT;
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function getCombatTerrainType(terrain) {
  if (terrain === "river") return "river";
  if (terrain === "shallow-sea" || terrain === "deep-sea") return "naval";
  return "land";
}

function getCombatTerrainLabel(combatType) {
  if (combatType === "river") return "강변 전투";
  if (combatType === "naval") return "해상전";
  return "육지전";
}

/* ============================================================================
 * 3. 고정 시드 48×30 대륙·해양 맵 생성기
 * ============================================================================ */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2D(x, y, seed) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  h = (h ^ (h >>> 13)) * 1274126177;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smoothNoise(x, y, scale, seed) {
  const sx = x / scale;
  const sy = y / scale;
  const x0 = Math.floor(sx);
  const y0 = Math.floor(sy);
  const fx = sx - x0;
  const fy = sy - y0;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);

  const n00 = hash2D(x0, y0, seed);
  const n10 = hash2D(x0 + 1, y0, seed);
  const n01 = hash2D(x0, y0 + 1, seed);
  const n11 = hash2D(x0 + 1, y0 + 1, seed);

  const nx0 = n00 + (n10 - n00) * ux;
  const nx1 = n01 + (n11 - n01) * ux;
  return nx0 + (nx1 - nx0) * uy;
}

function generateWorldMap() {
  const rng = mulberry32(MAP_SEED);
  const grid = new Array(MAP_HEIGHT);

  // 1) 대륙·해협·섬 고도 계산
  for (let y = 0; y < MAP_HEIGHT; y++) {
    grid[y] = new Array(MAP_WIDTH);
    for (let x = 0; x < MAP_WIDTH; x++) {
      const n1 = smoothNoise(x, y, 7.5, MAP_SEED);
      const n2 = smoothNoise(x, y, 3.5, MAP_SEED + 77) * 0.45;
      const noise = n1 * 0.68 + n2 * 0.32;

      // 서쪽 본토(x <= 18), 중앙 해협(19~28 + 섬 2개), 동쪽 신대륙(x >= 29)
      let continentBias = 0;
      if (x <= 17) {
        const edge = x <= 1 || y <= 1 || y >= MAP_HEIGHT - 2 ? -0.18 : 0.28;
        continentBias = edge;
      } else if (x >= 29) {
        const edge = x >= MAP_WIDTH - 2 || y <= 1 || y >= MAP_HEIGHT - 2 ? -0.18 : 0.24;
        continentBias = edge;
      } else {
        // 중앙 해협 + 전략 섬 2개
        const dIsland1 = Math.hypot(x - 23, y - 9);
        const dIsland2 = Math.hypot(x - 24, y - 21);
        if (dIsland1 < 3.4 || dIsland2 < 3.6) {
          continentBias = 0.25;
        } else {
          continentBias = -0.35;
        }
      }

      const elev = noise + continentBias;
      let terrain = "deep-sea";
      if (elev >= 0.86) terrain = "mountain";
      else if (elev >= 0.66) terrain = "forest";
      else if (elev >= 0.47) terrain = "plain";
      else if (elev >= 0.36) terrain = "shallow-sea";
      else terrain = "deep-sea";

      grid[y][x] = {
        x,
        y,
        key: tileKeyOf(x, y),
        terrain,
        combatType: getCombatTerrainType(terrain),
        resource: null
      };
    }
  }

  // 2) 본진(4,4) 주변 안전 평지 및 기초 자원 5종 보장
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const tx = 4 + dx;
      const ty = 4 + dy;
      if (inBounds(tx, ty)) {
        grid[ty][tx].terrain = "plain";
        grid[ty][tx].resource = null;
      }
    }
  }
  const guaranteedHomeResources = [
    { x: 5, y: 4, terrain: "plain", res: "food_t1" },
    { x: 4, y: 5, terrain: "plain", res: "gold" },
    { x: 3, y: 4, terrain: "forest", res: "wood" },
    { x: 4, y: 3, terrain: "plain", res: "stone" },
    { x: 6, y: 5, terrain: "plain", res: "iron" }
  ];
  for (const g of guaranteedHomeResources) {
    if (inBounds(g.x, g.y)) {
      grid[g.y][g.x].terrain = g.terrain;
      grid[g.y][g.x].resource = g.res;
    }
  }

  // 3) 강 3줄 생성 (서쪽 본토 2줄, 동쪽 신대륙 1줄)
  const carveRiver = (startX, startY, steps, dirX, dirY) => {
    let cx = startX;
    let cy = startY;
    for (let i = 0; i < steps; i++) {
      if (!inBounds(cx, cy)) break;
      if (!(Math.abs(cx - 4) <= 2 && Math.abs(cy - 4) <= 2)) {
        if (grid[cy][cx].terrain !== "deep-sea" && grid[cy][cx].terrain !== "shallow-sea") {
          grid[cy][cx].terrain = "river";
          grid[cy][cx].resource = null;
        }
      }
      if (rng() < 0.65) cx += dirX;
      else cy += dirY;
    }
  };
  carveRiver(11, 2, 16, 0, 1);
  carveRiver(2, 17, 15, 1, 0);
  carveRiver(36, 3, 22, 0, 1);

  // 4) 바다와 맞닿은 육지 해안선에 항구(port) 배치
  const isSea = (t) => t === "shallow-sea" || t === "deep-sea";
  const isLand = (t) => t === "plain" || t === "forest";
  const portCandidates = [];
  for (let y = 1; y < MAP_HEIGHT - 1; y++) {
    for (let x = 1; x < MAP_WIDTH - 1; x++) {
      if (!isLand(grid[y][x].terrain)) continue;
      if (Math.abs(x - 4) <= 2 && Math.abs(y - 4) <= 2) continue;
      const neighbors = [
        grid[y - 1][x],
        grid[y + 1][x],
        grid[y][x - 1],
        grid[y][x + 1]
      ];
      if (neighbors.some((n) => isSea(n.terrain))) {
        portCandidates.push(grid[y][x]);
      }
    }
  }
  const placedPorts = [];
  for (const cand of portCandidates) {
    const tooClose = placedPorts.some((p) => Math.hypot(p.x - cand.x, p.y - cand.y) < 5.5);
    if (!tooClose && rng() < 0.35) {
      cand.terrain = "port";
      cand.resource = null;
      placedPorts.push(cand);
    }
  }
  // 서쪽 본토 동해안에 최소 1개 항구 보장
  if (!placedPorts.some((p) => p.x <= 18)) {
    for (const cand of portCandidates) {
      if (cand.x <= 18) {
        cand.terrain = "port";
        cand.resource = null;
        placedPorts.push(cand);
        break;
      }
    }
  }

  // 5) 일반 자원 노드 배치
  for (let y = 0; y < MAP_HEIGHT; y++) {
    for (let x = 0; x < MAP_WIDTH; x++) {
      const tile = grid[y][x];
      if (tile.resource) continue;
      if (x === 4 && y === 4) continue;
      if (tile.terrain === "forest") {
        if (rng() < 0.24) tile.resource = "wood";
      } else if (tile.terrain === "river") {
        if (rng() < 0.2) tile.resource = "clay";
      } else if (tile.terrain === "plain") {
        const r = rng();
        if (r < 0.055) tile.resource = "food_t1";
        else if (r < 0.095) tile.resource = "gold";
        else if (r < 0.13) tile.resource = "stone";
        else if (r < 0.16) tile.resource = "iron";
        else if (r < 0.185) tile.resource = "copper";
        else if (r < 0.205) tile.resource = "clay";
      }
    }
  }

  // 6) 특수 자원 4종 배치 (tactical_crystal, rad_core, ancient_relic, sanctuary)
  const specialSpecs = [
    { type: "tactical_crystal", count: 8 },
    { type: "rad_core", count: 6 },
    { type: "ancient_relic", count: 8 },
    { type: "sanctuary", count: 6 }
  ];
  const landPool = [];
  for (let y = 1; y < MAP_HEIGHT - 1; y++) {
    for (let x = 1; x < MAP_WIDTH - 1; x++) {
      const t = grid[y][x];
      if ((t.terrain === "plain" || t.terrain === "forest") && !t.resource) {
        if (Math.hypot(x - 4, y - 4) >= 4) {
          landPool.push(t);
        }
      }
    }
  }
  for (const spec of specialSpecs) {
    let placed = 0;
    let guard = 0;
    while (placed < spec.count && landPool.length > 0 && guard < 500) {
      guard++;
      const idx = Math.floor(rng() * landPool.length);
      const tile = landPool.splice(idx, 1)[0];
      tile.terrain = "special";
      tile.resource = spec.type;
      placed++;
    }
  }

  // 최종 combatType 및 메인 건물 설치용 태그(siteTags / isWater) 동기화
  for (let y = 0; y < MAP_HEIGHT; y++) {
    for (let x = 0; x < MAP_WIDTH; x++) {
      const tile = grid[y][x];
      tile.combatType = getCombatTerrainType(tile.terrain);
      tile.isWater = ["river", "shallow-sea", "deep-sea", "port"].includes(tile.terrain);
      tile.siteTags = [];
      if (tile.resource && RESOURCE_INFO[tile.resource]?.oreSite) {
        tile.siteTags.push("ore_site");
        tile.isOreSite = true;
      }
    }
  }

  return grid;
}

/* ============================================================================
 * 4. 모듈 내부 상태
 * ============================================================================ */
const state = {
  mounted: false,
  container: null,
  grid: generateWorldMap(),
  tileEls: new Map(),
  tileHashes: new Map(),

  // 카메라
  camX: 0,
  camY: 0,
  zoom: 0.9,
  dragging: false,
  dragStartX: 0,
  dragStartY: 0,
  dragMoved: false,
  minimapDragging: false,

  // 선택 & 이동 모드
  selectedKey: "4,4",
  moveTarget: null, // { kind: "scout" | "army" | "ship", id: string } | null
  movableKeys: new Set(),

  // 시야 & 탐험 저장 캐시
  visibleKeys: new Set(),
  exploredSaveCache: new Set(),
  pendingExploredFlush: false,

  // 적군 / 멀티플레이 프레즌스
  enemyIndex: new Map(), // tileKey -> enemy object
  lastOtherPresenceSignature: "",
  presenceUnsub: null,
  lastPresencePushAt: 0,

  // 턴 로그 & 확장 패널 렌더러
  turnLogs: [],
  panelRenderers: new Map(),

  // DOM 참조
  els: {
    viewport: null,
    gridLayer: null,
    minimapCanvas: null,
    minimapBox: null,
    sidePanel: null,
    zoomLabel: null
  }
};

// rAF 통합 및 재진입 가드
let refreshQueued = false;
let isRefreshing = false;
let coreListenersBound = false;

/* ============================================================================
 * 5. 클린 텍스트 보조 스타일 (노-네온)
 * ============================================================================ */
function injectWorldMapHelperStyles() {
  if (document.getElementById("world-map-helper-styles")) return;
  const style = document.createElement("style");
  style.id = "world-map-helper-styles";
  style.textContent = `
    .wm-toolbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 8px;
      padding: 10px 14px;
      border-bottom: 1px solid var(--border-color, #2b333f);
      background: var(--bg-card, #161b22);
      font-size: 14px;
    }
    .wm-toolbar-group {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .wm-panel-section {
      border: 1px solid var(--border-color, #2b333f);
      border-radius: 10px;
      background: var(--bg-card, #161b22);
      padding: 14px;
      display: flex;
      flex-direction: column;
      gap: 10px;
      margin-bottom: 12px;
    }
    .wm-section-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 15.5px;
      font-weight: 700;
      color: var(--text-primary, #eef2f7);
    }
    .wm-kv-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 14px;
    }
    .wm-kv-table td {
      padding: 6px 4px;
      border-bottom: 1px solid var(--border-color, #2b333f);
      color: var(--text-secondary, #98a4b5);
    }
    .wm-kv-table td:last-child {
      text-align: right;
      color: var(--text-primary, #eef2f7);
      font-weight: 600;
    }
    .wm-res-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
      font-size: 13.5px;
    }
    .wm-res-cell {
      padding: 8px 10px;
      border-radius: 7px;
      border: 1px solid var(--border-color, #2b333f);
      background: var(--bg-elevated, #1f2630);
      display: flex;
      justify-content: space-between;
      gap: 6px;
      color: var(--text-secondary, #98a4b5);
    }
    .wm-res-cell strong {
      color: var(--text-primary, #eef2f7);
      font-variant-numeric: tabular-nums;
    }
    .wm-unit-list {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .wm-unit-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 9px 11px;
      border-radius: 8px;
      border: 1px solid var(--border-color, #2b333f);
      background: var(--bg-elevated, #1f2630);
      font-size: 14px;
    }
    .wm-unit-row.is-active-move {
      border-color: #3b82f6;
      background: rgba(59, 130, 246, 0.14);
    }
    .wm-move-banner {
      padding: 9px 12px;
      border-radius: 8px;
      border: 1px dashed #3b82f6;
      background: rgba(59, 130, 246, 0.1);
      font-size: 14px;
      color: var(--text-primary, #eef2f7);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .wm-log-list {
      max-height: 150px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 6px;
      font-size: 13px;
      color: var(--text-secondary, #98a4b5);
    }
    .wm-log-item {
      padding: 6px 8px;
      border-radius: 5px;
      background: var(--bg-elevated, #1f2630);
      border-left: 3px solid var(--border-color, #2b333f);
    }
    .wm-tile-badges {
      position: absolute;
      inset: 2px;
      pointer-events: none;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      font-size: 11px;
      line-height: 1.15;
    }
    .wm-badge-row {
      display: flex;
      justify-content: space-between;
      gap: 2px;
    }
  `;
  document.head.appendChild(style);
}

/* ============================================================================
 * 6. 정찰대 스키마 호환 헬퍼 & 유닛 조회
 * ============================================================================ */
function getScoutCoords(scout) {
  if (Number.isFinite(Number(scout?.x)) && Number.isFinite(Number(scout?.y))) {
    return { x: Number(scout.x), y: Number(scout.y) };
  }
  if (typeof scout?.tileKey === "string") {
    return parseTileKey(scout.tileKey);
  }
  return { x: 4, y: 4 };
}

function getScoutManpower(scout) {
  return Number(scout?.count ?? scout?.manpower ?? 0);
}

function getScoutVision(scout) {
  return Math.max(1, Number(scout?.visionRadius) || 3);
}

function getScoutName(scout, idx = 0) {
  return scout?.name || `정찰대 #${idx + 1}`;
}

function getPlayerSafe() {
  const core = getCore();
  const p = core?.getPlayer?.();
  if (!p) return null;
  if (!p.world) {
    p.world = {
      turn: 1,
      mapSize: { width: MAP_WIDTH, height: MAP_HEIGHT },
      homeTile: "4,4",
      exploredTiles: {},
      ownedTiles: { "4,4": true },
      tileCitizens: {},
      scouts: [],
      relicsCollected: {}
    };
  }
  return p;
}

function getTile(x, y) {
  if (!inBounds(x, y)) return null;
  return state.grid[y][x];
}

function isPassableFor(kind, x, y) {
  const tile = getTile(x, y);
  if (!tile) return false;
  const info = TERRAIN_INFO[tile.terrain];
  if (!info) return false;
  if (kind === "ship") return info.naval;
  return info.land;
}

function getEnemyAt(x, y) {
  const key = tileKeyOf(x, y);
  if (!state.visibleKeys.has(key)) return null;
  return state.enemyIndex.get(key) || null;
}

function getAssignedCardsForArmy(player, armyId) {
  if (!armyId) return [];
  if (window.NavalArmyAPI && typeof window.NavalArmyAPI.getAssignedCards === "function") {
    const res = window.NavalArmyAPI.getAssignedCards(armyId);
    if (Array.isArray(res)) return deepClone(res);
  }
  const cards = Array.isArray(player?.cards) ? player.cards : [];
  return deepClone(cards.filter((c) => c && c.assignedArmyId === armyId));
}

/* ============================================================================
 * 7. 전장의 안개 (Fog of War) & 탐험 타일 부분 저장
 * ============================================================================ */
function addVisionCircle(cx, cy, radius) {
  const r2 = radius * radius;
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      if (dx * dx + dy * dy > r2 + 1) continue;
      const nx = cx + dx;
      const ny = cy + dy;
      if (inBounds(nx, ny)) {
        state.visibleKeys.add(tileKeyOf(nx, ny));
      }
    }
  }
}

function recomputeVision(player) {
  state.visibleKeys.clear();
  if (!player) return;

  const world = player.world || {};
  const home = parseTileKey(world.homeTile || "4,4");
  addVisionCircle(home.x, home.y, 3);

  // 내 건물: 반경 3 (가동 중인 메인 감시소는 visionRadius 반영)
  const myNick = getNickname(player);
  const popAPI = window.PopBuildingAPI || null;
  const buildings = player.buildings || {};
  for (const [key, b] of Object.entries(buildings)) {
    if (!b) continue;
    if (!b.owner || b.owner === myNick) {
      const pos = Number.isFinite(Number(b.x)) && Number.isFinite(Number(b.y))
        ? { x: Number(b.x), y: Number(b.y) }
        : parseTileKey(key);
      const radius = popAPI?.getMaxVisionRadiusAt
        ? popAPI.getMaxVisionRadiusAt(pos.x, pos.y, 3, player)
        : 3;
      addVisionCircle(pos.x, pos.y, radius);
    }
  }

  // 정찰대: visionRadius (기본 3)
  const scouts = Array.isArray(world.scouts) ? world.scouts : [];
  for (const sc of scouts) {
    if (!sc) continue;
    const pos = getScoutCoords(sc);
    addVisionCircle(pos.x, pos.y, getScoutVision(sc));
  }

  // 시민 주둔 타일: 반경 2
  const tileCitizens = world.tileCitizens || {};
  for (const [key, cnt] of Object.entries(tileCitizens)) {
    if (Number(cnt) > 0) {
      const pos = parseTileKey(key);
      addVisionCircle(pos.x, pos.y, 2);
    }
  }

  // 아군 군대: 반경 2
  const armies = Array.isArray(player.armies) ? player.armies : [];
  for (const a of armies) {
    if (!a || a.isEmbarked) continue;
    addVisionCircle(Number(a.x), Number(a.y), 2);
  }

  // 아군 선박: 반경 2
  const ships = Array.isArray(player.ships) ? player.ships : [];
  for (const s of ships) {
    if (!s) continue;
    addVisionCircle(Number(s.x), Number(s.y), 2);
  }

  // 새로 탐험된 타일만 선별해 중복 저장 방지 캐시 적용
  const explored = world.exploredTiles || {};
  const newlyExplored = [];
  for (const key of state.visibleKeys) {
    if (!explored[key] && !state.exploredSaveCache.has(key)) {
      state.exploredSaveCache.add(key);
      newlyExplored.push(key);
    }
  }

  if (newlyExplored.length > 0) {
    const mergedExplored = { ...explored };
    for (const k of newlyExplored) {
      mergedExplored[k] = true;
    }
    world.exploredTiles = mergedExplored;
    flushExploredTilesPatch(mergedExplored);
  }
}

function flushExploredTilesPatch(mergedExplored) {
  if (state.pendingExploredFlush) return;
  state.pendingExploredFlush = true;
  const core = getCore();
  Promise.resolve()
    .then(async () => {
      if (core?.savePlayerPatch) {
        await core.savePlayerPatch({ "world/exploredTiles": mergedExplored });
      }
    })
    .catch((err) => {
      console.warn("[WorldMap] exploredTiles 저장 경고:", err);
    })
    .finally(() => {
      state.pendingExploredFlush = false;
    });
}

/* ============================================================================
 * 8. 이동 가능 칸 계산 & 1턴 1칸 이동 (메인 보급 범위 내 무제한 이동 허용)
 * ============================================================================ */
function computeMovableKeys(player) {
  state.movableKeys.clear();
  if (!player || !state.moveTarget) return;

  const { kind, id } = state.moveTarget;
  let ux = null;
  let uy = null;
  let moved = false;

  if (kind === "scout") {
    const sc = (player.world?.scouts || []).find((s) => s && s.id === id);
    if (!sc) {
      state.moveTarget = null;
      return;
    }
    const pos = getScoutCoords(sc);
    ux = pos.x;
    uy = pos.y;
    moved = Boolean(sc.movedThisTurn);
  } else if (kind === "army") {
    const a = (player.armies || []).find((x) => x && x.id === id && !x.isEmbarked);
    if (!a) {
      state.moveTarget = null;
      return;
    }
    ux = Number(a.x);
    uy = Number(a.y);
    moved = Boolean(a.movedThisTurn);
  } else if (kind === "ship") {
    const s = (player.ships || []).find((x) => x && x.id === id);
    if (!s) {
      state.moveTarget = null;
      return;
    }
    ux = Number(s.x);
    uy = Number(s.y);
    moved = Boolean(s.movedThisTurn);
  }

  const isSupplied =
    Number.isFinite(ux) && Number.isFinite(uy)
      ? Boolean(window.PopBuildingAPI?.isPositionSupplied?.(ux, uy, player))
      : false;
  if ((moved && !isSupplied) || !Number.isFinite(ux) || !Number.isFinite(uy)) return;

  const dirs = [
    [0, -1],
    [0, 1],
    [-1, 0],
    [1, 0]
  ];
  for (const [dx, dy] of dirs) {
    const nx = ux + dx;
    const ny = uy + dy;
    if (isPassableFor(kind, nx, ny)) {
      state.movableKeys.add(tileKeyOf(nx, ny));
    }
  }
}

function triggerCombatRequest({ destTile, destKey, armyId, shipId, enemyTarget, player }) {
  const core = getCore();
  if (!core) return false;
  const assignedCards = armyId ? getAssignedCardsForArmy(player, armyId) : [];
  core.emit("combat:request", {
    tileKey: destKey,
    x: destTile.x,
    y: destTile.y,
    terrain: destTile.terrain,
    combatType: getCombatTerrainType(destTile.terrain),
    attackerArmyId: armyId || null,
    attackerShipId: shipId || null,
    attackerCards: assignedCards,
    defender: enemyTarget
  });
  notify(`적 부대 [${enemyTarget.name || "적군"}]와 조우! 전투를 요청합니다.`, "warn");
  return true;
}

async function moveScout(id, nx, ny) {
  const core = getCore();
  const player = getPlayerSafe();
  if (!core || !player) return false;

  const scouts = deepClone(player.world?.scouts || []);
  const idx = scouts.findIndex((s) => s && s.id === id);
  if (idx === -1) return false;

  const sc = scouts[idx];
  const pos = getScoutCoords(sc);
  const supplied = Boolean(window.PopBuildingAPI?.isPositionSupplied?.(pos.x, pos.y, player));
  if (sc.movedThisTurn && !supplied) {
    notify("이 정찰대는 이번 턴에 이미 이동했습니다. (메인 보급 범위 외)", "warn");
    return false;
  }

  const dist = Math.abs(pos.x - nx) + Math.abs(pos.y - ny);
  if (dist !== 1 || !isPassableFor("scout", nx, ny)) {
    notify("상하좌우 인접한 통행 가능 육지 1칸만 이동할 수 있습니다.", "warn");
    return false;
  }

  const destKey = tileKeyOf(nx, ny);
  const enemy = getEnemyAt(nx, ny);
  if (enemy) {
    notify("메인 정찰대는 적군과 직접 교전할 수 없습니다. 훈련된 군대를 출격시키세요.", "warn");
    return false;
  }

  sc.x = nx;
  sc.y = ny;
  sc.tileKey = destKey;
  sc.movedThisTurn = supplied ? false : true;

  const nextOwned = { ...(player.world?.ownedTiles || {}), [destKey]: true };

  // 슬래시 경로 부분 패치 (world 통째 덮어쓰기 금지)
  await core.savePlayerPatch({
    "world/scouts": scouts,
    "world/ownedTiles": nextOwned
  });

  state.selectedKey = destKey;
  state.moveTarget = null;
  addTurnLog(`메인 정찰대 [${getScoutName(sc, idx)}] -> (${nx},${ny}) 이동 및 점거${supplied ? " [보급]" : ""}`);
  refresh();
  return true;
}

async function moveArmy(id, nx, ny) {
  const core = getCore();
  const player = getPlayerSafe();
  if (!core || !player) return false;

  const armies = deepClone(player.armies || []);
  const idx = armies.findIndex((a) => a && a.id === id);
  if (idx === -1) return false;

  const army = armies[idx];
  if (army.isEmbarked) {
    notify("선박에 탑승 중인 군대는 육상 이동할 수 없습니다.", "warn");
    return false;
  }
  const popAPI = window.PopBuildingAPI || null;
  const supplied = Boolean(popAPI?.isPositionSupplied?.(army.x, army.y, player));
  if (army.movedThisTurn && !supplied) {
    notify("이 군대는 이번 턴에 이미 이동했습니다. (메인 보급 범위 외)", "warn");
    return false;
  }

  const dist = Math.abs(Number(army.x) - nx) + Math.abs(Number(army.y) - ny);
  if (dist !== 1 || !isPassableFor("army", nx, ny)) {
    notify("상하좌우 인접한 통행 가능 육지 1칸만 이동할 수 있습니다.", "warn");
    return false;
  }

  const destTile = getTile(nx, ny);
  const destKey = tileKeyOf(nx, ny);

  // 적 메인 성벽 충돌 처리
  if (popAPI?.hitWallAtTile) {
    const wallRes = await popAPI.hitWallAtTile(nx, ny, 1, player);
    if (wallRes?.blocked) {
      if (!supplied) army.movedThisTurn = true;
      await core.savePlayerPatch({ armies });
      addTurnLog(`메인 군대 [${army.name}] 적 성벽 충돌 (${wallRes.wallHitsLeft}/${wallRes.wallMaxHits}회 남음)`);
      refresh();
      return false;
    }
  }

  const enemy = getEnemyAt(nx, ny);

  // 이동은 이동, 전투는 전투: 시야 내 적과 겹치려 할 때 combat:request만 발행
  if (enemy) {
    const minReq = Number(army.minWarManpower) || 20;
    if (army.isTrained !== true) {
      notify(`[${army.name}] 군대는 훈련 미완료 상태라 교전할 수 없습니다.`, "warn");
      return false;
    }
    if (Number(army.manpower) < minReq) {
      notify(`[${army.name}] 병력이 최소 교전 인원(${minReq}명) 미만입니다.`, "warn");
      return false;
    }
    state.moveTarget = null;
    refresh();
    return triggerCombatRequest({
      destTile,
      destKey,
      armyId: army.id,
      shipId: null,
      enemyTarget: enemy,
      player
    });
  }

  army.x = nx;
  army.y = ny;
  army.movedThisTurn = supplied ? false : true;

  // 적 메인 석궁 사거리 진입 피해 정산 (군대 방어력 경감 적용)
  let ballistaNote = "";
  if (popAPI?.applyBallistaStrikesToArmy) {
    const strike = popAPI.applyBallistaStrikesToArmy(army, nx, ny, null, player);
    if (strike?.hits?.length > 0) {
      ballistaNote = ` · 적 메인 석궁 피해 -${strike.totalDamage} (방어력 ${strike.defensePower})`;
      notify(`적 메인 석궁 피격! ${army.name} 피해 -${strike.totalDamage} (방어력 ${strike.defensePower} 경감)`, "warn");
    }
  }
  const roadBonus = popAPI?.getRoadMoveBonusAt ? popAPI.getRoadMoveBonusAt(nx, ny, player) : 0;

  const nextOwned = { ...(player.world?.ownedTiles || {}), [destKey]: true };

  await core.savePlayerPatch({
    armies,
    "world/ownedTiles": nextOwned
  });

  state.selectedKey = destKey;
  state.moveTarget = null;
  addTurnLog(
    `메인 군대 [${army.name}] -> (${nx},${ny}) 이동 및 점거${supplied ? " [보급]" : ""}${roadBonus > 0 ? ` [메인 길 +${roadBonus}]` : ""}${ballistaNote}`
  );
  refresh();
  return true;
}

async function moveShip(id, nx, ny) {
  const core = getCore();
  const player = getPlayerSafe();
  if (!core || !player) return false;

  const ships = deepClone(player.ships || []);
  const idx = ships.findIndex((s) => s && s.id === id);
  if (idx === -1) return false;

  const ship = ships[idx];
  const supplied = Boolean(window.PopBuildingAPI?.isPositionSupplied?.(ship.x, ship.y, player));
  if (ship.movedThisTurn && !supplied) {
    notify("이 선박은 이번 턴에 이미 항해했습니다. (메인 보급 범위 외)", "warn");
    return false;
  }

  const dist = Math.abs(Number(ship.x) - nx) + Math.abs(Number(ship.y) - ny);
  if (dist !== 1 || !isPassableFor("ship", nx, ny)) {
    notify("선박은 인접한 바다 또는 항구 1칸만 이동할 수 있습니다.", "warn");
    return false;
  }

  const destTile = getTile(nx, ny);
  const destKey = tileKeyOf(nx, ny);
  const enemy = getEnemyAt(nx, ny);

  if (enemy) {
    state.moveTarget = null;
    refresh();
    return triggerCombatRequest({
      destTile,
      destKey,
      armyId: ship.cargoArmyId || null,
      shipId: ship.id,
      enemyTarget: enemy,
      player
    });
  }

  ship.x = nx;
  ship.y = ny;
  ship.movedThisTurn = supplied ? false : true;

  const patch = { ships };

  // 탑승 중인 군대 좌표 동기화
  if (ship.cargoArmyId) {
    const armies = deepClone(player.armies || []);
    const embarked = armies.find((a) => a && a.id === ship.cargoArmyId);
    if (embarked) {
      embarked.x = nx;
      embarked.y = ny;
      patch.armies = armies;
    }
  }

  await core.savePlayerPatch(patch);

  state.selectedKey = destKey;
  state.moveTarget = null;
  addTurnLog(`선박 [${ship.name}] -> (${nx},${ny}) 항해 완료${supplied ? " [보급]" : ""}`);
  refresh();
  return true;
}

/* ============================================================================
 * 9. 턴 진행 ([다음 턴 진행]) & 자원 채집 정산
 * ============================================================================ */
function addTurnLog(text) {
  const player = getPlayerSafe();
  const turn = Number(player?.world?.turn) || 1;
  state.turnLogs.unshift(`[${turn}일차] ${text}`);
  if (state.turnLogs.length > 30) state.turnLogs.pop();
}

async function advanceTurn() {
  const core = getCore();
  const player = getPlayerSafe();
  if (!core || !player) return;

  const world = player.world || {};
  const nextTurn = (Number(world.turn) || 1) + 1;

  const nextScouts = deepClone(world.scouts || []);
  const nextShips = deepClone(player.ships || []);
  const nextArmies = deepClone(player.armies || []);
  const nextResources = deepClone(player.resources || { gold: 0, food_t1: 0 });
  const nextMaterials = deepClone(player.materials || {});
  const nextRelics = { ...(world.relicsCollected || {}) };
  const tileCitizens = world.tileCitizens || {};

  // 1) 모든 이동 제한 초기화
  nextScouts.forEach((s) => {
    if (s) s.movedThisTurn = false;
  });
  nextShips.forEach((s) => {
    if (s) s.movedThisTurn = false;
  });
  nextArmies.forEach((a) => {
    if (a) a.movedThisTurn = false;
  });

  // 2) 정찰대 및 시민 주둔 타일 채집 정산
  const gathered = {};
  const gatheredTiles = new Set();

  const gatherAtTile = (tileKey, unitRef) => {
    const { x, y } = parseTileKey(tileKey);
    const tile = getTile(x, y);
    if (!tile || !tile.resource) return;

    const rInfo = RESOURCE_INFO[tile.resource];
    if (!rInfo) return;

    // 성지/온천 회복
    if (tile.resource === "sanctuary") {
      if (unitRef && Number(unitRef.fatigue) > 0) {
        unitRef.fatigue = Math.max(0, Number(unitRef.fatigue) - 25);
        addTurnLog(`성지(${tileKey})에서 정찰대 피로도 회복`);
      }
      return;
    }

    // 고대 유물 1회성 발굴
    if (tile.resource === "ancient_relic") {
      if (!nextRelics[tileKey]) {
        nextRelics[tileKey] = true;
        nextMaterials.ancient_relic = (Number(nextMaterials.ancient_relic) || 0) + 1;
        nextResources.gold = (Number(nextResources.gold) || 0) + 120;
        gathered.ancient_relic = (gathered.ancient_relic || 0) + 1;
        gathered.gold = (gathered.gold || 0) + 120;
        addTurnLog(`고대 유물(${tileKey}) 최초 발굴! 유물 +1, 황금 +120`);
      }
      return;
    }

    // 동일 타일 중복 채집 방지
    if (gatheredTiles.has(tileKey)) return;
    gatheredTiles.add(tileKey);

    const amount = rInfo.yield;
    if (rInfo.bucket === "resources") {
      nextResources[tile.resource] = (Number(nextResources[tile.resource]) || 0) + amount;
    } else if (rInfo.bucket === "materials") {
      nextMaterials[tile.resource] = (Number(nextMaterials[tile.resource]) || 0) + amount;
    }
    gathered[tile.resource] = (gathered[tile.resource] || 0) + amount;

    // 방사능 코어 피로도 누적
    if (tile.resource === "rad_core" && unitRef) {
      unitRef.fatigue = Math.min(100, (Number(unitRef.fatigue) || 0) + 20);
      addTurnLog(`방사능 코어(${tileKey}) 채집: 정찰대 피로도 +20`);
    }
  };

  for (const sc of nextScouts) {
    if (!sc) continue;
    const pos = getScoutCoords(sc);
    gatherAtTile(tileKeyOf(pos.x, pos.y), sc);
  }
  for (const [key, cnt] of Object.entries(tileCitizens)) {
    if (Number(cnt) > 0) {
      const { x, y } = parseTileKey(key);
      const tile = getTile(x, y);
      // 아무 건물도 설치하지 않아도 숲 타일에 인구를 배치하면 턴당 식량 +50 수확
      if (tile && tile.terrain === "forest") {
        nextResources.food_t1 = (Number(nextResources.food_t1) || 0) + 50;
        gathered.food_t1 = (gathered.food_t1 || 0) + 50;
        addTurnLog(`숲(${key}) 시민 채집: 식량 +50`);
      }
      gatherAtTile(key, null);
    }
  }

  // 3) 슬래시 경로 부분 패치 저장 (world 통째 덮어쓰기 절대 금지)
  await core.savePlayerPatch({
    "world/turn": nextTurn,
    "world/scouts": nextScouts,
    "world/relicsCollected": nextRelics,
    resources: nextResources,
    materials: nextMaterials,
    ships: nextShips,
    armies: nextArmies
  });

  const gatherSummary = Object.entries(gathered)
    .map(([k, v]) => `${RESOURCE_INFO[k]?.tag || k} +${v}`)
    .join(", ");
  addTurnLog(gatherSummary ? `턴 채집: ${gatherSummary}` : "턴 진행 완료");

  // 4) 4~6번 모듈 연동 이벤트 발행
  core.emit("turn:advance", {
    turn: nextTurn,
    gathered,
    mapApi: window.WorldMapAPI
  });

  notify(`제 ${nextTurn}일차로 진행했습니다.`, "success");
  refresh();
}

/* ============================================================================
 * 10. 멀티플레이 프레즌스 동기화 (자기 갱신 루프 원천 차단)
 * ============================================================================ */
function rebuildEnemyIndex(presenceMap, myNick) {
  state.enemyIndex.clear();
  if (!presenceMap || typeof presenceMap !== "object") return;

  for (const [nick, entry] of Object.entries(presenceMap)) {
    if (!entry || nick === myNick) continue;
    const armies = Array.isArray(entry.armies) ? entry.armies : [];
    for (const a of armies) {
      if (!a || !inBounds(Number(a.x), Number(a.y))) continue;
      const key = tileKeyOf(Number(a.x), Number(a.y));
      state.enemyIndex.set(key, {
        id: a.id || `enemy_${nick}_${key}`,
        owner: nick,
        name: a.name || `${nick}의 군대`,
        manpower: Number(a.manpower) || 30,
        isPlayer: true,
        kind: "army"
      });
    }
    const ships = Array.isArray(entry.ships) ? entry.ships : [];
    for (const s of ships) {
      if (!s || !inBounds(Number(s.x), Number(s.y))) continue;
      const key = tileKeyOf(Number(s.x), Number(s.y));
      state.enemyIndex.set(key, {
        id: s.id || `enemy_ship_${nick}_${key}`,
        owner: nick,
        name: s.name || `${nick}의 함선`,
        shipName: s.name || `${nick}의 함선`,
        shipHp: Number(s.hp) || 120,
        shipMaxHp: Number(s.maxHp) || 120,
        manpower: Number(s.cargoCitizens) || 20,
        isPlayer: true,
        kind: "ship"
      });
    }
  }
}

function buildOtherPresenceSignature(presenceMap, myNick) {
  if (!presenceMap || typeof presenceMap !== "object") return "";
  const others = {};
  for (const [nick, entry] of Object.entries(presenceMap)) {
    if (nick === myNick) continue;
    others[nick] = {
      armies: entry?.armies || [],
      ships: entry?.ships || []
    };
  }
  return JSON.stringify(others);
}

function subscribeWorldPresence() {
  const core = getCore();
  if (!core?.subscribeNode || state.presenceUnsub) return;

  state.presenceUnsub = core.subscribeNode("world/presence", (data) => {
    const player = getPlayerSafe();
    const myNick = getNickname(player);
    const nextSig = buildOtherPresenceSignature(data, myNick);

    // 내 닉네임 키만 바뀐 경우 refresh() 호출 금지 (무한 루프 차단)
    if (nextSig === state.lastOtherPresenceSignature) return;

    state.lastOtherPresenceSignature = nextSig;
    rebuildEnemyIndex(data, myNick);
    refresh();
  });
}

function pushMyPresence(player) {
  const core = getCore();
  if (!core?.updateNode || !player) return;
  const now = Date.now();
  if (now - state.lastPresencePushAt < 5000) return;
  state.lastPresencePushAt = now;

  const myNick = getNickname(player);
  const summary = {
    homeTile: player.world?.homeTile || "4,4",
    armies: (player.armies || [])
      .filter((a) => a && !a.isEmbarked)
      .map((a) => ({ id: a.id, name: a.name, x: a.x, y: a.y, manpower: a.manpower })),
    ships: (player.ships || []).map((s) => ({
      id: s.id,
      name: s.name,
      x: s.x,
      y: s.y,
      hp: s.hp,
      maxHp: s.maxHp
    })),
    updatedAt: now
  };

  core.updateNode(`world/presence/${myNick}`, summary).catch(() => {});
}

/* ============================================================================
 * 11. DOM 최초 1회 생성 & Dirty-Diff 부분 갱신
 * ============================================================================ */
function buildMapDom(container) {
  container.classList.add("is-mounted");
  container.innerHTML = `
    <div class="map-layout">
      <div class="map-stage">
        <div class="wm-toolbar">
          <div class="wm-toolbar-group">
            <button type="button" class="btn btn-outline btn-sm" id="wm-btn-zoom-out">-</button>
            <span id="wm-zoom-label" style="min-width:44px; text-align:center;">90%</span>
            <button type="button" class="btn btn-outline btn-sm" id="wm-btn-zoom-in">+</button>
            <button type="button" class="btn btn-outline btn-sm" id="wm-btn-home">본진으로</button>
          </div>
          <div class="wm-toolbar-group">
            <span style="color:var(--text-secondary);">48×30 대륙·해양 전술판 · 1턴 1칸 이동</span>
          </div>
        </div>
        <div class="map-viewport" id="wm-viewport">
          <div class="map-grid-layer" id="wm-grid-layer"></div>
          <div class="map-minimap" id="wm-minimap">
            <canvas id="wm-minimap-canvas" width="${MAP_WIDTH * 4}" height="${MAP_HEIGHT * 4}"></canvas>
            <div class="minimap-viewport-box" id="wm-minimap-box"></div>
          </div>
        </div>
      </div>
      <aside class="map-side-panel" id="wm-side-panel"></aside>
    </div>
  `;

  state.els.viewport = container.querySelector("#wm-viewport");
  state.els.gridLayer = container.querySelector("#wm-grid-layer");
  state.els.minimapCanvas = container.querySelector("#wm-minimap-canvas");
  state.els.minimapBox = container.querySelector("#wm-minimap-box");
  state.els.sidePanel = container.querySelector("#wm-side-panel");
  state.els.zoomLabel = container.querySelector("#wm-zoom-label");

  // 1,440개 타일 DOM 최초 1회 생성
  const gridLayer = state.els.gridLayer;
  gridLayer.style.width = `${MAP_WIDTH * TILE_SIZE}px`;
  gridLayer.style.height = `${MAP_HEIGHT * TILE_SIZE}px`;
  gridLayer.style.display = "grid";
  gridLayer.style.gridTemplateColumns = `repeat(${MAP_WIDTH}, ${TILE_SIZE}px)`;
  gridLayer.style.gridTemplateRows = `repeat(${MAP_HEIGHT}, ${TILE_SIZE}px)`;

  const frag = document.createDocumentFragment();
  state.tileEls.clear();
  state.tileHashes.clear();

  for (let y = 0; y < MAP_HEIGHT; y++) {
    for (let x = 0; x < MAP_WIDTH; x++) {
      const tile = state.grid[y][x];
      const el = document.createElement("div");
      el.className = `map-tile terrain-${tile.terrain} fog-unexplored`;
      el.dataset.x = String(x);
      el.dataset.y = String(y);
      el.dataset.key = tile.key;
      el.innerHTML = `<span class="tile-label"></span><div class="wm-tile-badges"></div>`;
      frag.appendChild(el);
      state.tileEls.set(tile.key, el);
    }
  }
  gridLayer.appendChild(frag);

  // 우측 패널 고정 뼈대 + 3개 외부 확장 슬롯 생성
  state.els.sidePanel.innerHTML = `
    <div id="wm-panel-core"></div>
    <div id="world-slot-pop-building"></div>
    <div id="world-slot-naval-army"></div>
    <div id="world-slot-combat"></div>
    <div id="wm-panel-logs"></div>
  `;

  bindMapInteractions(container);
}

function updateDirtyTiles(player) {
  if (!player) return;

  const world = player.world || {};
  const explored = world.exploredTiles || {};
  const owned = world.ownedTiles || {};
  const tileCitizens = world.tileCitizens || {};
  const buildings = player.buildings || {};
  const relicsCollected = world.relicsCollected || {};

  // 타일별 유닛 집계 맵
  const scoutMap = new Map();
  for (const sc of world.scouts || []) {
    if (!sc) continue;
    const pos = getScoutCoords(sc);
    const k = tileKeyOf(pos.x, pos.y);
    scoutMap.set(k, (scoutMap.get(k) || 0) + 1);
  }
  const armyMap = new Map();
  for (const a of player.armies || []) {
    if (!a || a.isEmbarked) continue;
    const k = tileKeyOf(Number(a.x), Number(a.y));
    armyMap.set(k, (armyMap.get(k) || 0) + 1);
  }
  const shipMap = new Map();
  for (const s of player.ships || []) {
    if (!s) continue;
    const k = tileKeyOf(Number(s.x), Number(s.y));
    shipMap.set(k, (shipMap.get(k) || 0) + 1);
  }

  for (let y = 0; y < MAP_HEIGHT; y++) {
    for (let x = 0; x < MAP_WIDTH; x++) {
      const tile = state.grid[y][x];
      const key = tile.key;

      const isVisible = state.visibleKeys.has(key);
      const isExplored = isVisible || Boolean(explored[key]);
      const isSelected = state.selectedKey === key;
      const isMovable = state.movableKeys.has(key);
      const isOwned = Boolean(owned[key]);
      const citizens = Number(tileCitizens[key]) || 0;
      const building = buildings[key] || null;
      const scoutCnt = scoutMap.get(key) || 0;
      const armyCnt = armyMap.get(key) || 0;
      const shipCnt = shipMap.get(key) || 0;
      const enemy = isVisible ? state.enemyIndex.get(key) || null : null;
      const relicDone = tile.resource === "ancient_relic" && Boolean(relicsCollected[key]);

      const hash = [
        isVisible ? 2 : isExplored ? 1 : 0,
        isSelected ? 1 : 0,
        isMovable ? 1 : 0,
        isOwned ? 1 : 0,
        citizens,
        building ? `${building.type}:${building.workers}` : "",
        scoutCnt,
        armyCnt,
        shipCnt,
        enemy ? enemy.id : "",
        relicDone ? 1 : 0
      ].join("|");

      if (state.tileHashes.get(key) === hash) continue;
      state.tileHashes.set(key, hash);

      const el = state.tileEls.get(key);
      if (!el) continue;

      const fogCls = isVisible ? "fog-visible" : isExplored ? "fog-explored" : "fog-unexplored";
      const ownerCls = isOwned ? "owner-ally" : enemy ? "owner-enemy" : "owner-neutral";
      el.className =
        `map-tile terrain-${tile.terrain} ${fogCls} ${ownerCls}` +
        (isSelected ? " tile-selected" : "") +
        (isMovable ? " tile-movable" : "");

      const labelEl = el.firstElementChild;
      const badgeBox = el.lastElementChild;

      if (!isExplored) {
        labelEl.textContent = "";
        badgeBox.innerHTML = "";
        continue;
      }

      if (key === (world.homeTile || "4,4")) {
        labelEl.textContent = "본진";
      } else if (building) {
        labelEl.textContent = building.name || building.type;
      } else if (tile.resource && !relicDone) {
        labelEl.textContent = RESOURCE_INFO[tile.resource]?.tag || "";
      } else {
        labelEl.textContent = TERRAIN_INFO[tile.terrain]?.short || "";
      }

      let topBadges = "";
      let botBadges = "";
      if (citizens > 0) {
        topBadges += `<span class="tile-unit-badge">민${citizens}</span>`;
      }
      if (scoutCnt > 0) {
        topBadges += `<span class="tile-unit-badge">정${scoutCnt}</span>`;
      }
      if (armyCnt > 0) {
        botBadges += `<span class="tile-army-badge">군${armyCnt}</span>`;
      }
      if (shipCnt > 0) {
        botBadges += `<span class="tile-ship-badge">함${shipCnt}</span>`;
      }
      if (enemy) {
        botBadges += `<span class="tile-army-badge" style="color:#f87171;">적</span>`;
      }

      badgeBox.innerHTML = `
        <div class="wm-badge-row">${topBadges}</div>
        <div class="wm-badge-row">${botBadges}</div>
      `;
    }
  }
}

/* ============================================================================
 * 12. 카메라 & 미니맵
 * ============================================================================ */
function applyCameraTransform() {
  if (!state.els.gridLayer || !state.els.viewport) return;
  const vpW = state.els.viewport.clientWidth || 800;
  const vpH = state.els.viewport.clientHeight || 500;
  const mapW = MAP_WIDTH * TILE_SIZE * state.zoom;
  const mapH = MAP_HEIGHT * TILE_SIZE * state.zoom;

  const minX = Math.min(0, vpW - mapW);
  const minY = Math.min(0, vpH - mapH);
  state.camX = clamp(state.camX, minX, 0);
  state.camY = clamp(state.camY, minY, 0);

  state.els.gridLayer.style.transform = `translate3d(${Math.round(state.camX)}px, ${Math.round(state.camY)}px, 0) scale(${state.zoom})`;
  if (state.els.zoomLabel) {
    state.els.zoomLabel.textContent = `${Math.round(state.zoom * 100)}%`;
  }
  updateMinimapViewportBox();
}

function focusTile(x, y) {
  if (!state.els.viewport) return;
  const vpW = state.els.viewport.clientWidth || 800;
  const vpH = state.els.viewport.clientHeight || 500;
  const targetPxX = (x + 0.5) * TILE_SIZE * state.zoom;
  const targetPxY = (y + 0.5) * TILE_SIZE * state.zoom;
  state.camX = vpW / 2 - targetPxX;
  state.camY = vpH / 2 - targetPxY;
  applyCameraTransform();
}

function updateMinimapViewportBox() {
  const box = state.els.minimapBox;
  const canvas = state.els.minimapCanvas;
  const vp = state.els.viewport;
  if (!box || !canvas || !vp) return;

  const mapW = MAP_WIDTH * TILE_SIZE * state.zoom;
  const mapH = MAP_HEIGHT * TILE_SIZE * state.zoom;
  const cW = canvas.clientWidth || canvas.width;
  const cH = canvas.clientHeight || canvas.height;

  const leftRatio = clamp(-state.camX / mapW, 0, 1);
  const topRatio = clamp(-state.camY / mapH, 0, 1);
  const widthRatio = clamp(vp.clientWidth / mapW, 0.05, 1);
  const heightRatio = clamp(vp.clientHeight / mapH, 0.05, 1);

  box.style.left = `${leftRatio * cW}px`;
  box.style.top = `${topRatio * cH}px`;
  box.style.width = `${widthRatio * cW}px`;
  box.style.height = `${heightRatio * cH}px`;
}

function drawMinimap(player) {
  const canvas = state.els.minimapCanvas;
  if (!canvas || !player) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const scale = 4;
  const explored = player.world?.exploredTiles || {};
  const owned = player.world?.ownedTiles || {};

  ctx.fillStyle = "#0b0f14";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  for (let y = 0; y < MAP_HEIGHT; y++) {
    for (let x = 0; x < MAP_WIDTH; x++) {
      const tile = state.grid[y][x];
      const key = tile.key;
      const vis = state.visibleKeys.has(key);
      const exp = vis || Boolean(explored[key]);
      if (!exp) continue;

      ctx.fillStyle = TERRAIN_INFO[tile.terrain]?.color || "#333";
      ctx.globalAlpha = vis ? 1.0 : 0.45;
      ctx.fillRect(x * scale, y * scale, scale, scale);

      if (owned[key]) {
        ctx.fillStyle = "#60a5fa";
        ctx.globalAlpha = 0.5;
        ctx.fillRect(x * scale, y * scale, scale, scale);
      }
      if (vis && state.enemyIndex.has(key)) {
        ctx.fillStyle = "#ef4444";
        ctx.globalAlpha = 1.0;
        ctx.fillRect(x * scale, y * scale, scale, scale);
      }
    }
  }
  ctx.globalAlpha = 1.0;
  updateMinimapViewportBox();
}

function bindMapInteractions(container) {
  const vp = state.els.viewport;
  const gridLayer = state.els.gridLayer;
  const minimap = container.querySelector("#wm-minimap");

  // 줌 & 본진 버튼
  container.querySelector("#wm-btn-zoom-in")?.addEventListener("click", () => {
    state.zoom = clamp(state.zoom + 0.15, MIN_ZOOM, MAX_ZOOM);
    applyCameraTransform();
  });
  container.querySelector("#wm-btn-zoom-out")?.addEventListener("click", () => {
    state.zoom = clamp(state.zoom - 0.15, MIN_ZOOM, MAX_ZOOM);
    applyCameraTransform();
  });
  container.querySelector("#wm-btn-home")?.addEventListener("click", () => {
    const p = getPlayerSafe();
    const home = parseTileKey(p?.world?.homeTile || "4,4");
    selectTile(home.x, home.y);
    focusTile(home.x, home.y);
  });

  // 마우스 휠 줌
  vp.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.1 : -0.1;
      state.zoom = clamp(state.zoom + delta, MIN_ZOOM, MAX_ZOOM);
      applyCameraTransform();
    },
    { passive: false }
  );

  // 마우스/터치 드래그 팬
  const startDrag = (clientX, clientY) => {
    state.dragging = true;
    state.dragMoved = false;
    state.dragStartX = clientX - state.camX;
    state.dragStartY = clientY - state.camY;
    vp.classList.add("is-dragging");
  };
  const moveDrag = (clientX, clientY) => {
    if (!state.dragging) return;
    const nx = clientX - state.dragStartX;
    const ny = clientY - state.dragStartY;
    if (Math.abs(nx - state.camX) > 4 || Math.abs(ny - state.camY) > 4) {
      state.dragMoved = true;
    }
    state.camX = nx;
    state.camY = ny;
    applyCameraTransform();
  };
  const endDrag = () => {
    state.dragging = false;
    vp.classList.remove("is-dragging");
  };

  vp.addEventListener("mousedown", (e) => {
    if (e.target.closest("#wm-minimap")) return;
    startDrag(e.clientX, e.clientY);
  });
  window.addEventListener("mousemove", (e) => moveDrag(e.clientX, e.clientY));
  window.addEventListener("mouseup", endDrag);

  vp.addEventListener(
    "touchstart",
    (e) => {
      if (e.target.closest("#wm-minimap") || e.touches.length !== 1) return;
      startDrag(e.touches[0].clientX, e.touches[0].clientY);
    },
    { passive: true }
  );
  vp.addEventListener(
    "touchmove",
    (e) => {
      if (!state.dragging || e.touches.length !== 1) return;
      moveDrag(e.touches[0].clientX, e.touches[0].clientY);
    },
    { passive: true }
  );
  vp.addEventListener("touchend", endDrag);

  // 타일 클릭 (이동 모드 우선 처리 -> 아니면 새 타일 선택)
  gridLayer.addEventListener("click", (e) => {
    if (state.dragMoved) return;
    const tileEl = e.target.closest(".map-tile");
    if (!tileEl) return;
    const x = Number(tileEl.dataset.x);
    const y = Number(tileEl.dataset.y);
    const key = tileKeyOf(x, y);

    if (state.moveTarget && state.movableKeys.has(key)) {
      const { kind, id } = state.moveTarget;
      if (kind === "scout") moveScout(id, x, y);
      else if (kind === "army") moveArmy(id, x, y);
      else if (kind === "ship") moveShip(id, x, y);
      return;
    }

    // 이동 모드가 아니거나 이동 불가 타일 클릭 시 이동 모드 해제 후 타일 선택
    state.moveTarget = null;
    selectTile(x, y);
  });

  // 미니맵 클릭/드래그 카메라 이동
  const panFromMinimap = (clientX, clientY) => {
    const rect = state.els.minimapCanvas.getBoundingClientRect();
    const rx = clamp((clientX - rect.left) / rect.width, 0, 1);
    const ry = clamp((clientY - rect.top) / rect.height, 0, 1);
    focusTile(Math.floor(rx * MAP_WIDTH), Math.floor(ry * MAP_HEIGHT));
  };

  minimap.addEventListener("mousedown", (e) => {
    e.stopPropagation();
    state.minimapDragging = true;
    panFromMinimap(e.clientX, e.clientY);
  });
  window.addEventListener("mousemove", (e) => {
    if (state.minimapDragging) panFromMinimap(e.clientX, e.clientY);
  });
  window.addEventListener("mouseup", () => {
    state.minimapDragging = false;
  });
}

/* ============================================================================
 * 13. 우측 패널 렌더링 & 4~6번 확장 슬롯 호출
 * ============================================================================ */
function renderSidePanel(player) {
  if (!state.els.sidePanel || !player) return;

  const coreSlot = state.els.sidePanel.querySelector("#wm-panel-core");
  const logsSlot = state.els.sidePanel.querySelector("#wm-panel-logs");
  const popSlot = state.els.sidePanel.querySelector("#world-slot-pop-building");
  const navalSlot = state.els.sidePanel.querySelector("#world-slot-naval-army");
  const combatSlot = state.els.sidePanel.querySelector("#world-slot-combat");

  const world = player.world || {};
  const turn = Number(world.turn) || 1;
  const { x, y } = parseTileKey(state.selectedKey);
  const tile = getTile(x, y) || state.grid[4][4];
  const tileKey = tile.key;

  const isVisible = state.visibleKeys.has(tileKey);
  const isExplored = isVisible || Boolean(world.exploredTiles?.[tileKey]);
  const isOwned = Boolean(world.ownedTiles?.[tileKey]);
  const citizens = Number(world.tileCitizens?.[tileKey]) || 0;
  const building = player.buildings?.[tileKey] || null;
  const enemy = isVisible ? state.enemyIndex.get(tileKey) || null : null;

  // 현재 타일에 주둔한 이동 가능 유닛 조회
  const tileScouts = (world.scouts || [])
    .map((s, idx) => ({ scout: s, idx }))
    .filter(({ scout }) => {
      if (!scout) return false;
      const pos = getScoutCoords(scout);
      return pos.x === tile.x && pos.y === tile.y;
    });

  const tileArmies = (player.armies || []).filter(
    (a) => a && !a.isEmbarked && Number(a.x) === tile.x && Number(a.y) === tile.y
  );

  const tileShips = (player.ships || []).filter(
    (s) => s && Number(s.x) === tile.x && Number(s.y) === tile.y
  );

  const res = player.resources || {};
  const mat = player.materials || {};

  const moveBannerHtml = state.moveTarget
    ? `
      <div class="wm-move-banner">
        <span><strong>[이동 모드]</strong> 지도에서 파란 점선 인접 1칸을 클릭하세요.</span>
        <button type="button" class="btn btn-outline btn-sm" id="wm-btn-cancel-move">취소</button>
      </div>
    `
    : "";

  let movableUnitsHtml = "";
  const unitRows = [];

  for (const { scout, idx } of tileScouts) {
    const active = state.moveTarget?.kind === "scout" && state.moveTarget?.id === scout.id;
    const moved = Boolean(scout.movedThisTurn);
    unitRows.push(`
      <div class="wm-unit-row ${active ? "is-active-move" : ""}">
        <span>[정찰] ${escapeHtml(getScoutName(scout, idx))} (${getScoutManpower(scout)}명)</span>
        <button type="button" class="btn btn-outline btn-sm" data-move-kind="scout" data-move-id="${escapeHtml(scout.id)}" ${moved ? "disabled" : ""}>
          ${moved ? "이동완료" : active ? "선택됨" : "1칸 이동"}
        </button>
      </div>
    `);
  }

  for (const a of tileArmies) {
    const active = state.moveTarget?.kind === "army" && state.moveTarget?.id === a.id;
    const moved = Boolean(a.movedThisTurn);
    unitRows.push(`
      <div class="wm-unit-row ${active ? "is-active-move" : ""}">
        <span>[군대] ${escapeHtml(a.name)} (${Number(a.manpower) || 0}명)</span>
        <button type="button" class="btn btn-outline btn-sm" data-move-kind="army" data-move-id="${escapeHtml(a.id)}" ${moved ? "disabled" : ""}>
          ${moved ? "이동완료" : active ? "선택됨" : "1칸 이동"}
        </button>
      </div>
    `);
  }

  for (const s of tileShips) {
    const active = state.moveTarget?.kind === "ship" && state.moveTarget?.id === s.id;
    const moved = Boolean(s.movedThisTurn);
    unitRows.push(`
      <div class="wm-unit-row ${active ? "is-active-move" : ""}">
        <span>[선박] ${escapeHtml(s.name)} (HP ${s.hp}/${s.maxHp})</span>
        <button type="button" class="btn btn-outline btn-sm" data-move-kind="ship" data-move-id="${escapeHtml(s.id)}" ${moved ? "disabled" : ""}>
          ${moved ? "항해완료" : active ? "선택됨" : "1칸 항해"}
        </button>
      </div>
    `);
  }

  if (unitRows.length > 0) {
    movableUnitsHtml = `
      <div class="wm-panel-section">
        <div class="wm-section-head"><span>이 타일의 이동 가능 유닛</span></div>
        ${moveBannerHtml}
        <div class="wm-unit-list">${unitRows.join("")}</div>
      </div>
    `;
  } else if (state.moveTarget) {
    movableUnitsHtml = `<div class="wm-panel-section">${moveBannerHtml}</div>`;
  }

  const terrainName = isExplored ? TERRAIN_INFO[tile.terrain]?.name || tile.terrain : "미탐험 지역";
  const combatLabel = isExplored ? getCombatTerrainLabel(tile.combatType) : "-";
  const resName =
    isExplored && tile.resource
      ? RESOURCE_INFO[tile.resource]?.name +
        (tile.resource === "ancient_relic" && world.relicsCollected?.[tileKey] ? " (발굴 완료)" : "")
      : "없음";
  const ownerText = isOwned ? "아군 영토" : enemy ? `적군 (${enemy.owner || "적"})` : "중립";

  coreSlot.innerHTML = `
    <div class="wm-panel-section">
      <div class="wm-section-head">
        <span>제 ${turn}일차</span>
        <button type="button" class="btn btn-primary btn-sm" id="wm-btn-next-turn">다음 턴 진행</button>
      </div>
      <div class="wm-res-grid">
        <div class="wm-res-cell"><span>황금</span><strong>${Math.floor(Number(res.gold) || 0)}</strong></div>
        <div class="wm-res-cell"><span>식량</span><strong>${Math.floor(Number(res.food_t1) || 0)}</strong></div>
        <div class="wm-res-cell"><span>목재</span><strong>${Math.floor(Number(mat.wood) || 0)}</strong></div>
        <div class="wm-res-cell"><span>석재</span><strong>${Math.floor(Number(mat.stone) || 0)}</strong></div>
        <div class="wm-res-cell"><span>철</span><strong>${Math.floor(Number(mat.iron) || 0)}</strong></div>
        <div class="wm-res-cell"><span>결정</span><strong>${Math.floor(Number(mat.tactical_crystal) || 0)}</strong></div>
      </div>
    </div>

    <div class="wm-panel-section">
      <div class="wm-section-head">
        <span>선택 타일 (${tile.x}, ${tile.y})</span>
        <span style="font-size:11px; color:var(--text-secondary);">${isVisible ? "시야 내" : isExplored ? "탐험됨" : "안개"}</span>
      </div>
      <table class="wm-kv-table">
        <tr><td>지형 / 전투 분류</td><td>${escapeHtml(terrainName)} (${escapeHtml(combatLabel)})</td></tr>
        <tr><td>소유권</td><td>${escapeHtml(ownerText)}</td></tr>
        <tr><td>자원 노드</td><td>${escapeHtml(resName)}</td></tr>
        <tr><td>주둔 시민</td><td>${citizens}명</td></tr>
        <tr><td>건물</td><td>${building ? escapeHtml(`${building.name} (${building.workers}/${building.requiredWorkers})`) : "없음"}</td></tr>
        ${enemy ? `<tr><td>포착된 적</td><td style="color:#f87171;">${escapeHtml(enemy.name)} (${enemy.manpower}명)</td></tr>` : ""}
      </table>
    </div>

    ${movableUnitsHtml}
  `;

  // 코어 패널 버튼 바인딩
  coreSlot.querySelector("#wm-btn-next-turn")?.addEventListener("click", () => {
    advanceTurn();
  });
  coreSlot.querySelector("#wm-btn-cancel-move")?.addEventListener("click", () => {
    state.moveTarget = null;
    refresh();
  });
  coreSlot.querySelectorAll("[data-move-kind]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const kind = btn.dataset.moveKind;
      const id = btn.dataset.moveId;
      if (state.moveTarget?.kind === kind && state.moveTarget?.id === id) {
        state.moveTarget = null;
      } else {
        state.moveTarget = { kind, id };
      }
      refresh();
    });
  });

  // 턴 로그
  logsSlot.innerHTML = `
    <div class="wm-panel-section" style="margin-top:10px;">
      <div class="wm-section-head"><span>월드맵 기록</span></div>
      <div class="wm-log-list">
        ${
          state.turnLogs.length > 0
            ? state.turnLogs.map((l) => `<div class="wm-log-item">${escapeHtml(l)}</div>`).join("")
            : `<div class="wm-log-item">기록이 없습니다.</div>`
        }
      </div>
    </div>
  `;

  // 4~6번 외부 모듈 렌더러 호출
  const slots = {
    popBuilding: popSlot,
    navalArmy: navalSlot,
    combat: combatSlot
  };
  for (const [id, fn] of state.panelRenderers.entries()) {
    try {
      fn({
        tile,
        tileKey,
        isVisible,
        isExplored,
        player,
        slots,
        api: WorldMapAPI
      });
    } catch (err) {
      console.warn(`[WorldMap] 패널 렌더러(${id}) 오류:`, err);
    }
  }
}

/* ============================================================================
 * 14. rAF 통합 refresh() & 선택 제어
 * ============================================================================ */
function refreshNow() {
  if (!state.mounted || isRefreshing) return;
  const core = getCore();
  if (core?.state?.activeTab && core.state.activeTab !== "world") return;

  isRefreshing = true;
  try {
    const player = getPlayerSafe();
    if (!player) return;
    recomputeVision(player);
    computeMovableKeys(player);
    updateDirtyTiles(player);
    drawMinimap(player);
    renderSidePanel(player);
    pushMyPresence(player);
  } finally {
    isRefreshing = false;
  }
}

function refresh() {
  if (!state.mounted || refreshQueued) return;
  refreshQueued = true;
  requestAnimationFrame(() => {
    refreshQueued = false;
    refreshNow();
  });
}

function selectTile(x, y) {
  if (!inBounds(x, y)) return;
  state.selectedKey = tileKeyOf(x, y);
  refresh();
}

/* ============================================================================
 * 15. 공용 API (window.WorldMapAPI & export { WorldMapAPI })
 * ============================================================================ */
export const WorldMapAPI = {
  getTile(x, y) {
    return getTile(x, y);
  },
  getMapSize() {
    return { width: MAP_WIDTH, height: MAP_HEIGHT };
  },
  getSelectedTile() {
    const { x, y } = parseTileKey(state.selectedKey);
    return getTile(x, y);
  },
  getVisibleTiles() {
    return Array.from(state.visibleKeys);
  },
  selectTile(x, y) {
    selectTile(x, y);
  },
  focusTile(x, y) {
    focusTile(x, y);
  },
  refresh() {
    refresh();
  },
  registerPanelRenderer(id, fn) {
    if (typeof id !== "string" || typeof fn !== "function") return () => {};
    state.panelRenderers.set(id, fn);
    refresh();
    return () => state.panelRenderers.delete(id);
  },
  getCombatTerrainType(terrain) {
    return getCombatTerrainType(terrain);
  },
  isPassableFor(kind, x, y) {
    return isPassableFor(kind, x, y);
  },
  moveScout(id, nx, ny) {
    return moveScout(id, nx, ny);
  },
  moveShip(id, nx, ny) {
    return moveShip(id, nx, ny);
  },
  moveArmy(id, nx, ny) {
    return moveArmy(id, nx, ny);
  },
  getEnemyAt(x, y) {
    return getEnemyAt(x, y);
  }
};

window.WorldMapAPI = WorldMapAPI;

/* ============================================================================
 * 16. GameCore 모듈 등록 ({ mount, onEnter } 객체 형태)
 * ============================================================================ */
function bindCoreEventsOnce() {
  const core = getCore();
  if (!core || coreListenersBound) return;
  coreListenersBound = true;

  core.on("player:updated", () => {
    refresh();
  });
  core.on("synergy:recalc", () => {
    refresh();
  });
  core.on("combat:finished", () => {
    refresh();
  });
  core.on("tab:changed", (payload) => {
    if (payload?.tabId === "world") {
      refresh();
    }
  });
}

function mountWorldModule(container) {
  injectWorldMapHelperStyles();
  state.container = container;
  buildMapDom(container);
  state.mounted = true;

  bindCoreEventsOnce();
  subscribeWorldPresence();

  const p = getPlayerSafe();
  const home = parseTileKey(p?.world?.homeTile || "4,4");
  state.selectedKey = tileKeyOf(home.x, home.y);

  refreshNow();
  requestAnimationFrame(() => focusTile(home.x, home.y));
}

function onEnterWorldModule() {
  if (!state.mounted) return;
  refresh();
  requestAnimationFrame(() => applyCameraTransform());
}

function registerWorldModule() {
  const core = getCore();
  if (!core?.registerModule) return false;
  core.registerModule("world", {
    mount: mountWorldModule,
    onEnter: onEnterWorldModule
  });
  return true;
}

if (!registerWorldModule()) {
  let tries = 0;
  const timer = setInterval(() => {
    tries++;
    if (registerWorldModule() || tries >= 50) {
      clearInterval(timer);
    }
  }, 150);
}
