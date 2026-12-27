#!/usr/bin/env node
/* 용인 와이페이(경기지역화폐) 가맹점 수집 → ypay-map/data/yongin.json
 *
 *   GG_API_KEY=경기데이터드림인증키 node ypay-map/tools/fetch_ypay.mjs
 *   (선택) KAKAO_REST_KEY=카카오REST키  → 좌표가 빈 가맹점을 주소로 찾아 채운다
 *
 * 자료: 경기데이터드림 'RegionMnyFacltStus'(경기지역화폐 가맹점 현황)
 *   https://openapi.gg.go.kr/RegionMnyFacltStus?KEY=…&Type=json&pIndex=1&pSize=1000&SIGUN_NM=용인시
 * 브라우저에서 바로 부르면 CORS·인증키 노출 문제가 있어, 미리 받아 정적 JSON 으로 만든다.
 * 인증키는 코드에 넣지 않는다(환경 변수 또는 GitHub Actions 비밀값 GG_API_KEY).
 * Node 18 이상(내장 fetch), 다른 패키지 필요 없음. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = process.env.OUT || path.join(HERE, '..', 'data', 'yongin.json');
const KEY = (process.env.GG_API_KEY || '').trim();
const REST = (process.env.KAKAO_REST_KEY || '').trim();
const SIGUN = process.env.SIGUN_NM || '용인시';
const BASE = 'https://openapi.gg.go.kr/RegionMnyFacltStus';
const PAGE = 1000;

if (!KEY) { console.error('GG_API_KEY 환경 변수가 없어요. 경기데이터드림(data.gg.go.kr)에서 인증키를 받아 넣어 주세요.'); process.exit(1); }

// 필드 이름이 바뀌어도 버티도록 후보를 여러 개 둔다 (첫 줄의 키를 로그로 남긴다)
const pick = (r, ...ks) => { for (const k of ks) if (r[k] != null && String(r[k]).trim() !== '') return String(r[k]).trim(); return ''; };
const F = {
  name: ['CMPNM_NM', 'BIZPLC_NM', 'FRCS_NM'],
  ind: ['INDUTYPE_NM', 'BIZCOND_NM', 'INDUTYPE_DIV_NM'],
  road: ['REFINE_ROADNM_ADDR', 'ROADNM_ADDR'],
  lot: ['REFINE_LOTNO_ADDR', 'LOTNO_ADDR'],
  tel: ['TELNO', 'TEL_NO'],
  lat: ['REFINE_WGS84_LAT', 'LAT'],
  lng: ['REFINE_WGS84_LOGT', 'LOGT', 'LNG'],
  state: ['LEAD_TAX_MAN_STATE', 'BSN_STATE_NM'],
  std: ['DATA_STD_DE'],
};

async function getJson(url, tries = 4) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url);   // Accept: application/json 을 보내면 이 서버가 HTTP 500 을 준다
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } catch (e) {
      if (i >= tries) throw e;
      await new Promise(ok => setTimeout(ok, 1500 * i));
    }
  }
}

async function page(no) {
  const u = `${BASE}?KEY=${encodeURIComponent(KEY)}&Type=json&pIndex=${no}&pSize=${PAGE}&SIGUN_NM=${encodeURIComponent(SIGUN)}`;
  const j = await getJson(u);
  // 오류는 {"RESULT":{"CODE":"ERROR-300","MESSAGE":"…"}} 모양으로 온다 → 0건으로 조용히 넘기지 않는다
  if (j.RESULT) {
    if (j.RESULT.CODE === 'INFO-200') return { total: 0, rows: [] };   // 해당 자료 없음
    throw new Error(`API 오류 ${j.RESULT.CODE}: ${j.RESULT.MESSAGE}`);
  }
  const body = j.RegionMnyFacltStus;
  if (!Array.isArray(body)) throw new Error('예상과 다른 응답: ' + JSON.stringify(j).slice(0, 300));
  const head = body[0]?.head || [];
  const total = Number(head.find(h => h.list_total_count != null)?.list_total_count || 0);
  const res = head.find(h => h.RESULT)?.RESULT;
  if (res && res.CODE !== 'INFO-000') throw new Error(`API 오류 ${res.CODE}: ${res.MESSAGE}`);
  return { total, rows: body[1]?.row || [] };
}

async function geocode(addr) {
  const r = await fetch('https://dapi.kakao.com/v2/local/search/address.json?query=' + encodeURIComponent(addr), { headers: { Authorization: 'KakaoAK ' + REST } });
  if (!r.ok) return null;
  const d = (await r.json()).documents?.[0];
  return d ? [Number(d.y), Number(d.x)] : null;
}

const first = await page(1);
const pages = Math.ceil(first.total / PAGE);
console.log(`${SIGUN} 가맹점 ${first.total.toLocaleString()}곳, ${pages}쪽`);
if (first.rows[0]) console.log('필드:', Object.keys(first.rows[0]).join(', '));
let all = first.rows;
for (let p = 2; p <= pages; p++) {
  const { rows } = await page(p);
  all = all.concat(rows);
  if (p % 10 === 0) console.log(`  ${p}/${pages}쪽`);
}

const ind = [], indIx = new Map();
const rows = [];
let closed = 0, noXY = 0, geo = 0, std = '';
const seen = new Set();
for (const r of all) {
  const state = pick(r, ...F.state);
  if (/폐업|휴업/.test(state)) { closed++; continue; }
  const name = pick(r, ...F.name); if (!name) continue;
  const road = pick(r, ...F.road), lot = pick(r, ...F.lot);
  const dup = name + '|' + (road || lot); if (seen.has(dup)) continue; seen.add(dup);
  let lat = Number(pick(r, ...F.lat)), lng = Number(pick(r, ...F.lng));
  if (!(lat > 33 && lat < 39 && lng > 124 && lng < 132)) {
    lat = lng = 0;
    if (REST && (road || lot)) { const g = await geocode(road || lot).catch(() => null); if (g) { [lat, lng] = g; geo++; } }
    if (!lat) noXY++;
  }
  const i = pick(r, ...F.ind) || '기타';
  if (!indIx.has(i)) { indIx.set(i, ind.length); ind.push(i); }
  std = std || pick(r, ...F.std);
  rows.push([name, indIx.get(i), road, lot, pick(r, ...F.tel), lat ? +lat.toFixed(6) : 0, lng ? +lng.toFixed(6) : 0]);
}

const out = {
  v: 1, sample: false, sigun: SIGUN,
  std: std || new Date().toISOString().slice(0, 10),
  got: new Date().toISOString(),
  src: '경기데이터드림 RegionMnyFacltStus',
  n: rows.length, noXY,
  f: ['name', 'ind', 'road', 'lot', 'tel', 'lat', 'lng'],
  ind, rows,
};
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out));
console.log(`✓ ${OUT}: ${rows.length.toLocaleString()}곳 저장 (폐업·휴업 ${closed} 제외, 좌표 없음 ${noXY}, 주소로 찾음 ${geo})`);
