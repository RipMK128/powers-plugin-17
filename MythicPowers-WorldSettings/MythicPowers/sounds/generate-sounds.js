#!/usr/bin/env node
/*
 * MythicPowers' own sounds (1.41.0).
 *
 * Every sound the plugin plays is made here from nothing: oscillators, noise, filters and echoes, worked out sample by
 * sample. Nothing is recorded and nothing comes from Minecraft. The GitHub build runs this file before it builds the jar
 * (see HOW-TO-BUILD.txt):
 *
 *     node MythicPowers/sounds/generate-sounds.js
 *
 * It needs oggenc (sudo apt-get install vorbis-tools) and writes into src/main/resources/sounds/:
 *     MythicPowers-Resource-Pack.zip   the resource pack the plugin sends to players ("MythicPowers Resource Pack")
 *     MythicPowers-Resource-Pack.mcpack the same pack for Bedrock players (through Geyser)
 *     sounds.txt                       the sounds in the pack, one per line (the plugin reads it)
 *     icons.txt                        the orbs and icons in the pack, one per line (the plugin reads it)
 *     pack.properties                  where the pack will be on the GitHub Releases page (the plugin can send players there)
 *
 * 2.1.0: the pack also holds every power's orb and every icon. Those are made by orbs.js from the designs in orbs.html
 * (both next to this file).
 *
 * Each sound is named after the Minecraft sound whose job it does in the plugin: "block.beacon.activate" is the sound of
 * a power coming on, so the plugin plays mythicpowers:block.beacon.activate where it used to play Minecraft's.
 * The same seeds always give the same sounds, so every build makes exactly the same pack.
 *
 * 1.46.0: the sound of the whole pack is dark, heavy and a little frightening, and nothing in it is meant to sound like
 * a toy or a clean computer tone. Keep new sounds that way: low and rough, minor keys and clashing notes, breath,
 * whispers, growls, drums and rumbles; no glints, chirps, pings, twinkles, cheerful major chords or even vibrato.
 *
 * To hear them without building anything, open preview.html (next to this file) in a browser.
 * "node generate-sounds.js --check" makes every sound and prints its length and loudness, without oggenc.
 */
'use strict';

const SR = 44100;
const TAU = Math.PI * 2;
/** The pack's name in the game, and its file (no spaces: GitHub turns spaces in a release file's name into dots). */
const PACK_NAME = 'MythicPowers Resource Pack';
const PACK_FILE = 'MythicPowers-Resource-Pack.zip';
/** The same pack for Bedrock players (through Geyser). */
const BEDROCK_FILE = 'MythicPowers-Resource-Pack.mcpack';
/**
 * 1.45.3: Geyser's mapping that shows the Reverse Card's picture to Bedrock players. The plugin copies it into Geyser's
 * custom_mappings folder (as mythicpowers.json); the picture itself is in the Bedrock pack.
 */
const GEYSER_FILE = 'MythicPowers-Geyser-Mappings.json';

// ------------------------------------------------------------------ randomness (seeded: every build sounds the same)

let R = Math.random;

function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashOf(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const rr = (a, b) => a + (b - a) * R();
const ri = (a, b) => Math.floor(rr(a, b + 1));
const pick = list => list[Math.floor(R() * list.length)];

// ------------------------------------------------------------------ basics

/** Seconds to samples. */
const S = sec => Math.round(sec * SR);
/** A length in samples, at least 1. */
const N = sec => Math.max(1, S(sec));
/** A number or a function of time, as a function of time. */
const fn = v => (typeof v === 'function' ? v : () => v);

/** The frequency of a note like "F#4" (A4 = 440 Hz). */
function note(name) {
  const m = /^([A-G])(#|b)?(-?\d)$/.exec(name);
  if (!m) throw new Error('bad note ' + name);
  const base = { C: -9, D: -7, E: -5, F: -4, G: -2, A: 0, B: 2 }[m[1]];
  const acc = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
  return 440 * Math.pow(2, (base + acc + (Number(m[3]) - 4) * 12) / 12);
}

/**
 * A level that moves between points: [[seconds, level, curve], ...]. curve shapes the way to that point:
 * above 1 it starts slowly, below 1 it starts fast.
 */
function env(points) {
  return t => {
    if (t <= points[0][0]) return points[0][1];
    for (let i = 1; i < points.length; i++) {
      const p = points[i];
      if (t <= p[0]) {
        const q = points[i - 1];
        const u = p[0] > q[0] ? (t - q[0]) / (p[0] - q[0]) : 1;
        const k = p[2] || 1;
        return q[1] + (p[1] - q[1]) * (k === 1 ? u : Math.pow(u, k));
      }
    }
    return points[points.length - 1][1];
  };
}

/** Up to full in attack seconds, then down by itself: it falls to 37% every tau seconds. */
const hit = (attack, tau) => t => (t < attack ? t / attack : Math.exp(-(t - attack) / tau));

/** From nothing up to full at peak (a part of dur, 0 to 1) and back to nothing at the end. */
const swell = (dur, peak = 0.5, up = 2, down = 1.5) => t => {
  const u = Math.min(1, Math.max(0, t / dur));
  return u < peak ? Math.pow(u / peak, up) : Math.pow(Math.max(0, (1 - u) / (1 - peak)), down);
};

/** A frequency sliding from a to b in secs seconds (evenly in pitch), then staying at b. */
const glide = (a, b, secs, k = 1) => t => a * Math.pow(b / a, Math.pow(Math.min(1, Math.max(0, t / secs)), k));

function gain(x, level) {
  const L = fn(level), y = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) y[i] = x[i] * L(i / SR);
  return y;
}

/** Puts sounds together: each layer is [samples, start in seconds, level]. */
function mix(...layers) {
  let n = 1;
  for (const [x, at = 0] of layers) n = Math.max(n, S(at) + x.length);
  const out = new Float32Array(n);
  for (const [x, at = 0, g = 1] of layers) {
    const o = S(at);
    for (let i = 0; i < x.length; i++) out[o + i] += x[i] * g;
  }
  return out;
}

function peakOf(x) {
  let p = 0;
  for (let i = 0; i < x.length; i++) {
    const a = Math.abs(x[i]);
    if (a > p) p = a;
  }
  return p;
}

/** The same sound with its loudest moment at peak. */
function nz(x, peak = 1) {
  const p = peakOf(x);
  if (p < 1e-12) return x;
  const g = peak / p, y = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) y[i] = x[i] * g;
  return y;
}

/** Warm overdrive: loud parts are rounded off. */
function drive(x, amount) {
  const y = nz(x), d = Math.tanh(amount);
  for (let i = 0; i < y.length; i++) y[i] = Math.tanh(y[i] * amount) / d;
  return y;
}

function reverse(x) {
  return Float32Array.from(x).reverse();
}

/** The level going up and down rate times a second (the rate may change over time); depth 0 to 1. */
function tremolo(x, rate, depth = 0.5) {
  const Rt = fn(rate), out = new Float32Array(x.length);
  let ph = 0;
  for (let i = 0; i < x.length; i++) {
    ph += Rt(i / SR) / SR;
    out[i] = x[i] * (1 - depth * 0.5 * (1 - Math.cos(TAU * ph)));
  }
  return out;
}

// ------------------------------------------------------------------ sources

function blep(t, dt) {
  if (t < dt) {
    t /= dt;
    return t + t - t * t - 1;
  }
  if (t > 1 - dt) {
    t = (t - 1) / dt;
    return t * t + t + t + 1;
  }
  return 0;
}

/**
 * A tone: shape is sine, tri, saw, square or pulse (opts.duty); freq and level are numbers or functions of time.
 * opts.vib = [rate, depth] wobbles the pitch; opts.phase starts it part of the way round (0 to 1).
 */
function osc(dur, freq, level = 1, shape = 'sine', opts = {}) {
  const n = N(dur), out = new Float32Array(n), F = fn(freq), L = fn(level);
  const vib = opts.vib || [0, 0], duty = opts.duty || 0.5;
  let ph = opts.phase || 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    let f = F(t);
    if (vib[1]) f *= 1 + vib[1] * Math.sin(TAU * vib[0] * t);
    const dt = Math.min(0.45, Math.abs(f) / SR);
    let v;
    switch (shape) {
      case 'sine': v = Math.sin(TAU * ph); break;
      case 'tri': v = 1 - 4 * Math.abs(ph - 0.5); break;
      case 'saw': v = 2 * ph - 1 - blep(ph, dt); break;
      case 'square': v = (ph < 0.5 ? 1 : -1) + blep(ph, dt) - blep((ph + 0.5) % 1, dt); break;
      case 'pulse': v = (ph < duty ? 1 : -1) + blep(ph, dt) - blep((ph + 1 - duty) % 1, dt); break;
      default: throw new Error('unknown shape ' + shape);
    }
    out[i] = v * L(t);
    ph += dt;
    if (ph >= 1) ph -= Math.floor(ph);
  }
  return out;
}

/** Noise: white (hiss), pink (rush) or brown (rumble), all about as loud. */
function noise(dur, color = 'white', level = 1) {
  const n = N(dur), out = new Float32Array(n), L = fn(level);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, br = 0;
  for (let i = 0; i < n; i++) {
    const w = R() * 2 - 1;
    let v;
    if (color === 'pink') {
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856;
      b4 = 0.55 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.016898;
      v = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.25;
      b6 = w * 0.115926;
    } else if (color === 'brown') {
      br = (br + 0.02 * w) / 1.02;
      v = br * 5.5;
    } else {
      v = w;
    }
    out[i] = v * L(i / SR);
  }
  return out;
}

/** Values between -1 and 1 that wander smoothly to a new place rate times a second (for wobble and jitter). */
function wander(dur, rate) {
  const n = N(dur), out = new Float32Array(n), step = Math.max(2, Math.round(SR / rate));
  let a = R() * 2 - 1, b = R() * 2 - 1;
  for (let i = 0; i < n; i++) {
    const k = i % step;
    if (k === 0 && i > 0) {
      a = b;
      b = R() * 2 - 1;
    }
    const s = (1 - Math.cos(Math.PI * k / step)) / 2;
    out[i] = a + (b - a) * s;
  }
  return out;
}

// ------------------------------------------------------------------ filters and space

/**
 * A filter that keeps the lows (lp), a band (bp, at full level in the middle), the highs (hp) or cuts a notch.
 * cutoff and q may change over time.
 */
function filter(x, type, cutoff, q = 0.707) {
  const out = new Float32Array(x.length), F = fn(cutoff), Q = fn(q);
  let s1 = 0, s2 = 0, k = 1, a1 = 0, a2 = 0, a3 = 0;
  for (let i = 0; i < x.length; i++) {
    if ((i & 15) === 0) {
      const t = i / SR;
      const f = Math.min(Math.max(F(t), 5), SR * 0.45);
      const g = Math.tan(Math.PI * f / SR);
      k = 1 / Math.max(Q(t), 0.05);
      a1 = 1 / (1 + g * (g + k));
      a2 = g * a1;
      a3 = g * a2;
    }
    const v0 = x[i], v3 = v0 - s2;
    const v1 = a1 * s1 + a2 * v3, v2 = s2 + a2 * s1 + a3 * v3;
    s1 = 2 * v1 - s1;
    s2 = 2 * v2 - s2;
    out[i] = type === 'lp' ? v2 : type === 'bp' ? k * v1 : type === 'hp' ? v0 - k * v1 - v2 : v0 - k * v1;
  }
  return out;
}

const lp = (x, f, q) => filter(x, 'lp', f, q);
const hp = (x, f, q) => filter(x, 'hp', f, q);
const bp = (x, f, q) => filter(x, 'bp', f, q);

/** 1.47.0: the room's eight echo paths (milliseconds, for a middle-sized room; none a multiple of another). */
const FDN_MS = [31.7, 37.9, 41.3, 45.1, 49.7, 53.3, 58.9, 63.1];
/** The smearing a sound gets before it reaches the walls: [samples, strength] of four all-pass stages. */
const DIFFUSE = [[210, 0.75], [158, 0.75], [561, 0.625], [410, 0.625]];
/** The first few echoes off the nearest walls: [milliseconds, level]. */
const EARLY = [[7.1, 0.6], [11.3, -0.45], [17.2, 0.4], [23.9, -0.32], [31.1, 0.26], [39.7, -0.2]];

/**
 * A room around the sound. wet is how much room; tail is how long the room may ring on.
 * 1.46.0: a dark stone room: only what is under `dark` Hz goes into it and its walls swallow more of the highs (damp),
 * so the tails sound like a cave or a crypt instead of a bright, metallic ring.
 * 1.47.0: a real-sounding room instead of the old "Freeverb", whose eight echo loops ran side by side and could ring
 * like a metal tube. Now the sound is smeared first, the nearest walls answer it, and then eight echo paths of
 * different lengths keep feeding each other (each one into all the others) while their lengths drift very slowly,
 * so the echoes get denser and denser and never settle into a tone. It rings exactly as long as the old room did for
 * the same `room` and is as loud.
 */
function reverb(x, { room = 0.8, damp = 0.5, wet = 0.25, tail = 1.2, pre = 0.012, dark = 3200 } = {}) {
  const n = x.length + N(tail), out = new Float32Array(n);
  // seconds to fall silent (60 dB), the same as the old room for this `room`
  const rt60 = 0.029 * 6.908 / -Math.log(0.7 + 0.28 * Math.min(1, Math.max(0, room)));
  const size = 0.75 + 0.5 * room, soft = Math.exp(-TAU * dark / SR), dd = Math.min(0.9, Math.max(0.35, damp * 0.85));
  const lines = FDN_MS.map((ms, k) => {
    const len = Math.round(ms * size * SR / 1000), cap = len + 16;
    return { buf: new Float32Array(cap), cap, len, w: 0, z: 0, g: Math.pow(10, -3 * len / (rt60 * SR)), rate: 0.11 + 0.07 * k,
      ph: k * 0.9, sign: k % 2 ? -1 : 1 };
  });
  const passes = DIFFUSE.map(([len, g]) => ({ buf: new Float32Array(len), p: 0, g }));
  const hl = S(0.045 * size) + 2, hist = new Float32Array(hl), taps = EARLY.map(([ms, a]) => [Math.round(ms * size * SR / 1000), a]);
  const preN = S(pre), ys = new Float64Array(8);
  let lz = 0;
  for (let i = 0; i < n; i++) {
    const j = i - preN;
    lz = (j >= 0 && j < x.length ? x[j] : 0) * (1 - soft) + lz * soft;
    // the nearest walls
    const slot = i % hl;
    hist[slot] = lz;
    let er = 0;
    for (const [d, a] of taps) er += a * hist[(slot - d + hl) % hl];
    // smeared
    let v = lz;
    for (const ap of passes) {
      const b = ap.buf[ap.p], u = v - ap.g * b;
      ap.buf[ap.p] = u;
      v = b + ap.g * u;
      if (++ap.p === ap.buf.length) ap.p = 0;
    }
    // the eight paths: each loses a little (and its highs) every time round, then feeds every other one
    let sum = 0, heard = 0;
    for (let k = 0; k < 8; k++) {
      const L = lines[k];
      let rp = L.w - L.len - 6 * Math.sin(L.ph + TAU * L.rate * i / SR);
      while (rp < 0) rp += L.cap;
      const i0 = Math.floor(rp), f = rp - i0, a = L.buf[i0 % L.cap], b = L.buf[(i0 + 1) % L.cap];
      L.z = (a + (b - a) * f) * (1 - dd) + L.z * dd;
      const y = L.z * L.g;
      ys[k] = y;
      sum += y;
      heard += y * L.sign;
    }
    const share = sum * 0.25;
    for (let k = 0; k < 8; k++) {
      const L = lines[k];
      L.buf[L.w] = ys[k] - share + v * L.sign * 0.35;
      if (++L.w === L.cap) L.w = 0;
    }
    out[i] = (i < x.length ? x[i] : 0) + (heard * 1.65 + er * 0.5) * wet;
  }
  return out;
}

/** Echoes every time seconds, each one quieter (feedback) and a little darker. */
function echo(x, time, feedback = 0.35, wet = 0.5, tail = 1) {
  const n = x.length + N(tail), out = new Float32Array(n), d = Math.max(1, S(time)), line = new Float32Array(d);
  let p = 0, z = 0;
  for (let i = 0; i < n; i++) {
    const dry = i < x.length ? x[i] : 0;
    const del = line[p];
    z = del * 0.7 + z * 0.3;
    line[p] = dry + z * feedback;
    if (++p === d) p = 0;
    out[i] = dry + del * wet;
  }
  return out;
}

