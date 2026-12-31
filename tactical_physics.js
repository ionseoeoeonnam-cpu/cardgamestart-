/**
 * tactical_physics.js
 * 제국 전술기 - 5단계 전술 물리·경로·발사체·강제이동·후킹·특수유닛 엔진
 *
 * 외부 연동:
 * - CardSchema (./card_schema.js / window.CardSchema)
 * - TacticalMapAPI (./tactical_map.js / window.TacticalMapAPI)
 *
 * DOM 생성 및 모듈 등록을 수행하지 않으며, 모든 시각 연출은 TacticalMapAPI에 위임합니다.
 */

import * as _CardSchemaModule from "./card_schema.js";
import * as _TacticalMapModule from "./tactical_map.js";

// ============================================================================
// 0. 외부 모듈 안전 참조 & 기본 유틸리티
// ============================================================================

let _uidSeq = 1;

function getCardSchema() {
  return (
    _CardSchemaModule.CardSchema ||
    _CardSchemaModule.default ||
    (typeof window !== "undefined" ? window.CardSchema : null)
  );
}

function getMapAPI() {
  return (
    _TacticalMapModule.TacticalMapAPI ||
    _TacticalMapModule.default ||
    (typeof window !== "undefined" ? window.TacticalMapAPI : null)
  );
}

function resolveBoard(board) {
  if (board && Array.isArray(board.tiles)) return board;
  const mapAPI = getMapAPI();
  return mapAPI && typeof mapAPI.getBoardState === "function"
    ? mapAPI.getBoardState()
    : null;
}

function keyOf(x, y) {
  return `${x},${y}`;
}

function parseKey(key) {
  const [xs, ys] = String(key).split(",");
  return { x: Number(xs), y: Number(ys) };
}

function manhattan(x1, y1, x2, y2) {
  return Math.abs(x1 - x2) + Math.abs(y1 - y2);
}

function euclidean(x1, y1, x2, y2) {
  return Math.hypot(x1 - x2, y1 - y2);
}

const CARDINAL_DIRS = [
  { dx: 0, dy: -1 },
  { dx: 1, dy: 0 },
  { dx: 0, dy: 1 },
  { dx: -1, dy: 0 },
];

const ALL_8_DIRS = [
  { dx: 0, dy: -1 },
  { dx: 1, dy: 0 },
  { dx: 0, dy: 1 },
  { dx: -1, dy: 0 },
  { dx: 1, dy: -1 },
  { dx: 1, dy: 1 },
  { dx: -1, dy: 1 },
  { dx: -1, dy: -1 },
];

function inBounds(board, x, y) {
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

function getTile(board, x, y) {
  if (!inBounds(board, x, y)) return null;
  return board.tiles?.[y]?.[x] ?? null;
}

function getUnitByUid(board, uid) {
  if (!uid) return null;
  if (board && Array.isArray(board.units)) {
    const found = board.units.find((u) => u && u.uid === uid);
    if (found) return found;
  }
  const mapAPI = getMapAPI();
  if (mapAPI && typeof mapAPI.getUnitByUid === "function") {
    return mapAPI.getUnitByUid(uid);
  }
  return null;
}

function getUnitAt(board, x, y) {
  if (!board || !inBounds(board, x, y)) return null;
  if (Array.isArray(board.units)) {
    const found = board.units.find(
      (u) =>
        u &&
        !u.isDead &&
        u.alive !== false &&
        !u.ridingVehicleUid &&
        u.x === x &&
        u.y === y
    );
    if (found) return found;
  }
  return null;
}

function getEffectiveSide(unit) {
  if (!unit) return null;
  return unit.controlSide || unit.side || null;
}

function isAlly(u1, u2) {
  if (!u1 || !u2) return false;
  return getEffectiveSide(u1) === getEffectiveSide(u2);
}

function isEnemy(u1, u2) {
  if (!u1 || !u2) return false;
  return getEffectiveSide(u1) !== getEffectiveSide(u2);
}

function hasStatus(unit, targetStatuses) {
  if (!unit || !Array.isArray(unit.statuses) || unit.statuses.length === 0) {
    return false;
  }
  const targets = Array.isArray(targetStatuses)
    ? targetStatuses
    : [targetStatuses];
  return unit.statuses.some((st) => {
    if (!st) return false;
    const isStr = typeof st === "string";
    const id = isStr ? st : st?.id || st?.type || st?.status || st?.name || "";
    const ccId = !isStr && st?.ccType ? String(st.ccType) : "";
    const duration = !isStr ? (st.remainingTurns ?? st.turnsLeft ?? 1) : 1;
    if (typeof duration === "number" && duration <= 0) return false;
    return targets.includes(id) || (ccId && targets.includes(ccId));
  });
}

function getStunMovePenalty(unit) {
  if (!unit || !Array.isArray(unit.statuses) || unit.statuses.length === 0) {
    return 0;
  }
  let total = 0;
  for (const st of unit.statuses) {
    if (!st) continue;
    const isStr = typeof st === "string";
    if (!isStr && st.type === "self_restriction") {
      const dur = st.remainingTurns ?? st.turnsLeft ?? 1;
      if (typeof dur === "number" && dur <= 0) continue;
      total += Math.max(0, Number(st.movePenalty || 0));
      continue;
    }
    const id = isStr ? st : st?.ccType || st?.id || st?.type || st?.status || st?.name || "";
    if (id !== "stun" && id !== "stunned") continue;
    const duration = !isStr ? (st.remainingTurns ?? st.turnsLeft ?? 1) : 1;
    if (typeof duration === "number" && duration <= 0) continue;
    const stacks = !isStr && Number(st.stacks) > 0 ? Number(st.stacks) : 1;
    const perStack = !isStr && st.movePenalty !== undefined ? Math.max(1, Number(st.movePenalty)) : 1;
    total += stacks * perStack;
  }
  return total;
}

function syncVehiclePassengers(board, vehicle) {
  if (!vehicle || vehicle.unitClass !== "vehicle") return;
  if (!Array.isArray(vehicle.passengers) || vehicle.passengers.length === 0) {
    return;
  }
  for (const pUid of vehicle.passengers) {
    const passenger = getUnitByUid(board, pUid);
    if (passenger && !passenger.isDead && passenger.ridingVehicleUid === vehicle.uid) {
      passenger.x = vehicle.x;
      passenger.y = vehicle.y;
    }
  }
}

function safeMoveUnit(board, unit, nx, ny) {
  if (!unit || !inBounds(board, nx, ny)) return false;
  const mapAPI = getMapAPI();
  if (mapAPI && typeof mapAPI.moveUnitOnBoard === "function") {
    const res = mapAPI.moveUnitOnBoard(unit.uid, nx, ny);
    if (res && res.ok === false) {
      // 보드가 mapAPI 내부 상태와 다른 독립 인스턴스인 경우 직접 동기화
      unit.x = nx;
      unit.y = ny;
    } else {
      unit.x = nx;
      unit.y = ny;
    }
  } else {
    unit.x = nx;
    unit.y = ny;
  }
  syncVehiclePassengers(board, unit);
  return true;
}

function safeRefreshBoard() {
  const mapAPI = getMapAPI();
  if (!mapAPI) return;
  if (typeof mapAPI.recomputeFog === "function") mapAPI.recomputeFog();
  if (typeof mapAPI.render === "function") mapAPI.render();
}

function emitWallSlam(
  collisions,
  { victimUid, colliderType, colliderUid = null, wallSlamDamage = 20, x, y },
  onCollisionDamage = null
) {
  const evt = {
    victimUid,
    colliderType,
    ...(colliderUid ? { colliderUid } : {}),
    wallSlamDamage: Math.max(0, Number(wallSlamDamage) || 0),
    x,
    y,
  };
  collisions.push(evt);

  const mapAPI = getMapAPI();
  if (mapAPI && typeof mapAPI.showFloatingText === "function") {
    mapAPI.showFloatingText(x, y, "벽꿍!", "damage");
  }
  if (typeof onCollisionDamage === "function") {
    onCollisionDamage(evt);
  }
  return evt;
}

// ============================================================================
// 1. 지형 통과 / 착지 / 이동 불가 판정
// ============================================================================

/**
 * 전투 건물 또는 이동 불가 속성 판정
 */
function isUnitImmobile(unit) {
  if (!unit) return true;
  if (unit.building && unit.building.immobile === false) return false;
  if (unit.unitClass === "building") return true;
  if (unit.building && unit.building.immobile === true) return true;
  return false;
}

function canUnitActivelyMove(unit) {
  if (!unit || unit.isDead || unit.alive === false) return false;
  if (isUnitImmobile(unit)) return false;
  if (unit.ridingVehicleUid) return false;
  if (hasStatus(unit, ["stagger", "chain"])) return false;
  return true;
}

function canPassTerrainHeight(moveTrait, height) {
  const trait = moveTrait || "ground";
  const h = height || "plain";

  if (trait === "fly") return true;
  if (trait === "jump") return h === "plain" || h === "low_obstacle";

  const schema = getCardSchema();
  if (schema && typeof schema.canMoveOnTerrain === "function") {
    return Boolean(schema.canMoveOnTerrain(trait, h));
  }

  if (trait === "ground") return h === "plain";
  if (trait === "aquatic") return h === "water";
  if (trait === "amphibious") return h === "water" || h === "plain";
  return h === "plain";
}

function canLandTerrainHeight(moveTrait, height) {
  const trait = moveTrait || "ground";
  const h = height || "plain";

  if (trait === "fly") return true;
  if (trait === "jump") return h === "plain";
  return canPassTerrainHeight(trait, h);
}

function canPassTile(board, unit, x, y) {
  const tile = getTile(board, x, y);
  if (!tile) return false;

  const trait = unit.moveTrait || "ground";
  if (!canPassTerrainHeight(trait, tile.height)) return false;

  const occ = getUnitAt(board, x, y);
  if (!occ || occ.uid === unit.uid) return true;

  // 비행 유닛은 모든 유닛 위 통과 가능, 일반/점프/수상 유닛은 아군만 통과 허용
  if (trait === "fly") return true;
  return isAlly(unit, occ);
}

function canLandOnTile(board, unit, x, y) {
  const tile = getTile(board, x, y);
  if (!tile) return false;

  const trait = unit.moveTrait || "ground";
  if (!canLandTerrainHeight(trait, tile.height)) return false;

  const occ = getUnitAt(board, x, y);
  return !occ || occ.uid === unit.uid;
}

function canForcedMoveEnterTile(board, unit, x, y) {
  const tile = getTile(board, x, y);
  if (!tile) return { ok: false, colliderType: "wall", colliderUid: null };

  const trait = unit.moveTrait || "ground";
  if (!canPassTerrainHeight(trait, tile.height)) {
    return { ok: false, colliderType: "wall", colliderUid: null };
  }

  const occ = getUnitAt(board, x, y);
  if (occ && occ.uid !== unit.uid) {
    return { ok: false, colliderType: "unit", colliderUid: occ.uid };
  }
  return { ok: true, colliderType: null, colliderUid: null };
}

// ============================================================================
// 2. Bresenham 직선 및 광선 계산
// ============================================================================

function getBresenhamLine(x0, y0, x1, y1) {
  const points = [];
  let cx = Math.round(x0);
  let cy = Math.round(y0);
  const tx = Math.round(x1);
  const ty = Math.round(y1);

  const dx = Math.abs(tx - cx);
  const dy = Math.abs(ty - cy);
  const sx = cx < tx ? 1 : -1;
  const sy = cy < ty ? 1 : -1;
  let err = dx - dy;

  while (true) {
    points.push({ x: cx, y: cy });
    if (cx === tx && cy === ty) break;
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      cx += sx;
    }
    if (e2 < dx) {
      err += dx;
      cy += sy;
    }
  }
  return points;
}

