// Every sound is made live with Web Audio; there are no sound files. One looping stereo pink-noise
// buffer feeds filtered layers whose levels and pitches follow the physics each frame: wind (a low
// rumble, a howl and a whistle that rise with the gusts, and hiss from blowing snow), the spruce
// boughs when you stand near them, and the stove's roar inside the cottage. Short sounds (crunching
// steps, crackles, snowball throws and hits, timber creaks, alpine choughs by day and a boreal owl at
// night) are synthesized into small buffers or played from oscillators.

// context: an AudioContext to play into; by default one is made on the first setEnabled(true).
// An OfflineAudioContext works too, which renders the soundscape to a buffer.
export function createAudio(context) {
  let ctx = null, master, noise, layers, crunches, crackles, nextCrackle = 0, nextBird = 0, nextCreak = 0, enabled = false;
  let wobble = 0; // a random walk that bends the howl's pitch, so it never repeats

  function pink(seconds) {
    const n = Math.floor(ctx.sampleRate * seconds), buf = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < n; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
        b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
        d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
        b6 = w * 0.115926;
      }
      // Crossfade the ends so the loop has no click.
      const fade = Math.floor(ctx.sampleRate * 0.05);
      for (let i = 0; i < fade; i++) { const k = i / fade; d[i] = d[i] * k + d[n - fade + i] * (1 - k); }
    }
    return buf;
  }

  // Snow crunch: a burst of tiny grain clicks, denser at the start, like crystals breaking under a boot.
  function crunch(seconds) {
    const n = Math.floor(ctx.sampleRate * seconds), buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
    let hp = 0, prev = 0;
    for (let i = 0; i < n; i++) {
      const t = i / n, env = Math.pow(1 - t, 2.2) * Math.min(1, t * 30);
      if (Math.random() < 0.06 * env) {
        const amp = (Math.random() * 2 - 1) * (0.4 + Math.random() * 0.6), len = 20 + Math.random() * 120;
        for (let k = 0; k < len && i + k < n; k++) d[i + k] += amp * Math.exp(-k / (len * 0.25)) * (Math.random() * 2 - 1);
      }
    }
    for (let i = 0; i < n; i++) { hp = 0.97 * (hp + d[i] - prev); prev = d[i]; d[i] = hp * 0.6; }
    return buf;
  }

  // A crackle: a sharp click with a few milliseconds of ringing.
  function crackle() {
    const n = Math.floor(ctx.sampleRate * 0.03), buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (n * 0.12)) * Math.min(1, i / 40);
    return buf;
  }

  function init() {
    ctx = context || new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain();
    master.gain.value = 0;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.knee.value = 12; comp.ratio.value = 3.5; comp.attack.value = 0.01; comp.release.value = 0.4;
    master.connect(comp).connect(ctx.destination);
    noise = pink(7);
    const layer = (type, freq, q, extra) => {
      const src = ctx.createBufferSource();
      src.buffer = noise; src.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = type; f.frequency.value = freq; f.Q.value = q;
      const g = ctx.createGain();
      g.gain.value = 0;
      let out = src.connect(f);
      if (extra) out = out.connect(extra);
      out.connect(g).connect(master);
      src.start(0, Math.random() * 7);
      return { f, g, f2: extra && extra.type === "bandpass" ? extra : null };
    };
    const muffle = () => { const m = ctx.createBiquadFilter(); m.type = "lowpass"; m.frequency.value = 900; return m; };
    // A second bandpass in series narrows the band, so the noise sings like wind past a ridge.
    const sharpen = (freq, q) => { const m = ctx.createBiquadFilter(); m.type = "bandpass"; m.frequency.value = freq; m.Q.value = q; return m; };
    layers = {
      rumble: layer("lowpass", 130, 0.6),
      howl: layer("bandpass", 420, 6, sharpen(420, 6)),
      whistle: layer("bandpass", 1150, 12, sharpen(1150, 12)),
      hiss: layer("highpass", 4800, 0.5),
      boughs: layer("bandpass", 2300, 0.7),
      roar: layer("lowpass", 240, 0.9, muffle()),
    };
    crunches = Array.from({ length: 6 }, () => crunch(0.22 + Math.random() * 0.1));
    crackles = Array.from({ length: 4 }, crackle);
  }

  const now = () => ctx.currentTime;
  const set = (param, v, tc = 0.25) => param.setTargetAtTime(v, now(), tc);
  function voice(pan, gain, at = now()) {
    const g = ctx.createGain(), p = ctx.createStereoPanner();
    g.gain.value = gain;
    p.pan.value = Math.max(-1, Math.min(1, pan));
    g.connect(p).connect(master);
    return { g, at };
  }
  function play(buf, { pan = 0, gain = 0.3, rate = 1, at = now(), filter } = {}) {
    const s = ctx.createBufferSource();
    s.buffer = buf;
    s.playbackRate.value = rate;
    const v = voice(pan, gain, at);
    if (filter) { s.connect(filter).connect(v.g); } else s.connect(v.g);
    s.start(at);
    return s;
  }
  function burst({ type = "lowpass", from, to, q = 0.7, dur, gain, pan = 0, at = now() }) {
    const s = ctx.createBufferSource();
    s.buffer = noise;
    const f = ctx.createBiquadFilter();
    f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(from, at);
    f.frequency.exponentialRampToValueAtTime(to, at + dur);
    const v = voice(pan, 0, at);
    v.g.gain.setValueAtTime(0, at);
    v.g.gain.linearRampToValueAtTime(gain, at + Math.min(0.02, dur * 0.2));
    v.g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    s.connect(f).connect(v.g);
    s.start(at, Math.random() * 6, dur + 0.05);
  }
  function tone(notes, { pan = 0, gain = 0.03, type = "sine", lowpass = 6000, vibrato = 0 } = {}) {
    // notes: [start offset s, duration s, start Hz, end Hz]
    const o = ctx.createOscillator(), f = ctx.createBiquadFilter(), v = voice(pan, 0);
    o.type = type;
    f.type = "lowpass"; f.frequency.value = lowpass;
    o.connect(f).connect(v.g);
    const t0 = now() + 0.02;
    if (vibrato) {
      const lfo = ctx.createOscillator(), lg = ctx.createGain();
      lfo.frequency.value = 5.5; lg.gain.value = vibrato;
      lfo.connect(lg).connect(o.frequency);
      lfo.start(t0); lfo.stop(t0 + 4);
    }
    let end = t0;
    for (const [s, d, a, b] of notes) {
      const t = t0 + s;
      o.frequency.setValueAtTime(a, t);
      o.frequency.exponentialRampToValueAtTime(b, t + d);
      v.g.gain.setValueAtTime(0, t);
      v.g.gain.linearRampToValueAtTime(gain, t + Math.min(0.04, d * 0.3));
      v.g.gain.setValueAtTime(gain, t + d * 0.7);
      v.g.gain.linearRampToValueAtTime(0, t + d);
      end = Math.max(end, t + d);
    }
    o.start(t0); o.stop(end + 0.1);
  }

  // A timber creak: a sawtooth whose pitch wanders, chopped by stick-slip into a rough pulse train.
  function creak(pan, gain) {
    const t0 = now() + 0.02, dur = 0.6 + Math.random() * 0.8;
    const o = ctx.createOscillator(), bp = ctx.createBiquadFilter(), am = ctx.createGain(), lfo = ctx.createOscillator(), v = voice(pan, 0);
    o.type = "sawtooth";
    bp.type = "bandpass"; bp.frequency.value = 650 + Math.random() * 400; bp.Q.value = 3;
    lfo.type = "square"; lfo.frequency.value = 18 + Math.random() * 20;
    am.gain.value = 0.5;
    lfo.connect(am.gain);
    o.connect(bp).connect(am).connect(v.g);
    const curve = new Float32Array(16).map(() => 70 + Math.random() * 70);
    o.frequency.setValueCurveAtTime(curve, t0, dur);
    v.g.gain.setValueAtTime(0, t0);
    v.g.gain.linearRampToValueAtTime(gain, t0 + dur * 0.3);
    v.g.gain.linearRampToValueAtTime(0, t0 + dur);
    o.start(t0); lfo.start(t0); o.stop(t0 + dur + 0.05); lfo.stop(t0 + dur + 0.05);
  }

  return {
    get enabled() { return enabled; },
    // Must be called from a user gesture the first time.
    setEnabled(on) {
      if (!ctx) init();
      enabled = on;
      if (on && !context) ctx.resume();
      set(master.gain, on ? 0.9 : 0, 0.3);
    },
    hush(hidden) { if (ctx && enabled) hidden ? ctx.suspend() : ctx.resume(); },
    // s: { wind (m/s), gust (0..1), snowfall, boughs (0..1), fire (0..1), firePan, creakPan, mode }
    update(s) {
      if (!ctx || !enabled) return;
      const w = Math.min(1, s.wind / 5), g = s.gust;
      set(layers.rumble.g.gain, 0.16 + 0.3 * w);
      set(layers.rumble.f.frequency, 110 + 90 * g);
      // Narrow bands carry little of the noise's energy, so they need high gains to be heard.
      wobble = Math.max(-1, Math.min(1, wobble * 0.92 + (Math.random() - 0.5) * 0.5));
      const howlHz = 300 + 330 * g + 120 * w + 35 * wobble, whistleHz = 950 + 750 * g + 60 * wobble;
      set(layers.howl.g.gain, (0.4 + 3.2 * w) * (0.15 + g * g));
      for (const f of [layers.howl.f, layers.howl.f2]) set(f.frequency, howlHz, 0.35);
      set(layers.whistle.g.gain, 3.0 * Math.max(0, g - 0.45) * w);
      for (const f of [layers.whistle.f, layers.whistle.f2]) set(f.frequency, whistleHz, 0.4);
      set(layers.hiss.g.gain, 0.03 + 0.12 * w * g + 0.04 * s.snowfall);
      // Boughs rustle: the level flutters from one update to the next.
      set(layers.boughs.g.gain, s.boughs * (0.04 + 0.3 * w * (0.3 + g)) * (0.4 + 1.2 * Math.random()), 0.06);
      set(layers.roar.g.gain, 0.5 * s.fire);
      // Crackles from the stove, as a Poisson process a little ahead of time.
      const t = now();
      if (nextCrackle < t) nextCrackle = t;
      while (s.fire > 0.02 && nextCrackle < t + 0.12) {
        const hp = ctx.createBiquadFilter();
        hp.type = "bandpass"; hp.frequency.value = 900 + Math.random() * 2500; hp.Q.value = 1.2;
        play(crackles[(Math.random() * crackles.length) | 0], { at: nextCrackle, pan: s.firePan, gain: s.fire * (0.15 + Math.random() * 0.45), rate: 0.6 + Math.random(), filter: hp });
        nextCrackle += -Math.log(1 - Math.random()) / (3 + 9 * Math.random());
      }
      if (t > nextCreak) {
        if (g > 0.6 && Math.random() < 0.5) creak(s.creakPan, 0.08 * s.creak);
        nextCreak = t + 2 + Math.random() * 6;
      }
      if (t > nextBird) {
        if (s.mode === "day") {
          const pan = Math.random() * 2 - 1, base = 2400 + Math.random() * 500;
          const calls = 1 + ((Math.random() * 3) | 0);
          tone(Array.from({ length: calls }, (_, k) => [k * 0.22, 0.13, base, base * 1.35]).concat([[calls * 0.22, 0.12, base * 1.3, base * 0.85]]), { pan, gain: 0.018 });
        } else if (s.mode === "night") {
          // A boreal owl in the spruces: a quick run of hollow "po" notes, each rising a little.
          const pan = Math.random() * 1.6 - 0.8, hz = 600 + Math.random() * 80, notes = 6 + ((Math.random() * 5) | 0);
          tone(Array.from({ length: notes }, (_, k) => [k * 0.19, 0.11, hz, hz * 1.08]), { pan, gain: 0.08, lowpass: 1400 });
        }
        nextBird = t + (s.mode === "day" ? 7 + Math.random() * 14 : s.mode === "night" ? 16 + Math.random() * 22 : 25 + Math.random() * 30);
      }
    },
    step(depth, pan = 0) {
      if (!ctx || !enabled) return;
      const f = ctx.createBiquadFilter();
      f.type = "peaking"; f.frequency.value = 1600 + Math.random() * 900; f.gain.value = 6; f.Q.value = 0.8;
      play(crunches[(Math.random() * crunches.length) | 0], { pan, gain: 0.25 + depth * 0.5, rate: 0.85 + Math.random() * 0.3, filter: f });
    },
    whoosh() { if (ctx && enabled) burst({ type: "bandpass", from: 500, to: 1700, q: 1.5, dur: 0.3, gain: 0.22 }); },
    // kind: snow, tree or wood; dist in metres; pan -1..1
    hit(kind, dist, pan) {
      if (!ctx || !enabled) return;
      const near = 1 / (1 + dist * 0.15);
      if (kind === "snow") {
        burst({ from: 1400, to: 250, dur: 0.22, gain: 0.5 * near, pan });
        play(crunches[0], { pan, gain: 0.35 * near, rate: 0.55 });
      } else if (kind === "tree") {
        burst({ from: 700, to: 160, dur: 0.6, gain: 0.45 * near, pan });
        burst({ type: "bandpass", from: 3500, to: 2500, q: 0.8, dur: 1.4, gain: 0.08 * near, pan, at: now() + 0.15 });
      } else {
        tone([[0, 0.09, 190, 120]], { pan, gain: 0.12 * near, type: "triangle", lowpass: 1200 });
        burst({ from: 1800, to: 300, dur: 0.18, gain: 0.35 * near, pan });
      }
    },
  };
}
