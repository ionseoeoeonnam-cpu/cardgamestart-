// world_map.js — 제국 전술기 48x30 월드맵 단독 모듈 (v3 스키마 완전 호환)
import { GameCore as ImportedGameCore } from "./firebase_core.js";

const Core = ImportedGameCore || window.GameCore;

const MAP_WIDTH = 48;
const MAP_HEIGHT = 30;
const TILE_SIZE = 46;
const MIN_ZOOM = 0.45;
const MAX_ZOOM = 1.6;
const MAP_SEED = 20260419;
const PRESENCE_ROOT = "world/presence";

const TERRAIN_META = {
  plain: { name: "평지", short: "평", passLand: true, passSea: false, combatType: "육지전", color: "#d8dfc8" },
  forest: { name: "숲", short: "숲", passLand: true, passSea: false, combatType: "육지전", color: "#9db88a" },
  mountain: { name: "산맥", short: "산", passLand: false, passSea: false, combatType: "육지전", color: "#8c877d" },
  river: { name: "강", short: "강", passLand: true, passSea: false, combatType: "강변 전투", color: "#7ba9c9" },
  "shallow-sea": { name: "연안 해역", short: "연", passLand: false, passSea: true, combatType: "해상전", color: "#6898ba" },
  "deep-sea": { name: "심해", short: "심", passLand: false, passSea: true, combatType: "해상전", color: "#3d6687" },
  port: { name: "항구 후보지", short: "항", passLand: true, passSea: true, combatType: "육지전", color: "#c9b58a" },
  special: { name: "특수 지대", short: "특", passLand: true, passSea: false, combatType: "육지전", color: "#b7a4c9" }
};

const RESOURCE_META = {
  farm: { name: "비옥한 농지", short: "농", bucket: "resources", field: "food_t1", baseYield: 14, unitLabel: "식량" },
  mine: { name: "황금 광산", short: "금", bucket: "resources", field: "gold", baseYield: 18, unitLabel: "황금" },
  lumber: { name: "원시림 벌목지", short: "목", bucket: "materials", field: "wood", baseYield: 12, unitLabel: "목재" },
  quarry: { name: "석재 채석장", short: "석", bucket: "materials", field: "stone", baseYield: 10, unitLabel: "석재" },
  iron_vein: { name: "철광맥", short: "철", bucket: "materials", field: "iron", baseYield: 8, unitLabel: "철" },
  tactical_crystal: { name: "전술 결정 지맥", short: "결", bucket: "materials", field: "tactical_crystal", baseYield: 2, unitLabel: "전술 결정", special: true },
  rad_core: { name: "방사능 코어 지대", short: "방", bucket: "materials", field: "rad_core", baseYield: 2, unitLabel: "방사능 코어", special: true },
  ancient_relic: { name: "고대 유물 유적", short: "유", bucket: "materials", field: "ancient_relic", baseYield: 1, unitLabel: "고대 유물", special: true, oneTime: true },
  sanctuary: { name: "성지 / 온천", short: "성", bucket: null, field: null, baseYield: 0, unitLabel: "피로 회복", special: true }
};

/* ============================================================================
 * 1. 고정 시드 PRNG & 48x30 대륙·해양 월드맵 생성기
 * ============================================================================ */

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2D(x, y, seed) {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function smoothNoise2D(x, y, scale, seed) {
  const sx = x / scale;
  const sy = y / scale;
  const x0 = Math.floor(sx);
  const y0 = Math.floor(sy);
  const fx = sx - x0;
  const fy = sy - y0;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);

  const a = hash2D(x0, y0, seed);
  const b = hash2D(x0 + 1, y0, seed);
  const c = hash2D(x0, y0 + 1, seed);
  const d = hash2D(x0 + 1, y0 + 1, seed);

  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2D(x, y, seed) {
  const n1 = smoothNoise2D(x, y, 7.5, seed) * 0.55;
  const n2 = smoothNoise2D(x, y, 3.8, seed + 101) * 0.3;
  const n3 = smoothNoise2D(x, y, 1.9, seed + 211) * 0.15;
  return n1 + n2 + n3;
}

function keyOf(x, y) {
  return `${x},${y}`;
}

function parseKey(key) {
  if (typeof key !== "string") return null;
  const parts = key.split(",");
  if (parts.length !== 2) return null;
  const x = Number(parts[0]);
  const y = Number(parts[1]);
  if (!Number.isInteger(x) || !Number.isInteger(y)) return null;
  return { x, y };
}

function inBounds(x, y) {
  return x >= 0 && x < MAP_WIDTH && y >= 0 && y < MAP_HEIGHT;
}

function getNeighbors4(x, y) {
  const list = [];
  if (y > 0) list.push({ x, y: y - 1, dir: "N" });
  if (y < MAP_HEIGHT - 1) list.push({ x, y: y + 1, dir: "S" });
  if (x > 0) list.push({ x: x - 1, y, dir: "W" });
  if (x < MAP_WIDTH - 1) list.push({ x: x + 1, y, dir: "E" });
  return list;
}

function getCombatTerrainType(terrain) {
  const meta = TERRAIN_META[terrain];
  return meta ? meta.combatType : "육지전";
}

function generateDeterministicWorld() {
  const rng = mulberry32(MAP_SEED);
  const tiles = new Array(MAP_WIDTH * MAP_HEIGHT);

  // 중앙 해협 내 섬 중심 좌표 4곳
  const islands = [
    { cx: 23, cy: 6, rx: 2.6, ry: 2.2 },
    { cx: 26, cy: 14, rx: 3.1, ry: 2.7 },
    { cx: 22, cy: 22, rx: 2.5, ry: 2.4 },
    { cx: 28, cy: 25, rx: 2.4, ry: 2.0 }
  ];

  // 1단계: 고도 기반 육지/바다/산맥/숲 분류
  for (let y = 0; y < MAP_HEIGHT; y++) {
    for (let x = 0; x < MAP_WIDTH; x++) {
      const n = fbm2D(x, y, MAP_SEED);
      const moisture = fbm2D(x + 97, y + 53, MAP_SEED + 777);

      // 서쪽 본토 (x: 0..18 근처)
      const westEdge = 16.5 + (smoothNoise2D(x, y, 5.5, MAP_SEED + 17) - 0.5) * 6.5;
      const westMask = x <= westEdge ? 1 - Math.max(0, (x - (westEdge - 3.5)) / 4.2) : 0;

      // 동쪽 신대륙 (x: 32..47 근처)
      const eastEdge = 32.5 + (smoothNoise2D(x, y, 5.5, MAP_SEED + 31) - 0.5) * 6.5;
      const eastMask = x >= eastEdge ? 1 - Math.max(0, ((eastEdge + 3.5) - x) / 4.2) : 0;

      // 중앙 섬들
      let islandMask = 0;
      for (let i = 0; i < islands.length; i++) {
        const isl = islands[i];
        const dx = (x - isl.cx) / isl.rx;
        const dy = (y - isl.cy) / isl.ry;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d < 1.25) {
          islandMask = Math.max(islandMask, 1.15 - d);
        }
      }

      // 남북 극지 해안 약간 정리
      const borderFade = (y === 0 || y === MAP_HEIGHT - 1) ? -0.18 : 0;
      const elevation = Math.max(westMask, eastMask, islandMask) * 0.72 + n * 0.42 + borderFade;

      let terrain = "deep-sea";
      let region = "central_sea";
      if (westMask > 0.35 && x < 21) region = "west_mainland";
      else if (eastMask > 0.35 && x > 28) region = "east_continent";
      else if (islandMask > 0.35) region = "central_island";

      if (elevation >= 0.52) {
        if (elevation >= 0.88 && (x > 7 || y > 8)) {
          terrain = "mountain";
        } else if (moisture >= 0.56) {
          terrain = "forest";
        } else {
          terrain = "plain";
        }
      } else {
        terrain = "deep-sea";
      }

      tiles[y * MAP_WIDTH + x] = {
        x,
        y,
        key: keyOf(x, y),
        terrain,
        region,
        resource: null
      };
    }
  }

  const at = (x, y) => (inBounds(x, y) ? tiles[y * MAP_WIDTH + x] : null);

  // 2단계: 시작 거점 (4,4) 주변 안전 구역 보장
  for (let dy = -3; dy <= 3; dy++) {
    for (let dx = -3; dx <= 3; dx++) {
      const tx = 4 + dx;
      const ty = 4 + dy;
      const tile = at(tx, ty);
      if (!tile) continue;
      if (Math.abs(dx) <= 2 && Math.abs(dy) <= 2) {
        tile.terrain = (dx === 0 && dy === 0) ? "plain" : (Math.abs(dx + dy) === 3 ? "forest" : "plain");
        tile.region = "west_mainland";
      } else if (tile.terrain === "mountain" || tile.terrain === "deep-sea") {
        tile.terrain = "plain";
        tile.region = "west_mainland";
      }
    }
  }

  // 3단계: 강(river) 3줄 조각 (서쪽 본토 2줄, 동쪽 신대륙 1줄)
  function carveRiver(startX, startY, targetX, stepDirX) {
    let cx = startX;
    let cy = startY;
    let guard = 0;
    while (guard++ < 60 && inBounds(cx, cy)) {
      const t = at(cx, cy);
      if (!t || t.terrain === "deep-sea") break;
      if (!(cx >= 3 && cx <= 5 && cy >= 3 && cy <= 5)) {
        t.terrain = "river";
      }
      if ((stepDirX > 0 && cx >= targetX) || (stepDirX < 0 && cx <= targetX)) break;
      const r = rng();
      if (r < 0.62) {
        cx += stepDirX;
      } else if (r < 0.81 && cy + 1 < MAP_HEIGHT - 2) {
        cy += 1;
      } else if (cy - 1 > 1) {
        cy -= 1;
      } else {
        cx += stepDirX;
      }
    }
  }

  carveRiver(2, 11, 18, 1);
  carveRiver(3, 22, 17, 1);
  carveRiver(45, 13, 30, -1);

  // 4단계: 육지 인접 바다를 shallow-sea(연안 해역)로 승격 (반경 2칸 연안)
  const isLandTerrain = (ter) => ter !== "deep-sea" && ter !== "shallow-sea";
  for (let y = 0; y < MAP_HEIGHT; y++) {
    for (let x = 0; x < MAP_WIDTH; x++) {
      const t = at(x, y);
      if (t.terrain !== "deep-sea") continue;
      let nearLand = false;
      for (let dy = -2; dy <= 2 && !nearLand; dy++) {
        for (let dx = -2; dx <= 2 && !nearLand; dx++) {
          if (Math.abs(dx) + Math.abs(dy) > 3) continue;
          const nb = at(x + dx, y + dy);
          if (nb && isLandTerrain(nb.terrain)) nearLand = true;
        }
      }
      if (nearLand) t.terrain = "shallow-sea";
    }
  }

  // 5단계: 해안 항구 후보지(port) 배치 — 육지 중 shallow-sea와 직교 인접한 타일 선별
  const portCandidates = [];
  for (let y = 1; y < MAP_HEIGHT - 1; y++) {
    for (let x = 1; x < MAP_WIDTH - 1; x++) {
      const t = at(x, y);
      if (t.terrain !== "plain" && t.terrain !== "forest") continue;
      const nbs = getNeighbors4(x, y);
      const touchesShallow = nbs.some((n) => at(n.x, n.y)?.terrain === "shallow-sea");
      const touchesPassableLand = nbs.some((n) => {
        const nt = at(n.x, n.y)?.terrain;
        return nt === "plain" || nt === "forest" || nt === "river";
      });
      if (touchesShallow && touchesPassableLand) {
        portCandidates.push(t);
      }
    }
  }

  const placedPorts = [];
  function tryPlacePorts(filterFn, maxCount, minDist) {
    const filtered = portCandidates.filter(filterFn);
    for (let i = 0; i < filtered.length && placedPorts.filter(filterFn).length < maxCount; i++) {
      const idx = Math.floor(rng() * filtered.length);
      const cand = filtered[idx];
      if (!cand || cand.terrain === "port") continue;
      const tooClose = placedPorts.some((p) => Math.hypot(p.x - cand.x, p.y - cand.y) < minDist);
      if (tooClose) continue;
      cand.terrain = "port";
      placedPorts.push(cand);
    }
  }

  // 서쪽 본토 해안 항구 4개, 중앙 섬 항구 3개, 동쪽 신대륙 항구 4개
  tryPlacePorts((t) => t.x <= 20, 4, 6);
  tryPlacePorts((t) => t.x > 20 && t.x < 30, 3, 5);
  tryPlacePorts((t) => t.x >= 30, 4, 6);

  // 시작 거점(4,4)에서 가장 가까운 서쪽 해안에 확정 항구 1개 보장
  if (!placedPorts.some((p) => p.x <= 20 && p.y <= 12)) {
    const northWestPort = portCandidates
      .filter((t) => t.x <= 20 && t.y <= 12)
      .sort((a, b) => Math.hypot(a.x - 4, a.y - 4) - Math.hypot(b.x - 4, b.y - 4))[0];
    if (northWestPort) {
      northWestPort.terrain = "port";
      placedPorts.push(northWestPort);
    }
  }

  // 6단계: 시작 거점 주변 기초 자원 5종 보장
  const starterNodes = [
    { x: 5, y: 4, terrain: "plain", resource: "farm" },
    { x: 4, y: 5, terrain: "forest", resource: "lumber" },
    { x: 3, y: 4, terrain: "plain", resource: "mine" },
    { x: 5, y: 3, terrain: "plain", resource: "quarry" },
    { x: 3, y: 5, terrain: "plain", resource: "iron_vein" }
  ];
  for (const s of starterNodes) {
    const t = at(s.x, s.y);
    if (t) {
      t.terrain = s.terrain;
      t.resource = s.resource;
    }
  }

  // 7단계: 일반 자원 노드 배치
  for (let y = 0; y < MAP_HEIGHT; y++) {
    for (let x = 0; x < MAP_WIDTH; x++) {
      const t = at(x, y);
      if (t.resource || (x === 4 && y === 4)) continue;
      if (t.terrain === "plain") {
        const r = rng();
        if (r < 0.085) t.resource = "farm";
        else if (r < 0.135) t.resource = "mine";
        else if (r < 0.175) t.resource = "quarry";
        else if (r < 0.21) t.resource = "iron_vein";
      } else if (t.terrain === "forest") {
        if (rng() < 0.24) t.resource = "lumber";
      } else if (t.terrain === "river") {
        if (rng() < 0.16) t.resource = "farm";
      }
    }
  }

  // 8단계: 특수 자원 지대(terrain-special) 배치
  const specialQuota = [
    // 서쪽 본토 (적당량)
    { type: "tactical_crystal", count: 3, filter: (t) => t.x <= 19 && Math.hypot(t.x - 4, t.y - 4) >= 5 },
    { type: "rad_core", count: 2, filter: (t) => t.x <= 19 && Math.hypot(t.x - 4, t.y - 4) >= 8 },
    { type: "ancient_relic", count: 3, filter: (t) => t.x <= 19 && Math.hypot(t.x - 4, t.y - 4) >= 7 },
    { type: "sanctuary", count: 3, filter: (t) => t.x <= 19 && Math.hypot(t.x - 4, t.y - 4) >= 5 },
    // 중앙 섬 (희귀 보상)
    { type: "tactical_crystal", count: 2, filter: (t) => t.x > 19 && t.x < 31 },
    { type: "ancient_relic", count: 2, filter: (t) => t.x > 19 && t.x < 31 },
    { type: "sanctuary", count: 1, filter: (t) => t.x > 19 && t.x < 31 },
    // 동쪽 신대륙 (고밀도 특수 자원)
    { type: "tactical_crystal", count: 5, filter: (t) => t.x >= 31 },
    { type: "rad_core", count: 5, filter: (t) => t.x >= 31 },
    { type: "ancient_relic", count: 5, filter: (t) => t.x >= 31 },
    { type: "sanctuary", count: 3, filter: (t) => t.x >= 31 }
  ];

  const placedSpecials = [];
  for (const q of specialQuota) {
    const candidates = tiles.filter(
      (t) =>
        (t.terrain === "plain" || t.terrain === "forest") &&
        !t.resource &&
        !(t.x === 4 && t.y === 4) &&
        q.filter(t)
    );
    let placed = 0;
    let tries = 0;
    while (placed < q.count && tries++ < 160 && candidates.length > 0) {
      const pick = candidates[Math.floor(rng() * candidates.length)];
      if (!pick || pick.terrain === "special") continue;
      const tooClose = placedSpecials.some((p) => Math.hypot(p.x - pick.x, p.y - pick.y) < 3.5);
      if (tooClose) continue;
      pick.terrain = "special";
      pick.resource = q.type;
      placedSpecials.push(pick);
      placed++;
    }
  }

  return tiles;
}

