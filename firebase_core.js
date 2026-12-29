/**
 * ============================================================================
 * [1단계 코어 엔진] firebase_core.js (v3 스키마 확장판)
 * - Firebase Realtime Database v10+ (ES Module CDN)
 * - 버전 체크 & 강제 업데이트 배너 (APP_VERSION / isOutdated)
 * - 재귀적 Deep Merge & 스키마 자동 마이그레이션 (SCHEMA_VERSION = 3)
 * - 닉네임 + 4자리 PIN (SHA-256 해시) 로그인 및 세션 유지
 * - 안전한 DEV 인증 (SHA-256 해시 검증, 평문 비밀번호 미포함)
 * - 서버 타임스탬프(.info/serverTimeOffset) 기반 오프라인 시간 정산 엔진
 * - 3~8번 모듈(world_map, pop_building, naval_army, combat_system,
 *   economy_market, dev_studio) 공용 DB/이벤트/시너지/플러그인 코어 API
 * ============================================================================
 */

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getDatabase,
  ref,
  get,
  set,
  update,
  onValue,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";

/* ============================================================================
 * [Firebase 프로젝트 설정 - 원본 보존]
 * ============================================================================ */
const firebaseConfig = {
  apiKey: "AIzaSyB5V-J_12MPpwvc7cTOcxQD1GjkmQWpw6Y",
  authDomain: "livecardgameyea.firebaseapp.com",
  databaseURL: "https://livecardgameyea-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "livecardgameyea",
  storageBucket: "livecardgameyea.firebasestorage.app",
  messagingSenderId: "538359991827",
  appId: "1:538359991827:web:ddfa316d67b559ad0fb9e6",
  measurementId: "G-VFPZLXGW52"
};

/* ============================================================================
 * 1. 버전 및 핵심 상수 선언
 * ============================================================================ */
export const APP_VERSION = "1.0.0";
export const SCHEMA_VERSION = 3;

// 오프라인 누적 정산 최대 한도 (초 단위, 기본 7일 = 604800초)
const MAX_OFFLINE_SECONDS = 7 * 24 * 60 * 60;

// 로컬 스토리지 세션 키
const STORAGE_SESSION_KEY = "empire_tbs_session_v1";
const STORAGE_DEV_KEY = "empire_tbs_dev_v1";

/**
 * DEV 계정 인증 정보 (평문 비밀번호를 코드에 절대 작성하지 않음)
 * - ID: "los"
 * - PW 해시: Web Crypto API SHA-256 사전 계산값
 */
const DEV_ADMIN_ID = "los";
const DEV_ADMIN_PW_SHA256 = "03ac674216f3e15c761ee1a5e255f067953623c8b388b4459e13f978d7c846f4";

/**
 * 표준 내부 이벤트 버스 이벤트명 목록 (3~8번 모듈 연동 기준)
 * - "player:updated"  : 플레이어 상태가 로드/정산/패치되었을 때 ({ player, patch })
 * - "turn:advance"    : 1일차(1턴) 진행 시 ({ turn, player })
 * - "combat:request"  : 월드맵 교전 등으로 전술 전투 진입 요청 시 ({ roomId, attacker, defender, tile })
 * - "combat:finished" : 전술 전투 종료 및 결과 확정 시 ({ roomId, result, win })
 * - "synergy:recalc"  : 건물 배치/점령/철거로 인접 시너지 재계산 필요 시 ({ buildings, results })
 * - "tab:changed"     : 하단 탭 전환 시 ({ tabId, prevTab })
 */
export const CORE_EVENTS = Object.freeze({
  PLAYER_UPDATED: "player:updated",
  TURN_ADVANCE: "turn:advance",
  COMBAT_REQUEST: "combat:request",
  COMBAT_FINISHED: "combat:finished",
  SYNERGY_RECALC: "synergy:recalc",
  TAB_CHANGED: "tab:changed"
});

/* ============================================================================
 * 2. 유저 데이터 기본 템플릿 (Deep Merge 기준, SCHEMA_VERSION = 3)
 * - Firebase 보안 규칙 필수 필드 유지:
 *   schemaVersion, auth.pinHash(64자 불변), profile, resources(gold>=0, food_t1>=0), lastSyncedAt
 * ============================================================================ */
export const DEFAULT_PLAYER_DATA = {
  schemaVersion: SCHEMA_VERSION,
  auth: {
    pinHash: "",
    createdAt: 0
  },
  profile: {
    nickname: "",
    kingdomName: "",
    bannerColor: "#d4a63a",
    level: 1,
    exp: 0,
    winCount: 0,
    lossCount: 0
  },
  // 1) 기본 자원 (보안 규칙 호환: gold >= 0, food_t1 >= 0)
  resources: {
    gold: 500,
    food_t1: 1000,
    materials: {}
  },
  // 1-2) 확장 재료 (기본 지급: 나무 100, 돌 100)
  materials: {
    wood: 100,
    stone: 100,
    iron: 20,
    clay: 0,
    copper: 0,
    tactical_crystal: 0,
    rad_core: 0,
    ancient_relic: 0
  },
  // 2) 인구 및 성장 (기본 신생 국가 인구 500, 불만력 0~100)
  population: {
    total: 500,
    available: 500,
    infants: [], // 예: [{ count: 5, daysLeft: 5 }]
    assignedToBuildings: 0,
    inScouts: 0,
    inArmies: 0,
    unrest: 0,
    revoltTurnCounter: 0
  },
  // 3) 대형 월드맵 상태 (48x30, 1일=1턴)
  world: {
    turn: 1,
    mapSize: { width: 48, height: 30 },
    homeTile: "4,4",
    exploredTiles: {}, // { "x,y": true }
    ownedTiles: { "4,4": true }, // 점거/건설로 획득한 영토
    tileCitizens: {}, // 칸별 주둔 시민 수 (신규 생성 시에만 초기 500명 시드)
    scouts: [], // [{ id, name, x, y, manpower, foodUpkeep, visionRadius, movedThisTurn }]
    relicsCollected: {}
  },
  // 4) 건물 및 인접 시너지 대비
  // 키 "x,y" -> { id, type, name, owner, x, y, workers, requiredWorkers, categoryTags: [], level: 1, synergyBuffs: [] }
  buildings: {},
  // 5) 선박/함대
  // [{ id, type, name, x, y, hp, maxHp, capacity, cargoCitizens, cargoArmyId, movedThisTurn }]
  ships: [],
  // 6) 군대 편성
  // [{ id, name, x, y, manpower, minWarManpower, trainingDaysLeft, isTrained, cards: [], isEmbarked, shipId, movedThisTurn }]
  armies: [],
  // 7) 고용 카드 & PNG 스킨
  // [{ uid, templateId, name, grade, imageUrl: "", isPixelArt: false, stats: { atk, def, hp, speed }, assignedArmyId: null, ruleBlocks: [] }]
  cards: [],
  // 8) 전투 분리 상태
  combat: {
    activeRoomId: null,
    inCombat: false,
    lastResult: null
  },
  // 기존 호환 필드 유지
  worldTurn: 1,
  worldUnits: [
    {
      id: "scout",
      name: "정찰대",
      icon: "🧭",
      x: 2,
      y: 6,
      ap: 6,
      maxAp: 6,
      hp: 100,
      maxHp: 100,
      fatigue: 0,
      gatherMult: 1.0,
      radResist: 0
    },
    {
      id: "gatherer",
      name: "채집단",
      icon: "⛏️",
      x: 3,
      y: 7,
      ap: 4,
      maxAp: 4,
      hp: 100,
      maxHp: 100,
      fatigue: 0,
      gatherMult: 1.5,
      radResist: 0
    },
    {
      id: "guard",
      name: "수비대",
      icon: "🛡️",
      x: 2,
      y: 8,
      ap: 5,
      maxAp: 5,
      hp: 120,
      maxHp: 120,
      fatigue: 0,
      gatherMult: 1.0,
      radResist: 0.5
    }
  ],
  medicalBay: [],
  worldRelics: {},
  productionRates: {
    goldPerSec: 0,
    food_t1PerSec: 0
  },
  units: {},
  contracts: {},
  inventory: {},
  lastSyncedAt: 0
};

