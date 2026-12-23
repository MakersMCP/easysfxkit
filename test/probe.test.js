"use strict";

// What the kit reads of a video before any work (lib/probe.js): its pictures'
// times, its size, its rate, the container its copy goes into and what sound
// it has; and which files it refuses, in what words.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");
const { dir, LIB, film, ffmpeg, VFR, VP8 } = require("./helpers");
const { probe, taken, frameAt, frameTime, frameNumber, goodCopy, mark } = require(path.join(LIB, "probe"));
const { forgetGiven } = require(path.join(LIB, "given"));
const { ArgumentError } = require(path.join(LIB, "errors"));
const { gather } = require(path.join(LIB, "moments"));
const { pictures } = require(path.join(LIB, "sheet"));
const { readObject, build } = require("../skills/easysfxkit/scripts/easysfxkit");

const refused = (file, expected, options) => assert.rejects(probe(file, options), (err) => (assert.match(err.message, expected), true));
const lacks = (kind, name) => !new RegExp(`^ \\S+ +${name}\\b`, "m").test(spawnSync("ffmpeg", ["-hide_banner", `-${kind}`], { encoding: "utf8" }).stdout);
const noVp8 = { skip: (lacks("encoders", "libvpx") || lacks("encoders", "libopus")) && "this ffmpeg has no VP8 or Opus encoder" };
const noH264 = { skip: lacks("encoders", "libx264") && "this ffmpeg has no H.264 encoder" };

test("an MP4 at a steady rate: its pictures, their times from the first, its size and its sound", async () => {
  const info = await probe(film("steady.mp4", { rate: "30000/1001", sound: "sine=frequency=440:sample_rate=44100:duration=2" }));
  assert.deepEqual([info.name, info.container, info.codec, info.width, info.height, info.steady, info.frames, info.sound, info.channels, info.sounds, info.subtitles, info.made], ["steady.mp4", "mp4", "mpeg4", 160, 96, true, 60, "aac", 1, 1, 0, false]);
  assert.equal(info.fps, 30000 / 1001);
  assert.equal(info.times.length, 60);
  assert.deepEqual([info.times[0], info.times[1], info.times[59]], [0, 0.033367, 1.968633]);
  assert.equal(info.seconds, 2.002);
  assert.match(info.picture, /^[0-9a-f]{64}$/);
  assert.deepEqual([frameAt(info, 0), frameAt(info, 0.0330), frameAt(info, 0.0331), frameAt(info, 1), frameAt(info, 99)], [0, 1, 1, 29, 59]);
});

test("a copy of the picture has the same hash whatever its time and its sound, and another picture another", async () => {
  const one = film("hash.mp4");
  const moved = path.join(dir, "moved.mkv");
  ffmpeg(["-itsoffset", "0.7", "-i", one, "-f", "lavfi", "-i", "sine=duration=2", "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", moved]);
  const [a, b, c] = [await probe(one), await probe(moved), await probe(film("hash-2.mp4", { size: "162x96" }))];
  assert.equal(a.picture, b.picture);
  assert.notEqual(a.picture, c.picture);
  // A Matroska file of a picture an MP4 holds goes into an MP4, and its times
  // count from its first picture however late that comes.
  assert.deepEqual([b.container, b.times[0], b.frames, Math.round(b.start * 10)], ["mp4", 0, 50, 7]);
});

test("a video that keeps only the pictures that changed has no steady rate, and each picture its own time", async () => {
  const file = path.join(dir, "uneven.mp4");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=160x96:r=30:d=3", "-vf", "select='not(mod(n,7))+gt(n,60)*mod(n,3)',setpts='PTS+0.004*mod(N,2)/TB'", ...VFR, "-c:v", "mpeg4", file]);
  const info = await probe(file);
  assert.equal(info.steady, false);
  assert.equal(info.times.length, info.frames);
  assert.ok([...info.times].every((t, i) => i === 0 || t > info.times[i - 1]));
});