/* ============================================================================
 * 2. 월드맵 모듈 상태 & DOM/카메라/렌더링 엔진
 * ============================================================================ */

const WORLD_TILES = generateDeterministicWorld();

const state = {
  mounted: false,
  container: null,
  viewportEl: null,
  gridLayerEl: null,
  minimapCanvas: null,
  minimapCtx: null,
  minimapBoxEl: null,
  sidePanelEl: null,
  headerSectionEl: null,
  tileSectionEl: null,
  scoutSectionEl: null,
  logSectionEl: null,
  slots: {
    popBuilding: null,
    navalArmy: null,
    combat: null
  },

  tileEls: new Array(MAP_WIDTH * MAP_HEIGHT),
  tileRenderCache: new Array(MAP_WIDTH * MAP_HEIGHT),

  // 카메라 상태
  camX: 0,
  camY: 0,
  zoom: 1.0,
  isDragging: false,
  dragPointerId: null,
  dragStartX: 0,
  dragStartY: 0,
  dragCamStartX: 0,
  dragCamStartY: 0,
  dragMovedDist: 0,
  minimapDragging: false,

  // 선택 및 이동 모드
  selectedKey: "4,4",
  activeScoutId: null,
  movableKeys: new Set(),

  // 시야 및 멀티플레이 적 상태
  visibleSet: new Set(),
  presenceMap: {},
  enemyByTile: new Map(),

  // 턴 로그 & 확장 렌더러
  turnLogs: [],
  panelRenderers: new Map(),

  // 구독 해제 핸들러
  unsubs: [],
  presenceSyncTimer: null,
  initialBootstrapDone: false
};

function getTile(x, y) {
  if (!inBounds(x, y)) return null;
  return WORLD_TILES[y * MAP_WIDTH + x];
}

function getTileByKey(key) {
  const pos = parseKey(key);
  return pos ? getTile(pos.x, pos.y) : null;
}

function getPlayerSafe() {
  const raw = Core && typeof Core.getPlayer === "function" ? Core.getPlayer() : null;
  const p = raw || {};
  const world = p.world || {};
  const homeTile = typeof world.homeTile === "string" ? world.homeTile : "4,4";
  return {
    raw: p,
    id: p.uid || p.id || p.playerId || "local_commander",
    name: p.name || p.nickname || p.displayName || "지휘관",
    resources: {
      gold: Number(p.resources?.gold || 0),
      food_t1: Number(p.resources?.food_t1 || 0)
    },
    materials: Object.assign(
      { wood: 0, stone: 0, iron: 0, tactical_crystal: 0, rad_core: 0, ancient_relic: 0 },
      p.materials || {}
    ),
    population: {
      total: Number(p.population?.total || 0),
      available: Number(p.population?.available || 0),
      infants: Array.isArray(p.population?.infants) ? p.population.infants : [],
      assignedToBuildings: Number(p.population?.assignedToBuildings || 0),
      inScouts: Number(p.population?.inScouts || 0),
      inArmies: Number(p.population?.inArmies || 0)
    },
    world: {
      turn: Number(world.turn || 1),
      mapSize: { width: MAP_WIDTH, height: MAP_HEIGHT },
      homeTile,
      exploredTiles: Object.assign({}, world.exploredTiles || {}),
      ownedTiles: Object.assign({}, world.ownedTiles || {}),
      tileCitizens: Object.assign({}, world.tileCitizens || {}),
      scouts: Array.isArray(world.scouts) ? world.scouts.map((s) => Object.assign({}, s)) : [],
      relicsCollected: Object.assign({}, world.relicsCollected || {})
    },
    buildings: p.buildings || {},
    ships: Array.isArray(p.ships) ? p.ships : [],
    armies: Array.isArray(p.armies) ? p.armies : [],
    cards: Array.isArray(p.cards) ? p.cards : [],
    combat: p.combat || { activeRoomId: null, inCombat: false, lastResult: null }
  };
}

