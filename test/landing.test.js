"use strict";

// Every sound is heard when its picture is shown: at the rates videos have, at
// one that changes, in a picture that starts late, in MP4 and in WebM, by the
// finished file alone.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { dir, film, ffmpeg, VFR, VP8 } = require("./helpers");
const { RATE, lands, laid, heard, shown } = require("./helpers-sound");

const TONE = "sine=frequency=300:duration=4";
for (const rate of [24, 25, "30000/1001", 30, 60]) {
  test(`at ${rate} pictures a second a sound is within a millisecond of its picture`, () => lands(film(`rate-${String(rate).replace("/", "-")}.mp4`, { seconds: 4, rate })));
}

test("the same beside a sound the video has", () => lands(film("beside.mp4", { seconds: 4, rate: "30000/1001", sound: TONE })));

test("the same where the rate changes", async () => {
  const file = path.join(dir, "changing.mp4");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=160x96:r=60:d=4", "-vf", "select='if(lt(t,1.5),not(mod(n,2)),if(lt(t,2.5),1,not(mod(n,3))))'", ...VFR, "-c:v", "mpeg4", "-q:v", "6", file]);
  const { info } = await lands(file);
  assert.equal(info.steady, false);
});

// The same picture and sound, the picture shown `late` seconds after 0.
const moved = (name, late) => {
  const file = path.join(dir, name);
  const one = film(`base${path.extname(name)}`, { seconds: 4, sound: TONE, ...(name.endsWith(".webm") ? { codec: VP8, audio: ["-c:a", "libopus"] } : {}) });
  ffmpeg(["-itsoffset", String(late), "-i", one, "-i", one, "-map", "0:v", "-map", "1:a", "-c", "copy", file]);
  return file;
};
test("the same where the picture starts late, and what sounds before it is left out", async () => {
  const { info } = await lands(moved("late.mp4", 0.52));
  assert.ok(Math.abs(info.start - 0.52) < 0.001);
});

test("in a WebM a sound is within its own milliseconds of its picture", async () => {
  const { video } = await lands(film("rate-30.webm", { seconds: 4, rate: 30, codec: VP8 }), 1.6);
  assert.match(video, /\.webm$/);
});
test("the same in a WebM whose picture starts late", () => lands(moved("late.webm", 0.36), 1.6));

test("a sound at the first picture and one at the last are there", async () => {
  const file = film("ends.mp4", { seconds: 2 });
  const { laid: got, video } = await laid(file, [[0, "cut"], [0.04, "click"], [1.96, "click"]]);
  const { L } = heard(video);
  const loud = (from, to) => L.subarray(from * RATE, to * RATE).some((v) => Math.abs(v) > 0.003);
  assert.ok(loud(0, 0.03) && loud(0.03, 0.06) && loud(1.95, 2));
  assert.equal(got.sounds.length, 3);
  assert.equal(shown(video).length, 50);
});

test("effects.wav begins with the picture and is as long as the sound", async () => {
  const { effects, video } = await laid(film("ends.mp4", { seconds: 2 }), [[1, "click"]]);
  const [alone, both] = [heard(effects).L, heard(video).L];
  assert.equal(alone.length, 2 * RATE);
  const first = (x) => x.findIndex((v) => Math.abs(v) > 0.01);
  assert.ok(Math.abs(first(alone) / RATE - 1) < 0.001 && Math.abs(first(both) / RATE - 1) < 0.001);
  assert.ok(fs.statSync(effects).size > 0);
});
