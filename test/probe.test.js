"use strict";

// What the kit reads of a video before any work (lib/probe.js): its pictures'
// times, its size, its rate, the container its copy goes into and what sound
// it has; and which files it refuses, in what words.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");
const { dir, LIB, FFMPEG, film, ffmpeg, withParams, VFR, VP8 } = require("./helpers");
const { probe, taken, frameAt, frameTime, frameNumber, goodCopy, mark } = require(path.join(LIB, "probe"));
const labels = require("./fixtures/chan");
const { forgetGiven } = require(path.join(LIB, "given"));
const { ArgumentError } = require(path.join(LIB, "errors"));
const { gather } = require(path.join(LIB, "moments"));
const { pictures, readPictures } = require(path.join(LIB, "sheet"));
const { statedEnd } = require(path.join(LIB, "tracks"));
const { asNine } = require("./fixtures/nine");
const { readObject, build } = require("../skills/easysfxkit/scripts/easysfxkit");
const { COMMAND } = require(path.join(LIB, "players"));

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

test("a turn that a picture's frames alone name, as those of some television recordings do, stays out of the sheets, as it does out of players", noH264, async () => {
  const flat = path.join(dir, "says-none.mp4");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=160x96:r=25:d=2", "-c:v", "libx264", "-g", "10", "-bf", "0", "-pix_fmt", "yuv420p", flat]);
  const says = path.join(dir, "frames-say.mp4");
  ffmpeg(["-i", flat, "-c", "copy", "-bsf:v", "h264_metadata=display_orientation=insert:rotate=90", says]);
  // Beside one whose file names it, which is shown so.
  const named = path.join(dir, "file-says.mp4");
  const bytes = fs.readFileSync(flat);
  const matrix = bytes.indexOf("tkhd") + 44;
  [0, 65536, 0, -65536, 0, 0, 96 * 65536].forEach((n, i) => bytes.writeInt32BE(n, matrix + 4 * i));
  fs.writeFileSync(named, bytes);
  const seen = async (file) => {
    const info = await probe(file);
    const read = await readPictures(info, [0, 5, 10, 25, 49], path.join(dir, `${path.basename(file)}.rgb`));
    const each = [0, 5, 10, 25, 49].map((n) => read.get(n));
    read.close();
    return { size: `${info.width}x${info.height}`, each };
  };
  const [plain, frames, turned] = [await seen(flat), await seen(says), await seen(named)];
  assert.deepEqual([plain.size, frames.size, turned.size], ["160x96", "160x96", "96x160"]);
  frames.each.forEach((picture, i) => assert.ok(picture.equals(plain.each[i]), `picture ${i}`));
});

test("a browser's WebM goes back into a WebM, and VP8 in another container too", noVp8, async () => {
  const webm = film("browser.webm", { codec: VP8 });
  assert.deepEqual([(await probe(webm)).container, (await probe(webm)).codec], ["webm", "vp8"]);
  const ivf = path.join(dir, "bare.ivf");
  ffmpeg(["-i", webm, "-c", "copy", ivf]);
  assert.equal((await probe(ivf)).container, "webm");
});

// A recording as a browser writes it, silent unless it has a `sound`: 47 pictures,
// 12 a second, the last at 3.83 s, and the length a web app wrote into it once it was
// over, in `says` seconds. What ffmpeg alone adds, its name and a length of the
// picture's own track, is taken out. The pictures start `from` seconds in, at times by
// `at`, N their number.
function recorded(name, { codec, says, sound = null, from = 0, at = "N*1000/12", lasts = 4 }) {
  const vfr = VFR.map((arg) => (arg === "vfr" ? "passthrough" : arg)).map((arg, i, all) => (all[0] === "-vsync" && i ? "0" : arg));
  const file = film(name, { seconds: lasts + from, rate: 30, codec, sound, audio: ["-c:a", "libopus"], more: ["-vf", `trim=end_frame=47,settb=1/1000,setpts='${1000 * from}+${at}'`, ...vfr, "-enc_time_base:v", "1:1000"] });
  const bytes = fs.readFileSync(file);
  const length = bytes.indexOf(Buffer.from([0x44, 0x89, 0x88]));
  assert.ok(length > 0 && length < 4000, "it says how long it is near its start");
  bytes.writeDoubleBE(says * 1000, length + 3);
  for (const word of ["DURATION", "Lavf"]) for (let i = bytes.indexOf(word); i >= 0; i = bytes.indexOf(word)) bytes.write("X", i);
  fs.writeFileSync(file, bytes);
  return file;
}

// An MP4 an editor cut to `seconds` without coding it again, as a phone does with a
// recording of its screen: the file goes on, and its edit lists alone end it there.
function cutByEdits(file, name, seconds) {
  const bytes = fs.readFileSync(file);
  const second = bytes.readUInt32BE(bytes.indexOf("mvhd") + 16);
  for (let at = bytes.indexOf("elst"); at >= 0; at = bytes.indexOf("elst", at + 4)) bytes.writeUInt32BE(seconds * second, at + 12);
  const cut = path.join(dir, name);
  fs.writeFileSync(cut, bytes);
  return cut;
}

