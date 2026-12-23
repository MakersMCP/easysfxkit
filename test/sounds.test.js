"use strict";

// The sounds alone: the same call gives the same samples, two takes are never
// the same one, each is in its place in the stereo picture and as loud as the
// levels count on.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { LIB } = require("./helpers");
const { RATE, same, middle, loudness } = require("./helpers-sound");
const { NAMES, MADE, make } = require(path.join(LIB, "sounds"));

const bytes = (s) => Buffer.concat([s.L, s.R].map((x) => Buffer.from(x.buffer)));

test("the same call gives the same samples, and another seed others", () => {
  for (const name of NAMES) {
    const one = make(name, { seed: 480, side: 0.2 });
    // Another sound made between the two changes nothing.
    make(NAMES[(NAMES.indexOf(name) + 1) % NAMES.length], { seed: 480 });
    const two = make(name, { seed: 480, side: 0.2 });
    assert.ok(bytes(one).equals(bytes(two)), name);
    assert.deepEqual([one.anchor, one.marks, one.seconds], [two.anchor, two.marks, two.seconds], name);
    assert.ok(!bytes(one).equals(bytes(make(name, { seed: 481, side: 0.2 }))), `${name} by another seed`);
  }
});

test("ten presses in a row are ten takes, none the copy of another", () => {
  // A tap and a pop have so little in them that two takes may be near alike.
  const most = (name) => (name === "tap" || name === "pop" ? 0.999 : 0.97);
  for (const name of NAMES) {
    const takes = Array.from({ length: 10 }, (_, i) => middle(make(name, { seed: 16 * (100 + 4 * i) })));
    for (let i = 1; i < takes.length; i++) assert.ok(same(takes[i - 1], takes[i]) < most(name), `${name}, takes ${i} and ${i + 1}: ${same(takes[i - 1], takes[i]).toFixed(3)}`);
  }
});

test("a sound has what the contract says, and starts and ends in nothing", () => {
  for (const name of NAMES) {
    const s = make(name, { seed: 7 });
    assert.equal(s.name, name);
    assert.ok(s.L instanceof Float32Array && s.L.length === s.R.length && s.L.length === Math.round(s.seconds * RATE), name);
    assert.ok(s.seconds > 0.1 && s.seconds < 1.5, `${name} lasts ${s.seconds} s`);
    assert.ok(s.anchor >= 0 && s.anchor < s.seconds, `${name}'s anchor is ${s.anchor}`);
    assert.ok(s.marks.length && s.marks.every(({ what, at }) => typeof what === "string" && at >= 0 && at < s.seconds), name);
    const high = s.L.reduce((a, v) => Math.max(a, Math.abs(v)), 0);
    for (const x of [s.L, s.R]) assert.ok(Math.abs(x[0]) < high / 3000 && Math.abs(x[x.length - 1]) < high / 3000, name);
  }
  const click = make("click", { seed: 7 }).marks;
  assert.deepEqual(click.map(({ what }) => what), ["down", "up"]);
});

test("a slide lasts what it is told, and a button is down as long as it is told", () => {
  const stop = (seconds) => make("slide", { seed: 3, seconds }).marks.find(({ what }) => what === "stop").at;
  for (const seconds of [0.2, 0.34, 1, 3]) assert.ok(Math.abs(stop(seconds) - seconds) < 0.02 * seconds, `${seconds} s: ${stop(seconds)}`);
  for (const hold of [0.05, 0.2]) assert.equal(make("click", { seed: 3, hold }).marks.find(({ what }) => what === "up").at, hold);
});

test("a sound of the picture's left leans to the left, and one of its right to the right", () => {
  const energy = (x) => 10 * Math.log10(x.reduce((sum, v) => sum + v * v, 0));
  const lean = (name, side) => [1, 2, 3, 4, 5, 6].reduce((sum, seed) => {
    const s = make(name, { seed, side });
    return sum + (energy(s.L) - energy(s.R)) / 6;
  }, 0);
  for (const name of NAMES) {
    // The wide keys sit where they do on a board, the enter to the right.
    const [left, middle, right] = [-0.3, 0, 0.3].map((side) => lean(name, side));
    assert.ok(left > middle + 0.5 && middle > right + 0.5, `${name}: ${[left, middle, right].map((v) => v.toFixed(2)).join(", ")} dB`);
  }
});

test("every sound is made as loud as the levels take it for, and a space bar louder than a letter", () => {
  const mean = (name) => Array.from({ length: 12 }, (_, seed) => make(name, { seed: seed + 1 })).reduce((sum, s) => sum + loudness([s.L, s.R]) / 12, 0);
  for (const name of ["tap", "whoosh-in", "slide", "pop"]) assert.ok(Math.abs(mean(name) - MADE) < 0.5, `${name}: ${mean(name).toFixed(2)} LUFS`);
  assert.ok(Math.abs(mean("click") - MADE - 0.7) < 0.3, `click: ${mean("click").toFixed(2)} LUFS`);
  for (const board of ["laptop", "mechanical"]) {
    const [letter, space, enter] = ["letter", "space", "enter"].map((key) => mean(`${board}-${key}`));
    assert.ok(space > letter && space - letter < 5, `${board}: space ${space.toFixed(1)}, letter ${letter.toFixed(1)}`);
    for (const one of [letter, space, enter]) assert.ok(Math.abs(one - MADE) < 3, `${board}: ${one.toFixed(1)} LUFS`);
  }
});

test("which letter a key is changes nothing, and a name that is none is refused", () => {
  for (const board of ["laptop", "mechanical"]) {
    const plain = bytes(make(`${board}-letter`, { seed: 9 }));
    for (const letter of ["a", "q", "p"]) assert.ok(bytes(make(`${board}-letter`, { seed: 9, letter, key: letter })).equals(plain), board);
  }
  for (const name of ["laptop-a", "whoosh-out", "tick", "", undefined, "constructor"]) assert.throws(() => make(name, { seed: 1 }), /^Error: There is no sound named .*The names are click, tap/);
});
