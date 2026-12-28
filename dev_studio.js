/**
 * ============================================================================
 * [8단계 최종 모듈] dev_studio.js
 * - 만능 규칙 블록 해석기 (window.RuleEngine / export { RuleEngine })
 * - 전 서버 실시간 카탈로그 동기화 (일반 유저 포함 모든 클라이언트 자동 구독)
 *   · catalog/buildings -> PopBuildingAPI.registerCustomBuilding
 *   · catalog/ships     -> NavalArmyAPI.registerCustomShip
 *   · catalog/resources -> EconomyMarketAPI.registerCustomResource
 *   · catalog/synergies -> GameCore.registerSynergyHook (인접 시너지 히든 버프)
 *   · catalog/cards     -> EconomyMarketAPI.registerCustomCardTemplate
 * - DEV 통합 제작소 UI (#module-dev, state.isDev === true 전용)
 *   1) 카드 제작소 (URL/로컬 PNG 256x256 리사이즈 업로드 + 규칙 블록 조립)
 *   2) 건물 & 인접 시너지(히든 버프) 제작소
 *   3) 선박 & 커스텀 자원 제작소
 *   4) 만능 규칙 블록 실험실 (RuleEngine 시뮬레이터)
 *   5) 서버 운영 & DEV 샌드박스 도구
 * - 공용 API (window.DevStudioAPI / export { DevStudioAPI })
 * ============================================================================
 */

import { GameCore as ImportedGameCore } from "./firebase_core.js";

/* ============================================================================
 * 1. 코어/유틸리티 & 로딩 순서 방어 헬퍼
 * ============================================================================ */
function getCore() {
  return window.GameCore || ImportedGameCore || null;
}