test("a recording whose last picture is stored ahead of one shown before it ends with it, and so does the picture of video.mp4", noH264, async () => {
  // As ffmpeg writes one it left the repeated pictures out of: the last comes at 11.96 s,
  // and beside it stand the 2.8 s until the next one stored is decoded. ffmpeg 4.4 takes
  // 0.4 s for any of them.
  const late = path.join(dir, "last-ahead.mp4");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=160x96:r=25:d=12", "-vf", "select='eq(n,0)+eq(n,20)+eq(n,50)+eq(n,120)+eq(n,299)'", ...VFR, "-c:v", "libx264", "-bf", "1", "-x264-params", "b-adapt=0", "-pix_fmt", "yuv420p", late]);
  const { seconds, frames } = await probe(late);
  assert.ok(frames === 5 && seconds > 11.999 && seconds < 12.38, `${frames} pictures, ${seconds} s`);
  // One whose every picture says how long it stands, made again by ffmpeg, has those
  // times beside its packets, on any version. ffmpeg 9.1 has 7.16 s beside the one stored
  // last, the time until the next one is shown.
  const [each, again] = ["last-each.mp4", "last-again.mp4"].map((name) => path.join(dir, name));
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=160x96:r=25:d=12", "-vf", "select='eq(n,0)+eq(n,20)+eq(n,50)+eq(n,120)+eq(n,299)'", ...VFR, "-c:v", "libx264", "-bf", "0", "-pix_fmt", "yuv420p", each]);
  ffmpeg(["-i", each, ...VFR, "-c:v", "libx264", "-bf", "1", "-x264-params", "b-adapt=0", "-pix_fmt", "yuv420p", again]);
  const sets = /^ +-duration /m.test(spawnSync(FFMPEG, ["-hide_banner", "-h", "bsf=setts"], { encoding: "utf8" }).stdout);
  for (const [name, video, env = process.env] of [["last-ahead", late], ["last-nine", late, asNine(dir)], ["last-again", again]]) {
    const run = withParams({ video, add: ["1.5 pop"], out: name, json: true }, { env });
    assert.equal(run.status, 0, run.stderr);
    const length = JSON.parse(run.stdout).video.seconds;
    assert.ok(length > 11.999 && length < 12.38, `${name}: ${length}`);
    const fd = fs.openSync(path.join(dir, name, "video.mp4"));
    const { lasts, until } = statedEnd(fd);
    fs.closeSync(fd);
    assert.ok(Math.abs(until - length) < (sets ? 0.03 : 0.38) && lasts < 0.41, `${name}: ${lasts} to ${until} of ${length}`);
  }
  // One whose file says that its last picture stands for two seconds is that long.
  const on = path.join(dir, "last-on.mp4");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=160x96:r=25:d=12", "-vf", "select='eq(n,0)+eq(n,20)+eq(n,50)+eq(n,120)+eq(n,299)'", ...VFR, "-c:v", "libx264", "-bf", "0", "-pix_fmt", "yuv420p", on]);
  const bytes = fs.readFileSync(on);
  const [film, track, steps] = ["mvhd", "mdhd", "stts"].map((name) => bytes.indexOf(name));
  const [second, tick] = [film, track].map((place) => bytes.readUInt32BE(place + 16));
  bytes.writeUInt32BE(2 * tick, steps + 8 + 8 * bytes.readUInt32BE(steps + 8));
  bytes.writeUInt32BE(Math.round(13.96 * tick), track + 20);
  for (const place of [film + 20, bytes.indexOf("tkhd") + 24, bytes.indexOf("elst") + 12]) bytes.writeUInt32BE(Math.round(13.96 * second), place);
  fs.writeFileSync(on, bytes);
  assert.equal((await probe(on)).seconds.toFixed(2), "13.96");
});

test("a video whose end an editor cut off without coding it again goes through, and what the file holds past that end stays out of video.mp4, but for the few pictures its last ones are decoded from", noH264, async () => {
  const whole = film("uncut.mp4", { seconds: 4, codec: ["-c:v", "libx264", "-g", "100", "-bf", "2", "-pix_fmt", "yuv420p"], sound: "sine=frequency=440:sample_rate=48000:duration=4" });
  // A phone's editor leaves no more of it in the file than those few.
  const few = path.join(dir, "few-past.mp4");
  ffmpeg(["-i", whole, "-c", "copy", "-t", "2", few]);
  for (const [file, name] of [[whole, "all-past"], [few, "few-past-2"]]) {
    const cut = cutByEdits(file, `${name}.mp4`, 2);
    const info = await probe(cut);
    assert.deepEqual([info.frames, info.seconds, info.past.length > 40], [50, 2, file === whole], name);
    assert.ok(info.past.length > 0, name);
    const run = withParams({ video: cut, add: ["1.5 pop"], out: name });
    assert.equal(run.status, 0, run.stderr);
    const made = path.join(dir, name, "video.mp4");
    const seen = await probe(made);
    assert.ok(seen.frames >= 50 && seen.frames <= 53, `${name}: ${seen.frames}`);
    assert.ok([...info.times].every((time, i) => Math.abs(time - seen.times[i]) < 0.001), name);
    // Its sound is whole.
    const heard = spawnSync(FFMPEG, ["-v", "error", "-i", made, "-map", "0:a:0", "-ac", "1", "-ar", "48000", "-f", "s16le", "pipe:1"], { maxBuffer: 1 << 24 }).stdout;
    assert.ok(heard.length >= 2 * 2 * 48000, `${name}: ${heard.length}`);
  }
  // Where the picture alone was cut its sound goes on, and the pictures it hides stay
  // out all the same.
  const on = cutByEdits(whole, "sound-goes-on.mp4", 2);
  const bytes = fs.readFileSync(on);
  bytes.writeUInt32BE(4 * bytes.readUInt32BE(bytes.indexOf("mvhd") + 16), bytes.lastIndexOf("elst") + 12);
  fs.writeFileSync(on, bytes);
  const info = await probe(on);
  const run = withParams({ video: on, add: ["1.5 pop"], out: "sound-goes-on" });
  assert.equal(run.status, 0, run.stderr);
  const made = path.join(dir, "sound-goes-on", "video.mp4");
  const seen = await probe(made);
  assert.ok(info.frames === 50 && seen.frames >= 50 && seen.frames <= 53, `${info.frames} and ${seen.frames}`);
  assert.ok([...info.times].every((time, i) => Math.abs(time - seen.times[i]) < 0.001));
  const heard = spawnSync(FFMPEG, ["-v", "error", "-i", made, "-map", "0:a:0", "-ac", "1", "-ar", "48000", "-f", "s16le", "pipe:1"], { maxBuffer: 1 << 24 }).stdout;
  assert.ok(heard.length >= 3.9 * 2 * 48000, `${heard.length}`);
});