function isPassableFor(unitKind, x, y) {
  const tile = getTile(x, y);
  if (!tile) return false;
  const meta = TERRAIN_META[tile.terrain];
  if (!meta) return false;
  if (unitKind === "ship" || unitKind === "naval") {
    return meta.passSea;
  }
  return meta.passLand;
}

function addTurnLog(text) {
  const player = getPlayerSafe();
  const entry = `[${player.world.turn}일차] ${text}`;
  state.turnLogs.unshift(entry);
  if (state.turnLogs.length > 16) {
    state.turnLogs.length = 16;
  }
}

/* ============================================================================
 * 3. 전장의 안개 (3단계 시야 계산) & 공유 DB Presence 동기화
 * ============================================================================ */

function addVisionCircle(set, cx, cy, radius) {
  const r2 = radius * radius;
  const minX = Math.max(0, cx - radius);
  const maxX = Math.min(MAP_WIDTH - 1, cx + radius);
  const minY = Math.max(0, cy - radius);
  const maxY = Math.min(MAP_HEIGHT - 1, cy + radius);
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy <= r2) {
        set.add(keyOf(x, y));
      }
    }
  }
}

function recomputeVision(player) {
  const visible = new Set();

  // 1) 본진 (반경 3)
  const home = parseKey(player.world.homeTile) || { x: 4, y: 4 };
  addVisionCircle(visible, home.x, home.y, 3);

  // 2) 내 소유 건물 (반경 3)
  for (const bKey of Object.keys(player.buildings)) {
    const b = player.buildings[bKey];
    if (!b) continue;
    if (b.owner && b.owner !== player.id) continue;
    const pos = Number.isInteger(b.x) && Number.isInteger(b.y) ? { x: b.x, y: b.y } : parseKey(bKey);
    if (pos) addVisionCircle(visible, pos.x, pos.y, 3);
  }

  // 3) 정찰대 (각 정찰대의 visionRadius, 기본 3)
  for (const scout of player.world.scouts) {
    if (!scout) continue;
    const sx = Number(scout.x);
    const sy = Number(scout.y);
    if (inBounds(sx, sy)) {
      const vr = Math.max(2, Math.min(6, Number(scout.visionRadius || 3)));
      addVisionCircle(visible, sx, sy, vr);
    }
  }

  // 4) 시민 주둔 타일 (반경 2)
  for (const cKey of Object.keys(player.world.tileCitizens)) {
    if (Number(player.world.tileCitizens[cKey]) > 0) {
      const pos = parseKey(cKey);
      if (pos) addVisionCircle(visible, pos.x, pos.y, 2);
    }
  }

  // 5) 아군 선박 (반경 2)
  for (const ship of player.ships) {
    if (!ship) continue;
    const sx = Number(ship.x);
    const sy = Number(ship.y);
    if (inBounds(sx, sy)) addVisionCircle(visible, sx, sy, 2);
  }

  // 6) 아군 육상 군대 (승선 중이 아닌 경우 반경 2)
  for (const army of player.armies) {
    if (!army || army.isEmbarked) continue;
    const ax = Number(army.x);
    const ay = Number(army.y);
    if (inBounds(ax, ay)) addVisionCircle(visible, ax, ay, 2);
  }

  state.visibleSet = visible;

  // 새로 밝혀진 타일을 exploredTiles에 반영
  const newlyExplored = {};
  let hasNew = false;
  for (const k of visible) {
    if (!player.world.exploredTiles[k]) {
      newlyExplored[k] = true;
      hasNew = true;
    }
  }

  if (hasNew && Core && typeof Core.savePlayerPatch === "function") {
    const mergedExplored = Object.assign({}, player.world.exploredTiles, newlyExplored);
    const patch = {
      world: Object.assign({}, player.world, {
        exploredTiles: mergedExplored
      })
    };
    if (!player.world.ownedTiles[player.world.homeTile]) {
      patch.world.ownedTiles = Object.assign({}, player.world.ownedTiles, {
        [player.world.homeTile]: true
      });
    }
    Core.savePlayerPatch(patch);
  }

  return visible;
}

function rebuildEnemyIndex(myId) {
  const map = new Map();
  const ensure = (key) => {
    if (!map.has(key)) {
      map.set(key, { owners: [], scouts: [], armies: [], ships: [], buildings: [] });
    }
    return map.get(key);
  };

  for (const uid of Object.keys(state.presenceMap || {})) {
    if (uid === myId) continue;
    const data = state.presenceMap[uid];
    if (!data || typeof data !== "object") continue;
    const ownerName = data.name || uid;

    if (data.ownedTiles && typeof data.ownedTiles === "object") {
      for (const k of Object.keys(data.ownedTiles)) {
        if (data.ownedTiles[k]) ensure(k).owners.push({ uid, name: ownerName });
      }
    }

    if (Array.isArray(data.scouts)) {
      for (const s of data.scouts) {
        if (!s || !inBounds(Number(s.x), Number(s.y))) continue;
        ensure(keyOf(Number(s.x), Number(s.y))).scouts.push(Object.assign({ ownerUid: uid, ownerName }, s));
      }
    }

    if (Array.isArray(data.armies)) {
      for (const a of data.armies) {
        if (!a || a.isEmbarked || !inBounds(Number(a.x), Number(a.y))) continue;
        ensure(keyOf(Number(a.x), Number(a.y))).armies.push(Object.assign({ ownerUid: uid, ownerName }, a));
      }
    }

    if (Array.isArray(data.ships)) {
      for (const sh of data.ships) {
        if (!sh || !inBounds(Number(sh.x), Number(sh.y))) continue;
        ensure(keyOf(Number(sh.x), Number(sh.y))).ships.push(Object.assign({ ownerUid: uid, ownerName }, sh));
      }
    }

    if (data.buildings && typeof data.buildings === "object") {
      for (const bk of Object.keys(data.buildings)) {
        const b = data.buildings[bk];
        if (!b) continue;
        ensure(bk).buildings.push(Object.assign({ ownerUid: uid, ownerName }, b));
      }
    }
  }

  state.enemyByTile = map;
}

function schedulePresenceSync(player) {
  if (!Core || typeof Core.writeNode !== "function") return;
  if (!player.id || player.id === "local_commander") return;
  if (state.presenceSyncTimer) clearTimeout(state.presenceSyncTimer);

  state.presenceSyncTimer = setTimeout(() => {
    const p = getPlayerSafe();
    const summaryBuildings = {};
    for (const bk of Object.keys(p.buildings)) {
      const b = p.buildings[bk];
      if (!b) continue;
      summaryBuildings[bk] = { id: b.id || bk, type: b.type, name: b.name || b.type, level: b.level || 1 };
    }
    const payload = {
      uid: p.id,
      name: p.name,
      homeTile: p.world.homeTile,
      ownedTiles: p.world.ownedTiles,
      scouts: p.world.scouts.map((s) => ({
        id: s.id,
        name: s.name || "정찰대",
        x: s.x,
        y: s.y,
        size: s.size || s.members || 1
      })),
      armies: p.armies
        .filter((a) => !a.isEmbarked)
        .map((a) => ({
          id: a.id,
          name: a.name || "군단",
          x: a.x,
          y: a.y,
          manpower: a.manpower || 0,
          isTrained: Boolean(a.isTrained),
          cardCount: Array.isArray(a.cards) ? a.cards.length : 0
        })),
      ships: p.ships.map((sh) => ({
        id: sh.id,
        type: sh.type,
        name: sh.name || "함선",
        x: sh.x,
        y: sh.y,
        hp: sh.hp || 0
      })),
      buildings: summaryBuildings,
      updatedAt: Date.now()
    };
    Promise.resolve(Core.writeNode(`${PRESENCE_ROOT}/${p.id}`, payload)).catch(() => {});
  }, 450);
}

/* ============================================================================
 * 4. 이동 규칙 (엄격한 1턴 = 인접 1칸) & 무료 영토 점거 & 전투 이벤트 위임
 * ============================================================================ */

function computeMovableKeys(player) {
  const set = new Set();
  if (!state.activeScoutId) {
    state.movableKeys = set;
    return set;
  }
  const scout = player.world.scouts.find((s) => s.id === state.activeScoutId);
  if (!scout || scout.movedThisTurn) {
    state.movableKeys = set;
    return set;
  }
  const nbs = getNeighbors4(Number(scout.x), Number(scout.y));
  for (const n of nbs) {
    if (isPassableFor("land", n.x, n.y)) {
      set.add(keyOf(n.x, n.y));
    }
  }
  state.movableKeys = set;
  return set;
}