/** A swirling, metallic "jet" sound (a flanger): the sound mixed with a copy that drifts a few milliseconds behind. */
function flange(x, { base = 0.003, depth = 0.002, rate = 0.8, feedback = 0.5, wet = 0.7 } = {}) {
  const n = x.length, out = new Float32Array(n), size = S(base + depth) + 8, line = new Float32Array(size);
  let w = 0;
  for (let i = 0; i < n; i++) {
    const delay = (base + depth * Math.sin(TAU * rate * i / SR)) * SR;
    let rp = w - delay;
    while (rp < 0) rp += size;
    const j = Math.floor(rp), f = rp - j;
    const y = line[j % size] * (1 - f) + line[(j + 1) % size] * f;
    line[w] = x[i] + y * feedback;
    w = (w + 1) % size;
    out[i] = x[i] + y * wet;
  }
  return out;
}

// ------------------------------------------------------------------ building blocks

/**
 * Something struck that rings: sine partials [ratio to f, level, seconds to fall to 37%, beat], where beat (Hz) adds a
 * twin a little higher so the partial shimmers.
 */
function partials(dur, f, list, attack = 0.001) {
  const n = N(dur), out = new Float32Array(n);
  for (const [ratio, level, tau, beat = 0] of list) {
    const fr = f * ratio;
    if (fr <= 0 || fr >= SR * 0.45) continue;
    const w = TAU * fr / SR, wb = TAU * (fr + beat) / SR, ph = R() * TAU;
    for (let i = 0; i < n; i++) {
      const t = i / SR, e = Math.exp(-t / tau);
      if (e < 2e-4) break;
      const a = (t < attack ? t / attack : 1) * e * level;
      out[i] += a * (beat ? 0.5 * (Math.sin(w * i + ph) + Math.sin(wb * i + ph)) : Math.sin(w * i + ph));
    }
  }
  return out;
}

/** Two-operator FM: a tone at freq, bent by another at freq * ratio, as much as index says. */
function fm(dur, freq, ratio, index, level = 1) {
  const n = N(dur), out = new Float32Array(n), F = fn(freq), I = fn(index), L = fn(level);
  let pc = 0, pm = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR, f = F(t);
    pm += f * ratio / SR;
    pm -= Math.floor(pm);
    pc += f / SR;
    pc -= Math.floor(pc);
    out[i] = Math.sin(TAU * pc + Math.sin(TAU * pm) * I(t)) * L(t);
  }
  return out;
}

/** One quick "ting" (freq may change over time). */
function ping(freq, tau, level = 1, attack = 0.0005) {
  const F = fn(freq), n = N(tau * 7 + 0.002), out = new Float32Array(n);
  let ph = R();
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    out[i] = Math.sin(TAU * ph) * level * (t < attack ? t / attack : Math.exp(-(t - attack) / tau));
    ph += F(t) / SR;
  }
  return out;
}

/** count little sounds from make(), spread over dur (skew above 1 puts more of them near the start). */
function scatter(dur, count, make, skew = 1) {
  const layers = [];
  for (let k = 0; k < count; k++) layers.push([make(k), dur * Math.pow(R(), skew)]);
  return mix(...layers);
}

/**
 * What used to be glints of light. 1.46.0: no tones at all anymore (tones were what tinkled): grit, ash and embers,
 * little dry bursts of noise in a low band, so magic crackles and hisses like something burning instead of ringing.
 * lo and hi still say where they sit (lower than the numbers say), count how many (fewer than it says).
 */
const sparkle = (dur, count, lo = 2500, hi = 8000, tau = 0.06, skew = 1) =>
  nz(scatter(dur, Math.max(1, Math.round(count * 0.4)), () => {
    const f = lo * 0.22 * Math.pow(hi / lo, R()), len = tau * rr(0.5, 1.1);
    return nz(bp(noise(len * 5 + 0.01, R() < 0.5 ? 'white' : 'pink', hit(0.004, len)), f, rr(1.2, 2.4)), rr(0.2, 0.7));
  }, skew));

/** Bubbles. 1.46.0: deep gurgles that sink in pitch (rising bubbles chirped), under a wet, muffled lid. */
const bubbles = (dur, count, lo = 300, hi = 1400, skew = 1) =>
  nz(lp(scatter(dur, Math.max(1, Math.round(count * 0.6)), () => {
    const f = lo * 0.3 * Math.pow(hi / lo, R()), len = rr(0.03, 0.08);
    return ping(t => f * (1 - 0.3 * Math.min(1, t / len)), len / 2.5, rr(0.3, 1), 0.004);
  }, skew), 1400));

/** Little clicks, rate a second (may change over time), kept between lo and hi Hz. */
function crackle(dur, rate, lo = 1500, hi = 7000, level = 1) {
  const out = new Float32Array(N(dur)), Rt = fn(rate), L = fn(level);
  let t = 0;
  for (;;) {
    t += -Math.log(1 - R() * 0.999) / Math.max(1, Rt(t));
    if (t >= dur) break;
    const o = S(t), len = ri(6, 40), a = rr(0.2, 1) * L(t) * (R() < 0.15 ? 1.8 : 1);
    for (let i = 0; i < len && o + i < out.length; i++) out[o + i] += a * (R() * 2 - 1) * Math.exp(-i / (len * 0.3));
  }
  return nz(lp(hp(out, lo), hi));
}

/** Air rushing past: noise in a band that slides from one pitch to another (or follows a function of time). */
function whoosh(dur, from, to, { q = 1.6, peak = 0.45, color = 'pink' } = {}) {
  const f = typeof from === 'function' ? from : t => from * Math.pow(to / from, Math.min(1, t / dur));
  return nz(gain(bp(noise(dur, color), f, q), swell(dur, peak, 1.6, 1.4)));
}

/** A short noise hit that dies away. */
const burst = (dur, color, tau, attack = 0.001) => noise(dur, color, hit(attack, tau));

/** A low thump: a tone falling from f0 to f1. */
const thump = (dur, f0, f1, tau, sweep = 0.05) => osc(dur, t => f1 + (f0 - f1) * Math.exp(-t / sweep), hit(0.002, tau));

/** A struck metal plate, bell or bar: inharmonic partials that each ring a little shorter than the one below. */
const PLATE = [1, 2.32, 4.25, 6.63, 9.38];
const LEVELS = [1, 0.7, 0.5, 0.35, 0.25, 0.2, 0.15];
const metal = (dur, f, ratios, tau) =>
  partials(dur, f, ratios.map((r, i) => [r * (1 + rr(-0.004, 0.004)), LEVELS[i] || 0.15, tau / (1 + i * 0.5), rr(0.5, 3)]));

/** Clicks at rate a second (may change) through a narrow band: wood or rope creaking. */
function creak(dur, rate, f = 650, q = 6) {
  const n = N(dur), out = new Float32Array(n), Rt = fn(rate);
  for (let t = 0; t < dur;) {
    out[Math.min(n - 1, S(t))] += rr(0.5, 1);
    t += rr(0.85, 1.15) / Math.max(5, Rt(t));
  }
  return nz(bp(out, f, q));
}

/** Electricity: a buzzing tone and hiss that keep cutting out, sliding from one pitch to another. */
function zap(dur, from, to, { q = 2.5, chops = 70 } = {}) {
  const n = N(dur), j = wander(dur, 300);
  const F = t => from * Math.pow(to / from, Math.min(1, t / dur));
  const saw = osc(dur, t => F(t) * (1 + 0.2 * j[Math.min(n - 1, Math.round(t * SR))]), 1, 'saw');
  const hiss = noise(dur, 'white');
  const x = new Float32Array(n);
  let on = 1;
  for (let i = 0; i < n; i++) {
    if (R() < chops / SR) on = R() < 0.65 ? 1 : 0.2;
    x[i] = (saw[i] * 0.8 + hiss[i] * 0.4) * on;
  }
  return nz(bp(x, t => F(t) * 3, q));
}

/**
 * Vowels by their formants (the resonances of a throat). 1.47.0: five of them instead of three, as a real throat has:
 * the fourth and fifth are what make a voice sound like it comes out of a body and not out of a machine.
 */
const VOWELS = {
  a: [730, 1090, 2440, 3400, 4000], o: [570, 840, 2410, 3300, 3900], u: [300, 870, 2240, 3300, 3800],
  e: [530, 1840, 2480, 3400, 4000], i: [270, 2290, 3010, 3600, 4100],
};
/** 1.47.0: how wide each formant is (Hz, like a real throat's) and how loud. */
const FORMANT_WIDTH = [80, 95, 130, 180, 240];
const FORMANT_LEVEL = [1, 0.6, 0.35, 0.2, 0.12];
const vowelMorph = (from, to, dur, k = 1) => t => {
  const u = Math.pow(Math.min(1, Math.max(0, t / dur)), k);
  return VOWELS[from].map((f, i) => f + (VOWELS[to][i] - f) * u);
};

/**
 * Shapes a buzz into a vowel (a name from VOWELS or a function of time); scale below 1 makes a bigger throat.
 * 1.47.0: all five formants, each as wide as a real one (so low formants are broad and high ones narrow, not all the
 * same sharpness).
 */
function formants(x, vowel, scale = 1) {
  const V = typeof vowel === 'function' ? vowel : () => VOWELS[vowel], SC = fn(scale);
  const out = new Float32Array(x.length);
  for (let k = 0; k < FORMANT_LEVEL.length; k++) {
    const y = bp(x, t => V(t)[k] * SC(t), t => V(t)[k] / FORMANT_WIDTH[k]);
    for (let i = 0; i < x.length; i++) out[i] += y[i] * FORMANT_LEVEL[k];
  }
  return out;
}

/**
 * 1.47.0: the pulse a vocal fold makes, at phase p (0 to 1) of one cycle: the slope of the puff of air it lets through
 * as it opens slowly and snaps shut (a Rosenberg pulse). The snap is what a voice is made of; `open` is how much of
 * the cycle the fold stays open: little (0.4) is a pressed, harsh voice, much (0.8) a soft, breathy one.
 */
function glottis(p, open = 0.6) {
  const rise = open * 0.66, fall = open * 0.34;
  if (p < rise) return 0.5 * Math.PI / rise * Math.sin(Math.PI * p / rise) * (2 * fall / Math.PI);
  if (p < open) return -Math.sin(0.5 * Math.PI * (p - rise) / fall);
  return 0;
}

/** 1.47.0: a voice's raw buzz: glottal pulses at pitch freq (a number or a function of time). */
function folds(dur, freq, open = 0.6, phase = 0) {
  const n = N(dur), out = new Float32Array(n), F = fn(freq);
  let ph = phase;
  for (let i = 0; i < n; i++) {
    out[i] = glottis(ph, open);
    ph += F(i / SR) / SR;
    ph -= Math.floor(ph);
  }
  return out;
}

/**
 * A creature's voice: a buzzing throat at pitch f0 shaped into a vowel, with growl (a fast flutter, per second), rasp,
 * breath and overdrive. Every one is made here; none is a real animal.
 * 1.46.0: it sounds alive instead of like a machine: its pitch drifts at three speeds at once and its loudness
 * shivers, like a real throat; a second throat sings a hair off (a beast is never one clean tone); and `fry` makes
 * every other pulse stronger, which adds a rattle an octave down: the dry, demonic croak of a huge throat.
 * 1.47.0: the buzz comes from vocal folds (glottal pulses, see glottis) instead of a sawtooth, and goes through all
 * five formants: it sounds like breath forced through flesh. `press` is how tightly the folds close: lower is harsher.
 */
function creature(dur, { f0, vowel = 'a', scale = 1, growl = 0, growlDepth = 0.6, jitter = 0.04, breath = 0.25,
  rasp = 0.3, drive: overdrive = 2, fry = 0.35, press = 0.5 }) {
  const n = N(dur), F0 = fn(f0), slow = wander(dur, 2.5), mid = wander(dur, 14), fast = wander(dur, 70), shiver = wander(dur, 22);
  const idx = t => Math.min(n - 1, Math.round(t * SR));
  const at = t => {
    const i = idx(t);
    return 1 + jitter * (0.55 * slow[i] + 0.35 * mid[i] + 0.12 * fast[i]);
  };
  // (the pulses are quieter than a sawtooth: 1.7 times brings them back to the old balance with chest and breath)
  const throat = gain(folds(dur, t => F0(t) * at(t), press, R()), 1.7);
  const second = gain(folds(dur, t => F0(t) * at(t) * 1.011, press + 0.08, R()), 1.7);
  const chest = osc(dur, t => F0(t) * 0.5 * at(t), 1, 'sine');
  const air = noise(dur, 'pink');
  const src = new Float32Array(n);
  let half = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    half += F0(t) * at(t) * 0.5 / SR;
    half -= Math.floor(half);
    const croak = 1 + fry * (half < 0.5 ? 0.6 : -0.6);
    const voiced = (throat[i] + second[i] * 0.55) * croak * (1 + 0.14 * shiver[i]);
    src[i] = voiced + chest[i] * 0.35 + air[i] * breath + air[i] * Math.max(0, voiced) * rasp * 1.6;
  }
  if (growl) {
    const G = fn(growl);
    let ph = 0;
    for (let i = 0; i < n; i++) {
      ph += G(i / SR) / SR;
      src[i] *= 1 - growlDepth * 0.5 * (1 + Math.sin(TAU * ph));
    }
  }
  const y = mix([formants(src, vowel, scale), 0, 1], [lp(src, 380), 0, 0.35]);
  return drive(y, overdrive);
}

/**
 * Many voices singing a vowel together on these notes (each note sung by three slightly different voices).
 * 1.46.0: no even vibrato (that is what made it sound fake): each voice drifts slowly on its own, swells and fades on
 * its own and breathes more, like a choir of the dead in a crypt. A darker vowel and throat by default.
 * 1.47.0: real vocal folds and five formants (see creature).
 */
function choir(dur, freqs, { vowel = 'o', scale = 0.92, attack = 0.5, release = 1, breath = 0.14, vib = 0.004 } = {}) {
  const n = N(dur), src = new Float32Array(n);
  for (const f of freqs) {
    for (const det of [-0.007, 0, 0.006]) {
      const drift = wander(dur, rr(1.2, 2.6)), swellOf = wander(dur, rr(0.6, 1.4));
      // 1.47.0: sung by vocal folds (soft, open ones), not a sawtooth
      const s = folds(dur, t => f * (1 + det) * (1 + vib * drift[Math.min(n - 1, Math.round(t * SR))]), rr(0.62, 0.72), R());
      for (let i = 0; i < n; i++) src[i] += s[i] * 1.7 * (0.75 + 0.25 * swellOf[i]);
    }
  }
  const air = noise(dur, 'pink');
  for (let i = 0; i < n; i++) src[i] += air[i] * breath * freqs.length;
  return nz(gain(lp(formants(src, vowel, scale), 3000), t => Math.min(1, t / attack) * Math.min(1, Math.max(0, (dur - t) / release))));
}

/** A low, warm hum (two saws a hair apart and a sub tone) through a filter that may open or close over time. */
function hum(dur, freq, cutoff, q = 2) {
  const F = fn(freq);
  return nz(lp(mix(
    [osc(dur, F, 1, 'saw'), 0, 0.5],
    [osc(dur, t => F(t) * 1.006, 1, 'saw', { phase: 0.3 }), 0, 0.4],
    [osc(dur, t => F(t) * 0.5, 1, 'sine'), 0, 0.5],
  ), cutoff, q));
}

/** A brass-like note: it blares as it starts, then darkens. 1.46.0: rougher and darker, a war horn more than a trumpet. */
function brass(dur, f, level = 1) {
  const drift = wander(dur, 2), n = N(dur);
  const F = t => f * (1 + 0.003 * drift[Math.min(n - 1, Math.round(t * SR))]);
  const x = mix(
    [osc(dur, F, 1, 'saw', { phase: R() }), 0, 0.55],
    [osc(dur, t => F(t) * 1.005, 1, 'saw', { phase: R() }), 0, 0.45],
    [osc(dur, t => F(t) * 0.5, 1, 'sine'), 0, 0.3]);
  const y = drive(lp(x, t => f * (1.1 + 3.2 * Math.min(1, t / 0.05) * (0.4 + 0.6 * Math.exp(-t / 0.3))), 1.2), 1.6);
  return gain(y, t => level * Math.min(1, t / 0.03) * Math.min(1, Math.max(0, (dur - t) / 0.12)));
}

/**
 * 1.46.0: the horn of doom: a wall of low, rough brass (three players a note, the notes in `steps`, semitones above
 * root) whose sound tears open in a blink and slowly closes, over a sub an octave under it, driven until it growls.
 */
function braam(dur, root, { steps = [0, 7, 12, 13], bright = 1, grit = 2.4, attack = 0.035 } = {}) {
  const layers = [];
  for (const s of steps) {
    const f = root * Math.pow(2, s / 12);
    for (const det of [-0.006, 0, 0.007]) layers.push([osc(dur, f * (1 + det), 1, 'saw', { phase: R() }), 0, 0.3]);
  }
  layers.push([osc(dur, root / 2), 0, 0.9]);
  const cut = t => root * (1.5 + 11 * bright * Math.min(1, t / 0.07) * Math.exp(-t / (dur * 0.33)));
  const shaped = gain(lp(mix(...layers), cut, 1.4), t => Math.min(1, t / attack) * Math.pow(Math.max(0, 1 - t / dur), 1.3));
  return drive(shaped, grit);
}

