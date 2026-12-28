/**
 * ============================================================================
 * [6단계 전술 전투 모듈] combat_system.js
 * - 이동과 전투의 완전 분리 ("전투는 전투, 이동은 이동")
 * - GameCore("combat:request" -> "combat:finished") 연동 및 #module-tactical 마운트
 * - 지형별 3대 전장: 육지전(.is-land) / 강변전(.is-river) / 해상전(.is-naval)
 * - 군대 귀속 카드 엄격 적용 (NavalArmyAPI.getAssignedCards 유일 기준)
 * - PopBuildingAPI 공간 시너지(military_fortress 등) 반영
 * - DEV 제작소 / RuleEngine 확장 훅 & registerCardSkillHandler 제공
 * - 전투 종료 정산 (병력·선박 피해, 승률 winCount/lossCount 갱신, 전리품, rooms DB 기록)
 * - 월드맵 #world-slot-combat 슬롯 및 1인 테스트용 AI 모의전(육지/강변/해상) 지원
 * ============================================================================
 */

import { GameCore as ImportedGameCore } from "./firebase_core.js";

/* ============================================================================
 * 1. 외부 모듈 안전 참조 & 로딩 순서 방어 헬퍼
 * ============================================================================ */
function getCore() {
  return ImportedGameCore || window.GameCore || null;
}

function getWorldAPI() {
  return window.WorldMapAPI || null;
}

function getPopAPI() {
  return window.PopBuildingAPI || null;
}

function getNavalAPI() {
  return window.NavalArmyAPI || null;
}

function getRuleEngine() {
  return window.RuleEngine || null;
}

