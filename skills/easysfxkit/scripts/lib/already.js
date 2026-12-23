"use strict";

// Whether the video's own sound has clicks or keys at the moments already: then
// the kit's would come on top of them, and the run asks first. Over 2.5 kHz a
// knock rises quickly over what was heard just before it, so the rise at the
// moments is held against the rise at the same moments moved to where nothing
// should be. It is a guess, good enough for a question.

const { RATE } = require("./audio");
const { breathe } = require("./breathe");
const { samplesOf } = require("./mix");

// Fewer moments than this tell nothing.
const LEAST = 3;
// The rise is looked for from EARLY s before a moment, as a microphone hears a
// key before the screen shows its letter, to LATE s after it.
const EARLY = 0.15;
const LATE = 0.05;
// The rise is kept once for every STEP samples.
const STEP = 12;

// One of the two filters of a fourth order high pass at `hz`.
function highpass(hz, q) {
  const w = (2 * Math.PI * hz) / RATE;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  const b = (1 + cos) / 2 / (1 + alpha);
  const [a1, a2] = [(-2 * cos) / (1 + alpha), (1 - alpha) / (1 + alpha)];
  let [x1, x2, y1, y2] = [0, 0, 0, 0];
  return (x) => {
    const y = b * (x - 2 * x1 + x2) - a1 * y1 - a2 * y2 + 1e-24;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    return y;
  };
}

// The sum of the last `n` values, new from time to time so that no error of the
// adding stays.
function lastly(n) {
  const kept = new Float64Array(n);
  let at = 0;
  let sum = 0;
  return (v) => {
    sum += v - kept[at];
    kept[at++] = v;
    if (at === n) {
      at = 0;
      sum = 0;
      for (const one of kept) sum += one;
    }
    return sum;
  };
}

// How far the sound stands over its last 60 ms, dB, every STEP samples.
async function risesOf(track) {
  const rises = new Float32Array(Math.ceil(track.pairs / STEP)).fill(-Infinity);
  const [one, two] = [highpass(2500, 0.541), highpass(2500, 1.307)];
  const [wide, slow] = [Math.round(0.002 * RATE), Math.round(0.06 * RATE)];
  const [size, before] = [lastly(wide), lastly(slow)];
  let i = 0;
  for await (const chunk of samplesOf([track.file], track.pairs)) {
    const x = new Float32Array(chunk.buffer, chunk.byteOffset, chunk.length / 4);
    for (let k = 0; k < x.length; k += 2, i++) {
      const v = two(one((x[k] + x[k + 1]) / 2));
      const now = Math.sqrt(Math.max(0, size(v * v)) / wide);
      const sum = before(now) - now;
      if (i >= slow && i % STEP === 0) rises[i / STEP] = 20 * Math.log10((now + 1e-5) / (Math.max(0, sum) / slow + 1e-5));
    }
  }
  return rises;
}

// The times of the moments that sound, a run of keys once, by its first.
const timesOf = (moments) => moments.filter((m) => m.play).flatMap((m) => (m.kind === "keys" ? m.keys.filter((key) => key.play).slice(0, 1) : [m]).map(({ time }) => time));

const middleOf = (sorted) => sorted[sorted.length >> 1];
const up = (a, b) => a - b;

// { seems, count, listen }: whether it seems to, at how many of the moments, and
// the time of the clearest.
async function already(track, moments) {
  const none = { seems: false, count: 0, listen: null };
  const times = timesOf(moments);
  if (times.length < LEAST || !track.pairs) return none;
  const rises = await risesOf(track);
  // The highest rise around each time that lies in the sound.
  const at = (shift) =>
    times.flatMap((time) => {
      const [from, to] = [Math.round(((time + shift - EARLY) * RATE) / STEP), Math.round(((time + shift + LATE) * RATE) / STEP)];
      if (to > rises.length || (shift && from < 0)) return [];
      let rise = -Infinity;
      for (let i = Math.max(0, from); i < to; i++) if (rises[i] > rise) rise = rises[i];
      return [{ time, rise }];
    });
  const score = (found) => (found.length >= LEAST ? middleOf(found.map(({ rise }) => rise).sort(up)) : NaN);
  const moved = [];
  for (let shift = 0.37; shift < 6; shift += 0.29) {
    await breathe();
    moved.push(score(at(shift)), score(at(-shift)));
  }
  const chance = moved.filter(Number.isFinite).sort(up);
  const here = at(0);
  if (!chance.length || here.length < LEAST) return none;
  const bar = Math.max(chance[Math.floor(chance.length * 0.9)], middleOf(chance) + 4);
  if (!(score(here) > bar)) return none;
  const stand = here.filter(({ rise }) => rise > bar);
  return { seems: true, count: stand.length, listen: stand.reduce((a, b) => (b.rise > a.rise ? b : a)).time };
}

module.exports = { already };