function deepClone(obj) {
  if (obj === undefined || obj === null) return obj;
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

function sanitizeKey(raw) {
  return String(raw || "")
    .trim()
    .replace(/[.#$\[\]\/\s]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function toNum(val, fallback = 0) {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function parseCsvList(raw) {
  return String(raw || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function generateId(prefix = "custom") {
  const rand = Math.random().toString(36).slice(2, 7);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

function notify(msg, type = "info") {
  const core = getCore();
  if (core && typeof core.toast === "function") {
    core.toast(msg, type);
  } else if (core && typeof core.showToast === "function") {
    core.showToast(msg, type);
  } else {
    console.log(`[DevStudio:${type}] ${msg}`);
  }
}

/* ============================================================================
 * 2. 만능 규칙 블록 해석기 (window.RuleEngine & export { RuleEngine })
 * ============================================================================ */
const BLOCK_META = Object.freeze({
  timer: { label: "타이머", cssClass: "rule-timer", desc: "턴 주기/특정 턴 발동" },
  condition: { label: "조건", cssClass: "rule-condition", desc: "지형·HP%·승률 조건" },
  chance: { label: "확률", cssClass: "rule-chance", desc: "1~100% 확률 판정" },
  effect: { label: "효과", cssClass: "rule-effect", desc: "추가피해·배율·회복·방어·황금" }
});

function createDefaultBlock(type) {
  switch (type) {
    case "timer":
      return {
        id: generateId("blk"),
        type: "timer",
        trigger: "any",
        everyNTurns: 2,
        onTurn: 0
      };
    case "condition":
      return {
        id: generateId("blk"),
        type: "condition",
        trigger: "any",
        terrain: "any",
        hpBelowPct: 0,
        winRateAbove: 0
      };
    case "chance":
      return {
        id: generateId("blk"),
        type: "chance",
        trigger: "any",
        percent: 50
      };
    case "effect":
    default:
      return {
        id: generateId("blk"),
        type: "effect",
        trigger: "any",
        bonusDamage: 15,
        damageMult: 1,
        healHp: 0,
        shieldDef: 0,
        gainGold: 0,
        logText: "특수 전술 효과 발동!"
      };
  }
}

function normalizeTrigger(t) {
  const s = String(t || "any").trim();
  if (!s) return "any";
  return s;
}

function normalizeWinRateRatio(val) {
  const n = toNum(val, 0);
  if (n <= 0) return 0;
  return n > 1 ? Math.min(1, n / 100) : Math.min(1, n);
}

/**
 * 규칙 블록 배열을 평가하여 전투/효과 결과를 산출합니다.
 * - 게이트 블록(timer / condition / chance)은 AND 조건으로 연결되며,
 *   effect 블록 실행 후 새로운 게이트 블록이 나오면 새 조건 절(clause)로 리셋됩니다.
 */
function evaluateRuleBlocks(ruleBlocks, trigger = "onAttack", context = {}) {
  const result = {
    bonusDamage: 0,
    heal: 0,
    defBonus: 0,
    goldBonus: 0,
    damageMult: 1,
    triggered: false,
    logs: [],
    trace: []
  };

  if (!Array.isArray(ruleBlocks) || ruleBlocks.length === 0) {
    return result;
  }

  const core = getCore();
  const activeTrigger = normalizeTrigger(trigger);
  const turn = Math.max(1, Math.floor(toNum(context.turn ?? context.round ?? core?.getPlayer?.()?.world?.turn, 1)));
  const terrain = String(context.terrain || context.combatType || "land").toLowerCase();

  let hpPct = 100;
  if (context.hpPct !== undefined && context.hpPct !== null) {
    hpPct = Math.max(0, Math.min(100, toNum(context.hpPct, 100)));
  } else if (context.currentHp !== undefined && context.maxHp !== undefined && toNum(context.maxHp, 0) > 0) {
    hpPct = Math.max(0, Math.min(100, (toNum(context.currentHp, 0) / toNum(context.maxHp, 1)) * 100));
  } else if (context.card?.stats?.hp && context.card?.currentHp !== undefined) {
    hpPct = Math.max(0, Math.min(100, (toNum(context.card.currentHp, 0) / toNum(context.card.stats.hp, 1)) * 100));
  }

  const winRate =
    context.winRate !== undefined && context.winRate !== null
      ? normalizeWinRateRatio(context.winRate)
      : toNum(core?.getWinRate?.(), 0);

  const baseDamage = Math.max(
    0,
    toNum(context.baseDamage ?? context.damage ?? context.atk ?? context.card?.stats?.atk, 0)
  );
  const rngFn = typeof context.rng === "function" ? context.rng : Math.random;
  const cardName = context.cardName || context.card?.name || "카드";

  let gatePassed = true;
  let lastBlockWasEffect = false;

  for (let i = 0; i < ruleBlocks.length; i++) {
    const blk = ruleBlocks[i];
    if (!blk || typeof blk !== "object") continue;

    const bType = String(blk.type || "").toLowerCase();
    const bTrigger = normalizeTrigger(blk.trigger);

    // effect 이후 새로운 조건 블록이 시작되면 새 절(clause)로 게이트 초기화
    if (bType !== "effect" && lastBlockWasEffect) {
      gatePassed = true;
      lastBlockWasEffect = false;
    }

    // 트리거 필터링 (any가 아닌데 현재 트리거와 불일치 시 게이트 실패 처리)
    if (bTrigger !== "any" && activeTrigger !== "any" && bTrigger !== activeTrigger) {
      if (bType !== "effect") {
        gatePassed = false;
      }
      result.trace.push(`[#${i + 1} ${bType}] 트리거 불일치 (${bTrigger} != ${activeTrigger}) -> 스킵`);
      continue;
    }

    if (bType === "timer") {
      if (!gatePassed) {
        result.trace.push(`[#${i + 1} timer] 이전 조건 실패로 건너뜀`);
        continue;
      }
      const everyN = Math.max(0, Math.floor(toNum(blk.everyNTurns, 0)));
      const onTurn = Math.max(0, Math.floor(toNum(blk.onTurn, 0)));

      let pass = true;
      const reasons = [];

      if (onTurn > 0) {
        if (turn !== onTurn) {
          pass = false;
          reasons.push(`${onTurn}턴 지정 (현재 ${turn}턴)`);
        } else {
          reasons.push(`${onTurn}턴 일치`);
        }
      }
      if (everyN > 0) {
        if (turn % everyN !== 0) {
          pass = false;
          reasons.push(`매 ${everyN}턴 주기 미충족 (현재 ${turn}턴)`);
        } else {
          reasons.push(`매 ${everyN}턴 주기 충족`);
        }
      }

      gatePassed = gatePassed && pass;
      result.trace.push(`[#${i + 1} timer] ${pass ? "통과" : "실패"} (${reasons.join(", ") || "제한 없음"})`);
      continue;
    }

    if (bType === "condition") {
      if (!gatePassed) {
        result.trace.push(`[#${i + 1} condition] 이전 조건 실패로 건너뜀`);
        continue;
      }
      let pass = true;
      const reasons = [];

      const reqTerrain = String(blk.terrain || "any").toLowerCase();
      if (reqTerrain && reqTerrain !== "any") {
        if (terrain !== reqTerrain) {
          pass = false;
          reasons.push(`지형 불일치(요구:${reqTerrain}, 현재:${terrain})`);
        } else {
          reasons.push(`지형 일치(${reqTerrain})`);
        }
      }

      const hpBelow = toNum(blk.hpBelowPct, 0);
      if (hpBelow > 0) {
        if (hpPct > hpBelow) {
          pass = false;
          reasons.push(`HP ${hpBelow}% 이하 필요 (현재 ${hpPct.toFixed(0)}%)`);
        } else {
          reasons.push(`HP ${hpPct.toFixed(0)}% <= ${hpBelow}%`);
        }
      }

      const reqWinRate = normalizeWinRateRatio(blk.winRateAbove);
      if (reqWinRate > 0) {
        if (winRate < reqWinRate) {
          pass = false;
          reasons.push(`승률 ${(reqWinRate * 100).toFixed(0)}% 이상 필요 (현재 ${(winRate * 100).toFixed(0)}%)`);
        } else {
          reasons.push(`승률 ${(winRate * 100).toFixed(0)}% >= ${(reqWinRate * 100).toFixed(0)}%`);
        }
      }

      gatePassed = gatePassed && pass;
      result.trace.push(`[#${i + 1} condition] ${pass ? "통과" : "실패"} (${reasons.join(", ") || "무조건"})`);
      continue;
    }

    if (bType === "chance") {
      if (!gatePassed) {
        result.trace.push(`[#${i + 1} chance] 이전 조건 실패로 건너뜀`);
        continue;
      }
      const pct = Math.max(0, Math.min(100, toNum(blk.percent, 100)));
      const roll = rngFn() * 100;
      const pass = roll < pct;
      gatePassed = gatePassed && pass;
      result.trace.push(`[#${i + 1} chance] ${pass ? "성공" : "실패"} (주사위 ${roll.toFixed(1)} / 목표 ${pct}%)`);
      continue;
    }

    if (bType === "effect") {
      lastBlockWasEffect = true;
      if (!gatePassed) {
        result.trace.push(`[#${i + 1} effect] 조건 미충족으로 효과 미발동`);
        continue;
      }

      const flatBonus = toNum(blk.bonusDamage, 0);
      const mult = toNum(blk.damageMult, 1);
      const healHp = Math.max(0, toNum(blk.healHp, 0));
      const shieldDef = Math.max(0, toNum(blk.shieldDef, 0));
      const gainGold = Math.max(0, toNum(blk.gainGold, 0));

      let multExtra = 0;
      if (mult > 0 && mult !== 1) {
        result.damageMult = Number((result.damageMult * mult).toFixed(3));
        if (baseDamage > 0) {
          multExtra = Math.round(baseDamage * (mult - 1));
        }
      }

      const addedDmg = Math.round(flatBonus + multExtra);
      result.bonusDamage += addedDmg;
      result.heal += Math.round(healHp);
      result.defBonus += Math.round(shieldDef);
      result.goldBonus += Math.round(gainGold);
      result.triggered = true;

      const summaryParts = [];
      if (addedDmg !== 0) summaryParts.push(`추가피해 ${addedDmg > 0 ? "+" : ""}${addedDmg}`);
      if (mult !== 1 && mult > 0) summaryParts.push(`배율 ×${mult}`);
      if (healHp > 0) summaryParts.push(`회복 +${Math.round(healHp)}`);
      if (shieldDef > 0) summaryParts.push(`방어 +${Math.round(shieldDef)}`);
      if (gainGold > 0) summaryParts.push(`황금 +${Math.round(gainGold)}`);

      const customText = String(blk.logText || "").trim();
      const logLine = customText
        ? `[${cardName}] ${customText}${summaryParts.length ? ` (${summaryParts.join(", ")})` : ""}`
        : `[${cardName}] 규칙 효과 발동 (${summaryParts.join(", ") || "효과 적용"})`;

      result.logs.push(logLine);
      result.trace.push(`[#${i + 1} effect] 발동 -> ${summaryParts.join(", ") || "로그 출력"}`);
    }
  }

  return result;
}

export const RuleEngine = {
  BLOCK_META,
  createDefaultBlock,

  /**
   * 표준 평가 시그니처: RuleEngine.evaluate(ruleBlocks, trigger, context)
   */
  evaluate(ruleBlocks, trigger = "onAttack", context = {}) {
    return evaluateRuleBlocks(ruleBlocks, trigger, context);
  },

  /**
   * 역순 호환 시그니처: RuleEngine.run(trigger, ruleBlocks, context)
   * - 첫 인자가 배열이면 evaluate(ruleBlocks, trigger, context)로 자동 보정
   */
  run(triggerOrBlocks, blocksOrTrigger, context = {}) {
    if (Array.isArray(triggerOrBlocks)) {
      return evaluateRuleBlocks(triggerOrBlocks, blocksOrTrigger || "onAttack", context);
    }
    return evaluateRuleBlocks(blocksOrTrigger, triggerOrBlocks || "onAttack", context);
  },

  /**
   * 카드 객체 기반 시그니처: RuleEngine.execute(card, trigger, context)
   */
  execute(card, trigger = "onAttack", context = {}) {
    const blocks = Array.isArray(card) ? card : card?.ruleBlocks || [];
    const mergedCtx = {
      ...context,
      card: card && !Array.isArray(card) ? card : context.card,
      cardName: context.cardName || card?.name || "카드",
      baseDamage: context.baseDamage ?? context.atk ?? card?.stats?.atk ?? 0
    };
    return evaluateRuleBlocks(blocks, trigger, mergedCtx);
  }
};

window.RuleEngine = RuleEngine;

/* ============================================================================
 * 3. 전 서버 실시간 카탈로그 캐시 & 동기화 엔진 (일반 유저 포함 상시 작동)
 * ============================================================================ */
const catalogStore = {
  cards: {},
  buildings: {},
  synergies: {},
  ships: {},
  resources: {}
};

const syncState = {
  subscribed: false,
  unsubs: [],
  synergyHookRegistered: false,
  retryTimer: null,
  retryCount: 0,
  registeredSkillIds: new Set()
};

const STAT_LABELS = {
  production: "생산",
  defense: "방어",
  attack: "공격",
  training: "훈련"
};

/**
 * 커스텀 건물 인접 시너지(히든 패시브 버프) 훅
 * - catalog/synergies의 모든 규칙을 현재 buildingsMap의 상하좌우 인접 타일에 적용
 */
function customSynergyEvaluator(buildingsMap) {
  const output = {};
  if (!buildingsMap || typeof buildingsMap !== "object") return output;

  const rules = Object.values(catalogStore.synergies || {}).filter(
    (r) => r && typeof r === "object" && r.tagA && r.tagB
  );
  if (rules.length === 0) return output;

  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1]
  ];

  for (const [tileKey, b] of Object.entries(buildingsMap)) {
    if (!b || typeof b !== "object") continue;
    const tags = Array.isArray(b.categoryTags) ? b.categoryTags.map((t) => String(t).toLowerCase()) : [];
    if (tags.length === 0) continue;

    let bx = toNum(b.x, NaN);
    let by = toNum(b.y, NaN);
    if (!Number.isFinite(bx) || !Number.isFinite(by)) {
      const parts = String(tileKey).split(",");
      bx = toNum(parts[0], NaN);
      by = toNum(parts[1], NaN);
    }
    if (!Number.isFinite(bx) || !Number.isFinite(by)) continue;

    const matchedIds = new Set();
    const buffs = [];

    for (const rule of rules) {
      const tagA = String(rule.tagA).trim().toLowerCase();
      const tagB = String(rule.tagB).trim().toLowerCase();
      if (!tagA || !tagB) continue;

      const hasA = tags.includes(tagA);
      const hasB = tags.includes(tagB);
      if (!hasA && !hasB) continue;

      let neighborMatched = false;
      for (const [dx, dy] of dirs) {
        const nKey = `${bx + dx},${by + dy}`;
        const nb = buildingsMap[nKey];
        if (!nb || typeof nb !== "object") continue;
        const nTags = Array.isArray(nb.categoryTags) ? nb.categoryTags.map((t) => String(t).toLowerCase()) : [];
        if ((hasA && nTags.includes(tagB)) || (hasB && nTags.includes(tagA))) {
          neighborMatched = true;
          break;
        }
      }

      if (neighborMatched && !matchedIds.has(rule.id)) {
        matchedIds.add(rule.id);
        const mult = Math.max(0.1, toNum(rule.multiplier, 1.25));
        const stat = String(rule.stat || "production");
        const statKor = STAT_LABELS[stat] || stat;
        buffs.push({
          id: rule.id,
          name: rule.name || rule.id,
          label: `${rule.name || rule.id} (${statKor} ×${mult})`,
          stat,
          appliesTo: stat,
          multiplier: mult,
          description: rule.description || "",
          source: "dev_custom"
        });
      }
    }

    if (buffs.length > 0) {
      output[tileKey] = buffs;
    }
  }

  return output;
}

function ensureSynergyHookRegistered() {
  const core = getCore();
  if (!core || typeof core.registerSynergyHook !== "function") return false;
  if (!syncState.synergyHookRegistered) {
    core.registerSynergyHook(customSynergyEvaluator);
    syncState.synergyHookRegistered = true;
  }
  return true;
}

/**
 * 캐시된 커스텀 카탈로그를 4~7번 외부 모듈 공용 API에 안전 주입
 * 반환값: 아직 로드되지 않은 외부 API가 있으면 false
 */
function injectCatalogsIntoExternalAPIs() {
  let allApisReady = true;

  // 1) 건물 카탈로그 -> PopBuildingAPI
  if (window.PopBuildingAPI && typeof window.PopBuildingAPI.registerCustomBuilding === "function") {
    for (const def of Object.values(catalogStore.buildings || {})) {
      if (!def || !def.type) continue;
      try {
        window.PopBuildingAPI.registerCustomBuilding(deepClone(def));
      } catch (err) {
        console.warn("[DevStudio] 건물 주입 오류:", def.type, err);
      }
    }
  } else {
    allApisReady = false;
  }

  // 2) 선박 카탈로그 -> NavalArmyAPI
  if (window.NavalArmyAPI && typeof window.NavalArmyAPI.registerCustomShip === "function") {
    for (const def of Object.values(catalogStore.ships || {})) {
      if (!def || !def.type) continue;
      try {
        window.NavalArmyAPI.registerCustomShip(deepClone(def));
      } catch (err) {
        console.warn("[DevStudio] 선박 주입 오류:", def.type, err);
      }
    }
  } else {
    allApisReady = false;
  }

  // 3) 자원 & 카드 카탈로그 -> EconomyMarketAPI
  if (window.EconomyMarketAPI) {
    if (typeof window.EconomyMarketAPI.registerCustomResource === "function") {
      for (const def of Object.values(catalogStore.resources || {})) {
        if (!def || !def.id) continue;
        try {
          window.EconomyMarketAPI.registerCustomResource(deepClone(def));
        } catch (err) {
          console.warn("[DevStudio] 자원 주입 오류:", def.id, err);
        }
      }
    }
    if (typeof window.EconomyMarketAPI.registerCustomCardTemplate === "function") {
      for (const def of Object.values(catalogStore.cards || {})) {
        if (!def || !def.templateId) continue;
        try {
          window.EconomyMarketAPI.registerCustomCardTemplate(deepClone(def));
        } catch (err) {
          console.warn("[DevStudio] 카드 주입 오류:", def.templateId, err);
        }
      }
    }
  } else {
    allApisReady = false;
  }

  // 4) 커스텀 카드 스킬 핸들러 보조 연결 -> CombatSystemAPI
  if (window.CombatSystemAPI && typeof window.CombatSystemAPI.registerCardSkillHandler === "function") {
    for (const def of Object.values(catalogStore.cards || {})) {
      if (!def || !def.templateId) continue;
      const skillKey = `dev_rule_${def.templateId}`;
      if (!syncState.registeredSkillIds.has(skillKey) && Array.isArray(def.ruleBlocks) && def.ruleBlocks.length > 0) {
        try {
          window.CombatSystemAPI.registerCardSkillHandler(skillKey, (ctx = {}) => {
            const res = RuleEngine.evaluate(def.ruleBlocks, ctx.trigger || "onAttack", {
              ...ctx,
              cardName: def.name,
              baseDamage: ctx.baseDamage ?? def.stats?.atk ?? 0
            });
            return {
              bonusDamage: res.bonusDamage,
              log: res.logs.join(" / ")
            };
          });
          syncState.registeredSkillIds.add(skillKey);
        } catch (err) {
          console.warn("[DevStudio] 전투 스킬 훅 등록 오류:", def.templateId, err);
        }
      }
    }
  } else {
    allApisReady = false;
  }

  // 5) 시너지 훅 등록 & 재평가
  ensureSynergyHookRegistered();

  return allApisReady;
}

function scheduleExternalApiSync() {
  const ready = injectCatalogsIntoExternalAPIs();
  if (ready) {
    if (syncState.retryTimer) {
      clearTimeout(syncState.retryTimer);
      syncState.retryTimer = null;
    }
    syncState.retryCount = 0;
    return;
  }

  if (syncState.retryTimer || syncState.retryCount >= 30) return;
  syncState.retryCount += 1;
  syncState.retryTimer = setTimeout(() => {
    syncState.retryTimer = null;
    scheduleExternalApiSync();
  }, 500);
}

/**
 * 공유 DB 5개 카탈로그 노드 실시간 구독 시작 (DEV 여부와 무관하게 전 유저 작동)
 */
function startRealtimeCatalogSubscriptions() {
  const core = getCore();
  if (!core || !core.db || typeof core.subscribeNode !== "function") {
    return false;
  }
  if (syncState.subscribed) return true;

  syncState.subscribed = true;
  ensureSynergyHookRegistered();

  const bindNode = (nodePath, storeKey, onAfterUpdate) => {
    try {
      const unsub = core.subscribeNode(nodePath, (val) => {
        catalogStore[storeKey] = val && typeof val === "object" ? deepClone(val) : {};
        scheduleExternalApiSync();
        if (typeof onAfterUpdate === "function") onAfterUpdate();
        refreshDevUIIfMounted();
      });
      if (typeof unsub === "function") syncState.unsubs.push(unsub);
    } catch (err) {
      console.error(`[DevStudio] ${nodePath} 구독 실패:`, err);
    }
  };

  bindNode("catalog/buildings", "buildings");
  bindNode("catalog/ships", "ships");
  bindNode("catalog/resources", "resources");
  bindNode("catalog/cards", "cards");
  bindNode("catalog/synergies", "synergies", () => {
    const c = getCore();
    if (c && typeof c.evaluateSynergies === "function") {
      try {
        c.evaluateSynergies();
      } catch (err) {
        console.warn("[DevStudio] 시너지 재평가 경고:", err);
      }
    }
  });

  return true;
}

/**
 * 수동 전체 카탈로그 재동기화 (DevStudioAPI.syncAllCatalogs)
 */
async function syncAllCatalogs() {
  const core = getCore();
  if (!core || !core.db || typeof core.readNode !== "function") {
    return deepClone(catalogStore);
  }

  const keys = ["cards", "buildings", "synergies", "ships", "resources"];
  await Promise.all(
    keys.map(async (k) => {
      try {
        const data = await core.readNode(`catalog/${k}`);
        catalogStore[k] = data && typeof data === "object" ? deepClone(data) : {};
      } catch (err) {
        console.warn(`[DevStudio] catalog/${k} 읽기 오류:`, err);
      }
    })
  );

  scheduleExternalApiSync();
  if (typeof core.evaluateSynergies === "function") {
    try {
      core.evaluateSynergies();
    } catch {}
  }
  refreshDevUIIfMounted();
  return deepClone(catalogStore);
}

/* ============================================================================
 * 4. PNG 이미지 리사이즈 (Canvas 최대 256x256 -> Base64 DataURL)
 * ============================================================================ */
function resizeImageFileToDataUrl(file, maxSize = 256) {
  return new Promise((resolve, reject) => {
    if (!file) {
      reject(new Error("파일이 선택되지 않았습니다."));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("이미지를 읽는 중 오류가 발생했습니다."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("유효한 이미지 파일이 아닙니다."));
      img.onload = () => {
        let width = img.naturalWidth || img.width;
        let height = img.naturalHeight || img.height;
        if (width <= 0 || height <= 0) {
          reject(new Error("이미지 크기를 확인할 수 없습니다."));
          return;
        }
        if (width > maxSize || height > maxSize) {
          const ratio = Math.min(maxSize / width, maxSize / height);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        try {
          let dataUrl = canvas.toDataURL("image/png");
          // Firebase DB 용량 절감: PNG가 160KB 초과 시 WebP로 1차 압축 시도
          if (dataUrl.length > 160000) {
            const webpUrl = canvas.toDataURL("image/webp", 0.85);
            if (webpUrl.startsWith("data:image/webp") && webpUrl.length < dataUrl.length) {
              dataUrl = webpUrl;
            }
          }
          resolve({ dataUrl, width, height });
        } catch (err) {
          reject(err);
        }
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

/* ============================================================================
 * 5. DEV 제작소 UI 상태 & 클린 텍스트 테마 스타일 주입
 * ============================================================================ */
const uiState = {
  container: null,
  activeSubTab: "cards", // cards | buildings | ships | lab | ops
  cardForm: {
    templateId: "",
    name: "",
    grade: "R",
    atk: 25,
    def: 15,
    hp: 120,
    speed: 10,
    costGold: 150,
    costMatKey: "iron",
    costMatQty: 10,
    desc: "",
    imageUrl: "",
    isPixelArt: false,
    ruleBlocks: []
  },
  cardSimOutput: "",
  buildingForm: {
    type: "",
    name: "",
    categoryTags: "industrial",
    requiredWorkers: 10,
    allowedTerrains: "plain, forest",
    costGold: 120,
    costWood: 30,
    costStone: 20,
    costIron: 10,
    prodGold: 15,
    prodFood: 0,
    prodWood: 0,
    prodStone: 0,
    prodIron: 5,
    description: ""
  },
  synergyForm: {
    id: "",
    name: "",
    tagA: "industrial",
    tagB: "industrial",
    stat: "production",
    multiplier: 1.35,
    description: ""
  },
  shipForm: {
    type: "",
    name: "",
    desc: "",
    costWood: 60,
    costIron: 35,
    costGold: 220,
    maxHp: 180,
    capacity: 40
  },
  resourceForm: {
    id: "",
    name: "",
    category: "metal",
    tier: 2,
    basePrice: 85,
    craftGold: 25,
    desc: ""
  },
  lab: {
    selectedCardId: "__draft__",
    trigger: "onAttack",
    terrain: "land",
    turn: 2,
    hpPct: 60,
    winRatePct: 65,
    baseAtk: 40,
    blocks: [
      { id: "lab_1", type: "timer", trigger: "any", everyNTurns: 2, onTurn: 0 },
      { id: "lab_2", type: "condition", trigger: "any", terrain: "land", hpBelowPct: 80, winRateAbove: 50 },
      { id: "lab_3", type: "chance", trigger: "any", percent: 75 },
      { id: "lab_4", type: "effect", trigger: "any", bonusDamage: 25, damageMult: 1.25, healHp: 10, shieldDef: 5, gainGold: 20, logText: "제국 집중 포화!" }
    ],
    lastOutput: null
  }
};

function injectDevStudioStyles() {
  if (document.getElementById("dev-studio-clean-styles")) return;
  const style = document.createElement("style");
  style.id = "dev-studio-clean-styles";
  style.textContent = `
    .dev-wrap {
      display: flex;
      flex-direction: column;
      gap: 14px;
      padding: 12px;
      color: var(--text-primary, #e6e8ec);
      font-size: 13px;
      line-height: 1.45;
    }
    .dev-lock-box {
      border: 1px solid var(--border-color, #2f3542);
      background: var(--bg-panel, #161920);
      border-radius: 8px;
      padding: 28px 18px;
      text-align: center;
      max-width: 520px;
      margin: 24px auto;
    }
    .dev-lock-box h3 {
      margin: 0 0 8px 0;
      font-size: 16px;
      font-weight: 700;
    }
    .dev-lock-box p {
      margin: 0;
      color: var(--text-muted, #9aa3b2);
    }
    .dev-header {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding-bottom: 10px;
      border-bottom: 1px solid var(--border-color, #2f3542);
    }
    .dev-header-title {
      font-size: 16px;
      font-weight: 700;
      margin: 0;
    }
    .dev-header-sub {
      font-size: 12px;
      color: var(--text-muted, #9aa3b2);
    }
    .dev-subtabs {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      border-bottom: 1px solid var(--border-color, #2f3542);
      padding-bottom: 8px;
    }
    .dev-subtab-btn {
      background: transparent;
      color: var(--text-muted, #9aa3b2);
      border: 1px solid var(--border-color, #2f3542);
      border-radius: 6px;
      padding: 7px 12px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .dev-subtab-btn.active {
      background: var(--bg-elevated, #232834);
      color: var(--text-primary, #f3f5f8);
      border-color: var(--accent, #c9a227);
    }
    .dev-grid-2 {
      display: grid;
      grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr);
      gap: 14px;
      align-items: start;
    }
    .dev-grid-equal {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 14px;
      align-items: start;
    }
    @media (max-width: 900px) {
      .dev-grid-2, .dev-grid-equal {
        grid-template-columns: 1fr;
      }
    }
    .dev-panel {
      border: 1px solid var(--border-color, #2f3542);
      background: var(--bg-panel, #161920);
      border-radius: 8px;
      padding: 14px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .dev-panel-title {
      margin: 0;
      font-size: 14px;
      font-weight: 700;
      padding-bottom: 8px;
      border-bottom: 1px solid var(--border-color, #2a303c);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .dev-form-row {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
    }
    .dev-form-row-3 {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 8px;
    }
    .dev-form-row-4 {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 8px;
    }
    @media (max-width: 600px) {
      .dev-form-row-3, .dev-form-row-4 {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
    }
    .dev-field {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .dev-field label {
      font-size: 11px;
      font-weight: 600;
      color: var(--text-muted, #9aa3b2);
    }
    .dev-input, .dev-select, .dev-textarea {
      width: 100%;
      box-sizing: border-box;
      background: var(--bg-input, #101319);
      color: var(--text-primary, #eef0f4);
      border: 1px solid var(--border-color, #313846);
      border-radius: 5px;
      padding: 6px 8px;
      font-size: 12px;
      font-family: inherit;
    }
    .dev-textarea {
      min-height: 54px;
      resize: vertical;
    }
    .dev-checkbox-row {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      cursor: pointer;
    }
    .dev-btn-row {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      align-items: center;
    }
    .dev-btn {
      background: var(--bg-elevated, #232834);
      color: var(--text-primary, #eef0f4);
      border: 1px solid var(--border-color, #3b4354);
      border-radius: 5px;
      padding: 6px 11px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .dev-btn:hover {
      border-color: var(--accent, #c9a227);
    }
    .dev-btn-primary {
      background: #2c3548;
      border-color: var(--accent, #c9a227);
      color: #f6e7b8;
    }
    .dev-btn-danger {
      background: #2b1d20;
      border-color: #7c3a43;
      color: #f0b8bf;
    }
    .dev-btn-sm {
      padding: 3px 7px;
      font-size: 11px;
    }
    .dev-list {
      display: flex;
      flex-direction: column;
      gap: 8px;
      max-height: 420px;
      overflow-y: auto;
    }
    .dev-list-item {
      border: 1px solid var(--border-color, #2c3240);
      background: var(--bg-input, #11141b);
      border-radius: 6px;
      padding: 9px 10px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .dev-list-item-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
    }
    .dev-muted {
      color: var(--text-muted, #9aa3b2);
      font-size: 11px;
    }
    .dev-rule-list {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .dev-rule-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      margin-bottom: 6px;
    }
    .dev-rule-title {
      font-size: 12px;
      font-weight: 700;
    }
    .dev-preview-wrap {
      display: flex;
      justify-content: center;
      padding: 8px 0;
    }
    .dev-preview-wrap .unit-card {
      width: 240px;
      max-width: 100%;
    }
    .dev-log-box {
      background: #0e1117;
      border: 1px solid var(--border-color, #2c3240);
      border-radius: 6px;
      padding: 10px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 11px;
      white-space: pre-wrap;
      word-break: break-word;
      max-height: 260px;
      overflow-y: auto;
      color: #d6dce6;
    }
    .dev-json-pre {
      background: #0e1117;
      border: 1px solid var(--border-color, #2c3240);
      border-radius: 6px;
      padding: 12px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 11px;
      max-height: 460px;
      overflow: auto;
      margin: 0;
      color: #cfd6e2;
    }
    .dev-divider {
      border: 0;
      border-top: 1px solid var(--border-color, #2a303c);
      margin: 4px 0;
    }
  `;
  document.head.appendChild(style);
}

/* ============================================================================
 * 6. 공통 UI 렌더링 조각 (카드 미리보기 & 규칙 블록 조립기)
 * ============================================================================ */
function renderCardPreviewHtml(c) {
  const name = escapeHtml(c.name || "이름 없는 유닛");
  const grade = escapeHtml(c.grade || "R");
  const desc = escapeHtml(c.desc || "설명 없음");
  const hasImg = Boolean(String(c.imageUrl || "").trim());
  const pixelClass = c.isPixelArt ? " pixel-art" : "";
  const ruleCount = Array.isArray(c.ruleBlocks) ? c.ruleBlocks.length : 0;

  return `
    <div class="unit-card">
      <div class="unit-card-art ratio-4x3">
        ${
          hasImg
            ? `<img src="${escapeHtml(c.imageUrl)}" alt="${name}" class="${pixelClass.trim()}" style="width:100%;height:100%;object-fit:contain;" />`
            : `<div class="unit-card-fallback">${name.slice(0, 2) || "🃏"}</div>`
        }
      </div>
      <div style="padding:8px;display:flex;flex-direction:column;gap:4px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
          <strong style="font-size:13px;">${name}</strong>
          <span class="synergy-badge">${grade}</span>
        </div>
        <div class="dev-muted">ATK ${toNum(c.atk, 0)} · DEF ${toNum(c.def, 0)} · HP ${toNum(c.hp, 0)} · SPD ${toNum(c.speed, 0)}</div>
        <div class="dev-muted">비용: 황금 ${toNum(c.costGold, 0)}${c.costMatKey && toNum(c.costMatQty, 0) > 0 ? ` + ${escapeHtml(c.costMatKey)} ${toNum(c.costMatQty, 0)}` : ""}</div>
        <div class="dev-muted">규칙 블록: ${ruleCount}개</div>
        <div style="font-size:11px;color:var(--text-primary,#d8dde6);margin-top:2px;">${desc}</div>
      </div>
    </div>
  `;
}

function renderRuleBlocksEditorHtml(blocks, scopePrefix) {
  if (!Array.isArray(blocks) || blocks.length === 0) {
    return `<div class="dev-muted">부착된 규칙 블록이 없습니다. 위 버튼으로 타이머·조건·확률·효과 블록을 추가하세요.</div>`;
  }

  return blocks
    .map((blk, idx) => {
      const meta = BLOCK_META[blk.type] || BLOCK_META.effect;
      const triggerVal = blk.trigger || "any";

      let fieldsHtml = "";
      if (blk.type === "timer") {
        fieldsHtml = `
          <div class="dev-form-row-3">
            <div class="dev-field">
              <label>트리거</label>
              <select class="dev-select" data-rule-scope="${scopePrefix}" data-rule-idx="${idx}" data-rule-key="trigger">
                <option value="any" ${triggerVal === "any" ? "selected" : ""}>항상 (any)</option>
                <option value="onAttack" ${triggerVal === "onAttack" ? "selected" : ""}>공격 시 (onAttack)</option>
                <option value="turnStart" ${triggerVal === "turnStart" ? "selected" : ""}>턴 시작 (turnStart)</option>
              </select>
            </div>
            <div class="dev-field">
              <label>매 N턴마다 (everyNTurns)</label>
              <input type="number" min="0" class="dev-input" data-rule-scope="${scopePrefix}" data-rule-idx="${idx}" data-rule-key="everyNTurns" value="${toNum(blk.everyNTurns, 0)}" />
            </div>
            <div class="dev-field">
              <label>특정 턴 지정 (onTurn, 0=미사용)</label>
              <input type="number" min="0" class="dev-input" data-rule-scope="${scopePrefix}" data-rule-idx="${idx}" data-rule-key="onTurn" value="${toNum(blk.onTurn, 0)}" />
            </div>
          </div>
        `;
      } else if (blk.type === "condition") {
        const terr = blk.terrain || "any";
        fieldsHtml = `
          <div class="dev-form-row-4">
            <div class="dev-field">
              <label>트리거</label>
              <select class="dev-select" data-rule-scope="${scopePrefix}" data-rule-idx="${idx}" data-rule-key="trigger">
                <option value="any" ${triggerVal === "any" ? "selected" : ""}>항상 (any)</option>
                <option value="onAttack" ${triggerVal === "onAttack" ? "selected" : ""}>공격 시 (onAttack)</option>
                <option value="turnStart" ${triggerVal === "turnStart" ? "selected" : ""}>턴 시작 (turnStart)</option>
              </select>
            </div>
            <div class="dev-field">
              <label>전투 지형</label>
              <select class="dev-select" data-rule-scope="${scopePrefix}" data-rule-idx="${idx}" data-rule-key="terrain">
                <option value="any" ${terr === "any" ? "selected" : ""}>무관 (any)</option>
                <option value="land" ${terr === "land" ? "selected" : ""}>육지 (land)</option>
                <option value="river" ${terr === "river" ? "selected" : ""}>강변 (river)</option>
                <option value="naval" ${terr === "naval" ? "selected" : ""}>해상 (naval)</option>
              </select>
            </div>
            <div class="dev-field">
              <label>HP 이하 % (0=무관)</label>
              <input type="number" min="0" max="100" class="dev-input" data-rule-scope="${scopePrefix}" data-rule-idx="${idx}" data-rule-key="hpBelowPct" value="${toNum(blk.hpBelowPct, 0)}" />
            </div>
            <div class="dev-field">
              <label>승률 이상 % (0=무관)</label>
              <input type="number" min="0" max="100" class="dev-input" data-rule-scope="${scopePrefix}" data-rule-idx="${idx}" data-rule-key="winRateAbove" value="${toNum(blk.winRateAbove, 0)}" />
            </div>
          </div>
        `;
      } else if (blk.type === "chance") {
        fieldsHtml = `
          <div class="dev-form-row">
            <div class="dev-field">
              <label>트리거</label>
              <select class="dev-select" data-rule-scope="${scopePrefix}" data-rule-idx="${idx}" data-rule-key="trigger">
                <option value="any" ${triggerVal === "any" ? "selected" : ""}>항상 (any)</option>
                <option value="onAttack" ${triggerVal === "onAttack" ? "selected" : ""}>공격 시 (onAttack)</option>
                <option value="turnStart" ${triggerVal === "turnStart" ? "selected" : ""}>턴 시작 (turnStart)</option>
              </select>
            </div>
            <div class="dev-field">
              <label>발동 확률 (1~100%)</label>
              <input type="number" min="1" max="100" class="dev-input" data-rule-scope="${scopePrefix}" data-rule-idx="${idx}" data-rule-key="percent" value="${toNum(blk.percent, 50)}" />
            </div>
          </div>
        `;
      } else {
        fieldsHtml = `
          <div class="dev-form-row-3">
            <div class="dev-field">
              <label>트리거</label>
              <select class="dev-select" data-rule-scope="${scopePrefix}" data-rule-idx="${idx}" data-rule-key="trigger">
                <option value="any" ${triggerVal === "any" ? "selected" : ""}>항상 (any)</option>
                <option value="onAttack" ${triggerVal === "onAttack" ? "selected" : ""}>공격 시 (onAttack)</option>
                <option value="turnStart" ${triggerVal === "turnStart" ? "selected" : ""}>턴 시작 (turnStart)</option>
              </select>
            </div>
            <div class="dev-field">
              <label>추가 피해 (bonusDamage)</label>
              <input type="number" class="dev-input" data-rule-scope="${scopePrefix}" data-rule-idx="${idx}" data-rule-key="bonusDamage" value="${toNum(blk.bonusDamage, 0)}" />
            </div>
            <div class="dev-field">
              <label>피해 배율 (damageMult)</label>
              <input type="number" step="0.05" min="0.1" class="dev-input" data-rule-scope="${scopePrefix}" data-rule-idx="${idx}" data-rule-key="damageMult" value="${toNum(blk.damageMult, 1)}" />
            </div>
          </div>
          <div class="dev-form-row-3" style="margin-top:6px;">
            <div class="dev-field">
              <label>HP 회복 (healHp)</label>
              <input type="number" min="0" class="dev-input" data-rule-scope="${scopePrefix}" data-rule-idx="${idx}" data-rule-key="healHp" value="${toNum(blk.healHp, 0)}" />
            </div>
            <div class="dev-field">
              <label>방어 보호막 (shieldDef)</label>
              <input type="number" min="0" class="dev-input" data-rule-scope="${scopePrefix}" data-rule-idx="${idx}" data-rule-key="shieldDef" value="${toNum(blk.shieldDef, 0)}" />
            </div>
            <div class="dev-field">
              <label>황금 획득 (gainGold)</label>
              <input type="number" min="0" class="dev-input" data-rule-scope="${scopePrefix}" data-rule-idx="${idx}" data-rule-key="gainGold" value="${toNum(blk.gainGold, 0)}" />
            </div>
          </div>
          <div class="dev-field" style="margin-top:6px;">
            <label>전투 로그 문구 (logText)</label>
            <input type="text" class="dev-input" data-rule-scope="${scopePrefix}" data-rule-idx="${idx}" data-rule-key="logText" value="${escapeHtml(blk.logText || "")}" placeholder="예: 철갑 기병 돌격 발동!" />
          </div>
        `;
      }

      return `
        <div class="rule-block ${meta.cssClass}">
          <div class="dev-rule-head">
            <span class="dev-rule-title">#${idx + 1} [${meta.label}] <span class="dev-muted">${meta.desc}</span></span>
            <div class="dev-btn-row">
              <button type="button" class="dev-btn dev-btn-sm" data-rule-move="up" data-rule-scope="${scopePrefix}" data-rule-idx="${idx}" ${idx === 0 ? "disabled" : ""}>▲</button>
              <button type="button" class="dev-btn dev-btn-sm" data-rule-move="down" data-rule-scope="${scopePrefix}" data-rule-idx="${idx}" ${idx === blocks.length - 1 ? "disabled" : ""}>▼</button>
              <button type="button" class="dev-btn dev-btn-sm dev-btn-danger" data-rule-del="1" data-rule-scope="${scopePrefix}" data-rule-idx="${idx}">삭제</button>
            </div>
          </div>
          ${fieldsHtml}
        </div>
      `;
    })
    .join("");
}

/* ============================================================================
 * 7. 서브 탭 1~5 렌더링 함수
 * ============================================================================ */
function renderSubTabCards() {
  const c = uiState.cardForm;
  const savedCards = Object.values(catalogStore.cards || {});

  return `
    <div class="dev-grid-2">
      <div class="dev-panel">
        <h4 class="dev-panel-title">
          <span>커스텀 카드 제작 & 규칙 블록 조립</span>
          <button type="button" class="dev-btn dev-btn-sm" id="btn-dev-card-reset">신규 작성</button>
        </h4>

        <div class="dev-form-row-3">
          <div class="dev-field">
            <label>템플릿 ID (templateId)</label>
            <input id="dev-card-id" class="dev-input" value="${escapeHtml(c.templateId)}" placeholder="예: iron_vanguard" />
          </div>
          <div class="dev-field">
            <label>카드 이름</label>
            <input id="dev-card-name" class="dev-input" value="${escapeHtml(c.name)}" placeholder="예: 철갑 선봉대" />
          </div>
          <div class="dev-field">
            <label>등급</label>
            <select id="dev-card-grade" class="dev-select">
              ${["N", "R", "SR", "SSR"]
                .map((g) => `<option value="${g}" ${c.grade === g ? "selected" : ""}>${g}</option>`)
                .join("")}
            </select>
          </div>
        </div>

        <div class="dev-form-row-4">
          <div class="dev-field">
            <label>공격력 (ATK)</label>
            <input id="dev-card-atk" type="number" min="1" class="dev-input" value="${toNum(c.atk, 25)}" />
          </div>
          <div class="dev-field">
            <label>방어력 (DEF)</label>
            <input id="dev-card-def" type="number" min="0" class="dev-input" value="${toNum(c.def, 15)}" />
          </div>
          <div class="dev-field">
            <label>체력 (HP)</label>
            <input id="dev-card-hp" type="number" min="10" class="dev-input" value="${toNum(c.hp, 120)}" />
          </div>
          <div class="dev-field">
            <label>속도 (SPD)</label>
            <input id="dev-card-speed" type="number" min="1" class="dev-input" value="${toNum(c.speed, 10)}" />
          </div>
        </div>

        <div class="dev-form-row-3">
          <div class="dev-field">
            <label>고용 황금 (gold)</label>
            <input id="dev-card-gold" type="number" min="0" class="dev-input" value="${toNum(c.costGold, 150)}" />
          </div>
          <div class="dev-field">
            <label>필요 재료 키 (선택)</label>
            <input id="dev-card-mat-key" class="dev-input" value="${escapeHtml(c.costMatKey)}" placeholder="iron, wood 등" />
          </div>
          <div class="dev-field">
            <label>필요 재료 수량</label>
            <input id="dev-card-mat-qty" type="number" min="0" class="dev-input" value="${toNum(c.costMatQty, 0)}" />
          </div>
        </div>

        <div class="dev-field">
          <label>카드 설명</label>
          <textarea id="dev-card-desc" class="dev-textarea" placeholder="카드 전술 역할 및 특수 능력 설명">${escapeHtml(c.desc)}</textarea>
        </div>

        <hr class="dev-divider" />

        <div class="dev-field">
          <label>PNG 스킨 방식 1: 이미지 URL 또는 저장소 경로 (./assets/파일명.png)</label>
          <input id="dev-card-img-url" class="dev-input" value="${escapeHtml(c.imageUrl)}" placeholder="./assets/knight.png 또는 https://... 또는 아래 파일 업로드" />
        </div>

        <div class="dev-form-row">
          <div class="dev-field">
            <label>PNG 스킨 방식 2: 로컬 이미지 업로드 (자동 256×256 리사이즈)</label>
            <input id="dev-card-img-file" type="file" accept="image/png,image/webp,image/jpeg" class="dev-input" />
          </div>
          <div class="dev-field" style="justify-content:flex-end;">
            <label class="dev-checkbox-row">
              <input id="dev-card-pixel" type="checkbox" ${c.isPixelArt ? "checked" : ""} />
              <span>픽셀 아트 선명하게 (.pixel-art)</span>
            </label>
            <button type="button" class="dev-btn dev-btn-sm" id="btn-dev-card-clear-img" style="margin-top:4px;width:fit-content;">스킨 비우기</button>
          </div>
        </div>

        <hr class="dev-divider" />

        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px;">
          <strong style="font-size:13px;">규칙 블록 조립기 (RuleEngine)</strong>
          <div class="dev-btn-row">
            <button type="button" class="dev-btn dev-btn-sm" data-add-rule="timer" data-rule-scope="card">+ 타이머</button>
            <button type="button" class="dev-btn dev-btn-sm" data-add-rule="condition" data-rule-scope="card">+ 조건</button>
            <button type="button" class="dev-btn dev-btn-sm" data-add-rule="chance" data-rule-scope="card">+ 확률</button>
            <button type="button" class="dev-btn dev-btn-sm" data-add-rule="effect" data-rule-scope="card">+ 효과</button>
          </div>
        </div>

        <div id="dev-card-rule-list" class="dev-rule-list">
          ${renderRuleBlocksEditorHtml(c.ruleBlocks, "card")}
        </div>

        <div class="dev-btn-row" style="margin-top:4px;">
          <button type="button" class="dev-btn dev-btn-primary" id="btn-dev-card-save">DB 저장 & 전 서버 반영</button>
          <button type="button" class="dev-btn" id="btn-dev-card-sim">즉시 테스트 시뮬레이션</button>
          <button type="button" class="dev-btn" id="btn-dev-card-grant">내 계정에 테스트 카드 1장 즉시 지급</button>
        </div>

        ${
          uiState.cardSimOutput
            ? `<div id="dev-card-sim-output" class="dev-log-box">${escapeHtml(uiState.cardSimOutput)}</div>`
            : `<div id="dev-card-sim-output" class="dev-log-box" style="display:none;"></div>`
        }
      </div>

      <div style="display:flex;flex-direction:column;gap:14px;">
        <div class="dev-panel">
          <h4 class="dev-panel-title">실시간 카드 미리보기 (.unit-card)</h4>
          <div id="dev-card-preview-box" class="dev-preview-wrap">
            ${renderCardPreviewHtml(c)}
          </div>
        </div>

        <div class="dev-panel">
          <h4 class="dev-panel-title">
            <span>등록된 커스텀 카드 (${savedCards.length})</span>
            <span class="dev-muted">catalog/cards</span>
          </h4>
          <div class="dev-list">
            ${
              savedCards.length === 0
                ? `<div class="dev-muted">아직 등록된 커스텀 카드가 없습니다.</div>`
                : savedCards
                    .map(
                      (item) => `
                <div class="dev-list-item">
                  <div class="dev-list-item-head">
                    <div>
                      <strong>${escapeHtml(item.name)}</strong>
                      <span class="dev-muted">(${escapeHtml(item.templateId)} · ${escapeHtml(item.grade || "R")})</span>
                    </div>
                    <div class="dev-btn-row">
                      <button type="button" class="dev-btn dev-btn-sm" data-card-edit="${escapeHtml(item.templateId)}">수정</button>
                      <button type="button" class="dev-btn dev-btn-sm" data-card-grant-id="${escapeHtml(item.templateId)}">1장 지급</button>
                      <button type="button" class="dev-btn dev-btn-sm dev-btn-danger" data-card-del="${escapeHtml(item.templateId)}">삭제</button>
                    </div>
                  </div>
                  <div class="dev-muted">
                    ATK ${item.stats?.atk ?? 0} / DEF ${item.stats?.def ?? 0} / HP ${item.stats?.hp ?? 0} / SPD ${item.stats?.speed ?? 0} · 블록 ${Array.isArray(item.ruleBlocks) ? item.ruleBlocks.length : 0}개
                  </div>
                </div>
              `
                    )
                    .join("")
            }
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderSubTabBuildings() {
  const b = uiState.buildingForm;
  const s = uiState.synergyForm;
  const savedBuildings = Object.values(catalogStore.buildings || {});
  const savedSynergies = Object.values(catalogStore.synergies || {});
  const statKor = STAT_LABELS[s.stat] || s.stat;

  return `
    <div class="dev-grid-equal">
      <div class="dev-panel">
        <h4 class="dev-panel-title">
          <span>커스텀 건물 제작</span>
          <button type="button" class="dev-btn dev-btn-sm" id="btn-dev-bld-reset">초기화</button>
        </h4>

        <div class="dev-form-row">
          <div class="dev-field">
            <label>건물 코드 (type)</label>
            <input id="dev-bld-type" class="dev-input" value="${escapeHtml(b.type)}" placeholder="예: steel_foundry" />
          </div>
          <div class="dev-field">
            <label>건물 이름</label>
            <input id="dev-bld-name" class="dev-input" value="${escapeHtml(b.name)}" placeholder="예: 제국 강철 제련소" />
          </div>
        </div>

        <div class="dev-form-row-3">
          <div class="dev-field">
            <label>분류 태그 (쉼표 구분)</label>
            <input id="dev-bld-tags" class="dev-input" value="${escapeHtml(b.categoryTags)}" placeholder="industrial, military" />
          </div>
          <div class="dev-field">
            <label>필요 인원 (requiredWorkers)</label>
            <input id="dev-bld-workers" type="number" min="1" class="dev-input" value="${toNum(b.requiredWorkers, 10)}" />
          </div>
          <div class="dev-field">
            <label>허용 지형 (쉼표 구분)</label>
            <input id="dev-bld-terrains" class="dev-input" value="${escapeHtml(b.allowedTerrains)}" placeholder="plain, forest, port" />
          </div>
        </div>

        <div class="dev-form-row-4">
          <div class="dev-field"><label>건설 황금</label><input id="dev-bld-c-gold" type="number" min="0" class="dev-input" value="${toNum(b.costGold, 0)}" /></div>
          <div class="dev-field"><label>건설 목재</label><input id="dev-bld-c-wood" type="number" min="0" class="dev-input" value="${toNum(b.costWood, 0)}" /></div>
          <div class="dev-field"><label>건설 석재</label><input id="dev-bld-c-stone" type="number" min="0" class="dev-input" value="${toNum(b.costStone, 0)}" /></div>
          <div class="dev-field"><label>건설 철</label><input id="dev-bld-c-iron" type="number" min="0" class="dev-input" value="${toNum(b.costIron, 0)}" /></div>
        </div>

        <div class="dev-form-row-4">
          <div class="dev-field"><label>턴당 황금</label><input id="dev-bld-p-gold" type="number" min="0" class="dev-input" value="${toNum(b.prodGold, 0)}" /></div>
          <div class="dev-field"><label>턴당 식량</label><input id="dev-bld-p-food" type="number" min="0" class="dev-input" value="${toNum(b.prodFood, 0)}" /></div>
          <div class="dev-field"><label>턴당 목재</label><input id="dev-bld-p-wood" type="number" min="0" class="dev-input" value="${toNum(b.prodWood, 0)}" /></div>
          <div class="dev-field"><label>턴당 철</label><input id="dev-bld-p-iron" type="number" min="0" class="dev-input" value="${toNum(b.prodIron, 0)}" /></div>
        </div>

        <div class="dev-field">
          <label>설명</label>
          <textarea id="dev-bld-desc" class="dev-textarea" placeholder="건물 역할 및 시너지 힌트">${escapeHtml(b.description)}</textarea>
        </div>

        <div class="dev-btn-row">
          <button type="button" class="dev-btn dev-btn-primary" id="btn-dev-bld-save">건물 저장 & 실시간 반영</button>
        </div>

        <hr class="dev-divider" />
        <div class="dev-muted">등록된 커스텀 건물 (${savedBuildings.length})</div>
        <div class="dev-list">
          ${
            savedBuildings.length === 0
              ? `<div class="dev-muted">등록된 커스텀 건물이 없습니다.</div>`
              : savedBuildings
                  .map(
                    (item) => `
              <div class="dev-list-item">
                <div class="dev-list-item-head">
                  <div>
                    <strong>${escapeHtml(item.name)}</strong>
                    <span class="dev-muted">(${escapeHtml(item.type)} · 인원 ${item.requiredWorkers ?? 0})</span>
                  </div>
                  <div class="dev-btn-row">
                    <button type="button" class="dev-btn dev-btn-sm" data-bld-edit="${escapeHtml(item.type)}">수정</button>
                    <button type="button" class="dev-btn dev-btn-sm dev-btn-danger" data-bld-del="${escapeHtml(item.type)}">삭제</button>
                  </div>
                </div>
                <div class="dev-muted">태그: ${(item.categoryTags || []).join(", ") || "없음"} · 지형: ${(item.allowedTerrains || []).join(", ") || "전체"}</div>
              </div>
            `
                  )
                  .join("")
          }
        </div>
      </div>

      <div class="dev-panel">
        <h4 class="dev-panel-title">
          <span>커스텀 인접 시너지(히든 버프) 제작</span>
          <button type="button" class="dev-btn dev-btn-sm" id="btn-dev-syn-reset">초기화</button>
        </h4>

        <div class="dev-form-row">
          <div class="dev-field">
            <label>시너지 ID</label>
            <input id="dev-syn-id" class="dev-input" value="${escapeHtml(s.id)}" placeholder="예: hi_tech_industrial" />
          </div>
          <div class="dev-field">
            <label>시너지 이름</label>
            <input id="dev-syn-name" class="dev-input" value="${escapeHtml(s.name)}" placeholder="예: 첨단 공업단지" />
          </div>
        </div>

        <div class="dev-form-row">
          <div class="dev-field">
            <label>인접 태그 A</label>
            <input id="dev-syn-tag-a" class="dev-input" value="${escapeHtml(s.tagA)}" placeholder="예: industrial" />
          </div>
          <div class="dev-field">
            <label>인접 태그 B</label>
            <input id="dev-syn-tag-b" class="dev-input" value="${escapeHtml(s.tagB)}" placeholder="예: port" />
          </div>
        </div>

        <div class="dev-form-row">
          <div class="dev-field">
            <label>적용 효과 종류</label>
            <select id="dev-syn-stat" class="dev-select">
              <option value="production" ${s.stat === "production" ? "selected" : ""}>생산량 배율 (production)</option>
              <option value="defense" ${s.stat === "defense" ? "selected" : ""}>방어력 배율 (defense)</option>
              <option value="attack" ${s.stat === "attack" ? "selected" : ""}>공격력 배율 (attack)</option>
              <option value="training" ${s.stat === "training" ? "selected" : ""}>훈련 효율 (training)</option>
            </select>
          </div>
          <div class="dev-field">
            <label>배율 (예: 1.35)</label>
            <input id="dev-syn-mult" type="number" step="0.05" min="0.1" class="dev-input" value="${toNum(s.multiplier, 1.35)}" />
          </div>
        </div>

        <div class="dev-field">
          <label>시너지 설명</label>
          <input id="dev-syn-desc" class="dev-input" value="${escapeHtml(s.description)}" placeholder="상하좌우 인접 시 발동되는 히든 버프 설명" />
        </div>

        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <span class="dev-muted">배지 미리보기:</span>
          <span class="synergy-badge">${escapeHtml(s.name || "시너지명")} (${escapeHtml(statKor)} ×${toNum(s.multiplier, 1.35)})</span>
        </div>

        <div class="dev-btn-row">
          <button type="button" class="dev-btn dev-btn-primary" id="btn-dev-syn-save">시너지 저장 & 훅 즉시 반영</button>
        </div>

        <hr class="dev-divider" />
        <div class="dev-muted">등록된 커스텀 인접 시너지 (${savedSynergies.length})</div>
        <div class="dev-list">
          ${
            savedSynergies.length === 0
              ? `<div class="dev-muted">등록된 커스텀 시너지가 없습니다.</div>`
              : savedSynergies
                  .map(
                    (item) => `
              <div class="dev-list-item">
                <div class="dev-list-item-head">
                  <div>
                    <span class="synergy-badge">${escapeHtml(item.name)}</span>
                    <span class="dev-muted">[${escapeHtml(item.tagA)}] + [${escapeHtml(item.tagB)}]</span>
                  </div>
                  <div class="dev-btn-row">
                    <button type="button" class="dev-btn dev-btn-sm" data-syn-edit="${escapeHtml(item.id)}">수정</button>
                    <button type="button" class="dev-btn dev-btn-sm dev-btn-danger" data-syn-del="${escapeHtml(item.id)}">삭제</button>
                  </div>
                </div>
                <div class="dev-muted">효과: ${escapeHtml(STAT_LABELS[item.stat] || item.stat)} ×${toNum(item.multiplier, 1)} ${item.description ? `· ${escapeHtml(item.description)}` : ""}</div>
              </div>
            `
                  )
                  .join("")
          }
        </div>
      </div>
    </div>
  `;
}

function renderSubTabShipsAndResources() {
  const sh = uiState.shipForm;
  const rs = uiState.resourceForm;
  const savedShips = Object.values(catalogStore.ships || {});
  const savedResources = Object.values(catalogStore.resources || {});

  return `
    <div class="dev-grid-equal">
      <div class="dev-panel">
        <h4 class="dev-panel-title">
          <span>커스텀 선박 제작</span>
          <button type="button" class="dev-btn dev-btn-sm" id="btn-dev-ship-reset">초기화</button>
        </h4>

        <div class="dev-form-row">
          <div class="dev-field">
            <label>선박 코드 (type)</label>
            <input id="dev-ship-type" class="dev-input" value="${escapeHtml(sh.type)}" placeholder="예: dreadnought" />
          </div>
          <div class="dev-field">
            <label>선박 이름</label>
            <input id="dev-ship-name" class="dev-input" value="${escapeHtml(sh.name)}" placeholder="예: 제국 철갑전함" />
          </div>
        </div>

        <div class="dev-form-row-3">
          <div class="dev-field"><label>건조 목재</label><input id="dev-ship-wood" type="number" min="0" class="dev-input" value="${toNum(sh.costWood, 60)}" /></div>
          <div class="dev-field"><label>건조 철</label><input id="dev-ship-iron" type="number" min="0" class="dev-input" value="${toNum(sh.costIron, 35)}" /></div>
          <div class="dev-field"><label>건조 황금</label><input id="dev-ship-gold" type="number" min="0" class="dev-input" value="${toNum(sh.costGold, 220)}" /></div>
        </div>

        <div class="dev-form-row">
          <div class="dev-field"><label>최대 내구도 (maxHp)</label><input id="dev-ship-hp" type="number" min="10" class="dev-input" value="${toNum(sh.maxHp, 180)}" /></div>
          <div class="dev-field"><label>수송량 (capacity)</label><input id="dev-ship-cap" type="number" min="1" class="dev-input" value="${toNum(sh.capacity, 40)}" /></div>
        </div>

        <div class="dev-field">
          <label>설명</label>
          <textarea id="dev-ship-desc" class="dev-textarea" placeholder="선박 특징 및 해상전 역할">${escapeHtml(sh.desc)}</textarea>
        </div>

        <div class="dev-btn-row">
          <button type="button" class="dev-btn dev-btn-primary" id="btn-dev-ship-save">선박 저장 & 조선소 반영</button>
        </div>

        <hr class="dev-divider" />
        <div class="dev-muted">등록된 커스텀 선박 (${savedShips.length})</div>
        <div class="dev-list">
          ${
            savedShips.length === 0
              ? `<div class="dev-muted">등록된 커스텀 선박이 없습니다.</div>`
              : savedShips
                  .map(
                    (item) => `
              <div class="dev-list-item">
                <div class="dev-list-item-head">
                  <div>
                    <strong>${escapeHtml(item.name)}</strong>
                    <span class="dev-muted">(${escapeHtml(item.type)})</span>
                  </div>
                  <div class="dev-btn-row">
                    <button type="button" class="dev-btn dev-btn-sm" data-ship-edit="${escapeHtml(item.type)}">수정</button>
                    <button type="button" class="dev-btn dev-btn-sm dev-btn-danger" data-ship-del="${escapeHtml(item.type)}">삭제</button>
                  </div>
                </div>
                <div class="dev-muted">HP ${item.maxHp ?? 0} · 수송 ${item.capacity ?? 0} · 비용(목${item.cost?.wood ?? 0}/철${item.cost?.iron ?? 0}/금${item.cost?.gold ?? 0})</div>
              </div>
            `
                  )
                  .join("")
          }
        </div>
      </div>

      <div class="dev-panel">
        <h4 class="dev-panel-title">
          <span>커스텀 자원 제작 (30종+ 확장)</span>
          <button type="button" class="dev-btn dev-btn-sm" id="btn-dev-res-reset">초기화</button>
        </h4>

        <div class="dev-form-row">
          <div class="dev-field">
            <label>자원 ID</label>
            <input id="dev-res-id" class="dev-input" value="${escapeHtml(rs.id)}" placeholder="예: imperial_titanium" />
          </div>
          <div class="dev-field">
            <label>자원 이름</label>
            <input id="dev-res-name" class="dev-input" value="${escapeHtml(rs.name)}" placeholder="예: 제국 티타늄 합금" />
          </div>
        </div>

        <div class="dev-form-row-4">
          <div class="dev-field">
            <label>계열</label>
            <select id="dev-res-cat" class="dev-select">
              ${["food", "wood", "stone", "metal", "crystal", "energy"]
                .map((cat) => `<option value="${cat}" ${rs.category === cat ? "selected" : ""}>${cat}</option>`)
                .join("")}
            </select>
          </div>
          <div class="dev-field">
            <label>티어 (1~5)</label>
            <input id="dev-res-tier" type="number" min="1" max="5" class="dev-input" value="${toNum(rs.tier, 2)}" />
          </div>
          <div class="dev-field">
            <label>기준가 (basePrice)</label>
            <input id="dev-res-price" type="number" min="1" class="dev-input" value="${toNum(rs.basePrice, 85)}" />
          </div>
          <div class="dev-field">
            <label>가공비 (craftGold)</label>
            <input id="dev-res-craft" type="number" min="0" class="dev-input" value="${toNum(rs.craftGold, 25)}" />
          </div>
        </div>

        <div class="dev-field">
          <label>자원 설명</label>
          <textarea id="dev-res-desc" class="dev-textarea" placeholder="자원 용도 및 거래소 설명">${escapeHtml(rs.desc)}</textarea>
        </div>

        <div class="dev-btn-row">
          <button type="button" class="dev-btn dev-btn-primary" id="btn-dev-res-save">자원 저장 & 거래소 반영</button>
        </div>

        <hr class="dev-divider" />
        <div class="dev-muted">등록된 커스텀 자원 (${savedResources.length})</div>
        <div class="dev-list">
          ${
            savedResources.length === 0
              ? `<div class="dev-muted">등록된 커스텀 자원이 없습니다.</div>`
              : savedResources
                  .map(
                    (item) => `
              <div class="dev-list-item">
                <div class="dev-list-item-head">
                  <div>
                    <strong>${escapeHtml(item.name)}</strong>
                    <span class="dev-muted">(${escapeHtml(item.id)} · ${escapeHtml(item.category)} T${item.tier ?? 1})</span>
                  </div>
                  <div class="dev-btn-row">
                    <button type="button" class="dev-btn dev-btn-sm" data-res-edit="${escapeHtml(item.id)}">수정</button>
                    <button type="button" class="dev-btn dev-btn-sm dev-btn-danger" data-res-del="${escapeHtml(item.id)}">삭제</button>
                  </div>
                </div>
                <div class="dev-muted">기준가 ${item.basePrice ?? 0}G · 가공비 ${item.craftGold ?? 0}G</div>
              </div>
            `
                  )
                  .join("")
          }
        </div>
      </div>
    </div>
  `;
}

function renderSubTabLab() {
  const lab = uiState.lab;
  const savedCards = Object.values(catalogStore.cards || {});

  return `
    <div class="dev-grid-2">
      <div class="dev-panel">
        <h4 class="dev-panel-title">
          <span>만능 규칙 블록 실험실 (RuleEngine)</span>
          <div class="dev-btn-row">
            <button type="button" class="dev-btn dev-btn-sm" data-add-rule="timer" data-rule-scope="lab">+ 타이머</button>
            <button type="button" class="dev-btn dev-btn-sm" data-add-rule="condition" data-rule-scope="lab">+ 조건</button>
            <button type="button" class="dev-btn dev-btn-sm" data-add-rule="chance" data-rule-scope="lab">+ 확률</button>
            <button type="button" class="dev-btn dev-btn-sm" data-add-rule="effect" data-rule-scope="lab">+ 효과</button>
          </div>
        </h4>

        <div class="dev-form-row">
          <div class="dev-field">
            <label>불러올 대상 카드</label>
            <select id="dev-lab-card-select" class="dev-select">
              <option value="__draft__" ${lab.selectedCardId === "__draft__" ? "selected" : ""}>직접 조립 (실험실 블록)</option>
              <option value="__card_editor__" ${lab.selectedCardId === "__card_editor__" ? "selected" : ""}>카드 제작소 편집 중 블록 가져오기</option>
              ${savedCards
                .map(
                  (c) =>
                    `<option value="${escapeHtml(c.templateId)}" ${lab.selectedCardId === c.templateId ? "selected" : ""}>[커스텀] ${escapeHtml(c.name)} (${escapeHtml(c.templateId)})</option>`
                )
                .join("")}
            </select>
          </div>
          <div class="dev-field" style="justify-content:flex-end;">
            <button type="button" class="dev-btn" id="btn-dev-lab-load-card">선택 카드 블록 불러오기</button>
          </div>
        </div>

        <div id="dev-lab-rule-list" class="dev-rule-list">
          ${renderRuleBlocksEditorHtml(lab.blocks, "lab")}
        </div>
      </div>

      <div class="dev-panel">
        <h4 class="dev-panel-title">시뮬레이션 조건 & 실행 결과</h4>

        <div class="dev-form-row-3">
          <div class="dev-field">
            <label>트리거</label>
            <select id="dev-lab-trigger" class="dev-select">
              <option value="onAttack" ${lab.trigger === "onAttack" ? "selected" : ""}>공격 시 (onAttack)</option>
              <option value="turnStart" ${lab.trigger === "turnStart" ? "selected" : ""}>턴 시작 (turnStart)</option>
            </select>
          </div>
          <div class="dev-field">
            <label>전투 지형</label>
            <select id="dev-lab-terrain" class="dev-select">
              <option value="land" ${lab.terrain === "land" ? "selected" : ""}>육지 (land)</option>
              <option value="river" ${lab.terrain === "river" ? "selected" : ""}>강변 (river)</option>
              <option value="naval" ${lab.terrain === "naval" ? "selected" : ""}>해상 (naval)</option>
            </select>
          </div>
          <div class="dev-field">
            <label>현재 턴 수</label>
            <input id="dev-lab-turn" type="number" min="1" class="dev-input" value="${toNum(lab.turn, 1)}" />
          </div>
        </div>

        <div class="dev-form-row-3">
          <div class="dev-field">
            <label>현재 HP (%)</label>
            <input id="dev-lab-hp" type="number" min="0" max="100" class="dev-input" value="${toNum(lab.hpPct, 60)}" />
          </div>
          <div class="dev-field">
            <label>현재 승률 (%)</label>
            <input id="dev-lab-wr" type="number" min="0" max="100" class="dev-input" value="${toNum(lab.winRatePct, 65)}" />
          </div>
          <div class="dev-field">
            <label>기준 공격력 (ATK)</label>
            <input id="dev-lab-atk" type="number" min="1" class="dev-input" value="${toNum(lab.baseAtk, 40)}" />
          </div>
        </div>

        <div class="dev-btn-row">
          <button type="button" class="dev-btn dev-btn-primary" id="btn-dev-lab-run-1">1회 시뮬레이션 실행</button>
          <button type="button" class="dev-btn" id="btn-dev-lab-run-10">10회 확률 통계 테스트</button>
        </div>

        <div id="dev-lab-result-box" class="dev-log-box">${
          lab.lastOutput
            ? escapeHtml(lab.lastOutput)
            : "실행 버튼을 누르면 RuleEngine.evaluate() 결과가 여기에 표시됩니다."
        }</div>
      </div>
    </div>
  `;
}

function renderSubTabOps() {
  const core = getCore();
  const appVer = core?.APP_VERSION || "1.0.0";
  const latestVer = core?.state?.latestVersion || appVer;
  const player = core?.getPlayer?.() || null;
  const jsonText = player ? JSON.stringify(player, null, 2) : "로그인된 플레이어 데이터가 없습니다.";

  return `
    <div class="dev-grid-equal">
      <div style="display:flex;flex-direction:column;gap:14px;">
        <div class="dev-panel">
          <h4 class="dev-panel-title">강제 업데이트 버전 관리 (system/latestVersion)</h4>
          <div class="dev-muted">
            현재 클라이언트 버전: <strong>v${escapeHtml(appVer)}</strong> · DB 최신 버전: <strong>v${escapeHtml(latestVer)}</strong>
          </div>
          <div class="dev-form-row">
            <div class="dev-field">
              <label>새 최신 버전 지정</label>
              <input id="dev-ops-version" class="dev-input" value="${escapeHtml(latestVer)}" placeholder="예: 1.0.1" />
            </div>
            <div class="dev-field" style="justify-content:flex-end;">
              <div class="dev-btn-row">
                <button type="button" class="dev-btn dev-btn-primary" id="btn-dev-ops-set-ver">버전 적용</button>
                <button type="button" class="dev-btn" id="btn-dev-ops-reset-ver">현재(v${escapeHtml(appVer)})로 복구</button>
              </div>
            </div>
          </div>
        </div>

        <div class="dev-panel">
          <h4 class="dev-panel-title">DEV 본인 테스트 즉시 지급 & 샌드박스</h4>
          <div class="dev-muted">현재 로그인한 계정에 테스트용 자원·시민을 지급하거나 턴 이동 잠금을 해제합니다.</div>
          <div class="dev-btn-row">
            <button type="button" class="dev-btn dev-btn-primary" id="btn-dev-give-gold">황금 +5,000</button>
            <button type="button" class="dev-btn dev-btn-primary" id="btn-dev-give-food">식량 +2,000</button>
            <button type="button" class="dev-btn dev-btn-primary" id="btn-dev-give-mats">기본 재료 +200</button>
            <button type="button" class="dev-btn dev-btn-primary" id="btn-dev-give-pop">본진 시민 +50</button>
          </div>
          <div class="dev-btn-row">
            <button type="button" class="dev-btn" id="btn-dev-unlock-moves">현재 턴 이동 잠금 해제</button>
            <button type="button" class="dev-btn" id="btn-dev-force-sync">전 서버 카탈로그 수동 재동기화</button>
          </div>
        </div>
      </div>

      <div class="dev-panel">
        <h4 class="dev-panel-title">
          <span>현재 플레이어 데이터 JSON 뷰어</span>
          <div class="dev-btn-row">
            <button type="button" class="dev-btn dev-btn-sm" id="btn-dev-json-refresh">새로고침</button>
            <button type="button" class="dev-btn dev-btn-sm" id="btn-dev-json-copy">복사</button>
          </div>
        </h4>
        <pre id="dev-ops-json-view" class="dev-json-pre">${escapeHtml(jsonText)}</pre>
      </div>
    </div>
  `;
}

/* ============================================================================
 * 8. 메인 DEV 화면 렌더링 & 이벤트 바인딩
 * ============================================================================ */
function renderDevStudio() {
  const container = uiState.container;
  if (!container) return;

  const core = getCore();
  const isDev = Boolean(core?.state?.isDev);

  if (!isDev) {
    container.innerHTML = `
      <div class="dev-wrap">
        <div class="dev-lock-box">
          <h3>DEV 관리자 인증이 필요합니다</h3>
          <p>상단 도구(🛠️) 버튼에서 DEV 관리자 인증을 완료하면 통합 제작소 UI를 사용할 수 있습니다.</p>
          <p style="margin-top:8px;font-size:12px;">※ 일반 유저도 DEV가 등록한 커스텀 카드·건물·시너지·선박·자원은 실시간으로 자동 동기화됩니다.</p>
        </div>
      </div>
    `;
    return;
  }

  let bodyHtml = "";
  if (uiState.activeSubTab === "cards") bodyHtml = renderSubTabCards();
  else if (uiState.activeSubTab === "buildings") bodyHtml = renderSubTabBuildings();
  else if (uiState.activeSubTab === "ships") bodyHtml = renderSubTabShipsAndResources();
  else if (uiState.activeSubTab === "lab") bodyHtml = renderSubTabLab();
  else bodyHtml = renderSubTabOps();

  container.innerHTML = `
    <div class="dev-wrap">
      <div class="dev-header">
        <div>
          <h3 class="dev-header-title">DEV 통합 제작소 & RuleEngine 스튜디오</h3>
          <div class="dev-header-sub">
            실시간 동기화: 카드 ${Object.keys(catalogStore.cards).length} · 건물 ${Object.keys(catalogStore.buildings).length} · 시너지 ${Object.keys(catalogStore.synergies).length} · 선박 ${Object.keys(catalogStore.ships).length} · 자원 ${Object.keys(catalogStore.resources).length}
          </div>
        </div>
      </div>

      <div class="dev-subtabs">
        <button type="button" class="dev-subtab-btn ${uiState.activeSubTab === "cards" ? "active" : ""}" data-dev-subtab="cards">1. 카드 제작소</button>
        <button type="button" class="dev-subtab-btn ${uiState.activeSubTab === "buildings" ? "active" : ""}" data-dev-subtab="buildings">2. 건물 & 시너지</button>
        <button type="button" class="dev-subtab-btn ${uiState.activeSubTab === "ships" ? "active" : ""}" data-dev-subtab="ships">3. 선박 & 자원</button>
        <button type="button" class="dev-subtab-btn ${uiState.activeSubTab === "lab" ? "active" : ""}" data-dev-subtab="lab">4. 규칙 블록 실험실</button>
        <button type="button" class="dev-subtab-btn ${uiState.activeSubTab === "ops" ? "active" : ""}" data-dev-subtab="ops">5. 서버 운영 & 샌드박스</button>
      </div>

      <div id="dev-subtab-content">${bodyHtml}</div>
    </div>
  `;

  bindSubTabEvents(container);
}

function refreshDevUIIfMounted() {
  if (!uiState.container) return;
  const core = getCore();
  // 현재 사용자가 DEV 탭을 보고 있고, 입력 필드에 포커스가 없을 때만 목록 갱신
  if (core?.state?.activeTab === "dev") {
    const activeEl = document.activeElement;
    const isTyping =
      activeEl &&
      uiState.container.contains(activeEl) &&
      ["INPUT", "TEXTAREA", "SELECT"].includes(activeEl.tagName);
    if (!isTyping) {
      renderDevStudio();
    }
  }
}

/* ============================================================================
 * 9. 각 서브 탭 이벤트 핸들러
 * ============================================================================ */
function readCardFormFromDOM(container) {
  const f = uiState.cardForm;
  const g = (id) => container.querySelector(`#${id}`);
  if (g("dev-card-id")) f.templateId = g("dev-card-id").value;
  if (g("dev-card-name")) f.name = g("dev-card-name").value;
  if (g("dev-card-grade")) f.grade = g("dev-card-grade").value;
  if (g("dev-card-atk")) f.atk = toNum(g("dev-card-atk").value, 25);
  if (g("dev-card-def")) f.def = toNum(g("dev-card-def").value, 15);
  if (g("dev-card-hp")) f.hp = toNum(g("dev-card-hp").value, 120);
  if (g("dev-card-speed")) f.speed = toNum(g("dev-card-speed").value, 10);
  if (g("dev-card-gold")) f.costGold = toNum(g("dev-card-gold").value, 0);
  if (g("dev-card-mat-key")) f.costMatKey = g("dev-card-mat-key").value.trim();
  if (g("dev-card-mat-qty")) f.costMatQty = toNum(g("dev-card-mat-qty").value, 0);
  if (g("dev-card-desc")) f.desc = g("dev-card-desc").value;
  if (g("dev-card-img-url")) f.imageUrl = g("dev-card-img-url").value.trim();
  if (g("dev-card-pixel")) f.isPixelArt = Boolean(g("dev-card-pixel").checked);
}

function updateCardPreviewOnly(container) {
  const box = container.querySelector("#dev-card-preview-box");
  if (box) {
    box.innerHTML = renderCardPreviewHtml(uiState.cardForm);
  }
}

function buildCardPayloadFromForm() {
  const f = uiState.cardForm;
  const templateId = sanitizeKey(f.templateId || f.name);
  if (!templateId) throw new Error("템플릿 ID 또는 카드 이름을 입력해주세요.");
  const name = String(f.name || "").trim() || templateId;

  const cost = { gold: Math.max(0, toNum(f.costGold, 0)) };
  const matKey = sanitizeKey(f.costMatKey);
  const matQty = Math.max(0, toNum(f.costMatQty, 0));
  if (matKey && matQty > 0) {
    cost[matKey] = matQty;
  }

  return {
    templateId,
    name,
    grade: f.grade || "R",
    imageUrl: String(f.imageUrl || "").trim(),
    isPixelArt: Boolean(f.isPixelArt),
    stats: {
      atk: Math.max(1, toNum(f.atk, 25)),
      def: Math.max(0, toNum(f.def, 15)),
      hp: Math.max(10, toNum(f.hp, 120)),
      speed: Math.max(1, toNum(f.speed, 10))
    },
    cost,
    desc: String(f.desc || "").trim(),
    ruleBlocks: deepClone(f.ruleBlocks || [])
  };
}

async function grantCardToCurrentPlayer(cardTemplate) {
  const core = getCore();
  const player = core?.getPlayer?.();
  if (!player) {
    notify("먼저 국가에 로그인해야 카드를 지급할 수 있습니다.", "warn");
    return;
  }
  const newCard = {
    uid: generateId("card"),
    templateId: cardTemplate.templateId,
    name: cardTemplate.name,
    grade: cardTemplate.grade || "R",
    imageUrl: cardTemplate.imageUrl || "",
    isPixelArt: Boolean(cardTemplate.isPixelArt),
    stats: deepClone(cardTemplate.stats || { atk: 20, def: 10, hp: 100, speed: 10 }),
    assignedArmyId: null,
    ruleBlocks: deepClone(cardTemplate.ruleBlocks || [])
  };
  const nextCards = Array.isArray(player.cards) ? [...deepClone(player.cards), newCard] : [newCard];
  await core.savePlayerPatch({ cards: nextCards });
  notify(`[${newCard.name}] 테스트 카드 1장이 내 계정에 지급되었습니다.`, "success");
}

function getRuleBlocksByScope(scope) {
  return scope === "lab" ? uiState.lab.blocks : uiState.cardForm.ruleBlocks;
}

function setRuleBlocksByScope(scope, blocks) {
  if (scope === "lab") uiState.lab.blocks = blocks;
  else uiState.cardForm.ruleBlocks = blocks;
}

function bindRuleBlockControls(container, scope) {
  const listEl =
    scope === "lab"
      ? container.querySelector("#dev-lab-rule-list")
      : container.querySelector("#dev-card-rule-list");

  const rerenderRules = () => {
    if (listEl) {
      listEl.innerHTML = renderRuleBlocksEditorHtml(getRuleBlocksByScope(scope), scope);
      bindRuleBlockItemEvents(container, scope);
    }
    if (scope === "card") updateCardPreviewOnly(container);
  };

  container.querySelectorAll(`[data-add-rule][data-rule-scope="${scope}"]`).forEach((btn) => {
    btn.addEventListener("click", () => {
      const type = btn.dataset.addRule;
      const arr = getRuleBlocksByScope(scope);
      arr.push(createDefaultBlock(type));
      rerenderRules();
    });
  });

  bindRuleBlockItemEvents(container, scope);
}

function bindRuleBlockItemEvents(container, scope) {
  const listEl =
    scope === "lab"
      ? container.querySelector("#dev-lab-rule-list")
      : container.querySelector("#dev-card-rule-list");
  if (!listEl) return;

  listEl.querySelectorAll(`[data-rule-key][data-rule-scope="${scope}"]`).forEach((el) => {
    const evName = el.tagName === "SELECT" ? "change" : "input";
    el.addEventListener(evName, () => {
      const idx = toNum(el.dataset.ruleIdx, -1);
      const key = el.dataset.ruleKey;
      const arr = getRuleBlocksByScope(scope);
      if (!arr[idx]) return;

      if (el.type === "number") {
        arr[idx][key] = toNum(el.value, 0);
      } else {
        arr[idx][key] = el.value;
      }
    });
  });

  listEl.querySelectorAll(`[data-rule-move][data-rule-scope="${scope}"]`).forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = toNum(btn.dataset.ruleIdx, -1);
      const dir = btn.dataset.ruleMove;
      const arr = getRuleBlocksByScope(scope);
      const target = dir === "up" ? idx - 1 : idx + 1;
      if (idx < 0 || target < 0 || target >= arr.length) return;
      const tmp = arr[idx];
      arr[idx] = arr[target];
      arr[target] = tmp;
      listEl.innerHTML = renderRuleBlocksEditorHtml(arr, scope);
      bindRuleBlockItemEvents(container, scope);
    });
  });

  listEl.querySelectorAll(`[data-rule-del][data-rule-scope="${scope}"]`).forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = toNum(btn.dataset.ruleIdx, -1);
      const arr = getRuleBlocksByScope(scope);
      if (idx < 0 || idx >= arr.length) return;
      arr.splice(idx, 1);
      listEl.innerHTML = renderRuleBlocksEditorHtml(arr, scope);
      bindRuleBlockItemEvents(container, scope);
      if (scope === "card") updateCardPreviewOnly(container);
    });
  });
}

function bindSubTabEvents(container) {
  const core = getCore();

  // 서브 탭 전환
  container.querySelectorAll("[data-dev-subtab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (uiState.activeSubTab === "cards") readCardFormFromDOM(container);
      uiState.activeSubTab = btn.dataset.devSubtab;
      renderDevStudio();
    });
  });

  /* ---------- 서브 탭 1: 카드 제작소 ---------- */
  if (uiState.activeSubTab === "cards") {
    const liveIds = [
      "dev-card-id",
      "dev-card-name",
      "dev-card-grade",
      "dev-card-atk",
      "dev-card-def",
      "dev-card-hp",
      "dev-card-speed",
      "dev-card-gold",
      "dev-card-mat-key",
      "dev-card-mat-qty",
      "dev-card-desc",
      "dev-card-img-url",
      "dev-card-pixel"
    ];
    liveIds.forEach((id) => {
      const el = container.querySelector(`#${id}`);
      if (!el) return;
      const ev = el.tagName === "SELECT" || el.type === "checkbox" ? "change" : "input";
      el.addEventListener(ev, () => {
        readCardFormFromDOM(container);
        updateCardPreviewOnly(container);
      });
    });

    // 로컬 PNG 업로드 -> Canvas 256x256 리사이즈 Base64
    const fileInput = container.querySelector("#dev-card-img-file");
    fileInput?.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const { dataUrl, width, height } = await resizeImageFileToDataUrl(file, 256);
        uiState.cardForm.imageUrl = dataUrl;
        const urlInput = container.querySelector("#dev-card-img-url");
        if (urlInput) urlInput.value = dataUrl;
        updateCardPreviewOnly(container);
        notify(`이미지 리사이즈 완료 (${width}×${height}px)`, "success");
      } catch (err) {
        notify(`이미지 처리 실패: ${err.message}`, "error");
      } finally {
        fileInput.value = "";
      }
    });

    container.querySelector("#btn-dev-card-clear-img")?.addEventListener("click", () => {
      uiState.cardForm.imageUrl = "";
      const urlInput = container.querySelector("#dev-card-img-url");
      if (urlInput) urlInput.value = "";
      updateCardPreviewOnly(container);
    });

    container.querySelector("#btn-dev-card-reset")?.addEventListener("click", () => {
      uiState.cardForm = {
        templateId: "",
        name: "",
        grade: "R",
        atk: 25,
        def: 15,
        hp: 120,
        speed: 10,
        costGold: 150,
        costMatKey: "iron",
        costMatQty: 10,
        desc: "",
        imageUrl: "",
        isPixelArt: false,
        ruleBlocks: []
      };
      uiState.cardSimOutput = "";
      renderDevStudio();
    });

    bindRuleBlockControls(container, "card");

    // 카드 저장
    container.querySelector("#btn-dev-card-save")?.addEventListener("click", async () => {
      try {
        readCardFormFromDOM(container);
        const payload = buildCardPayloadFromForm();
        await core.writeNode(`catalog/cards/${payload.templateId}`, payload);
        catalogStore.cards[payload.templateId] = deepClone(payload);
        if (window.EconomyMarketAPI?.registerCustomCardTemplate) {
          window.EconomyMarketAPI.registerCustomCardTemplate(deepClone(payload));
        }
        scheduleExternalApiSync();
        notify(`카드 [${payload.name}] 저장 및 전 서버 반영 완료!`, "success");
        renderDevStudio();
      } catch (err) {
        notify(`카드 저장 실패: ${err.message}`, "error");
      }
    });

    // 카드 제작소 즉시 테스트 시뮬레이션
    container.querySelector("#btn-dev-card-sim")?.addEventListener("click", () => {
      readCardFormFromDOM(container);
      const res = RuleEngine.evaluate(uiState.cardForm.ruleBlocks, "onAttack", {
        cardName: uiState.cardForm.name || "테스트 카드",
        turn: 2,
        terrain: "land",
        hpPct: 50,
        winRate: core?.getWinRate?.() || 0.6,
        baseDamage: uiState.cardForm.atk
      });
      const out = [
        `[즉시 시뮬레이션 결과 | 2턴 · 육지 · HP 50% · ATK ${uiState.cardForm.atk}]`,
        `발동 여부: ${res.triggered ? "발동됨" : "미발동"}`,
        `추가 피해: +${res.bonusDamage} | 회복: +${res.heal} | 방어 보너스: +${res.defBonus} | 황금: +${res.goldBonus}`,
        `--- 전투 로그 ---`,
        ...(res.logs.length ? res.logs : ["(출력된 전투 로그 없음)"]),
        `--- 단계별 추적 ---`,
        ...(res.trace.length ? res.trace : ["(규칙 블록 없음)"])
      ].join("\n");
      uiState.cardSimOutput = out;
      const box = container.querySelector("#dev-card-sim-output");
      if (box) {
        box.style.display = "block";
        box.textContent = out;
      }
    });

    // 내 계정에 테스트 카드 1장 즉시 지급
    container.querySelector("#btn-dev-card-grant")?.addEventListener("click", async () => {
      try {
        readCardFormFromDOM(container);
        const payload = buildCardPayloadFromForm();
        await grantCardToCurrentPlayer(payload);
      } catch (err) {
        notify(`카드 지급 실패: ${err.message}`, "error");
      }
    });

    // 목록 수정 / 1장 지급 / 삭제
    container.querySelectorAll("[data-card-edit]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.cardEdit;
        const item = catalogStore.cards[id];
        if (!item) return;
        const costEntries = Object.entries(item.cost || {}).filter(([k]) => k !== "gold");
        uiState.cardForm = {
          templateId: item.templateId || id,
          name: item.name || "",
          grade: item.grade || "R",
          atk: item.stats?.atk ?? 25,
          def: item.stats?.def ?? 15,
          hp: item.stats?.hp ?? 120,
          speed: item.stats?.speed ?? 10,
          costGold: item.cost?.gold ?? 0,
          costMatKey: costEntries[0]?.[0] || "",
          costMatQty: costEntries[0]?.[1] || 0,
          desc: item.desc || "",
          imageUrl: item.imageUrl || "",
          isPixelArt: Boolean(item.isPixelArt),
          ruleBlocks: deepClone(item.ruleBlocks || [])
        };
        uiState.cardSimOutput = "";
        renderDevStudio();
      });
    });

    container.querySelectorAll("[data-card-grant-id]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const item = catalogStore.cards[btn.dataset.cardGrantId];
        if (!item) return;
        try {
          await grantCardToCurrentPlayer(item);
        } catch (err) {
          notify(`카드 지급 실패: ${err.message}`, "error");
        }
      });
    });

    container.querySelectorAll("[data-card-del]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.cardDel;
        if (!confirm(`커스텀 카드 [${id}]를 삭제하시겠습니까?`)) return;
        try {
          await core.writeNode(`catalog/cards/${id}`, null);
          delete catalogStore.cards[id];
          notify(`카드 [${id}] 삭제 완료`, "info");
          renderDevStudio();
        } catch (err) {
          notify(`삭제 실패: ${err.message}`, "error");
        }
      });
    });
  }

  /* ---------- 서브 탭 2: 건물 & 인접 시너지 ---------- */
  if (uiState.activeSubTab === "buildings") {
    container.querySelector("#btn-dev-bld-reset")?.addEventListener("click", () => {
      uiState.buildingForm = {
        type: "",
        name: "",
        categoryTags: "industrial",
        requiredWorkers: 10,
        allowedTerrains: "plain, forest",
        costGold: 120,
        costWood: 30,
        costStone: 20,
        costIron: 10,
        prodGold: 15,
        prodFood: 0,
        prodWood: 0,
        prodStone: 0,
        prodIron: 5,
        description: ""
      };
      renderDevStudio();
    });

    container.querySelector("#btn-dev-bld-save")?.addEventListener("click", async () => {
      try {
        const g = (id) => container.querySelector(`#${id}`)?.value;
        const type = sanitizeKey(g("dev-bld-type") || g("dev-bld-name"));
        if (!type) throw new Error("건물 코드(type)를 입력해주세요.");
        const name = String(g("dev-bld-name") || "").trim() || type;

        const cost = {};
        const cGold = toNum(g("dev-bld-c-gold"), 0);
        const cWood = toNum(g("dev-bld-c-wood"), 0);
        const cStone = toNum(g("dev-bld-c-stone"), 0);
        const cIron = toNum(g("dev-bld-c-iron"), 0);
        if (cGold > 0) cost.gold = cGold;
        if (cWood > 0) cost.wood = cWood;
        if (cStone > 0) cost.stone = cStone;
        if (cIron > 0) cost.iron = cIron;

        const production = {};
        const pGold = toNum(g("dev-bld-p-gold"), 0);
        const pFood = toNum(g("dev-bld-p-food"), 0);
        const pWood = toNum(g("dev-bld-p-wood"), 0);
        const pIron = toNum(g("dev-bld-p-iron"), 0);
        if (pGold > 0) production.gold = pGold;
        if (pFood > 0) production.food_t1 = pFood;
        if (pWood > 0) production.wood = pWood;
        if (pIron > 0) production.iron = pIron;

        const payload = {
          type,
          name,
          categoryTags: parseCsvList(g("dev-bld-tags")),
          requiredWorkers: Math.max(1, toNum(g("dev-bld-workers"), 10)),
          allowedTerrains: parseCsvList(g("dev-bld-terrains")),
          cost,
          production,
          description: String(g("dev-bld-desc") || "").trim()
        };

        await core.writeNode(`catalog/buildings/${type}`, payload);
        catalogStore.buildings[type] = deepClone(payload);
        if (window.PopBuildingAPI?.registerCustomBuilding) {
          window.PopBuildingAPI.registerCustomBuilding(deepClone(payload));
        }
        notify(`건물 [${name}] 저장 및 실시간 반영 완료!`, "success");
        renderDevStudio();
      } catch (err) {
        notify(`건물 저장 실패: ${err.message}`, "error");
      }
    });

    container.querySelectorAll("[data-bld-edit]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const item = catalogStore.buildings[btn.dataset.bldEdit];
        if (!item) return;
        uiState.buildingForm = {
          type: item.type || "",
          name: item.name || "",
          categoryTags: (item.categoryTags || []).join(", "),
          requiredWorkers: item.requiredWorkers ?? 10,
          allowedTerrains: (item.allowedTerrains || []).join(", "),
          costGold: item.cost?.gold ?? 0,
          costWood: item.cost?.wood ?? 0,
          costStone: item.cost?.stone ?? 0,
          costIron: item.cost?.iron ?? 0,
          prodGold: item.production?.gold ?? 0,
          prodFood: item.production?.food_t1 ?? 0,
          prodWood: item.production?.wood ?? 0,
          prodStone: item.production?.stone ?? 0,
          prodIron: item.production?.iron ?? 0,
          description: item.description || ""
        };
        renderDevStudio();
      });
    });

    container.querySelectorAll("[data-bld-del]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const type = btn.dataset.bldDel;
        if (!confirm(`커스텀 건물 [${type}]을 삭제하시겠습니까?`)) return;
        try {
          await core.writeNode(`catalog/buildings/${type}`, null);
          delete catalogStore.buildings[type];
          notify(`건물 [${type}] 삭제 완료`, "info");
          renderDevStudio();
        } catch (err) {
          notify(`삭제 실패: ${err.message}`, "error");
        }
      });
    });

    container.querySelector("#btn-dev-syn-reset")?.addEventListener("click", () => {
      uiState.synergyForm = {
        id: "",
        name: "",
        tagA: "industrial",
        tagB: "industrial",
        stat: "production",
        multiplier: 1.35,
        description: ""
      };
      renderDevStudio();
    });

    container.querySelector("#btn-dev-syn-save")?.addEventListener("click", async () => {
      try {
        const g = (id) => container.querySelector(`#${id}`)?.value;
        const id = sanitizeKey(g("dev-syn-id") || g("dev-syn-name"));
        if (!id) throw new Error("시너지 ID를 입력해주세요.");
        const name = String(g("dev-syn-name") || "").trim() || id;
        const tagA = String(g("dev-syn-tag-a") || "").trim();
        const tagB = String(g("dev-syn-tag-b") || "").trim();
        if (!tagA || !tagB) throw new Error("인접 태그 A와 B를 모두 입력해주세요.");

        const payload = {
          id,
          name,
          tagA,
          tagB,
          stat: g("dev-syn-stat") || "production",
          multiplier: Math.max(0.1, toNum(g("dev-syn-mult"), 1.35)),
          description: String(g("dev-syn-desc") || "").trim()
        };

        await core.writeNode(`catalog/synergies/${id}`, payload);
        catalogStore.synergies[id] = deepClone(payload);
        ensureSynergyHookRegistered();
        if (typeof core.evaluateSynergies === "function") {
          core.evaluateSynergies();
        }
        notify(`인접 시너지 [${name}] 저장 및 훅 반영 완료!`, "success");
        renderDevStudio();
      } catch (err) {
        notify(`시너지 저장 실패: ${err.message}`, "error");
      }
    });

    container.querySelectorAll("[data-syn-edit]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const item = catalogStore.synergies[btn.dataset.synEdit];
        if (!item) return;
        uiState.synergyForm = {
          id: item.id || "",
          name: item.name || "",
          tagA: item.tagA || "",
          tagB: item.tagB || "",
          stat: item.stat || "production",
          multiplier: item.multiplier ?? 1.35,
          description: item.description || ""
        };
        renderDevStudio();
      });
    });

    container.querySelectorAll("[data-syn-del]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.synDel;
        if (!confirm(`인접 시너지 [${id}]를 삭제하시겠습니까?`)) return;
        try {
          await core.writeNode(`catalog/synergies/${id}`, null);
          delete catalogStore.synergies[id];
          if (typeof core.evaluateSynergies === "function") core.evaluateSynergies();
          notify(`시너지 [${id}] 삭제 완료`, "info");
          renderDevStudio();
        } catch (err) {
          notify(`삭제 실패: ${err.message}`, "error");
        }
      });
    });
  }

  /* ---------- 서브 탭 3: 선박 & 커스텀 자원 ---------- */
  if (uiState.activeSubTab === "ships") {
    container.querySelector("#btn-dev-ship-reset")?.addEventListener("click", () => {
      uiState.shipForm = {
        type: "",
        name: "",
        desc: "",
        costWood: 60,
        costIron: 35,
        costGold: 220,
        maxHp: 180,
        capacity: 40
      };
      renderDevStudio();
    });

    container.querySelector("#btn-dev-ship-save")?.addEventListener("click", async () => {
      try {
        const g = (id) => container.querySelector(`#${id}`)?.value;
        const type = sanitizeKey(g("dev-ship-type") || g("dev-ship-name"));
        if (!type) throw new Error("선박 코드(type)를 입력해주세요.");
        const name = String(g("dev-ship-name") || "").trim() || type;

        const payload = {
          type,
          name,
          desc: String(g("dev-ship-desc") || "").trim(),
          cost: {
            wood: Math.max(0, toNum(g("dev-ship-wood"), 0)),
            iron: Math.max(0, toNum(g("dev-ship-iron"), 0)),
            gold: Math.max(0, toNum(g("dev-ship-gold"), 0))
          },
          maxHp: Math.max(10, toNum(g("dev-ship-hp"), 150)),
          capacity: Math.max(1, toNum(g("dev-ship-cap"), 30))
        };

        await core.writeNode(`catalog/ships/${type}`, payload);
        catalogStore.ships[type] = deepClone(payload);
        if (window.NavalArmyAPI?.registerCustomShip) {
          window.NavalArmyAPI.registerCustomShip(deepClone(payload));
        }
        notify(`선박 [${name}] 저장 및 조선소 반영 완료!`, "success");
        renderDevStudio();
      } catch (err) {
        notify(`선박 저장 실패: ${err.message}`, "error");
      }
    });

    container.querySelectorAll("[data-ship-edit]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const item = catalogStore.ships[btn.dataset.shipEdit];
        if (!item) return;
        uiState.shipForm = {
          type: item.type || "",
          name: item.name || "",
          desc: item.desc || "",
          costWood: item.cost?.wood ?? 0,
          costIron: item.cost?.iron ?? 0,
          costGold: item.cost?.gold ?? 0,
          maxHp: item.maxHp ?? 150,
          capacity: item.capacity ?? 30
        };
        renderDevStudio();
      });
    });

    container.querySelectorAll("[data-ship-del]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const type = btn.dataset.shipDel;
        if (!confirm(`커스텀 선박 [${type}]을 삭제하시겠습니까?`)) return;
        try {
          await core.writeNode(`catalog/ships/${type}`, null);
          delete catalogStore.ships[type];
          notify(`선박 [${type}] 삭제 완료`, "info");
          renderDevStudio();
        } catch (err) {
          notify(`삭제 실패: ${err.message}`, "error");
        }
      });
    });

    container.querySelector("#btn-dev-res-reset")?.addEventListener("click", () => {
      uiState.resourceForm = {
        id: "",
        name: "",
        category: "metal",
        tier: 2,
        basePrice: 85,
        craftGold: 25,
        desc: ""
      };
      renderDevStudio();
    });

    container.querySelector("#btn-dev-res-save")?.addEventListener("click", async () => {
      try {
        const g = (id) => container.querySelector(`#${id}`)?.value;
        const id = sanitizeKey(g("dev-res-id") || g("dev-res-name"));
        if (!id) throw new Error("자원 ID를 입력해주세요.");
        const name = String(g("dev-res-name") || "").trim() || id;

        const payload = {
          id,
          name,
          category: g("dev-res-cat") || "metal",
          tier: Math.max(1, Math.min(5, Math.floor(toNum(g("dev-res-tier"), 1)))),
          basePrice: Math.max(1, toNum(g("dev-res-price"), 50)),
          craftGold: Math.max(0, toNum(g("dev-res-craft"), 10)),
          desc: String(g("dev-res-desc") || "").trim()
        };

        await core.writeNode(`catalog/resources/${id}`, payload);
        catalogStore.resources[id] = deepClone(payload);
        if (window.EconomyMarketAPI?.registerCustomResource) {
          window.EconomyMarketAPI.registerCustomResource(deepClone(payload));
        }
        notify(`자원 [${name}] 저장 및 거래소 반영 완료!`, "success");
        renderDevStudio();
      } catch (err) {
        notify(`자원 저장 실패: ${err.message}`, "error");
      }
    });

    container.querySelectorAll("[data-res-edit]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const item = catalogStore.resources[btn.dataset.resEdit];
        if (!item) return;
        uiState.resourceForm = {
          id: item.id || "",
          name: item.name || "",
          category: item.category || "metal",
          tier: item.tier ?? 1,
          basePrice: item.basePrice ?? 50,
          craftGold: item.craftGold ?? 10,
          desc: item.desc || ""
        };
        renderDevStudio();
      });
    });

    container.querySelectorAll("[data-res-del]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.resDel;
        if (!confirm(`커스텀 자원 [${id}]를 삭제하시겠습니까?`)) return;
        try {
          await core.writeNode(`catalog/resources/${id}`, null);
          delete catalogStore.resources[id];
          notify(`자원 [${id}] 삭제 완료`, "info");
          renderDevStudio();
        } catch (err) {
          notify(`삭제 실패: ${err.message}`, "error");
        }
      });
    });
  }

  /* ---------- 서브 탭 4: 만능 규칙 블록 실험실 ---------- */
  if (uiState.activeSubTab === "lab") {
    bindRuleBlockControls(container, "lab");

    const readLabParams = () => {
      uiState.lab.selectedCardId = container.querySelector("#dev-lab-card-select")?.value || "__draft__";
      uiState.lab.trigger = container.querySelector("#dev-lab-trigger")?.value || "onAttack";
      uiState.lab.terrain = container.querySelector("#dev-lab-terrain")?.value || "land";
      uiState.lab.turn = Math.max(1, toNum(container.querySelector("#dev-lab-turn")?.value, 1));
      uiState.lab.hpPct = Math.max(0, Math.min(100, toNum(container.querySelector("#dev-lab-hp")?.value, 60)));
      uiState.lab.winRatePct = Math.max(0, Math.min(100, toNum(container.querySelector("#dev-lab-wr")?.value, 50)));
      uiState.lab.baseAtk = Math.max(1, toNum(container.querySelector("#dev-lab-atk")?.value, 40));
    };

    container.querySelector("#btn-dev-lab-load-card")?.addEventListener("click", () => {
      readLabParams();
      const sel = uiState.lab.selectedCardId;
      if (sel === "__card_editor__") {
        setRuleBlocksByScope("lab", deepClone(uiState.cardForm.ruleBlocks || []));
        uiState.lab.baseAtk = toNum(uiState.cardForm.atk, 40);
        notify("카드 제작소 편집 중 블록을 실험실로 불러왔습니다.", "info");
      } else if (sel !== "__draft__" && catalogStore.cards[sel]) {
        const card = catalogStore.cards[sel];
        setRuleBlocksByScope("lab", deepClone(card.ruleBlocks || []));
        uiState.lab.baseAtk = toNum(card.stats?.atk, 40);
        notify(`[${card.name}]의 규칙 블록을 불러왔습니다.`, "info");
      }
      renderDevStudio();
    });

    container.querySelector("#btn-dev-lab-run-1")?.addEventListener("click", () => {
      readLabParams();
      const res = RuleEngine.evaluate(uiState.lab.blocks, uiState.lab.trigger, {
        cardName: "실험 유닛",
        turn: uiState.lab.turn,
        terrain: uiState.lab.terrain,
        hpPct: uiState.lab.hpPct,
        winRate: uiState.lab.winRatePct / 100,
        baseDamage: uiState.lab.baseAtk
      });

      const out = [
        `=== RuleEngine 1회 실행 결과 ===`,
        `조건: 트리거=${uiState.lab.trigger}, 지형=${uiState.lab.terrain}, ${uiState.lab.turn}턴, HP ${uiState.lab.hpPct}%, 승률 ${uiState.lab.winRatePct}%, ATK ${uiState.lab.baseAtk}`,
        `발동 여부 : ${res.triggered ? "발동 성공" : "미발동"}`,
        `bonusDamage : +${res.bonusDamage}`,
        `heal        : +${res.heal}`,
        `defBonus    : +${res.defBonus}`,
        `goldBonus   : +${res.goldBonus}`,
        `--- 발동 로그 ---`,
        ...(res.logs.length ? res.logs : ["(없음)"]),
        `--- 블록 추적 로그 ---`,
        ...(res.trace.length ? res.trace : ["(블록 없음)"])
      ].join("\n");

      uiState.lab.lastOutput = out;
      const box = container.querySelector("#dev-lab-result-box");
      if (box) box.textContent = out;
    });

    container.querySelector("#btn-dev-lab-run-10")?.addEventListener("click", () => {
      readLabParams();
      let triggeredCount = 0;
      let sumDmg = 0;
      let sumHeal = 0;
      let sumDef = 0;
      const lines = [];

      for (let i = 1; i <= 10; i++) {
        const res = RuleEngine.evaluate(uiState.lab.blocks, uiState.lab.trigger, {
          cardName: "실험 유닛",
          turn: uiState.lab.turn,
          terrain: uiState.lab.terrain,
          hpPct: uiState.lab.hpPct,
          winRate: uiState.lab.winRatePct / 100,
          baseDamage: uiState.lab.baseAtk
        });
        if (res.triggered) triggeredCount += 1;
        sumDmg += res.bonusDamage;
        sumHeal += res.heal;
        sumDef += res.defBonus;
        lines.push(`#${i}: ${res.triggered ? "발동" : "실패"} (피해 +${res.bonusDamage}, 회복 +${res.heal}, 방어 +${res.defBonus})`);
      }

      const out = [
        `=== RuleEngine 10회 연속 확률 테스트 ===`,
        `발동 횟수: ${triggeredCount} / 10회 (${triggeredCount * 10}%)`,
        `평균 추가피해: ${(sumDmg / 10).toFixed(1)} | 평균 회복: ${(sumHeal / 10).toFixed(1)} | 평균 방어: ${(sumDef / 10).toFixed(1)}`,
        `--- 회차별 결과 ---`,
        ...lines
      ].join("\n");

      uiState.lab.lastOutput = out;
      const box = container.querySelector("#dev-lab-result-box");
      if (box) box.textContent = out;
    });
  }

  /* ---------- 서브 탭 5: 서버 운영 & DEV 샌드박스 ---------- */
  if (uiState.activeSubTab === "ops") {
    container.querySelector("#btn-dev-ops-set-ver")?.addEventListener("click", async () => {
      const nextVer = String(container.querySelector("#dev-ops-version")?.value || "").trim();
      if (!nextVer) {
        notify("버전 문자열을 입력해주세요. (예: 1.0.1)", "warn");
        return;
      }
      try {
        await core.writeNode("system/latestVersion", nextVer);
        notify(`system/latestVersion이 v${nextVer}로 변경되었습니다.`, "success");
        renderDevStudio();
      } catch (err) {
        notify(`버전 변경 실패: ${err.message}`, "error");
      }
    });

    container.querySelector("#btn-dev-ops-reset-ver")?.addEventListener("click", async () => {
      try {
        const curVer = core?.APP_VERSION || "1.0.0";
        await core.writeNode("system/latestVersion", curVer);
        notify(`system/latestVersion을 현재 버전(v${curVer})으로 복구했습니다.`, "info");
        renderDevStudio();
      } catch (err) {
        notify(`버전 복구 실패: ${err.message}`, "error");
      }
    });

    const requirePlayer = () => {
      const p = core?.getPlayer?.();
      if (!p) {
        notify("먼저 국가에 로그인해주세요.", "warn");
        return null;
      }
      return p;
    };

    container.querySelector("#btn-dev-give-gold")?.addEventListener("click", async () => {
      const p = requirePlayer();
      if (!p) return;
      try {
        const nextGold = toNum(p.resources?.gold, 0) + 5000;
        await core.savePlayerPatch({ "resources/gold": nextGold });
        notify("황금 +5,000 지급 완료!", "success");
        renderDevStudio();
      } catch (err) {
        notify(`지급 실패: ${err.message}`, "error");
      }
    });

    container.querySelector("#btn-dev-give-food")?.addEventListener("click", async () => {
      const p = requirePlayer();
      if (!p) return;
      try {
        const nextFood = toNum(p.resources?.food_t1, 0) + 2000;
        await core.savePlayerPatch({ "resources/food_t1": nextFood });
        notify("식량 +2,000 지급 완료!", "success");
        renderDevStudio();
      } catch (err) {
        notify(`지급 실패: ${err.message}`, "error");
      }
    });

    container.querySelector("#btn-dev-give-mats")?.addEventListener("click", async () => {
      const p = requirePlayer();
      if (!p) return;
      try {
        const mats = deepClone(p.materials || {});
        const baseKeys = ["wood", "stone", "iron", "tactical_crystal", "rad_core", "ancient_relic"];
        for (const k of baseKeys) {
          mats[k] = toNum(mats[k], 0) + 200;
        }
        await core.savePlayerPatch({ materials: mats });
        notify("기본 재료 6종 각 +200 지급 완료!", "success");
        renderDevStudio();
      } catch (err) {
        notify(`지급 실패: ${err.message}`, "error");
      }
    });

    container.querySelector("#btn-dev-give-pop")?.addEventListener("click", async () => {
      const p = requirePlayer();
      if (!p) return;
      try {
        const homeTile = p.world?.homeTile || "4,4";
        const tileCitizens = deepClone(p.world?.tileCitizens || {});
        tileCitizens[homeTile] = toNum(tileCitizens[homeTile], 0) + 50;

        const pop = deepClone(p.population || {});
        pop.total = toNum(pop.total, 0) + 50;
        pop.available = toNum(pop.available, 0) + 50;

        await core.savePlayerPatch({
          "world/tileCitizens": tileCitizens,
          population: pop
        });
        if (window.PopBuildingAPI?.recalcPopulation) {
          try {
            window.PopBuildingAPI.recalcPopulation();
          } catch {}
        }
        notify(`본진(${homeTile}) 시민 +50명 지급 완료!`, "success");
        renderDevStudio();
      } catch (err) {
        notify(`시민 지급 실패: ${err.message}`, "error");
      }
    });

    container.querySelector("#btn-dev-unlock-moves")?.addEventListener("click", async () => {
      const p = requirePlayer();
      if (!p) return;
      try {
        const scouts = deepClone(p.world?.scouts || []).map((u) => ({ ...u, movedThisTurn: false }));
        const ships = deepClone(p.ships || []).map((s) => ({ ...s, movedThisTurn: false }));
        const armies = deepClone(p.armies || []).map((a) => ({ ...a, movedThisTurn: false }));

        await core.savePlayerPatch({
          "world/scouts": scouts,
          ships,
          armies
        });
        notify("정찰대·선박·군대의 현재 턴 이동 잠금이 해제되었습니다.", "success");
        renderDevStudio();
      } catch (err) {
        notify(`잠금 해제 실패: ${err.message}`, "error");
      }
    });

    container.querySelector("#btn-dev-force-sync")?.addEventListener("click", async () => {
      try {
        await syncAllCatalogs();
        notify("전 서버 커스텀 카탈로그 재동기화 완료!", "success");
      } catch (err) {
        notify(`동기화 실패: ${err.message}`, "error");
      }
    });

    container.querySelector("#btn-dev-json-refresh")?.addEventListener("click", () => {
      const pre = container.querySelector("#dev-ops-json-view");
      const p = core?.getPlayer?.();
      if (pre) {
        pre.textContent = p ? JSON.stringify(p, null, 2) : "로그인된 플레이어 데이터가 없습니다.";
      }
    });

    container.querySelector("#btn-dev-json-copy")?.addEventListener("click", async () => {
      const p = core?.getPlayer?.();
      if (!p) return;
      try {
        await navigator.clipboard.writeText(JSON.stringify(p, null, 2));
        notify("플레이어 JSON을 클립보드에 복사했습니다.", "info");
      } catch {
        notify("클립보드 복사가 차단된 환경입니다.", "warn");
      }
    });
  }
}

