/**
 * ============================================================================
 * [7단계 경제·거래·고용·경매 모듈] economy_market.js
 * - 30종 티어 자원 카탈로그 (6계열 × T1~T5) 및 상·하위 호환 가공/분해
 * - 전쟁 승률(GameCore.getWinRate) + 턴(world.turn) 연동 동적 시세 & NPC 상점
 * - 유닛 카드 고용소 (기본 8종 + catalog/cards 실시간 구독, PNG/도트 스킨, 군대 귀속)
 * - 유저 간 실시간 경매장 & 카드 거래 (market/listings, market/inbox/{nickname})
 * - 외부 연동 API: window.EconomyMarketAPI / export { EconomyMarketAPI }
 * ============================================================================
 */

/* ============================================================================
 * 1. 30종 티어 자원 카탈로그 (6계열 × T1~T5)
 *    - 기존 materials 기본 키(wood, stone, iron, tactical_crystal, rad_core, ancient_relic) 완전 포함
 * ============================================================================ */
const CATEGORY_META = Object.freeze({
  food: { id: "food", name: "식량·보급", warSensitive: false },
  wood: { id: "wood", name: "목재·선박", warSensitive: false },
  stone: { id: "stone", name: "석재·축성", warSensitive: false },
  metal: { id: "metal", name: "금속·무기", warSensitive: true },
  crystal: { id: "crystal", name: "전술·결정", warSensitive: true },
  energy: { id: "energy", name: "에너지·유물", warSensitive: true }
});

const DEFAULT_RESOURCE_CATALOG = [
  // 1. 식량·보급 계열 (T1~T5)
  { id: "food_grain", name: "곡물 가공품", category: "food", tier: 1, basePrice: 12, craftGold: 0, desc: "기초 군량용 정제 곡물" },
  { id: "food_ration", name: "전투식량", category: "food", tier: 2, basePrice: 38, craftGold: 10, desc: "장기 행군용 보존 전투식량" },
  { id: "food_elite", name: "정예군량", category: "food", tier: 3, basePrice: 118, craftGold: 30, desc: "정예 부대 사기 유지용 고급 군량" },
  { id: "food_royal", name: "황실보급", category: "food", tier: 4, basePrice: 360, craftGold: 85, desc: "황실 직속 군단 전용 보급품" },
  { id: "food_strategic", name: "전략비축식량", category: "food", tier: 5, basePrice: 1120, craftGold: 220, desc: "전쟁 장기화 대비 최상위 비축식량" },

  // 2. 목재·선박 계열 (T1~T5)
  { id: "wood", name: "원목", category: "wood", tier: 1, basePrice: 14, craftGold: 0, desc: "건축 및 조선의 기본 목재" },
  { id: "wood_lumber", name: "가공목재", category: "wood", tier: 2, basePrice: 44, craftGold: 12, desc: "건조 및 제재를 마친 표준 목재" },
  { id: "wood_hull", name: "강화선재", category: "wood", tier: 3, basePrice: 136, craftGold: 35, desc: "수송선과 전투함 선체용 강화 목재" },
  { id: "wood_ironclad", name: "철갑목재", category: "wood", tier: 4, basePrice: 420, craftGold: 95, desc: "금속 보강 처리된 고내구 선박재" },
  { id: "wood_oceanic", name: "대양함선재", category: "wood", tier: 5, basePrice: 1300, craftGold: 260, desc: "원양 주력함 건조용 최상급 선재" },

  // 3. 석재·축성 계열 (T1~T5)
  { id: "stone", name: "석재", category: "stone", tier: 1, basePrice: 16, craftGold: 0, desc: "기초 토목 및 성벽용 석재" },
  { id: "stone_granite", name: "화강석", category: "stone", tier: 2, basePrice: 50, craftGold: 14, desc: "내구성이 뛰어난 정밀 가공 화강석" },
  { id: "stone_fortress", name: "요새석재", category: "stone", tier: 3, basePrice: 155, craftGold: 40, desc: "포격 방호용 요새 축성 석재" },
  { id: "stone_concrete", name: "강철콘크리트", category: "stone", tier: 4, basePrice: 480, craftGold: 110, desc: "근대 요새화용 복합 방호 자재" },
  { id: "stone_bastion", name: "난공불락성벽재", category: "stone", tier: 5, basePrice: 1480, craftGold: 290, desc: "제국 수도 방어용 최상위 축성재" },

  // 4. 금속·무기 계열 (T1~T5)
  { id: "iron", name: "철광석", category: "metal", tier: 1, basePrice: 20, craftGold: 0, desc: "무기와 장갑의 기초 철광석" },
  { id: "metal_steel", name: "강철", category: "metal", tier: 2, basePrice: 64, craftGold: 18, desc: "제련을 마친 표준 군용 강철" },
  { id: "metal_alloy", name: "합금강", category: "metal", tier: 3, basePrice: 198, craftGold: 50, desc: "경량·고강도 전술 합금강" },
  { id: "metal_precision", name: "정밀무장강", category: "metal", tier: 4, basePrice: 610, craftGold: 135, desc: "포신·중장갑용 정밀 제련 강재" },
  { id: "metal_imperial", name: "제국전술합금", category: "metal", tier: 5, basePrice: 1880, craftGold: 360, desc: "최정예 병기용 제국 특수 합금" },

  // 5. 전술·결정 계열 (T1~T5)
  { id: "tactical_crystal", name: "전술 결정", category: "crystal", tier: 1, basePrice: 55, craftGold: 0, desc: "특수 전술 및 지휘 증폭용 원석" },
  { id: "crystal_refined", name: "정제 결정", category: "crystal", tier: 2, basePrice: 172, craftGold: 45, desc: "불순물을 제거한 고순도 결정" },
  { id: "crystal_resonance", name: "공명 코어", category: "crystal", tier: 3, basePrice: 530, craftGold: 120, desc: "부대 전술 신호를 동기화하는 코어" },
  { id: "crystal_amp", name: "전술 증폭기", category: "crystal", tier: 4, basePrice: 1620, craftGold: 320, desc: "고위 지휘관 카드용 전술 증폭 장치" },
  { id: "crystal_dimension", name: "차원 결정체", category: "crystal", tier: 5, basePrice: 4950, craftGold: 820, desc: "최상위 전술 병기용 차원 공명 결정" },

  // 6. 에너지·유물 계열 (T1~T5)
  { id: "rad_core", name: "방사능 코어", category: "energy", tier: 1, basePrice: 70, craftGold: 0, desc: "고출력 에너지원 (채집 시 피로 유발)" },
  { id: "energy_cell", name: "차폐 연료셀", category: "energy", tier: 2, basePrice: 220, craftGold: 55, desc: "안정화 차폐 처리를 마친 에너지 셀" },
  { id: "energy_reactor", name: "고밀도 반응로", category: "energy", tier: 3, basePrice: 680, craftGold: 150, desc: "대형 함선 및 특수 장비용 반응로" },
  { id: "ancient_relic", name: "고대유물 복원핵", category: "energy", tier: 4, basePrice: 2100, craftGold: 420, desc: "고대 유물에서 복원한 고출력 동력핵" },
  { id: "energy_primordial", name: "태고 동력원", category: "energy", tier: 5, basePrice: 6400, craftGold: 1100, desc: "제국 최강의 전략 병기를 구동하는 동력원" }
];

/* ============================================================================
 * 2. 기본 고용 가능 유닛 카드 템플릿 (8종, N / R / SR / SSR)
 * ============================================================================ */