// 10 s at 30 a second of a picture that stands still from the 62nd to the 150th,
// as a recorder that writes only what changed leaves them out.
const HELD = ["-vf", "select='not(between(n,61,149))'", ...VFR];
for (const [name, codec, skip] of [["held.mp4", ["-c:v", "mpeg4"], {}], ["held.webm", VP8, noVp8]]) {
  test(`a frame is a place on the clock of a video that leaves out pictures, ${name}, and in a list and on a card the one on the screen`, skip, async () => {
    const info = await probe(film(name, { seconds: 10, rate: 30, codec: [...codec, ...HELD] }));
    assert.deepEqual([info.steady, info.fps, info.frames, info.skipped], [true, 30, 211, 89]);
    for (const [frame, time] of [[0, 0], [60, 2], [100, 100 / 30], [149, 149 / 30], [180, 6], [299, 299 / 30]]) {
      assert.ok(Math.abs(frameTime(info, frame) - time) < 0.0006, `${frame} at ${frameTime(info, frame)}`);
      assert.equal(frameNumber(info, frameTime(info, frame)), frame);
    }
    // Of a time between two frames the one that has begun.
    assert.deepEqual([frameNumber(info, 6.02), frameNumber(info, 6.034), frameNumber(info, 3.35)], [180, 181, 100]);
    assert.ok(frameTime(info, 300) >= info.seconds);
    const { moments } = await gather(build(readObject({ video: name, add: ["100f click", "180f pop", "90f-210f slide", "3-6 keys 4"] })), info);
    assert.deepEqual(moments.slice(0, 3).map((m) => [Math.round(m.time * 1000), m.frame, m.endFrame]), [[3333, 100, undefined], [6000, 180, undefined], [3000, 90, 210]]);
    assert.deepEqual([moments[3].keys[0].frame, moments[3].endFrame], [90, 180]);
    // The card has the picture that is up: the one that stands still, and at 6 s
    // the one that file has 31 after it.
    assert.deepEqual([pictures(moments[0], info).on, pictures(moments[1], info).on, pictures(moments[2], info).after], [60, 91, 122]);
  });
}

test("a video turned by its file is as wide as it is shown", async () => {
  const file = path.join(dir, "turned.mov");
  ffmpeg(["-i", film("flat.mp4"), "-c", "copy", "-metadata:s:v:0", "rotate=90", file]);
  const both = [await probe(film("flat.mp4")), await probe(file)].map((i) => `${i.width}x${i.height}`);
  assert.equal(both[0], "160x96");
  // ffmpeg 5 and newer no longer turn a picture by that tag as they copy it.
  assert.ok(["160x96", "96x160"].includes(both[1]), both[1]);
  const upright = path.join(dir, "upright.mp4");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=96x160:r=25:d=1", "-c:v", "mpeg4", upright]);
  const info = await probe(upright);
  assert.deepEqual([info.width, info.height], [96, 160]);
});

test("a browser's WebM goes back into a WebM, and VP8 in another container too", noVp8, async () => {
  const webm = film("browser.webm", { codec: VP8 });
  assert.deepEqual([(await probe(webm)).container, (await probe(webm)).codec], ["webm", "vp8"]);
  const ivf = path.join(dir, "bare.ivf");
  ffmpeg(["-i", webm, "-c", "copy", ivf]);
  assert.equal((await probe(ivf)).container, "webm");
});

test("where this ffmpeg has no Opus encoder a WebM is refused before any work with the command of a copy that works, and a look, which writes no sound, goes on", { skip: noVp8.skip || (process.platform === "win32" && "the stand-in is a shell script") }, async () => {
  const webm = film("no-opus.webm", { codec: VP8 });
  const bin = path.join(dir, "no-opus-bin", "ffmpeg");
  fs.mkdirSync(path.dirname(bin), { recursive: true });
  const real = spawnSync("sh", ["-c", "command -v ffmpeg"], { encoding: "utf8" }).stdout.trim();
  fs.writeFileSync(bin, `#!/bin/sh\nfor arg do\n  if [ "$arg" = libopus ]; then echo "Unknown encoder 'libopus'" >&2; exit 1; fi\ndone\nexec ${process.env.FFMPEG_PATH || real} "$@"\n`, { mode: 0o755 });
  const before = process.env.FFMPEG_PATH;
  process.env.FFMPEG_PATH = bin;
  try {
    await refused(webm, /^"no-opus\.webm" comes back as a WebM, whose sound is Opus, and this ffmpeg has no Opus encoder \(libopus\)\. This makes an MP4 copy that works: .*ffmpeg -i /);
    assert.equal((await probe(webm, { sound: false })).container, "webm");
  } finally {
    if (before === undefined) delete process.env.FFMPEG_PATH;
    else process.env.FFMPEG_PATH = before;
  }
});

