"use strict";

// What the tests of the sounds share: signals made in code, films that carry
// them, lists of moments written by hand, a whole laying without the parts that
// gather moments, and what a file gives back when it is read again.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { dir, LIB, FFMPEG, film, ffmpeg } = require("./helpers");
const { probe, micro, frameAt } = require(path.join(LIB, "probe"));
const { readTrack } = require(path.join(LIB, "track"));
const { make } = require(path.join(LIB, "sounds"));
const { lay } = require(path.join(LIB, "lay"));
const { forgetGiven } = require(path.join(LIB, "given"));
const out = require(path.join(LIB, "out"));

const RATE = 48000;
const db = (v) => (v > 0 ? 20 * Math.log10(v) : -400);

// Even noise from a seed, -1 to 1.
function random(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2147483648 - 1;
  };
}
const made = (seconds, at) => Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => at(i / RATE, i));

// The noise of a room, and one that speaks: syllables of a buzz with three
// formants, with pauses between its sentences, over `floor` of that noise.
const noise = (seconds, seed = 5) => {
  const rnd = random(seed);
  return made(seconds, () => 0.1 * (rnd() + rnd() + rnd()));
};
function voice(seconds, floor = 0) {
  const rnd = random(11);
  const low = Array.from({ length: Math.ceil(seconds * 5) + 2 }, () => rnd());
  let turn = 0;
  return made(seconds, (t) => {
    const k = Math.floor(t * 5);
    turn += (118 + 22 * low[k]) / RATE;
    // 1.6 s of speech, then 0.5 s of nothing.
    const speaks = t % 2.1 < 1.6 ? Math.sin(Math.PI * ((t * 5) % 1)) ** 0.7 * (0.6 + 0.4 * Math.abs(low[k + 1])) : 0;
    let v = 0;
    for (let h = 1; h < 26; h++) {
      const hz = h * 118;
      const loud = 1 / (1 + ((hz - 620) / 180) ** 2) + 0.5 / (1 + ((hz - 1500 - 300 * low[k]) / 220) ** 2) + 0.2 / (1 + ((hz - 2600) / 300) ** 2);
      v += loud * Math.sin(2 * Math.PI * h * turn);
    }
    return 0.12 * speaks * v + floor * 0.1 * (rnd() + rnd() + rnd());
  });
}
// Music with a beat, chords and a bass, from `seed`.
function music(seconds, seed = 1) {
  const rnd = random(seed);
  const roots = [110, 87.31, 130.81, 98];
  return made(seconds, (t) => {
    const beat = t * 2;
    const root = roots[Math.floor(beat / 4) % 4];
    const kick = Math.exp(-(beat % 1) * 9) * Math.sin(2 * Math.PI * (48 + 60 * Math.exp(-(beat % 1) * 18)) * ((beat % 1) / 2));
    const hat = Math.exp(-((beat * 2) % 1) * 22) * rnd() * 0.18;
    const chord = [2, 2.5, 3].reduce((sum, k) => sum + Math.sin(2 * Math.PI * root * k * t) + 0.4 * Math.sin(2 * Math.PI * root * 2 * k * t), 0);
    return 0.5 * kick + hat + 0.09 * chord * (0.6 + 0.4 * Math.exp(-(beat % 1) * 3)) + 0.2 * Math.sin(2 * Math.PI * root * t);
  });
}
const times = (x, gain) => x.map((v) => v * gain);