function notify(msg, type = "info") {
  const core = getCore();
  if (core?.toast) {
    core.toast(msg, type);
  } else if (core?.showToast) {
    core.showToast(msg, type);
  } else {
    console.log(`[Combat:${type}] ${msg}`);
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

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

/* ============================================================================
 * 2. 상수 및 지형/AI 모의전 프리셋 정의
 * ============================================================================ */
const TERRAIN_META = {
  land: {
    cssClass: "is-land",
    label: "육지전",
    shortDesc: "군대 병력과 귀속 카드 스탯 기반 정면 교전"
  },
  river: {
    cssClass: "is-river",
    label: "강변 전투",
    shortDesc: "도하 페널티(공격 -15%, 수비 방어 +20%) · 고속 카드/전술 공격 시 페널티 상쇄"
  },
  naval: {
    cssClass: "is-naval",
    label: "해상전",
    shortDesc: "선박 HP·함포 화력 주축 · 탑승 군대/카드 선상 지원 · 침몰 시 탑승 병력 55% 추가 손실"
  }
};

const TERRAIN_NAMES = {
  plain: "평지",
  forest: "숲",
  river: "강변",
  port: "항구/해안",
  "shallow-sea": "얕은 바다",
  "deep-sea": "깊은 바다",
  special: "특수 지대",
  mountain: "산맥"
};

const MOCK_ENEMY_PRESETS = {
  land: {
    id: "mock_enemy_land",
    name: "변경 약탈 군단 (AI)",
    terrain: "forest",
    combatType: "land",
    manpower: 45,
    maxManpower: 45,
    morale: 85,
    cards: [
      {
        uid: "ai_card_l1",
        templateId: "ai_spearman",
        name: "철갑 창병대",
        grade: "R",
        imageUrl: "",
        isPixelArt: false,
        stats: { atk: 16, def: 14, hp: 70, speed: 9 },
        ruleBlocks: []
      },
      {
        uid: "ai_card_l2",
        templateId: "ai_archer",
        name: "장궁 사수대",
        grade: "R",
        imageUrl: "",
        isPixelArt: false,
        stats: { atk: 19, def: 8, hp: 55, speed: 12 },
        ruleBlocks: []
      }
    ]
  },
  river: {
    id: "mock_enemy_river",
    name: "강안 수비대 (AI)",
    terrain: "river",
    combatType: "river",
    manpower: 50,
    maxManpower: 50,
    morale: 90,
    cards: [
      {
        uid: "ai_card_r1",
        templateId: "ai_shield",
        name: "도하 저지 방패병",
        grade: "SR",
        imageUrl: "",
        isPixelArt: false,
        stats: { atk: 15, def: 20, hp: 85, speed: 7 },
        ruleBlocks: []
      },
      {
        uid: "ai_card_r2",
        templateId: "ai_skirmisher",
        name: "강변 척후병",
        grade: "N",
        imageUrl: "",
        isPixelArt: false,
        stats: { atk: 14, def: 10, hp: 60, speed: 14 },
        ruleBlocks: []
      }
    ]
  },
  naval: {
    id: "mock_enemy_naval",
    name: "적 함대 순양선단 (AI)",
    terrain: "shallow-sea",
    combatType: "naval",
    manpower: 35,
    maxManpower: 35,
    shipName: "적 전투함 (AI)",
    shipType: "warship",
    shipHp: 180,
    shipMaxHp: 180,
    morale: 88,
    cards: [
      {
        uid: "ai_card_n1",
        templateId: "ai_marine",
        name: "함상 포격수",
        grade: "R",
        imageUrl: "",
        isPixelArt: false,
        stats: { atk: 18, def: 12, hp: 65, speed: 10 },
        ruleBlocks: []
      }
    ]
  }
};

/* ============================================================================
 * 3. 내부 상태 & 커스텀 스킬 핸들러 레지스트리
 * ============================================================================ */
let tacticalContainer = null;
let activeBattle = null;
let lastSummaryResult = null;
let worldPanelRegistered = false;
let combatRequestBound = false;
let uiMockApplyReal = false;
let uiMockArmyId = "";
let uiMockShipId = "";

// 8번 DEV 제작소 / RuleEngine에서 등록할 수 있는 커스텀 카드 스킬 핸들러 맵
const cardSkillHandlers = new Map();

/* ============================================================================
 * 4. 노-네온 클린 텍스트 보조 스타일 주입 (style.css 표준 클래스 보강)
 * ============================================================================ */
function injectCleanCombatStyles() {
  if (document.getElementById("combat-system-styles")) return;
  const style = document.createElement("style");
  style.id = "combat-system-styles";
  style.textContent = `
    .combat-arena {
      display: flex;
      flex-direction: column;
      gap: 12px;
      width: 100%;
    }
    .combat-terrain-banner {
      padding: 12px 14px;
      border-radius: var(--radius-md, 10px);
      border: 1px solid var(--border-color, #2b333f);
      background: var(--bg-card, #161b22);
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .combat-terrain-banner.is-land {
      border-left: 4px solid #6b8e4e;
    }
    .combat-terrain-banner.is-river {
      border-left: 4px solid #3b82f6;
    }
    .combat-terrain-banner.is-naval {
      border-left: 4px solid #0ea5e9;
    }
    .combat-banner-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 8px;
    }
    .combat-banner-title {
      font-size: 15px;
      font-weight: 700;
      color: var(--text-primary, #eef2f7);
    }
    .combat-banner-meta {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
      font-size: 12px;
      color: var(--text-secondary, #98a4b5);
    }
    .combat-rule-list {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      font-size: 12px;
    }
    .combat-rule-chip {
      padding: 2px 8px;
      border-radius: 6px;
      border: 1px solid var(--border-color, #2b333f);
      background: var(--bg-elevated, #1f2630);
      color: var(--text-secondary, #98a4b5);
    }
    .combat-rule-chip.is-buff {
      color: #4ade80;
      border-color: rgba(74, 222, 128, 0.35);
    }
    .combat-rule-chip.is-penalty {
      color: #f87171;
      border-color: rgba(248, 113, 113, 0.35);
    }
    .combat-sides {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
    }
    @media (max-width: 720px) {
      .combat-sides {
        grid-template-columns: 1fr;
      }
    }
    .combat-side-card {
      background: var(--bg-card, #161b22);
      border: 1px solid var(--border-color, #2b333f);
      border-radius: var(--radius-md, 10px);
      padding: 13px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .combat-side-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      border-bottom: 1px solid var(--border-color, #2b333f);
      padding-bottom: 8px;
    }
    .combat-side-name {
      font-size: 14px;
      font-weight: 700;
      color: var(--text-primary, #eef2f7);
    }
    .combat-side-tag {
      font-size: 11px;
      font-weight: 700;
      padding: 2px 7px;
      border-radius: 999px;
      background: var(--bg-elevated, #1f2630);
      color: var(--text-secondary, #98a4b5);
    }
    .combat-side-tag.ally { color: #60a5fa; }
    .combat-side-tag.enemy { color: #f87171; }
    .combat-stat-row {
      display: flex;
      flex-direction: column;
      gap: 4px;
      font-size: 12px;
    }
    .combat-stat-label {
      display: flex;
      justify-content: space-between;
      color: var(--text-secondary, #98a4b5);
    }
    .combat-stat-label strong {
      color: var(--text-primary, #eef2f7);
      font-variant-numeric: tabular-nums;
    }
    .combat-bar-track {
      width: 100%;
      height: 8px;
      border-radius: 4px;
      background: var(--bg-elevated, #1f2630);
      border: 1px solid var(--border-color, #2b333f);
      overflow: hidden;
    }
    .combat-bar-fill {
      height: 100%;
      transition: width 0.2s ease;
    }
    .combat-bar-fill.hp { background: #22c55e; }
    .combat-bar-fill.ship { background: #0ea5e9; }
    .combat-bar-fill.morale { background: #d4a63a; }
    .combat-bar-fill.enemy { background: #ef4444; }
    .combat-enemy-cards {
      display: flex;
      flex-direction: column;
      gap: 6px;
      margin-top: 2px;
    }
    .combat-enemy-card-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 6px 8px;
      border-radius: 6px;
      background: var(--bg-elevated, #1f2630);
      border: 1px solid var(--border-color, #2b333f);
      font-size: 12px;
    }
    .combat-enemy-card-row.is-ko {
      opacity: 0.45;
      text-decoration: line-through;
    }
    .combat-commands-box {
      background: var(--bg-card, #161b22);
      border: 1px solid var(--border-color, #2b333f);
      border-radius: var(--radius-md, 10px);
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .combat-commands-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 8px;
    }
    @media (max-width: 720px) {
      .combat-commands-grid {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
    }
    .combat-card-section {
      background: var(--bg-card, #161b22);
      border: 1px solid var(--border-color, #2b333f);
      border-radius: var(--radius-md, 10px);
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .combat-section-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 13px;
      font-weight: 700;
      color: var(--text-primary, #eef2f7);
    }
    .combat-card-tray {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
      gap: 10px;
    }
    .combat-card-tray .unit-card {
      cursor: pointer;
      border: 1px solid var(--border-color, #2b333f);
      border-radius: 8px;
      background: var(--bg-elevated, #1f2630);
      padding: 8px;
      display: flex;
      flex-direction: column;
      gap: 6px;
      transition: border-color 0.15s ease, background 0.15s ease;
    }
    .combat-card-tray .unit-card.is-selected {
      border-color: var(--accent-gold, #d4a63a);
      background: rgba(212, 166, 58, 0.08);
    }
    .combat-card-tray .unit-card.is-used {
      opacity: 0.65;
    }
    .combat-card-tray .unit-card.is-ko {
      opacity: 0.4;
      cursor: not-allowed;
    }
    .combat-card-tray .unit-card-art {
      width: 100%;
      aspect-ratio: 4 / 3;
      border-radius: 6px;
      overflow: hidden;
      background: var(--bg-shell, #0d1117);
      border: 1px solid var(--border-color, #2b333f);
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .combat-card-tray .unit-card-art img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .combat-card-tray .unit-card-art img.pixel-art {
      image-rendering: pixelated;
    }
    .combat-card-tray .unit-card-fallback {
      font-size: 13px;
      font-weight: 700;
      color: var(--text-secondary, #98a4b5);
      text-align: center;
      padding: 6px;
    }
    .combat-card-meta {
      display: flex;
      flex-direction: column;
      gap: 3px;
      font-size: 11px;
    }
    .combat-card-title {
      font-size: 12px;
      font-weight: 700;
      color: var(--text-primary, #eef2f7);
      display: flex;
      justify-content: space-between;
      gap: 4px;
    }
    .combat-card-stats {
      color: var(--text-secondary, #98a4b5);
      font-variant-numeric: tabular-nums;
    }
    .combat-empty-cards {
      grid-column: 1 / -1;
      padding: 14px;
      border-radius: 8px;
      border: 1px dashed var(--border-color, #2b333f);
      color: var(--text-secondary, #98a4b5);
      font-size: 13px;
      text-align: center;
    }
    .combat-log-box {
      background: var(--bg-card, #161b22);
      border: 1px solid var(--border-color, #2b333f);
      border-radius: var(--radius-md, 10px);
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .combat-log-list {
      max-height: 200px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 5px;
      font-size: 12px;
      padding-right: 4px;
    }
    .combat-log-entry {
      padding: 5px 8px;
      border-radius: 6px;
      background: var(--bg-elevated, #1f2630);
      color: var(--text-primary, #eef2f7);
      border-left: 3px solid var(--border-color, #2b333f);
    }
    .combat-log-entry.ally { border-left-color: #3b82f6; }
    .combat-log-entry.enemy { border-left-color: #ef4444; }
    .combat-log-entry.system { border-left-color: #d4a63a; }
    .combat-log-entry.rule { border-left-color: #a855f7; }
    .combat-standby-card,
    .combat-summary-card {
      background: var(--bg-card, #161b22);
      border: 1px solid var(--border-color, #2b333f);
      border-radius: var(--radius-md, 10px);
      padding: 16px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .combat-summary-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
    }
    .combat-summary-item {
      padding: 10px;
      border-radius: 8px;
      background: var(--bg-elevated, #1f2630);
      border: 1px solid var(--border-color, #2b333f);
      display: flex;
      flex-direction: column;
      gap: 3px;
      font-size: 12px;
      color: var(--text-secondary, #98a4b5);
    }
    .combat-summary-item strong {
      font-size: 15px;
      color: var(--text-primary, #eef2f7);
    }
    .combat-mock-controls {
      display: flex;
      flex-direction: column;
      gap: 10px;
      padding: 12px;
      border-radius: 8px;
      background: var(--bg-elevated, #1f2630);
      border: 1px solid var(--border-color, #2b333f);
    }
    .combat-mock-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }
    .combat-select {
      padding: 7px 10px;
      border-radius: 6px;
      border: 1px solid var(--border-color, #2b333f);
      background: var(--bg-shell, #0d1117);
      color: var(--text-primary, #eef2f7);
      font-size: 12px;
    }
    .combat-checkbox-label {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      color: var(--text-secondary, #98a4b5);
      cursor: pointer;
    }
    .world-combat-slot-box {
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding: 10px;
      border-radius: 8px;
      border: 1px solid var(--border-color, #2b333f);
      background: var(--bg-elevated, #1f2630);
      margin-top: 8px;
    }
    .world-combat-slot-title {
      font-size: 12px;
      font-weight: 700;
      color: var(--text-primary, #eef2f7);
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .world-combat-slot-desc {
      font-size: 12px;
      color: var(--text-secondary, #98a4b5);
    }
  `;
  document.head.appendChild(style);
}

/* ============================================================================
 * 5. 카드 귀속 조회, 시너지 조회, 지형 보정 & RuleEngine 훅
 * ============================================================================ */

/**
 * 교전 중인 군대에 귀속된 카드만 유일한 기준으로 조회
 */
function fetchAssignedCardsStrictly(armyId) {
  if (!armyId) return [];
  const navalAPI = getNavalAPI();
  if (navalAPI && typeof navalAPI.getAssignedCards === "function") {
    const cards = navalAPI.getAssignedCards(armyId);
    return Array.isArray(cards) ? deepClone(cards) : [];
  }
  const player = getCore()?.getPlayer?.();
  const allCards = Array.isArray(player?.cards) ? player.cards : [];
  return deepClone(allCards.filter((c) => c && c.assignedArmyId === armyId));
}

function resolveArmyById(armyId) {
  if (!armyId) return null;
  const navalAPI = getNavalAPI();
  if (navalAPI && typeof navalAPI.getArmyById === "function") {
    const a = navalAPI.getArmyById(armyId);
    if (a) return deepClone(a);
  }
  const player = getCore()?.getPlayer?.();
  const found = (player?.armies || []).find((a) => a.id === armyId);
  return found ? deepClone(found) : null;
}

function resolveShipById(shipId) {
  if (!shipId) return null;
  const navalAPI = getNavalAPI();
  if (navalAPI && typeof navalAPI.getShipById === "function") {
    const s = navalAPI.getShipById(shipId);
    if (s) return deepClone(s);
  }
  const player = getCore()?.getPlayer?.();
  const found = (player?.ships || []).find((s) => s.id === shipId);
  return found ? deepClone(found) : null;
}

function inferCombatType(combatType, terrain) {
  if (combatType === "land" || combatType === "river" || combatType === "naval") {
    return combatType;
  }
  if (terrain === "shallow-sea" || terrain === "deep-sea") return "naval";
  if (terrain === "river") return "river";
  return "land";
}

function computeTerrainModifiers(combatType, terrain, tileKey) {
  const modifiers = {
    allyAtkMult: 1.0,
    allyDefMult: 1.0,
    defenderDefMult: 1.0,
    riverMeleePenalty: 0,
    hasFortressSynergy: false,
    synergies: [],
    ruleChips: []
  };

  if (combatType === "land") {
    if (terrain === "forest") {
      modifiers.defenderDefMult += 0.15;
      modifiers.ruleChips.push({ text: "숲 지형: 수비 방어력 +15%", kind: "penalty" });
    } else {
      modifiers.ruleChips.push({ text: "평지 정면 교전: 지형 페널티 없음", kind: "neutral" });
    }
  } else if (combatType === "river") {
    modifiers.riverMeleePenalty = 0.15;
    modifiers.defenderDefMult += 0.20;
    modifiers.ruleChips.push({ text: "도하 페널티: 아군 근접 화력 -15%", kind: "penalty" });
    modifiers.ruleChips.push({ text: "강안 방어: 수비 방어력 +20%", kind: "penalty" });
    modifiers.ruleChips.push({ text: "고속 카드/전술 공격: 도하 페널티 상쇄", kind: "buff" });
  } else if (combatType === "naval") {
    modifiers.ruleChips.push({ text: "해상전: 선박 HP·함포 화력 주축", kind: "neutral" });
    modifiers.ruleChips.push({ text: "선박 침몰 시 탑승 군대 55% 추가 손실", kind: "penalty" });
  }

  // PopBuildingAPI 공간 시너지 반영 (military_fortress 등)
  const popAPI = getPopAPI();
  if (popAPI && typeof popAPI.getActiveSynergies === "function" && tileKey) {
    try {
      const syns = popAPI.getActiveSynergies(tileKey) || [];
      modifiers.synergies = Array.isArray(syns) ? syns : [];
      const hasFortress = modifiers.synergies.some(
        (s) =>
          s &&
          (s.id === "military_fortress" ||
            s.type === "military_fortress" ||
            s.appliesTo === "combat" ||
            s.stat === "defense")
      );
      if (hasFortress) {
        modifiers.hasFortressSynergy = true;
        modifiers.allyAtkMult += 0.20;
        modifiers.allyDefMult += 0.20;
        modifiers.ruleChips.push({
          text: "시너지 [군사 요새]: 아군 전투력/방어력 +20%",
          kind: "buff"
        });
      }
    } catch (err) {
      console.warn("[Combat] 시너지 조회 경고:", err);
    }
  }

  return modifiers;
}

function normalizeBattleCard(card, sidePrefix, idx) {
  const stats = card?.stats || {};
  const maxHp = Math.max(20, Number(stats.hp) || 60);
  return {
    uid: card?.uid || `${sidePrefix}_card_${idx}`,
    templateId: card?.templateId || "",
    name: card?.name || `전술 카드 ${idx + 1}`,
    grade: card?.grade || "N",
    imageUrl: card?.imageUrl || "",
    isPixelArt: Boolean(card?.isPixelArt),
    stats: {
      atk: Math.max(1, Number(stats.atk) || 12),
      def: Math.max(0, Number(stats.def) || 8),
      hp: maxHp,
      speed: Math.max(1, Number(stats.speed) || 10)
    },
    curHp: maxHp,
    maxHp,
    usedThisRound: false,
    cooldown: 0,
    ruleBlocks: Array.isArray(card?.ruleBlocks) ? deepClone(card.ruleBlocks) : [],
    skillId: card?.skillId || card?.templateId || ""
  };
}

/**
 * 8번 DEV 제작소 RuleEngine 안전 호출 훅
 * - card.ruleBlocks가 있고 window.RuleEngine이 로드되어 있으면 호출
 */
function invokeRuleEngineHook(trigger, card, battle, actorSide) {
  const engine = getRuleEngine();
  if (!engine || !card || !Array.isArray(card.ruleBlocks) || card.ruleBlocks.length === 0) {
    return null;
  }
  const context = {
    trigger,
    round: battle.round,
    combatType: battle.combatType,
    terrain: battle.terrain,
    actorSide,
    card,
    battle
  };
  try {
    if (typeof engine.executeBlocks === "function") {
      return engine.executeBlocks(card.ruleBlocks, context);
    }
    if (typeof engine.evaluate === "function") {
      return engine.evaluate(card.ruleBlocks, context);
    }
    if (typeof engine.runTrigger === "function") {
      return engine.runTrigger(trigger, card.ruleBlocks, context);
    }
    if (typeof engine === "function") {
      return engine(card.ruleBlocks, context);
    }
  } catch (err) {
    console.warn(`[Combat] RuleEngine(${trigger}) 실행 경고:`, err);
  }
  return null;
}

function applyRuleEngineResult(result, battle, actorSide, cardName) {
  if (!result || typeof result !== "object") return { bonusDmg: 0, extraLog: [] };
  const extraLog = [];
  let bonusDmg = 0;

  if (Number(result.damage) > 0) {
    bonusDmg += Math.floor(Number(result.damage));
  }
  if (Number(result.healManpower) > 0) {
    const heal = Math.floor(Number(result.healManpower));
    const side = actorSide === "ally" ? battle.ally : battle.enemy;
    side.manpower = Math.min(side.maxManpower, side.manpower + heal);
    extraLog.push(`[규칙 블록] ${cardName}: 병력 +${heal} 회복`);
  }
  if (Number(result.moraleDelta) !== 0 && Number.isFinite(Number(result.moraleDelta))) {
    const side = actorSide === "ally" ? battle.ally : battle.enemy;
    side.morale = clamp(side.morale + Math.floor(Number(result.moraleDelta)), 0, 100);
    extraLog.push(`[규칙 블록] ${cardName}: 사기 ${result.moraleDelta > 0 ? "+" : ""}${Math.floor(result.moraleDelta)}`);
  }
  if (typeof result.log === "string" && result.log.trim()) {
    extraLog.push(`[규칙 블록] ${result.log.trim()}`);
  }
  return { bonusDmg, extraLog };
}

/* ============================================================================
 * 6. 전투 개시 검증 & 상태 초기화
 * ============================================================================ */
async function startCombat(payload = {}) {
  const core = getCore();
  const player = core?.getPlayer?.();
  if (!core || !player) {
    notify("로그인된 플레이어 정보를 찾을 수 없습니다.", "error");
    return false;
  }

  if (activeBattle && !activeBattle.finished) {
    notify("이미 진행 중인 전투가 있습니다. 전술전투 화면으로 이동합니다.", "warn");
    core.switchTab("tactical");
    renderTacticalScreen();
    return false;
  }

  const isMock = Boolean(payload.isMock);
  const applyRealOutcome = isMock ? Boolean(payload.applyRealOutcome) : true;
  const isPvP = Boolean(payload.isPvP || payload.defender?.isPlayer);

  // 구버전 클라이언트 PvP 멀티 방 생성 차단
  if (isPvP && core.state?.isOutdated === true) {
    notify("구버전 클라이언트입니다. 최신 버전으로 새로고침해야 PvP 멀티 전투 방을 생성할 수 있습니다.", "error");
    return false;
  }

  const terrain = payload.terrain || "plain";
  const combatType = inferCombatType(payload.combatType, terrain);
  const tileKey = payload.tileKey || player.world?.homeTile || "4,4";

  // 아군 군대 / 선박 조회 및 진입 검증
  let army = resolveArmyById(payload.attackerArmyId);
  let ship = resolveShipById(payload.attackerShipId);

  if (combatType === "naval") {
    if (!ship && !isMock) {
      notify("해상전에 출격할 선박을 찾을 수 없습니다.", "error");
      return false;
    }
    if (ship && Number(ship.hp) <= 0 && !isMock) {
      notify("선박 내구도(HP)가 0이어서 해상전을 개시할 수 없습니다.", "error");
      return false;
    }
    if (!army && ship?.cargoArmyId) {
      army = resolveArmyById(ship.cargoArmyId);
    }
  } else {
    if (!isMock) {
      if (!army) {
        notify("교전할 아군 군대를 찾을 수 없습니다.", "error");
        return false;
      }
      if (army.isTrained !== true) {
        notify(`[${army.name}] 군대는 아직 훈련이 완료되지 않아 교전할 수 없습니다.`, "warn");
        return false;
      }
      const minReq = Number(army.minWarManpower) || 20;
      if (Number(army.manpower) < minReq) {
        notify(`[${army.name}] 병력이 전쟁 최소 기준(${minReq}명) 미만입니다.`, "warn");
        return false;
      }
    }
  }

  // 모의전인데 실제 군대/선박이 없을 때만 가상 테스트 부대 자동 생성
  let usingVirtualArmy = false;
  let usingVirtualShip = false;

  if (!army && isMock && combatType !== "naval") {
    usingVirtualArmy = true;
    army = {
      id: null,
      name: "모의전 임시 제국군",
      manpower: 50,
      minWarManpower: 20,
      isTrained: true,
      cards: []
    };
  }
  if (combatType === "naval" && !ship && isMock) {
    usingVirtualShip = true;
    ship = {
      id: null,
      type: "warship",
      name: "모의전 임시 전투함",
      hp: 200,
      maxHp: 200,
      cargoArmyId: army?.id || null
    };
  }

  // 핵심 규칙: 반드시 NavalArmyAPI.getAssignedCards(armyId)로 해당 군대에 귀속된 카드만 가져옴
  const assignedRawCards = army?.id ? fetchAssignedCardsStrictly(army.id) : [];
  const allyCards = assignedRawCards.map((c, i) => normalizeBattleCard(c, "ally", i));

  // 적군 데이터 정규화
  const def = payload.defender || MOCK_ENEMY_PRESETS[combatType] || MOCK_ENEMY_PRESETS.land;
  const enemyMaxManpower = Math.max(10, Number(def.maxManpower ?? def.manpower) || 40);
  const enemyManpower = clamp(Number(def.manpower) || enemyMaxManpower, 1, enemyMaxManpower);
  const enemyRawCards = Array.isArray(def.cards) ? def.cards : [];
  const enemyCards = enemyRawCards.map((c, i) => normalizeBattleCard(c, "enemy", i));

  const enemyShipMaxHp = combatType === "naval" ? Math.max(60, Number(def.shipMaxHp ?? def.shipHp) || 160) : 0;
  const enemyShipHp = combatType === "naval" ? clamp(Number(def.shipHp) || enemyShipMaxHp, 1, enemyShipMaxHp) : 0;

  const allyStartManpower = army ? Math.max(0, Number(army.manpower) || 0) : 0;
  const allyStartShipHp = ship ? Math.max(0, Number(ship.hp) || 0) : 0;
  const allyShipMaxHp = ship ? Math.max(allyStartShipHp, Number(ship.maxHp) || 100) : 0;

  const modifiers = computeTerrainModifiers(combatType, terrain, tileKey);
  const nick = player.profile?.nickname || "commander";
  const roomId = `combat_${nick}_${Date.now()}`;

  activeBattle = {
    roomId,
    tileKey,
    terrain,
    combatType,
    isMock,
    applyRealOutcome: applyRealOutcome && !usingVirtualArmy && !usingVirtualShip,
    isPvP,
    round: 1,
    finished: false,
    outcome: null,
    selectedCardUid: allyCards.length > 0 ? allyCards[0].uid : null,
    modifiers,
    ally: {
      armyId: usingVirtualArmy ? null : army?.id || null,
      shipId: usingVirtualShip ? null : ship?.id || null,
      armyName: army ? army.name : "선박 단독 승무원",
      shipName: ship ? ship.name : null,
      shipType: ship ? ship.type : null,
      manpower: allyStartManpower,
      startManpower: allyStartManpower,
      maxManpower: Math.max(allyStartManpower, 1),
      shipHp: allyStartShipHp,
      startShipHp: allyStartShipHp,
      shipMaxHp: allyShipMaxHp,
      morale: 100,
      defending: false,
      cards: allyCards
    },
    enemy: {
      id: def.id || "enemy_force",
      name: def.name || "적 군대",
      shipName: combatType === "naval" ? def.shipName || "적 함선" : null,
      shipType: combatType === "naval" ? def.shipType || "warship" : null,
      manpower: enemyManpower,
      startManpower: enemyManpower,
      maxManpower: enemyMaxManpower,
      shipHp: enemyShipHp,
      startShipHp: enemyShipHp,
      shipMaxHp: enemyShipMaxHp,
      morale: clamp(Number(def.morale) || 85, 30, 100),
      cards: enemyCards
    },
    logs: []
  };

  lastSummaryResult = null;

  const terrainLabel = TERRAIN_NAMES[terrain] || terrain;
  const modeTag = isMock
    ? activeBattle.applyRealOutcome
      ? "[모의전 · 실전 반영]"
      : "[모의전 · 연습]"
    : "[실전 교전]";

  pushLog(
    activeBattle,
    "system",
    `${modeTag} ${TERRAIN_META[combatType].label} 개시! (좌표 ${tileKey}, 지형: ${terrainLabel})`
  );
  if (allyCards.length > 0) {
    pushLog(
      activeBattle,
      "ally",
      `군대 귀속 카드 ${allyCards.length}장 출전: ${allyCards.map((c) => c.name).join(", ")}`
    );
  } else {
    pushLog(
      activeBattle,
      "system",
      "이 군대에 귀속된 카드가 없습니다. 기본 병력/선박 화력으로 교전합니다."
    );
  }
  if (modifiers.hasFortressSynergy) {
    pushLog(activeBattle, "ally", "활성 공간 시너지 [군사 요새] 적용: 아군 방어력/전투력 +20%");
  }

  // 라운드 1 시작 RuleEngine 훅
  triggerTurnStartRuleBlocks(activeBattle);

  // 플레이어 전투 상태 저장
  try {
    await core.savePlayerPatch({
      combat: {
        activeRoomId: roomId,
        inCombat: true,
        lastResult: player.combat?.lastResult || null
      }
    });
  } catch (err) {
    console.warn("[Combat] 전투 시작 상태 저장 경고:", err);
  }

  // 공유 DB rooms/{roomId} 기록
  try {
    if (core.writeNode) {
      await core.writeNode(`rooms/${roomId}`, {
        roomId,
        host: nick,
        tileKey,
        terrain,
        combatType,
        isMock,
        status: "active",
        startedAt: Date.now()
      });
    }
  } catch (err) {
    console.warn("[Combat] rooms 노드 기록 경고:", err);
  }

  // 전술전투 탭으로 즉시 전환
  core.switchTab("tactical");
  renderTacticalScreen();
  getWorldAPI()?.refresh?.();
  return true;
}

function pushLog(battle, kind, text) {
  battle.logs.push({
    round: battle.round,
    kind,
    text
  });
  if (battle.logs.length > 120) {
    battle.logs.shift();
  }
}

function triggerTurnStartRuleBlocks(battle) {
  for (const card of battle.ally.cards) {
    if (card.curHp <= 0) continue;
    const res = invokeRuleEngineHook("turnStart", card, battle, "ally");
    if (res) {
      const applied = applyRuleEngineResult(res, battle, "ally", card.name);
      applied.extraLog.forEach((line) => pushLog(battle, "rule", line));
    }
  }
}

/* ============================================================================
 * 7. 라운드별 전술 명령 실행 & 데미지 계산 파이프라인
 * ============================================================================ */
function getMoraleMultiplier(morale) {
  // 사기 100 -> 1.10배, 사기 50 -> 0.90배, 사기 0 -> 0.70배
  return 0.7 + (clamp(morale, 0, 100) / 100) * 0.4;
}

function computeAllyBaseAttackPower(battle) {
  const { ally, combatType, modifiers } = battle;
  const moraleMult = getMoraleMultiplier(ally.morale);

  if (combatType === "naval") {
    const cannonBase = ally.shipType === "warship" ? 36 : 18;
    const shipRatio = ally.shipMaxHp > 0 ? clamp(ally.shipHp / ally.shipMaxHp, 0.25, 1) : 0.5;
    const deckSupport = Math.floor(ally.manpower * 0.35);
    return (cannonBase * shipRatio + deckSupport) * modifiers.allyAtkMult * moraleMult;
  }

  const manpowerPower = Math.max(8, ally.manpower * 0.55);
  return manpowerPower * modifiers.allyAtkMult * moraleMult;
}

function computeEnemyAttackPower(battle) {
  const { enemy, combatType } = battle;
  const moraleMult = getMoraleMultiplier(enemy.morale);
  const aliveCards = enemy.cards.filter((c) => c.curHp > 0);
  const cardBonus = aliveCards.reduce((sum, c) => sum + c.stats.atk * 0.45, 0);

  if (combatType === "naval") {
    const cannonBase = enemy.shipType === "warship" ? 32 : 16;
    const shipRatio = enemy.shipMaxHp > 0 ? clamp(enemy.shipHp / enemy.shipMaxHp, 0.25, 1) : 0.5;
    return (cannonBase * shipRatio + enemy.manpower * 0.25 + cardBonus * 0.6) * moraleMult;
  }

  return (Math.max(6, enemy.manpower * 0.45) + cardBonus) * moraleMult;
}

function applyDamageToEnemy(battle, rawPower, sourceLabel, isTacticalVolley = false) {
  const { enemy, combatType, modifiers } = battle;
  const defFactor = 1 / modifiers.defenderDefMult;
  const variance = 0.9 + Math.random() * 0.2;
  let effectiveDmg = Math.max(3, Math.round(rawPower * defFactor * variance));

  if (combatType === "naval") {
    const shipDmg = Math.max(5, Math.round(effectiveDmg * 1.35));
    const troopDmg = Math.max(1, Math.round(effectiveDmg * 0.22));
    enemy.shipHp = Math.max(0, enemy.shipHp - shipDmg);
    enemy.manpower = Math.max(0, enemy.manpower - troopDmg);
    enemy.morale = clamp(enemy.morale - Math.ceil(shipDmg / 18), 0, 100);

    pushLog(
      battle,
      "ally",
      `[R${battle.round}] ${sourceLabel} -> 적 선박 HP -${shipDmg}, 적 병력 -${troopDmg}`
    );

    if (enemy.shipHp <= 0 && enemy.manpower > 0) {
      const sinkLoss = Math.ceil(enemy.manpower * 0.55);
      enemy.manpower = Math.max(0, enemy.manpower - sinkLoss);
      pushLog(
        battle,
        "system",
        `적 선박 [${enemy.shipName}] 침몰! 탑승 적 병력 ${sinkLoss}명 추가 손실!`
      );
    }
  } else {
    const troopLoss = Math.max(2, Math.round(effectiveDmg * 0.45));
    enemy.manpower = Math.max(0, enemy.manpower - troopLoss);
    enemy.morale = clamp(enemy.morale - Math.ceil(troopLoss * 0.8), 0, 100);

    // 적 생존 카드에도 피해 분배
    const aliveEnemyCards = enemy.cards.filter((c) => c.curHp > 0);
    if (aliveEnemyCards.length > 0) {
      const targetCard = aliveEnemyCards[0];
      const cardDmg = Math.max(4, Math.round(effectiveDmg * (isTacticalVolley ? 0.95 : 0.65)));
      targetCard.curHp = Math.max(0, targetCard.curHp - cardDmg);
      pushLog(
        battle,
        "ally",
        `[R${battle.round}] ${sourceLabel} -> 적 병력 -${troopLoss}, 적 카드 [${targetCard.name}] HP -${cardDmg}${targetCard.curHp === 0 ? " (격파!)" : ""}`
      );
    } else {
      pushLog(
        battle,
        "ally",
        `[R${battle.round}] ${sourceLabel} -> 적 병력 -${troopLoss}`
      );
    }
  }
}

function executeEnemyCounterPhase(battle, extraCounterMult = 1.0) {
  if (checkBattleEndCondition(battle)) return;

  const { ally, enemy, combatType, modifiers } = battle;
  let enemyPower = computeEnemyAttackPower(battle) * extraCounterMult;

  // 아군 방어 진형 (40% 피해 감소) 및 시너지 방어 보너스
  const defendMult = ally.defending ? 0.6 : 1.0;
  const allyDefFactor = 1 / modifiers.allyDefMult;
  const variance = 0.9 + Math.random() * 0.2;
  const finalDmg = Math.max(2, Math.round(enemyPower * defendMult * allyDefFactor * variance));

  if (combatType === "naval") {
    const shipDmg = Math.max(4, Math.round(finalDmg * 1.25));
    const troopDmg = ally.manpower > 0 ? Math.max(1, Math.round(finalDmg * 0.18)) : 0;
    ally.shipHp = Math.max(0, ally.shipHp - shipDmg);
    ally.manpower = Math.max(0, ally.manpower - troopDmg);
    ally.morale = clamp(ally.morale - Math.ceil(shipDmg / 20), 0, 100);

    pushLog(
      battle,
      "enemy",
      `[R${battle.round}] ${enemy.name} 반격 -> 아군 선박 HP -${shipDmg}${troopDmg > 0 ? `, 탑승 병력 -${troopDmg}` : ""}${ally.defending ? " (방어 진형 -40%)" : ""}`
    );

    // 핵심 해상전 규칙: 선박 침몰 시 탑승 병력 50% 이상(55%) 추가 손실
    if (ally.shipHp <= 0 && ally.manpower > 0) {
      const sinkExtraLoss = Math.ceil(ally.manpower * 0.55);
      ally.manpower = Math.max(0, ally.manpower - sinkExtraLoss);
      pushLog(
        battle,
        "enemy",
        `아군 선박 [${ally.shipName}] 침몰! 탑승 중이던 군대 병력 ${sinkExtraLoss}명 추가 손실(55%) 발생!`
      );
    }
  } else {
    const troopLoss = Math.max(1, Math.round(finalDmg * 0.42));
    ally.manpower = Math.max(0, ally.manpower - troopLoss);
    ally.morale = clamp(ally.morale - Math.ceil(troopLoss * 0.7), 0, 100);

    // 아군 생존 카드 중 1장에도 일부 피해
    const aliveAllyCards = ally.cards.filter((c) => c.curHp > 0);
    if (aliveAllyCards.length > 0) {
      const victim = aliveAllyCards[randInt(0, aliveAllyCards.length - 1)];
      const cardDmg = Math.max(2, Math.round(finalDmg * 0.45 * (1 - Math.min(0.4, victim.stats.def * 0.015))));
      victim.curHp = Math.max(0, victim.curHp - cardDmg);
      pushLog(
        battle,
        "enemy",
        `[R${battle.round}] ${enemy.name} 반격 -> 아군 병력 -${troopLoss}, 카드 [${victim.name}] HP -${cardDmg}${ally.defending ? " (방어 진형 -40%)" : ""}`
      );
    } else {
      pushLog(
        battle,
        "enemy",
        `[R${battle.round}] ${enemy.name} 반격 -> 아군 병력 -${troopLoss}${ally.defending ? " (방어 진형 -40%)" : ""}`
      );
    }
  }
}

function advanceCombatRound(battle) {
  battle.round += 1;
  battle.ally.defending = false;
  for (const c of battle.ally.cards) {
    c.usedThisRound = false;
    if (c.cooldown > 0) c.cooldown -= 1;
  }
  triggerTurnStartRuleBlocks(battle);
}

function checkBattleEndCondition(battle) {
  if (battle.combatType === "naval") {
    if (battle.enemy.shipHp <= 0 || battle.enemy.manpower <= 0) {
      return { ended: true, victory: true, retreated: false, reason: "적 함대 격침" };
    }
    if (battle.ally.shipHp <= 0) {
      return { ended: true, victory: false, retreated: false, reason: "아군 선박 침몰" };
    }
    return null;
  }

  if (battle.enemy.manpower <= 0) {
    return { ended: true, victory: true, retreated: false, reason: "적 군대 전멸" };
  }
  if (battle.ally.manpower <= 0) {
    return { ended: true, victory: false, retreated: false, reason: "아군 병력 전멸" };
  }
  return null;
}

/**
 * 명령 1: 선택 카드 전술 공격
 */
async function executeCardAttackCommand() {
  if (!activeBattle || activeBattle.finished) return;
  const battle = activeBattle;
  const card = battle.ally.cards.find((c) => c.uid === battle.selectedCardUid);

  if (!card) {
    notify("먼저 하단 트레이에서 귀속 카드를 선택하세요.", "warn");
    return;
  }
  if (card.curHp <= 0) {
    notify("전투 불능 상태의 카드는 사용할 수 없습니다.", "warn");
    return;
  }
  if (card.usedThisRound || card.cooldown > 0) {
    notify("이 카드는 이번 라운드에 이미 행동했거나 재사용 대기 중입니다.", "warn");
    return;
  }

  battle.ally.defending = false;
  card.usedThisRound = true;

  const { modifiers, combatType } = battle;
  let basePower = card.stats.atk * 1.65 + card.stats.speed * 0.55 + computeAllyBaseAttackPower(battle) * 0.35;

  // 강변전 도하 페널티 상쇄 계산 (카드 SPD 기반)
  let riverNote = "";
  if (combatType === "river") {
    const offsetRatio = clamp(card.stats.speed / 16, 0.35, 1.0);
    const remainingPenalty = modifiers.riverMeleePenalty * (1 - offsetRatio);
    basePower *= 1 - remainingPenalty;
    riverNote = ` (기동 ${card.stats.speed} · 도하 페널티 ${Math.round(offsetRatio * 100)}% 상쇄)`;
  }

  // 커스텀 스킬 핸들러(registerCardSkillHandler) 호출
  let customBonus = 0;
  const customHandler =
    cardSkillHandlers.get(card.skillId) || cardSkillHandlers.get(card.templateId);
  if (typeof customHandler === "function") {
    try {
      const customRes = customHandler({ card, battle });
      if (customRes && Number(customRes.bonusDamage) > 0) {
        customBonus += Number(customRes.bonusDamage);
      }
      if (customRes?.log) {
        pushLog(battle, "rule", `[커스텀 스킬] ${customRes.log}`);
      }
    } catch (err) {
      console.warn("[Combat] 커스텀 스킬 핸들러 오류:", err);
    }
  }

  // RuleEngine 공격 시 훅 호출
  const ruleRes = invokeRuleEngineHook("onAttack", card, battle, "ally");
  if (ruleRes) {
    const applied = applyRuleEngineResult(ruleRes, battle, "ally", card.name);
    customBonus += applied.bonusDmg;
    applied.extraLog.forEach((line) => pushLog(battle, "rule", line));
  }

  applyDamageToEnemy(
    battle,
    basePower + customBonus,
    `카드 전술 공격 [${card.name}]${riverNote}`,
    true
  );

  // 적 반격
  executeEnemyCounterPhase(battle, 1.0);

  const endCheck = checkBattleEndCondition(battle);
  if (endCheck) {
    await finalizeCombat(endCheck);
  } else {
    advanceCombatRound(battle);
    renderTacticalScreen();
  }
}

/**
 * 명령 2: 전군 돌격 / 함포 사격 (높은 피해 + 반격 피해 증가)
 */
async function executeAllOutAttackCommand() {
  if (!activeBattle || activeBattle.finished) return;
  const battle = activeBattle;
  battle.ally.defending = false;

  const isNaval = battle.combatType === "naval";
  let power = computeAllyBaseAttackPower(battle) * 1.35;

  let penaltyNote = "";
  if (battle.combatType === "river") {
    power *= 1 - battle.modifiers.riverMeleePenalty;
    penaltyNote = " (도하 페널티 -15%)";
  }

  const cmdName = isNaval ? "함포 일제 사격" : `전군 돌격${penaltyNote}`;
  applyDamageToEnemy(battle, power, cmdName, false);

  // 돌격/일제사격 시 반격 피해 +20%
  executeEnemyCounterPhase(battle, 1.2);

  const endCheck = checkBattleEndCondition(battle);
  if (endCheck) {
    await finalizeCombat(endCheck);
  } else {
    advanceCombatRound(battle);
    renderTacticalScreen();
  }
}

/**
 * 명령 3: 방어 진형 (받는 피해 40% 감소 + 사기 회복 + 경미한 반격)
 */
async function executeDefendCommand() {
  if (!activeBattle || activeBattle.finished) return;
  const battle = activeBattle;
  battle.ally.defending = true;

  const prevMorale = battle.ally.morale;
  battle.ally.morale = clamp(battle.ally.morale + 12, 0, 100);
  const gained = battle.ally.morale - prevMorale;

  pushLog(
    battle,
    "ally",
    `[R${battle.round}] 방어 진형 전개! 이번 라운드 받는 피해 40% 감소, 사기 +${gained}`
  );

  // 수비 반격 화력 (약한 견제 사격)
  const lightCounter = computeAllyBaseAttackPower(battle) * 0.4;
  applyDamageToEnemy(battle, lightCounter, "방어 진형 견제 반격", false);

  executeEnemyCounterPhase(battle, 1.0);

  const endCheck = checkBattleEndCondition(battle);
  if (endCheck) {
    await finalizeCombat(endCheck);
  } else {
    advanceCombatRound(battle);
    renderTacticalScreen();
  }
}

/**
 * 명령 4: 전술 퇴각 (일부 손실 후 안전 종료)
 */
async function executeRetreatCommand() {
  if (!activeBattle || activeBattle.finished) return;
  const battle = activeBattle;

  const extraTroopLoss = battle.ally.manpower > 0 ? Math.max(1, Math.floor(battle.ally.manpower * 0.12)) : 0;
  const extraShipLoss =
    battle.combatType === "naval" && battle.ally.shipHp > 0
      ? Math.max(5, Math.floor(battle.ally.shipHp * 0.1))
      : 0;

  battle.ally.manpower = Math.max(0, battle.ally.manpower - extraTroopLoss);
  battle.ally.shipHp = Math.max(0, battle.ally.shipHp - extraShipLoss);

  pushLog(
    battle,
    "system",
    `[R${battle.round}] 전술 퇴각 감행! 철수 중 손실: 병력 -${extraTroopLoss}${extraShipLoss > 0 ? `, 선박 HP -${extraShipLoss}` : ""}`
  );

  await finalizeCombat({
    ended: true,
    victory: false,
    retreated: true,
    reason: "전술 퇴각"
  });
}

/* ============================================================================
 * 8. 전투 결과 정산, 승률 갱신, 전리품 & 이벤트 발행
 * ============================================================================ */
async function finalizeCombat({ victory, retreated, reason }) {
  const battle = activeBattle;
  if (!battle || battle.finished) return;

  battle.finished = true;

  const core = getCore();
  const player = core?.getPlayer?.();
  const navalAPI = getNavalAPI();

  const manpowerLost = Math.max(0, battle.ally.startManpower - battle.ally.manpower);
  const shipHpLost = Math.max(0, battle.ally.startShipHp - battle.ally.shipHp);
  const destroyed =
    battle.combatType === "naval"
      ? battle.ally.shipHp <= 0
      : battle.ally.manpower <= 0;
  const enemyDefeated = Boolean(victory && !retreated);

  // 전리품 계산 (승리 시)
  const lootGold = enemyDefeated ? Math.round(60 + battle.enemy.startManpower * 2.5) : 0;
  const lootFood = enemyDefeated ? Math.round(40 + battle.enemy.startManpower * 1.8) : 0;

  // 1) 실제 병력/선박 손실 반영 (실전 또는 실전 반영 토글 ON 모의전)
  if (battle.applyRealOutcome && navalAPI && typeof navalAPI.applyCombatOutcome === "function") {
    try {
      await navalAPI.applyCombatOutcome({
        armyId: battle.ally.armyId,
        shipId: battle.ally.shipId,
        manpowerLost,
        shipHpLost,
        destroyed,
        victory: enemyDefeated
      });
    } catch (err) {
      console.error("[Combat] NavalArmyAPI.applyCombatOutcome 오류:", err);
    }
  }

  // 2) 승률(winCount / lossCount) 갱신 및 전리품 지급
  let updatedWinRatePct = Math.round((core?.getWinRate?.() || 0) * 100);
  if (core && player) {
    const patch = {};

    if (battle.applyRealOutcome && !retreated) {
      const nextProfile = deepClone(player.profile || {});
      if (enemyDefeated) {
        nextProfile.winCount = (Number(nextProfile.winCount) || 0) + 1;
        nextProfile.exp = (Number(nextProfile.exp) || 0) + 25;
      } else {
        nextProfile.lossCount = (Number(nextProfile.lossCount) || 0) + 1;
      }
      patch.profile = nextProfile;

      const totalGames = (nextProfile.winCount || 0) + (nextProfile.lossCount || 0);
      updatedWinRatePct = totalGames > 0 ? Math.round((nextProfile.winCount / totalGames) * 100) : 0;
    }

    if (battle.applyRealOutcome && enemyDefeated && (lootGold > 0 || lootFood > 0)) {
      const nextResources = deepClone(player.resources || { gold: 0, food_t1: 0 });
      nextResources.gold = Math.max(0, (Number(nextResources.gold) || 0) + lootGold);
      nextResources.food_t1 = Math.max(0, (Number(nextResources.food_t1) || 0) + lootFood);
      patch.resources = nextResources;
    }

    const resultRecord = {
      roomId: battle.roomId,
      tileKey: battle.tileKey,
      combatType: battle.combatType,
      terrain: battle.terrain,
      victory: enemyDefeated,
      retreated: Boolean(retreated),
      manpowerLost,
      shipHpLost,
      enemyDefeated,
      lootGold: battle.applyRealOutcome ? lootGold : 0,
      lootFood: battle.applyRealOutcome ? lootFood : 0,
      reason,
      isMock: battle.isMock,
      applyRealOutcome: battle.applyRealOutcome,
      winRatePct: updatedWinRatePct,
      finishedAt: Date.now()
    };

    patch.combat = {
      activeRoomId: null,
      inCombat: false,
      lastResult: resultRecord
    };

    try {
      await core.savePlayerPatch(patch);
    } catch (err) {
      console.error("[Combat] 전투 정산 저장 오류:", err);
    }

    // 3) 공유 DB rooms/{roomId}에 결과 기록
    try {
      if (core.updateNode) {
        await core.updateNode(`rooms/${battle.roomId}`, {
          status: "finished",
          result: resultRecord,
          finishedAt: Date.now()
        });
      }
    } catch (err) {
      console.warn("[Combat] rooms 결과 기록 경고:", err);
    }

    lastSummaryResult = resultRecord;

    // 4) combat:finished 이벤트 발행
    core.emit("combat:finished", {
      roomId: battle.roomId,
      tileKey: battle.tileKey,
      combatType: battle.combatType,
      victory: enemyDefeated,
      retreated: Boolean(retreated),
      manpowerLost,
      shipHpLost,
      enemyDefeated
    });
  }

  battle.outcome = lastSummaryResult;
  activeBattle = null;

  if (enemyDefeated) {
    notify(`전투 승리! (${reason})`, "success");
  } else if (retreated) {
    notify("전술 퇴각을 완료했습니다.", "info");
  } else {
    notify(`전투 패배... (${reason})`, "error");
  }

  getWorldAPI()?.refresh?.();
  renderTacticalScreen();
}

/* ============================================================================
 * 9. 전술전투 화면 렌더링 (#module-tactical)
 * ============================================================================ */
function renderCardArtHtml(card) {
  if (card.imageUrl) {
    const pixelCls = card.isPixelArt ? "pixel-art" : "";
    return `
      <div class="unit-card-art ratio-4x3">
        <img src="${escapeHtml(card.imageUrl)}" class="${pixelCls}" alt="${escapeHtml(card.name)}"
             onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';" />
        <div class="unit-card-fallback" style="display:none;">[${escapeHtml(card.grade)}] ${escapeHtml(card.name)}</div>
      </div>
    `;
  }
  return `
    <div class="unit-card-art ratio-4x3">
      <div class="unit-card-fallback">[${escapeHtml(card.grade)}] ${escapeHtml(card.name)}</div>
    </div>
  `;
}

function renderActiveBattleHtml(battle) {
  const meta = TERRAIN_META[battle.combatType] || TERRAIN_META.land;
  const terrainName = TERRAIN_NAMES[battle.terrain] || battle.terrain;
  const { ally, enemy, modifiers } = battle;

  const allyTroopPct = ally.maxManpower > 0 ? clamp(Math.round((ally.manpower / ally.maxManpower) * 100), 0, 100) : 0;
  const allyShipPct = ally.shipMaxHp > 0 ? clamp(Math.round((ally.shipHp / ally.shipMaxHp) * 100), 0, 100) : 0;
  const enemyTroopPct = enemy.maxManpower > 0 ? clamp(Math.round((enemy.manpower / enemy.maxManpower) * 100), 0, 100) : 0;
  const enemyShipPct = enemy.shipMaxHp > 0 ? clamp(Math.round((enemy.shipHp / enemy.shipMaxHp) * 100), 0, 100) : 0;

  const selectedCard = ally.cards.find((c) => c.uid === battle.selectedCardUid);
  const canUseSelectedCard = Boolean(
    selectedCard && selectedCard.curHp > 0 && !selectedCard.usedThisRound && selectedCard.cooldown === 0
  );

  const ruleChipsHtml = modifiers.ruleChips
    .map((chip) => {
      const cls = chip.kind === "buff" ? "is-buff" : chip.kind === "penalty" ? "is-penalty" : "";
      return `<span class="combat-rule-chip ${cls}">${escapeHtml(chip.text)}</span>`;
    })
    .join("");

  const enemyCardsHtml =
    enemy.cards.length > 0
      ? enemy.cards
          .map(
            (c) => `
          <div class="combat-enemy-card-row ${c.curHp <= 0 ? "is-ko" : ""}">
            <span><strong>[${escapeHtml(c.grade)}]</strong> ${escapeHtml(c.name)}</span>
            <span>HP ${c.curHp}/${c.maxHp} · ATK ${c.stats.atk} · SPD ${c.stats.speed}</span>
          </div>
        `
          )
          .join("")
      : `<div class="world-combat-slot-desc">적 출전 카드 없음 (기본 병력 교전)</div>`;

  const allyTrayHtml =
    ally.cards.length > 0
      ? ally.cards
          .map((c) => {
            const isSel = c.uid === battle.selectedCardUid;
            const isKo = c.curHp <= 0;
            const isUsed = c.usedThisRound || c.cooldown > 0;
            const statusText = isKo
              ? "전투 불능"
              : isUsed
              ? "이번 라운드 완료"
              : "행동 가능";
            return `
              <div class="unit-card is-assigned ${isSel ? "is-selected" : ""} ${isUsed ? "is-used" : ""} ${isKo ? "is-ko" : ""}"
                   data-card-uid="${escapeHtml(c.uid)}">
                ${renderCardArtHtml(c)}
                <div class="combat-card-meta">
                  <div class="combat-card-title">
                    <span>${escapeHtml(c.name)}</span>
                    <span>${escapeHtml(c.grade)}</span>
                  </div>
                  <div class="combat-card-stats">HP ${c.curHp}/${c.maxHp}</div>
                  <div class="combat-card-stats">ATK ${c.stats.atk} · DEF ${c.stats.def} · SPD ${c.stats.speed}</div>
                  <div class="combat-card-stats">${statusText}</div>
                </div>
              </div>
            `;
          })
          .join("")
      : `<div class="combat-empty-cards">이 군대에 귀속된 카드 없음 (기본 병력 교전만 가능)</div>`;

  const logsHtml = battle.logs
    .slice()
    .reverse()
    .map((entry) => `<div class="combat-log-entry ${entry.kind}">${escapeHtml(entry.text)}</div>`)
    .join("");

  const modeBadge = battle.isMock
    ? battle.applyRealOutcome
      ? "AI 모의전 (실전 반영)"
      : "AI 모의전 (연습)"
    : "실전 교전";

  return `
    <div class="combat-arena">
      <div class="combat-terrain-banner ${meta.cssClass}">
        <div class="combat-banner-top">
          <div class="combat-banner-title">${escapeHtml(meta.label)} — ${escapeHtml(terrainName)} (${escapeHtml(battle.tileKey)})</div>
          <div class="combat-banner-meta">
            <span class="badge badge-gold">라운드 ${battle.round}</span>
            <span class="badge badge-neutral">${escapeHtml(modeBadge)}</span>
          </div>
        </div>
        <div class="world-combat-slot-desc">${escapeHtml(meta.shortDesc)}</div>
        <div class="combat-rule-list">${ruleChipsHtml}</div>
      </div>

      <div class="combat-sides">
        <div class="combat-side-card">
          <div class="combat-side-head">
            <div class="combat-side-name">${escapeHtml(battle.combatType === "naval" ? `${ally.shipName || "아군 선박"} / ${ally.armyName}` : ally.armyName)}</div>
            <span class="combat-side-tag ally">아군${ally.defending ? " · 방어 중" : ""}</span>
          </div>

          ${
            battle.combatType === "naval"
              ? `
            <div class="combat-stat-row">
              <div class="combat-stat-label"><span>선박 내구도 (HP)</span><strong>${ally.shipHp} / ${ally.shipMaxHp}</strong></div>
              <div class="combat-bar-track"><div class="combat-bar-fill ship" style="width:${allyShipPct}%"></div></div>
            </div>
          `
              : ""
          }

          <div class="combat-stat-row">
            <div class="combat-stat-label"><span>병력 (Manpower)</span><strong>${ally.manpower} / ${ally.startManpower}</strong></div>
            <div class="combat-bar-track"><div class="combat-bar-fill hp" style="width:${allyTroopPct}%"></div></div>
          </div>

          <div class="combat-stat-row">
            <div class="combat-stat-label"><span>사기 (Morale)</span><strong>${ally.morale} / 100</strong></div>
            <div class="combat-bar-track"><div class="combat-bar-fill morale" style="width:${ally.morale}%"></div></div>
          </div>
        </div>

        <div class="combat-side-card">
          <div class="combat-side-head">
            <div class="combat-side-name">${escapeHtml(battle.combatType === "naval" ? `${enemy.shipName || "적 함선"} / ${enemy.name}` : enemy.name)}</div>
            <span class="combat-side-tag enemy">적군</span>
          </div>

          ${
            battle.combatType === "naval"
              ? `
            <div class="combat-stat-row">
              <div class="combat-stat-label"><span>적 선박 내구도 (HP)</span><strong>${enemy.shipHp} / ${enemy.shipMaxHp}</strong></div>
              <div class="combat-bar-track"><div class="combat-bar-fill enemy" style="width:${enemyShipPct}%"></div></div>
            </div>
          `
              : ""
          }

          <div class="combat-stat-row">
            <div class="combat-stat-label"><span>적 병력</span><strong>${enemy.manpower} / ${enemy.maxManpower}</strong></div>
            <div class="combat-bar-track"><div class="combat-bar-fill enemy" style="width:${enemyTroopPct}%"></div></div>
          </div>

          <div class="combat-enemy-cards">
            <div class="combat-stat-label"><span>적 출전 카드 (${enemy.cards.length}장)</span></div>
            ${enemyCardsHtml}
          </div>
        </div>
      </div>

      <div class="combat-commands-box">
        <div class="combat-section-head">
          <span>라운드 ${battle.round} 전술 명령</span>
          <span style="font-size:12px; color:var(--text-secondary);">
            ${selectedCard ? `선택 카드: ${escapeHtml(selectedCard.name)}` : "선택된 카드 없음"}
          </span>
        </div>
        <div class="combat-commands-grid">
          <button type="button" id="btn-combat-card-atk" class="btn btn-gold btn-sm" ${canUseSelectedCard ? "" : "disabled"}>
            선택 카드 전술 공격
          </button>
          <button type="button" id="btn-combat-allout" class="btn btn-primary btn-sm">
            ${battle.combatType === "naval" ? "함포 사격" : "전군 돌격"}
          </button>
          <button type="button" id="btn-combat-defend" class="btn btn-outline btn-sm">
            방어 진형 (-40%)
          </button>
          <button type="button" id="btn-combat-retreat" class="btn btn-danger btn-sm">
            전술 퇴각
          </button>
        </div>
      </div>

      <div class="combat-card-section">
        <div class="combat-section-head">
          <span>이 군대에 귀속된 출전 카드 (${ally.cards.length}장)</span>
          <span style="font-size:11px; color:var(--text-secondary);">클릭하여 전술 공격 카드 선택</span>
        </div>
        <div class="combat-card-tray" id="combat-card-tray">
          ${allyTrayHtml}
        </div>
      </div>

      <div class="combat-log-box">
        <div class="combat-section-head">
          <span>실시간 전투 기록 로그</span>
          <span style="font-size:11px; color:var(--text-secondary);">최신순</span>
        </div>
        <div class="combat-log-list">${logsHtml}</div>
      </div>
    </div>
  `;
}

function renderSummaryCardHtml(summary) {
  const verdictText = summary.victory
    ? "전투 승리"
    : summary.retreated
    ? "전술 퇴각"
    : "전투 패배";
  const badgeCls = summary.victory
    ? "badge-ok"
    : summary.retreated
    ? "badge-neutral"
    : "badge-danger";
  const modeNote =
    summary.isMock && !summary.applyRealOutcome
      ? "순수 모의전(연습)이므로 실제 병력·승률에는 반영되지 않았습니다."
      : "실제 군대 병력, 인구 및 국가 승률에 정산이 완료되었습니다.";

  return `
    <div class="combat-summary-card">
      <div class="combat-banner-top">
        <div class="combat-banner-title">전투 결과 요약 — ${escapeHtml(verdictText)}</div>
        <span class="badge ${badgeCls}">${escapeHtml(summary.reason || verdictText)}</span>
      </div>
      <div class="world-combat-slot-desc">${escapeHtml(modeNote)}</div>
      <div class="combat-summary-grid">
        <div class="combat-summary-item">
          <span>손실 병력</span>
          <strong>-${summary.manpowerLost}명</strong>
        </div>
        <div class="combat-summary-item">
          <span>선박 피해 (HP)</span>
          <strong>-${summary.shipHpLost}</strong>
        </div>
        <div class="combat-summary-item">
          <span>현재 국가 승률</span>
          <strong>${summary.winRatePct}%</strong>
        </div>
        <div class="combat-summary-item">
          <span>획득 전리품</span>
          <strong>황금 +${summary.lootGold} · 식량 +${summary.lootFood}</strong>
        </div>
      </div>
      <div>
        <button type="button" id="btn-combat-return-world" class="btn btn-primary btn-sm">
          월드맵으로 복귀
        </button>
      </div>
    </div>
  `;
}

function renderMockLauncherHtml(player) {
  const armies = Array.isArray(player?.armies) ? player.armies : [];
  const ships = Array.isArray(player?.ships) ? player.ships : [];

  if (!uiMockArmyId && armies.length > 0) {
    uiMockArmyId = armies[0].id;
  }
  if (!uiMockShipId && ships.length > 0) {
    uiMockShipId = ships[0].id;
  }

  const armyOptions =
    armies.length > 0
      ? armies
          .map((a) => {
            const cardCnt = fetchAssignedCardsStrictly(a.id).length;
            return `<option value="${escapeHtml(a.id)}" ${a.id === uiMockArmyId ? "selected" : ""}>${escapeHtml(a.name)} (병력 ${a.manpower} / 귀속카드 ${cardCnt}장)</option>`;
          })
          .join("")
      : `<option value="">보유 군대 없음 (가상 테스트 부대 사용)</option>`;

  const shipOptions =
    ships.length > 0
      ? ships
          .map(
            (s) =>
              `<option value="${escapeHtml(s.id)}" ${s.id === uiMockShipId ? "selected" : ""}>${escapeHtml(s.name)} (HP ${s.hp}/${s.maxHp})</option>`
          )
          .join("")
      : `<option value="">보유 선박 없음 (가상 테스트 전투함 사용)</option>`;

  return `
    <div class="combat-standby-card">
      <div class="combat-banner-top">
        <div class="combat-banner-title">전술 전투 대기실</div>
        <span class="badge badge-neutral">현재 교전 없음</span>
      </div>
      <div class="world-combat-slot-desc">
        월드맵에서 훈련된 아군 군대 또는 선박이 적과 조우하면 자동으로 전술전투 화면으로 전환됩니다.<br />
        아래 AI 가상 적군 모의전으로 육지전·강변전·해상전 및 군대 귀속 카드 출전을 즉시 테스트할 수 있습니다.
      </div>

      <div class="combat-mock-controls">
        <div class="combat-section-head"><span>AI 가상 적군 모의전 (1인 테스트)</span></div>
        <div class="combat-mock-row">
          <select id="combat-mock-army-select" class="combat-select">${armyOptions}</select>
          <select id="combat-mock-ship-select" class="combat-select">${shipOptions}</select>
        </div>
        <label class="combat-checkbox-label">
          <input type="checkbox" id="combat-mock-apply-real" ${uiMockApplyReal ? "checked" : ""} />
          실제 병력 손실·승률 반영 (체크 해제 시 순수 연습 모의전)
        </label>
        <div class="combat-mock-row">
          <button type="button" class="btn btn-primary btn-sm" data-mock-type="land">모의전: 육지전</button>
          <button type="button" class="btn btn-primary btn-sm" data-mock-type="river">모의전: 강변전</button>
          <button type="button" class="btn btn-primary btn-sm" data-mock-type="naval">모의전: 해상전</button>
        </div>
      </div>
    </div>
  `;
}

function renderTacticalScreen() {
  if (!tacticalContainer) return;
  const core = getCore();
  const player = core?.getPlayer?.();

  if (activeBattle && !activeBattle.finished) {
    tacticalContainer.innerHTML = renderActiveBattleHtml(activeBattle);
    bindActiveBattleEvents();
    return;
  }

  let html = `<div class="combat-arena">`;
  if (lastSummaryResult) {
    html += renderSummaryCardHtml(lastSummaryResult);
  }
  html += renderMockLauncherHtml(player);
  html += `</div>`;

  tacticalContainer.innerHTML = html;
  bindStandbyEvents();
}

function bindActiveBattleEvents() {
  if (!tacticalContainer || !activeBattle) return;

  tacticalContainer.querySelectorAll("#combat-card-tray .unit-card").forEach((cardEl) => {
    cardEl.addEventListener("click", () => {
      const uid = cardEl.dataset.cardUid;
      const card = activeBattle.ally.cards.find((c) => c.uid === uid);
      if (!card || card.curHp <= 0) return;
      activeBattle.selectedCardUid = uid;
      renderTacticalScreen();
    });
  });

  tacticalContainer
    .querySelector("#btn-combat-card-atk")
    ?.addEventListener("click", executeCardAttackCommand);
  tacticalContainer
    .querySelector("#btn-combat-allout")
    ?.addEventListener("click", executeAllOutAttackCommand);
  tacticalContainer
    .querySelector("#btn-combat-defend")
    ?.addEventListener("click", executeDefendCommand);
  tacticalContainer
    .querySelector("#btn-combat-retreat")
    ?.addEventListener("click", executeRetreatCommand);
}

function bindStandbyEvents() {
  if (!tacticalContainer) return;

  tacticalContainer
    .querySelector("#btn-combat-return-world")
    ?.addEventListener("click", () => {
      getCore()?.switchTab("world");
    });

  const armySel = tacticalContainer.querySelector("#combat-mock-army-select");
  const shipSel = tacticalContainer.querySelector("#combat-mock-ship-select");
  const realChk = tacticalContainer.querySelector("#combat-mock-apply-real");

  armySel?.addEventListener("change", () => {
    uiMockArmyId = armySel.value;
  });
  shipSel?.addEventListener("change", () => {
    uiMockShipId = shipSel.value;
  });
  realChk?.addEventListener("change", () => {
    uiMockApplyReal = realChk.checked;
  });

  tacticalContainer.querySelectorAll("[data-mock-type]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mockType = btn.dataset.mockType;
      launchMockBattle(mockType, uiMockArmyId, uiMockShipId, uiMockApplyReal);
    });
  });
}