// Takes the sound out of a Matroska file and leaves its track named, as a recorder does
// that no sound ever came to: each block of its second track becomes room that holds
// nothing. An id and a size say by their first bit how many bytes they take.
function unheard(file) {
  const bytes = fs.readFileSync(file);
  const number = (at, whole) => {
    const long = Math.clz32(bytes[at]) - 23;
    let value = whole ? bytes[at] : bytes[at] & (0xff >> long);
    for (let i = 1; i < long; i++) value = value * 256 + bytes[at + i];
    return { value, next: at + long };
  };
  let blocks = 0;
  const walk = (at, end) => {
    while (at < end) {
      const id = number(at, true);
      const size = number(id.next, false);
      const to = Math.min(end, size.next + size.value);
      // The segment, its clusters, and in them each block, by itself or in a group.
      if (id.value === 0x18538067 || id.value === 0x1f43b675) walk(size.next, to);
      else if ((id.value === 0xa3 && bytes[size.next] === 0x82) || (id.value === 0xa0 && bytes[number(number(size.next, true).next, false).next] === 0x82)) {
        bytes[at] = 0xec;
        blocks++;
      }
      at = to;
    }
  };
  walk(0, bytes.length);
  assert.ok(blocks > 20, `${blocks} blocks`);
  fs.writeFileSync(file, bytes);
  return file;
}

