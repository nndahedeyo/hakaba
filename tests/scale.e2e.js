// 増えても使えるかを確かめる：もの2000・500段のリレー（重ねたものが次々新しいひとつに）・1つに500の枝 を入れて、描く速さと操作を測る
// 使い方: node tests/scale.e2e.js（テスト版）。本物の中継には何も送らない
const http = require("http"), fs = require("fs"), path = require("path");
const {chromium} = require("playwright");
const ROOT = path.resolve(__dirname, "..");
let bad = 0; const check = (l, c, x) => { if (!c) bad++; console.log((c ? "OK  " : "NG  ") + l + (x != null && x !== "" ? "（" + x + "）" : "")); };
(async () => {
  const srv = http.createServer((q, r) => { const f = path.join(ROOT, q.url.split("?")[0].replace(/\/$/, "/index.html")); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, {"content-type": f.endsWith(".js") ? "text/javascript" : "text/html; charset=utf-8"}); r.end(fs.readFileSync(f)); }).listen(0);
  const b = await chromium.launch(), c = await b.newContext({viewport: {width: 390, height: 820}}), errs = [];
  await c.routeWebSocket(/.*/, ws => ws.onMessage(m => { const d = JSON.parse(m); if (d[0] === "REQ") ws.send(JSON.stringify(["EOSE", d[1]])); if (d[0] === "EVENT") ws.send(JSON.stringify(["OK", d[1].id, true, ""])); }));
  const p = await c.newPage(); p.on("pageerror", e => errs.push(e.message)); await p.goto("http://127.0.0.1:" + srv.address().port + "/test/");
  await p.waitForFunction(() => window.__hakaba && window.__hakaba.net.up === 3); await p.click('[data-act="first"]');
  const ids = await p.evaluate(async () => {   // 記録を作って、中継から届いたのと同じ道で入れる（署名つき）
    const sk = Sig.newKey(), t0 = Math.floor(Date.now() / 1000) - 86400 * 30, evs = [];
    const mk = async (at, o, tags = []) => { const ev = await Sig.signEvent({kind: 4150, created_at: at, tags: [["t", "hakaba-test"], ...tags], content: JSON.stringify({v: 4, ...o})}, sk); evs.push(ev); return ev.id; };
    const roots = []; for (let i = 0; i < 2000; i++) roots.push(await mk(t0 + i * 60, {t: "txt", word: "置いたもの " + i}));
    let on = roots[1999]; const chain = [];
    for (let i = 0; i < 500; i++) { on = await mk(t0 + 2000 * 60 + i * 30, {t: "txt", word: "リレーの " + (i + 1) + " 番目", on}, [["e", on]]); chain.push(on); }
    for (let i = 0; i < 500; i++) await mk(t0 + 2600 * 60 + i * 30, {t: "txt", word: "枝 " + i, on: roots[0]}, [["e", roots[0]]]);
    window.__evs = evs; return {top: on, fan: roots[0], root: roots[1999]};
  });
  const t1 = Date.now(); await p.evaluate(async () => { for (const ev of window.__evs) await window.__take(ev); window.__hakaba.draw(); }); const tIn = Date.now() - t1;
  const tDraw = await p.evaluate(() => { const t = performance.now(); window.__hakaba.draw(); return Math.round(performance.now() - t); });
  check("3000件を受け取って描ける", await p.evaluate(() => window.__hakaba.items.size === 3000), "受け取り " + tIn + "ms");
  check("一覧を描き直すのが速い（0.5秒より短い）", tDraw < 500, tDraw + "ms");
  check("一覧は300ずつ並べ、残りは … で出す", await p.evaluate(() => document.querySelectorAll("#list .row").length === 300 && /… 2700/.test(document.getElementById("list").textContent)));
  await p.click('[data-act="more"]'); check("… で300増える", await p.evaluate(() => document.querySelectorAll("#list .row").length === 600));
  await p.click('[data-act="find"]'); const t5 = Date.now(); await p.fill("#q", "置いたもの 1999"); await p.waitForFunction(() => document.querySelectorAll("#list .row").length === 1); const tQ = Date.now() - t5;
  check("3000の中から、さがして見つかる", tQ < 1500, tQ + "ms");
  await p.click('[data-act="find"]');
  const t2 = Date.now(); await p.evaluate(id => location.hash = id, ids.top); await p.waitForFunction(id => document.getElementById("sheet").dataset.view === id, ids.top); const tOpen = Date.now() - t2;
  check("500段のリレーのいちばん上を開くのが速い（1秒より短い）", tOpen < 1000, tOpen + "ms");
  check("重なりの小さな絵は、新しい30だけ並べる（前は … の数）", await p.evaluate(() => document.querySelectorAll(".stk .ch").length === 30 && /… 471/.test(document.querySelector(".stk").textContent)));
  check("いちばん下の育ちまで、500段の還元を数えられる", await p.evaluate(id => { const h = window.__hakaba, t = performance.now(); const g = h.grow(h.items.get(id)); return g && performance.now() - t < 500; }, ids.root));
  const t3 = Date.now(); await p.click('[data-act="add"]'); await p.click('[data-act="mode"][data-m="txt"]'); await p.fill("#dw", "501 番目"); await p.click('[data-act="post"]');
  await p.waitForFunction(() => { const v = document.getElementById("sheet").dataset.view; return v && window.__hakaba.items.get(v).word === "501 番目"; }); const tAdd = Date.now() - t3;
  check("その上に、すぐ重ねられる（501段）", tAdd < 1500 && await p.evaluate(() => window.__hakaba.chainOf(window.__hakaba.items.get(document.getElementById("sheet").dataset.view)).length === 502), tAdd + "ms");
  const t4 = Date.now(); await p.evaluate(id => location.hash = id, ids.fan); await p.waitForFunction(id => document.getElementById("sheet").dataset.view === id, ids.fan); const tFan = Date.now() - t4;
  check("500の枝があるものも速く開き、枝の絵は新しい60まで", tFan < 1000 && await p.evaluate(() => document.querySelectorAll(".kids .ch").length === 60), tFan + "ms");
  check("画面のエラーがない", errs.length === 0, errs.join(" / "));
  await b.close(); srv.close(); console.log(bad ? "NG あり" : "すべて OK"); process.exitCode = bad ? 1 : 0;
})();
