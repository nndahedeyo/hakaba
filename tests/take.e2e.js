// 流しながら録る仕組みを、まねの部屋で確かめる：スピーカーの遅れ・部屋の響き・マイクの遅れをつけた「まねのマイク」で、
// 始まりがどれだけ合うか、流した音をどれだけ差し引けるか、置く形（Opus）にしても合っているか、層が増えても軽いかを数字で見る
// 使い方: node tests/take.e2e.js（テスト版）。本物の中継・置き場には何も送らない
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
const store = []; const blobs = new Map(); const gets = new Map(); let uploads = [];
const CORS = {"access-control-allow-origin": "*", "access-control-allow-methods": "PUT,GET,HEAD", "access-control-allow-headers": "*"};
async function blossom(route) {
  const q = route.request(), u = new URL(q.url()), h = q.headers();
  if (q.method() === "OPTIONS") return route.fulfill({status: 204, headers: CORS});
  if (q.method() === "PUT" && u.pathname === "/upload") { const body = q.postDataBuffer(), x = crypto.createHash("sha256").update(body).digest("hex"); blobs.set(x, {body, type: h["content-type"]}); uploads.push({x, n: body.length, type: h["content-type"]}); return route.fulfill({status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify({url: `${u.origin}/${x}`, sha256: x})}); }
  if (q.method() === "PUT") return route.fulfill({status: 200, contentType: "application/json", headers: CORS, body: "{}"});
  const x = u.pathname.slice(1, 65), b = blobs.get(x); gets.set(x, (gets.get(x) || 0) + 1);
  if (!b) return route.fulfill({status: 404, headers: CORS, body: ""});
  return route.fulfill({status: 200, headers: {...CORS, "content-type": b.type || "application/octet-stream"}, body: b.body});
}
// まねの部屋：流した音（スピーカーの遅れ → 部屋の響き → 小さく）と、弾く人の音（聞こえた時刻に合わせて弾く）が、マイクの遅れのあとで入る
const SIM = () => {
  window.__T = 1; try { localStorage.setItem("hakaba-test.seen", ""); } catch (e) {}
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
  const b = await chromium.launch({args: ["--autoplay-policy=no-user-gesture-required"]}), errs = []; let outside = [];
  const c = await b.newContext({viewport: {width: 390, height: 820}});
  await c.routeWebSocket(/.*/, ws => ws.onMessage(m => { const d = JSON.parse(m); if (d[0] === "REQ") { for (const e of store) ws.send(JSON.stringify(["EVENT", d[1], e])); ws.send(JSON.stringify(["EOSE", d[1]])); } if (d[0] === "EVENT") { store.push(d[1]); ws.send(JSON.stringify(["OK", d[1].id, true, ""])); } }));
  await c.route(/^https:\/\/blossom\.(primal\.net|nostr\.build)\//, blossom);
  await c.route(/^https?:\/\/(?!127\.0\.0\.1|blossom\.)/, r => { outside.push(r.request().url()); r.fulfill({status: 404, body: ""}); });
  await c.addInitScript(SIM); await c.addInitScript(MEAS);
  const p = await c.newPage(); p.on("pageerror", e => errs.push(e.message)); await p.goto("http://127.0.0.1:" + srv.address().port + "/test/");
  await p.waitForFunction(() => window.__hakaba && window.__hakaba.net.up === 3); await p.click('[data-act="first"]');
  await p.click('[data-act="new"]'); await p.click('[data-act="mode"][data-m="mic"]'); await p.setInputFiles("#fa", "/tmp/hk_base.wav"); await until(() => p.evaluate(() => /♪ 0:08/.test(document.getElementById("rec").textContent)));
  await p.fill("#dw", "ためしの土台"); await p.click('[data-act="post"]'); await until(() => p.evaluate(() => [...window.__hakaba.items.values()].some(i => i.word === "ためしの土台")));
  const id = await p.evaluate(() => [...window.__hakaba.items.values()].find(i => i.word === "ためしの土台").id);
  const openBase = async () => { await p.evaluate(id => { location.hash = ""; location.hash = id; }, id); await until(() => p.evaluate(id => document.getElementById("sheet").dataset.view === id && !document.getElementById("sheet").dataset.add, id)); };
  async function take(cfg, label) {
    await openBase(); await p.click('[data-act="add"]'); await p.click('[data-act="mode"][data-m="mic"]');
    await p.evaluate(k => { window.__simCfg = k; window.__lastPlay = null; }, cfg);
    await p.click('[data-act="rec"]'); await until(() => p.evaluate(() => !!window.__lastPlay)); await sleep(6000);
    const t = Date.now(); await p.click('[data-act="recstop"]'); await until(() => p.evaluate(() => { const d = window.__hakaba.draft() && window.__hakaba.draft().snd; return !!(d && d.pcm); }));
    const ms = Date.now() - t;
    const r = await p.evaluate(() => { const d = window.__hakaba.draft().snd, T = window.__lastTake, sr = d.sr; return {sr, gate: T.gate, quietRaw: T.raw ? __db(T.raw, sr, 2.1, 3.1) : null, quietNow: __db(d.pcm, sr, 2.1, 3.1), perf2Raw: T.raw ? __db(T.raw, sr, 3.25, 3.28) : null, perf2Now: __db(d.pcm, sr, 3.25, 3.28), L: T.L, how: T.how, z: T.z, red: T.red, on: __onset(d.pcm, sr), bleedRaw: T.raw ? __db(T.raw, sr, 2.0, 3.0) : null, bleedNow: __db(d.pcm, sr, 2.0, 3.0), perfRaw: T.raw ? __db(T.raw, sr, .25, .28) : null, perfNow: __db(d.pcm, sr, .25, .28)}; });
    r.ms = ms; console.log("    " + label + "：", JSON.stringify(r)); return r;
  }
  const send = async w => { await p.fill("#dw", w); await p.click('[data-act="post"]'); await until(() => p.evaluate(w => [...window.__hakaba.items.values()].some(i => i.word === w), w)); return p.evaluate(w => [...window.__hakaba.items.values()].find(i => i.word === w), w); };
  const decode = w => p.evaluate(async w => { const it = [...window.__hakaba.items.values()].find(i => i.word === w); const bb = await window.__hakaba.ac().decodeAudioData(await (await fetch(it.snd.u)).arrayBuffer()); return {on: __onset(bb.getChannelData(0), bb.sampleRate, 0), o: it.snd.o, d: it.snd.d, dur: bb.duration}; }, w);
  // 1) スピーカーで（遅れ 25ms + マイク 12ms）
  const r1 = await take({spk: .025, mic: .012, bleed: .4}, "スピーカー・遅れ少なめ");
  check("スピーカーで録ると、聞こえた音から遅れを見つける", r1.how === "聞こえた音" && r1.z > 9, "遅れ " + (r1.L / r1.sr * 1000).toFixed(1) + "ms");
  check("弾いた音の始まりが、もとに合う（ずれ 1ms 以内）", Math.abs(r1.on - .25) <= .001, "ずれ " + ((r1.on - .25) * 1000).toFixed(2) + "ms");
  check("マイクに入った流した音を、15dB 以上差し引く", r1.bleedRaw - r1.bleedNow >= 15, (r1.bleedRaw - r1.bleedNow).toFixed(1) + "dB");
  check("弾いた音の大きさは、ほぼそのまま（1.5dB 以内）", Math.abs(r1.perfRaw - r1.perfNow) <= 1.5, (r1.perfNow - r1.perfRaw).toFixed(2) + "dB");
  check("止めてから合わせ終わるまで短い（6秒の録音で1秒より短い）", r1.ms < 1000, r1.ms + "ms");
  await send("スピーカーで重ねた"); const up = uploads[uploads.length - 1], dec = await decode("スピーカーで重ねた");
  check("置く形は Opus（WebM）で、1秒あたり 14KB より小さい", up.type === "audio/webm" && up.n / dec.d < 14000, Math.round(up.n / dec.d) + " バイト/秒");
  check("置いたものを読み直しても、始まりが合っている（ずれ 2ms 以内）", Math.abs(dec.o / 1000 + dec.on - .25) <= .002, "ずれ " + ((dec.o / 1000 + dec.on - .25) * 1000).toFixed(2) + "ms");
  // 2) 遅れの大きい端末（90ms + 35ms）
  const r2 = await take({spk: .09, mic: .035, bleed: .4}, "スピーカー・遅れ大きめ");
  check("遅れの大きい端末でも、始まりが合う（ずれ 1ms 以内）", r2.how === "聞こえた音" && Math.abs(r2.on - .25) <= .001, "遅れ " + (r2.L / r2.sr * 1000).toFixed(1) + "ms・ずれ " + ((r2.on - .25) * 1000).toFixed(2) + "ms");
  check("遅れの大きい端末でも、流した音を 14dB 以上差し引く", r2.bleedRaw - r2.bleedNow >= 14, (r2.bleedRaw - r2.bleedNow).toFixed(1) + "dB");
  await p.click('[data-act="close"]');
  // 3) イヤホン：前に測ったずれで合わせる。雑音を消す
  const r3 = await take({spk: .09, mic: .035, bleed: 0}, "イヤホン");
  check("声や音のないところの雑音を、20dB 以上消す", r3.quietRaw - r3.quietNow >= 20, (r3.quietRaw - r3.quietNow).toFixed(1) + "dB");
  check("鳴っているところは、そのまま（0.5dB 以内）", Math.abs(r3.perf2Raw - r3.perf2Now) <= .5, (r3.perf2Now - r3.perf2Raw).toFixed(2) + "dB");
  check("イヤホンのときは、前に測ったずれで合わせる（ずれ 3ms 以内・人には同時に聞こえる範囲）", r3.how === "前に測ったずれ" && Math.abs(r3.on - .25) <= .003, "ずれ " + ((r3.on - .25) * 1000).toFixed(2) + "ms");
  await p.click('[data-act="nudge"][data-k="10"]');
  check("‹ › で 0.01秒ずつずらせて、ずらした量が出る", /\+0\.01s/.test(await p.textContent("#rec")));
  await p.click('[data-act="pdraft"]'); await until(() => p.evaluate(() => window.__lastPlay && window.__lastPlay.n >= 2));
  check("▶ で、もとと合わせて聞ける", await p.evaluate(() => window.__lastPlay.n === 2));
  await send("イヤホンで重ねた"); const d3 = await decode("イヤホンで重ねた");
  check("ずらした録音を置くと、そのとおりの位置にある", Math.abs(d3.o / 1000 + d3.on - .26) <= .003, ((d3.o / 1000 + d3.on - .26) * 1000).toFixed(2) + "ms");
  // 4) 頭を切る：切った分だけあとから鳴らす（位置は変わらない）
  const r4 = await take({spk: .09, mic: .035, bleed: 0}, "頭を切る");
  await p.$eval("#ta", el => { el.value = .15; el.dispatchEvent(new Event("input", {bubbles: true})); });
  await send("頭を切って重ねた"); const d4 = await decode("頭を切って重ねた");
  check("頭を切っても、鳴る位置は変わらない", d4.o >= 150 && Math.abs(d4.o / 1000 + d4.on - r4.on) <= .003, "切った " + d4.o + "ms・ずれ " + ((d4.o / 1000 + d4.on - r4.on) * 1000).toFixed(2) + "ms");
  // 5) ラジオのリレー：2秒待ってから話す。頭の無音は詰める
  const r5 = await take({spk: .09, mic: .035, bleed: 0, late: 2}, "リレー（イヤホンで、2秒待ってから話す）");
  check("話し始めが遅くても、始まりが合う", Math.abs(r5.on - 2.25) <= .003, ((r5.on - 2.25) * 1000).toFixed(2) + "ms");
  const rl = await (async () => { await send("つづきを話します"); return decode("つづきを話します"); })();
  check("頭の無音は詰めて置き、流すときはその分あとから鳴らす（位置は 3ms 以内）", rl.o > 1000 && Math.abs(rl.o / 1000 + rl.on - 2.25) <= .003, "詰めた " + rl.o + "ms・ずれ " + ((rl.o / 1000 + rl.on - 2.25) * 1000).toFixed(2) + "ms");
  // 6) 重なりが増えても軽い：40段のリレーのいちばん上を流す
  const xs = []; for (let i = 0; i < 40; i++) { const body = wav(3, 110 + i * 7), x = crypto.createHash("sha256").update(body).digest("hex"); blobs.set(x, {body, type: "audio/wav"}); xs.push(x); }
  const top = await p.evaluate(async ({id, xs}) => { let on = id, at = window.__hakaba.items.get(id).at; for (const x of xs) { const ev = await Sig.signEvent({kind: 4150, created_at: ++at, tags: [["t", "hakaba-test"], ["e", on]], content: JSON.stringify({v: 4, t: "snd", word: "", on, snd: {u: "https://blossom.primal.net/" + x, x, m: ["https://blossom.primal.net"], d: 3}})}, Sig.newKey()); await window.__take(ev); on = ev.id; } window.__hakaba.draw(); return on; }, {id, xs});
  await p.evaluate(t => { location.hash = t; }, top); await until(() => p.evaluate(t => document.getElementById("sheet").dataset.view === t, top));
  gets.clear(); await p.evaluate(() => window.__lastPlay = null);
  let t = Date.now(); await p.click('[data-act="play"]'); await until(() => p.evaluate(() => window.__lastPlay && window.__lastPlay.n >= 41), 30000); const t1 = Date.now() - t;
  const lp = await p.evaluate(() => window.__lastPlay);
  check("41の音を重ねて流すと、1本にまとめてから流す（同時に鳴らす数を増やさない）", lp.n === 41 && lp.srcs === 1, "層 " + lp.n + "・鳴らす数 " + lp.srcs + "・" + t1 + "ms");
  check("同じ音は一度だけ取る", [...gets.values()].every(v => v === 1), "取った数 " + [...gets.values()].reduce((a, b) => a + b, 0));
  await p.evaluate(() => window.__lastPlay = null); gets.clear();
  t = Date.now(); await p.click('[data-act="play"]'); await until(() => p.evaluate(() => window.__lastPlay && window.__lastPlay.n >= 41), 30000); const t2 = Date.now() - t;
  check("2回目は取り直さず、すぐ流れる", gets.size === 0 && t2 < t1, t2 + "ms");
  check("外のサイトには何も読み込まない", outside.length === 0, outside.join(" "));
  check("画面のエラーがない", errs.length === 0, errs.join(" / "));
  console.log(bad ? `NG ${bad} 件` : "すべて OK"); await b.close(); srv.close(); process.exit(bad ? 1 : 0);
})();