async function moveScout(scoutId, nx, ny) {
  const player = getPlayerSafe();
  const idx = player.world.scouts.findIndex((s) => s.id === scoutId);
  if (idx < 0) return false;

  const scout = player.world.scouts[idx];
  if (scout.movedThisTurn) {
    Core?.toast?.("이 정찰대는 이번 턴에 이미 이동했습니다.", "warning");
    return false;
  }

  const dist = Math.abs(nx - Number(scout.x)) + Math.abs(ny - Number(scout.y));
  if (dist !== 1) {
    Core?.toast?.("1턴에 상하좌우 인접 1칸만 이동할 수 있습니다.", "warning");
    return false;
  }

  if (!isPassableFor("land", nx, ny)) {
    Core?.toast?.("산맥이나 바다로는 육상 정찰대가 진입할 수 없습니다.", "warning");
    return false;
  }

  const destKey = keyOf(nx, ny);
  const nextScouts = player.world.scouts.map((s, i) =>
    i === idx ? Object.assign({}, s, { x: nx, y: ny, movedThisTurn: true }) : s
  );

  // 무료 영토 점거
  const nextOwned = Object.assign({}, player.world.ownedTiles, { [destKey]: true });
  const nextExplored = Object.assign({}, player.world.exploredTiles);

  // 도착 지점 시야 즉시 확장
  const vr = Math.max(2, Math.min(6, Number(scout.visionRadius || 3)));
  const tempVis = new Set();
  addVisionCircle(tempVis, nx, ny, vr);
  for (const k of tempVis) nextExplored[k] = true;

  await Core.savePlayerPatch({
    world: Object.assign({}, player.world, {
      scouts: nextScouts,
      ownedTiles: nextOwned,
      exploredTiles: nextExplored
    })
  });

  state.selectedKey = destKey;
  addTurnLog(`${scout.name || "정찰대"} → (${nx}, ${ny}) 이동 및 영토 점거`);
  Core?.toast?.(`정찰대가 (${nx}, ${ny})에 도착해 영토를 확보했습니다.`, "info");
  refresh();
  return true;
}

async function moveShip(shipId, nx, ny) {
  const player = getPlayerSafe();
  const idx = player.ships.findIndex((sh) => sh.id === shipId);
  if (idx < 0) return false;

  const ship = player.ships[idx];
  if (ship.movedThisTurn) {
    Core?.toast?.("이 선박은 이번 턴에 이미 항해했습니다.", "warning");
    return false;
  }

  const dist = Math.abs(nx - Number(ship.x)) + Math.abs(ny - Number(ship.y));
  if (dist !== 1) {
    Core?.toast?.("선박은 1턴에 인접 1칸만 항해할 수 있습니다.", "warning");
    return false;
  }

  if (!isPassableFor("ship", nx, ny)) {
    Core?.toast?.("선박은 연안, 심해, 항구 타일로만 이동할 수 있습니다.", "warning");
    return false;
  }

  const destKey = keyOf(nx, ny);
  const enemy = state.visibleSet.has(destKey) ? state.enemyByTile.get(destKey) : null;
  if (enemy && (enemy.ships.length > 0 || enemy.armies.length > 0)) {
    const destTile = getTile(nx, ny);
    Core?.emit?.("combat:request", {
      tileKey: destKey,
      x: nx,
      y: ny,
      terrain: destTile.terrain,
      combatType: getCombatTerrainType(destTile.terrain),
      attackerShipId: ship.id,
      attackerArmyId: ship.cargoArmyId || null,
      defender: enemy.ships[0] || enemy.armies[0]
    });
    Core?.toast?.("적 함대와 조우했습니다! 전투 시스템으로 전환합니다.", "warning");
    return false;
  }

  const nextShips = player.ships.map((sh, i) =>
    i === idx ? Object.assign({}, sh, { x: nx, y: ny, movedThisTurn: true }) : sh
  );

  await Core.savePlayerPatch({ ships: nextShips });
  state.selectedKey = destKey;
  addTurnLog(`${ship.name || "선박"} → (${nx}, ${ny}) 항해`);
  refresh();
  return true;
}

async function moveArmy(armyId, nx, ny) {
  const player = getPlayerSafe();
  const idx = player.armies.findIndex((a) => a.id === armyId);
  if (idx < 0) return false;

  const army = player.armies[idx];
  if (army.isEmbarked) {
    Core?.toast?.("승선 중인 군대는 선박을 통해 이동하거나 상륙해야 합니다.", "warning");
    return false;
  }
  if (army.movedThisTurn) {
    Core?.toast?.("이 군대는 이번 턴에 이미 행군했습니다.", "warning");
    return false;
  }

  const dist = Math.abs(nx - Number(army.x)) + Math.abs(ny - Number(army.y));
  if (dist !== 1) {
    Core?.toast?.("군대는 1턴에 상하좌우 인접 1칸만 행군할 수 있습니다.", "warning");
    return false;
  }

  if (!isPassableFor("land", nx, ny)) {
    Core?.toast?.("육상 군대가 진입할 수 없는 지형입니다.", "warning");
    return false;
  }

  const destKey = keyOf(nx, ny);
  const destTile = getTile(nx, ny);

  // 이동은 이동, 전투는 전투: 시야 내 적 군대가 있으면 combat:request 이벤트만 발행
  const enemy = state.visibleSet.has(destKey) ? state.enemyByTile.get(destKey) : null;
  if (enemy && enemy.armies.length > 0) {
    Core?.emit?.("combat:request", {
      tileKey: destKey,
      x: nx,
      y: ny,
      terrain: destTile.terrain,
      combatType: getCombatTerrainType(destTile.terrain),
      attackerArmyId: army.id,
      defender: enemy.armies[0]
    });
    addTurnLog(`${army.name || "군대"}가 (${nx}, ${ny}) 적 군대와 교전 요청`);
    Core?.toast?.(`(${nx}, ${ny})에서 적 군대와 조우했습니다. 전투를 개시합니다.`, "warning");
    return false;
  }

  const nextArmies = player.armies.map((a, i) =>
    i === idx ? Object.assign({}, a, { x: nx, y: ny, movedThisTurn: true }) : a
  );
  const nextOwned = Object.assign({}, player.world.ownedTiles, { [destKey]: true });

  await Core.savePlayerPatch({
    armies: nextArmies,
    world: Object.assign({}, player.world, {
      ownedTiles: nextOwned
    })
  });

  state.selectedKey = destKey;
  addTurnLog(`${army.name || "군대"} → (${nx}, ${ny}) 행군 및 영토 점거`);
  refresh();
  return true;
}

/* ============================================================================
 * 5. 턴 진행 ([다음 턴 진행]) & 자원 채집 / 특수 지대 정산
 * ============================================================================ */

async function advanceTurn() {
  const player = getPlayerSafe();
  const nextTurn = player.world.turn + 1;

  const nextResources = Object.assign({}, player.resources);
  const nextMaterials = Object.assign({}, player.materials);
  const nextRelics = Object.assign({}, player.world.relicsCollected);

  const gathered = {
    gold: 0,
    food_t1: 0,
    wood: 0,
    stone: 0,
    iron: 0,
    tactical_crystal: 0,
    rad_core: 0,
    ancient_relic: 0
  };

  // 이동 횟수 초기화 (정찰대 / 선박 / 군대)
  const nextScouts = player.world.scouts.map((s) =>
    Object.assign({}, s, {
      movedThisTurn: false,
      fatigue: Number(s.fatigue || 0)
    })
  );
  const nextShips = player.ships.map((sh) => Object.assign({}, sh, { movedThisTurn: false }));
  const nextArmies = player.armies.map((a) => Object.assign({}, a, { movedThisTurn: false }));

  // 유닛(정찰대 또는 시민)이 주둔 중인 타일 수집
  const activeTileMap = new Map();
  for (const s of nextScouts) {
    if (!inBounds(Number(s.x), Number(s.y))) continue;
    const k = keyOf(Number(s.x), Number(s.y));
    if (!activeTileMap.has(k)) activeTileMap.set(k, { scouts: [], citizens: 0 });
    activeTileMap.get(k).scouts.push(s);
  }
  for (const ck of Object.keys(player.world.tileCitizens)) {
    const cnt = Number(player.world.tileCitizens[ck] || 0);
    if (cnt <= 0) continue;
    if (!activeTileMap.has(ck)) activeTileMap.set(ck, { scouts: [], citizens: 0 });
    activeTileMap.get(ck).citizens += cnt;
  }

  const turnEvents = [];

  for (const [k, presence] of activeTileMap.entries()) {
    const tile = getTileByKey(k);
    if (!tile || !tile.resource) continue;
    const rMeta = RESOURCE_META[tile.resource];
    if (!rMeta) continue;

    // 고대 유물 1회 채집
    if (tile.resource === "ancient_relic") {
      if (!nextRelics[k]) {
        nextRelics[k] = true;
        nextMaterials.ancient_relic = Number(nextMaterials.ancient_relic || 0) + 1;
        nextResources.gold += 150;
        nextMaterials.tactical_crystal = Number(nextMaterials.tactical_crystal || 0) + 2;
        gathered.ancient_relic += 1;
        gathered.gold += 150;
        gathered.tactical_crystal += 2;
        turnEvents.push(`(${k}) 고대 유물 발굴! 유물 +1, 황금 +150, 전술 결정 +2`);
      }
      continue;
    }

    // 성지/온천은 아래 피로 회복 루프에서 처리
    if (tile.resource === "sanctuary") continue;

    // 일반 및 반복 특수 자원 채집량 계산 (정찰대 기본 + 시민 가산)
    const scoutFactor = presence.scouts.length > 0 ? 1 : 0;
    const citizenFactor = presence.citizens > 0 ? Math.min(3, 0.5 + presence.citizens * 0.25) : 0;
    const totalMult = Math.max(1, scoutFactor + citizenFactor);
    const amount = Math.max(1, Math.round(rMeta.baseYield * totalMult));

    if (rMeta.bucket === "resources") {
      nextResources[rMeta.field] = Number(nextResources[rMeta.field] || 0) + amount;
      gathered[rMeta.field] = (gathered[rMeta.field] || 0) + amount;
    } else if (rMeta.bucket === "materials") {
      nextMaterials[rMeta.field] = Number(nextMaterials[rMeta.field] || 0) + amount;
      gathered[rMeta.field] = (gathered[rMeta.field] || 0) + amount;
    }

    // 방사능 코어 위 정찰대 피로도 누적
    if (tile.resource === "rad_core" && presence.scouts.length > 0) {
      for (const sc of presence.scouts) {
        sc.fatigue = Math.min(100, Number(sc.fatigue || 0) + 15);
      }
      turnEvents.push(`(${k}) 방사능 피폭으로 정찰대 피로도 +15`);
    }
  }

  // 성지/온천 위 또는 인접 1칸 내 정찰대 피로 회복
  for (const sc of nextScouts) {
    const sx = Number(sc.x);
    const sy = Number(sc.y);
    if (!inBounds(sx, sy)) continue;
    let nearSanctuary = false;
    const checkCoords = [{ x: sx, y: sy }, ...getNeighbors4(sx, sy)];
    for (const c of checkCoords) {
      const t = getTile(c.x, c.y);
      if (t && t.resource === "sanctuary") {
        nearSanctuary = true;
        break;
      }
    }
    if (nearSanctuary && sc.fatigue > 0) {
      const prev = sc.fatigue;
      sc.fatigue = Math.max(0, sc.fatigue - 25);
      turnEvents.push(`${sc.name || "정찰대"} 성지 휴식 (피로 ${prev}→${sc.fatigue})`);
    }
  }

  const patch = {
    resources: nextResources,
    materials: nextMaterials,
    ships: nextShips,
    armies: nextArmies,
    world: Object.assign({}, player.world, {
      turn: nextTurn,
      scouts: nextScouts,
      relicsCollected: nextRelics
    })
  };

  await Core.savePlayerPatch(patch);
  if (typeof Core.syncPlayerResources === "function") {
    Core.syncPlayerResources();
  }

  const gatheredSummary = Object.entries(gathered)
    .filter(([, val]) => val > 0)
    .map(([k, val]) => {
      const labels = {
        gold: "황금",
        food_t1: "식량",
        wood: "목재",
        stone: "석재",
        iron: "철",
        tactical_crystal: "결정",
        rad_core: "코어",
        ancient_relic: "유물"
      };
      return `${labels[k] || k} +${val}`;
    })
    .join(", ");

  addTurnLog(gatheredSummary ? `채집 정산: ${gatheredSummary}` : "새 날이 밝았습니다. (채집 없음)");
  for (const ev of turnEvents) addTurnLog(ev);

  Core?.emit?.("turn:advance", {
    turn: nextTurn,
    gathered,
    mapApi: window.WorldMapAPI
  });

  Core?.toast?.(`제 ${nextTurn}일차가 시작되었습니다.`, "success");
  refresh();
}