const DEFAULT_CARD_TEMPLATES = [
  {
    templateId: "card_infantry_n",
    name: "제국 정규 보병",
    grade: "N",
    role: "보병",
    symbol: "보병",
    imageUrl: "",
    isPixelArt: false,
    stats: { atk: 18, def: 16, hp: 120, speed: 10 },
    cost: { gold: 120, materials: { iron: 4 } },
    desc: "균형 잡힌 공방 능력의 기본 전열 보병 카드.",
    ruleBlocks: []
  },
  {
    templateId: "card_spearman_n",
    name: "방진 장창병",
    grade: "N",
    role: "창병",
    symbol: "창병",
    imageUrl: "",
    isPixelArt: false,
    stats: { atk: 16, def: 22, hp: 135, speed: 9 },
    cost: { gold: 130, materials: { wood: 5, iron: 4 } },
    desc: "높은 방어력으로 적의 돌격을 저지하는 창병 카드.",
    ruleBlocks: []
  },
  {
    templateId: "card_archer_r",
    name: "장궁 사수대",
    grade: "R",
    role: "궁병",
    symbol: "궁병",
    imageUrl: "",
    isPixelArt: false,
    stats: { atk: 28, def: 12, hp: 105, speed: 14 },
    cost: { gold: 220, materials: { wood_lumber: 2, iron: 5 } },
    desc: "빠른 선제 사격으로 적 전열을 압박하는 원거리 카드.",
    ruleBlocks: []
  },
  {
    templateId: "card_cavalry_r",
    name: "철갑 기병대",
    grade: "R",
    role: "기병",
    symbol: "기병",
    imageUrl: "",
    isPixelArt: false,
    stats: { atk: 32, def: 18, hp: 150, speed: 18 },
    cost: { gold: 280, materials: { metal_steel: 2, food_ration: 2 } },
    desc: "높은 기동력과 돌파력을 갖춘 주력 기병 카드.",
    ruleBlocks: []
  },
  {
    templateId: "card_engineer_r",
    name: "야전 공병단",
    grade: "R",
    role: "공병",
    symbol: "공병",
    imageUrl: "",
    isPixelArt: false,
    stats: { atk: 20, def: 26, hp: 165, speed: 11 },
    cost: { gold: 250, materials: { stone_granite: 2, wood_lumber: 2 } },
    desc: "강변 및 요새 지형에서 끈질긴 생존력을 발휘하는 공병 카드.",
    ruleBlocks: []
  },
  {
    templateId: "card_artillery_sr",
    name: "제국 야전 포병",
    grade: "SR",
    role: "포병",
    symbol: "포병",
    imageUrl: "",
    isPixelArt: false,
    stats: { atk: 46, def: 16, hp: 140, speed: 8 },
    cost: { gold: 480, materials: { metal_alloy: 2, tactical_crystal: 2 } },
    desc: "강력한 화력으로 적 주력 부대를 타격하는 포병 카드.",
    ruleBlocks: []
  },
  {
    templateId: "card_naval_gunner_sr",
    name: "함상 포격수",
    grade: "SR",
    role: "해군",
    symbol: "함포",
    imageUrl: "",
    isPixelArt: false,
    stats: { atk: 42, def: 24, hp: 175, speed: 12 },
    cost: { gold: 520, materials: { wood_hull: 2, metal_steel: 3 } },
    desc: "해상전 및 상륙 작전에 특화된 정예 함상 포격 카드.",
    ruleBlocks: []
  },
  {
    templateId: "card_commander_ssr",
    name: "제국 전술 지휘관",
    grade: "SSR",
    role: "지휘관",
    symbol: "지휘",
    imageUrl: "",
    isPixelArt: false,
    stats: { atk: 54, def: 38, hp: 230, speed: 16 },
    cost: { gold: 980, materials: { crystal_refined: 2, metal_alloy: 2 } },
    desc: "전군을 통솔하는 최상위 지휘관 카드. 모든 스탯이 탁월합니다.",
    ruleBlocks: []
  }
];

/* ============================================================================
 * 3. 모듈 내부 상태
 * ============================================================================ */
const marketState = {
  core: null,
  container: null,
  mounted: false,
  activeSubTab: "craft", // "craft" | "trade" | "recruit" | "auction"
  craftFilter: "all", // "all" | "owned"
  craftCategory: "all",
  tradeCategory: "all",
  auctionType: "material", // "material" | "card"
  resources: DEFAULT_RESOURCE_CATALOG.map((r) => ({ ...r })),
  customCardTemplates: [],
  dbCardTemplates: [],
  listings: {},
  inbox: {},
  unsubs: []
};

/* ============================================================================
 * 4. 유틸리티 함수
 * ============================================================================ */
function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function fmtNum(n) {
  return Math.floor(Number(n) || 0).toLocaleString("ko-KR");
}

function getCore() {
  return marketState.core || window.GameCore || null;
}

function getPlayerSafe() {
  const core = getCore();
  return core?.getPlayer ? core.getPlayer() : null;
}

function getNickname() {
  const p = getPlayerSafe();
  return p?.profile?.nickname || getCore()?.state?.nickname || "";
}

function getMaterialCount(player, resId) {
  if (!player) return 0;
  return Math.max(0, Math.floor(Number(player.materials?.[resId]) || 0));
}

function getWinStats() {
  const core = getCore();
  const p = getPlayerSafe();
  const winCount = Math.max(0, Number(p?.profile?.winCount) || 0);
  const lossCount = Math.max(0, Number(p?.profile?.lossCount) || 0);
  const totalGames = winCount + lossCount;
  const winRate = core?.getWinRate ? Number(core.getWinRate()) || 0 : (totalGames > 0 ? winCount / totalGames : 0);
  return { winCount, lossCount, totalGames, winRate };
}

function getCurrentTurn() {
  const p = getPlayerSafe();
  return Math.max(1, Number(p?.world?.turn || p?.worldTurn || 1));
}

function getResourceById(resId) {
  return marketState.resources.find((r) => r.id === resId) || null;
}

function getResourceByCategoryTier(category, tier) {
  return marketState.resources.find((r) => r.category === category && r.tier === tier) || null;
}

function getAllCardTemplates() {
  const map = new Map();
  for (const tpl of DEFAULT_CARD_TEMPLATES) {
    map.set(tpl.templateId, deepClone(tpl));
  }
  for (const tpl of marketState.dbCardTemplates) {
    if (tpl && tpl.templateId) {
      map.set(tpl.templateId, deepClone(tpl));
    }
  }
  for (const tpl of marketState.customCardTemplates) {
    if (tpl && tpl.templateId) {
      map.set(tpl.templateId, deepClone(tpl));
    }
  }
  return Array.from(map.values());
}

/**
 * 승률 + 전적 + 턴 기반 동적 시세 계산
 * - 승률이 높을수록: 제국 신용도 상승으로 판매가 우대(최대 +25%)
 * - 승률이 낮거나 연패 시: 전시 수요 급등으로 무기/철/전술결정/에너지 시세 상승(.price-up), 기본 식량/목재 하락(.price-down)
 */
function calculateDynamicPrice(resourceId) {
  const res = getResourceById(resourceId);
  if (!res) return null;

  const { winRate, totalGames, lossCount, winCount } = getWinStats();
  const turn = getCurrentTurn();
  const catMeta = CATEGORY_META[res.category] || { warSensitive: false };

  // 턴별 완만한 시장 파동 (-6% ~ +6%)
  let hash = 0;
  for (let i = 0; i < res.id.length; i++) {
    hash = (hash * 31 + res.id.charCodeAt(i)) % 997;
  }
  const turnWave = Math.sin((turn + hash) * 0.47) * 0.06;

  // 전적 가중치 (전적이 쌓일수록 변동폭이 또렷해짐, 최소 0.35 ~ 최대 1.0)
  const expFactor = totalGames > 0 ? Math.min(1, 0.35 + totalGames * 0.12) : 0;

  let marketDeltaRate = turnWave;
  let sellBonusRate = 0;

  if (totalGames > 0) {
    if (winRate >= 0.5) {
      // 승률 50%~100% -> 판매가 우대 최대 +25%
      const prestige = ((winRate - 0.5) / 0.5) * 0.25 * expFactor;
      sellBonusRate = prestige;
      // 승세 시 기본 보급품 안정(-3%), 전략 자원 소폭 상승(+4%)
      marketDeltaRate += catMeta.warSensitive ? 0.04 * expFactor : -0.02 * expFactor;
    } else {
      // 승률 50% 미만 (열세/연패) -> 전시 수요 급등
      const deficit = ((0.5 - winRate) / 0.5) * expFactor;
      const lossStreakBoost = lossCount > winCount ? Math.min(0.08, (lossCount - winCount) * 0.02) : 0;
      if (catMeta.warSensitive) {
        marketDeltaRate += (0.18 * deficit) + lossStreakBoost;
      } else {
        marketDeltaRate -= 0.10 * deficit;
      }
    }
  }

  const buyPrice = Math.max(1, Math.round(res.basePrice * (1 + marketDeltaRate)));
  const baseSell = res.basePrice * (1 + marketDeltaRate) * 0.78;
  const sellPrice = Math.max(1, Math.round(baseSell * (1 + sellBonusRate)));
  const deltaPercent = Math.round(marketDeltaRate * 100);

  return {
    resourceId: res.id,
    basePrice: res.basePrice,
    buyPrice,
    sellPrice,
    deltaPercent,
    sellBonusPercent: Math.round(sellBonusRate * 100),
    trend: deltaPercent > 0 ? "up" : deltaPercent < 0 ? "down" : "flat"
  };
}

/**
 * 승률 연동 고용가 할인율 (최대 -15%)
 */
function getRecruitDiscountRate() {
  const { winRate, totalGames } = getWinStats();
  if (totalGames === 0 || winRate <= 0.5) return 0;
  const factor = Math.min(1, 0.4 + totalGames * 0.12);
  return Math.min(0.15, ((winRate - 0.5) / 0.5) * 0.15 * factor);
}

/**
 * 승률 연동 경매 수수료율 (기본 8%, 승률 높을수록 최대 3%까지 감면)
 */
function getAuctionFeeRate() {
  const { winRate, totalGames } = getWinStats();
  if (totalGames === 0) return 0.08;
  const reduction = Math.min(0.05, winRate * 0.05);
  return Number(Math.max(0.03, 0.08 - reduction).toFixed(3));
}

