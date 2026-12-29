/**
 * economy_market.js — 제국 전술기 자율 국가 경제 & 물물거래 모듈 (상점 기능 제거판)
 *
 * - 상점(NPC 매입/판매, 유닛 카드 상점/고용) 기능을 완전히 제거했습니다.
 * - 핵심 자원을 [건설 자원]과 [유지보수 자원] 2축으로 단순화하여 관리합니다.
 *   (Firebase RTDB 보안 규칙 호환을 위해 DB의 resources.gold / resources.food_t1 / materials.wood/stone/iron 스키마 유지)
 * - 5개 AI 국가가 주기마다 스스로 생산·유지보수 소비·건설 확장하며 국가 간 직접 물물거래로 생활합니다.
 * - 플레이어는 국가와 직접 자원을 교환(물물거래)하거나, 유저 간 자원 교환 오퍼(market/listings)만 이용할 수 있습니다.
 */

const STORAGE_KEY_NATIONS = "imperial_tactics_ai_nations_v1";

const DEFAULT_RESOURCES = [
  { id: "construction", name: "건설 자원", category: "construction", tier: 1, basePrice: 10, desc: "건물 증축 및 요새/함선 건조에 사용하는 통합 자재 (목재·석재·철)" },
  { id: "maintenance", name: "유지보수 자원", category: "maintenance", tier: 1, basePrice: 8, desc: "인구 부양 및 부대·시설 유지보수에 쓰이는 식량/보급 자원" },
  { id: "gold", name: "교역 국고 (황금)", category: "currency", tier: 1, basePrice: 1, desc: "국가/유저 간 물물거래 정산용 보조 화폐" },
];

const INITIAL_NATIONS = [
  {
    id: "nat_ironhold",
    name: "북부 철혈 공국",
    emblem: "⚒️",
    specialty: "건설 특화",
    construction: 260,
    maintenance: 110,
    pop: 140,
    buildings: 8,
    prodConstruction: 36,
    prodMaintenance: 14,
    needType: "maintenance",
    mood: "안정",
    lastAction: "광산 채굴과 제련을 가동 중",
    tradesDone: 0,
  },
  {
    id: "nat_eastsea",
    name: "동해 상업 연맹",
    emblem: "⛵",
    specialty: "균형 교역",
    construction: 190,
    maintenance: 195,
    pop: 155,
    buildings: 9,
    prodConstruction: 25,
    prodMaintenance: 25,
    needType: "balanced",
    mood: "풍요",
    lastAction: "해상 교역로를 순찰하며 물자 중개",
    tradesDone: 0,
  },
  {
    id: "nat_westwood",
    name: "서림 농경 자치령",
    emblem: "🌾",
    specialty: "유지보수 특화",
    construction: 105,
    maintenance: 290,
    pop: 165,
    buildings: 7,
    prodConstruction: 13,
    prodMaintenance: 40,
    needType: "construction",
    mood: "풍요",
    lastAction: "대규모 곡창 지대에서 식량 수확 중",
    tradesDone: 0,
  },
  {
    id: "nat_southstone",
    name: "남부 석성 왕국",
    emblem: "🏰",
    specialty: "요새 건축",
    construction: 245,
    maintenance: 120,
    pop: 130,
    buildings: 10,
    prodConstruction: 34,
    prodMaintenance: 15,
    needType: "maintenance",
    mood: "안정",
    lastAction: "남부 성채 보수에 건설 자원 투입",
    tradesDone: 0,
  },
  {
    id: "nat_freecity",
    name: "중앙 자유 도시",
    emblem: "🏛️",
    specialty: "자급 도시",
    construction: 165,
    maintenance: 170,
    pop: 120,
    buildings: 6,
    prodConstruction: 22,
    prodMaintenance: 24,
    needType: "balanced",
    mood: "자급",
    lastAction: "주민 수요에 맞춰 자원을 균형 배분",
    tradesDone: 0,
  },
];

const marketState = {
  core: null,
  container: null,
  mounted: false,
  activeTab: "nations", // "nations" | "barter"
  resources: [...DEFAULT_RESOURCES],
  customCardTemplates: [],
  listings: {},
  unsubs: [],
  inboxUnsub: null,
  nations: [],
  nationLogs: [],
  cycle: 1,
  autoLive: false,
  autoTimer: null,
  barterNationId: "nat_westwood",
  barterDir: "const_to_maint", // "const_to_maint" | "maint_to_const"
  barterAmount: 20,
  offerGiveType: "construction",
  offerGiveAmount: 30,
  offerWantType: "maintenance",
  offerWantAmount: 30,
};