/**
 * 1.46.0: a dark drone: low tones a hair and a half step apart that beat against each other, through a filter that
 * slowly breathes open and shut, over a rumble. The sound of something huge nearby.
 */
function drone(dur, f, { cutoff = 450, rumble = 0.5 } = {}) {
  const open = wander(dur, 0.7), n = N(dur);
  const tones = mix(
    [osc(dur, f, 1, 'saw', { phase: R() }), 0, 0.45],
    [osc(dur, f * 1.007, 1, 'saw', { phase: R() }), 0, 0.4],
    [osc(dur, f * Math.pow(2, 1 / 12), 1, 'saw', { phase: R() }), 0, 0.2],
    [osc(dur, f / 2), 0, 0.6]);
  const body = lp(tones, t => cutoff * (1 + 0.45 * open[Math.min(n - 1, Math.round(t * SR))]), 1.6);
  return nz(mix([body, 0, 1], [nz(lp(noise(dur, 'brown'), 160)), 0, rumble]));
}

/**
 * 1.46.0: whispers: breath shaped into vowels that keep changing (rate a second), coming and going in syllables, with
 * no voice in them. Nobody is saying anything; it only sounds as if someone is.
 */
function whisper(dur, { rate = 6, scale = 1, level = 1 } = {}) {
  const names = Object.keys(VOWELS), says = [];
  for (let k = 0; k <= Math.ceil(dur * rate) + 1; k++) says.push(VOWELS[pick(names)]);
  const V = t => {
    const u = t * rate, k = Math.min(says.length - 2, Math.floor(u)), s = Math.min(1, u - k), a = says[k], b = says[k + 1];
    return a.map((f, i) => f + (b[i] - f) * s);
  };
  const n = N(dur), syllables = wander(dur, rate * 1.3), L = fn(level), shaped = formants(noise(dur, 'white'), V, scale);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = shaped[i] * Math.pow(Math.max(0, syllables[i]), 1.5) * L(i / SR);
  return nz(hp(out, 350));
}

/**
 * 1.46.0: metal dragged over metal or stone: noise through a few sharp, unevenly spaced resonances that stick and slip
 * (the scrape keeps catching), sliding from one pitch to another.
 */
function scrape(dur, from = 700, to = 500) {
  const n = N(dur), grip = wander(dur, 28), src = noise(dur, 'white'), F = glide(from, to, dur);
  const x = new Float32Array(n);
  for (const [ratio, level] of [[1, 1], [1.47, 0.6], [2.09, 0.35]]) {
    const y = bp(src, t => F(t) * ratio, 22);
    for (let i = 0; i < n; i++) x[i] += y[i] * level;
  }
  for (let i = 0; i < n; i++) x[i] *= Math.pow(0.5 + 0.5 * grip[i], 2);
  return nz(x);
}

/** 1.46.0: a sound turned inside out: its echo played backwards, so it swells up out of nothing and is sucked in. */
const suck = (x, tail = 0.6) => nz(reverse(reverb(x, { room: 0.85, wet: 1, tail })));

/**
 * 1.46.0: a big, old bell: the partials of a real church bell, whose minor third (the "tierce") is what makes a bell
 * sound grave and mournful. f is its strike tone.
 */
function toll(dur, f, ring = 1) {
  const body = partials(dur, f, [[0.5, 0.55, 2.4 * ring, 0.4], [1, 1, 1.7 * ring, 0.7], [1.2, 0.5, 1.2 * ring, 0.9],
    [1.5, 0.3, 0.9 * ring], [2.0, 0.35, 0.7 * ring, 1.3], [2.52, 0.12, 0.4 * ring], [2.68, 0.1, 0.35 * ring], [3.0, 0.08, 0.3 * ring]],
    0.002);
  const strike = mix([nz(bp(burst(0.05, 'white', 0.008), f * 2.5, 1.2)), 0, 0.15], [thump(0.2, f * 0.9, f * 0.5, 0.04), 0, 0.25]);
  return mix([body, 0, 1], [strike, 0, 1]);
}

/**
 * 1.47.0: a sound that moves. dist(t) is how far away it is (metres) at each moment: farther is quieter and duller
 * (the air swallows the highs), and while it moves its pitch bends the way a passing car's does (Doppler), because
 * its sound takes longer or shorter to arrive.
 */
function travel(x, dist) {
  const D = fn(dist), c = 343, d0 = D(0), len = x.length / SR;
  let far = d0;
  for (let t = 0; t <= len + 1; t += 0.01) far = Math.max(far, D(t));
  const n = x.length + N((far - d0) / c + 0.01), out = new Float32Array(n);
  let z = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR, d = Math.max(0.5, D(t)), from = (t - (d - d0) / c) * SR;
    let v = 0;
    if (from >= 0 && from < x.length - 1) {
      const k = Math.floor(from);
      v = x[k] + (x[k + 1] - x[k]) * (from - k);
    }
    const a = Math.exp(-TAU * (16000 / (1 + d / 12)) / SR);
    z = v * (1 - a) + z * a;
    out[i] = z * Math.min(1, 1.5 / d);
  }
  return out;
}

/** 1.47.0: rushing past: closest (miss metres away) `when` seconds in, at speed metres a second. */
const passBy = (x, { speed = 30, miss = 2, when = 0.5 } = {}) => travel(x, t => Math.hypot(miss, speed * (t - when)));

/** 1.47.0: flying off, away from where it was made (a shot, a throw, a launch). */
const away = (x, { speed = 30, from = 1.5 } = {}) => travel(x, t => from + speed * t);

/** 1.47.0: the same sound played a little faster (rate above 1: higher and shorter) or slower. */
function resample(x, rate) {
  const n = Math.max(1, Math.floor((x.length - 1) / rate)), out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = i * rate, k = Math.floor(p), b = k + 1 < x.length ? x[k + 1] : x[k];
    out[i] = x[k] + (b - x[k]) * (p - k);
  }
  return out;
}

function explosion(dur, { size = 1, bright = 1, debris = 1 } = {}) {
  const crack = nz(hp(burst(0.08, 'white', 0.012), 600));
  const body = nz(lp(noise(dur, 'white', hit(0.003, 0.3 * size)), t => 140 + 5200 * bright * Math.exp(-t / (0.08 * size)), 0.8));
  const rumble = nz(lp(noise(dur, 'brown', hit(0.015, 0.55 * size)), 230, 0.7));
  const sub = thump(dur, 95, 30, 0.45 * size, 0.1);
  const bits = crackle(dur * 0.8, t => 110 * debris * Math.exp(-t / 0.4), 700, 5000, t => Math.exp(-t / 0.5));
  const x = mix([crack, 0, 0.5], [body, 0, 1], [rumble, 0, 0.9], [sub, 0, 0.8], [bits, 0.03, 0.25]);
  return reverb(drive(x, 2.2), { room: 0.85, damp: 0.5, wet: 0.2, tail: 1.0 });
}

function thunder(dur, { crack = 1, roll = 1 } = {}) {
  const c = nz(hp(burst(0.25, 'white', 0.05), 1200));
  const bumps = [];
  for (let k = 0, count = ri(4, 6); k < count; k++) bumps.push([rr(0.05, dur * 0.55), rr(0.15, 0.5), rr(0.4, 1)]);
  const E = t => {
    let s = 0.2 * Math.exp(-t / (dur * 0.35));
    for (const [at, tau, a] of bumps) if (t >= at) s += a * Math.exp(-(t - at) / tau) * Math.min(1, (t - at) / 0.04);
    return s;
  };
  const rumble = nz(lp(noise(dur, 'brown', E), t => 180 + 500 * Math.exp(-t / 0.5), 0.7));
  const mid = nz(lp(noise(dur, 'pink', E), 900));
  const x = mix([c, 0, 0.6 * crack], [rumble, 0, 1 * roll], [mid, 0, 0.35]);
  return reverb(drive(x, 1.8), { room: 0.9, damp: 0.6, wet: 0.3, tail: 1.5 });
}

function lightningCrack(dur) {
  return reverb(drive(mix(
    [nz(hp(burst(0.18, 'white', 0.03), 1800)), 0, 1],
    [gain(zap(0.12, 2500, 1800, { q: 1.2, chops: 300 }), hit(0.001, 0.04)), 0, 0.6],
    [crackle(dur * 0.7, t => 300 * Math.exp(-t / 0.25), 2000, 9000, t => Math.exp(-t / 0.3)), 0.02, 0.5],
    [thump(0.6, 95, 38, 0.2, 0.04), 0, 0.7],
  ), 2), { room: 0.8, wet: 0.22, tail: 0.8 });
}

function heartbeat() {
  const beat = (f, level) => mix([thump(0.32, f * 1.7, f, 0.075, 0.02), 0, level], [nz(lp(burst(0.1, 'brown', 0.03), 180)), 0, 0.4 * level]);
  return lp(mix([beat(50, 1), 0], [beat(44, 0.72), 0.19]), 260);
}

function splash(dur, size = 1) {
  return reverb(mix(
    [nz(bp(noise(dur, 'white', hit(0.004, 0.18 * size)), t => 2200 - 1400 * Math.min(1, t / 0.3), 0.7)), 0, 1],
    [nz(lp(noise(dur, 'brown', hit(0.003, 0.08 * size)), 500)), 0, 0.6 * size],
    [bubbles(dur * 0.8, Math.round(26 * size), 350, 1600, 1.4), 0.04, 0.45],
    [nz(bp(noise(dur * 0.6, 'white', hit(0.005, 0.1)), 2200, 0.8)), 0.02, 0.15],
  ), { room: 0.55, wet: 0.16, tail: 0.5 });
}

// ================================================================== the sounds

/** Every sound: its name (the Minecraft sound whose job it does), settings and how to make it. */
const SOUNDS = {};

/**
 * opts: variants (how many takes; the game picks one at random each time), peak (how loud its loudest moment is,
 * up to 1), stream (long sounds the game plays while loading).
 */
function def(key, opts, make) {
  SOUNDS[key] = { opts, make };
}

// ------------------------------------------------ notes: they keep Minecraft's tuning, so the plugin's tunes stay in key

// 1.46.0: a low, plucked string with grit in it, a cello's or a bass's, not a clean synth tone
def('block.note_block.bass', { peak: 0.9, tuned: true }, () => {
  const f = note('F#2');
  return drive(mix(
    [osc(1.0, f, hit(0.004, 0.3)), 0, 1],
    [lp(osc(1.0, f, hit(0.003, 0.25), 'saw', { phase: R() }), t => 200 + 1400 * Math.exp(-t / 0.05), 1.2), 0, 0.5],
    [osc(1.0, f * 2, hit(0.003, 0.12)), 0, 0.3],
    [nz(bp(burst(0.03, 'pink', 0.006), 700, 1)), 0, 0.15],
  ), 1.8);
});

// 1.46.0: the bell, chime, pling and bit stay in F# (the plugin's tunes stay in key) but are deep and grave now: a
// great old bell tolling, a struck bowl, a felted low piano and a hollow knock. Nothing a music box would play.
def('block.note_block.bell', { peak: 0.85, tuned: true }, () => {
  const f = note('F#4');
  return reverb(toll(3.0, f), { room: 0.88, wet: 0.28, tail: 1.6 });
});

def('block.note_block.chime', { peak: 0.8, tuned: true }, () => {
  const f = note('F#4');
  const body = partials(2.8, f, [[0.5, 0.35, 1.4, 0.3], [1, 1, 1.6, 0.6], [1.19, 0.3, 0.9], [2.71, 0.22, 0.45], [5.15, 0.05, 0.15]], 0.004);
  return reverb(mix([body, 0, 1], [thump(0.2, f * 0.8, f * 0.45, 0.04), 0, 0.2]), { room: 0.85, wet: 0.26, tail: 1.3 });
});

def('block.note_block.pling', { peak: 0.85, tuned: true }, () => {
  const f = note('F#3');
  const strings = partials(1.8, f, [[1, 1, 0.7], [2.002, 0.45, 0.45], [3.006, 0.22, 0.3], [4.012, 0.1, 0.18], [0.5, 0.25, 0.8]], 0.003);
  const felt = nz(lp(burst(0.04, 'pink', 0.008), 900));
  return reverb(mix([strings, 0, 1], [felt, 0, 0.15]), { room: 0.7, wet: 0.2, tail: 0.9 });
});

def('block.note_block.bit', { peak: 0.6, tuned: true }, () => {
  const f = note('F#3');
  return mix(
    [osc(0.35, t => f * (1 + 0.5 * Math.exp(-t / 0.008)), hit(0.002, 0.09)), 0, 1],
    [nz(bp(burst(0.03, 'white', 0.004), 900, 1.3)), 0, 0.35],
  );
});

// 1.45.0: a dry, solid tick (a clock's or a ratchet's), not a hi-hat's tiny hiss. 1.46.0: deeper, like old wood or bone.
def('block.note_block.hat', { variants: 2, peak: 0.6 }, () => {
  const knock = nz(bp(burst(0.05, 'white', 0.006), rr(800, 1050), 1.6));
  const body = thump(0.09, 300, 130, 0.022, 0.01);
  return mix([knock, 0, 0.7], [body, 0, 0.7]);
});

// 1.46.0: a war drum: a heavy skin with a boom in it
def('block.note_block.basedrum', { peak: 0.9 }, () => reverb(drive(mix(
  [thump(0.6, 150, 42, 0.2, 0.035), 0, 1],
  [nz(lp(burst(0.12, 'pink', 0.03), 700)), 0, 0.4],
), 2), { room: 0.7, wet: 0.14, tail: 0.5 }));

// ------------------------------------------------ menus

def('ui.button.click', { peak: 0.55 }, () => mix(
  [nz(bp(burst(0.03, 'white', 0.004), 1100, 1.3)), 0, 0.9],
  [thump(0.07, 320, 150, 0.014, 0.01), 0, 0.6],
  [nz(bp(burst(0.03, 'white', 0.003), 1500, 1.6)), 0.04, 0.3],
));

// 1.46.0: horns of doom in D minor and war drums, then one long, dark blast with a choir under it (it was a bright,
// major-key brass fanfare)
def('ui.toast.challenge_complete', { peak: 0.9 }, () => {
  const D = note('D2');
  const layers = [
    [braam(0.45, D, { steps: [0, 7, 12], bright: 0.6 }), 0, 0.6],
    [braam(0.45, D * Math.pow(2, 3 / 12), { steps: [0, 7, 12], bright: 0.7 }), 0.3, 0.6],
    [braam(2.2, D, { steps: [0, 7, 12, 15], bright: 1 }), 0.62, 1],
    [choir(2.0, [note('D3'), note('F3'), note('A3'), note('D#4')], { attack: 0.15, release: 1.2 }), 0.62, 0.35],
  ];
  for (const at of [0, 0.3, 0.62]) layers.push([drive(thump(1.0, 120, 40, 0.35, 0.05), 1.8), at, 0.8]);
  return reverb(mix(...layers), { room: 0.88, wet: 0.28, tail: 1.5 });
});

// ------------------------------------------------ rewards and magic

// 1.45.0: a rising brass chord over a low boom, not a music-box arpeggio. 1.46.0: a minor horn of doom, a war drum and a
// sinking breath, so leveling up sounds like power, not like a prize
def('entity.player.levelup', { peak: 0.85 }, () => {
  const D = note('D2');
  return reverb(mix(
    [braam(1.6, D, { steps: [0, 7, 12, 15], bright: 0.8 }), 0, 0.9],
    [drive(thump(1.2, 110, 38, 0.4, 0.05), 1.8), 0, 0.8],
    [whoosh(0.8, 1800, 250, { q: 1.1, peak: 0.2 }), 0, 0.3],
    [sparkle(1.0, 10, 2500, 6000, 0.08, 1.4), 0.15, 0.12],
  ), { room: 0.85, wet: 0.26, tail: 1.2 });
});

// 1.45.0: a soft, deep "taken in", not a high blip. 1.46.0: a breath drawn in backwards and swallowed: no tone on top
def('entity.experience_orb.pickup', { peak: 0.6 }, () => {
  const breathIn = suck(nz(bp(burst(0.08, 'pink', 0.02), 700, 1.2)), 0.18);
  return mix(
    [breathIn, 0, 0.7],
    [osc(0.35, glide(160, 90, 0.3), hit(0.006, 0.1)), breathIn.length / SR - 0.04, 0.6],
    [thump(0.25, 110, 50, 0.06), breathIn.length / SR - 0.03, 0.4],
  );
});