test("the copy a note gives keeps the pictures of a recording whose frames come at uneven times, and its last one stands there as long as the file says", noH264, async () => {
  // 47 pictures 64 to 86 ms apart, the last at 3.2 s, in a file that is 6 s long.
  const file = recorded("uneven-copy.mkv", { codec: ["-c:v", "mpeg4", "-q:v", "4"], says: 6, at: "N*70+10*mod(N,3)+7*mod(N,5)" });
  const run = withParams({ video: file, add: ["1 pop"], out: "uneven-copy", json: true });
  assert.equal(run.status, 0, run.stderr);
  const out = path.join(dir, "uneven-copy");
  const [note] = JSON.parse(run.stdout).notes.filter((one) => /'s picture is /.test(one));
  const words = COMMAND.exec(note)[1].match(/"[^"]*"|\S+/g).slice(1).map((one) => one.replace(/^"|"$/g, ""));
  const copy = spawnSync(FFMPEG, ["-hide_banner", "-nostdin", "-v", "error", ...words], { cwd: out, encoding: "utf8" });
  assert.equal(copy.status, 0, copy.stderr);
  // Each picture stands in the copy from its own time on, to half a place of 60 a second:
  // 9 ms after it comes the copy shows the same.
  const vfr = VFR.map((arg) => (arg === "vfr" ? "passthrough" : arg)).map((arg, i, all) => (all[0] === "-vsync" && i ? "0" : arg));
  const alike = spawnSync(FFMPEG, ["-hide_banner", "-nostdin", "-v", "error", "-i", path.join(out, "video.mp4"), "-i", path.join(out, "video-copy.mp4"), "-lavfi", "[0:v]setpts=PTS+0.009/TB[was];[was][1:v]psnr=f=-", ...vfr, "-f", "null", "-"], { encoding: "utf8" }).stdout.split("\n").map((line) => /\bpsnr_avg:([\d.]+|inf)/.exec(line)).filter(Boolean).map((m) => (m[1] === "inf" ? 99 : Number(m[1])));
  assert.ok(alike.length >= 47 && alike.every((level) => level > 30), alike.join(" "));
  const info = await probe(path.join(out, "video-copy.mp4"));
  assert.ok(Math.abs(info.seconds - 6) < 0.1, String(info.seconds));
});

test("the copy a note gives of a recording at uneven times has all of its sound, where that runs on past the last picture", noH264, async () => {
  // 47 pictures, the last at 3.2 s, and a sound to 4 s.
  const file = recorded("uneven-on.mkv", { codec: ["-c:v", "mpeg4", "-q:v", "4"], says: 4, sound: "sine=f=330:d=4", at: "N*70+10*mod(N,3)+7*mod(N,5)" });
  const run = withParams({ video: file, add: ["1 pop"], out: "uneven-on", json: true });
  assert.equal(run.status, 0, run.stderr);
  const out = path.join(dir, "uneven-on");
  const [note] = JSON.parse(run.stdout).notes.filter((one) => /'s picture is /.test(one));
  const words = COMMAND.exec(note)[1].match(/"[^"]*"|\S+/g).slice(1).map((one) => one.replace(/^"|"$/g, ""));
  assert.ok(Math.abs(Number(words[words.indexOf("-t") + 1]) - 4) < 0.03, note);
  const copy = spawnSync(FFMPEG, ["-hide_banner", "-nostdin", "-v", "error", ...words], { cwd: out, encoding: "utf8" });
  assert.equal(copy.status, 0, copy.stderr);
  const long = (name) => spawnSync(FFMPEG, ["-v", "error", "-i", path.join(out, name), "-map", "0:a:0", "-ac", "1", "-ar", "48000", "-f", "s16le", "pipe:1"], { maxBuffer: 1 << 24 }).stdout.length / 96000;
  assert.ok(long("video.mp4") > 3.95 && Math.abs(long("video-copy.mp4") - long("video.mp4")) < 0.05, `${long("video.mp4")} ${long("video-copy.mp4")}`);
});

test("a silent recording runs to the length a web app wrote into it, and its last picture stands to there, also under a sound at its end", noVp8, async () => {
  const webm = recorded("stands.webm", { codec: VP8, says: 6 });
  const info = await probe(webm);
  assert.deepEqual([info.seconds, info.stands, info.frames], [6, 3.833, 47]);
  // A frame's number goes on by the rate on a screen that stands.
  assert.deepEqual([frameAt(info, 5), frameNumber(info, 5), frameNumber(info, 3.9), Math.round(100 * frameTime(info, 60))], [46, 60, 46, 500]);
  const films = [[webm, "stands", "video.webm"]];
  if (!noH264.skip) films.push([recorded("stands-too.mkv", { codec: ["-c:v", "libx264", "-bf", "2", "-pix_fmt", "yuv420p"], says: 6 }), "stands-too", "video.mp4"]);
  for (const [file, out, name] of films) {
    const run = withParams({ video: file, add: ["1 pop", "5 pop"], out });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /The video's last picture comes at 3\.83 s and stands to its end at 6\.00 s, and only the length the file states says so/);
    assert.match(fs.readFileSync(path.join(dir, out, "SOUNDS.md"), "utf8"), /stands to its end at 6\.00 s/);
    const made = path.join(dir, out, name);
    const heard = spawnSync(FFMPEG, ["-v", "error", "-i", made, "-map", "0:a:0", "-f", "s16le", "-ac", "1", "-ar", "8000", "pipe:1"], { maxBuffer: 1 << 24 }).stdout;
    assert.ok(Math.abs(heard.length / 16000 - 6) < 0.05, `${name}: ${heard.length / 16000} s of sound`);
    let loudest = 0;
    for (let i = 8000 * 4; i < heard.length / 2; i++) loudest = Math.max(loudest, Math.abs(heard.readInt16LE(2 * i)));
    assert.ok(loudest > 300, `${name}: a pop at 5 s, ${loudest}`);
  }
  // A look and a time past the end.
  assert.match(withParams({ video: webm, look: "4-6", out: "stands-look" }).stdout, /It shows the one picture of 4 to 6 s/);
  const late = withParams({ video: webm, add: ["6.5 pop"], out: "stands-late" });
  assert.ok(late.status === 2 && /is at 6\.5 s, and the video ends at 6 s/.test(late.stderr), late.stderr);
  // Letters typed on it are as far apart as anywhere, and are squeezed into no less.
  for (const [call, from, to, most] of [["4.5-5.5 keys 10", 4.5, 5.5, 10], ["3-5.5 keys 40", 3, 5.5, 40]]) {
    const typed = withParams({ video: webm, add: [call], out: `stands-typed-${most}` });
    assert.equal(typed.status, 0, typed.stderr);
    const [{ keys }] = JSON.parse(fs.readFileSync(path.join(dir, `stands-typed-${most}`, "moments.json"), "utf8")).moments;
    const times = keys.map((key) => key.time);
    assert.ok(times.length === most && times[0] === from && times.at(-1) === to && times.every((time, i) => !i || time - times[i - 1] > 0.044), times.join(" "));
  }
  // And a list's run of keys there, its letters with no times, has room for as many.
  const list = JSON.parse(fs.readFileSync(path.join(dir, "stands-typed-10", "moments.json"), "utf8"));
  list.moments[0].keys = [];
  list.moments[0].count = 10;
  fs.writeFileSync(path.join(dir, "stands-list.json"), JSON.stringify(list));
  const listed = withParams({ video: webm, moments: "stands-list.json", out: "stands-listed" });
  assert.equal(listed.status, 0, listed.stderr);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "stands-listed", "moments.json"), "utf8")).moments[0].keys.length, 10);
  // Where the pictures come at uneven times a frame's number is its picture's own.
  const uneven = await probe(recorded("stands-uneven.webm", { codec: VP8, says: 6, at: "N*70+10*mod(N,3)+7*mod(N,5)" }));
  assert.deepEqual([uneven.steady, frameNumber(uneven, 3.9), frameNumber(uneven, 5.5)], [false, 46, 46]);
  // The length counts from the clock's 0, the pictures from the first of them.
  const later = await probe(recorded("stands-later.webm", { codec: VP8, says: 8, from: 2 }));
  assert.deepEqual([later.seconds, later.stands], [6, 3.833]);
  // One with a second picture track, which runs on, ends with its own pictures.
  const two = path.join(dir, "stands-two.mkv");
  ffmpeg(["-i", webm, "-f", "lavfi", "-i", "color=s=64x64:r=5:d=9", "-map", "0:v", "-map", "1:v", ...VP8, two]);
  const first = await probe(two);
  assert.ok(first.stands === null && first.seconds < 3.95, `${first.seconds}, ${first.stands}`);
  // One with a sound, which would have run on, and one whose header is wrong by hours, end with their pictures.
  for (const file of [recorded("stands-heard.webm", { codec: VP8, says: 6, sound: "sine=duration=2:sample_rate=48000" }), recorded("stands-wrong.webm", { codec: VP8, says: 86400 })]) {
    const { stands, seconds } = await probe(file);
    assert.ok(stands === null && seconds < 3.95, `${path.basename(file)}: ${seconds}, ${stands}`);
  }
  // One that names a track of sound and holds none of it is as silent. ffmpeg
  // 4.4 begins the pictures beside a sound a little after the clock's 0.
  const unsaid = unheard(recorded("stands-unheard.webm", { codec: VP8, says: 6, sound: "sine=duration=2:sample_rate=48000" }));
  const none = await probe(unsaid);
  assert.deepEqual([none.sounds, none.stands], [1, 3.833]);
  assert.ok(none.seconds > 5.97 && none.seconds <= 6, String(none.seconds));
  const over = withParams({ video: unsaid, add: ["5 pop"], out: "stands-unheard" });
  assert.equal(over.status, 0, over.stderr);
  // One that breaks off is refused, as before.
  const cut = path.join(dir, "stands-cut.webm");
  fs.writeFileSync(cut, fs.readFileSync(webm).subarray(0, Math.round(fs.statSync(webm).size * 0.6)));
  await refused(cut, /it is cut short or damaged/);
});

