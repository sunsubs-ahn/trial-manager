/* 체험단 당첨 관리 — app.js
 * 데이터는 IndexedDB에만 저장됩니다. 외부 전송 없음.
 */
(function () {
  'use strict';

  /* ============================== 상수 ============================== */
  const DB_NAME = 'trial-manager';
  const DB_VERSION = 1;
  const STORE = 'items';

  /* 화면에 보이는 상태 순서: 신청완료 → 당첨 → 미당첨 → 완료 */
  const STATUSES = ['신청완료', '당첨', '미당첨', '완료'];
  const ACTIVE_STATUSES = ['신청완료', '당첨'];
  const DONE_STATUSES = ['미당첨', '완료'];
  const WON_STATUSES = ['당첨', '완료'];

  /* 예전 버전에서 저장했거나 JSON으로 들어온 상태 이름을 지금 이름으로 옮긴다.
   * '미선정' → '미당첨', '리뷰중' → '당첨' */
  const STATUS_ALIASES = {
    '미선정': '미당첨',
    '리뷰중': '당첨'
  };

  function normalizeStatus(value, fallback) {
    const raw = String(value == null ? '' : value).trim();
    const mapped = STATUS_ALIASES[raw] || raw;
    if (STATUSES.indexOf(mapped) !== -1) return mapped;
    return fallback || '신청완료';
  }

  function statusOf(item) {
    return normalizeStatus(item && item.status);
  }

  /* 저장소에 남아 있는 예전 상태 이름을 새 이름으로 맞춘다. */
  function migrateStoredStatus(item) {
    if (!item || typeof item !== 'object') return item;
    const status = statusOf(item);
    if (status === item.status) return item;
    return Object.assign({}, item, { status: status });
  }

  const STATUS_TONE = {
    '신청완료': 'st-slate',
    '당첨': 'st-green',
    '미당첨': 'st-muted',
    '완료': 'st-done'
  };

  const PLATFORMS = ['인스타그램', '네이버폼', '아모레몰', '블로그', '카카오', '유튜브', '쿠팡', '기타'];

  const PLATFORM_RULES = [
    { name: '인스타그램', url: /instagram\.com|instagr\.am/i, words: [/인스타그램/i, /인스타\b/i, /인스타\s*릴스/i, /릴스/i, /reels/i, /instagram/i] },
    { name: '아모레몰', url: /amoremall|aritaum|amorepacific/i, words: [/아모레몰/i, /아모레퍼시픽/i, /아리따움/i, /amoremall/i] },
    { name: '네이버폼', url: /form\.naver|forms\.naver|naver\.me\/form/i, words: [/네이버\s*폼/i, /naver\s*form/i, /폼\s*링크/i] },
    { name: '블로그', url: /blog\.naver|tistory|blog\.me/i, words: [/블로그/i, /blog\.naver/i, /티스토리/i, /tistory/i] },
    { name: '카카오', url: /kakao/i, words: [/카카오/i, /kakao/i, /선물하기/i] },
    { name: '유튜브', url: /youtu\.?be/i, words: [/유튜브/i, /youtube/i, /숏츠/i, /shorts/i] },
    { name: '쿠팡', url: /coupang/i, words: [/쿠팡/i, /coupang/i] }
  ];

  const MISSION_WORDS = [
    ['팔로우', /팔로우|follow/i],
    ['좋아요', /좋아요|like\b/i],
    ['댓글', /댓글|comment/i],
    ['저장', /저장하기|저장\b|save\b/i],
    ['공유', /공유|share/i],
    ['스토리', /스토리|story/i],
    ['릴스', /릴스|reels/i],
    ['해시태그', /해시태그|hashtag/i],
    ['설문 제출', /설문\s*(조사|제출)?|survey/i],
    ['포토리뷰', /포토\s*리뷰|photo\s*review/i],
    ['블로그 후기', /블로그\s*(후기|리뷰)/],
    ['구매평', /구매평|구매\s*후기/],
    ['친구 태그', /친구\s*태그|지인\s*태그/],
    ['알림받기', /알림\s*받기/],
    ['채널 추가', /채널\s*추가/]
  ];

  const SUGGEST_MISSIONS = ['팔로우', '좋아요', '댓글', '설문 제출', '포토리뷰', '릴스', '해시태그', '블로그 후기'];

  /* ============================== 유틸 ============================== */
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  function pad2(n) { return String(n).padStart(2, '0'); }
  function toISODate(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function todayISO() { return toISODate(new Date()); }
  function todayStart() { const d = new Date(); d.setHours(0, 0, 0, 0); return d; }
  function parseISODate(iso) {
    if (!iso) return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso).slice(0, 10));
    if (!m) return null;
    const d = new Date(+m[1], +m[2] - 1, +m[3]);
    if (isNaN(d.getTime())) return null;
    return d;
  }
  function isoOffset(days) {
    const d = todayStart();
    d.setDate(d.getDate() + days);
    return toISODate(d);
  }
  function escapeHTML(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
  function formatNumber(n) {
    const num = Number(n) || 0;
    return num.toLocaleString('ko-KR');
  }
  function uid() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      try { return window.crypto.randomUUID(); } catch (e) { /* fall through */ }
    }
    return 'tm-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
  }
  const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
  function fmtShortDate(iso) {
    const d = parseISODate(iso);
    if (!d) return '';
    return (d.getMonth() + 1) + '/' + d.getDate();
  }
  function fmtFullDate(iso) {
    const d = parseISODate(iso);
    if (!d) return '';
    return d.getFullYear() + '년 ' + (d.getMonth() + 1) + '월 ' + d.getDate() + '일 (' + WEEKDAYS[d.getDay()] + ')';
  }
  function fmtTodayLabel() {
    const d = new Date();
    return d.getFullYear() + '년 ' + (d.getMonth() + 1) + '월 ' + d.getDate() + '일 ' + WEEKDAYS[d.getDay()] + '요일';
  }
  function normalize(str) {
    return String(str == null ? '' : str).toLowerCase().replace(/\s+/g, '');
  }

  let toastTimer = null;
  function toast(message) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, 2600);
  }

  /* ============================== IndexedDB ============================== */
  let dbPromise = null;
  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (!('indexedDB' in window)) { reject(new Error('IndexedDB 미지원')); return; }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function () {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('DB 열기 실패')); };
    });
    return dbPromise;
  }
  function txDone(tx) {
    return new Promise(function (resolve, reject) {
      tx.oncomplete = function () { resolve(); };
      tx.onerror = function () { reject(tx.error); };
      tx.onabort = function () { reject(tx.error || new Error('트랜잭션 중단')); };
    });
  }
  function dbGetAll() {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction(STORE, 'readonly');
        const req = tx.objectStore(STORE).getAll();
        req.onsuccess = function () { resolve(req.result || []); };
        req.onerror = function () { reject(req.error); };
      });
    });
  }
  function dbPut(item) {
    return openDB().then(function (db) {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(item);
      return txDone(tx);
    });
  }
  function dbDelete(id) {
    return openDB().then(function (db) {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(id);
      return txDone(tx);
    });
  }
  function dbClear() {
    return openDB().then(function (db) {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).clear();
      return txDone(tx);
    });
  }

  /* ============================== 날짜 · D-day ============================== */
  function daysUntil(iso) {
    const d = parseISODate(iso);
    if (!d) return null;
    return Math.round((d.getTime() - todayStart().getTime()) / 86400000);
  }

  /** 지금 챙겨야 할 날짜: 신청완료면 발표일, 당첨이면 리뷰 마감일 */
  function actionInfo(item) {
    if (!item) return null;
    const status = statusOf(item);
    let iso = '';
    let kind = '';
    if (status === '신청완료') {
      iso = item.announceAt || item.deadlineAt || '';
      kind = item.announceAt ? '발표' : '마감';
    } else if (status === '당첨') {
      iso = item.deadlineAt || '';
      kind = '마감';
    }
    if (!iso) return null;
    const days = daysUntil(iso);
    if (days === null) return null;
    return { date: iso, days: days, kind: kind };
  }

  function ddayInfo(item) {
    const a = actionInfo(item);
    if (!a) return null;
    const days = a.days;
    let label;
    if (days === 0) label = 'D-Day';
    else if (days > 0) label = 'D-' + days;
    else label = '마감지남';
    return {
      date: a.date,
      kind: a.kind,
      days: days,
      label: label,
      overdue: days < 0,
      today: days === 0,
      urgent: days >= 0 && days <= 7
    };
  }

  function isActive(item) { return ACTIVE_STATUSES.indexOf(statusOf(item)) !== -1; }
  function isUrgent(item) {
    if (!isActive(item)) return false;
    const d = ddayInfo(item);
    return !!d && d.urgent;
  }

  /* ============================== 공고 텍스트 자동 인식 ============================== */
  const DATE_RE = /(?<!\d)(?:(\d{4})\s*[.\-\/년]\s*)?(\d{1,2})\s*[.\-\/월]\s*(\d{1,2})\s*일?(?!\d)/g;

  function inferYear(month, day) {
    const now = new Date();
    const year = now.getFullYear();
    const cand = new Date(year, month - 1, day);
    const diff = (cand.getTime() - todayStart().getTime()) / 86400000;
    return diff < -240 ? year + 1 : year;
  }

  function makeISO(y, m, d) {
    const month = Number(m);
    const day = Number(d);
    if (!(month >= 1 && month <= 12 && day >= 1 && day <= 31)) return null;
    let year = y ? Number(y) : inferYear(month, day);
    const check = new Date(year, month - 1, day);
    if (check.getMonth() !== month - 1) return null;
    return year + '-' + pad2(month) + '-' + pad2(day);
  }

  function extractDates(text) {
    const out = [];
    if (!text) return out;
    DATE_RE.lastIndex = 0;
    let m;
    while ((m = DATE_RE.exec(text)) !== null) {
      const iso = makeISO(m[1], m[2], m[3]);
      if (iso) out.push({ iso: iso, index: m.index, text: m[0] });
      if (m.index === DATE_RE.lastIndex) DATE_RE.lastIndex++;
    }
    return out;
  }

  function findLabeledDate(text, labels, pickLast) {
    const lines = String(text || '').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      for (let j = 0; j < labels.length; j++) {
        const m = labels[j].exec(line);
        if (m) {
          const rest = line.slice(m.index + m[0].length);
          const dates = extractDates(rest);
          if (dates.length) return pickLast ? dates[dates.length - 1].iso : dates[0].iso;
        }
      }
    }
    // 라벨과 날짜가 다른 줄에 있는 경우
    for (let j = 0; j < labels.length; j++) {
      const m = labels[j].exec(text);
      if (m) {
        const rest = String(text).slice(m.index + m[0].length, m.index + m[0].length + 120);
        const dates = extractDates(rest);
        if (dates.length) return pickLast ? dates[dates.length - 1].iso : dates[0].iso;
      }
    }
    return '';
  }

  const LABEL_ANNOUNCE = [/(당첨자?\s*발표|당첨\s*발표|발표일|결과\s*발표|당첨\s*안내)/];
  const LABEL_DEADLINE = [/(리뷰\s*마감|후기\s*마감|리뷰\s*등록|제출\s*마감|미션\s*마감|체험\s*종료|마감일)/];
  const LABEL_APPLIED = [/(신청\s*기간|모집\s*기간|접수\s*기간|응모\s*기간|신청일|모집일)/];

  function detectPlatform(text, url) {
    const explicit = /플랫폼\s*[:：]\s*([^\n]+)/.exec(text || '');
    if (explicit) {
      for (let i = 0; i < PLATFORM_RULES.length; i++) {
        const rule = PLATFORM_RULES[i];
        if (rule.words.some(function (w) { return w.test(explicit[1]); })) return rule.name;
      }
    }
    if (url) {
      for (let i = 0; i < PLATFORM_RULES.length; i++) {
        if (PLATFORM_RULES[i].url.test(url)) return PLATFORM_RULES[i].name;
      }
    }
    for (let i = 0; i < PLATFORM_RULES.length; i++) {
      const rule = PLATFORM_RULES[i];
      if (rule.words.some(function (w) { return w.test(text || ''); })) return rule.name;
    }
    return '기타';
  }

  function detectUrl(text) {
    const m = /https?:\/\/[^\s<>"'\]\)]+/.exec(text || '');
    if (!m) return '';
    return m[0].replace(/[.,;:!?]+$/, '');
  }

  function parseBenefit(text) {
    const amounts = [];
    let m;
    const manRe = /(\d+(?:[.,]\d+)?)\s*만\s*원/g;
    while ((m = manRe.exec(text || '')) !== null) {
      amounts.push(Math.round(parseFloat(m[1].replace(',', '.')) * 10000));
    }
    const wonRe = /(\d{1,3}(?:,\d{3})+|\d{4,8})\s*원/g;
    while ((m = wonRe.exec(text || '')) !== null) {
      amounts.push(parseInt(m[1].replace(/,/g, ''), 10));
    }
    const valid = amounts.filter(function (n) { return n > 0 && n <= 10000000; });
    return valid.length ? Math.max.apply(null, valid) : 0;
  }

  function detectTitle(text) {
    const lines = String(text || '').split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean);
    const skip = /^(플랫폼|신청\s*기간|모집\s*기간|접수\s*기간|응모\s*기간|당첨자?\s*발표|발표일|리뷰\s*마감|마감일|혜택|미션|참여\s*방법|응모\s*방법|링크|URL|주소)\s*[:：]/i;
    let line = '';
    for (let i = 0; i < lines.length; i++) {
      const cand = lines[i];
      if (/^https?:\/\//i.test(cand)) continue;
      if (skip.test(cand)) continue;
      if (/^[-=_*~\s]+$/.test(cand)) continue;
      line = cand;
      break;
    }
    let title = line
      .replace(/^[^\p{L}\p{N}\[\(]+/u, '')
      .replace(/^\[([^\]]{1,30})\]\s*/, '$1 ')
      .replace(/^[-•▶●○◆■*·]+\s*/, '')
      .replace(/\s*(모집\s*중|모집\s*안내|모집)\s*$/g, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
    if (title.length > 80) title = title.slice(0, 80).trim();
    return title;
  }

  function parseMissions(text) {
    const found = [];
    const push = function (raw) {
      let s = String(raw || '').trim().replace(/^[-•*·\s]+/, '').replace(/[.。]+$/, '');
      if (!s || s.length > 18) return;
      if (found.indexOf(s) === -1) found.push(s);
    };
    const missionLine = /(필수\s*미션|미션|참여\s*방법|체험\s*미션)\s*[:：]\s*([^\n]+)/.exec(text || '');
    if (missionLine) {
      missionLine[2].split(/[,，、·\/ㆍ|]+/).forEach(push);
    }
    MISSION_WORDS.forEach(function (pair) {
      if (pair[1].test(text || '') && found.indexOf(pair[0]) === -1) found.push(pair[0]);
    });
    return found;
  }

  function defaultMissions(platform) {
    const map = {
      '인스타그램': ['팔로우', '좋아요', '댓글', '포토리뷰'],
      '블로그': ['블로그 후기', '해시태그'],
      '네이버폼': ['설문 제출'],
      '아모레몰': ['포토리뷰', '해시태그'],
      '카카오': ['채널 추가', '댓글'],
      '유튜브': ['구독', '좋아요', '댓글'],
      '쿠팡': ['구매평']
    };
    return (map[platform] || ['팔로우', '댓글', '포토리뷰']).slice();
  }

  /** 공고/메모 텍스트 → 폼 필드 */
  function parseAnnouncement(text) {
    const src = String(text || '');
    const url = detectUrl(src);
    const platform = detectPlatform(src, url);
    let appliedAt = findLabeledDate(src, LABEL_APPLIED, true);
    const announceAt = findLabeledDate(src, LABEL_ANNOUNCE, false);
    let deadlineAt = findLabeledDate(src, LABEL_DEADLINE, false);

    if (!deadlineAt) {
      const until = /((?:\d{4}\s*[.\-\/년]\s*)?\d{1,2}\s*[.\-\/월]\s*\d{1,2}\s*일?)\s*(?:까지|이내)/.exec(src);
      if (until) {
        const dates = extractDates(until[1]);
        if (dates.length) deadlineAt = dates[0].iso;
      }
    }
    if (!appliedAt) {
      const all = extractDates(src);
      if (all.length && announceAt && all[0].iso !== announceAt) {
        appliedAt = all[0].iso;
      }
    }

    return {
      title: detectTitle(src),
      platform: platform,
      url: url,
      appliedAt: appliedAt || '',
      announceAt: announceAt || '',
      deadlineAt: deadlineAt || '',
      benefit: parseBenefit(src),
      missions: parseMissions(src)
    };
  }

  /* ============================== 요약 · 통계 계산 ============================== */
  function computeSummary(items) {
    const list = items || [];
    let active = 0, done = 0, urgent = 0, wins = 0, decided = 0, benefitSum = 0;
    list.forEach(function (item) {
      const st = statusOf(item);
      if (isActive(item)) active++;
      if (DONE_STATUSES.indexOf(st) !== -1) done++;
      if (isUrgent(item)) urgent++;
      if (WON_STATUSES.indexOf(st) !== -1) {
        wins++;
        benefitSum += Number(item.benefit) || 0;
      }
      if (st !== '신청완료') decided++;
    });
    const total = list.length;
    return {
      total: total,
      active: active,
      done: done,
      urgent: urgent,
      wins: wins,
      decided: decided,
      lost: list.filter(function (i) { return statusOf(i) === '미당첨'; }).length,
      benefitSum: benefitSum,
      winRate: total ? Math.round((wins / total) * 1000) / 10 : 0,
      decidedRate: decided ? Math.round((wins / decided) * 1000) / 10 : 0
    };
  }

  function statusCounts(items) {
    const counts = {};
    STATUSES.forEach(function (s) { counts[s] = 0; });
    (items || []).forEach(function (i) { const st = statusOf(i); if (counts[st] != null) counts[st]++; });
    return counts;
  }

  function platformStats(items) {
    const map = {};
    (items || []).forEach(function (item) {
      const key = item.platform || '기타';
      if (!map[key]) map[key] = { platform: key, total: 0, wins: 0, benefit: 0 };
      map[key].total++;
      if (WON_STATUSES.indexOf(statusOf(item)) !== -1) {
        map[key].wins++;
        map[key].benefit += Number(item.benefit) || 0;
      }
    });
    return Object.keys(map).map(function (k) { return map[k]; })
      .sort(function (a, b) { return b.total - a.total || a.platform.localeCompare(b.platform, 'ko'); });
  }

  function itemSearchText(item) {
    const missions = (item.missions || []).map(function (m) { return m.text; }).join(' ');
    return normalize([
      item.title, item.platform, statusOf(item), item.status, item.memo, item.url,
      item.benefit ? String(item.benefit) : '', missions
    ].join(' '));
  }

  /* ============================== 상태 ============================== */
  const state = {
    items: [],
    seg: '전체',
    quick: null,
    statusChip: '전체',
    sort: 'deadline',
    q: '',
    editingId: null,
    formMissions: [],
    openDetailId: null,
    importMode: 'merge'
  };

  /* ============================== 목록 렌더 ============================== */
  function sortItems(list) {
    const copy = list.slice();
    copy.sort(function (a, b) {
      if (state.sort === 'recent') {
        const ac = a.createdAt || '', bc = b.createdAt || '';
        if (ac === bc) return (b.updatedAt || '').localeCompare(a.updatedAt || '');
        return bc.localeCompare(ac);
      }
      let da, db;
      if (state.sort === 'announce') {
        da = a.announceAt ? daysUntil(a.announceAt) : null;
        db = b.announceAt ? daysUntil(b.announceAt) : null;
      } else {
        const ai = isActive(a) ? actionInfo(a) : null;
        const bi = isActive(b) ? actionInfo(b) : null;
        da = ai ? ai.days : null;
        db = bi ? bi.days : null;
      }
      if (da === null && db === null) return (b.createdAt || '').localeCompare(a.createdAt || '');
      if (da === null) return 1;
      if (db === null) return -1;
      if (da === db) return (a.title || '').localeCompare(b.title || '', 'ko');
      return da - db;
    });
    return copy;
  }

  /* 검색어가 비어 있지 않으면 탭(진행중/완료)·7일 내 마감·상태 칩을 건너뛰고
     전체 기록에서 찾는다. 검색어를 지우면 보던 탭·필터 그대로 돌아간다. */
  function visibleItems() {
    const q = normalize(state.q.trim());
    if (q) {
      return sortItems(state.items.filter(function (i) { return itemSearchText(i).indexOf(q) !== -1; }));
    }
    let list = state.items.slice();
    if (state.quick === 'urgent') list = list.filter(isUrgent);
    if (state.seg === '진행중') list = list.filter(isActive);
    else if (state.seg === '완료') list = list.filter(function (i) { return DONE_STATUSES.indexOf(statusOf(i)) !== -1; });
    if (state.statusChip !== '전체') list = list.filter(function (i) { return statusOf(i) === state.statusChip; });
    return sortItems(list);
  }

  function renderSummary() {
    const s = computeSummary(state.items);
    $('#sumAll').textContent = s.total;
    $('#sumActive').textContent = s.active;
    $('#sumDone').textContent = s.done;
    $('#sumUrgent').textContent = s.urgent;

    const pressed = {
      all: state.seg === '전체' && !state.quick && state.statusChip === '전체',
      active: state.seg === '진행중' && !state.quick,
      done: state.seg === '완료' && !state.quick,
      urgent: state.quick === 'urgent'
    };
    $$('.summary-card').forEach(function (card) {
      card.setAttribute('aria-pressed', pressed[card.dataset.quick] ? 'true' : 'false');
    });
  }

  /* 어떤 탭에서도 신청완료 → 당첨 → 미당첨 → 완료 순서를 지킨다. */
  function chipDefs() {
    if (state.seg === '진행중') return ['전체', '신청완료', '당첨'];
    if (state.seg === '완료') return ['전체', '미당첨', '완료'];
    return ['전체'].concat(STATUSES);
  }

  function renderChips() {
    const wrap = $('#statusChips');
    const counts = statusCounts(state.items);
    let scopeItems = state.items;
    if (state.seg === '진행중') scopeItems = scopeItems.filter(isActive);
    else if (state.seg === '완료') scopeItems = scopeItems.filter(function (i) { return DONE_STATUSES.indexOf(statusOf(i)) !== -1; });
    const scopeCounts = statusCounts(scopeItems);
    const defs = chipDefs();
    wrap.innerHTML = defs.map(function (name) {
      const active = state.statusChip === name;
      const count = name === '전체' ? scopeItems.length : (scopeCounts[name] || 0);
      return '<button type="button" class="chip' + (active ? ' active' : '') + '" data-chip="' + name + '" aria-pressed="' + active + '">' +
        escapeHTML(name) + '<span class="chip-count">' + count + '</span></button>';
    }).join('');
  }

  function renderFilterNote() {
    const note = $('#filterNote');
    const searching = !!normalize(state.q.trim());
    const filterOn = state.quick === 'urgent' || state.seg !== '전체' || state.statusChip !== '전체';
    if (searching && filterOn) {
      // 탭·칩이 켜져 있어도 검색 결과는 전체에서 나오므로, 왜 다른 탭 항목이 보이는지 알려 준다.
      $('#filterNoteText').textContent = '검색 중에는 탭·필터와 상관없이 전체에서 찾아요';
      $('#btnClearQuick').setAttribute('aria-label', '검색어 지우기');
      note.hidden = false;
    } else if (state.quick === 'urgent') {
      $('#filterNoteText').textContent = '7일 안에 챙길 일이 있는 항목만 보는 중이에요';
      $('#btnClearQuick').setAttribute('aria-label', '필터 해제');
      note.hidden = false;
    } else {
      $('#btnClearQuick').setAttribute('aria-label', '필터 해제');
      note.hidden = true;
    }
  }

  function renderSampleBanner() {
    const hasSample = state.items.some(function (i) { return i.sample; });
    $('#sampleBanner').hidden = !hasSample || state.items.length === 0;
  }

  function ddayClass(info) {
    if (!info) return 'far';
    if (info.overdue) return 'overdue';
    if (info.today) return 'today';
    if (info.days <= 7) return 'soon';
    return 'far';
  }

  function cardHTML(item) {
    const status = statusOf(item);
    const info = ddayInfo(item);
    const missions = item.missions || [];
    const doneMissions = missions.filter(function (m) { return m.done; }).length;
    const pct = missions.length ? Math.round((doneMissions / missions.length) * 100) : 0;
    const meta = [];
    if (item.announceAt) {
      const d = daysUntil(item.announceAt);
      meta.push('<span>📣 발표 <em class="' + (d !== null && d < 0 ? '' : '') + '">' + fmtShortDate(item.announceAt) + '</em></span>');
    }
    if (item.deadlineAt) {
      meta.push('<span>📝 리뷰 마감 <em class="' + (DONE_STATUSES.indexOf(status) === -1 && daysUntil(item.deadlineAt) !== null && daysUntil(item.deadlineAt) >= 0 && daysUntil(item.deadlineAt) <= 7 ? 'soon-text' : '') + '">' + fmtShortDate(item.deadlineAt) + '</em></span>');
    }
    if (item.benefit) meta.push('<span>🎁 <em>' + formatNumber(item.benefit) + '원</em></span>');
    if (item.appliedAt) meta.push('<span>🗓 신청 ' + fmtShortDate(item.appliedAt) + '</span>');

    const pills = STATUSES.map(function (s) {
      const on = status === s;
      return '<button type="button" class="status-pill" data-act="status" data-status="' + s + '" aria-pressed="' + on + '">' + s + '</button>';
    }).join('');

    return '<article class="card' + (info && info.overdue ? ' overdue' : '') + (status === '미당첨' ? ' lost' : '') + '" data-id="' + escapeHTML(item.id) + '">' +
      '<div class="card-top">' +
        '<div class="card-badges">' +
          '<span class="status-chip ' + (STATUS_TONE[status] || 'st-muted') + '">' + escapeHTML(status) + '</span>' +
          '<span class="platform-tag">' + escapeHTML(item.platform || '기타') + '</span>' +
          (item.sample ? '<span class="platform-tag">예시</span>' : '') +
        '</div>' +
        (info ? '<span class="dday ' + ddayClass(info) + '">' + (info.overdue ? '마감지남' : info.label) + '<small>' + info.kind + '</small></span>' : '') +
      '</div>' +
      '<h3 class="card-title" data-act="detail">' + escapeHTML(item.title) + '</h3>' +
      '<div class="card-meta">' + meta.join('') + '</div>' +
      (missions.length ?
        '<div class="mission-line' + (doneMissions === missions.length ? ' done' : '') + '">' +
          '<strong>미션 ' + doneMissions + '/' + missions.length + '</strong>' +
          '<span class="mission-track"><i style="width:' + pct + '%"></i></span>' +
        '</div>' : '') +
      '<div class="status-switch" role="group" aria-label="상태 바꾸기">' + pills + '</div>' +
      '<div class="card-actions">' +
        '<button type="button" data-act="detail">상세·미션</button>' +
        (item.url ? '<button type="button" class="open-link" data-act="open">공고 열기</button>' : '') +
        (status === '미당첨'
          ? '<button type="button" class="card-del" data-act="delete">미당첨 삭제</button>'
          : '<button type="button" data-act="ics">.ics</button>') +
      '</div>' +
    '</article>';
  }

  function renderList() {
    const list = visibleItems();
    const wrap = $('#cardList');
    const empty = $('#emptyState');

    wrap.innerHTML = list.map(cardHTML).join('');

    if (!list.length) {
      empty.hidden = false;
      if (!state.items.length) {
        $('#emptyTitle').textContent = '아직 등록한 체험단이 없어요';
        $('#emptySub').textContent = '공고를 붙여넣으면 제목·플랫폼·마감일이 자동으로 채워져요.';
        $('#btnEmptyAdd').hidden = false;
      } else if (normalize(state.q.trim())) {
        // 검색은 탭·필터를 무시하고 전체에서 찾으므로, 이때는 필터 탓이 아니다.
        $('#emptyTitle').textContent = '검색어에 맞는 기록이 없어요';
        $('#emptySub').textContent = '다른 낱말로 찾아보거나 검색어를 지워 보세요.';
        $('#btnEmptyAdd').hidden = true;
      } else {
        $('#emptyTitle').textContent = '조건에 맞는 체험단이 없어요';
        $('#emptySub').textContent = '필터를 바꾸거나 검색어를 지워 보세요.';
        $('#btnEmptyAdd').hidden = true;
      }
    } else {
      empty.hidden = true;
    }
    renderSampleBanner();
  }

  function renderAll() {
    renderSummary();
    renderChips();
    renderLostBar();
    renderFilterNote();
    renderList();
    updateAlertDot();
  }

  /* ============================== 카드 상호작용 ============================== */
  $('#cardList').addEventListener('click', function (event) {
    const actionEl = event.target.closest('[data-act]');
    if (!actionEl) return;
    const card = event.target.closest('.card');
    if (!card) return;
    const id = card.dataset.id;
    const item = state.items.find(function (i) { return i.id === id; });
    if (!item) return;
    const act = actionEl.dataset.act;
    if (act === 'status') {
      setStatus(id, actionEl.dataset.status);
    } else if (act === 'detail') {
      openDetail(id);
    } else if (act === 'open') {
      window.open(item.url, '_blank', 'noopener');
    } else if (act === 'ics') {
      downloadItemICS(item);
    } else if (act === 'delete') {
      confirmDeleteItem(item);
    }
  });

  /* 미당첨 카드에서 바로 지우기 — 실수로 지우지 않도록 한 번 물어본다. */
  function confirmDeleteItem(item) {
    if (!item) return Promise.resolve(false);
    if (!window.confirm("'" + item.title + "' 미당첨 기록을 지울까요? 되돌릴 수 없어요.")) return Promise.resolve(false);
    return deleteItem(item.id).then(function () {
      toast('미당첨 기록을 지웠어요');
      return true;
    });
  }

  /* ============================== 미당첨 정리 ============================== */
  function lostCount() {
    return state.items.filter(function (i) { return statusOf(i) === '미당첨'; }).length;
  }

  function renderLostBar() {
    const bar = $('#lostBar');
    if (!bar) return;
    const n = lostCount();
    bar.hidden = n === 0;
    if (!n) return;
    const text = $('#lostBarText');
    if (text) text.textContent = '미당첨으로 남은 기록';
    const btn = $('#btnClearLost');
    if (btn) btn.textContent = '미당첨 ' + n + '건 비우기';
  }

  async function clearLostItems() {
    const lost = state.items.filter(function (i) { return statusOf(i) === '미당첨'; });
    if (!lost.length) { toast('지울 미당첨 기록이 없어요'); return; }
    if (!window.confirm('미당첨 기록 ' + lost.length + '건을 모두 지울까요? 되돌릴 수 없어요.')) return;
    for (let i = 0; i < lost.length; i++) {
      try { await dbDelete(lost[i].id); } catch (e) { console.error(e); }
    }
    const ids = {};
    lost.forEach(function (i) { ids[i.id] = 1; });
    state.items = state.items.filter(function (i) { return !ids[i.id]; });
    if (state.openDetailId && ids[state.openDetailId]) {
      state.openDetailId = null;
      closeModal('detailModal');
    }
    renderAll();
    toast('미당첨 ' + lost.length + '건을 지웠어요');
  }

  $('#btnClearLost').addEventListener('click', clearLostItems);

  async function setStatus(id, status) {
    if (STATUSES.indexOf(status) === -1) return;
    const item = state.items.find(function (i) { return i.id === id; });
    if (!item || item.status === status) return;
    item.status = status;
    item.updatedAt = new Date().toISOString();
    try { await dbPut(item); } catch (e) { console.error(e); toast('저장에 실패했어요'); }
    renderAll();
    if (state.openDetailId === id) renderDetail(item);
    toast("'" + status + "' 상태로 바꿨어요");
  }

  /* ============================== 필터 · 검색 · 정렬 ============================== */
  $('#segmented').addEventListener('click', function (event) {
    const btn = event.target.closest('.seg-btn');
    if (!btn) return;
    setSegment(btn.dataset.seg);
  });

  function setSegment(seg) {
    // 탭을 고르면 검색 모드를 마친다. (검색은 전체에서 찾으므로 켜 둔 채 탭을 바꾸면 탭이 먹히지 않는다)
    clearSearchInput();
    state.seg = seg;
    state.statusChip = '전체';
    state.quick = null;
    $$('.seg-btn').forEach(function (b) {
      const on = b.dataset.seg === seg;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    renderAll();
  }

  $('#summary').addEventListener('click', function (event) {
    const card = event.target.closest('.summary-card');
    if (!card) return;
    const quick = card.dataset.quick;
    if (quick === 'urgent') {
      clearSearchInput();
      if (state.quick === 'urgent') { state.quick = null; }
      else { state.quick = 'urgent'; state.seg = '전체'; state.statusChip = '전체'; syncSegButtons(); }
      renderAll();
      return;
    }
    state.quick = null;
    setSegment(quick === 'active' ? '진행중' : quick === 'done' ? '완료' : '전체');
  });

  function syncSegButtons() {
    $$('.seg-btn').forEach(function (b) {
      const on = b.dataset.seg === state.seg;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  }

  $('#statusChips').addEventListener('click', function (event) {
    const chip = event.target.closest('[data-chip]');
    if (!chip) return;
    clearSearchInput();
    state.statusChip = chip.dataset.chip;
    renderChips();
    renderList();
  });

  $('#filterNote').addEventListener('click', function (event) {
    if (event.target.closest('#btnClearQuick')) {
      if (normalize(state.q.trim())) {
        clearSearchInput();
      } else {
        state.quick = null;
      }
      renderAll();
    }
  });

  function clearSearchInput() {
    state.q = '';
    $('#searchInput').value = '';
    $('#btnClearSearch').hidden = true;
  }

  let searchTimer = null;
  $('#searchInput').addEventListener('input', function (event) {
    state.q = event.target.value;
    $('#btnClearSearch').hidden = !state.q;
    renderFilterNote();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(function () { renderList(); }, 90);
  });
  $('#btnClearSearch').addEventListener('click', function () {
    clearSearchInput();
    renderList();
    renderFilterNote();
    $('#searchInput').focus();
  });

  $('#sortSelect').addEventListener('change', function (event) {
    state.sort = event.target.value;
    renderList();
  });

  /* ============================== 폼 모달 ============================== */
  function openModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    closeAllModals();
    el.hidden = false;
    document.body.style.overflow = 'hidden';
    const focusable = el.querySelector('input, select, textarea, button');
    if (focusable && id === 'formModal') setTimeout(function () { focusable.focus(); }, 60);
  }
  function closeModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.hidden = true;
    if (!$$('.modal-backdrop').some(function (m) { return !m.hidden; })) {
      document.body.style.overflow = '';
    }
  }
  function closeAllModals() {
    $$('.modal-backdrop').forEach(function (m) { m.hidden = true; });
    document.body.style.overflow = '';
    state.openDetailId = null;
  }

  document.addEventListener('click', function (event) {
    const closer = event.target.closest('[data-close]');
    if (closer) { closeModal(closer.dataset.close); return; }
    if (event.target.classList && event.target.classList.contains('modal-backdrop')) {
      closeModal(event.target.id);
    }
  });

  document.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape') return;
    const open = $$('.modal-backdrop').filter(function (m) { return !m.hidden; });
    if (open.length) closeModal(open[open.length - 1].id);
  });

  function buildSelectOptions() {
    $('#fPlatform').innerHTML = PLATFORMS.map(function (p) {
      return '<option value="' + p + '">' + p + '</option>';
    }).join('');
    $('#fStatus').innerHTML = STATUSES.map(function (s) {
      return '<option value="' + s + '">' + s + '</option>';
    }).join('');
    $('#missionSuggest').innerHTML = SUGGEST_MISSIONS.map(function (m) {
      return '<button type="button" data-suggest="' + m + '">+ ' + m + '</button>';
    }).join('');
  }

  function renderMissionEditor() {
    const wrap = $('#missionEditor');
    if (!state.formMissions.length) {
      wrap.innerHTML = '<li class="m-empty">미션이 없어요. 아래에서 추가하거나 추천 미션을 눌러 보세요.</li>';
      return;
    }
    wrap.innerHTML = state.formMissions.map(function (m, idx) {
      return '<li class="' + (m.done ? 'checked' : '') + '">' +
        '<label><input type="checkbox" data-midx="' + idx + '"' + (m.done ? ' checked' : '') + ' />' +
        '<span>' + escapeHTML(m.text) + '</span></label>' +
        '<button type="button" class="m-del" data-delmission="' + idx + '" aria-label="미션 삭제">✕</button>' +
      '</li>';
    }).join('');
  }

  function appendMission(text) {
    const value = String(text || '').trim();
    if (!value) return;
    if (state.formMissions.some(function (m) { return m.text === value; })) return;
    state.formMissions.push({ text: value, done: false });
    renderMissionEditor();
  }

  $('#missionEditor').addEventListener('change', function (event) {
    const cb = event.target.closest('[data-midx]');
    if (!cb) return;
    const idx = Number(cb.dataset.midx);
    if (state.formMissions[idx]) state.formMissions[idx].done = cb.checked;
    renderMissionEditor();
  });
  $('#missionEditor').addEventListener('click', function (event) {
    const del = event.target.closest('[data-delmission]');
    if (!del) return;
    state.formMissions.splice(Number(del.dataset.delmission), 1);
    renderMissionEditor();
  });
  $('#missionSuggest').addEventListener('click', function (event) {
    const btn = event.target.closest('[data-suggest]');
    if (!btn) return;
    appendMission(btn.dataset.suggest);
  });
  $('#btnAddMission').addEventListener('click', function () {
    const input = $('#missionInput');
    appendMission(input.value);
    input.value = '';
    input.focus();
  });
  $('#missionInput').addEventListener('keydown', function (event) {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    appendMission(event.target.value);
    event.target.value = '';
  });

  $('#fPlatform').addEventListener('change', function (event) {
    if (state.formMissions.length) return;
    defaultMissions(event.target.value).forEach(appendMission);
  });

  $('#fBenefit').addEventListener('blur', function (event) {
    const digits = String(event.target.value || '').replace(/[^\d]/g, '');
    event.target.value = digits ? formatNumber(parseInt(digits, 10)) : '';
  });
  $('#fBenefit').addEventListener('focus', function (event) {
    event.target.value = String(event.target.value || '').replace(/[^\d]/g, '');
  });

  function resetForm() {
    state.editingId = null;
    state.formMissions = [];
    $('#formTitle').textContent = '체험단 추가';
    $('#pasteInput').value = '';
    $('#fTitle').value = '';
    $('#fPlatform').value = '기타';
    $('#fStatus').value = '신청완료';
    $('#fUrl').value = '';
    $('#fApplied').value = todayISO();
    $('#fAnnounce').value = '';
    $('#fDeadline').value = '';
    $('#fBenefit').value = '';
    $('#fMemo').value = '';
    $('#btnDeleteItem').hidden = true;
    renderMissionEditor();
  }

  function fillForm(item) {
    state.editingId = item.id;
    state.formMissions = (item.missions || []).map(function (m) { return { text: m.text, done: !!m.done }; });
    $('#formTitle').textContent = '체험단 수정';
    $('#pasteInput').value = '';
    $('#fTitle').value = item.title || '';
    $('#fPlatform').value = PLATFORMS.indexOf(item.platform) !== -1 ? item.platform : '기타';
    $('#fStatus').value = statusOf(item);
    $('#fUrl').value = item.url || '';
    $('#fApplied').value = item.appliedAt || '';
    $('#fAnnounce').value = item.announceAt || '';
    $('#fDeadline').value = item.deadlineAt || '';
    $('#fBenefit').value = item.benefit ? formatNumber(item.benefit) : '';
    $('#fMemo').value = item.memo || '';
    $('#btnDeleteItem').hidden = false;
    renderMissionEditor();
  }

  function openAddForm() {
    resetForm();
    openModal('formModal');
  }

  function openEditForm(id) {
    const item = state.items.find(function (i) { return i.id === id; });
    if (!item) return;
    fillForm(item);
    openModal('formModal');
  }

  $('#btnAdd').addEventListener('click', openAddForm);
  $('#btnEmptyAdd').addEventListener('click', openAddForm);

  $('#btnAutofill').addEventListener('click', function () {
    const text = $('#pasteInput').value.trim();
    if (!text) { toast('공고나 메모를 먼저 붙여넣어 주세요'); $('#pasteInput').focus(); return; }
    const parsed = parseAnnouncement(text);
    let filled = 0;
    if (parsed.title) { $('#fTitle').value = parsed.title; filled++; }
    if (parsed.platform) { $('#fPlatform').value = parsed.platform; filled++; }
    if (parsed.url) { $('#fUrl').value = parsed.url; filled++; }
    if (parsed.appliedAt) { $('#fApplied').value = parsed.appliedAt; filled++; }
    if (parsed.announceAt) { $('#fAnnounce').value = parsed.announceAt; filled++; }
    if (parsed.deadlineAt) { $('#fDeadline').value = parsed.deadlineAt; filled++; }
    if (parsed.benefit) { $('#fBenefit').value = formatNumber(parsed.benefit); filled++; }

    const chosen = parsed.missions.length ? parsed.missions : defaultMissions(parsed.platform);
    if (chosen.length) {
      const existing = state.formMissions.map(function (m) { return m.text; });
      chosen.forEach(function (text) {
        if (existing.indexOf(text) === -1) state.formMissions.push({ text: text, done: false });
      });
      renderMissionEditor();
      filled++;
    }
    if (!filled) { toast('읽어낼 내용을 찾지 못했어요. 직접 입력해 주세요'); return; }
    toast(filled + '개 항목을 자동으로 채웠어요');
  });

  async function saveForm() {
    const title = $('#fTitle').value.trim();
    if (!title) {
      toast('제목을 입력해 주세요');
      $('#fTitle').focus();
      return;
    }
    const benefitDigits = String($('#fBenefit').value || '').replace(/[^\d]/g, '');
    const data = {
      title: title,
      platform: $('#fPlatform').value || '기타',
      status: normalizeStatus($('#fStatus').value),
      url: $('#fUrl').value.trim(),
      appliedAt: $('#fApplied').value || '',
      announceAt: $('#fAnnounce').value || '',
      deadlineAt: $('#fDeadline').value || '',
      benefit: benefitDigits ? parseInt(benefitDigits, 10) : 0,
      memo: $('#fMemo').value.trim(),
      missions: state.formMissions.map(function (m) { return { text: m.text, done: !!m.done }; })
    };

    try {
      if (state.editingId) {
        const item = state.items.find(function (i) { return i.id === state.editingId; });
        if (!item) { toast('항목을 찾지 못했어요'); return; }
        Object.keys(data).forEach(function (k) { item[k] = data[k]; });
        item.updatedAt = new Date().toISOString();
        await dbPut(item);
        toast('수정했어요');
      } else {
        const now = new Date().toISOString();
        const item = Object.assign({ id: uid(), createdAt: now, updatedAt: now, sample: false }, data);
        await dbPut(item);
        state.items.push(item);
        toast('추가했어요');
      }
      closeModal('formModal');
      renderAll();
    } catch (e) {
      console.error(e);
      toast('저장에 실패했어요. 잠시 뒤 다시 시도해 주세요');
    }
  }

  $('#btnSaveItem').addEventListener('click', saveForm);

  $('#btnDeleteItem').addEventListener('click', function () {
    if (!state.editingId) return;
    const item = state.items.find(function (i) { return i.id === state.editingId; });
    if (!item) return;
    if (!window.confirm("'" + item.title + "' 기록을 삭제할까요? 되돌릴 수 없어요.")) return;
    deleteItem(item.id).then(function () {
      closeModal('formModal');
      toast('삭제했어요');
    });
  });

  async function deleteItem(id) {
    try { await dbDelete(id); } catch (e) { console.error(e); }
    state.items = state.items.filter(function (i) { return i.id !== id; });
    if (state.openDetailId === id) { state.openDetailId = null; closeModal('detailModal'); }
    renderAll();
  }

  /* ============================== 상세 모달 ============================== */
  function openDetail(id) {
    const item = state.items.find(function (i) { return i.id === id; });
    if (!item) return;
    renderDetail(item);
    openModal('detailModal');
    state.openDetailId = id;
  }

  function renderDetail(item) {
    const info = ddayInfo(item);
    const missions = item.missions || [];
    const doneCount = missions.filter(function (m) { return m.done; }).length;

    const hero = info ? '<div class="dday-hero ' + (info.overdue ? 'overdue' : info.today ? 'today' : '') + '">' +
      '<div><div class="hero-label">' + (info.overdue ? '기한이 지났어요' : info.today ? '오늘까지예요' : info.kind + '까지 ' + info.days + '일 남았어요') + '</div>' +
      '<div class="hero-date">' + fmtFullDate(info.date) + ' · ' + info.kind + '</div></div>' +
      '<div class="hero-dday">' + (info.overdue ? 'D+' + Math.abs(info.days) : info.label) + '</div>' +
    '</div>' : '';

    const infoRows = [];
    if (item.appliedAt) infoRows.push(['신청일', fmtFullDate(item.appliedAt)]);
    if (item.announceAt) infoRows.push(['발표일', fmtFullDate(item.announceAt)]);
    if (item.deadlineAt) infoRows.push(['리뷰 마감일', fmtFullDate(item.deadlineAt)]);
    if (item.benefit) infoRows.push(['예상 혜택', formatNumber(item.benefit) + '원', 'money']);
    if (item.url) {
      infoRows.push(['공고', '<a href="' + escapeHTML(item.url) + '" target="_blank" rel="noopener noreferrer">바로 열기 ↗</a>']);
    }

    const detailBody = $('#detailBody');
    detailBody.innerHTML =
      '<div class="detail-head-card">' +
        '<div class="detail-badges">' +
          '<span class="status-chip ' + (STATUS_TONE[statusOf(item)] || 'st-muted') + '">' + escapeHTML(statusOf(item)) + '</span>' +
          '<span class="platform-tag">' + escapeHTML(item.platform || '기타') + '</span>' +
          (item.sample ? '<span class="platform-tag">예시</span>' : '') +
        '</div>' +
        '<h3 class="detail-title">' + escapeHTML(item.title) + '</h3>' +
        (info ? '<p class="detail-sub">' + info.kind + '까지 ' + (info.days >= 0 ? info.days + '일' : Math.abs(info.days) + '일 지남') + '</p>' : '') +
      '</div>' +
      hero +
      (infoRows.length ? '<section class="detail-section"><h3>일정 · 혜택</h3>' +
        infoRows.map(function (row) {
          return '<div class="info-row"><span class="k">' + row[0] + '</span><span class="v ' + (row[2] || '') + '">' + row[1] + '</span></div>';
        }).join('') +
        ((item.announceAt || item.deadlineAt) ? '<button type="button" class="section-ics" id="dIcs">캘린더(.ics)로 저장</button>' : '') +
        '</section>' : '') +
      '<section class="detail-section"><h3>미션 ' + doneCount + '/' + missions.length + '</h3>' +
        (missions.length ?
          '<ul class="detail-missions">' + missions.map(function (m, idx) {
            return '<li class="' + (m.done ? 'checked' : '') + '"><label>' +
              '<input type="checkbox" data-dmission="' + idx + '"' + (m.done ? ' checked' : '') + ' />' +
              '<span>' + escapeHTML(m.text) + '</span></label></li>';
          }).join('') + '</ul>'
          : '<p class="none">등록된 미션이 없어요. 수정에서 추가할 수 있어요.</p>') +
      '</section>' +
      '<section class="detail-section"><h3>상태</h3><div class="status-grid">' +
        STATUSES.map(function (s) {
          return '<button type="button" data-dstatus="' + s + '" aria-pressed="' + (statusOf(item) === s) + '">' + s + '</button>';
        }).join('') +
      '</div></section>' +
      '<section class="detail-section"><h3>메모</h3>' +
        (item.memo ? '<div class="detail-memo">' + escapeHTML(item.memo) + '</div>' : '<div class="detail-memo empty">메모가 없어요.</div>') +
      '</section>';

    let actions = '';
    if (item.url) actions += '<button type="button" class="btn-primary" id="dOpen">공고 열기</button>';
    else actions += '<button type="button" class="btn-ghost" data-close="detailModal">닫기</button>';
    actions += '<button type="button" class="btn-ghost" id="dEdit">수정</button>';
    actions += '<button type="button" class="btn-ghost" id="dDelete" style="color:#d65a31">삭제</button>';
    $('#detailActions').innerHTML = actions;

    const openBtn = $('#dOpen');
    if (openBtn) openBtn.addEventListener('click', function () { window.open(item.url, '_blank', 'noopener'); });
    const icsBtn = $('#dIcs');
    if (icsBtn) icsBtn.addEventListener('click', function () { downloadItemICS(item); });
    $('#dEdit').addEventListener('click', function () { openEditForm(item.id); });
    $('#dDelete').addEventListener('click', function () {
      if (!window.confirm("'" + item.title + "' 기록을 삭제할까요? 되돌릴 수 없어요.")) return;
      deleteItem(item.id).then(function () { toast('삭제했어요'); });
    });
  }

  $('#detailBody').addEventListener('change', function (event) {
    const cb = event.target.closest('[data-dmission]');
    if (!cb) return;
    const item = state.items.find(function (i) { return i.id === state.openDetailId; });
    if (!item) return;
    const idx = Number(cb.dataset.dmission);
    if (!item.missions[idx]) return;
    item.missions[idx].done = cb.checked;
    item.updatedAt = new Date().toISOString();
    dbPut(item).catch(function (e) { console.error(e); });
    renderDetail(item);
    renderList();
    renderSummary();
  });

  $('#detailBody').addEventListener('click', function (event) {
    const btn = event.target.closest('[data-dstatus]');
    if (!btn) return;
    const item = state.items.find(function (i) { return i.id === state.openDetailId; });
    if (!item) return;
    const status = btn.dataset.dstatus;
    if (STATUSES.indexOf(status) === -1) return;
    item.status = status;
    item.updatedAt = new Date().toISOString();
    dbPut(item).catch(function (e) { console.error(e); });
    renderDetail(item);
    renderAll();
    toast("'" + status + "' 상태로 바꿨어요");
  });

  /* ============================== 통계 ============================== */
  function openStats() {
    const s = computeSummary(state.items);
    const counts = statusCounts(state.items);
    const plats = platformStats(state.items);

    const bars = STATUSES.map(function (name) {
      const n = counts[name];
      const pct = s.total ? Math.round((n / s.total) * 100) : 0;
      return '<div class="status-bar-row"><span class="name">' + name + '</span>' +
        '<span class="track"><i style="width:' + pct + '%"></i></span>' +
        '<span class="num">' + n + '</span></div>';
    }).join('');

    const platformRows = plats.length ? plats.map(function (p) {
      return '<tr><td>' + escapeHTML(p.platform) + '</td><td class="num">' + p.total + '</td>' +
        '<td class="num win">' + p.wins + '</td><td class="num">' + (p.benefit ? formatNumber(p.benefit) + '원' : '-') + '</td></tr>';
    }).join('') : '<tr><td colspan="4" style="color:#a7a294">아직 기록이 없어요</td></tr>';

    $('#statsBody').innerHTML =
      '<div class="stat-hero">' +
        '<div class="rate-row">' +
          '<div><div class="rate-big">' + s.winRate + '%</div><div class="rate-cap">전체 신청 ' + s.total + '건 중 당첨 ' + s.wins + '건</div></div>' +
          '<div class="rate-side">당첨<br><strong>' + s.wins + '</strong>건</div>' +
        '</div>' +
      '</div>' +
      '<div class="stat-grid">' +
        '<div class="stat-box"><div class="k">총 신청</div><div class="v">' + s.total + '건</div></div>' +
        '<div class="stat-box"><div class="k">당첨</div><div class="v">' + s.wins + '건</div></div>' +
        '<div class="stat-box"><div class="k">발표 완료 기준 당첨률</div><div class="v">' + s.decidedRate + '%</div></div>' +
        '<div class="stat-box accent"><div class="k">누적 당첨 혜택</div><div class="v">' + formatNumber(s.benefitSum) + '원</div></div>' +
      '</div>' +
      '<section class="stat-section"><h3>상태별 분포</h3><div class="status-bars">' + bars + '</div></section>' +
      '<section class="stat-section"><h3>플랫폼별 성과</h3>' +
        '<table class="platform-table"><thead><tr><th>플랫폼</th><th class="num">신청</th><th class="num">당첨</th><th class="num">혜택</th></tr></thead>' +
        '<tbody>' + platformRows + '</tbody></table>' +
      '</section>' +
      '<p class="alert-note">당첨률은 전체 신청 대비, 발표 완료 기준은 결과가 나온 신청(당첨·미당첨·완료) 대비예요.</p>';

    openModal('statsModal');
  }

  $('#btnStats').addEventListener('click', openStats);

  /* ============================== 알림 ============================== */
  const NOTIFY_KEY = 'tm-notified';

  function upcomingList() {
    return state.items.map(function (item) {
      return { item: item, d: ddayInfo(item) };
    }).filter(function (row) {
      return row.d && row.d.days >= -14 && row.d.days <= 7;
    }).sort(function (a, b) { return a.d.days - b.d.days; });
  }

  function updateAlertDot() {
    const dot = $('#alertDot');
    const count = state.items.filter(function (i) {
      const d = ddayInfo(i);
      return d && d.urgent;
    }).length;
    dot.hidden = count === 0;
  }

  function notifyStateText() {
    if (!('Notification' in window)) return '이 브라우저는 알림을 지원하지 않아요';
    if (Notification.permission === 'granted') return '브라우저 알림이 켜져 있어요';
    if (Notification.permission === 'denied') return '브라우저 설정에서 알림이 꺼져 있어요';
    return '알림을 허용하면 7일 전·1일 전에 알려드려요';
  }

  function openAlerts() {
    const rows = upcomingList();
    const listHTML = rows.length ? '<ul class="alert-list">' + rows.map(function (row) {
      const d = row.d;
      return '<li class="alert-item">' +
        '<span class="a-dday ' + (d.overdue ? 'overdue' : d.today ? 'today' : 'soon') + '">' + (d.overdue ? '지남' : d.label) + '</span>' +
        '<span class="a-main"><span class="a-title">' + escapeHTML(row.item.title) + '</span>' +
        '<span class="a-sub">' + escapeHTML(row.item.platform || '기타') + ' · ' + d.kind + ' ' + fmtShortDate(d.date) + ' · ' + escapeHTML(row.item.status) + '</span></span>' +
      '</li>';
    }).join('') + '</ul>' : '<div class="alert-empty">7일 안에 챙길 일정이 없어요 🎉</div>';

    const canAsk = ('Notification' in window) && Notification.permission === 'default';
    const granted = ('Notification' in window) && Notification.permission === 'granted';

    $('#alertBody').innerHTML =
      '<div class="notif-state' + (granted ? ' on' : '') + '"><span>' + notifyStateText() + '</span>' +
        (canAsk ? '<button type="button" id="btnEnableNotif">알림 허용</button>' :
          granted ? '<button type="button" id="btnTestNotif">테스트</button>' : '') +
      '</div>' +
      '<p class="alert-note">앱을 열 때 발표일·리뷰 마감일을 기준으로 7일 전, 1일 전, 당일을 알려드려요. 앱을 닫아 두면 브라우저 알림은 오지 않으니 하루 한 번 열어 주세요.</p>' +
      listHTML;

    $('#alertActions').innerHTML =
      '<button type="button" class="btn-ghost" id="aAllIcs">전체 일정 .ics</button>' +
      '<button type="button" class="btn-primary" data-close="alertModal">닫기</button>';

    const enableBtn = $('#btnEnableNotif');
    if (enableBtn) enableBtn.addEventListener('click', requestNotifyPermission);
    const testBtn = $('#btnTestNotif');
    if (testBtn) testBtn.addEventListener('click', function () {
      sendNotification('테스트 알림', '마감 알림이 잘 도착했어요.');
      toast('테스트 알림을 보냈어요');
    });
    $('#aAllIcs').addEventListener('click', function () { downloadICS(state.items); });

    openModal('alertModal');
  }

  async function requestNotifyPermission() {
    if (!('Notification' in window)) { toast('이 브라우저는 알림을 지원하지 않아요'); return; }
    try {
      const result = await Notification.requestPermission();
      if (result === 'granted') toast('알림을 켰어요');
      else toast('알림이 허용되지 않았어요');
    } catch (e) {
      toast('알림 설정을 열 수 없어요');
    }
    openAlerts();
  }

  function sendNotification(title, body, tag) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    try {
      const n = new Notification(title, { body: body, icon: 'icons/icon-192.png', tag: tag || 'trial-manager' });
      setTimeout(function () { try { n.close(); } catch (e) {} }, 12000);
    } catch (e) { console.warn('알림 실패', e); }
  }

  function maybeNotify() {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    let sent = {};
    try { sent = JSON.parse(localStorage.getItem(NOTIFY_KEY) || '{}'); } catch (e) { sent = {}; }
    const today = todayISO();
    let changed = false;
    state.items.forEach(function (item) {
      const d = ddayInfo(item);
      if (!d) return;
      if (!(d.days === 7 || d.days === 1 || d.days === 0)) return;
      const key = today + ':' + item.id + ':' + d.days;
      if (sent[key]) return;
      sent[key] = 1;
      changed = true;
      const when = d.days === 0 ? '오늘' : d.days === 1 ? '내일' : d.days + '일 뒤';
      sendNotification('체험단 ' + d.kind + ' ' + d.label, item.title + ' · ' + when + ' ' + d.kind + '이에요', 'trial-manager-' + item.id);
    });
    if (changed) {
      const keys = Object.keys(sent);
      if (keys.length > 300) keys.slice(0, keys.length - 300).forEach(function (k) { delete sent[k]; });
      try { localStorage.setItem(NOTIFY_KEY, JSON.stringify(sent)); } catch (e) {}
    }
  }

  $('#btnAlerts').addEventListener('click', openAlerts);

  /* ============================== .ics ============================== */
  function icsEscape(str) {
    return String(str == null ? '' : str)
      .replace(/\\/g, '\\\\')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,')
      .replace(/\r?\n/g, '\\n');
  }
  function icsDateValue(iso) { return String(iso || '').replace(/-/g, ''); }
  function icsNextDay(iso) {
    const d = parseISODate(iso);
    if (!d) return iso;
    d.setDate(d.getDate() + 1);
    return toISODate(d);
  }
  function icsStamp(date) {
    const d = date || new Date();
    return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  }

  function buildICS(items) {
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Trial Manager//체험단 당첨 관리//KO',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'X-WR-CALNAME:체험단 일정'
    ];
    const stamp = icsStamp(new Date());
    (items || []).forEach(function (item) {
      const base = [
        ['announce', item.announceAt, '발표일'],
        ['deadline', item.deadlineAt, '리뷰 마감']
      ];
      base.forEach(function (pair) {
        const kindKey = pair[0], iso = pair[1], label = pair[2];
        if (!iso || !parseISODate(iso)) return;
        const desc = [
          '플랫폼: ' + (item.platform || '기타'),
          '상태: ' + (item.status || ''),
          item.benefit ? '혜택: ' + formatNumber(item.benefit) + '원' : '',
          item.url ? '공고: ' + item.url : ''
        ].filter(Boolean).join('\n');
        lines.push('BEGIN:VEVENT');
        lines.push('UID:' + item.id + '-' + kindKey + '@trial-manager');
        lines.push('DTSTAMP:' + stamp);
        lines.push('DTSTART;VALUE=DATE:' + icsDateValue(iso));
        lines.push('DTEND;VALUE=DATE:' + icsDateValue(icsNextDay(iso)));
        lines.push('SUMMARY:' + icsEscape('[체험단] ' + item.title + ' — ' + label));
        lines.push('DESCRIPTION:' + icsEscape(desc));
        lines.push('TRANSP:TRANSPARENT');
        lines.push('BEGIN:VALARM');
        lines.push('TRIGGER:-P1D');
        lines.push('ACTION:DISPLAY');
        lines.push('DESCRIPTION:' + icsEscape('[체험단] ' + item.title + ' ' + label + ' 하루 전'));
        lines.push('END:VALARM');
        lines.push('END:VEVENT');
      });
    });
    lines.push('END:VCALENDAR');
    return lines.join('\r\n') + '\r\n';
  }

  function downloadBlob(filename, blob) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 3000);
  }

  function downloadICS(items) {
    const list = (items || []).filter(function (i) { return i.announceAt || i.deadlineAt; });
    if (!list.length) { toast('내보낼 날짜가 없어요'); return; }
    const ics = buildICS(list);
    downloadBlob('체험단-일정-' + todayISO().replace(/-/g, '') + '.ics', new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
    toast(list.length + '건의 일정을 .ics로 내려받았어요');
  }

  function downloadItemICS(item) {
    if (!item.announceAt && !item.deadlineAt) { toast('발표일이나 마감일을 먼저 적어 주세요'); return; }
    const ics = buildICS([item]);
    const safe = String(item.title || '체험단').replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 30);
    downloadBlob(safe + '.ics', new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
    toast('.ics 파일을 내려받았어요');
  }

  $('#btnFootIcs').addEventListener('click', function () { downloadICS(state.items); });

  /* ============================== JSON 백업 ============================== */
  function exportJSON() {
    const payload = {
      app: 'trial-manager',
      version: 1,
      exportedAt: new Date().toISOString(),
      items: state.items
    };
    downloadBlob('체험단-백업-' + todayISO().replace(/-/g, '') + '.json',
      new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
    toast(state.items.length + '건을 JSON으로 백업했어요');
  }

  function openBackup() {
    $('#backupBody').innerHTML =
      '<div class="backup-card primary-card"><h3>내보내기</h3>' +
        '<p>모든 기록을 JSON 파일 하나로 저장해요. 기기를 바꾸거나 브라우저 데이터를 지우기 전에 받아 두세요.</p>' +
        '<button type="button" id="bExport">JSON 내보내기</button>' +
        '<p class="backup-meta">현재 기록 ' + state.items.length + '건 · ' + fmtTodayLabel() + '</p>' +
      '</div>' +
      '<div class="backup-card"><h3>가져오기</h3>' +
        '<p>백업한 JSON을 불러와요. 같은 id의 기록은 더 최근 것으로 바뀌어요.</p>' +
        '<button type="button" id="bMerge">불러와서 합치기</button>' +
        '<p style="height:8px"></p>' +
        '<button type="button" id="bReplace" style="border-color:#f0d4ca;background:#fdf5f2;color:#bd4a24">불러와서 교체하기</button>' +
      '</div>' +
      '<div class="backup-card"><h3>텍스트로 합치기</h3>' +
        '<p>피클이 채팅으로 보내준 JSON을 그대로 붙여넣고 버튼을 누르면 지금 기록에 합쳐져요. ' +
          '목록 <b>[ … ]</b>·<b>{"items": [ … ]}</b>·낱개 <b>{ … }</b> 모두 됩니다.</p>' +
        '<textarea id="importText" rows="5" spellcheck="false" autocomplete="off" ' +
          'placeholder=\'{"items": [ { "title": "라운드랩 독도 토너 체험단", "platform": "인스타그램" } ]}\'></textarea>' +
        '<button type="button" id="bMergeText">텍스트로 합치기</button>' +
      '</div>' +
      '<div class="backup-card"><h3>초기화</h3>' +
        '<p>이 브라우저에 저장된 모든 기록을 지워요. 내보내기 후에 눌러 주세요.</p>' +
        '<button type="button" id="bWipe" style="border-color:#f0d4ca;background:#fdf5f2;color:#bd4a24">전체 기록 삭제</button>' +
      '</div>';

    $('#bExport').addEventListener('click', exportJSON);

    $('#bMerge').addEventListener('click', function () {
      state.importMode = 'merge';
      $('#importFile').click();
    });
    $('#bReplace').addEventListener('click', function () {
      state.importMode = 'replace';
      $('#importFile').click();
    });
    $('#bMergeText').addEventListener('click', importPastedText);
    $('#bWipe').addEventListener('click', async function () {
      if (!window.confirm('이 기기에 저장된 체험단 기록을 모두 지울까요? 되돌릴 수 없어요.')) return;
      try { await dbClear(); } catch (e) { console.error(e); }
      state.items = [];
      closeModal('backupModal');
      renderAll();
      toast('모든 기록을 지웠어요');
    });

    openModal('backupModal');
  }

  $('#btnBackup').addEventListener('click', openBackup);
  $('#btnFootBackup').addEventListener('click', openBackup);

  function normalizeImported(raw) {
    const arr = Array.isArray(raw)
      ? raw
      : (raw && Array.isArray(raw.items)
        ? raw.items
        : (raw && typeof raw === 'object' && String(raw.title || '').trim() ? [raw] : null));
    if (!arr) return null;
    const out = [];
    arr.forEach(function (entry) {
      if (!entry || typeof entry !== 'object') return;
      const title = String(entry.title || '').trim();
      if (!title) return;
      const now = new Date().toISOString();
      out.push({
        id: entry.id ? String(entry.id) : uid(),
        title: title,
        platform: PLATFORMS.indexOf(entry.platform) !== -1 ? entry.platform : (entry.platform ? String(entry.platform) : '기타'),
        status: normalizeStatus(entry.status),
        url: entry.url ? String(entry.url) : '',
        appliedAt: entry.appliedAt ? String(entry.appliedAt).slice(0, 10) : '',
        announceAt: entry.announceAt ? String(entry.announceAt).slice(0, 10) : '',
        deadlineAt: entry.deadlineAt ? String(entry.deadlineAt).slice(0, 10) : '',
        benefit: Number(entry.benefit) || 0,
        memo: entry.memo ? String(entry.memo) : '',
        missions: Array.isArray(entry.missions) ? entry.missions.filter(function (m) {
          return m && typeof m.text === 'string' && m.text.trim();
        }).map(function (m) { return { text: m.text.trim(), done: !!m.done }; }) : [],
        createdAt: entry.createdAt || now,
        updatedAt: entry.updatedAt || now,
        sample: !!entry.sample
      });
    });
    return out;
  }

  /* 같은 id는 더 최근(updatedAt) 것으로, 새 id는 더해서 합친다. */
  function mergeCollections(base, incoming) {
    const map = {};
    (base || []).forEach(function (i) { map[i.id] = i; });
    (incoming || []).forEach(function (i) {
      const old = map[i.id];
      if (!old || String(i.updatedAt) >= String(old.updatedAt)) map[i.id] = i;
    });
    return Object.keys(map).map(function (k) { return map[k]; });
  }

  async function persistAll(list) {
    await dbClear();
    for (let i = 0; i < list.length; i++) await dbPut(list[i]);
  }

  /* 채팅으로 받은 JSON은 ```json … ``` 코드블록이나 BOM이 섞여 오기도 한다. */
  function stripJsonWrapping(text) {
    let t = String(text == null ? '' : text).replace(/^\uFEFF/, '').trim();
    const fence = /^```[a-zA-Z]*\s*\n?([\s\S]*?)\n?```$/.exec(t);
    if (fence) t = fence[1].trim();
    return t;
  }

  async function importPastedText() {
    const box = $('#importText');
    if (!box) return;
    const raw = stripJsonWrapping(box.value);
    if (!raw) { toast('붙여넣은 텍스트가 비어 있어요'); box.focus(); return; }
    let parsed;
    try { parsed = JSON.parse(raw); } catch (e) {
      toast('JSON 형식이 아니에요. 피클이 보내준 JSON을 그대로 붙여넣어 주세요');
      box.focus();
      return;
    }
    const items = normalizeImported(parsed);
    if (!items) { toast('체험단 목록이 담긴 JSON이 아니에요'); return; }
    if (!items.length) { toast('합칠 체험단 기록이 없어요'); return; }
    const merged = mergeCollections(state.items, items);
    try {
      await persistAll(merged);
    } catch (e) {
      console.error(e);
      toast('저장에 실패했어요. 잠시 뒤 다시 시도해 주세요');
      return;
    }
    state.items = merged;
    box.value = '';
    renderAll();
    const meta = $('#backupBody .backup-meta');
    if (meta) meta.textContent = '현재 기록 ' + state.items.length + '건 · ' + fmtTodayLabel();
    toast(items.length + '건을 합쳐서 저장했어요');
  }

  $('#importFile').addEventListener('change', function (event) {
    const file = event.target.files && event.target.files[0];
    event.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async function () {
      let parsed;
      try { parsed = JSON.parse(String(reader.result)); } catch (e) {
        toast('JSON 파일을 읽지 못했어요');
        return;
      }
      const items = normalizeImported(parsed);
      if (!items) { toast('체험단 백업 파일이 아니에요'); return; }
      if (!items.length) { toast('불러올 체험단 기록이 없어요'); return; }
      const mode = state.importMode;
      if (mode === 'replace' && state.items.length) {
        if (!window.confirm('지금 기록을 모두 지우고 불러온 ' + items.length + '건으로 바꿀까요?')) return;
      }
      const merged = mode === 'replace' ? items : mergeCollections(state.items, items);
      try {
        await persistAll(merged);
      } catch (e) {
        console.error(e);
        toast('저장에 실패했어요');
        return;
      }
      state.items = merged;
      closeModal('backupModal');
      renderAll();
      toast(items.length + '건을 불러왔어요');
    };
    reader.readAsText(file);
  });

  /* ============================== 이벤트 찾기 ============================== */
  const PICKLE_REQUEST_TEXT = '오늘 로그인 없이 응모 가능한 공공기관·지자체 경품 이벤트 새로 찾아서 알려줘';

  const FIND_LINKS = [
    {
      q: '"만족도 조사" 모바일 상품권 네이버폼',
      label: '"만족도 조사" 모바일 상품권 네이버폼',
      sub: '설문만 하면 상품권·기프티콘을 주는 기관 설문'
    },
    {
      q: '"웹진" "퀴즈" 기프티콘',
      label: '"웹진" "퀴즈" 기프티콘',
      sub: '기관 웹진·소식지 퀴즈 경품'
    },
    {
      q: '공공기관 지자체 경품 이벤트 응모',
      label: '공공기관·지자체 경품 이벤트',
      sub: '구청·공단·협회가 여는 추첨 이벤트'
    }
  ];

  function findSearchURL(query) {
    return 'https://www.google.com/search?q=' + encodeURIComponent(query) + '&hl=ko';
  }

  function openFind() {
    const links = FIND_LINKS.map(function (l) {
      return '<a class="find-link" href="' + escapeHTML(findSearchURL(l.q)) + '" target="_blank" rel="noopener noreferrer">' +
        '<span class="find-link-label">' + escapeHTML(l.label) + '</span>' +
        '<span class="find-link-sub">' + escapeHTML(l.sub) + '</span>' +
      '</a>';
    }).join('');

    $('#findBody').innerHTML =
      '<div class="find-card"><h3>검색해서 바로 찾기</h3>' +
        '<p>누르면 새 탭에서 열려요. 마음에 드는 공고는 [+ 추가]의 붙여넣기 칸에 넣고 [자동 채우기]를 누르면 정리돼요.</p>' +
        links +
      '</div>' +
      '<div class="find-card"><h3>피클에게 새로 찾아 달라고 하기</h3>' +
        '<p>아래 문구를 복사해 피클 채팅에 붙여넣으면, 오늘 응모할 수 있는 이벤트를 찾아 정리해 줘요.</p>' +
        '<p class="find-request" id="findRequestText">' + escapeHTML(PICKLE_REQUEST_TEXT) + '</p>' +
        '<button type="button" id="btnCopyRequest">피클에게 요청 문구 복사</button>' +
      '</div>';

    $('#btnCopyRequest').addEventListener('click', copyPickleRequest);
    openModal('findModal');
  }

  function copyTextFallback(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    let ok = false;
    try {
      ta.select();
      ta.setSelectionRange(0, text.length);
      ok = document.execCommand('copy');
    } catch (e) {
      ok = false;
    }
    document.body.removeChild(ta);
    return ok;
  }

  function copyPickleRequest() {
    const done = function () { toast('복사했어요. 피클 채팅에 붙여넣어 주세요'); };
    const fail = function () { toast('자동 복사가 안 됐어요. 위 문구를 길게 눌러 복사해 주세요'); };
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(PICKLE_REQUEST_TEXT).then(done).catch(function () {
        if (copyTextFallback(PICKLE_REQUEST_TEXT)) done(); else fail();
      });
      return;
    }
    if (copyTextFallback(PICKLE_REQUEST_TEXT)) done(); else fail();
  }

  $('#btnFindEvent').addEventListener('click', openFind);

  /* ============================== 예시 데이터 ============================== */
  function buildSamples() {
    const base = Date.now();
    const stamp = function (minutesAgo) { return new Date(base - minutesAgo * 60000).toISOString(); };
    return [
      {
        id: 'sample-toner',
        title: '라운드랩 1025 독도 토너 체험단',
        platform: '인스타그램',
        status: '신청완료',
        url: '',
        appliedAt: isoOffset(-2),
        announceAt: isoOffset(3),
        deadlineAt: isoOffset(10),
        benefit: 29000,
        memo: '예시 데이터예요. 필요 없으면 [예시 비우기]로 지우면 됩니다.',
        missions: [
          { text: '팔로우', done: true },
          { text: '좋아요', done: true },
          { text: '댓글', done: true },
          { text: '포토리뷰', done: false }
        ],
        createdAt: stamp(180), updatedAt: stamp(180), sample: true
      },
      {
        id: 'sample-amore',
        title: '아모레몰 써봐야안다 샘플 키트',
        platform: '아모레몰',
        status: '당첨',
        url: '',
        appliedAt: isoOffset(-9),
        announceAt: isoOffset(-1),
        deadlineAt: isoOffset(2),
        benefit: 15000,
        memo: '당첨 문자를 받으면 배송지를 확인하세요. (예시)',
        missions: [
          { text: '포토리뷰', done: false },
          { text: '해시태그', done: false }
        ],
        createdAt: stamp(120), updatedAt: stamp(90), sample: true
      },
      {
        id: 'sample-blog',
        title: '성수동 홈카페 원두 블로그 후기단',
        platform: '블로그',
        status: '완료',
        url: '',
        appliedAt: isoOffset(-30),
        announceAt: isoOffset(-22),
        deadlineAt: isoOffset(-16),
        benefit: 18000,
        memo: '리뷰 등록까지 마친 예시예요.',
        missions: [
          { text: '블로그 후기', done: true },
          { text: '해시태그', done: true }
        ],
        createdAt: stamp(60), updatedAt: stamp(30), sample: true
      }
    ];
  }

  async function seedSamplesIfEmpty() {
    if (state.items.length) return;
    try {
      if (localStorage.getItem('tm-seeded') === '1') return;
    } catch (e) { /* localStorage를 쓸 수 없어도 진행 */ }
    const samples = buildSamples();
    for (let i = 0; i < samples.length; i++) {
      try { await dbPut(samples[i]); } catch (e) { console.error(e); }
    }
    state.items = samples;
    try { localStorage.setItem('tm-seeded', '1'); } catch (e) {}
  }

  $('#btnClearSamples').addEventListener('click', async function () {
    if (!window.confirm('예시 데이터 3건을 지울까요? 직접 추가한 기록은 그대로 남아요.')) return;
    const samples = state.items.filter(function (i) { return i.sample; });
    for (let i = 0; i < samples.length; i++) {
      try { await dbDelete(samples[i].id); } catch (e) { console.error(e); }
    }
    state.items = state.items.filter(function (i) { return !i.sample; });
    try { localStorage.setItem('tm-seeded', '1'); } catch (e) {}
    renderAll();
    toast('예시 데이터를 지웠어요');
  });

  /* ============================== 시작 ============================== */
  function registerSW() {
    if (!('serviceWorker' in navigator)) return;
    if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') return;
    // 이미 예전 버전이 깔린 브라우저라면, 새 버전이 제어를 넘겨받는 순간 한 번만 새로고침해
    // 예전 캐시의 화면 대신 바로 새 화면을 보여 준다.
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (!hadController || reloaded) return;
      reloaded = true;
      window.location.reload();
    });
    navigator.serviceWorker.register('sw.js').catch(function (e) {
      console.warn('Service Worker 등록 실패', e);
    });
  }

  async function init() {
    buildSelectOptions();
    renderMissionEditor();
    $('#todayLabel').textContent = fmtTodayLabel();

    try {
      state.items = (await dbGetAll()).map(migrateStoredStatus);
    } catch (e) {
      console.error(e);
      state.items = [];
      toast('저장소를 열지 못했어요. 시크릿 모드에서는 기록이 유지되지 않아요');
    }

    try {
      await seedSamplesIfEmpty();
    } catch (e) { console.error(e); }

    state.items.sort(function (a, b) { return (a.createdAt || '').localeCompare(b.createdAt || ''); });
    renderAll();
    registerSW();

    setTimeout(function () {
      maybeNotify();
      if ('Notification' in window && Notification.permission === 'granted') updateAlertDot();
    }, 1200);
  }

  document.addEventListener('DOMContentLoaded', init);

  /* 테스트/디버깅용 (읽기 전용 함수 노출) */
  window.__TM = {
    parseAnnouncement: parseAnnouncement,
    parseMissions: parseMissions,
    parseBenefit: parseBenefit,
    detectPlatform: detectPlatform,
    detectTitle: detectTitle,
    extractDates: extractDates,
    computeSummary: computeSummary,
    ddayInfo: ddayInfo,
    actionInfo: actionInfo,
    buildICS: buildICS,
    defaultMissions: defaultMissions,
    normalizeStatus: normalizeStatus,
    normalizeImported: normalizeImported,
    STATUSES: STATUSES,
    state: state
  };
})();