function generateUid(prefix = "id") {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

/* ============================================================================
 * 5. 클린 텍스트 테마 보조 스타일 주입 (네온/과한 그림자 없음)
 * ============================================================================ */
function injectScopedStyles() {
  if (document.getElementById("economy-market-styles")) return;
  const style = document.createElement("style");
  style.id = "economy-market-styles";
  style.textContent = `
    .em-wrap {
      display: flex;
      flex-direction: column;
      gap: 12px;
      color: var(--text-primary, #1f2937);
      font-size: 14px;
    }
    .em-summary-bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 10px 14px;
      border: 1px solid var(--border-color, #d1d5db);
      background: var(--surface-alt, #f8fafc);
      border-radius: 6px;
    }
    .em-summary-metrics {
      display: flex;
      flex-wrap: wrap;
      gap: 14px;
      font-size: 13px;
    }
    .em-summary-metrics strong {
      font-weight: 700;
    }
    .em-subtabs {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      border-bottom: 1px solid var(--border-color, #d1d5db);
      padding-bottom: 8px;
    }
    .em-subtab-btn {
      padding: 7px 13px;
      border: 1px solid var(--border-color, #cbd5e1);
      background: var(--surface, #ffffff);
      color: var(--text-primary, #334155);
      border-radius: 5px;
      cursor: pointer;
      font-size: 13px;
      font-weight: 600;
    }
    .em-subtab-btn.active {
      background: var(--text-primary, #1e293b);
      color: #ffffff;
      border-color: var(--text-primary, #1e293b);
    }
    .em-toolbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 8px;
    }
    .em-filter-group {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      align-items: center;
    }
    .em-btn {
      padding: 5px 10px;
      border: 1px solid var(--border-color, #cbd5e1);
      background: var(--surface, #ffffff);
      color: var(--text-primary, #1e293b);
      border-radius: 4px;
      cursor: pointer;
      font-size: 12px;
      font-weight: 600;
    }
    .em-btn:hover:not(:disabled) {
      background: #f1f5f9;
    }
    .em-btn:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }
    .em-btn-primary {
      background: #1e293b;
      color: #ffffff;
      border-color: #1e293b;
    }
    .em-btn-primary:hover:not(:disabled) {
      background: #334155;
    }
    .em-btn-danger {
      border-color: #dc2626;
      color: #b91c1c;
    }
    .em-table-wrap {
      overflow-x: auto;
      border: 1px solid var(--border-color, #d1d5db);
      border-radius: 6px;
      background: var(--surface, #ffffff);
    }
    .em-table-wrap .market-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 13px;
    }
    .em-table-wrap .market-table th,
    .em-table-wrap .market-table td {
      padding: 8px 10px;
      border-bottom: 1px solid var(--border-color, #e5e7eb);
      text-align: left;
      vertical-align: middle;
    }
    .em-table-wrap .market-table th {
      background: var(--surface-alt, #f8fafc);
      font-weight: 700;
      white-space: nowrap;
    }
    .em-tier-badge {
      display: inline-block;
      padding: 1px 6px;
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      font-size: 11px;
      font-weight: 700;
      background: #f8fafc;
    }
    .em-card-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
      gap: 12px;
    }
    .em-card-box {
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding: 10px;
      border: 1px solid var(--border-color, #cbd5e1);
      border-radius: 6px;
      background: var(--surface, #ffffff);
    }
    .em-card-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 6px;
    }
    .em-grade-tag {
      font-size: 11px;
      font-weight: 700;
      padding: 1px 6px;
      border: 1px solid #94a3b8;
      border-radius: 4px;
    }
    .em-stats-row {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 4px;
      font-size: 11px;
      text-align: center;
      border-top: 1px solid #e5e7eb;
      border-bottom: 1px solid #e5e7eb;
      padding: 5px 0;
    }
    .em-section-title {
      margin: 14px 0 8px;
      font-size: 14px;
      font-weight: 700;
      border-left: 3px solid #334155;
      padding-left: 8px;
    }
    .em-form-box {
      padding: 12px;
      border: 1px solid var(--border-color, #d1d5db);
      border-radius: 6px;
      background: var(--surface-alt, #f8fafc);
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .em-form-row {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
    }
    .em-input, .em-select {
      padding: 6px 8px;
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      background: #ffffff;
      font-size: 13px;
    }
    .em-inbox-banner {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 10px 12px;
      border: 1px solid #94a3b8;
      border-radius: 6px;
      background: #f1f5f9;
    }
    .em-muted {
      color: #64748b;
      font-size: 12px;
    }
    .em-actions-inline {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
    }
  `;
  document.head.appendChild(style);
}

/* ============================================================================
 * 6. 핵심 비즈니스 로직 (가공/분해, NPC 매매, 카드 고용/배치, 경매장)
 * ============================================================================ */

/**
 * A. 상위 가공 (하위 티어 3개 + 황금 -> 상위 티어 1개)
 */
async function craftUpResource(targetResId, times = 1) {
  const core = getCore();
  const player = getPlayerSafe();
  if (!core || !player) return;

  const targetRes = getResourceById(targetResId);
  if (!targetRes || targetRes.tier <= 1) return;

  const prevRes = getResourceByCategoryTier(targetRes.category, targetRes.tier - 1);
  if (!prevRes) {
    core.toast("하위 티어 자원 정의를 찾을 수 없습니다.", "error");
    return;
  }

  const count = Math.max(1, Math.floor(times));
  const needPrev = 3 * count;
  const needGold = (Number(targetRes.craftGold) || 0) * count;

  const ownedPrev = getMaterialCount(player, prevRes.id);
  const ownedGold = Math.floor(Number(player.resources?.gold) || 0);

  if (ownedPrev < needPrev) {
    core.toast(`${prevRes.name}이(가) 부족합니다. (필요: ${needPrev}, 보유: ${ownedPrev})`, "warn");
    return;
  }
  if (ownedGold < needGold) {
    core.toast(`황금이 부족합니다. (필요: ${fmtNum(needGold)}G)`, "warn");
    return;
  }

  const nextPrev = Math.max(0, ownedPrev - needPrev);
  const nextTarget = getMaterialCount(player, targetRes.id) + count;
  const nextGold = Math.max(0, ownedGold - needGold);

  try {
    await core.savePlayerPatch({
      "resources/gold": nextGold,
      [`materials/${prevRes.id}`]: nextPrev,
      [`materials/${targetRes.id}`]: nextTarget
    });
    core.toast(`${targetRes.name} +${count} 가공 완료 (${prevRes.name} -${needPrev}, ${fmtNum(needGold)}G)`, "success");
    render();
  } catch (err) {
    core.toast(`가공 실패: ${err.message}`, "error");
  }
}

/**
 * A-2. 하위 분해 (상위 티어 1개 -> 하위 티어 2개)
 */
async function decomposeDownResource(sourceResId, times = 1) {
  const core = getCore();
  const player = getPlayerSafe();
  if (!core || !player) return;

  const sourceRes = getResourceById(sourceResId);
  if (!sourceRes || sourceRes.tier <= 1) return;

  const lowerRes = getResourceByCategoryTier(sourceRes.category, sourceRes.tier - 1);
  if (!lowerRes) {
    core.toast("하위 티어 자원 정의를 찾을 수 없습니다.", "error");
    return;
  }

  const count = Math.max(1, Math.floor(times));
  const ownedSource = getMaterialCount(player, sourceRes.id);
  if (ownedSource < count) {
    core.toast(`${sourceRes.name}이(가) 부족합니다. (보유: ${ownedSource})`, "warn");
    return;
  }

  const gainLower = count * 2;
  const nextSource = Math.max(0, ownedSource - count);
  const nextLower = getMaterialCount(player, lowerRes.id) + gainLower;

  try {
    await core.savePlayerPatch({
      [`materials/${sourceRes.id}`]: nextSource,
      [`materials/${lowerRes.id}`]: nextLower
    });
    core.toast(`${sourceRes.name} ${count}개 분해 → ${lowerRes.name} +${gainLower}`, "info");
    render();
  } catch (err) {
    core.toast(`분해 실패: ${err.message}`, "error");
  }
}

/**
 * B. NPC 상점 매수 / 매도
 */
async function tradeNpcResource(resId, mode, qty = 1) {
  const core = getCore();
  const player = getPlayerSafe();
  if (!core || !player) return;

  const res = getResourceById(resId);
  const priceInfo = calculateDynamicPrice(resId);
  if (!res || !priceInfo) return;

  const amount = Math.max(1, Math.floor(qty));
  const ownedGold = Math.floor(Number(player.resources?.gold) || 0);
  const ownedMat = getMaterialCount(player, resId);

  if (mode === "buy") {
    const totalCost = priceInfo.buyPrice * amount;
    if (ownedGold < totalCost) {
      core.toast(`황금이 부족합니다. (필요: ${fmtNum(totalCost)}G)`, "warn");
      return;
    }
    try {
      await core.savePlayerPatch({
        "resources/gold": Math.max(0, ownedGold - totalCost),
        [`materials/${resId}`]: ownedMat + amount
      });
      core.toast(`${res.name} ${amount}개 매수 (-${fmtNum(totalCost)}G)`, "success");
      render();
    } catch (err) {
      core.toast(`매수 실패: ${err.message}`, "error");
    }
  } else if (mode === "sell") {
    if (ownedMat < amount) {
      core.toast(`${res.name} 보유량이 부족합니다. (보유: ${ownedMat})`, "warn");
      return;
    }
    const totalGain = priceInfo.sellPrice * amount;
    try {
      await core.savePlayerPatch({
        "resources/gold": ownedGold + totalGain,
        [`materials/${resId}`]: Math.max(0, ownedMat - amount)
      });
      core.toast(`${res.name} ${amount}개 매도 (+${fmtNum(totalGain)}G)`, "success");
      render();
    } catch (err) {
      core.toast(`매도 실패: ${err.message}`, "error");
    }
  }
}

/**
 * C. 유닛 카드 고용 (승률 명성 할인 최대 -15% 적용)
 */
async function recruitCard(templateId) {
  const core = getCore();
  const player = getPlayerSafe();
  if (!core || !player) return;

  const tpl = getAllCardTemplates().find((t) => t.templateId === templateId);
  if (!tpl) {
    core.toast("카드 템플릿을 찾을 수 없습니다.", "error");
    return;
  }

  const discountRate = getRecruitDiscountRate();
  const baseGold = Math.max(0, Number(tpl.cost?.gold) || 0);
  const finalGold = Math.max(1, Math.round(baseGold * (1 - discountRate)));
  const ownedGold = Math.floor(Number(player.resources?.gold) || 0);

  if (ownedGold < finalGold) {
    core.toast(`황금이 부족합니다. (필요: ${fmtNum(finalGold)}G)`, "warn");
    return;
  }

  const matCosts = tpl.cost?.materials || {};
  const patch = {
    "resources/gold": Math.max(0, ownedGold - finalGold)
  };

  for (const [matId, needQty] of Object.entries(matCosts)) {
    const need = Math.max(0, Math.floor(Number(needQty) || 0));
    if (need <= 0) continue;
    const owned = getMaterialCount(player, matId);
    if (owned < need) {
      const matName = getResourceById(matId)?.name || matId;
      core.toast(`재료 [${matName}]이(가) 부족합니다. (필요: ${need}, 보유: ${owned})`, "warn");
      return;
    }
    patch[`materials/${matId}`] = Math.max(0, owned - need);
  }

  const newCard = {
    uid: generateUid("card"),
    templateId: tpl.templateId,
    name: tpl.name,
    grade: tpl.grade || "N",
    imageUrl: tpl.imageUrl || "",
    isPixelArt: Boolean(tpl.isPixelArt),
    stats: {
      atk: Number(tpl.stats?.atk) || 10,
      def: Number(tpl.stats?.def) || 10,
      hp: Number(tpl.stats?.hp) || 100,
      speed: Number(tpl.stats?.speed) || 10
    },
    assignedArmyId: null,
    ruleBlocks: Array.isArray(tpl.ruleBlocks) ? deepClone(tpl.ruleBlocks) : []
  };

  const nextCards = Array.isArray(player.cards) ? deepClone(player.cards) : [];
  nextCards.push(newCard);
  patch.cards = nextCards;

  try {
    await core.savePlayerPatch(patch);
    core.toast(`[${newCard.grade}] ${newCard.name} 카드를 고용했습니다!`, "success");
    render();
  } catch (err) {
    core.toast(`카드 고용 실패: ${err.message}`, "error");
  }
}

/**
 * C-2. 보유 카드 군대 즉시 귀속 배치 (NavalArmyAPI 연동)
 */
async function assignOwnedCardToArmy(cardUid, armyId) {
  const core = getCore();
  if (!core) return;
  if (!armyId) {
    core.toast("배치할 군대를 선택해주세요.", "warn");
    return;
  }

  if (window.NavalArmyAPI && typeof window.NavalArmyAPI.assignCardToArmy === "function") {
    try {
      await window.NavalArmyAPI.assignCardToArmy(cardUid, armyId);
      core.toast("카드를 군대에 귀속 배치했습니다.", "success");
      render();
      return;
    } catch (err) {
      core.toast(`군대 배치 실패: ${err.message}`, "error");
      return;
    }
  }

  // NavalArmyAPI 미로드 시 폴백 직접 패치
  const player = getPlayerSafe();
  if (!player) return;
  const cards = deepClone(player.cards || []);
  const armies = deepClone(player.armies || []);
  const card = cards.find((c) => c.uid === cardUid);
  const army = armies.find((a) => a.id === armyId);
  if (!card || !army) {
    core.toast("카드 또는 군대를 찾을 수 없습니다.", "error");
    return;
  }
  card.assignedArmyId = army.id;
  if (!Array.isArray(army.cards)) army.cards = [];
  if (!army.cards.includes(card.uid)) army.cards.push(card.uid);

  try {
    await core.savePlayerPatch({ cards, armies });
    core.toast(`${card.name} 카드를 ${army.name}에 배치했습니다.`, "success");
    render();
  } catch (err) {
    core.toast(`배치 저장 실패: ${err.message}`, "error");
  }
}

/**
 * D. 유저 경매장 출품 (재료 또는 미귀속 카드)
 */
async function createAuctionListing(formEl) {
  const core = getCore();
  const player = getPlayerSafe();
  const seller = getNickname();
  if (!core || !player || !seller) return;

  if (core.state?.isOutdated) {
    core.toast("구버전 클라이언트에서는 경매장 출품이 차단됩니다. 새로고침해주세요.", "error");
    return;
  }

  const itemType = marketState.auctionType;
  const startPrice = Math.max(1, Math.floor(Number(formEl.querySelector("#em-auc-start")?.value) || 0));
  const buyoutPrice = Math.max(startPrice, Math.floor(Number(formEl.querySelector("#em-auc-buyout")?.value) || startPrice));

  const listingId = generateUid("auc");
  const now = core.getServerNow ? core.getServerNow() : Date.now();

  if (itemType === "material") {
    const resId = formEl.querySelector("#em-auc-mat-id")?.value;
    const qty = Math.max(1, Math.floor(Number(formEl.querySelector("#em-auc-mat-qty")?.value) || 1));
    const res = getResourceById(resId);
    if (!res) {
      core.toast("출품할 자원을 선택해주세요.", "warn");
      return;
    }
    const owned = getMaterialCount(player, resId);
    if (owned < qty) {
      core.toast(`${res.name} 보유량이 부족합니다. (보유: ${owned})`, "warn");
      return;
    }

    const listing = {
      id: listingId,
      itemType: "material",
      seller,
      resourceId: resId,
      itemName: `${res.name} x${qty}`,
      quantity: qty,
      startPrice,
      buyoutPrice,
      currentBid: 0,
      highestBidder: null,
      status: "active",
      createdAt: now
    };

    try {
      await core.savePlayerPatch({ [`materials/${resId}`]: Math.max(0, owned - qty) });
      await core.writeNode(`market/listings/${listingId}`, listing);
      core.toast(`경매장에 [${listing.itemName}] 출품 완료!`, "success");
      render();
    } catch (err) {
      core.toast(`출품 실패: ${err.message}`, "error");
    }
  } else {
    const cardUid = formEl.querySelector("#em-auc-card-uid")?.value;
    const cards = deepClone(player.cards || []);
    const idx = cards.findIndex((c) => c.uid === cardUid && !c.assignedArmyId);
    if (idx === -1) {
      core.toast("출품 가능한 미귀속 카드를 선택해주세요.", "warn");
      return;
    }

    const [removedCard] = cards.splice(idx, 1);
    const listing = {
      id: listingId,
      itemType: "card",
      seller,
      card: removedCard,
      itemName: `[${removedCard.grade}] ${removedCard.name}`,
      quantity: 1,
      startPrice,
      buyoutPrice,
      currentBid: 0,
      highestBidder: null,
      status: "active",
      createdAt: now
    };

    try {
      await core.savePlayerPatch({ cards });
      await core.writeNode(`market/listings/${listingId}`, listing);
      core.toast(`경매장에 카드 ${listing.itemName} 출품 완료!`, "success");
      render();
    } catch (err) {
      core.toast(`카드 출품 실패: ${err.message}`, "error");
    }
  }
}

/**
 * D-2. 경매 입찰
 */
async function bidAuctionListing(listingId) {
  const core = getCore();
  const player = getPlayerSafe();
  const buyer = getNickname();
  if (!core || !player || !buyer) return;

  if (core.state?.isOutdated) {
    core.toast("구버전 클라이언트에서는 입찰할 수 없습니다. 새로고침해주세요.", "error");
    return;
  }

  const listing = marketState.listings?.[listingId];
  if (!listing || listing.status !== "active") {
    core.toast("이미 종료되었거나 존재하지 않는 경매입니다.", "warn");
    return;
  }
  if (listing.seller === buyer) {
    core.toast("본인의 출품작에는 입찰할 수 없습니다.", "warn");
    return;
  }

  const minNextBid = listing.currentBid > 0
    ? Math.ceil(listing.currentBid * 1.05) + 5
    : listing.startPrice;

  if (minNextBid >= listing.buyoutPrice) {
    await buyoutAuctionListing(listingId);
    return;
  }

  const ownedGold = Math.floor(Number(player.resources?.gold) || 0);
  if (ownedGold < minNextBid) {
    core.toast(`입찰 황금이 부족합니다. (최소 입찰가: ${fmtNum(minNextBid)}G)`, "warn");
    return;
  }

  try {
    // 기존 최고 입찰자가 있으면 환불 인박스로 반환
    if (listing.highestBidder && listing.currentBid > 0) {
      const refundId = generateUid("refund");
      await core.writeNode(`market/inbox/${listing.highestBidder}/${refundId}`, {
        id: refundId,
        type: "bid_refund",
        amount: listing.currentBid,
        reason: `[${listing.itemName}] 상위 입찰 발생으로 입찰금 환불`,
        createdAt: core.getServerNow ? core.getServerNow() : Date.now()
      });
    }

    await core.savePlayerPatch({
      "resources/gold": Math.max(0, ownedGold - minNextBid)
    });
    await core.updateNode(`market/listings/${listingId}`, {
      currentBid: minNextBid,
      highestBidder: buyer
    });
    core.toast(`[${listing.itemName}] ${fmtNum(minNextBid)}G 입찰 완료!`, "success");
    render();
  } catch (err) {
    core.toast(`입찰 실패: ${err.message}`, "error");
  }
}

/**
 * D-3. 경매 즉시구매
 */
async function buyoutAuctionListing(listingId) {
  const core = getCore();
  const player = getPlayerSafe();
  const buyer = getNickname();
  if (!core || !player || !buyer) return;

  if (core.state?.isOutdated) {
    core.toast("구버전 클라이언트에서는 즉시구매가 차단됩니다. 새로고침해주세요.", "error");
    return;
  }

  const listing = marketState.listings?.[listingId];
  if (!listing || listing.status !== "active") {
    core.toast("이미 판매되었거나 취소된 출품작입니다.", "warn");
    return;
  }
  if (listing.seller === buyer) {
    core.toast("본인의 출품작은 구매할 수 없습니다.", "warn");
    return;
  }

  const price = Math.max(1, Math.floor(Number(listing.buyoutPrice) || 0));
  const ownedGold = Math.floor(Number(player.resources?.gold) || 0);
  if (ownedGold < price) {
    core.toast(`황금이 부족합니다. (즉시구매가: ${fmtNum(price)}G)`, "warn");
    return;
  }

  const feeRate = getAuctionFeeRate();
  const sellerProceeds = Math.max(1, Math.round(price * (1 - feeRate)));

  try {
    // 기존 입찰자가 있었다면 환불
    if (listing.highestBidder && listing.currentBid > 0) {
      const refundId = generateUid("refund");
      await core.writeNode(`market/inbox/${listing.highestBidder}/${refundId}`, {
        id: refundId,
        type: "bid_refund",
        amount: listing.currentBid,
        reason: `[${listing.itemName}] 타 유저 즉시구매로 입찰금 환불`,
        createdAt: core.getServerNow ? core.getServerNow() : Date.now()
      });
    }

    // 구매자 인벤토리 지급
    const patch = {
      "resources/gold": Math.max(0, ownedGold - price)
    };
    if (listing.itemType === "material") {
      const curMat = getMaterialCount(player, listing.resourceId);
      patch[`materials/${listing.resourceId}`] = curMat + (Number(listing.quantity) || 1);
    } else if (listing.itemType === "card" && listing.card) {
      const nextCards = deepClone(player.cards || []);
      const acquired = deepClone(listing.card);
      acquired.assignedArmyId = null;
      nextCards.push(acquired);
      patch.cards = nextCards;
    }

    await core.savePlayerPatch(patch);

    // 판매자 인박스에 정산 대금 적립
    const payoutId = generateUid("pay");
    await core.writeNode(`market/inbox/${listing.seller}/${payoutId}`, {
      id: payoutId,
      type: "sale_proceeds",
      amount: sellerProceeds,
      reason: `[${listing.itemName}] 판매 완료 (수수료 ${Math.round(feeRate * 100)}% 적용)`,
      createdAt: core.getServerNow ? core.getServerNow() : Date.now()
    });

    // 리스팅 종료 처리
    await core.writeNode(`market/listings/${listingId}`, null);

    core.toast(`[${listing.itemName}] 즉시구매 완료 (-${fmtNum(price)}G)`, "success");
    render();
  } catch (err) {
    core.toast(`즉시구매 실패: ${err.message}`, "error");
  }
}

/**
 * D-4. 본인 출품 취소 & 회수
 */
async function cancelAuctionListing(listingId) {
  const core = getCore();
  const player = getPlayerSafe();
  const me = getNickname();
  if (!core || !player || !me) return;

  const listing = marketState.listings?.[listingId];
  if (!listing || listing.seller !== me) {
    core.toast("본인의 출품작만 취소할 수 있습니다.", "warn");
    return;
  }

  try {
    // 기존 입찰자 환불
    if (listing.highestBidder && listing.currentBid > 0) {
      const refundId = generateUid("refund");
      await core.writeNode(`market/inbox/${listing.highestBidder}/${refundId}`, {
        id: refundId,
        type: "bid_refund",
        amount: listing.currentBid,
        reason: `[${listing.itemName}] 판매자 출품 취소로 입찰금 환불`,
        createdAt: core.getServerNow ? core.getServerNow() : Date.now()
      });
    }

    const patch = {};
    if (listing.itemType === "material") {
      const curMat = getMaterialCount(player, listing.resourceId);
      patch[`materials/${listing.resourceId}`] = curMat + (Number(listing.quantity) || 1);
    } else if (listing.itemType === "card" && listing.card) {
      const nextCards = deepClone(player.cards || []);
      const restored = deepClone(listing.card);
      restored.assignedArmyId = null;
      nextCards.push(restored);
      patch.cards = nextCards;
    }

    await core.savePlayerPatch(patch);
    await core.writeNode(`market/listings/${listingId}`, null);
    core.toast(`[${listing.itemName}] 출품을 취소하고 회수했습니다.`, "info");
    render();
  } catch (err) {
    core.toast(`출품 취소 실패: ${err.message}`, "error");
  }
}

/**
 * D-5. 판매 대금 / 입찰 환불금 일괄 수령 (market/inbox/{nickname})
 */
async function claimInboxProceeds() {
  const core = getCore();
  const player = getPlayerSafe();
  const me = getNickname();
  if (!core || !player || !me) return;

  const entries = Object.values(marketState.inbox || {}).filter((item) => item && Number(item.amount) > 0);
  if (entries.length === 0) {
    core.toast("수령할 정산 대금이 없습니다.", "info");
    return;
  }

  const totalGold = entries.reduce((sum, item) => sum + Math.floor(Number(item.amount) || 0), 0);
  const ownedGold = Math.floor(Number(player.resources?.gold) || 0);

  try {
    await core.savePlayerPatch({ "resources/gold": ownedGold + totalGold });
    await core.writeNode(`market/inbox/${me}`, null);
    core.toast(`경매 정산 대금 +${fmtNum(totalGold)}G를 수령했습니다!`, "success");
    render();
  } catch (err) {
    core.toast(`대금 수령 실패: ${err.message}`, "error");
  }
}

/* ============================================================================
 * 7. 렌더링 (4개 서브 탭)
 * ============================================================================ */
function renderCardArtHtml(card) {
  if (card.imageUrl) {
    const pxClass = card.isPixelArt ? "pixel-art" : "";
    return `
      <div class="unit-card-art ratio-4x3">
        <img src="${escapeHtml(card.imageUrl)}" alt="${escapeHtml(card.name)}" class="${pxClass}" loading="lazy" />
      </div>
    `;
  }
  const symbol = card.symbol || (card.name ? card.name.slice(0, 2) : "유닛");
  return `
    <div class="unit-card-art ratio-4x3">
      <div class="unit-card-fallback">${escapeHtml(symbol)}</div>
    </div>
  `;
}

function renderCraftTab(player) {
  const categories = Object.values(CATEGORY_META);
  const filtered = marketState.resources.filter((res) => {
    if (marketState.craftCategory !== "all" && res.category !== marketState.craftCategory) return false;
    if (marketState.craftFilter === "owned" && getMaterialCount(player, res.id) <= 0) return false;
    return true;
  });

  const rowsHtml = filtered.map((res) => {
    const owned = getMaterialCount(player, res.id);
    const catName = CATEGORY_META[res.category]?.name || res.category;
    const prevRes = res.tier > 1 ? getResourceByCategoryTier(res.category, res.tier - 1) : null;
    const prevOwned = prevRes ? getMaterialCount(player, prevRes.id) : 0;

    const canCraft1 = prevRes && prevOwned >= 3 && (Number(player.resources?.gold) || 0) >= res.craftGold;
    const canCraft5 = prevRes && prevOwned >= 15 && (Number(player.resources?.gold) || 0) >= res.craftGold * 5;
    const canDown1 = prevRes && owned >= 1;
    const canDown5 = prevRes && owned >= 5;

    const recipeText = prevRes
      ? `상위 가공: ${escapeHtml(prevRes.name)} 3 + ${fmtNum(res.craftGold)}G → 1<br/><span class="em-muted">하위 분해: 1 → ${escapeHtml(prevRes.name)} 2</span>`
      : `<span class="em-muted">최하위 기본 자원 (채집/매수 획득)</span>`;

    return `
      <tr>
        <td>
          <strong>${escapeHtml(res.name)}</strong>
          <div class="em-muted">${escapeHtml(catName)} · ${escapeHtml(res.desc || "")}</div>
        </td>
        <td><span class="em-tier-badge">T${res.tier}</span></td>
        <td><strong>${fmtNum(owned)}</strong></td>
        <td>${recipeText}</td>
        <td>
          ${prevRes ? `
            <div class="em-actions-inline">
              <button class="em-btn em-btn-primary" data-act="craft-up" data-id="${escapeHtml(res.id)}" data-qty="1" ${canCraft1 ? "" : "disabled"}>가공 ×1</button>
              <button class="em-btn" data-act="craft-up" data-id="${escapeHtml(res.id)}" data-qty="5" ${canCraft5 ? "" : "disabled"}>가공 ×5</button>
              <button class="em-btn" data-act="craft-down" data-id="${escapeHtml(res.id)}" data-qty="1" ${canDown1 ? "" : "disabled"}>분해 ×1</button>
              <button class="em-btn" data-act="craft-down" data-id="${escapeHtml(res.id)}" data-qty="5" ${canDown5 ? "" : "disabled"}>분해 ×5</button>
            </div>
          ` : `<span class="em-muted">-</span>`}
        </td>
      </tr>
    `;
  }).join("");

  return `
    <div class="em-toolbar">
      <div class="em-filter-group">
        <button class="em-btn ${marketState.craftFilter === "all" ? "em-btn-primary" : ""}" data-act="set-craft-filter" data-val="all">전체 (30종)</button>
        <button class="em-btn ${marketState.craftFilter === "owned" ? "em-btn-primary" : ""}" data-act="set-craft-filter" data-val="owned">보유 중만</button>
      </div>
      <div class="em-filter-group">
        <select class="em-select" id="em-craft-cat-select">
          <option value="all" ${marketState.craftCategory === "all" ? "selected" : ""}>전체 계열</option>
          ${categories.map((c) => `<option value="${c.id}" ${marketState.craftCategory === c.id ? "selected" : ""}>${escapeHtml(c.name)}</option>`).join("")}
        </select>
      </div>
    </div>
    <div class="em-table-wrap">
      <table class="market-table">
        <thead>
          <tr>
            <th>자원명 / 계열</th>
            <th>티어</th>
            <th>보유량</th>
            <th>상·하위 호환 공식</th>
            <th>가공 / 분해</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml || `<tr><td colspan="5" class="em-muted">조건에 맞는 자원이 없습니다.</td></tr>`}
        </tbody>
      </table>
    </div>
  `;
}

function renderTradeTab(player) {
  const categories = Object.values(CATEGORY_META);
  const filtered = marketState.resources.filter((res) => {
    return marketState.tradeCategory === "all" || res.category === marketState.tradeCategory;
  });

  const rowsHtml = filtered.map((res) => {
    const owned = getMaterialCount(player, res.id);
    const pInfo = calculateDynamicPrice(res.id);
    const deltaClass = pInfo.trend === "up" ? "price-up" : pInfo.trend === "down" ? "price-down" : "";
    const deltaSign = pInfo.deltaPercent > 0 ? `+${pInfo.deltaPercent}%` : `${pInfo.deltaPercent}%`;
    const sellBonusTxt = pInfo.sellBonusPercent > 0 ? ` (판매 우대 +${pInfo.sellBonusPercent}%)` : "";

    return `
      <tr>
        <td>
          <strong>${escapeHtml(res.name)}</strong>
          <div class="em-muted">${escapeHtml(CATEGORY_META[res.category]?.name || res.category)}</div>
        </td>
        <td><span class="em-tier-badge">T${res.tier}</span></td>
        <td><strong>${fmtNum(owned)}</strong></td>
        <td>
          매수 <strong>${fmtNum(pInfo.buyPrice)}G</strong> / 매도 <strong>${fmtNum(pInfo.sellPrice)}G</strong>
        </td>
        <td>
          <span class="${deltaClass}">${deltaSign}</span>
          <span class="em-muted">${sellBonusTxt}</span>
        </td>
        <td>
          <div class="em-actions-inline">
            <button class="em-btn em-btn-primary" data-act="npc-buy" data-id="${escapeHtml(res.id)}" data-qty="1">매수 1</button>
            <button class="em-btn" data-act="npc-buy" data-id="${escapeHtml(res.id)}" data-qty="5">매수 5</button>
            <button class="em-btn" data-act="npc-sell" data-id="${escapeHtml(res.id)}" data-qty="1" ${owned >= 1 ? "" : "disabled"}>매도 1</button>
            <button class="em-btn" data-act="npc-sell" data-id="${escapeHtml(res.id)}" data-qty="5" ${owned >= 5 ? "" : "disabled"}>매도 5</button>
          </div>
        </td>
      </tr>
    `;
  }).join("");

  return `
    <div class="em-toolbar">
      <div class="em-muted">
        전쟁 승률이 높으면 판매가 우대(최대 +25%), 열세/연패 시 금속·전술결정·에너지 시세가 상승합니다.
      </div>
      <div class="em-filter-group">
        <select class="em-select" id="em-trade-cat-select">
          <option value="all" ${marketState.tradeCategory === "all" ? "selected" : ""}>전체 계열</option>
          ${categories.map((c) => `<option value="${c.id}" ${marketState.tradeCategory === c.id ? "selected" : ""}>${escapeHtml(c.name)}</option>`).join("")}
        </select>
      </div>
    </div>
    <div class="em-table-wrap">
      <table class="market-table">
        <thead>
          <tr>
            <th>자원명</th>
            <th>티어</th>
            <th>보유량</th>
            <th>현재 시세 (매수/매도)</th>
            <th>승률 보정 등락</th>
            <th>매수 · 매도</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>
    </div>
  `;
}

function renderRecruitTab(player) {
  const templates = getAllCardTemplates();
  const discountRate = getRecruitDiscountRate();
  const discountPct = Math.round(discountRate * 100);
  const ownedCards = Array.isArray(player.cards) ? player.cards : [];
  const armies = Array.isArray(player.armies) ? player.armies : [];

  const templateCardsHtml = templates.map((tpl) => {
    const baseGold = Math.max(0, Number(tpl.cost?.gold) || 0);
    const finalGold = Math.max(1, Math.round(baseGold * (1 - discountRate)));
    const matCosts = Object.entries(tpl.cost?.materials || {})
      .filter(([, q]) => Number(q) > 0)
      .map(([mId, q]) => `${escapeHtml(getResourceById(mId)?.name || mId)} ${q}`)
      .join(", ");

    return `
      <div class="unit-card em-card-box">
        <div class="em-card-head">
          <strong>${escapeHtml(tpl.name)}</strong>
          <span class="em-grade-tag">${escapeHtml(tpl.grade || "N")}</span>
        </div>
        ${renderCardArtHtml(tpl)}
        <div class="em-stats-row">
          <div>ATK<br/><strong>${tpl.stats?.atk ?? 0}</strong></div>
          <div>DEF<br/><strong>${tpl.stats?.def ?? 0}</strong></div>
          <div>HP<br/><strong>${tpl.stats?.hp ?? 0}</strong></div>
          <div>SPD<br/><strong>${tpl.stats?.speed ?? 0}</strong></div>
        </div>
        <div class="em-muted">${escapeHtml(tpl.desc || "")}</div>
        <div style="font-size:12px;">
          비용: <strong>${fmtNum(finalGold)}G</strong>
          ${discountPct > 0 ? `<span class="price-down">(-${discountPct}%)</span>` : ""}
          ${matCosts ? `<br/>재료: ${matCosts}` : ""}
        </div>
        <button class="em-btn em-btn-primary" data-act="recruit-card" data-tpl="${escapeHtml(tpl.templateId)}">고용하기</button>
      </div>
    `;
  }).join("");

  const ownedCardsHtml = ownedCards.map((card) => {
    const isAssigned = Boolean(card.assignedArmyId);
    const armyObj = isAssigned
      ? (window.NavalArmyAPI?.getArmyById?.(card.assignedArmyId) || armies.find((a) => a.id === card.assignedArmyId))
      : null;
    const assignedLabel = isAssigned ? `귀속됨: ${escapeHtml(armyObj?.name || card.assignedArmyId)}` : "대기 중 (미귀속)";

    return `
      <div class="unit-card em-card-box ${isAssigned ? "is-assigned" : ""}">
        <div class="em-card-head">
          <strong>${escapeHtml(card.name)}</strong>
          <span class="em-grade-tag">${escapeHtml(card.grade || "N")}</span>
        </div>
        ${renderCardArtHtml(card)}
        <div class="em-stats-row">
          <div>ATK<br/><strong>${card.stats?.atk ?? 0}</strong></div>
          <div>DEF<br/><strong>${card.stats?.def ?? 0}</strong></div>
          <div>HP<br/><strong>${card.stats?.hp ?? 0}</strong></div>
          <div>SPD<br/><strong>${card.stats?.speed ?? 0}</strong></div>
        </div>
        <div class="em-muted">${assignedLabel}</div>
        ${!isAssigned ? (
          armies.length > 0 ? `
            <div class="em-form-row">
              <select class="em-select" data-assign-select="${escapeHtml(card.uid)}" style="flex:1;">
                ${armies.map((a) => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.name)} (병력 ${fmtNum(a.manpower)})</option>`).join("")}
              </select>
              <button class="em-btn em-btn-primary" data-act="assign-card" data-uid="${escapeHtml(card.uid)}">군대 배치</button>
            </div>
          ` : `<div class="em-muted">배치 가능한 군대가 없습니다. (월드맵에서 군대 편성)</div>`
        ) : ""}
      </div>
    `;
  }).join("");

  return `
    <div class="em-toolbar">
      <div class="em-muted">
        승률 명성 할인 적용 중: <strong>-${discountPct}%</strong> (최대 -15%) · DEV 커스텀 카드(catalog/cards) 자동 반영
      </div>
    </div>
    <div class="em-section-title">고용 가능 유닛 카드 (${templates.length}종)</div>
    <div class="em-card-grid">${templateCardsHtml}</div>

    <div class="em-section-title">내 보유 카드 (${ownedCards.length}장)</div>
    ${ownedCards.length > 0
      ? `<div class="em-card-grid">${ownedCardsHtml}</div>`
      : `<div class="em-muted">보유 중인 카드가 없습니다. 위 목록에서 유닛 카드를 고용해보세요.</div>`}
  `;
}

function renderAuctionTab(player) {
  const core = getCore();
  const me = getNickname();
  const isOutdated = Boolean(core?.state?.isOutdated);
  const feePct = Math.round(getAuctionFeeRate() * 100);

  const inboxEntries = Object.values(marketState.inbox || {}).filter((i) => i && Number(i.amount) > 0);
  const inboxTotal = inboxEntries.reduce((sum, i) => sum + Math.floor(Number(i.amount) || 0), 0);

  const ownedMaterials = marketState.resources.filter((r) => getMaterialCount(player, r.id) > 0);
  const unassignedCards = (player.cards || []).filter((c) => !c.assignedArmyId);

  const activeListings = Object.values(marketState.listings || {})
    .filter((l) => l && l.status === "active")
    .sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));

  const listingsRows = activeListings.map((item) => {
    const isMine = item.seller === me;
    const curPrice = item.currentBid > 0 ? item.currentBid : item.startPrice;
    const bidderText = item.highestBidder ? `@${escapeHtml(item.highestBidder)}` : "입찰자 없음";
    const typeLabel = item.itemType === "card" ? "카드" : "자원";

    return `
      <tr>
        <td><span class="em-tier-badge">${typeLabel}</span> <strong>${escapeHtml(item.itemName)}</strong></td>
        <td>@${escapeHtml(item.seller)}</td>
        <td>
          현재가 <strong>${fmtNum(curPrice)}G</strong>
          <div class="em-muted">${bidderText}</div>
        </td>
        <td><strong>${fmtNum(item.buyoutPrice)}G</strong></td>
        <td>
          <div class="em-actions-inline">
            ${isMine
              ? `<button class="em-btn em-btn-danger" data-act="auc-cancel" data-id="${escapeHtml(item.id)}">출품 취소</button>`
              : `
                <button class="em-btn" data-act="auc-bid" data-id="${escapeHtml(item.id)}" ${isOutdated ? "disabled" : ""}>입찰</button>
                <button class="em-btn em-btn-primary" data-act="auc-buyout" data-id="${escapeHtml(item.id)}" ${isOutdated ? "disabled" : ""}>즉시구매</button>
              `}
          </div>
        </td>
      </tr>
    `;
  }).join("");

  return `
    ${isOutdated ? `<div class="em-inbox-banner"><strong>구버전 감지:</strong> 최신 버전으로 새로고침해야 경매장 입찰·구매·출품이 가능합니다.</div>` : ""}

    ${inboxTotal > 0 ? `
      <div class="em-inbox-banner">
        <div>
          <strong>미수령 경매 정산 대금: ${fmtNum(inboxTotal)}G</strong>
          <span class="em-muted">(${inboxEntries.length}건)</span>
        </div>
        <button class="em-btn em-btn-primary" data-act="claim-inbox">판매 대금 수령</button>
      </div>
    ` : ""}

    <form class="em-form-box" id="em-auction-form">
      <div class="em-toolbar" style="margin-bottom:0;">
        <strong>신규 경매 출품</strong>
        <span class="em-muted">현재 승률 보정 경매 수수료: <strong>${feePct}%</strong></span>
      </div>
      <div class="em-filter-group">
        <button type="button" class="em-btn ${marketState.auctionType === "material" ? "em-btn-primary" : ""}" data-act="set-auc-type" data-val="material">보유 자원 출품</button>
        <button type="button" class="em-btn ${marketState.auctionType === "card" ? "em-btn-primary" : ""}" data-act="set-auc-type" data-val="card">미귀속 카드 출품</button>
      </div>

      ${marketState.auctionType === "material" ? `
        <div class="em-form-row">
          <select class="em-select" id="em-auc-mat-id" style="min-width:180px;">
            ${ownedMaterials.length > 0
              ? ownedMaterials.map((r) => `<option value="${escapeHtml(r.id)}">${escapeHtml(r.name)} (보유 ${fmtNum(getMaterialCount(player, r.id))})</option>`).join("")
              : `<option value="">보유 자원 없음</option>`}
          </select>
          <input type="number" class="em-input" id="em-auc-mat-qty" min="1" value="1" placeholder="수량" style="width:80px;" />
          <input type="number" class="em-input" id="em-auc-start" min="1" value="50" placeholder="시작가(G)" style="width:105px;" />
          <input type="number" class="em-input" id="em-auc-buyout" min="1" value="100" placeholder="즉시구매가(G)" style="width:115px;" />
          <button type="submit" class="em-btn em-btn-primary" ${(isOutdated || ownedMaterials.length === 0) ? "disabled" : ""}>출품 등록</button>
        </div>
      ` : `
        <div class="em-form-row">
          <select class="em-select" id="em-auc-card-uid" style="min-width:200px;">
            ${unassignedCards.length > 0
              ? unassignedCards.map((c) => `<option value="${escapeHtml(c.uid)}">[${escapeHtml(c.grade)}] ${escapeHtml(c.name)} (ATK ${c.stats?.atk ?? 0})</option>`).join("")
              : `<option value="">출품 가능한 미귀속 카드 없음</option>`}
          </select>
          <input type="number" class="em-input" id="em-auc-start" min="1" value="150" placeholder="시작가(G)" style="width:105px;" />
          <input type="number" class="em-input" id="em-auc-buyout" min="1" value="300" placeholder="즉시구매가(G)" style="width:115px;" />
          <button type="submit" class="em-btn em-btn-primary" ${(isOutdated || unassignedCards.length === 0) ? "disabled" : ""}>카드 출품</button>
        </div>
      `}
    </form>

    <div class="em-section-title">실시간 유저 경매장 (${activeListings.length}건)</div>
    <div class="em-table-wrap">
      <table class="market-table">
        <thead>
          <tr>
            <th>품목</th>
            <th>판매자</th>
            <th>현재 입찰가</th>
            <th>즉시구매가</th>
            <th>거래</th>
          </tr>
        </thead>
        <tbody>
          ${listingsRows || `<tr><td colspan="5" class="em-muted">현재 등록된 유저 경매 물품이 없습니다.</td></tr>`}
        </tbody>
      </table>
    </div>
  `;
}

function render() {
  if (!marketState.container) return;
  if (getCore()?.state?.activeTab !== "market") return;
  const player = getPlayerSafe();
  if (!player) {
    marketState.container.innerHTML = `<div class="em-wrap"><p class="em-muted">국가에 로그인하면 거래소 및 경매장을 이용할 수 있습니다.</p></div>`;
    return;
  }

  const { winCount, lossCount, winRate } = getWinStats();
  const winPct = Math.round(winRate * 100);
  const turn = getCurrentTurn();
  const gold = Math.floor(Number(player.resources?.gold) || 0);

  let bodyHtml = "";
  if (marketState.activeSubTab === "craft") {
    bodyHtml = renderCraftTab(player);
  } else if (marketState.activeSubTab === "trade") {
    bodyHtml = renderTradeTab(player);
  } else if (marketState.activeSubTab === "recruit") {
    bodyHtml = renderRecruitTab(player);
  } else {
    bodyHtml = renderAuctionTab(player);
  }

  marketState.container.innerHTML = `
    <div class="em-wrap">
      <div class="em-summary-bar">
        <div class="em-summary-metrics">
          <span>보유 황금: <strong>${fmtNum(gold)}G</strong></span>
          <span>전적: <strong>${winCount}승 ${lossCount}패 (승률 ${winPct}%)</strong></span>
          <span>제 <strong>${turn}</strong>일차 시세 반영 중</span>
        </div>
      </div>

      <div class="em-subtabs">
        <button class="em-subtab-btn ${marketState.activeSubTab === "craft" ? "active" : ""}" data-subtab="craft">1. 30종 자원 가공</button>
        <button class="em-subtab-btn ${marketState.activeSubTab === "trade" ? "active" : ""}" data-subtab="trade">2. 승률 연동 시세/매매</button>
        <button class="em-subtab-btn ${marketState.activeSubTab === "recruit" ? "active" : ""}" data-subtab="recruit">3. 유닛 카드 고용</button>
        <button class="em-subtab-btn ${marketState.activeSubTab === "auction" ? "active" : ""}" data-subtab="auction">4. 유저 경매장</button>
      </div>

      <div class="em-body">${bodyHtml}</div>
    </div>
  `;
}

/* ============================================================================
 * 8. DOM 이벤트 위임 & Firebase 실시간 구독
 * ============================================================================ */
function bindContainerEvents(container) {
  container.addEventListener("click", async (e) => {
    const subBtn = e.target.closest("[data-subtab]");
    if (subBtn) {
      marketState.activeSubTab = subBtn.dataset.subtab;
      render();
      return;
    }

    const actBtn = e.target.closest("[data-act]");
    if (!actBtn) return;

    const act = actBtn.dataset.act;
    const id = actBtn.dataset.id;
    const qty = Number(actBtn.dataset.qty) || 1;

    if (act === "set-craft-filter") {
      marketState.craftFilter = actBtn.dataset.val;
      render();
    } else if (act === "set-auc-type") {
      marketState.auctionType = actBtn.dataset.val;
      render();
    } else if (act === "craft-up") {
      await craftUpResource(id, qty);
    } else if (act === "craft-down") {
      await decomposeDownResource(id, qty);
    } else if (act === "npc-buy") {
      await tradeNpcResource(id, "buy", qty);
    } else if (act === "npc-sell") {
      await tradeNpcResource(id, "sell", qty);
    } else if (act === "recruit-card") {
      await recruitCard(actBtn.dataset.tpl);
    } else if (act === "assign-card") {
      const uid = actBtn.dataset.uid;
      const sel = container.querySelector(`[data-assign-select="${uid}"]`);
      await assignOwnedCardToArmy(uid, sel?.value || "");
    } else if (act === "auc-bid") {
      await bidAuctionListing(id);
    } else if (act === "auc-buyout") {
      await buyoutAuctionListing(id);
    } else if (act === "auc-cancel") {
      await cancelAuctionListing(id);
    } else if (act === "claim-inbox") {
      await claimInboxProceeds();
    }
  });

  container.addEventListener("change", (e) => {
    if (e.target.id === "em-craft-cat-select") {
      marketState.craftCategory = e.target.value;
      render();
    } else if (e.target.id === "em-trade-cat-select") {
      marketState.tradeCategory = e.target.value;
      render();
    }
  });

  container.addEventListener("submit", async (e) => {
    if (e.target.id === "em-auction-form") {
      e.preventDefault();
      await createAuctionListing(e.target);
    }
  });
}

let inboxUnsub = null;
let subscribedInboxNick = "";

function ensureInboxSubscription(core) {
  const nick = getNickname();
  if (!nick || !core?.db || subscribedInboxNick === nick) return;
  if (typeof inboxUnsub === "function") {
    try { inboxUnsub(); } catch (_) {}
    inboxUnsub = null;
  }
  subscribedInboxNick = nick;
  try {
    inboxUnsub = core.subscribeNode(`market/inbox/${nick}`, (data) => {
      marketState.inbox = data && typeof data === "object" ? data : {};
      render();
    });
  } catch (err) {
    console.warn("[economy_market] inbox 구독 대기:", err.message);
  }
}

function setupSubscriptions(core) {
  // 이벤트 버스 구독
  marketState.unsubs.push(
    core.on("player:updated", () => {
      ensureInboxSubscription(core);
      render();
    }),
    core.on("combat:finished", () => {
      render();
    }),
    core.on("turn:advance", () => {
      render();
    })
  );

  // 공유 DB 구독 (catalog/cards, market/listings)
  const trySubscribeDb = () => {
    if (!core.db) {
      setTimeout(trySubscribeDb, 300);
      return;
    }
    try {
      const unsubCatalog = core.subscribeNode("catalog/cards", (data) => {
        if (data && typeof data === "object") {
          marketState.dbCardTemplates = Object.entries(data)
            .map(([key, val]) => (val && typeof val === "object" ? { templateId: val.templateId || key, ...val } : null))
            .filter(Boolean);
        } else {
          marketState.dbCardTemplates = [];
        }
        render();
      });

      const unsubListings = core.subscribeNode("market/listings", (data) => {
        marketState.listings = data && typeof data === "object" ? data : {};
        render();
      });

      marketState.unsubs.push(unsubCatalog, unsubListings);
      ensureInboxSubscription(core);
    } catch (err) {
      console.warn("[economy_market] DB 구독 오류:", err);
    }
  };

  trySubscribeDb();
}

/* ============================================================================
 * 9. 외부 모듈 연동용 공용 API (window.EconomyMarketAPI / export)
 * ============================================================================ */
export const EconomyMarketAPI = {
  getResourceCatalog() {
    return deepClone(marketState.resources);
  },

  getCardTemplates() {
    return getAllCardTemplates();
  },

  registerCustomResource(def) {
    if (!def || !def.id || !def.name) return false;
    const normalized = {
      id: String(def.id),
      name: String(def.name),
      category: def.category && CATEGORY_META[def.category] ? def.category : "energy",
      tier: Math.min(5, Math.max(1, Number(def.tier) || 1)),
      basePrice: Math.max(1, Number(def.basePrice) || 50),
      craftGold: Math.max(0, Number(def.craftGold) || 0),
      desc: String(def.desc || "커스텀 자원")
    };
    const idx = marketState.resources.findIndex((r) => r.id === normalized.id);
    if (idx >= 0) {
      marketState.resources[idx] = normalized;
    } else {
      marketState.resources.push(normalized);
    }
    render();
    return true;
  },

  registerCustomCardTemplate(def) {
    if (!def || !def.templateId || !def.name) return false;
    const normalized = {
      templateId: String(def.templateId),
      name: String(def.name),
      grade: String(def.grade || "R"),
      role: String(def.role || "커스텀"),
      symbol: String(def.symbol || def.name.slice(0, 2)),
      imageUrl: String(def.imageUrl || ""),
      isPixelArt: Boolean(def.isPixelArt),
      stats: {
        atk: Number(def.stats?.atk) || 20,
        def: Number(def.stats?.def) || 20,
        hp: Number(def.stats?.hp) || 120,
        speed: Number(def.stats?.speed) || 12
      },
      cost: {
        gold: Math.max(0, Number(def.cost?.gold) || 150),
        materials: def.cost?.materials && typeof def.cost.materials === "object" ? deepClone(def.cost.materials) : {}
      },
      desc: String(def.desc || "DEV 커스텀 카드"),
      ruleBlocks: Array.isArray(def.ruleBlocks) ? deepClone(def.ruleBlocks) : []
    };
    const idx = marketState.customCardTemplates.findIndex((c) => c.templateId === normalized.templateId);
    if (idx >= 0) {
      marketState.customCardTemplates[idx] = normalized;
    } else {
      marketState.customCardTemplates.push(normalized);
    }
    render();
    return true;
  },

  getDynamicPrice(resourceId) {
    return calculateDynamicPrice(resourceId);
  }
};

window.EconomyMarketAPI = EconomyMarketAPI;

/* ============================================================================
 * 10. 로딩 순서 방어 & GameCore 모듈 등록 ("market")
 * ============================================================================ */
function registerToGameCore() {
  const core = window.GameCore;
  if (!core || typeof core.registerModule !== "function") {
    setTimeout(registerToGameCore, 100);
    return;
  }

  marketState.core = core;
  injectScopedStyles();

  core.registerModule("market", {
    mount(container, coreInstance) {
      marketState.core = coreInstance || core;
      marketState.container = container;
      if (!marketState.mounted) {
        marketState.mounted = true;
        bindContainerEvents(container);
        setupSubscriptions(marketState.core);
      }
      render();
    },
    onEnter(coreInstance) {
      marketState.core = coreInstance || core;
      ensureInboxSubscription(marketState.core);
      render();
    }
  });
}

registerToGameCore();