function deepClone(obj) {
  try {
    return JSON.parse(JSON.stringify(obj));
  } catch {
    return obj;
  }
}

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function clamp(v, min, max) {
  const n = Number(v);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function toast(msg, kind = "info") {
  if (marketState.core?.showToast) marketState.core.showToast(msg, kind);
  else if (typeof console !== "undefined") console.log(`[economy:${kind}]`, msg);
}

function getPlayer() {
  return marketState.core?.getPlayer?.() || null;
}

function getPlayerStock() {
  const p = getPlayer();
  const mats = p?.materials || {};
  const wood = Math.max(0, Number(mats.wood || 0));
  const stone = Math.max(0, Number(mats.stone || 0));
  const iron = Math.max(0, Number(mats.iron || 0));
  const construction = Math.round(wood + stone + iron);
  const maintenance = Math.max(0, Math.round(Number(p?.resources?.food_t1 ?? p?.resources?.food ?? 0)));
  const gold = Math.max(0, Math.round(Number(p?.resources?.gold ?? 0)));
  return { wood, stone, iron, construction, maintenance, gold };
}

function loadNationsState() {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(STORAGE_KEY_NATIONS) : null;
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed?.nations) && parsed.nations.length > 0) {
        marketState.nations = parsed.nations;
        marketState.cycle = Math.max(1, Number(parsed.cycle) || 1);
        marketState.nationLogs = Array.isArray(parsed.logs) ? parsed.logs.slice(0, 60) : [];
        return;
      }
    }
  } catch (_) {
    // ignore storage errors
  }
  marketState.nations = deepClone(INITIAL_NATIONS);
  marketState.cycle = 1;
  marketState.nationLogs = [
    { cycle: 1, kind: "sys", text: "상점이 폐지되었습니다. 5개 자율 국가가 건설·유지보수 자원을 직접 생산하고 서로 거래하며 생활합니다." },
  ];
}

function saveNationsState() {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(
      STORAGE_KEY_NATIONS,
      JSON.stringify({
        cycle: marketState.cycle,
        nations: marketState.nations,
        logs: marketState.nationLogs.slice(0, 60),
      })
    );
  } catch (_) {
    // ignore storage errors
  }
}

function pushNationLog(text, kind = "trade") {
  marketState.nationLogs.unshift({ cycle: marketState.cycle, kind, text });
  if (marketState.nationLogs.length > 60) marketState.nationLogs.length = 60;
}

function computeNationRatio(nation) {
  // 건설 자원 1단위를 넘겨줄 때 받을 수 있는 유지보수 자원 비율 (국가 재고 수급 반영)
  const c = Math.max(20, Number(nation.construction) || 20);
  const m = Math.max(20, Number(nation.maintenance) || 20);
  const constToMaint = clamp(m / c, 0.55, 1.85);
  const maintToConst = clamp(c / m, 0.55, 1.85);
  return { constToMaint, maintToConst };
}

function updateNationMood(n) {
  if (n.maintenance < 30 || n.construction < 20) n.mood = "위기";
  else if (n.maintenance < 75 || n.construction < 60) n.mood = "부족";
  else if (n.maintenance >= 180 && n.construction >= 160) n.mood = "풍요";
  else if (n.needType === "balanced" && Math.abs(n.maintenance - n.construction) < 60) n.mood = "자급";
  else n.mood = "안정";
}

function advanceNationCycle(reason = "주기 진행") {
  marketState.cycle += 1;

  // 1) 각 국가의 자율 생산 · 유지보수 소비 · 건설/인구 성장
  for (const n of marketState.nations) {
    const variance = 0.9 + Math.random() * 0.25;
    const gainC = Math.round(n.prodConstruction * variance * (1 + n.buildings * 0.03));
    const gainM = Math.round(n.prodMaintenance * variance * (1 + n.buildings * 0.02));
    const upkeepM = Math.max(8, Math.round(n.pop * 0.16 + n.buildings * 1.4));

    n.construction = Math.max(0, n.construction + gainC);
    n.maintenance = Math.max(0, n.maintenance + gainM - upkeepM);

    // 여유 건설 자원이 있고 유지보수가 안정적이면 자율 증축
    if (n.construction >= 150 && n.maintenance >= 85) {
      const buildCost = 55;
      n.construction -= buildCost;
      n.buildings += 1;
      n.pop += 4;
      n.lastAction = `건설 자원 ${buildCost} 투입 → 시설 증축 (총 ${n.buildings}동)`;
      pushNationLog(`${n.emblem} ${n.name}: 자력으로 시설을 증축했습니다 (건물 ${n.buildings}동, 인구 ${n.pop}).`, "build");
    } else if (n.maintenance < 45) {
      n.pop = Math.max(60, n.pop - 2);
      n.lastAction = "유지보수 자원 부족! 식량 수입 거래 모색";
      pushNationLog(`${n.emblem} ${n.name}: 유지보수 자원이 부족해 거래처를 찾고 있습니다.`, "warn");
    } else {
      n.lastAction = `생산 +건설${gainC} / +유지${gainM} (소비 -${upkeepM})`;
    }
    updateNationMood(n);
  }

  // 2) 자율 국가 간 양자 물물거래 (건설 잉여국 ↔ 유지보수 잉여국)
  const constSurplus = marketState.nations
    .filter((n) => n.construction - n.maintenance >= 35)
    .sort((a, b) => (b.construction - b.maintenance) - (a.construction - a.maintenance));
  const maintSurplus = marketState.nations
    .filter((n) => n.maintenance - n.construction >= 35)
    .sort((a, b) => (b.maintenance - b.construction) - (a.maintenance - a.construction));

  let tradeCount = 0;
  for (const sellerC of constSurplus) {
    const sellerM = maintSurplus.find((m) => m.id !== sellerC.id && m.maintenance >= 70);
    if (!sellerM) continue;
    const amtC = clamp(Math.round((sellerC.construction - sellerM.construction) * 0.2), 15, 65);
    if (sellerC.construction < amtC + 25) continue;
    const ratio = clamp((sellerM.maintenance / Math.max(40, sellerM.construction)) * 0.5 + 0.55, 0.7, 1.4);
    const amtM = clamp(Math.round(amtC * ratio), 12, Math.max(12, sellerM.maintenance - 40));

    sellerC.construction -= amtC;
    sellerC.maintenance += amtM;
    sellerC.tradesDone = (sellerC.tradesDone || 0) + 1;
    sellerC.lastAction = `${sellerM.name}과 건설 ${amtC} ↔ 유지보수 ${amtM} 거래`;

    sellerM.maintenance -= amtM;
    sellerM.construction += amtC;
    sellerM.tradesDone = (sellerM.tradesDone || 0) + 1;
    sellerM.lastAction = `${sellerC.name}과 유지보수 ${amtM} ↔ 건설 ${amtC} 거래`;

    updateNationMood(sellerC);
    updateNationMood(sellerM);
    tradeCount += 1;
    pushNationLog(
      `🤝 ${sellerC.emblem} ${sellerC.name} ↔ ${sellerM.emblem} ${sellerM.name}: 건설 자원 ${amtC} ↔ 유지보수 자원 ${amtM} 자율 거래 완료`,
      "trade"
    );
    if (tradeCount >= 3) break;
  }

  // 기본 균형 국가들도 가끔 소규모 물자 교환 수행
  if (tradeCount === 0 && marketState.nations.length >= 2) {
    const idxA = marketState.cycle % marketState.nations.length;
    const idxB = (idxA + 2) % marketState.nations.length;
    const a = marketState.nations[idxA];
    const b = marketState.nations[idxB];
    if (a.construction >= 45 && b.maintenance >= 45) {
      a.construction -= 18;
      a.maintenance += 18;
      b.maintenance -= 18;
      b.construction += 18;
      a.tradesDone += 1;
      b.tradesDone += 1;
      a.lastAction = `${b.name}과 물자 소규모 등가 교환`;
      b.lastAction = `${a.name}과 물자 소규모 등가 교환`;
      pushNationLog(`🤝 ${a.emblem} ${a.name} ↔ ${b.emblem} ${b.name}: 건설 18 ↔ 유지보수 18 등가 교역`, "trade");
    }
  }

  if (reason === "수동 진행") {
    toast(`제${marketState.cycle}주기 완료 — 국가들이 생산·건설·자율 거래를 수행했습니다.`, "success");
  }
  saveNationsState();
  render();
}