test("a silent file that states more than it holds ends with its pictures: a clip ffmpeg wrote into a pipe out of a longer film, and a recording whose bytes go wrong part way", noVp8, async () => {
  const long = film("holds-less.webm", { seconds: 20, rate: 12, codec: VP8, more: ["-g", "12"] });
  const clip = path.join(dir, "holds-less-clip.webm");
  const fd = fs.openSync(clip, "w");
  const piped = spawnSync(FFMPEG, ["-v", "error", "-ss", "5", "-t", "3", "-i", long, "-c", "copy", "-f", "webm", "pipe:1"], { stdio: ["ignore", fd, "pipe"] });
  fs.closeSync(fd);
  assert.equal(piped.status, 0, String(piped.stderr));
  assert.match(spawnSync(FFMPEG, ["-hide_banner", "-i", clip], { encoding: "utf8" }).stderr, /Duration: 00:00:20\.0/);
  const { seconds, stands } = await probe(clip);
  assert.ok(stands === null && Math.abs(seconds - 3) < 0.1, `${seconds} s`);
  // One ffmpeg could go back in has the picture's own length beside the file's.
  const own = path.join(dir, "holds-own.webm");
  ffmpeg(["-i", clip, "-c", "copy", own]);
  const bytes = fs.readFileSync(own);
  bytes.writeDoubleBE(6000, bytes.indexOf(Buffer.from([0x44, 0x89, 0x88])) + 3);
  bytes.write("00:00:06.000000000", bytes.indexOf("00:00:03."));
  fs.writeFileSync(own, bytes);
  assert.equal((await probe(own)).seconds, 6);
  // As a copy that broke off leaves it in a file that had its whole size from the start.
  const whole = fs.readFileSync(recorded("holds-less-whole.webm", { codec: VP8, says: 6 }));
  for (const [name, byte] of [["zeros", () => 0], ["others", (i) => (i * 7919) % 251]]) {
    const file = path.join(dir, `holds-less-${name}.webm`);
    fs.writeFileSync(file, whole.map((b, i) => (i < whole.length * 0.6 ? b : byte(i))));
    const read = await probe(file);
    assert.ok(read.stands === null && read.seconds > 1 && read.seconds < 3.9, `${name}: ${read.seconds} s`);
  }
});

// MKVToolNix copies the tags of what it packs, the one that names the ffmpeg which
// wrote that among them, and says apart from them that it wrote the file itself.
test("who wrote a silent file is read from what the file says of itself, and not from a tag it can have from the film it was made of: a recording packed anew runs to the length it states, and a clip ffmpeg wrote into a pipe ends with its pictures", noVp8, async () => {
  const written = (from, name, change) => {
    const bytes = fs.readFileSync(from);
    change(bytes);
    fs.writeFileSync(path.join(dir, name), bytes);
    return path.join(dir, name);
  };
  const says = (file) => spawnSync(FFMPEG, ["-hide_banner", "-i", file], { encoding: "utf8" }).stderr;
  const packed = written(recorded("packed-recording.webm", { codec: VP8, says: 6 }), "packed.webm", (bytes) => bytes.write("Lavf", bytes.lastIndexOf("Xavf")));
  assert.match(says(packed), /^ +ENCODER *: Lavf/m);
  assert.deepEqual([(await probe(packed)).seconds, (await probe(packed)).stands], [6, 3.833]);
  const long = film("packed-film.webm", { seconds: 20, rate: 12, codec: VP8, more: ["-g", "12"] });
  const clip = path.join(dir, "packed-clip.webm");
  // It names the program that had ffmpeg write it beside ffmpeg.
  fs.writeFileSync(clip, spawnSync(FFMPEG, ["-v", "error", "-ss", "5", "-t", "3", "-i", long, "-c", "copy", "-metadata", "encoding_tool=Clip maker", "-f", "webm", "pipe:1"], { maxBuffer: 1 << 24 }).stdout);
  const named = written(clip, "packed-clip-named.webm", (bytes) => bytes.write("Xavf", bytes.lastIndexOf("Lavf")));
  assert.match(says(named), /^ +ENCODER *: Xavf[^]*Duration: 00:00:20\.0/m);
  // Behind an ID3v2 tag too, as some programs put before any file.
  const tagged = path.join(dir, "packed-clip-tagged.webm");
  fs.writeFileSync(tagged, Buffer.concat([Buffer.from("ID3\x04\0\0\0\0\0\x0a", "latin1"), Buffer.alloc(10), fs.readFileSync(named)]));
  for (const file of [named, tagged]) {
    const { seconds, stands } = await probe(file);
    assert.ok(stands === null && Math.abs(seconds - 3) < 0.1, `${file}: ${seconds} s`);
  }
});