// `sides` (one array for each channel) as a WAV of 32 bit floats in `dir`.
function wav(name, sides, rate = RATE) {
  const n = sides[0].length;
  const data = new Float32Array(n * sides.length);
  sides.forEach((x, c) => x.forEach((v, i) => (data[i * sides.length + c] = v)));
  const head = Buffer.alloc(58);
  head.write("RIFF", 0);
  head.writeUInt32LE(50 + data.byteLength, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(18, 16);
  head.writeUInt16LE(3, 20);
  head.writeUInt16LE(sides.length, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 4 * sides.length, 28);
  head.writeUInt16LE(4 * sides.length, 32);
  head.writeUInt16LE(32, 34);
  head.write("fact", 38);
  head.writeUInt32LE(4, 42);
  head.writeUInt32LE(n, 46);
  head.write("data", 50);
  head.writeUInt32LE(data.byteLength, 54);
  const file = path.join(dir, name);
  fs.writeFileSync(file, Buffer.concat([head, Buffer.from(data.buffer)]));
  return file;
}

// The film `picture` with `sides` under it, as it is unless `coder` codes it.
function sounding(name, picture, sides, coder = ["-c:a", "pcm_f32le"], before = []) {
  const file = path.join(dir, name);
  if (!fs.existsSync(file)) ffmpeg(["-i", picture, ...before, "-i", wav(`${name}.wav`, sides), "-map", "0:v", "-map", "1:a", "-c:v", "copy", ...coder, file]);
  return file;
}

// Moments as the contract has them, from [time, kind and more].
const SOUNDS = { click: "click", keys: "laptop", scroll: "slide", slide: "slide", cut: "whoosh-in", popup: "pop" };
const listed = (info, items) =>
  items.map(([time, kind, more = {}], i) => {
    const frame = frameAt(info, time);
    const at = more.exact ? micro(time) : info.times[frame];
    const one = (t) => ({ time: micro(t), frame: frameAt(info, t), key: "letter", play: true, seed: 16 * frameAt(info, t) });
    const { exact, letters, ...rest } = more;
    const last = letters ? letters[letters.length - 1] : at;
    const end = kind === "keys" ? { end: last, endFrame: frameAt(info, last), keys: (letters || [at]).map(one) } : {};
    return { n: i + 1, kind, time: at, frame, sure: 1, from: "add", side: 0, play: true, why: null, sound: SOUNDS[kind], seed: 16 * frame, ...(kind === "click" ? { by: "press" } : {}), ...end, ...rest };
  });

// A video laid with the moments `items` make of it, in a folder of its own. Gives
// what the parts gave, the folder, and `read`, a file of it by its name.
let runs = 0;
async function laid(file, items, options = {}) {
  const folder = path.join(dir, `laid-${++runs}`);
  const run = out.begin(folder);
  try {
    const info = await probe(file);
    const track = await readTrack(info, run);
    const moments = typeof items === "function" ? items(info) : listed(info, items);
    const result = await lay(info, track, moments, { level: 0, keysLevel: 0, ...options }, run);
    const kept = {};
    fs.mkdirSync(folder, { recursive: true });
    for (const name of [result.file, "effects.wav"]) fs.renameSync(run.file(name), (kept[name] = path.join(folder, name)));
    return { info, track, moments, laid: result, video: kept[result.file], effects: kept["effects.wav"] };
  } finally {
    run.abort();
    forgetGiven();
  }
}

// The sound of a file, read by ffmpeg alone, as { L, R } from its start on, or from
// the second `start` of its own clock.
function heard(file, args = [], start = 0) {
  const run = spawnSync(FFMPEG, ["-v", "error", "-copyts", "-i", file, "-map", "0:a:0", "-af", `asetpts=PTS-round(${start.toFixed(6)}/TB),aresample=${RATE}:async=1:first_pts=0`, ...args, "-ac", "2", "-f", "f32le", "pipe:1"], { maxBuffer: 1 << 30 });
  assert.equal(run.status, 0, String(run.stderr));
  const x = new Float32Array(new Uint8Array(run.stdout).buffer);
  return { L: x.filter((_, i) => i % 2 === 0), R: x.filter((_, i) => i % 2 === 1) };
}

// The meter: what one sound is, in numbers. How each of them is taken is written
// at TARGETS below.
const ms = (samples) => (samples / RATE) * 1000;
const at = (millis) => Math.round((millis / 1000) * RATE);

function fft(re, im, back = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2;
    const step = ((back ? 1 : -1) * (2 * Math.PI)) / size;
    const cos = new Float64Array(half);
    const sin = new Float64Array(half);
    for (let k = 0; k < half; k++) {
      cos[k] = Math.cos(step * k);
      sin[k] = Math.sin(step * k);
    }
    for (let from = 0; from < n; from += size) {
      for (let k = 0; k < half; k++) {
        const a = from + k;
        const b = a + half;
        const r = re[b] * cos[k] - im[b] * sin[k];
        const m = re[b] * sin[k] + im[b] * cos[k];
        re[b] = re[a] - r;
        im[b] = im[a] - m;
        re[a] += r;
        im[a] += m;
      }
    }
  }
  if (back) for (let i = 0; i < n; i++) (re[i] /= n), (im[i] /= n);
}
const sizeFor = (n) => 2 ** Math.ceil(Math.log2(Math.max(2, n)));

// Power per bin, with zeros to at least `least` points.
function power(x, least = 0) {
  const n = sizeFor(Math.max(x.length, least));
  const re = new Float64Array(n);
  re.set(x);
  const im = new Float64Array(n);
  fft(re, im);
  const p = new Float64Array(n / 2 + 1);
  for (let k = 0; k <= n / 2; k++) p[k] = re[k] ** 2 + im[k] ** 2;
  return { p, hz: RATE / n };
}

