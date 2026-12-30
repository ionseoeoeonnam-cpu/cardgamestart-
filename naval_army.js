/**
 * naval_army.js
 * 제국 전술기 - 해군(선박 건조·항해·상륙) 및 육군(군대 편성·훈련·카드 귀속·전투 연결) 전담 모듈
 */

import { GameCore as ImportedGameCore } from "./firebase_core.js";

const getCore = () => ImportedGameCore || window.GameCore;
const getWorldAPI = () => window.WorldMapAPI || null;
const getPopAPI = () => window.PopBuildingAPI || null;

// ============================================================================
// 1. 상수 및 확장 가능 카탈로그
// ============================================================================

const SEA_TERRAINS = new Set(["shallow-sea", "deep-sea", "port"]);
const LAND_TERRAINS = new Set(["plain", "forest", "river", "port", "special"]);

const DIRS = [
  { dx: 0, dy: -1, label: "북 ▲" },
  { dx: 0, dy: 1, label: "남 ▼" },
  { dx: -1, dy: 0, label: "서 ◀" },
  { dx: 1, dy: 0, label: "동 ▶" },
];

const DEFAULT_MIN_WAR_MANPOWER = 20;
const DEFAULT_TRAINING_DAYS = 3;

const shipCatalog = {
  transport: {
    type: "transport",
    name: "수송선",
    desc: "시민 최대 50명 또는 군대 1부대 수송",
    cost: { wood: 40, iron: 10, gold: 80 },
    maxHp: 100,
    capacity: 50,
  },
  warship: {
    type: "warship",
    name: "전투함",
    desc: "해상전 주력 및 소규모 상륙 지원 (최대 20명)",
    cost: { wood: 60, iron: 35, gold: 150 },
    maxHp: 220,
    capacity: 20,
  },
};

// 로컬 UI 상태 (리렌더링 시 선택 유지)
const uiState = {
  selectedArmyId: null,
  selectedShipId: null,
  formManpower: 20,
  splitManpower: 10,
  embarkCitizensCount: 10,
  mergeTargetId: "",
  testCardGranted: false,
};

let initialized = false;
let turnUnsub = null;
let playerUnsub = null;

// ============================================================================
// 2. 유틸리티 함수
// ============================================================================

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function makeKey(x, y) {
  return `${x},${y}`;
}

function parseKey(key) {
  const [x, y] = String(key).split(",").map(Number);
  return { x, y };
}

