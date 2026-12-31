"use strict";

// How loud an effect sits: a set way under what is heard where it lands. The
// video's own sound is listened to once, as it is read, and only its loudness
// in steps of 10 ms is kept (Ear), so nothing here holds samples of a long
// sound. Loudness is that of ITU-R BS.1770, in LUFS.

const { RATE } = require("./audio");

// How far a click sits under what is heard there, dB, and how much over the
// whole a passage counts at most, so that a shout lifts no effect to its height.
const UNDER = 10;
const LIFT = 6;
// What a sound that is not there counts as.
const SILENT = -14;
// The kinds against a click, dB, and how each key of a run gives way to the one
// before, by its place in the run, down to SINK_MOST.
const FAMILY = { click: 0, popup: 0, keys: -3, slide: -3, scroll: -3, cut: -3 };
const SINK = 0.5;
const SINK_MOST = 3;

// The samples of a piece of a pipe. Floats start at a multiple of 4 in memory, and such
// a piece may not.
function floatsOf(buffer) {
  const at = buffer.byteOffset % 4 ? new Uint8Array(buffer) : buffer;
  return new Float32Array(at.buffer, at.byteOffset, at.length / 4);
}

const lufs = (energy) => (energy > 0 ? -0.691 + 10 * Math.log10(energy) : -Infinity);

// BS.1770's weighting at 48 kHz, two filters one after the other, for one
// channel: gives the square of each sample's weighted value.
const [B0, B1, B2, A1, A2] = [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585];
const [C1, C2] = [-1.99004745483398, 0.99007225036621];
class Weighted {
  constructor() {
    this.s = new Float64Array(6);
  }
  // Adds the weighted energy of x[from], x[from + step] and on to `sums`, one of
  // them for each `wide` samples, the first at the place `place`.
  run(x, from, step, sums, place, wide) {
    let [x1, x2, y1, y2, z1, z2] = this.s;
    let bin = Math.floor(place / wide);
    let left = wide - (place % wide);
    let sum = 0;
    for (let i = from; i < x.length; i += step) {
      const v = x[i];
      const y = B0 * v + B1 * x1 + B2 * x2 - A1 * y1 - A2 * y2;
      const z = y - 2 * y1 + y2 - C1 * z1 - C2 * z2;
      x2 = x1;
      x1 = v;
      y2 = y1;
      y1 = y;
      z2 = z1;
      z1 = z;
      sum += z * z;
      if (--left === 0) {
        sums[bin++] += sum;
        sum = 0;
        left = wide;
      }
    }
    if (sum) sums[bin] += sum;
    // What is left of a sound that has ended would fall for minutes through
    // numbers so small that each step takes many times as long.
    this.s = Float64Array.from([x1, x2, y1, y2, z1, z2], (v) => (Math.abs(v) < 1e-30 ? 0 : v));
  }
}

// The loudest `millis` of a sound, in LUFS: a click is over long before the 400
// ms of a meter are, and the ear adds up about 100 to 200.
function loudest(ears, millis = 100) {
  const wide = Math.round((millis / 1000) * RATE);
  const step = 48;
  const bins = new Float64Array(Math.ceil((ears[0].length + 2 * wide) / step) + 1);
  for (const ear of ears) {
    const x = new Float64Array(ear.length + 2 * wide);
    x.set(ear, wide);
    new Weighted().run(x, 0, 1, bins, 0, step);
  }
  const n = wide / step;
  let best = 0;
  let sum = 0;
  for (let i = 0; i < bins.length; i++) {
    sum += bins[i] - (i >= n ? bins[i - n] : 0);
    if (sum > best) best = sum;
  }
  return lufs(best / wide);
}

