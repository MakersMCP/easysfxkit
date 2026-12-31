"use strict";

// The look at the finished file before it is handed over: the picture's packets
// are the ones the video had, each at its time, every sound is within a
// millisecond of its place, and how loud it is and how high it peaks is read
// from the file itself. A miss ends the run, and the out folder stays as it was.

const fs = require("node:fs");
const path = require("node:path");
const { RATE, run, measureFile, reason } = require("./audio");
const { breathe } = require("./breathe");
const { packetsOf } = require("./packets");
const { readAt } = require("./mix");
const { damaged, ownLines, unnamed } = require("./unread");
const { SOUND, along, copyOf } = require("./video");

// The file is the run's own: it is opened by its name from its own folder, and
// not as a file of the user's.
async function read(file, format, args, options = {}, by = run) {
  const name = path.basename(file);
  let why;
  try {
    const ran = await by(["-v", "error", "-copyts", "-f", format, "-i", name, ...args], null, { cwd: path.dirname(file), ...options });
    if (!damaged(ownLines(ran.said, name))) return ran;
    why = "it is cut short";
  } catch (err) {
    if (err.stopped || err.unstarted || err.said === undefined) throw err;
    why = reason(unnamed(err.said, name), err.exit);
  }
  throw refused(file, `cannot be read back (${why})`);
}
const refused = (file, why) => new Error(`The ${path.basename(file)} this run wrote ${why}, so it was not put in place`);

// The picture's packets: the hash probe() makes over them, when the first is
// shown, in seconds, and the times of all from there.
async function picture(file, format) {
  const { hash, packets, unit } = await read(file, format, ["-map", "0:V:0", "-c", "copy"], {}, packetsOf);
  const times = packets.map(({ at }) => at * unit).sort((a, b) => a - b);
  return { hash, start: times[0] || 0, times: times.map((t) => t - times[0]) };
}

// Whether the packets with this hash are the video's own. As they are, or, where
// the video is of a kind that writes H.264 or HEVC another way, as MPEG-TS does
// with a start code before each part and an MP4 with its length, or was written by
// Chrome, which begins each AV1 picture with two bytes ffmpeg leaves out, or is cut to
// its end, as ffmpeg writes them: held against a copy it makes of the video's picture
// alone.
async function same(info, hash) {
  return hash === info.picture || hash === (await packetsOf(["-v", "error", "-f", SOUND[info.container].format, "-i", "pipe:0", "-map", "0:V:0", "-c", "copy"], copyOf(info))).hash;
}

// A sound is looked for this far to each side of its place, and may be off by
// this much, in samples.
const SEARCH = Math.round(0.003 * RATE);
const OFF = Math.round(0.001 * RATE);
// Where a sound is looked at, in seconds from its moment: around its knock, or
// for one that swells along it.
const SHORT = [-0.01, 0.03];
const LONG = [-0.05, 0.15];
const LASTS = new Set(["cut", "slide", "scroll"]);
// Quieter than this, dB under full scale, a coder may leave a sound out, and
// less alike than this the two are not the same sound.
const HEARD = 10 ** (-75 / 20);
const ALIKE = 0.5;

// Both sides as one, between about 1 and 5 kHz: the mean of WIDE samples less the
// mean of the WIDE before. What is slow in a sound does not say where it sits,
// and above that the coder of AAC puts noise of its own in the place of noise.
const WIDE = 5;
function quick(x) {
  const out = new Float32Array(x.length / 2);
  const at = (i) => (i < 0 ? 0 : x[2 * i] + x[2 * i + 1]);
  let now = 0;
  let before = 0;
  for (let i = 0; i < out.length; i++) {
    now += at(i) - at(i - WIDE);
    before += at(i - WIDE) - at(i - 2 * WIDE);
    out[i] = i < 2 * WIDE ? 0 : now - before;
  }
  return out;
}

// How many samples `got` lies after `want`, which is SEARCH shorter on each side,
// and how alike the two are there, 0 to 1.
function shiftOf(got, want) {
  let energy = 0;
  for (const v of want) energy += v * v;
  let own = 0;
  for (let i = 0; i < want.length; i++) own += got[i] * got[i];
  let best = { alike: 0, shift: 0 };
  for (let k = 0; k <= 2 * SEARCH; k++) {
    let sum = 0;
    for (let i = 0; i < want.length; i++) sum += got[k + i] * want[i];
    const alike = sum / Math.sqrt(energy * own || 1);
    if (alike > best.alike) best = { alike, shift: k - SEARCH };
    own += got[k + want.length] * got[k + want.length] - got[k] * got[k];
  }
  return best;
}