// How long an MP4 says that its first track, the picture, is. What ffmpeg lists of
// a packet's own length is no measure of it: ffmpeg 6.1 gives those of a picture
// with B-frames one length for all.
function pictureLength(file) {
  const bytes = fs.readFileSync(file);
  return bytes.readUInt32BE(bytes.indexOf("tkhd") + 24) / bytes.readUInt32BE(bytes.indexOf("mvhd") + 16);
}

test("the picture of an MP4 made of such a recording is as long as its sound where ffmpeg can say so, and copied all the same where it cannot", noH264, async () => {
  const file = recorded("stands-long.mkv", { codec: ["-c:v", "libx264", "-bf", "2", "-pix_fmt", "yuv420p"], says: 6 });
  const can = /^ +-duration /m.test(spawnSync(FFMPEG, ["-hide_banner", "-h", "bsf=setts"], { encoding: "utf8" }).stdout);
  const run = withParams({ video: file, add: ["5 pop"], out: "stands-long" });
  assert.equal(run.status, 0, run.stderr);
  // Each picture's time, as ffmpeg lists the packets of the file, some of which come
  // after a later one.
  const listed = spawnSync(FFMPEG, ["-v", "error", "-i", path.join(dir, "stands-long", "video.mp4"), "-map", "0:v:0", "-c", "copy", "-f", "framecrc", "pipe:1"], { encoding: "utf8" }).stdout;
  const unit = /^#tb 0: (\d+)\/(\d+)/m.exec(listed).slice(1).reduce((a, b) => a / b);
  const times = listed.split("\n").filter((line) => /^0,/.test(line)).map((line) => Number(line.split(",")[2]) * unit).sort((a, b) => a - b);
  assert.ok(times.length === 47 && times.every((time, i) => Math.abs(time - i / 12) < 0.002), times.join(" "));
  const long = pictureLength(path.join(dir, "stands-long", "video.mp4"));
  assert.ok(can ? Math.abs(long - 6) < 0.002 : long < 4, `${long}`);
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

// The copy that the command of a refusal makes, in a folder of its own, and the command.
async function copied(file) {
  let said = "";
  await probe(file).catch((err) => (said = err.message));
  assert.match(said, /This makes a copy that works: ffmpeg -i /);
  const command = said.slice(said.indexOf("ffmpeg -i"));
  const cwd = fs.mkdtempSync(path.join(dir, "copy-"));
  const made = spawnSync("sh", ["-c", `exec ${command}`], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60_000 });
  assert.equal(made.status, 0, made.stderr || "it did not end within a minute");
  return { command, copy: path.join(cwd, "good-copy.mp4") };
}

test("the copy keeps the pictures of a recording whose frames come at uneven times", noH264, async () => {
  // 47 pictures 64 to 86 ms apart in a codec neither container holds.
  const file = recorded("uneven-edit.mkv", { codec: ["-c:v", "prores_ks", "-profile:v", "0"], says: 3.3, at: "N*70+10*mod(N,3)+7*mod(N,5)" });
  const { copy } = await copied(file);
  const vfr = VFR.map((arg) => (arg === "vfr" ? "passthrough" : arg)).map((arg, i, all) => (all[0] === "-vsync" && i ? "0" : arg));
  const alike = spawnSync(FFMPEG, ["-hide_banner", "-nostdin", "-v", "error", "-i", file, "-i", copy, "-lavfi", "[0:v]format=yuv420p,setpts=PTS+0.009/TB[was];[was][1:v]psnr=f=-", ...vfr, "-f", "null", "-"], { encoding: "utf8" }).stdout.split("\n").map((line) => /\bpsnr_avg:([\d.]+|inf)/.exec(line)).filter(Boolean).map((m) => (m[1] === "inf" ? 99 : Number(m[1])));
  assert.ok(alike.length >= 47 && alike.every((level) => level > 30), alike.join(" "));
  assert.ok(Math.abs((await probe(copy)).seconds - 3.3) < 0.15);
});

test("an AVI that stores its pictures in another order than they are shown in is refused, as an AVI says of none when it is shown, with the command of a copy, which the kit takes", noH264, async () => {
  const avi = (name, bf) => film(name, { sound: "sine=duration=2", audio: ["-c:a", "pcm_s16le"], codec: ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-bf", bf, "-x264-params", "b-adapt=0"] });
  const file = avi("stored.avi", "2");
  await refused(file, /^"stored\.avi" stores pictures in another order than they are shown in, and an AVI says of none when it is shown, so a copy of them would play out of order\. This makes a copy that works: ffmpeg -i /);
  const { copy } = await copied(file);
  const info = await probe(copy);
  // An AVI's times put the first picture two frames late, and ffmpeg before 7 repeats it to fill them.
  assert.ok(info.container === "mp4" && info.codec === "h264" && [50, 52].includes(info.frames) && info.sound === "aac", JSON.stringify([info.container, info.codec, info.frames, info.sound]));
  assert.equal((await probe(avi("unstored.avi", "0"))).frames, 50);
});

test("a last picture that stands for no time at all in the file, as a recorder leaves it that says nothing of its rate, stands for a step and is shown in video.mp4", noH264, async () => {
  const can = /^ +-duration /m.test(spawnSync(FFMPEG, ["-hide_banner", "-h", "bsf=setts"], { encoding: "utf8" }).stdout);
  // The last one stands for a step, also where that is a quarter of a second.
  for (const [name, bf, at, least, most] of [["brief-0", "0", "N*70+10*mod(N,3)+7*mod(N,5)", 0.05, 0.1], ["brief-2", "2", "N*70+10*mod(N,3)+7*mod(N,5)", 0.05, 0.1], ["slides", "0", "N*250+11*mod(N*N,7)", 0.249, 0.251]]) {
    const file = recorded(`${name}.mkv`, { codec: ["-c:v", "libx264", "-bf", bf, "-pix_fmt", "yuv420p"], says: 3.4, at, lasts: 12 });
    const bytes = fs.readFileSync(file);
    const rate = bytes.indexOf(Buffer.from([0x23, 0xe3, 0x83, 0x84]));
    assert.ok(rate > 0, "it states its rate");
    Buffer.from([0xec, 0x86]).copy(bytes, rate);
    fs.writeFileSync(file, bytes);
    const info = await probe(file);
    assert.ok(info.times.length === 47 && info.seconds - info.times[46] > least && info.seconds - info.times[46] <= most, `${name}: ${info.times[46]} to ${info.seconds}`);
    const run = withParams({ video: file, add: ["1 pop"], out: name });
    assert.equal(run.status, 0, run.stderr);
    const made = path.join(dir, name, "video.mp4");
    // ffmpeg hides none of them as it reads the film.
    const listed = spawnSync(FFMPEG, ["-v", "error", "-i", made, "-map", "0:v:0", "-c", "copy", "-f", "framecrc", "pipe:1"], { encoding: "utf8" }).stdout.split("\n").filter((line) => /^0,/.test(line));
    assert.deepEqual([listed.length, listed.filter((line) => /F=0x[0-9a-f]*[4-7c-f]$/i.test(line))], [47, []]);
    const long = pictureLength(made);
    assert.ok(can ? Math.abs(long - info.seconds) < 0.002 : long > info.times[46], `${long}`);
  }
});

test("the copy has whole pictures of a tape's fields, and leaves those as they are that are whole in a file which says otherwise", noH264, async () => {
  const PRORES = ["-c:v", "prores_ks", "-profile:v", "0", "-flags", "+ildct"];
  // A bar that goes eight pixels a field, on a MiniDV tape: how many points a row of a
  // picture stand out against the rows above and below.
  const tape = path.join(dir, "tape.avi");
  ffmpeg(["-f", "lavfi", "-i", "color=c=gray:s=720x576:r=50:d=2", "-f", "lavfi", "-i", "color=c=white:s=60x576:r=50:d=2", "-filter_complex", "[0:v][1:v]overlay=x='mod(400*t,660)':y=0,format=yuv420p,interlace=scan=bff:lowpass=0,setsar=16/15[v]", "-map", "[v]", "-c:v", "dvvideo", tape]);
  const comb = (file, wide, high, back = "") => {
    const { stdout } = spawnSync("ffmpeg", ["-v", "error", "-i", file, "-map", "0:v:0", "-frames:v", "20", "-vf", `${back}format=gray`, "-f", "rawvideo", "-"], { maxBuffer: 1 << 28 });
    let off = 0;
    for (let k = 0; k < stdout.length; k++) {
      const row = Math.floor(k / wide) % high;
      if (row && row < high - 1 && Math.abs(2 * stdout[k] - stdout[k - wide] - stdout[k + wide]) > 60) off++;
    }
    return off / (stdout.length / wide);
  };
  assert.ok(comb(tape, 720, 576) > 4, `the tape has a comb: ${comb(tape, 720, 576)}`);
  const { command, copy } = await copied(tape);
  assert.match(command, / -vf "bwdif=/);
  assert.ok(comb(copy, 720, 576) < 0.1, `${comb(copy, 720, 576)} points a row stand out`);
  // One its file turns by 90 degrees has its fields one above the other as it is stored.
  const [lying, upright] = [path.join(dir, "tape.mov"), path.join(dir, "tape-90.mov")];
  ffmpeg(["-i", tape, ...PRORES, "-c:a", "copy", lying]);
  // ffmpeg 4.4 has no -display_rotation, and takes the turn as a tag of the picture's.
  if (spawnSync("ffmpeg", ["-nostdin", "-v", "error", "-y", "-display_rotation", "90", "-i", lying, "-c", "copy", upright]).status) ffmpeg(["-i", lying, "-c", "copy", "-metadata:s:v:0", "rotate=90", upright]);
  const turned = await copied(upright);
  assert.match(turned.command, / -vf "transpose=clock,bwdif=[^"]*,transpose=cclock,crop=/);
  assert.ok(comb(turned.copy, 720, 576, "transpose=clock,") < 0.1, `${comb(turned.copy, 720, 576, "transpose=clock,")} points a row stand out of the turned one`);

  const whole = path.join(dir, "whole.mov");
  ffmpeg(["-f", "lavfi", "-i", "mandelbrot=s=640x360:r=25:start_scale=1.5:end_scale=0.3:end_pts=100", "-t", "2", "-vf", "setfield=tff", ...PRORES, whole]);
  // Whole as each of them is taken there, but where fields come after all.
  assert.match((await copied(whole)).command, / -vf "setfield=prog,idet=[^",]*,bwdif=[^",]*,crop=/);
  // A HuffYUV, whose decoder says nothing of its frames, by what the file names.
  const huff = path.join(dir, "huff.mkv");
  ffmpeg(["-i", tape, "-c:v", "huffyuv", "-pix_fmt", "yuv422p", "-flags", "+ildct+ilme", huff]);
  const named = await copied(huff);
  assert.match(named.command, / -vf "setfield=bff,bwdif=/);
  assert.ok(comb(named.copy, 720, 576) < 0.1, `${comb(named.copy, 720, 576)} points a row stand out of the HuffYUV`);
});

test("the copy has the sound a player gives the video, of several tracks and of channels AAC has no names for", noH264, async () => {
  const made = (name, tracks, names) => {
    const file = path.join(dir, name);
    let n = 0;
    const tones = (count) => Array.from({ length: count }, () => `0.1*sin(2*PI*${300 * ++n}*t)`).join("|");
    ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=160x96:r=25:d=2", ...tracks.flatMap(([count, said, late = 0]) => ["-itsoffset", String(late), "-f", "lavfi", "-i", `aevalsrc=${tones(count)}:s=48000:d=2${said}`]), "-map", "0:v", ...tracks.flatMap((_, i) => ["-map", `${i + 1}:a`]), "-c:v", "prores_ks", "-profile:v", "0", "-c:a", "pcm_s16le", "-disposition:a", "default", file]);
    if (names) labels(file, names);
    return file;
  };
  // On which sides each of `count` tones of 300 Hz and on is, in all the sound the copy has.
  const where = (file, count) => {
    const { stdout } = spawnSync("ffmpeg", ["-v", "error", "-i", file, "-map", "0:a", "-ac", "2", "-ar", "48000", "-f", "f32le", "-"], { maxBuffer: 1 << 26 });
    const x = new Float32Array(stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + 8 * 48000));
    return Array.from({ length: count }, (_, k) =>
      [0, 1].filter((side) => {
        let [re, im] = [0, 0];
        for (let i = 0; i < 48000; i++) {
          re += x[2 * i + side] * Math.cos((2 * Math.PI * 300 * (k + 1) * i) / 48000);
          im += x[2 * i + side] * Math.sin((2 * Math.PI * 300 * (k + 1) * i) / 48000);
        }
        return Math.hypot(re, im) / 24000 > 0.03;
      }),
    );
  };
  // An editor's film of speech and music apart, both of which play.
  assert.deepEqual(where((await copied(made("apart.mov", [[2, ""], [1, ""]]))).copy, 3), [[0], [1], [0, 1]]);
  // Out of one input for all, ffmpeg would wait for ever where one begins later.
  assert.deepEqual(where((await copied(made("late.mov", [[1, ""], [1, "", 0.4]]))).copy, 2), [[0, 1], [0, 1]]);
  // The six channels of a film in the order editors write them, the bass last and left out,
  // and what iMovie makes of a MiniDV tape, two of its four channels not in use. ffmpeg
  // before 7 reads neither the order nor what is in use.
  for (const [name, count, names, said, sides] of [
    ["order.mov", 6, [1, 3, 2, 5, 6, 4], "FL+FC+FR+SL+SR+LFE", [[0], [0, 1], [1], [0], [1], []]],
    ["unused.mov", 4, [1, 2, 0, 0], "FL+FR+UNSD+UNSD", [[0], [1], [], []]],
  ]) {
    const file = made(name, [[count, ""]], names);
    const { copy } = await copied(file);
    if (spawnSync("ffmpeg", ["-hide_banner", "-i", file], { encoding: "utf8" }).stderr.includes(`(${said})`)) assert.deepEqual(where(copy, count), sides, name);
  }
});

test("the command of a copy holds a name only where a shell leaves it as it is", () => {
  assert.match(goodCopy("/a/b-1/demo.mov"), /^ffmpeg -i \/a\/b-1\/demo\.mov /);
  for (const name of ["$(touch x).mov", "a b.mov", "-i.mov", "a;b.MOV", "a'b.mov"]) assert.match(goodCopy(name), /^with your video's name in place of in\.mov, ffmpeg -i in\.mov /, name);
  assert.match(goodCopy("a b"), /in place of in\.mov, /);
});

// Any path from the top holds a \ and a drive there, and a short name a ~.
test("on Windows the command of a copy holds a plain path as it is, written with /, which every shell there takes, and no other, and elsewhere none with a \\, a : or a ~", () => {
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  try {
    Object.defineProperty(process, "platform", { ...platform, value: "linux" });
    for (const name of ["a\\demo.mov", "C:demo.mov", "DEMO~1.mov"]) assert.match(goodCopy(name), /^with your video's name in place of in\.mov, /, name);
    Object.defineProperty(process, "platform", { ...platform, value: "win32" });
    for (const [name, as] of [["C:\\Users\\RUNNER~1\\demo.mov", "C:/Users/RUNNER~1/demo.mov"], ["..\\a\\demo-1.mp4", "../a/demo-1.mp4"], ["\\\\nas\\films\\demo.mp4", "//nas/films/demo.mp4"], ["demo.mp4", "demo.mp4"]]) assert.ok(goodCopy(name).startsWith(`ffmpeg -i ${as} -vf `), goodCopy(name));
    for (const name of ["C:\\my films\\demo.mov", "C:\\%TEMP%\\demo.mov", "C:\\a&b\\demo.mov", "~\\demo.mov", "-i.mov", "CD:\\demo.mov"]) assert.match(goodCopy(name), /^with your video's name in place of in\.mov, ffmpeg -i in\.mov /, name);
  } finally {
    Object.defineProperty(process, "platform", platform);
  }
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
