/**
 * game_guide.js
 * - 제국 전술기 공용 시스템 설명창 (검색 가능 · 카테고리 분리 모달)
 * - 전역 API: window.GameGuideAPI.open(categoryId?) / close()
 */

const GUIDE_CATEGORIES = [
  {
    id: "combat",
    label: "⚡ 전투 턴 & API",
    items: [
      {
        title: "턴당 행동 슬롯 (유저당 이동 1 · 공격 1 · 스킬 1)",
        tag: "핵심 규칙",
        body: "각 유저(아군·적군/AI 각각)는 자기 턴마다 전체 일반 유닛을 통틀어 [이동 1회], [기본 공격 1회], [스킬 1회] API를 1개씩 사용할 수 있습니다. (서로 다른 유닛이 나눠 쓰거나 한 유닛이 모두 사용 가능)",
      },
      {
        title: "종속 스킬카드 독립 작동",
        tag: "스킬카드",
        body: "스킬로 소환된 종속 스킬카드의 이동/공격/스킬은 본체 유닛의 행동 슬롯을 소비하지 않고 스킬카드 자체 작동으로 처리됩니다.",
      },
      {
        title: "사령관 지정 & 즉시 승패",
        tag: "전투 종료",
        body: "전투 시작 전(배치 단계) 아무 일반 유닛에게나 [👑 사령관] 직책을 지정할 수 있습니다. 지정된 사령관이 사망하면 나머지 유닛이 살아있어도 즉시 전투가 끝납니다.",
      },
      {
        title: "상대 스킬 설명 & 남은 쿨타임",
        tag: "정보 열람",
        body: "전장에서 적 유닛을 클릭하면 오른쪽 패널에서 상대의 기본 공격/스킬 설명, 사거리, 방향, 투사체 속도, 남은 쿨타임을 읽기 전용으로 모두 확인할 수 있습니다.",
      },
      {
        title: "전장 크기 확대",
        tag: "전장",
        body: "원거리·발사체·범위 스킬이 답답하지 않도록 기본 전장을 28×18, 테스트/샌드박스 전장을 20×14로 확장했습니다.",
      },
    ],
  },
  {
    id: "stats",
    label: "🃏 스탯 · 자원 · 제한",
    items: [
      {
        title: "HP · 실드(방어력) · 상시 저항(%) · ATK",
        tag: "기본 스탯",
        body: "ATK는 기본 공격력, 실드(armor)는 먼저 깎이는 붕괴형 보호막, 상시 저항(resistPct)은 실드 돌파 후 HP로 들어오는 피해를 %만큼 줄입니다. 겹치던 고정피해는 저항 무시(resistIgnore)로 통합되었습니다.",
      },
      {
        title: "탄창 (useAmmo)",
        tag: "선택 자원",
        body: "사용 체크 시 카드의 탄창을 소모하며 0이 되면 탄창 소모 행동이 막힙니다. 체크를 끄면 무제한입니다.",
      },
      {
        title: "내구도 (useDurability)",
        tag: "선택 자원",
        body: "카드 내구도가 0이 되면 일반 공격을 할 수 없습니다. 스킬은 해당 스킬에 내구도 소모를 체크한 경우에만 소모/제한됩니다.",
      },
      {
        title: "에너지 (useEnergy)",
        tag: "서포터 연계",
        body: "에너지 제한 스킬은 전투 시작 시 0에서 출발하며, 서포터의 [에너지 주입] 스킬이나 특수 전장 건물의 턴당 자동 주입으로 충전해야 발동할 수 있습니다.",
      },
      {
        title: "부활 제한 ON/OFF & 반복형/단일·블록형",
        tag: "커스텀 제한",
        body: "모든 부활 횟수 제한·부활 시 능력치 약화는 기본 OFF이며 원할 때만 켤 수 있습니다. 스킬 제한은 [제한 없음] / [반복형: 쓸수록 쿨·에너지·반동 증가] / [단일·긴 블록형: 횟수 제한 또는 전체 스킬 장기 봉인] 중 선택합니다.",
      },
    ],
  },
  {
    id: "effects",
    label: "🔥 공격 · 차징 · 투사체 · 효과",
    items: [
      {
        title: "스킬 차징 (useCharge · 자율형 최소~최대)",
        tag: "차징",
        body: "켜면 전장 스킬 아래에 [⚡ 차징] / [🔥 발사] 두 버튼이 나타납니다. 최소 차징~최대 차징 턴을 설정해 원하는 만큼만 모아서 쏠 수 있으며, 매 차징 턴과 발사 후 지정 턴(기본 1턴) 동안 차징 너프가 적용됩니다. [최대 도달 시 자동 발사]를 켜면 자동 발사되고 끄면 완전 자율로 발사합니다.",
      },
      {
        title: "차징 필요 조건 6종 (매 턴 너프)",
        tag: "차징 조건",
        body: "consume_skill(턴당 스킬 API 소모) · consume_attack(공격 API 소모) · consume_move(이동 API 소모) · consume_all(모든 행동 소모) · self_stun(자가 스턴/경직 1턴씩 적용) · free(턴만 경과하면 완료).",
      },
      {
        title: "차징 강화 보너스 (선택)",
        tag: "강화",
        body: "차징 1턴당 투사체 속도(+칸/반턴), 피해량(+%), 사거리(+칸)를 선택적으로 강화할 수 있습니다.",
      },
      {
        title: "원거리 투사체 속도 (projectileSpeed)",
        tag: "반턴 비행",
        body: "0이면 즉시 착탄합니다. 1 이상(예: 사거리 10, 속도 3)이면 반턴(아군→적군 / 적군→아군 전환)마다 속도 칸수만큼 실제 보드를 날아가며(🚀 배지 표시), 비행 경로의 실시간 지형·유닛과 충돌/착탄합니다.",
      },
      {
        title: "방어력 파괴 / 저항 파괴 / 관통 / 사거리 보정 효과 블록",
        tag: "효과 추가",
        body: "기본 ON/OFF 체크박스 대신 [효과 추가]에서 블록으로 넣습니다.\n• armor_break: 타수당 고정 수치(예: 1, 2) 또는 비율(%)로 방어력 파괴\n• resist_break: 타수당 저항 %p 파괴 또는 전체 제거\n• pierce_rule: 지형 관통 · 영혼 관통 · 방어 관통 · 저항 무시 · 절대 관통\n• range_mod: 사거리 증감 · 최소 사거리 덮어쓰기 · AoE 반경 증감 · 방향 제한 변경",
      },
      {
        title: "타수 · 타수 분할 · 두번공격 · 흡혈/흡수/출혈/자가 버프",
        tag: "전투 효과",
        body: "타수(hits)는 공격 횟수, 타수 분할(splitHits)은 타수만큼 다른 적/칸을 나눠 클릭 가능, 두번공격(doubleAttack)은 총 타수를 2배로 적용합니다. 흡혈(lifesteal), 방어력 흡수(armor_steal), 저항 흡수(resist_steal), 출혈(bleed), 자가 방어력 추가(self_armor), 자가 저항 증가(self_resist), 공격 금지/무장해제(cc: disarm)를 효과/후속 효과 블록으로 추가할 수 있습니다. (주의: 후속 효과 대상이 self=자신, enemy=적중한 상대)",
      },
      {
        title: "한 칸씩 이동 & 비행 투사체/장판 충돌",
        tag: "이동 판정",
        body: "이동은 텔레포트가 아니라 최단 경로를 한 칸씩 밟아 이동합니다. 이동 경로에 비행 중인 투사체(🚀)나 적 장판이 있으면 그 칸에서 즉시 충돌·발동하며, 피격 후 사망하거나 속박/경직/투사체 저지 시 해당 칸에서 바로 멈춥니다.",
      },
      {
        title: "전턴 피해 반사 · 유닛 집결 · 투사체 조종",
        tag: "특수 제어",
        body: "• reflect_prev_turn: 전턴에 입은 피해를 비율(%)만큼 반사합니다. 사망 시 사용 불가하며, 반사할 공격 종류(근접/발사체/범위/원거리/도트 등)를 여러 개 선택해 필터링할 수 있습니다.\n• vortex_gather: 조건(최소 인원·HP% 이하/이상·CC/상태 보유)에 맞는 주변 유닛을 클릭한 타일(또는 자신 주변)로 한 칸씩 끌어모읍니다.\n• redirect_projectiles: 반경 내 비행 투사체를 원 시전자에게 되돌리거나 한 칸에 모으거나 소멸시킵니다.",
      },
    ],
  },
  {
    id: "range",
    label: "🎯 사거리 · 방향 · 전장 범위",
    items: [
      {
        title: "최소 사거리 (minRange · 1×1 공격 불가)",
        tag: "사거리",
        body: "체비쇼프 거리 기준입니다. 원거리 공격 기본값은 minRange=2로, 자신 주변 1×1(상하좌우+대각선 8칸)을 공격할 수 없습니다. DEV 제작소에서 0/1/2/...로 직접 수정할 수 있습니다.",
      },
      {
        title: "방향 제한 (directionMode)",
        tag: "조준 방향",
        body: "8dir(직선 4방향 + 대각선 4방향, 원거리 기본) · 4dir(직선 4방향만) · any(전방위 자유). 기본 공격과 스킬마다 각각 바꿀 수 있습니다.",
      },
      {
        title: "전장 범위 표시 색상 범례",
        tag: "시각화",
        body: "파란 점선: 이동 가능 / 빨간 칸: 사거리 내 공격·시전 가능 / 회색 빗금: 최소 사거리 불가(1×1 데드존) / 하늘색 점선: 발사체 비행 궤적 / 주황색 칸: 범위(AoE) 착탄 영역 / 🚀 숫자: 비행 중 투사체 반턴당 이동 속도.",
      },
      {
        title: "범위 형태 (aoeShape 4종)",
        tag: "범위 공격",
        body: "circle(원형) · line(직선) · cross(십자) · cone(부채꼴). 범위 발사체(aoe_projectile)에 마우스를 올리면 비행 궤적과 실제 착탄 지점 기준 폭발 범위가 동시에 표시됩니다.",
      },
    ],
  },
  {
    id: "mounts",
    label: "🚗 타이탄 · 탈것 · 스킬카드",
    items: [
      {
        title: "타이탄 탑승 불가",
        tag: "제약",
        body: "타이탄(titan), 탈것(vehicle), 전투 건물(building) 분류는 탈것 카드에 탑승할 수 없습니다.",
      },
      {
        title: "탈것 피격 분배 (100% / 50%)",
        tag: "피해 규칙",
        body: "탈것이 공격받으면 탈것 본체가 100% 피해를 받고, 안에 탑승 중인 모든 유닛에게도 해당 피해의 50%가 전이됩니다.",
      },
      {
        title: "탈것 일반공격 전용 + 탑승자 스킬 허용",
        tag: "조작 규칙",
        body: "탑승 중인 유닛은 자신의 일반 공격을 사용할 수 없고 [탈것의 일반 공격]만 쓸 수 있습니다. 대신 탈것을 선택하면 패널 아래에 탑승자 스킬 버튼이 표시되어 주인의 스킬은 탈것 위치 기준으로 발동할 수 있습니다.",
      },
      {
        title: "스탯 없는 종속 스킬카드",
        tag: "무적 소환체",
        body: "스킬카드 제작 시 HP/스탯 부여(hasStats)를 끄면 피해와 스턴을 받지 않는 유틸리티 전용 소환체로 작동합니다.",
      },
    ],
  },
  {
    id: "world",
    label: "🏰 메인 월드 · 건물 · 경제",
    items: [
      {
        title: "용어 정리 & 턴 정산 전용",
        tag: "기본",
        body: "월드맵의 시설·보급·병원은 [메인], 전장 유닛·건물은 [전투]를 앞에 붙입니다. 모든 건설, 자원 생산, 유지비, 병원 회복, 인구 식량은 실제 시간이 아닌 [한 턴 진행] 시에만 정산됩니다.",
      },
      {
        title: "신생 국가 기본 지급 & 숲 채집",
        tag: "초기화/자원",
        body: "신규 계정은 인구 500명, 식량 1000, 목재 100, 돌 100으로 시작합니다. 아무 건물이 없어도 숲 타일에 시민을 배치하면 턴마다 식량 +50을 수확합니다.",
      },
      {
        title: "일일 식량 · 출산 보너스 · 불만력 · 국가 전복",
        tag: "인구/위기",
        body: "턴마다 인구 1명당 식량 1개가 소모됩니다. 식량이 넉넉하면 초과 비율에 따라 출산량이 최대 +100% 늘고 불만력이 -1 안정됩니다. 부족하면 출산이 중단되고 불만력이 +1~+5 증가합니다. 불만력이 100(국가 전복)에 도달하면 5일차마다 무작위 아군 메인 창고 1곳이 불타 소실됩니다.",
      },
      {
        title: "메인 창고 & 메인 길 운송",
        tag: "물류",
        body: "메인 창고에 저장된 자원은 위치에 상관없이 전역 건설/소비에 쓰이지만, 적에게 점령되거나 국가 전복으로 불타면 내부 자원이 모두 사라집니다. 메인 길에 시민을 배치하면 인당 운반량만큼 인접 생산 시설(localStock)에서 창고로 매 턴 운송합니다.",
      },
      {
        title: "메인 병원 · 보급소 · 성벽 · 석궁 · 군대 티어",
        tag: "군사",
        body: "전장에서 죽은 카드는 전투 종료 후 가까운 메인 병원으로 이송되어 10턴 회복 후 복귀합니다. 메인 보급소/보급병 범위 내에서는 이동 제한이 해제됩니다. 군대 패널에서 티어 업그레이드로 메인 HP를 올리고 방어력 강화(석궁 피해 경감) 및 전투 카드를 배치할 수 있습니다.",
      },
    ],
  },
];