function launchMockBattle(combatType, armyId, shipId, applyRealOutcome) {
  const player = getCore()?.getPlayer?.();
  const preset = deepClone(MOCK_ENEMY_PRESETS[combatType] || MOCK_ENEMY_PRESETS.land);
  const selectedArmy = resolveArmyById(armyId);
  const tileKey =
    selectedArmy && selectedArmy.x !== undefined
      ? `${selectedArmy.x},${selectedArmy.y}`
      : player?.world?.homeTile || "4,4";

  startCombat({
    tileKey,
    terrain: preset.terrain,
    combatType,
    attackerArmyId: armyId || null,
    attackerShipId: combatType === "naval" ? shipId || null : null,
    attackerCards: armyId ? fetchAssignedCardsStrictly(armyId) : [],
    defender: preset,
    isMock: true,
    applyRealOutcome: Boolean(applyRealOutcome)
  });
}

/* ============================================================================
 * 10. 월드맵 #world-slot-combat 패널 렌더러 연동
 * ============================================================================ */
function findReadyForceNearTile(player, tile, combatType) {
  const tx = Number(tile?.x);
  const ty = Number(tile?.y);
  const isNear = (x, y) => Math.abs(Number(x) - tx) + Math.abs(Number(y) - ty) <= 1;

  if (combatType === "naval") {
    const ship = (player?.ships || []).find((s) => Number(s.hp) > 0 && isNear(s.x, s.y));
    return { ship: ship || null, army: ship?.cargoArmyId ? resolveArmyById(ship.cargoArmyId) : null };
  }

  const army = (player?.armies || []).find(
    (a) =>
      !a.isEmbarked &&
      a.isTrained === true &&
      Number(a.manpower) >= (Number(a.minWarManpower) || 20) &&
      isNear(a.x, a.y)
  );
  return { army: army || null, ship: null };
}

