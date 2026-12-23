"use strict";

// The laying itself, on raw files with no video: where each sample goes, what
// gives way under the ceiling, and that how a sound is cut into pieces shows
// nowhere.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { dir, LIB } = require("./helpers");
const { RATE, db, made, noise, music, times, truePeak } = require("./helpers-sound");
const { samplesOf, takeAll, placeAll, readAt } = require(path.join(LIB, "mix"));
const { make } = require(path.join(LIB, "sounds"));

let files = 0;
const fresh = () => path.join(dir, `raw-${++files}.f32`);
function raw(L, R = L) {
  const x = new Float32Array(2 * L.length);
  for (let i = 0; i < L.length; i++) [x[2 * i], x[2 * i + 1]] = [L[i], R[i]];
  const file = fresh();
  fs.writeFileSync(file, Buffer.from(x.buffer));
  return file;
}
function sides(file) {
  const fd = fs.openSync(file, "r");
  const x = readAt(fd, 0, fs.fstatSync(fd).size / 8);
  fs.closeSync(fd);
  return { L: x.filter((_, i) => i % 2 === 0), R: x.filter((_, i) => i % 2 === 1) };
}
// Lays `sounds` ([name, time, gain and more]) over `old`, or null, in `seconds`.
function place(sounds, { old = null, seconds = 5, ceiling = -1 } = {}) {
  const [takes, effects] = [fresh(), fresh()];
  const list = sounds.map(([name, time, gain = 1, more = {}], i) => ({ name, seed: 7 + i, side: 0, seconds: undefined, on: null, time, gain, ...more }));
  const placed = takeAll(list, takes);
  fs.writeFileSync(effects, "");
  const gave = placeAll({ old, takes, effects, length: Math.round(seconds * RATE), ceiling: 10 ** (ceiling / 20), sounds: placed.map((p, i) => ({ ...p, gain: list[i].gain })) });
  return { list, held: gave.map((one) => one.held), gave, effects, ...sides(effects) };
}

test("each sound starts where its moment needs it, and nothing else is there", () => {
  const got = place([["click", 1], ["laptop-letter", 2], ["whoosh-in", 3.2], ["click", 4, 1, { on: "up" }]]);
  const want = new Float32Array(5 * RATE);
  got.list.forEach(({ name, seed, time, on }) => {
    const s = make(name, { seed });
    const mark = on ? s.marks.find(({ what }) => what === on).at : 0;
    const at = Math.round((time - s.anchor - mark) * RATE);
    s.L.forEach((v, i) => (want[at + i] += v));
  });
  assert.equal(got.L.length, want.length);
  got.L.forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 1e-7, `sample ${i}`));
  assert.deepEqual(got.held, [0, 0, 0, 0]);
});

test("a sound that would begin before the video loses its first part, and one past its end its last", () => {
  const got = place([["whoosh-in", 0.05], ["pop", 1.95]], { seconds: 2 });
  const [whoosh, pop] = [make("whoosh-in", { seed: 7 }), make("pop", { seed: 8 })];
  const cut = Math.round((whoosh.anchor - 0.05) * RATE);
  for (let i = 0; i < 2000; i++) assert.ok(Math.abs(got.L[i] - whoosh.L[cut + i]) < 1e-7);
  const at = Math.round(1.95 * RATE);
  for (let i = at; i < 2 * RATE; i++) assert.ok(Math.abs(got.L[i] - pop.L[i - at]) < 1e-7);
  assert.equal(got.L.length, 2 * RATE);
  // Wholly past the end: nothing, and no error.
  assert.deepEqual(place([["pop", 3]], { seconds: 2 }).held, [0]);
});

test("only the effect gives way: old and effect together stay under the ceiling, and the old sound is what it was", () => {
  const old = times(music(4), 1);
  const high = old.reduce((a, v) => Math.max(a, Math.abs(v)), 0);
  const L = times(old, 10 ** (-1.2 / 20) / high);
  const file = raw(L);
  const before = fs.readFileSync(file);
  const got = place(Array.from({ length: 12 }, (_, i) => ["click", 0.3 + 0.3 * i, 2]), { old: file, seconds: 4 });
  const sum = L.map((v, i) => v + got.L[i]);
  const peak = db(truePeak([sum]));
  assert.ok(peak <= Math.max(-1, db(truePeak([L]))) + 0.1, `the sum peaks at ${peak.toFixed(2)} dBTP`);
  assert.ok(got.held.some((v) => v > 0), got.held.join(", "));
  assert.ok(fs.readFileSync(file).equals(before));
  // Laid with no ceiling the same effects do pass it, so there was something to hold.
  const free = place(Array.from({ length: 12 }, (_, i) => ["click", 0.3 + 0.3 * i, 2]), { old: file, seconds: 4, ceiling: 40 });
  assert.ok(db(truePeak([L.map((v, i) => v + free.L[i])])) > -0.5);
});