let modalEl = null;
let activeCatId = "combat";
let searchQuery = "";

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function ensureStyles() {
  if (document.getElementById("gg-guide-styles")) return;
  const style = document.createElement("style");
  style.id = "gg-guide-styles";
  style.textContent = `
    .gg-backdrop { position:fixed; inset:0; z-index:9999; background:rgba(3,7,18,0.78); display:flex; align-items:center; justify-content:center; padding:16px; backdrop-filter:blur(4px); }
    .gg-modal { width:min(960px, 100%); max-height:88vh; background:#0f172a; border:1px solid #334155; border-radius:14px; display:flex; flex-direction:column; color:#e2e8f0; box-shadow:0 24px 64px rgba(0,0,0,0.65); overflow:hidden; font-family:inherit; }
    .gg-head { display:flex; align-items:center; justify-content:space-between; gap:10px; padding:14px 18px; background:#111c33; border-bottom:1px solid #263449; flex-wrap:wrap; }
    .gg-head h3 { margin:0; font-size:18px; color:#f8fafc; }
    .gg-search { flex:1; min-width:190px; max-width:340px; padding:8px 12px; border-radius:8px; border:1px solid #334155; background:#0b1120; color:#f1f5f9; font-size:14px; }
    .gg-close { background:#1e293b; color:#f8fafc; border:1px solid #475569; border-radius:8px; padding:7px 14px; cursor:pointer; font-weight:700; }
    .gg-close:hover { background:#334155; }
    .gg-tabs { display:flex; flex-wrap:wrap; gap:6px; padding:10px 16px; background:#0d1424; border-bottom:1px solid #263449; }
    .gg-tab { background:#162033; color:#94a3b8; border:1px solid #2b3a55; border-radius:8px; padding:7px 12px; font-size:13px; font-weight:700; cursor:pointer; }
    .gg-tab.active { background:#0284c7; border-color:#38bdf8; color:#fff; }
    .gg-body { padding:14px 18px; overflow-y:auto; display:grid; grid-template-columns:repeat(auto-fill, minmax(270px, 1fr)); gap:12px; }
    .gg-card { background:#131d31; border:1px solid #28354b; border-radius:10px; padding:12px 14px; display:flex; flex-direction:column; gap:6px; }
    .gg-card-top { display:flex; align-items:flex-start; justify-content:space-between; gap:8px; }
    .gg-card-title { font-weight:800; font-size:14.5px; color:#f8fafc; line-height:1.35; }
    .gg-tag { font-size:11px; font-weight:700; color:#7dd3fc; background:#0c2d48; border:1px solid #0284c7; border-radius:999px; padding:2px 8px; white-space:nowrap; }
    .gg-card-body { font-size:13.2px; color:#cbd5e1; line-height:1.55; white-space:pre-line; }
    .gg-empty { grid-column:1 / -1; text-align:center; padding:32px; color:#94a3b8; }
  `;
  document.head.appendChild(style);
}