function setAutoLive(enabled) {
  marketState.autoLive = Boolean(enabled);
  if (marketState.autoTimer) {
    clearInterval(marketState.autoTimer);
    marketState.autoTimer = null;
  }
  if (marketState.autoLive) {
    marketState.autoTimer = setInterval(() => {
      advanceNationCycle("자동 생활");
    }, 8000);
    toast("자율 국가 실시간 생활 ON (8초마다 1주기)", "info");
  } else {
    toast("자율 국가 실시간 생활 OFF", "info");
  }
  render();
}

async function applyConstructionDeltaToPlayer(delta) {
  const core = marketState.core;
  const p = getPlayer();
  if (!core || !p) return false;
  const stock = getPlayerStock();

  if (delta >= 0) {
    // 건설 자원은 wood / stone / iron으로 균등 분배하여 DB 규칙/호환 유지
    const wAdd = Math.ceil(delta / 3);
    const sAdd = Math.floor((delta - wAdd) / 2);
    const iAdd = delta - wAdd - sAdd;
    await core.savePlayerPatch({
      "materials/wood": stock.wood + wAdd,
      "materials/stone": stock.stone + sAdd,
      "materials/iron": stock.iron + iAdd,
    });
    return true;
  }

  let need = Math.abs(delta);
  if (stock.construction < need) return false;
  let w = stock.wood;
  let s = stock.stone;
  let i = stock.iron;
  const takeW = Math.min(w, Math.ceil(need / 3));
  w -= takeW;
  need -= takeW;
  const takeS = Math.min(s, Math.ceil(need / 2));
  s -= takeS;
  need -= takeS;
  const takeI = Math.min(i, need);
  i -= takeI;
  need -= takeI;
  if (need > 0) {
    const extraW = Math.min(w, need);
    w -= extraW;
    need -= extraW;
  }
  if (need > 0) {
    const extraS = Math.min(s, need);
    s -= extraS;
    need -= extraS;
  }
  await core.savePlayerPatch({
    "materials/wood": Math.max(0, w),
    "materials/stone": Math.max(0, s),
    "materials/iron": Math.max(0, i),
  });
  return true;
}

