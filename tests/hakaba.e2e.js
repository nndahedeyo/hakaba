// はかばを、まねの中継・まねの置き場・まねのマイクで確かめる（本物の中継・置き場・外のサイトには何も送らない）
// 使い方: node tests/hakaba.e2e.js（P=test/ がテスト版。既定はテスト版）
const http = require("http"), fs = require("fs"), path = require("path"), zlib = require("zlib"), crypto = require("crypto");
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
// まねの置き場（Blossom）：置いたものを指紋で返す。swap に入れた指紋は、わざと別の中身を返す（すり替えの試験）
const blobs = new Map(), swap = new Set(); let uploads = 0; const auths = [];
const CORS = {"access-control-allow-origin": "*", "access-control-allow-methods": "PUT,GET,HEAD", "access-control-allow-headers": "*"};
async function blossom(route) {
  const q = route.request(), u = new URL(q.url()), h = q.headers();
  if (q.method() === "OPTIONS") return route.fulfill({status: 204, headers: CORS});
  if (q.method() === "PUT" && u.pathname === "/upload") { const body = q.postDataBuffer(); const x = crypto.createHash("sha256").update(body).digest("hex"); blobs.set(x, {body, type: h["content-type"]}); uploads++; auths.push(h["authorization"] || ""); return route.fulfill({status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify({url: `${u.origin}/${x}`, sha256: x})}); }
  if (q.method() === "PUT" && u.pathname === "/mirror") return route.fulfill({status: 200, contentType: "application/json", headers: CORS, body: "{}"});
  const x = u.pathname.slice(1, 65), b = blobs.get(x);
  if (!b) return route.fulfill({status: 404, headers: CORS, body: ""});
  return route.fulfill({status: 200, headers: {...CORS, "content-type": b.type || "application/octet-stream"}, body: swap.has(x) ? Buffer.concat([b.body, Buffer.alloc(64)]) : b.body});
}
// 試しの音（WAV・2秒）と画像
function wav(freq, sec = 2) { const sr = 22050, n = sr * sec, buf = Buffer.alloc(44 + n * 2); buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write("WAVE", 8); buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(n * 2, 40); for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin(2 * Math.PI * freq * i / sr) * 8000), 44 + i * 2); return buf; }
fs.writeFileSync("/tmp/hk_a.wav", wav(440)); fs.writeFileSync("/tmp/hk_b.wav", wav(660));
function png(w, h, rgb) { const crc = b => { let c, t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } let x = 0xffffffff; for (const v of b) x = t[(x ^ v) & 255] ^ (x >>> 8); return (x ^ 0xffffffff) >>> 0; };
  const chunk = (ty, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(ty), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const raw = Buffer.alloc((w * 3 + 1) * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = rgb[0]; raw[o + 1] = rgb[1]; raw[o + 2] = rgb[2]; }
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ih), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]); }
fs.writeFileSync("/tmp/hk_red.png", png(300, 300, [200, 40, 40]));

