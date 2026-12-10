/* Rattle sound. Everything is synthesised at runtime - no audio files to
   ship, and the sewer gets wetter the deeper you go.

   The kit:
     squeak    - the rat's voice, a fast downward FM chirp
     skitter   - claws on metal, filtered noise bursts
     drip      - cave water, a resonant sine plink with a long tail
     clang     - a loose rail, inharmonic partials
     chime     - tier paid out, pitch climbs with the tier
     king      - the Giant Rat fanfare
     wrong     - a sour buzz for an answer that never made the list
     ambience  - a looping bed that darkens as depth increases
*/
(function (global) {
  'use strict';

  var ctx = null, master = null, bed = null, enabled = true;

  function ac() {
    if (!ctx) {
      var AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) { enabled = false; return null; }
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.5;
      master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  function now() { return ctx ? ctx.currentTime : 0; }

  /* ---------- primitives ---------- */

  function tone(o) {
    var c = ac(); if (!c || !enabled) return;
    var t0 = now() + (o.delay || 0);
    var osc = c.createOscillator(), g = c.createGain();
    osc.type = o.type || 'square';
    osc.frequency.setValueAtTime(o.f0, t0);
    if (o.f1) osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.f1), t0 + o.dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(o.vol || 0.2, t0 + (o.attack || 0.005));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
    var node = osc;
    if (o.filter) {
      var bq = c.createBiquadFilter();
      bq.type = o.filter; bq.frequency.value = o.fc || 1200; bq.Q.value = o.q || 1;
      osc.connect(bq); node = bq;
    }
    node.connect(g); g.connect(master);
    osc.start(t0); osc.stop(t0 + o.dur + 0.02);
  }

  function noise(o) {
    var c = ac(); if (!c || !enabled) return;
    var t0 = now() + (o.delay || 0);
    var len = Math.max(1, Math.floor(c.sampleRate * o.dur));
    var buf = c.createBuffer(1, len, c.sampleRate);
    var d = buf.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    var src = c.createBufferSource(); src.buffer = buf;
    var bq = c.createBiquadFilter();
    bq.type = o.filter || 'bandpass';
    bq.frequency.value = o.fc || 900; bq.Q.value = o.q || 3;
    var g = c.createGain();
    g.gain.setValueAtTime(o.vol || 0.15, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
    src.connect(bq); bq.connect(g); g.connect(master);
    src.start(t0); src.stop(t0 + o.dur + 0.02);
  }

  /* ---------- the kit ---------- */

  var S = {
    unlock: ac,

    squeak: function (pitch) {
      var p = pitch || 1;
      tone({ type: 'square', f0: 1500 * p, f1: 700 * p, dur: 0.09, vol: 0.13, filter: 'bandpass', fc: 1800 * p, q: 4 });
      tone({ type: 'square', f0: 2100 * p, f1: 900 * p, dur: 0.06, vol: 0.06, delay: 0.05 });
    },

    /* claws on turnstile metal - three quick scuffs */
    skitter: function () {
      for (var i = 0; i < 3; i++) {
        noise({ dur: 0.05, vol: 0.09, fc: 2200 + i * 500, q: 6, delay: i * 0.055 });
      }
    },

    /* water somewhere you cannot see */
    drip: function () {
      var f = 500 + Math.random() * 700;
      tone({ type: 'sine', f0: f * 2.2, f1: f * 0.7, dur: 0.16, vol: 0.14, filter: 'lowpass', fc: 2600 });
      tone({ type: 'sine', f0: f * 3.1, dur: 0.5, vol: 0.035, delay: 0.09 });
    },

    /* a loose rail swinging somewhere in the dark */
    clang: function () {
      [186, 271, 393, 517].forEach(function (f, i) {
        tone({ type: 'triangle', f0: f, dur: 1.1 - i * 0.15, vol: 0.07 - i * 0.012 });
      });
      noise({ dur: 0.12, vol: 0.05, fc: 3000, q: 2 });
    },

    /* tier payout - the deeper the tier the higher the note */
    chime: function (tier) {
      var scale = [261.6, 311.1, 349.2, 392.0, 466.2, 523.3];
      var f = scale[Math.max(0, Math.min(5, tier - 1))];
      tone({ type: 'triangle', f0: f, dur: 0.18, vol: 0.16 });
      tone({ type: 'triangle', f0: f * 1.5, dur: 0.3, vol: 0.1, delay: 0.07 });
      if (tier >= 4) tone({ type: 'sine', f0: f * 2, dur: 0.45, vol: 0.07, delay: 0.14 });
    },

    /* the Giant Rat. A small, ridiculous coronation. */
    king: function () {
      var notes = [523.3, 659.3, 784.0, 1046.5, 1318.5];
      notes.forEach(function (f, i) {
        tone({ type: 'square', f0: f, dur: 0.22, vol: 0.13, delay: i * 0.1 });
        tone({ type: 'triangle', f0: f * 2, dur: 0.3, vol: 0.05, delay: i * 0.1 + 0.02 });
      });
      tone({ type: 'sine', f0: 130.8, dur: 1.4, vol: 0.12, delay: 0.5 });
    },

    /* rejected by the list */
    wrong: function () {
      tone({ type: 'sawtooth', f0: 150, f1: 90, dur: 0.22, vol: 0.1, filter: 'lowpass', fc: 700 });
      noise({ dur: 0.1, vol: 0.05, fc: 400, q: 1 });
    },

    tick: function (urgent) {
      tone({ type: 'square', f0: urgent ? 1400 : 900, dur: 0.03, vol: urgent ? 0.07 : 0.035 });
    },

    /* the shaft itself. Darker and wetter with depth. */
    ambience: function (on, depth01) {
      var c = ac(); if (!c) return;
      if (!on) {
        if (bed) { try { bed.gain.gain.setTargetAtTime(0.0001, now(), 0.4); } catch (e) {} bed = null; }
        return;
      }
      if (bed) { S.ambienceDepth(depth01 || 0); return; }
      var len = Math.floor(c.sampleRate * 3);
      var buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0), last = 0;
      for (var i = 0; i < len; i++) {                 /* brown noise = moving air */
        var w = Math.random() * 2 - 1;
        last = (last + 0.02 * w) / 1.02;
        d[i] = last * 3.2;
      }
      var src = c.createBufferSource(); src.buffer = buf; src.loop = true;
      var lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 400;
      var g = c.createGain(); g.gain.value = 0.0001;
      src.connect(lp); lp.connect(g); g.connect(master);
      src.start();
      bed = { src: src, filt: lp, gain: g };
      g.gain.setTargetAtTime(0.09, now(), 1.2);
      S.ambienceDepth(depth01 || 0);
    },

    /* more depth: cut the air, add the subterranean hum */
    ambienceDepth: function (d01) {
      if (!bed || !ctx) return;
      var t = now();
      bed.filt.frequency.setTargetAtTime(420 - 260 * d01, t, 1.5);
      bed.gain.gain.setTargetAtTime(0.07 + 0.07 * d01, t, 1.5);
    },

    setEnabled: function (v) {
      enabled = !!v;
      if (master) master.gain.setTargetAtTime(enabled ? 0.5 : 0.0001, now(), 0.1);
    },
    isEnabled: function () { return enabled; }
  };

  global.SFX = S;
})(window);