// The energy of a sound in seven bands an octave apart, in steps of 100 ms, of
// both sides as one. What tells music and speech from the noise of a room is that
// they change within their bands, a chord to the next, a vowel to the next, also
// where the sum of all is nearly as loud all the time.
const BANDS = [125, 250, 500, 1000, 2000, 4000, 8000];
const STEP = RATE / 10;
class Bands {
  constructor() {
    this.filters = BANDS.map((hz) => {
      const w = (2 * Math.PI * hz) / RATE;
      const wide = Math.sin(w) / 2.4;
      return { b: wide / (1 + wide), a1: (-2 * Math.cos(w)) / (1 + wide), a2: (1 - wide) / (1 + wide), s: new Float64Array(4), steps: [] };
    });
  }
  // Adds what comes, interleaved, from the sample `place` of each side on.
  take(x, place) {
    // Not in equal parts, so that nothing goes that is on both sides turned round.
    const n = x.length / 2;
    const both = new Float64Array(n);
    for (let i = 0; i < n; i++) both[i] = x[2 * i] + 0.6 * x[2 * i + 1];
    for (const { b, a1, a2, s, steps } of this.filters) {
      let [x1, x2, y1, y2] = s;
      for (let i = 0; i < n; ) {
        const step = Math.floor((place + i) / STEP);
        const end = Math.min(n, (step + 1) * STEP - place);
        let sum = 0;
        for (; i < end; i++) {
          const v = both[i];
          const y = b * (v - x2) - a1 * y1 - a2 * y2;
          x2 = x1;
          x1 = v;
          y2 = y1;
          y1 = y;
          sum += y * y;
        }
        steps[step] = (steps[step] || 0) + sum;
      }
      s.set([x1, x2, y1, y2].map((v) => (Math.abs(v) < 1e-30 ? 0 : v)));
    }
  }
  changes() {
    return changing(this.filters.map(({ steps }) => steps));
  }
}
// How far a sound changes within its bands, dB, from the energy of each in steps
// of 100 ms: in each what its loudest tenth is over what all but a twentieth is
// louder than, in windows of 400 ms, and of the seven the third. A coder can leave
// holes in one or two of a noise's. A band that is hardly there, 50 dB under the
// strongest, says nothing.
function changing(bands) {
  const sums = bands.map((steps) => steps.reduce((sum, v) => sum + v, 0));
  const least = Math.max(...sums) * 1e-5;
  if (!(least > 0)) return 0;
  // The silence before it begins and after it has ended is no part of it.
  const heard = (k) => bands.some((steps) => steps[k] > 1e-12);
  let from = 0;
  let to = bands[0].length;
  while (from < to && !heard(from)) from++;
  while (to > from && !heard(to - 1)) to--;
  return bands
    .map((steps, k) => (sums[k] < least ? 0 : spread(Float64Array.from(windows(steps.slice(from, to), 4, 1)))))
    .sort((a, b) => b - a)[2];
}
// How far the loudest tenth of some energies is over what all but a twentieth of
// them is louder than, dB.
function spread(all, most = Infinity) {
  if (!all.length) return 0;
  all.sort();
  const top = Math.max(1, Math.min(most, Math.floor(all.length / 10)));
  const floor = all[Math.floor(all.length / 20)];
  return floor > 0 ? 10 * Math.log10(mean(all.subarray(all.length - top)) / floor) : Infinity;
}

// Listens to a sound as it goes by, in Buffers of interleaved stereo floats.
const BIN = RATE / 100;
class Ear {
  constructor() {
    this.ears = [new Weighted(), new Weighted()];
    this.bands = new Bands();
    this.sums = new Float64Array(6000);
    this.pairs = 0;
    // How many samples are no number, or a million times full scale: damage.
    this.wrong = 0;
  }
  take(buffer) {
    const x = floatsOf(buffer);
    const end = this.pairs + x.length / 2;
    if (end / BIN + 1 > this.sums.length) {
      const longer = new Float64Array(Math.ceil((2 * end) / BIN) + 2);
      longer.set(this.sums);
      this.sums = longer;
    }
    for (let i = 0; i < x.length; i++) if (!(Math.abs(x[i]) < 1e6)) this.wrong++;
    if (!this.wrong) {
      this.ears.forEach((ear, side) => ear.run(x, side, 2, this.sums, this.pairs, BIN));
      this.bands.take(x, this.pairs);
    }
    this.pairs = end;
  }
  // What heardIn() makes of all of it, with the `bins` near() reads.
  own() {
    const bins = this.bins();
    return { bins, ...heardIn(bins, this.bands.changes()) };
  }
  // The mean energy of each whole 10 ms, and of what the last one has.
  bins() {
    const bins = this.sums.slice(0, Math.ceil(this.pairs / BIN));
    for (let i = 0; i < bins.length; i++) bins[i] /= Math.min(BIN, this.pairs - i * BIN);
    return bins;
  }
}

// The mean energy of windows of `wide` bins, one every `hop`.
function windows(bins, wide, hop) {
  const out = [];
  if (bins.length <= wide) return bins.length ? [bins.reduce((sum, v) => sum + v, 0) / bins.length] : out;
  let sum = 0;
  for (let i = 0; i < bins.length; i++) {
    sum += bins[i] - (i >= wide ? bins[i - wide] : 0);
    if (i + 1 >= wide && (i + 1 - wide) % hop === 0) out.push(Math.max(0, sum) / wide);
  }
  return out;
}
const mean = (values) => values.reduce((sum, v) => sum + v, 0) / values.length;