// 1.45.0: a dark rush up into a deep, ringing chord and a boom (it was a bright little chord and glitter). 1.46.0: the
// chord clashes (a minor second over the root) and whispers trail off behind it. It is a cast sound (Grimoire, the
// roll's "it's yours"), so the boom lands at once: nothing swells up before it.
def('entity.illusioner.cast_spell', { peak: 0.85 }, () => {
  const rush = nz(gain(bp(noise(0.35, 'pink'), glide(250, 1200, 0.3), 1.4), swell(0.35, 0.3, 1.2, 1.5)));
  const chord = ['E2', 'B2', 'F3'].map((n, k) =>
    [partials(1.8, note(n), [[1, 1, 0.9, 0.6], [2.0, 0.35, 0.45], [2.43, 0.2, 0.3]]), 0.02 + k * 0.02, 0.55]);
  return reverb(mix([rush, 0, 0.5], [drive(thump(1.0, 120, 38, 0.35, 0.05), 1.8), 0, 0.8], ...chord,
    [whisper(1.2, { rate: 7, level: t => Math.exp(-t / 0.5) }), 0.05, 0.25]), { room: 0.88, wet: 0.3, tail: 1.3 });
});

// 1.46.0: a deep chant from a throat too big to be human, and whispers around it (it was a rising "ahh" and glitter)
def('entity.evoker.cast_spell', { peak: 0.8 }, () => {
  const d = 1.2;
  const voice = gain(creature(d, { f0: glide(70, 92, 0.9), vowel: vowelMorph('o', 'a', 0.8), scale: 0.72, jitter: 0.03,
    breath: 0.45, rasp: 0.35, drive: 1.8, fry: 0.5 }), swell(d, 0.6, 1.5, 1.5));
  const air = nz(gain(bp(noise(d, 'pink'), glide(400, 1600, 1.0), 2), swell(d, 0.7, 2, 1)));
  return reverb(mix([voice, 0, 0.75], [air, 0, 0.3], [whisper(d, { rate: 8, level: swell(d, 0.5, 1.5, 1.5) }), 0, 0.3]),
    { room: 0.85, wet: 0.3, tail: 1.0 });
});

// 1.46.0: two low tones a half step apart, grinding against each other as they rise, and whispers rising with them
def('entity.evoker.prepare_attack', { peak: 0.8 }, () => {
  const d = 1.4;
  const tones = [0, 0.006, Math.pow(2, 1 / 12) - 1].map(det => [osc(d, t => 82 * Math.pow(2, 1.0 * t / d) * (1 + det), 1, 'saw', { phase: R() }), 0, 0.35]);
  const x = tremolo(lp(mix(...tones), glide(300, 1800, d), 1.8), t => 2 + 4 * t / d, 0.45);
  return reverb(mix([gain(x, swell(d, 0.85, 1.5, 0.6)), 0, 1], [whisper(d, { rate: 9, level: swell(d, 0.85, 2, 0.6) }), 0, 0.3]),
    { room: 0.75, wet: 0.24, tail: 0.8 });
});

// 1.45.0: deep, phasing tones two octaves lower than before, and no fast flutter. 1.46.0: the tones clash (A, B flat,
// E, B flat: half steps and a tritone) instead of making a major chord
def('entity.illusioner.mirror_move', { peak: 0.8 }, () => {
  const d = 0.8;
  const tones = mix(...[110, 116.5, 164.8, 233.1].map((f, k) => [osc(d, f * (1 + 0.004 * k), 1, 'saw', { phase: R() }), 0, 0.2]));
  const body = gain(lp(tones, 1100), swell(d, 0.25, 1, 2));
  return reverb(flange(mix([body, 0, 0.6], [whoosh(d, 1400, 300, { q: 1.2, peak: 0.25 }), 0, 0.8]), { rate: 0.6, feedback: 0.6 }),
    { room: 0.8, wet: 0.28, tail: 0.8 });
});

// 1.45.0: a low, humming spell and a breath of air, not a music box. 1.46.0: in A minor with a clashing B flat, and
// whispers instead of glitter
def('block.enchantment_table.use', { peak: 0.75 }, () => {
  const d = 1.5;
  const glow = gain(mix(...['A2', 'E3', 'C4', 'A#3'].map(n => [osc(d, note(n), 1, 'saw', { phase: R() }), 0, 0.22])), swell(d, 0.3, 1.5, 1.5));
  const air = nz(gain(bp(noise(d, 'pink'), glide(400, 1200, d), 1.4), swell(d, 0.4, 1.5, 1.5)));
  return reverb(mix([lp(glow, 900), 0, 0.7], [air, 0, 0.3], [whisper(d, { rate: 6, level: swell(d, 0.4, 1.5, 1.5) }), 0, 0.3]),
    { room: 0.88, wet: 0.3, tail: 1.0 });
});

// 1.45.0: a snarling, rising rush (it was a thin, high whine)
def('entity.vex.charge', { peak: 0.8 }, () => {
  const d = 0.9;
  const snarl = creature(d, { f0: glide(95, 160, d * 0.8), vowel: vowelMorph('o', 'a', d), scale: 0.7, growl: 18, growlDepth: 0.4,
    jitter: 0.05, breath: 0.45, rasp: 0.55, drive: 2.6, fry: 0.5 });
  const rush = nz(gain(bp(noise(d, 'pink'), glide(300, 1600, d), 1.4), swell(d, 0.7, 1.5, 1.4)));
  // 1.47.0: and it charges right past you
  return reverb(passBy(gain(mix([snarl, 0, 0.65], [rush, 0, 0.55]), swell(d, 0.65, 1.2, 1.5)), { speed: 20, miss: 1.5, when: 0.6 }),
    { room: 0.7, wet: 0.22, tail: 0.6 });
});

// 1.46.0: cheating death: the world is sucked in, a great bell tolls in C minor and the dead sing under it (it was
// bright bells, a major chord and glitter)
def('item.totem.use', { peak: 0.9 }, () => {
  const d = 2.8;
  const inhale = suck(mix(...['C3', 'D#3', 'G3'].map(n => [partials(0.15, note(n), [[1, 1, 0.06], [2, 0.3, 0.03]]), 0, 0.5]),
    [nz(lp(burst(0.15, 'pink', 0.05), 1200)), 0, 0.4]), 0.2);
  const at = inhale.length / SR - 0.03;
  const bells = mix([toll(2.6, note('C3')), 0, 0.7], [toll(2.2, note('G3'), 0.8), 0.05, 0.35]);
  const voices = choir(d - at, [note('C3'), note('D#3'), note('G3'), note('C4')], { attack: 0.12, release: 1.4 });
  return reverb(mix([inhale, 0, 0.6], [bells, at, 0.8], [voices, at, 0.45], [drive(thump(1.2, 110, 36, 0.45, 0.05), 1.8), at, 0.7],
    [sparkle(1.6, 20, 2500, 9000, 0.08, 1.3), at, 0.15]), { room: 0.9, wet: 0.3, tail: 1.5 });
});

// ------------------------------------------------ power: coming on, going off, chosen

// 1.46.0: a power waking up: a low, dark swell that grinds open (two tones a half step apart), whispers rising in it,
// and a blow when it's awake (it was a hum rising into a pulsing shine and glitter)
def('block.beacon.activate', { peak: 0.8 }, () => {
  const d = 2.2;
  const body = gain(hum(d, glide(55, 98, 1.6, 0.8), glide(150, 1800, 1.6), 2.5), env([[0, 0], [0.12, 1], [1.7, 0.8], [d, 0]]));
  const grind = gain(lp(mix([osc(d, glide(110, 196, 1.6, 0.8), 1, 'saw', { phase: R() }), 0, 0.5],
    [osc(d, t => glide(110, 196, 1.6, 0.8)(t) * Math.pow(2, 1 / 12), 1, 'saw', { phase: R() }), 0, 0.4]), 900), env([[0, 0], [0.8, 0.4], [1.6, 1], [d, 0]]));
  return reverb(mix([body, 0, 1], [grind, 0, 0.35], [whisper(1.6, { rate: 7, level: swell(1.6, 0.9, 2, 1) }), 0, 0.25],
    [drive(thump(0.8, 120, 38, 0.3, 0.05), 1.8), 1.55, 0.6]), { room: 0.82, wet: 0.24, tail: 1.0 });
});

// 1.46.0: the power dying: everything sinks and chokes off, with a last breath out (no falling laser tone)
def('block.beacon.deactivate', { peak: 0.8 }, () => {
  const d = 1.9;
  const body = gain(hum(d, glide(110, 38, 1.6, 1.2), glide(1800, 120, 1.7), 2.5), env([[0, 0], [0.03, 1], [1.2, 0.6], [d, 0]]));
  const fall = osc(d, glide(220, 55, 1.2), hit(0.01, 0.35), 'tri');
  const exhale = nz(gain(bp(noise(1.2, 'pink'), glide(1200, 300, 1.2), 1.2), swell(1.2, 0.15, 1, 1.6)));
  return reverb(mix([body, 0, 1], [fall, 0, 0.2], [exhale, 0.1, 0.3]), { room: 0.78, wet: 0.22, tail: 0.8 });
});

// 1.45.0: two octaves lower, with a hit under it: a power going off, not a doorbell. 1.46.0: the two tones clash (E and
// F, a half step) like a horror sting, over a deeper bed
def('block.beacon.power_select', { peak: 0.85 }, () => {
  const d = 1.5;
  const a = fm(d, note('E2'), 2, env([[0, 2.2], [0.4, 0.4]]), hit(0.003, 0.5));
  const b = fm(d, note('F3'), 2, env([[0, 2.0], [0.4, 0.4]]), hit(0.003, 0.6));
  const bed = gain(hum(d, 41.2, 500, 1.5), swell(d, 0.25, 1, 1.5));
  return reverb(mix([a, 0, 0.6], [b, 0.09, 0.45], [bed, 0, 0.5], [drive(thump(0.8, 130, 36, 0.28, 0.05), 1.8), 0, 0.7],
    [whoosh(0.5, 1500, 200, { q: 1, peak: 0.1 }), 0, 0.25]), { room: 0.85, wet: 0.28, tail: 1.0 });
});

// 1.46.0: a dark, breathing drone with whispers deep in it (no high tone on top)
def('block.beacon.ambient', { peak: 0.6 }, () => {
  const d = 3.2;
  return gain(mix([drone(d, 41.2, { cutoff: 320, rumble: 0.6 }), 0, 1], [whisper(d, { rate: 4, scale: 0.9 }), 0, 0.08]),
    env([[0, 0], [0.5, 1], [d - 0.8, 1], [d, 0]]));
});

def('block.conduit.activate', { peak: 0.8 }, () => {
  const d = 2.3;
  const deep = osc(d, glide(41, 82, 1.6), env([[0, 0], [0.3, 1], [1.6, 0.8], [d, 0]]));
  const ring = toll(1.8, note('A2'), 0.8);
  return reverb(mix([deep, 0, 0.9], [bubbles(1.7, 40, 250, 1100), 0.1, 0.35], [ring, 1.0, 0.45],
    [whoosh(1.2, 250, 1600, { q: 1.5, peak: 0.8 }), 0, 0.35]), { room: 0.88, wet: 0.3, tail: 1.2 });
});

def('block.conduit.deactivate', { peak: 0.8 }, () => {
  const d = 2.0;
  const deep = osc(d, glide(110, 50, 1.6), env([[0, 0], [0.05, 1], [d, 0, 0.7]]));
  return reverb(mix([deep, 0, 0.9], [nz(lp(bubbles(1.2, 25, 200, 700), 2000)), 0, 0.3],
    [whoosh(1.2, 2200, 250, { q: 1.5, peak: 0.2 }), 0, 0.35]), { room: 0.85, wet: 0.3, tail: 0.8 });
});

def('block.respawn_anchor.charge', { peak: 0.85 }, () => mix(
  [drive(thump(0.6, 130, 38, 0.2, 0.035), 2), 0, 0.9],
  [gain(zap(0.55, 70, 300), swell(0.55, 0.7, 1.2, 1)), 0.02, 0.45],
  [nz(lp(noise(0.6, 'brown', hit(0.01, 0.2)), 220)), 0, 0.5],
));

def('block.respawn_anchor.deplete', { peak: 0.85 }, () => reverb(mix(
  [osc(1.1, glide(600, 70, 0.9), hit(0.005, 0.35), 'tri'), 0, 0.6],
  [nz(lp(noise(1.1, 'pink', hit(0.005, 0.3)), glide(5000, 200, 0.9), 1.5)), 0, 0.6],
  [thump(0.4, 110, 45, 0.12), 0, 0.5],
), { room: 0.7, wet: 0.2, tail: 0.5 }));

// 1.45.0: Void's cast: reality caving in, a deep drop under a dark ring (it was a bright little bell). 1.46.0: deeper
// still, with whispers scattering out of the hole it leaves
def('block.end_portal_frame.fill', { peak: 0.9 }, () => reverb(mix(
  [drive(thump(1.0, 120, 26, 0.4, 0.05), 2), 0, 1],
  [nz(lp(noise(0.9, 'brown', hit(0.004, 0.35)), 260)), 0, 0.6],
  [fm(1.4, note('C2'), 1.5, env([[0, 3], [0.4, 0.5]]), hit(0.004, 0.5)), 0, 0.45],
  [whoosh(0.6, 1600, 150, { q: 1, peak: 0.1 }), 0, 0.35],
  [whisper(1.0, { rate: 9, level: t => Math.exp(-t / 0.35) }), 0.05, 0.2],
), { room: 0.85, wet: 0.28, tail: 1.1 }));

// 1.46.0: the dead singing in A minor with a clashing F, and whispers instead of glitter
def('block.end_portal.spawn', { peak: 0.9 }, () => {
  const d = 4.5;
  const boom = drive(mix([thump(2.0, 85, 24, 0.9, 0.15), 0, 1], [nz(lp(noise(2.5, 'brown', hit(0.01, 0.8)), 220)), 0, 0.9]), 2);
  const voices = choir(d - 0.3, [note('A1'), note('A2'), note('C3'), note('E3'), note('F3')], { attack: 1.2, release: 1.8 });
  const rise = nz(gain(bp(noise(2.0, 'pink'), glide(200, 2000, 2.0), 2), swell(2.0, 0.85, 2, 1)));
  return reverb(mix([boom, 0, 1], [voices, 0.2, 0.55], [rise, 0.3, 0.25], [whisper(2.4, { rate: 7, level: swell(2.4, 0.4, 1.5, 1.5) }), 1.4, 0.2]),
    { room: 0.92, damp: 0.55, wet: 0.32, tail: 2 });
});

def('block.lodestone.place', { peak: 0.85 }, () => reverb(mix(
  [thump(0.45, 150, 50, 0.12), 0, 0.9],
  [nz(lp(burst(0.15, 'white', 0.03), 1200)), 0, 0.4],
  [metal(0.9, 220, PLATE, 0.4), 0, 0.35],
  [fm(0.4, 550, 1.41, env([[0, 2], [0.2, 0]]), hit(0.002, 0.06)), 0.01, 0.12],
), { room: 0.65, wet: 0.2, tail: 0.6 }));

// ------------------------------------------------ crystal and glass

/**
 * 1.45.0: crystal tones two octaves lower than before. 1.46.0: an octave lower again (C4 to B flat 4) and from a minor
 * scale, so two of them together clash or mourn instead of twinkling.
 */
const CRYSTAL = [261.6, 311.1, 349.2, 392, 415.3, 466.2];

// (the chime when an ability is ready, the climbs) 1.46.0: a dark struck bowl, soft to start (no glassy "ting"), with a
// low breath under it, instead of glass bells
def('block.amethyst_block.chime', { variants: 3, peak: 0.7 }, () => {
  const layers = [];
  for (let k = 0, count = ri(1, 2); k < count; k++) {
    layers.push([partials(1.5, pick(CRYSTAL), [[0.5, 0.45, 0.8, 0.4], [1, 1, 0.6, 0.9], [1.19, 0.2, 0.35], [2.71, 0.08, 0.15]], 0.006),
      k * rr(0.05, 0.09), rr(0.6, 1)]);
  }
  layers.push([thump(0.25, 140, 60, 0.06), 0, 0.3]);
  layers.push([nz(gain(bp(noise(0.5, 'pink'), 500, 1), swell(0.5, 0.2, 1, 2))), 0, 0.12]);
  return reverb(mix(...layers), { room: 0.82, wet: 0.28, tail: 1.0 });
});

def('block.amethyst_block.resonate', { peak: 0.7 }, () => {
  const tone = partials(2.4, 220, [[0.5, 0.5, 1.6, 0.4], [1, 1, 1.1, 1.0], [1.19, 0.3, 0.7], [2.0, 0.25, 0.5, 1.4]], 0.05);
  return reverb(mix([tone, 0, 1], [whisper(1.2, { rate: 5, level: swell(1.2, 0.3, 1.5, 1.5) }), 0.1, 0.12]), { room: 0.88, wet: 0.3, tail: 1.2 });
});