function centreOf({ p, hz }, from = 20, to = 20000) {
  let sum = 0;
  let all = 0;
  for (let k = Math.ceil(from / hz); k * hz <= to && k < p.length; k++) {
    sum += p[k] * k * hz;
    all += p[k];
  }
  return all ? sum / all : 0;
}
function share({ p, hz }, from, to) {
  let part = 0;
  let all = 0;
  for (let k = 0; k < p.length; k++) {
    all += p[k];
    if (k * hz >= from && k * hz < to) part += p[k];
  }
  return all ? (100 * part) / all : 0;
}

// A piece of a sound with its edges rounded, so that the cut itself does not
// count as sound.
function piece(x, from, to, edge) {
  const a = Math.max(0, Math.round(from));
  const b = Math.min(x.length, Math.round(to));
  const out = new Float64Array(Math.max(0, b - a));
  const e = Math.max(1, Math.min(Math.round(edge), Math.floor(out.length / 2)));
  for (let i = 0; i < out.length; i++) {
    const left = i < e ? 0.5 - 0.5 * Math.cos((Math.PI * i) / e) : 1;
    const right = out.length - 1 - i < e ? 0.5 - 0.5 * Math.cos((Math.PI * (out.length - 1 - i)) / e) : 1;
    out[i] = x[a + i] * left * right;
  }
  return out;
}

function analytic(x) {
  const n = sizeFor(x.length * 2);
  const re = new Float64Array(n);
  re.set(x);
  const im = new Float64Array(n);
  fft(re, im);
  for (let k = 1; k < n / 2; k++) (re[k] *= 2), (im[k] *= 2);
  for (let k = n / 2 + 1; k < n; k++) re[k] = im[k] = 0;
  fft(re, im, true);
  return { re: re.subarray(0, x.length), im: im.subarray(0, x.length) };
}
// Sliding mean over `wide` samples, middle on the sample itself.
function smooth(v, wide) {
  const n = v.length;
  const w = Math.max(1, Math.round(wide));
  if (w === 1) return Float64Array.from(v);
  const sum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) sum[i + 1] = sum[i] + v[i];
  const out = new Float64Array(n);
  const before = Math.floor(w / 2);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - before);
    const b = Math.min(n, i - before + w);
    out[i] = (sum[b] - sum[a]) / w;
  }
  return out;
}
function envelope(x, millis, rms = false) {
  if (rms) return smooth(x.map((v) => v * v), at(millis)).map(Math.sqrt);
  const { re, im } = analytic(x);
  return smooth(re.map((v, i) => Math.hypot(v, im[i])), at(millis));
}
function top(v, from = 0, to = v.length) {
  let best = Math.max(0, from);
  for (let i = best; i < Math.min(to, v.length); i++) if (v[i] > v[best]) best = i;
  return best;
}
function attackOf(env, peak) {
  let i = peak;
  while (i > 0 && env[i] >= 0.9 * env[peak]) i--;
  const high = i;
  while (i > 0 && env[i] >= 0.1 * env[peak]) i--;
  return ms(high - i);
}
function lastOver(env, level, from = 0, to = env.length) {
  let i = Math.min(to, env.length) - 1;
  while (i > from && env[i] <= level) i--;
  return i;
}

// How much of the sound is still the same wave 8 to 20 ms later.
function toneOf(x) {
  const n = sizeFor(x.length + at(20) + 1);
  const re = new Float64Array(n);
  re.set(x);
  const im = new Float64Array(n);
  fft(re, im);
  for (let k = 0; k < n; k++) {
    re[k] = re[k] ** 2 + im[k] ** 2;
    im[k] = 0;
  }
  fft(re, im, true);
  let best = 0;
  for (let lag = at(8); lag <= at(20); lag++) best = Math.max(best, re[lag]);
  return re[0] > 0 ? best / re[0] : 0;
}

// ITU-R BS.1770's weighting at 48 kHz.
function biquad(x, [b0, b1, b2], [a1, a2]) {
  const y = new Float64Array(x.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x[i];
    y2 = y1;
    y1 = v;
    y[i] = v;
  }
  return y;
}
const weighted = (x) =>
  biquad(biquad(x, [1.53512485958697, -2.69169618940638, 1.19839281085285], [-1.69065929318241, 0.73248077421585]), [1, -2, 1], [-1.99004745483398, 0.99007225036621]);
