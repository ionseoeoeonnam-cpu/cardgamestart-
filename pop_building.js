// pop_building.js
// 제국 전술기 - 인구 관리, 한 칸 분할 이동, 건물 건설/인원 가동/점령 재가동, 정찰대 편성, 공간 시너지 모듈
// 외부 의존성: GameCore (./firebase_core.js 또는 window.GameCore), window.WorldMapAPI

import { GameCore as ImportedGameCore } from "./firebase_core.js";

const getCore = () => ImportedGameCore || window.GameCore || null;
const getWorldMapAPI = () => window.WorldMapAPI || null;

// ============================================================================
// 1. 상수 및 메인 건물 17종 분류 스키마 (기존 하드코딩 건물 폐기)
// ============================================================================

const SCOUT_MIN_MEMBERS = 10;
const SCOUT_BASE_FOOD_UPKEEP = 8;
const INFANT_GROWTH_DAYS = 5;
const DEFAULT_STARTING_CITIZENS = 100;
const DEFAULT_HOSPITAL_RECOVERY_TURNS = 10;

const DIRECTIONS = [
  { key: "up", label: "상 (↑)", dx: 0, dy: -1 },
  { key: "down", label: "하 (↓)", dx: 0, dy: 1 },
  { key: "left", label: "좌 (←)", dx: -1, dy: 0 },
  { key: "right", label: "우 (→)", dx: 1, dy: 0 },
];

const RESOURCE_LABELS = {
  gold: "황금",
  food_t1: "식량",
  wood: "목재",
  stone: "석재",
  iron: "철",
  clay: "점토",
  copper: "구리",
  tactical_crystal: "전술 수정",
  rad_core: "방사능 코어",
  ancient_relic: "고대 유물",
};

const WATER_TERRAINS = new Set([
  "water",
  "river",
  "ocean",
  "sea",
  "shallow-sea",
  "deep-sea",
  "deep_water",
  "port",
  "harbor",
]);

const RESOURCE_KEYS = new Set(["gold", "food_t1"]);

const MAIN_BUILDING_CATEGORIES = {
  ore_mine: { id: "ore_mine", label: "메인 광산", defaultSiteTag: "ore_site", defaultCap: "useProduction", desc: "광석 채굴 (금/구리/철/커스텀 T1~T3, 채굴 가능 지역 설치)" },
  food_farm: { id: "food_farm", label: "메인 식량 수확지", defaultSiteTag: "", defaultCap: "useProduction", desc: "식량 수확 시설" },
  lumber_camp: { id: "lumber_camp", label: "메인 벌목장", defaultSiteTag: "", defaultCap: "useProduction", desc: "나무 채집 시설" },
  quarry: { id: "quarry", label: "메인 채석장", defaultSiteTag: "", defaultCap: "useProduction", desc: "돌 채굴 시설" },
  clay_pit: { id: "clay_pit", label: "메인 점토장", defaultSiteTag: "", defaultCap: "useProduction", desc: "점토 채취 시설" },
  housing: { id: "housing", label: "메인 주거지", defaultSiteTag: "", defaultCap: "useHousing", desc: "인구가 거주하는 집" },
  watchtower: { id: "watchtower", label: "메인 감시소", defaultSiteTag: "", defaultCap: "useWatchtower", desc: "주변 시야 확장 및 적 탐지" },
  wall: { id: "wall", label: "메인 성벽", defaultSiteTag: "", defaultCap: "useWall", desc: "적이 X회 부딪히면 파괴되는 방어벽" },
  barracks: { id: "barracks", label: "메인 군인 훈련소", defaultSiteTag: "", defaultCap: "useBarracks", desc: "군대 훈련 가속 시설" },
  school: { id: "school", label: "메인 학교", defaultSiteTag: "", defaultCap: "useSchool", desc: "교육·연구 보너스 시설" },
  ballista: { id: "ballista", label: "메인 석궁", defaultSiteTag: "", defaultCap: "useBallista", desc: "주변 적 군대에게 피해(방어력 경감 가능)" },
  supply_depot: { id: "supply_depot", label: "메인 보급소", defaultSiteTag: "", defaultCap: "useSupply", desc: "범위 내 군대·유닛 일차 이동 제한 해제" },
  road: { id: "road", label: "메인 길", defaultSiteTag: "", defaultCap: "useRoad", desc: "타일 이동 효율 상승" },
  harbor: { id: "harbor", label: "메인 항구", defaultSiteTag: "", defaultCap: "useHarbor", desc: "선박 건조 및 해상 거점" },
  workshop: { id: "workshop", label: "메인 제작소", defaultSiteTag: "", defaultCap: "useWorkshop", desc: "건물·특수 품목 제작 시설" },
  tunnel: { id: "tunnel", label: "메인 땅굴", defaultSiteTag: "", defaultCap: "useTunnel", desc: "지하 연결 태그 거점" },
  hospital: { id: "hospital", label: "메인 병원", defaultSiteTag: "", defaultCap: "useHospital", desc: "전투 사망 카드 이송 및 회복(기본 10턴)" },
};

const ORE_SUBTYPES = {
  gold: { id: "gold", label: "금광산", resourceKey: "gold" },
  copper: { id: "copper", label: "구리광산", resourceKey: "copper" },
  iron: { id: "iron", label: "철광산", resourceKey: "iron" },
  custom: { id: "custom", label: "커스텀 광산", resourceKey: "" },
};

// 기존 하드코딩 건물 카탈로그는 폐기 — DEV 제작소(메인 건물 설계소)에서 직접 설계·배포합니다.
const DEFAULT_BUILDING_CATALOG = {};

// 런타임 확장 가능 카탈로그
const buildingCatalog = {};

// ============================================================================
// 2. 모듈 내부 상태
// ============================================================================

const moduleState = {
  initialized: false,
  rendererRegistered: false,
  synergyHookRegistered: false,
  sharedBuildings: {},
  unsubSharedBuildings: null,
  unsubEvents: [],
  movedInThisTurn: {}, // { "x,y": number } 이번 턴에 도착해 추가 이동이 잠긴 시민 수
  movedTurn: null,
  lastSettledTurn: null,
  lastRenderCtx: null,
  splitDraftByTile: {}, // { "x,y": number } UI 슬라이더 유지용
  scoutDraftByTile: {}, // { "x,y": number } 정찰대 편성 인원 유지용
};

// ============================================================================
// 3. 유틸리티 함수
// ============================================================================

