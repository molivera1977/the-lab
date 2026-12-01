#!/usr/bin/env node
/* ═══════════════════════════════════════════════════════
   THE LAB'S LISTS OF AVA RECORDINGS (Marcos 11/16/2026: "Yes, build the player"). ava-voice.js plays Ava's
   recording of each sentence; this cuts the recorder's one big list into the lists the Lab loads:
     ava/lines/all.js        the sentences said outside a lesson (plan, path, greetings, Read Aloud, end screen,
                             QPS card, kind-of-mistake card) + AVA_SHARDS { lesson: version }
     ava/lines/<lesson>.js   the sentences said in that lesson only (questions, choices, feedback, passages, the
                             student's "One you missed before" cards and reading-practice cards)

     node tools/ava-lines.js --index <recorder's ava-lines.js> --list <folder> [--out ava/lines] [--html index.html]
     node tools/ava-lines.js --estimate --list <folder> --out <scratch folder>     (sizes before anything is recorded)

   --list: the folder site-tests/lab-ava.spec.js writes (KOKORO_LIST): the-lab-lines.json, the-lab-own-lines.json,
   the-lab-variable-lines.json — [where, line] for every line the Lab hands the voice. "where" starts with the
   lesson ("AS1 v2 AS1-M3 …", "own PV9 …", "practice RC1 …"); anything else is said outside a lesson.
   --index: window.AVA_LINES = { "<sentence>": [id, seconds, [charIndex, start, …]] } (make_ava_lines.py).
   --html: rewrites the ava/lines/all.js?v= tag in index.html to the new version (Cloudflare keeps a script 4 h
   by its address, so every new list gets a new address; the lessons' lists are versioned inside all.js).
   A sentence the lines say that the index has no recording of is reported (the device's voice will say its line).
═══════════════════════════════════════════════════════ */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const arg = (name, dflt) => { const i = process.argv.indexOf('--' + name); return i < 0 ? dflt : process.argv[i + 1]; };
const flag = name => process.argv.includes('--' + name);
const LIST = arg('list');
const OUT = path.resolve(arg('out', path.join(__dirname, '..', 'ava', 'lines')));
const HTML = arg('html');
const ESTIMATE = flag('estimate');
if (!LIST || (!ESTIMATE && !arg('index'))) { console.error('usage: --index <ava-lines.js> --list <folder> [--out dir] [--html index.html] | --estimate --list <folder> --out <dir>'); process.exit(2); }