// The loudest 100 ms, in LUFS. A click is over long before a meter's 400 ms
// are; the ear adds up about 100 to 200 ms.
function loudness(channels, millis = 100) {
  const wide = at(millis);
  const n = Math.max(...channels.map((c) => c.length)) + 2 * wide;
  const sum = new Float64Array(n + 1);
  const all = new Float64Array(n);
  for (const c of channels) {
    const padded = new Float64Array(n);
    padded.set(c, wide);
    const w = weighted(padded);
    for (let i = 0; i < n; i++) all[i] += w[i] * w[i];
  }
  for (let i = 0; i < n; i++) sum[i + 1] = sum[i] + all[i];
  let best = 0;
  for (let i = 0; i + wide <= n; i += 48) best = Math.max(best, sum[i + wide] - sum[i]);
  return best ? -0.691 + 10 * Math.log10(best / wide) : -400;
}
function highpass(x, hz, q) {
  const w = ((2 * Math.PI) * hz) / RATE;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  const a0 = 1 + alpha;
  return biquad(x, [(1 + cos) / 2 / a0, -(1 + cos) / a0, (1 + cos) / 2 / a0], [(-2 * cos) / a0, (1 - alpha) / a0]);
}
// A small speaker: a fourth order Butterworth high pass at 450 Hz.
const small = (x) => highpass(highpass(x, 450, 0.541), 450, 1.307);

// The peak between the samples, four times as fine, by a 32 point sinc.
const HALF = 16;
const BETWEEN = [0.25, 0.5, 0.75].map((frac) =>
  Float64Array.from({ length: 2 * HALF }, (_, j) => {
    const t = j - (HALF - 1) - frac;
    return (Math.sin(Math.PI * t) / (Math.PI * t)) * (0.5 + 0.5 * Math.cos((Math.PI * t) / (HALF + 0.5)));
  }),
);
function truePeak(channels) {
  let best = 0;
  for (const x of channels) {
    for (let i = -HALF; i < x.length + HALF; i++) {
      if (i >= 0 && i < x.length) best = Math.max(best, Math.abs(x[i]));
      for (const k of BETWEEN) {
        let v = 0;
        for (let j = 0; j < 2 * HALF; j++) {
          const s = i - (HALF - 1) + j;
          if (s >= 0 && s < x.length) v += k[j] * x[s];
        }
        best = Math.max(best, Math.abs(v));
      }
    }
  }
  return best;
}

// The mean pitch of a stretch of a sound with one voice, each moment
// counting by its energy.
function pitch(x, from, to) {
  const { re, im } = analytic(x);
  let sum = 0;
  let all = 0;
  for (let i = Math.max(1, Math.round(from)); i < Math.min(to, x.length); i++) {
    const turn = Math.atan2(im[i] * re[i - 1] - re[i] * im[i - 1], re[i] * re[i - 1] + im[i] * im[i - 1]);
    const e = re[i] ** 2 + im[i] ** 2;
    sum += e * turn;
    all += e;
  }
  return all ? ((sum / all) * RATE) / (2 * Math.PI) : 0;
}

// The separate knocks, counted over 2.5 kHz: lower down a body's swings beat
// against each other for some hundredths of a second, which looks like knocks
// and is not. Each stands at least 6 dB over the dip before it and is no more
// than 22 dB under the loudest. An echo within 1.5 ms is the same knock.
function knocks(x, from = 0, to = x.length) {
  // Silence before it, so that a knock on the first sample rises too.
  const pad = at(5);
  const padded = new Float64Array(x.length + pad);
  padded.set(x, pad);
  const env = envelope(highpass(highpass(padded, 2500, 0.541), 2500, 1.307), 1, true);
  const floor = env[top(env)] * 10 ** (-22 / 20);
  const found = [];
  let low = from > 0 ? Math.max(env[Math.round(from) + pad], 1e-9) : 1e-9;
  let rise = -1;
  const end = Math.min(Math.round(to) + pad, env.length - 1);
  for (let i = from > 0 ? Math.round(from) + pad : 1; i < end; i++) {
    if (rise < 0) {
      if (i > 1 && env[i] < low) low = Math.max(env[i], 1e-9);
      if (env[i] > floor && env[i] > low * 10 ** (6 / 20)) rise = i;
    } else {
      if (env[i] > env[rise]) rise = i;
      if (env[i] < env[rise] * 10 ** (-4 / 20)) {
        if (!found.length || rise - pad - found[found.length - 1].i > at(1.5)) found.push({ i: rise - pad, level: env[rise] });
        low = env[i];
        rise = -1;
      }
    }
  }
  return found;
}

