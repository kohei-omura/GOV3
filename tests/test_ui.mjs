#!/usr/bin/env node
/* ═══════════════════════════════════════════════════════════════
   画面まわりの回帰テスト（ブラウザ不要）
   ───────────────────────────────────────────────────────────────
   index.html の <script> を最小の DOM スタブ上で実行し、
   「実際にユーザーが踏んだ不具合」を再発させないことを確かめる。

     ① プレイ中タイトルの手動追加・削除が動くこと
     ② 追加ボタンが入力欄を潰さない指定になっていること
        （.rst-btn は width:100% なので横並びに置くと入力欄が消える）
     ③ 鑑定結果を sessionStorage から読み戻しても落ちないこと
        （Date が文字列に化けて date.getFullYear が落ちた）
     ④ 鑑定キャッシュのキーに生年月日などが入っていること

   実行:  node tests/test_ui.mjs
   ═══════════════════════════════════════════════════════════════ */
import fs, { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');   // リポジトリ直下
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');

let failures = 0;
const check = (ok, label, detail) => {
  if (ok) console.log('  ✅ ' + label);
  else { failures++; console.log('  ❌ ' + label + (detail ? '\n     ' + detail : '')); }
};

// ── DOM スタブの上で index.html のスクリプトを動かす ──
function mkEl() {
  return { style: {}, classList: { add() {}, remove() {}, contains() { return false; } },
    dataset: {}, children: [], value: '', checked: false, innerHTML: '', textContent: '',
    appendChild(c) { this.children.push(c); return c; }, insertBefore(c) { this.children.push(c); return c; },
    removeChild() {}, contains() { return false; }, closest() { return null; },
    addEventListener() {}, removeEventListener() {}, remove() {},
    querySelector() { return null; }, querySelectorAll() { return []; },
    setAttribute() {}, getAttribute() { return null; }, scrollIntoView() {}, focus() {},
    getContext() { return null; }, insertAdjacentHTML() {} };
}
function boot(initialStore = {}) {
  const els = {};
  const store = Object.assign({}, initialStore);
  const ls = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); },
               removeItem: k => { delete store[k]; }, key: i => Object.keys(store)[i] ?? null,
               get length() { return Object.keys(store).length; } };
  const document = { getElementById(id) { return els[id] || (els[id] = mkEl()); },
    querySelector() { return null; }, querySelectorAll() { return []; }, createElement() { return mkEl(); },
    addEventListener() {}, body: mkEl(), documentElement: mkEl() };
  const ctx = { document, console, Math, Date, JSON, String, Number, Array, Object, parseInt, parseFloat,
    isNaN, setTimeout, setInterval: () => 0, clearInterval() {}, clearTimeout() {},
    requestAnimationFrame: () => 0, navigator: { userAgent: 'node' },
    location: { protocol: 'https:', hostname: 'localhost', href: 'https://localhost/', reload() {} },
    fetch: undefined, Intl, encodeURIComponent, decodeURIComponent, URL, Blob: function () {},
    btoa: s => Buffer.from(s, 'binary').toString('base64'), atob: s => Buffer.from(s, 'base64').toString('binary'),
    alert() {}, confirm() { return true; }, prompt() { return null; },
    Error, TypeError, RangeError, Promise, Symbol, Map, Set, WeakMap, RegExp, Boolean, Function };
  ctx.globalThis = ctx; ctx.self = ctx; ctx.window = ctx;
  ctx.addEventListener = () => {}; ctx.removeEventListener = () => {}; ctx.scrollTo = () => {};
  ctx.matchMedia = () => ({ matches: false, addEventListener() {} });
  ctx.innerWidth = 390; ctx.innerHeight = 844; ctx.localStorage = ls;
  vm.createContext(ctx);
  try { vm.runInContext(script, ctx, { filename: 'index.html' }); }
  catch (e) { console.error('❌ index.html のスクリプトが読み込めません: ' + e.message); process.exit(1); }
  ctx.__store = store; ctx.__els = els;
  return ctx;
}
const script = html.match(/<script>([\s\S]*)<\/script>/)[1];
const ctx = boot();
const store = ctx.__store;
const document = ctx.document;

// ── ① プレイ中タイトルの手動追加・削除 ────────────────────────
console.log('① プレイ中タイトルの手動追加・削除');
ctx.GAMES_JSON = JSON.parse(readFileSync(join(ROOT, 'data', 'games.json'), 'utf8'));
// 実データの印は日々変わるので、テスト用に必ず1本は要確認にしておく
Object.assign(ctx.GAMES_JSON.playing.at(-1), { sunsetting: true, reason: 'テスト用' });
ctx.SALES_RANK = {};
(ctx.GAMES_JSON.playing || []).forEach(g => { if (g.rank) ctx.SALES_RANK[g.value] = g.rank; });
const names = () => ctx.effectivePlaying().map(g => g.value);