/* ============================================================================
 * 6. 카메라 제어 (팬/줌/포커스) & 미니맵 캔버스 동기화
 * ============================================================================ */

function clampCamera() {
  if (!state.viewportEl) return;
  const vw = state.viewportEl.clientWidth || 800;
  const vh = state.viewportEl.clientHeight || 520;
  const mapW = MAP_WIDTH * TILE_SIZE * state.zoom;
  const mapH = MAP_HEIGHT * TILE_SIZE * state.zoom;
  const pad = 120;

  if (mapW <= vw) {
    state.camX = Math.round((vw - mapW) / 2);
  } else {
    state.camX = Math.min(pad, Math.max(vw - mapW - pad, state.camX));
  }

  if (mapH <= vh) {
    state.camY = Math.round((vh - mapH) / 2);
  } else {
    state.camY = Math.min(pad, Math.max(vh - mapH - pad, state.camY));
  }
}

function applyCameraTransform() {
  if (!state.gridLayerEl) return;
  clampCamera();
  state.gridLayerEl.style.transform = `translate3d(${state.camX}px, ${state.camY}px, 0) scale(${state.zoom})`;
  updateZoomLabel();
  updateMinimapViewportBox();
}

function updateZoomLabel() {
  const btn = state.container?.querySelector('[data-action="zoom-reset"]');
  if (btn) btn.textContent = `${Math.round(state.zoom * 100)}%`;
}

function setZoom(nextZoom, pivotClientX, pivotClientY) {
  if (!state.viewportEl) return;
  const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number(nextZoom.toFixed(2))));
  if (clamped === state.zoom) return;

  const rect = state.viewportEl.getBoundingClientRect();
  const px = typeof pivotClientX === "number" ? pivotClientX - rect.left : rect.width / 2;
  const py = typeof pivotClientY === "number" ? pivotClientY - rect.top : rect.height / 2;

  const worldX = (px - state.camX) / state.zoom;
  const worldY = (py - state.camY) / state.zoom;

  state.zoom = clamped;
  state.camX = px - worldX * state.zoom;
  state.camY = py - worldY * state.zoom;
  applyCameraTransform();
}

function focusTile(x, y) {
  if (!state.viewportEl || !inBounds(x, y)) return;
  const vw = state.viewportEl.clientWidth || 800;
  const vh = state.viewportEl.clientHeight || 520;
  const centerX = (x + 0.5) * TILE_SIZE * state.zoom;
  const centerY = (y + 0.5) * TILE_SIZE * state.zoom;
  state.camX = Math.round(vw / 2 - centerX);
  state.camY = Math.round(vh / 2 - centerY);
  applyCameraTransform();
}

function updateMinimapViewportBox() {
  if (!state.minimapBoxEl || !state.viewportEl || !state.minimapCanvas) return;
  const vw = state.viewportEl.clientWidth || 800;
  const vh = state.viewportEl.clientHeight || 520;
  const totalW = MAP_WIDTH * TILE_SIZE * state.zoom;
  const totalH = MAP_HEIGHT * TILE_SIZE * state.zoom;
  const cw = state.minimapCanvas.clientWidth || state.minimapCanvas.width;
  const ch = state.minimapCanvas.clientHeight || state.minimapCanvas.height;

  const leftRatio = Math.max(0, Math.min(1, -state.camX / totalW));
  const topRatio = Math.max(0, Math.min(1, -state.camY / totalH));
  const widthRatio = Math.max(0.04, Math.min(1 - leftRatio, vw / totalW));
  const heightRatio = Math.max(0.04, Math.min(1 - topRatio, vh / totalH));

  state.minimapBoxEl.style.left = `${leftRatio * cw}px`;
  state.minimapBoxEl.style.top = `${topRatio * ch}px`;
  state.minimapBoxEl.style.width = `${widthRatio * cw}px`;
  state.minimapBoxEl.style.height = `${heightRatio * ch}px`;
}

function drawMinimap(player) {
  if (!state.minimapCtx || !state.minimapCanvas) return;
  const ctx = state.minimapCtx;
  const scale = 4; // 48*4 = 192, 30*4 = 120

  ctx.clearRect(0, 0, MAP_WIDTH * scale, MAP_HEIGHT * scale);

  for (let y = 0; y < MAP_HEIGHT; y++) {
    for (let x = 0; x < MAP_WIDTH; x++) {
      const tile = WORLD_TILES[y * MAP_WIDTH + x];
      const k = tile.key;
      const isVis = state.visibleSet.has(k);
      const isExp = isVis || Boolean(player.world.exploredTiles[k]);

      if (!isExp) {
        ctx.fillStyle = "#1f2429";
      } else {
        ctx.fillStyle = TERRAIN_META[tile.terrain]?.color || "#b8c0b0";
      }
      ctx.fillRect(x * scale, y * scale, scale, scale);

      if (isExp && !isVis) {
        ctx.fillStyle = "rgba(24, 28, 34, 0.45)";
        ctx.fillRect(x * scale, y * scale, scale, scale);
      }

      if (isExp && player.world.ownedTiles[k]) {
        ctx.fillStyle = "rgba(45, 118, 178, 0.42)";
        ctx.fillRect(x * scale, y * scale, scale, scale);
      }

      if (isVis) {
        const enemy = state.enemyByTile.get(k);
        if (enemy && (enemy.armies.length > 0 || enemy.ships.length > 0 || enemy.scouts.length > 0)) {
          ctx.fillStyle = "#c94a38";
          ctx.fillRect(x * scale, y * scale, scale, scale);
        }
      }
    }
  }

  // 아군 유닛 점 표시 (정찰대/선박/군대/본진)
  const home = parseKey(player.world.homeTile);
  if (home) {
    ctx.fillStyle = "#1d4f91";
    ctx.fillRect(home.x * scale, home.y * scale, scale, scale);
  }
  ctx.fillStyle = "#2b6cb0";
  for (const s of player.world.scouts) {
    if (inBounds(Number(s.x), Number(s.y))) {
      ctx.fillRect(Number(s.x) * scale, Number(s.y) * scale, scale, scale);
    }
  }
  ctx.fillStyle = "#1f7a5c";
  for (const a of player.armies) {
    if (!a.isEmbarked && inBounds(Number(a.x), Number(a.y))) {
      ctx.fillRect(Number(a.x) * scale, Number(a.y) * scale, scale, scale);
    }
  }
  ctx.fillStyle = "#2c5282";
  for (const sh of player.ships) {
    if (inBounds(Number(sh.x), Number(sh.y))) {
      ctx.fillRect(Number(sh.x) * scale, Number(sh.y) * scale, scale, scale);
    }
  }

  // 선택 타일 테두리
  const sel = parseKey(state.selectedKey);
  if (sel) {
    ctx.strokeStyle = "#111111";
    ctx.lineWidth = 1;
    ctx.strokeRect(sel.x * scale + 0.5, sel.y * scale + 0.5, scale - 1, scale - 1);
  }

  updateMinimapViewportBox();
}

function handleMinimapPointer(e) {
  if (!state.minimapCanvas) return;
  const rect = state.minimapCanvas.getBoundingClientRect();
  const rx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  const ry = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
  const tx = Math.min(MAP_WIDTH - 1, Math.floor(rx * MAP_WIDTH));
  const ty = Math.min(MAP_HEIGHT - 1, Math.floor(ry * MAP_HEIGHT));
  focusTile(tx, ty);
}

/* ============================================================================
 * 7. 타일 DOM 1회 생성 & Dirty-Diff 부분 갱신
 * ============================================================================ */

