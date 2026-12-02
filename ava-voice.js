/* ═══════════════════════════════════════════════════════
   AVA VOICE — THE LAB (Marcos 11/16/2026: "Yes, build the player"). The Lab's copy of the QPS hub's
   ava-voice.js (qps-literacy-hub/ava-voice.js): the same player, plus the Lab's lists of recordings cut
   by lesson, because the whole Lab is ~50,000 sentences and one list of them would be ~5–7 MB on every
   page.

   Load it AFTER ava/lines/all.js and BEFORE share.js, next-waits.js and the Lab's own scripts:
     <script src="ava/lines/all.js?v=…"></script>
     <script src="ava-voice.js?v=…"></script>
   It stands in for the browser's voice (window.speechSynthesis). Ava (Microsoft en-US-AvaNeural −12%) is
   recorded BY SENTENCE (ava/s/<id>.webm). A line the Lab hands the voice is cut into sentences the way the
   recorder cuts it (after . ! ? and a space, never after Mr. / Mrs. / Ms. / Dr.), and when EVERY sentence
   has a recording they play one after another (0.35 s apart, Ava's own pause). The Lab hears what Chrome's
   voice would tell it: start, each word as it is said (charIndex in the whole line, so the highlight
   follows), end, and on Stop an "interrupted" error. speaking / pending stay true while a recording plays,
   so the highlight, the "heard to the end" locks and next-waits.js all work unchanged.

   The lists: ava/lines/all.js = the sentences said outside a lesson (plan, path, greetings, Read Aloud,
   end screen, the QPS card, the kind-of-mistake card) + AVA_SHARDS { lesson: version }. A lesson's own
   sentences (its questions, choices, feedback, passages, the student's "One you missed before" cards) are
   in ava/lines/<lesson>.js, fetched the first time a line is said in that lesson (app.currentForm). A line
   said while its lesson's list is still on its way waits for it (up to 2.5 s).

   Never silent because of it: a line with a sentence that has no recording, a lesson list or recording
   that will not load in time, or a browser that cannot play it, is said by the device's own voice — the
   WHOLE line, never half in each voice. Those lines are kept in AvaVoice.misses / .fellBack.

   ?voice=device on the address turns it off (to compare). Under the site tests' stand-in voices it only
   listens (AvaVoice.mode 'audit'): every line passes to the stand-in, and a line with no recording is kept
   in AvaVoice.misses for the spec to report.
═══════════════════════════════════════════════════════ */
(function () {
  var START_GIVE_UP = 2500;   // no sound from the recording by then: the device's voice says the line
  var LIST_GIVE_UP = 2500;    // the lesson's list of recordings not here by then: the device's voice says the line
  // all of it inside 3.5 s from when a line comes up: the Lab calls a device silent when nothing starts within 4 s
  // (script.js LISTEN_START_WAIT, next-waits.js START_WAIT), so the device's voice still gets its half second
  var BUDGET = 3500;
  var WORD_POLL_MS = 40;      // how often the word being said is checked (a word lasts ~250 ms)
  var NORMAL_RATE = window.AVA_NORMAL_RATE || 0.82;   // the Lab's reading rate = the recording's own speed
  var BETWEEN = 0.35;         // seconds between two sentences (Ava's own pause between sentences ≈ 0.3–0.4 s)
  var END_STOP = /[.!?:,]["”’]?$/;
  var SAYS = /[A-Za-z0-9]/;
  var real = window.speechSynthesis;
  var LINES = window.AVA_LINES = window.AVA_LINES || {};
  var SHARDS = window.AVA_SHARDS || {};
  var DIR = window.AVA_DIR || 'ava/';

  function canon(t) {   // a sentence is keyed with a stop at its end; the recorder keys it the same way
    t = String(t == null ? '' : t).trim();
    return END_STOP.test(t) ? t : t + '.';
  }
  // A piece of a line with its white space squeezed to single spaces (the list's sentences are), and for each
  // of its letters where it sits in the line (so a word's charIndex can be given back in the Lab's own line)
  function squeeze(raw, base) {
    var text = '', map = [], gap = false;
    for (var i = 0; i < raw.length; i++) {
      var ch = raw.charAt(i);
      if (/\s/.test(ch)) { gap = text.length > 0; continue; }
      if (gap) { text += ' '; map.push(base + i - 1); gap = false; }
      text += ch; map.push(base + i);
    }
    return { text: text, map: map };
  }
  // The sentences of a line, cut after . ! ? (and a closing quote or bracket) and white space, never after
  // Mr. / Mrs. / Ms. / Dr. — the cut of the recorder (site-tests lib/lab-ava-harvest.js sentencesOf)
  var CUT = /[.!?]["”’)]?\s+/g, TITLE = /(?:^|\s)(?:Mr|Mrs|Ms|Dr)\.["”’)]?\s+$/;
  function sentences(t) {
    var out = [], from = 0, m;
    CUT.lastIndex = 0;
    while ((m = CUT.exec(t))) {
      var end = m.index + m[0].length;
      if (TITLE.test(t.slice(from, end))) continue;
      out.push(squeeze(t.slice(from, end), from));
      from = end;
    }
    if (from < t.length) out.push(squeeze(t.slice(from), from));
    return out.filter(function (s) { return SAYS.test(s.text); });   // a piece with no word in it is not said
  }
  function entry(k) { return Object.prototype.hasOwnProperty.call(LINES, k) ? LINES[k] : null; }
  // What plays: each sentence's own recording, one after another. [{ id, marks: [charIndex in the line, seconds, …] }]
  function lookup(t) {
    t = String(t == null ? '' : t);
    var parts = sentences(t);
    if (!parts.length) return null;
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var e = entry(canon(parts[i].text));
      if (!e) return null;
      var marks = (e[2] || []).slice();
      for (var k = 0; k < marks.length; k += 2) marks[k] = parts[i].map[Math.min(marks[k], parts[i].map.length - 1)];
      out.push({ id: e[0], marks: marks });
    }
    return out;
  }

  // The lessons' lists: fetched once, the first time a line is said in that lesson
  var lists = {};   // lesson → { done, promise }
  function lessonNow() {
    try { return (typeof app !== 'undefined' && app && app.currentForm) || null; } catch (e) { return null; }
  }
  function need(form) {
    if (!form || !Object.prototype.hasOwnProperty.call(SHARDS, form)) return null;
    if (lists[form]) return lists[form].done ? null : lists[form].promise;
    var l = lists[form] = { done: false };
    l.promise = new Promise(function (resolve) {
      var tag = document.createElement('script');
      tag.src = DIR + 'lines/' + form + '.js?v=' + encodeURIComponent(SHARDS[form]);
      tag.onload = tag.onerror = function () { l.done = true; resolve(); };
      (document.head || document.documentElement).appendChild(tag);
    });
    return l.promise;
  }

  var api = window.AvaVoice = {
    mode: 'off', misses: [], fellBack: [], played: 0,
    has: function (t) { return !!lookup(t); },
    // a lesson's list (ava/lines/<lesson>.js calls this)
    add: function (form, table) {
      for (var k in table) if (Object.prototype.hasOwnProperty.call(table, k)) LINES[k] = table[k];
      if (form) { lists[form] = lists[form] || { promise: Promise.resolve() }; lists[form].done = true; }
    },
    need: function (form) { return need(form) || Promise.resolve(); },
    lessons: function () { return Object.keys(lists).filter(function (f) { return lists[f].done; }); }
  };
  function miss(t) { t = String(t); if (api.misses.indexOf(t) < 0) api.misses.push(t); }

  if (!real || typeof real.speak !== 'function' || typeof Audio === 'undefined') return;
  if (/[?&]voice=device\b/.test(location.search)) return;
  var native = typeof SpeechSynthesis !== 'undefined' && real instanceof SpeechSynthesis;
  api.mode = window.AVA_MODE || (native ? 'play' : 'audit');

  if (api.mode === 'audit') {
    var standInSpeak = real.speak;
    real.speak = function (u) {
      if (u && !lookup(u.text)) {
        var text = u.text, wait = need(lessonNow());
        if (wait) wait.then(function () { if (!lookup(text)) miss(text); });
        else miss(text);
      }
      return standInSpeak.apply(real, arguments);
    };
    return;
  }

  var queue = [], cur = null;

  // Tell the page what Chrome's voice would: a real event on the utterance runs both u.onend and its listeners
  function fire(u, type, extra) {
    extra = extra || {};
    var init = { utterance: u, charIndex: extra.charIndex || 0, charLength: extra.charLength || 0,
                 elapsedTime: extra.elapsedTime || 0, name: extra.name || '' };
    var ev = null;
    try {
      if (type === 'error') { init.error = extra.error || 'interrupted'; ev = new SpeechSynthesisErrorEvent('error', init); }
      else ev = new SpeechSynthesisEvent(type, init);
    } catch (e) { ev = null; }
    if (ev && typeof u.dispatchEvent === 'function') { u.dispatchEvent(ev); return; }
    var h = u['on' + type];
    if (typeof h === 'function') h.call(u, Object.assign({ type: type }, init));
  }

  function quietDown(it) {
    clearInterval(it.poll); clearInterval(it.watch);
    clearTimeout(it.giveUp); clearTimeout(it.waitTimer); clearTimeout(it.gap); clearTimeout(it.listTimer);
    if (it.audio) {
      var a = it.audio; it.audio = null;
      a.pause(); a.removeAttribute('src'); a.load();   // stop the download too
    }
  }

  function next() {
    if (cur) return;
    var it = queue.shift();
    if (!it) return;
    cur = it;
    it.t0 = Date.now();
    if (it.line) { playWhenQuiet(it); return; }
    if (it.list) { whenListHere(it); return; }
    toDevice(it, null);
  }

  // A line said before its lesson's list arrived: once the list is here, play it (or the device's voice says it)
  function whenListHere(it) {
    var settled = false;
    var go = function (late) {
      if (settled || cur !== it) return;
      settled = true;
      clearTimeout(it.listTimer);
      if (late) { toDevice(it, 'lesson list too slow'); return; }
      it.line = lookup(it.u.text);
      if (it.line) playWhenQuiet(it);
      else { miss(it.u.text); toDevice(it, null); }
    };
    it.list.then(function () { go(false); });
    it.listTimer = setTimeout(function () { go(true); }, LIST_GIVE_UP);
  }

  // A line the device's voice is still saying (a line with no recording) finishes first, as in Chrome's queue
  function playWhenQuiet(it) {
    if (cur !== it) return;
    if (real.speaking || real.pending) { it.waitTimer = setTimeout(function () { playWhenQuiet(it); }, 100); return; }
    play(it);
  }

  function play(it) {
    var u = it.u, parts = it.line, p = 0;
    // Only this line's own recording, still playing it, counts: a recording that was stopped or handed to the
    // device's voice reports a failure as it is shut down, and that must not hand the line on a second time
    // (found 10/31 on the Kokoro sites: a line given up on was said twice)
    function part() {
      var marks = parts[p].marks, k = 0;
      var a = it.audio = new Audio(DIR + 's/' + parts[p].id + '.webm');
      a.preload = 'auto';
      if (typeof u.volume === 'number' && u.volume >= 0 && u.volume <= 1) a.volume = u.volume;
      if (typeof u.rate === 'number' && u.rate > 0) {
        a.playbackRate = Math.max(0.5, Math.min(2, u.rate / NORMAL_RATE));
        a.preservesPitch = true;
      }
      var mine = function () { return cur === it && it.audio === a; };
      var words = function () {
        if (!mine()) return;
        var t = a.currentTime;
        while (k < marks.length && marks[k + 1] <= t + 0.02) {
          fire(u, 'boundary', { name: 'word', charIndex: marks[k], elapsedTime: Math.round(marks[k + 1] * 1000) });
          k += 2;
        }
      };
      a.addEventListener('playing', function () {
        if (!mine()) return;
        clearInterval(it.poll);
        it.poll = setInterval(words, WORD_POLL_MS);
        if (!it.started) {
          it.started = true;
          clearTimeout(it.giveUp);
          api.played++;
          fire(u, 'start');
        }
        words();
      });
      a.addEventListener('ended', function () {
        if (!mine()) return;
        words();
        it.ms = (it.ms || 0) + Math.round((a.duration || 0) * 1000);
        if (++p < parts.length) {                       // the next sentence, after a sentence's pause
          clearInterval(it.poll);
          it.gap = setTimeout(function () { if (cur === it && it.audio === a) part(); }, BETWEEN * 1000 / Math.max(0.5, (u.rate || NORMAL_RATE) / NORMAL_RATE));
          return;
        }
        quietDown(it);
        cur = null;
        fire(u, 'end', { charIndex: String(u.text).length, elapsedTime: it.ms });
        next();   // a line the page started from its own onend is already in the queue
      });
      a.addEventListener('error', function () {
        if (!mine()) return;
        if (!it.started) { toDevice(it, 'would not load'); return; }
        quietDown(it);
        cur = null;
        fire(u, 'error', { error: 'audio-hardware' });
        next();
      });
      var pr = a.play();
      if (pr && typeof pr.catch === 'function') pr.catch(function () { if (mine() && !it.started) toDevice(it, 'not allowed to play'); });
    }
    var left = Math.max(1000, Math.min(START_GIVE_UP, BUDGET - (Date.now() - (it.t0 || Date.now()))));   // less after a wait for the list
    it.giveUp = setTimeout(function () { if (cur === it && !it.started) toDevice(it, 'too slow to start'); }, left);
    part();
  }

  // The device's own voice says it; the queue goes on once that voice is done (or never starts)
  function toDevice(it, why) {
    quietDown(it);
    if (why) api.fellBack.push({ text: String(it.u.text), why: why });
    it.sent = true;
    var u = it.u, at = Date.now(), quiet = 0, done = false;
    var settle = function () {
      if (done) return;
      done = true;
      clearInterval(it.watch);
      if (cur === it) { cur = null; next(); }
    };
    if (typeof u.addEventListener === 'function') { u.addEventListener('end', settle); u.addEventListener('error', settle); }
    it.watch = setInterval(function () {   // some voices never say they ended, some never start
      if (real.speaking || real.pending) { quiet = 0; return; }
      if (++quiet >= 3 && Date.now() - at > 600) settle();
    }, 200);
    real.speak(u);
  }

  var voice = {
    speak: function (u) {
      if (!u) return;
      var line = lookup(u.text), list = null;
      if (!line) {
        list = need(lessonNow());   // its lesson's list is on its way: wait for it
        if (!list) miss(u.text);
      }
      queue.push({ u: u, line: line, list: list });
      next();
    },
    cancel: function () {
      var gone = (cur ? [cur] : []).concat(queue);
      queue = [];
      if (cur) quietDown(cur);
      cur = null;
      real.cancel();   // the device's voice reports its own cut-off lines
      gone.forEach(function (it) {
        if (!it.sent) Promise.resolve().then(function () { fire(it.u, 'error', { error: 'interrupted' }); });
      });
    },
    pause: function () { if (cur && cur.audio) cur.audio.pause(); real.pause(); },
    resume: function () { if (cur && cur.audio) cur.audio.play(); real.resume(); },
    getVoices: function () { return real.getVoices(); },
    addEventListener: function () { return real.addEventListener.apply(real, arguments); },
    removeEventListener: function () { return real.removeEventListener.apply(real, arguments); },
    dispatchEvent: function () { return real.dispatchEvent.apply(real, arguments); }
  };
  // As Chrome means them: speaking = a sound has started (Ava's recording, or the device's own voice); a line still
  // waiting for its list or its recording is only pending. (11/16: reported as speaking before any sound, a line then
  // handed to a device with no sound looked like a reading that started and ended — the Lab's watch for voices that
  // never say "end" (script.js addHighlightFallback) counted it heard, and the question opened unheard and unread.)
  Object.defineProperty(voice, 'speaking', { get: function () { return !!(cur && cur.started) || real.speaking; } });
  Object.defineProperty(voice, 'pending', { get: function () { return queue.length > 0 || !!(cur && !cur.started && !cur.sent) || real.pending; } });
  Object.defineProperty(voice, 'paused', { get: function () { return real.paused; } });
  Object.defineProperty(voice, 'onvoiceschanged', {
    get: function () { return real.onvoiceschanged; },
    set: function (f) { real.onvoiceschanged = f; }
  });
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: function () { return voice; } });
})();