function structuredCloneSafe(obj) {
  if (obj === null || typeof obj !== "object") return obj;
  try {
    return JSON.parse(JSON.stringify(obj));
  } catch {
    return obj;
  }
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function toInt(val, fallback = 0) {
  const n = Math.floor(Number(val));
  return Number.isFinite(n) ? n : fallback;
}

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function parseTileKey(tileKey) {
  if (typeof tileKey !== "string") return null;
  const parts = tileKey.split(",");
  if (parts.length !== 2) return null;
  const x = Number(parts[0]);
  const y = Number(parts[1]);
  if (!Number.isInteger(x) || !Number.isInteger(y)) return null;
  return { x, y };
}

function makeTileKey(x, y) {
  return `${x},${y}`;
}

function getPlayerOwnerName(player) {
  const core = getCore();
  if (!player) return core?.state?.nickname || "commander";
  return (
    player.profile?.nickname ||
    core?.state?.nickname ||
    player.nickname ||
    player.name ||
    player.displayName ||
    player.uid ||
    player.id ||
    "commander"
  );
}

function toast(msg, type = "info") {
  const core = getCore();
  if (core && typeof core.toast === "function") {
    core.toast(msg, type);
  } else {
    console.log(`[PopBuilding][${type}] ${msg}`);
  }
}

function ensurePlayerSchema(player) {
  if (!player || typeof player !== "object") return null;

  if (!player.resources || typeof player.resources !== "object") {
    player.resources = { gold: 0, food_t1: 0 };
  }
  player.resources.gold = Math.max(0, Number(player.resources.gold) || 0);
  player.resources.food_t1 = Math.max(0, Number(player.resources.food_t1) || 0);

  if (!player.materials || typeof player.materials !== "object") {
    player.materials = {
      wood: 0,
      stone: 0,
      iron: 0,
      clay: 0,
      copper: 0,
      tactical_crystal: 0,
      rad_core: 0,
      ancient_relic: 0,
    };
  }
  if (player.materials.clay === undefined) player.materials.clay = 0;
  if (player.materials.copper === undefined) player.materials.copper = 0;

  if (!Array.isArray(player.medicalBay)) {
    player.medicalBay = [];
  }

  if (!player.world || typeof player.world !== "object") {
    player.world = {
      turn: 1,
      mapSize: { width: 48, height: 30 },
      homeTile: "4,4",
      exploredTiles: {},
      ownedTiles: {},
      tileCitizens: {},
      scouts: [],
      relicsCollected: {},
    };
  }
  if (!player.world.homeTile) player.world.homeTile = "4,4";
  if (!player.world.ownedTiles || typeof player.world.ownedTiles !== "object") {
    player.world.ownedTiles = {};
  }
  if (!player.world.tileCitizens || typeof player.world.tileCitizens !== "object") {
    player.world.tileCitizens = {};
  }
  if (!Array.isArray(player.world.scouts)) {
    player.world.scouts = [];
  }
  if (!player.world.mapSize) {
    player.world.mapSize = { width: 48, height: 30 };
  }
  if (typeof player.world.turn !== "number" || player.world.turn < 1) {
    player.world.turn = 1;
  }

  if (!player.buildings || typeof player.buildings !== "object") {
    player.buildings = {};
  }

  if (!player.population || typeof player.population !== "object") {
    player.population = {
      total: DEFAULT_STARTING_CITIZENS,
      available: DEFAULT_STARTING_CITIZENS,
      infants: [],
      assignedToBuildings: 0,
      inScouts: 0,
      inArmies: 0,
    };
  }
  if (!Array.isArray(player.population.infants)) {
    player.population.infants = [];
  }

  // 홈 타일은 기본적으로 점거 상태로 보정
  if (!player.world.ownedTiles[player.world.homeTile]) {
    player.world.ownedTiles[player.world.homeTile] = true;
  }

  return player;
}

function syncTurnLock(player) {
  const currentTurn = player?.world?.turn ?? 1;
  if (moduleState.movedTurn !== currentTurn) {
    moduleState.movedTurn = currentTurn;
    moduleState.movedInThisTurn = {};
  }
}

function formatCostText(cost) {
  const parts = [];
  if (cost?.resources) {
    for (const [k, v] of Object.entries(cost.resources)) {
      if (v > 0) parts.push(`${RESOURCE_LABELS[k] || k} ${v}`);
    }
  }
  if (cost?.materials) {
    for (const [k, v] of Object.entries(cost.materials)) {
      if (v > 0) parts.push(`${RESOURCE_LABELS[k] || k} ${v}`);
    }
  }
  return parts.length ? parts.join(", ") : "비용 없음";
}

function canAffordCost(player, cost) {
  if (!cost) return { ok: true, missing: [] };
  const missing = [];
  if (cost.resources) {
    for (const [k, v] of Object.entries(cost.resources)) {
      const need = Math.max(0, Number(v) || 0);
      const have = Math.max(0, Number(player.resources?.[k]) || 0);
      if (have < need) {
        missing.push(`${RESOURCE_LABELS[k] || k} ${need - have} 부족`);
      }
    }
  }
  if (cost.materials) {
    for (const [k, v] of Object.entries(cost.materials)) {
      const need = Math.max(0, Number(v) || 0);
      const have = Math.max(0, Number(player.materials?.[k]) || 0);
      if (have < need) {
        missing.push(`${RESOURCE_LABELS[k] || k} ${need - have} 부족`);
      }
    }
  }
  return { ok: missing.length === 0, missing };
}

function deductCost(player, cost) {
  if (!cost) return;
  if (cost.resources) {
    for (const [k, v] of Object.entries(cost.resources)) {
      const need = Math.max(0, Number(v) || 0);
      player.resources[k] = Math.max(0, (Number(player.resources[k]) || 0) - need);
    }
  }
  if (cost.materials) {
    for (const [k, v] of Object.entries(cost.materials)) {
      const need = Math.max(0, Number(v) || 0);
      player.materials[k] = Math.max(0, (Number(player.materials[k]) || 0) - need);
    }
  }
}

function isTilePort(tile) {
  if (!tile) return false;
  if (tile.isPort === true) return true;
  const terrain = String(tile.terrain || tile.type || tile.biome || "").toLowerCase();
  return terrain === "port" || terrain === "harbor";
}

function isTileWater(tile) {
  if (!tile) return false;
  if (tile.isWater === true) return true;
  const terrain = String(tile.terrain || tile.type || tile.biome || "").toLowerCase();
  return WATER_TERRAINS.has(terrain);
}

function isTileOreSite(tile) {
  if (!tile) return false;
  if (tile.isOreSite === true) return true;
  if (Array.isArray(tile.siteTags) && tile.siteTags.includes("ore_site")) return true;
  const res = String(tile.resource || "").toLowerCase();
  return ["gold", "iron", "copper", "ore", "stone"].includes(res);
}

function normalizeBucketMap(raw) {
  const resources = {};
  const materials = {};
  if (!raw || typeof raw !== "object") return { resources, materials };

  if (raw.resources && typeof raw.resources === "object") {
    for (const [k, v] of Object.entries(raw.resources)) {
      const n = Math.max(0, Number(v) || 0);
      if (n > 0) resources[k] = n;
    }
  }
  if (raw.materials && typeof raw.materials === "object") {
    for (const [k, v] of Object.entries(raw.materials)) {
      const n = Math.max(0, Number(v) || 0);
      if (n > 0) materials[k] = n;
    }
  } else if (typeof raw.materials === "number" && raw.materials > 0) {
    materials.wood = (materials.wood || 0) + Math.floor(raw.materials);
  }

  for (const [k, v] of Object.entries(raw)) {
    if (k === "resources" || k === "materials") continue;
    const n = Math.max(0, Number(v) || 0);
    if (n <= 0) continue;
    const key = k === "food" ? "food_t1" : k;
    if (RESOURCE_KEYS.has(key)) resources[key] = (resources[key] || 0) + n;
    else materials[key] = (materials[key] || 0) + n;
  }
  return { resources, materials };
}

function normalizeCapabilities(rawCaps, category, prodNorm) {
  const c = rawCaps && typeof rawCaps === "object" ? rawCaps : {};
  const hasProd =
    Object.keys(prodNorm?.resources || {}).length > 0 ||
    Object.keys(prodNorm?.materials || {}).length > 0;
  return {
    useProduction: c.useProduction !== undefined ? Boolean(c.useProduction) : hasProd,
    useHousing: Boolean(c.useHousing ?? category === "housing"),
    housingCap: Math.max(0, toInt(c.housingCap, 0)),
    useWatchtower: Boolean(c.useWatchtower ?? category === "watchtower"),
    visionRadius: Math.max(1, toInt(c.visionRadius, 5)),
    useWall: Boolean(c.useWall ?? category === "wall"),
    wallDurabilityHits: Math.max(1, toInt(c.wallDurabilityHits, 3)),
    useBallista: Boolean(c.useBallista ?? category === "ballista"),
    ballistaDamage: Math.max(0, toInt(c.ballistaDamage, 15)),
    ballistaRange: Math.max(1, toInt(c.ballistaRange, 2)),
    useSupply: Boolean(c.useSupply ?? category === "supply_depot"),
    supplyRadius: Math.max(1, toInt(c.supplyRadius, 2)),
    unlimitedMoveInRadius: c.unlimitedMoveInRadius !== false,
    useHospital: Boolean(c.useHospital ?? category === "hospital"),
    hospitalCapacity: Math.max(1, toInt(c.hospitalCapacity, 5)),
    hospitalRecoveryTurns: Math.max(
      1,
      toInt(c.hospitalRecoveryTurns, DEFAULT_HOSPITAL_RECOVERY_TURNS)
    ),
    useRoad: Boolean(c.useRoad ?? category === "road"),
    roadSpeedBonus: Math.max(0, toInt(c.roadSpeedBonus, 1)),
    useTunnel: Boolean(c.useTunnel ?? category === "tunnel"),
    tunnelLinkTag: String(c.tunnelLinkTag || "").trim(),
    useBarracks: Boolean(c.useBarracks ?? category === "barracks"),
    trainingBonus: Math.max(0, toInt(c.trainingBonus, 1)),
    useSchool: Boolean(c.useSchool ?? category === "school"),
    researchBonus: Math.max(0, toInt(c.researchBonus, 1)),
    useHarbor: Boolean(c.useHarbor ?? category === "harbor"),
    navalDockCap: Math.max(0, toInt(c.navalDockCap, 1)),
    useWorkshop: Boolean(c.useWorkshop ?? category === "workshop"),
    craftingSlots: Math.max(0, toInt(c.craftingSlots, 1)),
  };
}

function normalizeMainBuildingDef(def) {
  if (!def || typeof def !== "object") return null;
  const type = String(def.type || "").trim();
  const name = String(def.name || type).trim();
  if (!type) return null;

  const category = MAIN_BUILDING_CATEGORIES[def.category]
    ? def.category
    : def.type === "shipyard"
      ? "harbor"
      : def.type === "barracks"
        ? "barracks"
        : def.type === "watchtower"
          ? "watchtower"
          : def.category || "workshop";

  const tier = clamp(toInt(def.tier, 1), 1, 3);
  const subType = String(def.subType || "").trim();
  const waterOnly = Boolean(def.waterOnly);
  const allowedSiteTag =
    def.allowedSiteTag !== undefined
      ? String(def.allowedSiteTag || "").trim()
      : category === "ore_mine"
        ? "ore_site"
        : "";
  const allowedTerrains =
    Array.isArray(def.allowedTerrains) && def.allowedTerrains.length > 0
      ? [...new Set(def.allowedTerrains.map((t) => String(t).toLowerCase().trim()).filter(Boolean))]
      : null;

  const rawCost = def.cost || {};
  const cost = normalizeBucketMap(rawCost);

  const rawProd = def.production || def.productionPerTurn || def.produces || {};
  const production = normalizeBucketMap(rawProd);

  const capabilities = normalizeCapabilities(def.capabilities, category, production);
  const rawTags = Array.isArray(def.categoryTags)
    ? def.categoryTags
    : typeof def.categoryTags === "string"
      ? def.categoryTags.split(",").map((t) => t.trim()).filter(Boolean)
      : [];
  const tagSet = new Set(rawTags);
  if (category) tagSet.add(category);
  if (capabilities.useHarbor) tagSet.add("port");
  if (capabilities.useBarracks || capabilities.useWall || capabilities.useBallista) tagSet.add("military");

  const defaultTurns = tier === 3 ? 6 : tier === 2 ? 3 : 1;
  const buildTurns =
    def.buildTurns !== undefined && def.buildTurns !== "" && Number.isFinite(Number(def.buildTurns))
      ? Math.max(0, toInt(def.buildTurns, defaultTurns))
      : defaultTurns;

  return {
    type,
    name,
    category,
    subType,
    tier,
    waterOnly,
    allowedSiteTag,
    allowedTerrains,
    requiredWorkers: Math.max(0, toInt(def.requiredWorkers, 0)),
    buildTurns,
    scaleByPop: Boolean(def.scaleByPop),
    cost,
    production,
    capabilities,
    categoryTags: [...tagSet],
    description: String(def.description || ""),
  };
}

function canConstructOnTile(defOrType, tileObj) {
  const def =
    typeof defOrType === "string" ? buildingCatalog[defOrType] : normalizeMainBuildingDef(defOrType);
  if (!def) return { ok: false, reason: "알 수 없는 메인 건물입니다." };
  if (!tileObj) return { ok: true, reason: "" };

  const terrain = String(tileObj.terrain || tileObj.type || tileObj.biome || "").toLowerCase();
  const isWater = isTileWater(tileObj);

  if (def.waterOnly && !isWater) {
    return { ok: false, reason: `[${def.name}]은(는) 물 전용 타일(강·연안·심해·항구)에만 설치할 수 있습니다.` };
  }

  if (Array.isArray(def.allowedTerrains) && def.allowedTerrains.length > 0) {
    const okTerrain =
      def.allowedTerrains.includes(terrain) ||
      (def.allowedTerrains.includes("port") && isTilePort(tileObj)) ||
      (def.allowedTerrains.includes("water") && isWater);
    if (!okTerrain) {
      return {
        ok: false,
        reason: `[${def.name}]은(는) 지정 지형(${def.allowedTerrains.join(", ")})에만 설치할 수 있습니다.`,
      };
    }
  } else if (!def.waterOnly && ["ocean", "sea", "deep-sea", "deep_water", "shallow-sea", "mountain", "peak"].includes(terrain)) {
    return { ok: false, reason: `[${def.name}]은(는) 해당 지형(${terrain})에 설치할 수 없습니다.` };
  }

  if (def.allowedSiteTag) {
    const tags = Array.isArray(tileObj.siteTags) ? tileObj.siteTags : [];
    const matchesOre = def.allowedSiteTag === "ore_site" && isTileOreSite(tileObj);
    const matchesDirect = tags.includes(def.allowedSiteTag) || tileObj.siteTag === def.allowedSiteTag || tileObj.resource === def.allowedSiteTag;
    if (!matchesOre && !matchesDirect) {
      const label = def.allowedSiteTag === "ore_site" ? "채굴 가능 지역(ore_site)" : `설치 가능 지역(${def.allowedSiteTag})`;
      return { ok: false, reason: `[${def.name}]은(는) ${label}에만 설치할 수 있습니다.` };
    }
  }

  return { ok: true, reason: "" };
}

function computeBuildTurns(def, tileCitizens = 0, assignedWorkers = 0) {
  if (!def) return 1;
  const tier = clamp(toInt(def.tier, 1), 1, 3);
  const rawBase =
    def.buildTurns !== undefined && def.buildTurns !== "" && Number.isFinite(Number(def.buildTurns))
      ? Math.max(0, toInt(def.buildTurns, tier === 3 ? 6 : tier === 2 ? 3 : 1))
      : tier === 3 ? 6 : tier === 2 ? 3 : 1;
  if (rawBase === 0) return 0;
  if (!def.scaleByPop) return rawBase;

  const pop = Math.max(0, toInt(assignedWorkers, 0) || toInt(tileCitizens, 0));
  const req = Math.max(1, toInt(def.requiredWorkers, 10));
  const speedFactor = pop > 0 ? clamp(pop / req, 0.5, 2.0) : 1;
  return Math.max(1, Math.ceil(rawBase / speedFactor));
}

function getBuildingDistance(ax, ay, bx, by) {
  return Math.abs(toInt(ax, 0) - toInt(bx, 0)) + Math.abs(toInt(ay, 0) - toInt(by, 0));
}

function isTilePassableForCitizen(x, y, worldMapApi, player) {
  const mapSize =
    (worldMapApi && typeof worldMapApi.getMapSize === "function"
      ? worldMapApi.getMapSize()
      : null) ||
    player?.world?.mapSize || { width: 48, height: 30 };

  if (x < 0 || y < 0 || x >= mapSize.width || y >= mapSize.height) {
    return false;
  }

  if (worldMapApi && typeof worldMapApi.isPassableFor === "function") {
    try {
      return Boolean(worldMapApi.isPassableFor("citizen", x, y));
    } catch {
      // 아래 타일 지형 판정으로 폴백
    }
  }

  const tile =
    worldMapApi && typeof worldMapApi.getTile === "function"
      ? worldMapApi.getTile(x, y)
      : null;

  if (!tile) return true;
  if (tile.passable === false) return false;

  const terrain = String(tile.terrain || tile.type || tile.biome || "").toLowerCase();
  const blocked = ["ocean", "sea", "water", "deep_water", "mountain", "peak", "impassable"];
  return !blocked.includes(terrain);
}

// ============================================================================
// 4. 인구 재계산 (recalcPopulation)
// ============================================================================

function recalcPopulation(player) {
  const p = ensurePlayerSchema(player);
  if (!p) return null;

  const ownerName = getPlayerOwnerName(p);

  // 1) 타일 주둔 시민 합산 및 음수/0 정리
  let tileCitizenSum = 0;
  for (const key of Object.keys(p.world.tileCitizens)) {
    const val = Math.max(0, toInt(p.world.tileCitizens[key], 0));
    if (val <= 0) {
      delete p.world.tileCitizens[key];
    } else {
      p.world.tileCitizens[key] = val;
      tileCitizenSum += val;
    }
  }

  // 2) 건물 배치 인원 합산
  let assignedToBuildings = 0;
  for (const b of Object.values(p.buildings)) {
    if (!b || typeof b !== "object") continue;
    if (b.owner && b.owner !== ownerName) continue;
    const workers = Math.max(0, toInt(b.workers, 0));
    b.workers = workers;
    assignedToBuildings += workers;
  }

  // 3) 정찰대 소속 인원 합산
  let inScouts = 0;
  p.world.scouts = p.world.scouts.filter((s) => s && toInt(s.count, 0) > 0);
  for (const scout of p.world.scouts) {
    scout.count = Math.max(0, toInt(scout.count, 0));
    inScouts += scout.count;
  }

  // 4) 군대 소속 인원 (외부 naval_army.js가 관리하는 수치 보존)
  const inArmies = Math.max(0, toInt(p.population.inArmies, 0));

  // 5) 초기 시작 시민 보정: 아직 확장하지 않은 신규 1턴 계정일 때만 1회 시드 (영토 확장 시 100명 추가 방지)
  const isFreshAccount =
    Object.keys(p.world.ownedTiles || {}).length <= 1 &&
    Object.keys(p.buildings || {}).length === 0 &&
    toInt(p.world.turn, 1) <= 1;
  if (
    isFreshAccount &&
    tileCitizenSum === 0 &&
    assignedToBuildings === 0 &&
    inScouts === 0 &&
    inArmies === 0
  ) {
    const seedCount = Math.max(
      DEFAULT_STARTING_CITIZENS,
      toInt(p.population.available, 0),
      toInt(p.population.total, 0)
    );
    p.world.tileCitizens[p.world.homeTile] = seedCount;
    tileCitizenSum = seedCount;
  }

  // 6) 유아 배열 정규화
  p.population.infants = p.population.infants
    .filter((entry) => entry && toInt(entry.count, 0) > 0)
    .map((entry) => ({
      count: toInt(entry.count, 0),
      daysLeft: Math.max(1, toInt(entry.daysLeft, INFANT_GROWTH_DAYS)),
    }));

  p.population.available = tileCitizenSum;
  p.population.assignedToBuildings = assignedToBuildings;
  p.population.inScouts = inScouts;
  p.population.inArmies = inArmies;
  p.population.total = tileCitizenSum + assignedToBuildings + inScouts + inArmies;

  return p.population;
}

// ============================================================================
// 5. 공간 기반 인접 시너지 엔진 (패시브 히든 버프)
// ============================================================================

function isBuildingOperational(building) {
  if (!building || typeof building !== "object") return false;
  if (building.status === "constructing" || building.status === "destroyed") return false;
  if (toInt(building.buildTurnsRemaining, 0) > 0) return false;
  const req = Math.max(0, toInt(building.requiredWorkers, 0));
  const workers = Math.max(0, toInt(building.workers, 0));
  return workers >= req;
}

function getBuildingTags(building) {
  if (!building) return [];
  if (Array.isArray(building.categoryTags) && building.categoryTags.length > 0) {
    return building.categoryTags;
  }
  const def = buildingCatalog[building.type];
  return def && Array.isArray(def.categoryTags) ? [...def.categoryTags] : [];
}

function computeSpatialSynergies(buildingsMap) {
  const result = {};
  if (!buildingsMap || typeof buildingsMap !== "object") return result;

  const entries = Object.entries(buildingsMap);

  for (const [tileKey, building] of entries) {
    if (!building || typeof building !== "object") continue;
    if (!isBuildingOperational(building)) {
      result[tileKey] = [];
      continue;
    }

    const pos =
      Number.isInteger(building.x) && Number.isInteger(building.y)
        ? { x: building.x, y: building.y }
        : parseTileKey(tileKey);
    if (!pos) {
      result[tileKey] = [];
      continue;
    }

    const myTags = new Set(getBuildingTags(building));
    const operationalNeighbors = [];

    for (const dir of DIRECTIONS) {
      const nKey = makeTileKey(pos.x + dir.dx, pos.y + dir.dy);
      const nb = buildingsMap[nKey];
      if (!nb || !isBuildingOperational(nb)) continue;
      if (building.owner && nb.owner && nb.owner !== building.owner) continue;
      operationalNeighbors.push(nb);
    }

    const neighborTagSet = new Set();
    for (const nb of operationalNeighbors) {
      for (const tag of getBuildingTags(nb)) {
        neighborTagSet.add(tag);
      }
    }

    const clusterTagSet = new Set([...myTags, ...neighborTagSet]);
    const buffs = [];

    // 1. 공업지대: industrial 2개 이상 인접 -> 생산 효율 +25%
    if (myTags.has("industrial") && neighborTagSet.has("industrial")) {
      buffs.push({
        id: "industrial_zone",
        name: "공업지대",
        label: "공업지대 (+25% 생산)",
        stat: "production",
        appliesTo: "all",
        multiplier: 0.25,
      });
    }

    // 2. 곡창지대: agriculture 2개 이상 인접 -> 식량 생산 +30%
    if (myTags.has("agriculture") && neighborTagSet.has("agriculture")) {
      buffs.push({
        id: "breadbasket",
        name: "곡창지대",
        label: "곡창지대 (+30% 식량)",
        stat: "food_t1",
        appliesTo: "food_t1",
        multiplier: 0.3,
      });
    }

    // 3. 무역항만: port와 industrial 또는 commercial 인접 -> 황금 생산 +25%
    const isPortAdjacent =
      (myTags.has("port") &&
        (neighborTagSet.has("industrial") || neighborTagSet.has("commercial"))) ||
      ((myTags.has("industrial") || myTags.has("commercial")) &&
        neighborTagSet.has("port"));
    if (isPortAdjacent) {
      buffs.push({
        id: "trade_port",
        name: "무역항만",
        label: "무역항만 (+25% 황금)",
        stat: "gold",
        appliesTo: "gold",
        multiplier: 0.25,
      });
    }

    // 4. 군사 요새: military 2개 이상 인접 -> 방어/훈련 시너지 +20%
    if (myTags.has("military") && neighborTagSet.has("military")) {
      buffs.push({
        id: "military_fortress",
        name: "군사 요새",
        label: "군사 요새 (+20% 방어/훈련)",
        stat: "military",
        appliesTo: "military",
        multiplier: 0.2,
      });
    }

    // 5. 자급자족 거점: agriculture + industrial + commercial 서로 인접 -> 전체 생산 +15%
    const isCoreEconomic =
      myTags.has("agriculture") ||
      myTags.has("industrial") ||
      myTags.has("commercial");
    if (
      isCoreEconomic &&
      clusterTagSet.has("agriculture") &&
      clusterTagSet.has("industrial") &&
      clusterTagSet.has("commercial")
    ) {
      buffs.push({
        id: "self_sufficient",
        name: "자급자족 거점",
        label: "자급자족 거점 (+15% 전체)",
        stat: "all",
        appliesTo: "all",
        multiplier: 0.15,
      });
    }

    result[tileKey] = buffs;
  }

  return result;
}

function registerSynergyHookOnce() {
  if (moduleState.synergyHookRegistered) return;
  const core = getCore();
  if (!core || typeof core.registerSynergyHook !== "function") return;

  core.registerSynergyHook((buildingsMap) => computeSpatialSynergies(buildingsMap));
  moduleState.synergyHookRegistered = true;
}

function applySynergiesToPlayerBuildings(player, emitEvent = true) {
  const p = ensurePlayerSchema(player);
  if (!p) return {};

  const core = getCore();
  let evaluated = null;

  if (emitEvent && core && typeof core.evaluateSynergies === "function") {
    try {
      evaluated = core.evaluateSynergies(p.buildings);
    } catch {
      evaluated = null;
    }
  }

  // core.evaluateSynergies 반환 포맷이 배열이거나 타일별 맵일 수 있으므로 안전 병합
  const spatialMap = computeSpatialSynergies(p.buildings);

  for (const [tileKey, building] of Object.entries(p.buildings)) {
    if (!building || typeof building !== "object") continue;
    const tileBuffs = [];
    const seenIds = new Set();

    const pushUnique = (buff) => {
      if (!buff) return;
      const key = buff.id || buff.name || JSON.stringify(buff);
      if (seenIds.has(key)) return;
      seenIds.add(key);
      tileBuffs.push(buff);
    };

    if (Array.isArray(spatialMap[tileKey])) {
      for (const b of spatialMap[tileKey]) pushUnique(b);
    }

    if (evaluated && typeof evaluated === "object") {
      if (Array.isArray(evaluated[tileKey])) {
        for (const b of evaluated[tileKey]) pushUnique(b);
      } else if (Array.isArray(evaluated)) {
        for (const item of evaluated) {
          if (item && Array.isArray(item[tileKey])) {
            for (const b of item[tileKey]) pushUnique(b);
          }
        }
      }
    } else if (!emitEvent && Array.isArray(building.synergyBuffs)) {
      for (const b of building.synergyBuffs) {
        if (b?.source === "dev_custom") pushUnique(b);
      }
    }

    building.synergyBuffs = tileBuffs;
  }

  if (emitEvent && core && typeof core.emit === "function") {
    core.emit("synergy:recalc", { buildings: p.buildings, spatialMap });
  }

  return spatialMap;
}

function getSynergyMultiplierForKey(building, resourceKey) {
  const buffs = Array.isArray(building?.synergyBuffs) ? building.synergyBuffs : [];
  let bonus = 0;
  for (const buff of buffs) {
    const mult = Number(buff?.multiplier) || 0;
    if (mult <= 0) continue;
    if (buff.appliesTo === "all" || buff.appliesTo === resourceKey) {
      bonus += mult;
    }
  }
  return 1 + bonus;
}

// ============================================================================
// 6. 공유 DB 건물 동기화 (world/buildings)
// ============================================================================

function getEffectiveBuildingAt(tileKey, player) {
  const localB = player?.buildings?.[tileKey] || null;
  const sharedB = moduleState.sharedBuildings?.[tileKey] || null;

  if (localB && sharedB) {
    // 소유자가 다르면 공유 DB의 최신 소유 상태를 우선(점령 반영)
    if (sharedB.owner && sharedB.owner !== localB.owner) {
      return sharedB;
    }
    return localB;
  }
  return localB || sharedB || null;
}

async function syncSharedBuildingWrite(tileKey, buildingObj) {
  const core = getCore();
  if (!core) return;
  try {
    if (typeof core.updateNode === "function") {
      await core.updateNode("world/buildings", { [tileKey]: buildingObj });
    } else if (typeof core.writeNode === "function") {
      await core.writeNode(`world/buildings/${tileKey}`, buildingObj);
    }
  } catch (err) {
    console.warn("[PopBuilding] 공유 건물 DB 저장 실패:", err);
  }
}

function subscribeSharedBuildings() {
  const core = getCore();
  if (!core || typeof core.subscribeNode !== "function") return;
  if (moduleState.unsubSharedBuildings) return;

  moduleState.unsubSharedBuildings = core.subscribeNode("world/buildings", (data) => {
    moduleState.sharedBuildings = data && typeof data === "object" ? data : {};
    const player = core.getPlayer?.();
    if (player) {
      const ownerName = getPlayerOwnerName(player);
      let changedLocal = false;

      // 내 소유 건물이 타인에게 점령되었는지 확인해 로컬 동기화
      for (const [tKey, sharedB] of Object.entries(moduleState.sharedBuildings)) {
        if (!sharedB || typeof sharedB !== "object") continue;
        const localB = player.buildings?.[tKey];
        if (localB && sharedB.owner && sharedB.owner !== ownerName) {
          delete player.buildings[tKey];
          changedLocal = true;
        }
      }

      if (changedLocal) {
        recalcPopulation(player);
        applySynergiesToPlayerBuildings(player, false);
        core.savePlayerPatch?.({
          buildings: player.buildings,
          population: player.population,
        });
      }
    }
    rerenderCurrentPanel();
  });
}

// ============================================================================
// 7. 턴 진행 정산 (turn:advance)
// ============================================================================

async function handleTurnAdvance(payload) {
  const core = getCore();
  const rawPlayer = core?.getPlayer?.();
  const player = ensurePlayerSchema(rawPlayer);
  if (!player) return;

  const incomingTurn =
    typeof payload?.turn === "number" ? payload.turn : player.world.turn;

  // 같은 턴 중복 정산 방지
  if (moduleState.lastSettledTurn === incomingTurn) return;
  moduleState.lastSettledTurn = incomingTurn;

  // 1턴 1칸 이동 잠금 초기화
  moduleState.movedTurn = incomingTurn;
  moduleState.movedInThisTurn = {};

  const ownerName = getPlayerOwnerName(player);

  // 0) 건설 중인 메인 건물 턴 진행 (실시간이 아닌 턴 단위 정산)
  const completedNames = [];
  for (const [tKey, building] of Object.entries(player.buildings)) {
    if (!building || (building.owner && building.owner !== ownerName)) continue;
    if (building.status === "constructing" || toInt(building.buildTurnsRemaining, 0) > 0) {
      const rem = Math.max(0, toInt(building.buildTurnsRemaining, 1) - 1);
      building.buildTurnsRemaining = rem;
      if (rem <= 0) {
        building.status = "active";
        const caps = getEffectiveCapabilities(building);
        if (caps.useWall && !Number.isFinite(Number(building.wallHitsLeft))) {
          building.wallMaxHits = Math.max(1, toInt(caps.wallDurabilityHits, 3));
          building.wallHitsLeft = building.wallMaxHits;
        }
        moduleState.sharedBuildings[tKey] = building;
        completedNames.push(`${building.name || building.type}(${tKey})`);
      }
    }
  }
  if (completedNames.length > 0) {
    toast(`메인 건물 완공: ${completedNames.join(", ")}`, "success");
  }

  // 1) 시너지 최신화 후 가동 중인 메인 건물 생산 정산
  applySynergiesToPlayerBuildings(player, false);

  const producedSummary = {};
  for (const building of Object.values(player.buildings)) {
    if (!building || (building.owner && building.owner !== ownerName)) continue;
    if (!isBuildingOperational(building)) continue;

    const def = buildingCatalog[building.type];
    const prod = def?.production || building.production;
    if (!prod) continue;
    const caps = getEffectiveCapabilities(building);
    if (def?.capabilities?.useProduction === false && building.capabilities?.useProduction === false) {
      continue;
    }

    const levelScale = 1 + Math.max(0, toInt(building.level, 1) - 1) * 0.25;
    const normProd = normalizeBucketMap(prod);

    for (const [resKey, baseAmt] of Object.entries(normProd.resources)) {
      const base = Number(baseAmt) || 0;
      if (base <= 0) continue;
      const mult = getSynergyMultiplierForKey(building, resKey);
      const finalAmt = Math.round(base * levelScale * mult);
      player.resources[resKey] = (Number(player.resources[resKey]) || 0) + finalAmt;
      producedSummary[resKey] = (producedSummary[resKey] || 0) + finalAmt;
    }

    for (const [matKey, baseAmt] of Object.entries(normProd.materials)) {
      const base = Number(baseAmt) || 0;
      if (base <= 0) continue;
      const mult = getSynergyMultiplierForKey(building, matKey);
      const finalAmt = Math.round(base * levelScale * mult);
      player.materials[matKey] = (Number(player.materials[matKey]) || 0) + finalAmt;
      producedSummary[matKey] = (producedSummary[matKey] || 0) + finalAmt;
    }
    void caps;
  }

  // 1-B) 메인 병원 회복 대기열(medicalBay) 정산 (기본 10턴)
  const recoveredNames = [];
  const stillHospitalized = [];
  for (const entry of player.medicalBay || []) {
    if (!entry) continue;
    const nextTurns = Math.max(0, toInt(entry.recoveryTurnsLeft, DEFAULT_HOSPITAL_RECOVERY_TURNS) - 1);
    if (nextTurns <= 0) {
      recoveredNames.push(entry.name || entry.cardId || entry.cardUid || "카드");
      if (Array.isArray(player.cards)) {
        for (const c of player.cards) {
          if (c && ((entry.cardUid && c.uid === entry.cardUid) || (entry.cardId && c.id === entry.cardId))) {
            c.isHospitalized = false;
            c.hospitalKey = null;
            c.recoveryTurnsLeft = 0;
          }
        }
      }
    } else {
      stillHospitalized.push({ ...entry, recoveryTurnsLeft: nextTurns });
      if (Array.isArray(player.cards)) {
        for (const c of player.cards) {
          if (c && ((entry.cardUid && c.uid === entry.cardUid) || (entry.cardId && c.id === entry.cardId))) {
            c.isHospitalized = true;
            c.recoveryTurnsLeft = nextTurns;
          }
        }
      }
    }
  }
  player.medicalBay = stillHospitalized;
  if (recoveredNames.length > 0) {
    toast(`메인 병원 회복 완료: ${recoveredNames.join(", ")} — 전장 복귀 가능!`, "success");
  }

  // 2) 정찰대 일차당 식량 유지비 정산
  if (player.world.scouts.length > 0) {
    let totalScoutUpkeep = 0;
    for (const scout of player.world.scouts) {
      const upkeep = Math.max(
        SCOUT_BASE_FOOD_UPKEEP,
        toInt(scout.foodUpkeep, SCOUT_BASE_FOOD_UPKEEP)
      );
      scout.foodUpkeep = upkeep;
      totalScoutUpkeep += upkeep;
    }

    if (player.resources.food_t1 >= totalScoutUpkeep) {
      player.resources.food_t1 -= totalScoutUpkeep;
      for (const scout of player.world.scouts) {
        scout.fatigue = Math.max(0, toInt(scout.fatigue, 0) - 1);
      }
    } else {
      player.resources.food_t1 = 0;
      for (const scout of player.world.scouts) {
        scout.fatigue = toInt(scout.fatigue, 0) + 1;
      }
      toast(
        `메인 정찰대 식량 유지비(${totalScoutUpkeep})가 부족해 피로도가 증가했습니다. 해산을 검토하세요.`,
        "warn"
      );
    }
  }

  // 3) 기존 유아 성장 (daysLeft -= 1, 0 이하 성인 전환)
  let graduatedTotal = 0;
  const remainingInfants = [];
  for (const entry of player.population.infants) {
    if (!entry || toInt(entry.count, 0) <= 0) continue;
    const nextDays = toInt(entry.daysLeft, 1) - 1;
    if (nextDays <= 0) {
      graduatedTotal += toInt(entry.count, 0);
    } else {
      remainingInfants.push({
        count: toInt(entry.count, 0),
        daysLeft: nextDays,
      });
    }
  }
  player.population.infants = remainingInfants;

  if (graduatedTotal > 0) {
    const home = player.world.homeTile || "4,4";
    player.world.tileCitizens[home] =
      (toInt(player.world.tileCitizens[home], 0)) + graduatedTotal;
    toast(`유아 ${graduatedTotal}명이 성인 시민으로 성장해 본거지(${home})에 합류했습니다.`, "success");
  }

  // 4) 전쟁 승률 연동 출산
  recalcPopulation(player);
  const foodThresholdForBirth = Math.max(5, Math.floor(player.population.total * 0.1));
  if (player.resources.food_t1 >= foodThresholdForBirth) {
    const rawWinRate =
      typeof core.getWinRate === "function" ? Number(core.getWinRate()) : 0;
    const winRate = clamp(Number.isFinite(rawWinRate) ? rawWinRate : 0, 0, 1);
    const baseBirth = Math.max(1, Math.floor(player.population.total * 0.02));
    const bornCount = Math.max(1, Math.round(baseBirth * (1 + winRate * 1.5)));

    player.population.infants.push({
      count: bornCount,
      daysLeft: INFANT_GROWTH_DAYS,
    });
  } else {
    toast(
      `식량이 부족(${Math.floor(player.resources.food_t1)}/${foodThresholdForBirth})해 이번 턴 출산이 중단되었습니다.`,
      "warn"
    );
  }

  // 5) 최종 인구 동기화 및 저장
  recalcPopulation(player);

  const savePatch = {
    resources: player.resources,
    materials: player.materials,
    population: player.population,
    "world/tileCitizens": player.world.tileCitizens,
    "world/scouts": player.world.scouts,
    buildings: player.buildings,
    medicalBay: player.medicalBay,
  };
  if (recoveredNames.length > 0 && Array.isArray(player.cards)) {
    savePatch.cards = player.cards;
  }
  await persistPlayerState(player, savePatch);

  if (Object.keys(producedSummary).length > 0) {
    const summaryText = Object.entries(producedSummary)
      .map(([k, v]) => `${RESOURCE_LABELS[k] || k} +${v}`)
      .join(", ");
    toast(`메인 턴 생산 정산: ${summaryText}`, "info");
  }

  rerenderCurrentPanel();
}

async function persistPlayerState(player, patch) {
  const core = getCore();
  if (!core) return;

  if (typeof core.savePlayerPatch === "function") {
    await core.savePlayerPatch(patch);
  }
  const mapApi = getWorldMapAPI();
  if (mapApi && typeof mapApi.refresh === "function") {
    mapApi.refresh();
  }
}

// ============================================================================
// 8. 핵심 게임 액션 (분할 이동, 건설, 인원 투입, 점령, 정찰대 편성/해산)
// ============================================================================

async function moveCitizensStep(fromKey, dx, dy, amount) {
  const core = getCore();
  const mapApi = getWorldMapAPI();
  const player = ensurePlayerSchema(core?.getPlayer?.());
  if (!player) return;

  syncTurnLock(player);

  const pos = parseTileKey(fromKey);
  if (!pos) return;

  const nx = pos.x + dx;
  const ny = pos.y + dy;
  const targetKey = makeTileKey(nx, ny);

  if (!isTilePassableForCitizen(nx, ny, mapApi, player)) {
    toast("해당 방향은 시민이 이동할 수 없는 지형입니다.", "warn");
    return;
  }

  const stationed = toInt(player.world.tileCitizens[fromKey], 0);
  const locked = Math.min(stationed, toInt(moduleState.movedInThisTurn[fromKey], 0));
  const movable = Math.max(0, stationed - locked);

  const moveCount = clamp(toInt(amount, 0), 0, movable);
  if (moveCount <= 0) {
    toast("이번 턴에 이동 가능한 시민이 없습니다. (1턴 1칸 제한)", "warn");
    return;
  }

  // 이동 반영
  const remain = stationed - moveCount;
  if (remain <= 0) {
    delete player.world.tileCitizens[fromKey];
  } else {
    player.world.tileCitizens[fromKey] = remain;
  }

  player.world.tileCitizens[targetKey] =
    toInt(player.world.tileCitizens[targetKey], 0) + moveCount;

  // 이번 턴 도착 인원 잠금 (같은 턴 재이동 방지)
  moduleState.movedInThisTurn[targetKey] =
    toInt(moduleState.movedInThisTurn[targetKey], 0) + moveCount;

  // 무매입 영토 자동 점거
  let capturedTerritory = false;
  if (!player.world.ownedTiles[targetKey]) {
    player.world.ownedTiles[targetKey] = true;
    capturedTerritory = true;
  }

  // 남의 건물이 있는 타일 진입 시 자동 점령 처리
  const ownerName = getPlayerOwnerName(player);
  const existingBuilding = getEffectiveBuildingAt(targetKey, player);
  let capturedBuildingName = null;

  if (existingBuilding && existingBuilding.owner && existingBuilding.owner !== ownerName) {
    const taken = buildCapturedBuildingObject(existingBuilding, ownerName, targetKey);
    player.buildings[targetKey] = taken;
    moduleState.sharedBuildings[targetKey] = taken;
    await syncSharedBuildingWrite(targetKey, taken);
    applySynergiesToPlayerBuildings(player, true);
    capturedBuildingName = taken.name;
  }

  recalcPopulation(player);

  const movePatch = {
    "world/tileCitizens": player.world.tileCitizens,
    "world/ownedTiles": player.world.ownedTiles,
    population: player.population,
  };
  if (capturedBuildingName) {
    movePatch.buildings = player.buildings;
  }
  await persistPlayerState(player, movePatch);
  
  if (capturedBuildingName) {
    toast(
      `시민 ${moveCount}명이 (${targetKey})로 이동하며 적 건물 [${capturedBuildingName}]을(를) 접수했습니다! 인원을 투입하면 즉시 가동됩니다.`,
      "success"
    );
  } else if (capturedTerritory) {
    toast(`시민 ${moveCount}명이 미점거 영토 (${targetKey})를 점거했습니다.`, "success");
  } else {
    toast(`시민 ${moveCount}명이 (${targetKey})로 이동했습니다.`, "info");
  }

  // 이동한 목적지 타일로 선택 이동
  if (mapApi && typeof mapApi.selectTile === "function") {
    mapApi.selectTile(nx, ny);
  } else {
    rerenderCurrentPanel();
  }
}

function buildCapturedBuildingObject(sourceBuilding, newOwner, tileKey) {
  const pos = parseTileKey(tileKey) || { x: sourceBuilding.x, y: sourceBuilding.y };
  const def = buildingCatalog[sourceBuilding.type];
  const caps = getEffectiveCapabilities(sourceBuilding);
  const category = getBuildingCategory(sourceBuilding);
  return {
    id: sourceBuilding.id || `bld_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    type: sourceBuilding.type,
    name: sourceBuilding.name || def?.name || sourceBuilding.type,
    category,
    subType: sourceBuilding.subType || def?.subType || "",
    tier: clamp(toInt(sourceBuilding.tier, def?.tier || 1), 1, 3),
    waterOnly: Boolean(sourceBuilding.waterOnly ?? def?.waterOnly),
    status: sourceBuilding.status === "constructing" ? "constructing" : "active",
    buildTurnsTotal: toInt(sourceBuilding.buildTurnsTotal, 0),
    buildTurnsRemaining: toInt(sourceBuilding.buildTurnsRemaining, 0),
    owner: newOwner,
    previousOwner: sourceBuilding.owner || "unknown",
    captured: true,
    x: pos.x,
    y: pos.y,
    workers: 0, // 점령 직후 인원 초기화 -> 내 시민 투입 시 즉시 재가동
    requiredWorkers: Math.max(
      0,
      toInt(sourceBuilding.requiredWorkers, def?.requiredWorkers ?? 0)
    ),
    categoryTags: Array.isArray(sourceBuilding.categoryTags)
      ? [...sourceBuilding.categoryTags]
      : [...(def?.categoryTags || [])],
    capabilities: caps,
    production: structuredCloneSafe(sourceBuilding.production || def?.production || { resources: {}, materials: {} }),
    wallMaxHits: sourceBuilding.wallMaxHits ?? (caps.useWall ? Math.max(1, toInt(caps.wallDurabilityHits, 3)) : undefined),
    wallHitsLeft: sourceBuilding.wallHitsLeft ?? (caps.useWall ? Math.max(1, toInt(caps.wallDurabilityHits, 3)) : undefined),
    level: Math.max(1, toInt(sourceBuilding.level, 1)),
    synergyBuffs: [],
  };
}

async function captureBuildingAtTile(tileKey) {
  const core = getCore();
  const player = ensurePlayerSchema(core?.getPlayer?.());
  if (!player) return;

  const ownerName = getPlayerOwnerName(player);
  const target = getEffectiveBuildingAt(tileKey, player);
  if (!target) {
    toast("접수할 건물이 없습니다.", "warn");
    return;
  }
  if (target.owner === ownerName) {
    toast("이미 아군 소유 건물입니다.", "info");
    return;
  }

  const hasCitizens = toInt(player.world.tileCitizens[tileKey], 0) > 0;
  const isOwnedTile = Boolean(player.world.ownedTiles[tileKey]);
  if (!hasCitizens && !isOwnedTile) {
    toast("해당 타일에 아군 시민이나 병력이 진입해야 건물을 접수할 수 있습니다.", "warn");
    return;
  }

  const taken = buildCapturedBuildingObject(target, ownerName, tileKey);
  player.world.ownedTiles[tileKey] = true;
  player.buildings[tileKey] = taken;
  moduleState.sharedBuildings[tileKey] = taken;

  await syncSharedBuildingWrite(tileKey, taken);
  applySynergiesToPlayerBuildings(player, true);
  recalcPopulation(player);

  await persistPlayerState(player, {
    "world/ownedTiles": player.world.ownedTiles,
    buildings: player.buildings,
    population: player.population,
  });

  toast(
    `[${taken.name}]을(를) 접수했습니다! 시민 ${taken.requiredWorkers}명을 투입하면 즉시 가동됩니다.`,
    "success"
  );
  rerenderCurrentPanel();
}

async function constructBuilding(tileKey, type, tileObj) {
  const core = getCore();
  const player = ensurePlayerSchema(core?.getPlayer?.());
  if (!player) return;

  const def = buildingCatalog[type];
  if (!def) {
    toast("알 수 없는 메인 건물 유형입니다.", "error");
    return;
  }

  if (!player.world.ownedTiles[tileKey]) {
    toast("점거한 영토에만 메인 건물을 건설할 수 있습니다.", "warn");
    return;
  }

  const existing = getEffectiveBuildingAt(tileKey, player);
  if (existing) {
    toast("이미 메인 건물이 존재하는 타일입니다.", "warn");
    return;
  }

  const check = canConstructOnTile(def, tileObj);
  if (!check.ok) {
    toast(check.reason, "warn");
    return;
  }

  const afford = canAffordCost(player, def.cost);
  if (!afford.ok) {
    toast(`메인 건설 자원 부족: ${afford.missing.join(", ")}`, "warn");
    return;
  }

  const pos = parseTileKey(tileKey);
  if (!pos) return;

  deductCost(player, def.cost);

  const stationed = toInt(player.world.tileCitizens[tileKey], 0);
  const buildTurnsTotal = computeBuildTurns(def, stationed, 0);
  const caps = structuredCloneSafe(def.capabilities || normalizeCapabilities(null, def.category, def.production));
  const ownerName = getPlayerOwnerName(player);
  const newBuilding = {
    id: `bld_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    type: def.type,
    name: def.name,
    category: def.category || "workshop",
    subType: def.subType || "",
    tier: clamp(toInt(def.tier, 1), 1, 3),
    waterOnly: Boolean(def.waterOnly),
    allowedSiteTag: def.allowedSiteTag || "",
    status: buildTurnsTotal > 0 ? "constructing" : "active",
    buildTurnsTotal,
    buildTurnsRemaining: buildTurnsTotal,
    owner: ownerName,
    captured: false,
    x: pos.x,
    y: pos.y,
    workers: 0,
    requiredWorkers: Math.max(0, toInt(def.requiredWorkers, 0)),
    categoryTags: Array.isArray(def.categoryTags) ? [...def.categoryTags] : [],
    capabilities: caps,
    production: structuredCloneSafe(def.production || { resources: {}, materials: {} }),
    wallMaxHits: caps.useWall ? Math.max(1, toInt(caps.wallDurabilityHits, 3)) : undefined,
    wallHitsLeft: caps.useWall ? Math.max(1, toInt(caps.wallDurabilityHits, 3)) : undefined,
    level: 1,
    synergyBuffs: [],
  };

  player.buildings[tileKey] = newBuilding;
  moduleState.sharedBuildings[tileKey] = newBuilding;

  await syncSharedBuildingWrite(tileKey, newBuilding);
  applySynergiesToPlayerBuildings(player, true);
  recalcPopulation(player);

  await persistPlayerState(player, {
    resources: player.resources,
    materials: player.materials,
    buildings: player.buildings,
    population: player.population,
  });

  if (buildTurnsTotal > 0) {
    toast(
      `[${def.name}] 착공! 완공까지 ${buildTurnsTotal}턴 소요됩니다. (턴 진행 시 자동 정산)`,
      "success"
    );
  } else {
    toast(
      `[${def.name}] 즉시 완공!${newBuilding.requiredWorkers > 0 ? ` 시민 ${newBuilding.requiredWorkers}명을 투입해 가동하세요.` : ""}`,
      "success"
    );
  }
  rerenderCurrentPanel();
}

async function adjustBuildingWorkers(tileKey, deltaMode) {
  const core = getCore();
  const player = ensurePlayerSchema(core?.getPlayer?.());
  if (!player) return;

  const ownerName = getPlayerOwnerName(player);
  const building = player.buildings[tileKey];
  if (!building || building.owner !== ownerName) {
    toast("조작할 수 있는 아군 건물이 아닙니다.", "warn");
    return;
  }

  const stationed = toInt(player.world.tileCitizens[tileKey], 0);
  const curWorkers = toInt(building.workers, 0);
  const reqWorkers = Math.max(1, toInt(building.requiredWorkers, 10));

  let change = 0;
  if (deltaMode === "+5") {
    const need = Math.max(0, reqWorkers - curWorkers);
    change = Math.min(5, stationed, need > 0 ? need : stationed);
    // 필요 인원 초과 투입 방지
    change = Math.min(change, Math.max(0, reqWorkers - curWorkers));
  } else if (deltaMode === "+max") {
    const need = Math.max(0, reqWorkers - curWorkers);
    change = Math.min(stationed, need);
  } else if (deltaMode === "-5") {
    change = -Math.min(5, curWorkers);
  } else if (deltaMode === "-all") {
    change = -curWorkers;
  }

  if (change === 0) {
    if (deltaMode.startsWith("+")) {
      if (curWorkers >= reqWorkers) {
        toast("이미 필요 인원이 모두 채워져 가동 중입니다.", "info");
      } else {
        toast("이 타일에 투입할 가용 시민이 부족합니다.", "warn");
      }
    } else {
      toast("철수할 배치 인원이 없습니다.", "info");
    }
    return;
  }

  const wasOperational = isBuildingOperational(building);

  building.workers = curWorkers + change;
  const nextStationed = stationed - change;
  if (nextStationed <= 0) {
    delete player.world.tileCitizens[tileKey];
  } else {
    player.world.tileCitizens[tileKey] = nextStationed;
  }

  // 건물에서 철수한 시민은 즉시 이동 잠금에 걸리지 않되, 기존 잠금 수가 주둔 인원을 넘지 않도록 보정
  if (moduleState.movedInThisTurn[tileKey] > nextStationed) {
    moduleState.movedInThisTurn[tileKey] = Math.max(0, nextStationed);
  }

  moduleState.sharedBuildings[tileKey] = building;
  await syncSharedBuildingWrite(tileKey, building);

  const nowOperational = isBuildingOperational(building);
  applySynergiesToPlayerBuildings(player, true);
  recalcPopulation(player);

  await persistPlayerState(player, {
    "world/tileCitizens": player.world.tileCitizens,
    buildings: player.buildings,
    population: player.population,
  });

  if (!wasOperational && nowOperational) {
    toast(`[${building.name}] 인원 충족! 가동을 시작합니다.`, "success");
  } else if (wasOperational && !nowOperational) {
    toast(`[${building.name}] 인원 부족으로 가동이 중단되었습니다.`, "warn");
  }

  rerenderCurrentPanel();
}

function calcScoutFoodUpkeep(memberCount) {
  const count = Math.max(SCOUT_MIN_MEMBERS, toInt(memberCount, SCOUT_MIN_MEMBERS));
  return Math.max(SCOUT_BASE_FOOD_UPKEEP, Math.round((count / SCOUT_MIN_MEMBERS) * SCOUT_BASE_FOOD_UPKEEP));
}

async function createScoutTeam(tileKey, memberCount) {
  const core = getCore();
  const player = ensurePlayerSchema(core?.getPlayer?.());
  if (!player) return;

  const stationed = toInt(player.world.tileCitizens[tileKey], 0);
  const size = toInt(memberCount, SCOUT_MIN_MEMBERS);

  if (size < SCOUT_MIN_MEMBERS) {
    toast(`정찰대는 최소 ${SCOUT_MIN_MEMBERS}명 이상 투입해야 편성할 수 있습니다.`, "warn");
    return;
  }
  if (stationed < size) {
    toast(`이 타일의 가용 시민(${stationed}명)이 부족합니다.`, "warn");
    return;
  }

  const pos = parseTileKey(tileKey);
  if (!pos) return;

  const remain = stationed - size;
  if (remain <= 0) {
    delete player.world.tileCitizens[tileKey];
  } else {
    player.world.tileCitizens[tileKey] = remain;
  }

  if (moduleState.movedInThisTurn[tileKey] > remain) {
    moduleState.movedInThisTurn[tileKey] = Math.max(0, remain);
  }

  const foodUpkeep = calcScoutFoodUpkeep(size);
  const newScout = {
    id: `scout_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    tileKey,
    x: pos.x,
    y: pos.y,
    count: size,
    foodUpkeep,
    fatigue: 0,
    createdTurn: player.world.turn || 1,
  };

  player.world.scouts.push(newScout);
  recalcPopulation(player);

  await persistPlayerState(player, {
    "world/tileCitizens": player.world.tileCitizens,
    "world/scouts": player.world.scouts,
    population: player.population,
  });

  toast(
    `정찰대 편성 완료 (${size}명 · 일차당 식량 유지비 ${foodUpkeep})`,
    "success"
  );
  rerenderCurrentPanel();
}

async function disbandScoutTeam(scoutId) {
  const core = getCore();
  const player = ensurePlayerSchema(core?.getPlayer?.());
  if (!player) return;

  const idx = player.world.scouts.findIndex((s) => s && s.id === scoutId);
  if (idx === -1) {
    toast("해산할 정찰대를 찾을 수 없습니다.", "warn");
    return;
  }

  const [scout] = player.world.scouts.splice(idx, 1);
  const returnKey = scout.tileKey || makeTileKey(scout.x, scout.y) || player.world.homeTile;
  const returnCount = Math.max(0, toInt(scout.count, 0));

  if (returnCount > 0) {
    player.world.tileCitizens[returnKey] =
      toInt(player.world.tileCitizens[returnKey], 0) + returnCount;
  }

  recalcPopulation(player);

  await persistPlayerState(player, {
    "world/tileCitizens": player.world.tileCitizens,
    "world/scouts": player.world.scouts,
    population: player.population,
  });

  toast(`정찰대를 해산해 시민 ${returnCount}명이 (${returnKey})로 복귀했습니다.`, "info");
  rerenderCurrentPanel();
}

// ============================================================================
// 9. UI 렌더링 (#world-slot-pop-building)
// ============================================================================

function getEarliestInfantDays(infants) {
  if (!Array.isArray(infants) || infants.length === 0) return null;
  let minDays = Infinity;
  let totalInfants = 0;
  for (const item of infants) {
    const c = toInt(item?.count, 0);
    if (c <= 0) continue;
    totalInfants += c;
    const d = Math.max(1, toInt(item?.daysLeft, INFANT_GROWTH_DAYS));
    if (d < minDays) minDays = d;
  }
  if (totalInfants <= 0) return null;
  return { totalInfants, minDays };
}

function renderPopSummaryHtml(player) {
  const pop = recalcPopulation(player);
  const infantInfo = getEarliestInfantDays(pop.infants);
  const infantText = infantInfo
    ? `${infantInfo.totalInfants}명 (D-${infantInfo.minDays})`
    : "0명";

  const core = getCore();
  const winRatePct = Math.round(
    clamp(Number(core?.getWinRate?.() ?? 0), 0, 1) * 100
  );
  const medCount = Array.isArray(player.medicalBay) ? player.medicalBay.length : 0;

  return `
    <div class="pop-summary-bar" data-section="pop-summary">
      <div><strong>총인구</strong> ${pop.total}명</div>
      <div><strong>유아</strong> ${infantText}</div>
      <div><strong>가용</strong> ${pop.available}명</div>
      <div><strong>메인건물배치</strong> ${pop.assignedToBuildings}명</div>
      <div><strong>메인정찰</strong> ${pop.inScouts}명</div>
      <div><strong>메인군대</strong> ${pop.inArmies}명</div>
      <div><strong>메인병원회복</strong> ${medCount}명</div>
      <div><strong>승률 출산보정</strong> ${winRatePct}%</div>
    </div>
  `;
}

function renderSplitMoveHtml(tileKey, player, worldMapApi) {
  syncTurnLock(player);
  const stationed = toInt(player.world.tileCitizens[tileKey], 0);
  if (stationed <= 0) return "";

  const locked = Math.min(stationed, toInt(moduleState.movedInThisTurn[tileKey], 0));
  const movable = Math.max(0, stationed - locked);

  const pos = parseTileKey(tileKey);
  if (!pos) return "";

  let draft = toInt(moduleState.splitDraftByTile[tileKey], movable);
  if (movable <= 0) {
    draft = 0;
  } else {
    draft = clamp(draft || movable, 1, movable);
    moduleState.splitDraftByTile[tileKey] = draft;
  }

  const dirButtonsHtml = DIRECTIONS.map((dir) => {
    const nx = pos.x + dir.dx;
    const ny = pos.y + dir.dy;
    const passable = isTilePassableForCitizen(nx, ny, worldMapApi, player);
    const targetKey = makeTileKey(nx, ny);
    const ownedMark = player.world.ownedTiles[targetKey] ? "" : " · 미점거";
    const disabled = !passable || movable <= 0 ? "disabled" : "";

    return `
      <button type="button"
        data-action="move-citizens"
        data-dx="${dir.dx}"
        data-dy="${dir.dy}"
        ${disabled}
        title="(${targetKey})">
        ${dir.label}${passable ? ownedMark : " · 불가"}
      </button>
    `;
  }).join("");

  return `
    <div class="pop-split-control" data-section="pop-split">
      <div>
        <strong>메인 시민 분할 이동 (1턴 1칸)</strong>
        <span>주둔 ${stationed}명 / 이동 가능 ${movable}명${locked > 0 ? ` (도착 대기 ${locked}명)` : ""}</span>
      </div>
      ${
        movable > 0
          ? `
        <div>
          <input type="range" data-role="split-range" min="1" max="${movable}" value="${draft}" />
          <input type="number" data-role="split-input" min="1" max="${movable}" value="${draft}" style="width:64px;" />
        </div>
        <div class="pop-ratio-btns">
          <button type="button" data-action="split-ratio" data-ratio="0.25">25%</button>
          <button type="button" data-action="split-ratio" data-ratio="0.5">50%</button>
          <button type="button" data-action="split-ratio" data-ratio="1">전체</button>
        </div>
        <div>
          ${dirButtonsHtml}
        </div>
      `
          : `<div>이 타일의 시민은 이번 턴에 이미 이동했습니다. 다음 턴에 다시 이동할 수 있습니다.</div>`
      }
    </div>
  `;
}

function buildCapabilityBadgesHtml(building, tileKey, player) {
  const caps = getEffectiveCapabilities(building);
  const badges = [];
  if (building.waterOnly) badges.push("물 전용");
  if (caps.useWall) {
    const maxH = toInt(building.wallMaxHits, caps.wallDurabilityHits);
    const leftH = toInt(building.wallHitsLeft, maxH);
    badges.push(`메인 성벽 내구 ${leftH}/${maxH}회`);
  }
  if (caps.useWatchtower) badges.push(`메인 감시소 시야 ${caps.visionRadius}`);
  if (caps.useBallista) badges.push(`메인 석궁 피해 ${caps.ballistaDamage} / 사거리 ${caps.ballistaRange}`);
  if (caps.useSupply) badges.push(`메인 보급 반경 ${caps.supplyRadius}`);
  if (caps.useHospital) {
    const countHere = (player.medicalBay || []).filter((e) => e?.hospitalKey === tileKey).length;
    badges.push(`메인 병원 회복대기 ${countHere}/${caps.hospitalCapacity}명 (${caps.hospitalRecoveryTurns}턴)`);
  }
  if (caps.useRoad) badges.push(`메인 길 속도 +${caps.roadSpeedBonus}`);
  if (caps.useTunnel) badges.push(`메인 땅굴${caps.tunnelLinkTag ? `(${caps.tunnelLinkTag})` : ""}`);
  if (caps.useHousing && caps.housingCap > 0) badges.push(`주거 수용 +${caps.housingCap}`);
  if (caps.useBarracks) badges.push(`훈련 가속 +${caps.trainingBonus}`);
  if (caps.useSchool) badges.push(`학교 연구 +${caps.researchBonus}`);
  if (caps.useHarbor) badges.push(`항구 선석 ${caps.navalDockCap}`);
  if (caps.useWorkshop) badges.push(`제작 슬롯 ${caps.craftingSlots}`);
  return badges.map((t) => `<span class="synergy-badge">${escapeHtml(t)}</span>`).join(" ");
}

function renderBuildingSectionHtml(tileKey, tileObj, player) {
  const ownerName = getPlayerOwnerName(player);
  const building = getEffectiveBuildingAt(tileKey, player);
  const isOwnedTile = Boolean(player.world.ownedTiles[tileKey]);
  const stationed = toInt(player.world.tileCitizens[tileKey], 0);

  // 1) 메인 건물이 이미 존재하는 경우
  if (building) {
    const isMine = building.owner === ownerName;
    const isConstructing =
      building.status === "constructing" || toInt(building.buildTurnsRemaining, 0) > 0;
    const operational = isBuildingOperational(building);
    const req = Math.max(0, toInt(building.requiredWorkers, 0));
    const workers = toInt(building.workers, 0);
    const fillPct = req > 0 ? clamp(Math.round((workers / req) * 100), 0, 100) : 100;
    const def = buildingCatalog[building.type];
    const catMeta = MAIN_BUILDING_CATEGORIES[getBuildingCategory(building)];
    const tierText = `T${clamp(toInt(building.tier, def?.tier || 1), 1, 3)}`;

    // 타 플레이어 소유 건물 -> 접수 UI
    if (!isMine) {
      const canCapture = stationed > 0 || isOwnedTile;
      return `
        <div class="building-card is-captured" data-section="enemy-building">
          <div>
            <strong>${escapeHtml(building.name || def?.name || building.type)}</strong>
            <span>[${tierText} · ${escapeHtml(catMeta?.label || "메인 건물")} · 타 세력: ${escapeHtml(building.owner || "미상")}]</span>
          </div>
          <div>필요 인원: ${req}명 · 태그: ${(building.categoryTags || []).join(", ") || "-"}</div>
          <div>
            ${
              canCapture
                ? `<button type="button" data-action="capture-building">메인 건물 접수 (파괴 없이 인수)</button>`
                : `<span>아군 시민을 이 타일로 이동시키면 메인 건물을 접수할 수 있습니다.</span>`
            }
          </div>
        </div>
      `;
    }

    // 아군 소유 메인 건물
    const stateClasses = [
      "building-card",
      isConstructing ? "is-understaffed" : operational ? "is-active" : "is-understaffed",
      building.captured ? "is-captured" : "",
    ]
      .filter(Boolean)
      .join(" ");

    const totalBuild = Math.max(1, toInt(building.buildTurnsTotal, 1));
    const remBuild = Math.max(0, toInt(building.buildTurnsRemaining, 0));
    const statusLabel = isConstructing
      ? `건설중 (남은 ${remBuild}/${totalBuild}턴)`
      : operational
        ? "가동 중"
        : `인원 부족 (${workers}/${req}명)`;
    const capturedBadge = building.captured
      ? `<span class="synergy-badge">점령 재가동 건물</span>`
      : "";
    const capBadgesHtml = buildCapabilityBadgesHtml(building, tileKey, player);

    const synergyHtml =
      Array.isArray(building.synergyBuffs) && building.synergyBuffs.length > 0
        ? building.synergyBuffs
            .map(
              (b) =>
                `<span class="synergy-badge">${escapeHtml(b.label || b.name || b.id)}</span>`
            )
            .join(" ")
        : "";

    return `
      <div class="${stateClasses}" data-section="owned-building">
        <div>
          <strong>${escapeHtml(building.name || def?.name || building.type)}</strong>
          <span>${tierText} · ${escapeHtml(catMeta?.label || "메인 건물")} · ${statusLabel}</span>
          ${capturedBadge}
        </div>
        ${def?.description ? `<div>${escapeHtml(def.description)}</div>` : ""}
        ${capBadgesHtml ? `<div>${capBadgesHtml}</div>` : ""}
        ${
          req > 0
            ? `
          <div class="worker-slot-bar" data-fill="${fillPct}">
            <span>배치 인원: ${workers} / ${req}명 (${fillPct}%)</span>
          </div>
          <div>
            <button type="button" data-action="worker-adjust" data-mode="+5" ${stationed <= 0 || workers >= req ? "disabled" : ""}>+5</button>
            <button type="button" data-action="worker-adjust" data-mode="+max" ${stationed <= 0 || workers >= req ? "disabled" : ""}>+최대</button>
            <button type="button" data-action="worker-adjust" data-mode="-5" ${workers <= 0 ? "disabled" : ""}>-5</button>
            <button type="button" data-action="worker-adjust" data-mode="-all" ${workers <= 0 ? "disabled" : ""}>전원 철수</button>
          </div>`
            : `<div class="ds-muted">무인 유지 메인 건물 (배치 인원 불필요)</div>`
        }
        ${synergyHtml ? `<div>${synergyHtml}</div>` : ""}
      </div>
    `;
  }

  // 2) 빈 타일 -> 점거 영토일 때 건설 카탈로그 표시
  if (!isOwnedTile) {
    return `
      <div class="building-card is-understaffed" data-section="build-locked">
        <strong>미점거 타일</strong>
        <div>시민을 이 타일로 이동시켜 점거하면 메인 건물을 건설할 수 있습니다.</div>
      </div>
    `;
  }

  const allDefs = Object.values(buildingCatalog);
  if (allDefs.length === 0) {
    return `
      <div class="building-card is-understaffed" data-section="build-empty">
        <strong>등록된 메인 건물이 없습니다</strong>
        <div>DEV 제작소 → <strong>2. 메인 건물 설계소</strong>에서 메인 광산·병원·보급소·성벽·석궁 등 건물을 직접 설계해 배포하세요.</div>
      </div>
    `;
  }

  const listHtml = allDefs
    .map((def) => {
      const check = canConstructOnTile(def, tileObj);
      const afford = canAffordCost(player, def.cost);
      const estTurns = computeBuildTurns(def, stationed, 0);
      const catMeta = MAIN_BUILDING_CATEGORIES[def.category];
      const canBuild = check.ok && afford.ok;
      const btnText = !check.ok ? "설치 불가" : afford.ok ? "착공" : "자원 부족";
      return `
        <div class="building-card ${check.ok ? "" : "is-understaffed"}" data-build-type="${escapeHtml(def.type)}">
          <div>
            <strong>${escapeHtml(def.name)}</strong>
            <span>T${def.tier} · ${escapeHtml(catMeta?.label || def.category)} · ${estTurns}턴 소요${def.waterOnly ? " · 물 전용" : ""}</span>
          </div>
          ${def.subType ? `<div>세부 타입: ${escapeHtml(def.subType)}</div>` : ""}
          <div>필요 인원 ${def.requiredWorkers}명 · 비용: ${escapeHtml(formatCostText(def.cost))}</div>
          ${def.description ? `<div>${escapeHtml(def.description)}</div>` : ""}
          ${!check.ok ? `<div style="color:#fca5a5;">${escapeHtml(check.reason)}</div>` : ""}
          <button type="button"
            data-action="construct-building"
            data-type="${escapeHtml(def.type)}"
            ${canBuild ? "" : "disabled"}>
            ${btnText}
          </button>
        </div>
      `;
    })
    .join("");

  return `
    <div data-section="build-catalog">
      <div><strong>메인 건물 건설 (${escapeHtml(tileKey)})</strong></div>
      ${listHtml}
    </div>
  `;
}

function renderScoutSectionHtml(tileKey, player) {
  const stationed = toInt(player.world.tileCitizens[tileKey], 0);
  const tileScouts = player.world.scouts.filter((s) => (s.tileKey || makeTileKey(s.x, s.y)) === tileKey);

  if (stationed <= 0 && tileScouts.length === 0) return "";

  const canForm = stationed >= SCOUT_MIN_MEMBERS;
  let draftSize = toInt(moduleState.scoutDraftByTile[tileKey], SCOUT_MIN_MEMBERS);
  draftSize = clamp(draftSize, SCOUT_MIN_MEMBERS, Math.max(SCOUT_MIN_MEMBERS, stationed));
  moduleState.scoutDraftByTile[tileKey] = draftSize;

  const estUpkeep = calcScoutFoodUpkeep(draftSize);

  const scoutsListHtml = tileScouts
    .map((s) => {
      const fatigue = toInt(s.fatigue, 0);
      return `
        <div class="building-card ${fatigue > 0 ? "is-understaffed" : "is-active"}">
          <div>
            <strong>정찰대 (${s.count}명)</strong>
            <span>식량 유지비 ${toInt(s.foodUpkeep, SCOUT_BASE_FOOD_UPKEEP)}/턴 · 피로도 ${fatigue}</span>
          </div>
          ${fatigue > 0 ? `<div>식량 부족으로 피로도가 누적 중입니다. 해산을 권장합니다.</div>` : ""}
          <button type="button" data-action="disband-scout" data-scout-id="${escapeHtml(s.id)}">정찰대 해산 (시민 복귀)</button>
        </div>
      `;
    })
    .join("");

  return `
    <div data-section="scout-panel">
      <div><strong>정찰대 편성 및 관리</strong></div>
      ${
        stationed > 0
          ? `
        <div class="pop-split-control">
          <div>최소 ${SCOUT_MIN_MEMBERS}명 필요 · 현재 주둔 ${stationed}명</div>
          <div>
            <label>투입 인원:
              <input type="number"
                data-role="scout-size"
                min="${SCOUT_MIN_MEMBERS}"
                max="${Math.max(SCOUT_MIN_MEMBERS, stationed)}"
                value="${draftSize}"
                style="width:64px;"
                ${canForm ? "" : "disabled"} />
            </label>
            <span data-role="scout-upkeep-label">일차당 식량 유지비: ${estUpkeep}</span>
          </div>
          <button type="button" data-action="create-scout" ${canForm ? "" : "disabled"}>
            ${canForm ? "정찰대 편성" : `시민 ${SCOUT_MIN_MEMBERS}명 이상 필요`}
          </button>
        </div>
      `
          : ""
      }
      ${scoutsListHtml}
    </div>
  `;
}

function renderPanel(ctx) {
  moduleState.lastRenderCtx = ctx;

  const slot =
    ctx?.slots?.popBuilding || document.getElementById("world-slot-pop-building");
  if (!slot) return;

  const core = getCore();
  const player = ensurePlayerSchema(ctx?.player || core?.getPlayer?.());
  if (!player) {
    slot.innerHTML = `<div class="pop-summary-bar">플레이어 데이터를 불러오는 중...</div>`;
    return;
  }

  const worldMapApi = ctx?.api || getWorldMapAPI();
  const tileKey =
    ctx?.tileKey ||
    (ctx?.tile ? makeTileKey(ctx.tile.x, ctx.tile.y) : player.world.homeTile);
  const tileObj =
    ctx?.tile ||
    (worldMapApi && typeof worldMapApi.getTile === "function"
      ? (() => {
          const p = parseTileKey(tileKey);
          return p ? worldMapApi.getTile(p.x, p.y) : null;
        })()
      : null);

  applySynergiesToPlayerBuildings(player, false);

  const summaryHtml = renderPopSummaryHtml(player);

  if (ctx?.isExplored === false) {
    slot.innerHTML = `
      ${summaryHtml}
      <div class="building-card is-understaffed">
        <strong>미탐험 지역 (${escapeHtml(tileKey)})</strong>
        <div>정찰대나 인접 시민으로 시야를 확보한 뒤 이용할 수 있습니다.</div>
      </div>
    `;
    return;
  }

  slot.innerHTML = `
    ${summaryHtml}
    ${renderSplitMoveHtml(tileKey, player, worldMapApi)}
    ${renderBuildingSectionHtml(tileKey, tileObj, player)}
    ${renderScoutSectionHtml(tileKey, player)}
  `;

  bindSlotEvents(slot, tileKey, tileObj, player);
}

function bindSlotEvents(slot, tileKey, tileObj, player) {
  const rangeEl = slot.querySelector('[data-role="split-range"]');
  const inputEl = slot.querySelector('[data-role="split-input"]');

  const syncSplitValue = (val) => {
    if (!rangeEl || !inputEl) return;
    const max = toInt(rangeEl.max, 1);
    const next = clamp(toInt(val, 1), 1, Math.max(1, max));
    rangeEl.value = String(next);
    inputEl.value = String(next);
    moduleState.splitDraftByTile[tileKey] = next;
  };

  if (rangeEl && inputEl) {
    rangeEl.addEventListener("input", (e) => syncSplitValue(e.target.value));
    inputEl.addEventListener("input", (e) => syncSplitValue(e.target.value));
  }

  const scoutSizeEl = slot.querySelector('[data-role="scout-size"]');
  const scoutUpkeepEl = slot.querySelector('[data-role="scout-upkeep-label"]');
  if (scoutSizeEl) {
    scoutSizeEl.addEventListener("input", (e) => {
      const stationed = toInt(player.world.tileCitizens[tileKey], 0);
      const val = clamp(
        toInt(e.target.value, SCOUT_MIN_MEMBERS),
        SCOUT_MIN_MEMBERS,
        Math.max(SCOUT_MIN_MEMBERS, stationed)
      );
      moduleState.scoutDraftByTile[tileKey] = val;
      if (scoutUpkeepEl) {
        scoutUpkeepEl.textContent = `일차당 식량 유지비: ${calcScoutFoodUpkeep(val)}`;
      }
    });
  }

  slot.querySelectorAll("[data-action]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const action = btn.dataset.action;

      if (action === "split-ratio") {
        const ratio = Number(btn.dataset.ratio) || 1;
        const max = toInt(rangeEl?.max, 0);
        if (max > 0) {
          const computed = Math.max(1, Math.round(max * ratio));
          syncSplitValue(computed);
        }
        return;
      }

      if (action === "move-citizens") {
        const dx = toInt(btn.dataset.dx, 0);
        const dy = toInt(btn.dataset.dy, 0);
        const amount = toInt(inputEl?.value, moduleState.splitDraftByTile[tileKey] || 1);
        await moveCitizensStep(tileKey, dx, dy, amount);
        return;
      }

      if (action === "construct-building") {
        const type = btn.dataset.type;
        await constructBuilding(tileKey, type, tileObj);
        return;
      }

      if (action === "worker-adjust") {
        const mode = btn.dataset.mode;
        await adjustBuildingWorkers(tileKey, mode);
        return;
      }

      if (action === "capture-building") {
        await captureBuildingAtTile(tileKey);
        return;
      }

      if (action === "create-scout") {
        const size = toInt(
          scoutSizeEl?.value,
          moduleState.scoutDraftByTile[tileKey] || SCOUT_MIN_MEMBERS
        );
        await createScoutTeam(tileKey, size);
        return;
      }

      if (action === "disband-scout") {
        const scoutId = btn.dataset.scoutId;
        await disbandScoutTeam(scoutId);
      }
    });
  });
}

function rerenderCurrentPanel() {
  const activeCore = getCore();
  if (activeCore?.state?.activeTab && activeCore.state.activeTab !== "world") return;
  if (moduleState.lastRenderCtx) {
    const core = getCore();
    renderPanel({
      ...moduleState.lastRenderCtx,
      player: core?.getPlayer?.() || moduleState.lastRenderCtx.player,
    });
    return;
  }

  const mapApi = getWorldMapAPI();
  const core = getCore();
  const selected = mapApi?.getSelectedTile?.();
  if (selected) {
    renderPanel({
      tile: selected,
      tileKey: makeTileKey(selected.x, selected.y),
      isVisible: true,
      isExplored: true,
      player: core?.getPlayer?.(),
      slots: { popBuilding: document.getElementById("world-slot-pop-building") },
      api: mapApi,
    });
  }
}

// ============================================================================
// 9-B. 메인 월드 기능 엔진 (병원 이송·보급·감시소·성벽·석궁·길)
// ============================================================================

function getBuildingCategory(building) {
  if (!building || typeof building !== "object") return "";
  if (building.category && MAIN_BUILDING_CATEGORIES[building.category]) {
    return building.category;
  }
  const def = buildingCatalog[building.type];
  if (def?.category && MAIN_BUILDING_CATEGORIES[def.category]) {
    return def.category;
  }
  if (building.type === "shipyard") return "harbor";
  if (building.type === "barracks") return "barracks";
  if (building.type === "watchtower") return "watchtower";
  return building.category || "";
}

function getEffectiveCapabilities(building) {
  if (!building || typeof building !== "object") {
    return normalizeCapabilities(null, "", null);
  }
  const def = buildingCatalog[building.type];
  const category = getBuildingCategory(building);
  const rawCaps =
    building.capabilities && typeof building.capabilities === "object"
      ? building.capabilities
      : def?.capabilities || null;
  const prod = building.production || def?.production || null;
  return normalizeCapabilities(rawCaps, category, prod);
}

function buildingMatchesCategory(building, category) {
  if (!building || !category) return false;
  const target = category === "shipyard" ? "harbor" : category;
  if (getBuildingCategory(building) === target || building.type === category) return true;
  const caps = getEffectiveCapabilities(building);
  if (target === "harbor" && caps.useHarbor) return true;
  if (target === "barracks" && caps.useBarracks) return true;
  if (target === "hospital" && caps.useHospital) return true;
  if (target === "supply_depot" && caps.useSupply) return true;
  if (target === "watchtower" && caps.useWatchtower) return true;
  if (target === "wall" && caps.useWall) return true;
  if (target === "ballista" && caps.useBallista) return true;
  if (target === "road" && caps.useRoad) return true;
  if (target === "tunnel" && caps.useTunnel) return true;
  if (target === "school" && caps.useSchool) return true;
  if (target === "workshop" && caps.useWorkshop) return true;
  if (target === "housing" && caps.useHousing) return true;
  return false;
}

function getBuildingCoords(tileKey, building) {
  if (Number.isInteger(building?.x) && Number.isInteger(building?.y)) {
    return { x: building.x, y: building.y };
  }
  const p = parseTileKey(tileKey);
  return p || { x: 0, y: 0 };
}

function hasOperationalCategoryInternal(tileKey, category, playerOverride) {
  const core = getCore();
  const player = ensurePlayerSchema(playerOverride || core?.getPlayer?.());
  if (!player || !tileKey) return false;
  const ownerName = getPlayerOwnerName(player);
  const building = player.buildings?.[tileKey];
  if (!building) return false;
  if (building.owner && building.owner !== ownerName) return false;
  if (!isBuildingOperational(building)) return false;
  return buildingMatchesCategory(building, category);
}

function isCardHospitalizedInternal(cardIdOrUid, playerOverride) {
  if (!cardIdOrUid) return false;
  const core = getCore();
  const player = ensurePlayerSchema(playerOverride || core?.getPlayer?.());
  if (!player) return false;
  return (player.medicalBay || []).some(
    (entry) =>
      entry &&
      toInt(entry.recoveryTurnsLeft, 0) > 0 &&
      (entry.cardUid === cardIdOrUid || entry.cardId === cardIdOrUid)
  );
}

function getCardRecoveryTurnsInternal(cardIdOrUid, playerOverride) {
  if (!cardIdOrUid) return 0;
  const core = getCore();
  const player = ensurePlayerSchema(playerOverride || core?.getPlayer?.());
  if (!player) return 0;
  const found = (player.medicalBay || []).find(
    (entry) =>
      entry &&
      toInt(entry.recoveryTurnsLeft, 0) > 0 &&
      (entry.cardUid === cardIdOrUid || entry.cardId === cardIdOrUid)
  );
  return found ? toInt(found.recoveryTurnsLeft, 0) : 0;
}

async function evacuateFallenCardsToHospitalInternal(fallenCards, fromX, fromY, opts = {}) {
  const core = getCore();
  const player = ensurePlayerSchema(opts.player || core?.getPlayer?.());
  if (!player || !Array.isArray(fallenCards) || fallenCards.length === 0) {
    return { admitted: [], skipped: [], hospitalKey: null };
  }

  const ownerName = getPlayerOwnerName(player);
  if (opts.requireMedic && !opts.hasMedic) {
    toast("메인 구급병이 없어 전사 카드를 병원으로 이송할 수 없습니다.", "warn");
    return { admitted: [], skipped: fallenCards, hospitalKey: null };
  }

  // 가동 중인 가장 가까운 메인 병원(T1~T3) 탐색
  const hospitals = [];
  for (const [tKey, b] of Object.entries(player.buildings || {})) {
    if (!b || (b.owner && b.owner !== ownerName)) continue;
    if (!isBuildingOperational(b)) continue;
    if (!buildingMatchesCategory(b, "hospital")) continue;
    const pos = getBuildingCoords(tKey, b);
    const caps = getEffectiveCapabilities(b);
    const used = (player.medicalBay || []).filter((e) => e?.hospitalKey === tKey).length;
    hospitals.push({
      tileKey: tKey,
      building: b,
      dist: getBuildingDistance(fromX, fromY, pos.x, pos.y),
      capacity: Math.max(1, toInt(caps.hospitalCapacity, 5)),
      recoveryTurns: Math.max(
        1,
        toInt(caps.hospitalRecoveryTurns, DEFAULT_HOSPITAL_RECOVERY_TURNS)
      ),
      used,
    });
  }
  hospitals.sort((a, b) => a.dist - b.dist);

  if (hospitals.length === 0) {
    toast("가동 중인 메인 병원이 없어 전사 카드를 이송하지 못했습니다.", "warn");
    return { admitted: [], skipped: fallenCards, hospitalKey: null };
  }

  const admitted = [];
  const skipped = [];
  const currentTurn = toInt(player.world?.turn, 1);

  for (const card of fallenCards) {
    if (!card || card.isSkillCard || card.isShip) continue;
    const cardUid = card.cardUid || card.uid || null;
    const cardId = card.cardId || card.templateId || card.id || null;
    if (!cardUid && !cardId) continue;
    if (isCardHospitalizedInternal(cardUid || cardId, player)) continue;

    const availHosp = hospitals.find((h) => h.used < h.capacity);
    if (!availHosp) {
      skipped.push(card);
      continue;
    }

    availHosp.used += 1;
    const entry = {
      cardUid,
      cardId,
      name: card.name || cardId || "전투 카드",
      hospitalKey: availHosp.tileKey,
      hospitalName: availHosp.building.name || "메인 병원",
      recoveryTurnsLeft: availHosp.recoveryTurns,
      admittedTurn: currentTurn,
      byMedic: Boolean(opts.hasMedic),
    };
    player.medicalBay.push(entry);
    admitted.push(entry);

    if (Array.isArray(player.cards)) {
      for (const c of player.cards) {
        if (c && ((cardUid && c.uid === cardUid) || (cardId && c.id === cardId))) {
          c.isHospitalized = true;
          c.hospitalKey = availHosp.tileKey;
          c.recoveryTurnsLeft = availHosp.recoveryTurns;
        }
      }
    }
  }

  if (admitted.length > 0 && !opts.skipPersist) {
    const patch = { medicalBay: player.medicalBay };
    if (Array.isArray(player.cards)) patch.cards = player.cards;
    await persistPlayerState(player, patch);
  }

  if (admitted.length > 0) {
    const hName = admitted[0].hospitalName || "메인 병원";
    const hTurns = admitted[0].recoveryTurnsLeft;
    toast(
      `메인 병원(${hName}) 이송: ${admitted.length}장${opts.hasMedic ? " (메인 구급병 후송)" : ""} — 회복 ${hTurns}턴 소요`,
      "info"
    );
  }

  return {
    admitted,
    skipped,
    hospitalKey: admitted[0]?.hospitalKey || hospitals[0]?.tileKey || null,
  };
}

function isPositionSuppliedInternal(x, y, playerOverride) {
  const core = getCore();
  const player = ensurePlayerSchema(playerOverride || core?.getPlayer?.());
  if (!player) return false;
  const ownerName = getPlayerOwnerName(player);

  // 1) 가동 중인 메인 보급소 범위 판정
  for (const [tKey, b] of Object.entries(player.buildings || {})) {
    if (!b || (b.owner && b.owner !== ownerName)) continue;
    if (!isBuildingOperational(b)) continue;
    if (!buildingMatchesCategory(b, "supply_depot")) continue;
    const caps = getEffectiveCapabilities(b);
    if (caps.unlimitedMoveInRadius === false) continue;
    const pos = getBuildingCoords(tKey, b);
    const radius = Math.max(1, toInt(caps.supplyRadius, 2));
    if (getBuildingDistance(x, y, pos.x, pos.y) <= radius) {
      return true;
    }
  }

  // 2) 메인 보급병 군대/카드 범위 판정
  const armies = Array.isArray(player.armies) ? player.armies : [];
  for (const a of armies) {
    if (!a || a.isEmbarked) continue;
    let isSupplyArmy = Boolean(a.isSupplyUnit);
    if (!isSupplyArmy && Array.isArray(a.cards) && Array.isArray(player.cards)) {
      isSupplyArmy = player.cards.some(
        (c) =>
          c &&
          a.cards.includes(c.uid || c.id) &&
          (c.isSupplyUnit === true || c.role === "supply" || String(c.name || "").includes("보급"))
      );
    }
    if (!isSupplyArmy) continue;
    const radius = Math.max(1, toInt(a.supplyRadius, 2));
    if (getBuildingDistance(x, y, a.x, a.y) <= radius) {
      return true;
    }
  }

  return false;
}

function getWatchtowerVisionBonusInternal(x, y, playerOverride) {
  const core = getCore();
  const player = ensurePlayerSchema(playerOverride || core?.getPlayer?.());
  if (!player) return 0;
  const ownerName = getPlayerOwnerName(player);
  const tKey = makeTileKey(x, y);
  const b = player.buildings?.[tKey];
  if (!b || (b.owner && b.owner !== ownerName)) return 0;
  if (!isBuildingOperational(b)) return 0;
  if (!buildingMatchesCategory(b, "watchtower")) return 0;
  const caps = getEffectiveCapabilities(b);
  return Math.max(1, toInt(caps.visionRadius, 5));
}

function getMaxVisionRadiusAtInternal(x, y, baseRadius = 3, playerOverride) {
  const bonus = getWatchtowerVisionBonusInternal(x, y, playerOverride);
  return Math.max(toInt(baseRadius, 3), bonus);
}

async function hitWallAtTileInternal(x, y, hits = 1, targetPlayerOverride) {
  const core = getCore();
  const player = ensurePlayerSchema(targetPlayerOverride || core?.getPlayer?.());
  const ownerName = player ? getPlayerOwnerName(player) : "";
  const tKey = makeTileKey(x, y);
  const sharedB = moduleState.sharedBuildings?.[tKey] || null;
  const localB = player?.buildings?.[tKey] || null;
  const target =
    sharedB && sharedB.owner && sharedB.owner !== ownerName
      ? sharedB
      : localB && localB.owner && localB.owner !== ownerName
        ? localB
        : null;

  if (!target || target.status === "destroyed" || target.status === "constructing") {
    return { blocked: false, destroyed: false, wallHitsLeft: 0 };
  }
  if (!buildingMatchesCategory(target, "wall")) {
    return { blocked: false, destroyed: false, wallHitsLeft: 0 };
  }

  const caps = getEffectiveCapabilities(target);
  const maxHits = Math.max(1, toInt(target.wallMaxHits, caps.wallDurabilityHits || 3));
  const curHits = Number.isFinite(Number(target.wallHitsLeft))
    ? toInt(target.wallHitsLeft, maxHits)
    : maxHits;
  const dmg = Math.max(1, toInt(hits, 1));
  const nextHits = Math.max(0, curHits - dmg);
  target.wallMaxHits = maxHits;
  target.wallHitsLeft = nextHits;

  if (nextHits <= 0) {
    target.status = "destroyed";
    delete moduleState.sharedBuildings[tKey];
    if (player?.buildings?.[tKey]) delete player.buildings[tKey];
    await syncSharedBuildingWrite(tKey, null);
    toast(`메인 성벽(${tKey})이 파괴되어 돌파했습니다!`, "success");
    return { blocked: false, destroyed: true, wallHitsLeft: 0, wallMaxHits: maxHits, wallName: target.name };
  }

  moduleState.sharedBuildings[tKey] = target;
  await syncSharedBuildingWrite(tKey, target);
  toast(
    `메인 성벽 [${target.name || "성벽"}] 충돌! 남은 내구 횟수: ${nextHits}/${maxHits}회`,
    "warn"
  );
  return { blocked: true, destroyed: false, wallHitsLeft: nextHits, wallMaxHits: maxHits, wallName: target.name };
}

function applyBallistaStrikesToArmyInternal(army, x, y, hostileBuildingsOverride, playerOverride) {
  if (!army) return { totalDamage: 0, hits: [], remainingManpower: 0 };
  const core = getCore();
  const player = ensurePlayerSchema(playerOverride || core?.getPlayer?.());
  const ownerName = player ? getPlayerOwnerName(player) : "";
  const sourceMap =
    hostileBuildingsOverride && typeof hostileBuildingsOverride === "object"
      ? hostileBuildingsOverride
      : { ...(player?.buildings || {}), ...(moduleState.sharedBuildings || {}) };

  const defensePower = Math.max(
    0,
    Number.isFinite(Number(army.defensePower))
      ? toInt(army.defensePower, 0)
      : toInt(army.defenseLevel, 0) * 5
  );

  let totalDamage = 0;
  const hits = [];

  for (const [tKey, b] of Object.entries(sourceMap)) {
    if (!b || b.status === "destroyed" || b.status === "constructing") continue;
    if (!b.owner || b.owner === ownerName) continue;
    if (!isBuildingOperational(b)) continue;
    if (!buildingMatchesCategory(b, "ballista")) continue;

    const pos = getBuildingCoords(tKey, b);
    const caps = getEffectiveCapabilities(b);
    const range = Math.max(1, toInt(caps.ballistaRange, 2));
    if (getBuildingDistance(x, y, pos.x, pos.y) > range) continue;

    const rawDmg = Math.max(0, toInt(caps.ballistaDamage, 0));
    if (rawDmg <= 0) continue;
    const netDmg = Math.max(0, rawDmg - defensePower);
    totalDamage += netDmg;
    hits.push({
      tileKey: tKey,
      name: b.name || "메인 석궁",
      rawDamage: rawDmg,
      mitigated: Math.min(rawDmg, defensePower),
      damage: netDmg,
    });
  }

  if (totalDamage > 0) {
    army.manpower = Math.max(0, toInt(army.manpower, 0) - totalDamage);
  }
  return {
    totalDamage,
    hits,
    remainingManpower: toInt(army.manpower, 0),
    defensePower,
  };
}

function getRoadMoveBonusAtInternal(x, y, playerOverride) {
  const core = getCore();
  const player = ensurePlayerSchema(playerOverride || core?.getPlayer?.());
  if (!player) return 0;
  const tKey = makeTileKey(x, y);
  const b = getEffectiveBuildingAt(tKey, player);
  if (!b || !isBuildingOperational(b)) return 0;
  if (!buildingMatchesCategory(b, "road")) return 0;
  const caps = getEffectiveCapabilities(b);
  return Math.max(0, toInt(caps.roadSpeedBonus, 1));
}

// ============================================================================
// 10. 외부 모듈 연동용 공용 API (window.PopBuildingAPI)
// ============================================================================

const PopBuildingAPI = {
  MAIN_BUILDING_CATEGORIES: structuredCloneSafe(MAIN_BUILDING_CATEGORIES),
  ORE_SUBTYPES: structuredCloneSafe(ORE_SUBTYPES),
  RESOURCE_LABELS: structuredCloneSafe(RESOURCE_LABELS),
  DEFAULT_HOSPITAL_RECOVERY_TURNS,

  getBuildingCatalog() {
    return structuredCloneSafe(buildingCatalog);
  },

  registerCustomBuilding(def) {
    const normalized = normalizeMainBuildingDef(def);
    if (!normalized) {
      throw new Error("registerCustomBuilding requires at least { type, name }.");
    }
    buildingCatalog[normalized.type] = normalized;
    rerenderCurrentPanel();
    return structuredCloneSafe(normalized);
  },

  deleteCustomBuilding(type) {
    if (!type || !buildingCatalog[type]) return false;
    delete buildingCatalog[type];
    rerenderCurrentPanel();
    return true;
  },

  canConstructOnTile(defOrType, tileObj) {
    return canConstructOnTile(defOrType, tileObj);
  },

  computeBuildTurns(def, tileCitizens = 0, assignedWorkers = 0) {
    return computeBuildTurns(def, tileCitizens, assignedWorkers);
  },

  recalcPopulation(player) {
    const target = player || getCore()?.getPlayer?.();
    return recalcPopulation(target);
  },

  getActiveSynergies(tileKey) {
    const core = getCore();
    const player = ensurePlayerSchema(core?.getPlayer?.());
    if (!player || !tileKey) return [];
    const building = player.buildings[tileKey];
    if (!building || !isBuildingOperational(building)) return [];
    const spatial = computeSpatialSynergies(player.buildings);
    return structuredCloneSafe(
      Array.isArray(building.synergyBuffs) && building.synergyBuffs.length > 0
        ? building.synergyBuffs
        : spatial[tileKey] || []
    );
  },

  hasOperationalCategory(tileKey, category, playerOverride) {
    return hasOperationalCategoryInternal(tileKey, category, playerOverride);
  },

  hasOperationalBuilding(tileKey, typeOrCategory) {
    const core = getCore();
    const player = ensurePlayerSchema(core?.getPlayer?.());
    if (!player || !tileKey) return false;
    const ownerName = getPlayerOwnerName(player);
    const building = player.buildings[tileKey];
    if (!building) return false;
    if (building.owner && building.owner !== ownerName) return false;
    if (!isBuildingOperational(building)) return false;
    if (!typeOrCategory) return true;
    return building.type === typeOrCategory || buildingMatchesCategory(building, typeOrCategory);
  },

  evacuateFallenCardsToHospital(fallenCards, fromX, fromY, opts = {}) {
    return evacuateFallenCardsToHospitalInternal(fallenCards, fromX, fromY, opts);
  },

  isCardHospitalized(cardIdOrUid, playerOverride) {
    return isCardHospitalizedInternal(cardIdOrUid, playerOverride);
  },

  getCardRecoveryTurns(cardIdOrUid, playerOverride) {
    return getCardRecoveryTurnsInternal(cardIdOrUid, playerOverride);
  },

  isPositionSupplied(x, y, playerOverride) {
    return isPositionSuppliedInternal(x, y, playerOverride);
  },

  getWatchtowerVisionBonus(x, y, playerOverride) {
    return getWatchtowerVisionBonusInternal(x, y, playerOverride);
  },

  getMaxVisionRadiusAt(x, y, baseRadius = 3, playerOverride) {
    return getMaxVisionRadiusAtInternal(x, y, baseRadius, playerOverride);
  },

  hitWallAtTile(x, y, hits = 1, targetPlayerOverride) {
    return hitWallAtTileInternal(x, y, hits, targetPlayerOverride);
  },

  applyBallistaStrikesToArmy(army, x, y, hostileBuildingsOverride, playerOverride) {
    return applyBallistaStrikesToArmyInternal(army, x, y, hostileBuildingsOverride, playerOverride);
  },

  getRoadMoveBonusAt(x, y, playerOverride) {
    return getRoadMoveBonusAtInternal(x, y, playerOverride);
  },

  processWorldTurnSettlement(payload) {
    return handleTurnAdvance(payload);
  },

  setSharedBuildingsForTest(map) {
    moduleState.sharedBuildings = map && typeof map === "object" ? map : {};
  },
};

window.PopBuildingAPI = PopBuildingAPI;

// ============================================================================
// 11. 안전 초기화 및 로딩 순서 방어
// ============================================================================

function tryRegisterWorldMapRenderer() {
  if (moduleState.rendererRegistered) return true;
  const mapApi = getWorldMapAPI();
  if (!mapApi || typeof mapApi.registerPanelRenderer !== "function") {
    return false;
  }
  mapApi.registerPanelRenderer("pop_building", renderPanel);
  moduleState.rendererRegistered = true;
  return true;
}

function bindCoreEvents() {
  const core = getCore();
  if (!core || typeof core.on !== "function") return false;
  if (moduleState.unsubEvents.length > 0) return true;

  moduleState.unsubEvents.push(
    core.on("turn:advance", (payload) => {
      handleTurnAdvance(payload);
    })
  );

  moduleState.unsubEvents.push(
    core.on("player:updated", (updatedPlayer) => {
      const p = updatedPlayer?.player || core.getPlayer?.();
      if (p) {
        ensurePlayerSchema(p);
        recalcPopulation(p);
      }
      rerenderCurrentPanel();
    })
  );

  moduleState.unsubEvents.push(
    core.on("tab:changed", () => {
      rerenderCurrentPanel();
    })
  );

  registerSynergyHookOnce();
  subscribeSharedBuildings();
  return true;
}

function bootstrapPopBuilding() {
  if (moduleState.initialized) return;
  moduleState.initialized = true;

  let attempts = 0;
  const maxAttempts = 100; // 최대 10초 대기

  const tick = () => {
    const coreReady = bindCoreEvents();
    const mapReady = tryRegisterWorldMapRenderer();
    attempts += 1;

    if ((!coreReady || !mapReady) && attempts < maxAttempts) {
      setTimeout(tick, 100);
    } else if (mapReady) {
      rerenderCurrentPanel();
    }
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", tick, { once: true });
  } else {
    tick();
  }
}

bootstrapPopBuilding();

export { PopBuildingAPI };