const middle = (s) => Float64Array.from(s.L, (v, i) => (v + s.R[i]) / 2);
const hzOf = (x, from, to, edge) => centreOf(power(piece(x, from, to, edge), 4096));

function numbersOf(name, s) {
  const x = middle(s);
  const n = x.length;
  const air = name === "slide" || name === "whoosh-in";
  const env = air ? envelope(x, 30, true) : envelope(x, 0.25);
  const markAt = Object.fromEntries(s.marks.map((v) => [v.what, Math.round(v.at * RATE)]));
  // The knock that counts: for a sound with two, the first of them.
  const second = markAt.release || (name === "click" ? markAt.up : 0);
  const peak = second ? top(env, 0, second - at(1)) : top(env);
  const loudest = Math.max(env[peak], 1e-12);
  const lastHeard = lastOver(env, env[top(env)] * 0.01);
  const spec = power(x);
  const high = Math.max(...[s.L, s.R].map((c) => c.reduce((a, v) => Math.max(a, Math.abs(v)), 0)));
  const highMono = x.reduce((a, v) => Math.max(a, Math.abs(v)), 0);
  const rms = (a, b) => Math.sqrt(x.subarray(a, b).reduce((sum, v) => sum + v * v, 0) / Math.max(1, b - a));

  const g = {
    attack: attackOf(env, peak), lead: ms(peak), centre: centreOf(spec), mid: share(spec, 400, 4000), low: share(spec, 0, 200),
    top: share(spec, 10000, 24001), tone: toneOf(x),
  };
  // How far the highest point stands over everything more than 0.25 ms away from it.
  let alone = 0;
  const hi = x.reduce((best, v, i) => (Math.abs(v) > Math.abs(x[best]) ? i : best), 0);
  for (let i = 0; i < n; i++) if (Math.abs(i - hi) > at(0.25)) alone = Math.max(alone, Math.abs(x[i]));
  g.spike = db(highMono / alone);
  // Length and crest: of the press alone where a release follows.
  const until = second ? second - at(1) : n;
  const from40 = lastOver(env, loudest * 0.01, peak, until);
  g.length = ms(from40 - (air ? 0 : peak));
  g.crest = db(highMono / rms(0, second ? from40 + 1 : lastHeard + 1));
  if (!air) {
    const t20 = lastOver(env, loudest * 0.1, peak, until);
    g.tail = toneOf(piece(x, t20, until, at(1)));
    g.dying = hzOf(x, peak - at(1), peak + at(3), at(0.5)) / hzOf(x, peak + at(8), Math.min(until, peak + at(25)), at(1));
  }
  if (second) {
    const other = top(env, second - at(1), second + at(9));
    g.gap = ms(other - peak);
    g.second = db(env[other] / loudest);
  }

  if (name === "whoosh-in") {
    g.peakAt = peak / n;
    const hzAt = (i) => hzOf(x, i - at(20), i + at(20), at(20));
    const drop = loudest * 0.1;
    let a = peak;
    while (a > 0 && env[a] > drop) a--;
    const b = lastOver(env, drop, peak);
    g.centrePeak = hzAt(peak);
    g.from = hzAt(Math.max(a, at(20))) / g.centrePeak;
    g.to = hzAt(Math.min(b, n - at(20))) / g.centrePeak;
  }
  if (name === "slide") {
    const run = markAt.stop;
    const slices = Array.from({ length: 6 }, (_, k) => hzOf(x, run * (0.1 + 0.13 * k), run * (0.1 + 0.13 * (k + 1)), at(3)));
    g.steady = Math.max(...slices) / Math.min(...slices);
    g.grain = rough(x.subarray(0, run)) / rough(middle(make("whoosh-in", { seed: 1 })));
  }
  if (name === "pop") {
    // Its own pitch, under 1.7 kHz, without the tick at its start.
    const body = low4(x, 1700);
    g.glide = pitch(body, at(30), at(42)) / pitch(body, at(1.5), at(4));
  }
  if (name === "mechanical-space") g.knocks = knocks(x, 0, second - at(2)).length;

  const loud = loudness([s.L, s.R]);
  const both = loudness([x, x]);
  const phone = small(x);
  g.loud = loud;
  g.mono = loud - both;
  g.phone = both - loudness([phone, phone]);
  g.first = Math.max(...[s.L, s.R].map((c) => db(Math.abs(c[0]) / high)));
  g.last = Math.max(...[s.L, s.R].map((c) => db(Math.abs(c[n - 1]) / high)));
  g.close5 = Math.max(...[s.L, s.R].map((c) => db(c.subarray(n - at(5)).reduce((a, v) => Math.max(a, Math.abs(v)), 0) / high)));
  g.dc = Math.max(...[s.L, s.R].map((c) => db(Math.abs(c.reduce((a, v) => a + v, 0) / n) / high)));
  g.true = db(truePeak([s.L, s.R]));
  return g;
}
const low4 = (x, hz) => {
  // What is left when the part above hz is taken away.
  let y = x;
  for (const q of [0.541, 1.307]) {
    const w = (2 * Math.PI * hz) / RATE;
    const c = Math.cos(w);
    const a = Math.sin(w) / (2 * q);
    const out = new Float64Array(y.length);
    let [x1, x2, y1, y2] = [0, 0, 0, 0];
    for (let i = 0; i < y.length; i++) {
      const v = (((1 - c) / 2) * y[i] + (1 - c) * x1 + ((1 - c) / 2) * x2 + 2 * c * y1 - (1 - a) * y2) / (1 + a);
      x2 = x1;
      x1 = y[i];
      y2 = y1;
      y1 = v;
      out[i] = v;
    }
    y = out;
  }
  return y;
};
// How uneven the level is from one millisecond to the next, against its slow course.
function rough(x) {
  const fine = envelope(x, 1, true);
  const slow = envelope(x, 30, true);
  const least = slow[top(slow)] * 0.3;
  let sum = 0;
  let all = 0;
  for (let i = 0; i < x.length; i++) if (slow[i] > least) (sum += (fine[i] / slow[i]) ** 2), all++;
  let mean = 0;
  for (let i = 0; i < x.length; i++) if (slow[i] > least) mean += fine[i] / slow[i];
  mean /= all;
  return Math.sqrt(sum / all - mean * mean) / mean;
}
// The highest correlation of two takes at any shift of up to 25 ms.
function same(a, b) {
  const n = sizeFor(a.length + b.length);
  const [ar, ai, br, bi] = Array.from({ length: 4 }, () => new Float64Array(n));
  ar.set(a);
  br.set(b);
  fft(ar, ai);
  fft(br, bi);
  const [r, i] = [new Float64Array(n), new Float64Array(n)];
  for (let k = 0; k < n; k++) {
    r[k] = ar[k] * br[k] + ai[k] * bi[k];
    i[k] = ai[k] * br[k] - ar[k] * bi[k];
  }
  fft(r, i, true);
  let best = 0;
  for (let k = -at(25); k <= at(25); k++) best = Math.max(best, Math.abs(r[(k + n) % n]));
  const e = (v) => v.reduce((x, y) => x + y * y, 0);
  return best / Math.sqrt(e(a) * e(b));
}