test("a picture neither container holds is refused with a whole command, and that command makes a copy the kit takes", noH264, async () => {
  const file = film("edit.mov", { size: "161x97", codec: ["-c:v", "prores_ks", "-profile:v", "0"], sound: "sine=duration=2" });
  let said = "";
  await probe(file).catch((err) => (said = err.message));
  assert.match(said, /^The picture of "edit\.mov" is prores, which neither an MP4 nor a WebM holds without coding it again\. This makes a copy that works: ffmpeg -i \S+edit\.mov /);
  const command = said.slice(said.indexOf("ffmpeg -i"));
  const made = spawnSync("sh", ["-c", command], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  assert.equal(made.status, 0, made.stderr);
  const copy = await probe(path.join(dir, "good-copy.mp4"));
  assert.deepEqual([copy.container, copy.codec, copy.width, copy.height, copy.frames, copy.sound], ["mp4", "h264", 160, 96, 50, "aac"]);
});

test("the command of a copy holds a name only where a shell leaves it as it is", () => {
  assert.match(goodCopy("/a/b-1/demo.mov"), /^ffmpeg -i \/a\/b-1\/demo\.mov /);
  for (const name of ["$(touch x).mov", "a b.mov", "-i.mov", "a;b.MOV", "a'b.mov"]) assert.match(goodCopy(name), /^with your video's name in place of in\.mov, ffmpeg -i in\.mov /, name);
  assert.match(goodCopy("a b"), /in place of in\.mov, /);
});

test("what is no video is refused by its name: a sound, a still picture, a list of files, one cut short, an empty one", async () => {
  const sound = path.join(dir, "sound.wav");
  ffmpeg(["-f", "lavfi", "-i", "sine=duration=1", sound]);
  await refused(sound, /sound\.wav: it is not a kind of file easysfxkit reads/);
  const alone = path.join(dir, "alone.mp4");
  ffmpeg(["-i", sound, "-c:a", "aac", alone]);
  await refused(alone, /finds no picture in alone\.mp4$/);
  const still = path.join(dir, "still.png");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=64x64:d=1", "-frames:v", "1", still]);
  await refused(still, /^still\.png reads as a still picture, not a video$/);
  const list = path.join(dir, "list.mp4");
  fs.writeFileSync(list, "#EXTM3U\n#EXTINF:1,\nother.ts\n");
  await refused(list, /it is an HLS playlist, a list of other files for ffmpeg to open/);
  const whole = fs.readFileSync(film("whole.mp4", { more: ["-movflags", "+faststart"] }));
  const cut = path.join(dir, "cut.mp4");
  fs.writeFileSync(cut, whole.subarray(0, Math.floor(whole.length * 0.6)));
  await refused(cut, /cut\.mp4: it is cut short or damaged \(ffmpeg could read \d+ frames/);
  const empty = path.join(dir, "empty.mp4");
  fs.writeFileSync(empty, "");
  await refused(empty, /empty\.mp4: it is empty$/);
});

test("a video the kit made is refused with what to give in its place, and so is one under a second or past ten minutes", async () => {
  const file = path.join(dir, "ours.mp4");
  ffmpeg(["-i", film("theirs.mp4"), "-c", "copy", "-metadata", `comment=${mark("0.1.0")}`, file]);
  const info = await probe(file);
  assert.equal(info.made, true);
  const why = (more) => {
    try {
      return taken({ ...info, made: false, ...more });
    } catch (err) {
      assert.ok(err instanceof ArgumentError);
      return err.message;
    }
  };
  assert.match(why({ made: true }), /^"ours\.mp4" is a video easysfxkit made, .* give the video it was made from, with the moments\.json/);
  assert.match(why({ seconds: 0.96 }), /is 0\.960 s long, and easysfxkit takes videos of 1 second to 10 minutes$/);
  assert.match(why({ seconds: 660 }), /is 11:00 long, in minutes and seconds, .* give a shorter cut$/);
  // Just over it is not told as ten minutes.
  assert.match(why({ seconds: 600.5 }), /^"ours\.mp4" is 10:01 long, /);
  assert.match(why({ seconds: 3725 }), /^"ours\.mp4" is 62:05 long, /);
  for (const seconds of [1, 600, 600.04]) assert.equal(why({ seconds }), undefined);
});

test("a video another program writes over while the run reads it is refused, not read as two halves", async () => {
  const file = path.join(dir, "changing.mp4");
  fs.copyFileSync(film("whole.mp4", { more: ["-movflags", "+faststart"] }), file);
  forgetGiven();
  await probe(file);
  fs.copyFileSync(film("hash.mp4"), file);
  await refused(file, /^Cannot read .*changing\.mp4: /);
  forgetGiven();
});