const base = names();
check(base.length > 0, `自動更新の一覧 ${base.length}本を読み込む`);

document.getElementById('play-add-name').value = 'テスト新作RPG';
ctx.addPlayingTitle();
check(names().includes('テスト新作RPG'), '手動で追加できる');
check(ctx.effectivePlaying().find(g => g.value === 'テスト新作RPG').src === 'user',
  '追加分に「手動」の印が付く');

const victim = base[0];
ctx.removePlayingTitle(victim);
check(!names().includes(victim), `自動取得のタイトルを手動で削除できる（${victim}）`);

ctx.removePlayingTitle('テスト新作RPG');
check(!names().includes('テスト新作RPG'), '手動追加分も削除できる');

document.getElementById('play-add-name').value = victim;
ctx.addPlayingTitle();
check(names().includes(victim), '削除したタイトルを再追加すると復活する');

ctx.removePlayingTitle(victim);
ctx.resetPlayingOverrides();
check(JSON.stringify(names()) === JSON.stringify(base), '「自動更新の状態に戻す」で元に戻る');

const sus = ctx.effectivePlaying().filter(g => g.sunsetting);
check(sus.length > 0, `⚠要確認のタイトルが自動削除されず残っている（${sus.map(g => g.label).join('、')}）`);

// 要確認が先頭に来ること（55本の下の方に埋もれると気づけない）
ctx.renderPlayingList();
const listHtml = document.getElementById('play-list').innerHTML;
const firstRow = listHtml.split('</div><div ')[0];
check(firstRow.includes('要確認'), '一覧の先頭に ⚠要確認 のタイトルが来る');
check((listHtml.match(/✕ 削除/g) || []).length === ctx.effectivePlaying().length,
  '全行に「✕ 削除」ボタンが出る');

// ── ② 追加ボタンが入力欄を潰さないこと ────────────────────────
console.log('② 追加フォームの体裁');
const addRow = html.slice(html.indexOf('id="play-add-name"'), html.indexOf('id="play-filter"'));
check(/onclick="addPlayingTitle\(\)"/.test(addRow), '追加ボタンが存在する');
check(!/class="rst-btn"/.test(addRow),
  '追加ボタンに .rst-btn を使っていない（width:100% で入力欄が18pxに潰れる）');
check(/width:auto/.test(addRow), '追加ボタンの幅が auto（入力欄と共存できる）');
check(/id="play-manage"/.test(html) && /openPlayingManager\(\)/.test(html),
  'ゲーム選択の下から一覧編集へ飛べる導線がある');

// ── ③ 保存した鑑定結果を読み戻しても落ちない ──────────────────
console.log('③ 保存した鑑定結果の読み戻し');
check(typeof ctx.toDate === 'function', 'toDate() がある');
check(ctx.toDate('2026-09-02T00:00:00.000Z') instanceof Date, '文字列を Date に戻せる');
check(ctx.toDate(null) === null && ctx.toDate('') === null && ctx.toDate('でたらめ') === null,
  '不正な値は null になる');
let threw = null;
try { ctx.calLookup('2026-09-02T00:00:00.000Z'); ctx.calLookup(null); ctx.calLookup(undefined); }
catch (e) { threw = e.message; }
check(threw === null, 'calLookup に文字列や null を渡しても落ちない', threw);

// ── ③b 計算ロジックを直したら保存済みの結果が捨てられること ──
console.log('③b 古い鑑定結果の破棄');
check(typeof ctx.CALC_REV === 'string' && ctx.CALC_REV.length > 0, 'CALC_REV が定義されている');
check(store['gachaOracle_calcRev'] === ctx.CALC_REV,
  '読み込み時に計算リビジョンが記録される');
{
  // 前のリビジョンで保存された結果が残っている端末を再現し、開き直して消えるか見る
  const kept = '[{"value":"残すべき値","label":"残すべき値"}]';
  const s2 = boot({ gachaOracle_calcRev: 'old-rev', gachaOracle_result: '{"luckyTimes":[]}',
                    gachaOracle_key: 'v5|...', gachaOracle_breakdown: '{}', gachaOracle_history: '[]',
                    gachaOracle_playAdded: kept }).__store;
  check(s2['gachaOracle_result'] === undefined && s2['gachaOracle_breakdown'] === undefined,
    'リビジョンが変わると保存済みの鑑定結果が消える');
  check(s2['gachaOracle_calcRev'] === ctx.CALC_REV, '新しいリビジョンが書き込まれる');
  check(s2['gachaOracle_playAdded'] === kept, 'ユーザーが手で足したプレイ中タイトルは消さない');

  // 同じリビジョンなら消さない（毎回消えるとキャッシュの意味がない）
  const s3 = boot({ gachaOracle_calcRev: ctx.CALC_REV, gachaOracle_result: '{"luckyTimes":[]}' }).__store;
  check(s3['gachaOracle_result'] === '{"luckyTimes":[]}', 'リビジョンが同じなら保存済みの結果は残る');
}