// What each sound has to measure, written down before any of them was made. How each number is taken (all on the mono sum unless said otherwise):
//   attack   ms from 10 % to 90 % of the main peak, on the envelope (the
//            size of the analytic signal), smoothed over 0.25 ms for knocks,
//            30 ms (RMS) for air and rubbing
//   lead     ms from the first sample to the main peak
//   length   ms from the main knock (from the first sample for air and
//            rubbing) to the last moment above -40 dB of the peak
//   centre   the energy's centre of gravity in Hz over the whole sound
//   mid      % of the energy between 400 Hz and 4 kHz, what a laptop and a
//            phone can play
//   low, top % under 200 Hz, % over 10 kHz
//   crest    dB from RMS (first sample to -40 dB) to peak
//   dying    how much higher the centre is in the first 3 ms after the main
//            knock than from 8 to 25 ms after it: in a real body the high
//            part dies first
//   tone     0 to 1: how much of the sound is still the same wave 8 to 20 ms
//            later (the highest autocorrelation at those lags). A steady
//            tone gives 1, noise about 0, a ring that is gone by a factor e
//            in 3 ms about 0.07
//   tail     the same on what is left once the sound is 20 dB down, so that
//            a quiet ping under a knock does not hide
//   phone    dB of loudness lost behind a small speaker (mono, a fourth
//            order high pass at 450 Hz)
const TARGETS = {
  // Both, one hand: gap in ms from knock to knock, second in dB of the first.
  click: { attack: [0, 0.6], lead: [0, 3], gap: [60, 120], second: [-8, -2], centre: [2000, 4600], mid: [48, 100], low: [0, 3], tone: [0, 0.25], phone: [-1, 3] },
  // Flesh on glass: a slower push, so nothing much above 4 kHz.
  tap: { attack: [0.4, 3], lead: [0, 6], length: [20, 75], centre: [450, 1300], mid: [50, 100], low: [0, 20], top: [0, 1], crest: [9, 18], tone: [0, 0.3], tail: [0, 0.55], phone: [-1, 5] },
  // The knock that counts is the bottom of the travel; the release follows.
  "laptop-letter": { attack: [0, 2], lead: [2, 10], length: [15, 50], gap: [60, 130], second: [-14, -5], centre: [800, 2300], mid: [60, 100], low: [0, 10], top: [0, 3], crest: [10, 22], tone: [0, 0.3], tail: [0, 0.55], phone: [-1, 4] },
  "laptop-space": { attack: [0, 2.5], lead: [2, 12], length: [18, 65], gap: [60, 140], second: [-14, -4], mid: [50, 100], low: [0, 18], top: [0, 3], crest: [10, 22], tone: [0, 0.35], tail: [0, 0.6], phone: [-1, 5] },
  "laptop-enter": { attack: [0, 2], lead: [2, 12], length: [15, 60], gap: [60, 140], second: [-14, -4], mid: [55, 100], low: [0, 14], top: [0, 3], crest: [10, 22], tone: [0, 0.32], tail: [0, 0.6], phone: [-1, 4] },
  "mechanical-letter": { attack: [0, 1], lead: [4, 16], length: [25, 80], gap: [60, 140], second: [-11, -3], centre: [1300, 3300], mid: [52, 100], low: [0, 10], top: [0, 6], crest: [10, 22], tone: [0, 0.35], tail: [0, 0.6], phone: [-1, 4] },
  "mechanical-space": { attack: [0, 1.5], lead: [4, 18], length: [30, 110], gap: [60, 150], second: [-11, -2], mid: [45, 100], low: [0, 20], top: [0, 6], crest: [10, 22], tone: [0, 0.4], tail: [0, 0.65], knocks: [2, 9], phone: [-1, 5] },
  "mechanical-enter": { attack: [0, 1.2], lead: [4, 18], length: [28, 95], gap: [60, 150], second: [-11, -2], mid: [48, 100], low: [0, 16], top: [0, 6], crest: [10, 22], tone: [0, 0.38], tail: [0, 0.62], phone: [-1, 4] },
  // Air: band and level rise and fall together. peakAt is where the loudest
  // moment sits (0 start, 1 end), from and to the centre before and after it
  // as a part of the centre at the peak.
  "whoosh-in": { peakAt: [0.5, 0.8], attack: [90, 350], length: [350, 800], centrePeak: [1100, 3600], from: [0.1, 0.6], to: [0.15, 0.8], mid: [50, 100], crest: [9, 19], tone: [0, 0.2], phone: [-1, 5] },
  // Rubbing: grain, a band that stays, a soft stop. steady is the highest
  // centre over the lowest while it runs, grain how much rougher its fine
  // envelope is than a whoosh's.
  slide: { attack: [10, 110], length: [220, 520], centre: [1400, 4600], steady: [1, 2], grain: [1.15, 9], mid: [35, 100], crest: [10, 22], tone: [0, 0.2], phone: [-1, 3] },
  // A small cavity opens: a short ring that climbs. glide is its pitch at
  // the end over its pitch at the start.
  pop: { attack: [0.2, 3], lead: [0, 8], length: [30, 120], centre: [450, 1400], mid: [70, 100], glide: [1.25, 2.6], crest: [8, 16], tone: [0, 0.65], phone: [-1, 4] },
};