async function executePlayerNationBarter() {
  const core = marketState.core;
  if (!core || !getPlayer()) {
    toast("로그인 후 거래할 수 있습니다.", "warn");
    return;
  }
  const nation = marketState.nations.find((n) => n.id === marketState.barterNationId);
  if (!nation) return;
  const amt = Math.max(1, Math.round(Number(marketState.barterAmount) || 0));
  const stock = getPlayerStock();
  const { constToMaint, maintToConst } = computeNationRatio(nation);

  if (marketState.barterDir === "const_to_maint") {
    const recv = Math.max(1, Math.round(amt * constToMaint));
    if (stock.construction < amt) {
      toast(`보유 건설 자원이 부족합니다. (보유 ${stock.construction} / 필요 ${amt})`, "error");
      return;
    }
    if (nation.maintenance < recv) {
      toast(`${nation.name}의 유지보수 자원 재고가 부족합니다. (상대 보유 ${nation.maintenance})`, "warn");
      return;
    }
    await applyConstructionDeltaToPlayer(-amt);
    await core.savePlayerPatch({ "resources/food_t1": stock.maintenance + recv });
    nation.construction += amt;
    nation.maintenance -= recv;
    nation.tradesDone += 1;
    nation.lastAction = `플레이어와 건설 ${amt} ↔ 유지보수 ${recv} 직거래`;
    updateNationMood(nation);
    pushNationLog(`👑 플레이어 ↔ ${nation.emblem} ${nation.name}: 건설 ${amt} → 유지보수 ${recv} 물물거래`, "player");
    toast(`거래 성사! 건설 ${amt} → 유지보수 ${recv} (${nation.name})`, "success");
  } else {
    const recv = Math.max(1, Math.round(amt * maintToConst));
    if (stock.maintenance < amt) {
      toast(`보유 유지보수 자원이 부족합니다. (보유 ${stock.maintenance} / 필요 ${amt})`, "error");
      return;
    }
    if (nation.construction < recv) {
      toast(`${nation.name}의 건설 자원 재고가 부족합니다. (상대 보유 ${nation.construction})`, "warn");
      return;
    }
    await core.savePlayerPatch({ "resources/food_t1": Math.max(0, stock.maintenance - amt) });
    await applyConstructionDeltaToPlayer(recv);
    nation.maintenance += amt;
    nation.construction -= recv;
    nation.tradesDone += 1;
    nation.lastAction = `플레이어와 유지보수 ${amt} ↔ 건설 ${recv} 직거래`;
    updateNationMood(nation);
    pushNationLog(`👑 플레이어 ↔ ${nation.emblem} ${nation.name}: 유지보수 ${amt} → 건설 ${recv} 물물거래`, "player");
    toast(`거래 성사! 유지보수 ${amt} → 건설 ${recv} (${nation.name})`, "success");
  }
  saveNationsState();
  render();
}

