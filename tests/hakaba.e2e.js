// はかば（テスト版）を、まねの中継・まねの置き場・まねの部屋（スピーカーの遅れ・部屋の響き・マイクの遅れ）で、はじめから確かめる
// ＋ 置く（録る・写真・動画・リンク・文）→ ⊕ 重ねる（重ねたものが新しいひとつ）→ 重なりを止めて流す → 共有リンク → ♡ → 深い重なりは前の音を1本に
// 使い方: node tests/hakaba.e2e.js。本物の中継・置き場には何も送らない
const http = require("http"), fs = require("fs"), path = require("path"), crypto = require("crypto");
const {chromium} = require("playwright");
const ROOT = path.resolve(__dirname, "..");
let bad = 0; const check = (l, c, x) => { if (!c) bad++; console.log((c ? "OK  " : "NG  ") + l + (x != null && x !== "" ? "（" + x + "）" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 15000) { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch (e) {} await sleep(100); } return false; }
// 試しの音：和音とハイハット（いろいろな高さを含む、ふつうの曲に近い音）
let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
function wav(sec, f0) { const sr = 48000, n = sr * sec, b = Buffer.alloc(44 + n * 2); b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVE", 8); b.write("fmt ", 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  const notes = [0, 3, 7, 5, 8, 2, 10, 4].map(k => f0 * 2 ** (k / 12));
  for (let i = 0; i < n; i++) { const t = i / sr, j = Math.floor(t * 2) % notes.length, f = notes[j]; let v = 0; for (let h = 1; h <= 6; h++) v += Math.sin(2 * Math.PI * f * h * t) / h + Math.sin(2 * Math.PI * f * 1.5 * h * t) / (2 * h); v *= .12; const ph = (t * 4) % 1; if (ph < .04) v += (rnd() * 2 - 1) * .25 * (1 - ph / .04); b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v * 32767))), 44 + i * 2); }
  return b; }