/**
 * (fromX, fromY)에서 (targetX, targetY) 방향으로 최대 maxSteps 칸 직선 경로 생성
 * 반환 배열의 0번 인덱스는 시작점 (fromX, fromY)
 */
function buildDirectionalRay(fromX, fromY, targetX, targetY, maxSteps) {
  const steps = Math.max(0, Math.floor(Number(maxSteps) || 0));
  if (steps === 0 || (fromX === targetX && fromY === targetY)) {
    return [{ x: fromX, y: fromY }];
  }

  const dx = targetX - fromX;
  const dy = targetY - fromY;

  // 순수 직교(상하좌우) 또는 45도 대각선인 경우 정확히 1칸씩 스텝
  if (dx === 0 || dy === 0 || Math.abs(dx) === Math.abs(dy)) {
    const sx = Math.sign(dx);
    const sy = Math.sign(dy);
    const pts = [{ x: fromX, y: fromY }];
    for (let i = 1; i <= steps; i++) {
      pts.push({ x: fromX + sx * i, y: fromY + sy * i });
    }
    return pts;
  }

  const len = Math.hypot(dx, dy);
  const scale = (steps + 4) / len;
  const farX = fromX + Math.round(dx * scale);
  const farY = fromY + Math.round(dy * scale);
  const line = getBresenhamLine(fromX, fromY, farX, farY);
  return line.slice(0, steps + 1);
}

// ============================================================================
// 3. A. 이동 특성 5종 기반 경로 탐색 & 일반 이동
// ============================================================================

function computeReachableTiles(boardInput, unitOrUid, availableAp = Infinity) {
  const board = resolveBoard(boardInput);
  const unit =
    typeof unitOrUid === "string" ? getUnitByUid(board, unitOrUid) : unitOrUid;

  const tileMap = new Map();
  const keys = new Set();

  if (!board || !unit || !canUnitActivelyMove(unit)) {
    return { tileMap, keys };
  }

  const isStunned = hasStatus(unit, "stun");
  const stunMovePenalty = getStunMovePenalty(unit);
  let moveRange =
    (Number(unit.moveRange) || 0) +
    (Number(unit.moveSpeedBuff) || 0) -
    stunMovePenalty;
  if (moveRange <= 0) {
    return { tileMap, keys };
  }

  const baseApCost = Math.max(0, Number(unit.apCostMove ?? unit.apMoveCost ?? 1));
  const stunApPenalty = isStunned ? Math.max(0, Number(unit.stunApPenalty ?? 0)) : 0;
  const costAp = baseApCost + stunApPenalty;

  if (Number(availableAp) < costAp) {
    return { tileMap, keys };
  }

  const startKey = keyOf(unit.x, unit.y);
  const bestSteps = new Map([[startKey, 0]]);
  const parent = new Map();
  const queue = [{ x: unit.x, y: unit.y, steps: 0 }];
  let head = 0;

  while (head < queue.length) {
    const cur = queue[head++];
    if (cur.steps >= moveRange) continue;

    for (const dir of CARDINAL_DIRS) {
      const nx = cur.x + dir.dx;
      const ny = cur.y + dir.dy;
      if (!inBounds(board, nx, ny)) continue;
      if (!canPassTile(board, unit, nx, ny)) continue;

      const nextSteps = cur.steps + 1;
      const nKey = keyOf(nx, ny);
      const prevBest = bestSteps.get(nKey);
      if (prevBest === undefined || nextSteps < prevBest) {
        bestSteps.set(nKey, nextSteps);
        parent.set(nKey, keyOf(cur.x, cur.y));
        queue.push({ x: nx, y: ny, steps: nextSteps });
      }
    }
  }

  for (const [k, steps] of bestSteps.entries()) {
    if (k === startKey) continue;
    const { x, y } = parseKey(k);
    if (!canLandOnTile(board, unit, x, y)) continue;

    // 최단 경로 역추적
    const path = [];
    let curKey = k;
    while (curKey) {
      path.push(parseKey(curKey));
      if (curKey === startKey) break;
      curKey = parent.get(curKey);
    }
    path.reverse();

    tileMap.set(k, { x, y, steps, costAp, path });
    keys.add(k);
  }

  return { tileMap, keys };
}

function executeStandardMove(
  boardInput,
  unitUid,
  destX,
  destY,
  options = {}
) {
  const board = resolveBoard(boardInput);
  const unit = getUnitByUid(board, unitUid);
  const {
    availableAp = Infinity,
    skipCostCheck = false,
    onCollisionDamage = null,
  } = options;

  const logs = [];

  if (!board || !unit) {
    return {
      ok: false,
      reason: "unit_not_found",
      costAp: 0,
      path: [],
      from: null,
      to: { x: destX, y: destY },
      towEvents: [],
      logs: ["유닛을 찾을 수 없습니다."],
    };
  }

  const from = { x: unit.x, y: unit.y };

  if (!canUnitActivelyMove(unit)) {
    return {
      ok: false,
      reason: "unit_cannot_move",
      costAp: 0,
      path: [],
      from,
      to: { x: destX, y: destY },
      towEvents: [],
      logs: [`${unit.name}은(는) 현재 이동할 수 없는 상태입니다.`],
    };
  }

  const reachable = computeReachableTiles(
    board,
    unit,
    skipCostCheck ? Infinity : availableAp
  );
  const entry = reachable.tileMap.get(keyOf(destX, destY));

  if (!entry) {
    return {
      ok: false,
      reason: "unreachable",
      costAp: 0,
      path: [],
      from,
      to: { x: destX, y: destY },
      towEvents: [],
      logs: [`${unit.name}은(는) (${destX}, ${destY})로 이동할 수 없습니다.`],
    };
  }

  const pathToWalk = Array.isArray(entry.path) && entry.path.length > 0 ? entry.path : [from, { x: destX, y: destY }];
  const actualPath = [{ x: from.x, y: from.y }];
  const allTowEvents = [];
  let stoppedEarly = false;
  let stopReason = null;

  for (let i = 1; i < pathToWalk.length; i += 1) {
    const prev = { x: unit.x, y: unit.y };
    const stepPt = pathToWalk[i];
    if (!stepPt || (stepPt.x === prev.x && stepPt.y === prev.y)) continue;
    const stepDx = stepPt.x - prev.x;
    const stepDy = stepPt.y - prev.y;

    safeMoveUnit(board, unit, stepPt.x, stepPt.y);
    actualPath.push({ x: stepPt.x, y: stepPt.y });

    // 한 칸 이동 즉시 후킹 강제 견인 발동
    const stepTow = processHookedTow(board, unit.uid, stepDx, stepDy, {
      onCollisionDamage,
    });
    for (const te of stepTow) {
      allTowEvents.push(te);
      if (te.movedDist > 0 || (te.collisions && te.collisions.length > 0)) {
        logs.push(
          `후킹 추적 이동: ${te.followerName || te.targetName || te.fromUid} (${te.from.x},${te.from.y}) → (${te.to.x},${te.to.y})`
        );
      }
    }

    // 한 칸마다 중간 이벤트(비행 투사체 충돌, 장판 발동 등) 콜백 체크
    if (typeof options.onStep === "function") {
      const stepRes = options.onStep({
        stepIndex: i,
        totalSteps: pathToWalk.length - 1,
        from: prev,
        to: { x: stepPt.x, y: stepPt.y },
        unit,
        board,
      });
      if (stepRes && stepRes.stop) {
        stoppedEarly = true;
        stopReason = stepRes.reason || "intercepted";
        break;
      }
    }

    if (!unit.alive || unit.isDead || !canUnitActivelyMove(unit)) {
      stoppedEarly = true;
      stopReason = !unit.alive || unit.isDead ? "dead" : "cc_stopped";
      break;
    }
  }

  logs.push(
    `${unit.name} 이동${stoppedEarly ? " (중간 정지)" : ""}: ${actualPath.map((p) => `(${p.x},${p.y})`).join("→")}`
  );

  safeRefreshBoard();

  return {
    ok: true,
    costAp: skipCostCheck ? 0 : entry.costAp,
    path: actualPath,
    from,
    to: { x: unit.x, y: unit.y },
    stoppedEarly,
    stopReason,
    towEvents: allTowEvents,
    logs,
  };
}