def('block.amethyst_cluster.break', { peak: 0.8 }, () => reverb(mix(
  [nz(bp(burst(0.12, 'white', 0.02), 1400, 0.8)), 0, 0.45],
  [sparkle(0.25, 18, 3000, 9500, 0.035, 2), 0, 0.55],
  [partials(0.9, 329.6, [[1, 1, 0.35], [1.19, 0.4, 0.2], [2.71, 0.25, 0.12]]), 0, 0.35],
  [thump(0.25, 160, 60, 0.06), 0, 0.5],
), { room: 0.7, wet: 0.22, tail: 0.6 }));

def('block.amethyst_cluster.place', { peak: 0.7 }, () => reverb(mix(
  [nz(bp(burst(0.02, 'white', 0.003), 1300, 1)), 0, 0.35],
  [partials(0.8, 330, [[0.5, 0.4, 0.25], [1, 1, 0.18], [1.19, 0.25, 0.1], [2.0, 0.2, 0.08]], 0.003), 0, 0.8],
  [thump(0.15, 150, 70, 0.04), 0, 0.3],
), { room: 0.65, wet: 0.2, tail: 0.5 }));

// 1.46.0: heavier glass: thicker panes, more crunch and weight, less glitter
def('block.glass.break', { variants: 2, peak: 0.85 }, () => reverb(mix(
  [nz(bp(burst(0.15, 'white', 0.025), 1800, 0.7)), 0, 0.55],
  [nz(lp(burst(0.08, 'white', 0.015), 700)), 0, 0.5],
  [thump(0.3, 150, 55, 0.08), 0, 0.6],
  [crackle(0.4, t => 600 * Math.exp(-t / 0.08), 900, 4000, t => Math.exp(-t / 0.12)), 0, 0.5],
  [sparkle(0.5, 12, 1500, 4000, 0.05, 1.5), 0.05, 0.3],
), { room: 0.65, wet: 0.2, tail: 0.6 }));

def('entity.item.break', { variants: 2, peak: 0.8 }, () => mix(
  [nz(bp(burst(0.04, 'white', 0.006), 1500, 1.2)), 0, 0.9],
  [osc(0.1, glide(500, 150, 0.06), hit(0.001, 0.025), 'tri'), 0, 0.5],
  [crackle(0.2, 120, 800, 3500, t => Math.exp(-t / 0.06)), 0.01, 0.35],
));

def('entity.splash_potion.break', { peak: 0.85 }, () => reverb(mix(
  [sparkle(0.25, 14, 2200, 7000, 0.035, 2), 0, 0.35],
  [nz(bp(burst(0.08, 'white', 0.015), 1400, 0.8)), 0, 0.35],
  [nz(bp(noise(0.6, 'white', hit(0.01, 0.15)), glide(1200, 400, 0.4), 0.9)), 0.02, 0.6],
  [bubbles(0.6, 14, 400, 1600, 1.3), 0.05, 0.35],
  [thump(0.25, 150, 65, 0.06), 0, 0.45],
), { room: 0.6, wet: 0.18, tail: 0.5 }));

// 1.45.0: ice cracking and groaning, with a weight under it (it was a high tinkle)
def('entity.player.hurt_freeze', { peak: 0.85 }, () => reverb(mix(
  [crackle(0.4, t => 500 * Math.exp(-t / 0.12), 900, 4500), 0, 0.7],
  [gain(creak(0.5, t => 60 - 40 * t, 380, 6), hit(0.01, 0.2)), 0, 0.5],
  [thump(0.4, 160, 55, 0.12, 0.03), 0, 0.6],
  [nz(bp(noise(0.6, 'white', swell(0.6, 0.15, 1, 2)), 1800, 0.8)), 0, 0.15],
  [creak(0.6, t => 25 + 15 * t, 220, 5), 0.1, 0.25],
), { room: 0.7, wet: 0.24, tail: 0.7 }));

// ------------------------------------------------ blasts and booms

def('entity.generic.explode', { variants: 3, peak: 0.95 }, () => explosion(2.2, { size: rr(0.9, 1.15), bright: rr(0.8, 1.1) }));

def('entity.dragon_fireball.explode', { peak: 0.95 }, () => mix(
  [explosion(1.8, { size: 0.8, bright: 1.2, debris: 0.5 }), 0, 0.9],
  [nz(gain(bp(noise(1.6, 'pink'), t => 250 + 1800 * Math.exp(-t / 0.4), 1.4), hit(0.02, 0.5))), 0, 0.5],
  [sparkle(1.0, 18, 2500, 8000, 0.07, 1.3), 0.05, 0.12],
  [creature(1.0, { f0: glide(80, 55, 1.0), vowel: 'o', scale: 0.6, growl: 26, jitter: 0.06, breath: 0.5, rasp: 0.6, drive: 2.6 }), 0.05, 0.18],
));

def('entity.firework_rocket.blast', { peak: 0.9 }, () => echo(mix(
  [nz(bp(burst(0.12, 'white', 0.018), 1400, 0.5)), 0, 1],
  [thump(0.3, 140, 55, 0.07), 0, 0.6],
), 0.19, 0.3, 0.35, 0.8));

def('entity.firework_rocket.large_blast', { peak: 0.95 }, () => reverb(echo(drive(mix(
  [nz(bp(burst(0.2, 'white', 0.035), 900, 0.5)), 0, 1],
  [thump(0.6, 110, 38, 0.2, 0.05), 0, 0.9],
  [nz(lp(noise(0.8, 'brown', hit(0.005, 0.2)), 400)), 0, 0.5],
), 1.6), 0.24, 0.35, 0.4, 1.2), { room: 0.8, wet: 0.2, tail: 0.8 }));

// 1.45.0: a rocket's roar, without the whistle on top. 1.47.0: and it really climbs away from you
def('entity.firework_rocket.launch', { peak: 0.8 }, () => {
  const d = 1.0;
  const thrust = mix([nz(bp(noise(d, 'pink'), 600, 0.9)), 0, 0.8], [nz(lp(noise(d, 'brown'), 400)), 0, 0.5], [crackle(d, 120, 600, 3000), 0, 0.25]);
  return mix(
    [away(gain(thrust, swell(d, 0.1, 1, 1.3)), { speed: 35 }), 0, 0.9],
    [nz(bp(burst(0.06, 'white', 0.01), 1200, 0.8)), 0, 0.35],
    [thump(0.3, 120, 50, 0.08), 0, 0.4],
  );
});

// 1.46.0: embers raining down and crackling out, lower and drier (no twinkling)
def('entity.firework_rocket.twinkle', { peak: 0.7 }, () => reverb(mix(
  [crackle(1.6, t => 300 * Math.exp(-t / 0.7), 700, 3500, t => Math.exp(-t / 0.8)), 0, 1],
  [sparkle(1.5, 26, 3500, 9000, 0.03), 0, 0.2],
), { room: 0.78, wet: 0.24, tail: 0.8 }));

def('entity.wither.break_block', { peak: 0.95 }, () => reverb(drive(mix(
  [nz(lp(burst(0.5, 'white', 0.09), 3200)), 0, 1],
  [thump(0.8, 120, 40, 0.25, 0.04), 0, 1],
  [crackle(1.0, t => 400 * Math.exp(-t / 0.25), 400, 4000, t => Math.exp(-t / 0.35)), 0.02, 0.6],
  [nz(lp(noise(1.0, 'brown', hit(0.01, 0.35)), 300)), 0, 0.7],
), 2.2), { room: 0.75, wet: 0.2, tail: 0.6 }));

def('entity.warden.sonic_boom', { peak: 0.95 }, () => {
  const d = 2.0;
  const ringdown = fm(d, glide(320, 60, 0.6), 1.41, env([[0, 6], [0.5, 1]]), hit(0.003, 0.45));
  const shock = drive(mix(
    [thump(1.4, 110, 30, 0.5, 0.06), 0, 1],
    [nz(lp(noise(1.2, 'white', hit(0.002, 0.15)), t => 200 + 6000 * Math.exp(-t / 0.05), 0.8)), 0, 0.8],
  ), 2.5);
  return reverb(mix([shock, 0, 1], [ringdown, 0, 0.45], [whoosh(0.6, 5000, 300, { q: 0.8, peak: 0.05 }), 0, 0.35]),
    { room: 0.9, wet: 0.28, tail: 1.4 });
});

def('entity.lightning_bolt.impact', { variants: 2, peak: 0.95 }, () => lightningCrack(1.2));

def('entity.lightning_bolt.thunder', { variants: 2, peak: 0.95 }, () => thunder(rr(3.6, 4.2)));

def('item.trident.thunder', { peak: 0.95 }, () => mix(
  [lightningCrack(1.0), 0, 0.9],
  [thunder(3.0, { crack: 0.5 }), 0.05, 0.8],
));

// ------------------------------------------------ fire, ice, water, slime

// 1.47.0: a whump as it leaves, then a roaring, crackling fireball that really flies away (it was a sweep that stayed
// where it was made)
def('entity.blaze.shoot', { variants: 2, peak: 0.85 }, () => {
  const d = 0.9;
  const roar = mix(
    [nz(gain(bp(noise(d, 'pink'), t => 500 + 250 * Math.sin(TAU * 7 * t), 0.9), swell(d, 0.08, 1, 1.2))), 0, 1],
    [crackle(d, 140, 700, 3500, swell(d, 0.1, 1, 1.5)), 0, 0.35],
    [nz(lp(noise(d, 'brown', swell(d, 0.08, 1, 1.4)), 260)), 0, 0.6]);
  return reverb(mix(
    [nz(lp(noise(0.3, 'pink', hit(0.004, 0.06)), glide(2500, 300, 0.15), 0.8)), 0, 0.8],
    [thump(0.3, 110, 45, 0.08), 0, 0.6],
    [away(roar, { speed: 22 }), 0.02, 0.9],
  ), { room: 0.6, wet: 0.14, tail: 0.5 });
});

def('item.firecharge.use', { peak: 0.85 }, () => {
  const d = 0.8;
  return mix(
    [nz(lp(noise(d, 'pink', env([[0, 0], [0.12, 1, 1.6], [d, 0, 0.5]])), glide(200, 2600, 0.15), 0.8)), 0, 1],
    [crackle(d, t => 200 * Math.exp(-t / 0.3), 1500, 7000, t => Math.exp(-t / 0.3)), 0.05, 0.3],
    [thump(0.3, 110, 55, 0.1), 0.08, 0.4],
  );
});

def('block.fire.extinguish', { variants: 2, peak: 0.7 }, () => {
  const d = 0.9;
  return mix(
    [nz(hp(noise(d, 'white', hit(0.01, 0.22)), glide(1500, 3000, 0.4))), 0, 0.8],
    [nz(bp(noise(d, 'white', hit(0.02, 0.3)), 3500, 1.5)), 0, 0.3],
    [nz(lp(noise(d, 'pink', hit(0.01, 0.2)), 600)), 0, 0.35],
    [crackle(0.4, 140, 900, 4000, t => Math.exp(-t / 0.12)), 0, 0.25],
  );
});

def('entity.player.splash', { variants: 2, peak: 0.85 }, () => splash(1.0, 1));

def('entity.generic.splash', { variants: 2, peak: 0.8 }, () => splash(0.7, 0.6));

// 1.45.0: a deep sonar pulse rolling through water (it was three high chirps)
def('entity.dolphin.play', { peak: 0.8 }, () => {
  const d = 1.2;
  const whomp = fm(d, glide(70, 150, 0.25, 0.7), 0.5, env([[0, 2], [0.4, 0.4]]), hit(0.01, 0.35));
  const sonar = partials(1.0, note('C3'), [[1, 1, 0.4], [1.19, 0.3, 0.25], [2.0, 0.2, 0.15]]);
  const surge = nz(gain(lp(noise(d, 'pink'), glide(300, 1400, 0.5), 1.2), swell(d, 0.3, 1.3, 1.5)));
  return reverb(echo(mix([whomp, 0, 0.8], [sonar, 0.05, 0.4], [surge, 0, 0.45], [bubbles(0.8, 10, 200, 700), 0.1, 0.2]),
    0.22, 0.35, 0.4, 0.8), { room: 0.75, wet: 0.25, tail: 0.7 });
});

// 1.45.0: a deep, swelling bloat (no wobble, no squeak)
def('entity.puffer_fish.blow_up', { peak: 0.85 }, () => mix(
  [osc(0.6, t => 55 + 90 * Math.pow(Math.min(1, t / 0.55), 0.7), swell(0.6, 0.85, 1, 1), 'tri'), 0, 0.8],
  [nz(lp(noise(0.6, 'brown', swell(0.6, 0.85, 1, 2)), 500)), 0, 0.5],
  [bubbles(0.5, 6, 200, 600), 0.05, 0.25],
  [thump(0.3, 140, 60, 0.08), 0.55, 0.5],
));

// 1.45.0: lower, and its throb stays slow instead of rattling
def('entity.guardian.attack', { peak: 0.8 }, () => {
  const d = 1.6;
  const beam = nz(bp(osc(d, glide(70, 300, d, 0.9), 1, 'saw'), glide(250, 1300, d), 3));
  const whine = osc(d, glide(150, 320, d), 1, 'tri');
  return reverb(gain(mix([tremolo(beam, t => 4 + 6 * t / d, 0.4), 0, 0.8], [whine, 0, 0.12]),
    env([[0, 0], [0.1, 0.4], [d - 0.15, 1, 1.5], [d, 0]])), { room: 0.65, wet: 0.22, tail: 0.6 });
});

// 1.45.0: a low, dissonant groan with a blow at the end (it was a high, warbling cluster)
def('entity.elder_guardian.curse', { peak: 0.85 }, () => {
  const d = 1.7;
  const cluster = mix(...[110, 116.5, 155.6, 164.8].map(f => [osc(d, f, 1, 'saw', { phase: R() }), 0, 0.25]));
  const suck = nz(reverse(reverb(nz(hp(burst(0.3, 'white', 0.08), 900)), { room: 0.8, wet: 1, tail: 0.6 })));
  return reverb(mix([gain(lp(cluster, 900), swell(d, 0.4, 1.5, 1.5)), 0, 0.85], [suck, 0, 0.4],
    [thump(0.8, 90, 35, 0.3, 0.05), 0.55, 0.5]), { room: 0.85, wet: 0.3, tail: 0.9 });
});

def('entity.elder_guardian.ambient', { peak: 0.75 }, () => {
  const d = 2.2;
  return reverb(gain(creature(d, { f0: glide(75, 58, d), vowel: vowelMorph('u', 'o', d), scale: 0.8, jitter: 0.015,
    breath: 0.15, rasp: 0.05, drive: 1.2 }), swell(d, 0.4, 1.4, 1.4)), { room: 0.85, wet: 0.35, tail: 1 });
});

// 1.45.0: the slime sounds are heavy, wet hits now (no boing, no wobble)
def('entity.slime.squish', { peak: 0.85 }, () => mix(
  [nz(lp(noise(0.35, 'pink', hit(0.004, 0.08)), glide(1400, 300, 0.2), 1.5)), 0, 1],
  [thump(0.3, 150, 50, 0.08, 0.03), 0, 0.7],
  [nz(bp(noise(0.25, 'pink', hit(0.01, 0.05)), glide(700, 250, 0.15), 2.5)), 0.03, 0.4],
));

def('entity.slime.jump', { peak: 0.85 }, () => mix(
  [thump(0.4, 180, 70, 0.1, 0.04), 0, 0.8],
  [nz(bp(noise(0.3, 'pink', hit(0.003, 0.06)), glide(500, 1100, 0.2), 2)), 0, 0.6],
  [nz(lp(noise(0.3, 'brown', hit(0.005, 0.1)), 400)), 0, 0.4],
));

def('block.slime_block.fall', { peak: 0.85 }, () => mix(
  [nz(lp(noise(0.4, 'pink', hit(0.003, 0.08)), 700)), 0, 1],
  [thump(0.35, 120, 45, 0.09, 0.03), 0, 0.75],
  [nz(bp(noise(0.3, 'pink', hit(0.01, 0.07)), glide(800, 250, 0.2), 3)), 0.02, 0.45],
));

// 1.45.0: a deep, bubbling cauldron (it was high bubbles and a bell)
def('block.brewing_stand.brew', { peak: 0.75 }, () => reverb(mix(
  [nz(lp(bubbles(1.3, 30, 300, 1300), 1500)), 0, 0.8],
  [gain(hum(1.3, 65.4, 400, 2), swell(1.3, 0.3, 1.2, 1.5)), 0, 0.5],
), { room: 0.65, wet: 0.22, tail: 0.6 }));

// ------------------------------------------------ hits, metal and machines

// 1.46.0: a heavy blow on iron, and the iron grinding after it
def('entity.zombie.attack_iron_door', { peak: 0.9 }, () => reverb(mix(
  [metal(0.9, 150, PLATE, 0.35), 0, 0.8],
  [nz(bp(burst(0.06, 'white', 0.01), 1400, 0.7)), 0, 0.6],
  [thump(0.3, 130, 55, 0.07), 0, 0.7],
  [metal(0.6, 330, PLATE, 0.12), 0.02, 0.2],
  [gain(scrape(0.5, 520, 380), swell(0.5, 0.2, 1, 1.5)), 0.05, 0.15],
), { room: 0.7, wet: 0.2, tail: 0.6 }));