/* ============================================================================
 * 3. 전역 상태, 이벤트 버스, 시너지 훅, 모듈 레지스트리
 * ============================================================================ */
export const state = {
  isFirebaseConfigured: false,
  isConnected: false,
  isOutdated: false,
  latestVersion: APP_VERSION,
  serverTimeOffset: 0,
  nickname: null,
  player: null,
  isDev: false,
  activeTab: "kingdom",
  lastElapsedSeconds: 0,
  mountedModules: new Map()
};

let app = null;
let db = null;
let liveTickTimer = null;
let lastLocalTickMs = Date.now();

// 내부 이벤트 버스 저장소: Map<eventName, Set<handler>>
const eventListeners = new Map();

// 인접 시너지 평가 훅 저장소: Array<(buildingsMap, core) => object|array|void>
const synergyHooks = [];

/* ============================================================================
 * 4. 유틸리티 함수 (암호화, 버전 비교, Deep Merge, 시간 포맷)
 * ============================================================================ */

/**
 * SHA-256 해시 계산 (Web Crypto API 사용)
 */
export async function sha256Hex(plainText) {
  if (!window.crypto || !window.crypto.subtle) {
    throw new Error("Web Crypto API를 사용할 수 없는 환경입니다. HTTPS 또는 localhost에서 실행해주세요.");
  }
  const encoder = new TextEncoder();
  const data = encoder.encode(plainText);
  const hashBuffer = await window.crypto.subtle.digest("SHA-256", data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Semantic Version 비교 (a < b 이면 -1, a === b 이면 0, a > b 이면 1)
 */
export function compareVersions(vA, vB) {
  const partsA = String(vA || "0.0.0").split(".").map((n) => parseInt(n, 10) || 0);
  const partsB = String(vB || "0.0.0").split(".").map((n) => parseInt(n, 10) || 0);
  const len = Math.max(partsA.length, partsB.length);
  for (let i = 0; i < len; i++) {
    const a = partsA[i] || 0;
    const b = partsB[i] || 0;
    if (a < b) return -1;
    if (a > b) return 1;
  }
  return 0;
}

/**
 * 순수 객체 판별 (배열/null 제외)
 */
function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * 깊은 복사 (템플릿 오염 방지)
 */
function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

/**
 * 재귀적 깊은 병합 (Deep Merge)
 * - template의 누락된 신규 필드는 추가하고,
 * - existingData에 이미 존재하는 유저의 값과 커스텀 키는 절대 초기화하지 않고 보존합니다.
 */
export function deepMergeWithTemplate(template, existingData) {
  let changed = false;

  if (!isPlainObject(template)) {
    return {
      merged: existingData !== undefined ? existingData : deepClone(template),
      changed: existingData === undefined
    };
  }

  const base = isPlainObject(existingData) ? deepClone(existingData) : {};
  if (!isPlainObject(existingData)) {
    changed = true;
  }

  for (const key of Object.keys(template)) {
    const tplVal = template[key];
    const curVal = base[key];

    if (curVal === undefined || curVal === null) {
      base[key] = isPlainObject(tplVal) || Array.isArray(tplVal) ? deepClone(tplVal) : tplVal;
      changed = true;
    } else if (isPlainObject(tplVal) && isPlainObject(curVal)) {
      const sub = deepMergeWithTemplate(tplVal, curVal);
      base[key] = sub.merged;
      if (sub.changed) changed = true;
    }
    // 원시값 또는 배열이 이미 존재하면 기존 유저 데이터를 그대로 유지
  }

  return { merged: base, changed };
}

/**
 * Firebase 슬래시 경로 패치("resources/gold") 및 일반 키 패치를 로컬 객체에 안전 반영
 */
function applyPatchToLocalObject(target, patchObject) {
  if (!isPlainObject(target) || !isPlainObject(patchObject)) return;

  for (const [rawKey, value] of Object.entries(patchObject)) {
    if (rawKey.includes("/")) {
      const segments = rawKey.split("/").filter(Boolean);
      if (segments.length === 0) continue;
      let cursor = target;
      for (let i = 0; i < segments.length - 1; i++) {
        const seg = segments[i];
        if (!isPlainObject(cursor[seg])) {
          cursor[seg] = {};
        }
        cursor = cursor[seg];
      }
      const lastSeg = segments[segments.length - 1];
      cursor[lastSeg] = value === undefined ? null : deepClone(value);
    } else {
      target[rawKey] = value === undefined ? null : deepClone(value);
    }
  }
}

/**
 * 보안 규칙 준수 보정 (gold >= 0, food_t1 >= 0)
 */
function clampCoreResources(playerObj) {
  if (!playerObj || !playerObj.resources) return;
  const gold = Number(playerObj.resources.gold);
  const food = Number(playerObj.resources.food_t1);
  playerObj.resources.gold = Number.isFinite(gold) ? Math.max(0, gold) : 0;
  playerObj.resources.food_t1 = Number.isFinite(food) ? Math.max(0, food) : 0;
}

/**
 * 서버 기준 현재 시각(ms) 계산 (클라이언트 시계 조작 방지)
 */
export function getServerNow() {
  return Date.now() + state.serverTimeOffset;
}

/**
 * 경과 초를 읽기 쉬운 한국어 문자열로 변환
 */
function formatElapsedKorean(totalSeconds) {
  const sec = Math.floor(totalSeconds);
  if (sec < 60) return `${sec}초`;
  const days = Math.floor(sec / 86400);
  const hours = Math.floor((sec % 86400) / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const remSec = sec % 60;

  const parts = [];
  if (days > 0) parts.push(`${days}일`);
  if (hours > 0) parts.push(`${hours}시간`);
  if (mins > 0) parts.push(`${mins}분`);
  if (days === 0 && hours === 0 && remSec > 0) parts.push(`${remSec}초`);
  return parts.join(" ");
}

/**
 * 타임스탬프(ms)를 HH:MM:SS 형태로 포맷
 */
function formatTimeHMS(ms) {
  if (!ms) return "--:--:--";
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/**
 * 숫자 천 단위 콤마 포맷
 */
function formatNumber(num) {
  return Math.floor(Number(num) || 0).toLocaleString("ko-KR");
}

/* ============================================================================
 * 5. 내부 이벤트 버스 & 인접 시너지 확장 훅
 * ============================================================================ */

/**
 * 이벤트 구독 (반환된 함수를 호출하면 구독 해제)
 */
export function on(eventName, handler) {
  if (typeof eventName !== "string" || typeof handler !== "function") {
    return () => {};
  }
  if (!eventListeners.has(eventName)) {
    eventListeners.set(eventName, new Set());
  }
  eventListeners.get(eventName).add(handler);
  return () => off(eventName, handler);
}

/**
 * 이벤트 구독 해제
 */
export function off(eventName, handler) {
  const setRef = eventListeners.get(eventName);
  if (!setRef) return;
  setRef.delete(handler);
  if (setRef.size === 0) {
    eventListeners.delete(eventName);
  }
}

/**
 * 이벤트 발행
 */
export function emit(eventName, payload) {
  const setRef = eventListeners.get(eventName);
  if (!setRef || setRef.size === 0) return;
  for (const handler of Array.from(setRef)) {
    try {
      handler(payload);
    } catch (err) {
      console.error(`[GameCore Event Error: ${eventName}]`, err);
    }
  }
}

/**
 * 건물 인접 시너지(패시브 히든 버프) 계산 훅 등록
 * @param {(buildingsMap: Record<string, any>, core: typeof GameCore) => any} fn
 * @returns {() => void} 훅 해제 함수
 */
export function registerSynergyHook(fn) {
  if (typeof fn !== "function") {
    console.warn("[GameCore] registerSynergyHook에는 함수를 전달해야 합니다.");
    return () => {};
  }
  if (!synergyHooks.includes(fn)) {
    synergyHooks.push(fn);
  }
  return () => {
    const idx = synergyHooks.indexOf(fn);
    if (idx !== -1) synergyHooks.splice(idx, 1);
  };
}

/**
 * 등록된 모든 시너지 훅을 실행하여 건물별 패시브 히든 버프를 통합 계산
 * - 훅 반환 형식 지원:
 *   1) { "x,y": [buffObj, ...] } 형태의 타일별 버프 맵
 *   2) [{ tileKey: "x,y", ...buff }] 형태의 배열
 * @param {Record<string, any>} [buildingsMap] 미전달 시 현재 플레이어의 buildings 사용
 * @returns {{ byTile: Record<string, any[]>, allBuffs: any[], hookCount: number }}
 */
export function evaluateSynergies(buildingsMap = state.player?.buildings || {}, shouldEmit = false) {
  const safeMap = isPlainObject(buildingsMap) ? buildingsMap : {};
  const byTile = {};
  const allBuffs = [];

  for (const tileKey of Object.keys(safeMap)) {
    byTile[tileKey] = [];
  }

  for (const hook of synergyHooks) {
    try {
      const result = hook(safeMap, GameCore);
      if (!result) continue;

      if (Array.isArray(result)) {
        for (const buff of result) {
          if (!buff) continue;
          allBuffs.push(buff);
          const tk = buff.tileKey || (buff.x !== undefined && buff.y !== undefined ? `${buff.x},${buff.y}` : null);
          if (tk) {
            if (!byTile[tk]) byTile[tk] = [];
            byTile[tk].push(buff);
          }
        }
      } else if (isPlainObject(result)) {
        for (const [tileKey, buffs] of Object.entries(result)) {
          const list = Array.isArray(buffs) ? buffs : [buffs];
          if (!byTile[tileKey]) byTile[tileKey] = [];
          for (const b of list) {
            if (!b) continue;
            byTile[tileKey].push(b);
            allBuffs.push({ tileKey, ...b });
          }
        }
      }
    } catch (err) {
      console.error("[GameCore Synergy Hook Error]", err);
    }
  }

  const output = {
    byTile,
    allBuffs,
    hookCount: synergyHooks.length
  };

  if (shouldEmit) {
    emit(CORE_EVENTS.SYNERGY_RECALC, { buildings: safeMap, results: output });
  }
  return output;
}

/* ============================================================================
 * 6. UI 헬퍼 & 토스트 알림
 * ============================================================================ */
const DOM = {
  outdatedBanner: document.getElementById("outdated-banner"),
  outdatedDetail: document.getElementById("outdated-version-detail"),
  btnForceReload: document.getElementById("btn-force-reload"),
  toastContainer: document.getElementById("toast-container"),

  authScreen: document.getElementById("auth-screen"),
  authAppVersion: document.getElementById("auth-app-version"),
  authDbStatus: document.getElementById("auth-db-status"),
  loginForm: document.getElementById("login-form"),
  inputNickname: document.getElementById("input-nickname"),
  inputPin: document.getElementById("input-pin"),
  btnLoginSubmit: document.getElementById("btn-login-submit"),
  btnOpenDevFromAuth: document.getElementById("btn-open-dev-from-auth"),

  mainShell: document.getElementById("main-shell"),
  headerConnDot: document.getElementById("header-conn-dot"),
  headerKingdomName: document.getElementById("header-kingdom-name"),
  headerNickname: document.getElementById("header-nickname"),
  headerVersion: document.getElementById("header-version"),
  headerDevBadge: document.getElementById("header-dev-badge"),
  btnOpenDevFromLobby: document.getElementById("btn-open-dev-from-lobby"),
  btnLogout: document.getElementById("btn-logout"),

  syncStatusLabel: document.getElementById("sync-status-label"),
  resFoodT1: document.getElementById("res-food-t1"),
  rateFoodT1: document.getElementById("rate-food-t1"),
  resGold: document.getElementById("res-gold"),
  rateGold: document.getElementById("rate-gold"),

  infoServerTime: document.getElementById("info-server-time"),
  infoLastSync: document.getElementById("info-last-sync"),
  infoLastElapsed: document.getElementById("info-last-elapsed"),
  infoSchemaVersion: document.getElementById("info-schema-version"),
  infoOutdatedFlag: document.getElementById("info-outdated-flag"),
  infoPlayerRecord: document.getElementById("info-player-record"),
  infoMountedModules: document.getElementById("info-mounted-modules"),
  btnManualSync: document.getElementById("btn-manual-sync"),

  tacticalOutdatedLock: document.getElementById("tactical-outdated-lock"),
  navButtons: document.querySelectorAll(".nav-btn"),
  navBtnDev: document.getElementById("nav-btn-dev"),
  tabPanels: document.querySelectorAll(".tab-panel"),

  devModal: document.getElementById("dev-modal"),
  devLoginForm: document.getElementById("dev-login-form"),
  inputDevId: document.getElementById("input-dev-id"),
  inputDevPw: document.getElementById("input-dev-pw"),
  btnCloseDevModal: document.getElementById("btn-close-dev-modal"),
  btnCancelDevModal: document.getElementById("btn-cancel-dev-modal"),
  btnDevRevoke: document.getElementById("btn-dev-revoke")
};

export function showToast(message, type = "info", durationMs = 3600) {
  if (!DOM.toastContainer) {
    console.log(`[Toast:${type}] ${message}`);
    return;
  }
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = message;
  DOM.toastContainer.appendChild(el);

  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transition = "opacity 0.25s ease";
    setTimeout(() => el.remove(), 260);
  }, durationMs);
}

/* ============================================================================
 * 7. Firebase 초기화 & 서버 시간 오프셋 / 버전 체크
 * ============================================================================ */
function initFirebase() {
  const isPlaceholder =
    !firebaseConfig.apiKey ||
    firebaseConfig.apiKey === "YOUR_API_KEY" ||
    !firebaseConfig.databaseURL ||
    firebaseConfig.databaseURL.includes("YOUR_PROJECT_ID");

  if (isPlaceholder) {
    state.isFirebaseConfigured = false;
    updateConnectionUI(false);
    showToast("firebase_core.js 상단에 본인 Firebase 설정값을 입력해주세요.", "warn", 6000);
    return false;
  }

  try {
    app = initializeApp(firebaseConfig);
    db = getDatabase(app);
    state.isFirebaseConfigured = true;

    // 1) 실시간 연결 상태 감시 (.info/connected)
    onValue(ref(db, ".info/connected"), (snap) => {
      state.isConnected = snap.val() === true;
      updateConnectionUI(state.isConnected);
    });

    // 2) 서버 시간 오프셋 감시 (.info/serverTimeOffset)
    onValue(ref(db, ".info/serverTimeOffset"), (snap) => {
      state.serverTimeOffset = Number(snap.val()) || 0;
    });

    // 3) 시스템 최신 버전 실시간 감시 (system/latestVersion)
    watchSystemVersion();
    return true;
  } catch (err) {
    console.error("[Firebase 초기화 오류]", err);
    showToast(`Firebase 연결 실패: ${err.message}`, "error", 5000);
    return false;
  }
}

function updateConnectionUI(isOnline) {
  const cls = isOnline ? "online" : "offline";
  if (DOM.authDbStatus) DOM.authDbStatus.className = `status-dot ${cls}`;
  if (DOM.headerConnDot) DOM.headerConnDot.className = `status-dot ${cls}`;
}

/**
 * system/latestVersion 감시 및 최초 초기화
 */
async function watchSystemVersion() {
  const verRef = ref(db, "system/latestVersion");

  try {
    const snap = await get(verRef);
    if (!snap.exists()) {
      await set(verRef, APP_VERSION);
    }
  } catch (err) {
    console.warn("[버전 초기화 경고]", err);
  }

  onValue(verRef, (snap) => {
    const latest = snap.val() || APP_VERSION;
    state.latestVersion = latest;
    state.isOutdated = compareVersions(APP_VERSION, latest) < 0;
    renderVersionStatus();
  });
}

function renderVersionStatus() {
  if (DOM.authAppVersion) DOM.authAppVersion.textContent = `v${APP_VERSION}`;
  if (DOM.headerVersion) DOM.headerVersion.textContent = `v${APP_VERSION}`;

  if (state.isOutdated) {
    if (DOM.outdatedDetail) {
      DOM.outdatedDetail.textContent = `현재 v${APP_VERSION} / 최신 v${state.latestVersion} — 새로고침 후 멀티플레이 입장이 가능합니다.`;
    }
    DOM.outdatedBanner?.classList.remove("hidden");
    DOM.tacticalOutdatedLock?.classList.remove("hidden");
    if (DOM.infoOutdatedFlag) {
      DOM.infoOutdatedFlag.textContent = `구버전 (최신 v${state.latestVersion})`;
      DOM.infoOutdatedFlag.className = "badge badge-danger";
    }
  } else {
    DOM.outdatedBanner?.classList.add("hidden");
    DOM.tacticalOutdatedLock?.classList.add("hidden");
    if (DOM.infoOutdatedFlag) {
      DOM.infoOutdatedFlag.textContent = `최신 (v${APP_VERSION})`;
      DOM.infoOutdatedFlag.className = "badge badge-ok";
    }
  }
}

/* ============================================================================
 * 8. 공유 DB 노드 공용 API (world, catalog, market, rooms 등)
 * ============================================================================ */
function ensureDbReady() {
  if (!db) {
    throw new Error("Firebase Database가 아직 초기화되지 않았습니다.");
  }
}

function normalizeNodePath(path) {
  const cleaned = String(path || "").replace(/^\/+|\/+$/g, "");
  if (!cleaned) throw new Error("유효한 DB 노드 경로가 필요합니다.");
  return cleaned;
}

/**
 * 공유 노드 1회 읽기 (예: "world/buildings", "catalog/cards", "market/listings")
 */
export async function readNode(path) {
  ensureDbReady();
  const snap = await get(ref(db, normalizeNodePath(path)));
  return snap.exists() ? snap.val() : null;
}

/**
 * 공유 노드 전체 쓰기
 */
export async function writeNode(path, data) {
  ensureDbReady();
  await set(ref(db, normalizeNodePath(path)), data);
  return data;
}

/**
 * 공유 노드 부분 업데이트
 */
export async function updateNode(path, patch) {
  ensureDbReady();
  if (!isPlainObject(patch)) {
    throw new Error("updateNode의 patch는 객체여야 합니다.");
  }
  await update(ref(db, normalizeNodePath(path)), patch);
  return patch;
}

/**
 * 공유 노드 실시간 구독 (구독 해제 함수 반환)
 */
export function subscribeNode(path, callback) {
  ensureDbReady();
  if (typeof callback !== "function") {
    throw new Error("subscribeNode의 callback은 함수여야 합니다.");
  }
  const nodeRef = ref(db, normalizeNodePath(path));
  const unsubscribe = onValue(
    nodeRef,
    (snap) => {
      callback(snap.exists() ? snap.val() : null, snap);
    },
    (err) => {
      console.error(`[GameCore subscribeNode Error: ${path}]`, err);
    }
  );
  return unsubscribe;
}

/* ============================================================================
 * 9. 오프라인 시간 경과 정산 엔진, 자동 마이그레이션 & 플레이어 API
 * ============================================================================ */

/**
 * 현재 로그인한 플레이어 상태 반환
 */
export function getPlayer() {
  return state.player;
}

/**
 * 현재 플레이어의 전쟁 승률(0~1) 반환
 * - profile.winCount / (profile.winCount + profile.lossCount)
 * - 전적이 0전인 경우 0 반환
 */
export function getWinRate() {
  const profile = state.player?.profile;
  if (!profile) return 0;
  const wins = Math.max(0, Number(profile.winCount) || 0);
  const losses = Math.max(0, Number(profile.lossCount) || 0);
  const total = wins + losses;
  if (total === 0) return 0;
  return Number((wins / total).toFixed(4));
}

/**
 * DB에서 불러온 플레이어 데이터를 Deep Merge + 스키마 마이그레이션 + 오프라인 자원 정산까지
 * 한 번에 처리하여 DB에 반영합니다.
 */
async function hydrateAndSettlePlayer(nickname, rawData, isNewAccount = false) {
  // 1) Deep Merge 수행
  const { merged, changed } = deepMergeWithTemplate(DEFAULT_PLAYER_DATA, rawData);
  const prevSchema = Number(rawData?.schemaVersion) || 0;
  let needsDbWrite = changed || prevSchema < SCHEMA_VERSION || isNewAccount;

  if (prevSchema < SCHEMA_VERSION) {
    merged.schemaVersion = SCHEMA_VERSION;
    if (!isNewAccount) {
      showToast(`데이터 스키마가 v${SCHEMA_VERSION}로 자동 업데이트되었습니다.`, "info");
    }
  }

  // 기본 프로필 보정
  if (!merged.profile.nickname) merged.profile.nickname = nickname;
  if (!merged.profile.kingdomName) merged.profile.kingdomName = `${nickname}의 제국`;

  // 신규 계정 최초 생성 시에만 본진에 초기 시민 500명 배치 (기존 계정의 영토 이동/점거 후 재지급 방지)
  if (isNewAccount) {
    const home = merged.world.homeTile || "4,4";
    merged.world.tileCitizens = { [home]: 500 };
    merged.population.total = 500;
    merged.population.available = 500;
    needsDbWrite = true;
  }

  // 기존 worldTurn -> world.turn 자연 이관 (신규 v3 마이그레이션 보조)
  if (prevSchema < 3 && Number(rawData?.worldTurn) > 1 && merged.world.turn === 1) {
    merged.world.turn = Number(rawData.worldTurn);
    needsDbWrite = true;
  }

  // 자원 음수 방지 (보안 규칙 호환)
  clampCoreResources(merged);

  // 2) 오프라인 시간 경과 정산
  const nowServer = getServerNow();
  const lastSynced = Number(merged.lastSyncedAt) || 0;
  let elapsedSec = 0;
  let gainedFood = 0;
  let gainedGold = 0;

  if (!isNewAccount && lastSynced > 0 && nowServer > lastSynced) {
    const rawElapsed = (nowServer - lastSynced) / 1000;
    elapsedSec = Math.min(rawElapsed, MAX_OFFLINE_SECONDS);
    // 실제 시간 경과가 아닌 턴(turn:advance) 단위로만 자원/건설/회복을 정산합니다.
    gainedFood = 0;
    gainedGold = 0;
    if (elapsedSec >= 1) {
      needsDbWrite = true;
    }
  }

  state.lastElapsedSeconds = elapsedSec;

  // 3) DB에 정산 결과 및 serverTimestamp() 저장
  if (needsDbWrite) {
    const payload = deepClone(merged);
    payload.lastSyncedAt = serverTimestamp();
    await set(ref(db, `players/${nickname}`), payload);

    // 로컬 상태에는 즉시 계산된 서버 기준 시각 반영
    merged.lastSyncedAt = nowServer;
  }

  state.nickname = nickname;
  state.player = merged;
  lastLocalTickMs = Date.now();

  emit(CORE_EVENTS.PLAYER_UPDATED, { player: state.player, patch: null });

  // 4) 오프라인 정산 알림 토스트 표시 (1초 이상 경과 시)
  if (!isNewAccount && elapsedSec >= 1) {
    const elapsedText = formatElapsedKorean(elapsedSec);
    const foodInt = Math.floor(gainedFood);
    const goldInt = Math.floor(gainedGold);
    showToast(
      `오프라인 동안 ${elapsedText} 경과! 식량 +${foodInt.toLocaleString()}, 황금 +${goldInt.toLocaleString()} 정산 완료`,
      "success",
      5000
    );
  }

  return merged;
}

/**
 * 수동 동기화 및 현재까지 누적된 자원 즉시 서버 정산
 */
export async function syncPlayerResources(showNotice = true) {
  if (!state.isFirebaseConfigured || !state.nickname || !state.player) return;

  try {
    if (DOM.syncStatusLabel) DOM.syncStatusLabel.textContent = "동기화 중...";
    const playerRef = ref(db, `players/${state.nickname}`);
    const snap = await get(playerRef);
    if (!snap.exists()) {
      showToast("플레이어 데이터를 찾을 수 없습니다.", "error");
      return;
    }

    await hydrateAndSettlePlayer(state.nickname, snap.val(), false);
    renderLobbyUI();
    if (DOM.syncStatusLabel) DOM.syncStatusLabel.textContent = "서버 동기화 완료";

    if (showNotice && state.lastElapsedSeconds < 1) {
      showToast("최신 상태로 서버에 동기화되었습니다.", "info");
    }
  } catch (err) {
    console.error("[정산 동기화 오류]", err);
    if (DOM.syncStatusLabel) DOM.syncStatusLabel.textContent = "동기화 오류";
    showToast(`동기화 실패: ${err.message}`, "error");
  }
}

/**
 * 플레이어 일부 필드만 안전하게 패치 저장 + 로컬 상태 반영 + UI 갱신 이벤트 발행
 * - 보안 규칙 보호: auth.pinHash 덮어쓰기 방지, resources 음수 방지
 */
export async function savePlayerPatch(patchObject) {
  if (!state.nickname || !db) throw new Error("로그인된 플레이어가 없습니다.");
  if (!isPlainObject(patchObject)) throw new Error("patchObject는 객체여야 합니다.");

  const safePatch = deepClone(patchObject);
  // 보안 규칙: pinHash 불변 보호
  delete safePatch.auth;
  delete safePatch["auth/pinHash"];

  if (safePatch.resources) {
    if (safePatch.resources.gold !== undefined) {
      safePatch.resources.gold = Math.max(0, Number(safePatch.resources.gold) || 0);
    }
    if (safePatch.resources.food_t1 !== undefined) {
      safePatch.resources.food_t1 = Math.max(0, Number(safePatch.resources.food_t1) || 0);
    }
  }
  if (safePatch["resources/gold"] !== undefined) {
    safePatch["resources/gold"] = Math.max(0, Number(safePatch["resources/gold"]) || 0);
  }
  if (safePatch["resources/food_t1"] !== undefined) {
    safePatch["resources/food_t1"] = Math.max(0, Number(safePatch["resources/food_t1"]) || 0);
  }

  const payload = {
    ...safePatch,
    lastSyncedAt: serverTimestamp()
  };

  await update(ref(db, `players/${state.nickname}`), payload);

  // 로컬 state.player 즉시 동기화
  if (state.player) {
    applyPatchToLocalObject(state.player, safePatch);
    clampCoreResources(state.player);
    state.player.lastSyncedAt = getServerNow();
  }

  renderLobbyUI();
  emit(CORE_EVENTS.PLAYER_UPDATED, { player: state.player, patch: safePatch });
  return state.player;
}

/* ============================================================================
 * 10. 닉네임 + 4자리 PIN 로그인 / 신규 생성 / 자동 재접속
 * ============================================================================ */
function validateNickname(nickname) {
  const regex = /^[가-힣a-zA-Z0-9_]{2,16}$/;
  return regex.test(nickname);
}

function validatePin(pin) {
  return /^\d{4}$/.test(pin);
}

async function loginOrRegister(nickname, pin, precomputedPinHash = null) {
  if (!state.isFirebaseConfigured) {
    showToast("먼저 firebase_core.js에 Firebase 설정을 입력해주세요.", "error");
    return false;
  }

  const cleanNick = nickname.trim();
  if (!validateNickname(cleanNick)) {
    showToast("닉네임은 2~16자의 한글, 영문, 숫자, 밑줄(_)만 가능합니다.", "warn");
    return false;
  }

  let pinHash = precomputedPinHash;
  if (!pinHash) {
    if (!validatePin(pin)) {
      showToast("PIN은 정확히 4자리 숫자로 입력해주세요.", "warn");
      return false;
    }
    pinHash = await sha256Hex(`${cleanNick}:${pin}`);
  }

  if (DOM.btnLoginSubmit) {
    DOM.btnLoginSubmit.disabled = true;
    DOM.btnLoginSubmit.textContent = "서버 접속 중...";
  }

  try {
    const playerRef = ref(db, `players/${cleanNick}`);
    const snap = await get(playerRef);

    if (!snap.exists()) {
      // 신규 국가 창설
      const newPlayer = deepClone(DEFAULT_PLAYER_DATA);
      newPlayer.auth.pinHash = pinHash;
      newPlayer.auth.createdAt = getServerNow();
      newPlayer.profile.nickname = cleanNick;
      newPlayer.profile.kingdomName = `${cleanNick}의 제국`;

      await hydrateAndSettlePlayer(cleanNick, newPlayer, true);
      showToast(`신규 국가 [${cleanNick}의 제국]이 창설되었습니다!`, "success");
    } else {
      // 기존 유저 PIN 검증
      const existing = snap.val();
      const savedHash = existing?.auth?.pinHash;
      if (!savedHash || savedHash !== pinHash) {
        showToast("이미 존재하는 닉네임이며 PIN이 일치하지 않습니다.", "error");
        return false;
      }

      await hydrateAndSettlePlayer(cleanNick, existing, false);
      showToast(`${cleanNick} 군주님, 환영합니다!`, "info");
    }

    // 자동 재접속 세션 저장
    localStorage.setItem(
      STORAGE_SESSION_KEY,
      JSON.stringify({ nickname: cleanNick, pinHash })
    );

    enterMainShell();
    return true;
  } catch (err) {
    console.error("[로그인 오류]", err);
    showToast(`접속 실패: ${err.message}`, "error");
    return false;
  } finally {
    if (DOM.btnLoginSubmit) {
      DOM.btnLoginSubmit.disabled = false;
      DOM.btnLoginSubmit.textContent = "국가 접속 / 창설";
    }
  }
}

function logout() {
  localStorage.removeItem(STORAGE_SESSION_KEY);
  stopLiveTick();
  state.nickname = null;
  state.player = null;
  state.lastElapsedSeconds = 0;

  DOM.mainShell?.classList.add("hidden");
  DOM.authScreen?.classList.remove("hidden");
  if (DOM.inputPin) DOM.inputPin.value = "";
  showToast("로그아웃되었습니다.", "info");
}

/* ============================================================================
 * 11. 안전한 DEV 모드 인증 (SHA-256 해시 검증)
 * ============================================================================ */
async function verifyDevCredentials(id, password) {
  const cleanId = id.trim().toLowerCase();
  const pwHash = await sha256Hex(password);
  return cleanId === DEV_ADMIN_ID && pwHash === DEV_ADMIN_PW_SHA256;
}

function setDevMode(enabled) {
  state.isDev = Boolean(enabled);

  if (state.isDev) {
    localStorage.setItem(STORAGE_DEV_KEY, "1");
    DOM.headerDevBadge?.classList.remove("hidden");
    DOM.navBtnDev?.classList.remove("hidden");
  } else {
    localStorage.removeItem(STORAGE_DEV_KEY);
    DOM.headerDevBadge?.classList.add("hidden");
    DOM.navBtnDev?.classList.add("hidden");
    if (state.activeTab === "dev") {
      switchTab("kingdom");
    }
  }
}

function openDevModal() {
  if (DOM.inputDevId) DOM.inputDevId.value = "";
  if (DOM.inputDevPw) DOM.inputDevPw.value = "";
  DOM.devModal?.classList.remove("hidden");
  DOM.inputDevId?.focus();
}

function closeDevModal() {
  DOM.devModal?.classList.add("hidden");
}

/* ============================================================================
 * 12. 메인 쉘 렌더링 & 실시간 1초 자원 틱
 * ============================================================================ */
function enterMainShell() {
  DOM.authScreen?.classList.add("hidden");
  DOM.mainShell?.classList.remove("hidden");
  renderLobbyUI();
  renderVersionStatus();
  switchTab("kingdom");
  startLiveTick();
}

const KINGDOM_BASE_RES_LABELS = {
  gold: "황금",
  food_t1: "식량",
  wood: "목재",
  stone: "석재",
  iron: "철",
  clay: "점토",
  copper: "구리",
  tactical_crystal: "전술 수정",
  rad_core: "방사능 코어",
  ancient_relic: "고대 유물"
};

function renderKingdomResourcesAndPop(p) {
  if (!p) return;
  const popEl = document.getElementById("kingdom-pop-status");
  const gridEl = document.getElementById("kingdom-materials-grid");
  const popAPI = window.PopBuildingAPI || null;
  const whTotals = popAPI?.getWarehouseTotals ? popAPI.getWarehouseTotals(p) : {};

  if (popEl) {
    const pop = p.population || {};
    const totalPop = Math.max(0, Math.floor(Number(pop.total) || 0));
    const unrest = Math.max(0, Math.min(100, Math.floor(Number(pop.unrest) || 0)));
    const medCount = Array.isArray(p.medicalBay) ? p.medicalBay.length : 0;
    const surplusPct = Math.max(0, Math.floor(Number(pop.lastFoodSurplusBonusPct) || 0));
    const revoltLeft = Math.max(1, 5 - Math.floor(Number(pop.revoltTurnCounter) || 0));
    const revoltText = unrest >= 100 ? ` · <strong style="color:#f87171;">국가 전복! 창고 소각 D-${revoltLeft}</strong>` : "";
    popEl.innerHTML = `
      <div class="info-row">
        <span class="info-label">총인구 / 일일 식량 소모</span>
        <span class="info-val">${totalPop.toLocaleString()}명 (일당 -${totalPop.toLocaleString()})</span>
      </div>
      <div class="info-row">
        <span class="info-label">불만력 / 풍족 출산보정</span>
        <span class="info-val"><span style="${unrest >= 70 ? "color:#f87171;" : ""}">${unrest}/100</span> · +${surplusPct}%${revoltText}</span>
      </div>
      <div class="info-row">
        <span class="info-label">메인 병원 회복 대기</span>
        <span class="info-val">${medCount}장</span>
      </div>
    `;
  }

  if (gridEl) {
    const mats = p.materials && typeof p.materials === "object" ? p.materials : {};
    const keysSet = new Set([
      "wood",
      "stone",
      "iron",
      "clay",
      "copper",
      "tactical_crystal",
      "rad_core",
      "ancient_relic",
      ...Object.keys(mats),
      ...Object.keys(whTotals).filter((k) => k !== "gold" && k !== "food_t1")
    ]);
    if (popAPI?.getAllResourceOptions) {
      for (const opt of popAPI.getAllResourceOptions()) {
        if (opt?.id && opt.id !== "gold" && opt.id !== "food_t1") {
          keysSet.add(opt.id);
        }
      }
    }
    const cardsHtml = [];
    for (const key of keysSet) {
      const label = popAPI?.getResLabel ? popAPI.getResLabel(key) : (KINGDOM_BASE_RES_LABELS[key] || key);
      const localVal = Math.floor(Math.max(0, Number(mats[key]) || 0));
      const whVal = Math.floor(Math.max(0, Number(whTotals[key]) || 0));
      const totalVal = localVal + whVal;
      cardsHtml.push(`
        <div class="resource-box" style="padding:8px 10px;">
          <div class="resource-top" style="font-size:0.86em;">
            <span class="resource-name">${escapeHtmlSimple(label)}</span>
          </div>
          <div class="resource-value" style="font-size:1.15em;">${totalVal.toLocaleString()}</div>
          <div class="resource-rate" style="font-size:0.78em;">${whVal > 0 ? `보유 ${localVal} · 창고 ${whVal}` : `보유 ${localVal}`}</div>
        </div>
      `);
    }
    gridEl.innerHTML = cardsHtml.join("");
  }

  const whGold = Math.floor(Math.max(0, Number(whTotals.gold) || 0));
  const whFood = Math.floor(Math.max(0, Number(whTotals.food_t1) || 0));
  if (DOM.rateFoodT1) DOM.rateFoodT1.textContent = whFood > 0 ? `턴 정산 · 창고 +${whFood}` : "턴 정산 전용 (메인)";
  if (DOM.rateGold) DOM.rateGold.textContent = whGold > 0 ? `턴 정산 · 창고 +${whGold}` : "턴 정산 전용 (메인)";
}

function escapeHtmlSimple(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderLobbyUI() {
  if (!state.player) return;
  const p = state.player;

  if (DOM.headerKingdomName) DOM.headerKingdomName.textContent = p.profile.kingdomName;
  if (DOM.headerNickname) DOM.headerNickname.textContent = `@${p.profile.nickname}`;

  if (DOM.resFoodT1) DOM.resFoodT1.textContent = formatNumber(p.resources.food_t1);
  if (DOM.resGold) DOM.resGold.textContent = formatNumber(p.resources.gold);
  renderKingdomResourcesAndPop(p);

  if (DOM.infoServerTime) DOM.infoServerTime.textContent = formatTimeHMS(getServerNow());
  if (DOM.infoLastSync) DOM.infoLastSync.textContent = formatTimeHMS(p.lastSyncedAt);
  if (DOM.infoLastElapsed) DOM.infoLastElapsed.textContent = formatElapsedKorean(state.lastElapsedSeconds);
  if (DOM.infoSchemaVersion) DOM.infoSchemaVersion.textContent = `v${p.schemaVersion}`;
  if (DOM.infoPlayerRecord) {
    DOM.infoPlayerRecord.textContent = `Lv.${p.profile.level} (${p.profile.winCount}승 ${p.profile.lossCount}패)`;
  }

  if (DOM.infoMountedModules) {
    const moduleNames = Array.from(state.mountedModules.keys());
    DOM.infoMountedModules.textContent =
      moduleNames.length > 0 ? moduleNames.join(", ") : "1단계 코어 단독 실행";
  }
}

function startLiveTick() {
  stopLiveTick();
  lastLocalTickMs = Date.now();

  liveTickTimer = setInterval(() => {
    if (!state.player) return;
    lastLocalTickMs = Date.now();
    // 모든 자원/건설/병원 회복은 실제 시간이 아닌 턴(turn:advance) 단위로만 정산됩니다.
    if (DOM.resFoodT1) DOM.resFoodT1.textContent = formatNumber(state.player.resources.food_t1);
    if (DOM.resGold) DOM.resGold.textContent = formatNumber(state.player.resources.gold);
    if (state.activeTab === "kingdom") {
      renderKingdomResourcesAndPop(state.player);
    }
    if (DOM.infoServerTime) DOM.infoServerTime.textContent = formatTimeHMS(getServerNow());
  }, 1000);
}

function stopLiveTick() {
  if (liveTickTimer) {
    clearInterval(liveTickTimer);
    liveTickTimer = null;
  }
}

/* ============================================================================
 * 13. 하단 탭 네비게이션 & 3~8번 확장 모듈 플러그인 API
 * ============================================================================ */
export function switchTab(tabId) {
  if (tabId === "dev" && !state.isDev) {
    showToast("DEV 권한이 필요합니다.", "warn");
    return;
  }

  const prevTab = state.activeTab;
  state.activeTab = tabId;

  DOM.navButtons.forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.target === tabId);
  });

  DOM.tabPanels.forEach((panel) => {
    panel.classList.toggle("active", panel.dataset.tab === tabId);
  });

  if (tabId === "kingdom" && state.player) {
    renderLobbyUI();
  }

  // 해당 탭에 연결된 확장 모듈이 있다면 onEnter 라이프사이클 호출
  const mod = state.mountedModules.get(tabId);
  if (mod && typeof mod.onEnter === "function") {
    try {
      mod.onEnter(GameCore);
    } catch (err) {
      console.error(`[GameCore] 모듈(${tabId}) onEnter 오류:`, err);
    }
  }

  emit(CORE_EVENTS.TAB_CHANGED, { tabId, prevTab });
}