// ============================================================================
// 4. B. 사거리, AoE 4종 형태 & 발사체 궤적·관통 판정
// ============================================================================

function traceProjectile(
  boardInput,
  fromX,
  fromY,
  toX,
  toY,
  pierceFlags = {},
  options = {}
) {
  const board = resolveBoard(boardInput);
  const {
    visual = true,
    color = "#38bdf8",
    ignoreLowObstacle = false,
    ignoreAllies = false,
    casterSide = null,
    extendToRange = null,
  } = options;

  const terrainPierce = Boolean(
    pierceFlags?.terrainPierce || pierceFlags?.absolutePierce
  );
  const soulPierce = Boolean(
    pierceFlags?.soulPierce || pierceFlags?.absolutePierce
  );

  if (!board || !inBounds(board, fromX, fromY)) {
    return {
      path: [],
      hitUnits: [],
      impactX: fromX,
      impactY: fromY,
      blockedBy: "bounds",
      stoppedEarly: true,
    };
  }

  const rawLine =
    typeof extendToRange === "number" && extendToRange > 0
      ? buildDirectionalRay(fromX, fromY, toX, toY, extendToRange)
      : getBresenhamLine(fromX, fromY, toX, toY);

  const path = [{ x: fromX, y: fromY }];
  const hitUnits = [];
  let impactX = fromX;
  let impactY = fromY;
  let blockedBy = null;
  let stoppedEarly = false;

  for (let i = 1; i < rawLine.length; i++) {
    const { x: cx, y: cy } = rawLine[i];
    if (!inBounds(board, cx, cy)) {
      blockedBy = "bounds";
      stoppedEarly = true;
      break;
    }

    const tile = getTile(board, cx, cy);
    const isHighWall = tile?.height === "high_wall";
    const isLowObs = tile?.height === "low_obstacle" && !ignoreLowObstacle;

    if ((isHighWall || isLowObs) && !terrainPierce) {
      blockedBy = "terrain";
      stoppedEarly = true;
      break;
    }

    path.push({ x: cx, y: cy });
    impactX = cx;
    impactY = cy;

    const occ = getUnitAt(board, cx, cy);
    if (occ) {
      const skipAlly =
        ignoreAllies &&
        casterSide &&
        getEffectiveSide(occ) === casterSide;
      if (!skipAlly) {
        hitUnits.push(occ);
        if (!soulPierce) {
          blockedBy = "unit";
          stoppedEarly = i < rawLine.length - 1;
          break;
        }
      }
    }
  }

  if (visual) {
    const mapAPI = getMapAPI();
    if (mapAPI && typeof mapAPI.flashProjectile === "function") {
      mapAPI.flashProjectile({
        fromX,
        fromY,
        toX: impactX,
        toY: impactY,
        color,
        pierce: terrainPierce || soulPierce,
      });
    }
  }

  return {
    path,
    hitUnits,
    impactX,
    impactY,
    blockedBy,
    stoppedEarly,
  };
}

function matchesDirectionMode(dx, dy, mode = "any") {
  if (dx === 0 && dy === 0) return true;
  if (mode === "4dir") return dx === 0 || dy === 0;
  if (mode === "8dir") return dx === 0 || dy === 0 || Math.abs(dx) === Math.abs(dy);
  return true;
}

function resolvePhysicsActionMeta(actionDef = {}) {
  const schema =
    typeof window !== "undefined" ? window.CardSchema : globalThis?.CardSchema;
  const geom = schema?.resolveActionGeometry
    ? schema.resolveActionGeometry(actionDef)
    : (() => {
        const delivery = String(
          actionDef.delivery || actionDef.deliveryType || "melee"
        ).toLowerCase();
        const judgment = String(
          actionDef.judgment || (delivery === "melee" ? "melee" : "ranged")
        ).toLowerCase();
        const isRangedLike =
          judgment === "ranged" ||
          delivery === "projectile" ||
          delivery === "aoe_projectile";
        const range = Math.max(
          0,
          Number(actionDef.range ?? actionDef.attackRange ?? 1)
        );
        const minRange =
          actionDef.minRange !== undefined && actionDef.minRange !== ""
            ? Math.max(0, Number(actionDef.minRange))
            : isRangedLike && range >= 2
            ? 2
            : 0;
        const directionMode = ["8dir", "4dir", "any"].includes(
          actionDef.directionMode
        )
          ? actionDef.directionMode
          : isRangedLike || delivery === "aoe_heal_projectile"
          ? "8dir"
          : "any";
        return {
          range,
          minRange,
          aoeRadius: Math.max(0, Number(actionDef.aoeRadius ?? 0)),
          aoeShape: String(actionDef.aoeShape || "circle"),
          directionMode,
          delivery,
          judgment,
        };
      })();

  const pierce = schema?.resolveActionPierceEffects
    ? schema.resolveActionPierceEffects(actionDef).flags
    : actionDef.pierce || actionDef.pierceFlags || {};

  return { geom, pierce };
}

function computeDeadzoneTiles(boardInput, casterOrUid, actionDef = {}) {
  const board = resolveBoard(boardInput);
  const caster =
    typeof casterOrUid === "string"
      ? getUnitByUid(board, casterOrUid)
      : casterOrUid;
  const result = new Set();
  if (!board || !caster || caster.isDead) return result;
  const originUnit = caster.ridingVehicleUid
    ? getUnitByUid(board, caster.ridingVehicleUid) || caster
    : caster;
  const { geom } = resolvePhysicsActionMeta(actionDef);
  if (geom.minRange <= 1) return result;
  for (let y = 0; y < board.height; y++) {
    for (let x = 0; x < board.width; x++) {
      if (x === originUnit.x && y === originUnit.y) continue;
      const cheb = Math.max(Math.abs(x - originUnit.x), Math.abs(y - originUnit.y));
      if (cheb < geom.minRange) {
        result.add(keyOf(x, y));
      }
    }
  }
  return result;
}

function computeAttackableTiles(boardInput, casterOrUid, actionDef = {}, opts = {}) {
  const board = resolveBoard(boardInput);
  const caster =
    typeof casterOrUid === "string"
      ? getUnitByUid(board, casterOrUid)
      : casterOrUid;

  const result = new Set();
  if (!board || !caster || caster.isDead) {
    return result;
  }

  // 탑승 중인 유닛은 일반 공격 불가(탈것 공격만 사용), 스킬은 탈것 위치 기준으로 발동 가능
  const allowPassengerSkill =
    opts.allowPassengerSkill !== undefined
      ? Boolean(opts.allowPassengerSkill)
      : actionDef.isBasic === false;
  if (caster.ridingVehicleUid && !allowPassengerSkill) {
    return result;
  }
  const originUnit = caster.ridingVehicleUid
    ? getUnitByUid(board, caster.ridingVehicleUid) || caster
    : caster;

  const { geom, pierce } = resolvePhysicsActionMeta(actionDef);
  const range = geom.range;
  const minRange = geom.minRange;
  const delivery = geom.delivery;
  const directionMode = geom.directionMode;
  const terrainPierce = Boolean(pierce.terrainPierce || pierce.absolutePierce);

  if (range === 0) {
    result.add(keyOf(originUnit.x, originUnit.y));
    return result;
  }

  const isProjectileLike =
    delivery === "projectile" ||
    delivery === "aoe_projectile" ||
    delivery === "aoe_heal_projectile" ||
    delivery === "line" ||
    delivery === "pierce" ||
    delivery === "hook";

  for (let y = 0; y < board.height; y++) {
    for (let x = 0; x < board.width; x++) {
      const dx = x - originUnit.x;
      const dy = y - originUnit.y;
      if (!matchesDirectionMode(dx, dy, directionMode)) continue;

      const chebDist = Math.max(Math.abs(dx), Math.abs(dy));
      // 최소 사거리는 체비쇼프 기준 적용 (minRange=2 -> 자신 주변 1x1 8칸 전체 공격 불가)
      if (minRange > 0 && chebDist < minRange) continue;

      const dist =
        actionDef.rangeMetric === "euclidean"
          ? euclidean(originUnit.x, originUnit.y, x, y)
          : actionDef.rangeMetric === "chebyshev" ||
            (isProjectileLike && directionMode === "8dir")
          ? chebDist
          : manhattan(originUnit.x, originUnit.y, x, y);
      if (dist > range) continue;
      if (x === originUnit.x && y === originUnit.y && minRange > 0) continue;

      const tile = getTile(board, x, y);
      if (!tile) continue;

      if (isProjectileLike) {
        if (x === originUnit.x && y === originUnit.y) continue;
        if (opts.strictLos === true) {
          const trace = traceProjectile(board, originUnit.x, originUnit.y, x, y, pierce, {
            visual: false,
            ignoreLowObstacle: Boolean(actionDef.ignoreLowObstacle),
            ignoreAllies: Boolean(actionDef.ignoreAllies),
            casterSide: getEffectiveSide(caster),
          });
          if (trace.impactX === x && trace.impactY === y) {
            result.add(keyOf(x, y));
          }
        } else {
          result.add(keyOf(x, y));
        }
      } else {
        if (
          delivery === "melee" &&
          tile.height === "high_wall" &&
          !terrainPierce
        ) {
          continue;
        }
        result.add(keyOf(x, y));
      }
    }
  }

  return result;
}

