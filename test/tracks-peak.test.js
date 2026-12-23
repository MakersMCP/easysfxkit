"use strict";

// The ceiling in the finished file, over old sounds from quiet to far too hot,
// and what a run repeats: the same call twice, and the call less one moment.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { film } = require("./helpers");
const { RATE, db, music, noise, times, truePeak, sounding, laid, heard } = require("./helpers-sound");

const bare = () => film("bare.mp4", { seconds: 6 });
const song = music(6);
const high = truePeak([song]);
const CLICKS = Array.from({ length: 14 }, (_, i) => [0.4 + 0.4 * i, i % 3 ? "click" : "popup"]);

// What the old sound alone comes to when it is coded once more, by a run whose
// only effect is far too quiet to be heard.
for (const [name, peak] of [["quiet", -30], ["usual", -6], ["at the ceiling", -1], ["at full scale", 0], ["over full scale", 3]]) {
  test(`an old sound that is ${name}: the effects lift no peak over -1 dBTP`, async () => {
    const x = times(song, 10 ** (peak / 20) / high);
    const file = sounding(`peak${peak}.mov`, bare(), [x]);
    const { laid: got, video } = await laid(file, CLICKS, { level: 6 });
    const alone = await laid(file, [[0.4, "popup"]], { level: -60 });
    const [now, was] = [video, alone.video].map((one) => {
      const { L, R } = heard(one);
      return db(truePeak([L, R]));
    });
    assert.ok(now <= Math.max(-1, was) + 0.15, `${now.toFixed(2)} dBTP, and ${was.toFixed(2)} without the effects`);
    assert.ok(Math.abs(got.after.peak - now) < 0.2, `the report says ${got.after.peak}, the file ${now.toFixed(2)}`);
    assert.ok(got.encodes >= 1 && got.encodes <= 4);
// What the old sound does alone is no reason to code it all again.
    assert.ok(got.encodes <= 2 && !got.notes.some((note) => /after 4 encodes/.test(note)), `${got.encodes} encodes; ${got.notes.join("; ")}`);
    if (peak === 3) assert.ok(got.notes.some((note) => /held back by more than 1 dB/.test(note)) && got.sounds.some(({ held }) => held > 1), got.notes.join("; "));
    if (peak <= -6) assert.ok(got.sounds.every(({ held }) => held === 0));
  });
}

test("effects that the coder lifts over the ceiling are laid lower and coded again, four times at most", async () => {
  const { laid: got, video } = await laid(bare(), CLICKS.map(([time]) => [time, "cut"]), { level: 20 });
  const { L, R } = heard(video);
  assert.ok(got.encodes > 1 && got.encodes <= 4, String(got.encodes));
  assert.ok(db(truePeak([L, R])) <= -0.9, `${db(truePeak([L, R])).toFixed(2)} dBTP`);
});

test("a click in a loud noise that is alike on both sides stays, and lifts no peak", async () => {
  const hiss = noise(6);
  const file = sounding("hiss.mov", bare(), [times(hiss, 10 ** (-2.2 / 20) / truePeak([hiss]))]);
  const { laid: got } = await laid(file, CLICKS.map(([time], i) => [time, "click", { side: i % 2 ? 1 : -1 }]));
  assert.ok(got.after.peak <= -1, `${got.after.peak} dBTP after ${got.encodes} encodes`);
  assert.ok(got.sounds.every(({ held }) => held < 6), got.sounds.map(({ held }) => held).join(", "));
});

const bytes = (one) => [one.video, one.effects].map((file) => fs.readFileSync(file));
const old = () => sounding("again.mov", bare(), [times(song, 0.3 / high)]);
const LIST = [[0.5, "click"], [1, "cut"], [1.5, "keys", { letters: [1.52, 1.64, 1.8, 1.92] }], [3, "slide", { end: 3.6 }], [4, "popup"], [5, "click"]];

test("the same call gives the same files, byte for byte", async () => {
  const [one, two] = [await laid(old(), LIST), await laid(old(), LIST)];
  bytes(one).forEach((file, i) => assert.ok(file.equals(bytes(two)[i])));
  assert.deepEqual(one.laid, two.laid);
});

test("the call less one moment is the same everywhere else", async () => {
  const one = await laid(old(), LIST);
  const two = await laid(old(), (info) => {
    const { listed } = require("./helpers-sound");
    return listed(info, LIST).map((m) => (m.n === 5 ? { ...m, play: false, why: "asked" } : m));
  });
  const [a, b] = [heard(one.effects).L, heard(two.effects).L];
  const [from, to] = [3.99 * RATE, 4.4 * RATE];
  for (let i = 0; i < a.length; i++) if (i < from || i > to) assert.equal(a[i], b[i], `sample ${i}`);
  assert.ok(a.subarray(from, to).some((v) => Math.abs(v) > 0.005) && b.subarray(from, to).every((v) => v === 0));
  assert.deepEqual(two.laid.sounds, one.laid.sounds.filter(({ n }) => n !== 5));
});

test("level moves every effect, keys_level the keys alone, and a key that is not played is not there", async () => {
  const run = async (options, change = (m) => m) => (await laid(bare(), (info) => require("./helpers-sound").listed(info, LIST).map(change), options)).laid.sounds;
  const plain = await run({});
  const louder = await run({ level: 4, keysLevel: -6 });
  plain.forEach((s, i) => assert.ok(Math.abs(louder[i].lufs - s.lufs - (s.kind === "keys" ? -2 : 4)) < 0.01, `${s.kind}: ${s.lufs} and ${louder[i].lufs}`));
  const keys = (sounds) => sounds.filter(({ kind }) => kind === "keys");
  assert.deepEqual(keys(plain).map(({ letter }) => letter), [1, 2, 3, 4]);
  // A key is 3 dB under a click, and up to 2.5 dB under that by its letter's place.
  for (const { letter, lufs } of keys(plain)) assert.ok(lufs < -26 && lufs > -31, `key ${letter}: ${lufs} LUFS`);
  const fewer = await run({}, (m) => (m.kind === "keys" ? { ...m, keys: m.keys.map((key, i) => ({ ...key, play: i !== 1 })) } : m));
  assert.deepEqual(keys(fewer).map(({ letter }) => letter), [1, 3, 4]);
  assert.deepEqual(plain.map(({ time }) => time), [...plain.map(({ time }) => time)].sort((a, b) => a - b));
});
