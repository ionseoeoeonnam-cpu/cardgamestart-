/**
 * ============================================================================
 * [2단계 공용 표준 엔진] card_schema.js
 * - 제국 전술기(턴제 전략 + 그리드 전술) 전용 초자유도 카드·스킬·상태이상·규칙 블록 엔진
 * - 3단계(dev_studio.js) 및 4~6단계(tactical_map / tactical_physics / combat_system) 공용 참조
 * - 기존 v1/v3 카드(stats: { atk, def, hp, speed }, ruleBlocks: []) 100% 하위 호환
 * - 순수 데이터/해석 엔진 모듈 (DOM 직접 참조 없음, 최우선 로드 가능)
 * - 공개 인터페이스: window.CardSchema, window.RuleEngine, export { CardSchema, RuleEngine }
 * ============================================================================
 */

/* ============================================================================
 * 1. 내부 순수 유틸리티
 * ============================================================================ */
function clamp(val, min, max) {
  const n = Number(val);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function toNum(val, fallback = 0) {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function toInt(val, fallback = 0) {
  const n = Number(val);
  return Number.isFinite(n) ? Math.floor(n) : fallback;
}

function toBool(val, fallback = false) {
  if (typeof val === "boolean") return val;
  if (val === "true" || val === 1) return true;
  if (val === "false" || val === 0) return false;
  return fallback;
}

function isPlainObject(val) {
  return val !== null && typeof val === "object" && !Array.isArray(val);
}

function deepClone(obj) {
  if (obj === null || typeof obj !== "object") return obj;
  if (Array.isArray(obj)) return obj.map((item) => deepClone(item));
  const out = {};
  for (const key of Object.keys(obj)) {
    out[key] = deepClone(obj[key]);
  }
  return out;
}

let _idCounter = 1;
function makeId(prefix = "id") {
  _idCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${_idCounter.toString(36)}`;
}

function createSeededRng(seed = 123456789) {
  let a = (toInt(seed, 123456789) >>> 0) || 1;
  return function nextRandom() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function resolveRng(rngOrContext) {
  if (typeof rngOrContext === "function") return rngOrContext;
  if (isPlainObject(rngOrContext)) {
    if (typeof rngOrContext.rng === "function") return rngOrContext.rng;
    if (Number.isFinite(Number(rngOrContext.rngSeed))) {
      return createSeededRng(Number(rngOrContext.rngSeed));
    }
  }
  return Math.random;
}

function manhattanDist(a, b) {
  if (!a || !b) return Infinity;
  return Math.abs(toNum(a.x, 0) - toNum(b.x, 0)) + Math.abs(toNum(a.y, 0) - toNum(b.y, 0));
}

/* ============================================================================
 * 2. 초자유도 표준 상수 (CardSchema.CONSTANTS)
 * ============================================================================ */
const CONSTANTS = Object.freeze({
  SCHEMA_VERSION: 2,
  ENGINE_VERSION: "2.0.0",

  GRADES: Object.freeze(["N", "R", "SR", "SSR", "UR", "DEV"]),

  UNIT_CLASSES: Object.freeze({
    fighter: Object.freeze({
      id: "fighter",
      label: "파이터",
      desc: "근접 교전 및 돌파 특화 전투 유닛"
    }),
    supporter: Object.freeze({
      id: "supporter",
      label: "서포터",
      desc: "치유·정화·부활·버프 및 아군 지원 특화"
    }),
    allrounder: Object.freeze({
      id: "allrounder",
      label: "올라운더",
      desc: "원거리·근접·전술 유틸리티를 균형 있게 수행"
    }),
    titan: Object.freeze({
      id: "titan",
      label: "타이탄",
      desc: "초대형 고내구 핵심 병기 및 광역 제어 유닛"
    }),
    vehicle: Object.freeze({
      id: "vehicle",
      label: "탈것",
      desc: "아군 탑승/하차 및 이동력 공유 지원 기동체"
    }),
    building: Object.freeze({
      id: "building",
      label: "전투 건물",
      desc: "이동 불가 · 매 턴 보급 및 자동 포탑 운용"
    })
  }),

  TERRAIN_HEIGHT: Object.freeze({
    water: Object.freeze({ id: "water", label: "물", height: 0, blocksLos: false }),
    plain: Object.freeze({ id: "plain", label: "평지", height: 1, blocksLos: false }),
    low_obstacle: Object.freeze({ id: "low_obstacle", label: "낮은 지형", height: 2, blocksLos: false }),
    high_wall: Object.freeze({ id: "high_wall", label: "높은 벽", height: 3, blocksLos: true })
  }),

  MOVE_TRAITS: Object.freeze({
    ground: Object.freeze({
      id: "ground",
      label: "일반 육지",
      passable: Object.freeze(["plain"])
    }),
    fly: Object.freeze({
      id: "fly",
      label: "플라이",
      passable: Object.freeze(["water", "plain", "low_obstacle", "high_wall"])
    }),
    aquatic: Object.freeze({
      id: "aquatic",
      label: "수중",
      passable: Object.freeze(["water"])
    }),
    amphibious: Object.freeze({
      id: "amphibious",
      label: "양서류",
      passable: Object.freeze(["water", "plain"])
    }),
    jump: Object.freeze({
      id: "jump",
      label: "점프",
      passable: Object.freeze(["plain", "low_obstacle"])
    })
  }),

  TERRAFORM_TYPES: Object.freeze({
    build_wall: Object.freeze({ id: "build_wall", label: "벽 세우기", resultTerrain: "high_wall" }),
    break_wall: Object.freeze({ id: "break_wall", label: "벽 부수기", resultTerrain: "plain" }),
    reclaim_water: Object.freeze({ id: "reclaim_water", label: "물 간척 (물→평지)", resultTerrain: "plain" }),
    fill_water: Object.freeze({ id: "fill_water", label: "물 채우기 (평지→물)", resultTerrain: "water" }),
    spawn_zone: Object.freeze({ id: "spawn_zone", label: "바닥 장판 생성", resultTerrain: null })
  }),

  ZONE_TYPES: Object.freeze({
    radiation: Object.freeze({ id: "radiation", label: "방사능 장판" }),
    fire: Object.freeze({ id: "fire", label: "화염 장판" }),
    heal: Object.freeze({ id: "heal", label: "치유 장판" }),
    slow: Object.freeze({ id: "slow", label: "둔화 장판" }),
    hazard: Object.freeze({ id: "hazard", label: "위험 지대" })
  }),

  DELIVERY_TYPES: Object.freeze({
    melee: Object.freeze({ id: "melee", label: "근접" }),
    projectile: Object.freeze({ id: "projectile", label: "발사체 (직선/곡사)" }),
    aoe: Object.freeze({ id: "aoe", label: "지정 범위 공격" }),
    aoe_projectile: Object.freeze({ id: "aoe_projectile", label: "범위 발사체" }),
    heal: Object.freeze({ id: "heal", label: "단일 치유" }),
    aoe_heal: Object.freeze({ id: "aoe_heal", label: "범위 치유" }),
    aoe_heal_projectile: Object.freeze({ id: "aoe_heal_projectile", label: "범위 치유 발사체" }),
    status_only: Object.freeze({ id: "status_only", label: "무피해 상태이상 전용" }),
    summon_skill_card: Object.freeze({ id: "summon_skill_card", label: "종속 스킬 카드 소환" }),
    terraform: Object.freeze({ id: "terraform", label: "지형 변형" })
  }),

  JUDGMENT_TYPES: Object.freeze({
    melee: Object.freeze({ id: "melee", label: "근접 판정" }),
    ranged: Object.freeze({ id: "ranged", label: "원거리 판정" }),
    true: Object.freeze({ id: "true", label: "특수 판정" })
  }),

  AOE_SHAPES: Object.freeze(["circle", "line", "cross", "cone"]),

  DIRECTION_MODES: Object.freeze({
    "8dir": Object.freeze({ id: "8dir", label: "직선4 + 대각선4 (8방향)" }),
    "4dir": Object.freeze({ id: "4dir", label: "직선만 (4방향)" }),
    any: Object.freeze({ id: "any", label: "전방위 자유 (제한 없음)" })
  }),

  CHARGE_REQUIREMENTS: Object.freeze({
    consume_skill: Object.freeze({ id: "consume_skill", label: "스킬 API 소모 (턴당 스킬 버림)" }),
    consume_attack: Object.freeze({ id: "consume_attack", label: "공격 API 소모 (턴당 공격 버림)" }),
    consume_move: Object.freeze({ id: "consume_move", label: "이동 API 소모 (턴당 이동 버림)" }),
    consume_all: Object.freeze({ id: "consume_all", label: "모든 API 소모 (이동+공격+스킬)" }),
    self_stun: Object.freeze({ id: "self_stun", label: "자가 스턴/경직 1턴씩 (차징·발사 후 적용)" }),
    free: Object.freeze({ id: "free", label: "조건 없음 (턴 경과만 필요)" })
  }),

  PIERCE_FLAGS: Object.freeze({
    terrainPierce: Object.freeze({ id: "terrainPierce", label: "지형지물 관통" }),
    soulPierce: Object.freeze({ id: "soulPierce", label: "영혼 관통 (유닛만 관통)" }),
    absolutePierce: Object.freeze({ id: "absolutePierce", label: "절대 관통 (방어력·유닛·지형 전부 관통)" }),
    armorPierce: Object.freeze({ id: "armorPierce", label: "방어력 관통 (HP 직격)" }),
    resistIgnore: Object.freeze({ id: "resistIgnore", label: "저항 무시" }),
    armorBreak: Object.freeze({ id: "armorBreak", label: "방어력 파괴" }),
    resistBreak: Object.freeze({ id: "resistBreak", label: "저항 파괴" })
  }),

  IMMUNITY_KEYS: Object.freeze(["melee", "projectile", "aoe", "dot", "cc", "all"]),

  SKILL_KINDS: Object.freeze(["active", "passive", "move_passive"]),

  TRIGGERS: Object.freeze([
    "onManual",
    "turnStart",
    "turnEnd",
    "onAttack",
    "onHit",
    "onKill",
    "onDeath",
    "onMove"
  ]),

  CONDITION_TYPES: Object.freeze([
    "alone",
    "nearbyCount",
    "hpBelowPct",
    "hpAbovePct",
    "ammoZero",
    "onTerrain",
    "winRateAbove",
    "stateActive"
  ]),

  TARGET_TYPES: Object.freeze(["enemy", "ally", "self", "tile", "graveyard", "all"]),

  EFFECT_TYPES: Object.freeze([
    "damage",
    "heal",
    "dot",
    "radiation",
    "cc",
    "cleanse",
    "revive",
    "mobility",
    "hook",
    "infection",
    "resource_ops",
    "terraform",
    "summon_skill_card",
    "energy_inject",
    "lifesteal",
    "armor_steal",
    "resist_steal",
    "bleed",
    "armor_break",
    "resist_break",
    "pierce_rule",
    "range_mod",
    "self_armor",
    "self_resist",
    "temp_trait",
    "self_debuff",
    "reflect_prev_turn",
    "vortex_gather",
    "redirect_projectiles",
    "portal_zone"
  ]),

  CC_TYPES: Object.freeze({
    stun: Object.freeze({ id: "stun", label: "둔화 (AP/이동 감소)" }),
    stagger: Object.freeze({ id: "stagger", label: "경직 (행동 정지)" }),
    chain: Object.freeze({ id: "chain", label: "사슬 (공격불가+정지+스킬불가)" }),
    disarm: Object.freeze({ id: "disarm", label: "공격 금지 / 무장해제 (기본공격 불가)" }),
    silence: Object.freeze({ id: "silence", label: "침묵 (스킬불가)" })
  }),

  STACK_RULES: Object.freeze(["stack", "extend", "refresh"]),

  MOBILITY_TYPES: Object.freeze(["teleport", "dash", "charge", "pull", "knockback"]),

  INFECTION_TRIGGER_MODES: Object.freeze(["instant", "latent_survive_turns"]),
  INFECTION_EFFECT_MODES: Object.freeze(["steal_control", "friendly_fire", "stat_mutate"]),
  INFECTION_CURE_MODES: Object.freeze(["turns", "caster_death", "cleanse_only"]),

  SKILL_CARD_COST_MODES: Object.freeze(["share_owner_ap", "one_time_free", "separate"]),
  SKILL_CARD_DAMAGE_CONDITIONS: Object.freeze([
    "always",
    "only_while_charging",
    "only_when_stunned",
    "invulnerable"
  ]),

  RADIATION_DEFAULTS: Object.freeze({
    max: 100,
    dmgTakenPerPointPct: 1.0,
    healReducePerPointPct: 0.8,
    noReviveThreshold: 1
  })
});

/* ============================================================================
 * 3. 표준 팩토리 함수군
 * ============================================================================ */
function createDefaultPierce(overrides = {}) {
  const src = isPlainObject(overrides) ? overrides : {};
  return {
    terrainPierce: toBool(src.terrainPierce, false),
    soulPierce: toBool(src.soulPierce, false),
    absolutePierce: toBool(src.absolutePierce, false),
    armorPierce: toBool(src.armorPierce, false),
    resistIgnore: toBool(src.resistIgnore, false),
    armorBreak: toBool(src.armorBreak, false),
    resistBreak: toBool(src.resistBreak, false)
  };
}

function createDefaultImmunities(overrides = {}) {
  const src = isPlainObject(overrides) ? overrides : {};
  return {
    melee: toBool(src.melee, false),
    projectile: toBool(src.projectile, false),
    aoe: toBool(src.aoe, false),
    dot: toBool(src.dot, false),
    cc: toBool(src.cc, false),
    all: toBool(src.all, false),
    conditional: isPlainObject(src.conditional) ? deepClone(src.conditional) : null
  };
}

function createDefaultCondition(type = "alone", overrides = {}) {
  const safeType = CONSTANTS.CONDITION_TYPES.includes(type) ? type : "alone";
  const src = isPlainObject(overrides) ? overrides : {};
  const base = {
    id: src.id || makeId("cond"),
    type: safeType,
    negate: toBool(src.negate, false)
  };

  switch (safeType) {
    case "alone":
      return {
        ...base,
        radius: Math.max(1, toInt(src.radius, 2))
      };
    case "nearbyCount":
      return {
        ...base,
        radius: Math.max(1, toInt(src.radius, 2)),
        side: ["enemy", "ally", "any"].includes(src.side) ? src.side : "enemy",
        unitClasses: Array.isArray(src.unitClasses) ? deepClone(src.unitClasses) : [],
        op: [">=", "<=", "==", ">", "<"].includes(src.op) ? src.op : ">=",
        count: Math.max(0, toInt(src.count, 1))
      };
    case "hpBelowPct":
      return {
        ...base,
        value: clamp(toNum(src.value, 50), 0, 100)
      };
    case "hpAbovePct":
      return {
        ...base,
        value: clamp(toNum(src.value, 50), 0, 100)
      };
    case "ammoZero":
      return {
        ...base
      };
    case "onTerrain":
      return {
        ...base,
        terrains: Array.isArray(src.terrains)
          ? deepClone(src.terrains)
          : src.terrain
          ? [String(src.terrain)]
          : ["plain"]
      };
    case "winRateAbove":
      return {
        ...base,
        value: clamp(toNum(src.value, 50), 0, 100)
      };
    case "stateActive":
      return {
        ...base,
        stateName: String(src.stateName || "charging")
      };
    default:
      return base;
  }
}

function createDefaultSelfDebuff(overrides = {}) {
  const src = isPlainObject(overrides) ? overrides : {};
  return {
    enabled: toBool(src.enabled, false),
    applyWhileCharging: src.applyWhileCharging !== undefined ? toBool(src.applyWhileCharging, true) : true,
    applyAfterCharge: src.applyAfterCharge !== undefined ? toBool(src.applyAfterCharge, true) : true,
    applyWhileDuration: src.applyWhileDuration !== undefined ? toBool(src.applyWhileDuration, true) : true,
    applyOnCast: toBool(src.applyOnCast, false),
    duration: Math.max(1, toInt(src.duration ?? src.turns, 1)),
    cooldownIncrease: Math.max(0, toInt(src.cooldownIncrease, 0)),
    movePenalty: Math.max(0, toInt(src.movePenalty, 0)),
    selfStun: toBool(src.selfStun, false),
    selfStunStacks: Math.max(1, toInt(src.selfStunStacks, 1)),
    selfStagger: toBool(src.selfStagger, false),
    banDash: toBool(src.banDash, false),
    banHook: toBool(src.banHook, false),
    banAttack: toBool(src.banAttack, false),
    banAllSkills: toBool(src.banAllSkills, false),
    bannedSkills: typeof src.bannedSkills === "string"
      ? src.bannedSkills
      : Array.isArray(src.bannedSkills)
      ? src.bannedSkills.join(", ")
      : "",
    hpDrainFlat: Math.max(0, toNum(src.hpDrainFlat, 0))
  };
}

function createDefaultEffect(effectType = "damage", overrides = {}) {
  const safeType = CONSTANTS.EFFECT_TYPES.includes(effectType) ? effectType : "damage";
  const src = isPlainObject(overrides) ? overrides : {};

  const base = {
    id: src.id || makeId("eff"),
    effectType: safeType,
    chancePct: clamp(toNum(src.chancePct, 100), 1, 100),
    target: CONSTANTS.TARGET_TYPES.includes(src.target)
      ? src.target
      : safeType === "heal" || safeType === "cleanse" || safeType === "revive"
      ? "ally"
      : safeType === "terraform" || safeType === "summon_skill_card"
      ? "tile"
      : "enemy",
    targetClasses: Array.isArray(src.targetClasses) ? deepClone(src.targetClasses) : [],
    note: typeof src.note === "string" ? src.note : ""
  };

  switch (safeType) {
    case "damage":
      return {
        ...base,
        damage: Math.max(0, toNum(src.damage ?? src.amount ?? src.power ?? src.value, 0)),
        damageScalePct: Math.max(0, toNum(src.damageScalePct ?? src.scalePct, 0)),
        hits: Math.max(1, toInt(src.hits, 1)),
        delivery: CONSTANTS.DELIVERY_TYPES[src.delivery] ? src.delivery : null,
        judgment: CONSTANTS.JUDGMENT_TYPES[src.judgment] ? src.judgment : null,
        armorBreakPct: clamp(toNum(src.armorBreakPct, 100), 0, 100),
        resistBreakAmount: clamp(toNum(src.resistBreakAmount, 25), 0, 95),
        resistBreakFull: toBool(src.resistBreakFull, false),
        pierce: createDefaultPierce(src.pierce)
      };

    case "heal":
      return {
        ...base,
        heal: Math.max(0, toNum(src.heal ?? src.amount ?? src.power ?? src.value, 20)),
        healScalePct: Math.max(0, toNum(src.healScalePct ?? src.scalePct, 0)),
        healArmor: Math.max(0, toNum(src.healArmor, 0)),
        ignoreRadiation: toBool(src.ignoreRadiation, false)
      };

    case "dot": {
      const dotMode = (src.dotMode ?? src.mode) === "flat" ? "flat" : "pct";
      const dotValue = Math.max(0, toNum(src.dotValue ?? src.value, 5));
      const totalTicks = Math.max(1, toInt(src.totalTicks ?? src.ticks, 3));
      const ticksPerTurn = Math.max(1, toInt(src.ticksPerTurn ?? src.perTurnTicks, 1));
      return {
        ...base,
        dotId: src.dotId || makeId("dot"),
        dotName: String(src.dotName || "지속 피해"),
        mode: dotMode,
        dotMode,
        value: dotValue,
        dotValue,
        ticks: totalTicks,
        totalTicks,
        perTurnTicks: ticksPerTurn,
        ticksPerTurn,
        stackRule: CONSTANTS.STACK_RULES.includes(src.stackRule) ? src.stackRule : "stack",
        pierce: createDefaultPierce(src.pierce)
      };
    }

    case "radiation":
      return {
        ...base,
        delta: clamp(toNum(src.delta, 20), -100, 100),
        dmgTakenPerPointPct: Math.max(
          0,
          toNum(src.dmgTakenPerPointPct, CONSTANTS.RADIATION_DEFAULTS.dmgTakenPerPointPct)
        ),
        healReducePerPointPct: Math.max(
          0,
          toNum(src.healReducePerPointPct, CONSTANTS.RADIATION_DEFAULTS.healReducePerPointPct)
        ),
        noReviveThreshold: clamp(
          toNum(src.noReviveThreshold, CONSTANTS.RADIATION_DEFAULTS.noReviveThreshold),
          1,
          100
        )
      };

    case "cc":
      return {
        ...base,
        ccType: CONSTANTS.CC_TYPES[src.ccType] ? src.ccType : "stun",
        duration: Math.max(1, toInt(src.duration, 1)),
        apPenalty: Math.max(0, toInt(src.apPenalty, 1)),
        movePenalty: Math.max(0, toInt(src.movePenalty, 1)),
        stackRule: CONSTANTS.STACK_RULES.includes(src.stackRule) ? src.stackRule : "extend"
      };

    case "cleanse":
      return {
        ...base,
        cleanseAll: toBool(src.cleanseAll, true),
        removeCc: toBool(src.removeCc, true),
        removeDot: toBool(src.removeDot, true),
        removeInfection: toBool(src.removeInfection, true),
        radiationReduce: clamp(toNum(src.radiationReduce, 100), 0, 100),
        specificIds: Array.isArray(src.specificIds) ? deepClone(src.specificIds) : []
      };

    case "revive":
      return {
        ...base,
        target: "graveyard",
        hpPct: clamp(toNum(src.hpPct, 50), 1, 100),
        armorPct: clamp(toNum(src.armorPct, 50), 0, 100),
        keepPassives: toBool(src.keepPassives, true),
        maxCount: Math.max(1, toInt(src.maxCount, 1)),
        ignoreRadiationBlock: toBool(src.ignoreRadiationBlock, false),
        useReviveLimit: toBool(src.useReviveLimit, false),
        maxRevives: Math.max(0, toInt(src.maxRevives, 0)),
        hpDecayPctPerRevive: clamp(toNum(src.hpDecayPctPerRevive, 0), 0, 90),
        atkDecayPctPerRevive: clamp(toNum(src.atkDecayPctPerRevive, 0), 0, 90)
      };

    case "mobility":
      return {
        ...base,
        mobilityType: CONSTANTS.MOBILITY_TYPES.includes(src.mobilityType)
          ? src.mobilityType
          : "dash",
        distance: Math.max(1, toInt(src.distance, 3)),
        pullRange: Math.max(1, toInt(src.pullRange, 3)),
        pullDist: Math.max(1, toInt(src.pullDist, 2)),
        maxTargets: Math.max(1, toInt(src.maxTargets, 1)),
        selfHpPct: clamp(toNum(src.selfHpPct, 0), 0, 200),
        wallSlamDamage: Math.max(0, toNum(src.wallSlamDamage, 25)),
        wallSlamCc: CONSTANTS.CC_TYPES[src.wallSlamCc] ? src.wallSlamCc : "stagger",
        wallSlamCcDuration: Math.max(0, toInt(src.wallSlamCcDuration, 1)),
        blocksOnUnit: toBool(src.blocksOnUnit, src.mobilityType !== "charge"),
        blocksOnWall: toBool(src.blocksOnWall, true),
        teleportRange: Math.max(1, toInt(src.teleportRange ?? src.distance, 6)),
        areaRadius: clamp(toInt(src.areaRadius, 0), 0, 5),
        allowPortalPass: toBool(src.allowPortalPass, true),
        grantDuration: Math.max(0, toInt(src.grantDuration ?? src.tempDuration, 0))
      };

    case "hook":
      return {
        ...base,
        duration: Math.max(1, toInt(src.duration, 2)),
        maxLinkRange: Math.max(1, toInt(src.maxLinkRange, 5)),
        pullRatio: clamp(toNum(src.pullRatio, 1.0), 0.1, 2.0),
        wallSlamDamage: Math.max(0, toNum(src.wallSlamDamage, 0)),
        breakOnCasterDeath: toBool(src.breakOnCasterDeath, true),
        persistOnOtherSkill: src.persistOnOtherSkill !== undefined ? toBool(src.persistOnOtherSkill, true) : true
      };

    case "infection":
      return {
        ...base,
        infectionId: src.infectionId || makeId("inf"),
        infectionName: String(src.infectionName || "전술 감염"),
        triggerMode: CONSTANTS.INFECTION_TRIGGER_MODES.includes(src.triggerMode)
          ? src.triggerMode
          : "latent_survive_turns",
        latentTurns: Math.max(0, toInt(src.latentTurns, 2)),
        effectMode: CONSTANTS.INFECTION_EFFECT_MODES.includes(src.effectMode)
          ? src.effectMode
          : "steal_control",
        cureMode: CONSTANTS.INFECTION_CURE_MODES.includes(src.cureMode)
          ? src.cureMode
          : "caster_death",
        duration: Math.max(1, toInt(src.duration, 3)),
        statMutate: isPlainObject(src.statMutate)
          ? deepClone(src.statMutate)
          : { atkDelta: 0, defDelta: 0, speedDelta: 0 }
      };

    case "resource_ops":
      return {
        ...base,
        reloadAmmo: toInt(src.reloadAmmo, 0),
        reloadAmmoFull: toBool(src.reloadAmmoFull, false),
        rechargeDurability: toInt(src.rechargeDurability, 0),
        rechargeDurabilityFull: toBool(src.rechargeDurabilityFull, false),
        apDelta: toInt(src.apDelta, 0),
        moraleDelta: toInt(src.moraleDelta, 0),
        statBuffs: isPlainObject(src.statBuffs)
          ? {
              atk: toNum(src.statBuffs.atk, 0),
              def: toNum(src.statBuffs.def, 0),
              armor: toNum(src.statBuffs.armor, 0),
              resistPct: toNum(src.statBuffs.resistPct, 0),
              speed: toNum(src.statBuffs.speed, 0),
              moveRange: toInt(src.statBuffs.moveRange, 0),
              duration: Math.max(1, toInt(src.statBuffs.duration, 2))
            }
          : null
      };

    case "terraform":
      return {
        ...base,
        target: "tile",
        terraformType: CONSTANTS.TERRAFORM_TYPES[src.terraformType]
          ? src.terraformType
          : "build_wall",
        radius: Math.max(0, toInt(src.radius, 0)),
        zoneType: CONSTANTS.ZONE_TYPES[src.zoneType] ? src.zoneType : "radiation",
        zoneDuration: Math.max(1, toInt(src.zoneDuration, 3)),
        zoneValue: toNum(src.zoneValue, 15)
      };

    case "summon_skill_card":
      return {
        ...base,
        target: "tile",
        maxActiveSummons: Math.max(1, toInt(src.maxActiveSummons, 1)),
        durationTurns: Math.max(0, toInt(src.durationTurns, 3)),
        skillCardTemplateId: src.skillCardTemplateId ? String(src.skillCardTemplateId) : "",
        skillCardTemplate: isPlainObject(src.skillCardTemplate)
          ? createDefaultSkillCard(src.skillCardTemplate)
          : createDefaultSkillCard({ name: "종속 전술 드론" }),
        ...(isPlainObject(src.skillCard) ? { skillCard: JSON.parse(JSON.stringify(src.skillCard)) } : {})
      };

    case "energy_inject":
      return {
        ...base,
        target: ["ally", "self", "all"].includes(src.target) ? src.target : "ally",
        amount: Math.max(1, toInt(src.amount ?? src.energyDelta ?? src.value, 2)),
        allowOverflow: toBool(src.allowOverflow, false)
      };

    case "lifesteal":
      return {
        ...base,
        target: "enemy",
        lifestealPct: clamp(toNum(src.lifestealPct ?? src.pct ?? src.value, 30), 1, 200),
        ignoreRadiation: toBool(src.ignoreRadiation, false)
      };

    case "armor_steal":
      return {
        ...base,
        target: "enemy",
        stealPct: clamp(toNum(src.stealPct ?? src.pct, 50), 0, 100),
        stealFlat: Math.max(0, toInt(src.stealFlat ?? src.amount, 0))
      };

    case "resist_steal":
      return {
        ...base,
        target: "enemy",
        stealAmount: clamp(toNum(src.stealAmount ?? src.amount ?? src.value, 15), 1, 95)
      };

    case "bleed":
      return {
        ...base,
        target: "enemy",
        bleedName: String(src.bleedName || src.name || "출혈"),
        bleedPct: clamp(toNum(src.bleedPct ?? src.pct ?? src.value, 5), 0.5, 100),
        bleedBase: src.bleedBase === "currentHp" ? "currentHp" : "maxHp",
        duration: Math.max(1, toInt(src.duration ?? src.turns, 3)),
        ignoreArmor: toBool(src.ignoreArmor, true)
      };

    case "armor_break":
      return {
        ...base,
        target: "enemy",
        mode: src.mode === "pct" ? "pct" : "flat",
        amountPerHit: Math.max(0, toNum(src.amountPerHit ?? src.amount ?? src.value, 1)),
        pctPerHit: clamp(toNum(src.pctPerHit ?? src.armorBreakPct, 0), 0, 100),
        applyBeforeDamage: toBool(src.applyBeforeDamage, true)
      };

    case "resist_break":
      return {
        ...base,
        target: "enemy",
        amountPerHit: clamp(toNum(src.amountPerHit ?? src.amount ?? src.resistBreakAmount, 5), 0, 95),
        fullBreak: toBool(src.fullBreak ?? src.resistBreakFull, false),
        applyBeforeDamage: toBool(src.applyBeforeDamage, true)
      };

    case "pierce_rule":
      return {
        ...base,
        target: "enemy",
        terrainPierce: toBool(src.terrainPierce, false),
        soulPierce: toBool(src.soulPierce, false),
        armorPierce: toBool(src.armorPierce, false),
        resistIgnore: toBool(src.resistIgnore, false),
        absolutePierce: toBool(src.absolutePierce, false)
      };

    case "range_mod":
      return {
        ...base,
        target: "self",
        rangeBonus: toInt(src.rangeBonus ?? src.rangeDelta, 0),
        minRangeOverride: src.minRangeOverride !== undefined && src.minRangeOverride !== "" ? Math.max(-1, toInt(src.minRangeOverride, -1)) : -1,
        aoeRadiusBonus: toInt(src.aoeRadiusBonus ?? src.aoeDelta, 0),
        directionModeOverride: ["8dir", "4dir", "any"].includes(src.directionModeOverride) ? src.directionModeOverride : ""
      };

    case "self_armor":
      return {
        ...base,
        target: src.target || "self",
        amount: Math.max(0, toNum(src.amount ?? src.armorGain ?? src.value, 20)),
        pct: clamp(toNum(src.pct ?? src.armorPct, 0), 0, 1000),
        duration: Math.max(0, toInt(src.duration ?? src.turns, 0)),
        raiseMaxArmor: src.raiseMaxArmor !== undefined ? toBool(src.raiseMaxArmor, true) : true
      };

    case "self_resist":
      return {
        ...base,
        target: src.target || "self",
        amount: clamp(toNum(src.amount ?? src.resistGain ?? src.value, 15), 1, 95),
        duration: Math.max(0, toInt(src.duration ?? src.turns, 0))
      };

    case "temp_trait":
      return {
        ...base,
        target: src.target || "self",
        trait: CONSTANTS.MOVE_TRAITS[src.trait] ? src.trait : "fly",
        duration: Math.max(0, toInt(src.duration ?? src.turns, 2))
      };

    case "self_debuff":
      return {
        ...base,
        target: src.target || "self",
        duration: Math.max(1, toInt(src.duration ?? src.turns, 1)),
        cooldownIncrease: Math.max(0, toInt(src.cooldownIncrease, 0)),
        movePenalty: Math.max(0, toInt(src.movePenalty, 0)),
        selfStun: toBool(src.selfStun, false),
        selfStunStacks: Math.max(1, toInt(src.selfStunStacks, 1)),
        selfStagger: toBool(src.selfStagger, false),
        banDash: toBool(src.banDash, false),
        banHook: toBool(src.banHook, false),
        banAttack: toBool(src.banAttack, false),
        banAllSkills: toBool(src.banAllSkills, false),
        bannedSkills: typeof src.bannedSkills === "string" ? src.bannedSkills : Array.isArray(src.bannedSkills) ? src.bannedSkills.join(", ") : "",
        hpDrainFlat: Math.max(0, toNum(src.hpDrainFlat, 0))
      };

    case "reflect_prev_turn":
      return {
        ...base,
        target: src.target || (toInt(src.duration ?? src.turns, 0) > 0 ? "self" : "enemy"),
        duration: Math.max(0, toInt(src.duration ?? src.turns, 0)),
        reflectPct: clamp(toNum(src.reflectPct ?? src.pct ?? src.amount, 100), 1, 500),
        reflectTypes: Array.isArray(src.reflectTypes)
          ? [...new Set(src.reflectTypes.map(String).filter(Boolean))]
          : [],
        reflectTargetMode: src.reflectTargetMode === "selected" ? "selected" : "attackers",
        includeArmorDamage: src.includeArmorDamage !== undefined ? toBool(src.includeArmorDamage, true) : true,
        ignoreArmor: toBool(src.ignoreArmor, false),
        ignoreResist: toBool(src.ignoreResist, false),
        consumeLog: src.consumeLog !== undefined ? toBool(src.consumeLog, true) : true,
        healFullOnReflect: src.healFullOnReflect !== undefined ? toBool(src.healFullOnReflect, true) : true
      };

    case "vortex_gather":
      return {
        ...base,
        target: src.target || "enemy",
        radius: clamp(toInt(src.radius, 3), 1, 10),
        centerMode: src.centerMode === "self" ? "self" : "target_tile",
        gatherCondition: [
          "none",
          "min_unit_count",
          "target_hp_below_pct",
          "target_hp_above_pct",
          "target_has_cc",
          "target_has_status"
        ].includes(src.gatherCondition)
          ? src.gatherCondition
          : "none",
        conditionValue: Math.max(0, toNum(src.conditionValue, 50)),
        excludeBuilding: src.excludeBuilding !== undefined ? toBool(src.excludeBuilding, true) : true,
        excludeTitan: toBool(src.excludeTitan, false),
        terrainPierce: toBool(src.terrainPierce, false),
        pullDamage: Math.max(0, toNum(src.pullDamage, 0)),
        pullCcType: CONSTANTS.CC_TYPES[src.pullCcType] ? src.pullCcType : "",
        pullCcDuration: Math.max(1, toInt(src.pullCcDuration, 1))
      };

    case "redirect_projectiles":
      return {
        ...base,
        target: src.target || "tile",
        radius: clamp(toInt(src.radius, 4), 1, 15),
        centerMode: src.centerMode === "self" ? "self" : "target_tile",
        projSideFilter: ["enemy", "ally", "all"].includes(src.projSideFilter) ? src.projSideFilter : "enemy",
        redirectMode: ["chosen_tile", "reflect_to_caster", "pull_to_tile", "destroy"].includes(src.redirectMode)
          ? src.redirectMode
          : "chosen_tile",
        minProjCount: Math.max(1, toInt(src.minProjCount, 1))
      };

    case "portal_zone":
      return {
        ...base,
        target: "tile",
        portalRadius: clamp(toInt(src.portalRadius, 0), 0, 3),
        portalShape: ["circle", "cross"].includes(src.portalShape) ? src.portalShape : "circle",
        portalDuration: Math.max(1, toInt(src.portalDuration, 4)),
        portalUntilTurn: Math.max(0, toInt(src.portalUntilTurn, 0)),
        portalBidirectional: toBool(src.portalBidirectional, true),
        portalAllowUnits: toBool(src.portalAllowUnits, true),
        portalAllowProjectiles: toBool(src.portalAllowProjectiles, true),
        portalAllowSkills: toBool(src.portalAllowSkills, true),
        portalMaxRange: Math.max(1, toInt(src.portalMaxRange, 8)),
        portalExitOffsetX: toInt(src.portalExitOffsetX, 3),
        portalExitOffsetY: toInt(src.portalExitOffsetY, 0),
        portalExitX: src.portalExitX !== undefined && src.portalExitX !== null && src.portalExitX !== "" ? toInt(src.portalExitX, null) : null,
        portalExitY: src.portalExitY !== undefined && src.portalExitY !== null && src.portalExitY !== "" ? toInt(src.portalExitY, null) : null,
        portalName: String(src.portalName || "공간 포탈")
      };

    default:
      return base;
  }
}

function createDefaultBasicAttack(overrides = {}) {
  const src = isPlainObject(overrides) ? overrides : {};
  const delivery = CONSTANTS.DELIVERY_TYPES[src.delivery] ? src.delivery : "melee";
  const defaultJudgment =
    delivery === "melee" ? "melee" : delivery === "status_only" ? "true" : "ranged";
  const judgment = CONSTANTS.JUDGMENT_TYPES[src.judgment] ? src.judgment : defaultJudgment;
  const range = Math.max(0, toInt(src.range, delivery === "melee" ? 1 : 3));
  const isRangedLike = judgment === "ranged" || delivery === "projectile" || delivery === "aoe_projectile";
  const defaultMinRange = isRangedLike && range >= 2 ? 2 : 0;
  const minRange = src.minRange !== undefined && src.minRange !== "" ? Math.max(0, toInt(src.minRange, 0)) : defaultMinRange;
  const defaultDirMode = isRangedLike || delivery === "aoe_heal_projectile" ? "8dir" : "any";
  const directionMode = CONSTANTS.DIRECTION_MODES[src.directionMode] ? src.directionMode : defaultDirMode;
  const durabilityCost = Math.max(0, toInt(src.durabilityCost, 0));
  const ammoCost = Math.max(0, toInt(src.ammoCost, 0));
  const energyCost = Math.max(0, toInt(src.energyCost, 0));
  const useDurability = src.useDurability !== undefined ? toBool(src.useDurability, false) : durabilityCost > 0;
  const useAmmo = src.useAmmo !== undefined ? toBool(src.useAmmo, false) : ammoCost > 0;
  const useEnergy = src.useEnergy !== undefined ? toBool(src.useEnergy, false) : energyCost > 0;

  return {
    id: src.id || "basic_attack",
    name: String(src.name || "기본 공격"),
    desc: typeof src.desc === "string" ? src.desc : "",
    delivery,
    judgment,
    range,
    minRange,
    directionMode,
    projectileSpeed: Math.max(0, toInt(src.projectileSpeed, 0)),
    aoeRadius: Math.max(0, toInt(src.aoeRadius, 0)),
    aoeShape: CONSTANTS.AOE_SHAPES.includes(src.aoeShape) ? src.aoeShape : "circle",
    hits: Math.max(1, toInt(src.hits, 1)),
    splitHits: toBool(src.splitHits, false),
    doubleAttack: toBool(src.doubleAttack, false),
    damage: Math.max(0, toNum(src.damage, 0)),
    damageScalePct: Math.max(0, toNum(src.damageScalePct, delivery === "status_only" ? 0 : 100)),
    apCost: Math.max(0, toInt(src.apCost, 1)),
    useAmmo,
    ammoCost: useAmmo ? ammoCost : 0,
    useDurability,
    durabilityCost: useDurability ? durabilityCost : 0,
    useEnergy,
    energyCost: useEnergy ? energyCost : 0,
    pierce: createDefaultPierce(src.pierce),
    effects: Array.isArray(src.effects)
      ? src.effects.map((e) => createDefaultEffect(e?.effectType || e?.type || "damage", e))
      : [],
    afterEffects: Array.isArray(src.afterEffects)
      ? src.afterEffects.map((e) => createDefaultEffect(e?.effectType || e?.type || "resource_ops", e))
      : []
  };
}

function createDefaultSkill(kind = "active", overrides = {}) {
  const safeKind = CONSTANTS.SKILL_KINDS.includes(kind) ? kind : "active";
  const src = isPlainObject(overrides) ? overrides : {};
  const defaultTrigger =
    safeKind === "active"
      ? "onManual"
      : safeKind === "move_passive"
      ? "onMove"
      : "turnStart";
  const delivery = CONSTANTS.DELIVERY_TYPES[src.delivery] ? src.delivery : "melee";
  const judgment = CONSTANTS.JUDGMENT_TYPES[src.judgment] ? src.judgment : "melee";
  const range = Math.max(0, toInt(src.range, 1));
  const isRangedLike = judgment === "ranged" || delivery === "projectile" || delivery === "aoe_projectile";
  const defaultMinRange = isRangedLike && range >= 2 ? 2 : 0;
  const minRange = src.minRange !== undefined && src.minRange !== "" ? Math.max(0, toInt(src.minRange, 0)) : defaultMinRange;
  const defaultDirMode = isRangedLike || delivery === "aoe_heal_projectile" ? "8dir" : "any";
  const directionMode = CONSTANTS.DIRECTION_MODES[src.directionMode] ? src.directionMode : defaultDirMode;
  const durabilityCost = Math.max(0, toInt(src.durabilityCost, 0));
  const ammoCost = Math.max(0, toInt(src.ammoCost, 0));
  const energyCost = Math.max(0, toInt(src.energyCost, 0));
  const useDurability = src.useDurability !== undefined ? toBool(src.useDurability, false) : durabilityCost > 0;
  const useAmmo = src.useAmmo !== undefined ? toBool(src.useAmmo, false) : ammoCost > 0;
  const useEnergy = src.useEnergy !== undefined ? toBool(src.useEnergy, false) : energyCost > 0;
  const useCharge = toBool(src.useCharge, false);
  const chargeMaxTurns = Math.max(1, toInt(src.chargeMaxTurns ?? src.chargeTurns, 1));
  const chargeMinTurns = clamp(toInt(src.chargeMinTurns, Math.min(1, chargeMaxTurns)), 0, chargeMaxTurns);
  const chargeTurns = chargeMaxTurns;
  const chargeAfterDebuffTurns = Math.max(0, toInt(src.chargeAfterDebuffTurns, 1));
  const chargeRequirement = CONSTANTS.CHARGE_REQUIREMENTS[src.chargeRequirement]
    ? src.chargeRequirement
    : "consume_skill";

  return {
    id: src.id || makeId("skill"),
    name: String(src.name || (safeKind === "active" ? "신규 액티브 스킬" : "신규 패시브 스킬")),
    desc: typeof src.desc === "string" ? src.desc : "",
    kind: safeKind,
    trigger: CONSTANTS.TRIGGERS.includes(src.trigger) ? src.trigger : defaultTrigger,
    delivery,
    judgment,
    range,
    minRange,
    directionMode,
    projectileSpeed: Math.max(0, toInt(src.projectileSpeed, 0)),
    aoeRadius: Math.max(
      0,
      toInt(
        src.aoeRadius,
        ["aoe", "aoe_projectile", "aoe_heal", "aoe_heal_projectile"].includes(delivery) ? 1 : 0
      )
    ),
    aoeShape: CONSTANTS.AOE_SHAPES.includes(src.aoeShape) ? src.aoeShape : "circle",
    hits: Math.max(1, toInt(src.hits, 1)),
    splitHits: toBool(src.splitHits, false),
    doubleAttack: toBool(src.doubleAttack, false),
    damage: Math.max(0, toNum(src.damage, 0)),
    damageScalePct: Math.max(0, toNum(src.damageScalePct, 0)),
    cooldown: Math.max(0, toInt(src.cooldown, safeKind === "active" ? 2 : 0)),
    duration: Math.max(0, toInt(src.duration, 0)),
    perTurnChanges: Array.isArray(src.perTurnChanges)
      ? src.perTurnChanges.map((chg) => ({
          stat: String(chg?.stat || "damage"),
          delta: toNum(chg?.delta, 0),
          note: typeof chg?.note === "string" ? chg.note : ""
        }))
      : [],
    apCost: Math.max(0, toInt(src.apCost, safeKind === "active" ? 1 : 0)),
    useAmmo,
    ammoCost: useAmmo ? ammoCost : 0,
    useDurability,
    durabilityCost: useDurability ? durabilityCost : 0,
    useEnergy,
    energyCost: useEnergy ? energyCost : 0,
    hpCost: Math.max(0, toInt(src.hpCost, 0)),
    useCharge,
    chargeTurns,
    chargeMinTurns,
    chargeMaxTurns,
    chargeAfterDebuffTurns,
    chargeRequirement,
    chargeAutoFire: toBool(src.chargeAutoFire, false),
    chargeCancelOnHit: toBool(src.chargeCancelOnHit, false),
    chargeBoostSpeedPerTurn: Math.max(0, toInt(src.chargeBoostSpeedPerTurn, 0)),
    chargeBoostDamagePctPerTurn: Math.max(0, toNum(src.chargeBoostDamagePctPerTurn, 0)),
    chargeBoostRangePerTurn: Math.max(0, toInt(src.chargeBoostRangePerTurn, 0)),
    selfDebuff: createDefaultSelfDebuff(src.selfDebuff),
    usageLimitMode: ["none", "repeat", "block"].includes(src.usageLimitMode) ? src.usageLimitMode : "none",
    repeatMaxUses: Math.max(0, toInt(src.repeatMaxUses, 0)),
    repeatCooldownStep: Math.max(0, toInt(src.repeatCooldownStep, 1)),
    repeatEnergyStep: Math.max(0, toInt(src.repeatEnergyStep, 0)),
    repeatHpPctStep: clamp(toNum(src.repeatHpPctStep, 0), 0, 50),
    blockMaxUses: Math.max(1, toInt(src.blockMaxUses, 1)),
    blockCooldownTurns: Math.max(0, toInt(src.blockCooldownTurns, 0)),
    blockLockAllSkills: toBool(src.blockLockAllSkills, false),
    pierce: createDefaultPierce(src.pierce),
    conditions: Array.isArray(src.conditions)
      ? src.conditions.map((c) => createDefaultCondition(c?.type || "alone", c))
      : [],
    effects: Array.isArray(src.effects)
      ? src.effects.map((e) => createDefaultEffect(e?.effectType || e?.type || "damage", e))
      : [],
    afterEffects: Array.isArray(src.afterEffects)
      ? src.afterEffects.map((e) => createDefaultEffect(e?.effectType || e?.type || "resource_ops", e))
      : []
  };
}

function createDefaultSkillCard(overrides = {}) {
  const src = isPlainObject(overrides) ? overrides : {};
  const hasStats = src.hasStats !== undefined ? toBool(src.hasStats, true) : true;
  const rawStats = isPlainObject(src.stats) ? src.stats : {};
  const maxHp = hasStats ? Math.max(1, toInt(rawStats.maxHp ?? rawStats.hp, 60)) : 0;
  const hp = hasStats ? clamp(toInt(rawStats.hp, maxHp), 0, maxHp) : 0;
  const maxArmor = hasStats ? Math.max(0, toInt(src.maxArmor ?? src.armor, 0)) : 0;
  const armor = hasStats ? clamp(toInt(src.armor, maxArmor), 0, maxArmor) : 0;
  const vuln = isPlainObject(src.vulnerability) ? src.vulnerability : {};

  return {
    uid: src.uid || makeId("skcard"),
    templateId: src.templateId || makeId("tpl_skcard"),
    ownerUid: src.ownerUid || null,
    isSkillCard: true,
    hasStats,
    name: String(src.name || "종속 스킬 카드"),
    grade: CONSTANTS.GRADES.includes(src.grade) ? src.grade : "SR",
    imageUrl: typeof src.imageUrl === "string" ? src.imageUrl : "",
    isPixelArt: toBool(src.isPixelArt, false),
    unitClass: CONSTANTS.UNIT_CLASSES[src.unitClass] ? src.unitClass : "fighter",
    stats: {
      hp,
      maxHp,
      atk: Math.max(0, toNum(rawStats.atk, hasStats ? 18 : 0)),
      def: hasStats ? Math.max(0, toNum(rawStats.def, 6)) : 0,
      speed: Math.max(0, toNum(rawStats.speed, 12))
    },
    armor,
    maxArmor,
    resistPct: hasStats ? clamp(toNum(src.resistPct, 0), 0, 95) : 0,
    immunities: createDefaultImmunities(src.immunities),
    apCostMove: Math.max(0, toInt(src.apCostMove, 1)),
    moveRange: Math.max(0, toInt(src.moveRange, 3)),
    vision: Math.max(1, toInt(src.vision, 3)),
    moveTrait: CONSTANTS.MOVE_TRAITS[src.moveTrait] ? src.moveTrait : "ground",
    costMode: CONSTANTS.SKILL_CARD_COST_MODES.includes(src.costMode)
      ? src.costMode
      : "share_owner_ap",
    vulnerability: {
      canBeStunned: hasStats ? toBool(vuln.canBeStunned, true) : false,
      inflictsStun: toBool(vuln.inflictsStun, false),
      damageCondition: CONSTANTS.SKILL_CARD_DAMAGE_CONDITIONS.includes(vuln.damageCondition)
        ? vuln.damageCondition
        : "always"
    },
    durationTurns: Math.max(0, toInt(src.durationTurns, 3)),
    basicAttack: createDefaultBasicAttack(src.basicAttack),
    skills: Array.isArray(src.skills)
      ? src.skills.map((sk) => createDefaultSkill(sk?.kind || "active", sk))
      : []
  };
}

function createDefaultCard(overrides = {}) {
  const src = isPlainObject(overrides) ? overrides : {};
  const rawStats = isPlainObject(src.stats) ? src.stats : {};

  const maxHp = Math.max(1, toInt(rawStats.maxHp ?? rawStats.hp, 100), toInt(rawStats.hp, 0));
  const hp = clamp(toInt(rawStats.hp, maxHp), 0, maxHp);
  const atk = Math.max(0, toNum(rawStats.atk, 18));
  const def = Math.max(0, toNum(rawStats.def, 10));
  const speed = Math.max(0, toNum(rawStats.speed, 10));

  const unitClass = CONSTANTS.UNIT_CLASSES[src.unitClass] ? src.unitClass : "fighter";

  const derivedArmor =
    src.maxArmor !== undefined
      ? Math.max(0, toInt(src.maxArmor, 0))
      : src.armor !== undefined
      ? Math.max(0, toInt(src.armor, 0))
      : Math.max(0, Math.floor(def * 2));
  const armor = clamp(
    src.armor !== undefined ? toInt(src.armor, derivedArmor) : derivedArmor,
    0,
    Math.max(derivedArmor, toInt(src.armor, 0))
  );
  const maxArmor = Math.max(derivedArmor, armor);

  const rawVehicle = isPlainObject(src.vehicle) ? src.vehicle : {};
  const rawBuilding = isPlainObject(src.building) ? src.building : {};
  const isVehicle = toBool(rawVehicle.isVehicle, unitClass === "vehicle");
  const isBuilding = toBool(rawBuilding.isBuilding, unitClass === "building");
  const immobile = toBool(rawBuilding.immobile, isBuilding);

  const maxAmmo = Math.max(0, toInt(src.maxAmmo ?? src.ammo, 0));
  const useAmmo = src.useAmmo !== undefined ? toBool(src.useAmmo, false) : maxAmmo > 0;
  const ammo = useAmmo
    ? clamp(toInt(src.ammo, maxAmmo), 0, Math.max(maxAmmo, toInt(src.ammo, 0)))
    : 0;

  const maxDurability = Math.max(0, toInt(src.maxDurability ?? src.durability, 0));
  const useDurability = src.useDurability !== undefined ? toBool(src.useDurability, false) : maxDurability > 0;
  const durability = useDurability
    ? clamp(toInt(src.durability, maxDurability), 0, Math.max(maxDurability, toInt(src.durability, 0)))
    : 0;

  const maxEnergy = Math.max(0, toInt(src.maxEnergy ?? src.energy, 0));
  const useEnergy = src.useEnergy !== undefined ? toBool(src.useEnergy, false) : maxEnergy > 0;
  const energy = useEnergy
    ? clamp(toInt(src.energy, 0), 0, Math.max(maxEnergy, toInt(src.energy, 0)))
    : 0;

  const radiation = clamp(toNum(src.radiation, 0), 0, CONSTANTS.RADIATION_DEFAULTS.max);
  const gradeRaw = src.grade || src.rarity || "N";
  const grade = CONSTANTS.GRADES.includes(gradeRaw) ? gradeRaw : "N";

  return {
    // --- 기존 v1/v3 하위 호환 필수 필드 ---
    uid: src.uid || makeId("card"),
    templateId: src.templateId || "tpl_custom",
    name: String(src.name || "신규 전술 카드"),
    grade,
    rarity: grade,
    imageUrl: typeof src.imageUrl === "string" ? src.imageUrl : "",
    isPixelArt: toBool(src.isPixelArt, false),
    assignedArmyId: src.assignedArmyId ?? null,
    stats: {
      hp,
      maxHp,
      atk,
      def,
      speed
    },
    ruleBlocks: Array.isArray(src.ruleBlocks) ? deepClone(src.ruleBlocks) : [],

    // --- 선택적 메타(설명 호환) ---
    cost: isPlainObject(src.cost) ? deepClone(src.cost) : Math.max(0, toNum(src.cost, 100)),
    desc: typeof src.desc === "string" ? src.desc : (typeof src.description === "string" ? src.description : ""),

    // --- v2 초자유도 전술 스키마 확장 필드 ---
    schemaVersion: CONSTANTS.SCHEMA_VERSION,
    isSkillCard: toBool(src.isSkillCard, false),
    isSubCard: toBool(src.isSubCard, false),
    noRecruit: toBool(src.noRecruit ?? src.isSubCard, false),
    hasStats: src.hasStats !== undefined ? toBool(src.hasStats, true) : true,
    unitClass,
    armor,
    maxArmor,
    resistPct: clamp(toNum(src.resistPct, 0), 0, 95),
    immunities: createDefaultImmunities(src.immunities),

    apCostMove: Math.max(0, toInt(src.apCostMove ?? src.apMoveCost, 1)),
    moveRange: immobile ? 0 : Math.max(0, toInt(src.moveRange, 3)),
    vision: Math.max(1, toInt(src.vision, 4)),
    moveTrait: CONSTANTS.MOVE_TRAITS[src.moveTrait] ? src.moveTrait : "ground",
    moveSpeedBuff: toNum(src.moveSpeedBuff, 0),

    useAmmo,
    ammo,
    maxAmmo: useAmmo ? maxAmmo : 0,
    useDurability,
    durability,
    maxDurability: useDurability ? maxDurability : 0,
    useEnergy,
    energy,
    maxEnergy: useEnergy ? maxEnergy : 0,
    equipments: Array.isArray(src.equipments) ? deepClone(src.equipments) : [],

    vehicle: {
      isVehicle,
      passengerCap: Math.max(0, toInt(rawVehicle.passengerCap, isVehicle ? 2 : 0)),
      shareMove: toBool(rawVehicle.shareMove, isVehicle)
    },
    building: {
      isBuilding,
      immobile,
      autoTurretSkillId: rawBuilding.autoTurretSkillId || null,
      energyInjectPerTurn: Math.max(0, toInt(rawBuilding.energyInjectPerTurn, 0)),
      energyInjectRadius: Math.max(0, toInt(rawBuilding.energyInjectRadius, 2)),
      supplyPerTurn: isPlainObject(rawBuilding.supplyPerTurn)
        ? deepClone(rawBuilding.supplyPerTurn)
        : { ammo: 0, durability: 0, hp: 0, ap: 0 }
    },

    radiation,
    radiationNoReviveThreshold: clamp(
      toNum(src.radiationNoReviveThreshold, CONSTANTS.RADIATION_DEFAULTS.noReviveThreshold),
      1,
      100
    ),
    isDead: toBool(src.isDead, hp <= 0),
    canRevive: toBool(src.canRevive, true),
    reviveRule: (() => {
      const rr = isPlainObject(src.reviveRule) ? src.reviveRule : {};
      return {
        enabled: toBool(rr.enabled, false),
        useMaxRevives: toBool(rr.useMaxRevives, false),
        maxRevives: Math.max(1, toInt(rr.maxRevives, 2)),
        useDecayPerRevive: toBool(rr.useDecayPerRevive, false),
        hpDecayPctPerRevive: clamp(toNum(rr.hpDecayPctPerRevive, 20), 0, 90),
        atkDecayPctPerRevive: clamp(toNum(rr.atkDecayPctPerRevive, 10), 0, 90)
      };
    })(),

    basicAttack: createDefaultBasicAttack(src.basicAttack),
    skills: Array.isArray(src.skills)
      ? src.skills.map((sk) => createDefaultSkill(sk?.kind || "active", sk))
      : [],
    skillCardTemplates: Array.isArray(src.skillCardTemplates)
      ? src.skillCardTemplates.map((sc) => createDefaultSkillCard(sc))
      : []
  };
}

/**
 * 구버전(v1/v3) 또는 일부 필드만 있는 DEV 커스텀 카드를 안전하게 정규화
 * - 입력 객체를 변형하지 않고 새 정규화 객체를 반환
 * - 기존 stats.atk / def / hp / speed 및 ruleBlocks 완벽 보존
 */
function normalizeCard(rawCard) {
  if (!isPlainObject(rawCard)) {
    return createDefaultCard();
  }
  return createDefaultCard(rawCard);
}

/* ============================================================================
 * 4. 유효성 검증 (CardSchema.validateCard)
 * ============================================================================ */
function validateCard(card) {
  const errors = [];
  if (!isPlainObject(card)) {
    return { ok: false, errors: ["카드 데이터가 객체가 아닙니다."] };
  }

  if (typeof card.name !== "string" || !card.name.trim()) {
    errors.push("카드 이름(name)이 비어 있습니다.");
  }
  if (!CONSTANTS.UNIT_CLASSES[card.unitClass]) {
    errors.push(`알 수 없는 유닛 분류(unitClass): ${card.unitClass}`);
  }
  if (!CONSTANTS.MOVE_TRAITS[card.moveTrait]) {
    errors.push(`알 수 없는 이동 특성(moveTrait): ${card.moveTrait}`);
  }

  // 스탯 검증
  const s = card.stats;
  if (!isPlainObject(s)) {
    errors.push("stats 객체가 누락되었습니다.");
  } else {
    if (!Number.isFinite(Number(s.maxHp)) || Number(s.maxHp) < 1) {
      errors.push("stats.maxHp는 1 이상이어야 합니다.");
    }
    if (!Number.isFinite(Number(s.hp)) || Number(s.hp) < 0 || Number(s.hp) > Number(s.maxHp)) {
      errors.push("stats.hp는 0 이상 maxHp 이하여야 합니다.");
    }
    if (!Number.isFinite(Number(s.atk)) || Number(s.atk) < 0) {
      errors.push("stats.atk는 0 이상이어야 합니다.");
    }
    if (!Number.isFinite(Number(s.def)) || Number(s.def) < 0) {
      errors.push("stats.def는 0 이상이어야 합니다.");
    }
    if (!Number.isFinite(Number(s.speed)) || Number(s.speed) < 0) {
      errors.push("stats.speed는 0 이상이어야 합니다.");
    }
  }

  // 방어/저항/방사능/자원 검증
  if (toNum(card.armor, -1) < 0 || toNum(card.maxArmor, -1) < 0 || toNum(card.armor, 0) > toNum(card.maxArmor, 0)) {
    errors.push("armor / maxArmor 수치가 올바르지 않습니다.");
  }
  if (toNum(card.resistPct, -1) < 0 || toNum(card.resistPct, 100) > 95) {
    errors.push("resistPct는 0~95 범위여야 합니다.");
  }
  if (toNum(card.radiation, -1) < 0 || toNum(card.radiation, 101) > 100) {
    errors.push("radiation은 0~100 범위여야 합니다.");
  }
  if (toNum(card.ammo, -1) < 0 || toNum(card.maxAmmo, -1) < 0) {
    errors.push("ammo / maxAmmo는 0 이상이어야 합니다.");
  }
  if (toNum(card.durability, -1) < 0 || toNum(card.maxDurability, -1) < 0) {
    errors.push("durability / maxDurability는 0 이상이어야 합니다.");
  }
  if (toNum(card.energy, -1) < 0 || toNum(card.maxEnergy, -1) < 0) {
    errors.push("energy / maxEnergy는 0 이상이어야 합니다.");
  }

  // 기본 공격 검증
  if (!isPlainObject(card.basicAttack)) {
    errors.push("basicAttack 객체가 누락되었습니다.");
  } else {
    const ba = card.basicAttack;
    if (!CONSTANTS.DELIVERY_TYPES[ba.delivery]) {
      errors.push(`basicAttack.delivery 값이 올바르지 않습니다: ${ba.delivery}`);
    }
    if (!CONSTANTS.JUDGMENT_TYPES[ba.judgment]) {
      errors.push(`basicAttack.judgment 값이 올바르지 않습니다: ${ba.judgment}`);
    }
    if (!CONSTANTS.AOE_SHAPES.includes(ba.aoeShape)) {
      errors.push(`basicAttack.aoeShape 값이 올바르지 않습니다: ${ba.aoeShape}`);
    }
    if (toInt(ba.hits, 0) < 1) {
      errors.push("basicAttack.hits는 1 이상이어야 합니다.");
    }
  }

  // 스킬 배열 검증
  if (!Array.isArray(card.skills)) {
    errors.push("skills는 배열이어야 합니다.");
  } else {
    card.skills.forEach((sk, si) => {
      const prefix = `skills[${si}]`;
      if (!isPlainObject(sk)) {
        errors.push(`${prefix}가 객체가 아닙니다.`);
        return;
      }
      if (!CONSTANTS.SKILL_KINDS.includes(sk.kind)) {
        errors.push(`${prefix}.kind가 올바르지 않습니다: ${sk.kind}`);
      }
      if (!CONSTANTS.TRIGGERS.includes(sk.trigger)) {
        errors.push(`${prefix}.trigger가 올바르지 않습니다: ${sk.trigger}`);
      }
      if (toInt(sk.cooldown, -1) < 0) {
        errors.push(`${prefix}.cooldown은 0 이상이어야 합니다.`);
      }
      if (
        toInt(sk.apCost, -1) < 0 ||
        toInt(sk.ammoCost, -1) < 0 ||
        toInt(sk.durabilityCost, -1) < 0 ||
        toInt(sk.energyCost, -1) < 0
      ) {
        errors.push(`${prefix}의 코스트(apCost/ammoCost/durabilityCost/energyCost)는 0 이상이어야 합니다.`);
      }

      if (Array.isArray(sk.conditions)) {
        sk.conditions.forEach((cond, ci) => {
          if (!isPlainObject(cond) || !CONSTANTS.CONDITION_TYPES.includes(cond.type)) {
            errors.push(`${prefix}.conditions[${ci}].type이 올바르지 않습니다.`);
          }
        });
      }

      const validateEffectList = (list, label) => {
        if (!Array.isArray(list)) return;
        list.forEach((eff, ei) => {
          if (!isPlainObject(eff)) {
            errors.push(`${prefix}.${label}[${ei}]가 객체가 아닙니다.`);
            return;
          }
          if (!CONSTANTS.EFFECT_TYPES.includes(eff.effectType)) {
            errors.push(`${prefix}.${label}[${ei}].effectType이 올바르지 않습니다: ${eff.effectType}`);
          }
          const ch = toNum(eff.chancePct, -1);
          if (ch < 1 || ch > 100) {
            errors.push(`${prefix}.${label}[${ei}].chancePct는 1~100 범위여야 합니다.`);
          }
          if (!CONSTANTS.TARGET_TYPES.includes(eff.target)) {
            errors.push(`${prefix}.${label}[${ei}].target이 올바르지 않습니다: ${eff.target}`);
          }
          if (Array.isArray(eff.targetClasses)) {
            for (const cls of eff.targetClasses) {
              if (!CONSTANTS.UNIT_CLASSES[cls]) {
                errors.push(`${prefix}.${label}[${ei}].targetClasses에 잘못된 분류: ${cls}`);
              }
            }
          }
        });
      };

      validateEffectList(sk.effects, "effects");
      validateEffectList(sk.afterEffects, "afterEffects");
    });
  }

  return {
    ok: errors.length === 0,
    errors
  };
}

/* ============================================================================
 * 5. 조건 평가기 (CardSchema.evaluateConditions)
 * ============================================================================ */
function compareNumeric(actual, op, target) {
  switch (op) {
    case ">=":
      return actual >= target;
    case "<=":
      return actual <= target;
    case "==":
      return actual === target;
    case ">":
      return actual > target;
    case "<":
      return actual < target;
    default:
      return actual >= target;
  }
}

function getUnitPosition(unit, context) {
  if (isPlainObject(context?.unitPos)) return context.unitPos;
  if (Number.isFinite(Number(unit?.x)) && Number.isFinite(Number(unit?.y))) {
    return { x: Number(unit.x), y: Number(unit.y) };
  }
  return null;
}

function evaluateSingleCondition(cond, context = {}) {
  if (!isPlainObject(cond)) return { passed: true, reason: "빈 조건 통과" };

  const unit = context.unit || context.attacker || context.card || null;
  const type = cond.type;
  let rawPassed = false;
  let reason = "";

  switch (type) {
    case "alone": {
      const radius = Math.max(1, toInt(cond.radius, 2));
      if (Number.isFinite(Number(context.alliesNearbyCount))) {
        rawPassed = Number(context.alliesNearbyCount) === 0;
        reason = `주변 ${radius}칸 아군 수=${context.alliesNearbyCount}`;
      } else if (Array.isArray(context.allies)) {
        const myPos = getUnitPosition(unit, context);
        const myUid = unit?.uid;
        const nearbyAllies = context.allies.filter((a) => {
          if (!a || a.isDead || (myUid && a.uid === myUid)) return false;
          if (!myPos) return true;
          return manhattanDist(myPos, a) <= radius;
        });
        rawPassed = nearbyAllies.length === 0;
        reason = `주변 ${radius}칸 아군 수=${nearbyAllies.length}`;
      } else {
        rawPassed = false;
        reason = "주변 아군 정보 없음";
      }
      break;
    }

    case "nearbyCount": {
      const radius = Math.max(1, toInt(cond.radius, 2));
      const side = cond.side || "enemy";
      const op = cond.op || ">=";
      const expected = Math.max(0, toInt(cond.count, 1));
      const classFilter = Array.isArray(cond.unitClasses) ? cond.unitClasses : [];
      const myPos = getUnitPosition(unit, context);
      const myUid = unit?.uid;

      let pool = [];
      if (side === "enemy" && Array.isArray(context.enemies)) {
        pool = context.enemies;
      } else if (side === "ally" && Array.isArray(context.allies)) {
        pool = context.allies;
      } else if (side === "any") {
        pool = [
          ...(Array.isArray(context.allies) ? context.allies : []),
          ...(Array.isArray(context.enemies) ? context.enemies : [])
        ];
      } else if (Array.isArray(context.units)) {
        pool = context.units;
      }

      const matched = pool.filter((u) => {
        if (!u || u.isDead || (myUid && u.uid === myUid)) return false;
        if (classFilter.length > 0 && !classFilter.includes(u.unitClass)) return false;
        if (myPos && Number.isFinite(Number(u.x)) && Number.isFinite(Number(u.y))) {
          return manhattanDist(myPos, u) <= radius;
        }
        return true;
      });

      const actualCount =
        pool.length === 0 && Number.isFinite(Number(context.nearbyCount))
          ? Number(context.nearbyCount)
          : matched.length;

      rawPassed = compareNumeric(actualCount, op, expected);
      reason = `주변 ${radius}칸 ${side} 수=${actualCount} (${op} ${expected})`;
      break;
    }

    case "hpBelowPct": {
      const hp = toNum(unit?.stats?.hp ?? unit?.curHp, 100);
      const maxHp = Math.max(1, toNum(unit?.stats?.maxHp ?? unit?.maxHp, 100));
      const pct = (hp / maxHp) * 100;
      const threshold = clamp(toNum(cond.value, 50), 0, 100);
      rawPassed = pct <= threshold;
      reason = `HP ${pct.toFixed(1)}% <= ${threshold}%`;
      break;
    }

    case "hpAbovePct": {
      const hp = toNum(unit?.stats?.hp ?? unit?.curHp, 100);
      const maxHp = Math.max(1, toNum(unit?.stats?.maxHp ?? unit?.maxHp, 100));
      const pct = (hp / maxHp) * 100;
      const threshold = clamp(toNum(cond.value, 50), 0, 100);
      rawPassed = pct >= threshold;
      reason = `HP ${pct.toFixed(1)}% >= ${threshold}%`;
      break;
    }

    case "ammoZero": {
      const ammo = toInt(unit?.ammo, 0);
      rawPassed = ammo <= 0;
      reason = `현재 탄창=${ammo}`;
      break;
    }

    case "onTerrain": {
      const curTerrain = String(context.terrain || unit?.terrain || "");
      const list = Array.isArray(cond.terrains)
        ? cond.terrains
        : cond.terrain
        ? [String(cond.terrain)]
        : [];
      rawPassed = list.includes(curTerrain);
      reason = `현재 지형(${curTerrain}) in [${list.join(",")}]`;
      break;
    }

    case "winRateAbove": {
      let wr = toNum(context.winRate, 0);
      if (wr > 0 && wr <= 1) wr *= 100;
      const threshold = clamp(toNum(cond.value, 50), 0, 100);
      rawPassed = wr >= threshold;
      reason = `승률 ${wr.toFixed(1)}% >= ${threshold}%`;
      break;
    }

    case "stateActive": {
      const targetState = String(cond.stateName || "");
      const states = new Set([
        ...(Array.isArray(context.states) ? context.states : []),
        ...(Array.isArray(unit?.activeStates) ? unit.activeStates : [])
      ]);
      rawPassed = Boolean(targetState) && states.has(targetState);
      reason = `상태 [${targetState}] 활성=${rawPassed}`;
      break;
    }

    default: {
      rawPassed = true;
      reason = `미등록 조건(${type}) 기본 통과`;
      break;
    }
  }

  const passed = cond.negate ? !rawPassed : rawPassed;
  return {
    id: cond.id || null,
    type,
    passed,
    negate: Boolean(cond.negate),
    reason
  };
}

function evaluateConditions(conditions, context = {}) {
  if (!Array.isArray(conditions) || conditions.length === 0) {
    return { passed: true, results: [] };
  }
  const results = conditions.map((c) => evaluateSingleCondition(c, context));
  const passed = results.every((r) => r.passed);
  return { passed, results };
}

/* ============================================================================
 * 6. 피해 & 치유 & 부활 계산 파이프라인
 * ============================================================================ */
function mergePierceFlags(...sources) {
  const out = createDefaultPierce();
  for (const src of sources) {
    if (!isPlainObject(src)) continue;
    for (const key of Object.keys(out)) {
      if (src[key] === true) out[key] = true;
    }
  }
  // 절대 관통은 지형·영혼·방어력 관통을 모두 포함
  if (out.absolutePierce) {
    out.terrainPierce = true;
    out.soulPierce = true;
    out.armorPierce = true;
  }
  return out;
}

function detectImmunityBlock(defender, { delivery, judgment, effectType, context }) {
  const imm = createDefaultImmunities(defender?.immunities);

  // 1) 전체 공격 면역
  if (imm.all) {
    return { blocked: true, reason: "전체 공격 면역(all)" };
  }

  // 2) 조건부 면역 평가
  if (isPlainObject(imm.conditional)) {
    const condList = Array.isArray(imm.conditional.conditions)
      ? imm.conditional.conditions
      : imm.conditional.condition
      ? [imm.conditional.condition]
      : [];
    const condCheck = evaluateConditions(condList, {
      ...context,
      unit: defender
    });
    if (condCheck.passed) {
      const targetKeys = Array.isArray(imm.conditional.immuneTo)
        ? imm.conditional.immuneTo
        : ["all"];
      if (
        targetKeys.includes("all") ||
        targetKeys.includes(delivery) ||
        targetKeys.includes(judgment) ||
        targetKeys.includes(effectType)
      ) {
        return { blocked: true, reason: "조건부 면역 발동" };
      }
    }
  }

  // 3) 분류별 면역
  if (effectType === "dot" && imm.dot) {
    return { blocked: true, reason: "도트 피해 면역(dot)" };
  }
  if (effectType === "cc" && imm.cc) {
    return { blocked: true, reason: "상태이상 면역(cc)" };
  }
  if ((delivery === "melee" || judgment === "melee") && imm.melee) {
    return { blocked: true, reason: "근접 공격 면역(melee)" };
  }
  if (
    (delivery === "projectile" || delivery === "aoe_projectile") &&
    imm.projectile
  ) {
    return { blocked: true, reason: "발사체 면역(projectile)" };
  }
  if ((delivery === "aoe" || delivery === "aoe_projectile") && imm.aoe) {
    return { blocked: true, reason: "범위 공격 면역(aoe)" };
  }

  return { blocked: false, reason: null };
}

function checkSkillCardVulnerability(defender, context = {}) {
  if (!defender?.isSkillCard) {
    return { vulnerable: true, reason: null };
  }
  if (defender.hasStats === false) {
    return { vulnerable: false, reason: "종속 스킬 카드: HP/스탯 미부여 (피격 불가)" };
  }
  if (!isPlainObject(defender.vulnerability)) {
    return { vulnerable: true, reason: null };
  }
  const cond = defender.vulnerability.damageCondition || "always";
  const states = new Set([
    ...(Array.isArray(context.defenderStates) ? context.defenderStates : []),
    ...(Array.isArray(defender.activeStates) ? defender.activeStates : [])
  ]);

  if (cond === "invulnerable") {
    return { vulnerable: false, reason: "종속 스킬 카드: 무적 상태" };
  }
  const hasCharging = states.has("charging") || Boolean(defender.isCharging || defender.chargingState);
  const hasStunOrStagger =
    states.has("stunned") ||
    states.has("stagger") ||
    (Array.isArray(defender.statuses) &&
      defender.statuses.some((st) => {
        if (!st) return false;
        const k = typeof st === "string" ? st : st.ccType || st.id || st.type || "";
        const rem = typeof st === "object" ? (st.remainingTurns ?? st.turnsLeft ?? 1) : 1;
        return rem > 0 && (k === "stun" || k === "stunned" || k === "stagger");
      }));
  if (cond === "only_while_charging" && !hasCharging) {
    return { vulnerable: false, reason: "종속 스킬 카드: 차징/돌진 중일 때만 피격 가능" };
  }
  if (cond === "only_when_stunned" && !hasStunOrStagger) {
    return { vulnerable: false, reason: "종속 스킬 카드: 스턴/경직 상태일 때만 피격 가능" };
  }
  return { vulnerable: true, reason: null };
}

/**
 * 표준 피해 계산 파이프라인
 * 순서: 스킬카드 피격조건 -> 공격 면역 -> 원시 피해 -> 방어력(관통/파괴/붕괴) -> 저항(무시/파괴/%) -> 방사능(0~100) 피해 증폭
 */
/**
 * 효과 배열의 range_mod를 합산해 실제 유효 사거리 / 최소 사거리 / AoE 반경 / 방향 모드를 계산
 */
function resolveActionGeometry(actionDef = {}) {
  const act = isPlainObject(actionDef) ? actionDef : {};
  const delivery = CONSTANTS.DELIVERY_TYPES[act.delivery] ? act.delivery : "melee";
  const judgment = CONSTANTS.JUDGMENT_TYPES[act.judgment] ? act.judgment : (delivery === "melee" ? "melee" : "ranged");
  const isRangedLike = judgment === "ranged" || delivery === "projectile" || delivery === "aoe_projectile";

  let range = Math.max(0, toInt(act.range, delivery === "melee" ? 1 : 3));
  let minRange =
    act.minRange !== undefined && act.minRange !== ""
      ? Math.max(0, toInt(act.minRange, 0))
      : isRangedLike && range >= 2
      ? 2
      : 0;
  const isAoeDelivery = ["aoe", "aoe_projectile", "aoe_heal", "aoe_heal_projectile"].includes(delivery);
  let aoeRadius = Math.max(isAoeDelivery ? 1 : 0, toInt(act.aoeRadius, isAoeDelivery ? 1 : 0));
  let directionMode = CONSTANTS.DIRECTION_MODES[act.directionMode]
    ? act.directionMode
    : isRangedLike || delivery === "aoe_heal_projectile"
    ? "8dir"
    : "any";

  const effects = Array.isArray(act.effects) ? act.effects : [];
  for (const ef of effects) {
    if (!ef) continue;
    const t = ef.effectType || ef.type;
    if (t !== "range_mod") continue;
    range = Math.max(0, range + toInt(ef.rangeBonus ?? ef.rangeDelta, 0));
    if (ef.minRangeOverride !== undefined && ef.minRangeOverride !== "" && toInt(ef.minRangeOverride, -1) >= 0) {
      minRange = Math.max(0, toInt(ef.minRangeOverride, 0));
    }
    aoeRadius = Math.max(0, aoeRadius + toInt(ef.aoeRadiusBonus ?? ef.aoeDelta, 0));
    if (CONSTANTS.DIRECTION_MODES[ef.directionModeOverride]) {
      directionMode = ef.directionModeOverride;
    }
  }
  return {
    range,
    minRange,
    aoeRadius,
    aoeShape: CONSTANTS.AOE_SHAPES.includes(act.aoeShape) ? act.aoeShape : "circle",
    directionMode,
    projectileSpeed: Math.max(0, toInt(act.projectileSpeed, 0)),
    delivery,
    judgment
  };
}

/**
 * 효과 배열의 pierce_rule, armor_break, resist_break를 집계 (하위 호환 pierce 플래그 포함)
 */
function resolveActionPierceEffects(actionDef = {}, extraEffect = null) {
  const act = isPlainObject(actionDef) ? actionDef : {};
  const flags = createDefaultPierce(act.pierce || act.pierceFlags);
  let armorBreakFlatBefore = 0;
  let armorBreakFlatAfter = 0;
  let armorBreakPctBefore = 0;
  let armorBreakPctAfter = 0;
  let resistBreakFlatBefore = 0;
  let resistBreakFlatAfter = 0;
  let resistBreakFull = false;

  const scanList = [];
  if (Array.isArray(act.effects)) scanList.push(...act.effects);
  if (extraEffect) scanList.push(extraEffect);

  for (const ef of scanList) {
    if (!ef) continue;
    const t = ef.effectType || ef.type;
    if (t === "pierce_rule") {
      if (ef.terrainPierce) flags.terrainPierce = true;
      if (ef.soulPierce) flags.soulPierce = true;
      if (ef.armorPierce) flags.armorPierce = true;
      if (ef.resistIgnore) flags.resistIgnore = true;
      if (ef.absolutePierce) flags.absolutePierce = true;
    } else if (t === "armor_break") {
      flags.armorBreak = true;
      const before = ef.applyBeforeDamage !== false;
      if (ef.mode === "pct") {
        const pct = clamp(toNum(ef.pctPerHit ?? ef.armorBreakPct ?? ef.amountPerHit, 0), 0, 100);
        if (before) armorBreakPctBefore = Math.min(100, armorBreakPctBefore + pct);
        else armorBreakPctAfter = Math.min(100, armorBreakPctAfter + pct);
      } else {
        const flat = Math.max(0, toNum(ef.amountPerHit ?? ef.amount ?? ef.value, 1));
        if (before) armorBreakFlatBefore += flat;
        else armorBreakFlatAfter += flat;
      }
    } else if (t === "resist_break") {
      flags.resistBreak = true;
      if (ef.fullBreak || ef.resistBreakFull) resistBreakFull = true;
      const amt = clamp(toNum(ef.amountPerHit ?? ef.amount ?? ef.resistBreakAmount, 5), 0, 95);
      if (ef.applyBeforeDamage !== false) resistBreakFlatBefore = Math.min(95, resistBreakFlatBefore + amt);
      else resistBreakFlatAfter = Math.min(95, resistBreakFlatAfter + amt);
    }
    if (ef.pierce || ef.pierceFlags) {
      const merged = mergePierceFlags(flags, ef.pierce, ef.pierceFlags);
      Object.assign(flags, merged);
    }
  }

  return {
    flags,
    armorBreakFlatBefore,
    armorBreakFlatAfter,
    armorBreakPctBefore,
    armorBreakPctAfter,
    resistBreakFlatBefore,
    resistBreakFlatAfter,
    resistBreakFull
  };
}

function calculateDamagePipeline({
  attacker = null,
  defender = null,
  skill = null,
  effect = null,
  terrain = null,
  rngRoll = null,
  context = {}
} = {}) {
  const logs = [];
  const safeAttacker = isPlainObject(attacker) ? attacker : createDefaultCard();
  const safeDefender = isPlainObject(defender) ? defender : createDefaultCard();
  const safeSkill = isPlainObject(skill) ? skill : safeAttacker.basicAttack || createDefaultBasicAttack();
  const safeEffect = isPlainObject(effect) ? effect : null;

  const delivery = safeEffect?.delivery || safeSkill.delivery || "melee";
  const judgment = safeEffect?.judgment || safeSkill.judgment || "melee";
  const effectType = safeEffect?.effectType || safeEffect?.type || "damage";

  const resolvedEff = resolveActionPierceEffects(safeSkill, safeEffect);
  const pierce = mergePierceFlags(
    safeSkill.pierce,
    safeSkill.pierceFlags,
    safeEffect?.pierce,
    safeEffect?.pierceFlags,
    resolvedEff.flags
  );

  // 0) 확률 롤 체크 (rngRoll: 0~1 또는 0~100 모두 지원)
  if (rngRoll !== null && rngRoll !== undefined && safeEffect) {
    const chance = clamp(toNum(safeEffect.chancePct, 100), 1, 100);
    const rawRoll = toNum(rngRoll, 0);
    const rollPct = clamp(rawRoll > 1 ? rawRoll : rawRoll * 100, 0, 100);
    if (chance < 100 && rollPct > chance) {
      logs.push(`확률 미발동 (${rollPct.toFixed(1)} > ${chance}%)`);
      return {
        finalHpDamage: 0,
        armorDamage: 0,
        armorBroken: false,
        resistReduced: 0,
        resistDelta: 0,
        radiationBonus: 0,
        blockedByImmunity: false,
        immunityReason: null,
        missedByChance: true,
        rawDamage: 0,
        pierceUsed: pierce,
        logs
      };
    }
  }

  // 1) 종속 스킬 카드 특수 피격 조건 체크
  const vulnCheck = checkSkillCardVulnerability(safeDefender, {
    ...context,
    terrain
  });
  if (!vulnCheck.vulnerable) {
    logs.push(vulnCheck.reason);
    return {
      finalHpDamage: 0,
      armorDamage: 0,
      armorBroken: false,
      resistReduced: 0,
      resistDelta: 0,
      radiationBonus: 0,
      blockedByImmunity: true,
      immunityReason: vulnCheck.reason,
      missedByChance: false,
      rawDamage: 0,
      pierceUsed: pierce,
      logs
    };
  }

  // 2) 공격 면역 체크
  const immCheck = detectImmunityBlock(safeDefender, {
    delivery,
    judgment,
    effectType,
    context: { ...context, terrain }
  });
  if (immCheck.blocked) {
    logs.push(`피해 무효화: ${immCheck.reason}`);
    return {
      finalHpDamage: 0,
      armorDamage: 0,
      armorBroken: false,
      resistReduced: 0,
      resistDelta: 0,
      radiationBonus: 0,
      blockedByImmunity: true,
      immunityReason: immCheck.reason,
      missedByChance: false,
      rawDamage: 0,
      pierceUsed: pierce,
      logs
    };
  }

  // 3) 원시 피해 계산 (피해 + ATK 계수 * 타수)
  if (delivery === "status_only" && !safeEffect) {
    logs.push("무피해 상태이상 전용 전달 방식(status_only): 피해 0");
    return {
      finalHpDamage: 0,
      armorDamage: 0,
      armorBroken: false,
      resistReduced: 0,
      resistDelta: 0,
      radiationBonus: 0,
      blockedByImmunity: false,
      immunityReason: null,
      missedByChance: false,
      rawDamage: 0,
      pierceUsed: pierce,
      logs
    };
  }

  const atk = Math.max(0, toNum(safeAttacker.stats?.atk ?? safeAttacker.atk, 0));
  const rawFlat =
    safeEffect?.damage ??
    safeEffect?.flatDamage ??
    safeEffect?.power ??
    safeEffect?.amount ??
    safeSkill.damage ??
    0;
  const flatDmg = Math.max(0, toNum(rawFlat, 0));
  const effScale =
    safeEffect?.damageScalePct ??
    safeEffect?.scalePct ??
    (safeEffect?.scaleAtk !== undefined ? toNum(safeEffect.scaleAtk, 1) * 100 : undefined);
  const defaultSkillScale = safeSkill.isBasic === true ? 100 : 0;
  const scalePct = Math.max(0, toNum(effScale ?? safeSkill.damageScalePct, defaultSkillScale));
  const hits = Math.max(1, toInt(safeEffect?.hits ?? safeSkill.hits, 1));

  // 충돌/단일 피해(flatDamage만 지정된 경우)는 ATK 중복 합산 방지
  const effectiveAtk = safeEffect?.flatDamage !== undefined && effScale === undefined ? 0 : atk;
  const singleHitRaw = flatDmg + effectiveAtk * (scalePct / 100);
  const rawDamage = Math.max(0, singleHitRaw * hits);
  logs.push(`원시 피해: ${rawDamage.toFixed(1)} (타수 ${hits}, ATK ${effectiveAtk} × ${scalePct}% + 피해 ${flatDmg})`);

  // 4) 방어력(붕괴형 실드) 관통 / 파괴 / 흡수 단계
  const curArmor = Math.max(0, toNum(safeDefender.armor, 0));
  let armorDamage = 0;
  let armorBroken = false;
  let remainingAfterArmor = rawDamage;

  if (pierce.absolutePierce || pierce.armorPierce) {
    logs.push(
      pierce.absolutePierce
        ? "절대 관통 발동: 방어력·유닛·지형 무시"
        : "방어력 관통 발동: 방어력 무시하고 HP 직격"
    );
    if (pierce.armorBreak && curArmor > 0) {
      const hasEffBreak =
        resolvedEff.armorBreakFlatBefore > 0 ||
        resolvedEff.armorBreakFlatAfter > 0 ||
        resolvedEff.armorBreakPctBefore > 0 ||
        resolvedEff.armorBreakPctAfter > 0;
      if (hasEffBreak) {
        const flatTot = resolvedEff.armorBreakFlatBefore + resolvedEff.armorBreakFlatAfter;
        const pctTot = Math.min(100, resolvedEff.armorBreakPctBefore + resolvedEff.armorBreakPctAfter);
        armorDamage = Math.min(curArmor, Math.round(flatTot + Math.ceil(curArmor * (pctTot / 100))));
      } else {
        const breakPct = clamp(toNum(safeEffect?.armorBreakPct, 100), 0, 100);
        armorDamage = Math.ceil(curArmor * (breakPct / 100));
      }
      armorBroken = curArmor - armorDamage <= 0;
      logs.push(`방어력 파괴 동시 적용: 방어력 -${armorDamage}${armorBroken ? " (붕괴!)" : ""}`);
    }
  } else if (curArmor > 0) {
    let workingArmor = curArmor;
    if (pierce.armorBreak) {
      const hasEffBreakBefore = resolvedEff.armorBreakFlatBefore > 0 || resolvedEff.armorBreakPctBefore > 0;
      const hasEffBreakAfter = resolvedEff.armorBreakFlatAfter > 0 || resolvedEff.armorBreakPctAfter > 0;
      if (hasEffBreakBefore) {
        const shattered = Math.min(
          workingArmor,
          Math.round(resolvedEff.armorBreakFlatBefore + Math.ceil(workingArmor * (resolvedEff.armorBreakPctBefore / 100)))
        );
        armorDamage += shattered;
        workingArmor = Math.max(0, workingArmor - shattered);
        logs.push(`타수당 방어력 파괴(선적용): -${shattered} (잔여 ${workingArmor})`);
      } else if (!hasEffBreakAfter) {
        const breakPct = clamp(toNum(safeEffect?.armorBreakPct, 100), 0, 100);
        const shattered = Math.ceil(workingArmor * (breakPct / 100));
        armorDamage += shattered;
        workingArmor = Math.max(0, workingArmor - shattered);
        logs.push(`방어력 파괴 발동: 방어력 -${shattered} (잔여 ${workingArmor})`);
      }
    }
    if (workingArmor > 0 && remainingAfterArmor > 0) {
      const absorbed = Math.min(workingArmor, remainingAfterArmor);
      armorDamage += absorbed;
      workingArmor = Math.max(0, workingArmor - absorbed);
      remainingAfterArmor = Math.max(0, remainingAfterArmor - absorbed);
      logs.push(`방어력 흡수: -${absorbed.toFixed(1)} (잔여 방어력 ${workingArmor.toFixed(1)})`);
    }
    if (workingArmor > 0 && (resolvedEff.armorBreakFlatAfter > 0 || resolvedEff.armorBreakPctAfter > 0)) {
      const postBreak = Math.min(
        workingArmor,
        Math.round(resolvedEff.armorBreakFlatAfter + Math.ceil(workingArmor * (resolvedEff.armorBreakPctAfter / 100)))
      );
      armorDamage += postBreak;
      workingArmor = Math.max(0, workingArmor - postBreak);
      logs.push(`타수당 방어력 파괴(후적용): -${postBreak} (잔여 ${workingArmor})`);
    }
    armorBroken = curArmor > 0 && workingArmor <= 0;
    if (armorBroken) {
      logs.push("방어력 붕괴!");
    }
  }

  // 5) 저항(%) 무시 / 파괴 / 경감 단계
  const curResist = clamp(toNum(safeDefender.resistPct, 0), 0, 95);
  let resistDelta = 0;
  let effectiveResist = curResist;

  if (pierce.resistBreak && curResist > 0) {
    const breakFull = Boolean(resolvedEff.resistBreakFull || toBool(safeEffect?.resistBreakFull, false));
    const hasEffResist = resolvedEff.resistBreakFlatBefore > 0 || resolvedEff.resistBreakFlatAfter > 0;
    const rawBreakAmt = breakFull
      ? curResist
      : hasEffResist
      ? clamp(resolvedEff.resistBreakFlatBefore + resolvedEff.resistBreakFlatAfter, 0, curResist)
      : clamp(toNum(safeEffect?.resistBreakAmount, 25), 0, curResist);
    resistDelta = Math.min(curResist, rawBreakAmt);
    const applyBefore = breakFull || !hasEffResist || resolvedEff.resistBreakFlatBefore > 0;
    if (applyBefore) {
      const preAmt = breakFull ? curResist : hasEffResist ? Math.min(curResist, resolvedEff.resistBreakFlatBefore) : resistDelta;
      effectiveResist = Math.max(0, curResist - preAmt);
    }
    logs.push(`저항 파괴 발동: 저항 ${curResist}% -> ${Math.max(0, curResist - resistDelta)}% (-${resistDelta}%)`);
  }

  if (pierce.resistIgnore) {
    effectiveResist = 0;
    logs.push("저항 무시 발동: 적용 저항 0%");
  }

  const resistReduced = remainingAfterArmor * (effectiveResist / 100);
  const afterResist = Math.max(0, remainingAfterArmor - resistReduced);
  if (resistReduced > 0) {
    logs.push(`저항(${effectiveResist}%) 경감: -${resistReduced.toFixed(1)}`);
  }

  // 6) 방사능(0~100) 비례 받는 피해 증폭
  const rad = clamp(toNum(safeDefender.radiation, 0), 0, CONSTANTS.RADIATION_DEFAULTS.max);
  const dmgPerRad = Math.max(
    0,
    toNum(safeDefender.radiationDmgTakenPerPointPct, CONSTANTS.RADIATION_DEFAULTS.dmgTakenPerPointPct)
  );
  const radAmpPct = rad * dmgPerRad;
  const radiationBonus = afterResist * (radAmpPct / 100);
  if (radiationBonus > 0) {
    logs.push(`방사능(${rad}) 피해 증폭(+${radAmpPct.toFixed(1)}%): +${radiationBonus.toFixed(1)}`);
  }

  const finalHpDamage = Math.max(0, Math.round(afterResist + radiationBonus));

  return {
    finalHpDamage,
    armorDamage: Math.round(armorDamage),
    armorBroken,
    resistReduced: Math.round(resistReduced),
    resistDelta: Math.round(resistDelta),
    radiationBonus: Math.round(radiationBonus),
    blockedByImmunity: false,
    immunityReason: null,
    missedByChance: false,
    rawDamage: Math.round(rawDamage),
    pierceUsed: pierce,
    logs
  };
}

/**
 * 방사능 부활 가능 여부 판정
 */
function canUnitRevive(target, reviveEffect = {}) {
  if (!isPlainObject(target)) {
    return { allowed: false, reason: "부활 대상이 유효하지 않습니다." };
  }
  if (target.canRevive === false) {
    return { allowed: false, reason: "부활 불가(canRevive=false) 상태입니다." };
  }
  const revCount = Math.max(0, toInt(target.reviveCount, 0));
  const rr = isPlainObject(target.reviveRule) ? target.reviveRule : null;
  if (rr?.enabled && rr.useMaxRevives && toInt(rr.maxRevives, 0) > 0 && revCount >= toInt(rr.maxRevives, 0)) {
    return {
      allowed: false,
      reason: `부활 횟수 제한 초과 (${revCount}/${toInt(rr.maxRevives, 0)}회)`
    };
  }
  if (reviveEffect?.useReviveLimit && toInt(reviveEffect.maxRevives, 0) > 0 && revCount >= toInt(reviveEffect.maxRevives, 0)) {
    return {
      allowed: false,
      reason: `스킬 부활 횟수 제한 초과 (${revCount}/${toInt(reviveEffect.maxRevives, 0)}회)`
    };
  }
  const ignoreRad = toBool(reviveEffect?.ignoreRadiationBlock, false);
  const rad = clamp(toNum(target.radiation, 0), 0, CONSTANTS.RADIATION_DEFAULTS.max);
  const threshold = clamp(
    toNum(target.radiationNoReviveThreshold, CONSTANTS.RADIATION_DEFAULTS.noReviveThreshold),
    1,
    100
  );
  if (!ignoreRad && rad >= threshold) {
    return {
      allowed: false,
      reason: `방사능 수치(${rad})가 부활 불가 임계치(${threshold}) 이상입니다.`
    };
  }
  return { allowed: true, reason: "부활 가능" };
}

/**
 * 표준 치유 계산 파이프라인 (방사능 비례 힐량 감소 적용)
 */
function calculateHealPipeline({ healer = null, target = null, baseHeal = 0, ignoreRadiation = false } = {}) {
  const logs = [];
  const rawHeal = Math.max(0, toNum(baseHeal, 0));
  const rad = clamp(toNum(target?.radiation, 0), 0, CONSTANTS.RADIATION_DEFAULTS.max);
  const reducePerPoint = Math.max(
    0,
    toNum(target?.radiationHealReducePerPointPct, CONSTANTS.RADIATION_DEFAULTS.healReducePerPointPct)
  );
  const reductionPct = ignoreRadiation ? 0 : clamp(rad * reducePerPoint, 0, 100);
  const radiationReduced = rawHeal * (reductionPct / 100);
  const finalHeal = Math.max(0, Math.round(rawHeal - radiationReduced));

  if (reductionPct > 0) {
    logs.push(`방사능(${rad}) 치유 감소(-${reductionPct.toFixed(1)}%): ${rawHeal} -> ${finalHeal}`);
  } else {
    logs.push(`치유량 적용: +${finalHeal}${healer?.name ? ` (시전자: ${healer.name})` : ""}`);
  }

  return {
    finalHeal,
    baseHeal: Math.round(rawHeal),
    radiationReduced: Math.round(radiationReduced),
    reductionPct,
    canRevive: canUnitRevive(target).allowed,
    logs
  };
}

/* ============================================================================
 * 7. 기본 스타터 카드 프리셋 4종 (CardSchema.PRESET_CARDS)
 *    - 파이터(돌진/벽꿍/단독패시브)
 *    - 올라운더(발사체/탄창/절대관통/도트/지형파괴)
 *    - 서포터(범위치유발사체/정화/부활/치유장판)
 *    - 타이탄(끌어당김/후킹/감염3단계/종속스킬카드소환)
 * ============================================================================ */
const PRESET_CARDS = Object.freeze([
  // 1) 근접 돌진 파이터
  createDefaultCard({
    uid: "preset_vanguard_charger",
    templateId: "preset_vanguard_charger",
    name: "선봉 파쇄기병",
    grade: "SR",
    unitClass: "fighter",
    desc: "점프 기동과 방어력 파괴 기본공격, 자가 HP 비례 돌진·벽꿍을 보유한 돌파형 파이터.",
    cost: 220,
    stats: { hp: 160, maxHp: 160, atk: 28, def: 14, speed: 14 },
    armor: 60,
    maxArmor: 60,
    resistPct: 15,
    apCostMove: 1,
    moveRange: 4,
    vision: 4,
    moveTrait: "jump",
    durability: 12,
    maxDurability: 12,
    basicAttack: createDefaultBasicAttack({
      name: "파쇄 랜스 찌르기",
      delivery: "melee",
      judgment: "melee",
      range: 1,
      hits: 1,
      damage: 6,
      damageScalePct: 100,
      apCost: 1,
      durabilityCost: 1,
      pierce: { armorBreak: true }
    }),
    skills: [
      createDefaultSkill("active", {
        id: "sk_vanguard_charge",
        name: "강철 돌파 돌진",
        desc: "직선으로 끝까지 돌진해 적을 밀어내며 자가 최대HP 20% 피해 및 벽꿍 경직을 부여합니다.",
        trigger: "onManual",
        delivery: "melee",
        judgment: "melee",
        range: 4,
        cooldown: 2,
        apCost: 1,
        durabilityCost: 2,
        effects: [
          createDefaultEffect("mobility", {
            id: "eff_charge_push",
            chancePct: 100,
            target: "enemy",
            mobilityType: "charge",
            distance: 4,
            selfHpPct: 20,
            wallSlamDamage: 35,
            wallSlamCc: "stagger",
            wallSlamCcDuration: 1,
            blocksOnUnit: false,
            blocksOnWall: true
          }),
          createDefaultEffect("cc", {
            id: "eff_charge_stun_chance",
            chancePct: 50,
            target: "enemy",
            ccType: "stun",
            duration: 1,
            apPenalty: 1
          })
        ],
        afterEffects: [
          createDefaultEffect("resource_ops", {
            id: "eff_charge_recoil",
            chancePct: 100,
            target: "self",
            statBuffs: { armor: -10, atk: 6, duration: 1 },
            note: "돌진 반동: 방어막 -10, 공격력 +6 (1턴)"
          })
        ]
      }),
      createDefaultSkill("passive", {
        id: "sk_vanguard_lone_wolf",
        name: "고립 투지",
        desc: "턴 시작 시 주변 2칸 내 아군이 없으면 공용 AP +1 및 공격력 버프를 얻습니다.",
        trigger: "turnStart",
        cooldown: 0,
        conditions: [createDefaultCondition("alone", { radius: 2 })],
        effects: [
          createDefaultEffect("resource_ops", {
            id: "eff_lone_ap",
            chancePct: 100,
            target: "self",
            apDelta: 1,
            statBuffs: { atk: 8, duration: 1 }
          })
        ]
      })
    ]
  }),

  // 2) 발사체 + 탄창 + 관통 원거리
  createDefaultCard({
    uid: "preset_railgun_sniper",
    templateId: "preset_railgun_sniper",
    name: "레일건 방사선 저격수",
    grade: "SSR",
    unitClass: "allrounder",
    desc: "탄창 기반 관통 발사체, 절대 관통 + 저항 파괴 + 커스텀 도트(1%×10틱) + 방사능 부여 특화.",
    cost: 340,
    stats: { hp: 110, maxHp: 110, atk: 34, def: 8, speed: 13 },
    armor: 30,
    maxArmor: 30,
    resistPct: 10,
    apCostMove: 1,
    moveRange: 3,
    vision: 6,
    moveTrait: "ground",
    ammo: 6,
    maxAmmo: 6,
    basicAttack: createDefaultBasicAttack({
      name: "철갑 레일 탄환",
      delivery: "projectile",
      judgment: "ranged",
      range: 5,
      hits: 1,
      damage: 8,
      damageScalePct: 105,
      apCost: 1,
      ammoCost: 1,
      pierce: { terrainPierce: true, armorPierce: true }
    }),
    skills: [
      createDefaultSkill("active", {
        id: "sk_railgun_pierce_shot",
        name: "열핵 절대관통 사격",
        desc: "방어력·유닛·지형을 전부 관통하고 저항을 파괴하며 방사능과 1%×10틱 도트를 부여합니다.",
        trigger: "onManual",
        delivery: "projectile",
        judgment: "ranged",
        range: 6,
        aoeShape: "line",
        cooldown: 3,
        apCost: 1,
        ammoCost: 2,
        pierce: { absolutePierce: true, resistBreak: true },
        effects: [
          createDefaultEffect("damage", {
            id: "eff_rail_dmg",
            chancePct: 100,
            target: "enemy",
            damage: 15,
            damageScalePct: 130,
            hits: 1,
            resistBreakAmount: 30,
            pierce: { absolutePierce: true, resistBreak: true }
          }),
          createDefaultEffect("dot", {
            id: "eff_rail_dot",
            chancePct: 80,
            target: "enemy",
            dotName: "열핵 부식",
            mode: "pct",
            value: 1,
            ticks: 10,
            perTurnTicks: 2,
            stackRule: "stack"
          }),
          createDefaultEffect("radiation", {
            id: "eff_rail_rad",
            chancePct: 100,
            target: "enemy",
            delta: 25,
            noReviveThreshold: 1
          })
        ]
      }),
      createDefaultSkill("active", {
        id: "sk_railgun_reload_breach",
        name: "전술 재장전 & 엄폐 파괴",
        desc: "탄창을 최대로 재장전하고 전방 벽 1칸을 파괴합니다.",
        trigger: "onManual",
        delivery: "terraform",
        judgment: "ranged",
        range: 3,
        cooldown: 2,
        apCost: 1,
        conditions: [createDefaultCondition("ammoZero", {})],
        effects: [
          createDefaultEffect("resource_ops", {
            id: "eff_reload_full",
            chancePct: 100,
            target: "self",
            reloadAmmoFull: true
          }),
          createDefaultEffect("terraform", {
            id: "eff_break_wall",
            chancePct: 100,
            target: "tile",
            terraformType: "break_wall",
            radius: 0
          })
        ]
      })
    ]
  }),

  // 3) 범위 치유 + 정화 + 부활 서포터
  createDefaultCard({
    uid: "preset_aegis_medic",
    templateId: "preset_aegis_medic",
    name: "이지스 비행 의무관",
    grade: "SSR",
    unitClass: "supporter",
    desc: "플라이 이동, 도트 면역, 범위 치유 발사체, 방사능·감염 정화, 아군 부활 및 치유 장판 생성.",
    cost: 320,
    stats: { hp: 120, maxHp: 120, atk: 16, def: 12, speed: 15 },
    armor: 50,
    maxArmor: 50,
    resistPct: 20,
    immunities: { dot: true },
    apCostMove: 1,
    moveRange: 4,
    vision: 5,
    moveTrait: "fly",
    ammo: 8,
    maxAmmo: 8,
    basicAttack: createDefaultBasicAttack({
      name: "나노 치유 탄두",
      delivery: "aoe_heal_projectile",
      judgment: "ranged",
      range: 4,
      aoeRadius: 1,
      aoeShape: "circle",
      hits: 1,
      damage: 0,
      damageScalePct: 0,
      apCost: 1,
      ammoCost: 1,
      effects: [
        createDefaultEffect("heal", {
          id: "eff_basic_aoe_heal",
          chancePct: 100,
          target: "ally",
          heal: 22,
          healArmor: 10
        })
      ]
    }),
    skills: [
      createDefaultSkill("active", {
        id: "sk_medic_purify_wave",
        name: "광역 정화 파동",
        desc: "범위 내 아군의 HP/방어막을 회복하고 모든 CC·도트·감염·방사능을 정화합니다.",
        trigger: "onManual",
        delivery: "aoe_heal",
        judgment: "true",
        range: 3,
        aoeRadius: 2,
        aoeShape: "circle",
        cooldown: 2,
        apCost: 1,
        effects: [
          createDefaultEffect("heal", {
            id: "eff_purify_heal",
            chancePct: 100,
            target: "ally",
            heal: 35,
            healArmor: 20
          }),
          createDefaultEffect("cleanse", {
            id: "eff_purify_cleanse",
            chancePct: 100,
            target: "ally",
            cleanseAll: true,
            removeCc: true,
            removeDot: true,
            removeInfection: true,
            radiationReduce: 100
          })
        ]
      }),
      createDefaultSkill("active", {
        id: "sk_medic_revive_protocol",
        name: "생체 복원 프로토콜",
        desc: "아웃된 아군 1명을 HP 50%로 부활(패시브 유지, 방사능 부활불가 체크)하고 치유 장판을 3턴 생성합니다.",
        trigger: "onManual",
        delivery: "heal",
        judgment: "true",
        range: 3,
        cooldown: 4,
        apCost: 1,
        effects: [
          createDefaultEffect("revive", {
            id: "eff_revive_ally",
            chancePct: 100,
            target: "graveyard",
            hpPct: 50,
            armorPct: 50,
            keepPassives: true,
            maxCount: 1,
            ignoreRadiationBlock: false
          }),
          createDefaultEffect("terraform", {
            id: "eff_spawn_heal_zone",
            chancePct: 100,
            target: "tile",
            terraformType: "spawn_zone",
            zoneType: "heal",
            zoneDuration: 3,
            zoneValue: 18,
            radius: 1
          })
        ]
      }),
      createDefaultSkill("active", {
        id: "sk_medic_energy_inject",
        name: "에너지 주입",
        desc: "아군 1기에게 에너지 +2 포인트를 주입하여 에너지 제한 스킬을 사용할 수 있게 충전합니다.",
        trigger: "onManual",
        delivery: "heal",
        judgment: "true",
        range: 3,
        cooldown: 0,
        apCost: 0,
        effects: [
          createDefaultEffect("energy_inject", {
            id: "eff_medic_energy_inject",
            chancePct: 100,
            target: "ally",
            amount: 2,
            allowOverflow: false
          })
        ]
      })
    ]
  }),

  // 4) 감염 + 후킹 + 스킬카드 소환 타이탄
  createDefaultCard({
    uid: "preset_abyss_titan",
    templateId: "preset_abyss_titan",
    name: "심연 포식자 타이탄",
    grade: "UR",
    unitClass: "titan",
    desc: "양서류 기동, CC 면역, 다수 적 끌어당김+후킹, 3단계 잠복 감염, 돌진 시에만 피격되는 종속 스킬 카드 소환.",
    cost: 550,
    stats: { hp: 320, maxHp: 320, atk: 42, def: 22, speed: 9 },
    armor: 120,
    maxArmor: 120,
    resistPct: 35,
    immunities: { cc: true },
    apCostMove: 1,
    moveRange: 3,
    vision: 5,
    moveTrait: "amphibious",
    basicAttack: createDefaultBasicAttack({
      name: "심연 촉수 강타",
      delivery: "aoe",
      judgment: "melee",
      range: 2,
      aoeRadius: 1,
      aoeShape: "cross",
      hits: 1,
      damage: 12,
      damageScalePct: 110,
      apCost: 1,
      effects: [
        createDefaultEffect("mobility", {
          id: "eff_titan_kb",
          chancePct: 100,
          target: "enemy",
          mobilityType: "knockback",
          distance: 1,
          wallSlamDamage: 25
        })
      ]
    }),
    skills: [
      createDefaultSkill("active", {
        id: "sk_titan_hook_infect",
        name: "촉수 후킹 & 심연 감염",
        desc: "주변 3칸 내 적이 1명 이상일 때 끌어당겨 2턴 후킹하고 2턴 잠복 감염(시전자 생존 시 조종권 탈취)을 심습니다.",
        trigger: "onManual",
        delivery: "aoe",
        judgment: "ranged",
        range: 3,
        aoeRadius: 3,
        cooldown: 3,
        apCost: 1,
        conditions: [
          createDefaultCondition("nearbyCount", {
            radius: 3,
            side: "enemy",
            op: ">=",
            count: 1
          })
        ],
        effects: [
          createDefaultEffect("mobility", {
            id: "eff_titan_pull",
            chancePct: 100,
            target: "enemy",
            mobilityType: "pull",
            pullRange: 3,
            pullDist: 2,
            maxTargets: 2
          }),
          createDefaultEffect("hook", {
            id: "eff_titan_hook",
            chancePct: 100,
            target: "enemy",
            duration: 2,
            maxLinkRange: 4,
            pullRatio: 1.0,
            wallSlamDamage: 30
          }),
          createDefaultEffect("infection", {
            id: "eff_titan_infect",
            chancePct: 90,
            target: "enemy",
            infectionName: "심연 기생충",
            triggerMode: "latent_survive_turns",
            latentTurns: 2,
            effectMode: "steal_control",
            cureMode: "caster_death",
            duration: 3
          })
        ]
      }),
      createDefaultSkill("active", {
        id: "sk_titan_summon_drone",
        name: "돌진 기생체 소환",
        desc: "주인 AP를 공유하며 평상시 무적(돌진 중에만 피격 가능)인 종속 스킬 카드를 소환해 직접 조종합니다.",
        trigger: "onManual",
        delivery: "summon_skill_card",
        judgment: "true",
        range: 2,
        cooldown: 4,
        apCost: 1,
        effects: [
          createDefaultEffect("summon_skill_card", {
            id: "eff_summon_charger_drone",
            chancePct: 100,
            target: "tile",
            maxActiveSummons: 1,
            durationTurns: 4,
            skillCardTemplate: createDefaultSkillCard({
              templateId: "skcard_abyss_ram",
              name: "심연 돌진 기생체",
              grade: "UR",
              unitClass: "fighter",
              stats: { hp: 90, maxHp: 90, atk: 30, def: 10, speed: 16 },
              moveRange: 4,
              moveTrait: "jump",
              costMode: "share_owner_ap",
              vulnerability: {
                canBeStunned: true,
                inflictsStun: true,
                damageCondition: "only_while_charging"
              },
              basicAttack: createDefaultBasicAttack({
                name: "충격 박치기",
                delivery: "status_only",
                judgment: "melee",
                range: 1,
                damage: 0,
                damageScalePct: 0,
                effects: [
                  createDefaultEffect("cc", {
                    ccType: "stagger",
                    duration: 1,
                    chancePct: 100
                  })
                ]
              }),
              skills: [
                createDefaultSkill("active", {
                  id: "sk_drone_charge",
                  name: "광폭 돌진",
                  trigger: "onManual",
                  delivery: "melee",
                  range: 4,
                  cooldown: 1,
                  apCost: 1,
                  effects: [
                    createDefaultEffect("mobility", {
                      mobilityType: "charge",
                      distance: 4,
                      selfHpPct: 25,
                      wallSlamDamage: 40,
                      wallSlamCc: "stagger",
                      wallSlamCcDuration: 1
                    })
                  ]
                })
              ]
            })
          })
        ]
      })
    ]
  }),

  // 5) 전장 에너지 주입 건물 (턴당 주변 아군에게 에너지 주입)
  createDefaultCard({
    uid: "preset_energy_pylon",
    templateId: "preset_energy_pylon",
    name: "전장 에너지 발전소",
    grade: "SR",
    unitClass: "building",
    desc: "매 턴 시작 시 반경 3칸 내 아군 유닛에게 에너지 +2를 자동 주입하는 전술 지원 건물입니다.",
    cost: 240,
    stats: { hp: 180, maxHp: 180, atk: 0, def: 12, speed: 0 },
    armor: 80,
    maxArmor: 80,
    resistPct: 25,
    apCostMove: 0,
    moveRange: 0,
    vision: 4,
    moveTrait: "ground",
    building: {
      isBuilding: true,
      immobile: true,
      autoTurretSkillId: null,
      energyInjectPerTurn: 2,
      energyInjectRadius: 3
    },
    basicAttack: createDefaultBasicAttack({
      name: "전력 송신",
      desc: "근거리 아군 1기에게 에너지 +2를 수동 주입합니다.",
      delivery: "heal",
      judgment: "true",
      range: 3,
      damage: 0,
      damageScalePct: 0,
      apCost: 0,
      effects: [
        createDefaultEffect("energy_inject", {
          id: "eff_pylon_manual_energy",
          chancePct: 100,
          target: "ally",
          amount: 2,
          allowOverflow: false
        })
      ]
    })
  })
]);

/* ============================================================================
 * 8. 통합 규칙·스킬 해석 엔진 (RuleEngine v2 + 기존 v1/v3 호환)
 * ============================================================================ */
function buildEmptyRuleResult() {
  return {
    triggered: false,
    actions: [],
    rolledResults: [],
    bonusDamage: 0,
    damage: 0,
    heal: 0,
    healManpower: 0,
    defBonus: 0,
    moraleDelta: 0,
    logs: [],
    log: "",
    trace: []
  };
}

function finalizeRuleResult(res) {
  res.damage = res.bonusDamage;
  res.healManpower = res.heal;
  res.log = res.logs.join(" | ");
  return res;
}

/**
 * 구버전(v1/v3) ruleBlocks 해석기
 */
function evaluateLegacyRuleBlocks(ruleBlocks, context, rng, acc) {
  if (!Array.isArray(ruleBlocks) || ruleBlocks.length === 0) return;

  const currentTrigger = context.trigger || null;

  for (let i = 0; i < ruleBlocks.length; i++) {
    const block = ruleBlocks[i];
    if (!isPlainObject(block)) continue;

    const blockTrigger = block.trigger || block.when || "onAttack";
    if (currentTrigger && blockTrigger !== currentTrigger && blockTrigger !== "always") {
      continue;
    }

    // 조건 체크 (v2 조건 배열 또는 단순 문자열 조건 호환)
    if (Array.isArray(block.conditions) && block.conditions.length > 0) {
      const check = evaluateConditions(block.conditions, context);
      if (!check.passed) {
        acc.trace.push({ source: "legacy_block", index: i, skipped: "conditions_failed", detail: check.results });
        continue;
      }
    }

    const chancePct = clamp(toNum(block.chancePct ?? block.chance, 100), 1, 100);
    const roll = rng();
    const rollPct = roll * 100;
    const passed = rollPct <= chancePct;

    acc.rolledResults.push({
      skillId: block.id || `legacy_${i}`,
      effectId: block.id || `legacy_eff_${i}`,
      effectType: block.action || block.type || "legacy",
      roll: Number(roll.toFixed(4)),
      chancePct,
      passed,
      isAfterEffect: false
    });

    if (!passed) {
      acc.trace.push({ source: "legacy_block", index: i, roll, chancePct, passed: false });
      continue;
    }

    acc.triggered = true;
    const actionType = String(block.action || block.effectType || block.type || "").toLowerCase();
    const val = toNum(block.value ?? block.amount ?? block.power, 0);

    if (actionType.includes("damage") || actionType.includes("atk") || actionType === "bonus_damage") {
      const dmg = Math.max(0, Math.round(val));
      acc.bonusDamage += dmg;
      acc.actions.push({ type: "damage", source: "legacy_block", value: dmg, block });
      acc.logs.push(block.log || `규칙 블록 발동: 추가 피해 +${dmg}`);
    } else if (actionType.includes("heal")) {
      const heal = Math.max(0, Math.round(val));
      acc.heal += heal;
      acc.actions.push({ type: "heal", source: "legacy_block", value: heal, block });
      acc.logs.push(block.log || `규칙 블록 발동: 회복 +${heal}`);
    } else if (actionType.includes("def") || actionType.includes("armor") || actionType.includes("shield")) {
      const def = Math.round(val);
      acc.defBonus += def;
      acc.actions.push({ type: "def_bonus", source: "legacy_block", value: def, block });
      acc.logs.push(block.log || `규칙 블록 발동: 방어 보너스 +${def}`);
    } else if (actionType.includes("morale")) {
      const m = Math.round(val);
      acc.moraleDelta += m;
      acc.actions.push({ type: "morale", source: "legacy_block", value: m, block });
      acc.logs.push(block.log || `규칙 블록 발동: 사기 ${m >= 0 ? "+" : ""}${m}`);
    } else {
      acc.actions.push({ type: actionType || "custom", source: "legacy_block", value: val, block });
      if (block.log) acc.logs.push(String(block.log));
    }

    acc.trace.push({ source: "legacy_block", index: i, roll, chancePct, passed: true, actionType, val });
  }
}

/**
 * v2 효과 리스트(effects / afterEffects) 단일 RNG 평가기
 */
function evaluateEffectListV2(skill, effectList, isAfterEffect, context, rng, acc) {
  if (!Array.isArray(effectList) || effectList.length === 0) return;

  const attacker = context.attacker || context.unit || context.card || null;
  const defender = context.defender || context.target || null;

  for (let i = 0; i < effectList.length; i++) {
    const rawEff = effectList[i];
    if (!isPlainObject(rawEff)) continue;
    const eff = createDefaultEffect(rawEff.effectType || "damage", rawEff);

    const roll = rng();
    const rollPct = roll * 100;
    const passed = rollPct <= eff.chancePct;

    acc.rolledResults.push({
      skillId: skill.id,
      effectId: eff.id,
      effectType: eff.effectType,
      roll: Number(roll.toFixed(4)),
      chancePct: eff.chancePct,
      passed,
      isAfterEffect
    });

    if (!passed) {
      acc.trace.push({
        skillId: skill.id,
        effectId: eff.id,
        effectType: eff.effectType,
        isAfterEffect,
        roll,
        chancePct: eff.chancePct,
        passed: false
      });
      continue;
    }

    acc.triggered = true;

    const actionEntry = {
      type: eff.effectType,
      skillId: skill.id,
      skillName: skill.name,
      effectId: eff.id,
      isAfterEffect,
      target: eff.target,
      targetClasses: deepClone(eff.targetClasses),
      payload: deepClone(eff)
    };

    switch (eff.effectType) {
      case "damage": {
        const pipe = calculateDamagePipeline({
          attacker,
          defender,
          skill,
          effect: eff,
          terrain: context.terrain || null,
          rngRoll: null,
          context
        });
        actionEntry.computed = pipe;
        if (!pipe.blockedByImmunity) {
          acc.bonusDamage += pipe.finalHpDamage;
        }
        acc.logs.push(
          `[${skill.name}] 피해 효과 발동 -> HP -${pipe.finalHpDamage}` +
            (pipe.armorDamage > 0 ? `, 방어력 -${pipe.armorDamage}` : "") +
            (pipe.blockedByImmunity ? ` (${pipe.immunityReason})` : "")
        );
        break;
      }

      case "heal": {
        const baseHeal =
          eff.heal + Math.round(toNum(attacker?.stats?.atk, 0) * (toNum(eff.healScalePct, 0) / 100));
        const pipe = calculateHealPipeline({
          healer: attacker,
          target: eff.target === "self" ? attacker : defender || attacker,
          baseHeal,
          ignoreRadiation: eff.ignoreRadiation
        });
        actionEntry.computed = pipe;
        acc.heal += pipe.finalHeal;
        if (eff.healArmor > 0) acc.defBonus += eff.healArmor;
        acc.logs.push(
          `[${skill.name}] 치유 발동 -> HP +${pipe.finalHeal}` +
            (eff.healArmor > 0 ? `, 방어력 +${eff.healArmor}` : "")
        );
        break;
      }

      case "dot": {
        acc.logs.push(
          `[${skill.name}] 도트 [${eff.dotName}] 부여 (${eff.mode === "pct" ? `${eff.value}%` : eff.value} × ${eff.ticks}틱, ${eff.stackRule})`
        );
        break;
      }

      case "radiation": {
        acc.logs.push(
          `[${skill.name}] 방사능 ${eff.delta >= 0 ? "+" : ""}${eff.delta} 적용`
        );
        break;
      }

      case "cc": {
        const ccLabel = CONSTANTS.CC_TYPES[eff.ccType]?.label || eff.ccType;
        acc.logs.push(`[${skill.name}] 상태이상 [${ccLabel}] ${eff.duration}턴 부여`);
        break;
      }

      case "cleanse": {
        acc.logs.push(`[${skill.name}] 정화 발동 (방사능 -${eff.radiationReduce})`);
        break;
      }

      case "revive": {
        const reviveCheck = defender ? canUnitRevive(defender, eff) : { allowed: true, reason: "대상 선택 대기" };
        actionEntry.computed = reviveCheck;
        acc.logs.push(
          reviveCheck.allowed
            ? `[${skill.name}] 부활 발동 (HP ${eff.hpPct}%, 패시브 유지=${eff.keepPassives})`
            : `[${skill.name}] 부활 실패: ${reviveCheck.reason}`
        );
        break;
      }

      case "mobility": {
        acc.logs.push(`[${skill.name}] 기동/강제이동 [${eff.mobilityType}] 발동`);
        break;
      }

      case "hook": {
        acc.logs.push(`[${skill.name}] 후킹 연결 (${eff.duration}턴, 벽꿍 피해 ${eff.wallSlamDamage})`);
        break;
      }

      case "infection": {
        acc.logs.push(
          `[${skill.name}] 감염 [${eff.infectionName}] 부여 (${eff.triggerMode} -> ${eff.effectMode}, 해제: ${eff.cureMode})`
        );
        break;
      }

      case "resource_ops": {
        if (eff.moraleDelta) acc.moraleDelta += eff.moraleDelta;
        if (eff.statBuffs?.def) acc.defBonus += Math.round(eff.statBuffs.def);
        if (eff.statBuffs?.armor) acc.defBonus += Math.round(eff.statBuffs.armor);
        acc.logs.push(
          eff.note ||
            `[${skill.name}] 자원/버프 연산 발동` +
              (eff.reloadAmmoFull ? " (탄창 완전 재장전)" : eff.reloadAmmo ? ` (탄창 ${eff.reloadAmmo > 0 ? "+" : ""}${eff.reloadAmmo})` : "") +
              (eff.apDelta ? ` (AP ${eff.apDelta > 0 ? "+" : ""}${eff.apDelta})` : "")
        );
        break;
      }

      case "terraform": {
        const tfLabel = CONSTANTS.TERRAFORM_TYPES[eff.terraformType]?.label || eff.terraformType;
        acc.logs.push(`[${skill.name}] 지형 변형 [${tfLabel}] 발동`);
        break;
      }

      case "summon_skill_card": {
        const scName = eff.skillCardTemplate?.name || "종속 스킬 카드";
        acc.logs.push(`[${skill.name}] 종속 스킬 카드 [${scName}] 소환`);
        break;
      }

      default:
        break;
    }

    acc.actions.push(actionEntry);
    acc.trace.push({
      skillId: skill.id,
      effectId: eff.id,
      effectType: eff.effectType,
      isAfterEffect,
      roll,
      chancePct: eff.chancePct,
      passed: true
    });
  }
}

/**
 * 단일 v2 스킬 평가 (조건 -> effects -> afterEffects)
 */
function evaluateSingleSkillV2(rawSkill, context, rng, acc) {
  if (!isPlainObject(rawSkill)) return;
  const skill = createDefaultSkill(rawSkill.kind || "active", rawSkill);

  // 트리거 필터 (context.trigger가 지정된 경우 일치하는 스킬만 평가, 명시적 스킬 실행 시에는 ignoreTrigger 허용)
  if (
    !context.ignoreTrigger &&
    context.trigger &&
    skill.trigger !== context.trigger
  ) {
    return;
  }

  // 조건 배열 검증
  const condRes = evaluateConditions(skill.conditions, context);
  if (!condRes.passed) {
    acc.trace.push({
      skillId: skill.id,
      skillName: skill.name,
      skipped: "conditions_failed",
      conditions: condRes.results
    });
    return;
  }

  // 메인 효과 체인 평가
  evaluateEffectListV2(skill, skill.effects, false, context, rng, acc);

  // 후속/반동 효과 체인 평가
  evaluateEffectListV2(skill, skill.afterEffects, true, context, rng, acc);
}

const RuleEngine = {
  createSeededRng,

  evaluateSkill(skill, context = {}) {
    const acc = buildEmptyRuleResult();
    const rng = resolveRng(context);
    evaluateSingleSkillV2(skill, { ...context, ignoreTrigger: true }, rng, acc);
    return finalizeRuleResult(acc);
  },

  /**
   * 통합 평가 진입점
   * - input: Card 객체 | Skill 객체 | legacy ruleBlocks 배열
   */
  evaluate(input, context = {}) {
    const acc = buildEmptyRuleResult();
    if (!input) return finalizeRuleResult(acc);

    const rng = resolveRng(context);

    // 1) legacy ruleBlocks 배열 직접 전달된 경우
    if (Array.isArray(input)) {
      evaluateLegacyRuleBlocks(input, context, rng, acc);
      return finalizeRuleResult(acc);
    }

    if (!isPlainObject(input)) {
      return finalizeRuleResult(acc);
    }

    // 2) 단일 Skill 객체가 전달된 경우
    if (
      Array.isArray(input.effects) &&
      CONSTANTS.SKILL_KINDS.includes(input.kind) &&
      !Array.isArray(input.skills)
    ) {
      evaluateSingleSkillV2(input, context, rng, acc);
      return finalizeRuleResult(acc);
    }

    // 3) Card 객체가 전달된 경우 (v2 skills + legacy ruleBlocks 모두 평가)
    const card = normalizeCard(input);
    const mergedContext = {
      ...context,
      unit: context.unit || card,
      attacker: context.attacker || card,
      card
    };

    if (Array.isArray(card.skills) && card.skills.length > 0) {
      for (const sk of card.skills) {
        evaluateSingleSkillV2(sk, mergedContext, rng, acc);
      }
    }

    if (Array.isArray(card.ruleBlocks) && card.ruleBlocks.length > 0) {
      evaluateLegacyRuleBlocks(card.ruleBlocks, mergedContext, rng, acc);
    }

    return finalizeRuleResult(acc);
  },

  run(input, context = {}) {
    return this.evaluate(input, context);
  },

  execute(input, context = {}) {
    return this.evaluate(input, context);
  },

  // 기존 combat_system.js 호환 메서드
  executeBlocks(ruleBlocks, context = {}) {
    return this.evaluate(ruleBlocks, context);
  },

  runTrigger(trigger, cardOrBlocks, context = {}) {
    return this.evaluate(cardOrBlocks, { ...context, trigger });
  }
};

/* ============================================================================
 * 9. CardSchema 공개 객체 조립 & 전역/ES 모듈 노출
 * ============================================================================ */
const CardSchema = {
  CONSTANTS,
  PRESET_CARDS,

  // 팩토리 & 정규화
  createDefaultPierce,
  createDefaultImmunities,
  createDefaultCondition,
  createDefaultEffect,
  createDefaultBasicAttack,
  createDefaultSkill,
  createDefaultSkillCard,
  createDefaultCard,
  normalizeCard,

  // 검증 & 판정
  validateCard,
  evaluateConditions,
  canUnitRevive,
  mergePierceFlags,
  resolveActionGeometry,
  resolveActionPierceEffects,

  // 전투 계산 파이프라인
  calculateDamagePipeline,
  calculateHealPipeline,

  // 지형 이동 가능 여부 헬퍼 (4~6단계 전술맵 공용)
  canMoveOnTerrain(moveTrait, terrainHeightId) {
    const trait = CONSTANTS.MOVE_TRAITS[moveTrait];
    if (!trait) return terrainHeightId === "plain";
    return trait.passable.includes(terrainHeightId);
  }
};

if (typeof window !== "undefined") {
  window.CardSchema = CardSchema;
  window.RuleEngine = RuleEngine;
} else if (typeof globalThis !== "undefined") {
  globalThis.CardSchema = CardSchema;
  globalThis.RuleEngine = RuleEngine;
}

export { CardSchema, RuleEngine };
export default { CardSchema, RuleEngine };