// ── ④ 鑑定キャッシュのキー ────────────────────────────────────
console.log('④ 鑑定キャッシュのキー');
const keyLine = html.slice(html.indexOf('const cacheKey='), html.indexOf('const cacheKey=') + 400);
for (const f of ['CALC_REV', 'birthdate', 'zodiac', 'bloodType', 'eto', 'pickupRate', 'pityCount', 'currentPulls']) {
  check(keyLine.includes(f), `キャッシュキーに ${f} が入っている`);
}
check(/_calDate=toDate\(t\._calDate\)/.test(html.replace(/\s/g, '')),
  'キャッシュから戻すとき _calDate を Date に復元している');

// ── ⑤ 候補日カードの重日・復日バッジ ────────────────────────
console.log('⑤ 候補日カードの重日・復日');
check(/ampNames:dKyou2\.names\.filter/.test(html.replace(/\s/g, '')),
  '候補日の情報に重日・復日を持たせている');
check(/\$\{\(t\.ampNames\|\|\[\]\)\.map/.test(html),
  '候補日カードで重日・復日のバッジを描いている');
{
  // 9/4 は辛巳 → 重日。凶日ではないので kyouNames ではなく ampNames 側に入る
  const n = Math.floor(Date.UTC(2026, 8, 4) / 86400000);
  const names = ctx.KYOU.ofDayNum(n).names;
  check(names.includes('重日') && names.includes('大禍日'),
    '2026-09-04 は大禍日かつ重日', names.join('・'));
  check(ctx.KYOU.META['重日'].penalty === 0 && ctx.KYOU.META['復日'].penalty === 0,
    '重日・復日は単独では減点しない（増幅のみ）');
}

// ── ⑥ 引きの記録（期待値との比較）と見送りログ ────────────────
console.log('⑥ 引きの記録と見送りログ');
{
  const BLUE = { rate: 0.7, pity: 200, soft: 0, step: 0, share: 1, nextGuar: false };
  const P = n => ctx.targetReachProb(BLUE, n);
  const near = (a, b) => Math.abs(a - b) < 0.005;

  check(near(P(10), 0.068) && near(P(30), 0.190) && near(P(100), 0.505),
    `連数ごとの到達確率が正しい（10連 ${(P(10) * 100).toFixed(1)}% / 30連 ${(P(30) * 100).toFixed(1)}%）`);
  check(P(200) > 0.9999, '天井まで回せば到達確率は100%');

  const rec = (pulls, res, hot) => ({ game: 'ブルーアーカイブ', pulls, res, hot, prm: BLUE, exp: P(pulls) });

  // 天井まで苦戦して当てた記録は「途中で外れ続けた分」が−になる
  const pity = ctx.luckOf([rec(200, 'target')]);
  check(pity.n === 1 && pity.diff < -1, `200連かけて当てた記録は−になる（${pity.diff.toFixed(2)}回分）`);
  const odd = ctx.luckOf([rec(200, 'lose')]);
  check(odd.n === 0 && odd.flat === 1, '必ず当たる連数で外れている記録は、仕様と合わないので数えない');

  // 少ない連数で当てたときだけ大きく効く
  const fast = ctx.luckOf([rec(30, 'target')]);
  const miss = ctx.luckOf([rec(30, 'lose')]);
  check(near(fast.diff, 0.80), `30連で目玉なら +0.80回分（実際 ${fast.diff.toFixed(2)}）`);
  check(near(miss.diff, -0.20), `30連で外れなら −0.20回分（実際 ${miss.diff.toFixed(2)}）`);

  check(near(ctx.luckOf([{ ...rec(100, 'target'), hitAt: 27 }]).diff, fast.diff), '何連目で当たったか分かれば、その後に引いた分は数えない');

  // 占いの効果がゼロの世界で「差がある」と言わないこと。
  // 以前の計算は、帯内30連・帯外200連まで引く人だと80%の確率で誤判定していた。
  {
    let seed = 7; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const go = max => { let n = 0; while (n < max) { for (let k = 0; k < 10; k++) { n++;
      if (n >= 200 || rnd() < 0.007) return rec(Math.ceil(n / 10) * 10, 'target'); } } return rec(max, 'lose'); };
    let sig = 0; const T = 1500, N = 20;
    for (let i = 0; i < T; i++) {
      const A = ctx.luckOf(Array.from({ length: N }, () => go(30))), Z = ctx.luckOf(Array.from({ length: N }, () => go(200)));
      const se = Math.sqrt(A.varr / A.n ** 2 + Z.varr / Z.n ** 2);
      if (ctx._twoSidedP((A.diff / A.n - Z.diff / Z.n) / se) < 0.05) sig++;
    }
    check(sig / T < 0.08, `効果ゼロの模擬データで「差あり」と誤る割合が約5%（${(sig / T * 100).toFixed(1)}%）`);
  }

  // SSRのみ・爆死はどちらも「目玉に届かなかった」
  check(ctx.isTargetHit(rec(30, 'ssr')) === false && ctx.isTargetHit(rec(30, 'target')) === true,
    '目玉GETだけを当たりとして数える');

  // 仕様が分からないゲームは比較から外す
  check(ctx.expectTarget({ game: '架空のゲーム', pulls: 30 }) == null,
    'ガチャ仕様が分からない記録は期待値を出さない');

  // p値：差が無ければ有意にならない
  check(ctx.
    _twoSidedP(0) > 0.99 && ctx._twoSidedP(1.96) < 0.06 && ctx._twoSidedP(1.96) > 0.04,
    '両側p値が正しく出る');

  // ガチャ仕様の登録：内蔵プリセットは14本しかなく、それ以外は全部
  // 「仕様不明」で比較から落ちてしまっていた（実際に17件中15件が捨てられた）
  check(ctx.specForGame('ブルーアーカイブ') != null, 'プリセットのあるゲームは仕様が引ける');
  check(ctx.specForGame('Evertale') == null, '未登録のゲームは仕様が無い');
  ctx.saveGachaSpec('Evertale', { rate: 1.5, pity: 0 });
  const ev = ctx.specForGame('Evertale');
  check(ev != null && ev.rate === 1.5, '自分で登録した仕様が引ける');
  check(ctx.expectTarget({ game: 'Evertale', pulls: 40 }) > 0.4,
    '登録後は過去の記録も遡って期待値が出る');
  // プリセットのあるゲームは、提供割合を上書きしても方式（すり抜け等）は保つ
  ctx.saveGachaSpec('原神', { rate: 1.0, pity: 90 });
  const gen = ctx.specForGame('原神');
  check(gen.rate === 1.0 && gen.share === 0.5 && gen.soft === 74,
    '提供割合を上書きしても、すり抜け・ソフト天井の方式はプリセットを使う');

  // 見送りログ
  check(typeof ctx.saveSkip === 'function' && typeof ctx.skips === 'function', '見送りログの関数がある');
  check(ctx.pityCostOf('ブルーアーカイブ') > 0 && ctx.pityCostOf('架空のゲーム') === 0,
    '天井までの概算額が出る（プリセットがある場合のみ）');

  // 断定しない表示になっていること
  check(!/オラクル的中率/.test(html), '「オラクル的中率」の看板を出していない');
  check(/偶然の範囲内です/.test(html), '有意でないときは偶然の範囲と明示する');
  check(/ガチャの結果はゲーム側の乱数で決まります/.test(html), '結果が乱数で決まることを明記している');
}

// ── ⑦ 全体監査で見つけた欠陥 ──────────────────────────────
console.log('⑦ 全体監査で見つけた欠陥');
{
  // 「今日引くべきゲーム」の対象：以前は内蔵DBの並びで先頭50本を選んでおり、
  // 手動で追加したタイトルが入らず、プレイ中から外したタイトルが入っていた。
  ctx.resetPlayingOverrides();
  const first = ctx.effectivePlaying()[0].value;
  document.getElementById('play-add-name').value = '手動の新作';
  ctx.addPlayingTitle();
  ctx.removePlayingTitle(first);
  const cand = ctx.rankCandidates();
  check(cand[0] === '手動の新作', '手動で追加したタイトルがランキング候補の先頭に来る');
  check(!cand.includes(first), `プレイ中から外したタイトル（${first}）はランキング候補に入らない`);
  const playing = ctx.effectivePlaying().filter(g => !g.ended).map(g => g.value);   // 終了発表済みは対象外
  check(playing.every(v => cand.includes(v)), `プレイ中の全タイトルが候補に入る（${playing.length}本）`);
  check(cand.length <= ctx.RANK_LIMIT, `候補数が上限（${ctx.RANK_LIMIT}本）に収まる`);
  ctx.resetPlayingOverrides();

  // 存在しない GAMES_DATA を見ていた
  check(!/typeof GAMES_DATA|GAMES_DATA\s*[.&)]/.test(html), '存在しない変数 GAMES_DATA を参照していない');
  check(ctx.allGameNames().includes(ctx.effectivePlaying()[0].value), '全ゲーム名に games.json のタイトルが入る');

  // ランキングのキャッシュは「時間帯」ごと（過ぎた激アツ時刻を出し続けない）
  const key = ctx._rankKey(['a'], {});
  check(key.split('|')[4] === String(new Date().getHours()), 'ランキングのキャッシュが時間帯ごとに分かれる');
  check(key.startsWith(ctx.CALC_REV + '|'), 'ランキングのキャッシュが計算リビジョンで切り替わる');

  // 日付をまたぐ推奨枠
  const plan = { slots: [{ date: '2026-09-04', start: '22:00', end: '00:00' }] };
  check(ctx.judgeByPlan(plan, new Date(2026, 8, 4, 23, 15)) === true,
    '22:00〜00:00 の枠で 23:15 に引くと帯内（以前は帯外と誤判定）');
  check(ctx.judgeByPlan(plan, new Date(2026, 8, 4, 21, 59)) === false, '枠の前は帯外');
  check(ctx.judgeByPlan({ slots: [{ date: '2026-09-04', start: '23:50', end: '00:20' }] },
    new Date(2026, 8, 5, 0, 10)) === true, '前日の枠が日付をまたいで今日にかかる場合も帯内');
  check(ctx.judgeByPlan(plan, new Date(2026, 8, 6, 12, 0)) === null, '枠の無い日は判定不能');

  // 天井ナビ：天井を一律300連としていた
  check(ctx.gameConf('原神').pity === 90 && ctx.gameConf('ブルーアーカイブ').pity === 200,
    '天井は公式仕様から取る（原神90連・ブルアカ200連）');
  check(ctx.gameConf('どこにも無いゲーム').pity === null, '仕様の分からないゲームの天井は「不明」');
  const cdf = ctx.targetCdfFrom(ctx.specForGame('ブルーアーカイブ'), 0, false);
  check(Math.abs(cdf[30] - 0.19) < 0.005 && cdf[200] > 0.9999, '天井ナビの到達確率が記録側の計算と一致する');
  const cdfG = ctx.targetCdfFrom(ctx.specForGame('原神'), 0, false);
  const n50 = ctx._pullsFor(cdfG, 0.5), n90 = ctx._pullsFor(cdfG, 0.9);
  check(n50 >= 70 && n50 <= 90 && n90 > 90 && n90 <= 180,
    `原神（すり抜けあり）の半々ライン ${n50}連・9割ライン ${n90}連が妥当な範囲`);
  const cdfNow = ctx.targetCdfFrom(ctx.specForGame('ブルーアーカイブ'), 150, false);
  check(cdfNow[50] > 0.9999, '天井カウントを進めると、残り連数で天井に届く');

  // 課金目安：石1個=1円で換算していた（FGO などで実際の100分の1）
  check(!/石1個=1円換算/.test(html), '「石1個=1円」の換算をしていない');
  check(ctx.yenPerPull() === 300, '1連の円の既定は300円（10連3,000円）');
  check(ctx.pityCostOf('原神') === 90 * 300, '見送りの概算も天井ナビと同じ基準');
  check(ctx.pityCostOf('どこにも無いゲーム') === 0, '天井の分からないゲームは概算を出さない');

  // スコア内訳：狙いキャラ名をエスケープせずに描いていた（入力がHTMLとして実行された）
  check(html.includes('${esc(sbk.labels[r.k]||\'\')}'), 'スコア内訳のラベルをエスケープして描いている');
  check(/margin-left:6px">\$\{esc\(desc\)\}/.test(html), 'スコア内訳の説明文をエスケープして描いている');

  // カウントダウン：日付をまたいでも前日の時刻を使わない
  check(/_lastHotDay!==today/.test(html.replace(/\s/g, '')), 'カウントダウンが鑑定した日付を確認している');
}

// ── ⑦b 今日引くべきゲーム：表示している点数の順に並ぶ ──────────
console.log('⑦b ランキングの並び');
{
  const rows = ctx.computeGameRanking().rows;
  const bad = rows.findIndex((x, i) => i > 0 && rows[i - 1].score < x.score);
  check(rows.length > 0 && bad < 0,
    `表示する点数の高い順に並ぶ（以前は五行相性込みで並べ、56点が57点より上に来ていた）`,
    bad >= 0 ? `${rows[bad - 1].name} ${rows[bad - 1].score} < ${rows[bad].name} ${rows[bad].score}` : '');
  check(/flex-direction:column;gap:3px/.test(html), 'ゲーム名とセルランを2行に分けて名前を潰さない');
}

// ── ⑨ 記録のバックアップ ────────────────────────────────────
console.log('⑨ 記録のバックアップ');
{
  const now = Date.now(), D = 86400000;
  const pullsA = [{ t: now - D, game: '原神', pulls: 30, res: 'target', yen: 0, hot: true },
                  { t: now - 2 * D, game: 'Evertale', pulls: 40, res: 'lose', yen: 3000, hot: false }];
  const src = boot({
    gov_pulls: JSON.stringify(pullsA),
    gov_skips: JSON.stringify([{ t: now - D, game: '原神', yen: 9000, memo: '温存' }]),
    gov_gachaspec: JSON.stringify({ Evertale: { rate: 1.5, pity: 0 } }),
    gov_budget: '10000', gov_stones_原神: '3200',
    gachaOracle_playAdded: JSON.stringify([{ value: '手動の新作', label: '手動の新作' }]),
    gachaOracle_result: '{"キャッシュ":1}', gachaOracle_calcRev: 'x', gov_rank_cache: '{}'
  });
  const bk = src.buildBackup();
  check(bk.app === 'GACHA ORACLE' && bk.counts.pulls === 2 && bk.counts.skips === 1, '記録・見送りの件数入りで書き出せる');
  check('gov_stones_原神' in bk.data && 'gov_gachaspec' in bk.data && 'gachaOracle_playAdded' in bk.data,
    '所持石・ガチャ仕様・プレイ中の編集も含まれる');
  check(!('gachaOracle_result' in bk.data) && !('gachaOracle_calcRev' in bk.data) && !('gov_rank_cache' in bk.data),
    '鑑定のキャッシュなど作り直せるものは含めない');

  // 新しい端末に読み込む → 中身が一致する
  const fresh = boot({});
  const json = JSON.parse(JSON.stringify(bk));                 // ファイルを経由した状態を再現
  fresh.mergeBackup(json, false);
  const st = fresh.__store;
  check(st.gov_pulls === bk.data.gov_pulls && st.gov_skips === bk.data.gov_skips &&
        st.gov_budget === '10000' && st['gov_stones_原神'] === '3200', '別の端末に読み込むと記録が元どおりになる');
  check(fresh.specForGame('Evertale') && fresh.specForGame('Evertale').rate === 1.5, '読み込んだガチャ仕様が使える');

  // もう一度読み込んでも重複しない
  const again = fresh.mergeBackup(json, false);
  check(Object.keys(again.added).length === 0 && JSON.parse(st.gov_pulls).length === 2, '同じバックアップを2回読んでも重複しない');

  // 今の端末に別の記録があるとき：足し合わせ、今の値は消さない
  const mine = boot({
    gov_pulls: JSON.stringify([{ t: now, game: 'NIKKE', pulls: 10, res: 'ssr', yen: 0, hot: null }]),
    gov_gachaspec: JSON.stringify({ Evertale: { rate: 2.0, pity: 100 } }),
    gov_budget: '5000'
  });
  mine.mergeBackup(json, false);
  const mp = JSON.parse(mine.__store.gov_pulls);
  check(mp.length === 3 && mp[0].game === 'NIKKE', '今の記録を残したまま足し合わせる（新しい順に並ぶ）');
  check(mine.specForGame('Evertale').rate === 2.0, 'ガチャ仕様が食い違うときは今の端末の値を優先する');
  check(mine.__store.gov_budget === '5000', '予算など単独の値は上書きしない');

  // 細工したファイル
  let threw = '';
  try { mine.mergeBackup({ hello: 1 }, false); } catch (e) { threw = e.message; }
  check(/バックアップファイルではありません/.test(threw), 'ほかのファイルは読み込まない');
  const evil = { app: 'GACHA ORACLE', format: 1, data: { gachaOracle_calcRev: 'evil', gachaOracle_result: '{}', __proto__x: '1', gov_pulls: '"文字列"' } };
  const r = mine.mergeBackup(evil, false);
  check(mine.__store.gachaOracle_calcRev !== 'evil' && !('__proto__x' in mine.__store) && r.skipped >= 3,
    '許可していないキーや壊れた中身は読み込まない');
  const dry = boot({});
  dry.mergeBackup(json, true);
  check(!('gov_pulls' in dry.__store), '確認段階（dryRun）では何も書き込まない');
}

// ── ⑩ 仕様の誤り・要確認の印・書き出しの取り消し ──────────────
console.log('⑩ 仕様・要確認・書き出し');
{
  const c = boot({ gov_gachaspec: JSON.stringify({ プリコネR: { rate: 0.7, pity: 300 } }) });
  const w = c.specForGame('鳴潮');
  check(w.share === 0.5 && w.nextGuar === true, '鳴潮は50%のすり抜けあり・次は確定');
  check(c.specForGame('プリコネR').pity === 200, 'プリコネRは200連（以前の自動入力300連が残っていても直る）');
  check(c.pullParams({ game: '鳴潮', prm: { rate: 0.8, pity: 80, share: 1, nextGuar: false } }).share === 0.5,
    '過去の記録も正しい方式で計算し直す');
  const el = id => c.document.getElementById(id);
  const save = (game, rate, pity) => { el('pf-game').value = game; el('pf-pulls').value = '10'; el('pf-rate').value = rate; el('pf-pity').value = pity; c.savePull(); };
  save('NIKKE', '2', '200');
  check(!c.gachaSpecs().NIKKE, '自動で入ったままの仕様は「自分の登録」として固定しない');
  save('NIKKE', '1', '200');
  check(c.gachaSpecs().NIKKE.rate === 1, '自分で直した仕様は保存する');

  c.GAMES_JSON = { playing: [{ value: 'A"<b>', label: 'テストA', sunsetting: true, reason: '検索結果に無い（あ, い）' }], trending: [] };
  c.renderPlayingList();
  let h = el('play-list').innerHTML;
  check(h.includes('検索結果に無い') && h.includes('✓ 遊べている') && !h.includes('<b>'), '要確認の理由が画面に出る（名前はエスケープ）');
  c.ackPlayingTitle('A"<b>');
  c.GAMES_JSON.playing[0].reason = '検索結果に無い（う, え）';
  check(!c.effectivePlaying()[0].sunsetting, '「遊べている」で印が外れ、検索結果が日替わりしても戻らない');
  c.GAMES_JSON.playing[0].reason = 'ストアに終了告知（サービス終了）';
  check(c.effectivePlaying()[0].sunsetting, '理由が変わったら（終了告知など）また知らせる');
  check('gachaOracle_playAck' in c.buildBackup().data, '「遊べている」もバックアップに入る');

  Object.assign(c.GAMES_JSON.playing[0], { ended: true });
  c.GAMES_JSON.playing.push({ value: 'B', label: 'B' });
  c.renderPlayingList();
  check(c.effectivePlaying().length === 2 && c.rankCandidates().join() === 'B' && !el('play-list').innerHTML.includes('遊べている'),
    '終了発表済みのタイトルは一覧に残すが「引くべき」候補にはしない');

  c.Blob = Blob; c.File = File;
  c.navigator.canShare = () => true;
  c.navigator.share = () => Promise.reject(new Error('AbortError'));
  check(await c.exportBackup() === false && !('gov_last_backup' in c.__store), '共有画面で取り消したら「書き出し済み」にしない');
  c.navigator.share = () => Promise.resolve();
  check(await c.exportBackup() === true && 'gov_last_backup' in c.__store, '共有できたら書き出し日を記録する');
}

// ── ⑧ 見た目の土台（スマホで読める・押せる・はみ出さない）────────
console.log('⑧ 見た目の土台');
{
  const sizes = [...html.matchAll(/font-size:\s*(\.\d+)rem/g), ...html.matchAll(/'(\.\d+)rem'/g)].map(m => +('0' + m[1]));
  const small = sizes.filter(v => v < 0.66);
  check(small.length === 0, `文字サイズの下限 .66rem（約10.6px）を守っている`, `小さい指定: ${small.join(',')}`);
  const L = h => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255)
    .map(v => v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4)); return .2126 * c[0] + .7152 * c[1] + .0722 * c[2]; };
  const muted = (html.match(/--muted:(#[0-9A-Fa-f]{6})/) || [])[1];
  const ratio = (L(muted) + .05) / (L('#1A1430') + .05);
  check(ratio >= 4.5, `補足文字の色がカード背景に対して 4.5:1 以上（${ratio.toFixed(2)}:1）`);
  check(/\.rst-btn\[style\*="flex:none"\]\{width:auto\}/.test(html), '横並びの .rst-btn が幅100%で画面外へ出ない');
  check(/button\{min-height:32px/.test(html), 'ボタンの高さが32px以上（削除ボタンの押し間違い対策）');
  check(/body\{font-variant-numeric:tabular-nums\}/.test(html), '数字の桁がそろう（tabular-nums）');
  check(/prefers-reduced-motion/.test(html), '動きを減らす設定に対応している');
}

// ── ⑪ 画質と軽さ ──────────────────────────────────────────
console.log('⑪ 画質と軽さ');
{
  const i = html.indexOf('//   CANVAS COSMOS'), sky = html.slice(i, html.indexOf('GAME OCCULT DATABASE', i));
  check(!/requestAnimationFrame|setInterval/.test(sky), '星空を毎フレーム描き直していない（待機中のCPUの半分以上を使っていた）');
  check(/devicePixelRatio\|\|1,3/.test(sky), '星空を iPhone の解像度（3倍）で描く');
  check(!/@keyframes[^}]*background-position/.test(html), '毎フレーム塗り直しになる動きを使っていない');
  check(/fonts\.googleapis\.com\/css2[^>]*crossorigin media="print"/.test(html), '書体が表示を待たせず、オフライン用に保存できる');
  check(ctx.CARD_MAX_PX <= 16777216, '保存画像が iPhone の上限（約1677万画素）を超えない');
  check([95, 85, 72, 0].every(v => vm.runInContext(`verdictOf(${v}).label`, ctx)), '点数の判定を画面と保存画像で共用している');
}

// ── ⑫ 引き継ぎとアイコン ──────────────────────────────────
console.log('⑫ 引き継ぎとアイコン');
{
  const run = c => vm.runInContext(c, ctx);
  const keys = run('_moveKeys()');
  check(keys.every(k => typeof k === 'string' && k && k !== 'undefined'), '運ぶキーがすべて決まっている');
  run(`localStorage.clear&&localStorage.clear();
    localStorage.setItem(PULLS_KEY, JSON.stringify([{t:1,game:'原神',pulls:10,res:'miss'}]));
    localStorage.setItem(PLAY_ADDED_KEY, JSON.stringify([{value:'テスト',label:'テスト'}]));
    localStorage.setItem(PLAY_REMOVED_KEY, JSON.stringify(['鳴潮']));
    localStorage.setItem(PLAY_ACK_KEY, JSON.stringify({'アズールレーン':1}));
    localStorage.setItem('other_app', 'x');`);
  const st = run('JSON.stringify(Move.parse(Move.code()).store)');
  const got = Object.keys(JSON.parse(st));
  check(['gov_pulls', 'gachaOracle_playAdded', 'gachaOracle_playRemoved', 'gachaOracle_playAck'].every(k => got.includes(k)),
    '実績と、プレイ中一覧の手動変更がコードに入る');
  check(!got.includes('other_app'), '別のアプリのデータは入らない');
  check(run(`Move.apply('ただの文章') === 0 && Move.apply('GACHA-MOVE1:壊れた') === 0`), '壊れたコードは入らない');
  const reset = html.slice(html.indexOf('function resetFortune'), html.indexOf('function resetFortune') + 700);
  check(!/startsWith\('gachaOracle_'\)/.test(reset), 'リセットでプレイ中一覧の手動変更を消さない');
  const root = new URL('../', import.meta.url);
  const refs = [...html.matchAll(/href="\.\/(assets\/[^"?]+)/g)].map(m => m[1])
    .concat(JSON.parse(fs.readFileSync(new URL('manifest.json', root), 'utf8')).icons.map(i => i.src.replace(/^\.\/|\?.*$/g, '')),
      [...fs.readFileSync(new URL('sw.js', root), 'utf8').matchAll(/'\.\/(assets\/[^'?]+)/g)].map(m => m[1]));
  check(refs.length >= 8 && refs.every(f => fs.existsSync(new URL(f, root))), '参照しているアイコンがすべて実在する');
}

console.log(failures === 0 ? '\n✅ 全テストパス' : `\n❌ ${failures}件の不一致`);
process.exit(failures === 0 ? 0 : 1);