function computeAoeTiles(
  boardInput,
  originX,
  originY,
  targetX,
  targetY,
  aoeRadius = 0,
  aoeShape = "circle"
) {
  const board = resolveBoard(boardInput);
  if (!board) return [];

  const radius = Math.max(0, Math.floor(Number(aoeRadius) || 0));
  const shape = String(aoeShape || "circle").toLowerCase();
  const seen = new Set();
  const tiles = [];

  const addTile = (x, y) => {
    if (!inBounds(board, x, y)) return;
    const k = keyOf(x, y);
    if (seen.has(k)) return;
    seen.add(k);
    tiles.push({ x, y });
  };

  if (shape === "circle") {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (Math.abs(dx) + Math.abs(dy) <= radius) {
          addTile(targetX + dx, targetY + dy);
        }
      }
    }
    return tiles;
  }

  if (shape === "cross") {
    addTile(targetX, targetY);
    for (let step = 1; step <= radius; step++) {
      for (const dir of CARDINAL_DIRS) {
        addTile(targetX + dir.dx * step, targetY + dir.dy * step);
      }
    }
    return tiles;
  }

  if (shape === "line") {
    if (originX === targetX && originY === targetY) {
      addTile(targetX, targetY);
      return tiles;
    }
    const chebyshevToTarget = Math.max(
      Math.abs(targetX - originX),
      Math.abs(targetY - originY)
    );
    const lineLen = Math.max(1, radius, chebyshevToTarget);
    const ray = buildDirectionalRay(originX, originY, targetX, targetY, lineLen);
    for (let i = 1; i < ray.length; i++) {
      addTile(ray[i].x, ray[i].y);
    }
    return tiles;
  }

  if (shape === "cone") {
    const depth = Math.max(1, radius);
    let fx = targetX - originX;
    let fy = targetY - originY;
    const fLen = Math.hypot(fx, fy);
    if (fLen < 1e-6) {
      fx = 1;
      fy = 0;
    } else {
      fx /= fLen;
      fy /= fLen;
    }
    // 전방 90도 부채꼴 (중심선 기준 ±45도)
    const minCos = Math.cos(Math.PI / 4) - 1e-6;

    for (let dy = -depth; dy <= depth; dy++) {
      for (let dx = -depth; dx <= depth; dx++) {
        if (dx === 0 && dy === 0) continue;
        const dist = Math.hypot(dx, dy);
        if (dist > depth + 0.35) continue;
        const cosAngle = (dx * fx + dy * fy) / dist;
        if (cosAngle >= minCos) {
          addTile(originX + dx, originY + dy);
        }
      }
    }
    if (
      (targetX !== originX || targetY !== originY) &&
      euclidean(originX, originY, targetX, targetY) <= depth + 0.35
    ) {
      addTile(targetX, targetY);
    }
    return tiles;
  }

  // 알 수 없는 형태는 단일 목표 타일 반환
  addTile(targetX, targetY);
  return tiles;
}

// ============================================================================
// 5. C. 강제 이동 & 물리 기믹 풀세트
//    (순간이동 · 대쉬 · 돌진 · 끌어당김 · 밀치기)
// ============================================================================

function executeTeleport(
  boardInput,
  unitUid,
  destX,
  destY,
  options = {}
) {
  const board = resolveBoard(boardInput);
  const unit = getUnitByUid(board, unitUid);
  const { allowImmobile = false, onCollisionDamage = null } = options;

  if (!board || !unit || unit.isDead || unit.ridingVehicleUid) {
    return {
      ok: false,
      reason: "invalid_unit",
      from: null,
      to: { x: destX, y: destY },
      towEvents: [],
      collisions: [],
      logs: ["순간이동 대상이 유효하지 않습니다."],
    };
  }

  if (!allowImmobile && isUnitImmobile(unit)) {
    return {
      ok: false,
      reason: "immobile",
      from: { x: unit.x, y: unit.y },
      to: { x: destX, y: destY },
      towEvents: [],
      collisions: [],
      logs: [`${unit.name}은(는) 이동 불가 유닛입니다.`],
    };
  }

  if (!inBounds(board, destX, destY) || !canLandOnTile(board, unit, destX, destY)) {
    return {
      ok: false,
      reason: "invalid_destination",
      from: { x: unit.x, y: unit.y },
      to: { x: destX, y: destY },
      towEvents: [],
      collisions: [],
      logs: [`(${destX}, ${destY})로 순간이동할 수 없습니다.`],
    };
  }

  const from = { x: unit.x, y: unit.y };
  const dx = destX - from.x;
  const dy = destY - from.y;

  safeMoveUnit(board, unit, destX, destY);

  const mapAPI = getMapAPI();
  if (mapAPI && typeof mapAPI.showFloatingText === "function") {
    mapAPI.showFloatingText(destX, destY, "순간이동", "info");
  }

  const towEvents = processHookedTow(board, unit.uid, dx, dy, {
    onCollisionDamage,
  });
  const collisions = towEvents.flatMap((e) => e.collisions || []);

  safeRefreshBoard();

  return {
    ok: true,
    from,
    to: { x: destX, y: destY },
    towEvents,
    collisions,
    logs: [`${unit.name} 순간이동: (${from.x},${from.y}) → (${destX},${destY})`],
  };
}

function executeDash(
  boardInput,
  unitUid,
  dirOrTargetX,
  dirOrTargetY,
  options = {}
) {
  const board = resolveBoard(boardInput);
  const unit = getUnitByUid(board, unitUid);
  const {
    maxDist = 4,
    isDirection = false,
    color = "#38bdf8",
    onCollisionDamage = null,
  } = options;

  if (!board || !unit || unit.isDead || unit.ridingVehicleUid || isUnitImmobile(unit)) {
    return {
      ok: false,
      reason: "invalid_unit",
      from: unit ? { x: unit.x, y: unit.y } : null,
      to: unit ? { x: unit.x, y: unit.y } : null,
      movedDist: 0,
      path: [],
      stoppedBy: "invalid",
      towEvents: [],
      collisions: [],
      logs: ["대쉬를 실행할 수 없습니다."],
    };
  }

  const from = { x: unit.x, y: unit.y };
  const targetX = isDirection ? from.x + dirOrTargetX * maxDist : dirOrTargetX;
  const targetY = isDirection ? from.y + dirOrTargetY * maxDist : dirOrTargetY;

  const ray = buildDirectionalRay(from.x, from.y, targetX, targetY, maxDist);
  const path = [{ x: from.x, y: from.y }];
  let lastLandable = { x: from.x, y: from.y };
  let stoppedBy = null;
  let blockerUid = null;

  for (let i = 1; i < ray.length; i++) {
    const { x: cx, y: cy } = ray[i];
    if (!inBounds(board, cx, cy)) {
      stoppedBy = "bounds";
      break;
    }

    const tile = getTile(board, cx, cy);
    if (!tile || !canPassTerrainHeight(unit.moveTrait, tile.height)) {
      stoppedBy = "wall";
      break;
    }

    const occ = getUnitAt(board, cx, cy);
    if (occ && occ.uid !== unit.uid) {
      stoppedBy = "unit";
      blockerUid = occ.uid;
      break;
    }

    path.push({ x: cx, y: cy });
    if (canLandOnTile(board, unit, cx, cy)) {
      lastLandable = { x: cx, y: cy };
    }
  }

  const dx = lastLandable.x - from.x;
  const dy = lastLandable.y - from.y;
  const movedDist = manhattan(from.x, from.y, lastLandable.x, lastLandable.y);

  if (movedDist > 0) {
    safeMoveUnit(board, unit, lastLandable.x, lastLandable.y);
    const mapAPI = getMapAPI();
    if (mapAPI && typeof mapAPI.flashProjectile === "function") {
      mapAPI.flashProjectile({
        fromX: from.x,
        fromY: from.y,
        toX: lastLandable.x,
        toY: lastLandable.y,
        color,
        pierce: false,
      });
    }
  }

  const towEvents =
    movedDist > 0
      ? processHookedTow(board, unit.uid, dx, dy, { onCollisionDamage })
      : [];
  const collisions = towEvents.flatMap((e) => e.collisions || []);

  safeRefreshBoard();

  return {
    ok: true,
    from,
    to: lastLandable,
    movedDist,
    path,
    stoppedBy,
    blockerUid,
    towEvents,
    collisions,
    logs: [
      `${unit.name} 대쉬: (${from.x},${from.y}) → (${lastLandable.x},${lastLandable.y})`,
    ],
  };
}

