"use strict";

// The effects laid under the video's own sound. Both lie in files of raw
// interleaved stereo floats in the run's scratch folder and are read a piece at
// a time, so neither the length of the video nor how many sounds there are
// decides how much memory a run takes. The work on samples runs in a thread of
// its own (thread.js); what is left to the main one is to add the two on their
// way to ffmpeg.

const fs = require("node:fs");
const { RATE } = require("./audio");
const { make } = require("./sounds");
const { loudest } = require("./levels");

// The bytes of one sample of both sides.
const PAIR = 8;

// Floats of `fd` from the pair `from` on, `pairs` of them, zeros past its end.
function readAt(fd, from, pairs) {
  const x = new Float32Array(2 * pairs);
  const bytes = new Uint8Array(x.buffer);
  for (let got = 0, n; got < bytes.length && (n = fs.readSync(fd, bytes, got, bytes.length - got, from * PAIR + got)); ) got += n;
  return x;
}
function writeAt(fd, from, x) {
  const bytes = new Uint8Array(x.buffer, x.byteOffset, x.byteLength);
  for (let put = 0; put < bytes.length; ) put += fs.writeSync(fd, bytes, put, bytes.length - put, from * PAIR + put);
}

// The sum of raw files, `pairs` samples of each side, as Buffers of `size` pairs
// at most: what ffmpeg is given on its stdin. A file that ends before counts as
// silence from there on.
async function* samplesOf(files, pairs, size = 1 << 15) {
  const open = [];
  try {
    for (const file of files) open.push(await fs.promises.open(file, "r"));
    for (let from = 0; from < pairs; from += size) {
      const n = Math.min(size, pairs - from);
      const sum = new Float32Array(2 * n);
      for (const [i, file] of open.entries()) {
        const x = i ? new Float32Array(2 * n) : sum;
        const bytes = new Uint8Array(x.buffer);
        for (let got = 0, more = 1; got < bytes.length && more; got += more) more = (await file.read(bytes, got, bytes.length - got, from * PAIR + got)).bytesRead;
        if (i) for (let k = 0; k < x.length; k++) sum[k] += x[k];
      }
      yield Buffer.from(sum.buffer);
    }
  } finally {
    for (const file of open) await file.close();
  }
}

// Makes every sound of `sounds` once and puts them into the file `takes`, one
// after another. Each of `sounds` is { name, seed, side, seconds, time, on }:
// `time` is the moment it belongs to, and `on` the mark of it that lands there,
// or null for its anchor. Gives for each where it lies in the file and in the
// video: `take` and `pairs`, and `at`, the sample of the track it starts on. A sound
// that would begin before the video loses its first part.
function takeAll(sounds, takes) {
  const fd = fs.openSync(takes, "wx");
  try {
    let take = 0;
    return sounds.map(({ name, seed, side, seconds, time, on }) => {
      const s = make(name, { seed, side, seconds });
      const mark = on && s.marks.find(({ what }) => what === on);
      const at = Math.round((time - s.anchor - (mark ? mark.at : 0)) * RATE);
      const from = Math.min(s.L.length, Math.max(0, -at));
      const pairs = s.L.length - from;
      const x = new Float32Array(2 * pairs);
      for (let i = 0; i < pairs; i++) {
        x[2 * i] = s.L[from + i];
        x[2 * i + 1] = s.R[from + i];
      }
      writeAt(fd, take, x);
      const placed = { take, pairs, at: at + from };
      take += pairs;
      return placed;
    });
  } finally {
    fs.closeSync(fd);
  }
}

// The peak between the samples, four times as fine: a sinc of 32 points for each
// of the four places from a sample to the next.
const HALF = 16;
const FINE = 4;
const PHASES = [0, 0.25, 0.5, 0.75].map((frac) =>
  Float64Array.from({ length: 2 * HALF }, (_, j) => {
    const t = j - (HALF - 1) - frac;
    return Math.abs(t) < 1e-12 ? 1 : (Math.sin(Math.PI * t) / (Math.PI * t)) * (0.5 + 0.5 * Math.cos((Math.PI * t) / (HALF + 0.5)));
  }),
);
function between(x, i, phase) {
  const k = PHASES[phase];
  let v = 0;
  for (let j = 0; j < 2 * HALF; j++) v += k[j] * x[i - (HALF - 1) + j];
  return v;
}

// The room around a sound that is looked at with it.
const PAD = 2 * HALF;
// How far to each side of a peak the effect gives way, 0.75 ms.
const REACH = Math.round(0.00075 * RATE * FINE);
// It is looked at between the samples only where the samples come this near to
// the ceiling: 6 dB.
const NEAR = 0.5;
const PIECE = 64;

