// dev_studio.js
// 제국 전술기 - DEV 통합 제작소 & 전 서버 실시간 카탈로그 동기화 모듈 (v2)
// 주의: window.RuleEngine을 절대 덮어쓰지 않고 card_schema.js의 CardSchema & RuleEngine v2만 사용합니다.

import {
  CardSchema as ImportedCardSchema,
  RuleEngine as ImportedRuleEngine,
} from "./card_schema.js";

// ============================================================================
// 0. 외부 코어 / 스키마 안전 접근자 (로딩 순서 방어)
// ============================================================================

const getCardSchema = () => ImportedCardSchema || window.CardSchema || null;
const getRuleEngine = () => ImportedRuleEngine || window.RuleEngine || null;
const getCore = () => window.GameCore || null;

// ============================================================================
// 1. 상수 폴백 & 옵션 정규화 유틸리티
// ============================================================================

const FALLBACK_OPTIONS = {
  UNIT_CLASSES: [
    { id: "fighter", label: "파이터 (근접/돌격)" },
    { id: "supporter", label: "서포터 (치유/지원)" },
    { id: "allrounder", label: "올라운더 (균형/만능)" },
    { id: "titan", label: "타이탄 (초대형/보스)" },
    { id: "vehicle", label: "탈것 (탑승/기동)" },
    { id: "building", label: "건물 (고정/보급/포탑)" },
  ],
  RARITIES: [
    { id: "N", label: "N (일반)" },
    { id: "R", label: "R (희귀)" },
    { id: "SR", label: "SR (영웅)" },
    { id: "SSR", label: "SSR (전설)" },
  ],
  TERRAIN_HEIGHT: [
    { id: "water", label: "수역 (고도 -1)" },
    { id: "plain", label: "평지 (고도 0)" },
    { id: "hill", label: "언덕 (고도 1)" },
    { id: "mountain", label: "산악/벽 (고도 2)" },
  ],
  MOVE_TRAITS: [
    { id: "ground", label: "지상 (ground)" },
    { id: "fly", label: "비행 (fly)" },
    { id: "aquatic", label: "수상 (aquatic)" },
    { id: "amphibious", label: "수륙양용 (amphibious)" },
    { id: "jump", label: "도약 (jump)" },
  ],
  DELIVERY_TYPES: [
    { id: "melee", label: "근접 (melee)" },
    { id: "projectile", label: "발사체 (projectile)" },
    { id: "aoe", label: "범위 (aoe)" },
    { id: "aoe_projectile", label: "범위 발사체 (aoe_projectile)" },
    { id: "heal", label: "치유 (heal)" },
    { id: "aoe_heal", label: "범위 치유 (aoe_heal)" },
    { id: "aoe_heal_projectile", label: "범위 치유 발사체 (aoe_heal_projectile)" },
    { id: "status_only", label: "무피해 상태이상 전용 (status_only)" },
    { id: "summon_skill_card", label: "스킬카드 소환 (summon_skill_card)" },
    { id: "terraform", label: "지형변형 (terraform)" },
  ],
  JUDGMENT_TYPES: [
    { id: "melee", label: "근접 판정 (melee)" },
    { id: "ranged", label: "원거리 판정 (ranged)" },
    { id: "true", label: "특수 판정 (true)" },
  ],
  AOE_SHAPES: [
    { id: "circle", label: "원형 (circle)" },
    { id: "line", label: "직선 (line)" },
    { id: "cross", label: "십자 (cross)" },
    { id: "cone", label: "부채꼴 (cone)" },
  ],
  PIERCE_FLAGS: [
    { id: "terrainPierce", label: "지형 관통" },
    { id: "soulPierce", label: "영혼 관통" },
    { id: "absolutePierce", label: "절대 관통" },
    { id: "armorPierce", label: "방어 관통" },
    { id: "resistIgnore", label: "저항 무시" },
    { id: "armorBreak", label: "방어 파괴" },
    { id: "resistBreak", label: "저항 파괴" },
  ],
  IMMUNITY_KEYS: [
    { id: "melee", label: "근접 면역" },
    { id: "projectile", label: "발사체 면역" },
    { id: "aoe", label: "범위 면역" },
    { id: "dot", label: "도트 면역" },
    { id: "cc", label: "CC 면역" },
    { id: "all", label: "완전 면역 (all)" },
  ],
  TRIGGERS: [
    { id: "onManual", label: "수동 발동 (onManual)" },
    { id: "turnStart", label: "턴 시작 시 (turnStart)" },
    { id: "turnEnd", label: "턴 종료 시 (turnEnd)" },
    { id: "onAttack", label: "공격 시 (onAttack)" },
    { id: "onHit", label: "피격 시 (onHit)" },
    { id: "onKill", label: "처치 시 (onKill)" },
    { id: "onDeath", label: "사망 시 (onDeath)" },
    { id: "onMove", label: "이동 시 (onMove)" },
  ],
  CONDITION_TYPES: [
    { id: "alone", label: "고립 상태 (alone)" },
    { id: "nearbyCount", label: "주변 인원 수 (nearbyCount)" },
    { id: "hpBelowPct", label: "HP 비율 이하 (hpBelowPct)" },
    { id: "hpAbovePct", label: "HP 비율 이상 (hpAbovePct)" },
    { id: "ammoZero", label: "탄창 고갈 (ammoZero)" },
    { id: "onTerrain", label: "특정 지형 위 (onTerrain)" },
    { id: "winRateAbove", label: "승률 이상 (winRateAbove)" },
    { id: "stateActive", label: "특정 상태 활성 (stateActive)" },
  ],
  EFFECT_TYPES: [
    { id: "damage", label: "피해 (damage)" },
    { id: "heal", label: "치유 (heal)" },
    { id: "dot", label: "지속 피해 (dot)" },
    { id: "radiation", label: "방사능 (radiation)" },
    { id: "cc", label: "군중 제어 (cc)" },
    { id: "cleanse", label: "정화 (cleanse)" },
    { id: "revive", label: "부활 (revive)" },
    { id: "mobility", label: "기동/강제이동 (mobility)" },
    { id: "hook", label: "후킹 (hook)" },
    { id: "infection", label: "감염 3단계 (infection)" },
    { id: "resource_ops", label: "자원/스탯 조작 (resource_ops)" },
    { id: "terraform", label: "지형변형 (terraform)" },
    { id: "summon_skill_card", label: "종속 스킬카드 소환 (summon_skill_card)" },
    { id: "energy_inject", label: "에너지 주입 (energy_inject)" },
    { id: "lifesteal", label: "흡혈 (lifesteal)" },
    { id: "armor_steal", label: "방어력/실드 흡수 (armor_steal)" },
    { id: "resist_steal", label: "저항 흡수 (resist_steal)" },
    { id: "bleed", label: "출혈 % DoT (bleed)" },
    { id: "armor_break", label: "🛡️ 방어력 파괴 (타수당)" },
    { id: "resist_break", label: "💠 저항 파괴 (타수당)" },
    { id: "pierce_rule", label: "🔓 관통·무시 규칙 (지형/영혼/방어/저항/절대)" },
    { id: "range_mod", label: "🎯 사거리/최소사거리/방향 조정" },
    { id: "self_armor", label: "🛡️ 자가 방어력/실드 추가 (self_armor)" },
    { id: "self_resist", label: "🔰 자가 저항 증가 (self_resist)" },
    { id: "temp_trait", label: "🪽 임시 이동 특성 부여 (비행/도약/수륙 · N턴 후 삭제)" },
    { id: "self_debuff", label: "⚠️ 자가 디버프/행동 제한 (쿨타임↑/이동↓/스턴/대쉬·후킹·특정스킬 금지)" },
    { id: "reflect_prev_turn", label: "🪞 피해 반사 (즉시 전턴 반사 / N턴 버프 + 완치)" },
    { id: "vortex_gather", label: "🌪️ 주변 유닛 한 곳에 모으기 (vortex_gather)" },
    { id: "redirect_projectiles", label: "🌀 주변 투사체/공격 조종 (redirect_projectiles)" },
    { id: "portal_zone", label: "🕳️ 순간이동 포탈 구역 A↔B (portal_zone)" },
  ],
  DIRECTION_MODES: [
    { id: "8dir", label: "직선4 + 대각선4 (8방향)" },
    { id: "4dir", label: "직선만 (4방향)" },
    { id: "any", label: "전방위 자유 (제한 없음)" },
  ],
  CHARGE_REQUIREMENTS: [
    { id: "consume_skill", label: "스킬 API 소모 (턴당 스킬 버림)" },
    { id: "consume_attack", label: "공격 API 소모 (턴당 공격 버림)" },
    { id: "consume_move", label: "이동 API 소모 (턴당 이동 버림)" },
    { id: "consume_all", label: "모든 API 소모 (이동+공격+스킬)" },
    { id: "self_stun", label: "자가 스턴/경직 1턴씩 (차징·발사 후 적용)" },
    { id: "free", label: "조건 없음 (턴 경과만 필요)" },
  ],
  CC_TYPES: [
    { id: "stun", label: "스턴/둔화 (이동거리 -1 · stun)" },
    { id: "stagger", label: "경직 (이동/행동 불가 · stagger)" },
    { id: "chain", label: "속박 (이동/공격/스킬 불가 · chain)" },
    { id: "disarm", label: "공격 금지 / 무장해제 (기본공격 불가)" },
    { id: "silence", label: "침묵 (스킬불가)" },
  ],
  MOBILITY_TYPES: [
    { id: "teleport", label: "순간이동 (teleport)" },
    { id: "dash", label: "돌진 (dash)" },
    { id: "charge", label: "돌격/충돌 (charge)" },
    { id: "pull", label: "끌어당김 (pull)" },
    { id: "knockback", label: "밀치기 (knockback)" },
  ],
  TERRAFORM_TYPES: [
    { id: "build_wall", label: "벽 세우기 (build_wall)" },
    { id: "break_wall", label: "벽 부수기 (break_wall)" },
    { id: "reclaim_water", label: "물 간척 (reclaim_water)" },
    { id: "flood_water", label: "물 채우기 (flood_water)" },
    { id: "create_zone", label: "장판 생성 (create_zone)" },
  ],
  TARGET_SCOPES: [
    { id: "enemy", label: "적중한 상대 / 적군 (enemy)" },
    { id: "ally", label: "아군 (ally)" },
    { id: "self", label: "시전자 자신 (self)" },
    { id: "tile", label: "타일/지형 (tile)" },
    { id: "graveyard", label: "묘지/사망자 (graveyard)" },
    { id: "all", label: "전체 (all)" },
  ],
  SYNERGY_EFFECTS: [
    { id: "production_mult", label: "생산량 배율 (production_mult)" },
    { id: "gold_mult", label: "황금 수입 배율 (gold_mult)" },
    { id: "food_mult", label: "식량 생산 배율 (food_mult)" },
    { id: "material_mult", label: "재료 생산 배율 (material_mult)" },
    { id: "atk_buff", label: "주둔군 공격력 배율 (atk_buff)" },
    { id: "def_buff", label: "주둔군 방어력 배율 (def_buff)" },
    { id: "citizen_growth", label: "시민 성장 배율 (citizen_growth)" },
  ],
};

function getConstOptions(constKey) {
  const schema = getCardSchema();
  const raw = schema?.CONSTANTS?.[constKey];
  const fallback = FALLBACK_OPTIONS[constKey] || [];
  if (!raw) return fallback;

  const fallbackLabelMap = new Map(fallback.map((item) => [item.id, item.label]));

  if (Array.isArray(raw)) {
    const out = raw
      .map((entry) => {
        if (typeof entry === "string") {
          return { id: entry, label: fallbackLabelMap.get(entry) || entry };
        }
        if (entry && typeof entry === "object") {
          const id = String(entry.id ?? entry.key ?? entry.value ?? "");
          if (!id) return null;
          const label = entry.label || entry.name || fallbackLabelMap.get(id) || id;
          return { id, label };
        }
        return null;
      })
      .filter(Boolean);
    return out.length ? out : fallback;
  }

  if (typeof raw === "object") {
    const out = Object.entries(raw).map(([k, v]) => {
      if (typeof v === "string") {
        const id = v === k ? k : k;
        return { id, label: fallbackLabelMap.get(id) || v };
      }
      if (v && typeof v === "object") {
        const id = String(v.id ?? v.key ?? k);
        const label = v.label || v.name || fallbackLabelMap.get(id) || id;
        return { id, label };
      }
      return { id: k, label: fallbackLabelMap.get(k) || k };
    });
    return out.length ? out : fallback;
  }

  return fallback;
}

function getOptionLabel(constKey, id) {
  const list = getConstOptions(constKey);
  const found = list.find((x) => x.id === id);
  return found ? found.label : String(id ?? "");
}

function esc(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function deepClone(obj) {
  if (obj === undefined) return undefined;
  try {
    return structuredClone(obj);
  } catch {
    return JSON.parse(JSON.stringify(obj));
  }
}

function toNum(v, def = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
}

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function uid(prefix = "id") {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function createSeededRng(seedInput) {
  let s = 0;
  const str = String(seedInput ?? "12345");
  for (let i = 0; i < str.length; i++) {
    s = (s * 31 + str.charCodeAt(i)) >>> 0;
  }
  if (s === 0) s = 0x6d2b79f5;
  return function next() {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function toast(msg, type = "info") {
  const core = getCore();
  if (core && typeof core.toast === "function") {
    core.toast(msg, type);
  } else {
    console.log(`[DevStudio:${type}] ${msg}`);
  }
}

// ============================================================================
// 2. 카드 스키마 호환 래퍼 (CardSchema v2 구조 완전 지원)
// ============================================================================

function getPresetCardsList() {
  const schema = getCardSchema();
  const raw = schema?.PRESET_CARDS;
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.map((c) => normalizeCardSafe(c));
  if (typeof raw === "object") {
    return Object.values(raw).map((c) => normalizeCardSafe(c));
  }
  return [];
}

function normalizeCardSafe(raw) {
  const schema = getCardSchema();
  const base = schema?.normalizeCard ? schema.normalizeCard(deepClone(raw || {})) : deepClone(raw || {});
  // 거래소 및 구버전 호환: stats.hp/atk/def/speed 보장
  base.stats = base.stats || {};
  base.stats.hp = toNum(base.stats.hp ?? base.hp, 100);
  base.stats.atk = toNum(base.stats.atk ?? base.atk, 20);
  base.stats.def = toNum(base.stats.def ?? base.def, 10);
  base.stats.speed = toNum(base.stats.speed ?? base.speed, 10);

  base.templateId = String(base.templateId || base.id || uid("card"));
  base.name = String(base.name || "신규 전술 카드");
  base.rarity = String(base.rarity || base.grade || "R");
  base.grade = base.rarity;
  base.unitClass = String(base.unitClass || "fighter");
  base.description = String(base.description || "");
  base.isSubCard = Boolean(raw?.isSubCard ?? base.isSubCard ?? false);
  base.noRecruit = Boolean(raw?.noRecruit ?? base.isSubCard ?? false);

  // 비용
  base.cost = base.cost && typeof base.cost === "object" ? base.cost : {};
  base.cost.gold = toNum(base.cost.gold, 100);
  if (base.cost.materials === undefined && base.cost.material !== undefined) {
    base.cost.materials = toNum(base.cost.material, 0);
  }
  base.cost.materials = toNum(base.cost.materials, 20);

  // 스킨
  const img = base.imageUrl || base.skinUrl || base.artUrl || "";
  base.imageUrl = img;
  base.pixelArt = Boolean(base.pixelArt ?? base.imagePixelArt ?? true);

  // 방어/저항/자원/이동 필드 보장 (중첩/평탄 모두 지원)
  base.armor = toNum(base.armor ?? base.defense?.armor, 0);
  base.maxArmor = toNum(base.maxArmor ?? base.defense?.maxArmor, base.armor);
  base.resistPct = clamp(toNum(base.resistPct ?? base.defense?.resistPct, 0), 0, 95);

  base.immunities = Array.isArray(base.immunities)
    ? [...new Set(base.immunities)]
    : base.immunities && typeof base.immunities === "object"
    ? Object.keys(base.immunities).filter((k) => base.immunities[k])
    : [];

  base.moveTrait = String(base.moveTrait ?? base.movement?.moveTrait ?? "ground");
  base.moveRange = toNum(base.moveRange ?? base.movement?.moveRange, 3);
  base.apCostMove = toNum(base.apCostMove ?? base.movement?.apCostMove, 1);
  base.vision = toNum(base.vision ?? base.movement?.vision, 4);
  base.moveSpeedBuff = toNum(base.moveSpeedBuff ?? base.movement?.moveSpeedBuff, 0);

  base.ammo = Math.max(0, toNum(base.ammo ?? base.resources?.ammo, 0));
  base.maxAmmo = Math.max(0, toNum(base.maxAmmo ?? base.resources?.maxAmmo, base.ammo));
  base.useAmmo =
    raw?.useAmmo !== undefined
      ? Boolean(raw.useAmmo)
      : raw?.resources?.useAmmo !== undefined
      ? Boolean(raw.resources.useAmmo)
      : base.maxAmmo > 0;
  base.durability = Math.max(0, toNum(base.durability ?? base.resources?.durability, 0));
  base.maxDurability = Math.max(0, toNum(base.maxDurability ?? base.resources?.maxDurability, base.durability));
  base.useDurability =
    raw?.useDurability !== undefined
      ? Boolean(raw.useDurability)
      : raw?.resources?.useDurability !== undefined
      ? Boolean(raw.resources.useDurability)
      : base.maxDurability > 0;
  base.energy = Math.max(0, toNum(base.energy ?? base.resources?.energy, 0));
  base.maxEnergy = Math.max(0, toNum(base.maxEnergy ?? base.resources?.maxEnergy, base.energy));
  base.useEnergy =
    raw?.useEnergy !== undefined
      ? Boolean(raw.useEnergy)
      : raw?.resources?.useEnergy !== undefined
      ? Boolean(raw.resources.useEnergy)
      : base.maxEnergy > 0;
  base.equipments = Array.isArray(base.equipments) ? base.equipments.map(String) : [];

  base.vehicle = {
    passengerCap: toNum(base.vehicle?.passengerCap, 2),
    shareMove: Boolean(base.vehicle?.shareMove ?? true),
  };
  base.building = {
    immobile: Boolean(base.building?.immobile ?? true),
    supplyPerTurn: toNum(base.building?.supplyPerTurn, 0),
    energyInjectPerTurn: Math.max(0, toNum(base.building?.energyInjectPerTurn, 0)),
    energyInjectRadius: Math.max(0, toNum(base.building?.energyInjectRadius, 2)),
    autoTurretSkillId: String(base.building?.autoTurretSkillId || ""),
  };

  base.canRevive = raw?.canRevive !== undefined ? Boolean(raw.canRevive) : (base.canRevive !== undefined ? Boolean(base.canRevive) : true);
  const rawRevRule = base.reviveRule && typeof base.reviveRule === "object" ? base.reviveRule : {};
  base.reviveRule = {
    enabled: Boolean(rawRevRule.enabled ?? false),
    useMaxRevives: Boolean(rawRevRule.useMaxRevives ?? false),
    maxRevives: Math.max(1, toNum(rawRevRule.maxRevives, 2)),
    useDecayPerRevive: Boolean(rawRevRule.useDecayPerRevive ?? false),
    hpDecayPctPerRevive: clamp(toNum(rawRevRule.hpDecayPctPerRevive, 20), 0, 90),
    atkDecayPctPerRevive: clamp(toNum(rawRevRule.atkDecayPctPerRevive, 10), 0, 90),
  };

  // 기본 공격
  base.basicAttack = normalizeBasicAttackSafe(base.basicAttack);

  // 스킬 배열
  base.skills = Array.isArray(base.skills)
    ? base.skills.map((sk) => normalizeSkillSafe(sk))
    : [];

  return base;
}

function normalizePierceFlags(raw) {
  const flags = {};
  for (const opt of getConstOptions("PIERCE_FLAGS")) {
    flags[opt.id] = Boolean(raw?.[opt.id]);
  }
  return flags;
}

function normalizeBasicAttackSafe(raw) {
  const schema = getCardSchema();
  const base = schema?.createDefaultBasicAttack
    ? schema.createDefaultBasicAttack(deepClone(raw || {}))
    : deepClone(raw || {});
  base.delivery = String(base.delivery || "melee");
  base.judgment = String(base.judgment || "melee");
  base.desc = String(base.desc ?? base.description ?? "");
  base.range = toNum(base.range, 1);
  base.minRange = base.minRange !== undefined ? Math.max(0, toNum(base.minRange, 0)) : 0;
  base.directionMode = ["8dir", "4dir", "any"].includes(base.directionMode) ? base.directionMode : "any";
  base.projectileSpeed = Math.max(0, toNum(base.projectileSpeed, 0));
  base.aoeRadius = toNum(base.aoeRadius, 0);
  base.aoeShape = String(base.aoeShape || "circle");
  base.hits = Math.max(1, toNum(base.hits, 1));
  base.splitHits = Boolean(base.splitHits ?? false);
  base.doubleAttack = Boolean(base.doubleAttack ?? false);
  base.damage = toNum(base.damage, 0);
  base.damageScalePct = toNum(base.damageScalePct, 100);
  base.ammoCost = Math.max(0, toNum(base.ammoCost, 0));
  base.durabilityCost = Math.max(0, toNum(base.durabilityCost, 0));
  base.energyCost = Math.max(0, toNum(base.energyCost, 0));
  base.useAmmo = raw?.useAmmo !== undefined ? Boolean(raw.useAmmo) : base.ammoCost > 0;
  base.useDurability = raw?.useDurability !== undefined ? Boolean(raw.useDurability) : base.durabilityCost > 0;
  base.useEnergy = raw?.useEnergy !== undefined ? Boolean(raw.useEnergy) : base.energyCost > 0;
  if (!base.useAmmo) base.ammoCost = 0;
  if (!base.useDurability) base.durabilityCost = 0;
  if (!base.useEnergy) base.energyCost = 0;
  base.pierce = normalizePierceFlags(base.pierce || base);
  base.effects = Array.isArray(base.effects)
    ? base.effects.map((ef) => normalizeEffectSafe(ef))
    : [];
  return base;
}

function normalizeSelfDebuffSafe(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    enabled: Boolean(src.enabled ?? false),
    applyWhileCharging: src.applyWhileCharging !== undefined ? Boolean(src.applyWhileCharging) : true,
    applyAfterCharge: src.applyAfterCharge !== undefined ? Boolean(src.applyAfterCharge) : true,
    applyWhileDuration: src.applyWhileDuration !== undefined ? Boolean(src.applyWhileDuration) : true,
    applyOnCast: Boolean(src.applyOnCast ?? false),
    duration: Math.max(1, toNum(src.duration ?? src.turns, 1)),
    cooldownIncrease: Math.max(0, toNum(src.cooldownIncrease, 0)),
    movePenalty: Math.max(0, toNum(src.movePenalty, 0)),
    selfStun: Boolean(src.selfStun ?? false),
    selfStunStacks: Math.max(1, toNum(src.selfStunStacks, 1)),
    selfStagger: Boolean(src.selfStagger ?? false),
    banDash: Boolean(src.banDash ?? false),
    banHook: Boolean(src.banHook ?? false),
    banAttack: Boolean(src.banAttack ?? false),
    banAllSkills: Boolean(src.banAllSkills ?? false),
    bannedSkills: typeof src.bannedSkills === "string"
      ? src.bannedSkills
      : Array.isArray(src.bannedSkills)
      ? src.bannedSkills.join(", ")
      : "",
    hpDrainFlat: Math.max(0, toNum(src.hpDrainFlat, 0)),
  };
}

function normalizeSkillSafe(raw, kindFallback = "active") {
  const schema = getCardSchema();
  const kind = raw?.kind || kindFallback;
  const base = schema?.createDefaultSkill
    ? schema.createDefaultSkill(kind, deepClone(raw || {}))
    : deepClone(raw || {});
  base.id = String(base.id || uid("sk"));
  base.name = String(base.name || (kind === "active" ? "신규 액티브 스킬" : kind === "move_passive" ? "신규 이동 패시브" : "신규 패시브 스킬"));
  base.desc = String(base.desc ?? base.description ?? "");
  base.kind = String(base.kind || kind);
  base.trigger = String(base.trigger || (base.kind === "active" ? "onManual" : base.kind === "move_passive" ? "onMove" : "turnStart"));
  base.cooldown = toNum(base.cooldown, base.kind === "active" ? 2 : 0);
  base.duration = toNum(base.duration, 0);
  base.apCost = toNum(base.apCost, base.kind === "active" ? 1 : 0);
  base.ammoCost = Math.max(0, toNum(base.ammoCost, 0));
  base.durabilityCost = Math.max(0, toNum(base.durabilityCost, 0));
  base.energyCost = Math.max(0, toNum(base.energyCost, 0));
  base.useAmmo = raw?.useAmmo !== undefined ? Boolean(raw.useAmmo) : base.ammoCost > 0;
  base.useDurability = raw?.useDurability !== undefined ? Boolean(raw.useDurability) : base.durabilityCost > 0;
  base.useEnergy = raw?.useEnergy !== undefined ? Boolean(raw.useEnergy) : base.energyCost > 0;
  if (!base.useAmmo) base.ammoCost = 0;
  if (!base.useDurability) base.durabilityCost = 0;
  if (!base.useEnergy) base.energyCost = 0;
  base.hpCost = toNum(base.hpCost, 0);
  base.useCharge = Boolean(base.useCharge ?? false);
  base.chargeMaxTurns = Math.max(1, toNum(base.chargeMaxTurns ?? base.chargeTurns, 1));
  base.chargeMinTurns = clamp(toNum(base.chargeMinTurns, Math.min(1, base.chargeMaxTurns)), 0, base.chargeMaxTurns);
  base.chargeTurns = base.chargeMaxTurns;
  base.chargeAfterDebuffTurns = Math.max(0, toNum(base.chargeAfterDebuffTurns, 1));
  base.chargeRequirement = ["consume_skill", "consume_attack", "consume_move", "consume_all", "self_stun", "free"].includes(base.chargeRequirement) ? base.chargeRequirement : "consume_skill";
  base.chargeAutoFire = Boolean(base.chargeAutoFire ?? false);
  base.chargeCancelOnHit = Boolean(base.chargeCancelOnHit ?? false);
  base.chargeBoostSpeedPerTurn = Math.max(0, toNum(base.chargeBoostSpeedPerTurn, 0));
  base.chargeBoostDamagePctPerTurn = Math.max(0, toNum(base.chargeBoostDamagePctPerTurn, 0));
  base.chargeBoostRangePerTurn = Math.max(0, toNum(base.chargeBoostRangePerTurn, 0));
  base.selfDebuff = normalizeSelfDebuffSafe(raw?.selfDebuff ?? base.selfDebuff);
  base.usageLimitMode = ["none", "repeat", "block"].includes(base.usageLimitMode) ? base.usageLimitMode : "none";
  base.repeatMaxUses = Math.max(0, toNum(base.repeatMaxUses, 0));
  base.repeatCooldownStep = Math.max(0, toNum(base.repeatCooldownStep, 1));
  base.repeatEnergyStep = Math.max(0, toNum(base.repeatEnergyStep, 0));
  base.repeatHpPctStep = clamp(toNum(base.repeatHpPctStep, 0), 0, 50);
  base.blockMaxUses = Math.max(1, toNum(base.blockMaxUses, 1));
  base.blockCooldownTurns = Math.max(0, toNum(base.blockCooldownTurns, 0));
  base.blockLockAllSkills = Boolean(base.blockLockAllSkills ?? false);
  base.delivery = String(base.delivery || "melee");
  base.judgment = String(base.judgment || "melee");
  base.range = toNum(base.range, 1);
  base.minRange = base.minRange !== undefined ? Math.max(0, toNum(base.minRange, 0)) : 0;
  base.directionMode = ["8dir", "4dir", "any"].includes(base.directionMode) ? base.directionMode : "any";
  base.projectileSpeed = Math.max(0, toNum(base.projectileSpeed, 0));
  base.aoeRadius = toNum(base.aoeRadius, ["aoe", "aoe_projectile", "aoe_heal", "aoe_heal_projectile"].includes(base.delivery) ? 1 : 0);
  base.aoeShape = String(base.aoeShape || "circle");
  base.hits = Math.max(1, toNum(base.hits, 1));
  base.splitHits = Boolean(base.splitHits ?? false);
  base.doubleAttack = Boolean(base.doubleAttack ?? false);
  base.pierce = normalizePierceFlags(base.pierce || base);
  base.perTurnChanges = Array.isArray(base.perTurnChanges) ? base.perTurnChanges.map((c) => ({
    turnOffset: toNum(c?.turnOffset, 1),
    stat: String(c?.stat || "atk"),
    delta: toNum(c?.delta, 0),
    note: String(c?.note || ""),
  })) : [];
  base.conditions = Array.isArray(base.conditions)
    ? base.conditions.map((cd) => normalizeConditionSafe(cd))
    : [];
  base.effects = Array.isArray(base.effects)
    ? base.effects.map((ef) => normalizeEffectSafe(ef))
    : [];
  base.afterEffects = Array.isArray(base.afterEffects)
    ? base.afterEffects.map((ef) => normalizeEffectSafe(ef))
    : [];
  return base;
}

function normalizeConditionSafe(raw) {
  const schema = getCardSchema();
  const type = String(raw?.type || "hpBelowPct");
  const base = schema?.createDefaultCondition
    ? schema.createDefaultCondition(type, deepClone(raw || {}))
    : deepClone(raw || {});
  base.type = type;
  base.radius = toNum(base.radius, 2);
  base.side = String(base.side || "enemy");
  base.unitClass = String(base.unitClass || "any");
  base.operator = String(base.operator || ">=");
  base.count = toNum(base.count, 1);
  base.pct = toNum(base.pct, 50);
  base.terrain = String(base.terrain || "plain");
  base.stateKey = String(base.stateKey || "");
  return base;
}

function normalizeSkillCardSafe(raw) {
  const schema = getCardSchema();
  const src = deepClone(raw || {});
  // 에디터는 평면 필드(hp/atk/armor/canBeStunned…), 스키마는 중첩 필드(stats/vulnerability)를 쓰므로
  // 정규화 전에 평면 값을 중첩 구조로 먼저 옮겨 값이 기본값으로 덮이지 않게 한다.
  const st = src.stats || {};
  const vu = src.vulnerability || {};
  const hasStatsIn = src.hasStats !== undefined ? Boolean(src.hasStats) : true;
  const hpIn = src.hp ?? st.hp ?? st.maxHp;
  const pre = {
    ...src,
    hasStats: hasStatsIn,
    stats: {
      ...st,
      ...(hpIn !== undefined ? { hp: toNum(hpIn, 50), maxHp: toNum(hpIn, 50) } : {}),
      ...(src.atk !== undefined ? { atk: toNum(src.atk, 15) } : {}),
    },
    ...(src.armor !== undefined ? { armor: toNum(src.armor, 0), maxArmor: toNum(src.armor, 0) } : {}),
    vulnerability: {
      ...vu,
      ...(src.canBeStunned !== undefined ? { canBeStunned: Boolean(src.canBeStunned) } : {}),
      ...(src.inflictsStun !== undefined ? { inflictsStun: Boolean(src.inflictsStun) } : {}),
      ...(src.damageCondition !== undefined ? { damageCondition: src.damageCondition } : {}),
    },
  };
  const base = schema?.createDefaultSkillCard ? schema.createDefaultSkillCard(pre) : pre;
  base.id = String(src.id || base.id || uid("scard"));
  base.name = String(src.name || base.name || "종속 스킬 카드");
  base.hasStats = hasStatsIn;
  base.hp = base.hasStats ? Math.max(1, toNum(src.hp ?? base.stats?.hp, 50)) : 0;
  base.atk = toNum(src.atk ?? base.stats?.atk, base.hasStats ? 15 : 0);
  base.armor = base.hasStats ? toNum(src.armor ?? base.armor, 0) : 0;
  base.resistPct = base.hasStats ? clamp(toNum(src.resistPct, 0), 0, 95) : 0;
  base.stats = {
    ...(base.stats || {}),
    hp: base.hp,
    maxHp: base.hp,
    atk: base.atk,
    def: base.hasStats ? toNum(base.stats?.def, 5) : 0,
    speed: toNum(base.stats?.speed, 10),
  };
  base.moveRange = toNum(src.moveRange ?? base.moveRange, 2);
  base.moveTrait = String(src.moveTrait || base.moveTrait || "ground");
  base.costMode = String(src.costMode || base.costMode || "share_owner_ap");
  base.canBeStunned = base.hasStats ? Boolean(src.canBeStunned ?? base.vulnerability?.canBeStunned ?? true) : false;
  base.inflictsStun = Boolean(src.inflictsStun ?? base.vulnerability?.inflictsStun ?? false);
  base.damageCondition = String(src.damageCondition || base.vulnerability?.damageCondition || "always");
  base.vulnerability = {
    ...(base.vulnerability || {}),
    canBeStunned: base.canBeStunned,
    inflictsStun: base.inflictsStun,
    damageCondition: base.damageCondition,
  };
  base.maxArmor = base.armor;
  // 종속 스킬은 사용자가 입력한 값을 그대로 보존 (스키마 기본값으로 덮지 않음)
  if (Array.isArray(src.skills)) {
    base.skills = src.skills.map((s, i) => ({ ...(base.skills?.[i] || {}), ...s }));
  }
  base.skills = Array.isArray(base.skills)
    ? base.skills.map((s) => ({
        name: String(s?.name || "종속 스킬"),
        delivery: String(s?.delivery || "melee"),
        damage: toNum(s?.damage, 15),
        note: String(s?.note || ""),
      }))
    : [];
  return base;
}

function normalizeEffectSafe(raw) {
  const schema = getCardSchema();
  const effectType = String(raw?.effectType || raw?.type || "damage");
  const base = schema?.createDefaultEffect
    ? schema.createDefaultEffect(effectType, deepClone(raw || {}))
    : deepClone(raw || {});
  base.effectType = effectType;
  base.type = effectType;
  base.chancePct = clamp(toNum(base.chancePct, 100), 1, 100);
  base.target = String(base.target || (effectType === "heal" || effectType === "cleanse" || effectType === "revive" ? "ally" : "enemy"));
  base.targetClasses = Array.isArray(base.targetClasses) ? [...new Set(base.targetClasses)] : [];

  // damage / heal
  base.amount = toNum(base.amount ?? base.damage ?? base.heal, effectType === "heal" ? 25 : 0);
  base.scalePct = toNum(base.scalePct ?? base.damageScalePct ?? base.healScalePct, 0);
  if (effectType === "damage") {
    base.damage = base.amount;
    base.damageScalePct = base.scalePct;
  } else if (effectType === "heal") {
    base.heal = base.amount;
    base.healScalePct = base.scalePct;
  }
  base.hits = Math.max(1, toNum(base.hits, 1));
  base.pierce = normalizePierceFlags(base.pierce || base);
  base.ignoreRadiation = Boolean(base.ignoreRadiation ?? false);

  // dot (스키마 mode/value/ticks/perTurnTicks 와 에디터 dotMode/dotValue/totalTicks/ticksPerTurn 양방향 동기화)
  const rawDotMode = raw?.dotMode ?? raw?.mode ?? base.dotMode ?? base.mode;
  base.dotMode = rawDotMode === "flat" ? "flat" : "pct";
  base.mode = base.dotMode;
  base.dotValue = Math.max(0, toNum(raw?.dotValue ?? raw?.value ?? base.dotValue ?? base.value, 5));
  base.value = base.dotValue;
  base.totalTicks = Math.max(1, toNum(raw?.totalTicks ?? raw?.ticks ?? base.totalTicks ?? base.ticks, 3));
  base.ticks = base.totalTicks;
  base.ticksPerTurn = Math.max(1, toNum(raw?.ticksPerTurn ?? raw?.perTurnTicks ?? base.ticksPerTurn ?? base.perTurnTicks, 1));
  base.perTurnTicks = base.ticksPerTurn;
  base.stackRule = String(raw?.stackRule || base.stackRule || "stack");

  // radiation
  base.radiationDelta = toNum(base.radiationDelta, 20);
  base.noReviveThreshold = clamp(toNum(base.noReviveThreshold, 100), 1, 100);

  // cc
  base.ccType = String(base.ccType || "stun");
  base.duration = Math.max(0, toNum(base.duration, 1));

  // cleanse
  base.cleanseScope = String(base.cleanseScope || "all");

  // revive
  base.reviveHpPct = clamp(toNum(base.reviveHpPct, 50), 1, 100);
  base.keepPassives = Boolean(base.keepPassives ?? true);
  base.useReviveLimit = Boolean(base.useReviveLimit ?? false);
  base.maxRevives = Math.max(0, toNum(base.maxRevives, 0));
  base.hpDecayPctPerRevive = clamp(toNum(base.hpDecayPctPerRevive, 0), 0, 90);
  base.atkDecayPctPerRevive = clamp(toNum(base.atkDecayPctPerRevive, 0), 0, 90);

  // mobility / hook
  base.mobilityType = String(base.mobilityType || "dash");
  base.distance = toNum(base.distance, 2);
  base.range = toNum(base.range, 3);
  base.pullDistance = toNum(base.pullDistance, 2);
  base.selfHpPctDamage = toNum(base.selfHpPctDamage, 0);
  base.wallSlamDamage = effectType === "hook"
    ? Math.max(0, toNum(raw?.wallSlamDamage ?? base.wallSlamDamage, 0))
    : toNum(base.wallSlamDamage, 15);
  if (effectType === "hook") {
    base.persistOnOtherSkill = (raw?.persistOnOtherSkill ?? base.persistOnOtherSkill) !== false;
  }

  // infection
  base.triggerMode = String(base.triggerMode || "immediate");
  base.latentTurns = Math.max(1, toNum(base.latentTurns, 2));
  base.effectMode = String(base.effectMode || "steal_ownership");
  base.cureMode = String(base.cureMode || "turns");
  base.statMutatePct = toNum(base.statMutatePct, -20);

  // resource_ops
  base.ammoDelta = toNum(base.ammoDelta, 0);
  base.durabilityDelta = toNum(base.durabilityDelta, 0);
  base.energyDelta = toNum(base.energyDelta, 0);
  base.apDelta = toNum(base.apDelta, 0);
  base.statKey = String(base.statKey || "atk");
  base.statDelta = toNum(base.statDelta, 0);

  // energy_inject
  if (effectType === "energy_inject") {
    base.amount = Math.max(1, toNum(base.amount ?? base.energyDelta ?? base.value, 2));
    base.allowOverflow = Boolean(base.allowOverflow ?? false);
  }

  // lifesteal / armor_steal / resist_steal / bleed
  if (effectType === "lifesteal") {
    base.lifestealPct = clamp(toNum(base.lifestealPct ?? base.pct ?? base.value, 30), 1, 200);
    base.ignoreRadiation = Boolean(base.ignoreRadiation ?? false);
  }
  if (effectType === "armor_steal") {
    base.stealPct = clamp(toNum(base.stealPct ?? base.pct, 50), 0, 100);
    base.stealFlat = Math.max(0, toNum(base.stealFlat ?? base.amount, 0));
  }
  if (effectType === "resist_steal") {
    base.stealAmount = clamp(toNum(base.stealAmount ?? base.amount ?? base.value, 15), 1, 95);
  }
  if (effectType === "bleed") {
    base.bleedName = String(base.bleedName || base.name || "출혈");
    base.bleedPct = clamp(toNum(base.bleedPct ?? base.pct ?? base.value, 5), 0.5, 100);
    base.bleedBase = base.bleedBase === "currentHp" ? "currentHp" : "maxHp";
    base.duration = Math.max(1, toNum(base.duration ?? base.turns, 3));
    base.ignoreArmor = Boolean(base.ignoreArmor ?? true);
  }
  if (effectType === "armor_break") {
    base.mode = base.mode === "pct" ? "pct" : "flat";
    base.amountPerHit = Math.max(0, toNum(base.amountPerHit ?? base.amount ?? base.value, 1));
    base.pctPerHit = clamp(toNum(base.pctPerHit ?? base.armorBreakPct, 0), 0, 100);
    base.applyBeforeDamage = base.applyBeforeDamage !== undefined ? Boolean(base.applyBeforeDamage) : true;
  }
  if (effectType === "resist_break") {
    base.amountPerHit = clamp(toNum(base.amountPerHit ?? base.amount ?? base.resistBreakAmount, 5), 0, 95);
    base.fullBreak = Boolean(base.fullBreak ?? base.resistBreakFull ?? false);
    base.applyBeforeDamage = base.applyBeforeDamage !== undefined ? Boolean(base.applyBeforeDamage) : true;
  }
  if (effectType === "pierce_rule") {
    base.terrainPierce = Boolean(base.terrainPierce ?? false);
    base.soulPierce = Boolean(base.soulPierce ?? false);
    base.armorPierce = Boolean(base.armorPierce ?? false);
    base.resistIgnore = Boolean(base.resistIgnore ?? false);
    base.absolutePierce = Boolean(base.absolutePierce ?? false);
  }
  if (effectType === "range_mod") {
    base.rangeBonus = toNum(base.rangeBonus ?? base.rangeDelta, 0);
    base.minRangeOverride = base.minRangeOverride !== undefined && base.minRangeOverride !== "" ? Math.max(-1, toNum(base.minRangeOverride, -1)) : -1;
    base.aoeRadiusBonus = toNum(base.aoeRadiusBonus ?? base.aoeDelta, 0);
    base.directionModeOverride = ["8dir", "4dir", "any"].includes(base.directionModeOverride) ? base.directionModeOverride : "";
  }
  if (effectType === "self_armor") {
    base.amount = Math.max(0, toNum(base.amount ?? base.armorGain ?? base.value, 20));
    base.pct = clamp(toNum(base.pct ?? base.armorPct, 0), 0, 1000);
    base.duration = Math.max(0, toNum(raw?.duration ?? raw?.turns ?? base.duration ?? base.turns, 0));
    base.raiseMaxArmor = base.raiseMaxArmor !== undefined ? Boolean(base.raiseMaxArmor) : true;
    if (!raw?.target) base.target = "self";
  }
  if (effectType === "self_resist") {
    base.amount = clamp(toNum(base.amount ?? base.resistGain ?? base.value, 15), 1, 95);
    base.duration = Math.max(0, toNum(base.duration ?? base.turns, 0));
    if (!raw?.target) base.target = "self";
  }
  if (effectType === "temp_trait") {
    base.trait = String(raw?.trait || base.trait || "fly");
    base.duration = Math.max(0, toNum(raw?.duration ?? raw?.turns ?? base.duration ?? base.turns, 2));
    if (!raw?.target) base.target = "self";
  }
  if (effectType === "self_debuff") {
    const sd = normalizeSelfDebuffSafe(raw || base);
    Object.assign(base, {
      duration: sd.duration,
      cooldownIncrease: sd.cooldownIncrease,
      movePenalty: sd.movePenalty,
      selfStun: sd.selfStun,
      selfStunStacks: sd.selfStunStacks,
      selfStagger: sd.selfStagger,
      banDash: sd.banDash,
      banHook: sd.banHook,
      banAttack: sd.banAttack,
      banAllSkills: sd.banAllSkills,
      bannedSkills: sd.bannedSkills,
      hpDrainFlat: sd.hpDrainFlat,
    });
    if (!raw?.target) base.target = "self";
  }
  if (effectType === "reflect_prev_turn") {
    base.duration = Math.max(0, toNum(raw?.duration ?? raw?.turns ?? base.duration ?? base.turns, 0));
    base.reflectPct = clamp(toNum(base.reflectPct ?? base.pct ?? base.amount, 100), 1, 500);
    base.reflectTypes = Array.isArray(base.reflectTypes)
      ? [...new Set(base.reflectTypes.map(String).filter(Boolean))]
      : [];
    base.reflectTargetMode = base.reflectTargetMode === "selected" ? "selected" : "attackers";
    base.includeArmorDamage = base.includeArmorDamage !== undefined ? Boolean(base.includeArmorDamage) : true;
    base.ignoreArmor = Boolean(base.ignoreArmor ?? false);
    base.ignoreResist = Boolean(base.ignoreResist ?? false);
    base.consumeLog = base.consumeLog !== undefined ? Boolean(base.consumeLog) : true;
    base.healFullOnReflect = (raw?.healFullOnReflect ?? base.healFullOnReflect) !== false;
    if (!raw?.target) base.target = base.duration > 0 ? "self" : "enemy";
  }
  if (effectType === "vortex_gather") {
    base.radius = clamp(toNum(base.radius, 3), 1, 10);
    base.centerMode = base.centerMode === "self" ? "self" : "target_tile";
    base.gatherCondition = [
      "none",
      "min_unit_count",
      "target_hp_below_pct",
      "target_hp_above_pct",
      "target_has_cc",
      "target_has_status",
    ].includes(base.gatherCondition)
      ? base.gatherCondition
      : "none";
    base.conditionValue = Math.max(0, toNum(base.conditionValue, 50));
    base.excludeBuilding = base.excludeBuilding !== undefined ? Boolean(base.excludeBuilding) : true;
    base.excludeTitan = Boolean(base.excludeTitan ?? false);
    base.terrainPierce = Boolean(base.terrainPierce ?? false);
    base.pullDamage = Math.max(0, toNum(base.pullDamage, 0));
    base.pullCcType = String(base.pullCcType || "");
    base.pullCcDuration = Math.max(1, toNum(base.pullCcDuration, 1));
    if (!raw?.target) base.target = "enemy";
  }
  if (effectType === "mobility") {
    base.teleportRange = Math.max(1, toNum(base.teleportRange ?? base.distance, 6));
    base.areaRadius = clamp(toNum(base.areaRadius, 0), 0, 5);
    base.allowPortalPass = base.allowPortalPass !== undefined ? Boolean(base.allowPortalPass) : true;
    base.grantDuration = Math.max(0, toNum(raw?.grantDuration ?? raw?.tempDuration ?? base.grantDuration, 0));
  }
  if (effectType === "portal_zone") {
    base.portalName = String(base.portalName || "공간 포탈");
    base.portalRadius = clamp(toNum(base.portalRadius, 0), 0, 3);
    base.portalShape = base.portalShape === "cross" ? "cross" : "circle";
    base.portalDuration = Math.max(1, toNum(base.portalDuration, 4));
    base.portalUntilTurn = Math.max(0, toNum(base.portalUntilTurn, 0));
    base.portalBidirectional = base.portalBidirectional !== undefined ? Boolean(base.portalBidirectional) : true;
    base.portalAllowUnits = base.portalAllowUnits !== undefined ? Boolean(base.portalAllowUnits) : true;
    base.portalAllowProjectiles = base.portalAllowProjectiles !== undefined ? Boolean(base.portalAllowProjectiles) : true;
    base.portalAllowSkills = base.portalAllowSkills !== undefined ? Boolean(base.portalAllowSkills) : true;
    base.portalMaxRange = Math.max(1, toNum(base.portalMaxRange, 8));
    base.portalExitOffsetX = toNum(base.portalExitOffsetX, 3);
    base.portalExitOffsetY = toNum(base.portalExitOffsetY, 0);
    if (!raw?.target) base.target = "tile";
  }
  if (effectType === "redirect_projectiles") {
    base.radius = clamp(toNum(base.radius, 4), 1, 15);
    base.centerMode = base.centerMode === "self" ? "self" : "target_tile";
    base.projSideFilter = ["enemy", "ally", "all"].includes(base.projSideFilter) ? base.projSideFilter : "enemy";
    base.redirectMode = ["chosen_tile", "reflect_to_caster", "pull_to_tile", "destroy"].includes(base.redirectMode)
      ? base.redirectMode
      : "chosen_tile";
    base.minProjCount = Math.max(1, toNum(base.minProjCount, 1));
    if (!raw?.target) base.target = "tile";
  }

  // terraform
  base.terraformType = String(base.terraformType || "build_wall");
  base.zoneType = String(base.zoneType || "fire");
  base.radius = toNum(base.radius, 1);

  // summon_skill_card
  if (effectType === "summon_skill_card" || base.skillCard || base.skillCardTemplateId) {
    base.skillCardTemplateId = String(raw?.skillCardTemplateId ?? base.skillCardTemplateId ?? "");
    base.skillCard = normalizeSkillCardSafe(base.skillCard || base.skillCardTemplate);
    // 전투는 skillCardTemplateId(풀 카드 연결)를 우선 사용, 미연결 시 skillCardTemplate 사용
    base.skillCardTemplate = deepClone(base.skillCard);
  }

  return base;
}

function createFreshDraftCard() {
  const schema = getCardSchema();
  const base = schema?.createDefaultCard ? schema.createDefaultCard() : {};
  return normalizeCardSafe({
    ...base,
    templateId: `custom_${Date.now().toString(36)}`,
    name: "신규 전술 카드",
  });
}

// ============================================================================
// 3. 전 서버 실시간 카탈로그 동기화 상태 및 주입기 (일반 유저 포함 상시 작동)
// ============================================================================

const catalogState = {
  cards: {},
  buildings: {},
  ships: {},
  resources: {},
  synergies: {},
};

const syncMeta = {
  subscribed: false,
  synergyHookRegistered: false,
  unsubs: [],
  hydrateAttempts: 0,
  hydrateTimer: null,
};

function injectCardsIntoExternalAPIs() {
  const eco = window.EconomyMarketAPI;
  const combat = window.CombatSystemAPI;
  const ruleEngine = getRuleEngine();
  const entries = Object.values(catalogState.cards);

  for (const rawCard of entries) {
    const card = normalizeCardSafe(rawCard);
    if (eco && typeof eco.registerCustomCardTemplate === "function") {
      try {
        eco.registerCustomCardTemplate(card);
      } catch (e) {
        console.warn("[DevStudio] registerCustomCardTemplate 오류:", e);
      }
    }
    if (combat && typeof combat.registerCardSkillHandler === "function" && ruleEngine) {
      for (const skill of card.skills || []) {
        if (!skill?.id) continue;
        try {
          combat.registerCardSkillHandler(skill.id, (ctx) => {
            if (typeof ruleEngine.evaluateSkill === "function") {
              return ruleEngine.evaluateSkill(skill, ctx);
            }
            if (typeof ruleEngine.evaluate === "function") {
              return ruleEngine.evaluate(skill, ctx);
            }
            if (typeof ruleEngine.execute === "function") {
              return ruleEngine.execute(skill, ctx);
            }
            return null;
          });
        } catch (e) {
          console.warn("[DevStudio] registerCardSkillHandler 오류:", e);
        }
      }
    }
  }
}

function injectBuildingsIntoExternalAPIs() {
  const pop = window.PopBuildingAPI;
  if (!pop || typeof pop.registerCustomBuilding !== "function") return;
  for (const def of Object.values(catalogState.buildings)) {
    if (!def || !def.type) continue;
    try {
      pop.registerCustomBuilding(deepClone(def));
    } catch (e) {
      console.warn("[DevStudio] registerCustomBuilding 오류:", e);
    }
  }
}

function injectShipsIntoExternalAPIs() {
  const naval = window.NavalArmyAPI;
  if (!naval || typeof naval.registerCustomShip !== "function") return;
  for (const def of Object.values(catalogState.ships)) {
    if (!def || !def.type) continue;
    try {
      naval.registerCustomShip(deepClone(def));
    } catch (e) {
      console.warn("[DevStudio] registerCustomShip 오류:", e);
    }
  }
}

function injectResourcesIntoExternalAPIs() {
  const eco = window.EconomyMarketAPI;
  const pop = window.PopBuildingAPI;
  for (const def of Object.values(catalogState.resources)) {
    if (!def || !def.id) continue;
    if (eco && typeof eco.registerCustomResource === "function") {
      try {
        eco.registerCustomResource(deepClone(def));
      } catch (e) {
        console.warn("[DevStudio] registerCustomResource 오류:", e);
      }
    }
    if (pop && typeof pop.registerCustomResource === "function") {
      try {
        pop.registerCustomResource(deepClone(def));
      } catch (e) {
        console.warn("[DevStudio] PopBuildingAPI.registerCustomResource 오류:", e);
      }
    }
  }
}

function injectAllExternalAPIs() {
  injectCardsIntoExternalAPIs();
  injectBuildingsIntoExternalAPIs();
  injectShipsIntoExternalAPIs();
  injectResourcesIntoExternalAPIs();
}

function parseTileCoord(tileKey, item) {
  if (item && Number.isFinite(Number(item.x)) && Number.isFinite(Number(item.y))) {
    return { x: Number(item.x), y: Number(item.y) };
  }
  const m = String(tileKey || "").match(/(-?\d+)\s*[,_:]\s*(-?\d+)/);
  if (m) return { x: Number(m[1]), y: Number(m[2]) };
  return null;
}

function getBuildingTagsMap() {
  const tagMap = new Map();
  const popCatalog = window.PopBuildingAPI?.getBuildingCatalog?.();
  const mergeEntry = (type, def) => {
    if (!type || !def) return;
    const tags = new Set([String(type)]);
    if (Array.isArray(def.categoryTags)) {
      def.categoryTags.forEach((t) => t && tags.add(String(t).trim()));
    } else if (typeof def.categoryTags === "string") {
      def.categoryTags.split(",").forEach((t) => t.trim() && tags.add(t.trim()));
    }
    if (def.category) tags.add(String(def.category));
    tagMap.set(String(type), tags);
  };

  if (Array.isArray(popCatalog)) {
    popCatalog.forEach((d) => mergeEntry(d?.type || d?.id, d));
  } else if (popCatalog && typeof popCatalog === "object") {
    Object.entries(popCatalog).forEach(([k, v]) => mergeEntry(v?.type || k, v));
  }
  Object.entries(catalogState.buildings).forEach(([k, v]) => mergeEntry(v?.type || k, v));
  return tagMap;
}

function ensureCustomSynergyHookRegistered() {
  const core = getCore();
  if (!core || typeof core.registerSynergyHook !== "function") return;
  if (syncMeta.synergyHookRegistered) return;
  syncMeta.synergyHookRegistered = true;

  core.registerSynergyHook((buildingsMap) => {
    const synergies = Object.values(catalogState.synergies || {});
    if (!synergies.length || !buildingsMap || typeof buildingsMap !== "object") {
      return [];
    }

    const tagMap = getBuildingTagsMap();
    const placed = [];

    for (const [tileKey, val] of Object.entries(buildingsMap)) {
      if (!val) continue;
      const list = Array.isArray(val) ? val : [val];
      for (const b of list) {
        if (!b || !b.type) continue;
        const coord = parseTileCoord(tileKey, b);
        if (!coord) continue;
        const tags = tagMap.get(String(b.type)) || new Set([String(b.type)]);
        placed.push({ tileKey, type: String(b.type), x: coord.x, y: coord.y, tags });
      }
    }

    const buffs = [];
    for (const syn of synergies) {
      if (!syn || !syn.tagA || !syn.tagB) continue;
      const tagA = String(syn.tagA).trim();
      const tagB = String(syn.tagB).trim();
      let pairCount = 0;
      const seenPairs = new Set();

      for (let i = 0; i < placed.length; i++) {
        const a = placed[i];
        if (!a.tags.has(tagA)) continue;
        for (let j = 0; j < placed.length; j++) {
          if (i === j) continue;
          const b = placed[j];
          if (!b.tags.has(tagB)) continue;
          const dist = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
          if (dist === 1) {
            const pairKey = i < j ? `${i}-${j}` : `${j}-${i}`;
            if (!seenPairs.has(pairKey)) {
              seenPairs.add(pairKey);
              pairCount++;
            }
          }
        }
      }

      if (pairCount > 0) {
        buffs.push({
          id: syn.id,
          name: syn.name || `${tagA} + ${tagB}`,
          tagA,
          tagB,
          effectType: syn.effectType || "production_mult",
          multiplier: toNum(syn.multiplier, 1.15),
          count: pairCount,
          description: syn.description || "",
          source: "dev_studio_custom",
        });
      }
    }

    return buffs;
  });
}

function startCatalogSubscriptions() {
  const core = getCore();
  if (!core || typeof core.subscribeNode !== "function") return false;
  if (syncMeta.subscribed) return true;
  syncMeta.subscribed = true;

  ensureCustomSynergyHookRegistered();

  const subscribeSafe = (path, onData) => {
    try {
      const unsub = core.subscribeNode(path, (data) => {
        onData(data && typeof data === "object" ? data : {});
        scheduleSafeDevRender();
      });
      if (typeof unsub === "function") syncMeta.unsubs.push(unsub);
    } catch (e) {
      console.warn(`[DevStudio] ${path} 구독 실패:`, e);
    }
  };

  subscribeSafe("catalog/cards", (data) => {
    const next = {};
    for (const [k, v] of Object.entries(data)) {
      if (!v || typeof v !== "object") continue;
      const normalized = normalizeCardSafe({ ...v, templateId: v.templateId || k });
      normalized.id = normalized.templateId;
      normalized._dbKey = k;
      next[normalized.templateId] = normalized;
    }
    catalogState.cards = next;
    injectCardsIntoExternalAPIs();
  });

  subscribeSafe("catalog/buildings", (data) => {
    const next = {};
    for (const [k, v] of Object.entries(data)) {
      if (!v || typeof v !== "object") continue;
      const type = String(v.type || k);
      next[type] = { ...v, type };
    }
    catalogState.buildings = next;
    injectBuildingsIntoExternalAPIs();
  });

  subscribeSafe("catalog/ships", (data) => {
    const next = {};
    for (const [k, v] of Object.entries(data)) {
      if (!v || typeof v !== "object") continue;
      const type = String(v.type || k);
      next[type] = { ...v, type };
    }
    catalogState.ships = next;
    injectShipsIntoExternalAPIs();
  });

  subscribeSafe("catalog/resources", (data) => {
    const next = {};
    for (const [k, v] of Object.entries(data)) {
      if (!v || typeof v !== "object") continue;
      const id = String(v.id || k);
      next[id] = { ...v, id };
    }
    catalogState.resources = next;
    injectResourcesIntoExternalAPIs();
  });

  subscribeSafe("catalog/synergies", (data) => {
    const next = {};
    for (const [k, v] of Object.entries(data)) {
      if (!v || typeof v !== "object") continue;
      const id = String(v.id || k);
      next[id] = { ...v, id };
    }
    catalogState.synergies = next;
    ensureCustomSynergyHookRegistered();
  });

  // 외부 API가 늦게 로드되는 경우를 대비한 경량 재주입 타이머 (최대 15회)
  if (!syncMeta.hydrateTimer) {
    syncMeta.hydrateTimer = setInterval(() => {
      syncMeta.hydrateAttempts++;
      injectAllExternalAPIs();
      const allReady =
        Boolean(window.PopBuildingAPI) &&
        Boolean(window.NavalArmyAPI) &&
        Boolean(window.EconomyMarketAPI);
      if (allReady || syncMeta.hydrateAttempts >= 15) {
        clearInterval(syncMeta.hydrateTimer);
        syncMeta.hydrateTimer = null;
      }
    }, 450);
  }

  return true;
}

async function syncAllCatalogs() {
  const core = getCore();
  if (!core || typeof core.readNode !== "function") return getCustomCatalogs();
  try {
    const [cards, buildings, ships, resources, synergies] = await Promise.all([
      core.readNode("catalog/cards").catch(() => ({})),
      core.readNode("catalog/buildings").catch(() => ({})),
      core.readNode("catalog/ships").catch(() => ({})),
      core.readNode("catalog/resources").catch(() => ({})),
      core.readNode("catalog/synergies").catch(() => ({})),
    ]);

    const normCards = {};
    for (const [k, v] of Object.entries(cards || {})) {
      if (!v || typeof v !== "object") continue;
      const c = normalizeCardSafe({ ...v, templateId: v.templateId || k });
      c.id = c.templateId;
      c._dbKey = k;
      normCards[c.templateId] = c;
    }
    catalogState.cards = normCards;
    catalogState.buildings = buildings && typeof buildings === "object" ? deepClone(buildings) : {};
    catalogState.ships = ships && typeof ships === "object" ? deepClone(ships) : {};
    catalogState.resources = resources && typeof resources === "object" ? deepClone(resources) : {};
    catalogState.synergies = synergies && typeof synergies === "object" ? deepClone(synergies) : {};

    ensureCustomSynergyHookRegistered();
    injectAllExternalAPIs();
    scheduleSafeDevRender();
  } catch (e) {
    console.warn("[DevStudio] syncAllCatalogs 오류:", e);
  }
  return getCustomCatalogs();
}

function getCustomCatalogs() {
  return deepClone({
    cards: catalogState.cards,
    buildings: catalogState.buildings,
    ships: catalogState.ships,
    resources: catalogState.resources,
    synergies: catalogState.synergies,
  });
}

function getCardTemplateById(templateId) {
  if (!templateId) return null;
  const id = String(templateId);
  if (catalogState.cards[id]) {
    return normalizeCardSafe(catalogState.cards[id]);
  }
  const presets = getPresetCardsList();
  const presetHit = presets.find((c) => c.templateId === id || c.id === id);
  if (presetHit) return normalizeCardSafe(presetHit);
  return null;
}

// ============================================================================
// 4. DEV 스튜디오 내부 UI 상태
// ============================================================================

const uiState = {
  container: null,
  listenersBound: false,
  activeSubTab: "cards", // cards | buildings | ships_res | simulator | ops
  draftCard: null,
  openSkills: new Set(),
  showJsonModal: false,
  jsonBuffer: "",
  newEquipInput: "",

  draftBuilding: {
    type: "",
    name: "",
    category: "ore_mine",
    subType: "gold",
    tier: 1,
    waterOnly: false,
    allowedSiteTag: "ore_site",
    categoryTags: "",
    requiredWorkers: 10,
    buildTurns: 2,
    scaleByPop: false,
    allowedTerrains: [],
    costGold: 0,
    costFood: 0,
    costWood: 0,
    costStone: 0,
    costIron: 0,
    costClay: 0,
    costCopper: 0,
    prodGold: 0,
    prodFood: 0,
    prodWood: 0,
    prodStone: 0,
    prodIron: 0,
    prodClay: 0,
    prodCopper: 0,
    outputMode: "global",
    productionMode: "independent",
    extraCosts: [],
    productionRules: [],
    upkeepRules: [],
    processingRecipes: [],
    capabilities: {
      useProduction: true,
      useProcessing: false,
      useHousing: false,
      housingCap: 0,
      useWatchtower: false,
      visionRadius: 5,
      useWall: false,
      wallDurabilityHits: 3,
      useBallista: false,
      ballistaDamage: 15,
      ballistaRange: 2,
      useSupply: false,
      supplyRadius: 2,
      unlimitedMoveInRadius: true,
      useHospital: false,
      hospitalCapacity: 5,
      hospitalRecoveryTurns: 10,
      useRoad: false,
      roadSpeedBonus: 1,
      useRoadLogistics: true,
      carryPerWorker: 2,
      maxRoadWorkers: 0,
      useWarehouse: false,
      warehouseCapacity: 0,
      useTunnel: false,
      tunnelLinkTag: "",
      useBarracks: false,
      trainingBonus: 1,
      useSchool: false,
      researchBonus: 1,
      useHarbor: false,
      navalDockCap: 1,
      useWorkshop: false,
      craftingSlots: 1,
    },
    description: "",
  },
  draftSynergy: {
    id: "syn_forge_barracks",
    name: "병기 보급망",
    tagA: "industry",
    tagB: "military",
    effectType: "atk_buff",
    multiplier: 1.15,
    description: "산업 시설과 군사 시설이 인접하면 주둔군 공격력 +15%",
  },
  draftShip: {
    type: "ironclad_cruiser",
    name: "철갑 순양함",
    costGold: 600,
    costMaterials: 180,
    maxHp: 350,
    capacity: 6,
    description: "강력한 장갑과 수송 능력을 겸비한 커스텀 전함",
  },
  draftResource: {
    id: "titanium_alloy",
    name: "티타늄 합금",
    category: "metal",
    tier: 3,
    basePrice: 120,
    craftGold: 80,
    description: "타이탄 및 고급 탈것 제작에 쓰이는 특수 합금",
  },

  sim: {
    sourceKey: "__draft__",
    actionKey: "__basic__",
    defHp: 200,
    defMaxHp: 200,
    defArmor: 50,
    defMaxArmor: 50,
    defResistPct: 20,
    defRadiation: 0,
    defClass: "fighter",
    defImmunities: [],
    terrainHeight: "plain",
    turn: 1,
    nearbyAllies: 1,
    nearbyEnemies: 1,
    attackerHpPct: 100,
    rngSeed: "20261228",
    logs: [],
  },

  ops: {
    latestVersionInput: "",
    playerJsonCache: "",
  },
};

function ensureDraftCard() {
  if (!uiState.draftCard) {
    uiState.draftCard = createFreshDraftCard();
  }
  return uiState.draftCard;
}

// ============================================================================
// 5. 스타일 주입 (노-네온 클린 무광 다크 테마)
// ============================================================================

function injectDevStudioStyles() {
  if (document.getElementById("dev-studio-v2-styles")) return;
  const style = document.createElement("style");
  style.id = "dev-studio-v2-styles";
  style.textContent = `
    .ds-wrap { color: #e2e8f0; font-size: 15px; line-height: 1.5; }
    .ds-auth-box { background: #141923; border: 1px solid #2b3547; border-radius: 10px; padding: 32px; text-align: center; color: #cbd5e1; font-size: 15px; }
    .ds-subtabs { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 16px; border-bottom: 1px solid #263042; padding-bottom: 10px; }
    .ds-subtab { background: #171d29; color: #9fb0c7; border: 1px solid #2a3447; border-radius: 8px; padding: 10px 16px; cursor: pointer; font-weight: 700; font-size: 14.5px; }
    .ds-subtab:hover { background: #1f2736; color: #e2e8f0; }
    .ds-subtab.active { background: #273449; color: #f8fafc; border-color: #4f6d9a; }

    .ds-toolbar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; background: #141a24; border: 1px solid #263042; border-radius: 8px; padding: 12px 14px; margin-bottom: 14px; }
    .ds-grid-2 { display: grid; grid-template-columns: minmax(0, 1fr) 360px; gap: 16px; align-items: start; }
    .ds-grid-eq { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; align-items: start; }
    @media (max-width: 1060px) { .ds-grid-2, .ds-grid-eq { grid-template-columns: 1fr; } }

    .ds-panel { background: #131822; border: 1px solid #263042; border-radius: 10px; padding: 16px; margin-bottom: 14px; }
    .ds-panel-title { font-size: 16px; font-weight: 700; color: #f1f5f9; margin: 0 0 12px 0; padding-bottom: 8px; border-bottom: 1px solid #232c3d; display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
    .ds-sticky { position: sticky; top: 12px; }
    .ds-help-box { background: #101b2a; border: 1px solid #2d4c73; border-radius: 8px; padding: 12px 14px; font-size: 14px; color: #bfdbfe; line-height: 1.55; margin-bottom: 12px; }
    .ds-help-box strong { color: #f8fafc; }

    .ds-form-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 12px; }
    .ds-form-grid-sm { display: grid; grid-template-columns: repeat(auto-fill, minmax(165px, 1fr)); gap: 10px; }
    .ds-field { display: flex; flex-direction: column; gap: 5px; }
    .ds-field label { font-size: 13.5px; color: #a7b6cb; font-weight: 600; }
    .ds-field input[type="text"],
    .ds-field input[type="number"],
    .ds-field select,
    .ds-field textarea {
      background: #0d1118; color: #f1f5f9; border: 1px solid #33415a; border-radius: 6px;
      padding: 9px 11px; font-size: 15px; width: 100%; box-sizing: border-box;
    }
    .ds-field input:focus, .ds-field select:focus, .ds-field textarea:focus {
      outline: none; border-color: #60a5fa;
    }

    .ds-checks { display: flex; flex-wrap: wrap; gap: 10px 14px; padding: 6px 0; }
    .ds-check { display: inline-flex; align-items: center; gap: 7px; font-size: 14px; color: #e2e8f0; cursor: pointer; }
    .ds-check input[type="checkbox"] { accent-color: #4f79b8; width: 17px; height: 17px; cursor: pointer; }
    .ds-opt-box { border: 1px solid #2b384e; border-radius: 8px; padding: 12px; background: #0e141d; margin-top: 12px; }
    .ds-opt-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 8px; }

    .ds-btn { background: #212b3d; color: #e2e8f0; border: 1px solid #384863; border-radius: 6px; padding: 8px 14px; cursor: pointer; font-size: 14px; font-weight: 700; min-height: 36px; }
    .ds-btn:hover { background: #2b384f; }
    .ds-btn-primary { background: #2c4f7c; border-color: #3f6ca5; color: #f8fafc; }
    .ds-btn-primary:hover { background: #365f94; }
    .ds-btn-success { background: #235942; border-color: #327a5b; color: #f8fafc; }
    .ds-btn-success:hover { background: #2b6d51; }
    .ds-btn-danger { background: #6b2929; border-color: #8f3939; color: #f8fafc; }
    .ds-btn-danger:hover { background: #823232; }
    .ds-btn-warn { background: #6b5323; border-color: #8f7031; color: #f8fafc; }
    .ds-btn-sm { padding: 6px 12px; font-size: 13.5px; min-height: 32px; }

    .ds-accordion { border: 1px solid #2c374c; border-radius: 8px; background: #10151e; margin-bottom: 10px; }
    .ds-acc-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 11px 14px; background: #18202e; cursor: pointer; user-select: none; border-bottom: 1px solid transparent; font-size: 14.5px; }
    .ds-accordion.open .ds-acc-head { border-bottom-color: #263042; }
    .ds-acc-body { padding: 14px; display: none; }
    .ds-accordion.open .ds-acc-body { display: block; }

    .ds-subblock { border: 1px solid #263144; border-radius: 8px; padding: 12px; margin-top: 10px; background: #0e131b; }
    .ds-subblock-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 8px; font-size: 14px; font-weight: 700; color: #cbd5e1; flex-wrap: wrap; }
    .ds-row-inline { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .ds-tag { display: inline-flex; align-items: center; gap: 5px; background: #1e293b; border: 1px solid #334155; border-radius: 5px; padding: 4px 8px; font-size: 13px; color: #cbd5e1; }
    .ds-muted { color: #94a3b8; font-size: 13.5px; }
    .ds-divider { border: 0; border-top: 1px solid #242e40; margin: 12px 0; }

    .ds-list { display: flex; flex-direction: column; gap: 8px; max-height: 420px; overflow-y: auto; }
    .ds-list-item { display: flex; justify-content: space-between; align-items: center; gap: 10px; background: #0f141d; border: 1px solid #253042; border-radius: 6px; padding: 10px 12px; font-size: 14px; }
    .ds-logbox { background: #0b0f16; border: 1px solid #263042; border-radius: 6px; padding: 12px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 13.5px; white-space: pre-wrap; max-height: 460px; overflow-y: auto; color: #d5dfed; }
    .ds-preview-meta { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px 10px; font-size: 13.5px; margin-top: 10px; padding-top: 10px; border-top: 1px solid #263042; color: #cbd5e1; }
    .ds-json-box { width: 100%; min-height: 240px; background: #0a0e14; color: #dbe5f4; border: 1px solid #2d384c; border-radius: 6px; padding: 10px; font-family: ui-monospace, monospace; font-size: 13.5px; box-sizing: border-box; }
  `;
  document.head.appendChild(style);
}

// ============================================================================
// 6. 성능 보호: 타이핑 중 리렌더 방지 & 활성 탭 가드
// ============================================================================

function isUserTypingInDev() {
  const el = document.activeElement;
  if (!el || !uiState.container) return false;
  if (!uiState.container.contains(el)) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

let renderQueued = false;
function scheduleSafeDevRender(force = false) {
  const core = getCore();
  if (!uiState.container) return;
  if (!force) {
    if (core?.state?.activeTab !== "dev") return;
    if (isUserTypingInDev()) return;
  }
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    if (!force && (core?.state?.activeTab !== "dev" || isUserTypingInDev())) return;
    renderDevStudio();
  });
}

// ============================================================================
// 7. 렌더링 유틸 (선택박스, 체크박스, 카드 미리보기, 효과/조건 에디터)
// ============================================================================

function renderSelectOptions(constKey, currentValue) {
  const opts = getConstOptions(constKey);
  return opts
    .map(
      (o) =>
        `<option value="${esc(o.id)}" ${String(currentValue) === String(o.id) ? "selected" : ""}>${esc(o.label)}</option>`
    )
    .join("");
}

function renderPierceCheckboxes(pierceObj, scopeAttr, indexPath) {
  const flags = getConstOptions("PIERCE_FLAGS");
  return `
    <div class="ds-checks">
      ${flags
        .map(
          (f) => `
        <label class="ds-check">
          <input type="checkbox"
            data-bind-pierce="${esc(scopeAttr)}"
            data-path="${esc(indexPath)}"
            data-flag="${esc(f.id)}"
            ${pierceObj?.[f.id] ? "checked" : ""} />
          <span>${esc(f.label)}</span>
        </label>`
        )
        .join("")}
    </div>
  `;
}

function renderCardPreviewInner(card) {
  const c = normalizeCardSafe(card);
  const classLabel = getOptionLabel("UNIT_CLASSES", c.unitClass);
  const deliveryLabel = getOptionLabel("DELIVERY_TYPES", c.basicAttack.delivery);
  const judgeLabel = getOptionLabel("JUDGMENT_TYPES", c.basicAttack.judgment);
  const moveLabel = getOptionLabel("MOVE_TRAITS", c.moveTrait);
  const hasImg = Boolean(c.imageUrl && c.imageUrl.trim());

  const skillChips = (c.skills || [])
    .slice(0, 6)
    .map(
      (sk) =>
        `<span class="synergy-badge">${esc(sk.kind === "active" ? "A" : sk.kind === "move_passive" ? "M" : "P")} · ${esc(sk.name)}</span>`
    )
    .join(" ");

  return `
    <div class="unit-card">
      <div class="unit-card-art ratio-4x3">
        ${
          hasImg
            ? `<img src="${esc(c.imageUrl)}" alt="${esc(c.name)}" class="${c.pixelArt ? "pixel-art" : ""}" style="width:100%;height:100%;object-fit:contain;" />`
            : `<div class="unit-card-fallback">${esc(c.name || "NO IMAGE")}</div>`
        }
      </div>
      <div style="padding:12px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
          <strong style="font-size:16px;color:#f8fafc;">${esc(c.name)}</strong>
          <span class="synergy-badge">${esc(c.rarity)}</span>
        </div>
        <div class="ds-muted" style="margin-top:3px;">${esc(c.templateId)} · ${esc(classLabel)}</div>
        <div class="ds-preview-meta">
          <div>HP: <strong>${c.stats.hp}</strong></div>
          <div>공격력 (ATK): <strong>${c.stats.atk}</strong></div>
          <div>실드(방어막): <strong>${c.armor}/${c.maxArmor}</strong></div>
          <div>상시 저항: <strong>${c.resistPct}%</strong></div>
          <div>속도 / 이동: <strong>${c.stats.speed} / ${c.moveRange}칸</strong></div>
          <div>이동특성: <strong>${esc(moveLabel)}</strong></div>
          <div>탄창: <strong>${c.useAmmo && c.maxAmmo > 0 ? `${c.ammo}/${c.maxAmmo}` : "무제한"}</strong></div>
          <div>내구도: <strong>${c.useDurability && c.maxDurability > 0 ? `${c.durability}/${c.maxDurability}` : "미사용"}</strong></div>
          <div style="grid-column:1/-1;">에너지: <strong>${c.useEnergy && c.maxEnergy > 0 ? `${c.energy}/${c.maxEnergy} (충전형)` : "미사용"}</strong>${c.unitClass === "building" && c.building?.energyInjectPerTurn > 0 ? ` · 건물 주입: <strong>+${c.building.energyInjectPerTurn}/턴 (반경 ${c.building.energyInjectRadius === 0 ? "전체" : `${c.building.energyInjectRadius}칸`})</strong>` : ""}</div>
          <div style="grid-column:1/-1;">기본공격: <strong>${esc(deliveryLabel)}</strong> (${esc(judgeLabel)}, 사거리 ${c.basicAttack.range}, ${c.basicAttack.hits}타, ATK ${c.basicAttack.damageScalePct}%${c.basicAttack.damage > 0 ? ` + 추가 ${c.basicAttack.damage}` : ""})</div>
          <div style="grid-column:1/-1;">등록 스킬: <strong>${(c.skills || []).length}개</strong></div>
        </div>
        ${
          c.immunities.length
            ? `<div style="margin-top:6px;display:flex;flex-wrap:wrap;gap:4px;">${c.immunities
                .map((im) => `<span class="ds-tag">면역:${esc(im)}</span>`)
                .join("")}</div>`
            : ""
        }
        ${
          skillChips
            ? `<div style="margin-top:6px;display:flex;flex-wrap:wrap;gap:4px;">${skillChips}${
                c.skills.length > 6 ? `<span class="ds-muted">+${c.skills.length - 6}</span>` : ""
              }</div>`
            : ""
        }
        ${c.description ? `<p class="ds-muted" style="margin:8px 0 0 0;">${esc(c.description)}</p>` : ""}
      </div>
    </div>
  `;
}

function updateCardPreviewOnly() {
  if (!uiState.container) return;
  const host = uiState.container.querySelector("#ds-card-preview-host");
  if (!host) return;
  host.innerHTML = renderCardPreviewInner(ensureDraftCard());
}

function renderConditionBlock(cond, skillIdx, condIdx) {
  const path = `${skillIdx}.${condIdx}`;
  let extraHtml = "";

  if (cond.type === "alone") {
    extraHtml = `
      <div class="ds-field"><label>고립 반경 (칸)</label>
        <input type="number" min="1" data-cond-field="radius" data-path="${path}" value="${cond.radius}" />
      </div>`;
  } else if (cond.type === "nearbyCount") {
    extraHtml = `
      <div class="ds-field"><label>반경 (칸)</label>
        <input type="number" min="1" data-cond-field="radius" data-path="${path}" value="${cond.radius}" />
      </div>
      <div class="ds-field"><label>진영</label>
        <select data-cond-field="side" data-path="${path}">
          <option value="ally" ${cond.side === "ally" ? "selected" : ""}>아군</option>
          <option value="enemy" ${cond.side === "enemy" ? "selected" : ""}>적군</option>
          <option value="any" ${cond.side === "any" ? "selected" : ""}>모두</option>
        </select>
      </div>
      <div class="ds-field"><label>유닛 분류 필터</label>
        <select data-cond-field="unitClass" data-path="${path}">
          <option value="any" ${cond.unitClass === "any" ? "selected" : ""}>전체 분류</option>
          ${renderSelectOptions("UNIT_CLASSES", cond.unitClass)}
        </select>
      </div>
      <div class="ds-field"><label>비교</label>
        <select data-cond-field="operator" data-path="${path}">
          <option value=">=" ${cond.operator === ">=" ? "selected" : ""}>이상 (&gt;=)</option>
          <option value="<=" ${cond.operator === "<=" ? "selected" : ""}>이하 (&lt;=)</option>
          <option value="==" ${cond.operator === "==" ? "selected" : ""}>일치 (==)</option>
        </select>
      </div>
      <div class="ds-field"><label>인원 수 (M명)</label>
        <input type="number" min="0" data-cond-field="count" data-path="${path}" value="${cond.count}" />
      </div>`;
  } else if (cond.type === "hpBelowPct" || cond.type === "hpAbovePct" || cond.type === "winRateAbove") {
    extraHtml = `
      <div class="ds-field"><label>기준 비율 (%)</label>
        <input type="number" min="0" max="100" data-cond-field="pct" data-path="${path}" value="${cond.pct}" />
      </div>`;
  } else if (cond.type === "onTerrain") {
    extraHtml = `
      <div class="ds-field"><label>지형 고도</label>
        <select data-cond-field="terrain" data-path="${path}">
          ${renderSelectOptions("TERRAIN_HEIGHT", cond.terrain)}
        </select>
      </div>`;
  } else if (cond.type === "stateActive") {
    extraHtml = `
      <div class="ds-field"><label>활성 상태 키</label>
        <input type="text" data-cond-field="stateKey" data-path="${path}" value="${esc(cond.stateKey)}" placeholder="예: charging, stealthed" />
      </div>`;
  } else if (cond.type === "ammoZero") {
    extraHtml = `<div class="ds-muted" style="align-self:end;padding-bottom:6px;">탄창이 0일 때 발동</div>`;
  }

  return `
    <div class="rule-block rule-condition" style="margin-bottom:6px;padding:8px;border:1px solid #2b3a4f;border-radius:4px;background:#101722;">
      <div class="ds-subblock-head">
        <span>조건 #${condIdx + 1}</span>
        <button type="button" class="ds-btn ds-btn-danger ds-btn-sm" data-action="remove-condition" data-path="${path}">삭제</button>
      </div>
      <div class="ds-form-grid-sm">
        <div class="ds-field"><label>조건 종류</label>
          <select data-cond-field="type" data-rerender="1" data-path="${path}">
            ${renderSelectOptions("CONDITION_TYPES", cond.type)}
          </select>
        </div>
        ${extraHtml}
      </div>
    </div>
  `;
}

function getAllLinkableCardTemplates() {
  const map = new Map();
  const presets = getCardSchema()?.getPresetCards?.() || [];
  for (const p of presets) {
    const id = String(p?.templateId || p?.id || "").trim();
    if (id) map.set(id, { ...p, templateId: id, _src: "프리셋" });
  }
  for (const [k, v] of Object.entries(catalogState.cards || {})) {
    const id = String(v?.templateId || v?.id || k).trim();
    if (id) map.set(id, { ...v, templateId: id, _src: "제작소" });
  }
  return Array.from(map.values());
}

function renderSummonSkillCardEditor(skillCard, listScope, path, effObj = null) {
  const sc = normalizeSkillCardSafe(skillCard);
  const linkedId = String(effObj?.skillCardTemplateId || "").trim();
  const allTemplates = getAllLinkableCardTemplates();
  const linkedTpl = linkedId ? allTemplates.find((t) => t.templateId === linkedId) || null : null;
  const optionHtml = allTemplates
    .map((t) => {
      const tag = t.isSubCard || t.noRecruit ? "[종속·고용불가] " : "";
      return `<option value="${esc(t.templateId)}" ${t.templateId === linkedId ? "selected" : ""}>${tag}${esc(t.name)} (${esc(t._src)} · ${esc(t.unitClass || "fighter")} · 스킬 ${(t.skills || []).length}개)</option>`;
    })
    .join("");
  const linkedPreviewHtml = linkedTpl
    ? `
      <div style="margin-top:8px;padding:10px;border:1px solid #0ea5e9;border-radius:6px;background:#082032;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <div>
            <strong style="color:#e0f2fe;">${esc(linkedTpl.name)}</strong>
            <span class="ds-muted" style="margin-left:6px;">${esc(linkedTpl.templateId)} · ${esc(linkedTpl.unitClass || "fighter")} · HP ${linkedTpl.stats?.hp ?? 100} / ATK ${linkedTpl.stats?.atk ?? 20} / 실드 ${linkedTpl.armor ?? 0}</span>
            ${linkedTpl.isSubCard || linkedTpl.noRecruit ? `<span style="margin-left:6px;padding:1px 6px;border-radius:99px;font-size:11px;background:#7c2d12;color:#fed7aa;">고용 불가(주인카드 동봉)</span>` : ""}
          </div>
          <div style="display:flex;gap:6px;">
            <button type="button" class="ds-btn ds-btn-sm" data-action="open-linked-subcard" data-tpl-id="${esc(linkedTpl.templateId)}">카드 제작소에서 풀 편집</button>
          </div>
        </div>
        <div style="margin-top:6px;font-size:12px;color:#cbd5e1;">
          연결된 실제 스킬: ${(linkedTpl.skills || []).length > 0
            ? (linkedTpl.skills || []).map((sk) => `<span style="display:inline-block;margin:2px 4px 0 0;padding:2px 6px;border-radius:4px;background:#0f172a;border:1px solid #334155;">${esc(sk.name || "스킬")} (${esc(sk.delivery || "melee")})</span>`).join("")
            : `<span class="ds-muted">기본 공격만 사용</span>`}
        </div>
      </div>`
    : `<div class="ds-muted" style="margin-top:6px;">카드 제작소에서 <strong>종속 카드 전용(고용 불가)</strong> 체크 후 풀 카드로 만든 뒤 위에서 선택하면, 스킬·차징·포탈·스킨·스탯이 그대로 소환됩니다.</div>`;

  const subSkillsHtml = (sc.skills || [])
    .map(
      (ss, idx) => `
      <div class="ds-row-inline" style="margin-top:4px;padding:5px;border:1px solid #243043;border-radius:4px;">
        <input type="text" style="width:120px;background:#0d1118;color:#f1f5f9;border:1px solid #2d384c;padding:3px 6px;border-radius:3px;"
          data-sc-skill-field="name" data-scope="${listScope}" data-path="${path}" data-sidx="${idx}" value="${esc(ss.name)}" placeholder="스킬명" />
        <select style="width:130px;background:#0d1118;color:#f1f5f9;border:1px solid #2d384c;padding:3px 6px;border-radius:3px;"
          data-sc-skill-field="delivery" data-scope="${listScope}" data-path="${path}" data-sidx="${idx}">
          ${renderSelectOptions("DELIVERY_TYPES", ss.delivery)}
        </select>
        <input type="number" style="width:72px;background:#0d1118;color:#f1f5f9;border:1px solid #2d384c;padding:3px 6px;border-radius:3px;"
          data-sc-skill-field="damage" data-scope="${listScope}" data-path="${path}" data-sidx="${idx}" value="${ss.damage}" placeholder="고정 피해" />
        <input type="text" style="flex:1;min-width:100px;background:#0d1118;color:#f1f5f9;border:1px solid #2d384c;padding:3px 6px;border-radius:3px;"
          data-sc-skill-field="note" data-scope="${listScope}" data-path="${path}" data-sidx="${idx}" value="${esc(ss.note)}" placeholder="설명 메모" />
        <button type="button" class="ds-btn ds-btn-danger ds-btn-sm" data-action="remove-sc-skill" data-scope="${listScope}" data-path="${path}" data-sidx="${idx}">×</button>
      </div>`
    )
    .join("");

  return `
    <div class="ds-subblock" style="border-color:#3a4b66;background:#0c121b;">
      <div class="ds-subblock-head">
        <span>🔗 종속 카드 연결 (제작소 풀 카드 / 프리셋 불러오기)</span>
        <button type="button" class="ds-btn ds-btn-sm" data-action="create-subcard-template">+ 새 종속 카드 만들기</button>
      </div>
      <div class="ds-field">
        <label>소환할 카드 템플릿 선택 (선택 시 주인 카드 고용 시 자동 동봉 · 모든 스킬/이펙트 그대로 작동)</label>
        <select data-ef-field="skillCardTemplateId" data-rerender="1" data-scope="${listScope}" data-path="${path}">
          <option value="">-- 직접 입력 / 구버전 간이 설정 사용 --</option>
          ${optionHtml}
        </select>
      </div>
      ${linkedPreviewHtml}
      <details style="margin-top:8px;" ${linkedId ? "" : "open"}>
        <summary style="cursor:pointer;font-size:12px;color:#94a3b8;user-select:none;">구버전 간이 직접 설정 (${linkedId ? "템플릿 연결 시 무시됨" : "펼쳐서 편집"})</summary>
        <div style="margin-top:8px;">
          <div style="display:flex;justify-content:flex-end;margin-bottom:6px;">
            <button type="button" class="ds-btn ds-btn-sm" data-action="add-sc-skill" data-scope="${listScope}" data-path="${path}">+ 간이 스킬 추가</button>
          </div>
      <div class="ds-checks" style="margin-bottom:8px;">
        <label class="ds-check">
          <input type="checkbox" data-sc-check="hasStats" data-rerender="1" data-scope="${listScope}" data-path="${path}" ${sc.hasStats !== false ? "checked" : ""} />
          <strong>HP·실드·저항 스탯 부여 (끄면 무적/비피격 스킬카드)</strong>
        </label>
      </div>
      ${
        sc.hasStats === false
          ? `<div class="ds-muted" style="margin-bottom:8px;padding:8px;border:1px solid #0e7490;border-radius:6px;background:#082028;color:#cffafe;">HP·방어막·저항 스탯이 없는 <strong>비피격/무적 스킬카드</strong>로 소환됩니다. 이동·스킬 작동 전용으로 사용할 수 있습니다.</div>`
          : ""
      }
      <div class="ds-form-grid-sm">
        <div class="ds-field"><label>종속 카드명</label>
          <input type="text" data-sc-field="name" data-scope="${listScope}" data-path="${path}" value="${esc(sc.name)}" />
        </div>
        ${
          sc.hasStats !== false
            ? `
        <div class="ds-field"><label>HP</label>
          <input type="number" min="1" data-sc-field="hp" data-scope="${listScope}" data-path="${path}" value="${sc.hp}" />
        </div>
        <div class="ds-field"><label>ATK</label>
          <input type="number" min="0" data-sc-field="atk" data-scope="${listScope}" data-path="${path}" value="${sc.atk}" />
        </div>
        <div class="ds-field"><label>방어력(실드)</label>
          <input type="number" min="0" data-sc-field="armor" data-scope="${listScope}" data-path="${path}" value="${sc.armor}" />
        </div>
        <div class="ds-field"><label>저항(%)</label>
          <input type="number" min="0" max="95" data-sc-field="resistPct" data-scope="${listScope}" data-path="${path}" value="${sc.resistPct}" />
        </div>`
            : `
        <div class="ds-field"><label>ATK (선택 · 기본 0)</label>
          <input type="number" min="0" data-sc-field="atk" data-scope="${listScope}" data-path="${path}" value="${sc.atk}" />
        </div>`
        }
        <div class="ds-field"><label>자체 이동력</label>
          <input type="number" min="0" data-sc-field="moveRange" data-scope="${listScope}" data-path="${path}" value="${sc.moveRange}" />
        </div>
        <div class="ds-field"><label>이동 특성</label>
          <select data-sc-field="moveTrait" data-scope="${listScope}" data-path="${path}">
            ${renderSelectOptions("MOVE_TRAITS", sc.moveTrait)}
          </select>
        </div>
        <div class="ds-field"><label>코스트 방식</label>
          <select data-sc-field="costMode" data-scope="${listScope}" data-path="${path}">
            <option value="share_owner_ap" ${sc.costMode === "share_owner_ap" ? "selected" : ""}>독립 작동 (기본)</option>
            <option value="one_time_free" ${sc.costMode === "one_time_free" ? "selected" : ""}>1회 작동 한정 (one_time_free)</option>
          </select>
        </div>
        ${
          sc.hasStats !== false
            ? `
        <div class="ds-field"><label>피격 조건</label>
          <select data-sc-field="damageCondition" data-scope="${listScope}" data-path="${path}">
            <option value="always" ${sc.damageCondition === "always" ? "selected" : ""}>항상 피격 가능 (always)</option>
            <option value="only_while_charging" ${sc.damageCondition === "only_while_charging" ? "selected" : ""}>충전/차징 중만 피격 (only_while_charging)</option>
            <option value="only_when_stunned" ${sc.damageCondition === "only_when_stunned" ? "selected" : ""}>기절 중만 피격 (only_when_stunned)</option>
            <option value="invulnerable" ${sc.damageCondition === "invulnerable" ? "selected" : ""}>무적 (invulnerable)</option>
          </select>
        </div>`
            : ""
        }
      </div>
      <div class="ds-checks" style="margin-top:6px;">
        ${
          sc.hasStats !== false
            ? `
        <label class="ds-check">
          <input type="checkbox" data-sc-check="canBeStunned" data-scope="${listScope}" data-path="${path}" ${sc.canBeStunned ? "checked" : ""} />
          <span>스턴 피격 가능 (canBeStunned)</span>
        </label>`
            : ""
        }
        <label class="ds-check">
          <input type="checkbox" data-sc-check="inflictsStun" data-scope="${listScope}" data-path="${path}" ${sc.inflictsStun ? "checked" : ""} />
          <span>스턴 부여 가능 (inflictsStun)</span>
        </label>
      </div>
      ${subSkillsHtml || `<div class="ds-muted" style="margin-top:4px;">등록된 간이 스킬이 없습니다. (위에서 풀 카드 템플릿 연결을 권장합니다)</div>`}
        </div>
      </details>
    </div>
  `;
}

function renderEffectBlock(ef, listScope, path, indexLabel) {
  const e = normalizeEffectSafe(ef);
  const unitClasses = getConstOptions("UNIT_CLASSES");
  let detailHtml = "";

  switch (e.effectType) {
    case "damage":
      detailHtml = `
        <div class="ds-form-grid-sm">
          <div class="ds-field"><label>피해</label><input type="number" data-ef-field="amount" data-scope="${listScope}" data-path="${path}" value="${e.amount}" /></div>
          <div class="ds-field"><label>ATK 계수(%)</label><input type="number" data-ef-field="scalePct" data-scope="${listScope}" data-path="${path}" value="${e.scalePct}" /></div>
          <div class="ds-field"><label>타수</label><input type="number" min="1" data-ef-field="hits" data-scope="${listScope}" data-path="${path}" value="${e.hits}" /></div>
        </div>
        <div class="ds-muted" style="margin-top:4px;">방어력 파괴/저항 파괴/관통은 <strong>+ 효과 추가</strong>에서 <code>armor_break</code>(타수당 N 파괴), <code>resist_break</code>, <code>pierce_rule</code> 효과로 별도 추가하세요.</div>`;
      break;

    case "heal":
      detailHtml = `
        <div class="ds-form-grid-sm">
          <div class="ds-field"><label>기본 치유량</label><input type="number" data-ef-field="amount" data-scope="${listScope}" data-path="${path}" value="${e.amount}" /></div>
          <div class="ds-field"><label>계수(%)</label><input type="number" data-ef-field="scalePct" data-scope="${listScope}" data-path="${path}" value="${e.scalePct}" /></div>
          <div class="ds-field"><label>방사능 무시</label>
            <label class="ds-check" style="margin-top:5px;">
              <input type="checkbox" data-ef-check="ignoreRadiation" data-scope="${listScope}" data-path="${path}" ${e.ignoreRadiation ? "checked" : ""} />
              <span>ignoreRadiation</span>
            </label>
          </div>
        </div>`;
      break;

    case "dot":
      detailHtml = `
        <div class="ds-form-grid-sm">
          <div class="ds-field"><label>방식</label>
            <select data-ef-field="dotMode" data-scope="${listScope}" data-path="${path}">
              <option value="pct" ${e.dotMode === "pct" ? "selected" : ""}>최대HP 비율 (pct)</option>
              <option value="flat" ${e.dotMode === "flat" ? "selected" : ""}>피해 (수치, flat)</option>
            </select>
          </div>
          <div class="ds-field"><label>수치 (예: 1%)</label><input type="number" step="0.1" data-ef-field="dotValue" data-scope="${listScope}" data-path="${path}" value="${e.dotValue}" /></div>
          <div class="ds-field"><label>총 타수 (예: 10)</label><input type="number" min="1" data-ef-field="totalTicks" data-scope="${listScope}" data-path="${path}" value="${e.totalTicks}" /></div>
          <div class="ds-field"><label>턴당 타수</label><input type="number" min="1" data-ef-field="ticksPerTurn" data-scope="${listScope}" data-path="${path}" value="${e.ticksPerTurn}" /></div>
          <div class="ds-field"><label>중첩 규칙</label>
            <select data-ef-field="stackRule" data-scope="${listScope}" data-path="${path}">
              <option value="stack" ${e.stackRule === "stack" ? "selected" : ""}>중첩 (stack)</option>
              <option value="extend" ${e.stackRule === "extend" ? "selected" : ""}>지속 연장 (extend)</option>
              <option value="refresh" ${e.stackRule === "refresh" ? "selected" : ""}>갱신 (refresh)</option>
            </select>
          </div>
        </div>`;
      break;

    case "radiation":
      detailHtml = `
        <div class="ds-form-grid-sm">
          <div class="ds-field"><label>방사능 증감 (-100~100)</label><input type="number" min="-100" max="100" data-ef-field="radiationDelta" data-scope="${listScope}" data-path="${path}" value="${e.radiationDelta}" /></div>
          <div class="ds-field"><label>부활불가 임계치</label><input type="number" min="1" max="100" data-ef-field="noReviveThreshold" data-scope="${listScope}" data-path="${path}" value="${e.noReviveThreshold}" /></div>
        </div>`;
      break;

    case "cc":
      detailHtml = `
        <div class="ds-form-grid-sm">
          <div class="ds-field"><label>CC 종류</label>
            <select data-ef-field="ccType" data-scope="${listScope}" data-path="${path}">
              ${renderSelectOptions("CC_TYPES", e.ccType)}
            </select>
          </div>
          <div class="ds-field"><label>지속 턴</label><input type="number" min="1" data-ef-field="duration" data-scope="${listScope}" data-path="${path}" value="${e.duration}" /></div>
          <div class="ds-field"><label>중첩 규칙</label>
            <select data-ef-field="stackRule" data-scope="${listScope}" data-path="${path}">
              <option value="stack" ${e.stackRule === "stack" ? "selected" : ""}>중첩 (stack)</option>
              <option value="extend" ${e.stackRule === "extend" ? "selected" : ""}>연장 (extend)</option>
              <option value="refresh" ${e.stackRule === "refresh" ? "selected" : ""}>갱신 (refresh)</option>
            </select>
          </div>
        </div>`;
      break;

    case "cleanse":
      detailHtml = `
        <div class="ds-form-grid-sm">
          <div class="ds-field"><label>정화 대상</label>
            <select data-ef-field="cleanseScope" data-scope="${listScope}" data-path="${path}">
              <option value="all" ${e.cleanseScope === "all" ? "selected" : ""}>전체 정화 (all)</option>
              <option value="cc" ${e.cleanseScope === "cc" ? "selected" : ""}>CC 전용 (cc)</option>
              <option value="dot" ${e.cleanseScope === "dot" ? "selected" : ""}>도트 전용 (dot)</option>
              <option value="radiation" ${e.cleanseScope === "radiation" ? "selected" : ""}>방사능 제거 (radiation)</option>
              <option value="infection" ${e.cleanseScope === "infection" ? "selected" : ""}>감염 정화 (infection)</option>
            </select>
          </div>
        </div>`;
      break;

    case "revive":
      detailHtml = `
        <div class="ds-form-grid-sm">
          <div class="ds-field"><label>부활 HP (%)</label><input type="number" min="1" max="100" data-ef-field="reviveHpPct" data-scope="${listScope}" data-path="${path}" value="${e.reviveHpPct}" /></div>
          <div class="ds-field"><label>옵션</label>
            <div class="ds-checks">
              <label class="ds-check"><input type="checkbox" data-ef-check="keepPassives" data-scope="${listScope}" data-path="${path}" ${e.keepPassives ? "checked" : ""} /><span>패시브 유지</span></label>
              <label class="ds-check"><input type="checkbox" data-ef-check="ignoreRadiation" data-scope="${listScope}" data-path="${path}" ${e.ignoreRadiation ? "checked" : ""} /><span>방사능 무시</span></label>
              <label class="ds-check"><input type="checkbox" data-ef-check="useReviveLimit" data-rerender="1" data-scope="${listScope}" data-path="${path}" ${e.useReviveLimit ? "checked" : ""} /><span>부활 제한/약화 ON</span></label>
            </div>
          </div>
          ${
            e.useReviveLimit
              ? `
          <div class="ds-field"><label>최대 부활 횟수 (0=무제한)</label><input type="number" min="0" data-ef-field="maxRevives" data-scope="${listScope}" data-path="${path}" value="${e.maxRevives}" /></div>
          <div class="ds-field"><label>부활당 최대HP 약화(%)</label><input type="number" min="0" max="90" data-ef-field="hpDecayPctPerRevive" data-scope="${listScope}" data-path="${path}" value="${e.hpDecayPctPerRevive}" /></div>
          <div class="ds-field"><label>부활당 ATK 약화(%)</label><input type="number" min="0" max="90" data-ef-field="atkDecayPctPerRevive" data-scope="${listScope}" data-path="${path}" value="${e.atkDecayPctPerRevive}" /></div>`
              : `<div class="ds-muted" style="grid-column:1/-1;">부활 횟수·약화 제한 OFF (원하는 경우 위 체크박스로 언제든 켜고 끌 수 있습니다)</div>`
          }
        </div>`;
      break;

    case "mobility":
      detailHtml = `
        <div class="ds-form-grid-sm">
          <div class="ds-field"><label>기동 유형</label>
            <select data-ef-field="mobilityType" data-scope="${listScope}" data-path="${path}">
              ${renderSelectOptions("MOBILITY_TYPES", e.mobilityType)}
            </select>
          </div>
          <div class="ds-field"><label>사거리</label><input type="number" min="1" data-ef-field="range" data-scope="${listScope}" data-path="${path}" value="${e.range}" /></div>
          <div class="ds-field"><label>이동/밀치기/당김 칸수</label><input type="number" min="1" data-ef-field="distance" data-scope="${listScope}" data-path="${path}" value="${e.distance}" /></div>
          <div class="ds-field"><label>자가 HP% 피해 (돌격)</label><input type="number" min="0" max="100" data-ef-field="selfHpPctDamage" data-scope="${listScope}" data-path="${path}" value="${e.selfHpPctDamage}" /></div>
          <div class="ds-field"><label>벽꿍 충돌 피해</label><input type="number" min="0" data-ef-field="wallSlamDamage" data-scope="${listScope}" data-path="${path}" value="${e.wallSlamDamage}" /></div>
          <div class="ds-field"><label>순간이동 최대 범위</label><input type="number" min="1" data-ef-field="teleportRange" data-scope="${listScope}" data-path="${path}" value="${e.teleportRange ?? e.distance ?? 6}" /></div>
          <div class="ds-field"><label>착지 지정 반경 (0=정확한 칸)</label><input type="number" min="0" max="5" data-ef-field="areaRadius" data-scope="${listScope}" data-path="${path}" value="${e.areaRadius ?? 0}" /></div>
          <div class="ds-field"><label>임시 이동기 부여 턴 (0=즉시 발동 · N턴 후 삭제)</label><input type="number" min="0" data-ef-field="grantDuration" data-scope="${listScope}" data-path="${path}" value="${e.grantDuration ?? 0}" /></div>
        </div>
        <div class="ds-muted" style="margin-top:4px;">임시 이동기 부여 턴을 1 이상으로 설정하고 <code>teleport</code>/<code>dash</code>/<code>charge</code>를 선택하면, 대상에게 해당 이동 스킬 버튼이 N턴간 임시 부여되고 만료 시 자동 삭제됩니다.</div>`;
      break;

    case "hook":
      detailHtml = `
        <div class="ds-form-grid-sm">
          <div class="ds-field"><label>후킹 사거리</label><input type="number" min="1" data-ef-field="range" data-scope="${listScope}" data-path="${path}" value="${e.range}" /></div>
          <div class="ds-field"><label>후킹 추적 지속 턴</label><input type="number" min="1" data-ef-field="duration" data-scope="${listScope}" data-path="${path}" value="${e.duration}" /></div>
          <div class="ds-field"><label>충돌 피해 (기본 0 · 미사용)</label><input type="number" min="0" data-ef-field="wallSlamDamage" data-scope="${listScope}" data-path="${path}" value="${e.wallSlamDamage ?? 0}" /></div>
        </div>
        <div class="ds-checks" style="margin-top:6px;">
          <label class="ds-check"><input type="checkbox" data-ef-check="persistOnOtherSkill" data-scope="${listScope}" data-path="${path}" ${e.persistOnOtherSkill !== false ? "checked" : ""} /><span>다른 스킬·차징 사용 시에도 후킹 유지 (해제 안 됨)</span></label>
        </div>
        <div class="ds-muted" style="margin-top:4px;">시전자가 대상(적)을 추적합니다. 체크 시 다른 스킬을 쓰거나 차징(자가 스턴 포함) 중에도 후킹이 풀리지 않고 계속 따라갑니다. 해제하면 다른 스킬/차징 시 후킹이 끊어집니다.</div>`;
      break;

    case "infection":
      detailHtml = `
        <div class="ds-form-grid-sm">
          <div class="ds-field"><label>1단계 발현 조건</label>
            <select data-ef-field="triggerMode" data-scope="${listScope}" data-path="${path}">
              <option value="immediate" ${e.triggerMode === "immediate" ? "selected" : ""}>즉시 발현 (immediate)</option>
              <option value="latent_unslain" ${e.triggerMode === "latent_unslain" ? "selected" : ""}>잠복 N턴 미처치 시 (latent_unslain)</option>
            </select>
          </div>
          <div class="ds-field"><label>잠복 턴 수</label><input type="number" min="1" data-ef-field="latentTurns" data-scope="${listScope}" data-path="${path}" value="${e.latentTurns}" /></div>
          <div class="ds-field"><label>2단계 변이 효과</label>
            <select data-ef-field="effectMode" data-scope="${listScope}" data-path="${path}">
              <option value="steal_ownership" ${e.effectMode === "steal_ownership" ? "selected" : ""}>소유권 강탈 (steal_ownership)</option>
              <option value="friendly_fire" ${e.effectMode === "friendly_fire" ? "selected" : ""}>아군 오사 (friendly_fire)</option>
              <option value="stat_mutate" ${e.effectMode === "stat_mutate" ? "selected" : ""}>스탯 변형 (stat_mutate)</option>
            </select>
          </div>
          <div class="ds-field"><label>3단계 해제 방식</label>
            <select data-ef-field="cureMode" data-scope="${listScope}" data-path="${path}">
              <option value="turns" ${e.cureMode === "turns" ? "selected" : ""}>N턴 경과 (turns)</option>
              <option value="caster_death" ${e.cureMode === "caster_death" ? "selected" : ""}>시전자 사망 시 (caster_death)</option>
              <option value="cleanse_only" ${e.cureMode === "cleanse_only" ? "selected" : ""}>정화 전용 (cleanse_only)</option>
            </select>
          </div>
          <div class="ds-field"><label>지속 턴</label><input type="number" min="1" data-ef-field="duration" data-scope="${listScope}" data-path="${path}" value="${e.duration}" /></div>
          <div class="ds-field"><label>스탯 변형(%)</label><input type="number" data-ef-field="statMutatePct" data-scope="${listScope}" data-path="${path}" value="${e.statMutatePct}" /></div>
        </div>`;
      break;

    case "resource_ops":
      detailHtml = `
        <div class="ds-form-grid-sm">
          <div class="ds-field"><label>탄창 증감</label><input type="number" data-ef-field="ammoDelta" data-scope="${listScope}" data-path="${path}" value="${e.ammoDelta}" /></div>
          <div class="ds-field"><label>내구도 증감</label><input type="number" data-ef-field="durabilityDelta" data-scope="${listScope}" data-path="${path}" value="${e.durabilityDelta}" /></div>
          <div class="ds-field"><label>에너지 증감</label><input type="number" data-ef-field="energyDelta" data-scope="${listScope}" data-path="${path}" value="${e.energyDelta}" /></div>
          <div class="ds-field"><label>공용 AP 증감</label><input type="number" data-ef-field="apDelta" data-scope="${listScope}" data-path="${path}" value="${e.apDelta}" /></div>
          <div class="ds-field"><label>대상 스탯</label>
            <select data-ef-field="statKey" data-scope="${listScope}" data-path="${path}">
              <option value="atk" ${e.statKey === "atk" ? "selected" : ""}>ATK</option>
              <option value="def" ${e.statKey === "def" ? "selected" : ""}>DEF</option>
              <option value="speed" ${e.statKey === "speed" ? "selected" : ""}>SPEED</option>
              <option value="armor" ${e.statKey === "armor" ? "selected" : ""}>방어력(실드)</option>
              <option value="resistPct" ${e.statKey === "resistPct" ? "selected" : ""}>저항(%)</option>
              <option value="moveRange" ${e.statKey === "moveRange" ? "selected" : ""}>이동력</option>
            </select>
          </div>
          <div class="ds-field"><label>스탯 증감량</label><input type="number" data-ef-field="statDelta" data-scope="${listScope}" data-path="${path}" value="${e.statDelta}" /></div>
          <div class="ds-field"><label>지속 턴</label><input type="number" min="0" data-ef-field="duration" data-scope="${listScope}" data-path="${path}" value="${e.duration}" /></div>
        </div>`;
      break;

    case "energy_inject":
      detailHtml = `
        <div class="ds-form-grid-sm">
          <div class="ds-field"><label>에너지 주입량</label><input type="number" min="1" data-ef-field="amount" data-scope="${listScope}" data-path="${path}" value="${e.amount}" /></div>
          <div class="ds-field"><label>최대치 초과 허용</label>
            <label class="ds-check" style="margin-top:6px;">
              <input type="checkbox" data-ef-check="allowOverflow" data-scope="${listScope}" data-path="${path}" ${e.allowOverflow ? "checked" : ""} />
              <span>allowOverflow</span>
            </label>
          </div>
        </div>`;
      break;

    case "lifesteal":
      detailHtml = `
        <div class="ds-form-grid-sm">
          <div class="ds-field"><label>흡혈 비율 (입힌 HP 피해의 %)</label><input type="number" min="1" max="200" data-ef-field="lifestealPct" data-scope="${listScope}" data-path="${path}" value="${e.lifestealPct}" /></div>
          <div class="ds-field"><label>방사능 치유감소 무시</label>
            <label class="ds-check" style="margin-top:6px;">
              <input type="checkbox" data-ef-check="ignoreRadiation" data-scope="${listScope}" data-path="${path}" ${e.ignoreRadiation ? "checked" : ""} />
              <span>ignoreRadiation</span>
            </label>
          </div>
        </div>`;
      break;

    case "armor_steal":
      detailHtml = `
        <div class="ds-form-grid-sm">
          <div class="ds-field"><label>대상 실드 흡수 비율 (%)</label><input type="number" min="0" max="100" data-ef-field="stealPct" data-scope="${listScope}" data-path="${path}" value="${e.stealPct}" /></div>
          <div class="ds-field"><label>추가 흡수량 (수치)</label><input type="number" min="0" data-ef-field="stealFlat" data-scope="${listScope}" data-path="${path}" value="${e.stealFlat}" /></div>
        </div>`;
      break;

    case "resist_steal":
      detailHtml = `
        <div class="ds-form-grid-sm">
          <div class="ds-field"><label>흡수할 저항 수치 (%p)</label><input type="number" min="1" max="95" data-ef-field="stealAmount" data-scope="${listScope}" data-path="${path}" value="${e.stealAmount}" /></div>
        </div>`;
      break;

    case "bleed":
      detailHtml = `
        <div class="ds-form-grid-sm">
          <div class="ds-field"><label>출혈 비율 (적 HP %)</label><input type="number" min="0.5" max="100" step="0.5" data-ef-field="bleedPct" data-scope="${listScope}" data-path="${path}" value="${e.bleedPct}" /></div>
          <div class="ds-field"><label>기준 HP</label>
            <select data-ef-field="bleedBase" data-scope="${listScope}" data-path="${path}">
              <option value="maxHp" ${e.bleedBase !== "currentHp" ? "selected" : ""}>최대 HP 기준 (maxHp)</option>
              <option value="currentHp" ${e.bleedBase === "currentHp" ? "selected" : ""}>현재 HP 기준 (currentHp)</option>
            </select>
          </div>
          <div class="ds-field"><label>지속 턴</label><input type="number" min="1" data-ef-field="duration" data-scope="${listScope}" data-path="${path}" value="${e.duration}" /></div>
          <div class="ds-field"><label>실드 무시</label>
            <label class="ds-check" style="margin-top:6px;">
              <input type="checkbox" data-ef-check="ignoreArmor" data-scope="${listScope}" data-path="${path}" ${e.ignoreArmor !== false ? "checked" : ""} />
              <span>HP 직접 출혈</span>
            </label>
          </div>
        </div>`;
      break;

    case "armor_break":
      detailHtml = `
        <div class="ds-form-grid-sm">
          <div class="ds-field"><label>파괴 방식</label>
            <select data-ef-field="mode" data-scope="${listScope}" data-path="${path}" data-rerender="1">
              <option value="flat" ${e.mode !== "pct" ? "selected" : ""}>타수당 고정 수치 파괴 (예: 1, 2)</option>
              <option value="pct" ${e.mode === "pct" ? "selected" : ""}>타수당 비율(%) 파괴</option>
            </select>
          </div>
          ${
            e.mode === "pct"
              ? `<div class="ds-field"><label>타수당 파괴 (%)</label><input type="number" min="0" max="100" data-ef-field="pctPerHit" data-scope="${listScope}" data-path="${path}" value="${e.pctPerHit}" /></div>`
              : `<div class="ds-field"><label>타수당 파괴 수치 (예: 1 또는 2)</label><input type="number" min="0" data-ef-field="amountPerHit" data-scope="${listScope}" data-path="${path}" value="${e.amountPerHit}" /></div>`
          }
          <div class="ds-field"><label>적용 시점</label>
            <label class="ds-check" style="margin-top:6px;">
              <input type="checkbox" data-ef-check="applyBeforeDamage" data-scope="${listScope}" data-path="${path}" ${e.applyBeforeDamage !== false ? "checked" : ""} />
              <span>피해 계산 전에 파괴 적용</span>
            </label>
          </div>
        </div>`;
      break;

    case "resist_break":
      detailHtml = `
        <div class="ds-form-grid-sm">
          <div class="ds-field"><label>타수당 저항 파괴 (%p)</label><input type="number" min="0" max="95" data-ef-field="amountPerHit" data-scope="${listScope}" data-path="${path}" value="${e.amountPerHit}" /></div>
          <div class="ds-field"><label>전체 파괴</label>
            <label class="ds-check" style="margin-top:6px;">
              <input type="checkbox" data-ef-check="fullBreak" data-scope="${listScope}" data-path="${path}" ${e.fullBreak ? "checked" : ""} />
              <span>대상 저항 100% 제거</span>
            </label>
          </div>
          <div class="ds-field"><label>적용 시점</label>
            <label class="ds-check" style="margin-top:6px;">
              <input type="checkbox" data-ef-check="applyBeforeDamage" data-scope="${listScope}" data-path="${path}" ${e.applyBeforeDamage !== false ? "checked" : ""} />
              <span>피해 계산 전에 파괴 적용</span>
            </label>
          </div>
        </div>`;
      break;

    case "pierce_rule":
      detailHtml = `
        <div class="ds-checks" style="margin-top:4px;display:flex;flex-wrap:wrap;gap:10px;">
          <label class="ds-check"><input type="checkbox" data-ef-check="terrainPierce" data-scope="${listScope}" data-path="${path}" ${e.terrainPierce ? "checked" : ""} /><span>지형지물 관통</span></label>
          <label class="ds-check"><input type="checkbox" data-ef-check="soulPierce" data-scope="${listScope}" data-path="${path}" ${e.soulPierce ? "checked" : ""} /><span>영혼 관통 (유닛 관통)</span></label>
          <label class="ds-check"><input type="checkbox" data-ef-check="armorPierce" data-scope="${listScope}" data-path="${path}" ${e.armorPierce ? "checked" : ""} /><span>방어력 관통 (HP 직격)</span></label>
          <label class="ds-check"><input type="checkbox" data-ef-check="resistIgnore" data-scope="${listScope}" data-path="${path}" ${e.resistIgnore ? "checked" : ""} /><span>저항 무시</span></label>
          <label class="ds-check"><input type="checkbox" data-ef-check="absolutePierce" data-scope="${listScope}" data-path="${path}" ${e.absolutePierce ? "checked" : ""} /><span>절대 관통 (전부 무시)</span></label>
        </div>`;
      break;

    case "range_mod":
      detailHtml = `
        <div class="ds-form-grid-sm">
          <div class="ds-field"><label>사거리 증감 (+/-칸)</label><input type="number" data-ef-field="rangeBonus" data-scope="${listScope}" data-path="${path}" value="${e.rangeBonus}" /></div>
          <div class="ds-field"><label>최소 사거리 덮어쓰기 (-1=미사용, 2=1×1불가)</label><input type="number" min="-1" data-ef-field="minRangeOverride" data-scope="${listScope}" data-path="${path}" value="${e.minRangeOverride}" /></div>
          <div class="ds-field"><label>범위(AoE) 반경 증감 (+/-칸)</label><input type="number" data-ef-field="aoeRadiusBonus" data-scope="${listScope}" data-path="${path}" value="${e.aoeRadiusBonus}" /></div>
          <div class="ds-field"><label>방향 제한 덮어쓰기</label>
            <select data-ef-field="directionModeOverride" data-scope="${listScope}" data-path="${path}">
              <option value="" ${!e.directionModeOverride ? "selected" : ""}>변경 안 함</option>
              <option value="8dir" ${e.directionModeOverride === "8dir" ? "selected" : ""}>직선4 + 대각선4 (8방향)</option>
              <option value="4dir" ${e.directionModeOverride === "4dir" ? "selected" : ""}>직선만 (4방향)</option>
              <option value="any" ${e.directionModeOverride === "any" ? "selected" : ""}>전방위 자유</option>
            </select>
          </div>
        </div>`;
      break;

    case "self_armor":
      detailHtml = `
        <div class="ds-form-grid-sm">
          <div class="ds-field"><label>추가 방어력/실드 (고정치 · 예: 5000)</label><input type="number" min="0" data-ef-field="amount" data-scope="${listScope}" data-path="${path}" value="${e.amount}" /></div>
          <div class="ds-field"><label>추가 실드 (최대실드·최대HP %)</label><input type="number" min="0" max="1000" data-ef-field="pct" data-scope="${listScope}" data-path="${path}" value="${e.pct ?? 0}" /></div>
          <div class="ds-field"><label>유지 턴 (0=영구 · 만료 시 추가분만 삭제)</label><input type="number" min="0" data-ef-field="duration" data-scope="${listScope}" data-path="${path}" value="${e.duration ?? 0}" /></div>
          <div class="ds-field"><label>상한(최대 실드) 함께 증가</label>
            <label class="ds-check" style="margin-top:6px;">
              <input type="checkbox" data-ef-check="raiseMaxArmor" data-scope="${listScope}" data-path="${path}" ${e.raiseMaxArmor !== false ? "checked" : ""} />
              <span>최대 실드 상한 확장</span>
            </label>
          </div>
        </div>`;
      break;

    case "self_resist":
      detailHtml = `
        <div class="ds-form-grid-sm">
          <div class="ds-field"><label>저항 증가량 (%p · 최대 95%)</label><input type="number" min="1" max="95" data-ef-field="amount" data-scope="${listScope}" data-path="${path}" value="${e.amount}" /></div>
          <div class="ds-field"><label>지속 턴 (0 = 전투 내 영구 유지)</label><input type="number" min="0" data-ef-field="duration" data-scope="${listScope}" data-path="${path}" value="${e.duration ?? 0}" /></div>
        </div>`;
      break;

    case "temp_trait":
      detailHtml = `
        <div class="ds-form-grid-sm">
          <div class="ds-field"><label>임시 부여할 이동 특성</label>
            <select data-ef-field="trait" data-scope="${listScope}" data-path="${path}">
              ${renderSelectOptions("MOVE_TRAITS", e.trait || "fly")}
            </select>
          </div>
          <div class="ds-field"><label>유지 턴 (0=영구 · 만료 시 원래 특성으로 복귀)</label><input type="number" min="0" data-ef-field="duration" data-scope="${listScope}" data-path="${path}" value="${e.duration ?? 2}" /></div>
        </div>
        <div class="ds-muted" style="margin-top:4px;">예: <code>fly</code>(비행) 2턴 부여 시 2턴 동안 물·벽을 통과하며, 만료되면 원래 이동 특성으로 돌아갑니다. (원래 비행 유닛은 유지)</div>`;
      break;

    case "self_debuff":
      detailHtml = `
        <div class="ds-form-grid-sm">
          <div class="ds-field"><label>유지 턴 (1+)</label><input type="number" min="1" data-ef-field="duration" data-scope="${listScope}" data-path="${path}" value="${e.duration ?? 1}" /></div>
          <div class="ds-field"><label>스킬 쿨타임 증가 (+턴)</label><input type="number" min="0" data-ef-field="cooldownIncrease" data-scope="${listScope}" data-path="${path}" value="${e.cooldownIncrease ?? 0}" /></div>
          <div class="ds-field"><label>이동력 감소 (-칸)</label><input type="number" min="0" data-ef-field="movePenalty" data-scope="${listScope}" data-path="${path}" value="${e.movePenalty ?? 0}" /></div>
          <div class="ds-field"><label>자가 HP 감소 (고정 수치)</label><input type="number" min="0" data-ef-field="hpDrainFlat" data-scope="${listScope}" data-path="${path}" value="${e.hpDrainFlat ?? 0}" /></div>
          <div class="ds-field"><label>스턴 중첩 수</label><input type="number" min="1" data-ef-field="selfStunStacks" data-scope="${listScope}" data-path="${path}" value="${e.selfStunStacks ?? 1}" /></div>
          <div class="ds-field" style="grid-column:span 2;"><label>특정 스킬 금지 (쉼표 구분 스킬명/ID · 예: 후킹, 돌진)</label><input type="text" data-ef-field="bannedSkills" data-scope="${listScope}" data-path="${path}" value="${esc(e.bannedSkills || "")}" placeholder="예: 후킹, 대쉬, 화염구" /></div>
        </div>
        <div class="ds-checks" style="margin-top:6px;display:flex;flex-wrap:wrap;gap:10px;">
          <label class="ds-check"><input type="checkbox" data-ef-check="selfStun" data-scope="${listScope}" data-path="${path}" ${e.selfStun ? "checked" : ""} /><span>스턴/둔화 부여</span></label>
          <label class="ds-check"><input type="checkbox" data-ef-check="selfStagger" data-scope="${listScope}" data-path="${path}" ${e.selfStagger ? "checked" : ""} /><span>경직/이동불가 부여</span></label>
          <label class="ds-check"><input type="checkbox" data-ef-check="banDash" data-scope="${listScope}" data-path="${path}" ${e.banDash ? "checked" : ""} /><span>대쉬·돌진·순간이동 불가</span></label>
          <label class="ds-check"><input type="checkbox" data-ef-check="banHook" data-scope="${listScope}" data-path="${path}" ${e.banHook ? "checked" : ""} /><span>후킹 금지</span></label>
          <label class="ds-check"><input type="checkbox" data-ef-check="banAttack" data-scope="${listScope}" data-path="${path}" ${e.banAttack ? "checked" : ""} /><span>기본 공격 금지</span></label>
          <label class="ds-check"><input type="checkbox" data-ef-check="banAllSkills" data-scope="${listScope}" data-path="${path}" ${e.banAllSkills ? "checked" : ""} /><span>전체 스킬 금지</span></label>
        </div>
        <div class="ds-muted" style="margin-top:4px;">선택한 모든 패널티/행동 제한이 동시에 적용되며, 유지 턴이 지나면 자동 해제됩니다.</div>`;
      break;

    case "reflect_prev_turn": {
      const rTypes = Array.isArray(e.reflectTypes) ? e.reflectTypes : [];
      const reflectOpts = [
        { id: "melee", label: "근접 (melee)" },
        { id: "projectile", label: "발사체 (projectile)" },
        { id: "aoe", label: "즉시범위 (aoe)" },
        { id: "aoe_projectile", label: "범위발사체 (aoe_projectile)" },
        { id: "ranged", label: "원거리 판정 (ranged)" },
        { id: "true", label: "고정/직격 (true)" },
        { id: "dot", label: "도트/출혈 (dot/bleed)" },
      ];
      detailHtml = `
        <div class="ds-form-grid-sm">
          <div class="ds-field"><label>유지 턴 (0=즉시 전턴 반사 · N=N턴간 피격 반사 버프 후 삭제)</label><input type="number" min="0" data-ef-field="duration" data-scope="${listScope}" data-path="${path}" value="${e.duration ?? 0}" /></div>
          <div class="ds-field"><label>반사 비율 (%)</label><input type="number" min="1" max="500" data-ef-field="reflectPct" data-scope="${listScope}" data-path="${path}" value="${e.reflectPct ?? 100}" /></div>
          <div class="ds-field"><label>반사 대상 방식 (즉시형 전용)</label>
            <select data-ef-field="reflectTargetMode" data-scope="${listScope}" data-path="${path}">
              <option value="attackers" ${e.reflectTargetMode !== "selected" ? "selected" : ""}>전턴에 날 때린 공격자(들)에게 자동 반사</option>
              <option value="selected" ${e.reflectTargetMode === "selected" ? "selected" : ""}>선택한 대상/범위에 합산 반사</option>
            </select>
          </div>
        </div>
        <div style="margin-top:6px;">
          <span class="ds-muted">반사할 공격 종류 (여러 개 선택 가능 · 미체크 시 전체 피해 반사):</span>
          <div class="ds-checks" style="margin-top:4px;display:flex;flex-wrap:wrap;gap:8px;">
            ${reflectOpts
              .map(
                (o) => `
              <label class="ds-check">
                <input type="checkbox" data-ef-reflect-type="${esc(o.id)}" data-scope="${listScope}" data-path="${path}" ${rTypes.includes(o.id) ? "checked" : ""} />
                <span>${esc(o.label)}</span>
              </label>`
              )
              .join("")}
          </div>
        </div>
        <div class="ds-checks" style="margin-top:6px;display:flex;flex-wrap:wrap;gap:10px;">
          <label class="ds-check"><input type="checkbox" data-ef-check="healFullOnReflect" data-scope="${listScope}" data-path="${path}" ${e.healFullOnReflect !== false ? "checked" : ""} /><span>반사 시 내 체력 100% 전부 회복</span></label>
          <label class="ds-check"><input type="checkbox" data-ef-check="includeArmorDamage" data-scope="${listScope}" data-path="${path}" ${e.includeArmorDamage !== false ? "checked" : ""} /><span>실드 피해도 반사량에 포함</span></label>
          <label class="ds-check"><input type="checkbox" data-ef-check="ignoreArmor" data-scope="${listScope}" data-path="${path}" ${e.ignoreArmor ? "checked" : ""} /><span>반사 시 방어력 관통</span></label>
          <label class="ds-check"><input type="checkbox" data-ef-check="ignoreResist" data-scope="${listScope}" data-path="${path}" ${e.ignoreResist ? "checked" : ""} /><span>반사 시 저항 무시</span></label>
          <label class="ds-check"><input type="checkbox" data-ef-check="consumeLog" data-scope="${listScope}" data-path="${path}" ${e.consumeLog !== false ? "checked" : ""} /><span>반사 후 전턴 기록 소모</span></label>
        </div>
        <div class="ds-muted" style="margin-top:4px;">유지 턴 0: 전턴에 입은 피해를 즉시 반사(사망 시 사용 불가). 유지 턴 1+: N턴간 피격 시 자동 반사 버프를 부여하고 만료 시 삭제합니다. 반사 발동 시 체력이 전부 회복됩니다.</div>`;
      break;
    }

    case "vortex_gather":
      detailHtml = `
        <div class="ds-form-grid-sm">
          <div class="ds-field"><label>수집 반경 (체비쇼프 칸)</label><input type="number" min="1" max="10" data-ef-field="radius" data-scope="${listScope}" data-path="${path}" value="${e.radius ?? 3}" /></div>
          <div class="ds-field"><label>중심 기준</label>
            <select data-ef-field="centerMode" data-scope="${listScope}" data-path="${path}">
              <option value="target_tile" ${e.centerMode !== "self" ? "selected" : ""}>클릭한 타일 중심</option>
              <option value="self" ${e.centerMode === "self" ? "selected" : ""}>시전자 자신 중심</option>
            </select>
          </div>
          <div class="ds-field"><label>모으기 조건</label>
            <select data-ef-field="gatherCondition" data-scope="${listScope}" data-path="${path}">
              <option value="none" ${e.gatherCondition === "none" ? "selected" : ""}>조건 없음 (전체 모으기)</option>
              <option value="min_unit_count" ${e.gatherCondition === "min_unit_count" ? "selected" : ""}>범위 내 대상 N명 이상일 때만</option>
              <option value="target_hp_below_pct" ${e.gatherCondition === "target_hp_below_pct" ? "selected" : ""}>HP가 N% 이하인 유닛만</option>
              <option value="target_hp_above_pct" ${e.gatherCondition === "target_hp_above_pct" ? "selected" : ""}>HP가 N% 이상인 유닛만</option>
              <option value="target_has_cc" ${e.gatherCondition === "target_has_cc" ? "selected" : ""}>CC/상태이상 보유 유닛만</option>
              <option value="target_has_status" ${e.gatherCondition === "target_has_status" ? "selected" : ""}>출혈·도트·디버프·방사능 보유 유닛만</option>
            </select>
          </div>
          <div class="ds-field"><label>조건 수치 N (% 또는 최소 명수)</label><input type="number" min="0" data-ef-field="conditionValue" data-scope="${listScope}" data-path="${path}" value="${e.conditionValue ?? 50}" /></div>
          <div class="ds-field"><label>집결 시 피해 (선택)</label><input type="number" min="0" data-ef-field="pullDamage" data-scope="${listScope}" data-path="${path}" value="${e.pullDamage ?? 0}" /></div>
          <div class="ds-field"><label>집결 후 부여할 CC (선택)</label>
            <select data-ef-field="pullCcType" data-scope="${listScope}" data-path="${path}">
              <option value="" ${!e.pullCcType ? "selected" : ""}>없음</option>
              ${renderSelectOptions("CC_TYPES", e.pullCcType)}
            </select>
          </div>
          <div class="ds-field"><label>CC 지속 턴</label><input type="number" min="1" data-ef-field="pullCcDuration" data-scope="${listScope}" data-path="${path}" value="${e.pullCcDuration ?? 1}" /></div>
        </div>
        <div class="ds-checks" style="margin-top:6px;display:flex;flex-wrap:wrap;gap:10px;">
          <label class="ds-check"><input type="checkbox" data-ef-check="excludeBuilding" data-scope="${listScope}" data-path="${path}" ${e.excludeBuilding !== false ? "checked" : ""} /><span>건물 제외</span></label>
          <label class="ds-check"><input type="checkbox" data-ef-check="excludeTitan" data-scope="${listScope}" data-path="${path}" ${e.excludeTitan ? "checked" : ""} /><span>타이탄 제외</span></label>
          <label class="ds-check"><input type="checkbox" data-ef-check="terrainPierce" data-scope="${listScope}" data-path="${path}" ${e.terrainPierce ? "checked" : ""} /><span>벽 무시 끌어오기</span></label>
        </div>
        <div class="ds-muted" style="margin-top:4px;">유닛이 한 칸씩 끌려오며 경로 위 투사체/장판과도 충돌합니다.</div>`;
      break;

    case "redirect_projectiles":
      detailHtml = `
        <div class="ds-form-grid-sm">
          <div class="ds-field"><label>조종 반경 (칸)</label><input type="number" min="1" max="15" data-ef-field="radius" data-scope="${listScope}" data-path="${path}" value="${e.radius ?? 4}" /></div>
          <div class="ds-field"><label>중심 기준</label>
            <select data-ef-field="centerMode" data-scope="${listScope}" data-path="${path}">
              <option value="target_tile" ${e.centerMode !== "self" ? "selected" : ""}>클릭한 타일 중심</option>
              <option value="self" ${e.centerMode === "self" ? "selected" : ""}>시전자 자신 중심</option>
            </select>
          </div>
          <div class="ds-field"><label>대상 투사체</label>
            <select data-ef-field="projSideFilter" data-scope="${listScope}" data-path="${path}">
              <option value="enemy" ${e.projSideFilter !== "ally" && e.projSideFilter !== "all" ? "selected" : ""}>적 투사체만</option>
              <option value="ally" ${e.projSideFilter === "ally" ? "selected" : ""}>아군 투사체만</option>
              <option value="all" ${e.projSideFilter === "all" ? "selected" : ""}>모든 투사체</option>
            </select>
          </div>
          <div class="ds-field"><label>조종 방식</label>
            <select data-ef-field="redirectMode" data-scope="${listScope}" data-path="${path}">
              <option value="chosen_tile" ${e.redirectMode === "chosen_tile" || !e.redirectMode ? "selected" : ""}>내 탄환으로 전환 → 내가 클릭한 원하는 곳으로 발사</option>
              <option value="reflect_to_caster" ${e.redirectMode === "reflect_to_caster" ? "selected" : ""}>내 탄환으로 전환 → 원 시전자에게 반사 (또는 지정 위치)</option>
              <option value="pull_to_tile" ${e.redirectMode === "pull_to_tile" ? "selected" : ""}>내 탄환으로 전환 → 지정 타일로 조종/집중</option>
              <option value="destroy" ${e.redirectMode === "destroy" ? "selected" : ""}>요격/소멸시키기</option>
            </select>
          </div>
          <div class="ds-field"><label>발동 최소 투사체 수 (조건)</label><input type="number" min="1" data-ef-field="minProjCount" data-scope="${listScope}" data-path="${path}" value="${e.minProjCount ?? 1}" /></div>
        </div>
        <div class="ds-muted" style="margin-top:4px;">전투 중 적·아군·빈 칸 어디든 클릭해 원하는 위치로 반사/조종할 수 있습니다. 탈취된 탄환은 내 진영 소유로 바뀌어 적에게 피해를 줍니다. (탄환 원래 위력 유지)</div>`;
      break;

    case "portal_zone":
      detailHtml = `
        <div class="ds-form-grid-sm">
          <div class="ds-field"><label>포탈 이름</label><input type="text" data-ef-field="portalName" data-scope="${listScope}" data-path="${path}" value="${esc(e.portalName || "공간 포탈")}" /></div>
          <div class="ds-field"><label>구역 반경 (0=1칸, 1=십자/마름모)</label><input type="number" min="0" max="3" data-ef-field="portalRadius" data-scope="${listScope}" data-path="${path}" value="${e.portalRadius ?? 0}" /></div>
          <div class="ds-field"><label>구역 모양</label>
            <select data-ef-field="portalShape" data-scope="${listScope}" data-path="${path}">
              <option value="circle" ${e.portalShape !== "cross" ? "selected" : ""}>원형/마름모</option>
              <option value="cross" ${e.portalShape === "cross" ? "selected" : ""}>십자</option>
            </select>
          </div>
          <div class="ds-field"><label>유지 턴 수</label><input type="number" min="1" data-ef-field="portalDuration" data-scope="${listScope}" data-path="${path}" value="${e.portalDuration ?? 4}" /></div>
          <div class="ds-field"><label>지정 종료 턴 (0=유지 턴 수 기준)</label><input type="number" min="0" data-ef-field="portalUntilTurn" data-scope="${listScope}" data-path="${path}" value="${e.portalUntilTurn ?? 0}" /></div>
          <div class="ds-field"><label>설치 최대 사거리</label><input type="number" min="1" data-ef-field="portalMaxRange" data-scope="${listScope}" data-path="${path}" value="${e.portalMaxRange ?? 8}" /></div>
          <div class="ds-field"><label>기본 출구 X 오프셋 (미지정 시)</label><input type="number" data-ef-field="portalExitOffsetX" data-scope="${listScope}" data-path="${path}" value="${e.portalExitOffsetX ?? 3}" /></div>
          <div class="ds-field"><label>기본 출구 Y 오프셋 (미지정 시)</label><input type="number" data-ef-field="portalExitOffsetY" data-scope="${listScope}" data-path="${path}" value="${e.portalExitOffsetY ?? 0}" /></div>
        </div>
        <div class="ds-checks" style="margin-top:6px;">
          <label class="ds-check"><input type="checkbox" data-ef-check="portalBidirectional" data-scope="${listScope}" data-path="${path}" ${e.portalBidirectional !== false ? "checked" : ""} /><span>양방향 통행 (A↔B)</span></label>
          <label class="ds-check"><input type="checkbox" data-ef-check="portalAllowUnits" data-scope="${listScope}" data-path="${path}" ${e.portalAllowUnits !== false ? "checked" : ""} /><span>유닛 통과</span></label>
          <label class="ds-check"><input type="checkbox" data-ef-check="portalAllowProjectiles" data-scope="${listScope}" data-path="${path}" ${e.portalAllowProjectiles !== false ? "checked" : ""} /><span>투사체/공격 통과</span></label>
          <label class="ds-check"><input type="checkbox" data-ef-check="portalAllowSkills" data-scope="${listScope}" data-path="${path}" ${e.portalAllowSkills !== false ? "checked" : ""} /><span>스킬 통과</span></label>
        </div>
        <div class="ds-muted" style="margin-top:4px;">전투에서 이 스킬 사용 시 <strong>1번째 클릭 = 입구 A</strong>, <strong>2번째 클릭 = 출구 B</strong>로 두 구역이 연결됩니다.</div>`;
      break;

    case "terraform":
      detailHtml = `
        <div class="ds-form-grid-sm">
          <div class="ds-field"><label>지형변형 유형</label>
            <select data-ef-field="terraformType" data-scope="${listScope}" data-path="${path}">
              ${renderSelectOptions("TERRAFORM_TYPES", e.terraformType)}
            </select>
          </div>
          <div class="ds-field"><label>장판 타입 (create_zone)</label><input type="text" data-ef-field="zoneType" data-scope="${listScope}" data-path="${path}" value="${esc(e.zoneType)}" placeholder="fire/poison/heal/slow" /></div>
          <div class="ds-field"><label>반경</label><input type="number" min="0" data-ef-field="radius" data-scope="${listScope}" data-path="${path}" value="${e.radius}" /></div>
          <div class="ds-field"><label>지속 턴</label><input type="number" min="0" data-ef-field="duration" data-scope="${listScope}" data-path="${path}" value="${e.duration}" /></div>
        </div>`;
      break;

    case "summon_skill_card":
      detailHtml = renderSummonSkillCardEditor(e.skillCard, listScope, path, e);
      break;
  }

  return `
    <div class="rule-block rule-effect" style="margin-bottom:8px;padding:8px;border:1px solid #2b384c;border-radius:4px;background:#101621;">
      <div class="ds-subblock-head">
        <span>${esc(indexLabel)} <span class="rule-chance" style="margin-left:4px;">${e.chancePct}%</span></span>
        <button type="button" class="ds-btn ds-btn-danger ds-btn-sm" data-action="remove-effect" data-scope="${listScope}" data-path="${path}">삭제</button>
      </div>
      <div class="ds-form-grid-sm" style="margin-bottom:6px;">
        <div class="ds-field"><label>효과 유형 (27종)</label>
          <select data-ef-field="effectType" data-rerender="1" data-scope="${listScope}" data-path="${path}">
            ${renderSelectOptions("EFFECT_TYPES", e.effectType)}
          </select>
        </div>
        <div class="ds-field"><label>발동 확률 (%)</label>
          <input type="number" min="1" max="100" data-ef-field="chancePct" data-scope="${listScope}" data-path="${path}" value="${e.chancePct}" />
        </div>
        <div class="ds-field"><label>대상 ${listScope === "after_effect" ? "(주의: self=자신 / enemy=적중한 상대)" : ""}</label>
          <select data-ef-field="target" data-scope="${listScope}" data-path="${path}">
            ${renderSelectOptions("TARGET_SCOPES", e.target)}
          </select>
        </div>
      </div>
      <div style="margin-bottom:6px;">
        <span class="ds-muted">대상 유닛 분류 필터 (미체크 시 전체 적용):</span>
        <div class="ds-checks">
          ${unitClasses
            .map(
              (u) => `
            <label class="ds-check">
              <input type="checkbox" data-ef-tclass="${esc(u.id)}" data-scope="${listScope}" data-path="${path}" ${e.targetClasses.includes(u.id) ? "checked" : ""} />
              <span>${esc(u.id)}</span>
            </label>`
            )
            .join("")}
        </div>
      </div>
      ${detailHtml}
    </div>
  `;
}

// ============================================================================
// 8. 서브 탭 1: 무제한 카드 · 기본공격 · 다중 스킬 제작소
// ============================================================================

function renderSubTabCards() {
  const card = ensureDraftCard();
  const presets = getPresetCardsList();
  const savedCards = Object.values(catalogState.cards || {});
  const immunities = getConstOptions("IMMUNITY_KEYS");

  const presetButtons = presets.length
    ? presets
        .map(
          (p, i) =>
            `<button type="button" class="ds-btn ds-btn-sm" data-action="load-preset" data-idx="${i}">프리셋: ${esc(p.name)}</button>`
        )
        .join("")
    : `<span class="ds-muted">CardSchema.PRESET_CARDS 없음</span>`;

  const skillsHtml = (card.skills || [])
    .map((sk, idx) => {
      const isOpen = uiState.openSkills.has(sk.id);
      const kindBadge = sk.kind === "active" ? "액티브" : sk.kind === "move_passive" ? "이동 패시브" : "패시브";
      return `
        <div class="ds-accordion ${isOpen ? "open" : ""}" data-skill-id="${esc(sk.id)}">
          <div class="ds-acc-head" data-action="toggle-skill" data-skill-id="${esc(sk.id)}">
            <div>
              <span class="synergy-badge">${esc(kindBadge)}</span>
              <strong style="margin-left:6px;">#${idx + 1} ${esc(sk.name)}</strong>
              <span class="rule-timer" style="margin-left:6px;">쿨 ${sk.cooldown}T / 지속 ${sk.duration}T</span>
              <span class="ds-muted" style="margin-left:6px;">(${esc(sk.trigger)}, 조건 ${sk.conditions.length}, 효과 ${sk.effects.length}, 후속 ${sk.afterEffects.length})</span>
            </div>
            <div class="ds-row-inline" data-stop-toggle="1">
              <button type="button" class="ds-btn ds-btn-sm" data-action="move-skill-up" data-idx="${idx}" ${idx === 0 ? "disabled" : ""}>▲</button>
              <button type="button" class="ds-btn ds-btn-sm" data-action="move-skill-down" data-idx="${idx}" ${idx === card.skills.length - 1 ? "disabled" : ""}>▼</button>
              <button type="button" class="ds-btn ds-btn-sm" data-action="clone-skill" data-idx="${idx}">복제</button>
              <button type="button" class="ds-btn ds-btn-danger ds-btn-sm" data-action="remove-skill" data-idx="${idx}">삭제</button>
            </div>
          </div>
          <div class="ds-acc-body">
            <div class="ds-field" style="margin-bottom:10px;">
              <label>스킬 설명 (전투 중 내 유닛·상대 유닛 모두 열람 가능)</label>
              <textarea rows="2" data-skill-field="desc" data-idx="${idx}" placeholder="예: 대상에게 피해를 주고 2턴 동안 출혈을 건다.">${esc(sk.desc)}</textarea>
            </div>
            <div class="ds-form-grid-sm">
              <div class="ds-field"><label>스킬명</label><input type="text" data-skill-field="name" data-idx="${idx}" value="${esc(sk.name)}" /></div>
              <div class="ds-field"><label>스킬 분류</label>
                <select data-skill-field="kind" data-idx="${idx}">
                  <option value="active" ${sk.kind === "active" ? "selected" : ""}>액티브 (active)</option>
                  <option value="passive" ${sk.kind === "passive" ? "selected" : ""}>패시브 (passive)</option>
                  <option value="move_passive" ${sk.kind === "move_passive" ? "selected" : ""}>이동 패시브 (move_passive)</option>
                </select>
              </div>
              <div class="ds-field"><label>트리거</label>
                <select data-skill-field="trigger" data-idx="${idx}">
                  ${renderSelectOptions("TRIGGERS", sk.trigger)}
                </select>
              </div>
              <div class="ds-field"><label>쿨타임 (턴 · cooldown)</label><input type="number" min="0" data-skill-field="cooldown" data-idx="${idx}" value="${sk.cooldown}" /></div>
              <div class="ds-field"><label>지속 턴 (duration)</label><input type="number" min="0" data-skill-field="duration" data-idx="${idx}" value="${sk.duration}" /></div>
              <div class="ds-field"><label>HP 코스트</label><input type="number" min="0" data-skill-field="hpCost" data-idx="${idx}" value="${sk.hpCost}" /></div>
              <div class="ds-field">
                <label class="ds-check"><input type="checkbox" data-skill-check="useAmmo" data-idx="${idx}" data-rerender="1" ${sk.useAmmo ? "checked" : ""} /><span>탄창 소모 사용</span></label>
                ${sk.useAmmo ? `<input type="number" min="0" data-skill-field="ammoCost" data-idx="${idx}" value="${sk.ammoCost}" />` : `<div class="ds-muted" style="padding:8px 0;">탄창 무관</div>`}
              </div>
              <div class="ds-field">
                <label class="ds-check"><input type="checkbox" data-skill-check="useDurability" data-idx="${idx}" data-rerender="1" ${sk.useDurability ? "checked" : ""} /><span>내구도 소모 사용</span></label>
                ${sk.useDurability ? `<input type="number" min="0" data-skill-field="durabilityCost" data-idx="${idx}" value="${sk.durabilityCost}" />` : `<div class="ds-muted" style="padding:8px 0;">내구도 0에서도 사용 가능</div>`}
              </div>
              <div class="ds-field">
                <label class="ds-check"><input type="checkbox" data-skill-check="useEnergy" data-idx="${idx}" data-rerender="1" ${sk.useEnergy ? "checked" : ""} /><span>에너지 소모 사용</span></label>
                ${sk.useEnergy ? `<input type="number" min="0" data-skill-field="energyCost" data-idx="${idx}" value="${sk.energyCost}" />` : `<div class="ds-muted" style="padding:8px 0;">에너지 제한 없음</div>`}
              </div>
              <div class="ds-field"><label>전달 방식 (10종)</label>
                <select data-skill-field="delivery" data-idx="${idx}">
                  ${renderSelectOptions("DELIVERY_TYPES", sk.delivery)}
                </select>
              </div>
              <div class="ds-field"><label>판정 방식 (3종)</label>
                <select data-skill-field="judgment" data-idx="${idx}">
                  ${renderSelectOptions("JUDGMENT_TYPES", sk.judgment)}
                </select>
              </div>
              <div class="ds-field"><label>사거리</label><input type="number" min="0" data-skill-field="range" data-idx="${idx}" value="${sk.range}" /></div>
              <div class="ds-field"><label>최소 사거리 (2=1×1 불가)</label><input type="number" min="0" data-skill-field="minRange" data-idx="${idx}" value="${sk.minRange ?? 0}" /></div>
              <div class="ds-field"><label>방향 제한</label>
                <select data-skill-field="directionMode" data-idx="${idx}">
                  ${renderSelectOptions("DIRECTION_MODES", sk.directionMode || "any")}
                </select>
              </div>
              <div class="ds-field"><label>투사체 속도 (반턴당 칸 · 0=즉시)</label><input type="number" min="0" data-skill-field="projectileSpeed" data-idx="${idx}" value="${sk.projectileSpeed ?? 0}" /></div>
              <div class="ds-field"><label>범위 반경</label><input type="number" min="0" data-skill-field="aoeRadius" data-idx="${idx}" value="${sk.aoeRadius}" /></div>
              <div class="ds-field"><label>범위 형태</label>
                <select data-skill-field="aoeShape" data-idx="${idx}">
                  ${renderSelectOptions("AOE_SHAPES", sk.aoeShape)}
                </select>
              </div>
              <div class="ds-field"><label>타수</label><input type="number" min="1" data-skill-field="hits" data-idx="${idx}" value="${sk.hits}" /></div>
              <div class="ds-field"><label>타격 방식 옵션</label>
                <div class="ds-checks" style="margin-top:4px;">
                  <label class="ds-check"><input type="checkbox" data-skill-check="splitHits" data-idx="${idx}" ${sk.splitHits ? "checked" : ""} /><span>🎯 타수 분할 (타수만큼 분리 타격)</span></label>
                  <label class="ds-check"><input type="checkbox" data-skill-check="doubleAttack" data-idx="${idx}" ${sk.doubleAttack ? "checked" : ""} /><span>⚡ 두번공격 (한 대상 2배 타수)</span></label>
                </div>
              </div>
            </div>

            <div class="ds-subblock" style="margin-top:8px;border-color:#d97706;">
              <div class="ds-subblock-head">
                <label class="ds-check">
                  <input type="checkbox" data-skill-check="useCharge" data-idx="${idx}" data-rerender="1" ${sk.useCharge ? "checked" : ""} />
                  <span>⚡ 스킬 차징(모아서 발사) 사용</span>
                </label>
              </div>
              ${
                sk.useCharge
                  ? `
              <div class="ds-form-grid-sm">
                <div class="ds-field"><label>최소 차징 턴 (발사 가능 최소치)</label><input type="number" min="0" max="10" data-skill-field="chargeMinTurns" data-idx="${idx}" value="${sk.chargeMinTurns ?? 1}" /></div>
                <div class="ds-field"><label>최대 차징 턴 (최대 모으기 한도)</label><input type="number" min="1" max="10" data-skill-field="chargeMaxTurns" data-idx="${idx}" value="${sk.chargeMaxTurns ?? sk.chargeTurns ?? 1}" /></div>
                <div class="ds-field"><label>차징 조건 / 매 턴 너프</label>
                  <select data-skill-field="chargeRequirement" data-idx="${idx}">
                    ${renderSelectOptions("CHARGE_REQUIREMENTS", sk.chargeRequirement || "consume_skill")}
                  </select>
                </div>
                <div class="ds-field"><label>발사 후 너프 유지 턴 (기본 1)</label><input type="number" min="0" max="5" data-skill-field="chargeAfterDebuffTurns" data-idx="${idx}" value="${sk.chargeAfterDebuffTurns ?? 1}" /></div>
                <div class="ds-field"><label>발동 방식</label>
                  <label class="ds-check" style="margin-top:5px;">
                    <input type="checkbox" data-skill-check="chargeAutoFire" data-idx="${idx}" ${sk.chargeAutoFire ? "checked" : ""} />
                    <span>최대 차징 도달 시 자동 발사 (끄면 자율 발사)</span>
                  </label>
                </div>
                <div class="ds-field"><label>피격 시 취소</label>
                  <label class="ds-check" style="margin-top:5px;">
                    <input type="checkbox" data-skill-check="chargeCancelOnHit" data-idx="${idx}" ${sk.chargeCancelOnHit ? "checked" : ""} />
                    <span>차징 중 HP 피격 시 취소</span>
                  </label>
                </div>
                <div class="ds-field"><label>턴당 투사체 속도 강화 (+칸/반턴 · 선택)</label><input type="number" min="0" data-skill-field="chargeBoostSpeedPerTurn" data-idx="${idx}" value="${sk.chargeBoostSpeedPerTurn ?? 0}" /></div>
                <div class="ds-field"><label>턴당 피해 강화 (+% · 선택)</label><input type="number" min="0" data-skill-field="chargeBoostDamagePctPerTurn" data-idx="${idx}" value="${sk.chargeBoostDamagePctPerTurn ?? 0}" /></div>
                <div class="ds-field"><label>턴당 사거리 강화 (+칸 · 선택)</label><input type="number" min="0" data-skill-field="chargeBoostRangePerTurn" data-idx="${idx}" value="${sk.chargeBoostRangePerTurn ?? 0}" /></div>
              </div>`
                  : `<div class="ds-muted">차징 OFF — 즉시 시전 스킬입니다. 켜면 전장에서 <strong>[⚡ 차징] / [🔥 발사]</strong> 두 버튼으로 최소~최대 차징을 자율 조절하며, 발사 후 너프 유지 턴과 속도·위력·사거리 강화를 설정할 수 있습니다.</div>`
              }
            </div>

            <div class="ds-subblock" style="margin-top:8px;border-color:#dc2626;">
              <div class="ds-subblock-head">
                <label class="ds-check">
                  <input type="checkbox" data-sd-check="enabled" data-idx="${idx}" data-rerender="1" ${sk.selfDebuff?.enabled ? "checked" : ""} />
                  <span>⚠️ 차징 중 / 지속 턴 / 시전 시 자가 디버프·행동 제한</span>
                </label>
              </div>
              ${
                sk.selfDebuff?.enabled
                  ? (() => {
                      const sd = sk.selfDebuff;
                      return `
              <div class="ds-checks" style="margin-bottom:6px;display:flex;flex-wrap:wrap;gap:10px;">
                <label class="ds-check"><input type="checkbox" data-sd-check="applyWhileCharging" data-idx="${idx}" ${sd.applyWhileCharging !== false ? "checked" : ""} /><span>차징 중 매 턴 적용</span></label>
                <label class="ds-check"><input type="checkbox" data-sd-check="applyAfterCharge" data-idx="${idx}" ${sd.applyAfterCharge !== false ? "checked" : ""} /><span>차징 발사 후 유지</span></label>
                <label class="ds-check"><input type="checkbox" data-sd-check="applyWhileDuration" data-idx="${idx}" ${sd.applyWhileDuration !== false ? "checked" : ""} /><span>지속 턴(duration) 매 턴 적용</span></label>
                <label class="ds-check"><input type="checkbox" data-sd-check="applyOnCast" data-idx="${idx}" ${sd.applyOnCast ? "checked" : ""} /><span>즉시 시전 시 N턴 적용</span></label>
              </div>
              <div class="ds-form-grid-sm">
                <div class="ds-field"><label>스킬 쿨타임 증가 (+턴)</label><input type="number" min="0" data-sd-field="cooldownIncrease" data-idx="${idx}" value="${sd.cooldownIncrease ?? 0}" /></div>
                <div class="ds-field"><label>이동력 감소 (-칸)</label><input type="number" min="0" data-sd-field="movePenalty" data-idx="${idx}" value="${sd.movePenalty ?? 0}" /></div>
                <div class="ds-field"><label>턴당 자가 HP 감소</label><input type="number" min="0" data-sd-field="hpDrainFlat" data-idx="${idx}" value="${sd.hpDrainFlat ?? 0}" /></div>
                <div class="ds-field"><label>즉시 시전 유지 턴</label><input type="number" min="1" data-sd-field="duration" data-idx="${idx}" value="${sd.duration ?? 1}" /></div>
                <div class="ds-field"><label>스턴 중첩 수</label><input type="number" min="1" data-sd-field="selfStunStacks" data-idx="${idx}" value="${sd.selfStunStacks ?? 1}" /></div>
                <div class="ds-field" style="grid-column:span 2;"><label>특정 스킬 금지 (쉼표 구분 스킬명/ID · 예: 후킹, 돌진)</label><input type="text" data-sd-field="bannedSkills" data-idx="${idx}" value="${esc(sd.bannedSkills || "")}" placeholder="예: 후킹, 대쉬, 화염구" /></div>
              </div>
              <div class="ds-checks" style="margin-top:6px;display:flex;flex-wrap:wrap;gap:10px;">
                <label class="ds-check"><input type="checkbox" data-sd-check="selfStun" data-idx="${idx}" ${sd.selfStun ? "checked" : ""} /><span>스턴/둔화 부여</span></label>
                <label class="ds-check"><input type="checkbox" data-sd-check="selfStagger" data-idx="${idx}" ${sd.selfStagger ? "checked" : ""} /><span>경직/이동불가 부여</span></label>
                <label class="ds-check"><input type="checkbox" data-sd-check="banDash" data-idx="${idx}" ${sd.banDash ? "checked" : ""} /><span>대쉬·돌진·순간이동 불가</span></label>
                <label class="ds-check"><input type="checkbox" data-sd-check="banHook" data-idx="${idx}" ${sd.banHook ? "checked" : ""} /><span>후킹 금지</span></label>
                <label class="ds-check"><input type="checkbox" data-sd-check="banAttack" data-idx="${idx}" ${sd.banAttack ? "checked" : ""} /><span>기본 공격 금지</span></label>
                <label class="ds-check"><input type="checkbox" data-sd-check="banAllSkills" data-idx="${idx}" ${sd.banAllSkills ? "checked" : ""} /><span>전체 스킬 금지 (차징 스킬 본인 제외)</span></label>
              </div>`;
                    })()
                  : `<div class="ds-muted">OFF — 켜면 차징 중·발사 후·지속 턴(duration) 중·시전 시 자신에게 쿨타임 증가, 이동력 감소, 스턴, 경직, 대쉬 불가, 후킹 금지, 특정 스킬 금지 등을 자유롭게 조합할 수 있습니다.</div>`
              }
            </div>

            <div class="ds-subblock" style="margin-top:8px;border-color:#4b5563;">
              <div class="ds-subblock-head">
                <span>스킬 사용 제한 (끄면 제한 없음 · ON/OFF 선택 가능)</span>
              </div>
              <div class="ds-form-grid-sm">
                <div class="ds-field"><label>제한 방식</label>
                  <select data-skill-field="usageLimitMode" data-idx="${idx}" data-rerender="1">
                    <option value="none" ${sk.usageLimitMode === "none" ? "selected" : ""}>제한 없음 (OFF)</option>
                    <option value="repeat" ${sk.usageLimitMode === "repeat" ? "selected" : ""}>🔁 반복형 (쓸 때마다 누적 제한/패널티)</option>
                    <option value="block" ${sk.usageLimitMode === "block" ? "selected" : ""}>🔒 단일·긴 블록형 (전투당 횟수 / 장기 봉인)</option>
                  </select>
                </div>
                ${
                  sk.usageLimitMode === "repeat"
                    ? `
                <div class="ds-field"><label>최대 반복 횟수 (0=무제한)</label><input type="number" min="0" data-skill-field="repeatMaxUses" data-idx="${idx}" value="${sk.repeatMaxUses}" /></div>
                <div class="ds-field"><label>회당 쿨타임 증가(+턴)</label><input type="number" min="0" data-skill-field="repeatCooldownStep" data-idx="${idx}" value="${sk.repeatCooldownStep}" /></div>
                <div class="ds-field"><label>회당 에너지 증가(+E)</label><input type="number" min="0" data-skill-field="repeatEnergyStep" data-idx="${idx}" value="${sk.repeatEnergyStep}" /></div>
                <div class="ds-field"><label>회당 자가 HP 반동(%)</label><input type="number" min="0" max="50" data-skill-field="repeatHpPctStep" data-idx="${idx}" value="${sk.repeatHpPctStep}" /></div>`
                    : sk.usageLimitMode === "block"
                    ? `
                <div class="ds-field"><label>전투당 최대 사용 횟수</label><input type="number" min="1" data-skill-field="blockMaxUses" data-idx="${idx}" value="${sk.blockMaxUses}" /></div>
                <div class="ds-field"><label>사용 후 긴 블록(봉인 턴 · 0=기본쿨)</label><input type="number" min="0" data-skill-field="blockCooldownTurns" data-idx="${idx}" value="${sk.blockCooldownTurns}" /></div>
                <div class="ds-field"><label>전체 스킬 동시 봉인</label>
                  <label class="ds-check" style="margin-top:6px;">
                    <input type="checkbox" data-skill-check="blockLockAllSkills" data-idx="${idx}" ${sk.blockLockAllSkills ? "checked" : ""} />
                    <span>블록 기간 중 다른 스킬도 잠금</span>
                  </label>
                </div>`
                    : `<div class="ds-muted" style="align-self:end;padding:6px 0;">반복형/블록형 제한 OFF — 기본 쿨타임만 적용됩니다.</div>`
                }
              </div>
            </div>

            <div style="margin-top:6px;padding:6px 8px;border:1px dashed #334155;border-radius:6px;">
              <div class="ds-muted">🛡️ 방어력 파괴(타수당 1, 2...), 저항 파괴, 관통/무시, 사거리·방향 보정은 기본 ON/OFF 대신 아래 <strong>+ 효과 추가</strong>에서 <code>armor_break</code> · <code>resist_break</code> · <code>pierce_rule</code> · <code>range_mod</code> 블록으로 추가하세요.${Object.entries(sk.pierce || {}).some(([, v]) => v) ? ` <span style="color:#fde68a;">(기존 플래그 유지 중: ${Object.entries(sk.pierce).filter(([, v]) => v).map(([k]) => k).join(", ")})</span>` : ""}</div>
            </div>

            <!-- 턴마다 변경되는 사항 -->
            <div class="ds-subblock">
              <div class="ds-subblock-head">
                <span>턴마다 변경되는 사항 (perTurnChanges: ${sk.perTurnChanges.length})</span>
                <button type="button" class="ds-btn ds-btn-sm" data-action="add-perturn" data-idx="${idx}">+ 턴 변화 추가</button>
              </div>
              ${
                sk.perTurnChanges.length
                  ? sk.perTurnChanges
                      .map(
                        (pt, ptIdx) => `
                    <div class="ds-row-inline" style="margin-bottom:4px;">
                      <input type="number" style="width:70px;background:#0d1118;color:#f1f5f9;border:1px solid #2d384c;padding:3px 6px;border-radius:3px;"
                        data-pt-field="turnOffset" data-path="${idx}.${ptIdx}" value="${pt.turnOffset}" title="턴 오프셋" />
                      <select style="width:110px;background:#0d1118;color:#f1f5f9;border:1px solid #2d384c;padding:3px 6px;border-radius:3px;"
                        data-pt-field="stat" data-path="${idx}.${ptIdx}">
                        <option value="atk" ${pt.stat === "atk" ? "selected" : ""}>ATK</option>
                        <option value="def" ${pt.stat === "def" ? "selected" : ""}>DEF</option>
                        <option value="hp" ${pt.stat === "hp" ? "selected" : ""}>HP</option>
                        <option value="armor" ${pt.stat === "armor" ? "selected" : ""}>방어(실드)</option>
                        <option value="resistPct" ${pt.stat === "resistPct" ? "selected" : ""}>저항%</option>
                        <option value="damage" ${pt.stat === "damage" ? "selected" : ""}>스킬피해</option>
                        <option value="moveRange" ${pt.stat === "moveRange" ? "selected" : ""}>이동력</option>
                      </select>
                      <input type="number" style="width:80px;background:#0d1118;color:#f1f5f9;border:1px solid #2d384c;padding:3px 6px;border-radius:3px;"
                        data-pt-field="delta" data-path="${idx}.${ptIdx}" value="${pt.delta}" placeholder="증감치" />
                      <input type="text" style="flex:1;min-width:120px;background:#0d1118;color:#f1f5f9;border:1px solid #2d384c;padding:3px 6px;border-radius:3px;"
                        data-pt-field="note" data-path="${idx}.${ptIdx}" value="${esc(pt.note)}" placeholder="설명" />
                      <button type="button" class="ds-btn ds-btn-danger ds-btn-sm" data-action="remove-perturn" data-path="${idx}.${ptIdx}">×</button>
                    </div>`
                      )
                      .join("")
                  : `<div class="ds-muted">등록된 턴별 변화가 없습니다.</div>`
              }
            </div>

            <!-- 발동 조건 체인 -->
            <div class="ds-subblock">
              <div class="ds-subblock-head">
                <span>발동 조건 체인 (conditions: ${sk.conditions.length})</span>
                <button type="button" class="ds-btn ds-btn-sm" data-action="add-condition" data-idx="${idx}">+ 조건 추가</button>
              </div>
              ${
                sk.conditions.length
                  ? sk.conditions.map((cd, cIdx) => renderConditionBlock(cd, idx, cIdx)).join("")
                  : `<div class="ds-muted">조건 없음 (항상 발동 가능)</div>`
              }
            </div>

            <!-- 실행 효과 체인 -->
            <div class="ds-subblock">
              <div class="ds-subblock-head">
                <span>실행 효과 체인 (effects: ${sk.effects.length})</span>
                <button type="button" class="ds-btn ds-btn-primary ds-btn-sm" data-action="add-skill-effect" data-idx="${idx}">+ 효과 추가</button>
              </div>
              ${
                sk.effects.length
                  ? sk.effects.map((ef, eIdx) => renderEffectBlock(ef, "skill_effect", `${idx}.${eIdx}`, `효과 #${eIdx + 1}`)).join("")
                  : `<div class="ds-muted">등록된 실행 효과가 없습니다.</div>`
              }
            </div>

            <!-- 후속/반동 효과 -->
            <div class="ds-subblock">
              <div class="ds-subblock-head">
                <span>후속 / 반동 효과 (afterEffects: ${sk.afterEffects.length})</span>
                <button type="button" class="ds-btn ds-btn-warn ds-btn-sm" data-action="add-after-effect" data-idx="${idx}">+ 후속/반동 효과 추가</button>
              </div>
              ${
                sk.afterEffects.length
                  ? sk.afterEffects.map((ef, aIdx) => renderEffectBlock(ef, "after_effect", `${idx}.${aIdx}`, `후속 #${aIdx + 1}`)).join("")
                  : `<div class="ds-muted">등록된 후속/반동 효과가 없습니다.</div>`
              }
            </div>
          </div>
        </div>`;
    })
    .join("");

  return `
    <div class="ds-toolbar">
      ${presetButtons}
      <button type="button" class="ds-btn ds-btn-primary ds-btn-sm" data-action="deploy-all-presets">프리셋 4종 DB 일괄 배포</button>
      <button type="button" class="ds-btn ds-btn-sm" data-action="toggle-json-modal">JSON 가져오기 / 내보내기</button>
      <button type="button" class="ds-btn ds-btn-sm" data-action="reset-draft-card">새 카드 초기화</button>
    </div>

    ${
      uiState.showJsonModal
        ? `
      <div class="ds-panel">
        <div class="ds-panel-title">
          <span>카드 JSON 가져오기 / 내보내기</span>
          <button type="button" class="ds-btn ds-btn-sm" data-action="toggle-json-modal">닫기</button>
        </div>
        <textarea id="ds-json-textarea" class="ds-json-box">${esc(uiState.jsonBuffer)}</textarea>
        <div class="ds-row-inline" style="margin-top:8px;">
          <button type="button" class="ds-btn ds-btn-primary" data-action="import-card-json">JSON 적용</button>
          <button type="button" class="ds-btn" data-action="copy-card-json">클립보드 복사</button>
        </div>
      </div>`
        : ""
    }

    <div class="ds-grid-2">
      <div>
        <!-- 1. 기본 정보 & PNG 스킨 -->
        <div class="ds-panel">
          <h4 class="ds-panel-title">1. 기본 정보 &amp; PNG 스킨</h4>
          <div class="ds-form-grid">
            <div class="ds-field"><label>템플릿 ID (templateId)</label><input type="text" data-card-field="templateId" value="${esc(card.templateId)}" /></div>
            <div class="ds-field"><label>카드 이름</label><input type="text" data-card-field="name" value="${esc(card.name)}" /></div>
            <div class="ds-field"><label>등급</label>
              <select data-card-field="rarity">${renderSelectOptions("RARITIES", card.rarity)}</select>
            </div>
            <div class="ds-field"><label>유닛 6분류</label>
              <select data-card-field="unitClass" data-rerender="1">${renderSelectOptions("UNIT_CLASSES", card.unitClass)}</select>
            </div>
          </div>
          <div class="ds-checks" style="margin-top:8px;">
            <label class="ds-check">
              <input type="checkbox" data-card-check="isSubCard" data-rerender="1" ${card.isSubCard ? "checked" : ""} />
              <span><strong>종속 카드 전용 (고용 불가)</strong> — 고용소 목록에서 숨기고, 주인 카드의 종속 소환으로만 등장</span>
            </label>
          </div>
          <div class="ds-field" style="margin-top:8px;">
            <label>설명</label>
            <textarea rows="2" data-card-field="description">${esc(card.description)}</textarea>
          </div>
          <div class="ds-form-grid" style="margin-top:8px;">
            <div class="ds-field" style="grid-column:span 2;">
              <label>PNG 스킨 URL / 경로 (예: ./assets/knight.png)</label>
              <input type="text" id="ds-card-image-url" data-card-field="imageUrl" value="${esc(card.imageUrl)}" placeholder="./assets/파일명.png 또는 DataURL" />
            </div>
            <div class="ds-field">
              <label>로컬 이미지 업로드 (자동 256×256)</label>
              <input type="file" id="ds-card-image-file" accept="image/png,image/webp,image/jpeg" style="font-size:13.5px;color:#cbd5e1;" />
            </div>
          </div>
          <div class="ds-checks" style="margin-top:4px;">
            <label class="ds-check">
              <input type="checkbox" data-card-check="pixelArt" ${card.pixelArt ? "checked" : ""} />
              <span>도트/픽셀 렌더링 (.pixel-art)</span>
            </label>
          </div>
        </div>

        <!-- 2. 생존 · 방어 · 저항 · 면역 · 자원 · 이동 · 특수유닛 변수 -->
        <div class="ds-panel">
          <h4 class="ds-panel-title">2. 생존 · 방어 · 저항 · 면역 · 탄창/내구도 · 이동</h4>
          <div class="ds-help-box">
            <strong>알기 쉬운 항목 안내</strong><br>
            • <strong>실드(방어막) vs 상시 저항(%)</strong>: <em>실드</em>는 HP 대신 먼저 깎이는 임시 보호막이며, <em>상시 저항</em>은 실드를 통과한 피해를 %로 줄입니다. (기존 미사용 <code>DEF</code> 스탯은 중복이므로 제거했습니다.)<br>
            • <strong>공격력(ATK)</strong>: 기본 공격의 기준 수치입니다. 별도 추가 피해 없이도 <strong>ATK × 계수%(기본 100%)</strong>가 그대로 들어갑니다.<br>
            • <strong>탄창</strong>: <em>최대 탄창</em> = 장전 한도 / <em>시작·현재 탄창</em> = 전투 시작 시 남은 발수 (끄면 무제한).<br>
            • <strong>내구도</strong>: 카드가 내구도를 켜고 <strong>0이 되면 일반 공격을 못합니다</strong>. 반대로 끄면 제한이 없으며, 각 스킬별로도 내구도 사용 여부를 따로 켜고 끌 수 있습니다.
          </div>
          <div class="ds-form-grid-sm">
            <div class="ds-field"><label>체력 (HP)</label><input type="number" min="1" data-card-field="stats.hp" value="${card.stats.hp}" /></div>
            <div class="ds-field"><label>공격력 (ATK)</label><input type="number" min="0" data-card-field="stats.atk" value="${card.stats.atk}" /></div>
            <div class="ds-field"><label>속도 (SPEED)</label><input type="number" min="0" data-card-field="stats.speed" value="${card.stats.speed}" /></div>
            <div class="ds-field"><label>현재 실드 (방어막)</label><input type="number" min="0" data-card-field="armor" value="${card.armor}" /></div>
            <div class="ds-field"><label>최대 실드 (방어막)</label><input type="number" min="0" data-card-field="maxArmor" value="${card.maxArmor}" /></div>
            <div class="ds-field"><label>상시 저항 (0~95%)</label><input type="number" min="0" max="95" data-card-field="resistPct" value="${card.resistPct}" /></div>
            <div class="ds-field"><label>이동 특성</label>
              <select data-card-field="moveTrait">${renderSelectOptions("MOVE_TRAITS", card.moveTrait)}</select>
            </div>
            <div class="ds-field"><label>이동력 (1턴 칸수)</label><input type="number" min="0" data-card-field="moveRange" value="${card.moveRange}" /></div>
            <div class="ds-field"><label>시야 (vision)</label><input type="number" min="0" data-card-field="vision" value="${card.vision}" /></div>
            <div class="ds-field"><label>이속 버프</label><input type="number" data-card-field="moveSpeedBuff" value="${card.moveSpeedBuff}" /></div>
          </div>

          <div class="ds-opt-box">
            <div class="ds-opt-head">
              <label class="ds-check">
                <input type="checkbox" data-card-check="useAmmo" data-rerender="1" ${card.useAmmo ? "checked" : ""} />
                <strong>탄창 시스템 사용 (끄면 무제한 발사)</strong>
              </label>
              ${card.useAmmo ? `<button type="button" class="ds-btn ds-btn-sm" data-action="sync-ammo-max">시작 탄창을 최대와 맞춤</button>` : `<span class="ds-muted">무제한 (탄창 미사용)</span>`}
            </div>
            ${
              card.useAmmo
                ? `<div class="ds-form-grid-sm">
                    <div class="ds-field"><label>최대 탄창 (장전량 한도)</label><input type="number" min="0" data-card-field="maxAmmo" value="${card.maxAmmo}" /></div>
                    <div class="ds-field"><label>시작/현재 탄창 (남은 발수)</label><input type="number" min="0" data-card-field="ammo" value="${card.ammo}" /></div>
                  </div>`
                : ""
            }
          </div>

          <div class="ds-opt-box">
            <div class="ds-opt-head">
              <label class="ds-check">
                <input type="checkbox" data-card-check="useDurability" data-rerender="1" ${card.useDurability ? "checked" : ""} />
                <strong>내구도 시스템 사용 (0이면 일반 공격 불가)</strong>
              </label>
              ${card.useDurability ? `<button type="button" class="ds-btn ds-btn-sm" data-action="sync-dur-max">시작 내구도를 최대와 맞춤</button>` : `<span class="ds-muted">미사용 (내구도 제한 없음)</span>`}
            </div>
            ${
              card.useDurability
                ? `<div class="ds-form-grid-sm">
                    <div class="ds-field"><label>최대 내구도</label><input type="number" min="0" data-card-field="maxDurability" value="${card.maxDurability}" /></div>
                    <div class="ds-field"><label>시작/현재 내구도</label><input type="number" min="0" data-card-field="durability" value="${card.durability}" /></div>
                  </div>`
                : ""
            }
          </div>

          <div class="ds-opt-box">
            <div class="ds-opt-head">
              <label class="ds-check">
                <input type="checkbox" data-card-check="useEnergy" data-rerender="1" ${card.useEnergy ? "checked" : ""} />
                <strong>에너지 시스템 사용 (서포터/건물 주입 후 스킬 사용)</strong>
              </label>
              ${
                card.useEnergy
                  ? `<div class="ds-row-inline">
                      <button type="button" class="ds-btn ds-btn-sm" data-action="sync-energy-zero">0으로 초기화</button>
                      <button type="button" class="ds-btn ds-btn-sm" data-action="sync-energy-max">최대와 맞춤</button>
                    </div>`
                  : `<span class="ds-muted">미사용 (에너지 제한 없음)</span>`
              }
            </div>
            ${
              card.useEnergy
                ? `<div class="ds-form-grid-sm">
                    <div class="ds-field"><label>최대 에너지 (충전 한도)</label><input type="number" min="0" data-card-field="maxEnergy" value="${card.maxEnergy}" /></div>
                    <div class="ds-field"><label>시작/현재 에너지 (기본 0)</label><input type="number" min="0" data-card-field="energy" value="${card.energy}" /></div>
                  </div>`
                : ""
            }
          </div>

          <div class="ds-opt-box">
            <div class="ds-opt-head">
              <div class="ds-row-inline" style="gap:14px;flex-wrap:wrap;">
                <label class="ds-check">
                  <input type="checkbox" data-card-check="canRevive" data-rerender="1" ${card.canRevive !== false ? "checked" : ""} />
                  <strong>부활 허용 (끄면 부활 불가)</strong>
                </label>
                <label class="ds-check">
                  <input type="checkbox" data-card-check="reviveRule.enabled" data-rerender="1" ${card.reviveRule?.enabled ? "checked" : ""} />
                  <strong>부활 제한/약화 사용 (끄면 제한 없음)</strong>
                </label>
              </div>
              <span class="ds-muted">${card.reviveRule?.enabled ? "개별 항목 ON/OFF 가능" : "제한 OFF (무제한/무약화)"}</span>
            </div>
            ${
              card.reviveRule?.enabled
                ? `<div class="ds-form-grid-sm">
                    <div class="ds-field">
                      <label class="ds-check"><input type="checkbox" data-card-check="reviveRule.useMaxRevives" data-rerender="1" ${card.reviveRule.useMaxRevives ? "checked" : ""} /><span>부활 횟수 제한 ON</span></label>
                      ${card.reviveRule.useMaxRevives ? `<input type="number" min="1" data-card-field="reviveRule.maxRevives" value="${card.reviveRule.maxRevives}" />` : `<div class="ds-muted" style="padding:8px 0;">횟수 무제한</div>`}
                    </div>
                    <div class="ds-field">
                      <label class="ds-check"><input type="checkbox" data-card-check="reviveRule.useDecayPerRevive" data-rerender="1" ${card.reviveRule.useDecayPerRevive ? "checked" : ""} /><span>부활당 스탯 약화 ON</span></label>
                      ${card.reviveRule.useDecayPerRevive ? `<div class="ds-muted" style="padding:8px 0;">아래 % 만큼 누적 약화</div>` : `<div class="ds-muted" style="padding:8px 0;">약화 없음</div>`}
                    </div>
                    ${
                      card.reviveRule.useDecayPerRevive
                        ? `
                    <div class="ds-field"><label>부활당 최대HP 약화(%)</label><input type="number" min="0" max="90" data-card-field="reviveRule.hpDecayPctPerRevive" value="${card.reviveRule.hpDecayPctPerRevive}" /></div>
                    <div class="ds-field"><label>부활당 ATK 약화(%)</label><input type="number" min="0" max="90" data-card-field="reviveRule.atkDecayPctPerRevive" value="${card.reviveRule.atkDecayPctPerRevive}" /></div>`
                        : ""
                    }
                  </div>`
                : ""
            }
          </div>

          <div style="margin-top:12px;">
            <span class="ds-muted">공격 분류별 면역:</span>
            <div class="ds-checks">
              ${immunities
                .map(
                  (im) => `
                <label class="ds-check">
                  <input type="checkbox" data-card-immunity="${esc(im.id)}" ${card.immunities.includes(im.id) ? "checked" : ""} />
                  <span>${esc(im.label)}</span>
                </label>`
                )
                .join("")}
            </div>
          </div>

          <div class="ds-subblock">
            <div class="ds-subblock-head"><span>장비 목록 (equipments)</span></div>
            <div class="ds-row-inline">
              <input type="text" id="ds-new-equip-input" style="flex:1;background:#0d1118;color:#f1f5f9;border:1px solid #33415a;padding:8px 10px;border-radius:6px;font-size:14.5px;"
                value="${esc(uiState.newEquipInput)}" placeholder="장비 이름 또는 태그 입력" />
              <button type="button" class="ds-btn ds-btn-sm" data-action="add-equipment">+ 추가</button>
            </div>
            <div class="ds-row-inline" style="margin-top:8px;">
              ${
                card.equipments.length
                  ? card.equipments
                      .map(
                        (eq, idx) =>
                          `<span class="ds-tag">${esc(eq)} <button type="button" style="background:none;border:0;color:#f87171;cursor:pointer;padding:0 3px;font-size:15px;" data-action="remove-equipment" data-idx="${idx}">×</button></span>`
                      )
                      .join("")
                  : `<span class="ds-muted">등록된 장비 없음</span>`
              }
            </div>
          </div>

          ${
            card.unitClass === "vehicle"
              ? `
            <div class="ds-subblock" style="border-color:#3a526e;">
              <div class="ds-subblock-head"><span>탈것 (vehicle) 전용 설정</span></div>
              <div class="ds-form-grid-sm">
                <div class="ds-field"><label>탑승 정원 (passengerCap)</label><input type="number" min="1" data-card-field="vehicle.passengerCap" value="${card.vehicle.passengerCap}" /></div>
                <div class="ds-field"><label>이동력 공유</label>
                  <label class="ds-check" style="margin-top:6px;">
                    <input type="checkbox" data-card-check="vehicle.shareMove" ${card.vehicle.shareMove ? "checked" : ""} />
                    <span>shareMove</span>
                  </label>
                </div>
              </div>
            </div>`
              : ""
          }

          ${
            card.unitClass === "building"
              ? `
            <div class="ds-subblock" style="border-color:#3a526e;">
              <div class="ds-subblock-head"><span>건물 (building) 전용 설정</span></div>
              <div class="ds-form-grid-sm">
                <div class="ds-field"><label>이동 불가</label>
                  <label class="ds-check" style="margin-top:6px;">
                    <input type="checkbox" data-card-check="building.immobile" ${card.building.immobile ? "checked" : ""} />
                    <span>immobile</span>
                  </label>
                </div>
                <div class="ds-field"><label>턴당 보급 (supplyPerTurn)</label><input type="number" min="0" data-card-field="building.supplyPerTurn" value="${card.building.supplyPerTurn}" /></div>
                <div class="ds-field"><label>턴당 에너지 주입량</label><input type="number" min="0" data-card-field="building.energyInjectPerTurn" value="${card.building.energyInjectPerTurn}" /></div>
                <div class="ds-field"><label>에너지 주입 반경 (0=전장 전체)</label><input type="number" min="0" data-card-field="building.energyInjectRadius" value="${card.building.energyInjectRadius}" /></div>
                <div class="ds-field"><label>자동 포탑 스킬 ID</label><input type="text" data-card-field="building.autoTurretSkillId" value="${esc(card.building.autoTurretSkillId)}" placeholder="등록 스킬 ID" /></div>
              </div>
            </div>`
              : ""
          }
        </div>

        <!-- 3. 기본 공격 풀 커스텀 에디터 -->
        <div class="ds-panel">
          <h4 class="ds-panel-title">3. 기본 공격 (basicAttack) — ATK 기준 공격</h4>
          <div class="ds-muted" style="margin-bottom:10px;">기본 공격은 <strong>ATK × ATK 계수%(기본 100%)</strong>로 계산됩니다. 아래 <em>추가 피해</em>는 0으로 두면 ATK만 그대로 들어갑니다. (실드/저항을 무시하려면 관통·파괴 옵션을 체크하세요.)</div>
          <div class="ds-field" style="margin-bottom:10px;">
            <label>기본 공격 설명 (아군·상대 모두 열람 가능)</label>
            <textarea rows="2" data-ba-field="desc" placeholder="예: 적에게 근접 타격을 가합니다.">${esc(card.basicAttack.desc || "")}</textarea>
          </div>
          <div class="ds-form-grid-sm">
            <div class="ds-field"><label>전달 방식 (10종)</label>
              <select data-ba-field="delivery">${renderSelectOptions("DELIVERY_TYPES", card.basicAttack.delivery)}</select>
            </div>
            <div class="ds-field"><label>판정 방식 (3종)</label>
              <select data-ba-field="judgment">${renderSelectOptions("JUDGMENT_TYPES", card.basicAttack.judgment)}</select>
            </div>
            <div class="ds-field"><label>사거리</label><input type="number" min="0" data-ba-field="range" value="${card.basicAttack.range}" /></div>
            <div class="ds-field"><label>최소 사거리 (2=1×1 불가)</label><input type="number" min="0" data-ba-field="minRange" value="${card.basicAttack.minRange ?? 0}" /></div>
            <div class="ds-field"><label>방향 제한</label>
              <select data-ba-field="directionMode">${renderSelectOptions("DIRECTION_MODES", card.basicAttack.directionMode || "any")}</select>
            </div>
            <div class="ds-field"><label>투사체 속도 (반턴당 칸 · 0=즉시)</label><input type="number" min="0" data-ba-field="projectileSpeed" value="${card.basicAttack.projectileSpeed ?? 0}" /></div>
            <div class="ds-field"><label>범위 반경</label><input type="number" min="0" data-ba-field="aoeRadius" value="${card.basicAttack.aoeRadius}" /></div>
            <div class="ds-field"><label>범위 형태</label>
              <select data-ba-field="aoeShape">${renderSelectOptions("AOE_SHAPES", card.basicAttack.aoeShape)}</select>
            </div>
            <div class="ds-field"><label>타수</label><input type="number" min="1" data-ba-field="hits" value="${card.basicAttack.hits}" /></div>
            <div class="ds-field"><label>타격 방식 옵션</label>
              <div class="ds-checks" style="margin-top:4px;">
                <label class="ds-check"><input type="checkbox" data-ba-check="splitHits" ${card.basicAttack.splitHits ? "checked" : ""} /><span>🎯 타수 분할</span></label>
                <label class="ds-check"><input type="checkbox" data-ba-check="doubleAttack" ${card.basicAttack.doubleAttack ? "checked" : ""} /><span>⚡ 두번공격</span></label>
              </div>
            </div>
            <div class="ds-field"><label>ATK 계수 (% · 기본 100)</label><input type="number" min="0" data-ba-field="damageScalePct" value="${card.basicAttack.damageScalePct}" /></div>
            <div class="ds-field"><label>추가 피해 (선택 · 기본 0)</label><input type="number" min="0" data-ba-field="damage" value="${card.basicAttack.damage}" /></div>
            <div class="ds-field">
              <label class="ds-check"><input type="checkbox" data-ba-check="useAmmo" data-rerender="1" ${card.basicAttack.useAmmo ? "checked" : ""} /><span>탄창 소모 사용</span></label>
              ${card.basicAttack.useAmmo ? `<input type="number" min="0" data-ba-field="ammoCost" value="${card.basicAttack.ammoCost}" />` : `<div class="ds-muted" style="padding:8px 0;">소모 안함</div>`}
            </div>
            <div class="ds-field">
              <label class="ds-check"><input type="checkbox" data-ba-check="useDurability" data-rerender="1" ${card.basicAttack.useDurability ? "checked" : ""} /><span>내구도 소모 사용</span></label>
              ${card.basicAttack.useDurability ? `<input type="number" min="0" data-ba-field="durabilityCost" value="${card.basicAttack.durabilityCost}" />` : `<div class="ds-muted" style="padding:8px 0;">소모 안함</div>`}
            </div>
            <div class="ds-field">
              <label class="ds-check"><input type="checkbox" data-ba-check="useEnergy" data-rerender="1" ${card.basicAttack.useEnergy ? "checked" : ""} /><span>에너지 소모 사용</span></label>
              ${card.basicAttack.useEnergy ? `<input type="number" min="0" data-ba-field="energyCost" value="${card.basicAttack.energyCost}" />` : `<div class="ds-muted" style="padding:8px 0;">소모 안함</div>`}
            </div>
          </div>

          <div style="margin-top:10px;padding:6px 8px;border:1px dashed #334155;border-radius:6px;">
            <div class="ds-muted">🛡️ 방어력 파괴(타수당 1, 2...), 저항 파괴, 관통/무시, 사거리·방향 보정은 기본 ON/OFF 대신 아래 <strong>+ 기본 공격 효과 추가</strong>에서 <code>armor_break</code> · <code>resist_break</code> · <code>pierce_rule</code> · <code>range_mod</code> 블록으로 설정하세요.${Object.entries(card.basicAttack.pierce || {}).some(([, v]) => v) ? ` <span style="color:#fde68a;">(기존 플래그 유지 중: ${Object.entries(card.basicAttack.pierce).filter(([, v]) => v).map(([k]) => k).join(", ")})</span>` : ""}</div>
          </div>

          <div class="ds-subblock">
            <div class="ds-subblock-head">
              <span>기본 공격 부착 효과 (effects: ${card.basicAttack.effects.length})</span>
              <button type="button" class="ds-btn ds-btn-primary ds-btn-sm" data-action="add-ba-effect">+ 기본 공격 효과 추가</button>
            </div>
            ${
              card.basicAttack.effects.length
                ? card.basicAttack.effects
                    .map((ef, idx) => renderEffectBlock(ef, "ba_effect", String(idx), `기본공격 효과 #${idx + 1}`))
                    .join("")
                : `<div class="ds-muted">부착 효과 없음 (예: 데미지 0 + status_only + 100% 스턴 효과 추가 가능)</div>`
            }
          </div>
        </div>

        <!-- 4. 무제한 다중 스킬 아코디언 에디터 -->
        <div class="ds-panel">
          <div class="ds-panel-title">
            <span>4. 무제한 다중 스킬 에디터 (${card.skills.length}개)</span>
            <div class="ds-row-inline">
              <button type="button" class="ds-btn ds-btn-primary ds-btn-sm" data-action="add-skill" data-kind="active">+ 액티브 스킬 추가</button>
              <button type="button" class="ds-btn ds-btn-sm" data-action="add-skill" data-kind="passive">+ 패시브 스킬 추가</button>
              <button type="button" class="ds-btn ds-btn-sm" data-action="add-skill" data-kind="move_passive">+ 이동 패시브 추가</button>
            </div>
          </div>
          ${skillsHtml || `<div class="ds-muted">등록된 스킬이 없습니다. 위 버튼으로 원하는 만큼 스킬을 추가하세요.</div>`}
        </div>
      </div>

      <!-- 우측 고정 패널: 실시간 미리보기 + 저장/지급 + 커스텀 카드 목록 -->
      <div class="ds-sticky">
        <div class="ds-panel">
          <h4 class="ds-panel-title">실시간 카드 미리보기</h4>
          <div id="ds-card-preview-host">${renderCardPreviewInner(card)}</div>
          <div class="ds-row-inline" style="margin-top:10px;">
            <button type="button" class="ds-btn ds-btn-primary" style="flex:1;" data-action="save-card">DB 저장 &amp; 전 서버 배포</button>
            <button type="button" class="ds-btn" data-action="validate-card">검증</button>
          </div>
          <button type="button" class="ds-btn ds-btn-success" style="width:100%;margin-top:6px;" data-action="grant-draft-card">내 계정에 이 카드 1장 즉시 지급</button>
        </div>

        <div class="ds-panel">
          <h4 class="ds-panel-title">배포된 커스텀 카드 (${savedCards.length})</h4>
          <button type="button" class="ds-btn ds-btn-sm" style="width:100%;margin-bottom:8px;border-color:#d97706;color:#fde68a;" data-action="dedupe-owned-cards">🧹 내 중복 보유 카드 정리 + 최신 능력치 일괄 반영</button>
          <div class="ds-list">
            ${
              savedCards.length
                ? savedCards
                    .map(
                      (c) => `
                  <div class="ds-list-item">
                    <div style="min-width:0;">
                      <div style="font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(c.name)} <span class="ds-muted">[${esc(c.rarity)}]</span></div>
                      <div class="ds-muted">${esc(c.templateId)} · ${esc(c.unitClass)} · 스킬 ${(c.skills || []).length}</div>
                    </div>
                    <div class="ds-row-inline">
                      <button type="button" class="ds-btn ds-btn-sm" data-action="edit-saved-card" data-id="${esc(c.templateId)}">수정</button>
                      <button type="button" class="ds-btn ds-btn-sm" data-action="clone-saved-card" data-id="${esc(c.templateId)}">복제</button>
                      <button type="button" class="ds-btn ds-btn-danger ds-btn-sm" data-action="delete-saved-card" data-id="${esc(c.templateId)}">삭제</button>
                    </div>
                  </div>`
                    )
                    .join("")
                : `<div class="ds-muted">저장된 커스텀 카드가 없습니다.</div>`
            }
          </div>
        </div>
      </div>
    </div>
  `;
}

// ============================================================================
// 9. 서브 탭 2: 건물 & 인접 시너지(히든 버프) 제작소
// ============================================================================

const FALLBACK_MAIN_BUILDING_CATEGORIES = {
  ore_mine: { id: "ore_mine", label: "메인 광산", defaultSiteTag: "ore_site", defaultCap: "useProduction" },
  food_farm: { id: "food_farm", label: "메인 식량 수확지", defaultSiteTag: "", defaultCap: "useProduction" },
  lumber_camp: { id: "lumber_camp", label: "메인 벌목장", defaultSiteTag: "", defaultCap: "useProduction" },
  quarry: { id: "quarry", label: "메인 채석장", defaultSiteTag: "", defaultCap: "useProduction" },
  clay_pit: { id: "clay_pit", label: "메인 점토장", defaultSiteTag: "", defaultCap: "useProduction" },
  housing: { id: "housing", label: "메인 주거지", defaultSiteTag: "", defaultCap: "useHousing" },
  watchtower: { id: "watchtower", label: "메인 감시소", defaultSiteTag: "", defaultCap: "useWatchtower" },
  wall: { id: "wall", label: "메인 성벽", defaultSiteTag: "", defaultCap: "useWall" },
  barracks: { id: "barracks", label: "메인 군인 훈련소", defaultSiteTag: "", defaultCap: "useBarracks" },
  school: { id: "school", label: "메인 학교", defaultSiteTag: "", defaultCap: "useSchool" },
  ballista: { id: "ballista", label: "메인 석궁", defaultSiteTag: "", defaultCap: "useBallista" },
  supply_depot: { id: "supply_depot", label: "메인 보급소", defaultSiteTag: "", defaultCap: "useSupply" },
  road: { id: "road", label: "메인 길", defaultSiteTag: "", defaultCap: "useRoad" },
  harbor: { id: "harbor", label: "메인 항구", defaultSiteTag: "", defaultCap: "useHarbor" },
  workshop: { id: "workshop", label: "메인 제작소", defaultSiteTag: "", defaultCap: "useWorkshop" },
  warehouse: { id: "warehouse", label: "메인 창고", defaultSiteTag: "", defaultCap: "useWarehouse" },
  tunnel: { id: "tunnel", label: "메인 땅굴", defaultSiteTag: "", defaultCap: "useTunnel" },
  hospital: { id: "hospital", label: "메인 병원", defaultSiteTag: "", defaultCap: "useHospital" },
};

const BASE_MAIN_RESOURCES = [
  { id: "gold", name: "황금", isCustom: false },
  { id: "food_t1", name: "식량", isCustom: false },
  { id: "wood", name: "목재", isCustom: false },
  { id: "stone", name: "석재", isCustom: false },
  { id: "iron", name: "철", isCustom: false },
  { id: "clay", name: "점토", isCustom: false },
  { id: "copper", name: "구리", isCustom: false },
  { id: "tactical_crystal", name: "전술 수정", isCustom: false },
  { id: "rad_core", name: "방사능 코어", isCustom: false },
  { id: "ancient_relic", name: "고대 유물", isCustom: false },
];

const CORE_COST_KEYS = new Set(["gold", "food_t1", "wood", "stone", "iron", "clay", "copper"]);

const MAIN_BLD_TERRAINS = [
  { id: "plain", label: "평지" },
  { id: "forest", label: "숲" },
  { id: "port", label: "항구/해안" },
  { id: "river", label: "강 (물)" },
  { id: "shallow-sea", label: "연안 (물)" },
  { id: "deep-sea", label: "심해 (물)" },
  { id: "special", label: "특수 지대" },
];

function getMainBuildingCategories() {
  return window.PopBuildingAPI?.MAIN_BUILDING_CATEGORIES || FALLBACK_MAIN_BUILDING_CATEGORIES;
}

function getAllDesignerResourceOptions() {
  const seen = new Set();
  const list = [];
  for (const r of BASE_MAIN_RESOURCES) {
    seen.add(r.id);
    list.push(r);
  }
  for (const def of Object.values(catalogState.resources || {})) {
    if (!def || !def.id || seen.has(def.id)) continue;
    seen.add(def.id);
    list.push({ id: def.id, name: `${def.name || def.id}`, isCustom: true });
  }
  return list;
}

function renderResSelectOptions(selectedKey) {
  const opts = getAllDesignerResourceOptions();
  const found = opts.some((o) => o.id === selectedKey);
  const extra = selectedKey && !found ? `<option value="${esc(selectedKey)}" selected>${esc(selectedKey)}</option>` : "";
  return (
    opts
      .map(
        (o) =>
          `<option value="${esc(o.id)}" ${o.id === selectedKey ? "selected" : ""}>${esc(o.name)}${o.isCustom ? " [커스텀]" : ""}</option>`
      )
      .join("") + extra
  );
}

function createDefaultBldCaps() {
  return {
    useProduction: true,
    useProcessing: false,
    useHousing: false,
    housingCap: 0,
    useWatchtower: false,
    visionRadius: 5,
    useWall: false,
    wallDurabilityHits: 3,
    useBallista: false,
    ballistaDamage: 15,
    ballistaRange: 2,
    useSupply: false,
    supplyRadius: 2,
    unlimitedMoveInRadius: true,
    useHospital: false,
    hospitalCapacity: 5,
    hospitalRecoveryTurns: 10,
    useRoad: false,
    roadSpeedBonus: 1,
    useRoadLogistics: true,
    carryPerWorker: 2,
    maxRoadWorkers: 0,
    useWarehouse: false,
    warehouseCapacity: 0,
    useTunnel: false,
    tunnelLinkTag: "",
    useBarracks: false,
    trainingBonus: 1,
    useSchool: false,
    researchBonus: 1,
    useHarbor: false,
    navalDockCap: 1,
    useWorkshop: false,
    craftingSlots: 1,
  };
}

function draftToBuildingDef(b) {
  const type = String(b.type || "").trim();
  const tier = Math.max(1, Math.min(3, Math.floor(Number(b.tier) || 1)));
  const caps = { ...createDefaultBldCaps(), ...(b.capabilities || {}) };
  const costResources = {};
  const costMaterials = {};
  if (toNum(b.costGold) > 0) costResources.gold = toNum(b.costGold);
  if (toNum(b.costFood) > 0) costResources.food_t1 = toNum(b.costFood);
  if (toNum(b.costWood) > 0) costMaterials.wood = toNum(b.costWood);
  if (toNum(b.costStone) > 0) costMaterials.stone = toNum(b.costStone);
  if (toNum(b.costIron) > 0) costMaterials.iron = toNum(b.costIron);
  if (toNum(b.costClay) > 0) costMaterials.clay = toNum(b.costClay);
  if (toNum(b.costCopper) > 0) costMaterials.copper = toNum(b.costCopper);
  for (const ec of Array.isArray(b.extraCosts) ? b.extraCosts : []) {
    if (!ec?.key) continue;
    const amt = Math.max(0, toNum(ec.amount, 0));
    if (amt <= 0) continue;
    if (ec.key === "gold" || ec.key === "food_t1") costResources[ec.key] = (costResources[ec.key] || 0) + amt;
    else costMaterials[ec.key] = (costMaterials[ec.key] || 0) + amt;
  }

  const prodResources = {};
  const prodMaterials = {};
  if (toNum(b.prodGold) > 0) prodResources.gold = toNum(b.prodGold);
  if (toNum(b.prodFood) > 0) prodResources.food_t1 = toNum(b.prodFood);
  if (toNum(b.prodWood) > 0) prodMaterials.wood = toNum(b.prodWood);
  if (toNum(b.prodStone) > 0) prodMaterials.stone = toNum(b.prodStone);
  if (toNum(b.prodIron) > 0) prodMaterials.iron = toNum(b.prodIron);
  if (toNum(b.prodClay) > 0) prodMaterials.clay = toNum(b.prodClay);
  if (toNum(b.prodCopper) > 0) prodMaterials.copper = toNum(b.prodCopper);

  const productionRules = (Array.isArray(b.productionRules) ? b.productionRules : [])
    .filter((r) => r && r.key)
    .map((r) => {
      const minQty = Math.max(0, Math.floor(toNum(r.minQty, 1)));
      const maxQty = Math.max(minQty, Math.floor(toNum(r.maxQty, minQty)));
      return {
        key: String(r.key),
        minQty,
        maxQty,
        chancePct: clamp(toNum(r.chancePct, 100), 0, 100),
        everyTurns: Math.max(1, Math.floor(toNum(r.everyTurns, 1))),
      };
    });

  const upkeepRules = (Array.isArray(b.upkeepRules) ? b.upkeepRules : [])
    .filter((r) => r && r.key && toNum(r.amount, 0) > 0)
    .map((r) => ({
      key: String(r.key),
      amount: Math.max(1, Math.floor(toNum(r.amount, 1))),
      everyTurns: Math.max(1, Math.floor(toNum(r.everyTurns, 1))),
      pauseIfShort: r.pauseIfShort !== false,
    }));

  const processingRecipes = (Array.isArray(b.processingRecipes) ? b.processingRecipes : [])
    .map((rec, i) => ({
      id: String(rec.id || `rec_${i + 1}`).trim(),
      name: String(rec.name || `가공 ${i + 1}`).trim(),
      everyTurns: Math.max(1, Math.floor(toNum(rec.everyTurns, 1))),
      autoRun: rec.autoRun !== false,
      inputs: (Array.isArray(rec.inputs) ? rec.inputs : [])
        .filter((x) => x && x.key && toNum(x.amount, 0) > 0)
        .map((x) => ({ key: String(x.key), amount: Math.max(1, Math.floor(toNum(x.amount, 1))) })),
      outputs: (Array.isArray(rec.outputs) ? rec.outputs : [])
        .filter((x) => x && x.key && toNum(x.amount, 0) > 0)
        .map((x) => ({
          key: String(x.key),
          amount: Math.max(1, Math.floor(toNum(x.amount, 1))),
          chancePct: clamp(toNum(x.chancePct, 100), 0, 100),
        })),
    }))
    .filter((rec) => rec.inputs.length > 0 || rec.outputs.length > 0);

  const tags = String(b.categoryTags || "")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
  if (b.category && !tags.includes(b.category)) tags.unshift(b.category);

  return {
    type,
    name: String(b.name || type).trim(),
    category: String(b.category || "ore_mine"),
    subType: String(b.subType || "").trim(),
    tier,
    waterOnly: Boolean(b.waterOnly),
    allowedSiteTag: String(b.allowedSiteTag || "").trim(),
    categoryTags: tags,
    requiredWorkers: Math.max(0, Math.floor(toNum(b.requiredWorkers, 0))),
    buildTurns: Math.max(0, Math.floor(toNum(b.buildTurns, tier === 3 ? 6 : tier === 2 ? 3 : 1))),
    scaleByPop: Boolean(b.scaleByPop),
    allowedTerrains: Array.isArray(b.allowedTerrains) ? [...b.allowedTerrains] : [],
    cost: { resources: costResources, materials: costMaterials },
    production: { resources: prodResources, materials: prodMaterials },
    outputMode: b.outputMode === "local" ? "local" : "global",
    productionMode: b.productionMode === "weighted" ? "weighted" : "independent",
    productionRules,
    upkeepRules,
    processingRecipes,
    capabilities: {
      ...caps,
      housingCap: Math.max(0, toNum(caps.housingCap, 0)),
      visionRadius: Math.max(1, toNum(caps.visionRadius, 5)),
      wallDurabilityHits: Math.max(1, toNum(caps.wallDurabilityHits, 3)),
      ballistaDamage: Math.max(0, toNum(caps.ballistaDamage, 15)),
      ballistaRange: Math.max(1, toNum(caps.ballistaRange, 2)),
      supplyRadius: Math.max(1, toNum(caps.supplyRadius, 2)),
      hospitalCapacity: Math.max(1, toNum(caps.hospitalCapacity, 5)),
      hospitalRecoveryTurns: Math.max(1, toNum(caps.hospitalRecoveryTurns, 10)),
      roadSpeedBonus: Math.max(0, toNum(caps.roadSpeedBonus, 1)),
      useRoadLogistics: caps.useRoadLogistics !== false,
      carryPerWorker: Math.max(0, toNum(caps.carryPerWorker, 2)),
      maxRoadWorkers: Math.max(0, toNum(caps.maxRoadWorkers, 0)),
      warehouseCapacity: Math.max(0, toNum(caps.warehouseCapacity, 0)),
      trainingBonus: Math.max(0, toNum(caps.trainingBonus, 1)),
      researchBonus: Math.max(0, toNum(caps.researchBonus, 1)),
      navalDockCap: Math.max(0, toNum(caps.navalDockCap, 1)),
      craftingSlots: Math.max(0, toNum(caps.craftingSlots, 1)),
    },
    description: String(b.description || ""),
  };
}

function buildingDefToDraft(item) {
  const cRes = item.cost?.resources || {};
  const cMat = item.cost?.materials || {};
  const pSrc = item.production || item.productionPerTurn || {};
  const pRes = pSrc.resources || {};
  const pMat = pSrc.materials || {};
  const extraCosts = [];
  for (const [k, v] of Object.entries(cMat)) {
    if (!CORE_COST_KEYS.has(k) && toNum(v, 0) > 0) {
      extraCosts.push({ key: k, amount: toNum(v, 0) });
    }
  }
  return {
    type: item.type || "",
    name: item.name || "",
    category: item.category || "ore_mine",
    subType: item.subType || "",
    tier: Math.max(1, Math.min(3, Math.floor(toNum(item.tier, 1)))),
    waterOnly: Boolean(item.waterOnly),
    allowedSiteTag: item.allowedSiteTag || "",
    categoryTags: Array.isArray(item.categoryTags) ? item.categoryTags.join(", ") : String(item.categoryTags || ""),
    requiredWorkers: toNum(item.requiredWorkers, 0),
    buildTurns: toNum(item.buildTurns, 1),
    scaleByPop: Boolean(item.scaleByPop),
    allowedTerrains: Array.isArray(item.allowedTerrains) ? [...item.allowedTerrains] : [],
    costGold: toNum(cRes.gold ?? item.cost?.gold, 0),
    costFood: toNum(cRes.food_t1 ?? item.cost?.food_t1, 0),
    costWood: toNum(cMat.wood ?? (typeof item.cost?.materials === "number" ? item.cost.materials : 0), 0),
    costStone: toNum(cMat.stone, 0),
    costIron: toNum(cMat.iron, 0),
    costClay: toNum(cMat.clay, 0),
    costCopper: toNum(cMat.copper, 0),
    extraCosts,
    prodGold: toNum(pRes.gold ?? pSrc.gold, 0),
    prodFood: toNum(pRes.food_t1 ?? pSrc.food ?? pSrc.food_t1, 0),
    prodWood: toNum(pMat.wood ?? (typeof pSrc.materials === "number" ? pSrc.materials : 0), 0),
    prodStone: toNum(pMat.stone, 0),
    prodIron: toNum(pMat.iron, 0),
    prodClay: toNum(pMat.clay, 0),
    prodCopper: toNum(pMat.copper, 0),
    outputMode: item.outputMode === "local" ? "local" : "global",
    productionMode: item.productionMode === "weighted" ? "weighted" : "independent",
    productionRules: Array.isArray(item.productionRules) ? deepClone(item.productionRules) : [],
    upkeepRules: Array.isArray(item.upkeepRules) ? deepClone(item.upkeepRules) : [],
    processingRecipes: Array.isArray(item.processingRecipes) ? deepClone(item.processingRecipes) : [],
    capabilities: { ...createDefaultBldCaps(), ...(item.capabilities || {}) },
    description: item.description || "",
  };
}

function renderSubTabBuildings() {
  const b = uiState.draftBuilding;
  if (!b.capabilities) b.capabilities = createDefaultBldCaps();
  if (!Array.isArray(b.extraCosts)) b.extraCosts = [];
  if (!Array.isArray(b.productionRules)) b.productionRules = [];
  if (!Array.isArray(b.upkeepRules)) b.upkeepRules = [];
  if (!Array.isArray(b.processingRecipes)) b.processingRecipes = [];

  const caps = b.capabilities;
  const s = uiState.draftSynergy;
  const cats = getMainBuildingCategories();
  const savedBuildings = Object.values(catalogState.buildings || {});
  const savedSynergies = Object.values(catalogState.synergies || {});
  const allRes = getAllDesignerResourceOptions();
  const customResCount = allRes.filter((r) => r.isCustom).length;

  return `
    <div class="ds-grid-eq">
      <!-- 메인 건물 블록 설계소 -->
      <div>
        <div class="ds-panel">
          <h4 class="ds-panel-title">메인 건물 블록 설계소 (catalog/buildings)</h4>
          <p class="ds-muted" style="margin:0 0 8px;">18종 <strong>메인</strong> 분류와 ON/OFF 기능 블록으로 직접 건물을 설계하세요. 건설·확률생산·유지비·가공·길 운반·병원 회복 모두 실제 시간이 아닌 <strong>턴 진행</strong> 시 정산됩니다.</p>

          <!-- 기본 / 커스텀 자원 목록 한눈에 보기 -->
          <div style="margin:0 0 10px; padding:8px; background:rgba(15,23,42,0.65); border:1px solid rgba(148,163,184,0.28); border-radius:6px; font-size:0.86em;">
            <div><strong>사용 가능한 재료 목록</strong> (기본 10종 + 커스텀 ${customResCount}종)</div>
            <div style="margin-top:4px; display:flex; flex-wrap:wrap; gap:4px;">
              ${allRes
                .map(
                  (r) =>
                    `<span class="synergy-badge" style="${r.isCustom ? "border-color:#fbbf24;color:#fde68a;" : ""}">${esc(r.name)} (<code>${esc(r.id)}</code>)${r.isCustom ? " ★" : ""}</span>`
                )
                .join("")}
            </div>
            <div class="ds-muted" style="margin-top:4px;">※ 새 커스텀 재료는 <strong>[3. 선박 &amp; 커스텀 자원]</strong> 탭에서 추가하면 아래 생산/유지비/가공/비용 드롭다운에 즉시 나타납니다.</div>
          </div>

          <div class="ds-form-grid-sm">
            <div class="ds-field"><label>건물 ID (type, 같으면 덮어쓰기)</label><input type="text" data-bld-field="type" value="${esc(b.type)}" placeholder="예: main_gold_mine_t1" /></div>
            <div class="ds-field"><label>건물 이름</label><input type="text" data-bld-field="name" value="${esc(b.name)}" placeholder="예: 메인 금광산 T1" /></div>
            <div class="ds-field">
              <label>메인 건물 분류 (18종)</label>
              <select data-bld-field="category" data-rerender="1">
                ${Object.values(cats)
                  .map(
                    (c) => `<option value="${esc(c.id)}" ${b.category === c.id ? "selected" : ""}>${esc(c.label)}</option>`
                  )
                  .join("")}
              </select>
            </div>
            <div class="ds-field">
              <label>세부 분류 태그 (구분용 이름표)</label>
              <input type="text" list="ds-subtype-hints" data-bld-field="subType" value="${esc(b.subType)}" placeholder="예: gold / copper / iron" />
              <datalist id="ds-subtype-hints">
                <option value="gold">금광산 구분 태그</option>
                <option value="copper">구리광산 구분 태그</option>
                <option value="iron">철광산 구분 태그</option>
                <option value="custom">커스텀 구분 태그</option>
              </datalist>
            </div>
            <div class="ds-field">
              <label>티어 (T1~T3)</label>
              <select data-bld-field="tier">
                <option value="1" ${Number(b.tier) === 1 ? "selected" : ""}>T1</option>
                <option value="2" ${Number(b.tier) === 2 ? "selected" : ""}>T2</option>
                <option value="3" ${Number(b.tier) === 3 ? "selected" : ""}>T3</option>
              </select>
            </div>
            <div class="ds-field"><label>설치 가능 구역 태그 (예: ore_site)</label><input type="text" data-bld-field="allowedSiteTag" value="${esc(b.allowedSiteTag)}" placeholder="비우면 제한 없음" /></div>
            <div class="ds-field"><label>추가 태그 (쉼표 구분)</label><input type="text" data-bld-field="categoryTags" value="${esc(b.categoryTags)}" placeholder="예: industrial,military" /></div>
            <div class="ds-field"><label>필요 인원 (0=무인 유지)</label><input type="number" min="0" data-bld-field="requiredWorkers" value="${toNum(b.requiredWorkers, 0)}" /></div>
            <div class="ds-field"><label>건설 소요 턴 (0=즉시 완공)</label><input type="number" min="0" data-bld-field="buildTurns" value="${toNum(b.buildTurns, 1)}" /></div>
          </div>
          <div class="ds-muted" style="font-size:0.82em; margin-top:4px;">💡 <strong>세부 분류 태그</strong>는 같은 분류(예: 메인 광산) 안에서 금광/구리광/철광을 구분하기 위한 선택 이름표입니다. 실제 나오는 아이템과 확률은 아래 <strong>생산 규칙</strong>에서 정하세요!</div>

          <div class="ds-checks" style="margin-top:8px;">
            <label class="ds-check"><input type="checkbox" data-bld-check="waterOnly" ${b.waterOnly ? "checked" : ""} /><span>🌊 물 전용 건물 (강·연안·심해·항구만 설치)</span></label>
            <label class="ds-check"><input type="checkbox" data-bld-check="scaleByPop" ${b.scaleByPop ? "checked" : ""} /><span>👥 인구/배치인원 비례 건설 턴 보정</span></label>
          </div>

          <div style="margin-top:8px;">
            <span class="ds-muted">허용 지형 (미선택 시 물 전용 여부에 따라 자동 판정):</span>
            <div class="ds-checks">
              ${MAIN_BLD_TERRAINS.map(
                (t) => `
                <label class="ds-check">
                  <input type="checkbox" data-bld-terrain="${esc(t.id)}" ${(b.allowedTerrains || []).includes(t.id) ? "checked" : ""} />
                  <span>${esc(t.label)}</span>
                </label>`
              ).join("")}
            </div>
          </div>

          <h5 style="margin:10px 0 4px;">건설 비용 (기본 자원 + 커스텀 재료 추가 가능)</h5>
          <div class="ds-form-grid-sm">
            <div class="ds-field"><label>황금</label><input type="number" min="0" data-bld-field="costGold" value="${toNum(b.costGold)}" /></div>
            <div class="ds-field"><label>식량</label><input type="number" min="0" data-bld-field="costFood" value="${toNum(b.costFood)}" /></div>
            <div class="ds-field"><label>목재</label><input type="number" min="0" data-bld-field="costWood" value="${toNum(b.costWood)}" /></div>
            <div class="ds-field"><label>석재</label><input type="number" min="0" data-bld-field="costStone" value="${toNum(b.costStone)}" /></div>
            <div class="ds-field"><label>철</label><input type="number" min="0" data-bld-field="costIron" value="${toNum(b.costIron)}" /></div>
            <div class="ds-field"><label>점토</label><input type="number" min="0" data-bld-field="costClay" value="${toNum(b.costClay)}" /></div>
            <div class="ds-field"><label>구리</label><input type="number" min="0" data-bld-field="costCopper" value="${toNum(b.costCopper)}" /></div>
          </div>
          <div style="margin-top:6px;">
            ${b.extraCosts
              .map(
                (ec, idx) => `
              <div style="display:flex; gap:6px; align-items:center; margin-bottom:4px; flex-wrap:wrap;">
                <select data-bld-cost-idx="${idx}" data-bld-cost-field="key">${renderResSelectOptions(ec.key)}</select>
                <input type="number" min="0" data-bld-cost-idx="${idx}" data-bld-cost-field="amount" value="${toNum(ec.amount, 1)}" style="width:80px;" />
                <button type="button" class="ds-btn ds-btn-danger ds-btn-sm" data-action="del-bld-cost" data-idx="${idx}">삭제</button>
              </div>`
              )
              .join("")}
            <button type="button" class="ds-btn ds-btn-sm" data-action="add-bld-cost">+ 커스텀/추가 건설 비용 행</button>
          </div>

          <h5 style="margin:10px 0 4px;">기능 블록 (전부 ON/OFF 토글 가능)</h5>
          <div class="ds-checks" style="gap:6px 10px;">
            <label class="ds-check"><input type="checkbox" data-bld-cap-check="useProduction" data-rerender="1" ${caps.useProduction ? "checked" : ""} /><span>생산 블록 (확률/주기)</span></label>
            <label class="ds-check"><input type="checkbox" data-bld-cap-check="useProcessing" data-rerender="1" ${caps.useProcessing ? "checked" : ""} /><span>가공 레시피 블록</span></label>
            <label class="ds-check"><input type="checkbox" data-bld-cap-check="useWarehouse" data-rerender="1" ${caps.useWarehouse ? "checked" : ""} /><span>창고 블록</span></label>
            <label class="ds-check"><input type="checkbox" data-bld-cap-check="useRoad" data-rerender="1" ${caps.useRoad ? "checked" : ""} /><span>길 블록 (이동/운반)</span></label>
            <label class="ds-check"><input type="checkbox" data-bld-cap-check="useHousing" data-rerender="1" ${caps.useHousing ? "checked" : ""} /><span>주거지 블록</span></label>
            <label class="ds-check"><input type="checkbox" data-bld-cap-check="useWatchtower" data-rerender="1" ${caps.useWatchtower ? "checked" : ""} /><span>감시소 블록</span></label>
            <label class="ds-check"><input type="checkbox" data-bld-cap-check="useWall" data-rerender="1" ${caps.useWall ? "checked" : ""} /><span>성벽 블록</span></label>
            <label class="ds-check"><input type="checkbox" data-bld-cap-check="useBallista" data-rerender="1" ${caps.useBallista ? "checked" : ""} /><span>석궁 블록</span></label>
            <label class="ds-check"><input type="checkbox" data-bld-cap-check="useSupply" data-rerender="1" ${caps.useSupply ? "checked" : ""} /><span>보급소 블록</span></label>
            <label class="ds-check"><input type="checkbox" data-bld-cap-check="useHospital" data-rerender="1" ${caps.useHospital ? "checked" : ""} /><span>병원 블록</span></label>
            <label class="ds-check"><input type="checkbox" data-bld-cap-check="useTunnel" data-rerender="1" ${caps.useTunnel ? "checked" : ""} /><span>땅굴 블록</span></label>
            <label class="ds-check"><input type="checkbox" data-bld-cap-check="useBarracks" data-rerender="1" ${caps.useBarracks ? "checked" : ""} /><span>훈련소 블록</span></label>
            <label class="ds-check"><input type="checkbox" data-bld-cap-check="useSchool" data-rerender="1" ${caps.useSchool ? "checked" : ""} /><span>학교 블록</span></label>
            <label class="ds-check"><input type="checkbox" data-bld-cap-check="useHarbor" data-rerender="1" ${caps.useHarbor ? "checked" : ""} /><span>항구 블록</span></label>
            <label class="ds-check"><input type="checkbox" data-bld-cap-check="useWorkshop" data-rerender="1" ${caps.useWorkshop ? "checked" : ""} /><span>제작소 블록</span></label>
          </div>

          ${
            caps.useProduction
              ? `
            <div style="margin-top:8px; padding:8px; border:1px solid rgba(56,189,248,0.28); border-radius:6px;">
              <strong>생산 규칙 (확률 드랍 · 수량 범위 · X일차/턴마다)</strong>
              <div class="ds-form-grid-sm" style="margin-top:6px;">
                <div class="ds-field">
                  <label>생산품 수령 위치</label>
                  <select data-bld-field="outputMode">
                    <option value="global" ${b.outputMode !== "local" ? "selected" : ""}>전역 즉시 수령 (어디서나 바로 사용)</option>
                    <option value="local" ${b.outputMode === "local" ? "selected" : ""}>현장 적치 (메인 길 인력으로 창고 운반)</option>
                  </select>
                </div>
                <div class="ds-field">
                  <label>확률 추첨 방식</label>
                  <select data-bld-field="productionMode">
                    <option value="independent" ${b.productionMode !== "weighted" ? "selected" : ""}>개별 확률 판정 (각각 따로 굴림)</option>
                    <option value="weighted" ${b.productionMode === "weighted" ? "selected" : ""}>목록 중 1종 추첨 (가중치로 섞어 나옴)</option>
                  </select>
                </div>
              </div>
              <div style="margin-top:6px;">
                ${
                  b.productionRules.length
                    ? b.productionRules
                        .map(
                          (r, idx) => `
                  <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap; margin-bottom:5px; font-size:0.86em;">
                    <select data-bld-prod-idx="${idx}" data-bld-prod-field="key">${renderResSelectOptions(r.key)}</select>
                    <span>최소</span><input type="number" min="0" data-bld-prod-idx="${idx}" data-bld-prod-field="minQty" value="${toNum(r.minQty, 1)}" style="width:58px;" />
                    <span>최대</span><input type="number" min="0" data-bld-prod-idx="${idx}" data-bld-prod-field="maxQty" value="${toNum(r.maxQty, 1)}" style="width:58px;" />
                    <span>확률%</span><input type="number" min="0" max="100" data-bld-prod-idx="${idx}" data-bld-prod-field="chancePct" value="${toNum(r.chancePct, 100)}" style="width:58px;" />
                    <span>주기(턴)</span><input type="number" min="1" data-bld-prod-idx="${idx}" data-bld-prod-field="everyTurns" value="${toNum(r.everyTurns, 1)}" style="width:56px;" />
                    <button type="button" class="ds-btn ds-btn-danger ds-btn-sm" data-action="del-bld-prod" data-idx="${idx}">삭제</button>
                  </div>`
                        )
                        .join("")
                    : `<div class="ds-muted" style="font-size:0.84em; margin-bottom:4px;">규칙을 추가하면 기본 고정 생산 대신 확률/주기 생산이 작동합니다.</div>`
                }
                <button type="button" class="ds-btn ds-btn-sm" data-action="add-bld-prod">+ 생산 규칙 추가 (커스텀 자원 포함)</button>
              </div>
              <details style="margin-top:6px;">
                <summary class="ds-muted" style="cursor:pointer; font-size:0.84em;">기본 고정 매턴 생산량 (생산 규칙이 비어 있을 때만 적용)</summary>
                <div class="ds-form-grid-sm" style="margin-top:6px;">
                  <div class="ds-field"><label>황금</label><input type="number" min="0" data-bld-field="prodGold" value="${toNum(b.prodGold)}" /></div>
                  <div class="ds-field"><label>식량</label><input type="number" min="0" data-bld-field="prodFood" value="${toNum(b.prodFood)}" /></div>
                  <div class="ds-field"><label>목재</label><input type="number" min="0" data-bld-field="prodWood" value="${toNum(b.prodWood)}" /></div>
                  <div class="ds-field"><label>석재</label><input type="number" min="0" data-bld-field="prodStone" value="${toNum(b.prodStone)}" /></div>
                  <div class="ds-field"><label>철</label><input type="number" min="0" data-bld-field="prodIron" value="${toNum(b.prodIron)}" /></div>
                  <div class="ds-field"><label>점토</label><input type="number" min="0" data-bld-field="prodClay" value="${toNum(b.prodClay)}" /></div>
                  <div class="ds-field"><label>구리</label><input type="number" min="0" data-bld-field="prodCopper" value="${toNum(b.prodCopper)}" /></div>
                </div>
              </details>
            </div>`
              : ""
          }

          <!-- 유지비 / 주기 소모 규칙 -->
          <div style="margin-top:8px; padding:8px; border:1px solid rgba(248,113,113,0.28); border-radius:6px;">
            <strong>주기 유지비 / 소모 규칙 (X일차마다 필요한 아이템)</strong>
            <div style="margin-top:6px;">
              ${
                b.upkeepRules.length
                  ? b.upkeepRules
                      .map(
                        (r, idx) => `
                <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap; margin-bottom:5px; font-size:0.86em;">
                  <select data-bld-upkeep-idx="${idx}" data-bld-upkeep-field="key">${renderResSelectOptions(r.key)}</select>
                  <span>수량</span><input type="number" min="1" data-bld-upkeep-idx="${idx}" data-bld-upkeep-field="amount" value="${toNum(r.amount, 1)}" style="width:62px;" />
                  <span>주기(턴)</span><input type="number" min="1" data-bld-upkeep-idx="${idx}" data-bld-upkeep-field="everyTurns" value="${toNum(r.everyTurns, 1)}" style="width:58px;" />
                  <label class="ds-check"><input type="checkbox" data-bld-upkeep-check="${idx}" ${r.pauseIfShort !== false ? "checked" : ""} /><span>부족 시 정지</span></label>
                  <button type="button" class="ds-btn ds-btn-danger ds-btn-sm" data-action="del-bld-upkeep" data-idx="${idx}">삭제</button>
                </div>`
                      )
                      .join("")
                  : `<div class="ds-muted" style="font-size:0.84em; margin-bottom:4px;">지정하지 않으면 유지비 없이 가동됩니다.</div>`
              }
              <button type="button" class="ds-btn ds-btn-sm" data-action="add-bld-upkeep">+ 유지비/소모 규칙 추가</button>
            </div>
          </div>

          <!-- 가공 레시피 블록 -->
          ${
            caps.useProcessing
              ? `
            <div style="margin-top:8px; padding:8px; border:1px solid rgba(167,139,250,0.32); border-radius:6px;">
              <strong>가공 레시피 블록 (입력 아이템 → 출력 아이템)</strong>
              <div style="margin-top:6px;">
                ${b.processingRecipes
                  .map(
                    (rec, rIdx) => `
                  <div style="padding:6px; margin-bottom:6px; background:rgba(15,23,42,0.55); border-radius:6px; font-size:0.86em;">
                    <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap; margin-bottom:4px;">
                      <input type="text" data-bld-rec-idx="${rIdx}" data-bld-rec-field="name" value="${esc(rec.name)}" placeholder="레시피 이름" style="width:140px;" />
                      <span>소요 턴</span><input type="number" min="1" data-bld-rec-idx="${rIdx}" data-bld-rec-field="everyTurns" value="${toNum(rec.everyTurns, 1)}" style="width:56px;" />
                      <label class="ds-check"><input type="checkbox" data-bld-rec-check="${rIdx}" ${rec.autoRun !== false ? "checked" : ""} /><span>매턴 자동 가공</span></label>
                      <button type="button" class="ds-btn ds-btn-danger ds-btn-sm" data-action="del-bld-recipe" data-idx="${rIdx}">레시피 삭제</button>
                    </div>
                    <div><strong>투입 재료</strong>:
                      ${(rec.inputs || [])
                        .map(
                          (x, xIdx) => `
                        <span style="display:inline-flex; gap:4px; align-items:center; margin:2px 6px 2px 0;">
                          <select data-bld-rec-in-r="${rIdx}" data-bld-rec-in-i="${xIdx}" data-bld-rec-in-f="key">${renderResSelectOptions(x.key)}</select>
                          <input type="number" min="1" data-bld-rec-in-r="${rIdx}" data-bld-rec-in-i="${xIdx}" data-bld-rec-in-f="amount" value="${toNum(x.amount, 1)}" style="width:52px;" />
                          <button type="button" class="ds-btn ds-btn-danger ds-btn-sm" data-action="del-bld-rec-in" data-r="${rIdx}" data-i="${xIdx}">×</button>
                        </span>`
                        )
                        .join("")}
                      <button type="button" class="ds-btn ds-btn-sm" data-action="add-bld-rec-in" data-r="${rIdx}">+ 재료</button>
                    </div>
                    <div style="margin-top:4px;"><strong>산출 결과</strong>:
                      ${(rec.outputs || [])
                        .map(
                          (x, xIdx) => `
                        <span style="display:inline-flex; gap:4px; align-items:center; margin:2px 6px 2px 0;">
                          <select data-bld-rec-out-r="${rIdx}" data-bld-rec-out-i="${xIdx}" data-bld-rec-out-f="key">${renderResSelectOptions(x.key)}</select>
                          <input type="number" min="1" data-bld-rec-out-r="${rIdx}" data-bld-rec-out-i="${xIdx}" data-bld-rec-out-f="amount" value="${toNum(x.amount, 1)}" style="width:52px;" />
                          <span>확률%</span><input type="number" min="0" max="100" data-bld-rec-out-r="${rIdx}" data-bld-rec-out-i="${xIdx}" data-bld-rec-out-f="chancePct" value="${toNum(x.chancePct, 100)}" style="width:52px;" />
                          <button type="button" class="ds-btn ds-btn-danger ds-btn-sm" data-action="del-bld-rec-out" data-r="${rIdx}" data-i="${xIdx}">×</button>
                        </span>`
                        )
                        .join("")}
                      <button type="button" class="ds-btn ds-btn-sm" data-action="add-bld-rec-out" data-r="${rIdx}">+ 결과</button>
                    </div>
                  </div>`
                  )
                  .join("")}
                <button type="button" class="ds-btn ds-btn-sm" data-action="add-bld-recipe">+ 가공 레시피 추가</button>
              </div>
            </div>`
              : ""
          }

          <div class="ds-form-grid-sm" style="margin-top:6px;">
            ${caps.useWarehouse ? `<div class="ds-field"><label>창고 최대 보관량 (0=무제한, 적 점령 시 소멸!)</label><input type="number" min="0" data-bld-cap="warehouseCapacity" value="${toNum(caps.warehouseCapacity, 0)}" /></div>` : ""}
            ${caps.useRoad ? `<div class="ds-field"><label>길 이동 속도 보너스</label><input type="number" min="0" data-bld-cap="roadSpeedBonus" value="${toNum(caps.roadSpeedBonus, 1)}" /></div><div class="ds-field"><label>인당 턴당 물품 운반량 (티어별 설정)</label><input type="number" min="0" data-bld-cap="carryPerWorker" value="${toNum(caps.carryPerWorker, 2)}" /></div><div class="ds-field"><label>길 최대 배치 인원 (0=무제한)</label><input type="number" min="0" data-bld-cap="maxRoadWorkers" value="${toNum(caps.maxRoadWorkers, 0)}" /></div><label class="ds-check"><input type="checkbox" data-bld-cap-check="useRoadLogistics" ${caps.useRoadLogistics !== false ? "checked" : ""} /><span>인력 물류 운반 활성화 (생산지↔창고)</span></label>` : ""}
            ${caps.useHousing ? `<div class="ds-field"><label>주거 수용 인원</label><input type="number" min="0" data-bld-cap="housingCap" value="${toNum(caps.housingCap)}" /></div>` : ""}
            ${caps.useWatchtower ? `<div class="ds-field"><label>감시소 시야 반경</label><input type="number" min="1" data-bld-cap="visionRadius" value="${toNum(caps.visionRadius, 5)}" /></div>` : ""}
            ${caps.useWall ? `<div class="ds-field"><label>성벽 내구 횟수(X회 충돌 파괴)</label><input type="number" min="1" data-bld-cap="wallDurabilityHits" value="${toNum(caps.wallDurabilityHits, 3)}" /></div>` : ""}
            ${caps.useBallista ? `<div class="ds-field"><label>석궁 피해량</label><input type="number" min="0" data-bld-cap="ballistaDamage" value="${toNum(caps.ballistaDamage, 15)}" /></div><div class="ds-field"><label>석궁 사거리</label><input type="number" min="1" data-bld-cap="ballistaRange" value="${toNum(caps.ballistaRange, 2)}" /></div>` : ""}
            ${caps.useSupply ? `<div class="ds-field"><label>보급 반경</label><input type="number" min="1" data-bld-cap="supplyRadius" value="${toNum(caps.supplyRadius, 2)}" /></div><label class="ds-check"><input type="checkbox" data-bld-cap-check="unlimitedMoveInRadius" ${caps.unlimitedMoveInRadius !== false ? "checked" : ""} /><span>반경 내 일차 이동 제한 해제</span></label>` : ""}
            ${caps.useHospital ? `<div class="ds-field"><label>병원 수용 병상 수</label><input type="number" min="1" data-bld-cap="hospitalCapacity" value="${toNum(caps.hospitalCapacity, 5)}" /></div><div class="ds-field"><label>병원 회복 턴 (기본 10)</label><input type="number" min="1" data-bld-cap="hospitalRecoveryTurns" value="${toNum(caps.hospitalRecoveryTurns, 10)}" /></div>` : ""}
            ${caps.useTunnel ? `<div class="ds-field"><label>땅굴 연결 태그</label><input type="text" data-bld-cap="tunnelLinkTag" value="${esc(caps.tunnelLinkTag || "")}" placeholder="예: north_line" /></div>` : ""}
            ${caps.useBarracks ? `<div class="ds-field"><label>훈련 가속 보너스</label><input type="number" min="0" data-bld-cap="trainingBonus" value="${toNum(caps.trainingBonus, 1)}" /></div>` : ""}
            ${caps.useSchool ? `<div class="ds-field"><label>학교 연구 보너스</label><input type="number" min="0" data-bld-cap="researchBonus" value="${toNum(caps.researchBonus, 1)}" /></div>` : ""}
            ${caps.useHarbor ? `<div class="ds-field"><label>항구 선석 수용</label><input type="number" min="0" data-bld-cap="navalDockCap" value="${toNum(caps.navalDockCap, 1)}" /></div>` : ""}
            ${caps.useWorkshop ? `<div class="ds-field"><label>제작소 슬롯 수</label><input type="number" min="0" data-bld-cap="craftingSlots" value="${toNum(caps.craftingSlots, 1)}" /></div>` : ""}
          </div>

          <div class="ds-field" style="margin-top:6px;">
            <label>설명</label>
            <textarea rows="2" data-bld-field="description" placeholder="예: 채굴 가능 지역에 설치하는 메인 금광산">${esc(b.description)}</textarea>
          </div>
          <div class="ds-row-inline" style="margin-top:10px; gap:8px; flex-wrap:wrap;">
            <button type="button" class="ds-btn ds-btn-primary" data-action="save-building">메인 건물 저장 &amp; 배포</button>
            <button type="button" class="ds-btn ds-btn-sm" data-action="clone-building-tiers">T1 → T2·T3 ×10 복제 배포</button>
            <button type="button" class="ds-btn ds-btn-sm" data-action="reset-building-draft">초기화</button>
          </div>
        </div>

        <div class="ds-panel">
          <h4 class="ds-panel-title">배포된 메인 건물 (${savedBuildings.length})</h4>
          <div class="ds-list">
            ${
              savedBuildings.length
                ? savedBuildings
                    .map(
                      (item) => `
                  <div class="ds-list-item">
                    <div>
                      <strong>${esc(item.name || item.type)}</strong>
                      <span class="ds-muted">(${esc(item.type)} · T${toNum(item.tier, 1)} · ${esc(cats[item.category]?.label || item.category || "커스텀")}${item.waterOnly ? " · 물전용" : ""})</span>
                      <div class="ds-muted">필요 인원 ${toNum(item.requiredWorkers)} · 건설 ${toNum(item.buildTurns, 1)}턴${item.productionRules?.length ? ` · 확률생산 ${item.productionRules.length}건` : ""}${item.upkeepRules?.length ? ` · 유지비 ${item.upkeepRules.length}건` : ""}${item.processingRecipes?.length ? ` · 가공 ${item.processingRecipes.length}건` : ""}</div>
                    </div>
                    <div class="ds-row-inline">
                      <button type="button" class="ds-btn ds-btn-sm" data-action="edit-building" data-id="${esc(item.type)}">수정</button>
                      <button type="button" class="ds-btn ds-btn-danger ds-btn-sm" data-action="delete-building" data-id="${esc(item.type)}">삭제</button>
                    </div>
                  </div>`
                    )
                    .join("")
                : `<div class="ds-muted">등록된 메인 건물이 없습니다. 위 블록 설계소에서 직접 만들어 배포하세요.</div>`
            }
          </div>
        </div>
      </div>

      <!-- 커스텀 인접 시너지 -->
      <div>
        <div class="ds-panel">
          <h4 class="ds-panel-title">인접 시너지 (히든 버프) 제작소 (catalog/synergies)</h4>
          <div class="ds-form-grid-sm">
            <div class="ds-field"><label>시너지 ID</label><input type="text" data-syn-field="id" value="${esc(s.id)}" /></div>
            <div class="ds-field"><label>시너지 이름</label><input type="text" data-syn-field="name" value="${esc(s.name)}" /></div>
            <div class="ds-field"><label>인접 태그 A</label><input type="text" data-syn-field="tagA" value="${esc(s.tagA)}" placeholder="예: industry" /></div>
            <div class="ds-field"><label>인접 태그 B</label><input type="text" data-syn-field="tagB" value="${esc(s.tagB)}" placeholder="예: military" /></div>
            <div class="ds-field"><label>효과 종류</label>
              <select data-syn-field="effectType">${renderSelectOptions("SYNERGY_EFFECTS", s.effectType)}</select>
            </div>
            <div class="ds-field"><label>배율 (예: 1.15)</label><input type="number" step="0.05" data-syn-field="multiplier" value="${s.multiplier}" /></div>
          </div>
          <div class="ds-field" style="margin-top:8px;">
            <label>설명</label>
            <textarea rows="2" data-syn-field="description">${esc(s.description)}</textarea>
          </div>
          <div class="ds-row-inline" style="margin-top:10px;">
            <button type="button" class="ds-btn ds-btn-primary" data-action="save-synergy">시너지 DB 저장 &amp; 훅 반영</button>
          </div>
        </div>

        <div class="ds-panel">
          <h4 class="ds-panel-title">배포된 커스텀 시너지 (${savedSynergies.length})</h4>
          <div class="ds-list">
            ${
              savedSynergies.length
                ? savedSynergies
                    .map(
                      (item) => `
                  <div class="ds-list-item">
                    <div>
                      <span class="synergy-badge">${esc(item.tagA)} + ${esc(item.tagB)}</span>
                      <strong style="margin-left:6px;">${esc(item.name || item.id)}</strong>
                      <div class="ds-muted">${esc(item.effectType)} × ${toNum(item.multiplier, 1)} · ${esc(item.description || "")}</div>
                    </div>
                    <div class="ds-row-inline">
                      <button type="button" class="ds-btn ds-btn-sm" data-action="edit-synergy" data-id="${esc(item.id)}">수정</button>
                      <button type="button" class="ds-btn ds-btn-danger ds-btn-sm" data-action="delete-synergy" data-id="${esc(item.id)}">삭제</button>
                    </div>
                  </div>`
                    )
                    .join("")
                : `<div class="ds-muted">저장된 커스텀 시너지가 없습니다.</div>`
            }
          </div>
        </div>
      </div>
    </div>
  `;
}

// ============================================================================
// 10. 서브 탭 3: 선박 & 커스텀 자원 제작소
// ============================================================================

function renderSubTabShipsRes() {
  const sh = uiState.draftShip;
  const rs = uiState.draftResource;
  const savedShips = Object.values(catalogState.ships || {});
  const savedRes = Object.values(catalogState.resources || {});

  return `
    <div class="ds-grid-eq">
      <!-- 커스텀 선박 -->
      <div>
        <div class="ds-panel">
          <h4 class="ds-panel-title">커스텀 선박 제작소 (catalog/ships)</h4>
          <div class="ds-form-grid-sm">
            <div class="ds-field"><label>선박 타입 ID (type)</label><input type="text" data-ship-field="type" value="${esc(sh.type)}" /></div>
            <div class="ds-field"><label>선박 이름</label><input type="text" data-ship-field="name" value="${esc(sh.name)}" /></div>
            <div class="ds-field"><label>건조비 (황금)</label><input type="number" min="0" data-ship-field="costGold" value="${sh.costGold}" /></div>
            <div class="ds-field"><label>건조비 (재료)</label><input type="number" min="0" data-ship-field="costMaterials" value="${sh.costMaterials}" /></div>
            <div class="ds-field"><label>최대 HP (maxHp)</label><input type="number" min="1" data-ship-field="maxHp" value="${sh.maxHp}" /></div>
            <div class="ds-field"><label>수송 정원 (capacity)</label><input type="number" min="0" data-ship-field="capacity" value="${sh.capacity}" /></div>
          </div>
          <div class="ds-field" style="margin-top:8px;">
            <label>설명</label>
            <textarea rows="2" data-ship-field="description">${esc(sh.description)}</textarea>
          </div>
          <div class="ds-row-inline" style="margin-top:10px;">
            <button type="button" class="ds-btn ds-btn-primary" data-action="save-ship">선박 DB 저장 &amp; 배포</button>
          </div>
        </div>

        <div class="ds-panel">
          <h4 class="ds-panel-title">배포된 커스텀 선박 (${savedShips.length})</h4>
          <div class="ds-list">
            ${
              savedShips.length
                ? savedShips
                    .map(
                      (item) => `
                  <div class="ds-list-item">
                    <div>
                      <strong>${esc(item.name || item.type)}</strong> <span class="ds-muted">(${esc(item.type)})</span>
                      <div class="ds-muted">HP ${toNum(item.maxHp)} · 정원 ${toNum(item.capacity)} · 비용 ${toNum(item.cost?.gold)}G / ${toNum(item.cost?.materials)}재</div>
                    </div>
                    <div class="ds-row-inline">
                      <button type="button" class="ds-btn ds-btn-sm" data-action="edit-ship" data-id="${esc(item.type)}">수정</button>
                      <button type="button" class="ds-btn ds-btn-danger ds-btn-sm" data-action="delete-ship" data-id="${esc(item.type)}">삭제</button>
                    </div>
                  </div>`
                    )
                    .join("")
                : `<div class="ds-muted">저장된 커스텀 선박이 없습니다.</div>`
            }
          </div>
        </div>
      </div>

      <!-- 커스텀 자원 -->
      <div>
        <div class="ds-panel">
          <h4 class="ds-panel-title">커스텀 자원 제작소 (catalog/resources)</h4>
          <div class="ds-form-grid-sm">
            <div class="ds-field"><label>자원 ID</label><input type="text" data-res-field="id" value="${esc(rs.id)}" /></div>
            <div class="ds-field"><label>자원 이름</label><input type="text" data-res-field="name" value="${esc(rs.name)}" /></div>
            <div class="ds-field"><label>계열 (category)</label>
              <select data-res-field="category">
                <option value="metal" ${rs.category === "metal" ? "selected" : ""}>금속 (metal)</option>
                <option value="mineral" ${rs.category === "mineral" ? "selected" : ""}>광물 (mineral)</option>
                <option value="organic" ${rs.category === "organic" ? "selected" : ""}>유기물 (organic)</option>
                <option value="energy" ${rs.category === "energy" ? "selected" : ""}>에너지 (energy)</option>
                <option value="relic" ${rs.category === "relic" ? "selected" : ""}>유물/특수 (relic)</option>
              </select>
            </div>
            <div class="ds-field"><label>티어 (1~5)</label><input type="number" min="1" max="5" data-res-field="tier" value="${rs.tier}" /></div>
            <div class="ds-field"><label>기준가 (basePrice)</label><input type="number" min="1" data-res-field="basePrice" value="${rs.basePrice}" /></div>
            <div class="ds-field"><label>가공비 (craftGold)</label><input type="number" min="0" data-res-field="craftGold" value="${rs.craftGold}" /></div>
          </div>
          <div class="ds-field" style="margin-top:8px;">
            <label>설명</label>
            <textarea rows="2" data-res-field="description">${esc(rs.description)}</textarea>
          </div>
          <div class="ds-row-inline" style="margin-top:10px;">
            <button type="button" class="ds-btn ds-btn-primary" data-action="save-resource">자원 DB 저장 &amp; 배포</button>
          </div>
        </div>

        <div class="ds-panel">
          <h4 class="ds-panel-title">배포된 커스텀 자원 (${savedRes.length})</h4>
          <div class="ds-list">
            ${
              savedRes.length
                ? savedRes
                    .map(
                      (item) => `
                  <div class="ds-list-item">
                    <div>
                      <strong>${esc(item.name || item.id)}</strong> <span class="ds-muted">(${esc(item.id)} · T${toNum(item.tier, 1)})</span>
                      <div class="ds-muted">${esc(item.category || "-")} · 기준가 ${toNum(item.basePrice)}G · 가공비 ${toNum(item.craftGold)}G</div>
                    </div>
                    <div class="ds-row-inline">
                      <button type="button" class="ds-btn ds-btn-sm" data-action="edit-resource" data-id="${esc(item.id)}">수정</button>
                      <button type="button" class="ds-btn ds-btn-danger ds-btn-sm" data-action="delete-resource" data-id="${esc(item.id)}">삭제</button>
                    </div>
                  </div>`
                    )
                    .join("")
                : `<div class="ds-muted">저장된 커스텀 자원이 없습니다.</div>`
            }
          </div>
        </div>
      </div>
    </div>
  `;
}

// ============================================================================
// 11. 서브 탭 4: 전술 카드 & RuleEngine v2 시뮬레이터
// ============================================================================

function resolveSimCard() {
  const key = uiState.sim.sourceKey;
  if (key === "__draft__") return normalizeCardSafe(ensureDraftCard());
  if (key.startsWith("custom:")) {
    const id = key.slice("custom:".length);
    if (catalogState.cards[id]) return normalizeCardSafe(catalogState.cards[id]);
  }
  if (key.startsWith("preset:")) {
    const idx = Number(key.slice("preset:".length));
    const presets = getPresetCardsList();
    if (presets[idx]) return normalizeCardSafe(presets[idx]);
  }
  return normalizeCardSafe(ensureDraftCard());
}

function renderSubTabSimulator() {
  const sim = uiState.sim;
  const presets = getPresetCardsList();
  const savedCards = Object.values(catalogState.cards || {});
  const activeCard = resolveSimCard();
  const immunities = getConstOptions("IMMUNITY_KEYS");

  const cardOptions = [
    `<option value="__draft__" ${sim.sourceKey === "__draft__" ? "selected" : ""}>[편집 중] ${esc(ensureDraftCard().name)}</option>`,
    ...savedCards.map(
      (c) =>
        `<option value="custom:${esc(c.templateId)}" ${sim.sourceKey === `custom:${c.templateId}` ? "selected" : ""}>[커스텀] ${esc(c.name)} (${esc(c.templateId)})</option>`
    ),
    ...presets.map(
      (p, i) =>
        `<option value="preset:${i}" ${sim.sourceKey === `preset:${i}` ? "selected" : ""}>[프리셋] ${esc(p.name)} (${esc(p.unitClass)})</option>`
    ),
  ].join("");

  const actionOptions = [
    `<option value="__basic__" ${sim.actionKey === "__basic__" ? "selected" : ""}>기본 공격 (${esc(activeCard.basicAttack.delivery)} / ${esc(activeCard.basicAttack.judgment)})</option>`,
    ...(activeCard.skills || []).map(
      (sk, i) =>
        `<option value="skill:${i}" ${sim.actionKey === `skill:${i}` ? "selected" : ""}>스킬 #${i + 1}: ${esc(sk.name)} [${esc(sk.kind)}]</option>`
    ),
  ].join("");

  return `
    <div class="ds-grid-eq">
      <div class="ds-panel">
        <h4 class="ds-panel-title">시뮬레이션 대상 &amp; 방어자 / 환경 설정</h4>
        <div class="ds-form-grid-sm">
          <div class="ds-field" style="grid-column:span 2;"><label>시뮬레이션 카드</label>
            <select data-sim-field="sourceKey" data-rerender="1">${cardOptions}</select>
          </div>
          <div class="ds-field" style="grid-column:span 2;"><label>실행 행동 (기본공격 / 스킬)</label>
            <select data-sim-field="actionKey">${actionOptions}</select>
          </div>
          <div class="ds-field"><label>방어자 HP</label><input type="number" min="1" data-sim-field="defHp" value="${sim.defHp}" /></div>
          <div class="ds-field"><label>방어자 최대 HP</label><input type="number" min="1" data-sim-field="defMaxHp" value="${sim.defMaxHp}" /></div>
          <div class="ds-field"><label>방어자 방어(실드)</label><input type="number" min="0" data-sim-field="defArmor" value="${sim.defArmor}" /></div>
          <div class="ds-field"><label>방어자 최대 방어</label><input type="number" min="0" data-sim-field="defMaxArmor" value="${sim.defMaxArmor}" /></div>
          <div class="ds-field"><label>방어자 저항 (%)</label><input type="number" min="0" max="95" data-sim-field="defResistPct" value="${sim.defResistPct}" /></div>
          <div class="ds-field"><label>방어자 방사능 (0~100)</label><input type="number" min="0" max="100" data-sim-field="defRadiation" value="${sim.defRadiation}" /></div>
          <div class="ds-field"><label>방어자 분류</label>
            <select data-sim-field="defClass">${renderSelectOptions("UNIT_CLASSES", sim.defClass)}</select>
          </div>
          <div class="ds-field"><label>지형 고도</label>
            <select data-sim-field="terrainHeight">${renderSelectOptions("TERRAIN_HEIGHT", sim.terrainHeight)}</select>
          </div>
          <div class="ds-field"><label>현재 턴</label><input type="number" min="1" data-sim-field="turn" value="${sim.turn}" /></div>
          <div class="ds-field"><label>주변 아군 수</label><input type="number" min="0" data-sim-field="nearbyAllies" value="${sim.nearbyAllies}" /></div>
          <div class="ds-field"><label>주변 적군 수</label><input type="number" min="0" data-sim-field="nearbyEnemies" value="${sim.nearbyEnemies}" /></div>
          <div class="ds-field"><label>공격자 HP (%)</label><input type="number" min="1" max="100" data-sim-field="attackerHpPct" value="${sim.attackerHpPct}" /></div>
          <div class="ds-field"><label>RNG 시드</label><input type="text" data-sim-field="rngSeed" value="${esc(sim.rngSeed)}" /></div>
        </div>

        <div style="margin-top:8px;">
          <span class="ds-muted">방어자 면역 체크:</span>
          <div class="ds-checks">
            ${immunities
              .map(
                (im) => `
              <label class="ds-check">
                <input type="checkbox" data-sim-immunity="${esc(im.id)}" ${sim.defImmunities.includes(im.id) ? "checked" : ""} />
                <span>${esc(im.label)}</span>
              </label>`
              )
              .join("")}
          </div>
        </div>

        <div class="ds-row-inline" style="margin-top:10px;">
          <button type="button" class="ds-btn ds-btn-primary" data-action="run-sim-1">1회 시뮬레이션 실행</button>
          <button type="button" class="ds-btn ds-btn-success" data-action="run-sim-10">10회 통계 시뮬레이션</button>
          <button type="button" class="ds-btn" data-action="clear-sim-logs">로그 지우기</button>
        </div>
      </div>

      <div class="ds-panel">
        <h4 class="ds-panel-title">RuleEngine v2 &amp; 파이프라인 실행 로그</h4>
        <div class="ds-logbox">${esc(sim.logs.length ? sim.logs.join("\n") : "시뮬레이션 버튼을 눌러 결과를 확인하세요.")}</div>
      </div>
    </div>
  `;
}

function executeSimulation(runs = 1) {
  const schema = getCardSchema();
  const ruleEngine = getRuleEngine();
  const core = getCore();
  const sim = uiState.sim;
  const card = resolveSimCard();
  const rng = createSeededRng(sim.rngSeed);

  const isBasic = sim.actionKey === "__basic__";
  const skillIdx = isBasic ? -1 : Number(sim.actionKey.replace("skill:", ""));
  const selectedSkill = !isBasic && card.skills[skillIdx] ? card.skills[skillIdx] : null;
  const actionObj = selectedSkill || {
    id: "basicAttack",
    name: "기본 공격",
    kind: "active",
    ...card.basicAttack,
    conditions: [],
  };

  const winRate = typeof core?.getWinRate === "function" ? toNum(core.getWinRate(), 50) : 50;
  const out = [];
  out.push(`=== [시뮬레이션 ${runs}회] ${card.name} -> ${actionObj.name} (Seed: ${sim.rngSeed}) ===`);

  // 지형 이동 가능 여부 체크
  if (typeof schema?.canMoveOnTerrain === "function") {
    const canMove = schema.canMoveOnTerrain(card.moveTrait, sim.terrainHeight);
    out.push(`지형 이동 판정 (${card.moveTrait} @ ${sim.terrainHeight}): ${canMove ? "이동 가능" : "이동 불가"}`);
  }

  let totalDmgSum = 0;
  let totalHealSum = 0;
  let minDmg = Infinity;
  let maxDmg = 0;
  let condPassCount = 0;
  let procCount = 0;

  for (let r = 1; r <= runs; r++) {
    const roll = rng();
    const attacker = {
      ...deepClone(card),
      hp: Math.round((card.stats.hp * clamp(toNum(sim.attackerHpPct, 100), 1, 100)) / 100),
      maxHp: card.stats.hp,
      atk: card.stats.atk,
      def: card.stats.def,
      speed: card.stats.speed,
    };
    const defender = {
      name: "시뮬레이션 방어자",
      unitClass: sim.defClass,
      hp: toNum(sim.defHp, 200),
      maxHp: toNum(sim.defMaxHp, 200),
      armor: toNum(sim.defArmor, 0),
      maxArmor: toNum(sim.defMaxArmor, 0),
      resistPct: clamp(toNum(sim.defResistPct, 0), 0, 95),
      radiation: clamp(toNum(sim.defRadiation, 0), 0, 100),
      immunities: [...sim.defImmunities],
      stats: { hp: toNum(sim.defHp, 200), def: 10 },
    };

    const context = {
      attacker,
      defender,
      target: defender,
      terrain: sim.terrainHeight,
      terrainHeight: sim.terrainHeight,
      turn: toNum(sim.turn, 1),
      nearbyAllies: toNum(sim.nearbyAllies, 0),
      nearbyEnemies: toNum(sim.nearbyEnemies, 0),
      winRate,
      rngRoll: roll,
    };

    // 1) 조건 평가
    let condOk = true;
    if (selectedSkill && selectedSkill.conditions?.length && typeof schema?.evaluateConditions === "function") {
      try {
        const res = schema.evaluateConditions(selectedSkill.conditions, context);
        condOk = typeof res === "boolean" ? res : Boolean(res?.ok ?? res?.passed ?? true);
      } catch (e) {
        out.push(`[#${r}] 조건 평가 오류: ${e.message}`);
      }
    }
    if (condOk) condPassCount++;

    // 2) RuleEngine v2 평가
    let engineRes = null;
    if (ruleEngine) {
      try {
        if (typeof ruleEngine.evaluateSkill === "function") {
          engineRes = ruleEngine.evaluateSkill(actionObj, context);
        } else if (typeof ruleEngine.evaluate === "function") {
          engineRes = ruleEngine.evaluate(actionObj, context);
        } else if (typeof ruleEngine.execute === "function") {
          engineRes = ruleEngine.execute(actionObj, context);
        } else if (typeof ruleEngine.run === "function") {
          engineRes = ruleEngine.run(actionObj, context);
        }
      } catch (e) {
        out.push(`[#${r}] RuleEngine 오류: ${e.message}`);
      }
    }

    // 3) 피해 / 치유 / 부활 파이프라인
    let runDmg = 0;
    let runHeal = 0;
    const effectSummaries = [];

    if (isBasic && card.basicAttack.delivery !== "status_only" && !card.basicAttack.delivery.includes("heal")) {
      if (typeof schema?.calculateDamagePipeline === "function") {
        const dmgRes = schema.calculateDamagePipeline({
          attacker,
          defender,
          skill: actionObj,
          effect: {
            effectType: "damage",
            amount: card.basicAttack.damage,
            damage: card.basicAttack.damage,
            scalePct: card.basicAttack.damageScalePct,
            damageScalePct: card.basicAttack.damageScalePct,
            hits: card.basicAttack.hits,
            pierce: card.basicAttack.pierce,
          },
          terrain: sim.terrainHeight,
          rngRoll: roll,
          context,
        });
        const hpDmg = toNum(dmgRes?.finalHpDamage ?? dmgRes?.totalDamage ?? dmgRes?.finalDamage ?? dmgRes?.damage ?? 0, 0);
        const armDmg = toNum(dmgRes?.armorDamage, 0);
        const finalDmg = hpDmg + armDmg;
        runDmg += finalDmg;
        effectSummaries.push(`기본공격 피해=${finalDmg} (HP:${hpDmg} / 실드:${armDmg})`);
      }
    } else if (isBasic && card.basicAttack.delivery.includes("heal")) {
      if (typeof schema?.calculateHealPipeline === "function") {
        const baseHeal = Math.round(card.basicAttack.damage + (attacker.atk * card.basicAttack.damageScalePct) / 100);
        const healRes = schema.calculateHealPipeline({
          healer: attacker,
          target: defender,
          baseHeal,
          ignoreRadiation: false,
        });
        const finalHeal = toNum(healRes?.finalHeal ?? healRes?.heal ?? healRes, 0);
        runHeal += finalHeal;
        effectSummaries.push(`기본치유=${finalHeal}`);
      }
    }

    for (const ef of actionObj.effects || []) {
      const procRoll = rng() * 100;
      const triggered = procRoll <= clamp(toNum(ef.chancePct, 100), 1, 100);
      if (!triggered) {
        effectSummaries.push(`${ef.effectType}(미발동 ${procRoll.toFixed(1)}%>${ef.chancePct}%)`);
        continue;
      }
      procCount++;

      if (ef.effectType === "damage" && typeof schema?.calculateDamagePipeline === "function") {
        const dmgRes = schema.calculateDamagePipeline({
          attacker,
          defender,
          skill: actionObj,
          effect: ef,
          terrain: sim.terrainHeight,
          rngRoll: roll,
          context,
        });
        const hpD = toNum(dmgRes?.finalHpDamage ?? dmgRes?.totalDamage ?? dmgRes?.finalDamage ?? dmgRes?.damage ?? 0, 0);
        const armD = toNum(dmgRes?.armorDamage, 0);
        const d = hpD + armD;
        runDmg += d;
        effectSummaries.push(`damage=${d}(HP:${hpD}/실드:${armD})`);
      } else if (ef.effectType === "heal" && typeof schema?.calculateHealPipeline === "function") {
        const baseHeal = Math.round(toNum(ef.amount, 0) + (attacker.atk * toNum(ef.scalePct, 0)) / 100);
        const healRes = schema.calculateHealPipeline({
          healer: attacker,
          target: defender,
          baseHeal,
          ignoreRadiation: Boolean(ef.ignoreRadiation),
        });
        const h = toNum(healRes?.finalHeal ?? healRes?.heal ?? healRes, 0);
        runHeal += h;
        effectSummaries.push(`heal=${h}`);
      } else if (ef.effectType === "revive" && typeof schema?.canUnitRevive === "function") {
        const revRes = schema.canUnitRevive(defender, ef);
        const revOk = typeof revRes === "object" && revRes !== null ? Boolean(revRes.allowed) : Boolean(revRes);
        effectSummaries.push(`revive(${revOk ? `가능 ${ef.reviveHpPct}%` : revRes?.reason || "방사능 임계치로 불가"})`);
      } else {
        effectSummaries.push(`${ef.effectType}(발동)`);
      }
    }

    totalDmgSum += runDmg;
    totalHealSum += runHeal;
    if (runDmg < minDmg) minDmg = runDmg;
    if (runDmg > maxDmg) maxDmg = runDmg;

    if (runs === 1) {
      out.push(`RNG 롤: ${(roll * 100).toFixed(2)}% | 조건 통과: ${condOk ? "YES" : "NO"}`);
      out.push(`총 피해: ${runDmg} | 총 치유: ${runHeal}`);
      if (effectSummaries.length) out.push(`세부 효과: ${effectSummaries.join(" / ")}`);
      if (engineRes) {
        try {
          out.push(`RuleEngine 반환: ${JSON.stringify(engineRes)}`);
        } catch {
          out.push("RuleEngine 반환: [객체]");
        }
      }
    }
  }

  if (runs > 1) {
    out.push(`조건 통과율: ${condPassCount}/${runs} (${((condPassCount / runs) * 100).toFixed(1)}%)`);
    out.push(`평균 피해: ${(totalDmgSum / runs).toFixed(1)} (최소 ${minDmg === Infinity ? 0 : minDmg} ~ 최대 ${maxDmg})`);
    out.push(`평균 치유: ${(totalHealSum / runs).toFixed(1)} | 누적 효과 발동 횟수: ${procCount}회`);
  }

  uiState.sim.logs = [...out, "", ...uiState.sim.logs].slice(0, 120);
  renderDevStudio();
}

// ============================================================================
// 12. 서브 탭 5: 서버 운영 & DEV 샌드박스
// ============================================================================

function renderSubTabOps() {
  const core = getCore();
  const appVer = core?.APP_VERSION ?? "unknown";
  const latestVer = core?.state?.latestVersion ?? "unknown";
  const verInput = uiState.ops.latestVersionInput || String(latestVer);
  const playerJson = uiState.ops.playerJsonCache || JSON.stringify(core?.getPlayer?.() || {}, null, 2);

  return `
    <div class="ds-grid-eq">
      <div>
        <div class="ds-panel">
          <h4 class="ds-panel-title">서버 버전 제어 (system/latestVersion)</h4>
          <div class="ds-muted" style="margin-bottom:8px;">
            현재 클라이언트 APP_VERSION: <strong>${esc(appVer)}</strong> · DB latestVersion: <strong>${esc(latestVer)}</strong>
          </div>
          <div class="ds-row-inline">
            <input type="text" id="ds-ops-ver-input" style="flex:1;background:#0d1118;color:#f1f5f9;border:1px solid #2d384c;padding:5px 8px;border-radius:4px;"
              value="${esc(verInput)}" />
            <button type="button" class="ds-btn ds-btn-primary" data-action="ops-set-version">버전 적용</button>
            <button type="button" class="ds-btn" data-action="ops-restore-version">현재 버전으로 복구</button>
          </div>
        </div>

        <div class="ds-panel">
          <h4 class="ds-panel-title">DEV 테스트 즉시 지급 (슬래시 경로 안전 패치)</h4>
          <div class="ds-row-inline" style="gap:8px;">
            <button type="button" class="ds-btn ds-btn-success" data-action="ops-grant-gold">황금 +5,000</button>
            <button type="button" class="ds-btn ds-btn-success" data-action="ops-grant-food">식량 +2,000</button>
            <button type="button" class="ds-btn ds-btn-success" data-action="ops-grant-materials">기본 재료 +200</button>
            <button type="button" class="ds-btn ds-btn-primary" data-action="ops-grant-citizens">본진 시민 +50 (world/tileCitizens)</button>
            <button type="button" class="ds-btn ds-btn-warn" data-action="ops-unlock-scouts">턴 이동 잠금 해제 (world/scouts)</button>
            <button type="button" class="ds-btn ds-btn-primary" data-action="ops-grant-presets">샘플 프리셋 카드 4종 일괄 지급</button>
          </div>
          <hr class="ds-divider" />
          <button type="button" class="ds-btn" data-action="ops-resync-catalogs">전 서버 카탈로그 수동 재동기화</button>
        </div>
      </div>

      <div class="ds-panel">
        <div class="ds-panel-title">
          <span>GameCore.getPlayer() 읽기 전용 JSON 뷰어</span>
          <div class="ds-row-inline">
            <button type="button" class="ds-btn ds-btn-sm" data-action="ops-refresh-player">새로고침</button>
            <button type="button" class="ds-btn ds-btn-sm" data-action="ops-copy-player">복사</button>
          </div>
        </div>
        <textarea readonly class="ds-json-box" style="min-height:360px;">${esc(playerJson)}</textarea>
      </div>
    </div>
  `;
}

// ============================================================================
// 13. 메인 렌더러
// ============================================================================

function renderDevStudio() {
  const container = uiState.container || document.getElementById("module-dev");
  if (!container) return;
  uiState.container = container;
  injectDevStudioStyles();

  const core = getCore();
  if (!core?.state?.isDev) {
    container.innerHTML = `
      <div class="ds-wrap">
        <div class="ds-auth-box">
          <h3 style="margin:0 0 8px 0;color:#f8fafc;">DEV 관리자 인증이 필요합니다</h3>
          <p class="ds-muted" style="margin:0;">일반 유저 모드에서는 전 서버 카탈로그 동기화만 백그라운드에서 자동 작동합니다.</p>
        </div>
      </div>
    `;
    return;
  }

  const tabs = [
    { id: "cards", label: "1. 전투 카드 · 스킬 제작소" },
    { id: "buildings", label: "2. 메인 건물 설계소 & 시너지" },
    { id: "ships_res", label: "3. 선박 & 커스텀 자원" },
    { id: "simulator", label: "4. 전투 시뮬레이터" },
    { id: "ops", label: "5. 서버 운영 & DEV 샌드박스" },
  ];

  let bodyHtml = "";
  if (uiState.activeSubTab === "cards") bodyHtml = renderSubTabCards();
  else if (uiState.activeSubTab === "buildings") bodyHtml = renderSubTabBuildings();
  else if (uiState.activeSubTab === "ships_res") bodyHtml = renderSubTabShipsRes();
  else if (uiState.activeSubTab === "simulator") bodyHtml = renderSubTabSimulator();
  else if (uiState.activeSubTab === "ops") bodyHtml = renderSubTabOps();

  container.innerHTML = `
    <div class="ds-wrap">
      <div class="ds-subtabs">
        ${tabs
          .map(
            (t) =>
              `<button type="button" class="ds-subtab ${uiState.activeSubTab === t.id ? "active" : ""}" data-action="switch-subtab" data-tab="${t.id}">${esc(t.label)}</button>`
          )
          .join("")}
        <button type="button" class="ds-subtab" style="margin-left:auto;border-color:#0284c7;color:#7dd3fc;" data-action="open-guide">❓ 기능·블록 설명서</button>
      </div>
      ${bodyHtml}
    </div>
  `;
}

// ============================================================================
// 14. 효과 객체 경로 해석 및 입력/클릭 이벤트 위임
// ============================================================================

function resolveEffectByScope(scope, path) {
  const card = ensureDraftCard();
  if (scope === "ba_effect") {
    return card.basicAttack.effects[Number(path)] || null;
  }
  const [skIdx, efIdx] = String(path).split(".").map(Number);
  const sk = card.skills[skIdx];
  if (!sk) return null;
  if (scope === "skill_effect") return sk.effects[efIdx] || null;
  if (scope === "after_effect") return sk.afterEffects[efIdx] || null;
  return null;
}

function setNestedField(obj, fieldPath, value) {
  const parts = fieldPath.split(".");
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i];
    if (!cur[k] || typeof cur[k] !== "object") cur[k] = {};
    cur = cur[k];
  }
  cur[parts[parts.length - 1]] = value;
}

function resizeImageFileToDataUrl(file, maxDim = 256) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("파일 읽기 실패"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("이미지 디코딩 실패"));
      img.onload = () => {
        let w = img.width;
        let h = img.height;
        if (w > maxDim || h > maxDim) {
          const ratio = Math.min(maxDim / w, maxDim / h);
          w = Math.max(1, Math.round(w * ratio));
          h = Math.max(1, Math.round(h * ratio));
        }
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.imageSmoothingEnabled = !ensureDraftCard().pixelArt;
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/png"));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function handleDevInputOrChange(e) {
  const el = e.target;
  if (!el) return;
  const isChange = e.type === "change";

  // 1) 로컬 PNG 업로드
  if (isChange && el.id === "ds-card-image-file" && el.files?.[0]) {
    resizeImageFileToDataUrl(el.files[0], 256)
      .then((dataUrl) => {
        const card = ensureDraftCard();
        card.imageUrl = dataUrl;
        const urlInput = uiState.container?.querySelector("#ds-card-image-url");
        if (urlInput) urlInput.value = dataUrl;
        updateCardPreviewOnly();
        toast("이미지 256×256 리사이즈 완료", "success");
      })
      .catch((err) => toast(`이미지 업로드 실패: ${err.message}`, "error"));
    return;
  }

  // 새 장비 입력창
  if (el.id === "ds-new-equip-input") {
    uiState.newEquipInput = el.value;
    return;
  }
  if (el.id === "ds-json-textarea") {
    uiState.jsonBuffer = el.value;
    return;
  }
  if (el.id === "ds-ops-ver-input") {
    uiState.ops.latestVersionInput = el.value;
    return;
  }

  const card = ensureDraftCard();
  const val = el.type === "number" ? toNum(el.value, 0) : el.value;

  // 2) 카드 기본/스탯 필드
  if (el.dataset.cardField) {
    const field = el.dataset.cardField;
    const prevMaxAmmo = toNum(card.maxAmmo, 0);
    const prevMaxDur = toNum(card.maxDurability, 0);
    setNestedField(card, field, val);
    if (field === "stats.hp") {
      const nextHp = Math.max(1, Math.round(val));
      card.stats.hp = nextHp;
      card.stats.maxHp = nextHp;
    }
    if (field === "resistPct") card.resistPct = clamp(val, 0, 95);
    if (field === "rarity") card.grade = val;
    if (field === "armor" && val > toNum(card.maxArmor, 0)) {
      card.maxArmor = Math.max(0, val);
      const maxArmorEl = uiState.container?.querySelector('input[data-card-field="maxArmor"]');
      if (maxArmorEl) maxArmorEl.value = String(card.maxArmor);
    }
    if (field === "maxAmmo" && toNum(card.ammo, 0) === prevMaxAmmo) {
      card.ammo = Math.max(0, val);
      const ammoEl = uiState.container?.querySelector('input[data-card-field="ammo"]');
      if (ammoEl) ammoEl.value = String(card.ammo);
    }
    if (field === "maxDurability" && toNum(card.durability, 0) === prevMaxDur) {
      card.durability = Math.max(0, val);
      const durEl = uiState.container?.querySelector('input[data-card-field="durability"]');
      if (durEl) durEl.value = String(card.durability);
    }
    updateCardPreviewOnly();
    if (isChange && el.dataset.rerender === "1") renderDevStudio();
    return;
  }
  if (el.dataset.cardCheck === "isSubCard") {
    card.isSubCard = el.checked;
    card.noRecruit = el.checked;
    if (el.dataset.rerender === "1") renderDevStudio();
    return;
  }
  if (el.dataset.cardCheck) {
    const field = el.dataset.cardCheck;
    setNestedField(card, field, el.checked);
    if (field === "useAmmo" && el.checked && toNum(card.maxAmmo, 0) === 0) {
      card.maxAmmo = 6;
      card.ammo = 6;
    }
    if (field === "useDurability" && el.checked && toNum(card.maxDurability, 0) === 0) {
      card.maxDurability = 10;
      card.durability = 10;
    }
    if (field === "useEnergy" && el.checked && toNum(card.maxEnergy, 0) === 0) {
      card.maxEnergy = 5;
      card.energy = 0;
    }
    updateCardPreviewOnly();
    if (el.dataset.rerender === "1") renderDevStudio();
    return;
  }
  if (el.dataset.cardImmunity) {
    const key = el.dataset.cardImmunity;
    const set = new Set(card.immunities || []);
    if (el.checked) set.add(key);
    else set.delete(key);
    card.immunities = [...set];
    updateCardPreviewOnly();
    return;
  }

  // 3) 기본 공격 필드
  if (el.dataset.baCheck) {
    const field = el.dataset.baCheck;
    card.basicAttack[field] = el.checked;
    if (field === "useAmmo") {
      card.basicAttack.ammoCost = el.checked ? Math.max(1, toNum(card.basicAttack.ammoCost, 1)) : 0;
    }
    if (field === "useDurability") {
      card.basicAttack.durabilityCost = el.checked ? Math.max(1, toNum(card.basicAttack.durabilityCost, 1)) : 0;
    }
    if (field === "useEnergy") {
      card.basicAttack.energyCost = el.checked ? Math.max(1, toNum(card.basicAttack.energyCost, 1)) : 0;
    }
    updateCardPreviewOnly();
    if (el.dataset.rerender === "1") renderDevStudio();
    return;
  }
  if (el.dataset.baField) {
    card.basicAttack[el.dataset.baField] = val;
    updateCardPreviewOnly();
    return;
  }

  // 4) 관통 7종 체크박스 (기본공격 / 스킬 / 효과)
  if (el.dataset.bindPierce) {
    const scope = el.dataset.bindPierce;
    const flag = el.dataset.flag;
    const path = el.dataset.path;
    if (scope === "basicAttack") {
      card.basicAttack.pierce[flag] = el.checked;
    } else if (scope === "skill") {
      const sk = card.skills[Number(path)];
      if (sk) sk.pierce[flag] = el.checked;
    } else {
      const ef = resolveEffectByScope(scope, path);
      if (ef) {
        ef.pierce = ef.pierce || {};
        ef.pierce[flag] = el.checked;
      }
    }
    return;
  }

  // 5) 스킬 기본 필드
  if (el.dataset.skillCheck) {
    const sk = card.skills[Number(el.dataset.idx)];
    if (sk) {
      const field = el.dataset.skillCheck;
      sk[field] = el.checked;
      if (field === "useAmmo") {
        sk.ammoCost = el.checked ? Math.max(1, toNum(sk.ammoCost, 1)) : 0;
      }
      if (field === "useDurability") {
        sk.durabilityCost = el.checked ? Math.max(1, toNum(sk.durabilityCost, 1)) : 0;
      }
      if (field === "useEnergy") {
        sk.energyCost = el.checked ? Math.max(1, toNum(sk.energyCost, 1)) : 0;
      }
      updateCardPreviewOnly();
      if (el.dataset.rerender === "1") renderDevStudio();
    }
    return;
  }
  if (el.dataset.skillField) {
    const sk = card.skills[Number(el.dataset.idx)];
    if (sk) {
      sk[el.dataset.skillField] = val;
      updateCardPreviewOnly();
      if (isChange && el.dataset.rerender === "1") renderDevStudio();
    }
    return;
  }
  if (el.dataset.sdCheck) {
    const sk = card.skills[Number(el.dataset.idx)];
    if (sk) {
      if (!sk.selfDebuff || typeof sk.selfDebuff !== "object") sk.selfDebuff = normalizeSelfDebuffSafe({});
      sk.selfDebuff[el.dataset.sdCheck] = el.checked;
      updateCardPreviewOnly();
      if (el.dataset.rerender === "1") renderDevStudio();
    }
    return;
  }
  if (el.dataset.sdField) {
    const sk = card.skills[Number(el.dataset.idx)];
    if (sk) {
      if (!sk.selfDebuff || typeof sk.selfDebuff !== "object") sk.selfDebuff = normalizeSelfDebuffSafe({});
      sk.selfDebuff[el.dataset.sdField] = val;
      updateCardPreviewOnly();
      if (isChange && el.dataset.rerender === "1") renderDevStudio();
    }
    return;
  }

  // 6) 턴마다 변경되는 사항
  if (el.dataset.ptField) {
    const [skIdx, ptIdx] = el.dataset.path.split(".").map(Number);
    const pt = card.skills[skIdx]?.perTurnChanges?.[ptIdx];
    if (pt) pt[el.dataset.ptField] = val;
    return;
  }

  // 7) 조건 필드
  if (el.dataset.condField) {
    const [skIdx, cIdx] = el.dataset.path.split(".").map(Number);
    const cond = card.skills[skIdx]?.conditions?.[cIdx];
    if (cond) {
      cond[el.dataset.condField] = val;
      if (isChange && el.dataset.rerender === "1") {
        card.skills[skIdx].conditions[cIdx] = normalizeConditionSafe(cond);
        renderDevStudio();
      }
    }
    return;
  }

  // 8) 효과 필드
  if (el.dataset.efField) {
    const ef = resolveEffectByScope(el.dataset.scope, el.dataset.path);
    if (ef) {
      const f = el.dataset.efField;
      ef[f] = val;
      const eType = ef.effectType || ef.type;
      if (eType === "damage") {
        if (f === "amount") ef.damage = val;
        if (f === "damage") ef.amount = val;
        if (f === "scalePct") ef.damageScalePct = val;
        if (f === "damageScalePct") ef.scalePct = val;
      } else if (eType === "dot") {
        if (f === "dotMode") ef.mode = val;
        if (f === "mode") ef.dotMode = val;
        if (f === "dotValue") ef.value = val;
        if (f === "value") ef.dotValue = val;
        if (f === "totalTicks") ef.ticks = val;
        if (f === "ticks") ef.totalTicks = val;
        if (f === "ticksPerTurn") ef.perTurnTicks = val;
        if (f === "perTurnTicks") ef.ticksPerTurn = val;
      } else if (eType === "heal") {
        if (f === "amount") ef.heal = val;
        if (f === "heal") ef.amount = val;
        if (f === "scalePct") ef.healScalePct = val;
        if (f === "healScalePct") ef.scalePct = val;
      }
      if (f === "effectType") {
        ef.type = val;
        const offensiveTypes = new Set([
          "damage", "dot", "bleed", "cc", "radiation", "hook", "infection",
          "armor_break", "resist_break", "armor_steal", "resist_steal", "lifesteal", "pierce_rule",
          "reflect_prev_turn", "vortex_gather",
        ]);
        const selfTypes = new Set(["self_armor", "self_resist", "temp_trait", "self_debuff", "range_mod"]);
        if (offensiveTypes.has(val) && (!ef.target || ef.target === "self")) {
          ef.target = "enemy";
        } else if (selfTypes.has(val)) {
          ef.target = "self";
        } else if (val === "redirect_projectiles" || val === "portal_zone") {
          ef.target = "tile";
        }
        if (val === "summon_skill_card" && !ef.skillCard) {
          ef.skillCard = normalizeSkillCardSafe({});
        }
      }
      if (isChange && el.dataset.rerender === "1") renderDevStudio();
    }
    return;
  }
  if (el.dataset.efCheck) {
    const ef = resolveEffectByScope(el.dataset.scope, el.dataset.path);
    if (ef) {
      ef[el.dataset.efCheck] = el.checked;
      if (el.dataset.rerender === "1") renderDevStudio();
    }
    return;
  }
  if (el.dataset.efReflectType) {
    const ef = resolveEffectByScope(el.dataset.scope, el.dataset.path);
    if (ef) {
      const set = new Set(Array.isArray(ef.reflectTypes) ? ef.reflectTypes : []);
      if (el.checked) set.add(el.dataset.efReflectType);
      else set.delete(el.dataset.efReflectType);
      ef.reflectTypes = [...set];
    }
    return;
  }
  if (el.dataset.efTclass) {
    const ef = resolveEffectByScope(el.dataset.scope, el.dataset.path);
    if (ef) {
      const set = new Set(ef.targetClasses || []);
      if (el.checked) set.add(el.dataset.efTclass);
      else set.delete(el.dataset.efTclass);
      ef.targetClasses = [...set];
    }
    return;
  }

  // 9) 종속 스킬 카드 필드
  if (el.dataset.scField) {
    const ef = resolveEffectByScope(el.dataset.scope, el.dataset.path);
    if (ef) {
      ef.skillCard = normalizeSkillCardSafe(ef.skillCard);
      ef.skillCard[el.dataset.scField] = val;
    }
    return;
  }
  if (el.dataset.scCheck) {
    const ef = resolveEffectByScope(el.dataset.scope, el.dataset.path);
    if (ef) {
      ef.skillCard = normalizeSkillCardSafe(ef.skillCard);
      ef.skillCard[el.dataset.scCheck] = el.checked;
      if (el.dataset.rerender === "1") renderDevStudio();
    }
    return;
  }
  if (el.dataset.scSkillField) {
    const ef = resolveEffectByScope(el.dataset.scope, el.dataset.path);
    const ss = ef?.skillCard?.skills?.[Number(el.dataset.sidx)];
    if (ss) ss[el.dataset.scSkillField] = val;
    return;
  }

  // 10) 메인 건물 / 시너지 / 선박 / 자원 폼
  if (el.dataset.bldField) {
    const fld = el.dataset.bldField;
    uiState.draftBuilding[fld] = val;
    if (fld === "category") {
      const cats = getMainBuildingCategories();
      const meta = cats[val];
      if (!uiState.draftBuilding.capabilities) {
        uiState.draftBuilding.capabilities = createDefaultBldCaps();
      }
      if (meta?.defaultSiteTag && !uiState.draftBuilding.allowedSiteTag) {
        uiState.draftBuilding.allowedSiteTag = meta.defaultSiteTag;
      } else if (val !== "ore_mine" && uiState.draftBuilding.allowedSiteTag === "ore_site") {
        uiState.draftBuilding.allowedSiteTag = "";
      }
      if (meta?.defaultCap) {
        uiState.draftBuilding.capabilities[meta.defaultCap] = true;
      }
      if (val === "wall" || val === "road") {
        uiState.draftBuilding.requiredWorkers = 0;
      }
      if (el.dataset.rerender === "1") renderDevStudio();
    }
    return;
  }
  if (el.dataset.bldCheck) {
    uiState.draftBuilding[el.dataset.bldCheck] = el.checked;
    if (el.dataset.rerender === "1") renderDevStudio();
    return;
  }
  if (el.dataset.bldCapCheck) {
    if (!uiState.draftBuilding.capabilities) uiState.draftBuilding.capabilities = createDefaultBldCaps();
    uiState.draftBuilding.capabilities[el.dataset.bldCapCheck] = el.checked;
    if (el.dataset.rerender === "1") renderDevStudio();
    return;
  }
  if (el.dataset.bldCap) {
    if (!uiState.draftBuilding.capabilities) uiState.draftBuilding.capabilities = createDefaultBldCaps();
    uiState.draftBuilding.capabilities[el.dataset.bldCap] = val;
    return;
  }
  if (el.dataset.bldCostIdx !== undefined) {
    const idx = Number(el.dataset.bldCostIdx);
    const row = uiState.draftBuilding.extraCosts?.[idx];
    if (row) row[el.dataset.bldCostField] = val;
    return;
  }
  if (el.dataset.bldProdIdx !== undefined) {
    const idx = Number(el.dataset.bldProdIdx);
    const row = uiState.draftBuilding.productionRules?.[idx];
    if (row) row[el.dataset.bldProdField] = val;
    return;
  }
  if (el.dataset.bldUpkeepIdx !== undefined) {
    const idx = Number(el.dataset.bldUpkeepIdx);
    const row = uiState.draftBuilding.upkeepRules?.[idx];
    if (row) row[el.dataset.bldUpkeepField] = val;
    return;
  }
  if (el.dataset.bldUpkeepCheck !== undefined) {
    const idx = Number(el.dataset.bldUpkeepCheck);
    const row = uiState.draftBuilding.upkeepRules?.[idx];
    if (row) row.pauseIfShort = el.checked;
    return;
  }
  if (el.dataset.bldRecIdx !== undefined) {
    const idx = Number(el.dataset.bldRecIdx);
    const rec = uiState.draftBuilding.processingRecipes?.[idx];
    if (rec) rec[el.dataset.bldRecField] = val;
    return;
  }
  if (el.dataset.bldRecCheck !== undefined) {
    const idx = Number(el.dataset.bldRecCheck);
    const rec = uiState.draftBuilding.processingRecipes?.[idx];
    if (rec) rec.autoRun = el.checked;
    return;
  }
  if (el.dataset.bldRecInR !== undefined) {
    const rec = uiState.draftBuilding.processingRecipes?.[Number(el.dataset.bldRecInR)];
    const row = rec?.inputs?.[Number(el.dataset.bldRecInI)];
    if (row) row[el.dataset.bldRecInF] = val;
    return;
  }
  if (el.dataset.bldRecOutR !== undefined) {
    const rec = uiState.draftBuilding.processingRecipes?.[Number(el.dataset.bldRecOutR)];
    const row = rec?.outputs?.[Number(el.dataset.bldRecOutI)];
    if (row) row[el.dataset.bldRecOutF] = val;
    return;
  }
  if (el.dataset.bldTerrain) {
    const set = new Set(uiState.draftBuilding.allowedTerrains || []);
    if (el.checked) set.add(el.dataset.bldTerrain);
    else set.delete(el.dataset.bldTerrain);
    uiState.draftBuilding.allowedTerrains = [...set];
    return;
  }
  if (el.dataset.synField) {
    uiState.draftSynergy[el.dataset.synField] = val;
    return;
  }
  if (el.dataset.shipField) {
    uiState.draftShip[el.dataset.shipField] = val;
    return;
  }
  if (el.dataset.resField) {
    uiState.draftResource[el.dataset.resField] = val;
    return;
  }

  // 11) 시뮬레이터 필드
  if (el.dataset.simField) {
    uiState.sim[el.dataset.simField] = val;
    if (el.dataset.simField === "sourceKey") {
      uiState.sim.actionKey = "__basic__";
    }
    if (isChange && el.dataset.rerender === "1") renderDevStudio();
    return;
  }
  if (el.dataset.simImmunity) {
    const set = new Set(uiState.sim.defImmunities || []);
    if (el.checked) set.add(el.dataset.simImmunity);
    else set.delete(el.dataset.simImmunity);
    uiState.sim.defImmunities = [...set];
  }
}

async function handleDevClick(e) {
  const btn = e.target.closest("[data-action]");
  if (!btn) return;
  const action = btn.dataset.action;

  // 아코디언 헤더 내부 버튼 클릭 시 토글 방지
  if (action === "toggle-skill" && e.target.closest("[data-stop-toggle='1']")) {
    return;
  }

  const core = getCore();
  const schema = getCardSchema();
  const card = ensureDraftCard();

  switch (action) {
    case "open-guide":
      window.GameGuideAPI?.open?.(uiState.activeSubTab === "buildings" ? "world" : "effects");
      return;

    case "switch-subtab":
      uiState.activeSubTab = btn.dataset.tab;
      if (uiState.activeSubTab === "ops") {
        uiState.ops.playerJsonCache = JSON.stringify(core?.getPlayer?.() || {}, null, 2);
      }
      renderDevStudio();
      return;

    case "load-preset": {
      const presets = getPresetCardsList();
      const p = presets[Number(btn.dataset.idx)];
      if (p) {
        uiState.draftCard = normalizeCardSafe(deepClone(p));
        uiState.openSkills = new Set((uiState.draftCard.skills || []).slice(0, 1).map((s) => s.id));
        renderDevStudio();
        toast(`프리셋 '${p.name}' 불러오기 완료`, "info");
      }
      return;
    }

    case "deploy-all-presets": {
      const presets = getPresetCardsList();
      if (!presets.length) return toast("배포할 PRESET_CARDS가 없습니다.", "error");
      for (const p of presets) {
        const norm = normalizeCardSafe(p);
        norm.id = norm.templateId;
        const payload = deepClone(norm);
        delete payload._dbKey;
        await core.writeNode(`catalog/cards/${norm.templateId}`, payload);
        catalogState.cards[norm.templateId] = { ...payload, _dbKey: norm.templateId };
      }
      injectCardsIntoExternalAPIs();
      toast(`프리셋 ${presets.length}종 DB 일괄 배포 완료`, "success");
      renderDevStudio();
      return;
    }

    case "toggle-json-modal":
      uiState.showJsonModal = !uiState.showJsonModal;
      if (uiState.showJsonModal) {
        uiState.jsonBuffer = JSON.stringify(normalizeCardSafe(card), null, 2);
      }
      renderDevStudio();
      return;

    case "import-card-json":
      try {
        const parsed = JSON.parse(uiState.jsonBuffer);
        uiState.draftCard = normalizeCardSafe(parsed);
        uiState.showJsonModal = false;
        renderDevStudio();
        toast("JSON 카드 불러오기 완료", "success");
      } catch (err) {
        toast(`JSON 파싱 오류: ${err.message}`, "error");
      }
      return;

    case "copy-card-json":
      try {
        await navigator.clipboard.writeText(uiState.jsonBuffer);
        toast("카드 JSON이 클립보드에 복사되었습니다.", "success");
      } catch {
        toast("클립보드 복사에 실패했습니다.", "error");
      }
      return;

    case "reset-draft-card":
      uiState.draftCard = createFreshDraftCard();
      uiState.openSkills.clear();
      renderDevStudio();
      toast("새 카드로 초기화되었습니다.", "info");
      return;

    case "sync-ammo-max":
      card.ammo = Math.max(0, toNum(card.maxAmmo, 0));
      renderDevStudio();
      toast(`시작 탄창을 최대 탄창(${card.maxAmmo})과 맞췄습니다.`, "info");
      return;

    case "sync-dur-max":
      card.durability = Math.max(0, toNum(card.maxDurability, 0));
      renderDevStudio();
      toast(`시작 내구도를 최대 내구도(${card.maxDurability})와 맞췄습니다.`, "info");
      return;

    case "sync-energy-zero":
      card.energy = 0;
      renderDevStudio();
      toast("시작 에너지를 0으로 초기화했습니다 (서포터/건물 충전 필요).", "info");
      return;

    case "sync-energy-max":
      card.energy = Math.max(0, toNum(card.maxEnergy, 0));
      renderDevStudio();
      toast(`시작 에너지를 최대 에너지(${card.maxEnergy})와 맞췄습니다.`, "info");
      return;

    case "add-equipment": {
      const text = (uiState.newEquipInput || "").trim();
      if (!text) return;
      card.equipments.push(text);
      uiState.newEquipInput = "";
      renderDevStudio();
      return;
    }
    case "remove-equipment":
      card.equipments.splice(Number(btn.dataset.idx), 1);
      renderDevStudio();
      return;

    case "add-ba-effect":
      card.basicAttack.effects.push(normalizeEffectSafe({ effectType: "cc", ccType: "stun", chancePct: 100, duration: 1 }));
      renderDevStudio();
      return;

    case "add-skill": {
      const kind = btn.dataset.kind || "active";
      const sk = normalizeSkillSafe({ kind }, kind);
      card.skills.push(sk);
      uiState.openSkills.add(sk.id);
      renderDevStudio();
      return;
    }

    case "toggle-skill": {
      const sid = btn.dataset.skillId;
      if (uiState.openSkills.has(sid)) uiState.openSkills.delete(sid);
      else uiState.openSkills.add(sid);
      renderDevStudio();
      return;
    }

    case "move-skill-up": {
      const idx = Number(btn.dataset.idx);
      if (idx > 0) {
        [card.skills[idx - 1], card.skills[idx]] = [card.skills[idx], card.skills[idx - 1]];
        renderDevStudio();
      }
      return;
    }

    case "move-skill-down": {
      const idx = Number(btn.dataset.idx);
      if (idx < card.skills.length - 1) {
        [card.skills[idx + 1], card.skills[idx]] = [card.skills[idx], card.skills[idx + 1]];
        renderDevStudio();
      }
      return;
    }

    case "clone-skill": {
      const idx = Number(btn.dataset.idx);
      const cloned = normalizeSkillSafe({ ...deepClone(card.skills[idx]), id: uid("sk"), name: `${card.skills[idx].name} (복사)` });
      card.skills.splice(idx + 1, 0, cloned);
      uiState.openSkills.add(cloned.id);
      renderDevStudio();
      return;
    }

    case "remove-skill": {
      const idx = Number(btn.dataset.idx);
      const removed = card.skills.splice(idx, 1)[0];
      if (removed) uiState.openSkills.delete(removed.id);
      renderDevStudio();
      return;
    }

    case "add-perturn": {
      const sk = card.skills[Number(btn.dataset.idx)];
      if (sk) {
        sk.perTurnChanges.push({ turnOffset: sk.perTurnChanges.length + 1, stat: "atk", delta: 5, note: "" });
        renderDevStudio();
      }
      return;
    }
    case "remove-perturn": {
      const [skIdx, ptIdx] = btn.dataset.path.split(".").map(Number);
      card.skills[skIdx]?.perTurnChanges?.splice(ptIdx, 1);
      renderDevStudio();
      return;
    }

    case "add-condition": {
      const sk = card.skills[Number(btn.dataset.idx)];
      if (sk) {
        sk.conditions.push(normalizeConditionSafe({ type: "hpBelowPct", pct: 50 }));
        renderDevStudio();
      }
      return;
    }
    case "remove-condition": {
      const [skIdx, cIdx] = btn.dataset.path.split(".").map(Number);
      card.skills[skIdx]?.conditions?.splice(cIdx, 1);
      renderDevStudio();
      return;
    }

    case "add-skill-effect": {
      const sk = card.skills[Number(btn.dataset.idx)];
      if (sk) {
        sk.effects.push(normalizeEffectSafe({ effectType: "damage", amount: 25, scalePct: 100 }));
        renderDevStudio();
      }
      return;
    }
    case "add-after-effect": {
      const sk = card.skills[Number(btn.dataset.idx)];
      if (sk) {
        sk.afterEffects.push(normalizeEffectSafe({ effectType: "cc", target: "enemy", ccType: "disarm", duration: 1 }));
        renderDevStudio();
      }
      return;
    }
    case "remove-effect": {
      const scope = btn.dataset.scope;
      const path = btn.dataset.path;
      if (scope === "ba_effect") {
        card.basicAttack.effects.splice(Number(path), 1);
      } else {
        const [skIdx, efIdx] = path.split(".").map(Number);
        if (scope === "skill_effect") card.skills[skIdx]?.effects?.splice(efIdx, 1);
        else if (scope === "after_effect") card.skills[skIdx]?.afterEffects?.splice(efIdx, 1);
      }
      renderDevStudio();
      return;
    }

    case "open-linked-subcard": {
      const tplId = btn.dataset.tplId;
      const found = getAllLinkableCardTemplates().find((t) => t.templateId === tplId);
      if (found) {
        const clean = deepClone(found);
        delete clean._src;
        uiState.draftCard = normalizeCardSafe(clean);
        toast(`종속 카드 [${clean.name}]을(를) 카드 제작소로 불러왔습니다.`, "info");
        renderDevStudio();
      }
      return;
    }
    case "create-subcard-template": {
      const fresh = createFreshDraftCard();
      fresh.name = "신규 종속 카드";
      fresh.isSubCard = true;
      fresh.noRecruit = true;
      uiState.draftCard = fresh;
      toast("종속 카드 전용(고용 불가) 새 카드를 생성했습니다. 저장 후 소환 스킬에서 연결하세요!", "success");
      renderDevStudio();
      return;
    }

    case "add-sc-skill": {
      const ef = resolveEffectByScope(btn.dataset.scope, btn.dataset.path);
      if (ef) {
        ef.skillCard = normalizeSkillCardSafe(ef.skillCard || ef.skillCardTemplate);
        ef.skillCard.skills.push({ name: "종속 공격", delivery: "melee", damage: 15, note: "" });
        ef.skillCardTemplate = deepClone(ef.skillCard);
        renderDevStudio();
      }
      return;
    }
    case "remove-sc-skill": {
      const ef = resolveEffectByScope(btn.dataset.scope, btn.dataset.path);
      if (ef) {
        ef.skillCard = normalizeSkillCardSafe(ef.skillCard || ef.skillCardTemplate);
        ef.skillCard.skills.splice(Number(btn.dataset.sidx), 1);
        ef.skillCardTemplate = deepClone(ef.skillCard);
      }
      renderDevStudio();
      return;
    }

    case "validate-card": {
      const norm = normalizeCardSafe(card);
      const res = schema?.validateCard ? schema.validateCard(norm) : { ok: true, errors: [] };
      if (res.ok) toast("유효성 검증 통과! 배포 가능한 카드입니다.", "success");
      else toast(`검증 오류: ${(res.errors || []).join(" / ")}`, "error");
      return;
    }

    case "save-card": {
      const norm = normalizeCardSafe(card);
      norm.id = norm.templateId;
      delete norm._dbKey;
      const res = schema?.validateCard ? schema.validateCard(norm) : { ok: true, errors: [] };
      if (!res.ok) {
        toast(`저장 불가 — ${(res.errors || []).join(" / ")}`, "error");
        return;
      }

      const prevCatalogEntry = catalogState.cards[norm.templateId] || null;
      const prevDbKey = prevCatalogEntry?._dbKey || null;
      const isExactOverwrite = Boolean(
        prevCatalogEntry &&
          prevCatalogEntry.templateId === norm.templateId &&
          String(prevCatalogEntry.name || "").trim() === String(norm.name || "").trim()
      );

      await core.writeNode(`catalog/cards/${norm.templateId}`, norm);
      if (prevDbKey && prevDbKey !== norm.templateId) {
        await core.writeNode(`catalog/cards/${prevDbKey}`, null);
      }
      catalogState.cards[norm.templateId] = { ...deepClone(norm), _dbKey: norm.templateId };
      injectCardsIntoExternalAPIs();

      // 보유 카드(player.cards) 중 동일 templateId/ID(또는 이름+ID) 카드 능력치도 즉시 덮어쓰기 (uid/병원/군대 상태 보존!)
      let updatedOwnedCount = 0;
      const player = core.getPlayer?.();
      if (player && Array.isArray(player.cards) && player.cards.length > 0 && core.savePlayerPatch) {
        const nextCards = player.cards.map((owned) => {
          if (!owned) return owned;
          const ownedTpl = String(owned.templateId || owned.id || "");
          const ownedName = String(owned.name || "").trim();
          const sameId = ownedTpl && ownedTpl === norm.templateId;
          const sameIdAndName = sameId && ownedName === String(norm.name || "").trim();
          if (!sameId && !sameIdAndName) return owned;
          updatedOwnedCount += 1;
          return {
            ...deepClone(norm),
            id: norm.templateId,
            templateId: norm.templateId,
            uid: owned.uid || owned.instanceId || uid("card"),
            instanceId: owned.instanceId || owned.uid || uid("inst"),
            assignedArmyId: owned.assignedArmyId ?? null,
            acquiredAt: owned.acquiredAt ?? Date.now(),
            isHospitalized: Boolean(owned.isHospitalized ?? false),
            hospitalKey: owned.hospitalKey ?? null,
            recoveryTurnsLeft: Number(owned.recoveryTurnsLeft || 0),
          };
        });
        if (updatedOwnedCount > 0) {
          await core.savePlayerPatch({ cards: nextCards });
        }
      }

      const actionLabel = isExactOverwrite ? "덮어쓰기 업데이트" : prevCatalogEntry ? "기존 ID 갱신" : "신규 저장";
      const ownedMsg = updatedOwnedCount > 0 ? ` · 보유 카드 ${updatedOwnedCount}장 동기화` : "";
      toast(`카드 '${norm.name}' ${actionLabel} 완료${ownedMsg}`, "success");
      renderDevStudio();
      return;
    }

    case "dedupe-owned-cards": {
      const player = core.getPlayer?.();
      if (!player || !Array.isArray(player.cards) || !core.savePlayerPatch) {
        return toast("정리할 보유 카드가 없습니다.", "info");
      }
      const beforeLen = player.cards.length;
      const byKey = new Map();
      const uidRemap = new Map();
      let syncedCount = 0;
      for (const raw of player.cards) {
        if (!raw || typeof raw !== "object") continue;
        const tplId = String(raw.templateId || raw.id || "").trim();
        const latestTpl = catalogState.cards[tplId] || null;
        const base = latestTpl ? deepClone(latestTpl) : deepClone(raw);
        delete base._dbKey;
        const merged = {
          ...base,
          id: base.templateId || tplId || base.id,
          templateId: base.templateId || tplId || base.id,
          uid: raw.uid || raw.instanceId || uid("card"),
          instanceId: raw.instanceId || raw.uid || uid("inst"),
          assignedArmyId: raw.assignedArmyId ?? null,
          acquiredAt: raw.acquiredAt ?? Date.now(),
          isHospitalized: Boolean(raw.isHospitalized ?? false),
          hospitalKey: raw.hospitalKey ?? null,
          recoveryTurnsLeft: Number(raw.recoveryTurnsLeft || 0),
        };
        if (latestTpl) syncedCount += 1;
        const key = `${String(merged.templateId || merged.id || "").trim()}::${String(merged.name || "").trim()}`;
        if (!byKey.has(key)) {
          byKey.set(key, merged);
        } else {
          const prev = byKey.get(key);
          if (!prev.assignedArmyId && merged.assignedArmyId) {
            uidRemap.set(prev.uid, merged.uid);
            byKey.set(key, merged);
          } else {
            uidRemap.set(merged.uid, prev.uid);
          }
        }
      }
      const deduped = Array.from(byKey.values());
      const validUids = new Set(deduped.map((c) => c.uid));
      const armies = Array.isArray(player.armies) ? deepClone(player.armies) : [];
      for (const army of armies) {
        if (!Array.isArray(army.cards)) continue;
        const nextIds = new Set();
        for (const id of army.cards) {
          const mapped = uidRemap.get(id) || id;
          if (validUids.has(mapped)) nextIds.add(mapped);
        }
        army.cards = Array.from(nextIds);
      }
      await core.savePlayerPatch({ cards: deduped, armies });
      const removed = beforeLen - deduped.length;
      toast(`중복 카드 ${removed}장 정리 · 최신 템플릿 ${syncedCount}장 반영 (남은 ${deduped.length}장)`, "success");
      renderDevStudio();
      return;
    }

    case "grant-draft-card": {
      const norm = normalizeCardSafe(card);
      norm.id = norm.templateId;
      delete norm._dbKey;
      const player = core.getPlayer?.();
      if (!player) return toast("플레이어 정보를 찾을 수 없습니다.", "error");
      const nextCards = Array.isArray(player.cards) ? deepClone(player.cards) : [];
      const newUid = uid("card");
      nextCards.push({
        ...deepClone(norm),
        uid: newUid,
        instanceId: newUid,
        assignedArmyId: null,
        acquiredAt: Date.now(),
      });
      await core.savePlayerPatch({ cards: nextCards });
      toast(`내 계정에 '${norm.name}' 1장 즉시 지급 완료`, "success");
      return;
    }

    case "edit-saved-card": {
      const found = catalogState.cards[btn.dataset.id];
      if (found) {
        uiState.draftCard = normalizeCardSafe(deepClone(found));
        uiState.openSkills.clear();
        renderDevStudio();
        toast(`'${found.name}' 편집 모드로 불러왔습니다.`, "info");
      }
      return;
    }

    case "clone-saved-card": {
      const found = catalogState.cards[btn.dataset.id];
      if (found) {
        const cloned = normalizeCardSafe({
          ...deepClone(found),
          templateId: `${found.templateId}_copy_${Date.now().toString(36).slice(-3)}`,
          name: `${found.name} (복제)`,
        });
        delete cloned._dbKey;
        uiState.draftCard = cloned;
        renderDevStudio();
        toast("카드를 복제해 편집기에 불러왔습니다.", "info");
      }
      return;
    }

    case "delete-saved-card": {
      const id = btn.dataset.id;
      const dbKey = catalogState.cards[id]?._dbKey;
      await core.writeNode(`catalog/cards/${id}`, null);
      if (dbKey && dbKey !== id) {
        await core.writeNode(`catalog/cards/${dbKey}`, null);
      }
      delete catalogState.cards[id];
      renderDevStudio();
      toast(`커스텀 카드 '${id}' 삭제 완료`, "info");
      return;
    }

    // 메인 건물 & 시너지
    case "save-building": {
      const def = draftToBuildingDef(uiState.draftBuilding);
      if (!def.type) return toast("메인 건물 ID (type)를 입력하세요.", "error");
      await core.writeNode(`catalog/buildings/${def.type}`, def);
      catalogState.buildings[def.type] = def;
      injectBuildingsIntoExternalAPIs();
      toast(`메인 건물 '${def.name}' (T${def.tier}) 저장 및 배포 완료`, "success");
      renderDevStudio();
      return;
    }

    case "clone-building-tiers": {
      const base = draftToBuildingDef(uiState.draftBuilding);
      if (!base.type) return toast("기준이 될 T1 건물 ID를 먼저 입력하세요.", "error");
      const rootType = base.type.replace(/_t[123]$/i, "");
      const rootName = base.name.replace(/\s*T[123]$/i, "").trim() || rootType;
      const scaleMap = (obj, mult) => {
        const out = {};
        for (const [k, v] of Object.entries(obj || {})) {
          out[k] = Math.round(Number(v || 0) * mult);
        }
        return out;
      };
      const t1 = { ...deepClone(base), type: `${rootType}_t1`, name: `${rootName} T1`, tier: 1 };
      const t2 = {
        ...deepClone(base),
        type: `${rootType}_t2`,
        name: `${rootName} T2`,
        tier: 2,
        buildTurns: Math.max(2, base.buildTurns * 2),
        cost: {
          resources: scaleMap(base.cost.resources, 10),
          materials: scaleMap(base.cost.materials, 10),
        },
        production: {
          resources: scaleMap(base.production.resources, 3),
          materials: scaleMap(base.production.materials, 3),
        },
      };
      const t3 = {
        ...deepClone(base),
        type: `${rootType}_t3`,
        name: `${rootName} T3`,
        tier: 3,
        buildTurns: Math.max(4, base.buildTurns * 4),
        cost: {
          resources: scaleMap(base.cost.resources, 100),
          materials: scaleMap(base.cost.materials, 100),
        },
        production: {
          resources: scaleMap(base.production.resources, 10),
          materials: scaleMap(base.production.materials, 10),
        },
      };
      for (const item of [t1, t2, t3]) {
        await core.writeNode(`catalog/buildings/${item.type}`, item);
        catalogState.buildings[item.type] = item;
      }
      injectBuildingsIntoExternalAPIs();
      toast(`'${rootName}' T1/T2/T3 (비용 ×10/×100) 복제 배포 완료 — 개별 수치 수정 가능!`, "success");
      renderDevStudio();
      return;
    }

    case "add-bld-cost": {
      if (!Array.isArray(uiState.draftBuilding.extraCosts)) uiState.draftBuilding.extraCosts = [];
      const firstCustom = Object.values(catalogState.resources || {})[0]?.id || "iron";
      uiState.draftBuilding.extraCosts.push({ key: firstCustom, amount: 1 });
      renderDevStudio();
      return;
    }
    case "del-bld-cost": {
      uiState.draftBuilding.extraCosts?.splice(Number(btn.dataset.idx), 1);
      renderDevStudio();
      return;
    }
    case "add-bld-prod": {
      if (!Array.isArray(uiState.draftBuilding.productionRules)) uiState.draftBuilding.productionRules = [];
      const firstRes = Object.values(catalogState.resources || {})[0]?.id || "gold";
      uiState.draftBuilding.productionRules.push({ key: firstRes, minQty: 1, maxQty: 5, chancePct: 100, everyTurns: 1 });
      renderDevStudio();
      return;
    }
    case "del-bld-prod": {
      uiState.draftBuilding.productionRules?.splice(Number(btn.dataset.idx), 1);
      renderDevStudio();
      return;
    }
    case "add-bld-upkeep": {
      if (!Array.isArray(uiState.draftBuilding.upkeepRules)) uiState.draftBuilding.upkeepRules = [];
      uiState.draftBuilding.upkeepRules.push({ key: "food_t1", amount: 5, everyTurns: 1, pauseIfShort: true });
      renderDevStudio();
      return;
    }
    case "del-bld-upkeep": {
      uiState.draftBuilding.upkeepRules?.splice(Number(btn.dataset.idx), 1);
      renderDevStudio();
      return;
    }
    case "add-bld-recipe": {
      if (!Array.isArray(uiState.draftBuilding.processingRecipes)) uiState.draftBuilding.processingRecipes = [];
      const n = uiState.draftBuilding.processingRecipes.length + 1;
      const firstCustom = Object.values(catalogState.resources || {})[0]?.id || "iron";
      uiState.draftBuilding.processingRecipes.push({
        id: `rec_${Date.now().toString(36)}_${n}`,
        name: `가공 레시피 ${n}`,
        everyTurns: 1,
        autoRun: true,
        inputs: [{ key: "iron", amount: 2 }],
        outputs: [{ key: firstCustom, amount: 1, chancePct: 100 }],
      });
      renderDevStudio();
      return;
    }
    case "del-bld-recipe": {
      uiState.draftBuilding.processingRecipes?.splice(Number(btn.dataset.idx), 1);
      renderDevStudio();
      return;
    }
    case "add-bld-rec-in": {
      const rec = uiState.draftBuilding.processingRecipes?.[Number(btn.dataset.r)];
      if (rec) {
        if (!Array.isArray(rec.inputs)) rec.inputs = [];
        rec.inputs.push({ key: "iron", amount: 1 });
        renderDevStudio();
      }
      return;
    }
    case "del-bld-rec-in": {
      const rec = uiState.draftBuilding.processingRecipes?.[Number(btn.dataset.r)];
      rec?.inputs?.splice(Number(btn.dataset.i), 1);
      renderDevStudio();
      return;
    }
    case "add-bld-rec-out": {
      const rec = uiState.draftBuilding.processingRecipes?.[Number(btn.dataset.r)];
      if (rec) {
        if (!Array.isArray(rec.outputs)) rec.outputs = [];
        const firstCustom = Object.values(catalogState.resources || {})[0]?.id || "gold";
        rec.outputs.push({ key: firstCustom, amount: 1, chancePct: 100 });
        renderDevStudio();
      }
      return;
    }
    case "del-bld-rec-out": {
      const rec = uiState.draftBuilding.processingRecipes?.[Number(btn.dataset.r)];
      rec?.outputs?.splice(Number(btn.dataset.i), 1);
      renderDevStudio();
      return;
    }

    case "reset-building-draft": {
      uiState.draftBuilding = {
        type: "",
        name: "",
        category: "ore_mine",
        subType: "gold",
        tier: 1,
        waterOnly: false,
        allowedSiteTag: "ore_site",
        categoryTags: "",
        requiredWorkers: 10,
        buildTurns: 2,
        scaleByPop: false,
        allowedTerrains: [],
        costGold: 0,
        costFood: 0,
        costWood: 0,
        costStone: 0,
        costIron: 0,
        costClay: 0,
        costCopper: 0,
        extraCosts: [],
        prodGold: 0,
        prodFood: 0,
        prodWood: 0,
        prodStone: 0,
        prodIron: 0,
        prodClay: 0,
        prodCopper: 0,
        outputMode: "global",
        productionMode: "independent",
        productionRules: [],
        upkeepRules: [],
        processingRecipes: [],
        capabilities: createDefaultBldCaps(),
        description: "",
      };
      renderDevStudio();
      return;
    }

    case "edit-building": {
      const item = catalogState.buildings[btn.dataset.id];
      if (item) {
        uiState.draftBuilding = buildingDefToDraft(item);
        renderDevStudio();
      }
      return;
    }

    case "delete-building": {
      const id = btn.dataset.id;
      await core.writeNode(`catalog/buildings/${id}`, null);
      delete catalogState.buildings[id];
      if (window.PopBuildingAPI?.deleteCustomBuilding) {
        window.PopBuildingAPI.deleteCustomBuilding(id);
      }
      renderDevStudio();
      toast(`메인 건물 '${id}' 삭제 완료`, "info");
      return;
    }

    case "save-synergy": {
      const s = uiState.draftSynergy;
      const id = String(s.id || "").trim();
      if (!id || !s.tagA || !s.tagB) return toast("시너지 ID와 인접 태그 A/B를 입력하세요.", "error");
      const def = {
        id,
        name: String(s.name || id).trim(),
        tagA: String(s.tagA).trim(),
        tagB: String(s.tagB).trim(),
        effectType: String(s.effectType || "production_mult"),
        multiplier: toNum(s.multiplier, 1.1),
        description: String(s.description || ""),
      };
      await core.writeNode(`catalog/synergies/${id}`, def);
      catalogState.synergies[id] = def;
      ensureCustomSynergyHookRegistered();
      toast(`인접 시너지 '${def.name}' 저장 완료`, "success");
      renderDevStudio();
      return;
    }

    case "edit-synergy": {
      const item = catalogState.synergies[btn.dataset.id];
      if (item) {
        uiState.draftSynergy = { ...deepClone(item) };
        renderDevStudio();
      }
      return;
    }

    case "delete-synergy": {
      const id = btn.dataset.id;
      await core.writeNode(`catalog/synergies/${id}`, null);
      delete catalogState.synergies[id];
      renderDevStudio();
      toast(`시너지 '${id}' 삭제 완료`, "info");
      return;
    }

    // 선박 & 자원
    case "save-ship": {
      const sh = uiState.draftShip;
      const type = String(sh.type || "").trim();
      if (!type) return toast("선박 타입 ID를 입력하세요.", "error");
      const def = {
        type,
        name: String(sh.name || type).trim(),
        cost: { gold: toNum(sh.costGold, 0), materials: toNum(sh.costMaterials, 0) },
        maxHp: toNum(sh.maxHp, 100),
        capacity: toNum(sh.capacity, 2),
        description: String(sh.description || ""),
      };
      await core.writeNode(`catalog/ships/${type}`, def);
      catalogState.ships[type] = def;
      injectShipsIntoExternalAPIs();
      toast(`선박 '${def.name}' 저장 완료`, "success");
      renderDevStudio();
      return;
    }

    case "edit-ship": {
      const item = catalogState.ships[btn.dataset.id];
      if (item) {
        uiState.draftShip = {
          type: item.type,
          name: item.name || "",
          costGold: toNum(item.cost?.gold, 0),
          costMaterials: toNum(item.cost?.materials, 0),
          maxHp: toNum(item.maxHp, 100),
          capacity: toNum(item.capacity, 2),
          description: item.description || "",
        };
        renderDevStudio();
      }
      return;
    }

    case "delete-ship": {
      const id = btn.dataset.id;
      await core.writeNode(`catalog/ships/${id}`, null);
      delete catalogState.ships[id];
      renderDevStudio();
      toast(`선박 '${id}' 삭제 완료`, "info");
      return;
    }

    case "save-resource": {
      const rs = uiState.draftResource;
      const id = String(rs.id || "").trim();
      if (!id) return toast("자원 ID를 입력하세요.", "error");
      const def = {
        id,
        name: String(rs.name || id).trim(),
        category: String(rs.category || "metal"),
        tier: clamp(toNum(rs.tier, 1), 1, 5),
        basePrice: toNum(rs.basePrice, 50),
        craftGold: toNum(rs.craftGold, 0),
        description: String(rs.description || ""),
      };
      await core.writeNode(`catalog/resources/${id}`, def);
      catalogState.resources[id] = def;
      injectResourcesIntoExternalAPIs();
      toast(`자원 '${def.name}' 저장 완료`, "success");
      renderDevStudio();
      return;
    }

    case "edit-resource": {
      const item = catalogState.resources[btn.dataset.id];
      if (item) {
        uiState.draftResource = { ...deepClone(item) };
        renderDevStudio();
      }
      return;
    }

    case "delete-resource": {
      const id = btn.dataset.id;
      await core.writeNode(`catalog/resources/${id}`, null);
      delete catalogState.resources[id];
      renderDevStudio();
      toast(`자원 '${id}' 삭제 완료`, "info");
      return;
    }

    // 시뮬레이터
    case "run-sim-1":
      executeSimulation(1);
      return;
    case "run-sim-10":
      executeSimulation(10);
      return;
    case "clear-sim-logs":
      uiState.sim.logs = [];
      renderDevStudio();
      return;

    // 서버 운영 & DEV 샌드박스
    case "ops-set-version": {
      const v = String(uiState.ops.latestVersionInput || "").trim();
      if (!v) return toast("버전 문자열을 입력하세요.", "error");
      await core.writeNode("system/latestVersion", v);
      toast(`system/latestVersion -> ${v} 변경 완료`, "success");
      renderDevStudio();
      return;
    }

    case "ops-restore-version": {
      const v = String(core?.APP_VERSION || "1.0.0");
      uiState.ops.latestVersionInput = v;
      await core.writeNode("system/latestVersion", v);
      toast(`system/latestVersion -> ${v} 복구 완료`, "success");
      renderDevStudio();
      return;
    }

    case "ops-grant-gold": {
      const p = core.getPlayer?.();
      if (!p) return;
      await core.savePlayerPatch({ gold: toNum(p.gold, 0) + 5000 });
      toast("황금 +5,000 지급 완료", "success");
      return;
    }

    case "ops-grant-food": {
      const p = core.getPlayer?.();
      if (!p) return;
      await core.savePlayerPatch({ food: toNum(p.food, 0) + 2000 });
      toast("식량 +2,000 지급 완료", "success");
      return;
    }

    case "ops-grant-materials": {
      const p = core.getPlayer?.();
      if (!p) return;
      await core.savePlayerPatch({ materials: toNum(p.materials, 0) + 200 });
      toast("기본 재료 +200 지급 완료", "success");
      return;
    }

    case "ops-grant-citizens": {
      // 중요: world 전체 덮어쓰기 금지 — 반드시 "world/tileCitizens" 슬래시 경로 패치 사용
      const p = core.getPlayer?.();
      if (!p) return;
      const existing = p.world?.tileCitizens && typeof p.world.tileCitizens === "object"
        ? deepClone(p.world.tileCitizens)
        : {};
      const homeKey = p.world?.homeTile || p.world?.capitalTile || Object.keys(existing)[0] || "0,0";
      existing[homeKey] = toNum(existing[homeKey], 0) + 50;
      await core.savePlayerPatch({ "world/tileCitizens": existing });
      toast(`본진(${homeKey}) 시민 +50 지급 완료`, "success");
      return;
    }

    case "ops-unlock-scouts": {
      // 중요: world 전체 덮어쓰기 금지 — 반드시 "world/scouts" 슬래시 경로 패치 사용
      const p = core.getPlayer?.();
      if (!p) return;
      const scouts = p.world?.scouts ? deepClone(p.world.scouts) : {};
      if (Array.isArray(scouts)) {
        scouts.forEach((sc) => {
          if (!sc || typeof sc !== "object") return;
          sc.movedThisTurn = false;
          sc.locked = false;
          sc.turnLocked = false;
          if (sc.maxMoves !== undefined) sc.movesLeft = sc.maxMoves;
        });
      } else if (typeof scouts === "object") {
        Object.values(scouts).forEach((sc) => {
          if (!sc || typeof sc !== "object") return;
          sc.movedThisTurn = false;
          sc.locked = false;
          sc.turnLocked = false;
          if (sc.maxMoves !== undefined) sc.movesLeft = sc.maxMoves;
        });
      }
      await core.savePlayerPatch({ "world/scouts": scouts });
      toast("정찰대/유닛 턴 이동 잠금 해제 완료", "success");
      return;
    }

    case "ops-grant-presets": {
      const presets = getPresetCardsList();
      if (!presets.length) return toast("PRESET_CARDS가 없습니다.", "error");
      const p = core.getPlayer?.();
      if (!p) return;
      const nextCards = Array.isArray(p.cards) ? deepClone(p.cards) : [];
      for (const preset of presets) {
        const norm = normalizeCardSafe(preset);
        norm.id = norm.templateId;
        delete norm._dbKey;
        const newUid = uid("card");
        nextCards.push({
          ...deepClone(norm),
          uid: newUid,
          instanceId: newUid,
          assignedArmyId: null,
          acquiredAt: Date.now(),
        });
      }
      await core.savePlayerPatch({ cards: nextCards });
      toast(`샘플 프리셋 카드 ${presets.length}종 지급 완료`, "success");
      return;
    }

    case "ops-resync-catalogs":
      await syncAllCatalogs();
      toast("전 서버 카탈로그 수동 재동기화 완료", "success");
      return;

    case "ops-refresh-player":
      uiState.ops.playerJsonCache = JSON.stringify(core?.getPlayer?.() || {}, null, 2);
      renderDevStudio();
      toast("플레이어 JSON 새로고침 완료", "info");
      return;

    case "ops-copy-player":
      try {
        const text = JSON.stringify(core?.getPlayer?.() || {}, null, 2);
        await navigator.clipboard.writeText(text);
        toast("플레이어 JSON이 클립보드에 복사되었습니다.", "success");
      } catch {
        toast("클립보드 복사에 실패했습니다.", "error");
      }
      return;
  }
}

function bindContainerEvents(container) {
  if (uiState.listenersBound && uiState.container === container) return;
  uiState.container = container;
  uiState.listenersBound = true;
  container.addEventListener("input", handleDevInputOrChange);
  container.addEventListener("change", handleDevInputOrChange);
  container.addEventListener("click", handleDevClick);
}

// ============================================================================
// 15. 모듈 등록 ({ mount, onEnter }) & 공용 DevStudioAPI 공개
// ============================================================================

const DevStudioAPI = {
  getCustomCatalogs,
  getCardTemplateById,
  syncAllCatalogs,
};

window.DevStudioAPI = DevStudioAPI;

function registerDevModule() {
  const core = getCore();
  if (!core) return false;

  startCatalogSubscriptions();

  if (typeof core.registerModule === "function") {
    core.registerModule("dev", {
      mount(container) {
        const el = container || document.getElementById("module-dev");
        if (!el) return;
        bindContainerEvents(el);
        startCatalogSubscriptions();
        if (core.state?.activeTab === "dev") {
          renderDevStudio();
        }
      },
      onEnter() {
        const el = uiState.container || document.getElementById("module-dev");
        if (el) bindContainerEvents(el);
        startCatalogSubscriptions();
        renderDevStudio();
      },
    });
  }

  if (typeof core.on === "function") {
    core.on("devAuthChanged", () => scheduleSafeDevRender(true));
    core.on("tabChanged", (tabId) => {
      if (tabId === "dev") scheduleSafeDevRender(true);
    });
  }

  return true;
}

if (!registerDevModule()) {
  window.addEventListener("DOMContentLoaded", () => {
    if (!registerDevModule()) {
      const retry = setInterval(() => {
        if (registerDevModule()) clearInterval(retry);
      }, 200);
      setTimeout(() => clearInterval(retry), 10000);
    }
  });
}

export { DevStudioAPI };