function buildGridDOMOnce() {
  state.gridLayerEl.innerHTML = "";
  state.gridLayerEl.style.width = `${MAP_WIDTH * TILE_SIZE}px`;
  state.gridLayerEl.style.height = `${MAP_HEIGHT * TILE_SIZE}px`;
  state.gridLayerEl.style.display = "grid";
  state.gridLayerEl.style.gridTemplateColumns = `repeat(${MAP_WIDTH}, ${TILE_SIZE}px)`;
  state.gridLayerEl.style.gridTemplateRows = `repeat(${MAP_HEIGHT}, ${TILE_SIZE}px)`;
  state.gridLayerEl.style.transformOrigin = "0 0";

  const frag = document.createDocumentFragment();
  for (let i = 0; i < WORLD_TILES.length; i++) {
    const t = WORLD_TILES[i];
    const el = document.createElement("div");
    el.className = "map-tile fog-unexplored";
    el.dataset.x = String(t.x);
    el.dataset.y = String(t.y);
    el.dataset.key = t.key;
    el.style.width = `${TILE_SIZE}px`;
    el.style.height = `${TILE_SIZE}px`;

    const label = document.createElement("span");
    label.className = "tile-label";
    el.appendChild(label);

    const badgeWrap = document.createElement("div");
    badgeWrap.className = "tile-badges";
    badgeWrap.style.pointerEvents = "none";
    el.appendChild(badgeWrap);

    state.tileEls[i] = el;
    state.tileRenderCache[i] = "";
    frag.appendChild(el);
  }
  state.gridLayerEl.appendChild(frag);
}

function indexPlayerEntities(player) {
  const scoutsByTile = new Map();
  for (const s of player.world.scouts) {
    const k = keyOf(Number(s.x), Number(s.y));
    if (!scoutsByTile.has(k)) scoutsByTile.set(k, []);
    scoutsByTile.get(k).push(s);
  }

  const shipsByTile = new Map();
  for (const sh of player.ships) {
    const k = keyOf(Number(sh.x), Number(sh.y));
    if (!shipsByTile.has(k)) shipsByTile.set(k, []);
    shipsByTile.get(k).push(sh);
  }

  const armiesByTile = new Map();
  for (const a of player.armies) {
    if (a.isEmbarked) continue;
    const k = keyOf(Number(a.x), Number(a.y));
    if (!armiesByTile.has(k)) armiesByTile.set(k, []);
    armiesByTile.get(k).push(a);
  }

  return { scoutsByTile, shipsByTile, armiesByTile };
}

function updateDirtyTiles(player) {
  const { scoutsByTile, shipsByTile, armiesByTile } = indexPlayerEntities(player);

  for (let i = 0; i < WORLD_TILES.length; i++) {
    const t = WORLD_TILES[i];
    const k = t.key;
    const isVis = state.visibleSet.has(k);
    const isExp = isVis || Boolean(player.world.exploredTiles[k]);
    const isSelected = state.selectedKey === k;
    const isMovable = state.movableKeys.has(k);

    const fogClass = isVis ? "fog-visible" : isExp ? "fog-explored" : "fog-unexplored";
    const enemy = state.enemyByTile.get(k);

    // 소유권 판정 (미탐험 시 숨김)
    let ownerClass = "owner-neutral";
    if (isExp) {
      if (player.world.ownedTiles[k] || k === player.world.homeTile) {
        ownerClass = "owner-ally";
      } else if (enemy && enemy.owners.length > 0) {
        ownerClass = "owner-enemy";
      }
    }

    const classes = ["map-tile", fogClass, ownerClass];
    if (isExp) classes.push(`terrain-${t.terrain}`);
    if (isSelected) classes.push("tile-selected");
    if (isMovable) classes.push("tile-movable");

    // 라벨 및 배지 문자열 계산
    let labelText = "";
    const badges = [];

    if (isExp) {
      const building = player.buildings[k];
      const enemyBuilding = enemy && enemy.buildings.length > 0 ? enemy.buildings[0] : null;

      if (k === player.world.homeTile) {
        labelText = "본진";
      } else if (building) {
        labelText = (building.name || building.type || "건물").slice(0, 3);
      } else if (enemyBuilding) {
        labelText = `적:${(enemyBuilding.name || enemyBuilding.type || "건").slice(0, 2)}`;
      } else if (t.resource) {
        const rMeta = RESOURCE_META[t.resource];
        const collected = t.resource === "ancient_relic" && player.world.relicsCollected[k];
        labelText = collected ? "폐허" : rMeta ? rMeta.short : TERRAIN_META[t.terrain].short;
      } else {
        labelText = TERRAIN_META[t.terrain]?.short || "";
      }

      // 아군 유닛 배지 (탐험/시야 내)
      const myScouts = scoutsByTile.get(k) || [];
      const myCitizens = Number(player.world.tileCitizens[k] || 0);
      const myShips = shipsByTile.get(k) || [];
      const myArmies = armiesByTile.get(k) || [];

      if (myScouts.length > 0 || myCitizens > 0) {
        const parts = [];
        if (myScouts.length > 0) parts.push(`정${myScouts.length}`);
        if (myCitizens > 0) parts.push(`민${myCitizens}`);
        badges.push({ cls: "tile-unit-badge", text: parts.join(" ") });
      }
      if (myShips.length > 0) {
        badges.push({ cls: "tile-ship-badge", text: `함${myShips.length}` });
      }
      if (myArmies.length > 0) {
        const totalMp = myArmies.reduce((acc, a) => acc + Number(a.manpower || 0), 0);
        badges.push({ cls: "tile-army-badge", text: `군${totalMp || myArmies.length}` });
      }

      // 적 유닛은 반드시 현재 시야 안(.fog-visible)일 때만 표시
      if (isVis && enemy) {
        if (enemy.scouts.length > 0) {
          badges.push({ cls: "tile-unit-badge", text: `적정${enemy.scouts.length}` });
        }
        if (enemy.ships.length > 0) {
          badges.push({ cls: "tile-ship-badge", text: `적함${enemy.ships.length}` });
        }
        if (enemy.armies.length > 0) {
          badges.push({ cls: "tile-army-badge", text: `적군${enemy.armies.length}` });
        }
      }
    }

    const classStr = classes.join(" ");
    const badgeSig = badges.map((b) => `${b.cls}:${b.text}`).join("|");
    const signature = `${classStr}##${labelText}##${badgeSig}`;

    if (state.tileRenderCache[i] === signature) continue;
    state.tileRenderCache[i] = signature;

    const el = state.tileEls[i];
    el.className = classStr;
    el.firstChild.textContent = labelText;

    const badgeWrap = el.lastChild;
    badgeWrap.innerHTML = "";
    for (const b of badges) {
      const span = document.createElement("span");
      span.className = b.cls;
      span.textContent = b.text;
      badgeWrap.appendChild(span);
    }
  }
}

