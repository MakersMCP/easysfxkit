"use strict";

// The look at the finished file before it is handed over: each thing it looks
// for, once broken, ends the run.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { dir, LIB, film, ffmpeg } = require("./helpers");
const { RATE, music, times, laid, sounding, heard, wav } = require("./helpers-sound");
const { look } = require(path.join(LIB, "check"));

const bare = () => film("bare.mp4", { seconds: 4 });
let good;
// One good run, and what look() is given for it, from the finished file itself.
async function given() {
  if (good) return good;
  const song = times(music(4), 0.3);
  const got = await laid(sounding("old.mov", bare(), [song]), [[1, "click"], [2, "cut"], [3, "keys", { letters: [3, 3.12, 3.28] }], [3.96, "cut"]]);
  const raw = (name, L, R) => {
    const x = new Float32Array(2 * L.length);
    for (let i = 0; i < L.length; i++) [x[2 * i], x[2 * i + 1]] = [L[i], R[i]];
    fs.writeFileSync(path.join(dir, name), Buffer.from(x.buffer));
    return path.join(dir, name);
  };
  const alone = heard(got.effects);
  good = { ...got, song, want: { old: raw("old.f32", song, song), effects: raw("fx.f32", alone.L, alone.R), length: song.length, sounds: got.laid.sounds } };
  return good;
}
// The finished video's picture or sound swapped for another's, by ffmpeg.
const other = (name, args) => {
  const file = path.join(dir, name);
  ffmpeg([...args, file]);
  return file;
};

test("a good file is passed, with its loudness, its peak and no sound off its place", async () => {
  const { video, info, want, laid: got } = await given();
  const seen = await look(video, info, want);
  assert.deepEqual([seen.lufs, seen.peak], [got.after.lufs, got.after.peak]);
  assert.ok(seen.off !== null && seen.off < 0.1, String(seen.off));
});

test("a sound that lies 1.5 ms off, or is not there, is a miss", async () => {
  const { video, info, want } = await given();
  for (const [name, late] of [["late", 0.0015], ["early", -0.0015]]) {
    const { L, R } = heard(video);
    const by = Math.round(late * RATE);
    const move = (x) => Float32Array.from(x, (_, i) => x[i - by] || 0);
    const file = other(`${name}.mp4`, ["-i", video, "-i", wav(`${name}.wav`, [move(L), move(R)]), "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-aac_coder", "fast", "-b:a", "256k"]);
    await assert.rejects(look(file, info, want), /^Error: The .*\.mp4 this run wrote does not hold the sound of 0\.990 s within a millisecond of its place, so it was not put in place$/, name);
  }
  const gone = other("gone.mp4", ["-i", video, "-map", "0", "-c:v", "copy", "-af", "volume=0", "-c:a", "aac"]);
  await assert.rejects(look(gone, info, want), /does not hold the sound of/);
  // The last one, whose place has gone by only when the file ends: in samples
  // that are not coded, as a coder may add some silence.
  const last = other("last.mov", ["-i", video, "-map", "0", "-c:v", "copy", "-af", "volume=0:enable='gt(t,3.9)'", "-c:a", "pcm_f32le", "-t", "4"]);
  await assert.rejects(look(last, info, want), /does not hold the sound of 3\.910 s/);
  const short = other("shortened.mp4", ["-i", video, "-map", "0", "-c:v", "copy", "-af", "atrim=end=2.5", "-c:a", "aac", "-aac_coder", "fast", "-b:a", "256k"]);
  await assert.rejects(look(short, info, want), /holds 2\.5\d+ s of sound, and was given 4\.000/);
});

test("a picture that lost a packet, was encoded again or runs at other times is a miss", async () => {
  const { video, info, want } = await given();
  const fewer = other("fewer.mp4", ["-i", video, "-map", "0", "-c", "copy", "-frames:v", "99"]);
  await assert.rejects(look(fewer, info, want), /does not hold the video's picture packet for packet/);
  const again = other("coded.mp4", ["-i", video, "-map", "0", "-c:a", "copy", "-c:v", "mpeg4", "-q:v", "9"]);
  await assert.rejects(look(again, info, want), /does not hold the video's picture packet for packet/);
  const slower = other("slower.mp4", ["-itsscale", "1.01", "-i", video, "-i", video, "-map", "0:v", "-map", "1:a", "-c", "copy"]);
  await assert.rejects(look(slower, info, want), /shows the video's pictures at other times/);
});

test("a file that is cut short cannot be read back", async () => {
  const { video, info, want } = await given();
  const file = path.join(dir, "cut.mp4");
  const whole = fs.readFileSync(video);
  fs.writeFileSync(file, whole.subarray(0, whole.length - 4000));
  await assert.rejects(look(file, info, want), /^Error: The cut\.mp4 this run wrote cannot be read back \(it is cut short\), so it was not put in place$/);
  // Its last packet alone is broken: ffmpeg leaves that sound out.
  fs.writeFileSync(file, whole.subarray(0, whole.length - 40));
  await assert.rejects(look(file, info, want), /^Error: The cut\.mp4 this run wrote holds 3\.\d+ s of sound, and was given 4\.000, so it was not put in place$/);
});