function uid(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function calcArmyMaxHp(manpower, tier = 1) {
  const mp = Math.max(1, Math.floor(Number(manpower) || 1));
  const t = Math.max(1, Math.floor(Number(tier) || 1));
  return Math.round(Math.max(50, mp * 10) * (1 + (t - 1) * 0.5));
}

function ensureArmyStats(army) {
  if (!army || typeof army !== "object") return army;
  army.tier = Math.max(1, Math.floor(Number(army.tier) || 1));
  const expectedMax = calcArmyMaxHp(army.manpower || 1, army.tier);
  if (!Number.isFinite(Number(army.maxHp)) || Number(army.maxHp) <= 0) {
    army.maxHp = expectedMax;
  }
  if (!Number.isFinite(Number(army.hp)) || Number(army.hp) < 0) {
    army.hp = army.maxHp;
  }
  army.defenseLevel = Math.max(0, Math.floor(Number(army.defenseLevel) || 0));
  army.defensePower = Math.max(0, Math.floor(Number(army.defensePower) || 0));
  return army;
}

function ensurePlayerArrays(player) {
  if (!player) return null;
  if (!player.resources) player.resources = { gold: 0, food_t1: 0 };
  if (!player.materials) player.materials = { wood: 0, stone: 0, iron: 0 };
  if (!player.world) {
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
  if (!player.world.ownedTiles) player.world.ownedTiles = {};
  if (!player.world.tileCitizens) player.world.tileCitizens = {};
  if (!Array.isArray(player.ships)) player.ships = [];
  if (!Array.isArray(player.armies)) player.armies = [];
  player.armies.forEach(ensureArmyStats);
  if (!Array.isArray(player.cards)) player.cards = [];
  // 카드 uid 누락/충돌 보정 및 완전 중복(uid/instanceId 동일) 자동 제거
  const seenUids = new Set();
  const seenInsts = new Set();
  const cleanedCards = [];
  for (let i = 0; i < player.cards.length; i++) {
    const c = player.cards[i];
    if (!c || typeof c !== "object") continue;
    if (c.instanceId && seenInsts.has(c.instanceId)) continue;
    if (c.uid && seenUids.has(c.uid)) continue;
    if (!c.uid) {
      c.uid = c.instanceId || `card_${String(c.templateId || c.id || "item").replace(/[^a-zA-Z0-9_-]/g, "")}_${i}`;
    }
    while (seenUids.has(c.uid)) {
      c.uid = `${c.uid}_d${i}`;
    }
    seenUids.add(c.uid);
    if (c.instanceId) seenInsts.add(c.instanceId);
    if (!c.templateId && c.id) c.templateId = c.id;
    if (!c.id && c.templateId) c.id = c.templateId;
    cleanedCards.push(c);
  }
  player.cards = cleanedCards;
  return player;
}

function resolveLatestCard(card) {
  if (!card || typeof card !== "object") return card;
  const tplId = card.templateId || card.id;
  let tpl = null;
  try {
    tpl = window.DevStudioAPI?.getCardTemplateById?.(tplId) || null;
  } catch (_) {
    tpl = null;
  }
  if (!tpl) return card;
  return {
    ...card,
    ...tpl,
    uid: card.uid,
    instanceId: card.instanceId,
    id: tpl.templateId || tpl.id || card.id,
    templateId: tpl.templateId || tpl.id || card.templateId,
    grade: tpl.rarity || tpl.grade || card.grade || "R",
    rarity: tpl.rarity || tpl.grade || card.rarity || "R",
    assignedArmyId: card.assignedArmyId ?? null,
    acquiredAt: card.acquiredAt ?? null,
    isHospitalized: Boolean(card.isHospitalized ?? false),
    hospitalKey: card.hospitalKey ?? null,
    recoveryTurnsLeft: Number(card.recoveryTurnsLeft || 0),
    stats: { ...(card.stats || {}), ...(tpl.stats || {}) },
  };
}

function getDuplicateTemplateCount(cards) {
  const seen = new Set();
  let dupCount = 0;
  for (const c of cards || []) {
    if (!c) continue;
    const latest = resolveLatestCard(c);
    const key = `${String(latest.templateId || latest.id || "").trim()}::${String(latest.name || "").trim()}`;
    if (seen.has(key)) dupCount += 1;
    else seen.add(key);
  }
  return dupCount;
}

function isAdjacentOrSame(x1, y1, x2, y2) {
  const dist = Math.abs(x1 - x2) + Math.abs(y1 - y2);
  return dist <= 1;
}

function getAdjacentTiles(x, y) {
  const worldAPI = getWorldAPI();
  if (!worldAPI) return [];
  const size = worldAPI.getMapSize ? worldAPI.getMapSize() : { width: 48, height: 30 };
  const result = [];
  for (const d of DIRS) {
    const nx = x + d.dx;
    const ny = y + d.dy;
    if (nx < 0 || ny < 0 || nx >= size.width || ny >= size.height) continue;
    const tile = worldAPI.getTile ? worldAPI.getTile(nx, ny) : null;
    if (tile) {
      result.push({ ...d, x: nx, y: ny, key: makeKey(nx, ny), tile });
    }
  }
  return result;
}

function canPassSea(x, y, tile) {
  const worldAPI = getWorldAPI();
  if (worldAPI && typeof worldAPI.isPassableFor === "function") {
    return Boolean(worldAPI.isPassableFor("ship", x, y));
  }
  return tile ? SEA_TERRAINS.has(tile.terrain) : false;
}

function canPassLand(x, y, tile) {
  const worldAPI = getWorldAPI();
  if (worldAPI && typeof worldAPI.isPassableFor === "function") {
    return Boolean(worldAPI.isPassableFor("army", x, y));
  }
  return tile ? LAND_TERRAINS.has(tile.terrain) : false;
}

function getCombatTypeByTerrain(terrain) {
  if (terrain === "river") return "river";
  if (terrain === "shallow-sea" || terrain === "deep-sea") return "naval";
  return "land";
}

function getSafeNickname(player) {
  const core = getCore();
  const raw =
    player?.profile?.nickname ||
    core?.state?.nickname ||
    player?.nickname ||
    player?.name ||
    player?.uid ||
    "commander";
  return String(raw).replace(/[.#$[\]/]/g, "_");
}

function getAssignedCardsInternal(player, armyId) {
  if (!player || !armyId) return [];
  const army = (player.armies || []).find((a) => a.id === armyId);
  const cardIdSet = new Set(Array.isArray(army?.cards) ? army.cards : []);
  return (player.cards || []).filter(
    (c) => c.assignedArmyId === armyId || cardIdSet.has(c.uid)
  );
}

// ============================================================================
// 3. 저장 및 공유 DB 동기화
// ============================================================================

async function persistAndSync(player, extraPatch = {}) {
  const core = getCore();
  const popAPI = getPopAPI();
  const worldAPI = getWorldAPI();

  if (popAPI && typeof popAPI.recalcPopulation === "function") {
    popAPI.recalcPopulation(player);
  }

  const patch = {
    resources: player.resources,
    materials: player.materials,
    population: player.population,
    "world/tileCitizens": player.world.tileCitizens,
    "world/ownedTiles": player.world.ownedTiles,
    ships: player.ships,
    armies: player.armies,
    cards: player.cards,
    ...extraPatch,
  };

  if (core && typeof core.savePlayerPatch === "function") {
    await core.savePlayerPatch(patch);
  }

  await syncSharedWorldForces(player);

  if (worldAPI && typeof worldAPI.refresh === "function") {
    worldAPI.refresh();
  }
}

async function syncSharedWorldForces(player) {
  const core = getCore();
  if (!core || typeof core.writeNode !== "function" || !player) return;

  const nick = getSafeNickname(player);
  const summary = {
    nickname: player.nickname || nick,
    updatedAt: Date.now(),
    armies: (player.armies || [])
      .filter((a) => !a.isEmbarked)
      .map((a) => ({
        id: a.id,
        name: a.name,
        x: a.x,
        y: a.y,
        manpower: a.manpower,
        isTrained: Boolean(a.isTrained),
        cardCount: getAssignedCardsInternal(player, a.id).length,
      })),
    ships: (player.ships || []).map((s) => ({
      id: s.id,
      type: s.type,
      name: s.name,
      x: s.x,
      y: s.y,
      hp: s.hp,
      maxHp: s.maxHp,
      hasArmy: Boolean(s.cargoArmyId),
      cargoCitizens: s.cargoCitizens || 0,
    })),
  };

  try {
    await core.writeNode(`world/armies/${nick}`, summary);
  } catch (err) {
    console.warn("[naval_army] 공유 DB 동기화 실패:", err);
  }
}

// ============================================================================
// 4. A. 선박 건조
// ============================================================================

async function buildShip(tileKey, shipType) {
  const core = getCore();
  const popAPI = getPopAPI();
  const worldAPI = getWorldAPI();
  const player = ensurePlayerArrays(core?.getPlayer());
  if (!player) return false;

  const def = shipCatalog[shipType];
  if (!def) {
    core.toast("알 수 없는 선박 종류입니다.", "error");
    return false;
  }

  const { x, y } = parseKey(tileKey);
  const tile = worldAPI?.getTile ? worldAPI.getTile(x, y) : null;
  if (!tile || tile.terrain !== "port") {
    core.toast("선박은 항구(port) 타일에서만 건조할 수 있습니다.", "warning");
    return false;
  }

  const hasShipyard =
    popAPI && typeof popAPI.hasOperationalCategory === "function"
      ? popAPI.hasOperationalCategory(tileKey, "harbor", player)
      : popAPI && typeof popAPI.hasOperationalBuilding === "function"
        ? popAPI.hasOperationalBuilding(tileKey, "shipyard")
        : false;

  if (!hasShipyard) {
    core.toast("가동 중인 조선소(인원 배치 완료)가 필요합니다.", "warning");
    return false;
  }

  const costWood = def.cost.wood || 0;
  const costIron = def.cost.iron || 0;
  const costGold = def.cost.gold || 0;

  if (
    (player.materials.wood || 0) < costWood ||
    (player.materials.iron || 0) < costIron ||
    (player.resources.gold || 0) < costGold
  ) {
    core.toast(
      `자원이 부족합니다. (필요: 목재 ${costWood}, 철 ${costIron}, 황금 ${costGold})`,
      "error"
    );
    return false;
  }

  player.materials.wood -= costWood;
  player.materials.iron -= costIron;
  player.resources.gold -= costGold;

  const sameTypeCount = player.ships.filter((s) => s.type === shipType).length + 1;
  const newShip = {
    id: uid("ship"),
    type: def.type,
    name: `${def.name} ${sameTypeCount}호`,
    x,
    y,
    hp: def.maxHp,
    maxHp: def.maxHp,
    capacity: def.capacity,
    cargoCitizens: 0,
    cargoArmyId: null,
    movedThisTurn: false,
  };

  player.ships.push(newShip);
  uiState.selectedShipId = newShip.id;

  await persistAndSync(player);
  core.toast(`${newShip.name} 건조를 완료했습니다.`, "success");
  return true;
}

// ============================================================================
// 5. B. 탑승(승선), 1턴 1칸 항해 & 바다 건너 상륙
// ============================================================================

function getEmbarkableCitizenTiles(player, ship) {
  const worldAPI = getWorldAPI();
  const candidates = [];
  const checkCoords = [
    { x: ship.x, y: ship.y },
    ...getAdjacentTiles(ship.x, ship.y).map((a) => ({ x: a.x, y: a.y })),
  ];

  for (const pt of checkCoords) {
    const key = makeKey(pt.x, pt.y);
    const tile = worldAPI?.getTile ? worldAPI.getTile(pt.x, pt.y) : null;
    if (!tile || !LAND_TERRAINS.has(tile.terrain)) continue;
    const isOwned = Boolean(player.world.ownedTiles[key]);
    const citizens = Number(player.world.tileCitizens[key] || 0);
    if (isOwned && citizens > 0) {
      candidates.push({ key, x: pt.x, y: pt.y, citizens, terrain: tile.terrain });
    }
  }
  return candidates;
}

function getEmbarkableArmies(player, ship) {
  return (player.armies || []).filter(
    (a) => !a.isEmbarked && isAdjacentOrSame(ship.x, ship.y, a.x, a.y)
  );
}

function getLandingTargets(ship) {
  const worldAPI = getWorldAPI();
  const targets = [];
  const currentTile = worldAPI?.getTile ? worldAPI.getTile(ship.x, ship.y) : null;
  if (currentTile && currentTile.terrain === "port") {
    targets.push({
      x: ship.x,
      y: ship.y,
      key: makeKey(ship.x, ship.y),
      label: `현재 항구 (${ship.x},${ship.y})`,
      tile: currentTile,
    });
  }
  const adj = getAdjacentTiles(ship.x, ship.y);
  for (const item of adj) {
    if (canPassLand(item.x, item.y, item.tile)) {
      targets.push({
        x: item.x,
        y: item.y,
        key: item.key,
        label: `${item.label} (${item.x},${item.y})`,
        tile: item.tile,
      });
    }
  }
  return targets;
}

async function embarkCitizens(shipId, sourceTileKey, requestedCount) {
  const core = getCore();
  const player = ensurePlayerArrays(core?.getPlayer());
  if (!player) return false;

  const ship = player.ships.find((s) => s.id === shipId);
  if (!ship) return false;

  const freeSpace = Math.max(0, (ship.capacity || 0) - (ship.cargoCitizens || 0));
  if (freeSpace <= 0) {
    core.toast("선박의 시민 수송 공간이 가득 찼습니다.", "warning");
    return false;
  }

  const available = Number(player.world.tileCitizens[sourceTileKey] || 0);
  const amount = Math.min(freeSpace, available, Math.max(1, Math.floor(Number(requestedCount) || 0)));
  if (amount <= 0) {
    core.toast("탑승시킬 시민이 부족합니다.", "warning");
    return false;
  }

  player.world.tileCitizens[sourceTileKey] = available - amount;
  if (player.world.tileCitizens[sourceTileKey] <= 0) {
    delete player.world.tileCitizens[sourceTileKey];
  }
  ship.cargoCitizens = (ship.cargoCitizens || 0) + amount;

  await persistAndSync(player);
  core.toast(`${ship.name}에 시민 ${amount}명이 탑승했습니다.`, "success");
  return true;
}

async function embarkArmy(shipId, armyId) {
  const core = getCore();
  const player = ensurePlayerArrays(core?.getPlayer());
  if (!player) return false;

  const ship = player.ships.find((s) => s.id === shipId);
  const army = player.armies.find((a) => a.id === armyId);
  if (!ship || !army) return false;

  if (ship.cargoArmyId) {
    core.toast("이 선박에는 이미 군대가 탑승해 있습니다.", "warning");
    return false;
  }
  if (army.isEmbarked) {
    core.toast("이미 다른 선박에 탑승 중인 군대입니다.", "warning");
    return false;
  }
  if (!isAdjacentOrSame(ship.x, ship.y, army.x, army.y)) {
    core.toast("선박과 같거나 인접한 타일의 군대만 승선할 수 있습니다.", "warning");
    return false;
  }

  ship.cargoArmyId = army.id;
  army.isEmbarked = true;
  army.shipId = ship.id;
  army.x = ship.x;
  army.y = ship.y;

  await persistAndSync(player);
  core.toast(`${army.name}이(가) ${ship.name}에 승선했습니다.`, "success");
  return true;
}

async function landFromShip(shipId, targetX, targetY) {
  const core = getCore();
  const worldAPI = getWorldAPI();
  const player = ensurePlayerArrays(core?.getPlayer());
  if (!player) return false;

  const ship = player.ships.find((s) => s.id === shipId);
  if (!ship) return false;

  const hasCargo = (ship.cargoCitizens || 0) > 0 || Boolean(ship.cargoArmyId);
  if (!hasCargo) {
    core.toast("상륙할 시민이나 군대가 없습니다.", "warning");
    return false;
  }

  const targetTile = worldAPI?.getTile ? worldAPI.getTile(targetX, targetY) : null;
  if (!targetTile || !canPassLand(targetX, targetY, targetTile)) {
    core.toast("상륙할 수 없는 지형입니다.", "error");
    return false;
  }

  const targetKey = makeKey(targetX, targetY);
  const logs = [];

  if ((ship.cargoCitizens || 0) > 0) {
    const prev = Number(player.world.tileCitizens[targetKey] || 0);
    player.world.tileCitizens[targetKey] = prev + ship.cargoCitizens;
    logs.push(`시민 ${ship.cargoCitizens}명`);
    ship.cargoCitizens = 0;
  }

  if (ship.cargoArmyId) {
    const army = player.armies.find((a) => a.id === ship.cargoArmyId);
    if (army) {
      army.isEmbarked = false;
      army.shipId = null;
      army.x = targetX;
      army.y = targetY;
      logs.push(`${army.name}`);
    }
    ship.cargoArmyId = null;
  }

  // 무료 영토 점거
  const wasOwned = Boolean(player.world.ownedTiles[targetKey]);
  player.world.ownedTiles[targetKey] = true;

  await persistAndSync(player);
  if (worldAPI && typeof worldAPI.selectTile === "function") {
    worldAPI.selectTile(targetX, targetY);
  }
  core.toast(
    `${logs.join(" 및 ")} 상륙 완료 (${targetKey})${wasOwned ? "" : " — 신규 영토 무료 점거!"}`,
    "success"
  );
  return true;
}

async function moveShipStep(shipId, nx, ny) {
  const core = getCore();
  const worldAPI = getWorldAPI();
  const player = ensurePlayerArrays(core?.getPlayer());
  if (!player) return false;

  const ship = player.ships.find((s) => s.id === shipId);
  if (!ship) return false;

  const popAPI = getPopAPI();
  const supplied = Boolean(popAPI?.isPositionSupplied?.(ship.x, ship.y, player));
  if (ship.movedThisTurn && !supplied) {
    core.toast("이 선박은 이번 턴에 이미 항해했습니다. (메인 보급 범위 외)", "warning");
    return false;
  }

  if (Math.abs(ship.x - nx) + Math.abs(ship.y - ny) !== 1) {
    core.toast("선박은 1턴에 상하좌우 1칸만 항해할 수 있습니다.", "warning");
    return false;
  }

  const targetTile = worldAPI?.getTile ? worldAPI.getTile(nx, ny) : null;
  if (!targetTile || !canPassSea(nx, ny, targetTile)) {
    core.toast("항해할 수 없는 지형입니다.", "warning");
    return false;
  }

  const targetKey = makeKey(nx, ny);
  const enemy = worldAPI?.getEnemyAt ? worldAPI.getEnemyAt(nx, ny) : null;

  if (enemy) {
    core.emit("combat:request", {
      tileKey: targetKey,
      terrain: targetTile.terrain,
      combatType: "naval",
      attackerShipId: ship.id,
      attackerArmyId: ship.cargoArmyId || null,
      attackerCards: ship.cargoArmyId
        ? getAssignedCardsInternal(player, ship.cargoArmyId)
        : [],
      defender: enemy,
    });
    core.toast(`해상 교전 요청: ${ship.name} vs 적 세력 (${targetKey})`, "info");
    return true;
  }

  if (worldAPI && typeof worldAPI.moveShip === "function") {
    worldAPI.moveShip(ship.id, nx, ny);
  }
  ship.x = nx;
  ship.y = ny;
  ship.movedThisTurn = supplied ? false : true;

  if (ship.cargoArmyId) {
    const embarkedArmy = player.armies.find((a) => a.id === ship.cargoArmyId);
    if (embarkedArmy) {
      embarkedArmy.x = nx;
      embarkedArmy.y = ny;
    }
  }

  await persistAndSync(player);
  if (worldAPI && typeof worldAPI.selectTile === "function") {
    worldAPI.selectTile(nx, ny);
  }
  core.toast(`${ship.name} 항해 완료 (${targetKey})`, "info");
  return true;
}

// ============================================================================
// 6. C. 군대 편성 (창설·분할·통합·해산) & 훈련 시스템
// ============================================================================

async function formArmy(tileKey, requestedManpower) {
  const core = getCore();
  const player = ensurePlayerArrays(core?.getPlayer());
  if (!player) return false;

  const available = Number(player.world.tileCitizens[tileKey] || 0);
  const manpower = Math.min(available, Math.max(1, Math.floor(Number(requestedManpower) || 0)));
  if (manpower <= 0) {
    core.toast("군대를 편성할 시민이 부족합니다.", "warning");
    return false;
  }

  const { x, y } = parseKey(tileKey);
  player.world.tileCitizens[tileKey] = available - manpower;
  if (player.world.tileCitizens[tileKey] <= 0) {
    delete player.world.tileCitizens[tileKey];
  }

  const armyIndex = player.armies.length + 1;
  const initMaxHp = calcArmyMaxHp(manpower, 1);
  const newArmy = {
    id: uid("army"),
    name: `제${armyIndex}군단`,
    x,
    y,
    manpower,
    tier: 1,
    hp: initMaxHp,
    maxHp: initMaxHp,
    minWarManpower: DEFAULT_MIN_WAR_MANPOWER,
    trainingDaysLeft: DEFAULT_TRAINING_DAYS,
    isTrained: false,
    defenseLevel: 0,
    defensePower: 0,
    isSupplyUnit: false,
    isMedicUnit: false,
    cards: [],
    isEmbarked: false,
    shipId: null,
    movedThisTurn: false,
  };

  player.armies.push(newArmy);
  uiState.selectedArmyId = newArmy.id;

  await persistAndSync(player);
  core.toast(
    `${newArmy.name} (${manpower}명 · T1 · HP ${initMaxHp}) 창설 완료. 훈련 ${DEFAULT_TRAINING_DAYS}일 필요.`,
    "success"
  );
  return true;
}

async function splitArmy(armyId, splitAmount) {
  const core = getCore();
  const player = ensurePlayerArrays(core?.getPlayer());
  if (!player) return false;

  const army = player.armies.find((a) => a.id === armyId);
  if (!army) return false;
  if (army.isEmbarked) {
    core.toast("승선 중인 군대는 분할할 수 없습니다.", "warning");
    return false;
  }

  const amount = Math.floor(Number(splitAmount) || 0);
  if (amount <= 0 || amount >= army.manpower) {
    core.toast(`1 ~ ${army.manpower - 1}명 사이로 분할 인원을 지정하세요.`, "warning");
    return false;
  }

  const oldMax = Math.max(1, Number(army.maxHp) || calcArmyMaxHp(army.manpower, army.tier || 1));
  const hpRatio = Math.max(0, Math.min(1, (Number(army.hp) || oldMax) / oldMax));
  army.manpower -= amount;
  army.maxHp = calcArmyMaxHp(army.manpower, army.tier || 1);
  army.hp = Math.round(army.maxHp * hpRatio);
  const splitMaxHp = calcArmyMaxHp(amount, army.tier || 1);
  const newArmy = {
    id: uid("army"),
    name: `${army.name} 분견대`,
    x: army.x,
    y: army.y,
    manpower: amount,
    tier: Math.max(1, Math.floor(Number(army.tier) || 1)),
    hp: Math.round(splitMaxHp * hpRatio),
    maxHp: splitMaxHp,
    minWarManpower: army.minWarManpower || DEFAULT_MIN_WAR_MANPOWER,
    trainingDaysLeft: army.trainingDaysLeft || 0,
    isTrained: Boolean(army.isTrained),
    defenseLevel: Number(army.defenseLevel) || 0,
    defensePower: Number(army.defensePower) || 0,
    isSupplyUnit: Boolean(army.isSupplyUnit),
    isMedicUnit: Boolean(army.isMedicUnit),
    cards: [],
    isEmbarked: false,
    shipId: null,
    movedThisTurn: Boolean(army.movedThisTurn),
  };

  player.armies.push(newArmy);
  await persistAndSync(player);
  core.toast(`${army.name}에서 ${amount}명을 분할해 ${newArmy.name}을(를) 편성했습니다.`, "success");
  return true;
}

async function mergeArmies(baseArmyId, targetArmyId) {
  const core = getCore();
  const player = ensurePlayerArrays(core?.getPlayer());
  if (!player) return false;

  if (!baseArmyId || !targetArmyId || baseArmyId === targetArmyId) {
    core.toast("통합할 다른 군대를 선택하세요.", "warning");
    return false;
  }

  const base = player.armies.find((a) => a.id === baseArmyId);
  const other = player.armies.find((a) => a.id === targetArmyId);
  if (!base || !other) return false;

  if (base.isEmbarked || other.isEmbarked) {
    core.toast("승선 중인 군대는 통합할 수 없습니다.", "warning");
    return false;
  }
  if (base.x !== other.x || base.y !== other.y) {
    core.toast("같은 타일에 있는 군대만 통합할 수 있습니다.", "warning");
    return false;
  }

  base.manpower += other.manpower;
  base.tier = Math.max(Number(base.tier) || 1, Number(other.tier) || 1);
  base.maxHp = calcArmyMaxHp(base.manpower, base.tier);
  base.hp = Math.min(base.maxHp, Math.max(1, (Number(base.hp) || 0) + (Number(other.hp) || 0)));
  if (!base.isTrained || !other.isTrained) {
    base.isTrained = false;
    base.trainingDaysLeft = Math.max(
      Number(base.trainingDaysLeft || 0),
      Number(other.trainingDaysLeft || 0),
      1
    );
  }
  base.defenseLevel = Math.max(Number(base.defenseLevel) || 0, Number(other.defenseLevel) || 0);
  base.defensePower = Math.max(Number(base.defensePower) || 0, Number(other.defensePower) || 0);
  base.isSupplyUnit = Boolean(base.isSupplyUnit || other.isSupplyUnit);
  base.isMedicUnit = Boolean(base.isMedicUnit || other.isMedicUnit);
  base.movedThisTurn = Boolean(base.movedThisTurn || other.movedThisTurn);

  // 귀속 카드 통합
  const mergedCardSet = new Set(Array.isArray(base.cards) ? base.cards : []);
  for (const card of player.cards) {
    if (card.assignedArmyId === other.id || (other.cards || []).includes(card.uid)) {
      card.assignedArmyId = base.id;
      mergedCardSet.add(card.uid);
    }
  }
  base.cards = Array.from(mergedCardSet);

  player.armies = player.armies.filter((a) => a.id !== other.id);
  uiState.selectedArmyId = base.id;

  await persistAndSync(player);
  core.toast(`${other.name}이(가) ${base.name}에 통합되었습니다. (총 ${base.manpower}명)`, "success");
  return true;
}

async function disbandArmy(armyId) {
  const core = getCore();
  const player = ensurePlayerArrays(core?.getPlayer());
  if (!player) return false;

  const army = player.armies.find((a) => a.id === armyId);
  if (!army) return false;
  if (army.isEmbarked) {
    core.toast("승선 중인 군대는 상륙 후 해산할 수 있습니다.", "warning");
    return false;
  }

  const tileKey = makeKey(army.x, army.y);
  player.world.tileCitizens[tileKey] =
    Number(player.world.tileCitizens[tileKey] || 0) + Number(army.manpower || 0);

  // 귀속 카드 자동 해제
  for (const card of player.cards) {
    if (card.assignedArmyId === army.id) {
      card.assignedArmyId = null;
    }
  }

  player.armies = player.armies.filter((a) => a.id !== army.id);
  if (uiState.selectedArmyId === army.id) {
    uiState.selectedArmyId = null;
  }

  await persistAndSync(player);
  core.toast(`${army.name} 해산 완료. ${army.manpower}명이 시민으로 복귀했습니다.`, "info");
  return true;
}

// ============================================================================
// 7. D. 군대별 카드 귀속 배치
// ============================================================================

async function assignCardToArmyInternal(cardUid, armyId) {
  const core = getCore();
  const player = ensurePlayerArrays(core?.getPlayer());
  if (!player) return false;

  const card = player.cards.find((c) => c.uid === cardUid);
  const army = player.armies.find((a) => a.id === armyId);
  if (!card || !army) {
    core.toast("카드 또는 군대를 찾을 수 없습니다.", "error");
    return false;
  }

  // 기존 귀속 군대가 있으면 제거
  if (card.assignedArmyId && card.assignedArmyId !== armyId) {
    const prevArmy = player.armies.find((a) => a.id === card.assignedArmyId);
    if (prevArmy && Array.isArray(prevArmy.cards)) {
      prevArmy.cards = prevArmy.cards.filter((id) => id !== cardUid);
    }
  }

  card.assignedArmyId = armyId;
  if (!Array.isArray(army.cards)) army.cards = [];
  if (!army.cards.includes(cardUid)) {
    army.cards.push(cardUid);
  }

  await persistAndSync(player);
  core.toast(`[${card.name}] 카드가 ${army.name}에 귀속 배치되었습니다.`, "success");
  return true;
}

async function unassignCardInternal(cardUid) {
  const core = getCore();
  const player = ensurePlayerArrays(core?.getPlayer());
  if (!player) return false;

  const card = player.cards.find((c) => c.uid === cardUid);
  if (!card) return false;

  const prevArmyId = card.assignedArmyId;
  card.assignedArmyId = null;

  if (prevArmyId) {
    const prevArmy = player.armies.find((a) => a.id === prevArmyId);
    if (prevArmy && Array.isArray(prevArmy.cards)) {
      prevArmy.cards = prevArmy.cards.filter((id) => id !== cardUid);
    }
  }

  await persistAndSync(player);
  core.toast(`[${card.name}] 카드의 군대 귀속을 해제했습니다.`, "info");
  return true;
}

async function grantStarterTestCard() {
  const core = getCore();
  const player = ensurePlayerArrays(core?.getPlayer());
  if (!player) return false;

  if (player.cards.length > 0 || uiState.testCardGranted) {
    core.toast("이미 보유 카드가 있거나 테스트 카드를 지급받았습니다.", "warning");
    return false;
  }

  const starterCard = {
    uid: uid("card"),
    templateId: "imperial_infantry_t1",
    name: "제국 정규 보병대",
    grade: "N",
    imageUrl: "",
    isPixelArt: false,
    stats: { atk: 14, def: 12, hp: 100, speed: 10 },
    assignedArmyId: null,
    ruleBlocks: [],
  };

  player.cards.push(starterCard);
  uiState.testCardGranted = true;

  await persistAndSync(player);
  core.toast("테스트용 기본 병종 카드 [제국 정규 보병대] 1장이 지급되었습니다.", "success");
  return true;
}

async function dedupeOwnedCards() {
  const core = getCore();
  const player = ensurePlayerArrays(core?.getPlayer());
  if (!player) return false;
  const beforeLen = player.cards.length;
  const byKey = new Map();
  const uidRemap = new Map();
  for (const raw of player.cards) {
    if (!raw) continue;
    const latest = resolveLatestCard(raw);
    const key = `${String(latest.templateId || latest.id || "").trim()}::${String(latest.name || "").trim()}`;
    if (!byKey.has(key)) {
      byKey.set(key, { ...latest });
    } else {
      const prev = byKey.get(key);
      // 군대 배치 중인 카드를 우선 보존하고, 미배치 중복은 제거
      if (!prev.assignedArmyId && raw.assignedArmyId) {
        uidRemap.set(prev.uid, raw.uid);
        byKey.set(key, { ...latest });
      } else {
        uidRemap.set(raw.uid, prev.uid);
      }
    }
  }
  const deduped = Array.from(byKey.values());
  const validUids = new Set(deduped.map((c) => c.uid));
  for (const army of player.armies || []) {
    if (!Array.isArray(army.cards)) continue;
    const nextIds = new Set();
    for (const id of army.cards) {
      const mapped = uidRemap.get(id) || id;
      if (validUids.has(mapped)) nextIds.add(mapped);
    }
    army.cards = Array.from(nextIds);
  }
  player.cards = deduped;
  const removed = beforeLen - deduped.length;
  await persistAndSync(player);
  core.toast(
    removed > 0
      ? `중복 카드 ${removed}장 정리 및 최신 DB 능력치 반영 완료 (남은 ${deduped.length}장)`
      : `중복 카드가 없습니다. 최신 DB 능력치 ${deduped.length}장 동기화 완료`,
    "success"
  );
  return removed;
}

// ============================================================================
// 8. E. 군대 1턴 1칸 이동 & 전술 전투 연결
// ============================================================================

async function upgradeArmyTier(armyId) {
  const core = getCore();
  const player = ensurePlayerArrays(core?.getPlayer());
  if (!player) return false;
  const army = player.armies.find((a) => a.id === armyId);
  if (!army) return false;
  ensureArmyStats(army);

  const curTier = Math.max(1, Math.floor(Number(army.tier) || 1));
  const nextTier = curTier + 1;
  const costGold = 100 * nextTier;
  const costWood = 30 * nextTier;
  const costIron = 20 * nextTier;

  const gold = Number(player.resources?.gold || 0);
  const wood = Number(player.materials?.wood || 0);
  const iron = Number(player.materials?.iron || 0);

  if (gold < costGold || wood < costWood || iron < costIron) {
    core.toast(
      `티어 업그레이드 자원 부족 (필요: 황금 ${costGold}, 목재 ${costWood}, 철 ${costIron})`,
      "warning"
    );
    return false;
  }

  player.resources.gold = gold - costGold;
  player.materials.wood = wood - costWood;
  player.materials.iron = iron - costIron;

  const oldMaxHp = Math.max(1, Number(army.maxHp) || calcArmyMaxHp(army.manpower, curTier));
  army.tier = nextTier;
  const newMaxHp = calcArmyMaxHp(army.manpower, nextTier);
  const hpGain = Math.max(0, newMaxHp - oldMaxHp);
  army.maxHp = newMaxHp;
  army.hp = Math.min(newMaxHp, Math.max(1, Number(army.hp || oldMaxHp) + hpGain));

  await persistAndSync(player);
  core.toast(
    `${army.name} 티어 업그레이드 완료! T${nextTier} (메인 HP ${army.hp}/${army.maxHp})`,
    "success"
  );
  return true;
}

async function upgradeArmyDefense(armyId) {
  const core = getCore();
  const player = ensurePlayerArrays(core?.getPlayer());
  if (!player) return false;
  const army = player.armies.find((a) => a.id === armyId);
  if (!army) return false;

  const curLv = Math.max(0, Math.floor(Number(army.defenseLevel) || 0));
  const nextLv = curLv + 1;
  const costGold = 50 * nextLv;
  const costIron = 10 * nextLv;
  const gold = Number(player.resources?.gold || 0);
  const iron = Number(player.materials?.iron || 0);

  if (gold < costGold || iron < costIron) {
    core.toast(
      `방어력 강화 자원 부족 (필요: 황금 ${costGold}, 철 ${costIron} / 보유: 황금 ${Math.floor(gold)}, 철 ${Math.floor(iron)})`,
      "warning"
    );
    return false;
  }

  player.resources.gold = gold - costGold;
  player.materials.iron = iron - costIron;
  army.defenseLevel = nextLv;
  army.defensePower = (Number(army.defensePower) || 0) + 5;

  await persistAndSync(player);
  core.toast(
    `${army.name} 방어력 강화 Lv.${nextLv} (메인 석궁 피해 경감 ${army.defensePower})`,
    "success"
  );
  return true;
}

async function toggleArmyRole(armyId, roleField) {
  const core = getCore();
  const player = ensurePlayerArrays(core?.getPlayer());
  if (!player) return false;
  const army = player.armies.find((a) => a.id === armyId);
  if (!army) return false;
  if (roleField !== "isSupplyUnit" && roleField !== "isMedicUnit") return false;

  army[roleField] = !army[roleField];
  await persistAndSync(player);
  const label = roleField === "isSupplyUnit" ? "메인 보급병" : "메인 구급병";
  core.toast(`${army.name}: ${label} ${army[roleField] ? "지정 완료" : "해제됨"}`, "info");
  return true;
}

async function moveArmyStep(armyId, nx, ny) {
  const core = getCore();
  const worldAPI = getWorldAPI();
  const popAPI = getPopAPI();
  const player = ensurePlayerArrays(core?.getPlayer());
  if (!player) return false;

  const army = player.armies.find((a) => a.id === armyId);
  if (!army) return false;

  if (army.isEmbarked) {
    core.toast("선박에 탑승 중인 군대는 상륙 후 육상 이동할 수 있습니다.", "warning");
    return false;
  }
  const supplied = Boolean(popAPI?.isPositionSupplied?.(army.x, army.y, player));
  if (army.movedThisTurn && !supplied) {
    core.toast("이 군대는 이번 턴에 이미 이동했습니다. (메인 보급 범위 외)", "warning");
    return false;
  }
  if (Math.abs(army.x - nx) + Math.abs(army.y - ny) !== 1) {
    core.toast("군대는 1턴에 상하좌우 1칸만 이동할 수 있습니다.", "warning");
    return false;
  }

  const targetTile = worldAPI?.getTile ? worldAPI.getTile(nx, ny) : null;
  if (!targetTile || !canPassLand(nx, ny, targetTile)) {
    core.toast("육상 군대가 이동할 수 없는 지형입니다.", "warning");
    return false;
  }

  const targetKey = makeKey(nx, ny);

  // 적 메인 성벽 충돌 처리
  if (popAPI?.hitWallAtTile) {
    const wallRes = await popAPI.hitWallAtTile(nx, ny, 1, player);
    if (wallRes?.blocked) {
      if (!supplied) army.movedThisTurn = true;
      await persistAndSync(player);
      return false;
    }
  }

  const enemy = worldAPI?.getEnemyAt ? worldAPI.getEnemyAt(nx, ny) : null;

  if (enemy) {
    const minReq = army.minWarManpower || DEFAULT_MIN_WAR_MANPOWER;
    if (!army.isTrained) {
      core.toast(
        `교전 불가: ${army.name}의 훈련이 완료되지 않았습니다. (남은 훈련 ${army.trainingDaysLeft}일)`,
        "error"
      );
      return false;
    }
    if (army.manpower < minReq) {
      core.toast(
        `교전 불가: 전쟁 최소 병력(${minReq}명)이 부족합니다. (현재 ${army.manpower}명)`,
        "error"
      );
      return false;
    }

    const assignedCards = getAssignedCardsInternal(player, army.id);
    const combatType = getCombatTypeByTerrain(targetTile.terrain);

    core.emit("combat:request", {
      tileKey: targetKey,
      terrain: targetTile.terrain,
      combatType,
      attackerArmyId: army.id,
      attackerCards: assignedCards,
      defender: enemy,
    });
    core.toast(
      `전투 요청 (${combatType}): ${army.name} (귀속 카드 ${assignedCards.length}장)`,
      "info"
    );
    return true;
  }

  if (worldAPI && typeof worldAPI.moveArmy === "function") {
    worldAPI.moveArmy(army.id, nx, ny);
  }
  army.x = nx;
  army.y = ny;
  army.movedThisTurn = supplied ? false : true;

  // 적 메인 석궁 사거리 피해 정산
  let ballistaText = "";
  if (popAPI?.applyBallistaStrikesToArmy) {
    const strike = popAPI.applyBallistaStrikesToArmy(army, nx, ny, null, player);
    if (strike?.hits?.length > 0) {
      ballistaText = ` · 메인 석궁 피해 -${strike.totalDamage} (방어력 ${strike.defensePower} 경감)`;
      core.toast(`적 메인 석궁 피격! ${army.name} -${strike.totalDamage}명`, "warning");
    }
  }

  const wasOwned = Boolean(player.world.ownedTiles[targetKey]);
  player.world.ownedTiles[targetKey] = true;

  await persistAndSync(player);
  if (worldAPI && typeof worldAPI.selectTile === "function") {
    worldAPI.selectTile(nx, ny);
  }
  core.toast(
    `${army.name} 이동 완료 (${targetKey})${supplied ? " [메인 보급]" : ""}${wasOwned ? "" : " — 영토 무료 점거"}${ballistaText}`,
    "info"
  );
  return true;
}

// ============================================================================
// 9. 턴 진행 처리 (이동 초기화 + 훈련 진행/훈련소·시너지 가속)
// ============================================================================

async function handleTurnAdvance() {
  const core = getCore();
  const popAPI = getPopAPI();
  const player = ensurePlayerArrays(core?.getPlayer());
  if (!player) return;

  for (const ship of player.ships) {
    ship.movedThisTurn = false;
  }

  const finishedTrainingNames = [];

  for (const army of player.armies) {
    army.movedThisTurn = false;

    if (!army.isTrained) {
      const key = makeKey(army.x, army.y);
      let step = 1;

      const hasBarracks =
        popAPI && typeof popAPI.hasOperationalCategory === "function"
          ? popAPI.hasOperationalCategory(key, "barracks", player)
          : popAPI && typeof popAPI.hasOperationalBuilding === "function"
            ? popAPI.hasOperationalBuilding(key, "barracks")
            : false;
      if (hasBarracks) {
        step = 2;
      }

      const synergies =
        popAPI && typeof popAPI.getActiveSynergies === "function"
          ? popAPI.getActiveSynergies(key) || []
          : [];
      const hasFortressSynergy = synergies.some((s) => s.id === "military_fortress");
      if (hasFortressSynergy) {
        step += 1;
      }

      army.trainingDaysLeft = Math.max(0, Number(army.trainingDaysLeft || 0) - step);
      if (army.trainingDaysLeft <= 0) {
        army.trainingDaysLeft = 0;
        army.isTrained = true;
        finishedTrainingNames.push(army.name);
      }
    }
  }

  await persistAndSync(player);

  if (finishedTrainingNames.length > 0) {
    core.toast(
      `훈련 완료: ${finishedTrainingNames.join(", ")} — 이제 출격 및 교전이 가능합니다.`,
      "success"
    );
  }
}

// ============================================================================
// 10. UI 렌더링 (#world-slot-naval-army)
// ============================================================================

function renderCardItem(card, mode) {
  const view = resolveLatestCard(card) || card;
  const isAssigned = Boolean(card.assignedArmyId);
  const artClass = view.isPixelArt ? "pixel-art" : "";
  const stats = view.stats || { atk: 0, def: 0, hp: 0, speed: 0 };
  const popAPI = getPopAPI();
  const hospTurns = popAPI?.getCardRecoveryTurns
    ? popAPI.getCardRecoveryTurns(card.uid || card.id)
    : Number(card.recoveryTurnsLeft || 0);
  const isHosp = Boolean(card.isHospitalized || hospTurns > 0);
  const cardName = String(view.name || card.name || "카드");
  const cardGrade = String(view.grade || view.rarity || "N");
  const artHtml = view.imageUrl
    ? `<img src="${escapeHtml(view.imageUrl)}" alt="${escapeHtml(cardName)}" class="${artClass}" />`
    : `<div class="unit-card-fallback">[${escapeHtml(cardGrade)}] ${escapeHtml(cardName.slice(0, 6))}</div>`;

  const actionBtn =
    mode === "assigned"
      ? `<button type="button" class="btn-unassign-card" data-card-uid="${escapeHtml(card.uid)}">해제</button>`
      : `<button type="button" class="btn-assign-card" data-card-uid="${escapeHtml(card.uid)}" ${isHosp ? "disabled" : ""}>${isHosp ? "회복중" : "이 군대에 배치"}</button>`;

  return `
    <div class="unit-card ${isAssigned ? "is-assigned" : ""}">
      <div class="unit-card-art ratio-4x3">${artHtml}</div>
      <div class="unit-card-body">
        <div class="unit-card-title"><strong>${escapeHtml(cardName)}</strong> (${escapeHtml(cardGrade)})${isHosp ? ` <span style="color:#fbbf24;">[메인 병원 ${hospTurns}턴]</span>` : ""}</div>
        <div class="unit-card-stats">공 ${stats.atk ?? 0} / 방 ${stats.def ?? 0} / 체 ${stats.hp ?? 0} / 속 ${stats.speed ?? 0}</div>
        <div class="unit-card-actions">${actionBtn}</div>
      </div>
    </div>
  `;
}

function renderPanel({ tile, tileKey, isVisible, player, slots }) {
  const container =
    slots?.navalArmy || document.getElementById("world-slot-naval-army");
  if (!container) return;

  const p = ensurePlayerArrays(player || getCore()?.getPlayer());
  if (!p || !tile) {
    container.innerHTML = "";
    return;
  }

  if (!isVisible) {
    container.innerHTML = `<div class="naval-army-panel"><p>시야 밖 타일입니다. 정찰 후 군사 작전을 수행할 수 있습니다.</p></div>`;
    return;
  }

  const popAPI = getPopAPI();
  const { x, y } = parseKey(tileKey);
  const citizensHere = Number(p.world.tileCitizens[tileKey] || 0);
  const shipsHere = p.ships.filter((s) => s.x === x && s.y === y);
  const armiesHere = p.armies.filter((a) => !a.isEmbarked && a.x === x && a.y === y);

  // 선택 상태 보정
  if (shipsHere.length > 0 && !shipsHere.some((s) => s.id === uiState.selectedShipId)) {
    uiState.selectedShipId = shipsHere[0].id;
  } else if (shipsHere.length === 0) {
    uiState.selectedShipId = null;
  }
  if (armiesHere.length > 0 && !armiesHere.some((a) => a.id === uiState.selectedArmyId)) {
    uiState.selectedArmyId = armiesHere[0].id;
  } else if (armiesHere.length === 0) {
    uiState.selectedArmyId = null;
  }

  const selectedShip = shipsHere.find((s) => s.id === uiState.selectedShipId) || null;
  const selectedArmy = armiesHere.find((a) => a.id === uiState.selectedArmyId) || null;

  const hasShipyard =
    popAPI && typeof popAPI.hasOperationalCategory === "function"
      ? popAPI.hasOperationalCategory(tileKey, "harbor", p)
      : popAPI && typeof popAPI.hasOperationalBuilding === "function"
        ? popAPI.hasOperationalBuilding(tileKey, "shipyard")
        : false;

  const hasBarracks =
    popAPI && typeof popAPI.hasOperationalCategory === "function"
      ? popAPI.hasOperationalCategory(tileKey, "barracks", p)
      : popAPI && typeof popAPI.hasOperationalBuilding === "function"
        ? popAPI.hasOperationalBuilding(tileKey, "barracks")
        : false;

  const synergies =
    popAPI && typeof popAPI.getActiveSynergies === "function"
      ? popAPI.getActiveSynergies(tileKey) || []
      : [];
  const hasFortressSynergy = synergies.some((s) => s.id === "military_fortress");

  const sections = [];

  // --------------------------------------------------------------------------
  // 섹션 1: 선박 건조 (항구 지형)
  // --------------------------------------------------------------------------
  if (tile.terrain === "port") {
    const catalogButtons = Object.values(shipCatalog)
      .map((def) => {
        const disabled = hasShipyard ? "" : "disabled";
        return `
          <div class="ship-build-row">
            <div>
              <strong>${escapeHtml(def.name)}</strong>
              <span>(HP ${def.maxHp} / 수송 ${def.capacity})</span>
              <div>목재 ${def.cost.wood} · 철 ${def.cost.iron} · 황금 ${def.cost.gold}</div>
            </div>
            <button type="button" class="btn-build-ship" data-ship-type="${escapeHtml(def.type)}" ${disabled}>건조</button>
          </div>
        `;
      })
      .join("");

    sections.push(`
      <section class="na-section">
        <h4>선박 건조 (메인 항구)</h4>
        ${
          hasShipyard
            ? `<p>가동 중인 메인 항구 확인됨 — 즉시 건조 가능</p>`
            : `<p><strong>가동 중인 메인 항구 필요</strong> (DEV 설계소에서 메인 항구 생성·건설 후 인원 배치)</p>`
        }
        ${catalogButtons}
      </section>
    `);
  }

  // --------------------------------------------------------------------------
  // 섹션 2: 이 타일의 선박 제어 (항해 / 탑승 / 상륙)
  // --------------------------------------------------------------------------
  if (shipsHere.length > 0) {
    const shipTabs = shipsHere
      .map((s) => {
        const active = s.id === selectedShip?.id ? "is-selected" : "";
        return `<button type="button" class="tile-ship-badge btn-select-ship ${active}" data-ship-id="${escapeHtml(s.id)}">${escapeHtml(s.name)} (${s.hp}/${s.maxHp})</button>`;
      })
      .join(" ");

    let shipDetailHtml = "";
    if (selectedShip) {
      const embarkedArmy = selectedShip.cargoArmyId
        ? p.armies.find((a) => a.id === selectedShip.cargoArmyId)
        : null;

      const shipSupplied = Boolean(popAPI?.isPositionSupplied?.(selectedShip.x, selectedShip.y, p));
      const adjSeaButtons = getAdjacentTiles(selectedShip.x, selectedShip.y)
        .filter((a) => canPassSea(a.x, a.y, a.tile))
        .map((a) => {
          const enemy = getWorldAPI()?.getEnemyAt?.(a.x, a.y);
          const tag = enemy ? " [해상전]" : "";
          return `<button type="button" class="btn-move-ship" data-ship-id="${escapeHtml(selectedShip.id)}" data-nx="${a.x}" data-ny="${a.y}" ${selectedShip.movedThisTurn && !shipSupplied ? "disabled" : ""}>${a.label}${tag}</button>`;
        })
        .join(" ");

      const embarkCitizenSources = getEmbarkableCitizenTiles(p, selectedShip);
      const embarkableArmies = getEmbarkableArmies(p, selectedShip);
      const landingTargets = getLandingTargets(selectedShip);
      const freeCap = Math.max(0, selectedShip.capacity - (selectedShip.cargoCitizens || 0));

      const embarkCitizensHtml =
        embarkCitizenSources.length > 0 && freeCap > 0
          ? `
            <div class="na-subblock">
              <label>시민 탑승 (잔여 수용 ${freeCap}명):</label>
              <input type="number" class="input-embark-citizens" min="1" max="${freeCap}" value="${Math.min(uiState.embarkCitizensCount, freeCap)}" />
              ${embarkCitizenSources
                .map(
                  (src) =>
                    `<button type="button" class="btn-embark-citizens" data-ship-id="${escapeHtml(selectedShip.id)}" data-src-key="${escapeHtml(src.key)}">(${src.key} 시민 ${src.citizens}명 중 탑승)</button>`
                )
                .join(" ")}
            </div>
          `
          : "";

      const embarkArmyHtml =
        !selectedShip.cargoArmyId && embarkableArmies.length > 0
          ? `
            <div class="na-subblock">
              <span>인접 군대 승선:</span>
              ${embarkableArmies
                .map(
                  (a) =>
                    `<button type="button" class="btn-embark-army" data-ship-id="${escapeHtml(selectedShip.id)}" data-army-id="${escapeHtml(a.id)}">${escapeHtml(a.name)} (${a.manpower}명) 승선</button>`
                )
                .join(" ")}
            </div>
          `
          : "";

      const landingHtml =
        ((selectedShip.cargoCitizens || 0) > 0 || selectedShip.cargoArmyId) &&
        landingTargets.length > 0
          ? `
            <div class="na-subblock">
              <strong>상륙 (무료 영토 점거):</strong>
              ${landingTargets
                .map(
                  (t) =>
                    `<button type="button" class="btn-land-ship" data-ship-id="${escapeHtml(selectedShip.id)}" data-tx="${t.x}" data-ty="${t.y}">[상륙] ${escapeHtml(t.label)}</button>`
                )
                .join(" ")}
            </div>
          `
          : "";

      shipDetailHtml = `
        <div class="na-detail-box">
          <div><strong>${escapeHtml(selectedShip.name)}</strong> · HP ${selectedShip.hp}/${selectedShip.maxHp} · 이동: ${shipSupplied ? "메인 보급(무제한)" : selectedShip.movedThisTurn ? "완료" : "가능"}</div>
          <div>탑승 현황: 시민 ${selectedShip.cargoCitizens || 0}/${selectedShip.capacity}명 / 군대: ${embarkedArmy ? `${escapeHtml(embarkedArmy.name)} (${embarkedArmy.manpower}명)` : "없음"}</div>
          <div class="na-move-row">항해 (${shipSupplied ? "보급 무제한" : "1턴 1칸"}): ${adjSeaButtons || "이동 가능한 해역 없음"}</div>
          ${embarkCitizensHtml}
          ${embarkArmyHtml}
          ${landingHtml}
        </div>
      `;
    }

    sections.push(`
      <section class="na-section">
        <h4>주둔 선박 (${shipsHere.length}척)</h4>
        <div class="na-badge-row">${shipTabs}</div>
        ${shipDetailHtml}
      </section>
    `);
  }

  // --------------------------------------------------------------------------
  // 섹션 3: 군대 창설 (타일 시민 분할)
  // --------------------------------------------------------------------------
  if (citizensHere > 0 && LAND_TERRAINS.has(tile.terrain)) {
    const defaultVal = Math.min(citizensHere, Math.max(1, uiState.formManpower));
    sections.push(`
      <section class="na-section">
        <h4>군대 편성 (대기 시민 ${citizensHere}명)</h4>
        <div class="pop-split-control">
          <input type="range" class="input-form-range" min="1" max="${citizensHere}" value="${defaultVal}" />
          <input type="number" class="input-form-number" min="1" max="${citizensHere}" value="${defaultVal}" />
          <div class="pop-ratio-btns">
            <button type="button" class="btn-form-ratio" data-ratio="0.25">25%</button>
            <button type="button" class="btn-form-ratio" data-ratio="0.5">50%</button>
            <button type="button" class="btn-form-ratio" data-ratio="1">전원</button>
          </div>
          <button type="button" class="btn-form-army">군대 창설</button>
        </div>
        <small>전쟁 출격 기준: 최소 ${DEFAULT_MIN_WAR_MANPOWER}명 이상 & 훈련 완료</small>
      </section>
    `);
  }

  // --------------------------------------------------------------------------
  // 섹션 4: 이 타일의 군대 제어 (훈련 바·이동·분할·통합·해산·카드 귀속)
  // --------------------------------------------------------------------------
  if (armiesHere.length > 0) {
    const armyTabs = armiesHere
      .map((a) => {
        ensureArmyStats(a);
        const active = a.id === selectedArmy?.id ? "is-selected" : "";
        return `<button type="button" class="tile-army-badge btn-select-army ${active}" data-army-id="${escapeHtml(a.id)}">${escapeHtml(a.name)} [T${a.tier} · HP ${a.hp}/${a.maxHp} · ${a.manpower}명]</button>`;
      })
      .join(" ");

    let armyDetailHtml = "";
    if (selectedArmy) {
      const minReq = selectedArmy.minWarManpower || DEFAULT_MIN_WAR_MANPOWER;
      const isManpowerOk = selectedArmy.manpower >= minReq;
      const isReadyForWar = Boolean(selectedArmy.isTrained) && isManpowerOk;
      const barClass = isReadyForWar ? "is-ready" : "is-short";
      const progressPct = selectedArmy.isTrained
        ? 100
        : Math.round(
            ((DEFAULT_TRAINING_DAYS - Math.min(DEFAULT_TRAINING_DAYS, selectedArmy.trainingDaysLeft || 0)) /
              DEFAULT_TRAINING_DAYS) *
              100
          );

      const trainBonusText = [
        hasBarracks ? "훈련소(-2일/턴)" : "기본(-1일/턴)",
        hasFortressSynergy ? "군사요새 시너지(+1일 가속)" : "",
      ]
        .filter(Boolean)
        .join(" · ");

      const armySupplied = Boolean(popAPI?.isPositionSupplied?.(selectedArmy.x, selectedArmy.y, p));
      const adjLandButtons = getAdjacentTiles(selectedArmy.x, selectedArmy.y)
        .filter((a) => canPassLand(a.x, a.y, a.tile))
        .map((a) => {
          const enemy = getWorldAPI()?.getEnemyAt?.(a.x, a.y);
          const tag = enemy ? " [교전]" : "";
          return `<button type="button" class="btn-move-army" data-army-id="${escapeHtml(selectedArmy.id)}" data-nx="${a.x}" data-ny="${a.y}" ${selectedArmy.movedThisTurn && !armySupplied ? "disabled" : ""}>${a.label}${tag}</button>`;
        })
        .join(" ");

      ensureArmyStats(selectedArmy);
      const nextTier = selectedArmy.tier + 1;
      const nextTierGold = 100 * nextTier;
      const nextTierWood = 30 * nextTier;
      const nextTierIron = 20 * nextTier;

      const defLv = Math.max(0, Math.floor(Number(selectedArmy.defenseLevel) || 0));
      const defPow = Math.max(0, Math.floor(Number(selectedArmy.defensePower) || 0));
      const nextDefGold = 50 * (defLv + 1);
      const nextDefIron = 10 * (defLv + 1);

      const otherArmiesHere = armiesHere.filter((a) => a.id !== selectedArmy.id);
      const mergeHtml =
        otherArmiesHere.length > 0
          ? `
            <div class="na-subblock">
              <select class="select-merge-target">
                ${otherArmiesHere
                  .map(
                    (o) =>
                      `<option value="${escapeHtml(o.id)}">${escapeHtml(o.name)} (${o.manpower}명)</option>`
                  )
                  .join("")}
              </select>
              <button type="button" class="btn-merge-army" data-army-id="${escapeHtml(selectedArmy.id)}">군대 합치기</button>
            </div>
          `
          : "";

      const splitMax = Math.max(1, selectedArmy.manpower - 1);
      const splitVal = Math.min(splitMax, Math.max(1, uiState.splitManpower));
      const splitHtml =
        selectedArmy.manpower > 1
          ? `
            <div class="na-subblock">
              <input type="number" class="input-split-manpower" min="1" max="${splitMax}" value="${splitVal}" />
              <button type="button" class="btn-split-army" data-army-id="${escapeHtml(selectedArmy.id)}">군대 나누기</button>
            </div>
          `
          : "";

      // 귀속 카드 관리
      const assignedCards = getAssignedCardsInternal(p, selectedArmy.id);
      const standbyCards = p.cards.filter((c) => !c.assignedArmyId);
      const dupCardCount = getDuplicateTemplateCount(p.cards);

      let cardsSectionHtml = "";
      if (p.cards.length === 0) {
        cardsSectionHtml = `
          <p>보유 카드 없음 — DEV 제작소 또는 전투 보상으로 카드를 추가하세요.</p>
          ${
            !uiState.testCardGranted
              ? `<button type="button" class="btn-grant-test-card">테스트용 기본 병종 카드 1장 지급 (1회)</button>`
              : ""
          }
        `;
      } else {
        cardsSectionHtml = `
          ${
            dupCardCount > 0
              ? `<div style="margin-bottom:8px;"><button type="button" class="btn-dedupe-cards" style="border-color:#d97706;color:#fde68a;background:#291d06;">🧹 중복 카드 정리 (${dupCardCount}장 중복 · 최신 DB 반영)</button></div>`
              : ""
          }
          <div><strong>배치된 전투 카드 (${assignedCards.length}장)</strong></div>
          <div class="na-card-grid">
            ${
              assignedCards.length > 0
                ? assignedCards.map((c) => renderCardItem(c, "assigned")).join("")
                : `<p>이 군대에 귀속된 전투 카드가 없습니다.</p>`
            }
          </div>
          <div><strong>대기 중인 전투 카드 (${standbyCards.length}장)</strong></div>
          <div class="na-card-grid">
            ${
              standbyCards.length > 0
                ? standbyCards.map((c) => renderCardItem(c, "standby")).join("")
                : `<p>배치 가능한 대기 카드가 없습니다.</p>`
            }
          </div>
        `;
      }

      armyDetailHtml = `
        <div class="na-detail-box">
          <div><strong>${escapeHtml(selectedArmy.name)}</strong> · T${selectedArmy.tier} · HP ${selectedArmy.hp}/${selectedArmy.maxHp} · 병력 ${selectedArmy.manpower}명 · 방어력 Lv.${defLv} (경감 ${defPow}) · 이동: ${armySupplied ? "메인 보급(무제한)" : selectedArmy.movedThisTurn ? "완료" : "가능"}</div>
          <div class="army-training-bar ${barClass}">
            <span>${
              selectedArmy.isTrained
                ? isManpowerOk
                  ? "전투 출격 준비 완료"
                  : `병력 부족 (${selectedArmy.manpower}/${minReq}명)`
                : `훈련 중 (남은 ${selectedArmy.trainingDaysLeft}일 · ${progressPct}%)`
            }</span>
            <small> | ${trainBonusText}</small>
          </div>
          <div class="na-subblock" style="display:flex; gap:6px; flex-wrap:wrap;">
            <button type="button" class="btn-upgrade-army-tier" data-army-id="${escapeHtml(selectedArmy.id)}">⬆️ 티어 업그레이드 T${nextTier} (황금 ${nextTierGold} · 목재 ${nextTierWood} · 철 ${nextTierIron})</button>
            <button type="button" class="btn-upgrade-army-def" data-army-id="${escapeHtml(selectedArmy.id)}">🛡️ 방어력 강화 (황금 ${nextDefGold} · 철 ${nextDefIron})</button>
            <button type="button" class="btn-toggle-army-supply" data-army-id="${escapeHtml(selectedArmy.id)}">${selectedArmy.isSupplyUnit ? "✅ 메인 보급병 지정됨" : "📦 메인 보급병 지정"}</button>
            <button type="button" class="btn-toggle-army-medic" data-army-id="${escapeHtml(selectedArmy.id)}">${selectedArmy.isMedicUnit ? "✅ 메인 구급병 지정됨" : "🚑 메인 구급병 지정"}</button>
          </div>
          <div class="na-move-row">행군 (${armySupplied ? "메인 보급 무제한" : "1턴 1칸"}): ${adjLandButtons || "이동 가능한 육지 없음"}</div>
          ${splitHtml}
          ${mergeHtml}
          <div class="na-subblock">
            <button type="button" class="btn-disband-army" data-army-id="${escapeHtml(selectedArmy.id)}">군대 해산 (시민 복귀)</button>
          </div>
          <hr />
          <div class="na-cards-section">
            <h5>군대별 유닛(전투 카드) 배치 관리</h5>
            ${cardsSectionHtml}
          </div>
        </div>
      `;
    }

    sections.push(`
      <section class="na-section">
        <h4>주둔 군대 (${armiesHere.length}부대)</h4>
        <div class="na-badge-row">${armyTabs}</div>
        ${armyDetailHtml}
      </section>
    `);
  }

  if (sections.length === 0) {
    container.innerHTML = `<div class="naval-army-panel"><p>이 타일에 배치된 선박·군대 또는 편성 가능한 시민이 없습니다.</p></div>`;
    return;
  }

  container.innerHTML = `<div class="naval-army-panel">${sections.join("")}</div>`;
  bindPanelEvents(container, tileKey, citizensHere, selectedArmy?.id || null);
}

function bindPanelEvents(container, tileKey, citizensHere, selectedArmyId) {
  // 선박 건조
  container.querySelectorAll(".btn-build-ship").forEach((btn) => {
    btn.addEventListener("click", () => {
      buildShip(tileKey, btn.dataset.shipType);
    });
  });

  // 선박 선택
  container.querySelectorAll(".btn-select-ship").forEach((btn) => {
    btn.addEventListener("click", () => {
      uiState.selectedShipId = btn.dataset.shipId;
      getWorldAPI()?.refresh?.();
    });
  });

  // 선박 이동
  container.querySelectorAll(".btn-move-ship").forEach((btn) => {
    btn.addEventListener("click", () => {
      moveShipStep(btn.dataset.shipId, Number(btn.dataset.nx), Number(btn.dataset.ny));
    });
  });

  // 시민 탑승
  const embarkInput = container.querySelector(".input-embark-citizens");
  if (embarkInput) {
    embarkInput.addEventListener("input", () => {
      uiState.embarkCitizensCount = Number(embarkInput.value) || 1;
    });
  }
  container.querySelectorAll(".btn-embark-citizens").forEach((btn) => {
    btn.addEventListener("click", () => {
      const count = embarkInput ? Number(embarkInput.value) : uiState.embarkCitizensCount;
      embarkCitizens(btn.dataset.shipId, btn.dataset.srcKey, count);
    });
  });

  // 군대 승선
  container.querySelectorAll(".btn-embark-army").forEach((btn) => {
    btn.addEventListener("click", () => {
      embarkArmy(btn.dataset.shipId, btn.dataset.armyId);
    });
  });

  // 상륙
  container.querySelectorAll(".btn-land-ship").forEach((btn) => {
    btn.addEventListener("click", () => {
      landFromShip(btn.dataset.shipId, Number(btn.dataset.tx), Number(btn.dataset.ty));
    });
  });

  // 군대 창설 인원 분할 컨트롤
  const formRange = container.querySelector(".input-form-range");
  const formNum = container.querySelector(".input-form-number");
  const syncFormValue = (val) => {
    const clamped = Math.max(1, Math.min(citizensHere, Math.floor(Number(val) || 1)));
    uiState.formManpower = clamped;
    if (formRange) formRange.value = String(clamped);
    if (formNum) formNum.value = String(clamped);
  };
  if (formRange) formRange.addEventListener("input", () => syncFormValue(formRange.value));
  if (formNum) formNum.addEventListener("input", () => syncFormValue(formNum.value));
  container.querySelectorAll(".btn-form-ratio").forEach((btn) => {
    btn.addEventListener("click", () => {
      const ratio = Number(btn.dataset.ratio) || 1;
      syncFormValue(Math.max(1, Math.floor(citizensHere * ratio)));
    });
  });
  const formBtn = container.querySelector(".btn-form-army");
  if (formBtn) {
    formBtn.addEventListener("click", () => {
      formArmy(tileKey, formNum ? Number(formNum.value) : uiState.formManpower);
    });
  }

  // 군대 선택
  container.querySelectorAll(".btn-select-army").forEach((btn) => {
    btn.addEventListener("click", () => {
      uiState.selectedArmyId = btn.dataset.armyId;
      getWorldAPI()?.refresh?.();
    });
  });

  // 군대 이동
  container.querySelectorAll(".btn-move-army").forEach((btn) => {
    btn.addEventListener("click", () => {
      moveArmyStep(btn.dataset.armyId, Number(btn.dataset.nx), Number(btn.dataset.ny));
    });
  });

  // 군대 나누기
  const splitInput = container.querySelector(".input-split-manpower");
  if (splitInput) {
    splitInput.addEventListener("input", () => {
      uiState.splitManpower = Number(splitInput.value) || 1;
    });
  }
  const splitBtn = container.querySelector(".btn-split-army");
  if (splitBtn) {
    splitBtn.addEventListener("click", () => {
      splitArmy(splitBtn.dataset.armyId, splitInput ? Number(splitInput.value) : uiState.splitManpower);
    });
  }

  // 군대 합치기
  const mergeBtn = container.querySelector(".btn-merge-army");
  const mergeSelect = container.querySelector(".select-merge-target");
  if (mergeBtn && mergeSelect) {
    mergeBtn.addEventListener("click", () => {
      mergeArmies(mergeBtn.dataset.armyId, mergeSelect.value);
    });
  }

  // 군대 해산
  const disbandBtn = container.querySelector(".btn-disband-army");
  if (disbandBtn) {
    disbandBtn.addEventListener("click", () => {
      disbandArmy(disbandBtn.dataset.armyId);
    });
  }

  // 군대 티어 업그레이드 / 방어력 강화 / 메인 보급병·구급병 지정
  const upgradeTierBtn = container.querySelector(".btn-upgrade-army-tier");
  if (upgradeTierBtn) {
    upgradeTierBtn.addEventListener("click", () => {
      upgradeArmyTier(upgradeTierBtn.dataset.armyId);
    });
  }
  const upgradeDefBtn = container.querySelector(".btn-upgrade-army-def");
  if (upgradeDefBtn) {
    upgradeDefBtn.addEventListener("click", () => {
      upgradeArmyDefense(upgradeDefBtn.dataset.armyId);
    });
  }
  const toggleSupplyBtn = container.querySelector(".btn-toggle-army-supply");
  if (toggleSupplyBtn) {
    toggleSupplyBtn.addEventListener("click", () => {
      toggleArmyRole(toggleSupplyBtn.dataset.armyId, "isSupplyUnit");
    });
  }
  const toggleMedicBtn = container.querySelector(".btn-toggle-army-medic");
  if (toggleMedicBtn) {
    toggleMedicBtn.addEventListener("click", () => {
      toggleArmyRole(toggleMedicBtn.dataset.armyId, "isMedicUnit");
    });
  }

  // 카드 귀속 배치 / 해제 / 테스트 카드 지급
  container.querySelectorAll(".btn-assign-card").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (selectedArmyId) {
        assignCardToArmyInternal(btn.dataset.cardUid, selectedArmyId);
      }
    });
  });
  container.querySelectorAll(".btn-unassign-card").forEach((btn) => {
    btn.addEventListener("click", () => {
      unassignCardInternal(btn.dataset.cardUid);
    });
  });
  const grantBtn = container.querySelector(".btn-grant-test-card");
  if (grantBtn) {
    grantBtn.addEventListener("click", () => {
      grantStarterTestCard();
    });
  }
  const dedupeBtn = container.querySelector(".btn-dedupe-cards");
  if (dedupeBtn) {
    dedupeBtn.addEventListener("click", () => {
      dedupeOwnedCards();
    });
  }
}