// Reads the finished `file` back against the video it was made of (`info`) and
// against what was given to the coder: the files `old`, or null, and `effects`,
// `length` samples long, with the `time` and `kind` of each of its `sounds`. Gives
// { lufs, peak, off }: how loud it is, its true peak, and how far the sounds are
// off their places at most, in milliseconds, or null where none was loud enough
// to tell.
async function look(file, info, { old, effects, length, sounds }) {
  const { format } = SOUND[info.container];
  const seen = await picture(file, format);
  // After the last picture the video shows a copy can show some that it hides.
  const more = seen.times.length - info.times.length;
  if (more < 0 || more > along(info) || !(await same(info, seen.hash))) throw refused(file, "does not hold the video's picture packet for packet");
  // A WebM tells its times in whole milliseconds, and so may the video.
  if (info.times.some((t, i) => Math.abs(t - seen.times[i]) > 0.00151)) throw refused(file, "shows the video's pictures at other times");

  const windows = sounds.map(({ time, kind }) => {
    const [from, to] = (LASTS.has(kind) ? LONG : SHORT).map((s) => Math.round((time + s) * RATE));
    const start = Math.max(0, Math.min(from, length - 1));
    return { start, pairs: Math.max(0, Math.min(to, length) - start) };
  });
  const measured = measureFile(file, format);
  // Until both are awaited below, an error of this one is not left unheard.
  measured.catch(() => {});
  const off = await places(file, format, seen.start, windows, { old, effects, length });
  const { integrated, truePeak } = await measured;
  return { lufs: integrated, peak: truePeak, off };
}

// The windows' sounds held against the finished sound as it is decoded, each
// once it has gone by, so no more of it is held than the longest window needs.
async function places(file, format, start, windows, { old, effects, length }) {
  const fds = [old, effects].filter(Boolean).map((name) => fs.openSync(name, "r"));
  const waiting = windows.map((w) => ({ ...w, from: w.start - SEARCH, got: null })).sort((a, b) => a.from - b.from);
  let worst = null;
  let pairs = 0;
  let first = 0;
  let rest = Buffer.alloc(0);
  const judge = (w) => {
    const want = new Float32Array(2 * w.pairs);
    for (const fd of fds) readAt(fd, w.start, w.pairs).forEach((v, i) => (want[i] += v));
    if (!want.some((v) => Math.abs(v) > HEARD)) return;
    const { alike, shift } = shiftOf(quick(w.got), quick(want));
    if (alike < ALIKE || Math.abs(shift) > OFF) throw refused(file, `does not hold the sound of ${(w.start / RATE).toFixed(3)} s within a millisecond of its place`);
    worst = Math.max(worst || 0, (Math.abs(shift) * 1000) / RATE);
  };
  const each = async (chunk) => {
    const all = rest.length ? Buffer.concat([rest, chunk]) : chunk;
    const end = all.length - (all.length % 8);
    rest = Buffer.from(all.subarray(end));
    const x = new Float32Array(new Uint8Array(all.subarray(0, end)).buffer);
    const to = pairs + x.length / 2;
    for (let k = first; k < waiting.length && waiting[k].from < to; k++) {
      const w = waiting[k];
      const size = w.pairs + 2 * SEARCH;
      if (w.from + size <= pairs) continue;
      w.got = w.got || new Float32Array(2 * size);
      const a = Math.max(w.from, pairs);
      const b = Math.min(w.from + size, to);
      w.got.set(x.subarray(2 * (a - pairs), 2 * (b - pairs)), 2 * (a - w.from));
    }
    pairs = to;
    await done(to);
  };
  // Judges the windows that have gone by at `to`, and lets go of them.
  const done = async (to) => {
    for (let k = first; k < waiting.length && waiting[k].from < to; k++) {
      const w = waiting[k];
      if (!w.pairs || w.judged || (to !== Infinity && w.from + w.pairs + 2 * SEARCH > to)) continue;
      await breathe();
      w.got = w.got || new Float32Array(2 * (w.pairs + 2 * SEARCH));
      judge(w);
      w.judged = true;
      w.got = null;
    }
    while (first < waiting.length && (waiting[first].judged || !waiting[first].pairs)) first++;
  };
  try {
    await read(file, format, ["-map", "0:a:0", "-vn", "-af", `asetpts=PTS-round(${start.toFixed(6)}/TB),aresample=${RATE}:async=1:first_pts=0`, "-ac", "2", "-f", "f32le", "pipe:1"], { each });
    // A coder may put some silence after the sound, and never ends before it.
    if (pairs < length - OFF) throw refused(file, `holds ${(pairs / RATE).toFixed(3)} s of sound, and was given ${(length / RATE).toFixed(3)}`);
    await done(Infinity);
  } finally {
    for (const fd of fds) fs.closeSync(fd);
  }
  return worst;
}

module.exports = { look, shiftOf, quick };
