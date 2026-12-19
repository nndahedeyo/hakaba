// はかば（テープ版）を、まねの中継・まねの置き場・まねの部屋（スピーカーの遅れ・部屋の響き・マイクの遅れ）で、はじめから確かめる
// ＋ テープ → 返す（文・リンク・写真・声）→ 重ねる（流しながら録る）→ ▶▶ 続けて流す → 作る（集まったテープから1本）→ 共有リンク → ♡ → 深い重なり
// 使い方: node tests/tape.e2e.js。本物の中継・置き場には何も送らない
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
const FAIL = {on: false, after: 0};
const store = [], blobs = new Map(), gets = new Map(), swap = new Set(); let uploads = [], realSockets = 0;
const CORS = {"access-control-allow-origin": "*", "access-control-allow-methods": "PUT,GET,HEAD", "access-control-allow-headers": "*"};
async function blossom(route) {
  const q = route.request(), u = new URL(q.url()), h = q.headers();
  if (q.method() === "OPTIONS") return route.fulfill({status: 204, headers: CORS});
  if (q.method() === "PUT" && u.pathname === "/upload" && FAIL.on && FAIL.after-- <= 0) return route.fulfill({status: 500, headers: {...CORS, "x-reason": "まねの故障"}, body: ""});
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
  const U = "http://127.0.0.1:" + srv.address().port + "/tape/";
  const b = await chromium.launch({args: ["--autoplay-policy=no-user-gesture-required"]}), errs = [], outside = [];
  async function dev(name, first, hash = "") {
    const c = await b.newContext({viewport: {width: 390, height: 820}, acceptDownloads: true}); await c.grantPermissions(["clipboard-read", "clipboard-write"]);
    await c.routeWebSocket(/.*/, relay); await c.route(/^https:\/\/blossom\.(primal\.net|nostr\.build)\//, blossom);
    await c.route(/^https?:\/\/(?!127\.0\.0\.1|blossom\.)/, r => { outside.push(name + " " + r.request().url()); r.fulfill({status: 404, body: ""}); });
    await c.addInitScript(SIM); await c.addInitScript(MEAS); if (!first) await c.addInitScript(() => { try { localStorage.setItem("hakaba-tape.seen", "1"); } catch (e) {} });
    const p = await c.newPage(); p.on("pageerror", e => errs.push(name + ": " + e.message)); await p.goto(U + hash); await p.waitForFunction(() => window.__hakaba && window.__hakaba.net.up === 3); return p;
  }
  const H = (p, f, a) => p.evaluate(f, a);
  const row = async (p, id) => { while (await p.isVisible("#sheet")) await p.click('[data-act="close"]'); await H(p, () => window.__hakaba.draw()); await p.click(`#list [data-open="${id}"]`); await p.waitForSelector("#sheet:not([hidden])"); };
  const newest = p => H(p, () => [...window.__hakaba.items.values()].sort((a, b) => b.at - a.at || 0).map(i => i.id));
  const A = await dev("A", true);
  check("はじめて開くと注意が出る（18歳未満・権利・消せない・公開をやめることがある）", /18歳未満/.test(await A.textContent("#sheet")) && /消せません/.test(await A.textContent("#sheet")) && /公開をやめることがあります/.test(await A.textContent("#sheet")));
  check("しくみに、返す・重ねる・作るがひとことずつある", /返す/.test(await A.textContent("#sheet")) && /重ねる/.test(await A.textContent("#sheet")) && /作る/.test(await A.textContent("#sheet")));
  await A.click('[data-act="first"]');
  check("はじめての人には、棚の真ん中に大きな ＋ と、返す・重ねる・作るの絵が出る", await H(A, () => !!document.querySelector(".hello .fab") && document.querySelectorAll(".how div").length === 3 && document.querySelector("body>.fab").hidden));
  // 1) ＋ → 曲のテープ
  await A.click('.hello [data-act="new"]'); await A.click('[data-act="mode"][data-m="mic"]'); await A.setInputFiles("#fa", "/tmp/hk_base.wav"); await until(() => H(A, () => /♪ 0:08/.test(document.getElementById("rec").textContent)));
  await A.fill("#dw", "ためしの曲"); await A.click('[data-act="post"]'); await until(() => H(A, () => [...window.__hakaba.items.values()].some(i => i.word === "ためしの曲")));
  const a1 = await H(A, () => [...window.__hakaba.items.values()].find(i => i.word === "ためしの曲").id);
  check("テープにすると、そのテープが開き、下に返す欄と「重ねる」「作る」がある", await H(A, a => document.getElementById("sheet").dataset.view === a && !!document.getElementById("cw") && !!document.querySelector('[data-act="dub"]') && !!document.querySelector('[data-act="make"]'), a1));
  await A.click('[data-act="share"]'); const link = await A.evaluate(() => navigator.clipboard.readText());
  check("⤴ 共有で、そのテープへのリンクが写る", link.endsWith("#" + a1), link);
  // 2) 別の人が共有リンクで開き、チャットのように返す
  const B = await dev("B", false, "#" + a1);
  check("共有リンクを開くと、そのテープが開く", await until(() => H(B, id => document.getElementById("sheet").dataset.view === id, a1)));
  await B.fill("#cw", "いい曲。2番も聞きたい"); await B.click('[data-act="reply"]');
  check("文で返すと、新しいテープになって、このテープの下に吹き出しで並ぶ", await until(() => H(B, a => { const h = window.__hakaba, r = h.repliesOf(a); return r.length === 1 && r[0].t === "txt" && r[0].rel === "re" && /2番も聞きたい/.test(document.querySelector(".thread").textContent); }, a1)));
  await B.fill("#cw", "https://example.com/game/"); await B.click('[data-act="reply"]');
  check("https で始まる文を返すと、リンクのテープになる", await until(() => H(B, a => window.__hakaba.repliesOf(a).some(r => r.t === "lnk" && r.link === "https://example.com/game/"), a1)));
  await B.setInputFiles("#cp", "/tmp/hk_pic.png"); await B.waitForSelector(".att2 img"); await B.fill("#cw", "この色で"); await B.click('[data-act="reply"]');
  check("写真で返すと、写真のテープになる（写真は JPEG にして置き場へ）", await until(() => H(B, a => window.__hakaba.repliesOf(a).some(r => r.t === "pic" && r.word === "この色で"), a1)) && uploads.some(u => u.type === "image/jpeg"));
  await H(B, () => window.__simCfg = {spk: .02, mic: .01, bleed: 0, solo: 1});
  await B.click('[data-act="voice"]'); check("声で返すときは、前の音を流さずに録る", await H(B, () => !document.getElementById("bal")));
  await B.click('[data-act="rec"]'); await sleep(2500); await B.click('[data-act="recstop"]'); await until(() => H(B, () => !!document.getElementById("wave")));
  check("声で返すとき、ずらさずに録り、静かなところの雑音を消す", await H(B, () => window.__lastTake.how === "なし" && window.__lastTake.gate >= 6));
  await B.click('[data-act="post"]');
  check("声で返すと、返したテープのところにもどり、吹き出しが4つ", await until(() => H(B, a => document.getElementById("sheet").dataset.view === a && document.querySelectorAll(".thread .bub").length === 4, a1)));
  check("返したテープは棚には並ばない（棚は、置いた・重ねた・作ったテープ）", await H(B, () => { window.__hakaba.draw(); return document.querySelectorAll("#list .row").length === 1; }));
  // 3) ▶▶ 返された声も続けて流す（ラジオの続き）
  await B.click('[data-act="seq"]');
  check("▶▶ で、このテープのあとに、返された声が続いて鳴る", await until(() => H(B, () => window.__lastPlay && window.__lastPlay.n === 2 && window.__lastPlay.offs[1] >= 8000)), JSON.stringify(await H(B, () => window.__lastPlay && window.__lastPlay.offs)));
  // 4) 重ねる（流しながら録る、スピーカーで）
  await B.click('[data-act="dub"]'); await B.$eval("#bal", el => { el.value = 70; el.dispatchEvent(new Event("input", {bubbles: true})); });
  await H(B, () => { window.__simCfg = {spk: .03, mic: .015, bleed: .4}; window.__lastPlay = null; });
  await B.click('[data-act="rec"]'); await until(() => H(B, () => !!window.__lastPlay)); await sleep(6000); await B.click('[data-act="recstop"]');
  await until(() => H(B, () => !!document.getElementById("wave")));
  const r = await H(B, () => { const d = window.__hakaba.draft().snd, T = window.__lastTake; return {how: T.how, on: __onset(d.pcm, d.sr), cut: __db(T.raw, d.sr, 2.0, 3.0) - __db(d.pcm, d.sr, 2.0, 3.0)}; });
  check("重ねると、始まりを合わせ（1ms 以内）、流した音を差し引く（前の音を6割にしたとき 10dB 以上）", r.how === "聞こえた音" && Math.abs(r.on - .25) <= .001 && r.cut >= 10, JSON.stringify(r));
  await B.fill("#dw", "ハモりを重ねた"); await B.click('[data-act="post"]');
  await until(() => H(B, () => [...window.__hakaba.items.values()].some(i => i.word === "ハモりを重ねた")));
  const lb = await H(B, () => [...window.__hakaba.items.values()].find(i => i.word === "ハモりを重ねた").id);
  check("重ねたテープは新しいテープになって開き、元のテープもそのまま", await H(B, ([l, a]) => { const h = window.__hakaba, it = h.items.get(l); return it.rel === "dub" && it.on === a && it.pg === .6 && document.getElementById("sheet").dataset.view === l && h.audioOf(h.items.get(a)).length === 1 && h.audioOf(it).length === 2; }, [lb, a1]));
  check("棚に、重ねたテープが並び、元のテープに返された数・重ねられた数が出る", await until(() => H(A, ([l, a]) => { window.__hakaba.draw(); const r = document.querySelector(`#list [data-open="${a}"]`); return !!document.querySelector(`#list [data-open="${l}"]`) && /↩ 4/.test(r.textContent) && /≡↑ 1/.test(r.textContent); }, [lb, a1])));
  // 5) 作る：集まったテープから1本
  const C = await dev("C"); await until(() => H(C, l => window.__hakaba.items.has(l), lb)); await H(C, a => location.hash = a, a1); await until(() => H(C, a => document.getElementById("sheet").dataset.view === a, a1));
  await C.click('[data-act="make"]');
  check("作るを押すと、このテープとつながったテープが並び、このテープは ● が入っている", await H(C, a => document.querySelectorAll(".mk").length === 6 && document.querySelector(`[data-act="pick"][data-id="${a}"]`).getAttribute("aria-pressed") === "true", a1));
  const ids = await H(C, a => { const h = window.__hakaba; return {pic: h.repliesOf(a).find(r => r.t === "pic").id, txt: h.repliesOf(a).find(r => r.t === "txt").id}; }, a1);
  await C.click(`[data-act="pick"][data-id="${lb}"]`); await C.click(`[data-act="pick"][data-id="${ids.pic}"]`); await C.click(`[data-act="pick"][data-id="${ids.txt}"]`);
  await C.$eval(`[data-vol="${lb}"]`, el => { el.value = 50; el.dispatchEvent(new Event("input", {bubbles: true})); });
  await C.fill("#dw", "曲と写真と感想で、ミュージックビデオのたね"); await C.click('[data-act="mkpost"]');
  await until(() => H(C, () => [...window.__hakaba.items.values()].some(i => i.rel === "mk")), 30000);
  const mk = await H(C, () => [...window.__hakaba.items.values()].find(i => i.rel === "mk").id);
  const bo = await H(C, () => window.__lastBounce);
  check("作ると、音は1本にまとめて大きさをそろえ（-14 LUFS・山 -1dB）、使ったテープが記録に残る", await H(C, ([m, a, l, p, t]) => { const it = window.__hakaba.items.get(m); return it.t === "snd" && JSON.stringify(it.from.slice().sort()) === JSON.stringify([a, l, p, t].sort()) && it.mix.get(l) === .5 && document.getElementById("sheet").dataset.view === m; }, [mk, a1, lb, ids.pic, ids.txt]) && Math.abs(bo.L1 + 14) <= 1 && bo.peak <= .892, JSON.stringify(bo));
  check("作ったテープには、使ったテープの絵が並び、元のテープにも「作るのに使われた」が出る", await H(C, m => document.querySelectorAll('[aria-label="作るのに使ったテープ"] .ch').length === 4, mk) && await until(() => H(A, a => { window.__hakaba.draw(); return /⧉ 1/.test(document.querySelector(`#list [data-open="${a}"]`).textContent); }, a1)));
  await C.fill("#cw", "映像つけたい"); await C.click('[data-act="reply"]');
  check("作ったテープにも、また返せる", await until(() => H(C, m => window.__hakaba.repliesOf(m).length === 1, mk)));
  check("自分で作ったテープには ♡ できない", await C.isDisabled('[data-act="heart"]'));
  await H(A, m => location.hash = m, mk); await until(() => H(A, m => document.getElementById("sheet").dataset.view === m, mk)); await A.click('[data-act="heart"]');
  check("♡ は1人1回", await until(() => A.isDisabled('[data-act="heart"]')));
  check("作ったテープの育ちの半分が、使った4本に等しく還る（1/8 ずつ）", await until(() => H(A, l => Math.abs(window.__hakaba.grow(window.__hakaba.items.get(l)).inflow - (1 / 8 + 0)) < 1e-9, lb)), JSON.stringify(await H(A, l => window.__hakaba.grow(window.__hakaba.items.get(l)), lb)));
  // 6) ⤓ 保存・かくす
  await H(A, l => location.hash = l, lb); await until(() => H(A, l => document.getElementById("sheet").dataset.view === l, lb));
  const n0 = uploads.length; const [dl] = await Promise.all([A.waitForEvent("download", {timeout: 20000}), A.click('[data-act="save"]')]);
  check("⤓ で、いま聞いている音をこの端末に保存する（置き場には送らない）", /hakaba-.*\.webm$/.test(dl.suggestedFilename()) && uploads.length === n0);
  await A.click('[data-act="hide"]'); check("かくすと、自分の棚ではぼける", await H(A, l => document.querySelector(`#list [data-open="${l}"]`).classList.contains("hid"), lb));
  // 7) 深い重なり：前の音が8本あると、1本にしてから重ねる
  const xs = []; for (let i = 0; i < 9; i++) { const body = wav(2, 150 + i * 20), x = crypto.createHash("sha256").update(body).digest("hex"); blobs.set(x, {body, type: "audio/wav"}); xs.push(x); }
  const deep = await H(A, async ({xs, a}) => { let on = a, at = window.__hakaba.items.get(a).at; for (const x of xs) { const ev = await Sig.signEvent({kind: 4150, created_at: ++at, tags: [["t", "hakaba-tape"], ["e", on]], content: JSON.stringify({v: 5, t: "snd", rel: "dub", word: "", on, snd: {u: "https://blossom.primal.net/" + x, x, m: ["https://blossom.primal.net"], d: 2}})}, Sig.newKey()); await window.__take(ev); on = ev.id; } window.__hakaba.draw(); return on; }, {xs, a: a1});
  await H(A, d => location.hash = d, deep); await until(() => H(A, d => document.getElementById("sheet").dataset.view === d, deep));
  await A.click('[data-act="dub"]'); await A.setInputFiles("#fa", "/tmp/hk_base.wav"); await until(() => H(A, () => /♪ 0:08/.test(document.getElementById("rec").textContent)));
  await A.click('[data-act="post"]'); await until(() => H(A, d => window.__hakaba.dubsOf(d).length === 1, deep), 30000);
  const fl = await H(A, d => { const h = window.__hakaba, k = h.dubsOf(d)[0]; return {flat: !!k.flat, n: h.audioOf(k).length}; }, deep);
  check("前の音が8本以上なら、1本にして重ねる（流すときは2本だけ取る）", fl.flat && fl.n === 2, JSON.stringify(fl));
  // 8) すり替え・にせの記録・前の日付
  const E = await dev("E"); const pid = ids.pic; await until(() => H(E, p => window.__hakaba.items.has(p), pid));
  swap.add(await H(E, p => window.__hakaba.items.get(p).pic.x, pid)); await H(E, p => location.hash = p, pid); await sleep(1500);
  check("すり替えられた写真は見せない（小さな絵のまま）", await H(E, () => /^data:/.test(document.querySelector("#stage img").src)));
  swap.add(await H(E, a => window.__hakaba.items.get(a).snd.x, a1)); await H(E, l => location.hash = l, lb); await until(() => H(E, l => document.getElementById("sheet").dataset.view === l, lb)); await E.click('[data-act="play"]');
  check("すり替えられた音は流さない（ほかの重なりは流す）", await until(() => H(E, () => window.__lastPlay && window.__lastPlay.n === 1)));
  check("書きかえた記録は入れない", await H(E, async () => { const ev = await Sig.signEvent({kind: 4150, created_at: Math.floor(Date.now() / 1000), tags: [["t", "hakaba-tape"]], content: JSON.stringify({v: 5, t: "txt", word: "にせもの"})}, Sig.newKey()); ev.content = JSON.stringify({v: 5, t: "txt", word: "書きかえた"}); return window.__take(ev); }) === false);
  check("返した先より前の日付のものは、つながりとみなさない", await H(E, async a => { const ev = await Sig.signEvent({kind: 4150, created_at: 1000, tags: [["t", "hakaba-tape"], ["e", a]], content: JSON.stringify({v: 5, t: "txt", rel: "re", word: "前の日付", on: a})}, Sig.newKey()); await window.__take(ev); return !window.__hakaba.repliesOf(a).some(k => k.word === "前の日付"); }, a1));
  // 9) 試しのテープ（前の版で押した人でも入る）
  const F = await dev("F"); await H(F, () => { localStorage.setItem("hakaba-tape.seeded", "2"); localStorage.setItem("hakaba-tape.seed4", "1"); });
  const nf = await H(F, () => window.__hakaba.items.size);
  FAIL.on = true; FAIL.after = 6; await F.click('[data-act="seed"]');
  check("置き場に置けなくなったら、途中で止まり、どこでなぜ止まったかを出す", await until(() => H(F, () => /途中で止まりました：置き場に置けませんでした（blossom\.primal\.net 500・blossom\.nostr\.build 500）/.test(document.getElementById("toast").textContent)), 20000), await F.textContent("#toast"));
  const mid = await H(F, () => window.__hakaba.items.size); check("止まるまでに入れたものは、一覧にもう並んでいる", mid > nf && await H(F, () => document.querySelectorAll("#list .row").length > 0), (mid - nf) + " 本");
  FAIL.on = false; await F.click('[data-act="seed"]');
  check("もう一度押すと続きから入れ、同じものを二重に入れない。曲（重ね・返事・2曲目）・ラジオ（声の続き）・アプリから作ったゲームのたねが入る", await until(() => H(F, n => { const h = window.__hakaba, its = [...h.items.values()]; const r0 = its.find(x => x.word === "深夜ラジオ（声で続きを返してね）"), g = its.find(x => x.word === "島が増える海のチャット（ゲームのたね）"); return h.items.size === n + 14 && r0 && h.repliesOf(r0.id).length === 2 && g && h.srcsOf(g).length === 3; }, nf), 25000));
  const out2 = outside.filter(u => !u.endsWith("https://example.com/game/"));
  check("置き場のほかに、外のサイトには何も読み込まない", out2.length === 0, out2.slice(0, 3).join(" "));
  check("記録は、テープ版の目印のついたものだけ", store.every(e => (e.tags || []).some(t => t[0] === "t" && t[1] === "hakaba-tape")));
  check("本物の中継へは0本", realSockets === 0);
  check("画面のエラーがない", errs.length === 0, errs.join(" / "));
  await b.close(); srv.close(); console.log(bad ? `NG ${bad} 件` : "すべて OK"); process.exit(bad ? 1 : 0);
})();