// ============================================================================
// 11. 공용 API (window.NavalArmyAPI & export)
// ============================================================================

const NavalArmyAPI = {
  getArmyById(armyId) {
    const player = getCore()?.getPlayer();
    if (!player || !Array.isArray(player.armies)) return null;
    return player.armies.find((a) => a.id === armyId) || null;
  },

  getShipById(shipId) {
    const player = getCore()?.getPlayer();
    if (!player || !Array.isArray(player.ships)) return null;
    return player.ships.find((s) => s.id === shipId) || null;
  },

  getAssignedCards(armyId) {
    const player = getCore()?.getPlayer();
    return getAssignedCardsInternal(player, armyId);
  },

  async assignCardToArmy(cardUid, armyId) {
    return assignCardToArmyInternal(cardUid, armyId);
  },

  async unassignCard(cardUid) {
    return unassignCardInternal(cardUid);
  },

  async applyCombatOutcome({
    armyId = null,
    shipId = null,
    manpowerLost = 0,
    shipHpLost = 0,
    destroyed = false,
    victory = false,
  } = {}) {
    const core = getCore();
    const player = ensurePlayerArrays(core?.getPlayer());
    if (!player) return false;

    const logs = [];

    if (armyId) {
      const army = player.armies.find((a) => a.id === armyId);
      if (army) {
        const lost = Math.max(0, Math.floor(Number(manpowerLost) || 0));
        army.manpower = Math.max(0, army.manpower - lost);
        army.movedThisTurn = true;

        if (destroyed || army.manpower <= 0) {
          for (const card of player.cards) {
            if (card.assignedArmyId === army.id) {
              card.assignedArmyId = null;
            }
          }
          if (army.shipId) {
            const carrier = player.ships.find((s) => s.id === army.shipId);
            if (carrier && carrier.cargoArmyId === army.id) {
              carrier.cargoArmyId = null;
            }
          }
          player.armies = player.armies.filter((a) => a.id !== army.id);
          logs.push(`${army.name} 전멸`);
        } else {
          logs.push(`${army.name} 손실 ${lost}명 (잔여 ${army.manpower}명)`);
        }
      }
    }

    if (shipId) {
      const ship = player.ships.find((s) => s.id === shipId);
      if (ship) {
        const hpLost = Math.max(0, Math.floor(Number(shipHpLost) || 0));
        ship.hp = Math.max(0, ship.hp - hpLost);
        ship.movedThisTurn = true;

        if (destroyed || ship.hp <= 0) {
          if (ship.cargoArmyId) {
            const onboard = player.armies.find((a) => a.id === ship.cargoArmyId);
            if (onboard) {
              for (const card of player.cards) {
                if (card.assignedArmyId === onboard.id) {
                  card.assignedArmyId = null;
                }
              }
              player.armies = player.armies.filter((a) => a.id !== onboard.id);
            }
          }
          player.ships = player.ships.filter((s) => s.id !== ship.id);
          logs.push(`${ship.name} 침몰`);
        } else {
          logs.push(`${ship.name} 내구도 -${hpLost} (${ship.hp}/${ship.maxHp})`);
        }
      }
    }

    await persistAndSync(player);
    if (logs.length > 0) {
      core.toast(
        `전투 결과 (${victory ? "승리" : "패배"}): ${logs.join(", ")}`,
        victory ? "success" : "warning"
      );
    }
    return true;
  },

  getShipCatalog() {
    return Object.values(shipCatalog).map((item) => ({
      ...item,
      cost: { ...item.cost },
    }));
  },

  calcArmyMaxHp,
  upgradeArmyTier,
  upgradeArmyDefense,
  toggleArmyRole,

  registerCustomShip(def) {
    if (!def || !def.type || !def.name) return false;
    shipCatalog[def.type] = {
      type: String(def.type),
      name: String(def.name),
      desc: String(def.desc || "커스텀 함선"),
      cost: {
        wood: Number(def.cost?.wood || 0),
        iron: Number(def.cost?.iron || 0),
        gold: Number(def.cost?.gold || 0),
      },
      maxHp: Math.max(10, Number(def.maxHp || 100)),
      capacity: Math.max(0, Number(def.capacity || 0)),
    };
    getWorldAPI()?.refresh?.();
    return true;
  },

  // 카드 고용소 (10일/턴 자동 갱신)
  RECRUIT_REFRESH_INTERVAL: 10,
  generateRecruitOffers: generateRecruitOffersInternal,
  ensureRecruitState: ensureRecruitStateInternal,
  handleRecruitTurnAdvance: handleRecruitTurnAdvanceInternal,
  hireRecruitOffer: hireRecruitOfferInternal,
  refreshRecruitOffers: refreshRecruitOffersInternal,
  renderRecruitPanel: renderRecruitPanelInternal,
};