// For every sound, whatever it is.
const ALL = {
  first: [-400, -70],  // the first sample, in dB of the peak: it starts from nothing
  last: [-400, -70],   // the last sample
  close5: [-400, -55], // the loudest moment of the last 5 ms: nothing is cut off
  dc: [-400, -60],     // the mean of all samples, in dB of the peak
  mono: [-1, 3],       // dB of loudness lost when left and right are added
  spike: [0, 5],       // dB from the highest point of the wave to the highest over 0.25 ms away from it
  true: [-60, -1],     // the true peak in dBTP at the level it is handed out
};

// How many of the 40 takes of the seeds 1000 to 1039 hold every number: what
// was counted when the sounds were made. A take now and then misses one by a
// little, as a take of a real key does.
const HELD = { click: 39, tap: 40, "laptop-letter": 38, "laptop-space": 39, "laptop-enter": 39, "mechanical-letter": 38, "mechanical-space": 40, "mechanical-enter": 40, "whoosh-in": 40, slide: 39, pop: 40 };

// When a file shows its pictures, in seconds, by ffmpeg's own word: its start is
// not taken away.
function shown(file) {
  const run = spawnSync(FFMPEG, ["-v", "error", "-copyts", "-i", file, "-map", "0:v:0", "-c", "copy", "-f", "framecrc", "pipe:1"], { encoding: "utf8", maxBuffer: 1 << 28 });
  assert.equal(run.status, 0, run.stderr);
  const [, num, den] = /^#tb 0: (\d+)\/(\d+)/m.exec(run.stdout);
  return run.stdout.split("\n").filter((line) => /^\d/.test(line)).map((line) => (Number(line.split(",")[2]) * num) / den).sort((a, b) => a - b);
}

