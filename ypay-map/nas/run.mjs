#!/usr/bin/env node
/* NAS(국내)에서 와이페이 가맹점 자료를 매달 받아 GitHub 저장소에 올린다. Node 18+, 패키지 필요 없음.
 *   node run.mjs          계속 켜 두기: 이번 달에 아직 못 했으면 바로, 그 뒤로는 매일 새벽 4시(한국)에 확인
 *   node run.mjs --once   한 번만 실행 (실패하면 종료 코드 1)
 * 환경 변수는 ypay.env.example 참고. GH_TOKEN 이 없으면 파일만 만들고 올리지 않는다. */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const env = (k, d = '') => (process.env[k] || '').trim() || d;
const DATA = env('DATA_DIR', path.join(HERE, 'data'));
const TOKEN = env('GH_TOKEN'), REPO = env('GH_REPO', 'friese8807/g2b'), BRANCH = env('GH_BRANCH', 'main');
const TARGET = 'ypay-map/data/yongin.json';
const OUT = path.join(DATA, 'yongin.json'), TMP = path.join(DATA, 'yongin.new.json'), STATE = path.join(DATA, 'state.json');
// NAS 에 올린 묶음에는 옆에, 저장소에서는 ../tools 에 있다
const FETCH = [path.join(HERE, 'fetch_ypay.mjs'), path.join(HERE, '..', 'tools', 'fetch_ypay.mjs')].find(f => fs.existsSync(f));

const kst = () => new Date(Date.now() + 9 * 3600e3).toISOString();   // 한국 시각 문자열(끝의 Z 는 무시)
const log = (...a) => console.log(kst().slice(0, 19).replace('T', ' '), ...a);
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const same = (a, b) => !!a && !!b && JSON.stringify([a.ind, a.rows]) === JSON.stringify([b.ind, b.rows]);

async function gh(method, url, body, raw) {
  const r = await fetch(`https://api.github.com/repos/${REPO}/${url}`, {
    method, body: body && JSON.stringify(body), signal: AbortSignal.timeout(180e3),
    headers: { Authorization: 'Bearer ' + TOKEN, Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', 'User-Agent': 'ypay-nas', 'X-GitHub-Api-Version': '2022-11-28' },
  });
  if (raw && r.status === 404) return null;
  if (!r.ok) {
    const hint = r.status === 401 ? ' — GH_TOKEN 이 틀렸거나 만료됐어요' : r.status === 403 || r.status === 404 ? ' — 토큰의 저장소 선택과 Contents 쓰기 권한을 확인해 주세요' : '';
    throw new Error(`GitHub ${method} ${url}: HTTP ${r.status}${hint}`);
  }
  return r.json();
}

async function publish(text, n) {
  const blob = await gh('POST', 'git/blobs', { content: Buffer.from(text).toString('base64'), encoding: 'base64' });
  for (let i = 1; ; i++) {   // 그사이 다른 커밋이 올라왔으면 최신 위에 다시 만든다 (강제로 덮지 않음)
    try {
      const head = (await gh('GET', `git/ref/heads/${BRANCH}`)).object.sha;
      const base = (await gh('GET', `git/commits/${head}`)).tree.sha;
      const tree = await gh('POST', 'git/trees', { base_tree: base, tree: [{ path: TARGET, mode: '100644', type: 'blob', sha: blob.sha }] });
      const c = await gh('POST', 'git/commits', { message: `와이페이 가맹점 자료 갱신 (${kst().slice(0, 10)}, ${n.toLocaleString()}곳)`, tree: tree.sha, parents: [head] });
      await gh('PATCH', `git/refs/heads/${BRANCH}`, { sha: c.sha, force: false });
      return c.sha;
    } catch (e) { if (i >= 3 || !/HTTP (409|422)/.test(e.message)) throw e; }
  }
}

async function run() {
  if (!FETCH) throw new Error('fetch_ypay.mjs 파일이 없어요');
  fs.mkdirSync(DATA, { recursive: true });
  fs.rmSync(TMP, { force: true });
  log('자료 받기 시작');
  // 수집 스크립트에는 GitHub 토큰을 넘기지 않는다
  const { GH_TOKEN, ...childEnv } = process.env;
  const p = spawnSync(process.execPath, [FETCH], { env: { ...childEnv, OUT: TMP }, stdio: 'inherit' });
  if (p.status !== 0) throw new Error('자료 받기 실패 (위 메시지 참고)');
  const text = fs.readFileSync(TMP, 'utf8'), d = JSON.parse(text);

  // 덜 받은 자료로 멀쩡한 자료를 덮지 않는다
  const prev = TOKEN ? await gh('GET', `contents/${TARGET}?ref=${encodeURIComponent(BRANCH)}`, null, true) : readJson(OUT);
  if (!d.n) throw new Error('받은 가맹점이 0곳이라 멈췄어요');
  if (prev?.n && d.n < prev.n * 0.7 && env('FORCE') !== '1')
    throw new Error(`가맹점이 ${prev.n}곳 → ${d.n}곳으로 크게 줄어 올리지 않았어요. 맞는 자료면 ypay.env 에 FORCE=1 을 넣고 다시 실행해 주세요`);

  if (!TOKEN) log('GH_TOKEN 이 없어 파일만 저장해요:', OUT);
  else if (same(prev, d)) log('저장소 자료와 같아서 올리지 않았어요');
  else log(`GitHub ${BRANCH} 에 올림: ${d.n.toLocaleString()}곳, 커밋`, (await publish(text, d.n)).slice(0, 7));
  fs.renameSync(TMP, OUT);
  fs.writeFileSync(STATE, JSON.stringify({ month: kst().slice(0, 7), published: !!TOKEN, n: d.n, at: new Date().toISOString() }));
  log('끝');
}

const done = () => { const s = readJson(STATE); return s?.month === kst().slice(0, 7) && (s.published || !TOKEN); };

if (process.argv.includes('--once')) {
  await run().catch(e => { log('✗', e.message); process.exitCode = 1; });
} else {
  for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => process.exit(0));
  let tried = '';
  const tick = async () => {
    if (done()) return;
    tried = kst().slice(0, 10);
    await run().catch(e => log('✗', e.message, '— 내일 새벽 4시에 다시 해 봐요'));
  };
  if (done()) log('이번 달 자료는 이미 받았어요. 다음 달 1일 새벽 4시에 받아요');
  await tick();
  setInterval(() => { const t = kst(); if (t.slice(11, 13) === '04' && t.slice(0, 10) !== tried) tick(); }, 10 * 60e3);
}