// ============================================================================
// 11-B. 카드 고용소 (10일/턴마다 자동 갱신 · 건설/유지보수/교역 자원으로 고용)
// ============================================================================

const RECRUIT_REFRESH_INTERVAL = 10;
const RECRUIT_POOL_SIZE = 4;
const RECRUIT_MANUAL_REFRESH_GOLD = 50;

const FALLBACK_RECRUIT_TEMPLATES = [
  {
    templateId: "recruit_infantry",
    name: "왕국 정예 보병",
    rarity: "N",
    unitClass: "fighter",
    stats: { hp: 110, atk: 20, def: 12, speed: 10 },
    moveRange: 3,
    description: "균형 잡힌 근접 전열 카드",
  },
  {
    templateId: "recruit_archer",
    name: "장궁 수비대",
    rarity: "R",
    unitClass: "archer",
    stats: { hp: 85, atk: 24, def: 7, speed: 12 },
    moveRange: 3,
    description: "중장거리 사격 지원 카드",
  },
  {
    templateId: "recruit_vanguard",
    name: "중장갑 방패병",
    rarity: "R",
    unitClass: "tank",
    stats: { hp: 165, atk: 15, def: 20, speed: 8 },
    moveRange: 2,
    description: "높은 내구도로 전선을 버티는 방어 카드",
  },
  {
    templateId: "recruit_medic",
    name: "야전 의무관",
    rarity: "SR",
    unitClass: "support",
    stats: { hp: 90, atk: 16, def: 9, speed: 11 },
    moveRange: 3,
    description: "아군 회복·보조 지원 카드",
  },
];