fs.writeFileSync("/tmp/hk_base.wav", wav(8, 196));
fs.writeFileSync("/tmp/hk_base.wav", wav(8, 196));
const store = [], blobs = new Map(), gets = new Map(), swap = new Set(); let uploads = [], realSockets = 0;
const CORS = {"access-control-allow-origin": "*", "access-control-allow-methods": "PUT,GET,HEAD", "access-control-allow-headers": "*"};
async function blossom(route) {
  const q = route.request(), u = new URL(q.url()), h = q.headers();
  if (q.method() === "OPTIONS") return route.fulfill({status: 204, headers: CORS});
  if (q.method() === "PUT" && u.pathname === "/upload") { const body = q.postDataBuffer(), x = crypto.createHash("sha256").update(body).digest("hex"); blobs.set(x, {body, type: h["content-type"]}); uploads.push({x, n: body.length, type: h["content-type"]}); return route.fulfill({status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify({url: `${u.origin}/${x}`, sha256: x})}); }
  if (q.method() === "PUT") return route.fulfill({status: 200, contentType: "application/json", headers: CORS, body: "{}"});
  const x = u.pathname.slice(1, 65), b = blobs.get(x); gets.set(x, (gets.get(x) || 0) + 1);
  if (!b) return route.fulfill({status: 404, headers: CORS, body: ""});
  return route.fulfill({status: 200, headers: {...CORS, "content-type": b.type || "application/octet-stream"}, body: swap.has(x) ? Buffer.from("すりかえ") : b.body});
}
const subs = new Set();
function relay(ws) {
  if (!/^wss:\/\/(relay\.damus\.io|nos\.lol|relay\.primal\.net)\/?$/.test(ws.url())) realSockets++;
  ws.onMessage(m => { const d = JSON.parse(m);
    if (d[0] === "REQ") { for (const e of store) ws.send(JSON.stringify(["EVENT", d[1], e])); ws.send(JSON.stringify(["EOSE", d[1]])); subs.add({ws, id: d[1]}); }
    if (d[0] === "EVENT") { const e = d[1]; if (!store.some(x => x.id === e.id)) { store.push(e); for (const s of subs) try { s.ws.send(JSON.stringify(["EVENT", s.id, e])); } catch (x) {} } ws.send(JSON.stringify(["OK", e.id, true, ""])); } });
}
// まねの部屋：流した音（スピーカーの遅れ → 部屋の響き → 小さく）と、弾く人の音（聞こえた時刻に合わせて弾く）が、マイクの遅れのあとで入る
const SIM = () => {
  window.__T = 1;
  const C0 = AudioNode.prototype.connect, S0 = AudioBufferSourceNode.prototype.start;
  AudioNode.prototype.connect = function (d, ...a) { const r = C0.call(this, d, ...a); if (d instanceof AudioDestinationNode && this.context.__tap) C0.call(this, this.context.__tap); return r; };
  AudioBufferSourceNode.prototype.start = function (w, ...a) { const c = this.context; if (c.__perf) { const f = c.__perf; c.__perf = null; f(w || c.currentTime); } return S0.call(this, w, ...a); };
  let s = 11; const r = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648 * 2 - 1;
  navigator.mediaDevices.getUserMedia = async () => {
    const c = window.__hakaba.ac(), k = window.__simCfg, sr = c.sampleRate;
    const tap = c.__tap = c.createGain(), spk = c.createDelay(1), room = c.createConvolver(), bg = c.createGain(), mix = c.createGain(), mic = c.createDelay(1), out = c.createMediaStreamDestination();
    spk.delayTime.value = k.spk; mic.delayTime.value = k.mic; bg.gain.value = k.bleed; room.normalize = false;
    const ir = c.createBuffer(1, Math.round(.15 * sr), sr), d = ir.getChannelData(0); d[0] = 1; d[Math.round(.003 * sr)] = .5; d[Math.round(.007 * sr)] = -.3; d[Math.round(.012 * sr)] = .25; for (let i = Math.round(.015 * sr); i < d.length; i++) d[i] += r() * .05 * Math.exp(-i / (.04 * sr)); room.buffer = ir;
    C0.call(tap, spk); C0.call(spk, room); C0.call(room, bg); C0.call(bg, mix); C0.call(mix, mic); C0.call(mic, out);
    const nz = c.createBuffer(1, sr, sr), nd = nz.getChannelData(0); for (let i = 0; i < sr; i++) nd[i] = r() * .002; const ns = c.createBufferSource(); ns.buffer = nz; ns.loop = true; C0.call(ns, mix); S0.call(ns);
    c.__perf = w => { const pb = c.createBuffer(1, Math.round(6 * sr), sr), pd = pb.getChannelData(0); for (const t of [.25, .75, 1.25, 1.75, 3.25, 3.75, 4.25, 4.75]) for (let i = 0; i < .03 * sr; i++) pd[Math.round(t * sr) + i] = r() * .5; const p = c.createBufferSource(); p.buffer = pb; C0.call(p, mix); S0.call(p, w + k.spk + (k.late || 0)); };
    if (k.solo) c.__perf(c.currentTime + .3);
    return out.stream;
  };
};
// 録った音の中で、弾く人の最初の音がどこにあるか（秒）と、ある区間の大きさ（dB）
const MEAS = () => { window.__onset = (x, sr, from = .15) => { for (let i = Math.round(from * sr); i < x.length; i++) if (Math.abs(x[i]) > .2) return i / sr; return -1; };
  window.__db = (x, sr, a, b) => { let e = 0; for (let i = Math.round(a * sr); i < Math.round(b * sr); i++) e += x[i] * x[i]; return 10 * Math.log10(e / ((b - a) * sr) + 1e-20); }; };