// One side of an effect, `e`, held where the sum with what is there would pass the
// ceiling: only the effect gives way, for the hundredths that would pass it, over a
// smooth curve. Where what is there is over the ceiling by itself the effect adds
// nothing to it. What is there is given twice: the effects laid already with the
// old sound (`there`), and without it (`laid`), as the effects are a file of their
// own and stay under the ceiling in it too. All have PAD samples before and after
// the sound. Gives { left, most, alone }: the effect without them, the least part
// of it that was left at any place, and whether the effects by themselves asked
// for that. Or null where nothing had to give way.
function held(there, laid, e, ceiling) {
  const n = e.length;
  const gate = ceiling * NEAR;
  let may = null;
  let most = 1;
  let alone = false;
  for (let from = HALF; from < n - HALF; from += PIECE) {
    const to = Math.min(n - HALF, from + PIECE);
    let near = false;
    let any = false;
    for (let i = from - HALF; i < to + HALF && !(near && any); i++) {
      near = near || Math.abs(there[i] + e[i]) > gate || Math.abs(laid[i] + e[i]) > gate || Math.abs(e[i]) > gate;
      any = any || Math.abs(e[i]) > 1e-6;
    }
    if (!near || !any) continue;
    for (let i = from; i < to; i++) {
      for (let p = 0; p < FINE; p++) {
        const v = between(e, i, p);
        const size = Math.abs(v);
        if (size < 1e-5) continue;
        const leaves = (other) => {
          const o = between(other, i, p) * Math.sign(v);
          return Math.min(ceiling, Math.max(ceiling, o) - o);
        };
        const [all, own] = [leaves(there), leaves(laid)];
        const free = Math.min(all, own);
        if (size <= free) continue;
        // The least of what the points around it leave.
        const part = free / size;
        if (part < most) [most, alone] = [part, own <= all];
        may = may || new Float64Array(n * FINE).fill(1);
        const middle = i * FINE + p;
        for (let k = Math.max(0, middle - REACH), end = Math.min(may.length - 1, middle + REACH); k <= end; k++) if (part < may[k]) may[k] = part;
      }
    }
  }
  if (!may) return null;
  const sum = new Float64Array(may.length + 1);
  for (let i = 0; i < may.length; i++) sum[i + 1] = sum[i] + may[i];
  const left = new Float32Array(n - 2 * PAD);
  for (let i = 0; i < left.length; i++) {
    const middle = (i + PAD) * FINE;
    const from = Math.max(0, middle - REACH);
    const to = Math.min(may.length, middle + REACH + 1);
    left[i] = (e[i + PAD] * (sum[to] - sum[from])) / (to - from);
  }
  return { left, most, alone };
}

// Puts the sounds takeAll() placed into the file `effects`, each multiplied by
// its `gain`, one after the other in their order, so what a sound has to leave
// room for is the old sound and every effect before it. `old` is the file of the
// video's own sound or null, `length` the new track's in samples, and `ceiling`
// a sample's most. Gives for each sound { held, alone, loud }: how much of it was
// held back, in dB of its loudest 100 ms, whether for the effects by themselves
// and not for the old sound, and how loud those 100 ms are now, in LUFS.
function placeAll({ old, takes, effects, length, ceiling, sounds }) {
  const open = [];
  const opened = (file, flags) => {
    open.push(fs.openSync(file, flags));
    return open[open.length - 1];
  };
  try {
    const [from, own, into] = [opened(takes, "r"), old && opened(old, "r"), opened(effects, "r+")];
    // Empty, then as long as the track: silence that takes no room on most disks.
    fs.ftruncateSync(into, 0);
    fs.ftruncateSync(into, length * PAIR);
    return sounds.map(({ take, at, gain, ...sound }) => {
      const pairs = Math.min(sound.pairs, length - at);
      if (pairs <= 0) return { held: 0, alone: false, loud: -Infinity };
      const x = readAt(from, take, pairs);
      const first = Math.max(0, at - PAD);
      const around = Math.min(length, at + pairs + PAD) - first;
      const laid = readAt(into, first, around);
      const under = own ? readAt(own, first, around) : new Float32Array(2 * around);
      let gave = null;
      const before = [];
      const after = [];
      for (const side of [0, 1]) {
        const there = new Float32Array(pairs + 2 * PAD);
        const effects = new Float32Array(pairs + 2 * PAD);
        const e = new Float32Array(pairs + 2 * PAD);
        const shift = first - (at - PAD);
        for (let i = 0; i < around; i++) {
          effects[i + shift] = laid[2 * i + side];
          there[i + shift] = under[2 * i + side] + laid[2 * i + side];
        }
        for (let i = 0; i < pairs; i++) e[i + PAD] = gain * x[2 * i + side];
        const less = held(there, effects, e, ceiling);
        const whole = e.subarray(PAD, PAD + pairs);
        if (less && (!gave || less.most < gave.most)) gave = less;
        before.push(whole);
        after.push(less ? less.left : whole);
        for (let i = 0; i < pairs; i++) laid[2 * (at - first + i) + side] += after[side][i];
      }
      writeAt(into, first, laid);
      const loud = loudest(after);
      return { held: gave ? Math.min(60, Math.max(0, loudest(before) - loud)) : 0, alone: Boolean(gave && gave.alone), loud };
    });
  } finally {
    for (const fd of open) fs.closeSync(fd);
  }
}

module.exports = { samplesOf, readAt, takeAll, placeAll, PAIR };