function getRecruitSourceCatalog() {
  const dsCards = window.DevStudioAPI?.getCustomCatalogs?.()?.cards;
  let list = [];
  if (dsCards && typeof dsCards === "object") {
    list = Object.values(dsCards).filter((c) => c && typeof c === "object" && (c.templateId || c.id) && c.name);
  }
  if (list.length === 0) {
    const presets = window.CardSchema?.getPresetCards?.();
    if (Array.isArray(presets) && presets.length > 0) list = presets;
  }
  if (list.length === 0) list = FALLBACK_RECRUIT_TEMPLATES;
  return list.filter((c) => !c?.isSubCard && !c?.noRecruit && !c?.isSkillCard);
}

function extractLinkedSubCards(tpl) {
  const ids = [];
  const names = [];
  const seen = new Set();
  const scanEffects = (effects) => {
    for (const ef of effects || []) {
      if (!ef || (ef.effectType || ef.type) !== "summon_skill_card") continue;
      const tid = String(ef.skillCardTemplateId || "").trim();
      if (tid && !seen.has(tid)) {
        seen.add(tid);
        ids.push(tid);
        const linked =
          window.DevStudioAPI?.getCardTemplateById?.(tid) ||
          (window.CardSchema?.getPresetCards?.() || []).find((p) => (p.templateId || p.id) === tid);
        names.push(linked?.name || tid);
      } else if (!tid && (ef.skillCardTemplate?.name || ef.skillCard?.name)) {
        const nm = String(ef.skillCardTemplate?.name || ef.skillCard?.name);
        if (!names.includes(nm)) names.push(nm);
      }
    }
  };
  scanEffects(tpl?.basicAttack?.effects);
  for (const sk of tpl?.skills || []) {
    scanEffects(sk?.effects);
    scanEffects(sk?.afterEffects);
  }
  return { ids, names };
}