/**
 * 3~8번 확장 모듈(world_map.js, pop_building.js, naval_army.js, combat_system.js,
 * economy_market.js, dev_studio.js) 등록 함수
 * - 객체 형태({ mount(container, core), onEnter(core) })와
 *   함수 형태((container, core) => void) 모두 안전하게 수용합니다.
 *   (함수 객체의 읽기 전용 .name 프로퍼티에 대입하지 않도록 래핑 처리)
 */
export function registerModule(tabId, handler) {
  const container = document.getElementById(`module-${tabId}`);
  if (!container) {
    console.warn(`[GameCore] 알 수 없는 탭 컨테이너: module-${tabId}`);
    return;
  }

  let normalizedModule = null;
  if (typeof handler === "function") {
    normalizedModule = {
      tabId,
      mount: (el, core) => handler(el, core),
      onEnter: null
    };
  } else if (handler && typeof handler === "object") {
    normalizedModule = {
      tabId,
      mount: typeof handler.mount === "function" ? handler.mount.bind(handler) : null,
      onEnter: typeof handler.onEnter === "function" ? handler.onEnter.bind(handler) : null,
      raw: handler
    };
  } else {
    console.warn(`[GameCore] 유효하지 않은 모듈 핸들러(${tabId})`);
    return;
  }

  state.mountedModules.set(tabId, normalizedModule);

  if (typeof normalizedModule.mount === "function") {
    container.innerHTML = "";
    container.classList.remove("module-placeholder", "dev-placeholder");
    try {
      normalizedModule.mount(container, GameCore);
    } catch (err) {
      console.error(`[GameCore] 모듈(${tabId}) mount 오류:`, err);
      showToast(`모듈(${tabId}) 초기화 중 오류가 발생했습니다.`, "error");
    }
  }

  renderLobbyUI();
}