def('block.anvil.land', { peak: 0.95 }, () => reverb(mix(
  [metal(1.4, 430, [1, 1.47, 2.09, 2.56, 3.73, 4.6], 0.7), 0, 0.8],
  [thump(0.5, 110, 45, 0.15, 0.03), 0, 1],
  [nz(bp(burst(0.08, 'white', 0.012), 2500, 0.6)), 0, 0.5],
), { room: 0.6, wet: 0.18, tail: 0.6 }));

def('block.anvil.use', { peak: 0.85 }, () => reverb(mix(
  [metal(0.9, 520, [1, 1.53, 2.31, 3.17], 0.35), 0, 0.8],
  [nz(bp(burst(0.03, 'white', 0.005), 2200, 0.8)), 0, 0.45],
  [metal(0.6, 390, [1, 1.53, 2.31], 0.15), 0.09, 0.45],
  [thump(0.25, 170, 80, 0.05), 0.09, 0.5],
), { room: 0.6, wet: 0.18, tail: 0.6 }));

def('block.iron_door.close', { peak: 0.9 }, () => reverb(mix(
  [thump(0.4, 150, 70, 0.09), 0, 1],
  [metal(0.6, 240, PLATE, 0.14), 0, 0.5],
  [nz(lp(burst(0.12, 'white', 0.025), 2000)), 0, 0.4],
  [metal(0.3, 520, [1, 2.32], 0.05), 0.07, 0.2],
), { room: 0.6, wet: 0.15, tail: 0.4 }));

def('entity.iron_golem.attack', { peak: 0.9 }, () => drive(mix(
  [whoosh(0.12, 500, 1500, { q: 1, peak: 0.9 }), 0, 0.4],
  [thump(0.5, 130, 48, 0.13, 0.03), 0.1, 1],
  [nz(lp(burst(0.2, 'white', 0.04), 900)), 0.1, 0.5],
), 1.8));

def('entity.ravager.attack', { peak: 0.9 }, () => drive(mix(
  [thump(0.4, 120, 55, 0.1), 0, 0.9],
  [crackle(0.25, 900, 500, 3500, t => Math.exp(-t / 0.07)), 0, 0.7],
  [creature(0.25, { f0: 75, vowel: 'o', scale: 0.7, growl: 30, drive: 2 }), 0, 0.3],
), 1.8));

def('block.piston.extend', { peak: 0.8 }, () => mix(
  [whoosh(0.18, 400, 1100, { q: 1.1, peak: 0.6 }), 0, 0.5],
  [nz(bp(burst(0.03, 'white', 0.005), 1500, 1)), 0.12, 0.7],
  [thump(0.3, 170, 70, 0.07), 0.12, 0.7],
));

// 1.47.0: a heavy thunk, and what it fired hissing away
def('block.dispenser.launch', { peak: 0.8 }, () => mix(
  [nz(bp(burst(0.02, 'white', 0.003), 1300, 1.2)), 0, 0.6],
  [away(nz(bp(noise(0.4, 'pink', swell(0.4, 0.05, 1, 1.3)), 800, 1.2)), { speed: 35 }), 0.01, 0.7],
  [thump(0.3, 140, 55, 0.07), 0, 0.7],
));

def('item.shield.block', { peak: 0.85 }, () => mix(
  [thump(0.3, 160, 80, 0.07), 0, 0.9],
  [nz(bp(burst(0.05, 'white', 0.008), 1400, 0.9)), 0, 0.6],
  [metal(0.6, 420, PLATE, 0.16), 0, 0.35],
));

// 1.45.0: a heavier, lower cut through the air
def('entity.player.attack.sweep', { variants: 3, peak: 0.8 }, () => {
  const d = rr(0.32, 0.4), top = rr(1600, 2200);
  const f = t => {
    const u = t / d;
    return u < 0.4 ? 400 * Math.pow(top / 400, u / 0.4) : top * Math.pow(700 / top, Math.min(1, (u - 0.4) / 0.6));
  };
  return mix([nz(gain(bp(noise(d, 'pink'), f, 1.8), swell(d, 0.4, 1.4, 1.6))), 0, 1],
    [nz(gain(lp(noise(d, 'brown'), 350), swell(d, 0.4, 1.4, 1.6))), 0, 0.35]);
});

def('item.trident.hit', { peak: 0.85 }, () => reverb(mix(
  [nz(hp(burst(0.03, 'white', 0.004), 1400)), 0, 0.7],
  [metal(0.7, 650, [1, 1.58, 2.24, 3.1], 0.2), 0, 0.5],
  [thump(0.25, 190, 80, 0.06), 0, 0.6],
), { room: 0.55, wet: 0.15, tail: 0.4 }));

def('item.trident.riptide_1', { peak: 0.85 }, () => {
  const d = 1.3;
  const rush = nz(tremolo(bp(noise(d, 'pink'), t => 600 + 1800 * Math.sin(Math.PI * t / d), 0.9), t => 9 + 6 * t, 0.55));
  const spray = nz(hp(noise(d, 'white', swell(d, 0.3, 1.2, 1.5)), 3500));
  const tone = osc(d, glide(150, 450, d), swell(d, 0.5, 1.5, 1.5), 'tri');
  return reverb(mix([gain(rush, swell(d, 0.3, 1, 1.4)), 0, 0.9], [spray, 0, 0.15], [tone, 0, 0.12]), { room: 0.7, wet: 0.2, tail: 0.6 });
});

// 1.46.0: it comes back out of the dark with a heavy metal ring, not a bright bell and glitter. 1.47.0: you hear it
// coming from far off, getting nearer
def('item.trident.return', { peak: 0.8 }, () => {
  const d = 0.9;
  const coming = travel(nz(gain(bp(noise(0.7, 'pink'), 800, 0.9), swell(0.7, 0.9, 1.2, 1))), t => Math.max(1.2, 22 * (0.62 - t)));
  return reverb(mix(
    [coming, 0, 0.9],
    [metal(1.0, 220, [1, 1.58, 2.24, 3.1], 0.35), d * 0.72, 0.3],
    [thump(0.3, 150, 60, 0.08), d * 0.72, 0.4],
  ), { room: 0.7, wet: 0.22, tail: 0.7 });
});

def('entity.arrow.hit', { variants: 2, peak: 0.8 }, () => mix(
  [nz(bp(burst(0.04, 'white', 0.007), rr(800, 1100), 1)), 0, 0.8],
  [thump(0.2, 240, 140, 0.04), 0, 0.7],
));

// 1.47.0: the string's thrum, and the shaft hissing off into the distance
def('entity.arrow.shoot', { peak: 0.75 }, () => mix(
  [fm(0.35, 150, 1, env([[0, 3], [0.1, 0.3]]), hit(0.001, 0.08)), 0, 0.5],
  [away(nz(bp(noise(0.5, 'pink', swell(0.5, 0.05, 1, 1.2)), 900, 1.6)), { speed: 45 }), 0.01, 0.8],
));

def('entity.evoker_fangs.attack', { peak: 0.85 }, () => mix(
  [nz(bp(burst(0.03, 'white', 0.004), 1200, 1.2)), 0, 0.9],
  [nz(bp(burst(0.03, 'white', 0.004), 1500, 1.2)), 0.07, 0.8],
  [crackle(0.3, 500, 600, 3000, t => Math.exp(-t / 0.08)), 0.07, 0.5],
  [thump(0.3, 150, 70, 0.06), 0.07, 0.6],
));

def('entity.phantom.bite', { peak: 0.85 }, () => mix(
  [crackle(0.2, 900, 500, 2500, t => Math.exp(-t / 0.05)), 0, 0.8],
  [nz(bp(burst(0.03, 'white', 0.005), 1300, 1)), 0, 0.5],
  [fm(0.15, glide(520, 320, 0.12), 1.5, 2, hit(0.003, 0.04)), 0.01, 0.3],
  [thump(0.2, 160, 70, 0.05), 0, 0.5],
));

// 1.45.0: a sharp stab with weight behind it (it was a thin, high zip)
def('entity.bee.sting', { peak: 0.8 }, () => mix(
  [fm(0.12, glide(900, 400, 0.08), 0.5, 3, hit(0.001, 0.035)), 0, 0.5],
  [nz(bp(burst(0.03, 'white', 0.004), 1800, 1.2)), 0, 0.5],
  [thump(0.15, 180, 90, 0.03), 0, 0.5],
));

def('entity.enderman.teleport', { variants: 2, peak: 0.8 }, () => {
  const d = 0.75, top = rr(700, 900);
  const sweep = t => (t < 0.07 ? 130 * Math.pow(top / 130, t / 0.07) : top * Math.pow(90 / top, Math.min(1, (t - 0.07) / 0.5)));
  const warp = fm(d, sweep, 0.5, env([[0, 3], [0.6, 0.6]]), env([[0, 0], [0.02, 1], [0.25, 0.7], [d, 0, 0.6]]));
  const air = nz(gain(bp(noise(d), t => sweep(t) * 2, 2), env([[0, 0], [0.05, 1], [d, 0, 0.5]])));
  return reverb(flange(mix([warp, 0, 0.7], [air, 0, 0.5]), { base: 0.0025, depth: 0.0018, rate: 3, feedback: 0.6 }),
    { room: 0.6, wet: 0.2, tail: 0.5 });
});

// ------------------------------------------------ creatures (all made up: throats, not recordings)

def('entity.ender_dragon.growl', { peak: 0.9 }, () => {
  const d = 2.6;
  const voice = creature(d, { f0: env([[0, 62], [0.6, 92, 0.7], [1.6, 84], [d, 55]]), vowel: vowelMorph('o', 'a', 1.2), scale: 0.62,
    growl: 31, growlDepth: 0.5, jitter: 0.05, breath: 0.35, rasp: 0.5, drive: 3 });
  return reverb(gain(voice, env([[0, 0], [0.15, 1, 0.7], [1.8, 0.85], [d, 0, 0.7]])), { room: 0.85, wet: 0.3, tail: 1.2 });
});

def('entity.ender_dragon.flap', { peak: 0.85 }, () => mix(
  [nz(lp(noise(0.7, 'pink', env([[0, 0], [0.08, 1, 0.6], [0.6, 0, 0.6]])), t => 250 + 700 * Math.sin(Math.PI * Math.min(1, t / 0.5)), 0.8)), 0, 1],
  [thump(0.3, 70, 40, 0.1), 0.06, 0.45],
));

def('entity.ender_dragon.shoot', { peak: 0.9 }, () => {
  const d = 1.1;
  return reverb(mix(
    [gain(creature(0.5, { f0: glide(85, 70, 0.5), vowel: 'a', scale: 0.65, growl: 28, jitter: 0.06, breath: 0.4, rasp: 0.6, drive: 3 }),
      hit(0.02, 0.18)), 0, 0.7],
    // 1.47.0: the fire it breathes rolls away from it (it was a bright hiss rising in place)
    [away(nz(gain(bp(noise(d, 'pink'), glide(1200, 600, d), 0.8), swell(d, 0.15, 1, 1.4))), { speed: 18 }), 0.05, 0.6],
    [away(crackle(d, 160, 600, 3000, swell(d, 0.2, 1, 1.5)), { speed: 18 }), 0.05, 0.3],
  ), { room: 0.75, wet: 0.22, tail: 0.6 });
});

def('entity.warden.heartbeat', { peak: 0.95 }, () => heartbeat());

def('entity.warden.roar', { peak: 0.9 }, () => {
  const d = 2.6;
  const voice = creature(d, { f0: env([[0, 40], [0.5, 66, 0.6], [1.8, 58], [d, 36]]), vowel: vowelMorph('u', 'a', 0.9), scale: 0.48,
    growl: 24, growlDepth: 0.6, jitter: 0.06, breath: 0.3, rasp: 0.7, drive: 3.5 });
  return reverb(gain(voice, env([[0, 0], [0.25, 1, 0.8], [1.9, 0.9], [d, 0, 0.6]])), { room: 0.85, wet: 0.3, tail: 1.2 });
});

def('entity.wither.spawn', { peak: 0.95 }, () => {
  const d = 4.6;
  const boom = drive(mix([thump(2.5, 75, 26, 1.1, 0.12), 0, 1], [nz(lp(noise(3, 'brown', hit(0.01, 1.0)), 240)), 0, 1],
    [nz(hp(burst(0.15, 'white', 0.02), 900)), 0, 0.3]), 2.2);
  const dark = choir(d - 0.4, [note('D2'), note('A2'), note('D3'), note('F3'), note('G#3')], { vowel: 'o', scale: 0.85, attack: 0.9, release: 2 });
  const scream = gain(creature(2.4, { f0: glide(140, 95, 2.4), vowel: vowelMorph('a', 'u', 2.4), scale: 0.9, growl: 17, jitter: 0.03,
    breath: 0.5, rasp: 0.4, drive: 2.2 }), swell(2.4, 0.3, 1.5, 1.2));
  return reverb(mix([boom, 0, 1], [dark, 0.15, 0.5], [scream, 0.25, 0.3]), { room: 0.92, damp: 0.5, wet: 0.32, tail: 2 });
});

// 1.47.0: the blast, then a moaning skull that flies away from you (no bright hiss on top)
def('entity.wither.shoot', { peak: 0.85 }, () => {
  const d = 0.7;
  const howl = gain(creature(0.9, { f0: glide(120, 85, 0.9), vowel: vowelMorph('o', 'u', 0.9), scale: 0.8, jitter: 0.05, breath: 0.6,
    rasp: 0.5, drive: 2, press: 0.45 }), swell(0.9, 0.1, 1, 1.4));
  return mix(
    [drive(osc(d, glide(160, 70, 0.4), hit(0.005, 0.15), 'saw'), 2.5), 0, 0.45],
    [nz(gain(lp(noise(d, 'pink'), glide(2500, 300, 0.5), 1.2), hit(0.005, 0.18))), 0, 0.8],
    [away(howl, { speed: 20 }), 0.03, 0.35],
  );
});

def('entity.ravager.roar', { peak: 0.9 }, () => {
  const d = 1.6;
  return reverb(gain(creature(d, { f0: env([[0, 85], [0.35, 128, 0.7], [1.0, 115], [d, 80]]), vowel: vowelMorph('o', 'a', 0.6), scale: 0.72,
    growl: 33, growlDepth: 0.55, jitter: 0.05, breath: 0.35, rasp: 0.55, drive: 2.6 }), env([[0, 0], [0.1, 1, 0.7], [1.1, 0.85], [d, 0, 0.6]])),
    { room: 0.7, wet: 0.22, tail: 0.8 });
});

def('entity.wolf.growl', { peak: 0.85 }, () => {
  const d = 1.3;
  return lp(gain(creature(d, { f0: t => 92 + 8 * Math.sin(TAU * 1.7 * t), vowel: 'u', scale: 0.85, growl: 27, growlDepth: 0.85, jitter: 0.07,
    breath: 0.4, rasp: 0.6, drive: 2.0 }), swell(d, 0.25, 1, 1.2)), 1800);
});

def('entity.hoglin.angry', { peak: 0.85 }, () => {
  const grunt = len => gain(creature(len, { f0: glide(95, 70, len), vowel: 'o', scale: 0.72, growl: 28, growlDepth: 0.5, jitter: 0.08,
    breath: 0.6, rasp: 0.6, drive: 2.2 }), hit(0.01, len / 2.6));
  const snort = len => nz(bp(noise(len, 'pink', hit(0.005, len / 3)), 700, 1.5));
  return mix([grunt(0.32), 0, 0.8], [snort(0.15), 0.02, 0.35], [grunt(0.38), 0.36, 0.9], [snort(0.18), 0.37, 0.4]);
});

def('entity.polar_bear.warning', { peak: 0.9 }, () => {
  const d = 1.1;
  return reverb(gain(creature(d, { f0: env([[0, 90], [0.3, 125, 0.7], [d, 82]]), vowel: vowelMorph('o', 'a', 0.5), scale: 0.78,
    growl: 26, growlDepth: 0.4, jitter: 0.04, breath: 0.3, rasp: 0.5, drive: 2.4 }), env([[0, 0], [0.08, 1], [0.7, 0.85], [d, 0, 0.6]])),
    { room: 0.65, wet: 0.2, tail: 0.7 });
});

// 1.45.0: one big beat of wings, without the flutter
def('entity.phantom.flap', { peak: 0.85 }, () => mix(
  [nz(lp(noise(0.5, 'pink', env([[0, 0], [0.06, 1, 0.6], [0.45, 0, 0.6]])), t => 250 + 450 * Math.sin(Math.PI * Math.min(1, t / 0.4)), 0.9)), 0, 1],
  [thump(0.3, 80, 40, 0.08), 0.04, 0.4],
));