// Where in `x` the sound `s` of make() lies, in seconds: the place from 5 ms
// before `about` to 5 ms after where the two are most alike, over the first 30
// ms from its sample `from` on. `alike` is 1 where nothing else is there.
function found(x, s, about, from = 0) {
  const quick = (v) => v.map((one, i) => one - (i ? v[i - 1] : 0));
  const want = quick(s.subarray(from, from + Math.round(0.03 * RATE)));
  const first = Math.round((about - 0.005) * RATE);
  const got = quick(Float32Array.from({ length: want.length + 0.01 * RATE + 1 }, (_, i) => x[first + i] || 0));
  let best = { alike: -1 };
  for (let k = 0; k <= 0.01 * RATE; k++) {
    let [sum, a, b] = [0, 0, 0];
    for (let i = 1; i < want.length; i++) [sum, a, b] = [sum + got[k + i] * want[i], a + got[k + i] ** 2, b + want[i] ** 2];
    const alike = sum / Math.sqrt(a * b || 1);
    if (alike > best.alike) best = { alike, time: (first + k) / RATE };
  }
  return best;
}

// Lays a click by a press, one by the page's answer, three keys and a pop on
// frames of `file`, and holds each against the picture of the finished file: at
// the time the file shows that frame, to within `off` ms.
async function lands(file, off = 1) {
  const { info, laid: got, video, moments } = await laid(file, (info) => {
    const at = (part) => info.times[Math.floor(info.frames * part)];
    return listed(info, [[at(0.2), "click"], [at(0.35), "click", { by: "answer" }], [at(0.5), "keys", { letters: [at(0.5), at(0.56), at(0.62)] }], [at(0.8), "popup"]]);
  });
  const [pictures, x] = [shown(video), heard(video).L];
  assert.equal(pictures.length, info.frames);
  assert.ok(Math.abs(pictures[0]) < 0.0011, `the first picture is shown at ${pictures[0]} s`);
  const [press, answer, keys, pop] = moments;
  const mark = (s, what) => s.marks.find((one) => one.what === what).at;
  const looked = [
    ["the press", press.frame, make("click", { seed: press.seed }), () => 0],
    ["the answer", answer.frame, make("click", { seed: answer.seed }), (s) => mark(s, "up")],
    ...keys.keys.map((key, i) => [`key ${i + 1}`, key.frame, make("laptop-letter", { seed: key.seed }), (s) => s.anchor]),
    ["the pop", pop.frame, make("pop", { seed: pop.seed }), () => 0],
  ];
  let worst = 0;
  for (const [what, frame, s, on] of looked) {
    const point = on(s);
    // Looked for by its first 30 ms, and from there to the point that counts.
    const { alike, time } = found(x, s.L, pictures[frame] - point);
    assert.ok(alike > 0.6, `${what} is not found: ${alike.toFixed(2)}`);
    assert.ok(Math.abs(time + point - pictures[frame]) * 1000 < off, `${what} lies ${((time + point - pictures[frame]) * 1000).toFixed(2)} ms off the picture it belongs to`);
    worst = Math.max(worst, Math.abs(time + point - pictures[frame]) * 1000);
  }
  return { info, laid: got, video, worst };
}

// Holds as many takes of `name` against its numbers.
function holds(name) {
  const ranges = Object.entries({ ...TARGETS[name], ...ALL });
  const misses = [];
  for (let seed = 1000; seed < 1040; seed++) {
    const got = numbersOf(name, make(name, { seed }));
    const missed = ranges.filter(([what, [low, high]]) => !(got[what] >= low && got[what] <= high));
    if (missed.length) misses.push(`${seed}: ${missed.map(([what, range]) => `${what} ${got[what]} (asked ${range.join(" to ")})`).join(", ")}`);
  }
  assert.ok(40 - misses.length >= HELD[name], `${40 - misses.length} of 40 takes hold every number, ${HELD[name]} did: ${misses.join("; ")}`);
}

module.exports = { RATE, db, made, make, TARGETS, holds, same, middle, loudness, truePeak, random, noise, voice, music, times, wav, sounding, listed, laid, heard, shown, found, lands, film };