/**
 * 외부 모듈에서 import 또는 window.GameCore로 접근할 수 있는 통합 인터페이스
 */
export const GameCore = {
  APP_VERSION,
  SCHEMA_VERSION,
  DEFAULT_PLAYER_DATA,
  CORE_EVENTS,
  state,
  get db() {
    return db;
  },
  fb: { ref, get, set, update, onValue, serverTimestamp },

  // 시간/유틸
  getServerNow,
  sha256Hex,
  compareVersions,
  deepMergeWithTemplate,

  // 플레이어 데이터
  getPlayer,
  getWinRate,
  syncPlayerResources,
  savePlayerPatch,

  // 공유 DB 노드 (world, catalog, market, rooms 등)
  readNode,
  writeNode,
  updateNode,
  subscribeNode,

  // 내부 이벤트 버스
  on,
  off,
  emit,

  // 인접 시너지(패시브 히든 버프) 훅
  registerSynergyHook,
  evaluateSynergies,

  // UI & 모듈 플러그인
  switchTab,
  registerModule,
  toast: showToast,
  showToast
};

window.GameCore = GameCore;

/* ============================================================================
 * 14. 이벤트 바인딩 & 부트스트랩
 * ============================================================================ */
function bindEvents() {
  // 강제 새로고침 버튼
  DOM.btnForceReload?.addEventListener("click", () => {
    window.location.reload();
  });

  // 닉네임 + PIN 로그인 폼
  DOM.loginForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    await loginOrRegister(DOM.inputNickname.value, DOM.inputPin.value);
  });

  // 수동 정산 동기화 버튼
  DOM.btnManualSync?.addEventListener("click", () => {
    syncPlayerResources(true);
  });

  // 로그아웃 버튼
  DOM.btnLogout?.addEventListener("click", logout);

  // 하단 탭 전환
  DOM.navButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      switchTab(btn.dataset.target);
    });
  });

  // DEV 모달 열기/닫기
  DOM.btnOpenDevFromAuth?.addEventListener("click", openDevModal);
  DOM.btnOpenDevFromLobby?.addEventListener("click", openDevModal);
  DOM.btnCloseDevModal?.addEventListener("click", closeDevModal);
  DOM.btnCancelDevModal?.addEventListener("click", closeDevModal);

  DOM.devModal?.addEventListener("click", (e) => {
    if (e.target === DOM.devModal) closeDevModal();
  });

  // DEV 인증 제출
  DOM.devLoginForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const ok = await verifyDevCredentials(DOM.inputDevId.value, DOM.inputDevPw.value);
      if (ok) {
        setDevMode(true);
        closeDevModal();
        showToast("DEV 관리자 권한이 활성화되었습니다. [DEV 제작소] 탭을 확인하세요.", "dev");
      } else {
        showToast("DEV ID 또는 비밀번호가 올바르지 않습니다.", "error");
      }
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  // DEV 권한 해제
  DOM.btnDevRevoke?.addEventListener("click", () => {
    setDevMode(false);
    showToast("DEV 권한이 해제되었습니다.", "info");
  });
}

async function bootstrap() {
  if (DOM.authAppVersion) DOM.authAppVersion.textContent = `v${APP_VERSION}`;
  if (DOM.headerVersion) DOM.headerVersion.textContent = `v${APP_VERSION}`;
  bindEvents();

  // 이전 DEV 상태 복원
  if (localStorage.getItem(STORAGE_DEV_KEY) === "1") {
    setDevMode(true);
  }

  const ready = initFirebase();
  if (!ready) return;

  // 이전 로그인 세션이 있으면 자동 재접속
  const savedRaw = localStorage.getItem(STORAGE_SESSION_KEY);
  if (savedRaw) {
    try {
      const saved = JSON.parse(savedRaw);
      if (saved?.nickname && saved?.pinHash) {
        if (DOM.inputNickname) DOM.inputNickname.value = saved.nickname;
        await loginOrRegister(saved.nickname, null, saved.pinHash);
      }
    } catch (err) {
      localStorage.removeItem(STORAGE_SESSION_KEY);
    }
  }
}

bootstrap();