function computeRecruitPrice(tpl) {
  const r = String(tpl?.rarity || tpl?.grade || "R").toUpperCase();
  const baseGold = Number(tpl?.cost?.gold);
  if (r === "UR" || r === "LR") return { gold: Math.max(250, baseGold || 320), wood: 40, stone: 40 };
  if (r === "SSR") return { gold: Math.max(180, baseGold || 220), wood: 30, stone: 25 };
  if (r === "SR") return { gold: Math.max(120, baseGold || 140), wood: 20, stone: 15 };
  if (r === "R") return { gold: Math.max(70, baseGold || 85), wood: 10, stone: 10 };
  return { gold: Math.max(40, baseGold || 50), wood: 5, stone: 5 };
}

function generateRecruitOffersInternal(player, turn = 1, rngFn = Math.random) {
  const safeTurn = Math.max(1, Math.floor(Number(turn) || 1));
  const pool = [...getRecruitSourceCatalog()];
  const offers = [];
  const count = Math.min(RECRUIT_POOL_SIZE, Math.max(1, pool.length));
  for (let i = 0; i < count; i++) {
    if (pool.length === 0) break;
    const idx = Math.floor(rngFn() * pool.length);
    const tpl = pool.splice(idx, 1)[0];
    const tplId = String(tpl.templateId || tpl.id || `tpl_${i}`);
    const price = computeRecruitPrice(tpl);
    const subInfo = extractLinkedSubCards(tpl);
    offers.push({
      offerId: `offer_${safeTurn}_${i}_${Date.now().toString(36)}`,
      templateId: tplId,
      name: String(tpl.name || "전술 카드"),
      rarity: String(tpl.rarity || tpl.grade || "R"),
      unitClass: String(tpl.unitClass || "fighter"),
      hp: Number(tpl.stats?.hp ?? tpl.hp ?? 100),
      atk: Number(tpl.stats?.atk ?? tpl.atk ?? 18),
      subCardIds: subInfo.ids,
      subCardNames: subInfo.names,
      price,
      hired: false,
    });
  }
  const recruit = {
    lastRefreshTurn: safeTurn,
    nextRefreshTurn: safeTurn + RECRUIT_REFRESH_INTERVAL,
    offers,
  };
  if (player) player.recruit = recruit;
  return recruit;
}