function renderWorldCombatSlot({ tile, tileKey, isVisible, player, slots }) {
  const slotEl = slots?.combat || document.getElementById("world-slot-combat");
  if (!slotEl) return;

  const core = getCore();
  const worldAPI = getWorldAPI();

  // 1) 현재 전투 진행 중이면 즉시 복귀 버튼 표시
  if (activeBattle && !activeBattle.finished) {
    slotEl.innerHTML = `
      <div class="world-combat-slot-box">
        <div class="world-combat-slot-title">
          <span>전술 전투 진행 중</span>
          <span class="badge badge-gold">R${activeBattle.round}</span>
        </div>
        <div class="world-combat-slot-desc">
          ${escapeHtml(TERRAIN_META[activeBattle.combatType].label)} (${escapeHtml(activeBattle.tileKey)}) 교전이 진행 중입니다.
        </div>
        <button type="button" id="btn-slot-goto-combat" class="btn btn-gold btn-sm">
          진행 중인 전투로 이동
        </button>
      </div>
    `;
    slotEl.querySelector("#btn-slot-goto-combat")?.addEventListener("click", () => {
      core?.switchTab("tactical");
    });
    return;
  }

  // 2) 선택 타일에 시야 내 적군 확인
  const enemy =
    isVisible && tile && worldAPI?.getEnemyAt
      ? worldAPI.getEnemyAt(tile.x, tile.y)
      : null;

  const terrain = tile?.terrain || "plain";
  const combatType = inferCombatType(null, terrain);

  let enemySectionHtml = "";
  if (enemy) {
    const ready = findReadyForceNearTile(player, tile, combatType);
    const canEngage = combatType === "naval" ? Boolean(ready.ship) : Boolean(ready.army);
    enemySectionHtml = `
      <div class="world-combat-slot-desc">
        <strong>시야 내 적 포착:</strong> ${escapeHtml(enemy.name || "적 부대")} (병력 ${Number(enemy.manpower) || "?"})
      </div>
      <button type="button" id="btn-slot-engage-now" class="btn btn-primary btn-sm" ${canEngage ? "" : "disabled"}>
        ${canEngage ? "즉시 교전 개시" : combatType === "naval" ? "인접 아군 선박 필요" : "인접 훈련 군대(최소병력 충족) 필요"}
      </button>
    `;
  } else {
    enemySectionHtml = `<div class="world-combat-slot-desc">선택 타일(${escapeHtml(tileKey || "-")})에 교전 가능한 시야 내 적이 없습니다.</div>`;
  }

  // 3) 1인 테스트용 빠른 모의전 버튼 함께 제공
  const firstArmy = (player?.armies || [])[0];
  const firstShip = (player?.ships || [])[0];

  slotEl.innerHTML = `
    <div class="world-combat-slot-box">
      <div class="world-combat-slot-title">
        <span>전술 전투 연동</span>
        <span class="badge badge-neutral">${escapeHtml(TERRAIN_META[combatType].label)}</span>
      </div>
      ${enemySectionHtml}
      <div class="combat-mock-row" style="margin-top:4px;">
        <button type="button" class="btn btn-outline btn-sm" data-slot-mock="land">모의: 육지</button>
        <button type="button" class="btn btn-outline btn-sm" data-slot-mock="river">모의: 강변</button>
        <button type="button" class="btn btn-outline btn-sm" data-slot-mock="naval">모의: 해상</button>
      </div>
    </div>
  `;

  if (enemy) {
    slotEl.querySelector("#btn-slot-engage-now")?.addEventListener("click", () => {
      const ready = findReadyForceNearTile(player, tile, combatType);
      const payload = {
        tileKey,
        terrain,
        combatType,
        attackerArmyId: ready.army?.id || null,
        attackerShipId: ready.ship?.id || null,
        attackerCards: ready.army?.id ? fetchAssignedCardsStrictly(ready.army.id) : [],
        defender: enemy
      };
      core?.emit("combat:request", payload);
    });
  }

  slotEl.querySelectorAll("[data-slot-mock]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mType = btn.dataset.slotMock;
      launchMockBattle(mType, firstArmy?.id || "", firstShip?.id || "", false);
    });
  });
}