/* ============================================================================
 * 8. 우측 명령/정보 패널 렌더링 & 4~6번 모듈 확장 슬롯
 * ============================================================================ */

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderSidePanel(player) {
  if (!state.headerSectionEl || !state.tileSectionEl || !state.scoutSectionEl || !state.logSectionEl) return;

  const tile = getTileByKey(state.selectedKey) || getTile(4, 4);
  const k = tile.key;
  const isVis = state.visibleSet.has(k);
  const isExp = isVis || Boolean(player.world.exploredTiles[k]);

  // 1) 턴 헤더 & 자원/특수자원 요약
  state.headerSectionEl.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;">
      <div>
        <strong style="font-size:1.05rem;">제 ${player.world.turn}일차</strong>
        <span style="font-size:0.82rem;opacity:0.75;margin-left:6px;">인구 ${player.population.available}/${player.population.total}</span>
      </div>
      <button type="button" data-action="next-turn" style="padding:6px 12px;font-weight:600;cursor:pointer;">다음 턴 진행</button>
    </div>
    <table style="width:100%;border-collapse:collapse;font-size:0.82rem;">
      <tbody>
        <tr>
          <td>황금: <strong>${player.resources.gold}</strong></td>
          <td>식량: <strong>${player.resources.food_t1}</strong></td>
          <td>목재: <strong>${Number(player.materials.wood || 0)}</strong></td>
          <td>석재: <strong>${Number(player.materials.stone || 0)}</strong></td>
        </tr>
        <tr>
          <td>철: <strong>${Number(player.materials.iron || 0)}</strong></td>
          <td>결정: <strong>${Number(player.materials.tactical_crystal || 0)}</strong></td>
          <td>코어: <strong>${Number(player.materials.rad_core || 0)}</strong></td>
          <td>유물: <strong>${Number(player.materials.ancient_relic || 0)}</strong></td>
        </tr>
      </tbody>
    </table>
  `;

  // 2) 선택 타일 상세 정보
  if (!isExp) {
    state.tileSectionEl.innerHTML = `
      <div style="padding:8px 0;border-top:1px solid rgba(0,0,0,0.12);">
        <div style="font-weight:700;margin-bottom:4px;">타일 (${tile.x}, ${tile.y}) — 미탐험 구역</div>
        <div style="font-size:0.84rem;opacity:0.78;">전장의 안개에 가려져 있습니다. 정찰대나 병력을 접근시켜 시야를 확보하세요.</div>
      </div>
    `;
  } else {
    const tMeta = TERRAIN_META[tile.terrain];
    const rMeta = tile.resource ? RESOURCE_META[tile.resource] : null;
    const isCollectedRelic = tile.resource === "ancient_relic" && Boolean(player.world.relicsCollected[k]);
    const enemy = state.enemyByTile.get(k);

    let ownerText = "중립";
    if (player.world.ownedTiles[k] || k === player.world.homeTile) ownerText = "아군 영토";
    else if (enemy && enemy.owners.length > 0) ownerText = `적 영토 (${enemy.owners.map((o) => o.name).join(", ")})`;

    const visText = isVis ? "현재 시야 내" : "탐험 완료 (시야 밖)";
    const citizens = Number(player.world.tileCitizens[k] || 0);
    const building = player.buildings[k];
    const myShips = player.ships.filter((sh) => Number(sh.x) === tile.x && Number(sh.y) === tile.y);
    const myArmies = player.armies.filter((a) => !a.isEmbarked && Number(a.x) === tile.x && Number(a.y) === tile.y);

    let buildingHtml = "없음";
    if (building) {
      const buffs = Array.isArray(building.synergyBuffs) && building.synergyBuffs.length > 0
        ? ` · 시너지: ${building.synergyBuffs.map((b) => escapeHtml(typeof b === "string" ? b : b.name || b.label || "버프")).join(", ")}`
        : "";
      buildingHtml = `${escapeHtml(building.name || building.type)} (Lv.${building.level || 1}, 인력 ${building.workers || 0}/${building.requiredWorkers || 0})${buffs}`;
    } else if (enemy && enemy.buildings.length > 0) {
      buildingHtml = `적 건물: ${enemy.buildings.map((b) => escapeHtml(b.name || b.type)).join(", ")}`;
    }

    let unitLines = [];
    if (myShips.length > 0) {
      unitLines.push(`아군 선박: ${myShips.map((sh) => `${escapeHtml(sh.name || sh.type)}(HP ${sh.hp}/${sh.maxHp})`).join(", ")}`);
    }
    if (myArmies.length > 0) {
      unitLines.push(`아군 군대: ${myArmies.map((a) => `${escapeHtml(a.name || "군단")}(병력 ${a.manpower}, ${a.isTrained ? "훈련완료" : `훈련 ${a.trainingDaysLeft}일`})`).join(", ")}`);
    }
    if (isVis && enemy) {
      if (enemy.scouts.length > 0) unitLines.push(`적 정찰대: ${enemy.scouts.length}개 부대`);
      if (enemy.ships.length > 0) unitLines.push(`적 선박: ${enemy.ships.map((sh) => escapeHtml(sh.name || sh.type)).join(", ")}`);
      if (enemy.armies.length > 0) unitLines.push(`적 군대: ${enemy.armies.map((a) => `${escapeHtml(a.name || "적군")}(병력 ${a.manpower || "?"})`).join(", ")}`);
    }

    const resourceText = rMeta
      ? isCollectedRelic
        ? `${rMeta.name} (발굴 완료)`
        : `${rMeta.name} (${rMeta.unitLabel}${rMeta.baseYield > 0 ? ` 기본 +${rMeta.baseYield}/턴` : ""})`
      : "없음";

    state.tileSectionEl.innerHTML = `
      <div style="padding:8px 0;border-top:1px solid rgba(0,0,0,0.12);">
        <div style="font-weight:700;margin-bottom:6px;">
          타일 (${tile.x}, ${tile.y}) — ${escapeHtml(tMeta.name)}
          <span style="font-weight:400;font-size:0.8rem;opacity:0.75;">[${escapeHtml(tMeta.combatType)}]</span>
        </div>
        <table style="width:100%;border-collapse:collapse;font-size:0.83rem;line-height:1.45;">
          <tbody>
            <tr><td style="width:76px;opacity:0.75;">시야/소유</td><td>${escapeHtml(visText)} · <strong>${escapeHtml(ownerText)}</strong></td></tr>
            <tr><td style="opacity:0.75;">자원 노드</td><td>${escapeHtml(resourceText)}</td></tr>
            <tr><td style="opacity:0.75;">주둔 시민</td><td>${citizens}명</td></tr>
            <tr><td style="opacity:0.75;">건물/시너지</td><td>${buildingHtml}</td></tr>
            <tr><td style="opacity:0.75;">유닛 현황</td><td>${unitLines.length > 0 ? unitLines.join("<br>") : "주둔 유닛 없음"}</td></tr>
          </tbody>
        </table>
      </div>
    `;
  }

  // 3) 정찰대 1칸 이동 제어 패널
  const scoutsHere = player.world.scouts.filter((s) => Number(s.x) === tile.x && Number(s.y) === tile.y);
  let activeScout = player.world.scouts.find((s) => s.id === state.activeScoutId) || scoutsHere[0] || null;
  if (activeScout) state.activeScoutId = activeScout.id;

  const scoutOptionsHtml = player.world.scouts.length > 0
    ? player.world.scouts
        .map((s) => {
          const selected = activeScout && s.id === activeScout.id ? "selected" : "";
          const status = s.movedThisTurn ? "이동완료" : "대기";
          return `<option value="${escapeHtml(s.id)}" ${selected}>${escapeHtml(s.name || "정찰대")} (${s.x},${s.y}) [${status}]</option>`;
        })
        .join("")
    : `<option value="">보유 정찰대 없음</option>`;

  let scoutMoveControls = `<div style="font-size:0.82rem;opacity:0.72;">배치된 정찰대가 없습니다. (인구·건물 탭에서 정찰대를 편성하세요)</div>`;
  if (activeScout) {
    const sx = Number(activeScout.x);
    const sy = Number(activeScout.y);
    const disabledAll = Boolean(activeScout.movedThisTurn);
    const canN = !disabledAll && isPassableFor("land", sx, sy - 1);
    const canS = !disabledAll && isPassableFor("land", sx, sy + 1);
    const canW = !disabledAll && isPassableFor("land", sx - 1, sy);
    const canE = !disabledAll && isPassableFor("land", sx + 1, sy);

    scoutMoveControls = `
      <div style="font-size:0.82rem;margin:4px 0 6px;">
        위치 (${sx}, ${sy}) · 시야 ${activeScout.visionRadius || 3} · 피로 ${Number(activeScout.fatigue || 0)} ·
        <strong>${disabledAll ? "이번 턴 이동 완료" : "인접 1칸 이동 가능"}</strong>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;">
        <button type="button" data-action="move-scout" data-dx="0" data-dy="-1" ${canN ? "" : "disabled"}>↑ 북</button>
        <button type="button" data-action="move-scout" data-dx="0" data-dy="1" ${canS ? "" : "disabled"}>↓ 남</button>
        <button type="button" data-action="move-scout" data-dx="-1" data-dy="0" ${canW ? "" : "disabled"}>← 서</button>
        <button type="button" data-action="move-scout" data-dx="1" data-dy="0" ${canE ? "" : "disabled"}>→ 동</button>
        <button type="button" data-action="focus-scout">정찰대 보기</button>
      </div>
    `;
  }

  state.scoutSectionEl.innerHTML = `
    <div style="padding:8px 0;border-top:1px solid rgba(0,0,0,0.12);">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:4px;">
        <strong style="font-size:0.88rem;">정찰대 1칸 이동</strong>
        <select data-action="select-scout" style="max-width:190px;font-size:0.8rem;">${scoutOptionsHtml}</select>
      </div>
      ${scoutMoveControls}
    </div>
  `;

  // 4) 턴 로그
  const logsHtml = state.turnLogs.length > 0
    ? state.turnLogs.map((line) => `<li style="margin-bottom:2px;">${escapeHtml(line)}</li>`).join("")
    : `<li style="opacity:0.65;">아직 기록된 턴 로그가 없습니다.</li>`;

  state.logSectionEl.innerHTML = `
    <div style="padding:8px 0;border-top:1px solid rgba(0,0,0,0.12);">
      <strong style="font-size:0.86rem;display:block;margin-bottom:4px;">작전 · 턴 로그</strong>
      <ul style="margin:0;padding-left:16px;max-height:110px;overflow-y:auto;font-size:0.79rem;line-height:1.4;">
        ${logsHtml}
      </ul>
    </div>
  `;

  // 5) 외부 확장 모듈 패널 렌더러 실행
  const ctx = {
    tile,
    tileKey: k,
    isVisible: isVis,
    isExplored: isExp,
    player,
    slots: {
      popBuilding: state.slots.popBuilding,
      navalArmy: state.slots.navalArmy,
      combat: state.slots.combat
    },
    api: window.WorldMapAPI
  };
  for (const [, fn] of state.panelRenderers.entries()) {
    try {
      fn(ctx);
    } catch (err) {
      console.error("[world_map] panelRenderer error:", err);
    }
  }
}

/* ============================================================================
 * 9. 전체 리프레시 & 타일 선택
 * ============================================================================ */

function selectTile(x, y) {
  const tile = getTile(x, y);
  if (!tile) return null;
  state.selectedKey = tile.key;

  const player = getPlayerSafe();
  const scoutOnTile = player.world.scouts.find((s) => Number(s.x) === x && Number(s.y) === y);
  if (scoutOnTile) {
    state.activeScoutId = scoutOnTile.id;
  }

  refresh();
  return tile;
}

let refreshQueued = false;
let isRefreshing = false;

function refreshNow() {
  if (!state.mounted || isRefreshing) return;
  if (Core?.state?.activeTab && Core.state.activeTab !== "world") return;
  isRefreshing = true;
  try {
    const player = getPlayerSafe();
    rebuildEnemyIndex(player.id);
    recomputeVision(player);
    computeMovableKeys(player);
    updateDirtyTiles(player);
    drawMinimap(player);
    renderSidePanel(player);
    schedulePresenceSync(player);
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

/* ============================================================================
 * 10. 이벤트 바인딩 (마우스/터치 팬, 휠 줌, 타일 클릭, 미니맵, 사이드패널)
 * ============================================================================ */

function bindEvents() {
  // 뷰포트 드래그(PC 마우스 & 모바일 터치 통합 Pointer Events)
  state.viewportEl.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if (e.target.closest(".map-minimap") || e.target.closest("[data-map-toolbar]")) return;

    state.isDragging = true;
    state.dragPointerId = e.pointerId;
    state.dragStartX = e.clientX;
    state.dragStartY = e.clientY;
    state.dragCamStartX = state.camX;
    state.dragCamStartY = state.camY;
    state.dragMovedDist = 0;

    state.viewportEl.classList.add("is-dragging");
    try {
      state.viewportEl.setPointerCapture(e.pointerId);
    } catch (_) {}
  });

  state.viewportEl.addEventListener("pointermove", (e) => {
    if (!state.isDragging || e.pointerId !== state.dragPointerId) return;
    const dx = e.clientX - state.dragStartX;
    const dy = e.clientY - state.dragStartY;
    state.dragMovedDist = Math.max(state.dragMovedDist, Math.hypot(dx, dy));
    state.camX = state.dragCamStartX + dx;
    state.camY = state.dragCamStartY + dy;
    applyCameraTransform();
  });

  const endViewportDrag = (e) => {
    if (!state.isDragging || e.pointerId !== state.dragPointerId) return;
    const wasClick = state.dragMovedDist < 6;
    state.isDragging = false;
    state.dragPointerId = null;
    state.viewportEl.classList.remove("is-dragging");
    try {
      state.viewportEl.releasePointerCapture(e.pointerId);
    } catch (_) {}

    if (wasClick) {
      const targetEl = document.elementFromPoint(e.clientX, e.clientY);
      const tileEl = targetEl?.closest?.(".map-tile");
      if (tileEl) {
        const tx = Number(tileEl.dataset.x);
        const ty = Number(tileEl.dataset.y);
        const key = keyOf(tx, ty);
        if (state.movableKeys.has(key) && state.activeScoutId) {
          moveScout(state.activeScoutId, tx, ty);
        } else {
          selectTile(tx, ty);
        }
      }
    }
  };

  state.viewportEl.addEventListener("pointerup", endViewportDrag);
  state.viewportEl.addEventListener("pointercancel", endViewportDrag);

  // 휠 줌
  state.viewportEl.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.12 : -0.12;
      setZoom(state.zoom + delta, e.clientX, e.clientY);
    },
    { passive: false }
  );

  // 툴바 버튼 클릭
  const toolbar = state.container.querySelector("[data-map-toolbar]");
  if (toolbar) {
    toolbar.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-action]");
      if (!btn) return;
      const action = btn.dataset.action;
      if (action === "zoom-out") setZoom(state.zoom - 0.15);
      else if (action === "zoom-in") setZoom(state.zoom + 0.15);
      else if (action === "zoom-reset") setZoom(1.0);
      else if (action === "focus-home") {
        const home = parseKey(getPlayerSafe().world.homeTile) || { x: 4, y: 4 };
        selectTile(home.x, home.y);
        focusTile(home.x, home.y);
      }
    });
  }

  // 미니맵 클릭/드래그
  state.minimapCanvas.addEventListener("pointerdown", (e) => {
    e.stopPropagation();
    state.minimapDragging = true;
    handleMinimapPointer(e);
    try {
      state.minimapCanvas.setPointerCapture(e.pointerId);
    } catch (_) {}
  });
  state.minimapCanvas.addEventListener("pointermove", (e) => {
    if (!state.minimapDragging) return;
    e.stopPropagation();
    handleMinimapPointer(e);
  });
  const endMinimap = (e) => {
    if (!state.minimapDragging) return;
    state.minimapDragging = false;
    try {
      state.minimapCanvas.releasePointerCapture(e.pointerId);
    } catch (_) {}
  };
  state.minimapCanvas.addEventListener("pointerup", endMinimap);
  state.minimapCanvas.addEventListener("pointercancel", endMinimap);

  // 우측 패널 액션 위임
  state.sidePanelEl.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-action]");
    if (!btn) return;
    const action = btn.dataset.action;
    if (action === "next-turn") {
      advanceTurn();
    } else if (action === "move-scout" && state.activeScoutId) {
      const player = getPlayerSafe();
      const sc = player.world.scouts.find((s) => s.id === state.activeScoutId);
      if (!sc) return;
      const dx = Number(btn.dataset.dx || 0);
      const dy = Number(btn.dataset.dy || 0);
      moveScout(sc.id, Number(sc.x) + dx, Number(sc.y) + dy);
    } else if (action === "focus-scout" && state.activeScoutId) {
      const sc = getPlayerSafe().world.scouts.find((s) => s.id === state.activeScoutId);
      if (sc) {
        selectTile(Number(sc.x), Number(sc.y));
        focusTile(Number(sc.x), Number(sc.y));
      }
    }
  });

  state.sidePanelEl.addEventListener("change", (e) => {
    const sel = e.target.closest('[data-action="select-scout"]');
    if (!sel) return;
    state.activeScoutId = sel.value || null;
    const sc = getPlayerSafe().world.scouts.find((s) => s.id === state.activeScoutId);
    if (sc) {
      state.selectedKey = keyOf(Number(sc.x), Number(sc.y));
      focusTile(Number(sc.x), Number(sc.y));
    }
    refresh();
  });

  // 윈도우 리사이즈 대응
  const onResize = () => applyCameraTransform();
  window.addEventListener("resize", onResize);
  state.unsubs.push(() => window.removeEventListener("resize", onResize));
}

function bindCoreSubscriptions() {
  if (!Core) return;
  if (typeof Core.on === "function") {
    state.unsubs.push(Core.on("player:updated", () => refresh()));
    state.unsubs.push(Core.on("synergy:recalc", () => refresh()));
    state.unsubs.push(
      Core.on("combat:finished", (payload) => {
        if (payload && payload.summary) addTurnLog(`전투 종료: ${payload.summary}`);
        refresh();
      })
    );
  }

  if (typeof Core.subscribeNode === "function") {
    const unsubPresence = Core.subscribeNode(PRESENCE_ROOT, (data) => {
      state.presenceMap = data && typeof data === "object" ? data : {};
      refresh();
    });
    if (typeof unsubPresence === "function") state.unsubs.push(unsubPresence);
  }
}

/* ============================================================================
 * 11. 모듈 마운트 / 진입 훅 & window.WorldMapAPI 공개
 * ============================================================================ */

function cleanupSubscriptions() {
  for (const fn of state.unsubs) {
    try {
      fn();
    } catch (_) {}
  }
  state.unsubs = [];
}

function mount(container, coreArg) {
  if (!container) return;
  const activeCore = coreArg || Core;
  if (state.mounted && state.container === container) {
    onEnter();
    return;
  }

  cleanupSubscriptions();
  state.container = container;
  container.classList.add("is-mounted");
  container.innerHTML = `
    <div class="map-layout">
      <div class="map-stage" style="position:relative;overflow:hidden;">
        <div data-map-toolbar style="position:absolute;top:10px;left:10px;z-index:20;display:flex;gap:4px;">
          <button type="button" data-action="zoom-out" title="축소">-</button>
          <button type="button" data-action="zoom-reset" title="기본 배율">100%</button>
          <button type="button" data-action="zoom-in" title="확대">+</button>
          <button type="button" data-action="focus-home" title="본진으로 이동">본진으로</button>
        </div>
        <div class="map-viewport" style="touch-action:none;user-select:none;">
          <div class="map-grid-layer"></div>
        </div>
        <div class="map-minimap" style="position:absolute;right:10px;bottom:10px;z-index:20;">
          <canvas width="${MAP_WIDTH * 4}" height="${MAP_HEIGHT * 4}" style="display:block;width:192px;height:120px;cursor:pointer;"></canvas>
          <div class="minimap-viewport-box" style="position:absolute;pointer-events:none;"></div>
        </div>
      </div>
      <aside class="map-side-panel">
        <div data-section="header"></div>
        <div data-section="tile"></div>
        <div data-section="scout"></div>
        <div id="world-slot-pop-building"></div>
        <div id="world-slot-naval-army"></div>
        <div id="world-slot-combat"></div>
        <div data-section="log"></div>
      </aside>
    </div>
  `;

  state.viewportEl = container.querySelector(".map-viewport");
  state.gridLayerEl = container.querySelector(".map-grid-layer");
  state.minimapCanvas = container.querySelector(".map-minimap canvas");
  state.minimapCtx = state.minimapCanvas.getContext("2d");
  state.minimapBoxEl = container.querySelector(".minimap-viewport-box");
  state.sidePanelEl = container.querySelector(".map-side-panel");

  state.headerSectionEl = state.sidePanelEl.querySelector('[data-section="header"]');
  state.tileSectionEl = state.sidePanelEl.querySelector('[data-section="tile"]');
  state.scoutSectionEl = state.sidePanelEl.querySelector('[data-section="scout"]');
  state.logSectionEl = state.sidePanelEl.querySelector('[data-section="log"]');

  state.slots.popBuilding = state.sidePanelEl.querySelector("#world-slot-pop-building");
  state.slots.navalArmy = state.sidePanelEl.querySelector("#world-slot-naval-army");
  state.slots.combat = state.sidePanelEl.querySelector("#world-slot-combat");

  buildGridDOMOnce();
  bindEvents();
  state.mounted = true;

  const player = getPlayerSafe();
  state.selectedKey = player.world.homeTile || "4,4";
  const home = parseKey(state.selectedKey) || { x: 4, y: 4 };

  bindCoreSubscriptions();
  refresh();

  requestAnimationFrame(() => {
    focusTile(home.x, home.y);
  });

  // 초기 안내 로그 1회
  if (!state.initialBootstrapDone) {
    state.initialBootstrapDone = true;
    addTurnLog(`제국 전술기 월드맵 준비 완료 (${MAP_WIDTH}×${MAP_HEIGHT})`);
    renderSidePanel(getPlayerSafe());
  }

  if (activeCore && typeof activeCore.emit === "function") {
    activeCore.emit("world:mounted", { mapApi: window.WorldMapAPI });
  }
}

function onEnter() {
  if (!state.mounted) return;
  refresh();
  requestAnimationFrame(() => {
    applyCameraTransform();
  });
}

window.WorldMapAPI = {
  getTile(x, y) {
    const t = getTile(Number(x), Number(y));
    return t ? Object.assign({ combatType: getCombatTerrainType(t.terrain) }, t) : null;
  },
  getMapSize() {
    return { width: MAP_WIDTH, height: MAP_HEIGHT };
  },
  getSelectedTile() {
    const t = getTileByKey(state.selectedKey);
    return t ? Object.assign({ combatType: getCombatTerrainType(t.terrain) }, t) : null;
  },
  getVisibleTiles() {
    return Array.from(state.visibleSet);
  },
  selectTile(x, y) {
    return selectTile(Number(x), Number(y));
  },
  focusTile(x, y) {
    focusTile(Number(x), Number(y));
  },
  refresh() {
    refresh();
  },
  registerPanelRenderer(id, fn) {
    if (!id || typeof fn !== "function") return () => {};
    state.panelRenderers.set(String(id), fn);
    if (state.mounted) refresh();
    return () => {
      state.panelRenderers.delete(String(id));
    };
  },
  // 4~6번 모듈 연동 보조 API (1턴=1칸 규칙 및 적 조회 공유)
  getCombatTerrainType,
  isPassableFor,
  moveScout,
  moveShip,
  moveArmy,
  getEnemyAt(x, y) {
    const k = keyOf(Number(x), Number(y));
    if (!state.visibleSet.has(k)) return null;
    return state.enemyByTile.get(k) || null;
  }
};

if (Core && typeof Core.registerModule === "function") {
  Core.registerModule("world", { mount, onEnter });
}