function ensureRecruitStateInternal(player, turn = null) {
  if (!player) return null;
  const curTurn = Math.max(1, Math.floor(Number(turn ?? player.world?.turn ?? 1) || 1));
  if (!player.recruit || !Array.isArray(player.recruit.offers) || player.recruit.offers.length === 0) {
    return generateRecruitOffersInternal(player, curTurn);
  }
  const last = Math.max(1, Math.floor(Number(player.recruit.lastRefreshTurn) || 1));
  if (curTurn - last >= RECRUIT_REFRESH_INTERVAL) {
    return generateRecruitOffersInternal(player, curTurn);
  }
  if (!player.recruit.nextRefreshTurn) {
    player.recruit.nextRefreshTurn = last + RECRUIT_REFRESH_INTERVAL;
  }
  return player.recruit;
}

function handleRecruitTurnAdvanceInternal(player, turn) {
  if (!player) return false;
  const curTurn = Math.max(1, Math.floor(Number(turn ?? player.world?.turn ?? 1) || 1));
  if (!player.recruit || !Array.isArray(player.recruit.offers) || player.recruit.offers.length === 0) {
    generateRecruitOffersInternal(player, curTurn);
    return true;
  }
  const last = Math.max(1, Math.floor(Number(player.recruit.lastRefreshTurn) || 1));
  if (curTurn - last >= RECRUIT_REFRESH_INTERVAL) {
    generateRecruitOffersInternal(player, curTurn);
    getCore()?.toast?.(`🃏 [${curTurn}일차] 카드 고용소 목록이 10일 주기로 자동 갱신되었습니다!`, "info");
    return true;
  }
  return false;
}

