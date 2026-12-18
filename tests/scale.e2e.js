// 増えても使えるかを確かめる：もの2000・1つのものに重なり500（リレーのように続く）・まとめたもの300 を入れて、描く速さと操作を測る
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
  // 記録を作って、中継から届いたのと同じ道で入れる（署名つき）
  const ids = await p.evaluate(async () => {
    const H = window.__hakaba, sk = Sig.newKey(), t0 = Math.floor(Date.now() / 1000) - 86400 * 30, evs = [];
    const mk = async (at, o, tags = []) => { const ev = await Sig.signEvent({kind: 4150, created_at: at, tags: [["t", "hakaba-test"], ...tags], content: JSON.stringify({v: 2, ...o})}, sk); evs.push(ev); return ev.id; };
    const roots = []; for (let i = 0; i < 2000; i++) roots.push(await mk(t0 + i * 60, {kind: ["app", "game", "music", "text"][i % 4], word: "眠っているもの " + i}));
    const base = roots[1999]; let prev = base; const chain = [];
    for (let i = 0; i < 500; i++) chain.push(await mk(t0 + 2000 * 60 + i * 30, {word: "リレーの " + (i + 1) + " 番目", on: base}, [["e", base]]));
    for (let i = 0; i < 300; i++) await mk(t0 + 2600 * 60 + i * 30, {kind: "app", word: "まとめたもの " + i, from: [roots[i], roots[i + 1], chain[i]]});
    window.__evs = evs; return {base, chain};
  });
  const t1 = Date.now(); await p.evaluate(async () => { for (const ev of window.__evs) await window.__take(ev); window.__hakaba.draw(); }); const tIn = Date.now() - t1;
  const tDraw = await p.evaluate(() => { const t = performance.now(); window.__hakaba.draw(); return Math.round(performance.now() - t); });
  check("2800件を受け取って描ける", await p.evaluate(() => window.__hakaba.items.size === 2800), "受け取り " + tIn + "ms");
  check("一覧を描き直すのが速い（0.5秒より短い）", tDraw < 500, tDraw + "ms");
  check("一覧は300ずつ並べ、残りは「もっと見る」で出す", await p.evaluate(() => document.querySelectorAll("#list .row[data-open]").length === 300 && /もっと見る（あと 2000）/.test(document.getElementById("list").textContent)));
  await p.click('[data-act="more"]');
  check("「もっと見る」で300増える", await p.evaluate(() => document.querySelectorAll("#list .row[data-open]").length === 600));
  const t5 = Date.now(); await p.fill("#q", "眠っているもの 1999"); await p.waitForFunction(() => document.querySelectorAll("#list .row[data-open]").length === 1); const tQ = Date.now() - t5;
  check("2500の中から、さがして見つかる", tQ < 1500, tQ + "ms");
  const t2 = Date.now(); await p.click(`#list [data-open="${ids.base}"]`); await p.waitForSelector("#sheet:not([hidden])"); const tOpen = Date.now() - t2;
  check("重なり500のものを開くのが速い（1秒より短い）", tOpen < 1000, tOpen + "ms");
  check("重なりが多いときは、新しい100だけ並べる（前は押すと出る）", await p.evaluate(() => document.querySelectorAll("#sheet .tk").length === 101 && /前の 400 を見る/.test(document.getElementById("sheet").textContent)));
  check("重なりは、続けた順に並ぶ（リレー）", await p.evaluate(() => { const t = [...document.querySelectorAll("#sheet .tk .tx")].map(x => x.textContent); return t[t.length - 1] === "リレーの 500 番目"; }));
  const t3 = Date.now(); await p.fill("#cw", "501 番目を重ねる"); await p.click('[data-act="layer"]'); await p.waitForFunction(() => [...document.querySelectorAll("#sheet .tk .tx")].some(x => x.textContent === "501 番目を重ねる")); const tAdd = Date.now() - t3;
  check("その続きに、すぐ重ねられる", tAdd < 1500, tAdd + "ms");
  await p.click('[data-act="older"]');
  check("「前を見る」で、前の重なりも出る", await p.evaluate(() => document.querySelectorAll("#sheet .tk").length === 301 && /前の 201 を見る/.test(document.getElementById("sheet").textContent)));
  check("画面のエラーがない", errs.length === 0, errs.join(" / "));
  await b.close(); srv.close(); console.log(bad ? "NG あり" : "すべて OK"); process.exitCode = bad ? 1 : 0;
})();
