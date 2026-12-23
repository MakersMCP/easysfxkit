"use strict";

// The sounds that go to ffmpeg and come from it (lib/audio.js): read on the
// clock of the picture, handed on in pieces, written and measured.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { dir, LIB, film, ffmpeg } = require("./helpers");
const { RATE, RAW, run, decode, encodeWav, measure, measureFile, stopChildren } = require(path.join(LIB, "audio"));
const { probe } = require(path.join(LIB, "probe"));

const TONE = "aevalsrc=0.5*sin(2*PI*1000*t):s=48000:d=2";
const top = (x) => x.reduce((most, v) => Math.max(most, Math.abs(v)), 0);

test("a video's sound is read on its picture's clock, one channel on both sides as loud as it is, whole or in pieces", async () => {
  const file = film("tone.mov", { sound: TONE, audio: ["-c:a", "pcm_s16le"] });
  const { start, channels } = await probe(file);
  assert.equal(channels, 1);
  const whole = await decode(file, { from: start, most: 1, mono: true });
  assert.equal(whole.length, 2 * RATE);
  assert.ok(Math.abs(top(whole) - 0.5) < 0.001, String(top(whole)));
  assert.equal(whole[2 * 100], whole[2 * 100 + 1]);
  const pieces = [];
  const pairs = await decode(file, { from: start, most: 1, mono: true, each: (chunk) => void pieces.push(Buffer.from(chunk)) });
  assert.equal(pairs, RATE);
  assert.ok(pieces.every((piece) => piece.length % 8 === 0));
  assert.ok(Buffer.concat(pieces).equals(Buffer.from(whole.buffer)));
});

test("a sound that starts after its picture is read with silence before it, and one that starts before it is cut there", async () => {
  const late = path.join(dir, "late.mkv");
  ffmpeg(["-i", film("bare.mp4"), "-itsoffset", "0.5", "-f", "lavfi", "-i", TONE, "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "pcm_s16le", late]);
  const { start } = await probe(late);
  const x = await decode(late, { from: start, most: 1, mono: true });
  const first = x.findIndex((v) => Math.abs(v) > 0.01) / 2 / RATE;
  assert.ok(Math.abs(first - 0.5) < 0.002, String(first));
  const early = await decode(late, { from: start + 1, most: 0.5, mono: true });
  assert.ok(Math.abs(early[2 * 12]) > 0.1);
});

test("a video with no sound says so by a mark, for the caller to go on", async () => {
  await assert.rejects(decode(film("bare.mp4"), { from: 0, most: 1 }), (err) => err.noAudio === true);
});

test("blocks made one after another go to ffmpeg as it takes them, and measure as the whole does", async () => {
  const n = 3 * RATE;
  const L = Float32Array.from({ length: n }, (_, i) => 0.25 * Math.sin((2 * Math.PI * 1000 * i) / RATE));
  const want = await measure({ L, R: L });
  assert.ok(Math.abs(want.truePeak + 12) < 0.2 && Math.abs(want.integrated + 12) < 1, JSON.stringify(want));
  let asked = 0;
  async function* blocks() {
    for (let from = 0; from < n; from += 1000) {
      asked++;
      const out = new Float32Array(2 * Math.min(1000, n - from));
      for (let i = 0; i < out.length / 2; i++) out[2 * i] = out[2 * i + 1] = L[from + i];
      yield Buffer.from(out.buffer);
    }
  }
  assert.deepEqual(await measure(blocks()), want);
  assert.equal(asked, 144);
  assert.equal((await measure(new Float32Array(2 * RATE))).integrated, -Infinity);
  const file = path.join(dir, "effects.wav");
  await encodeWav(blocks(), file);
  assert.equal(fs.statSync(file).size, 44 + 4 * n);
  await encodeWav({ L, R: L }, path.join(dir, "again.wav"));
  assert.ok(fs.readFileSync(file).equals(fs.readFileSync(path.join(dir, "again.wav"))));
  const m4a = path.join(dir, "sound.m4a");
  await run(["-v", "error", ...RAW, "-c:a", "aac", "-b:a", "256k", "-n", "sound.m4a"], blocks(), { writes: "sound.m4a", cwd: dir });
  assert.ok(Math.abs((await measureFile(m4a)).integrated - want.integrated) < 0.3);
});

test("a file that is there is not written over, whatever ffmpeg's exit code", async () => {
  const file = path.join(dir, "there.wav");
  fs.writeFileSync(file, "the user's");
  await assert.rejects(encodeWav(new Float32Array(200), file));
  assert.equal(fs.readFileSync(file, "utf8"), "the user's");
});

test("an error of what takes the pieces, or of what makes the blocks, ends ffmpeg and is the call's own", async () => {
  const file = film("tone.mov", { sound: TONE, audio: ["-c:a", "pcm_s16le"] });
  await assert.rejects(decode(file, { from: 0, most: 2, each: () => Promise.reject(new Error("no room")) }), /^Error: no room$/);
  await assert.rejects(measure((function* () { yield Buffer.alloc(800); throw new Error("no more"); })()), /^Error: no more$/);
});

test("a call that is stopped while its pieces are taken ends, and says that it was stopped", { timeout: 120000 }, async () => {
  const file = film("tone.mov", { sound: TONE, audio: ["-c:a", "pcm_s16le"] });
  let seen = 0;
  await assert.rejects(decode(file, { from: 0, most: 2, each: () => { if (!seen++) stopChildren(); } }), (err) => (err.stopped ? true : assert.fail(err)));
});