function executeCharge(
  boardInput,
  unitUid,
  targetX,
  targetY,
  options = {}
) {
  const board = resolveBoard(boardInput);
  const unit = getUnitByUid(board, unitUid);
  const {
    maxDist = 5,
    selfHpPct = 15,
    wallSlamDamage = 20,
    color = "#f97316",
    onCollisionDamage = null,
    onChargeDamage = null,
  } = options;

  if (!board || !unit || unit.isDead || unit.ridingVehicleUid || isUnitImmobile(unit)) {
    return {
      ok: false,
      reason: "invalid_unit",
      from: unit ? { x: unit.x, y: unit.y } : null,
      to: unit ? { x: unit.x, y: unit.y } : null,
      path: [],
      hitUnits: [],
      chargeHits: [],
      collisions: [],
      towEvents: [],
      logs: ["돌진을 실행할 수 없습니다."],
    };
  }

  const from = { x: unit.x, y: unit.y };
  const ray = buildDirectionalRay(from.x, from.y, targetX, targetY, maxDist);
  const maxHp = Number(unit.stats?.maxHp) || Number(unit.stats?.hp) || 100;
  const chargeDamage = Math.max(1, Math.round(maxHp * (Number(selfHpPct) / 100)));

  const path = [{ x: from.x, y: from.y }];
  const hitUnitSet = new Set();
  const hitUnits = [];
  const chargeHits = [];
  const collisions = [];
  const logs = [];
  let stoppedBy = null;

  const mapAPI = getMapAPI();

  const recordChargeHit = (victim) => {
    if (!victim || hitUnitSet.has(victim.uid)) return;
    hitUnitSet.add(victim.uid);
    hitUnits.push(victim);
    const hitEvent = {
      victimUid: victim.uid,
      attackerUid: unit.uid,
      damage: chargeDamage,
      selfHpPct,
      x: victim.x,
      y: victim.y,
    };
    chargeHits.push(hitEvent);
    if (mapAPI && typeof mapAPI.showFloatingText === "function") {
      mapAPI.showFloatingText(victim.x, victim.y, `-${chargeDamage}`, "damage");
    }
    if (typeof onChargeDamage === "function") {
      onChargeDamage(hitEvent);
    }
  };

  // 돌진 상태 플래그 ON (종속 스킬카드 only_while_charging 판정용)
  unit.isCharging = true;

  try {
    for (let i = 1; i < ray.length; i++) {
      const nextPos = ray[i];
      const stepDx = nextPos.x - unit.x;
      const stepDy = nextPos.y - unit.y;

      if (!inBounds(board, nextPos.x, nextPos.y)) {
        stoppedBy = "bounds";
        break;
      }

      const nextTile = getTile(board, nextPos.x, nextPos.y);
      if (!nextTile || !canPassTerrainHeight(unit.moveTrait, nextTile.height)) {
        stoppedBy = "wall";
        break;
      }

      const firstOcc = getUnitAt(board, nextPos.x, nextPos.y);

      if (!firstOcc) {
        safeMoveUnit(board, unit, nextPos.x, nextPos.y);
        path.push({ x: unit.x, y: unit.y });
        continue;
      }

      // 경로상 유닛(들)을 돌진 방향으로 밀어내는 체인 수집
      const pushChain = [];
      let scanX = nextPos.x;
      let scanY = nextPos.y;
      let blockedReason = null;
      let blockerUnit = null;

      while (true) {
        const occ = getUnitAt(board, scanX, scanY);
        if (!occ) break;
        if (isUnitImmobile(occ)) {
          recordChargeHit(occ);
          blockedReason = "unit";
          blockerUnit = occ;
          break;
        }
        pushChain.push(occ);
        recordChargeHit(occ);

        scanX += stepDx;
        scanY += stepDy;

        if (!inBounds(board, scanX, scanY)) {
          blockedReason = "wall";
          break;
        }
        const aheadTile = getTile(board, scanX, scanY);
        if (!aheadTile || !canPassTerrainHeight(occ.moveTrait, aheadTile.height)) {
          blockedReason = "wall";
          break;
        }
      }

      if (blockedReason) {
        // 더 이상 밀 수 없으므로 최전방 피격 유닛(및 충돌 상대)에 벽꿍 발생
        if (pushChain.length > 0) {
          const frontVictim = pushChain[pushChain.length - 1];
          emitWallSlam(
            collisions,
            {
              victimUid: frontVictim.uid,
              colliderType: blockedReason,
              colliderUid: blockerUnit ? blockerUnit.uid : null,
              wallSlamDamage,
              x: frontVictim.x,
              y: frontVictim.y,
            },
            onCollisionDamage
          );
          if (blockerUnit) {
            emitWallSlam(
              collisions,
              {
                victimUid: blockerUnit.uid,
                colliderType: "unit",
                colliderUid: frontVictim.uid,
                wallSlamDamage,
                x: blockerUnit.x,
                y: blockerUnit.y,
              },
              onCollisionDamage
            );
          }
        } else if (blockerUnit) {
          // 이동 불가 건물 등에 직접 돌진 충돌
          emitWallSlam(
            collisions,
            {
              victimUid: blockerUnit.uid,
              colliderType: "unit",
              colliderUid: unit.uid,
              wallSlamDamage,
              x: blockerUnit.x,
              y: blockerUnit.y,
            },
            onCollisionDamage
          );
        }
        stoppedBy = blockedReason;
        break;
      }

      // 앞쪽 유닛부터 역순으로 1칸씩 밀어냄 (좌표 겹침 방지)
      for (let j = pushChain.length - 1; j >= 0; j--) {
        const pushed = pushChain[j];
        safeMoveUnit(board, pushed, pushed.x + stepDx, pushed.y + stepDy);
      }
      safeMoveUnit(board, unit, nextPos.x, nextPos.y);
      path.push({ x: unit.x, y: unit.y });
    }
  } finally {
    unit.isCharging = false;
  }

  const dx = unit.x - from.x;
  const dy = unit.y - from.y;
  const movedDist = manhattan(from.x, from.y, unit.x, unit.y);

  if (movedDist > 0 && mapAPI && typeof mapAPI.flashProjectile === "function") {
    mapAPI.flashProjectile({
      fromX: from.x,
      fromY: from.y,
      toX: unit.x,
      toY: unit.y,
      color,
      pierce: true,
    });
  }

  const towEvents =
    movedDist > 0
      ? processHookedTow(board, unit.uid, dx, dy, { onCollisionDamage })
      : [];
  for (const te of towEvents) {
    if (te.collisions && te.collisions.length > 0) {
      collisions.push(...te.collisions);
    }
  }

  logs.push(
    `${unit.name} 돌진: (${from.x},${from.y}) → (${unit.x},${unit.y}), 피격 ${hitUnits.length}명, 충돌 ${collisions.length}건`
  );

  safeRefreshBoard();

  return {
    ok: true,
    from,
    to: { x: unit.x, y: unit.y },
    movedDist,
    path,
    stoppedBy,
    hitUnits,
    chargeHits,
    collisions,
    towEvents,
    logs,
  };
}

function executePull(
  boardInput,
  casterUid,
  targetUidsOrNull,
  options = {}
) {
  const board = resolveBoard(boardInput);
  const caster = getUnitByUid(board, casterUid);
  const {
    pullRange = 5,
    pullDist = 2,
    targetClasses = [],
    wallSlamDamage = 15,
    onCollisionDamage = null,
  } = options;

  if (!board || !caster || caster.isDead) {
    return {
      ok: false,
      reason: "caster_not_found",
      pulledUnits: [],
      collisions: [],
      logs: ["끌어당김 시전자를 찾을 수 없습니다."],
    };
  }

  let targets = [];
  if (Array.isArray(targetUidsOrNull) && targetUidsOrNull.length > 0) {
    for (const uid of targetUidsOrNull) {
      const u = getUnitByUid(board, uid);
      if (u && !u.isDead && !u.ridingVehicleUid && !isUnitImmobile(u) && u.uid !== caster.uid) {
        targets.push(u);
      }
    }
  } else {
    const classFilter = Array.isArray(targetClasses) ? targetClasses : [];
    targets = (board.units || []).filter((u) => {
      if (!u || u.isDead || u.ridingVehicleUid || u.uid === caster.uid) return false;
      if (!isEnemy(caster, u)) return false;
      if (isUnitImmobile(u)) return false;
      if (classFilter.length > 0 && !classFilter.includes(u.unitClass)) return false;
      return manhattan(caster.x, caster.y, u.x, u.y) <= pullRange;
    });
  }

  // 시전자와 가까운 대상부터 끌어당겨 뒤쪽 대상의 경로 확보
  targets.sort(
    (a, b) =>
      manhattan(caster.x, caster.y, a.x, a.y) -
      manhattan(caster.x, caster.y, b.x, b.y)
  );

  const pulledUnits = [];
  const collisions = [];
  const logs = [];
  const stepsLimit = Math.max(1, Math.floor(Number(pullDist) || 1));

  for (const target of targets) {
    const from = { x: target.x, y: target.y };
    let movedDist = 0;

    for (let step = 0; step < stepsLimit; step++) {
      if (manhattan(caster.x, caster.y, target.x, target.y) <= 1) break;

      const line = getBresenhamLine(target.x, target.y, caster.x, caster.y);
      if (line.length < 2) break;
      const next = line[1];

      if (next.x === caster.x && next.y === caster.y) break;

      const check = canForcedMoveEnterTile(board, target, next.x, next.y);
      if (!check.ok) {
        emitWallSlam(
          collisions,
          {
            victimUid: target.uid,
            colliderType: check.colliderType,
            colliderUid: check.colliderUid,
            wallSlamDamage,
            x: target.x,
            y: target.y,
          },
          onCollisionDamage
        );
        if (check.colliderType === "unit" && check.colliderUid) {
          const occ = getUnitByUid(board, check.colliderUid);
          if (occ) {
            emitWallSlam(
              collisions,
              {
                victimUid: occ.uid,
                colliderType: "unit",
                colliderUid: target.uid,
                wallSlamDamage,
                x: occ.x,
                y: occ.y,
              },
              onCollisionDamage
            );
          }
        }
        break;
      }

      safeMoveUnit(board, target, next.x, next.y);
      movedDist++;
    }

    if (movedDist > 0) {
      const towEvents = processHookedTow(
        board,
        target.uid,
        target.x - from.x,
        target.y - from.y,
        { onCollisionDamage }
      );
      for (const te of towEvents) {
        if (te.collisions) collisions.push(...te.collisions);
      }
      logs.push(
        `${target.name} 끌어당김: (${from.x},${from.y}) → (${target.x},${target.y})`
      );
    }

    pulledUnits.push({
      uid: target.uid,
      from,
      to: { x: target.x, y: target.y },
      movedDist,
    });
  }

  safeRefreshBoard();

  return {
    ok: true,
    pulledUnits,
    collisions,
    logs,
  };
}