// How loud a whole sound is, as R128's integrated loudness has it, but with
// nothing left out for being under -70 LUFS: what is 50 dB under the loudest
// part is left out in its place, so a sound turned down by some dB is that many
// quieter, however quiet it is.
function integrated(bins) {
  const all = windows(bins, 40, 10);
  const most = all.reduce((best, v) => Math.max(best, v), 0);
  const heard = all.filter((v) => v > most * 1e-5);
  if (!heard.length) return -Infinity;
  const gate = mean(heard) / 10;
  return lufs(mean(heard.filter((v) => v > gate)));
}

// How far the louder passages stand over the sound's own floor, dB: its loudest
// two seconds, a tenth of it at most, over what all but a twentieth of it is
// louder than, in windows of 100 ms. The silence before a sound begins and
// after it has ended, as where it is shorter than the picture, is no floor of
// it; silence between two passages is.
function passages(bins) {
  let from = 0;
  let to = bins.length;
  while (from < to && !(bins[from] > 1e-14)) from++;
  while (to > from && !(bins[to - 1] > 1e-14)) to--;
  return spread(Float64Array.from(windows(bins.subarray(from, to), 10, 5)), 40);
}

// What the whole sound counts as, in LUFS, from how loud it is, how far its
// passages stand over its floor (`over`) and how far it changes within its bands
// (`moves`): the one or the other tells of something over a floor. Such a sound
// counts as loud as it is. A floor alone, as the noise of a room, does so only
// down to STEADY, and further down the more as silence the quieter it is, a dB for
// a dB, until it is SILENT from -46 LUFS down. One turns into the other over the
// stretch from the first to the second of OVER, of MOVES or of the two together,
// BOTH, dB. Noise of 5 s has up to 2.2 and 1.7 of them, coded for little room too, and
// 3.6 together; music and a voice over a hiss have the second of one, and 5 s of music
// without a pause at least 3.1 and 2.3, and 6.3 together. So whatever a sound is turned up or down by, an effect
// moves by no more, and one that is hardly there at all, past BARELY, comes to
// silence the same way.
const STEADY = -30;
const BARELY = -70;
const OVER = [3, 10];
const MOVES = [2, 5];
const BOTH = [4, 6];
const turned = (loud, at) => Math.max(loud, Math.min(SILENT, 2 * at - loud));
const along = (value, [from, to]) => Math.min(1, Math.max(0, (value - from) / (to - from)));
const share = (over, moves) => Math.max(along(over, OVER), along(moves, MOVES), along(over + moves, BOTH));
function countsAs(loud, over, moves = 0) {
  if (loud === -Infinity) return SILENT;
  const part = share(over, moves);
  return part * turned(loud, BARELY) + (1 - part) * turned(loud, STEADY);
}

// What a sound is, in a word: silence, a noise alone, a sound that is very
// quiet, or one that is not.
const QUIET = -40;
const NOTHING = -90;
function wordFor(loud, part) {
  if (loud < NOTHING) return "silence";
  if (loud < STEADY && part < 0.5) return "noise";
  return loud < QUIET ? "quiet" : "sound";
}

// What the bins of a sound tell, and how far it changes within its bands: how loud
// it is, what it counts as, its word, and whether it counts as so much more than
// it is, for being steady, that an effect comes nearer to it than 6 dB or over it.
function heardIn(bins, moves = 0) {
  const loud = integrated(bins);
  const over = passages(bins);
  const counts = countsAs(loud, over, moves);
  return { loud, over, moves, counts, heard: wordFor(loud, share(over, moves)), steady: loud >= NOTHING && counts - turned(loud, BARELY) > 4 };
}

// How loud the 400 ms around a time are.
function near(bins, time) {
  const middle = Math.round(time * 100);
  const [from, to] = [Math.max(0, middle - 20), Math.min(bins.length, middle + 20)];
  let sum = 0;
  for (let i = from; i < to; i++) sum += bins[i];
  return to > from ? lufs(sum / (to - from)) : -Infinity;
}

// How loud an effect at `time` is meant to be, in its loudest 100 ms: UNDER what
// is heard there, by its kind, and as the `place`th key of a run from 0. `own`
// is what heardIn() gave of the video's sound with its `bins`, or null.
function aim(own, kind, time, place = 0) {
  const whole = own ? own.counts : SILENT;
  const there = own ? Math.max(whole, Math.min(near(own.bins, time), whole + LIFT)) : whole;
  return there - UNDER + FAMILY[kind] - (kind === "keys" ? Math.min(SINK_MOST, SINK * place) : 0);
}

module.exports = { floatsOf, Ear, heardIn, changing, integrated, passages, countsAs, near, aim, loudest, lufs, QUIET };
