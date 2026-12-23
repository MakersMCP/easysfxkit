"use strict";

// Whether a video's own sound has knocks at its moments already: a sound with
// them says so, also where a microphone heard a key before the screen showed
// it, and music and speech without them do not.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { dir, LIB } = require("./helpers");
const { RATE, music, voice, noise, times, make } = require("./helpers-sound");
const { already } = require(path.join(LIB, "already"));

// Twelve moments over half a minute, no two gaps the same.
const AT = [1.3, 3.1, 4.7, 7.9, 9.2, 11.6, 13.05, 16.4, 18.2, 21.7, 24.1, 27.5];
const clicks = AT.map((time) => ({ kind: "click", play: true, time }));
let files = 0;
function track(x) {
  const file = path.join(dir, `track-${++files}.f32`);
  const both = new Float32Array(2 * x.length);
  x.forEach((v, i) => (both[2 * i] = both[2 * i + 1] = v));
  fs.writeFileSync(file, Buffer.from(both.buffer));
  return { file, pairs: x.length };
}
// `x` with a click `early` seconds before each of `at`, `gain` as loud as it is made.
function clicked(x, { at = AT, early = 0, gain = 1 } = {}) {
  const out = Float32Array.from(x);
  at.forEach((time, i) => make("click", { seed: i }).L.forEach((v, k) => (out[Math.round((time - early) * RATE) + k] += gain * v)));
  return out;
}
// The hat of the music is as quick as a click, so the music lies well under it.
const [song, speech, still] = [times(music(30), 0.1), times(voice(30), 0.5), new Float32Array(30 * RATE)];

test("a sound with a click at every moment says so, and where to listen", async () => {
  for (const [name, x, options] of [["silence", still, {}], ["a room's noise", times(noise(30), 0.01), {}], ["music", song, {}], ["speech", speech, {}], ["speech, the clicks 120 ms early", speech, { early: 0.12 }], ["silence, 120 ms early", still, { early: 0.12 }]]) {
    const got = await already(track(clicked(x, options)), clicks);
    assert.equal(got.seems, true, name);
    assert.ok(got.count >= 6 && got.count <= 12, `${name}: ${got.count}`);
    assert.ok(AT.includes(got.listen), `${name}: ${got.listen}`);
  }
});

test("music, speech, noise and silence alone do not", async () => {
  for (const [name, x] of [["silence", still], ["a room's noise", times(noise(30), 0.01)], ["music", song], ["speech", speech]]) assert.deepEqual(await already(track(x), clicks), { seems: false, count: 0, listen: null }, name);
});

test("clicks elsewhere are not clicks at the moments", async () => {
  assert.equal((await already(track(clicked(still, { at: AT.map((time) => time + 0.9) })), clicks)).seems, false);
});

test("fewer than three moments tell nothing, and a run of keys is one of them", async () => {
  const x = track(clicked(still));
  assert.equal((await already(x, clicks.slice(0, 2))).seems, false);
  const run = { kind: "keys", play: true, time: AT[0], keys: AT.slice(0, 6).map((time) => ({ time, play: true })) };
  assert.equal((await already(x, [run])).seems, false);
  assert.equal((await already(x, [run, ...clicks.slice(6, 8)])).seems, true);
  // One that does not play is not asked about.
  assert.equal((await already(x, clicks.map((m, i) => ({ ...m, play: i < 2 })))).seems, false);
});

test("a sound that ends before the moments, or is hardly there, asks nothing and breaks nothing", async () => {
  for (const seconds of [0, 0.01, 0.05, 1]) assert.equal((await already(track(new Float32Array(seconds * RATE)), clicks)).seems, false, String(seconds));
});