(async () => {
  const srv = http.createServer((q, r) => { const f = path.join(ROOT, q.url.split("?")[0].replace(/\/$/, "/index.html")); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, {"content-type": f.endsWith(".js") ? "text/javascript" : "text/html; charset=utf-8"}); r.end(fs.readFileSync(f)); }).listen(0);
  const U = "http://127.0.0.1:" + srv.address().port + "/test/";
  const b = await chromium.launch({args: ["--autoplay-policy=no-user-gesture-required"]}), errs = [], outside = [];
  async function dev(name, first, hash = "") {
    const c = await b.newContext({viewport: {width: 390, height: 820}, acceptDownloads: true}); await c.grantPermissions(["clipboard-read", "clipboard-write"]);
    await c.routeWebSocket(/.*/, relay); await c.route(/^https:\/\/blossom\.(primal\.net|nostr\.build)\//, blossom);
    await c.route(/^https?:\/\/(?!127\.0\.0\.1|blossom\.)/, r => { outside.push(name + " " + r.request().url()); r.fulfill({status: 404, body: ""}); });
    await c.addInitScript(SIM); await c.addInitScript(MEAS); if (!first) await c.addInitScript(() => { try { localStorage.setItem("hakaba-test.seen", "1"); } catch (e) {} });
    const p = await c.newPage(); p.on("pageerror", e => errs.push(name + ": " + e.message)); await p.goto(U + hash); await p.waitForFunction(() => window.__hakaba && window.__hakaba.net.up === 3); return p;
  }
  const H = (p, f, a) => p.evaluate(f, a);
  const row = async (p, id) => { while (await p.isVisible("#sheet")) await p.click('[data-act="close"]'); await H(p, () => window.__hakaba.draw()); await p.click(`#list [data-open="${id}"]`); await p.waitForSelector("#sheet:not([hidden])"); };
  const newest = p => H(p, () => [...window.__hakaba.items.values()].sort((a, b) => b.at - a.at || 0).map(i => i.id));
  const A = await dev("A", true);
  check("はじめて開くと注意が出る（18歳未満・権利・消せない・公開をやめることがある）", /18歳未満/.test(await A.textContent("#sheet")) && /消せません/.test(await A.textContent("#sheet")) && /公開をやめることがあります/.test(await A.textContent("#sheet")));
  check("ボタンは絵だけ（読み上げ用の名前はある）", await H(A, () => [...document.querySelectorAll("button.ib, .fab")].every(b => b.getAttribute("aria-label") && b.textContent.trim().length <= 2)));
  await A.click('[data-act="first"]');
  // 1) ＋ → 録る（何も流していないので、ずらさない）→ 切る・響き → 送る
  await A.click('[data-act="new"]'); await A.click('[data-act="mode"][data-m="mic"]');
  await H(A, () => window.__simCfg = {spk: .02, mic: .01, bleed: 0, solo: 1});
  await A.click('[data-act="rec"]'); check("録っているあいだ、時間とメーターが出る", await until(() => H(A, () => !!document.getElementById("mtr") && parseFloat(document.querySelector("#mtr i").style.width) > 0)));
  await sleep(2500); await A.click('[data-act="recstop"]'); await until(() => H(A, () => !!document.getElementById("wave")));
  check("止めると、波の形と ⟦ ⟧（頭と終わりを切る）が出る。何も流していないので、ずらさない", await H(A, () => window.__lastTake.how === "なし" && !!document.getElementById("ta") && !!document.getElementById("tb")));
  await A.$eval("#ta", el => { el.value = .1; el.dispatchEvent(new Event("input", {bubbles: true})); }); await A.click('[data-act="rv"]');
  check("響きを入れられる", await H(A, () => window.__hakaba.draft().snd.rv === true && document.querySelector('[data-act="rv"]').getAttribute("aria-pressed") === "true"));
  await A.click('[data-act="pdraft"]'); check("▶ で聞ける", await until(() => H(A, () => window.__lastPlay && window.__lastPlay.n === 1)));
  await A.fill("#dw", "ためしの声"); await A.click('[data-act="post"]');
  await until(() => H(A, () => { const v = document.getElementById("sheet").dataset.view; return v && window.__hakaba.items.get(v).word === "ためしの声"; }));
  const v1 = (await newest(A))[0];
  check("送ると、そのものが開く（音は Opus で、頭を切った分だけあとから鳴る）", uploads.length === 1 && uploads[0].type === "audio/webm" && await H(A, id => { const it = window.__hakaba.items.get(id); return it.t === "snd" && it.snd.o >= 100; }, v1));
  await A.click('[data-act="close"]');
  // 2) 音のファイルを置く（土台の曲）
  await A.click('[data-act="new"]'); await A.click('[data-act="mode"][data-m="mic"]'); await A.setInputFiles("#fa", "/tmp/hk_base.wav"); await until(() => H(A, () => /♪ 0:08/.test(document.getElementById("rec").textContent)));
  await A.fill("#dw", "ためしの曲"); await A.click('[data-act="post"]'); await until(() => H(A, () => [...window.__hakaba.items.values()].some(i => i.word === "ためしの曲")));
  const a1 = await H(A, () => [...window.__hakaba.items.values()].find(i => i.word === "ためしの曲").id);
  // 3) 共有リンク → 別の人が開いて、流しながら重ねて録る（スピーカーで）
  await A.click('[data-act="share"]');
  const link = await A.evaluate(() => navigator.clipboard.readText());
  check("⤴ 共有で、そのものへのリンクが写る", link.endsWith("#" + a1), link);
  const B = await dev("B", false, "#" + a1);
  check("共有リンクを開くと、そのものが開く", await until(() => H(B, id => document.getElementById("sheet").dataset.view === id, a1)));
  await B.click('[data-act="add"]'); await B.click('[data-act="mode"][data-m="mic"]');
  await B.$eval("#bal", el => { el.value = 70; el.dispatchEvent(new Event("input", {bubbles: true})); });
  await H(B, () => window.__simCfg = {spk: .03, mic: .015, bleed: .4});
  await B.click('[data-act="rec"]'); await until(() => H(B, () => !!window.__lastPlay)); await sleep(6000); await B.click('[data-act="recstop"]');
  await until(() => H(B, () => !!document.getElementById("wave")));
  const r = await H(B, () => { const d = window.__hakaba.draft().snd, T = window.__lastTake; return {how: T.how, on: __onset(d.pcm, d.sr), cut: __db(T.raw, d.sr, 2.0, 3.0) - __db(d.pcm, d.sr, 2.0, 3.0)}; });
  check("流しながら録ると、始まりを合わせ（1ms 以内）、流した音を差し引く（前の音を6割にしたとき 10dB 以上）", r.how === "聞こえた音" && Math.abs(r.on - .25) <= .001 && r.cut >= 10, JSON.stringify(r));
  check("前の音の大きさを下げて録れる（つまみが 70 なら前の音は 6 割）", await H(B, () => window.__lastPlay.gains[0] === .6));
  await B.fill("#dw", "ハモりを重ねた"); await B.click('[data-act="post"]');
  await until(() => H(B, () => [...window.__hakaba.items.values()].some(i => i.word === "ハモりを重ねた")));
  const lb = await H(B, () => [...window.__hakaba.items.values()].find(i => i.word === "ハモりを重ねた").id);
  check("重ねたものが、新しいひとつになる（重ねた先・大きさが残る）", await H(B, ([l, a]) => { const it = window.__hakaba.items.get(l); return it.on === a && it.pg === .6 && it.g === 1 && document.getElementById("sheet").dataset.view === l; }, [lb, a1]));
  check("一覧にも並び、重なりの数が出る", await until(() => H(A, l => { window.__hakaba.draw(); const r = document.querySelector(`#list [data-open="${l}"]`); return !!r && /≡ 2/.test(r.textContent); }, lb)) && await H(A, a => /↳ 1/.test(document.querySelector(`#list [data-open="${a}"]`).textContent), a1));
  await B.click('[data-act="play"]');
  check("▶ で、前の曲と重ねたものが同じ時刻から鳴る", await until(() => H(B, () => window.__lastPlay && window.__lastPlay.n === 2 && JSON.stringify(window.__lastPlay.gains.slice().sort()) === JSON.stringify([.6, 1]))));
  // 4) 見る人が重なりを止める → その形で写真を重ねる
  const C = await dev("C"); await until(() => H(C, l => window.__hakaba.items.has(l), lb)); await row(C, lb);
  await C.click(`.ch[data-act="mute"][data-id="${a1}"]`); await C.click('[data-act="play"]');
  check("重なりの絵を押すと、その音を止めて流せる（自分の画面だけ）", await until(() => H(C, () => window.__lastPlay && window.__lastPlay.n === 1)) && store.every(e => !/mute/.test(e.content)));
  await C.click('[data-act="add"]'); await C.click('[data-act="mode"][data-m="pic"]'); await C.setInputFiles("#fp", "/tmp/hk_pic.png"); await C.waitForSelector(".pv img");
  await C.click('[data-act="post"]'); await until(() => H(C, () => [...window.__hakaba.items.values()].some(i => i.t === "pic")));
  const pc = await H(C, () => [...window.__hakaba.items.values()].find(i => i.t === "pic").id);
  check("写真を重ねると、写真は JPEG にして置き場へ、止めた重なりも記録に残る", uploads.some(u => u.type === "image/jpeg") && await H(C, ([p, a, l]) => { const it = window.__hakaba.items.get(p); return it.on === l && it.off.includes(a) && /^data:image\/jpeg/.test(it.img); }, [pc, a1, lb]));
  check("写真は、指紋を確かめてから見せる", await until(() => H(C, () => /^blob:/.test((document.querySelector("#stage img") || {}).src || ""))));
  await C.click('[data-act="play"]');
  check("写真のものを流すと、止めた重なりは鳴らない（重ねたものだけ）", await until(() => H(C, () => window.__lastPlay && window.__lastPlay.n === 1 && window.__lastPlay.gains[0] === 1)));
  // 5) 文・リンク・動画を重ねる
  await C.click('[data-act="add"]'); await C.click('[data-act="mode"][data-m="txt"]'); await C.fill("#dw", "この曲で踊りたい"); await C.click('[data-act="post"]');
  const tx = await until(() => H(C, () => [...window.__hakaba.items.values()].some(i => i.t === "txt"))) && await H(C, () => [...window.__hakaba.items.values()].find(i => i.t === "txt").id);
  check("文を重ねると、文が大きく出て、前の写真の音も流せる", /この曲で踊りたい/.test(await C.textContent("#stage")) && await H(C, t => window.__hakaba.audioOf(window.__hakaba.items.get(t)).length === 1, tx));
  await C.click('[data-act="add"]'); await C.click('[data-act="mode"][data-m="lnk"]'); await C.fill("#dl", "https://example.com/game/"); await C.click('[data-act="post"]');
  await until(() => H(C, () => [...window.__hakaba.items.values()].some(i => i.t === "lnk")));
  await C.click('[data-act="web"]');
  check("アプリ・ゲームのリンクは、囲いの中で開く（記録に触れられない）", await H(C, () => { const f = document.querySelector("#stage iframe"); return !!f && f.getAttribute("sandbox") === "allow-scripts allow-forms allow-pointer-lock allow-popups"; }));
  const lk = await H(C, () => [...window.__hakaba.items.values()].find(i => i.t === "lnk").id);
  await C.click('[data-act="add"]'); await C.click('[data-act="mode"][data-m="vid"]'); await C.setInputFiles("#fv", "/tmp/hk_vid.webm"); await C.waitForSelector(".pv video");
  await C.click('[data-act="post"]'); await until(() => H(C, () => [...window.__hakaba.items.values()].some(i => i.t === "vid")));
  const vd = await H(C, () => [...window.__hakaba.items.values()].find(i => i.t === "vid").id);
  check("動画を重ねると、はじめの絵と長さが記録に残る", await H(C, v => { const it = window.__hakaba.items.get(v); return /^data:image\/jpeg/.test(it.img) && Math.abs(it.vid.d - 2) < .2 && it.on; }, vd));
  await C.click('[data-act="play"]');
  check("動画の音も、前の音といっしょに鳴る（動画は指紋を確かめてから流す）", await until(() => H(C, () => window.__lastPlay && window.__lastPlay.n === 2 && /^blob:/.test(document.querySelector("#stage video").src))));
  // 6) ♡ と育ち・かくす
  await row(A, lb); await A.click('[data-act="heart"]');
  check("♡ は1人1回", await until(() => A.isDisabled('[data-act="heart"]')));
  check("重ねたものの育ちの半分が、重ねた先に還る", await until(() => H(A, a => window.__hakaba.grow(window.__hakaba.items.get(a)).inflow === .5, a1)));
  await A.click('[data-act="hide"]');
  check("かくすと、自分の一覧ではぼける", await H(A, l => document.querySelector(`#list [data-open="${l}"]`).classList.contains("hid"), lb));
  // 7) ⤓ いま聞いている音を、大きさをそろえて保存（外には送らない）
  const n0 = uploads.length; const [dl] = await Promise.all([A.waitForEvent("download", {timeout: 20000}), A.click('[data-act="save"]')]);
  const bo = await H(A, () => window.__lastBounce);
  check("⤓ で、大きさを -14 LUFS にそろえ、山を -1dB までにして、この端末に保存する（置き場には送らない）", /hakaba-.*\.webm$/.test(dl.suggestedFilename()) && Math.abs(bo.L1 + 14) <= 1 && bo.peak <= .892 && uploads.length === n0, JSON.stringify(bo));
  // 8) 深い重なり：前の音が8本あると、1本にしてから重ねる（次からも軽い）
  const xs = []; for (let i = 0; i < 9; i++) { const body = wav(2, 150 + i * 20), x = crypto.createHash("sha256").update(body).digest("hex"); blobs.set(x, {body, type: "audio/wav"}); xs.push(x); }
  const deep = await H(A, async ({xs, a}) => { let on = a, at = window.__hakaba.items.get(a).at; for (const x of xs) { const ev = await Sig.signEvent({kind: 4150, created_at: ++at, tags: [["t", "hakaba-test"], ["e", on]], content: JSON.stringify({v: 4, t: "snd", word: "", on, snd: {u: "https://blossom.primal.net/" + x, x, m: ["https://blossom.primal.net"], d: 2}})}, Sig.newKey()); await window.__take(ev); on = ev.id; } window.__hakaba.draw(); return on; }, {xs, a: a1});
  await row(A, deep);
  check("深い重なりは、小さな絵を新しい30までにして並べる", await H(A, () => document.querySelectorAll(".stk .ch").length <= 30));
  await A.click('[data-act="add"]'); await A.click('[data-act="mode"][data-m="mic"]'); await A.setInputFiles("#fa", "/tmp/hk_base.wav"); await until(() => H(A, () => /♪ 0:08/.test(document.getElementById("rec").textContent)));
  await A.click('[data-act="post"]'); await until(() => H(A, d => window.__hakaba.kidsOf(d).length === 1, deep), 30000);
  const fl = await H(A, d => { const h = window.__hakaba, k = h.kidsOf(d)[0]; return {flat: !!k.flat, n: h.audioOf(k).length}; }, deep);
  check("前の音が8本以上なら、1本にして重ねる（流すときは2本だけ取る）", fl.flat && fl.n === 2, JSON.stringify(fl));
  // 9) すり替え・にせの記録
  const E = await dev("E"); await until(() => H(E, l => window.__hakaba.items.has(l), pc));
  const px = await H(E, p => window.__hakaba.items.get(p).pic.x, pc); swap.add(px);
  await row(E, pc); await sleep(1500);
  check("すり替えられた写真は見せない（小さな絵のまま）", await H(E, () => /^data:/.test(document.querySelector("#stage img").src)));
  const ax = await H(E, a => window.__hakaba.items.get(a).snd.x, a1); swap.add(ax); await row(E, lb); await E.click('[data-act="play"]');
  check("すり替えられた音は流さない（ほかの重なりは流す）", await until(() => H(E, () => window.__lastPlay && window.__lastPlay.n === 1)));
  const forged = await H(E, async a => { const ev = await Sig.signEvent({kind: 4150, created_at: Math.floor(Date.now() / 1000), tags: [["t", "hakaba-test"]], content: JSON.stringify({v: 4, t: "txt", word: "にせもの"})}, Sig.newKey()); ev.content = JSON.stringify({v: 4, t: "txt", word: "書きかえた"}); return window.__take(ev); }, a1);
  check("書きかえた記録は入れない", forged === false);
  const early = await H(E, async a => { const ev = await Sig.signEvent({kind: 4150, created_at: 1000, tags: [["t", "hakaba-test"], ["e", a]], content: JSON.stringify({v: 4, t: "txt", word: "前の日付", on: a})}, Sig.newKey()); await window.__take(ev); return window.__hakaba.kidsOf(a).some(k => k.word === "前の日付"); }, a1);
  check("重ねた先より前の日付のものは、重なりとみなさない", early === false);
  // 10) さがす・試しのもの
  while (await E.isVisible("#sheet")) await E.click('[data-act="close"]'); await E.click('[data-act="find"]'); await E.fill("#q", "ハモり");
  check("⌕ でさがせる", await until(() => H(E, () => document.querySelectorAll("#list .row").length === 1)));
  const F = await dev("F"); await H(F, () => localStorage.setItem("hakaba-test.seeded", "2"));   // 前の版で押した人
  const nf = await H(F, () => window.__hakaba.items.size); await F.click('[data-act="seed"]');
  check("試しのものを入れると、音の重ね・写真・文・リンク・ラジオのリレーが入る", await until(() => H(F, n => { const h = window.__hakaba, its = [...h.items.values()]; const r3 = its.find(x => x.word === "3番目"), w = its.find(x => x.word === "ベースなしで、口笛を"); return h.items.size >= n + 12 && r3 && h.audioOf(r3).length === 3 && h.audioOf(r3)[2].o === 8000 && w && h.audioOf(w).length === 3; }, nf), 25000));
  const out2 = outside.filter(u => !u.endsWith("https://example.com/game/"));
  check("置き場のほかに、外のサイトには何も読み込まない（リンクを「ここで開く」と押したときだけ、そのページを開く）", out2.length === 0, out2.slice(0, 3).join(" "));
  check("記録は、このアプリの目印のついたものだけ", store.every(e => (e.tags || []).some(t => t[0] === "t" && t[1] === "hakaba-test")));
  check("本物の中継へは0本", realSockets === 0);
  check("画面のエラーがない", errs.length === 0, errs.join(" / "));
  await b.close(); srv.close(); console.log(bad ? `NG ${bad} 件` : "すべて OK"); process.exit(bad ? 1 : 0);
})();