/* ============================================================================
 * 11. 공용 API (window.CombatSystemAPI & export { CombatSystemAPI })
 * ============================================================================ */
export const CombatSystemAPI = {
  startCombat(payload) {
    return startCombat(payload);
  },

  isInCombat() {
    return Boolean(activeBattle && !activeBattle.finished);
  },

  getActiveBattle() {
    return activeBattle ? deepClone(activeBattle) : null;
  },

  registerCardSkillHandler(skillId, fn) {
    if (typeof skillId !== "string" || !skillId.trim() || typeof fn !== "function") {
      console.warn("[CombatSystemAPI] registerCardSkillHandler(skillId, fn) 인자가 올바르지 않습니다.");
      return () => {};
    }
    cardSkillHandlers.set(skillId.trim(), fn);
    return () => cardSkillHandlers.delete(skillId.trim());
  }
};

window.CombatSystemAPI = CombatSystemAPI;

/* ============================================================================
 * 12. 모듈 등록 및 로딩 순서 방어 부트스트랩
 * ============================================================================ */
function tryRegisterCoreAndEvents() {
  const core = getCore();
  if (!core) return false;

  if (!combatRequestBound) {
    combatRequestBound = true;

    // 전술전투 탭("tactical") 마운트 등록
    core.registerModule("tactical", {
      mount(container) {
        tacticalContainer = container;
        injectCleanCombatStyles();
        renderTacticalScreen();
      },
      onEnter() {
        renderTacticalScreen();
      }
    });

    // 월드맵/함대 모듈의 전투 요청 이벤트 수신
    core.on("combat:request", (payload) => {
      startCombat(payload);
    });

    // 플레이어 갱신 시 대기 화면 드롭다운 등 최신화
    core.on("player:updated", () => {
      if (!activeBattle && tacticalContainer) {
        renderTacticalScreen();
      }
    });
  }

  return true;
}

function tryRegisterWorldPanel() {
  if (worldPanelRegistered) return true;
  const worldAPI = getWorldAPI();
  if (worldAPI && typeof worldAPI.registerPanelRenderer === "function") {
    worldAPI.registerPanelRenderer("combat", renderWorldCombatSlot);
    worldPanelRegistered = true;
    return true;
  }
  return false;
}

function bootstrapCombatSystem() {
  injectCleanCombatStyles();
  const coreReady = tryRegisterCoreAndEvents();
  const worldReady = tryRegisterWorldPanel();

  if (coreReady && worldReady) return;

  let attempts = 0;
  const timer = setInterval(() => {
    attempts += 1;
    const cOk = tryRegisterCoreAndEvents();
    const wOk = tryRegisterWorldPanel();
    if ((cOk && wOk) || attempts >= 50) {
      clearInterval(timer);
    }
  }, 200);
}

bootstrapCombatSystem();