function executeKnockback(
  boardInput,
  originX,
  originY,
  targetUid,
  options = {}
) {
  const board = resolveBoard(boardInput);
  const target = getUnitByUid(board, targetUid);
  const {
    dist = 2,
    wallSlamDamage = 20,
    onCollisionDamage = null,
  } = options;

  if (!board || !target || target.isDead || target.ridingVehicleUid) {
    return {
      ok: false,
      reason: "invalid_target",
      from: null,
      to: null,
      movedDist: 0,
      path: [],
      collisions: [],
      logs: ["밀치기 대상이 유효하지 않습니다."],
    };
  }

  const from = { x: target.x, y: target.y };

  if (isUnitImmobile(target)) {
    return {
      ok: false,
      reason: "immobile",
      from,
      to: from,
      movedDist: 0,
      path: [from],
      collisions: [],
      logs: [`${target.name}은(는) 밀쳐지지 않습니다.`],
    };
  }

  const awayDx = target.x - originX;
  const awayDy = target.y - originY;
  if (awayDx === 0 && awayDy === 0) {
    return {
      ok: false,
      reason: "same_origin",
      from,
      to: from,
      movedDist: 0,
      path: [from],
      collisions: [],
      logs: ["밀치기 기준점과 대상 좌표가 같습니다."],
    };
  }

  const steps = Math.max(1, Math.floor(Number(dist) || 1));
  const ray = buildDirectionalRay(
    target.x,
    target.y,
    target.x + awayDx,
    target.y + awayDy,
    steps
  );

  const path = [{ x: from.x, y: from.y }];
  const collisions = [];
  let movedDist = 0;

  for (let i = 1; i < ray.length; i++) {
    const next = ray[i];
    const check = canForcedMoveEnterTile(board, target, next.x, next.y);

    if (!check.ok) {
      emitWallSlam(
        collisions,
        {
          victimUid: target.uid,
          colliderType: check.colliderType,
          colliderUid: check.colliderUid,
          wallSlamDamage,
          x: target.x,
          y: target.y,
        },
        onCollisionDamage
      );

      if (check.colliderType === "unit" && check.colliderUid) {
        const occ = getUnitByUid(board, check.colliderUid);
        if (occ) {
          emitWallSlam(
            collisions,
            {
              victimUid: occ.uid,
              colliderType: "unit",
              colliderUid: target.uid,
              wallSlamDamage,
              x: occ.x,
              y: occ.y,
            },
            onCollisionDamage
          );
        }
      }
      break;
    }

    safeMoveUnit(board, target, next.x, next.y);
    path.push({ x: target.x, y: target.y });
    movedDist++;
  }

  if (movedDist > 0) {
    const towEvents = processHookedTow(
      board,
      target.uid,
      target.x - from.x,
      target.y - from.y,
      { onCollisionDamage }
    );
    for (const te of towEvents) {
      if (te.collisions) collisions.push(...te.collisions);
    }
  }

  safeRefreshBoard();

  return {
    ok: true,
    from,
    to: { x: target.x, y: target.y },
    movedDist,
    path,
    collisions,
    logs: [
      `${target.name} 밀치기: (${from.x},${from.y}) → (${target.x},${target.y}), 충돌 ${collisions.length}건`,
    ],
  };
}

// ============================================================================
// 6. D. 후킹 (Hooking — N턴 지속 강제 견인 시스템)
// ============================================================================

function ensureHookLinks(board) {
  if (!board) return [];
  if (!Array.isArray(board.hookLinks)) {
    board.hookLinks = [];
  }
  return board.hookLinks;
}

function syncHookLinksOverlay(board) {
  const links = ensureHookLinks(board);
  const mapAPI = getMapAPI();
  if (mapAPI && typeof mapAPI.setHookLinks === "function") {
    mapAPI.setHookLinks(links.map((l) => ({ ...l })));
  }
}

function createHookLink(
  boardInput,
  casterUid,
  targetUid,
  options = {}
) {
  const board = resolveBoard(boardInput);
  const caster = getUnitByUid(board, casterUid);
  const target = getUnitByUid(board, targetUid);
  const { duration = 2, wallSlamDamage = 20 } = options;

  if (
    !board ||
    !caster ||
    !target ||
    caster.isDead ||
    target.isDead ||
    caster.uid === target.uid
  ) {
    return {
      ok: false,
      reason: "invalid_hook_target",
      link: null,
      hookLinks: ensureHookLinks(board),
    };
  }

  const links = ensureHookLinks(board);
  const turns = Math.max(1, Math.floor(Number(duration) || 2));
  const rawSlam = options.wallSlamDamage;
  const slamDmg = rawSlam === undefined || rawSlam === null || rawSlam === "" ? 0 : Math.max(0, Number(rawSlam) || 0);
  const persistOnOtherSkill = options.persistOnOtherSkill !== false;

  let existing = links.find(
    (l) => l.fromUid === caster.uid && l.toUid === target.uid
  );

  if (existing) {
    existing.turnsLeft = Math.max(existing.turnsLeft, turns);
    existing.wallSlamDamage = slamDmg;
    existing.mode = "follow_target";
    existing.persistOnOtherSkill = persistOnOtherSkill;
  } else {
    existing = {
      id: `hook_${Date.now()}_${_uidSeq++}`,
      fromUid: caster.uid,
      toUid: target.uid,
      turnsLeft: turns,
      wallSlamDamage: slamDmg,
      mode: "follow_target",
      persistOnOtherSkill,
    };
    links.push(existing);
  }

  const mapAPI = getMapAPI();
  if (mapAPI && typeof mapAPI.showFloatingText === "function") {
    mapAPI.showFloatingText(target.x, target.y, "후킹 추적!", "cc");
  }
  syncHookLinksOverlay(board);

  return {
    ok: true,
    link: existing,
    hookLinks: links,
  };
}

function hasNonChargeImmobile(unit) {
  if (!unit) return false;
  if (unit.unitClass === "building" || unit.isBuilding || unit.building?.isBuilding) return true;
  if (unit.immobilized || unit.movement?.canMove === false) return true;
  const statuses = Array.isArray(unit.statuses) ? unit.statuses : [];
  return statuses.some(
    (st) =>
      st &&
      st.type === "cc" &&
      (st.ccType === "stagger" || st.ccType === "chain") &&
      !st.fromCharge &&
      Number(st.remainingTurns ?? st.turnsLeft ?? 1) > 0
  );
}

function processHookedTow(
  boardInput,
  movedUid,
  dx,
  dy,
  options = {}
) {
  const board = resolveBoard(boardInput);
  if (!board) return [];

  const { onCollisionDamage = null, _visited = null } = options;
  const visited = _visited || new Set([movedUid]);
  const links = ensureHookLinks(board);

  if (dx === 0 && dy === 0) {
    syncHookLinksOverlay(board);
    return [];
  }

  // 후킹 규칙: 적(toUid)이 이동한 거리(dx, dy)만큼 후킹 시전자(fromUid)가 그대로 따라 이동한다.
  const activeLinks = links.filter((l) => l.toUid === movedUid);
  const towEvents = [];

  for (const link of activeLinks) {
    const follower = getUnitByUid(board, link.fromUid);
    const followerBlocked =
      link.persistOnOtherSkill !== false
        ? hasNonChargeImmobile(follower)
        : isUnitImmobile(follower);
    if (
      !follower ||
      follower.isDead ||
      follower.ridingVehicleUid ||
      followerBlocked ||
      visited.has(follower.uid)
    ) {
      continue;
    }

    visited.add(follower.uid);
    const from = { x: follower.x, y: follower.y };
    const destX = from.x + dx;
    const destY = from.y + dy;
    const line = getBresenhamLine(from.x, from.y, destX, destY);

    const collisions = [];
    let movedDist = 0;
    const slamDmg = Math.max(0, Number(link.wallSlamDamage ?? 0));

    for (let i = 1; i < line.length; i++) {
      const next = line[i];
      const check = canForcedMoveEnterTile(board, follower, next.x, next.y);

      if (!check.ok) {
        if (slamDmg > 0) {
          emitWallSlam(
            collisions,
            {
              victimUid: follower.uid,
              colliderType: check.colliderType,
              colliderUid: check.colliderUid,
              wallSlamDamage: slamDmg,
              x: follower.x,
              y: follower.y,
            },
            onCollisionDamage
          );

          if (check.colliderType === "unit" && check.colliderUid) {
            const occ = getUnitByUid(board, check.colliderUid);
            if (occ) {
              emitWallSlam(
                collisions,
                {
                  victimUid: occ.uid,
                  colliderType: "unit",
                  colliderUid: follower.uid,
                  wallSlamDamage: slamDmg,
                  x: occ.x,
                  y: occ.y,
                },
                onCollisionDamage
              );
            }
          }
        }
        break;
      }

      safeMoveUnit(board, follower, next.x, next.y);
      movedDist++;
    }

    // 연쇄 후킹 추적 처리 (A가 B를 추적하고, B가 C를 추적하는 경우)
    if (movedDist > 0) {
      const nested = processHookedTow(
        board,
        follower.uid,
        follower.x - from.x,
        follower.y - from.y,
        { onCollisionDamage, _visited: visited }
      );
      for (const nt of nested) {
        towEvents.push(nt);
      }
    }

    towEvents.push({
      linkId: link.id,
      fromUid: follower.uid,
      targetUid: movedUid,
      targetName: follower.name,
      followerUid: follower.uid,
      followerName: follower.name,
      from,
      to: { x: follower.x, y: follower.y },
      movedDist,
      collisions,
    });
  }

  syncHookLinksOverlay(board);
  return towEvents;
}

function tickHookLinks(boardInput, endedSide = null) {
  const board = resolveBoard(boardInput);
  if (!board) return { remaining: [], expired: [] };

  const links = ensureHookLinks(board);
  const remaining = [];
  const expired = [];

  for (const link of links) {
    const caster = getUnitByUid(board, link.fromUid);
    const target = getUnitByUid(board, link.toUid);

    if (!caster || !target || caster.isDead || target.isDead) {
      expired.push(link);
      continue;
    }

    if (endedSide === null || getEffectiveSide(caster) === endedSide) {
      link.turnsLeft = (Number(link.turnsLeft) || 1) - 1;
    }

    if (link.turnsLeft <= 0) {
      expired.push(link);
    } else {
      remaining.push(link);
    }
  }

  board.hookLinks = remaining;
  syncHookLinksOverlay(board);
  return { remaining, expired };
}