/* ============================================================================
 * 10. 외부 모듈 연동 공용 API (window.DevStudioAPI & export { DevStudioAPI })
 * ============================================================================ */
export const DevStudioAPI = {
  getCustomCatalogs() {
    return deepClone(catalogStore);
  },
  syncAllCatalogs
};

window.DevStudioAPI = DevStudioAPI;

/* ============================================================================
 * 11. 부트스트랩 (로딩 순서 방어 + 일반 유저 포함 실시간 카탈로그 구독 + 모듈 등록)
 * ============================================================================ */
let bootInitialized = false;

function bootstrapDevStudio() {
  if (bootInitialized) return;

  const core = getCore();
  if (!core) {
    setTimeout(bootstrapDevStudio, 150);
    return;
  }

  bootInitialized = true;
  injectDevStudioStyles();

  // 1) DEV 모듈 탭("#module-dev") 등록 (객체 형태 { mount, onEnter } 준수)
  if (typeof core.registerModule === "function") {
    core.registerModule("dev", {
      mount(container) {
        uiState.container = container;
        renderDevStudio();
      },
      onEnter() {
        renderDevStudio();
      }
    });
  }

  // 2) 플레이어 상태 변경 시 Ops JSON 뷰어 등 자연 갱신
  if (typeof core.on === "function") {
    core.on("player:updated", () => {
      if (core.state?.activeTab === "dev" && uiState.activeSubTab === "ops") {
        const pre = uiState.container?.querySelector("#dev-ops-json-view");
        const p = core.getPlayer?.();
        if (pre && p) {
          pre.textContent = JSON.stringify(p, null, 2);
        }
      }
    });
  }

  // 3) 일반 유저 포함 전 서버 실시간 카탈로그 구독 (core.db 준비 대기)
  const waitDbAndSubscribe = (attempts = 0) => {
    const c = getCore();
    if (c && c.db && typeof c.subscribeNode === "function") {
      startRealtimeCatalogSubscriptions();
      return;
    }
    if (attempts < 120) {
      setTimeout(() => waitDbAndSubscribe(attempts + 1), 250);
    }
  };
  waitDbAndSubscribe(0);
}

bootstrapDevStudio();