// 1.47.0: something big really rushes past your head: it comes, it's beside you, its pitch drops as it goes
def('entity.phantom.swoop', { peak: 0.8 }, () => {
  const d = 1.2;
  const body = mix(
    [nz(bp(noise(d, 'pink'), 700, 0.7)), 0, 0.8],
    [nz(lp(noise(d, 'brown'), 300)), 0, 0.5],
    [osc(d, 140, 1, 'tri'), 0, 0.08]);
  return reverb(passBy(gain(body, swell(d, 0.5, 1.2, 1.2)), { speed: 26, miss: 2.5, when: 0.55 }), { room: 0.7, wet: 0.22, tail: 0.6 });
});

// 1.45.0: still a shriek, but a deep, slow-pulsing one (it was high and rattling)
def('block.sculk_shrieker.shriek', { peak: 0.8 }, () => {
  const d = 1.6;
  const v = creature(d, { f0: t => (280 + 140 * Math.min(1, t / 0.4)) * (1 + 0.015 * Math.sin(TAU * 3 * t)), vowel: 'a', scale: 0.95,
    jitter: 0.02, breath: 0.4, rasp: 0.35, drive: 1.8 });
  const ring = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) ring[i] = v[i] * Math.sin(TAU * 11 * i / SR);
  return reverb(gain(mix([v, 0, 0.6], [ring, 0, 0.5]), env([[0, 0], [0.12, 1, 0.7], [1.1, 0.8], [d, 0, 0.6]])),
    { room: 0.85, wet: 0.35, tail: 1 });
});

// 1.45.0: a dark, quick slash of air with a low ring (it was a high, bright flick)
def('entity.allay.item_thrown', { peak: 0.75 }, () => mix(
  // 1.47.0: thrown, and flying off
  [away(whoosh(0.4, 900, 700, { q: 1.2, peak: 0.15 }), { speed: 30 }), 0, 0.8],
  [metal(0.4, 330, [1, 1.58, 2.24], 0.12), 0.12, 0.25],
  [thump(0.15, 150, 80, 0.03), 0.12, 0.3],
));

// 1.45.0: a ghostly, falling wail with a blow (it was a squeak). 1.46.0: a real moan from a throat, lower, not a tone
def('entity.allay.hurt', { peak: 0.75 }, () => reverb(mix(
  [gain(creature(0.6, { f0: glide(230, 130, 0.5), vowel: vowelMorph('o', 'u', 0.5), scale: 0.95, jitter: 0.03, breath: 0.6,
    rasp: 0.2, drive: 1.4, fry: 0.2 }), swell(0.6, 0.15, 1, 1.5)), 0, 0.6],
  [nz(bp(noise(0.45, 'pink', swell(0.45, 0.15, 1, 2)), glide(1100, 400, 0.4), 1.5)), 0, 0.35],
  [thump(0.25, 150, 60, 0.06), 0, 0.5],
), { room: 0.75, wet: 0.28, tail: 0.7 }));

// 1.45.0: an angry swarm, lower and darker
def('entity.bee.loop_aggressive', { peak: 0.75 }, () => {
  const d = 1.6;
  const buzz = osc(d, t => 140 * (1 + 0.025 * Math.sin(TAU * 5 * t) + 0.01 * Math.sin(TAU * 9.3 * t)), 1, 'saw');
  const twin = osc(d, t => 147 * (1 + 0.02 * Math.sin(TAU * 4.3 * t)), 1, 'saw', { phase: 0.4 });
  return gain(tremolo(nz(bp(mix([buzz, 0, 0.6], [twin, 0, 0.5]), 600, 1.1)), 20, 0.25), env([[0, 0], [0.15, 1], [d - 0.3, 1], [d, 0]]));
});

def('entity.breeze.wind_burst', { peak: 0.85 }, () => {
  const d = 0.9;
  return mix(
    [nz(lp(noise(d, 'pink', env([[0, 0], [0.04, 1, 0.5], [d, 0, 0.6]])), t => 300 + 3200 * Math.exp(-t / 0.18), 0.7)), 0, 1],
    [thump(0.3, 90, 45, 0.08), 0, 0.35],
    [whoosh(d, 2500, 600, { q: 1.2, peak: 0.15 }), 0.03, 0.45],
  );
});

// ------------------------------------------------ small things

def('entity.fishing_bobber.throw', { peak: 0.7 }, () => mix(
  [whoosh(0.3, 700, 2200, { q: 1.6, peak: 0.6 }), 0, 0.9],
  [nz(lp(noise(0.3, 'brown', swell(0.3, 0.5, 1.5, 1.5)), 350)), 0, 0.3],
));

def('entity.fishing_bobber.retrieve', { peak: 0.7 }, () => mix(
  [crackle(0.45, 70, 1000, 4000), 0, 0.5],
  [whoosh(0.45, 500, 1500, { q: 1.6, peak: 0.7 }), 0, 0.6],
));

def('item.lead.tied', { peak: 0.75 }, () => mix(
  [gain(creak(0.25, t => 40 + 80 * t, 500, 5), swell(0.25, 0.5, 1, 1)), 0, 0.8],
  [nz(bp(burst(0.02, 'white', 0.003), 1600, 1.3)), 0.22, 0.5],
  [thump(0.15, 160, 80, 0.03), 0.22, 0.4],
));

def('item.lead.break', { peak: 0.8 }, () => mix(
  [nz(bp(burst(0.02, 'white', 0.003), 1500, 1)), 0, 1],
  [crackle(0.15, 400, 800, 3000, t => Math.exp(-t / 0.04)), 0.005, 0.45],
  [whoosh(0.3, 1400, 450, { q: 1.4, peak: 0.1 }), 0.01, 0.4],
  [thump(0.2, 170, 70, 0.05), 0, 0.45],
));

// 1.45.0: the clicks are lower and more solid (the reel's lever, the roll)
def('block.tripwire.attach', { peak: 0.7 }, () => mix(
  [fm(0.35, 260, 1, env([[0, 2], [0.1, 0.2]]), hit(0.001, 0.08)), 0, 0.6],
  [nz(bp(burst(0.02, 'white', 0.002), 1600, 1.5)), 0, 0.45],
));

def('block.tripwire.click_on', { peak: 0.65 }, () => mix(
  [nz(bp(burst(0.015, 'white', 0.002), 1600, 1.5)), 0, 0.8],
  [thump(0.06, 600, 280, 0.012, 0.01), 0, 0.5],
));

def('block.tripwire.click_off', { peak: 0.65 }, () => mix(
  [nz(bp(burst(0.015, 'white', 0.002), 1200, 1.5)), 0, 0.8],
  [thump(0.06, 420, 200, 0.012, 0.01), 0, 0.5],
));

// 1.45.0: a card or page flicking: a lower, papery flutter (dealing the Cards of Fate)
def('item.book.page_turn', { peak: 0.65 }, () => {
  const d = 0.4;
  const flutter = env([[0, 0], [0.03, 0.6], [0.06, 0.3], [0.1, 1], [0.14, 0.5], [0.2, 0.8], [0.3, 0.2], [d, 0]]);
  return gain(hp(bp(noise(d, 'pink'), t => 1700 + 800 * Math.sin(TAU * 3 * t), 0.8), 600), flutter);
});

def('block.chest.locked', { peak: 0.75 }, () => mix(
  [metal(0.2, 700, [1, 1.58, 2.31], 0.04), 0, 0.7],
  [nz(bp(burst(0.02, 'white', 0.003), 1500, 1.2)), 0, 0.5],
  [metal(0.2, 640, [1, 1.58, 2.31], 0.04), 0.075, 0.6],
  [nz(bp(burst(0.02, 'white', 0.003), 1400, 1.2)), 0.075, 0.45],
  [thump(0.15, 170, 90, 0.03), 0.075, 0.5],
));

// 1.46.0: a great funeral bell, a fifth lower than before
def('block.bell.resonate', { peak: 0.9 }, () => reverb(toll(3.6, 220, 1.2), { room: 0.9, wet: 0.28, tail: 1.8 }));

def('entity.player.hurt_sweet_berry_bush', { peak: 0.75 }, () => {
  const layers = [];
  // 1.45.0: thorns tearing, lower and with a blow under them (it was a fizz of tiny scratches)
  for (let k = 0; k < 5; k++) {
    layers.push([nz(bp(noise(0.08, 'white', hit(0.003, rr(0.012, 0.03))), rr(900, 2200), 1.3)), rr(0, 0.25), rr(0.4, 1)]);
  }
  layers.push([nz(hp(noise(0.35, 'white', swell(0.35, 0.2, 1, 2)), 1500)), 0, 0.2]);
  layers.push([thump(0.25, 160, 65, 0.06), 0, 0.6]);
  return mix(...layers);
});

// 1.45.0: creaking, growing wood ending in a dull knock (no boing)
def('block.chorus_flower.grow', { peak: 0.8 }, () => {
  const d = 0.9;
  return reverb(mix(
    [gain(creak(d, t => 28 + 22 * Math.sin(TAU * 1.3 * t), 450, 5), swell(d, 0.6, 1.3, 1.2)), 0, 0.7],
    [thump(0.2, 160, 75, 0.05), d * 0.7, 0.5],
    [bubbles(0.4, 5, 500, 1200), d * 0.55, 0.2],
  ), { room: 0.6, wet: 0.18, tail: 0.5 });
});

def('block.fungus.place', { peak: 0.75 }, () => mix(
  [nz(lp(noise(0.25, 'pink', hit(0.004, 0.05)), 1200)), 0, 0.8],
  [osc(0.2, glide(200, 110, 0.12), hit(0.003, 0.05)), 0, 0.5],
));

def('block.fungus.break', { peak: 0.75 }, () => mix(
  [nz(bp(noise(0.25, 'pink', hit(0.003, 0.04)), 900, 1.2)), 0, 0.9],
  [crackle(0.15, 300, 500, 2500, t => Math.exp(-t / 0.05)), 0, 0.45],
));

def('block.sand.break', { peak: 0.75 }, () => mix(
  [crackle(0.55, t => 1800 * Math.exp(-t / 0.13), 600, 3000, t => Math.exp(-t / 0.16)), 0, 1],
  [nz(lp(noise(0.4, 'pink', hit(0.004, 0.09)), 1200)), 0, 0.45],
  [thump(0.25, 140, 60, 0.06), 0, 0.4],
));

/**
 * 1.47.0: the sounds the powers' abilities make on every cast and every hit (the cast and impact sounds of the themes
 * in Power.java). Hearing the very same sound again and again is what gives a made sound away, so each of these has
 * at least three takes: the game picks one at random every time, and each take is a little lower or higher
 * (TAKE_PITCH) on top of its own randomness. Add a new theme sound here too.
 */
const ABILITY_SOUNDS = [
  'block.amethyst_block.chime', 'block.amethyst_block.resonate', 'block.amethyst_cluster.break', 'block.amethyst_cluster.place',
  'block.anvil.land', 'block.anvil.use', 'block.beacon.activate', 'block.beacon.deactivate', 'block.beacon.power_select',
  'block.bell.resonate', 'block.brewing_stand.brew', 'block.chorus_flower.grow', 'block.conduit.activate',
  'block.conduit.deactivate', 'block.dispenser.launch', 'block.enchantment_table.use', 'block.end_portal_frame.fill',
  'block.fungus.break', 'block.fungus.place', 'block.glass.break', 'block.lodestone.place', 'block.piston.extend',
  'block.respawn_anchor.charge', 'block.respawn_anchor.deplete', 'block.sand.break', 'block.sculk_shrieker.shriek',
  'block.slime_block.fall', 'entity.allay.hurt', 'entity.allay.item_thrown', 'entity.arrow.hit', 'entity.bee.loop_aggressive',
  'entity.bee.sting', 'entity.blaze.shoot', 'entity.breeze.wind_burst', 'entity.dolphin.play', 'entity.elder_guardian.ambient',
  'entity.elder_guardian.curse', 'entity.ender_dragon.flap', 'entity.ender_dragon.growl', 'entity.ender_dragon.shoot',
  'entity.evoker_fangs.attack', 'entity.generic.explode', 'entity.generic.splash', 'entity.guardian.attack',
  'entity.hoglin.angry', 'entity.illusioner.cast_spell', 'entity.illusioner.mirror_move', 'entity.iron_golem.attack',
  'entity.lightning_bolt.impact', 'entity.lightning_bolt.thunder', 'entity.phantom.bite', 'entity.phantom.flap',
  'entity.phantom.swoop', 'entity.player.attack.sweep', 'entity.player.hurt_freeze', 'entity.player.hurt_sweet_berry_bush',
  'entity.polar_bear.warning', 'entity.puffer_fish.blow_up', 'entity.ravager.attack', 'entity.ravager.roar',
  'entity.slime.jump', 'entity.slime.squish', 'entity.splash_potion.break', 'entity.vex.charge', 'entity.warden.heartbeat',
  'entity.warden.roar', 'entity.warden.sonic_boom', 'entity.wither.break_block', 'entity.wither.shoot', 'entity.wolf.growl',
  'entity.zombie.attack_iron_door', 'item.firecharge.use', 'item.lead.break', 'item.lead.tied', 'item.trident.hit',
  'item.trident.thunder',
];
for (const key of ABILITY_SOUNDS) {
  const s = SOUNDS[key];
  if (!s) throw new Error('ABILITY_SOUNDS names a sound that is not made here: ' + key);
  if (!s.opts.tuned) s.opts.variants = Math.max(s.opts.variants || 1, 3);
}

// ================================================================== making them

/**
 * Cleans a finished sound up: no low rumble offset, no clicks at the ends, the set loudness, no silence at the end.
 * 1.45.0: every sound also comes out darker and fuller: less hiss above 6 kHz, more body under 150 Hz.
 * 1.46.0: darker and heavier still (less above 4.5 kHz, more under 160 Hz), and run gently through warm saturation, the
 * way a sound gets rounded off on tape, so nothing comes out thin, glassy or too clean.
 */
function finish(x, opts) {
  const highs = hp(x, 4500, 0.7), lows = lp(x, 160, 0.7), full = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) full[i] = x[i] - 0.6 * highs[i] + 0.45 * lows[i];
  const top = peakOf(full), warmth = 1.5, t1 = Math.tanh(warmth);
  if (top > 1e-9) for (let i = 0; i < full.length; i++) full[i] = Number.isFinite(full[i]) ? Math.tanh(full[i] / top * warmth) / t1 : 0;
  x = full;
  const y = new Float32Array(x.length), a = 1 - TAU * 12 / SR;
  let px = 0, py = 0;
  for (let i = 0; i < x.length; i++) {
    const v = Number.isFinite(x[i]) ? x[i] : 0;
    py = v - px + a * py;
    px = v;
    y[i] = py;
  }
  const p = peakOf(y), g = p > 1e-9 ? (opts.peak || 0.85) / p : 0;
  for (let i = 0; i < y.length; i++) y[i] *= g;
  let end = y.length;
  while (end > 1 && Math.abs(y[end - 1]) < 5e-4) end--;
  const z = y.slice(0, Math.min(y.length, Math.max(end + S(0.01), S(0.02))));
  const fin = Math.min(S(0.001), z.length >> 2), fout = Math.min(S(0.012), z.length >> 2);
  for (let i = 0; i < fin; i++) z[i] *= i / fin;
  for (let i = 0; i < fout; i++) z[z.length - 1 - i] *= i / fout;
  return z;
}

/**
 * 1.47.0: each further take of a sound is played a little lower or higher than the first (on top of its own
 * randomness), as if a different blow or a different throat made it. Not for tuned notes (opts.tuned).
 */
const TAKE_PITCH = [1, 0.95, 1.045, 0.975, 1.03];

/** Makes one take of a sound. The seed comes from its name, so a sound never changes unless its recipe does. */
function render(key, variant = 0) {
  const d = SOUNDS[key];
  if (!d) throw new Error('no sound called ' + key);
  R = seeded(hashOf(key + '#' + variant));
  let x = d.make(variant);
  if (variant > 0 && !d.opts.tuned) x = resample(x, TAKE_PITCH[variant % TAKE_PITCH.length]);
  let bad = 0;
  for (let i = 0; i < x.length; i++) if (!Number.isFinite(x[i])) bad++;
  if (bad) throw new Error(key + ' has ' + bad + ' broken samples');
  return finish(x, d.opts);
}

function statsOf(x) {
  let p = 0, s = 0;
  for (let i = 0; i < x.length; i++) {
    const a = Math.abs(x[i]);
    if (a > p) p = a;
    s += x[i] * x[i];
  }
  return { seconds: x.length / SR, peak: p, rms: Math.sqrt(s / x.length) };
}

// ================================================================== the pack (Node only)

function wavBytes(samples) {
  const n = samples.length, buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(samples[i] * 32767))), 44 + i * 2);
  return buf;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