test("where the old sound is over the ceiling by itself, the effect adds nothing to its peaks", () => {
  // A swing of 100 Hz that is turned up too far.
  const L = made(2, (t) => 1.2 * Math.sin(2 * Math.PI * 100 * t));
  const got = place([["click", 0.5, 1], ["pop", 1, 1], ["laptop-space", 1.5, 1]], { old: raw(L), seconds: 2 });
  const [with_, without] = [truePeak([L.map((v, i) => v + got.L[i])]), truePeak([L])];
  assert.ok(db(with_) <= db(without) + 0.05, `${db(with_).toFixed(2)} and ${db(without).toFixed(2)} dBTP`);
  assert.ok(got.L.some((v) => Math.abs(v) > 0.01), "the effects are still there between the peaks");
});

test("the effects alone stay under the ceiling, as they are a file of their own", () => {
  const got = place([["click", 0.5, 20], ["mechanical-space", 0.55, 20], ["pop", 1, 20]], { seconds: 2 });
  const peak = db(truePeak([got.L, got.R]));
  assert.ok(peak < -0.9 && peak > -4, `${peak.toFixed(2)} dBTP`);
  assert.ok(got.held.every((v) => v > 3), got.held.join(", "));
});

test("so they do where a loud old sound swings the other way at every peak of theirs, and what held them is told", () => {
  // Ten clicks one on another, over an old sound that takes most of each away.
  const s = make("click", { seed: 7 });
  const all = Array.from({ length: 10 }, () => ["click", 1, 4, { seed: 7 }]);
  const old = new Float32Array(2 * RATE);
  const at = Math.round((1 - s.anchor) * RATE);
  s.L.forEach((v, i) => (old[at + i] = -30 * v));
  const got = place(all, { old: raw(old), seconds: 2 });
  assert.ok(db(truePeak([got.L, got.R])) < -0.9, `${db(truePeak([got.L, got.R])).toFixed(2)} dBTP`);
  assert.ok(got.gave.some((one) => one.held > 1 && one.alone));
  // Over an old sound that swings along, it is that one that leaves no room.
  const along = place([["click", 1, 1]], { old: raw(old.map((v) => -v / 12)), seconds: 2 });
  assert.ok(along.gave[0].held > 0.1 && !along.gave[0].alone, JSON.stringify(along.gave));
});

test("the loudness told of each sound is the one it has in the file", () => {
  const { loudest } = require(path.join(LIB, "levels"));
  const got = place([["click", 0.6, 1.3], ["pop", 1.6, 8], ["whoosh-in", 3, 0.5], ["laptop-letter", 4, 1]], { seconds: 5 });
  got.gave.forEach(({ loud }, i) => {
    const [from, to] = [[0, 1.2], [1.2, 2.3], [2.3, 3.7], [3.7, 5]][i].map((t) => Math.round(t * RATE));
    assert.ok(Math.abs(loud - loudest([got.L.subarray(from, to), got.R.subarray(from, to)])) < 0.1, `sound ${i}: ${loud}`);
  });
});

test("nor does the effect alone go over it where the old sound swings the other way", () => {
  const s = make("click", { seed: 7 });
  const old = new Float32Array(2 * RATE);
  s.L.forEach((v, i) => (old[RATE + i] = -9 * v));
  const got = place([["click", 1, 14]], { old: raw(old), seconds: 2 });
  const peak = db(truePeak([got.L, got.R]));
  assert.ok(peak < -0.9 && peak > -4, `${peak.toFixed(2)} dBTP`);
});

test("laying a second time with a lower ceiling starts from nothing", () => {
  const [takes, effects] = [fresh(), fresh()];
  const placed = takeAll([{ name: "click", seed: 1, side: 0, time: 1, on: null }], takes);
  fs.writeFileSync(effects, "");
  const lay = (ceiling) => placeAll({ old: null, takes, effects, length: 2 * RATE, ceiling, sounds: placed.map((p) => ({ ...p, gain: 1 })) });
  lay(0.89);
  const once = fs.readFileSync(effects);
  lay(0.1);
  lay(0.89);
  assert.ok(fs.readFileSync(effects).equals(once));
});

test("the sum is the same in pieces of any size, and a file that ends before counts as silence", async () => {
  const [a, b] = [raw(noise(1.5, 1), noise(1.5, 2)), raw(noise(1, 3))];
  const all = async (size) => {
    const out = [];
    for await (const piece of samplesOf([a, b], 2 * RATE, size)) out.push(piece);
    return Buffer.concat(out);
  };
  const whole = await all(1 << 20);
  assert.equal(whole.length, 2 * RATE * 8);
  for (const size of [777, 4096, 48000]) assert.ok((await all(size)).equals(whole), String(size));
  assert.ok(whole.subarray(1.5 * RATE * 8).every((v) => v === 0));
});