function renderModal() {
  if (!modalEl) return;
  const q = searchQuery.trim().toLowerCase();
  const tabsHtml = GUIDE_CATEGORIES.map(
    (c) =>
      `<button type="button" class="gg-tab ${!q && c.id === activeCatId ? "active" : ""}" data-gg-cat="${c.id}">${escapeHtml(c.label)}</button>`
  ).join("");

  let entries = [];
  if (q) {
    for (const c of GUIDE_CATEGORIES) {
      for (const it of c.items) {
        if (
          it.title.toLowerCase().includes(q) ||
          it.tag.toLowerCase().includes(q) ||
          it.body.toLowerCase().includes(q) ||
          c.label.toLowerCase().includes(q)
        ) {
          entries.push({ ...it, catLabel: c.label });
        }
      }
    }
  } else {
    const cat = GUIDE_CATEGORIES.find((c) => c.id === activeCatId) || GUIDE_CATEGORIES[0];
    entries = cat.items.map((it) => ({ ...it, catLabel: cat.label }));
  }

  const cardsHtml = entries.length
    ? entries
        .map(
          (it) => `
      <div class="gg-card">
        <div class="gg-card-top">
          <div class="gg-card-title">${escapeHtml(it.title)}</div>
          <span class="gg-tag">${escapeHtml(q ? it.catLabel : it.tag)}</span>
        </div>
        <div class="gg-card-body">${escapeHtml(it.body)}</div>
      </div>`
        )
        .join("")
    : `<div class="gg-empty">검색어("${escapeHtml(searchQuery)}")와 일치하는 항목이 없습니다.</div>`;

  const bodyEl = modalEl.querySelector("#gg-body");
  const tabsEl = modalEl.querySelector("#gg-tabs");
  if (tabsEl) tabsEl.innerHTML = tabsHtml;
  if (bodyEl) bodyEl.innerHTML = cardsHtml;

  tabsEl?.querySelectorAll("[data-gg-cat]").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeCatId = btn.getAttribute("data-gg-cat") || "combat";
      searchQuery = "";
      const inp = modalEl?.querySelector("#gg-search");
      if (inp) inp.value = "";
      renderModal();
    });
  });
}