/** A zip with one fixed date on every file, so the same files always make the same zip (and the same checksum). */
function zipBytes(files, zlib) {
  const time = 0, date = ((2026 - 1980) << 9) | (1 << 5) | 1;
  const parts = [], central = [];
  let offset = 0;
  for (const [name, data] of files) {
    const nameBuf = Buffer.from(name, 'ascii'), crc = crc32(data);
    const squeeze = !name.endsWith('.ogg') && !name.endsWith('.png');
    const body = squeeze ? zlib.deflateRawSync(data, { level: 9 }) : data;
    const method = squeeze ? 8 : 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    parts.push(local, nameBuf, body);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0, 8);
    entry.writeUInt16LE(method, 10);
    entry.writeUInt16LE(time, 12);
    entry.writeUInt16LE(date, 14);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(body.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(nameBuf.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, nameBuf);
    offset += 30 + nameBuf.length + body.length;
  }
  const centralSize = central.reduce((s, b) => s + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...central, end]);
}

// ================================================================== the Reverse Card's picture (1.45.2)

/**
 * The custom model data the plugin gives the Reverse Card (reroll-card.custom-model-data): paper with this number shows
 * the card's picture in this pack.
 */
const CARD_MODEL = 7140;
/** The picture's name in the Bedrock pack (its item_texture.json key and file name, and the icon in Geyser's mapping). */
const CARD_ICON = 'mythicpowers_reverse_card';

/**
 * Geyser's mapping (format 2, a "legacy" item: paper whose first custom model data number is CARD_MODEL) that shows the
 * Reverse Card to Bedrock players as its own item with the picture from the Bedrock pack. The creative category lets
 * Bedrock show the card's crafting recipe. more = the same for the orbs and icons (orbs.js).
 */
function geyserMappings(more) {
  return {
    format_version: 2,
    items: {
      'minecraft:paper': [{
        type: 'legacy',
        custom_model_data: CARD_MODEL,
        bedrock_identifier: 'mythicpowers:reverse_card',
        display_name: 'Reverse Card',
        bedrock_options: { icon: CARD_ICON, allow_offhand: true, creative_category: 'items' },
      }],
      ...more,
    },
  };
}

/**
 * The Reverse Card's picture, 32 by 32 pixels, worked out here pixel by pixel: a red card in a white border with a dark
 * edge, a tilted white oval in the middle and two red arrows in it pointing opposite ways (the reverse sign).
 * Returns [red, green, blue, alpha] for the pixel at x, y (0 to 31).
 */
function reverseCardPixel(x, y) {
  const px = x + 0.5, py = y + 0.5;
  const inRound = (l, t, r, b, rad) => {
    if (px < l || px > r || py < t || py > b) return false;
    const cx = Math.max(l + rad, Math.min(px, r - rad)), cy = Math.max(t + rad, Math.min(py, b - rad));
    return (px - cx) * (px - cx) + (py - cy) * (py - cy) <= rad * rad;
  };
  if (!inRound(5, 1, 27, 31, 3.5)) return [0, 0, 0, 0];
  // the dark edge, then the white border
  if (!inRound(6, 2, 26, 30, 2.5)) return [58, 8, 12, 255];
  if (!inRound(8, 4, 24, 28, 1.2)) return [246, 244, 240, 255];
  const dx = px - 16, dy = py - 16;
  // the red: a touch darker toward the bottom
  const red = k => [Math.round(226 - 40 * k), Math.round(36 - 10 * k), Math.round(44 - 10 * k), 255];
  const shade = Math.min(1, Math.max(0, (py - 4) / 24));
  // the white oval, turned 30 degrees (its top leans right)
  const th = Math.PI / 6;
  const u = dx * Math.cos(th) + dy * Math.sin(th), v = dx * Math.sin(th) - dy * Math.cos(th);
  if ((u / 6.2) * (u / 6.2) + (v / 10.8) * (v / 10.8) > 1) return red(shade * 0.8);
  // the two arrows, at 45 degrees (clean steps in pixels): one up and to the right, one down and to the left
  const c = Math.SQRT1_2, ua = (dx + dy) * c, va = (dx - dy) * c;
  const tri = (ax, ay, bx, by, cx, cy) => {
    const s = (p1x, p1y, p2x, p2y) => (ua - p2x) * (p1y - p2y) - (p1x - p2x) * (va - p2y);
    const d1 = s(ax, ay, bx, by), d2 = s(bx, by, cx, cy), d3 = s(cx, cy, ax, ay);
    return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
  };
  const up = (ua >= 0.9 && ua <= 3.4 && va >= -6.0 && va <= 1.2) || tri(0.0, 1.2, 5.6, 1.2, 2.8, 6.0);
  const down = (ua >= -3.4 && ua <= -0.9 && va >= -1.2 && va <= 6.0) || tri(-5.6, -1.2, 0.0, -1.2, -2.8, -6.0);
  if (up || down) return red(0.15);
  return [250, 250, 248, 255];
}

/** A PNG picture w by h: pixel(x, y) gives [red, green, blue, alpha], each 0 to 255. */
function pngBytes(w, h, pixel, zlib) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const p = pixel(x, y), i = y * (w * 4 + 1) + 1 + x * 4;
      for (let k = 0; k < 4; k++) raw[i + k] = Math.max(0, Math.min(255, p[k]));
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4), crc = Buffer.alloc(4), td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    len.writeUInt32BE(data.length, 0);
    crc.writeUInt32BE(crc32(td), 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

/**
 * The files that show the Reverse Card's picture: its texture and model, and paper that shows that model when it
 * carries CARD_MODEL. Java 1.21.4 and later read assets/minecraft/items/paper.json; 1.20 to 1.21.3 read the overrides
 * in the paper model instead (later versions ignore them). Paper with any other number, or none, stays plain paper,
 * and so does the card for a player without the pack.
 */
function reverseCardFiles(zlib) {
  const json = x => Buffer.from(JSON.stringify(x, null, 1) + '\n', 'utf8');
  const generated = texture => ({ parent: 'minecraft:item/generated', textures: { layer0: texture } });
  const paper = { type: 'minecraft:model', model: 'minecraft:item/paper' };
  return [
    ['assets/mythicpowers/textures/item/reverse_card.png', pngBytes(32, 32, reverseCardPixel, zlib)],
    ['assets/mythicpowers/models/item/reverse_card.json', json(generated('mythicpowers:item/reverse_card'))],
    ['assets/mythicpowers/models/item/plain_paper.json', json(generated('minecraft:item/paper'))],
    ['assets/minecraft/models/item/paper.json', json(Object.assign(generated('minecraft:item/paper'), {
      overrides: [
        { predicate: { custom_model_data: CARD_MODEL }, model: 'mythicpowers:item/reverse_card' },
        { predicate: { custom_model_data: CARD_MODEL + 1 }, model: 'mythicpowers:item/plain_paper' },
      ],
    }))],
    ['assets/minecraft/items/paper.json', json({
      model: {
        type: 'minecraft:range_dispatch', property: 'minecraft:custom_model_data', index: 0,
        entries: [
          { threshold: CARD_MODEL, model: { type: 'minecraft:model', model: 'mythicpowers:item/reverse_card' } },
          { threshold: CARD_MODEL + 1, model: paper },
        ],
        fallback: paper,
      },
    })],
  ];
}

/**
 * What is wrong with an encoded sound, or null if it is what Minecraft needs: an Ogg Vorbis file, mono (only a mono
 * sound fades with distance) and 44.1 kHz. Read from the file's Vorbis identification header.
 */
function oggProblem(bytes) {
  if (bytes.length < 64 || bytes.toString('latin1', 0, 4) !== 'OggS') return 'not an Ogg file';
  const id = bytes.indexOf(Buffer.from([0x01, 0x76, 0x6f, 0x72, 0x62, 0x69, 0x73]));
  if (id < 0 || id + 16 > bytes.length) return 'no Vorbis sound in it';
  const channels = bytes[id + 11], rate = bytes.readUInt32LE(id + 12);
  if (channels !== 1) return channels + ' channels instead of 1 (it would not fade with distance)';
  if (rate !== SR) return rate + ' Hz instead of ' + SR;
  return null;
}

function main() {
  const fs = require('fs'), path = require('path'), os = require('os'), zlib = require('zlib'), crypto = require('crypto');
  const { spawnSync } = require('child_process');
  const checkOnly = process.argv.includes('--check');
  const plugin = path.resolve(__dirname, '..');
  const out = path.join(plugin, 'src', 'main', 'resources', 'sounds');
  const stop = message => {
    console.error(PACK_NAME + ': ' + message);
    process.exit(1);
  };
  if (!checkOnly) {
    const probe = spawnSync('oggenc', ['--version'], { encoding: 'utf8' });
    if (probe.error || probe.status !== 0) stop('oggenc is missing. Install it first: sudo apt-get install -y vorbis-tools');
  }
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mythicpowers-sounds-'));
  const keys = Object.keys(SOUNDS).sort();
  const files = [], soundsJson = {};
  let takes = 0, seconds = 0, started = Date.now();
  for (const key of keys) {
    const { opts } = SOUNDS[key];
    const variants = opts.variants || 1, list = [];
    for (let v = 0; v < variants; v++) {
      const samples = render(key, v), st = statsOf(samples);
      takes++;
      seconds += st.seconds;
      const base = key.replace(/\./g, '_') + (variants > 1 ? '_' + (v + 1) : '');
      list.push(opts.stream ? { name: 'mythicpowers:' + base, stream: true } : { name: 'mythicpowers:' + base });
      if (checkOnly) {
        console.log(base.padEnd(42) + st.seconds.toFixed(2).padStart(6) + ' s   peak ' + st.peak.toFixed(2) + '   rms ' + st.rms.toFixed(3));
        continue;
      }
      const wav = path.join(work, base + '.wav'), ogg = path.join(work, base + '.ogg');
      fs.writeFileSync(wav, wavBytes(samples));
      const run = spawnSync('oggenc', ['-Q', '-q', '4', '--serial', String(hashOf(base) & 0x7fffffff), '-o', ogg, wav], { encoding: 'utf8' });
      if (run.error || run.status !== 0) stop('oggenc failed on ' + base + ': ' + (run.stderr || run.error));
      const bytes = fs.readFileSync(ogg);
      const problem = oggProblem(bytes);
      if (problem) stop('oggenc made a bad file for ' + base + ': ' + problem);
      files.push(['assets/mythicpowers/sounds/' + base + '.ogg', bytes]);
    }
    soundsJson[key] = { sounds: list };
  }
  fs.rmSync(work, { recursive: true, force: true });
  if (checkOnly) {
    console.log(keys.length + ' sounds, ' + takes + ' takes, ' + seconds.toFixed(1) + ' s of sound, made in ' + (Date.now() - started) + ' ms');
    return;
  }
  const pom = fs.readFileSync(path.join(plugin, 'pom.xml'), 'utf8');
  const version = (/<artifactId>MythicPowers<\/artifactId>\s*<version>([^<]+)<\/version>/.exec(pom) || [])[1];
  // 2.1.0: every power's orb and every icon
  const art = require('./orbs.js').files({ zlib, crc32 });
  const oggs = files.slice().sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

  // ---- the Java pack, for every Java version from 1.20 on. 1.21.9 and later read min_format and max_format; older
  // versions read pack_format (1.20.2 to 1.21.8 also supported_formats). A pack that reaches back below format 65 must
  // have all four, with supported_formats matching min..max and holding pack_format. 15 is 1.20, 75 is 1.21.11.
  const mcmeta = {
    pack: { description: PACK_NAME, pack_format: 15, supported_formats: [15, 99], min_format: 15, max_format: 99 },
  };
  const java = [
    ['pack.mcmeta', Buffer.from(JSON.stringify(mcmeta, null, 2) + '\n', 'utf8')],
    ['pack.png', art.icon],
    ...oggs,
    ['assets/mythicpowers/sounds.json', Buffer.from(JSON.stringify(soundsJson, null, 1) + '\n', 'utf8')],
    // 1.45.2: the Reverse Card's picture
    ...reverseCardFiles(zlib),
    ...art.java,
  ];
  const zip = zipBytes(java, zlib);
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, PACK_FILE), zip);

  // ---- the same sounds for Bedrock players, who join through Geyser and can't use Java packs. Geyser hands a sound it
  // doesn't know to the Bedrock player by its name, so the plugin plays mythicpowers.<name> to them (no colon, the way
  // Bedrock names its own sounds) and this pack defines every one of those names.
  const definitions = {};
  for (const key of keys) {
    const variants = SOUNDS[key].opts.variants || 1, list = [];
    for (let v = 0; v < variants; v++) {
      const base = key.replace(/\./g, '_') + (variants > 1 ? '_' + (v + 1) : '');
      list.push({ name: 'sounds/mythicpowers/' + base, load_on_low_memory: true });
    }
    definitions['mythicpowers.' + key] = { category: 'player', sounds: list };
  }
  // 1.45.3: the Reverse Card's picture for Bedrock (Geyser's mapping, written below, points its icon at it), and since
  // 2.1.0 the pictures of the orbs and icons
  const pictures = [
    ['textures/item_texture.json', Buffer.from(JSON.stringify({
      resource_pack_name: PACK_NAME, texture_name: 'atlas.items',
      texture_data: { [CARD_ICON]: { textures: ['textures/items/' + CARD_ICON] }, ...art.textures },
    }, null, 1) + '\n', 'utf8')],
    ['textures/items/' + CARD_ICON + '.png', pngBytes(32, 32, reverseCardPixel, zlib)],
    ...art.bedrock,
  ];
  // Bedrock keeps a pack it has seen by its version: a new number whenever a sound or a picture changes, so players get
  // the new one
  const content = crypto.createHash('sha1');
  for (const [, data] of oggs) content.update(data);
  for (const [, data] of pictures) content.update(data);
  const [major, minor] = (version || '1.0.0').split('.').map(n => parseInt(n, 10) || 0);
  const packVersion = [major, minor, parseInt(content.digest('hex').slice(0, 5), 16)];
  const manifest = {
    format_version: 2,
    header: {
      name: PACK_NAME, description: 'Every MythicPowers orb, icon and sound, for Bedrock players',
      uuid: uuidFrom(crypto, 'mythicpowers:bedrock-pack'), version: packVersion, min_engine_version: [1, 20, 0],
    },
    modules: [{ type: 'resources', uuid: uuidFrom(crypto, 'mythicpowers:bedrock-resources'), version: packVersion }],
  };
  const bedrock = [
    ['manifest.json', Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8')],
    ['pack_icon.png', art.icon],
    ['sounds/sound_definitions.json', Buffer.from(JSON.stringify({ format_version: '1.14.0', sound_definitions: definitions }, null, 1) + '\n', 'utf8')],
    ...oggs.map(([name, data]) => ['sounds/mythicpowers/' + name.slice(name.lastIndexOf('/') + 1), data]),
    ...pictures,
  ];
  const mcpack = zipBytes(bedrock, zlib);
  fs.writeFileSync(path.join(out, BEDROCK_FILE), mcpack);
  fs.writeFileSync(path.join(out, GEYSER_FILE), JSON.stringify(geyserMappings(art.geyser), null, 2) + '\n');

  fs.writeFileSync(path.join(out, 'sounds.txt'), keys.join('\n') + '\n');
  fs.writeFileSync(path.join(out, 'icons.txt'), art.list);
  const props = ['# Made by sounds/generate-sounds.js while the jar was built. Do not edit.', 'sounds=' + keys.length];
  const repo = process.env.GITHUB_REPOSITORY;
  if (repo && version) props.push('github-url=https://github.com/' + repo + '/releases/download/v' + version + '/' + PACK_FILE);
  fs.writeFileSync(path.join(out, 'pack.properties'), props.join('\n') + '\n');
  const sha1 = crypto.createHash('sha1').update(zip).digest('hex');
  console.log(PACK_NAME + ': ' + keys.length + ' sounds (' + takes + ' takes, ' + seconds.toFixed(1) + ' s) in '
    + (zip.length / 1048576).toFixed(2) + ' MB, made in ' + ((Date.now() - started) / 1000).toFixed(1) + ' s. SHA-1 ' + sha1);
  console.log('In it: ' + art.text);
  console.log('Written to ' + path.join(out, PACK_FILE) + ' (Java) and ' + path.join(out, BEDROCK_FILE)
    + ' (Bedrock, version ' + packVersion.join('.') + ')');
}

/** A UUID made from a name (MD5, version 3), so every build gives the Bedrock pack the same one. */
function uuidFrom(crypto, name) {
  const h = crypto.createHash('md5').update(name).digest();
  h[6] = (h[6] & 0x0f) | 0x30;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.toString('hex');
  return x.slice(0, 8) + '-' + x.slice(8, 12) + '-' + x.slice(12, 16) + '-' + x.slice(16, 20) + '-' + x.slice(20, 32);
}

if (typeof module !== 'undefined' && typeof require !== 'undefined' && require.main === module) main();
if (typeof window !== 'undefined') {
  window.MythicSounds = { SR, SOUNDS, render, statsOf, keys: () => Object.keys(SOUNDS).sort(), cardPixel: reverseCardPixel };
}