(async () => {
  const srv = http.createServer((q, r) => { const f = path.join(ROOT, q.url.split("?")[0].replace(/\/$/, "/index.html")); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, {"content-type": f.endsWith(".js") ? "text/javascript" : "text/html; charset=utf-8"}); r.end(fs.readFileSync(f)); }).listen(0);
  const U = "http://127.0.0.1:" + srv.address().port + "/" + P;
  const b = await chromium.launch({args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"]}), errs = [];
  async function dev(name, first) {
    const c = await b.newContext({viewport: {width: 390, height: 820}, permissions: ["microphone"]}); await c.routeWebSocket(/.*/, relay);
    await c.route(/^https:\/\/blossom\.(primal\.net|nostr\.build)\//, blossom);
    await c.route(/^https?:\/\/(?!127\.0\.0\.1|blossom\.)/, r => { outside.push(name + " " + r.request().url()); r.fulfill({status: 404, body: ""}); });
    const p = await c.newPage(); p.name = name; p.on("pageerror", e => errs.push(name + ": " + e.message)); await p.goto(U); await p.waitForFunction(() => window.__hakaba && window.__hakaba.net.up === 3);
    if (!first && await p.isVisible('[data-act="first"]')) await p.click('[data-act="first"]'); return p;
  }
  const idOf = (p, w) => p.evaluate(w => { for (const it of window.__hakaba.items.values()) if (it.word === w) return it.id; return null; }, w);
  const g = (p, id) => p.evaluate(id => { window.__hakaba.grow(); return window.__hakaba.G().get(id); }, id);
  const open = async (p, id) => { if (await p.isVisible("#sheet")) await p.click('[data-act="close"]'); await p.evaluate(() => window.__hakaba.draw()); await p.click(`#list [data-open="${id}"]`); await p.waitForSelector("#sheet:not([hidden])"); };
  const A = await dev("A", true);
  check("はじめて開くと注意が出る（18歳未満・権利・消せない・公開をやめることがある）", /18歳未満/.test(await A.textContent("#sheet")) && /自分で作ったもの/.test(await A.textContent("#sheet")) && /消せません/.test(await A.textContent("#sheet")) && /公開をやめることがあります/.test(await A.textContent("#sheet")));
  await A.click('[data-act="first"]');
  // 埋める（音のファイルつき）
  await A.click('[data-act="bury"]'); await A.click('[data-act="save"]');
  check("種類やひとことがないと埋められない", /種類を選んでください/.test(await A.textContent("#toast")));
  await A.click('[data-kind="music"]'); await A.fill("#fw", "サビだけできた夏の曲");
  await A.setInputFiles("#fa", "/tmp/hk_a.wav"); await A.waitForSelector("#fsnd:not([hidden])"); await A.setInputFiles("#ff", "/tmp/hk_red.png"); await A.waitForSelector("#fimg:not([hidden])");
  await A.click('[data-act="save"]'); await A.waitForSelector("#sheet", {state: "hidden"});
  const a1 = await idOf(A, "サビだけできた夏の曲");
  check("埋めると、一覧に小さなアイコンと1行で並ぶ（種類・日付・音の長さ）", !!a1 && await A.evaluate(id => { const r = document.querySelector(`#list [data-open="${id}"]`); return !!r && r.querySelector(".ic").getBoundingClientRect().width <= 44 && /音・\d{4}\.\d+\.\d+・♪0:02/.test(r.textContent); }, a1));
  check("音は置き場に置き、記録には指紋を刻む（置き場への許可は、この端末のかぎの署名）", await A.evaluate(id => { const s = window.__hakaba.items.get(id).snd; return !!s && /^[0-9a-f]{64}$/.test(s.x) && s.u.includes(s.x) && s.d === 2; }, a1) && uploads === 1 && /^Nostr /.test(auths[0]));
  // 重ねる：ひとこと（チャットの層）
  const B = await dev("B"); await until(() => B.evaluate(id => window.__hakaba.items.has(id), a1)); await open(B, a1);
  await B.fill("#cw", "いい曲。ベースを入れたい"); await B.click('[data-act="layer"]');
  check("ひとことを重ねると、そのもののトラックに並ぶ（チャットの層）", await until(() => A.evaluate(id => window.__hakaba.layersOf(id).some(l => l.word === "いい曲。ベースを入れたい"), a1)));
  await open(A, a1);
  check("重ねたものは一覧には出さず、もとの「重なり」の数になる", await A.evaluate(id => { const r = document.querySelector(`#list [data-open="${id}"]`); return /重なり 1/.test(r.textContent) && document.querySelectorAll("#list .row").length === 1; }, a1) && /いい曲。ベースを入れたい/.test(await A.textContent("#sheet .tracks")));
  await A.click('[data-act="close"]');
  // 重ねる：録音（もとを流しながら録る）
  await open(B, a1);
  await B.click('[data-act="rec"]');
  check("録音を押すと、もとの音を流しながら録る", await until(() => B.evaluate(() => window.__lastPlay && window.__lastPlay.n === 1)) && await until(async () => /録音中/.test(await B.textContent("#cmp"))), JSON.stringify(await B.evaluate(() => window.__lastPlay)) + " " + await B.textContent("#cmp"));
  await sleep(1500); await B.click('[data-act="recstop"]');
  check("止めると、録音が重ねる欄に入る（送るまで外には出さない）", await until(() => B.evaluate(() => /♪ 録音 0:0[1-3]/.test(document.getElementById("cmp").textContent))) && uploads === 1);
  await B.fill("#cw", "ベース"); await B.click('[data-act="layer"]');
  const lb = await until(() => A.evaluate(id => window.__hakaba.layersOf(id).some(l => l.snd && l.word === "ベース"), a1)) && await A.evaluate(id => window.__hakaba.layersOf(id).find(l => l.snd).id, a1);
  check("録音を重ねると、置き場に置いて、ほかの端末にも届く", !!lb && uploads === 2);
  // 音のファイルも重ねられる
  const C = await dev("C"); await until(() => C.evaluate(id => window.__hakaba.layersOf(id).length === 2, a1)); await open(C, a1);
  await C.setInputFiles("#ca", "/tmp/hk_b.wav"); await until(() => C.evaluate(() => /♪ 録音 0:02/.test(document.getElementById("cmp").textContent)));
  await C.fill("#cw", "上のメロディー"); await C.click('[data-act="layer"]');
  const lc = await until(() => C.evaluate(id => window.__hakaba.layersOf(id).filter(l => l.snd).length === 2, a1)) && await C.evaluate(id => window.__hakaba.layersOf(id).find(l => l.word === "上のメロディー").id, a1);
  check("音のファイルも重ねられる", !!lc);
  // 聞く人が選ぶ：音のトラックは、はじめから ● が入っている。ひとことのトラックは入っていない
  await open(C, a1);
  const t0 = await idOf(C, "いい曲。ベースを入れたい");
  check("音のトラックは、はじめから ● で入っている（ひとことは入っていない）", await C.evaluate(([a, b2, c2, t]) => { const on = x => document.querySelector(`[data-act="tog"][data-id="${x}"]`).getAttribute("aria-pressed") === "true"; return on(a) && on(b2) && on(c2) && !on(t); }, [a1, lb, lc, t0]));
  await C.click('[data-act="playsel"]');
  check("▶ 流すと、● の音が同じ時刻から重なる（3つ）", await until(() => C.evaluate(() => window.__lastPlay && window.__lastPlay.n === 3)));
  // ミキサー：音量・左右
  await C.click(`[data-act="fx"][data-id="${lb}"]`); await C.$eval(`[data-mx="g"][data-id="${lb}"]`, el => { el.value = 60; el.dispatchEvent(new Event("input", {bubbles: true})); });
  await C.click(`[data-act="fx"][data-id="${lc}"]`); await C.$eval(`[data-mx="g"][data-id="${lc}"]`, el => { el.value = 30; el.dispatchEvent(new Event("input", {bubbles: true})); }); await C.$eval(`[data-mx="p"][data-id="${lc}"]`, el => { el.value = -50; el.dispatchEvent(new Event("input", {bubbles: true})); });
  check("調整に、変えた音量と左右が出る", /音量 30%・左 50/.test(await C.textContent(`[data-act="fx"][data-id="${lc}"]`)));
  await C.click('[data-act="playsel"]');
  check("流すと、音量と左右のとおりに重なる", await until(() => C.evaluate(() => JSON.stringify(window.__lastPlay.gains.slice().sort()) === JSON.stringify([0.3, 0.6, 1]) && window.__lastPlay.pans.includes(-0.5))));
  await C.click(`[data-act="tog"][data-id="${t0}"]`);
  check("ひとことのトラックも ● で入れられる", await C.evaluate(t => document.querySelector(`[data-act="tog"][data-id="${t}"]`).getAttribute("aria-pressed") === "true", t0));
  check("ミキサーはこの端末だけ（送っていない）", uploads === 3 && !store.some(e => /"mx"|"g":0.6/.test(e.content)));
  // 書き出す
  await C.click('[data-act="export"]');
  check("書き出す画面に、入れるトラックの数が出て、種類はもとと同じものが選ばれている", /● のトラック 4 本（音 3）/.test(await C.textContent("#sheet")) && await C.evaluate(() => document.querySelector('[data-kind="music"]').getAttribute("aria-pressed") === "true"));
  await C.fill("#fw", "夏の曲（3人で）"); await C.click('[data-act="save"]'); await C.waitForSelector("#sheet", {state: "hidden", timeout: 30000});
  const m1 = await idOf(C, "夏の曲（3人で）");
  check("書き出すと、音を1本にまとめて置く（大きさを -14 LUFS にそろえ、山は -1dB まで）", await C.evaluate(id => { const it = window.__hakaba.items.get(id), b = window.__lastBounce; return !!it.snd && Math.abs(b.L1 + 14) <= 1 && b.peak <= .892 && b.ch === 2; }, m1) && uploads === 4, JSON.stringify(await C.evaluate(() => window.__lastBounce)));
  check("書き出したものに、元（4つ）と音量・左右が刻まれる", await C.evaluate(([m, a, b2, c2, t]) => { const it = window.__hakaba.items.get(m); return JSON.stringify(it.from.slice().sort()) === JSON.stringify([a, b2, c2, t].sort()) && it.mix.get(b2)[0] === .6 && it.mix.get(c2)[0] === .3 && it.mix.get(c2)[2] === -.5 && !it.mix.has(t); }, [m1, a1, lb, lc, t0]));
  check("書き出したものには紋がつき、元に実がなる", await until(() => A.evaluate(([m, a]) => { window.__hakaba.draw(); const r = document.querySelector(`#list [data-open="${m}"] .crest`), ra = document.querySelector(`#list [data-open="${a}"]`); return !!r && !!ra && /実 1/.test(ra.textContent); }, [m1, a1])));
  // 書き出したものは、1本の音で流れる（重くならない）。また重ねて、書き出せる
  const D = await dev("D"); await until(() => D.evaluate(id => window.__hakaba.items.has(id), m1)); await open(D, m1);
  await D.click('[data-act="playsel"]');
  check("書き出したものを流すと、1本の音だけ取る（別の端末でも）", await until(() => D.evaluate(id => window.__lastPlay && window.__lastPlay.n === 1 && window.__lastPlay.xs[0] === window.__hakaba.items.get(id).snd.x, m1)));
  await D.click('[data-act="export"]'); await D.click('[data-kind="game"]'); await D.fill("#fw", "夏の曲で遊ぶゲーム"); await D.click('[data-act="save"]'); await D.waitForSelector("#sheet", {state: "hidden", timeout: 30000});
  const r1 = await idOf(D, "夏の曲で遊ぶゲーム");
  check("書き出したものを、また書き出せる（元は1つ前・音は1本）", await D.evaluate(([r, m]) => { const h = window.__hakaba, it = h.items.get(r); return JSON.stringify(h.srcsOf(it).map(x => x.id)) === JSON.stringify([m]) && h.leaves(it).length === 1; }, [r1, m1]));
  // ほかのものを重ねる（◎）
  await open(D, r1); await D.click('[data-act="pickref"]'); await D.fill("#rq", "サビ");
  await D.click(`[data-act="ref"][data-id="${a1}"]`); await D.fill("#cw", "元の曲も入れておく"); await D.click('[data-act="layer"]');
  const rf = await until(() => D.evaluate(([r, a]) => window.__hakaba.layersOf(r).some(l => l.ref === a), [r1, a1])) && await D.evaluate(r => window.__hakaba.layersOf(r).find(l => l.ref).id, r1);
  check("◎ でほかのものを重ねると、音は置き直さずに、そのものの音がトラックになる", !!rf && uploads === 5 && await D.evaluate(() => /◎ サビだけできた夏の曲/.test(document.getElementById("sheet").textContent)));
  await D.click('[data-act="playsel"]');
  check("流すと、書き出した音と、重ねたほかのものの音が重なる", await until(() => D.evaluate(() => window.__lastPlay && window.__lastPlay.n === 2)));
  check("重ねられたほかのものにも、実がなる", await until(() => A.evaluate(a => { window.__hakaba.draw(); return /実 2/.test(document.querySelector(`#list [data-open="${a}"]`).textContent); }, a1)));
  await D.click('[data-act="close"]');
  // お参りと還元
  await open(A, m1); await A.click('[data-act="pray"]');
  check("お参りは1人1回（押したら押せなくなる）", await until(() => A.isDisabled('[data-act="pray"]')));
  await A.click('[data-act="close"]'); await open(C, m1);
  check("自分が書き出したものには、お参りできない", await C.isDisabled('[data-act="pray"]'));
  await C.click('[data-act="close"]');
  check("書き出したものの育ちの半分が、元の4つに等しく還る（1/8 ずつ）", await until(async () => { const x = await g(A, lb); return x && Math.abs(x.inflow - 1 / 8) < 1e-9; }), JSON.stringify(await g(A, lb)));
  check("重ねたものの育ちの半分は、土台に還る（3つの重なり → もと）", await until(async () => { const x = await g(A, a1); return x && Math.abs(x.inflow - (1 / 8 + 3 / 16)) < 1e-9; }), JSON.stringify(await g(A, a1)));
  // すり替え
  const sx = await A.evaluate(id => window.__hakaba.items.get(id).snd.x, lc); swap.add(sx);
  const E = await dev("E"); await until(() => E.evaluate(id => window.__hakaba.items.has(id), m1)); await open(E, a1); await E.click('[data-act="playsel"]');
  check("置き場で中身がすり替えられた音は、指紋が合わないので流さない（ほかの2つだけ流れる）", await until(() => E.evaluate(() => window.__lastPlay && window.__lastPlay.n === 2)));
  swap.clear(); await E.click('[data-act="close"]');
  const forged = await A.evaluate(async ns => { const ev = await Sig.signEvent({kind: 4150, tags: [["t", ns]], content: JSON.stringify({v: 2, kind: "text", word: "本物"})}, Sig.newKey()); ev.content = ev.content.replace("本物", "すり替え"); for (const w of window.__hakaba.net.ws) if (w && w.ok) w.send(JSON.stringify(["EVENT", ev])); return ev.id; }, NS);
  await sleep(700);
  check("署名と合わない（すり替えた）記録は出ない", !(await B.evaluate(id => window.__hakaba.items.has(id), forged)));
  const early = await A.evaluate(async ([ns, base]) => { const ev = await Sig.signEvent({kind: 4150, created_at: Math.floor(Date.now() / 1000) - 7200, tags: [["t", ns], ["e", base]], content: JSON.stringify({v: 2, word: "時をさかのぼる層", on: base})}, Sig.newKey()); for (const w of window.__hakaba.net.ws) if (w && w.ok) w.send(JSON.stringify(["EVENT", ev])); return ev.id; }, [NS, m1]);
  await sleep(700);
  check("土台より前の日付で重ねた記録は、重なりにしない（同じ秒はよい）", await until(() => B.evaluate(id => window.__hakaba.items.has(id), early)) && await B.evaluate(([e, m]) => !window.__hakaba.layersOf(m).some(l => l.id === e), [early, m1]));
  // さがす
  await A.fill("#q", "ゲーム"); await sleep(400);
  check("さがすと、言葉を含むものだけが並ぶ", await A.evaluate(() => [...document.querySelectorAll("#list .row .t")].map(t => t.textContent).join("|") === "夏の曲で遊ぶゲーム"));
  await A.fill("#q", "ベースを入れたい"); await sleep(400);
  check("重ねたひとことでも、さがせる", await A.evaluate(() => /サビだけできた夏の曲/.test(document.getElementById("list").textContent)));
  await A.fill("#q", ""); await sleep(300);
  // かくす
  await open(B, a1); await B.click('[data-act="hide"]'); await B.click('[data-act="close"]');
  check("✕ かくすと、自分の一覧でぼける", await B.evaluate(id => document.querySelector(`#list [data-open="${id}"]`).classList.contains("hid"), a1));
  // テスト版だけ：試しのもの
  if (P === "test/") {
    const F = await dev("F"); const n0 = await F.evaluate(() => window.__hakaba.items.size);
    await F.click('[data-act="seed"]');
    check("試しのものを入れると、埋めた・重ねた（文と音）・まとめた形（前の形）が入る", await until(() => F.evaluate(n0 => { const h = window.__hakaba, its = [...h.items.values()]; const mx = its.find(x => x.word === "夏の曲（3人で）" && x.v === 2); return h.items.size >= n0 + 11 && !!mx && h.leaves(mx).length === 3 && its.some(x => x.word === "リズムに乗って家計簿をつけるゲーム" && h.srcsOf(x).length === 3); }, n0), 25000));
    const n1 = await F.evaluate(() => window.__hakaba.items.size);
    await F.click('[data-act="seed"]');
    const dbg2 = () => F.evaluate(n1 => { const h = window.__hakaba, its = [...h.items.values()]; const r = its.find(x => x.word === "雨と口笛"); const t = its.find(x => x.word === "雨の日に色が変わって、口笛が鳴る時計"); return JSON.stringify({n: h.items.size - n1, r: r && h.leaves(r).length, t: t && h.leaves(t).map(l => l.g)}); }, n1);
    check("2回目を押すと、もう1組（絵・すごろく・閃き・ピアノと口笛など）が入る", await until(() => F.evaluate(n1 => { const h = window.__hakaba, its = [...h.items.values()]; const r = its.find(x => x.word === "雨と口笛"); const t = its.find(x => x.word === "雨の日に色が変わって、口笛が鳴る時計"); return h.items.size >= n1 + 19 && !!r && h.leaves(r).length === 2 && !!t && JSON.stringify(h.leaves(t).map(l => l.g).sort()) === JSON.stringify([0.3, 0.5]); }, n1), 25000), await dbg2());
    await F.click('[data-act="seed"]');
    check("3回目は、二重には入れない", /もう全部入れてあります/.test(await F.textContent("#toast")));
  }
  const leaked = outside.filter(u => !/example\.com|youtube-nocookie\.com/.test(u));
  check("置き場のほかに、外のサイトには何も読み込まない", leaked.length === 0, leaked.slice(0, 3).join(" "));
  check("記録は、このアプリの目印のついたものだけ", store.every(e => (e.tags || []).some(t => t[0] === "t" && t[1] === NS)));
  check("本物の中継へは0本", realSockets === 0);
  check("画面のエラーがない", errs.length === 0, errs.join(" / "));
  await b.close(); srv.close(); console.log(bad ? "NG あり" : "すべて OK"); process.exitCode = bad ? 1 : 0;
})();
