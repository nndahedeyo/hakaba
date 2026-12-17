// はかばを、まねの中継で確かめる（本物の中継・外のサイトには何も送らない）。使い方: node tests/hakaba.e2e.js（P=test/ がテスト版。既定はテスト版）
const http = require("http"), fs = require("fs"), path = require("path"), zlib = require("zlib");
const {chromium} = require("playwright");
const ROOT = path.resolve(__dirname, ".."), P = process.env.P || "test/", NS = P === "test/" ? "hakaba-test" : "hakaba";
let bad = 0; const check = (l, c, x) => { if (!c) bad++; console.log((c ? "OK  " : "NG  ") + l + (x != null && x !== "" ? "（" + x + "）" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 10000) { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch (e) {} await sleep(150); } return false; }
// まねの中継
const store = [], subs = new Set(); let realSockets = 0, outside = [];
const match = (f, e) => (!f.kinds || f.kinds.includes(e.kind)) && (!f.until || e.created_at <= f.until) && Object.keys(f).filter(k => k[0] === "#").every(k => (e.tags || []).some(t => t[0] === k.slice(1) && f[k].includes(t[1])));
function relay(ws) {
  if (!/^wss:\/\/(relay\.damus\.io|nos\.lol|relay\.primal\.net)\/?$/.test(ws.url())) realSockets++;
  ws.onMessage(m => { const d = JSON.parse(m);
    if (d[0] === "REQ") { const f = d[2]; for (const e of store.filter(e => match(f, e)).sort((a, b) => b.created_at - a.created_at).slice(0, f.limit || 500)) ws.send(JSON.stringify(["EVENT", d[1], e])); ws.send(JSON.stringify(["EOSE", d[1]])); subs.add({ws, id: d[1], f}); }
    if (d[0] === "CLOSE") for (const s of [...subs]) if (s.ws === ws && s.id === d[1]) subs.delete(s);
    if (d[0] === "EVENT") { const e = d[1]; if (!store.some(x => x.id === e.id)) { store.push(e); for (const s of subs) if (match(s.f, e)) try { s.ws.send(JSON.stringify(["EVENT", s.id, e])); } catch (x) {} } ws.send(JSON.stringify(["OK", e.id, true, ""])); } });
}
// 小さな画像（PNG）を作る
function png(w, h, rgb) { const crc = b => { let c, t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } let x = 0xffffffff; for (const v of b) x = t[(x ^ v) & 255] ^ (x >>> 8); return (x ^ 0xffffffff) >>> 0; };
  const chunk = (ty, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(ty), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const raw = Buffer.alloc((w * 3 + 1) * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = rgb[0]; raw[o + 1] = rgb[1]; raw[o + 2] = rgb[2]; }
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ih), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]); }
fs.writeFileSync("/tmp/hk_red.png", png(400, 300, [200, 40, 40])); fs.writeFileSync("/tmp/hk_blue.png", png(300, 300, [40, 70, 200]));