async function hireRecruitOfferInternal(offerId) {
  const core = getCore();
  const player = ensurePlayerArrays(core?.getPlayer?.());
  if (!player) return { ok: false, reason: "no_player" };
  const curTurn = Math.max(1, Math.floor(Number(player.world?.turn ?? 1) || 1));
  const recruit = ensureRecruitStateInternal(player, curTurn);
  const offer = (recruit.offers || []).find((o) => o && o.offerId === offerId);
  if (!offer) return { ok: false, reason: "offer_not_found" };
  if (offer.hired) return { ok: false, reason: "already_hired" };

  if (!player.resources || typeof player.resources !== "object") player.resources = {};
  if (!player.materials || typeof player.materials !== "object") player.materials = {};
  const gold = Number(player.resources.gold || 0);
  const wood = Number(player.materials.wood || 0);
  const stone = Number(player.materials.stone || 0);
  const p = offer.price || { gold: 50, wood: 5, stone: 5 };
  if (gold < (p.gold || 0) || wood < (p.wood || 0) || stone < (p.stone || 0)) {
    core?.toast?.(`자원 부족! 필요: 황금 ${p.gold || 0} · 나무 ${p.wood || 0} · 돌 ${p.stone || 0}`, "warn");
    return { ok: false, reason: "insufficient_resources" };
  }

  player.resources.gold = gold - (p.gold || 0);
  player.materials.wood = wood - (p.wood || 0);
  player.materials.stone = stone - (p.stone || 0);

  const tpl =
    window.DevStudioAPI?.getCardTemplateById?.(offer.templateId) ||
    getRecruitSourceCatalog().find((c) => String(c.templateId || c.id) === offer.templateId) ||
    FALLBACK_RECRUIT_TEMPLATES[0];
  const uid = `card_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const cloned = JSON.parse(JSON.stringify(tpl));
  delete cloned._dbKey;
  const subInfo = extractLinkedSubCards(cloned);
  const newCard = {
    ...cloned,
    id: cloned.templateId || cloned.id || offer.templateId,
    templateId: cloned.templateId || cloned.id || offer.templateId,
    uid,
    instanceId: uid,
    assignedArmyId: null,
    acquiredAt: Date.now(),
    isHospitalized: false,
    hospitalKey: null,
    recoveryTurnsLeft: 0,
    ...(subInfo.ids.length > 0 ? { linkedSubCardIds: subInfo.ids } : {}),
  };
  player.cards.push(newCard);
  offer.hired = true;

  if (typeof core?.savePlayerPatch === "function") {
    await core.savePlayerPatch({
      cards: player.cards,
      resources: player.resources,
      materials: player.materials,
      recruit: player.recruit,
    });
  }
  core?.toast?.(`✅ [${offer.name}] 고용 완료! 보유 카드함에 추가되었습니다.`, "success");
  renderRecruitPanelInternal();
  getWorldAPI()?.refresh?.();
  return { ok: true, card: newCard };
}

async function refreshRecruitOffersInternal(manual = true) {
  const core = getCore();
  const player = ensurePlayerArrays(core?.getPlayer?.());
  if (!player) return { ok: false, reason: "no_player" };
  const curTurn = Math.max(1, Math.floor(Number(player.world?.turn ?? 1) || 1));
  if (manual) {
    if (!player.resources || typeof player.resources !== "object") player.resources = {};
    const gold = Number(player.resources.gold || 0);
    if (gold < RECRUIT_MANUAL_REFRESH_GOLD) {
      core?.toast?.(`즉시 갱신 비용 부족! (황금 ${RECRUIT_MANUAL_REFRESH_GOLD} 필요)`, "warn");
      return { ok: false, reason: "insufficient_gold" };
    }
    player.resources.gold = gold - RECRUIT_MANUAL_REFRESH_GOLD;
  }
  const recruit = generateRecruitOffersInternal(player, curTurn);
  if (typeof core?.savePlayerPatch === "function") {
    const patch = { recruit };
    if (manual) patch.resources = player.resources;
    await core.savePlayerPatch(patch);
  }
  core?.toast?.(manual ? "🔄 카드 고용소 목록을 즉시 갱신했습니다." : "🃏 카드 고용소 목록이 갱신되었습니다.", "info");
  renderRecruitPanelInternal();
  return { ok: true, recruit };
}

function renderRecruitPanelInternal() {
  const host = typeof document !== "undefined" ? document.getElementById("kingdom-recruit-card") : null;
  if (!host) return;
  const player = ensurePlayerArrays(getCore()?.getPlayer?.());
  if (!player) {
    host.innerHTML = `<div class="card-header"><h3>🃏 카드 고용소 (10일마다 자동 갱신)</h3><span class="badge badge-neutral">로그인 필요</span></div>`;
    return;
  }
  const curTurn = Math.max(1, Math.floor(Number(player.world?.turn ?? 1) || 1));
  const recruit = ensureRecruitStateInternal(player, curTurn);
  const daysLeft = Math.max(0, (recruit.nextRefreshTurn || curTurn + RECRUIT_REFRESH_INTERVAL) - curTurn);
  const escHtml = (v) =>
    String(v ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const cardsHtml = (recruit.offers || [])
    .map((o) => {
      const p = o.price || { gold: 0, wood: 0, stone: 0 };
      return `
        <div style="border:1px solid ${o.hired ? "#334155" : "#475569"};border-radius:8px;padding:10px;background:${o.hired ? "rgba(15,23,42,0.5)" : "rgba(30,41,59,0.75)"};display:flex;flex-direction:column;gap:6px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
            <strong style="font-size:14px;">${escHtml(o.name)}</strong>
            <span class="badge badge-gold">${escHtml(o.rarity)}</span>
          </div>
          <div style="font-size:12px;color:#cbd5e1;">분류: ${escHtml(o.unitClass)} · HP ${o.hp} · ATK ${o.atk}</div>
          ${Array.isArray(o.subCardNames) && o.subCardNames.length > 0 ? `<div style="font-size:11px;color:#7dd3fc;">🔗 동봉 종속카드: ${escHtml(o.subCardNames.join(", "))}</div>` : ""}
          <div style="font-size:12px;color:#fde68a;">비용: 🪙${p.gold || 0} · 🪵${p.wood || 0} · 🪨${p.stone || 0}</div>
          <button type="button" class="btn ${o.hired ? "btn-secondary" : "btn-primary"}" data-recruit-hire="${escHtml(o.offerId)}" ${o.hired ? "disabled" : ""} style="padding:5px 8px;font-size:12px;">
            ${o.hired ? "고용 완료" : "카드 고용"}
          </button>
        </div>`;
    })
    .join("");

  host.innerHTML = `
    <div class="card-header" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
      <h3>🃏 카드 고용소 (10일마다 자동 갱신)</h3>
      <div style="display:flex;align-items:center;gap:8px;">
        <span class="badge badge-gold">현재 ${curTurn}일차 · 다음 갱신까지 ${daysLeft}일</span>
        <button type="button" class="btn btn-secondary" id="btn-recruit-refresh" style="padding:4px 10px;font-size:12px;">🔄 즉시 갱신 (황금 ${RECRUIT_MANUAL_REFRESH_GOLD})</button>
      </div>
    </div>
    <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:10px;margin-top:8px;">
      ${cardsHtml || `<div style="color:#94a3b8;font-size:13px;">등록된 고용 카드가 없습니다.</div>`}
    </div>
    <p class="helper-note" style="margin-top:8px;">
      보유 카드: <strong>${(player.cards || []).length}장</strong> · 고용한 카드는 즉시 보유 카드함으로 지급되며 월드맵 군대에 배치할 수 있습니다. (10일/턴이 지날 때마다 목록 자동 갱신)
    </p>`;

  const refreshBtn = host.querySelector("#btn-recruit-refresh");
  if (refreshBtn) {
    refreshBtn.addEventListener("click", () => refreshRecruitOffersInternal(true));
  }
  host.querySelectorAll("[data-recruit-hire]").forEach((btn) => {
    btn.addEventListener("click", () => hireRecruitOfferInternal(btn.dataset.recruitHire));
  });
}

window.NavalArmyAPI = NavalArmyAPI;

// ============================================================================
// 12. 초기화 및 로딩 순서 방어
// ============================================================================

function initNavalArmyModule() {
  if (initialized) return;

  const core = getCore();
  const worldAPI = getWorldAPI();

  if (!core || !worldAPI || typeof worldAPI.registerPanelRenderer !== "function") {
    setTimeout(initNavalArmyModule, 120);
    return;
  }

  initialized = true;

  worldAPI.registerPanelRenderer("naval_army", renderPanel);

  if (typeof core.on === "function") {
    turnUnsub = core.on("turn:advance", () => {
      handleTurnAdvance();
      renderRecruitPanelInternal();
    });
    core.on("player:updated", () => renderRecruitPanelInternal());
    core.on("auth:ready", () => renderRecruitPanelInternal());
  }

  renderRecruitPanelInternal();

  // 초기 진입 시 선택된 타일이 있으면 즉시 렌더 반영
  if (typeof worldAPI.refresh === "function") {
    worldAPI.refresh();
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initNavalArmyModule);
} else {
  initNavalArmyModule();
}

export { NavalArmyAPI };