function breakHookLinksForUnit(boardInput, uid) {
  const board = resolveBoard(boardInput);
  if (!board || !uid) return { removed: [], remaining: [] };

  const links = ensureHookLinks(board);
  const removed = [];
  const remaining = [];

  for (const link of links) {
    if (link.fromUid === uid || link.toUid === uid) {
      removed.push(link);
    } else {
      remaining.push(link);
    }
  }

  board.hookLinks = remaining;
  syncHookLinksOverlay(board);
  return { removed, remaining };
}

function breakNonPersistentHooksForCaster(boardInput, casterUid) {
  const board = resolveBoard(boardInput);
  if (!board || !casterUid) return { removed: [], remaining: [] };

  const links = ensureHookLinks(board);
  const removed = [];
  const remaining = [];

  for (const link of links) {
    if (link.fromUid === casterUid && link.persistOnOtherSkill === false) {
      removed.push(link);
    } else {
      remaining.push(link);
    }
  }

  board.hookLinks = remaining;
  syncHookLinksOverlay(board);
  return { removed, remaining };
}

// ============================================================================
// 7. E. 종속 스킬 카드, 탈것(Vehicle), 전투 건물(Building) 특수 유닛 제어
// ============================================================================

function summonSkillCard(boardInput, ownerUid, skillCardDef = {}, x, y) {
  const board = resolveBoard(boardInput);
  const owner = getUnitByUid(board, ownerUid);

  if (!board || !owner || owner.isDead) {
    return { ok: false, reason: "owner_not_found", unit: null };
  }
  if (!inBounds(board, x, y) || getUnitAt(board, x, y)) {
    return { ok: false, reason: "tile_occupied_or_oob", unit: null };
  }

  const schema = getCardSchema();
  const normalized =
    schema && typeof schema.createDefaultSkillCard === "function"
      ? schema.createDefaultSkillCard(skillCardDef)
      : { ...skillCardDef };

  const hasStats = normalized.hasStats !== false;
  const maxHp = hasStats ? Math.max(1, Number(normalized.stats?.maxHp ?? normalized.stats?.hp ?? 40)) : 1;
  const startHp = hasStats ? Math.max(1, Number(normalized.stats?.hp ?? maxHp)) : 1;
  const separateAp = Number(
    normalized.separateAp ?? normalized.maxSeparateAp ?? 2
  );

  const summoned = {
    ...normalized,
    uid: `skill_${owner.uid}_${Date.now()}_${_uidSeq++}`,
    side: owner.side,
    controlSide: owner.controlSide || owner.side,
    x,
    y,
    name: normalized.name || `${owner.name}의 스킬카드`,
    unitClass: normalized.unitClass || "supporter",
    hasStats,
    stats: {
      hp: startHp,
      maxHp,
      atk: Number(normalized.stats?.atk ?? (hasStats ? 15 : 0)),
      def: hasStats ? Number(normalized.stats?.def ?? 5) : 0,
      speed: Number(normalized.stats?.speed ?? 3),
    },
    hp: startHp,
    maxHp,
    armor: hasStats ? Number(normalized.armor ?? 0) : 0,
    maxArmor: hasStats ? Number(normalized.maxArmor ?? normalized.armor ?? 0) : 0,
    resistPct: hasStats ? Number(normalized.resistPct ?? 0) : 0,
    radiation: hasStats ? Number(normalized.radiation ?? 0) : 0,
    moveRange: Number(normalized.moveRange ?? 2),
    moveTrait: normalized.moveTrait || "ground",
    vision: Number(normalized.vision ?? 3),
    isSkillCard: true,
    ownerUid: owner.uid,
    isDead: false,
    statuses: Array.isArray(normalized.statuses) ? [...normalized.statuses] : [],
    costMode: normalized.costMode || "share_owner_ap",
    separateAp,
    maxSeparateAp: Number(normalized.maxSeparateAp ?? separateAp),
    oneTimeUsed: false,
    vulnerability: {
      canBeStunned: hasStats ? normalized.vulnerability?.canBeStunned !== false : false,
      inflictsStun: Boolean(normalized.vulnerability?.inflictsStun),
      damageCondition: hasStats ? normalized.vulnerability?.damageCondition || "always" : "invulnerable",
    },
    mountedByUid: null,
    ridingVehicleUid: null,
  };

  if (!canLandOnTile(board, summoned, x, y)) {
    return { ok: false, reason: "invalid_terrain", unit: null };
  }

  const mapAPI = getMapAPI();
  if (mapAPI && typeof mapAPI.placeUnit === "function") {
    const res = mapAPI.placeUnit(summoned, x, y);
    if (res && res.ok === false) {
      return { ok: false, reason: res.reason || "place_failed", unit: null };
    }
  } else {
    if (!Array.isArray(board.units)) board.units = [];
    board.units.push(summoned);
  }

  if (mapAPI && typeof mapAPI.showFloatingText === "function") {
    mapAPI.showFloatingText(x, y, `${summoned.name} 소환`, "info");
  }
  safeRefreshBoard();

  return { ok: true, unit: summoned };
}

function getSkillCardActionCost(skillCard, baseApCost = 1) {
  const baseCost = Math.max(0, Number(baseApCost) || 0);
  if (!skillCard || !skillCard.isSkillCard) {
    return {
      mode: "normal",
      sharedApCost: baseCost,
      separateApCost: 0,
      consumeOneTime: false,
      canUse: true,
    };
  }

  const mode = skillCard.costMode || "skill_card_self";

  if (mode === "one_time_free") {
    if (skillCard.oneTimeUsed) {
      return {
        mode,
        sharedApCost: 0,
        separateApCost: 0,
        consumeOneTime: false,
        canUse: false,
        reason: "one_time_already_used",
      };
    }
    return {
      mode,
      sharedApCost: 0,
      separateApCost: 0,
      consumeOneTime: true,
      canUse: true,
    };
  }

  if (mode === "separate") {
    const curSep = Math.max(0, Number(skillCard.separateAp ?? 0));
    const canUse = curSep >= baseCost;
    return {
      mode,
      sharedApCost: 0,
      separateApCost: baseCost,
      currentSeparateAp: curSep,
      consumeOneTime: false,
      canUse,
      ...(canUse ? {} : { reason: "insufficient_separate_ap" }),
    };
  }

  return {
    mode: "skill_card_self",
    sharedApCost: 0,
    separateApCost: 0,
    consumeOneTime: false,
    canUse: true,
  };
}

function isSkillCardVulnerable(skillCard, attackContext = {}) {
  if (!skillCard) {
    return {
      canTakeDamage: false,
      canBeStunned: false,
      inflictsStun: false,
      condition: "invalid",
    };
  }

  if (skillCard.hasStats === false) {
    return {
      canTakeDamage: false,
      canBeStunned: false,
      inflictsStun: Boolean(skillCard.vulnerability?.inflictsStun),
      condition: "no_stats_invulnerable",
    };
  }

  const vuln = skillCard.vulnerability || {};
  const condition = vuln.damageCondition || "always";
  const canBeStunned = vuln.canBeStunned !== false;
  const inflictsStun = Boolean(vuln.inflictsStun);

  let canTakeDamage = true;
  if (condition === "invulnerable") {
    canTakeDamage = false;
  } else if (condition === "only_while_charging") {
    canTakeDamage = Boolean(skillCard.isCharging || skillCard.chargingState || attackContext.isCharging);
  } else if (condition === "only_when_stunned") {
    canTakeDamage = Boolean(
      hasStatus(skillCard, ["stun", "stagger"]) || attackContext.isStunned
    );
  }

  return {
    canTakeDamage,
    canBeStunned,
    inflictsStun,
    condition,
  };
}

function cleanupSkillCardsByOwner(boardInput, ownerUid, options = {}) {
  const board = resolveBoard(boardInput);
  if (!board || !ownerUid) return { ok: false, removedUids: [] };

  const { toGraveyard = true } = options;
  const mapAPI = getMapAPI();
  const targets = (board.units || []).filter(
    (u) => u && !u.isDead && u.isSkillCard && u.ownerUid === ownerUid
  );

  const removedUids = [];
  for (const sc of targets) {
    breakHookLinksForUnit(board, sc.uid);
    if (mapAPI && typeof mapAPI.removeUnit === "function") {
      mapAPI.removeUnit(sc.uid, toGraveyard);
    } else {
      sc.isDead = true;
      if (toGraveyard && Array.isArray(board.graveyard)) {
        board.graveyard.push(sc);
      }
    }
    removedUids.push(sc.uid);
  }

  if (removedUids.length > 0) {
    safeRefreshBoard();
  }

  return { ok: true, removedUids };
}