function open(categoryId = null) {
  ensureStyles();
  if (categoryId && GUIDE_CATEGORIES.some((c) => c.id === categoryId)) {
    activeCatId = categoryId;
  }
  searchQuery = "";
  if (!modalEl) {
    modalEl = document.createElement("div");
    modalEl.className = "gg-backdrop";
    modalEl.innerHTML = `
      <div class="gg-modal" role="dialog" aria-modal="true" aria-label="제국 전술기 시스템 설명서">
        <div class="gg-head">
          <h3>📖 제국 전술기 시스템 설명서</h3>
          <input id="gg-search" class="gg-search" type="search" placeholder="기능·용어 검색 (예: 차징, 투사체, 창고, 탈것)" />
          <button type="button" id="gg-close" class="gg-close">닫기</button>
        </div>
        <div class="gg-tabs" id="gg-tabs"></div>
        <div class="gg-body" id="gg-body"></div>
      </div>
    `;
    modalEl.addEventListener("click", (ev) => {
      if (ev.target === modalEl) close();
    });
    modalEl.querySelector("#gg-close")?.addEventListener("click", close);
    modalEl.querySelector("#gg-search")?.addEventListener("input", (ev) => {
      searchQuery = String(ev.target.value || "");
      renderModal();
    });
    document.body.appendChild(modalEl);
  }
  modalEl.style.display = "flex";
  renderModal();
}

function close() {
  if (modalEl) {
    modalEl.style.display = "none";
  }
}

export const GameGuideAPI = {
  open,
  close,
  getCategories: () => GUIDE_CATEGORIES.map((c) => ({ id: c.id, label: c.label, count: c.items.length })),
};

if (typeof window !== "undefined") {
  window.GameGuideAPI = GameGuideAPI;
  const bindLobbyGuideBtn = () => {
    document.getElementById("btn-open-guide-lobby")?.addEventListener("click", () => open("combat"));
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bindLobbyGuideBtn);
  } else {
    bindLobbyGuideBtn();
  }
}

export default GameGuideAPI;