async function createBarterListing() {
  const core = marketState.core;
  const p = getPlayer();
  if (!core || !p) {
    toast("로그인 후 물물거래 오퍼를 올릴 수 있습니다.", "warn");
    return;
  }
  const giveType = marketState.offerGiveType;
  const wantType = marketState.offerWantType;
  const giveAmt = Math.max(1, Math.round(Number(marketState.offerGiveAmount) || 0));
  const wantAmt = Math.max(1, Math.round(Number(marketState.offerWantAmount) || 0));
  if (giveType === wantType) {
    toast("주는 자원과 받는 자원을 다르게 선택하세요.", "warn");
    return;
  }
  const stock = getPlayerStock();
  if (giveType === "construction" && stock.construction < giveAmt) {
    toast("건설 자원이 부족합니다.", "error");
    return;
  }
  if (giveType === "maintenance" && stock.maintenance < giveAmt) {
    toast("유지보수 자원이 부족합니다.", "error");
    return;
  }

  if (giveType === "construction") await applyConstructionDeltaToPlayer(-giveAmt);
  else await core.savePlayerPatch({ "resources/food_t1": Math.max(0, stock.maintenance - giveAmt) });

  const listingId = `barter_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const nick = p.profile?.nickname || core.state?.nickname || "무명";
  await core.writeNode(`market/listings/${listingId}`, {
    id: listingId,
    kind: "resource_barter",
    seller: nick,
    giveType,
    giveAmount: giveAmt,
    wantType,
    wantAmount: wantAmt,
    createdAt: Date.now(),
  });
  toast("유저 간 물물거래 제안이 등록되었습니다.", "success");
}

async function acceptOrCancelListing(listingId) {
  const core = marketState.core;
  const p = getPlayer();
  const item = marketState.listings[listingId];
  if (!core || !p || !item) return;
  const nick = p.profile?.nickname || core.state?.nickname || "무명";
  const stock = getPlayerStock();

  if (item.seller === nick) {
    if (item.giveType === "construction") await applyConstructionDeltaToPlayer(item.giveAmount || 0);
    else if (item.giveType === "maintenance") await core.savePlayerPatch({ "resources/food_t1": stock.maintenance + (item.giveAmount || 0) });
    await core.writeNode(`market/listings/${listingId}`, null);
    toast("거래 제안을 취소하고 자원을 회수했습니다.", "info");
    return;
  }

  if (item.kind !== "resource_barter") {
    toast("상점 폐지로 기존 판매 항목은 거래할 수 없습니다.", "warn");
    return;
  }

  if (item.wantType === "construction" && stock.construction < item.wantAmount) {
    toast("건설 자원이 부족합니다.", "error");
    return;
  }
  if (item.wantType === "maintenance" && stock.maintenance < item.wantAmount) {
    toast("유지보수 자원이 부족합니다.", "error");
    return;
  }

  if (item.wantType === "construction") await applyConstructionDeltaToPlayer(-item.wantAmount);
  else await core.savePlayerPatch({ "resources/food_t1": Math.max(0, stock.maintenance - item.wantAmount) });

  if (item.giveType === "construction") await applyConstructionDeltaToPlayer(item.giveAmount);
  else await core.savePlayerPatch({ "resources/food_t1": stock.maintenance + item.giveAmount });

  await core.writeNode(`market/listings/${listingId}`, null);
  pushNationLog(`🤝 ${nick} ↔ ${item.seller}: 유저 간 물물거래 완료`, "player");
  saveNationsState();
  toast(`${item.seller}님과의 물물거래가 완료되었습니다!`, "success");
}

function resLabel(type) {
  return type === "construction" ? "건설 자원" : type === "maintenance" ? "유지보수 자원" : "교역 황금";
}

function moodClass(mood) {
  if (mood === "풍요") return "em-mood-rich";
  if (mood === "부족") return "em-mood-low";
  if (mood === "위기") return "em-mood-crit";
  if (mood === "자급") return "em-mood-even";
  return "em-mood-ok";
}

function injectScopedStyles() {
  if (document.getElementById("economy-nations-styles")) return;
  const st = document.createElement("style");
  st.id = "economy-nations-styles";
  st.textContent = `
    .em-wrap { color: #e6edf3; font-size: 15px; line-height: 1.5; display: flex; flex-direction: column; gap: 16px; }
    .em-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; background: #181e26; border: 1px solid #2b3545; border-radius: 10px; padding: 14px 18px; }
    .em-head h3 { margin: 0; font-size: 18px; color: #f8fafc; }
    .em-sub { font-size: 13.5px; color: #94a3b8; margin-top: 2px; }
    .em-res-bar { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }
    .em-res-card { background: #181e26; border: 1px solid #2b3545; border-radius: 10px; padding: 14px 16px; }
    .em-res-label { font-size: 13.5px; color: #94a3b8; font-weight: 600; }
    .em-res-val { font-size: 24px; font-weight: 800; color: #f8fafc; margin-top: 4px; font-variant-numeric: tabular-nums; }
    .em-res-note { font-size: 13px; color: #8c9bb0; margin-top: 4px; }
    .em-tabs { display: flex; flex-wrap: wrap; gap: 8px; }
    .em-tab { background: #1a212c; color: #a7b6cb; border: 1px solid #303c4e; border-radius: 8px; padding: 10px 18px; font-size: 15px; font-weight: 700; cursor: pointer; }
    .em-tab.active { background: #263f61; color: #f8fafc; border-color: #60a5fa; }
    .em-controls { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .em-btn { background: #232d3d; color: #e6edf3; border: 1px solid #37475f; border-radius: 8px; padding: 9px 16px; font-size: 14.5px; font-weight: 700; cursor: pointer; min-height: 40px; }
    .em-btn:hover { background: #2f3d52; }
    .em-btn-primary { background: #2c4f7c; border-color: #4f79b8; color: #f8fafc; }
    .em-btn-success { background: #1f5c3f; border-color: #2f855a; color: #f8fafc; }
    .em-btn-warn { background: #6b4f1d; border-color: #a67c2e; color: #fef3c7; }
    .em-btn-danger { background: #6b2929; border-color: #a33f3f; color: #fee2e2; }
    .em-nation-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(290px, 1fr)); gap: 14px; }
    .em-nation-card { background: #181e26; border: 1px solid #2b3545; border-radius: 10px; padding: 16px; display: flex; flex-direction: column; gap: 10px; }
    .em-nation-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
    .em-nation-name { font-size: 17px; font-weight: 800; color: #f8fafc; }
    .em-mood { font-size: 12.5px; font-weight: 700; padding: 3px 9px; border-radius: 999px; border: 1px solid; }
    .em-mood-rich { background: #112d21; color: #86efac; border-color: #22c55e; }
    .em-mood-ok { background: #13253a; color: #93c5fd; border-color: #3b82f6; }
    .em-mood-even { background: #202630; color: #cbd5e1; border-color: #64748b; }
    .em-mood-low { background: #33240f; color: #fde68a; border-color: #f59e0b; }
    .em-mood-crit { background: #381515; color: #fca5a5; border-color: #ef4444; }
    .em-meter-row { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .em-stat-box { background: #11161d; border: 1px solid #253042; border-radius: 7px; padding: 8px 10px; }
    .em-stat-box span { display: block; font-size: 12.5px; color: #94a3b8; }
    .em-stat-box strong { font-size: 16px; color: #f8fafc; font-variant-numeric: tabular-nums; }
    .em-panel { background: #181e26; border: 1px solid #2b3545; border-radius: 10px; padding: 16px; }
    .em-panel h4 { margin: 0 0 12px 0; font-size: 16px; color: #f8fafc; border-bottom: 1px solid #273244; padding-bottom: 8px; }
    .em-log { background: #0e1319; border: 1px solid #242e3d; border-radius: 8px; padding: 12px; max-height: 280px; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; font-size: 14px; }
    .em-log-row { padding: 4px 8px; border-left: 3px solid #475569; background: #141a22; border-radius: 3px; }
    .em-log-row.trade { border-left-color: #38bdf8; color: #e0f2fe; }
    .em-log-row.build { border-left-color: #4ade80; color: #dcfce7; }
    .em-log-row.warn { border-left-color: #f59e0b; color: #fef3c7; }
    .em-log-row.player { border-left-color: #c084fc; color: #f3e8ff; }
    .em-form-row { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; align-items: end; }
    .em-field { display: flex; flex-direction: column; gap: 5px; }
    .em-field label { font-size: 13.5px; color: #a7b6cb; font-weight: 600; }
    .em-field input, .em-field select { background: #0d1218; color: #f8fafc; border: 1px solid #33415a; border-radius: 7px; padding: 10px 12px; font-size: 15px; width: 100%; box-sizing: border-box; }
    .em-listing { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; background: #11161d; border: 1px solid #283447; border-radius: 8px; padding: 12px 14px; font-size: 14.5px; }
  `;
  document.head.appendChild(st);
}

function render() {
  if (!marketState.container) return;
  injectScopedStyles();
  const stock = getPlayerStock();
  const nick = getPlayer()?.profile?.nickname || marketState.core?.state?.nickname || "";
  const selectedNation = marketState.nations.find((n) => n.id === marketState.barterNationId) || marketState.nations[0];
  const ratio = selectedNation ? computeNationRatio(selectedNation) : { constToMaint: 1, maintToConst: 1 };
  const previewRecv = Math.max(
    1,
    Math.round(
      (Number(marketState.barterAmount) || 0) *
        (marketState.barterDir === "const_to_maint" ? ratio.constToMaint : ratio.maintToConst)
    )
  );

  const nationsHtml = marketState.nations
    .map((n) => {
      const r = computeNationRatio(n);
      return `
        <div class="em-nation-card">
          <div class="em-nation-top">
            <div class="em-nation-name">${esc(n.emblem)} ${esc(n.name)}</div>
            <span class="em-mood ${moodClass(n.mood)}">${esc(n.mood)}</span>
          </div>
          <div style="font-size:13.5px;color:#94a3b8;">특화: <strong style="color:#cbd5e1;">${esc(n.specialty)}</strong> · 인구 ${n.pop} · 시설 ${n.buildings}동 · 거래 ${n.tradesDone || 0}건</div>
          <div class="em-meter-row">
            <div class="em-stat-box"><span>건설 자원</span><strong>${n.construction}</strong></div>
            <div class="em-stat-box"><span>유지보수 자원</span><strong>${n.maintenance}</strong></div>
          </div>
          <div style="font-size:13.5px;color:#cbd5e1;background:#11161d;padding:8px 10px;border-radius:6px;border:1px solid #232c3b;">
            ${esc(n.lastAction)}
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;font-size:13px;color:#94a3b8;margin-top:auto;">
            <span>비율: 건설1 ↔ 유지${r.constToMaint.toFixed(2)}</span>
            <div style="display:flex;gap:6px;">
              ${
                marketState.core?.state?.isDev === true
                  ? `<button type="button" class="em-btn em-btn-danger" data-test-battle-nation="${esc(n.id)}" style="min-height:34px;padding:5px 10px;font-size:13px;">⚔️ DEV 테스트전</button>`
                  : ""
              }
              <button type="button" class="em-btn em-btn-primary" data-pick-nation="${esc(n.id)}" style="min-height:34px;padding:5px 12px;font-size:13.5px;">직거래 제안</button>
            </div>
          </div>
        </div>
      `;
    })
    .join("");

  const listingsArr = Object.values(marketState.listings || {}).filter((x) => x && x.kind === "resource_barter");
  const listingsHtml = listingsArr.length
    ? listingsArr
        .map(
          (item) => `
          <div class="em-listing">
            <div>
              <strong>${esc(item.seller)}</strong>님의 제안 ·
              <span style="color:#93c5fd;">${resLabel(item.giveType)} ${item.giveAmount}</span>
              ↔
              <span style="color:#86efac;">${resLabel(item.wantType)} ${item.wantAmount}</span>
            </div>
            <button type="button" class="em-btn ${item.seller === nick ? "em-btn-danger" : "em-btn-success"}" data-listing-id="${esc(item.id)}">
              ${item.seller === nick ? "제안 취소" : "물물거래 수락"}
            </button>
          </div>`
        )
        .join("")
    : `<div style="font-size:14px;color:#94a3b8;">현재 등록된 유저 간 물물거래 제안이 없습니다.</div>`;

  marketState.container.innerHTML = `
    <div class="em-wrap">
      <div class="em-head">
        <div>
          <h3>🌐 자율 국가 생활 &amp; 물물거래 (상점 폐지)</h3>
          <div class="em-sub">상점 매매가 없습니다. 국가들이 스스로 생산·유지보수·건설하고 서로 거래하며 살아갑니다.</div>
        </div>
        <div class="em-controls">
          <span style="font-size:14px;color:#cbd5e1;font-weight:700;">현재 제${marketState.cycle}주기</span>
          <button type="button" class="em-btn em-btn-primary" id="em-btn-next-cycle">▶ 다음 주기 진행</button>
          <button type="button" class="em-btn ${marketState.autoLive ? "em-btn-warn" : ""}" id="em-btn-auto">
            ${marketState.autoLive ? "⏸ 자동 생활 중지" : "⏱ 자동 생활 시작 (8초)"}
          </button>
          <button type="button" class="em-btn" id="em-btn-reset">국가 초기화</button>
        </div>
      </div>

      <div class="em-res-bar">
        <div class="em-res-card">
          <div class="em-res-label">내 건설 자원 (목재·석재·철 합산)</div>
          <div class="em-res-val" style="color:#93c5fd;">${stock.construction.toLocaleString()}</div>
          <div class="em-res-note">목재 ${stock.wood} · 석재 ${stock.stone} · 철 ${stock.iron}</div>
        </div>
        <div class="em-res-card">
          <div class="em-res-label">내 유지보수 자원 (식량/보급)</div>
          <div class="em-res-val" style="color:#86efac;">${stock.maintenance.toLocaleString()}</div>
          <div class="em-res-note">인구 부양 및 부대·시설 유지보수 전용</div>
        </div>
        <div class="em-res-card">
          <div class="em-res-label">교역 국고 (황금 · 보조 기록)</div>
          <div class="em-res-val" style="color:#fde68a;">${stock.gold.toLocaleString()}</div>
          <div class="em-res-note">상점 판매 없이 국가/유저 거래 기준으로만 유지</div>
        </div>
      </div>

      <div class="em-tabs">
        <button type="button" class="em-tab ${marketState.activeTab === "nations" ? "active" : ""}" data-em-tab="nations">1. 국가 현황 &amp; 자율 거래</button>
        <button type="button" class="em-tab ${marketState.activeTab === "barter" ? "active" : ""}" data-em-tab="barter">2. 국가 / 유저 물물거래</button>
      </div>

      ${
        marketState.activeTab === "nations"
          ? `
        <div class="em-nation-grid">${nationsHtml}</div>
        <div class="em-panel">
          <h4>📜 국가 간 자율 거래 &amp; 생활 기록 (${marketState.nationLogs.length}건)</h4>
          <div class="em-log">
            ${marketState.nationLogs
              .slice(0, 30)
              .map((l) => `<div class="em-log-row ${esc(l.kind)}">[${l.cycle}주기] ${esc(l.text)}</div>`)
              .join("")}
          </div>
        </div>
      `
          : `
        <div class="em-panel">
          <h4>🤝 플레이어 ↔ AI 국가 직접 물물거래 (수수료·상점 없음)</h4>
          <div class="em-form-row">
            <div class="em-field">
              <label>거래 상대 국가</label>
              <select id="em-barter-nation">
                ${marketState.nations
                  .map(
                    (n) =>
                      `<option value="${esc(n.id)}" ${n.id === marketState.barterNationId ? "selected" : ""}>${esc(n.emblem)} ${esc(n.name)} (건설 ${n.construction} / 유지 ${n.maintenance})</option>`
                  )
                  .join("")}
              </select>
            </div>
            <div class="em-field">
              <label>교환 방향</label>
              <select id="em-barter-dir">
                <option value="const_to_maint" ${marketState.barterDir === "const_to_maint" ? "selected" : ""}>내 건설 자원 → 상대 유지보수 자원</option>
                <option value="maint_to_const" ${marketState.barterDir === "maint_to_const" ? "selected" : ""}>내 유지보수 자원 → 상대 건설 자원</option>
              </select>
            </div>
            <div class="em-field">
              <label>보낼 수량</label>
              <input type="number" id="em-barter-amount" min="1" value="${marketState.barterAmount}" />
            </div>
            <button type="button" class="em-btn em-btn-success" id="em-btn-do-barter">
              물물거래 체결 (받기: ${previewRecv})
            </button>
          </div>
          <div style="margin-top:10px;font-size:13.5px;color:#94a3b8;">
            거래 비율은 상대 국가의 현재 건설/유지보수 재고량에 따라 자동으로 결정되며, 상대가 재고를 충분히 가진 만큼만 거래할 수 있습니다.
          </div>
        </div>

        <div class="em-panel">
          <h4>🌍 유저 간 자원 물물거래 게시판 (market/listings)</h4>
          <div class="em-form-row" style="margin-bottom:14px;">
            <div class="em-field">
              <label>내가 줄 자원</label>
              <select id="em-offer-give-type">
                <option value="construction" ${marketState.offerGiveType === "construction" ? "selected" : ""}>건설 자원</option>
                <option value="maintenance" ${marketState.offerGiveType === "maintenance" ? "selected" : ""}>유지보수 자원</option>
              </select>
            </div>
            <div class="em-field">
              <label>줄 수량</label>
              <input type="number" id="em-offer-give-amt" min="1" value="${marketState.offerGiveAmount}" />
            </div>
            <div class="em-field">
              <label>원하는 자원</label>
              <select id="em-offer-want-type">
                <option value="maintenance" ${marketState.offerWantType === "maintenance" ? "selected" : ""}>유지보수 자원</option>
                <option value="construction" ${marketState.offerWantType === "construction" ? "selected" : ""}>건설 자원</option>
              </select>
            </div>
            <div class="em-field">
              <label>원하는 수량</label>
              <input type="number" id="em-offer-want-amt" min="1" value="${marketState.offerWantAmount}" />
            </div>
            <button type="button" class="em-btn em-btn-primary" id="em-btn-post-offer">교환 제안 등록</button>
          </div>
          <div style="display:flex;flex-direction:column;gap:8px;">${listingsHtml}</div>
        </div>
      `
      }
    </div>
  `;
}

function bindContainerEvents(container) {
  container.addEventListener("click", (e) => {
    const tabBtn = e.target.closest("[data-em-tab]");
    if (tabBtn) {
      marketState.activeTab = tabBtn.getAttribute("data-em-tab");
      render();
      return;
    }

    const testBattleBtn = e.target.closest("[data-test-battle-nation]");
    if (testBattleBtn) {
      if (marketState.core?.state?.isDev !== true) {
        toast("AI 국가 테스트 배틀은 DEV 계정 전용입니다.", "warn");
        return;
      }
      const nId = testBattleBtn.getAttribute("data-test-battle-nation");
      const nation = marketState.nations.find((n) => n.id === nId);
      const combatAPI = window.CombatSystemAPI;
      const presets = window.CardSchema?.PRESET_CARDS || [];
      if (!combatAPI?.startCombat || presets.length === 0) {
        toast("전투 모듈 또는 프리셋 카드가 준비되지 않았습니다.", "error");
        return;
      }
      const enemyCards = presets.slice(0, 3).map((c, idx) => ({
        ...deepClone(c),
        name: `${nation?.name || "AI"} ${c.name || `부대 ${idx + 1}`}`,
      }));
      combatAPI.startCombat({
        mode: "sandbox",
        isSandbox: true,
        combatType: "land",
        boardPreset: "compact",
        fogEnabled: false,
        applyRealOutcome: false,
        sandboxCards: presets.slice(0, 3),
        enemyCards,
      });
      return;
    }

    const pickNation = e.target.closest("[data-pick-nation]");
    if (pickNation) {
      marketState.barterNationId = pickNation.getAttribute("data-pick-nation");
      marketState.activeTab = "barter";
      render();
      return;
    }

    const listBtn = e.target.closest("[data-listing-id]");
    if (listBtn) {
      acceptOrCancelListing(listBtn.getAttribute("data-listing-id"));
      return;
    }

    if (e.target.closest("#em-btn-next-cycle")) {
      advanceNationCycle("수동 진행");
    } else if (e.target.closest("#em-btn-auto")) {
      setAutoLive(!marketState.autoLive);
    } else if (e.target.closest("#em-btn-reset")) {
      marketState.nations = deepClone(INITIAL_NATIONS);
      marketState.cycle = 1;
      marketState.nationLogs = [{ cycle: 1, kind: "sys", text: "자율 국가 5곳이 초기 상태로 복원되었습니다." }];
      saveNationsState();
      render();
    } else if (e.target.closest("#em-btn-do-barter")) {
      executePlayerNationBarter();
    } else if (e.target.closest("#em-btn-post-offer")) {
      createBarterListing();
    }
  });

  container.addEventListener("change", (e) => {
    const id = e.target.id;
    if (id === "em-barter-nation") {
      marketState.barterNationId = e.target.value;
      render();
    } else if (id === "em-barter-dir") {
      marketState.barterDir = e.target.value;
      render();
    } else if (id === "em-barter-amount") {
      marketState.barterAmount = Math.max(1, Number(e.target.value) || 1);
      render();
    } else if (id === "em-offer-give-type") {
      marketState.offerGiveType = e.target.value;
    } else if (id === "em-offer-give-amt") {
      marketState.offerGiveAmount = Math.max(1, Number(e.target.value) || 1);
    } else if (id === "em-offer-want-type") {
      marketState.offerWantType = e.target.value;
    } else if (id === "em-offer-want-amt") {
      marketState.offerWantAmount = Math.max(1, Number(e.target.value) || 1);
    }
  });
}

function setupSubscriptions(core) {
  if (!core) return;
  if (typeof core.on === "function") {
    core.on("player:updated", () => {
      if (core.state?.activeTab === "market") render();
    });
    core.on("turn:advance", () => {
      advanceNationCycle("턴 진행");
    });
  }

  try {
    if (typeof core.subscribeNode === "function") {
      const unsub = core.subscribeNode("market/listings", (data) => {
        marketState.listings = data && typeof data === "object" ? data : {};
        if (core.state?.activeTab === "market") render();
      });
      if (unsub) marketState.unsubs.push(unsub);
    }
  } catch (err) {
    console.warn("[economy_market] DB 구독 오류:", err);
  }
}

/* ============================================================================
 * 외부 모듈 연동용 공용 API (window.EconomyMarketAPI / export)
 * ============================================================================ */
export const EconomyMarketAPI = {
  getResourceCatalog() {
    return deepClone(marketState.resources);
  },

  getCardTemplates() {
    return deepClone(marketState.customCardTemplates);
  },

  getNations() {
    return deepClone(marketState.nations);
  },

  advanceNationCycle() {
    advanceNationCycle("수동 진행");
  },

  registerCustomResource(def) {
    if (!def || !def.id || !def.name) return false;
    const normalized = {
      id: String(def.id),
      name: String(def.name),
      category: String(def.category || "construction"),
      tier: Math.min(5, Math.max(1, Number(def.tier) || 1)),
      basePrice: Math.max(1, Number(def.basePrice) || 10),
      desc: String(def.desc || "커스텀 자원"),
    };
    const idx = marketState.resources.findIndex((r) => r.id === normalized.id);
    if (idx >= 0) marketState.resources[idx] = normalized;
    else marketState.resources.push(normalized);
    return true;
  },

  registerCustomCardTemplate(def) {
    if (!def || !def.templateId || !def.name) return false;
    const normalized = deepClone(def);
    const idx = marketState.customCardTemplates.findIndex((c) => c.templateId === normalized.templateId);
    if (idx >= 0) marketState.customCardTemplates[idx] = normalized;
    else marketState.customCardTemplates.push(normalized);
    return true;
  },

  getDynamicPrice(resourceId) {
    const r = marketState.resources.find((x) => x.id === resourceId);
    return r ? r.basePrice : 10;
  },
};

if (typeof window !== "undefined") {
  window.EconomyMarketAPI = EconomyMarketAPI;
}

function registerToGameCore() {
  const core = typeof window !== "undefined" ? window.GameCore : null;
  if (!core || typeof core.registerModule !== "function") {
    setTimeout(registerToGameCore, 100);
    return;
  }
  marketState.core = core;
  loadNationsState();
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
      render();
    },
  });
}

if (typeof window !== "undefined") {
  registerToGameCore();
}