function boardVehicle(boardInput, passengerUid, vehicleUid) {
  const board = resolveBoard(boardInput);
  const passenger = getUnitByUid(board, passengerUid);
  const vehicle = getUnitByUid(board, vehicleUid);

  if (!board || !passenger || !vehicle || passenger.isDead || vehicle.isDead) {
    return { ok: false, reason: "unit_not_found" };
  }
  if (vehicle.unitClass !== "vehicle") {
    return { ok: false, reason: "not_a_vehicle" };
  }
  if (!isAlly(passenger, vehicle)) {
    return { ok: false, reason: "not_ally" };
  }
  if (
    passenger.uid === vehicle.uid ||
    passenger.ridingVehicleUid ||
    ["building", "titan", "vehicle"].includes(passenger.unitClass) ||
    isUnitImmobile(passenger)
  ) {
    return { ok: false, reason: "passenger_ineligible" };
  }
  if (manhattan(passenger.x, passenger.y, vehicle.x, vehicle.y) !== 1) {
    return { ok: false, reason: "not_adjacent" };
  }

  if (!Array.isArray(vehicle.passengers)) {
    vehicle.passengers = [];
  }
  const cap = Math.max(
    1,
    Number(vehicle.vehicle?.passengerCap ?? vehicle.passengerCap ?? 2)
  );
  if (vehicle.passengers.length >= cap) {
    return { ok: false, reason: "vehicle_full" };
  }

  // 탑승자는 보드 위 직접 위치에서 숨기고 탈것 좌표에 종속
  breakHookLinksForUnit(board, passenger.uid);
  passenger.ridingVehicleUid = vehicle.uid;
  passenger.x = vehicle.x;
  passenger.y = vehicle.y;
  if (!vehicle.passengers.includes(passenger.uid)) {
    vehicle.passengers.push(passenger.uid);
  }
  if (!vehicle.mountedByUid) {
    vehicle.mountedByUid = passenger.uid;
  }

  const mapAPI = getMapAPI();
  if (mapAPI && typeof mapAPI.showFloatingText === "function") {
    mapAPI.showFloatingText(vehicle.x, vehicle.y, `${passenger.name} 탑승`, "info");
  }
  safeRefreshBoard();

  return {
    ok: true,
    vehicleUid: vehicle.uid,
    passengerUid: passenger.uid,
    passengers: [...vehicle.passengers],
  };
}

function disembarkVehicle(boardInput, vehicleUid, passengerUid, destX, destY) {
  const board = resolveBoard(boardInput);
  const vehicle = getUnitByUid(board, vehicleUid);
  const passenger = getUnitByUid(board, passengerUid);

  if (!board || !vehicle || !passenger || passenger.isDead) {
    return { ok: false, reason: "unit_not_found" };
  }
  if (
    !Array.isArray(vehicle.passengers) ||
    !vehicle.passengers.includes(passenger.uid) ||
    passenger.ridingVehicleUid !== vehicle.uid
  ) {
    return { ok: false, reason: "not_riding_vehicle" };
  }
  if (manhattan(vehicle.x, vehicle.y, destX, destY) !== 1) {
    return { ok: false, reason: "not_adjacent" };
  }
  if (!inBounds(board, destX, destY) || !canLandOnTile(board, passenger, destX, destY)) {
    return { ok: false, reason: "invalid_disembark_tile" };
  }

  vehicle.passengers = vehicle.passengers.filter((uid) => uid !== passenger.uid);
  if (vehicle.mountedByUid === passenger.uid) {
    vehicle.mountedByUid = vehicle.passengers[0] || null;
  }
  passenger.ridingVehicleUid = null;

  const mapAPI = getMapAPI();
  if (mapAPI && typeof mapAPI.placeUnit === "function") {
    const alreadyInUnits = Array.isArray(board.units) && board.units.some((u) => u && u.uid === passenger.uid);
    if (alreadyInUnits && typeof mapAPI.moveUnitOnBoard === "function") {
      mapAPI.moveUnitOnBoard(passenger.uid, destX, destY);
    } else {
      mapAPI.placeUnit(passenger, destX, destY);
    }
  }
  passenger.x = destX;
  passenger.y = destY;

  if (mapAPI && typeof mapAPI.showFloatingText === "function") {
    mapAPI.showFloatingText(destX, destY, `${passenger.name} 하차`, "info");
  }
  safeRefreshBoard();

  return {
    ok: true,
    vehicleUid: vehicle.uid,
    passengerUid: passenger.uid,
    to: { x: destX, y: destY },
    remainingPassengers: [...vehicle.passengers],
  };
}

function findNearestEmptyTile(board, unit, originX, originY, maxRadius = 3) {
  for (let r = 1; r <= maxRadius; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const nx = originX + dx;
        const ny = originY + dy;
        if (inBounds(board, nx, ny) && canLandOnTile(board, unit, nx, ny)) {
          return { x: nx, y: ny };
        }
      }
    }
  }
  return null;
}

function handleVehicleDestroyed(boardInput, vehicleUid, options = {}) {
  const board = resolveBoard(boardInput);
  const vehicle = getUnitByUid(board, vehicleUid);
  const { ejectDamage = 15, onCollisionDamage = null } = options;

  if (!board || !vehicle) {
    return { ok: false, vehicleUid, ejected: [], damageEvents: [] };
  }

  const passengerUids = Array.isArray(vehicle.passengers)
    ? [...vehicle.passengers]
    : [];
  vehicle.passengers = [];
  vehicle.mountedByUid = null;

  breakHookLinksForUnit(board, vehicle.uid);

  const ejected = [];
  const damageEvents = [];
  const mapAPI = getMapAPI();

  for (const pUid of passengerUids) {
    const passenger = getUnitByUid(board, pUid);
    if (!passenger || passenger.isDead) continue;

    passenger.ridingVehicleUid = null;
    const spot =
      findNearestEmptyTile(board, passenger, vehicle.x, vehicle.y, 3) || {
        x: vehicle.x,
        y: vehicle.y,
      };
    const trapped = spot.x === vehicle.x && spot.y === vehicle.y;

    const alreadyInUnits =
      Array.isArray(board.units) &&
      board.units.some((u) => u && u.uid === passenger.uid);
    if (mapAPI && typeof mapAPI.moveUnitOnBoard === "function" && alreadyInUnits) {
      mapAPI.moveUnitOnBoard(passenger.uid, spot.x, spot.y);
    } else if (mapAPI && typeof mapAPI.placeUnit === "function") {
      mapAPI.placeUnit(passenger, spot.x, spot.y);
    }
    passenger.x = spot.x;
    passenger.y = spot.y;

    const dmg = Math.max(0, Number(ejectDamage) || 0) * (trapped ? 2 : 1);
    const ev = {
      victimUid: passenger.uid,
      colliderType: "wall",
      vehicleUid: vehicle.uid,
      wallSlamDamage: dmg,
      damage: dmg,
      x: spot.x,
      y: spot.y,
      trapped,
    };
    damageEvents.push(ev);
    ejected.push({ uid: passenger.uid, to: spot, trapped });

    if (mapAPI && typeof mapAPI.showFloatingText === "function") {
      mapAPI.showFloatingText(spot.x, spot.y, "비상 탈출!", "damage");
    }
    if (typeof onCollisionDamage === "function") {
      onCollisionDamage(ev);
    }
  }

  safeRefreshBoard();

  return {
    ok: true,
    vehicleUid: vehicle.uid,
    ejected,
    damageEvents,
  };
}

function findAutoTurretTarget(boardInput, buildingOrUid, options = {}) {
  const board = resolveBoard(boardInput);
  const building =
    typeof buildingOrUid === "string"
      ? getUnitByUid(board, buildingOrUid)
      : buildingOrUid;

  if (!board || !building || building.isDead) return null;

  const autoTurretSkillId =
    building.building?.autoTurretSkillId || building.autoTurretSkillId || null;
  if (!autoTurretSkillId && !options.force) return null;

  const skillDef =
    options.skillDef ||
    (Array.isArray(building.skills)
      ? building.skills.find((s) => s && s.id === autoTurretSkillId)
      : null) || {
      id: autoTurretSkillId,
      range: Number(building.building?.turretRange ?? building.attackRange ?? 4),
      pierce: {},
    };

  const range = Math.max(1, Number(skillDef.range ?? 4));
  const pierce = skillDef.pierce || skillDef.pierceFlags || {};

  const candidates = (board.units || [])
    .filter((u) => {
      if (!u || u.isDead || u.ridingVehicleUid || u.uid === building.uid) {
        return false;
      }
      if (!isEnemy(building, u)) return false;
      return manhattan(building.x, building.y, u.x, u.y) <= range;
    })
    .map((u) => ({
      unit: u,
      distance: manhattan(building.x, building.y, u.x, u.y),
    }))
    .sort((a, b) => {
      if (a.distance !== b.distance) return a.distance - b.distance;
      return (a.unit.stats?.hp ?? 0) - (b.unit.stats?.hp ?? 0);
    });

  for (const cand of candidates) {
    const trace = traceProjectile(
      board,
      building.x,
      building.y,
      cand.unit.x,
      cand.unit.y,
      pierce,
      {
        visual: false,
        ignoreLowObstacle: Boolean(skillDef.ignoreLowObstacle),
        ignoreAllies: Boolean(skillDef.ignoreAllies),
        casterSide: getEffectiveSide(building),
      }
    );

    if (trace.hitUnits.some((u) => u.uid === cand.unit.uid)) {
      return {
        skillId: autoTurretSkillId,
        skillDef,
        target: cand.unit,
        targetUid: cand.unit.uid,
        distance: cand.distance,
        trace,
      };
    }
  }

  return null;
}

// ============================================================================
// 8. 공용 API 공개 (ES Module + window.TacticalPhysicsAPI)
// ============================================================================

const TacticalPhysicsAPI = {
  // 이동 / 경로
  computeReachableTiles,
  executeStandardMove,
  isUnitImmobile,

  // 사거리 / AoE / 발사체
  computeAttackableTiles,
  computeDeadzoneTiles,
  matchesDirectionMode,
  resolvePhysicsActionMeta,
  computeAoeTiles,
  traceProjectile,

  // 물리 / 강제이동
  executeTeleport,
  executeDash,
  executeCharge,
  executePull,
  executeKnockback,

  // 후킹
  createHookLink,
  processHookedTow,
  tickHookLinks,
  breakHookLinksForUnit,
  breakNonPersistentHooksForCaster,

  // 특수 유닛 (종속 스킬카드 / 탈것 / 전투 건물)
  summonSkillCard,
  getSkillCardActionCost,
  isSkillCardVulnerable,
  cleanupSkillCardsByOwner,
  boardVehicle,
  disembarkVehicle,
  handleVehicleDestroyed,
  findAutoTurretTarget,
};

if (typeof window !== "undefined") {
  window.TacticalPhysicsAPI = TacticalPhysicsAPI;
}

export { TacticalPhysicsAPI };
export default TacticalPhysicsAPI;