(async () => {
  const srv = http.createServer((q, r) => { const f = path.join(ROOT, q.url.split("?")[0].replace(/\/$/, "/index.html")); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, {"content-type": f.endsWith(".js") ? "text/javascript" : "text/html; charset=utf-8"}); r.end(fs.readFileSync(f)); }).listen(0);
  const U = "http://127.0.0.1:" + srv.address().port + "/" + P;
  const b = await chromium.launch(), errs = [];
  async function dev(name) {
    const c = await b.newContext({viewport: {width: 390, height: 820}}); await c.routeWebSocket(/.*/, relay);
    await c.route(/^https?:\/\/(?!127\.0\.0\.1)/, r => { outside.push(name + " " + r.request().url()); r.fulfill({status: 404, body: ""}); });   // 外のサイトへは出さない（出たら記録する）
    const p = await c.newPage(); p.name = name; p.on("pageerror", e => errs.push(name + ": " + e.message)); await p.goto(U); await p.waitForFunction(() => window.__hakaba && window.__hakaba.net.up === 3); return p;
  }
  const A = await dev("A");
  check("はじめて開くと、注意が出る（18歳未満・権利・消せない・公開をやめることがある）", await A.isVisible("#sheet") && /18歳未満/.test(await A.textContent("#sheet")) && /自分で作ったもの/.test(await A.textContent("#sheet")) && /消せません/.test(await A.textContent("#sheet")) && /公開をやめることがあります/.test(await A.textContent("#sheet")));
  await A.click('[data-act="first"]');
  check("注意は1回だけ（読んだら閉じる）", !(await A.isVisible("#sheet")));
  async function bury(p, {kind, word, link, img, use}) {
    if (use) await p.click('[data-act="reborn"]'); else await p.click('[data-act="bury"]');
    await p.click(`[data-kind="${kind}"]`); await p.fill("#fw", word); if (link) await p.fill("#fl", link);
    if (img) { await p.setInputFiles("#ff", img); await p.waitForSelector("#fimg:not([hidden])"); }
    await p.click('[data-act="save"]'); await p.waitForSelector("#sheet", {state: "hidden"}); await sleep(300);
  }
  const idOf = (p, w) => p.evaluate(w => { for (const it of window.__hakaba.items.values()) if (it.word === w) return it.id; return null; }, w);
  const g = (p, id) => p.evaluate(id => { window.__hakaba.grow(); return window.__hakaba.G().get(id); }, id);
  // 埋める
  await A.click('[data-act="bury"]'); await A.click('[data-act="save"]');
  check("種類やひとことがないと埋められない", /種類を選んでください/.test(await A.textContent("#toast")));
  await A.click('[data-act="close"]');
  await bury(A, {kind: "game", word: "止まったリズムゲーム", link: "https://example.com/beat.mp3", img: "/tmp/hk_red.png"});
  const a1 = await idOf(A, "止まったリズムゲーム");
  check("埋めると、自分の墓地に墓標が立つ（画像・ひとこと・種類・埋葬日）", !!a1 && await A.evaluate(id => { const t = document.querySelector(`#grid [data-open="${id}"]`); return !!t && /止まったリズムゲーム/.test(t.textContent) && /ゲーム/.test(t.textContent) && /\d{4}\.\d+\.\d+/.test(t.textContent) && /url\(/.test(t.querySelector(".ph").style.backgroundImage); }, a1));
  check("画像は小さくして置く（中継に載る大きさ）", await A.evaluate(id => window.__hakaba.items.get(id).img.length < 60000, a1));
  const B = await dev("B"); await B.click('[data-act="first"]');
  check("ほかの端末の墓地にも届く", await until(() => B.evaluate(id => !!document.querySelector(`#grid [data-open="${id}"]`), a1)));
  await bury(B, {kind: "app", word: "使わなくなった家計簿", link: "https://example.com/kakeibo/", img: "/tmp/hk_blue.png"});
  const b1 = await idOf(B, "使わなくなった家計簿");
  // お参り
  await B.click(`#grid [data-open="${a1}"]`); await B.click('[data-act="pray"]');
  check("お参りすると育つ（種 → 芽）", await until(async () => (await g(A, a1) || {}).own === 1) && /芽/.test(await B.textContent("#sheet .grow")));
  check("同じ人のお参りは1回だけ（ボタンが押せなくなる）", await B.isDisabled('[data-act="pray"]'));
  await B.click('[data-act="close"]');
  await A.click(`#grid [data-open="${a1}"]`);
  check("自分の棺には、お参りできない", await A.isDisabled('[data-act="pray"]') && /自分の棺/.test(await A.textContent('[data-act="pray"]')));
  await A.click('[data-act="close"]');
  // 自分の棺へのお参り・同じ人の2回目を、まねて送っても数えない
  await A.evaluate(async id => { const sk = Sig.newKey(); const S2 = window.Sig; for (let i = 0; i < 2; i++) { const ev = await S2.signEvent({kind: 4151, created_at: Math.floor(Date.now() / 1000) - i, tags: [["t", document.title.includes("テスト") ? "hakaba-test" : "hakaba"], ["e", id]], content: ""}, sk); for (const w of window.__hakaba.net.ws) if (w && w.ok) w.send(JSON.stringify(["EVENT", ev])); } }, a1);
  await sleep(800);
  check("同じかぎから2回お参りしても1回と数える（2人で2）", await until(async () => (await g(B, a1) || {}).own === 2), JSON.stringify(await g(B, a1)));
  // 書き換えた記録は使わない
  const forged = await A.evaluate(async () => { const ev = await Sig.signEvent({kind: 4150, tags: [["t", document.title.includes("テスト") ? "hakaba-test" : "hakaba"]], content: JSON.stringify({v: 1, kind: "text", word: "本物", link: "", img: "", from: []})}, Sig.newKey()); ev.content = ev.content.replace("本物", "すり替え"); for (const w of window.__hakaba.net.ws) if (w && w.ok) w.send(JSON.stringify(["EVENT", ev])); return ev.id; });
  await sleep(800);
  check("署名と合わない（すり替えた）記録は、墓地に出ない", !(await B.evaluate(id => window.__hakaba.items.has(id), forged)) && !/すり替え/.test(await B.textContent("#grid")));
  // 生まれ変わらせる
  const C = await dev("C"); await C.click('[data-act="first"]');
  await until(() => C.evaluate(([x, y]) => window.__hakaba.items.has(x) && window.__hakaba.items.has(y), [a1, b1]));
  for (const id of [a1, b1]) { await C.click(`#grid [data-open="${id}"]`); await C.click('[data-act="use"]'); }
  check("「これを使う」で選ぶと、下に選んだものが並ぶ", await C.isVisible("#pick") && /2つから生まれ変わらせる/.test(await C.textContent("#pick")) && !(await C.isVisible("#bury")));
  await bury(C, {kind: "app", word: "リズムでつける家計簿", link: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", use: true});
  const c1 = await idOf(C, "リズムでつける家計簿");
  check("生まれたものに、元の2つが系譜として刻まれる", await C.evaluate(([c, a, b]) => { const ps = window.__hakaba.parentsOf(window.__hakaba.items.get(c)).map(p => p.id).sort(); return JSON.stringify(ps) === JSON.stringify([a, b].sort()); }, [c1, a1, b1]));
  check("生まれたものには紋がつく（元の数だけ分かれる）", await C.evaluate(id => { const s = document.querySelector(`#grid [data-open="${id}"] .crest`); return !!s && s.querySelectorAll("path").length === 2; }, c1));
  check("元の棺にも紋はない（はじめのもの）", await C.evaluate(id => !document.querySelector(`#grid [data-open="${id}"] .crest`), a1));
  check("元の木に実がなる（埋葬人の画面でも見える）", await until(() => A.evaluate(id => /実 1/.test(document.querySelector(`#grid [data-open="${id}"]`).textContent), a1)));
  await A.click(`#grid [data-open="${a1}"]`);
  check("元の棺を開くと「ここから生まれたもの」が見える", /ここから生まれたもの（実 1）/.test(await A.textContent("#sheet")) && /リズムでつける家計簿/.test(await A.textContent("#sheet")));
  await A.click('[data-act="close"]');
  // 還元：生まれたものの育ちの半分が、元に等しく分かれて流れる
  const D = await dev("D"); await D.click('[data-act="first"]'); await until(() => D.evaluate(id => window.__hakaba.items.has(id), c1));
  await D.click(`#grid [data-open="${c1}"]`); await D.click('[data-act="pray"]'); await sleep(300);
  check("生まれたものにお参りがあると、元の2つに 1/4 ずつ還る", await until(async () => { const x = await g(A, a1), y = await g(A, b1), z = await g(A, c1); return z.total === 1 && x.inflow === .25 && y.inflow === .25 && x.total === 2.25; }), JSON.stringify([await g(A, a1), await g(A, b1)]));
  await D.click('[data-act="use"]'); await bury(D, {kind: "music", word: "家計簿のテーマ曲", link: "https://example.com/theme.mp4", use: true});
  const d1 = await idOf(D, "家計簿のテーマ曲");
  await until(() => B.evaluate(id => window.__hakaba.items.has(id), d1)); await B.evaluate(() => window.__hakaba.draw());
  await B.click(`#grid [data-open="${d1}"]`); await B.click('[data-act="pray"]'); await sleep(300);
  check("孫にお参りがあると、子へ 1/2、元へさらに 1/8 ずつ還る", await until(async () => { const z = await g(A, c1), x = await g(A, a1); return z.inflow === .5 && z.total === 1.5 && x.inflow === .375; }), JSON.stringify([await g(A, c1), await g(A, a1)]));
  check("孫の紋は、代を重ねた輪がつく", await A.evaluate(id => { const s = document.querySelector(`#grid [data-open="${id}"] .crest`); return !!s && s.querySelectorAll('circle[fill="none"]').length >= 3; }, d1));
  await B.click('[data-act="close"]');
  // あとから書き足した親（未来の棺）は親とみなさない
  const late = await A.evaluate(async ([c]) => { const ev = await Sig.signEvent({kind: 4150, created_at: Math.floor(Date.now() / 1000) - 3600, tags: [["t", document.title.includes("テスト") ? "hakaba-test" : "hakaba"], ["e", c]], content: JSON.stringify({v: 1, kind: "text", word: "時をさかのぼる子", link: "", img: "", from: [c]})}, Sig.newKey()); for (const w of window.__hakaba.net.ws) if (w && w.ok) w.send(JSON.stringify(["EVENT", ev])); return ev.id; }, [c1]);
  await sleep(800);
  check("元より前の日付で「生まれた」とする記録は、系譜にしない", await until(() => B.evaluate(id => window.__hakaba.items.has(id), late)) && await B.evaluate(id => window.__hakaba.parentsOf(window.__hakaba.items.get(id)).length === 0, late));
  // 近さ：ひとことと種類・系譜の近いものが、となりに並ぶ
  const order = await A.evaluate(() => [...document.querySelectorAll("#grid .tomb")].map(t => t.querySelector(".w").textContent));
  const ia = order.indexOf("使わなくなった家計簿"), ib = order.indexOf("リズムでつける家計簿");
  check("近いもの（家計簿どうし・系譜）がとなりに並ぶ", Math.abs(ia - ib) === 1, order.join(" / "));
  // めぐりあわせ
  check("めぐりあわせに、2つが並ぶ", await A.isVisible("#meet") && (await A.$$("#meet .tomb")).length === 2);
  // リンクの再生：押すまで外には何も読み込まない
  const before = outside.length;
  await A.click(`#grid [data-open="${a1}"]`);
  check("曲のファイルのリンクは、その場で再生できる（押すまで読み込まない）", await A.evaluate(() => { const a = document.querySelector("#sheet audio"); return !!a && a.preload === "none"; }));
  await A.click('[data-act="close"]'); await A.click(`#grid [data-open="${d1}"]`);
  check("動画のファイルのリンクも、その場で再生できる", await A.evaluate(() => { const v = document.querySelector("#sheet video"); return !!v && v.preload === "none"; }));
  await A.click('[data-act="close"]'); await A.click(`#grid [data-open="${c1}"]`);
  check("YouTube は、押すまで読み込まない", !(await A.$("#sheet iframe")) && outside.length === before, outside.slice(before).join(" "));
  await A.click('[data-act="yt"]'); await sleep(400);
  check("押すと、YouTube（記録を残さない形）の再生画面を読み込む", await A.evaluate(() => { const f = document.querySelector("#sheet iframe"); return !!f && f.src.startsWith("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"); }));
  await A.click('[data-act="close"]'); await A.click(`#grid [data-open="${b1}"]`);
  await A.click('[data-act="web"]'); await sleep(300);
  check("アプリのリンクは、囲いの中で開く（はかばの記録には触れられない）", await A.evaluate(() => { const f = document.querySelector("#sheet iframe"); const sb = f && f.getAttribute("sandbox") || ""; return !!f && f.src === "https://example.com/kakeibo/" && sb.includes("allow-scripts") && !sb.includes("allow-same-origin"); }));
  check("別の画面で開くリンクは、元のページを知らせない形", await A.evaluate(() => { const l = [...document.querySelectorAll("#sheet a")].find(a => /別の画面/.test(a.textContent)); return !!l && l.rel.includes("noopener") && l.rel.includes("noreferrer") && l.target === "_blank"; }));
  await A.click('[data-act="close"]');
  // かくす
  await B.click(`#grid [data-open="${a1}"]`); await B.click('[data-act="hide"]'); await B.click('[data-act="close"]');
  check("✕ かくすと、自分の画面でぼける（場所はそのまま）", await B.evaluate(id => document.querySelector(`#grid [data-open="${id}"]`).classList.contains("hid"), a1));
  check("かくしても、ほかの人の画面は変わらない", await A.evaluate(id => !document.querySelector(`#grid [data-open="${id}"]`).classList.contains("hid"), a1));
  // テスト版だけ：試しの棺
  if (P === "test/") {
    const E = await dev("E"); await E.click('[data-act="first"]'); const n0 = await E.evaluate(() => window.__hakaba.items.size);
    await E.click('[data-act="seed"]');
    check("試しの棺を入れると、12の棺（生まれ変わり4つ・孫1つ）が入る", await until(() => E.evaluate(n0 => { const h = window.__hakaba; return h.items.size === n0 + 12 && [...h.items.values()].some(it => it.word === "家計簿ゲームのテーマ曲つき版" && h.parentsOf(it).length === 2 && h.parentsOf(it).every(p => h.parentsOf(p).length === 2)); }, n0), 20000));
    check("試しのお参りで木が育ち、元に還った分も出る", await E.evaluate(() => { const h = window.__hakaba; h.grow(); const it = [...h.items.values()].find(x => x.word.startsWith("途中で止まったリズムゲーム")); const g = h.G().get(it.id); return g.own === 5 && g.inflow > 0; }));
    check("ほかの端末にも届く", await until(() => A.evaluate(() => [...window.__hakaba.items.values()].some(it => it.word === "時計の色で書く日記")), 15000));
    await E.click('[data-act="seed"]');
    check("2回押しても、二重には入れない", /もう入れてあります/.test(await E.textContent("#toast")));
  }
  // 外に送らない
  const leaked = outside.filter(u => !/example\.com|youtube-nocookie\.com/.test(u));
  check("押したリンク以外、外のサイトには何も読み込まない", leaked.length === 0, leaked.join(" "));
  check("記録は、目印のついたもの（このアプリのもの）だけ", store.every(e => (e.tags || []).some(t => t[0] === "t" && t[1] === NS)));
  check("本物の中継へは0本", realSockets === 0);
  check("画面のエラーがない", errs.length === 0, errs.join(" / "));
  await b.close(); srv.close(); console.log(bad ? "NG あり" : "すべて OK"); process.exitCode = bad ? 1 : 0;
})();