// The cut of ava-voice.js and the recorder (site-tests lib/lab-ava-harvest.js sentencesOf): after . ! ? (and a
// closing quote or bracket) and white space, never after Mr. / Mrs. / Ms. / Dr.; white space squeezed
function sentencesOf(text) {
  const t = String(text).replace(/\s+/g, ' ').trim();
  const CUT = /[.!?]["”’)]?\s+/g, TITLE = /(?:^|\s)(?:Mr|Mrs|Ms|Dr)\.["”’)]?\s+$/;
  const out = []; let start = 0, m;
  while ((m = CUT.exec(t))) {
    const piece = t.slice(start, m.index + m[0].length);
    if (TITLE.test(piece)) continue;
    out.push(piece.trim()); start = m.index + m[0].length;
  }
  if (start < t.length) out.push(t.slice(start).trim());
  return out.filter(s => /[A-Za-z0-9]/.test(s));
}
const canon = t => (/[.!?:,]["”’]?$/.test(t.trim()) ? t.trim() : t.trim() + '.');
const LESSON = /^[A-Z]{2}\d$/;
function lessonOf(where) {
  const w = String(where).split(' ');
  if (LESSON.test(w[0])) return w[0];
  if ((w[0] === 'own' || w[0] === 'practice') && LESSON.test(w[1])) return w[1];
  return null;   // said outside a lesson
}

// [where, line] for every line
const said = ['the-lab-lines.json', 'the-lab-own-lines.json', 'the-lab-variable-lines.json'].flatMap(f => {
  const p = path.join(LIST, f);
  if (!fs.existsSync(p)) { console.error(`missing ${p} (run site-tests lab-ava.spec.js with KOKORO_LIST)`); process.exit(2); }
  return JSON.parse(fs.readFileSync(p, 'utf8'));
});

// The recorder's list (or, --estimate, a made-up one the size a real one would be)
let index;
if (ESTIMATE) {
  index = {};
  for (const [, line] of said) for (const s of sentencesOf(line)) {
    const k = canon(s); if (index[k]) continue;
    const words = [...k.matchAll(/\S+/g)].map(m => m.index);
    index[k] = [crypto.createHash('sha1').update(k).digest('hex').slice(0, 12), +(words.length * 0.33 + 0.4).toFixed(2), words.flatMap((ci, i) => [ci, +(i * 0.33 + 0.05).toFixed(3)])];
  }
} else {
  const src = fs.readFileSync(arg('index'), 'utf8');
  const ctx = { window: {} };
  require('vm').runInNewContext(src, ctx);
  index = ctx.window.AVA_LINES;
  if (!index || !Object.keys(index).length) { console.error('the index has no lines'); process.exit(2); }
  // Microsoft's word times can come a few ms out of order (11/16: "Room 9 took…" — "took" 0.460 s, "9" 0.466 s).
  // A word never starts before the word ahead of it: such a time is moved up to that word's.
  let evened = 0;
  index = Object.fromEntries(Object.entries(index).map(([k, [id, secs, marks]]) => {
    let last = -Infinity;
    const even = marks.map((v, i) => {
      if (!(i % 2)) return v;
      if (v < last) { evened++; return last; }
      return (last = v);
    });
    return [k, [id, secs, even]];
  }));
  if (evened) console.log(`word times evened: ${evened} (a word that started before the word ahead of it)`);
}

// Each sentence → outside a lesson (all.js) or the lessons it is said in
const outside = new Set(), byLesson = new Map(), missing = new Map();
for (const [where, line] of said) {
  const lesson = lessonOf(where);
  for (const s of sentencesOf(line)) {
    const k = canon(s);
    if (!index[k]) { if (!missing.has(k)) missing.set(k, where); continue; }
    if (!lesson) outside.add(k);
    else { if (!byLesson.has(lesson)) byLesson.set(lesson, new Set()); byLesson.get(lesson).add(k); }
  }
}
const table = keys => { const o = {}; [...keys].sort().forEach(k => { o[k] = index[k]; }); return o; };
const version = s => crypto.createHash('sha1').update(s).digest('hex').slice(0, 10);

fs.mkdirSync(OUT, { recursive: true });
const shards = {}, sizes = {};
for (const lesson of [...byLesson.keys()].sort()) {
  const keys = [...byLesson.get(lesson)].filter(k => !outside.has(k));   // all.js is always there
  const body = `/* Ava recordings said in ${lesson} (the-lab/tools/ava-lines.js) */\nAvaVoice.add(${JSON.stringify(lesson)}, ${JSON.stringify(table(keys))});\n`;
  fs.writeFileSync(path.join(OUT, lesson + '.js'), body);
  shards[lesson] = version(body);
  sizes[lesson] = { sentences: keys.length, bytes: Buffer.byteLength(body) };
}
const all = `/* Ava recordings said outside a lesson, and the version of each lesson's list (the-lab/tools/ava-lines.js).\n` +
  `   line → [id, seconds, [charIndex, startSeconds, …]] → ava/s/<id>.webm */\n` +
  `window.AVA_LINES = ${JSON.stringify(table(outside))};\nwindow.AVA_SHARDS = ${JSON.stringify(shards)};\n`;
fs.writeFileSync(path.join(OUT, 'all.js'), all);
// lists of lessons that are gone
for (const f of fs.readdirSync(OUT)) if (/^[A-Z]{2}\d\.js$/.test(f) && !shards[f.slice(0, -3)]) fs.unlinkSync(path.join(OUT, f));
const allV = version(all);
if (HTML) {
  const html = fs.readFileSync(HTML, 'utf8');
  if (!/ava\/lines\/all\.js\?v=[^"']*/.test(html)) { console.error(`no ava/lines/all.js tag in ${HTML}`); process.exit(2); }
  fs.writeFileSync(HTML, html.replace(/ava\/lines\/all\.js\?v=[^"']*/, `ava/lines/all.js?v=${allV}`));
}

const gz = s => require('zlib').gzipSync(s).length;
const big = Object.entries(sizes).sort((a, b) => b[1].bytes - a[1].bytes);
console.log(`all.js: ${outside.size} sentences, ${Buffer.byteLength(all)} bytes (${gz(all)} gzip), v=${allV}`);
console.log(`${big.length} lesson lists: ${big.reduce((n, [, s]) => n + s.sentences, 0)} sentences; biggest ${big.slice(0, 3).map(([l, s]) => `${l} ${s.sentences} (${Math.round(s.bytes / 1024)} KB)`).join(', ')}; ` +
  `median ${Math.round(big[Math.floor(big.length / 2)][1].bytes / 1024)} KB`);
console.log(`recordings used: ${new Set(Object.values(index).map(v => v[0])).size} of the index's ${Object.keys(index).length} sentences`);
console.log(`sentences with no recording: ${missing.size}${missing.size ? ' — first: ' + [...missing].slice(0, 5).map(([s, w]) => `"${s}" (${w})`).join(' · ') : ''}`);
