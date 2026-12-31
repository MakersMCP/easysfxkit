"use strict";

// What a video's own sound may be, laid and read back from the finished file:
// none, silence, one channel, six, another rate, late, shorter, longer, two of
// them, damaged, and always the same sound as before, with the effects on it.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { dir, LIB, film, ffmpeg, VP8 } = require("./helpers");
const { RATE, db, made, noise, voice, music, times, sounding, wav, laid, heard, shown } = require("./helpers-sound");
const { measure } = require(path.join(LIB, "audio"));
const { near } = require(path.join(LIB, "levels"));
const { probe } = require(path.join(LIB, "probe"));

const CLICKS = [[1, "click"], [2, "click"], [3, "popup"]];
const bare = () => film("bare.mp4", { seconds: 4 });
const [left, right] = [times(music(4, 1), 0.5), times(music(4, 2), 0.4)];

// How much of `parts` there is in `x`, a gain in dB for each, by least squares over what
// two of them share.
function gains(x, [a, b]) {
  const n = Math.min(x.length, a.length, b.length);
  let [aa, ab, bb, xa, xb] = [0, 0, 0, 0, 0];
  for (let i = 0; i < n; i++) {
    aa += a[i] * a[i];
    ab += a[i] * b[i];
    bb += b[i] * b[i];
    xa += x[i] * a[i];
    xb += x[i] * b[i];
  }
  const det = aa * bb - ab * ab;
  return [db((xa * bb - xb * ab) / det), db((xb * aa - xa * ab) / det)];
}
// How many samples `x` lies after `a`, `most` of them to either side at most.
function after(x, a, most) {
  let best = { alike: -Infinity, by: 0 };
  for (let by = -most; by <= most; by++) {
    let alike = 0;
    for (let i = most; i < RATE; i++) alike += x[i + by] * a[i];
    if (alike > best.alike) best = { alike, by };
  }
  return best.by;
}
// Holds the finished sound against the old one, each side, and the effects. `start`
// is when the video's picture starts, and its sound may be `ticks` samples off.
function kept(video, effects, L, R = L, off = 0.05, { start = 0, ticks = 0 } = {}) {
  const [got, alone] = [heard(video, [], start), heard(effects)];
  const by = after(got.L, L, ticks);
  if (by) for (const side of ["L", "R"]) got[side] = by > 0 ? got[side].subarray(by) : Float32Array.from({ length: got[side].length - by }, (_, i) => got[side][i + by] || 0);
  for (const [side, old, one, two] of [["left", L, got.L, alone.L], ["right", R, got.R, alone.R]]) {
    const [was, laidOn] = gains(one, [old, two]);
    assert.ok(Math.abs(was) < off, `the old sound is ${was.toFixed(3)} dB off on the ${side}`);
    assert.ok(Math.abs(laidOn) < 0.3, `the effects are ${laidOn.toFixed(3)} dB off on the ${side}`);
  }
}
// The notes of the sound that was read and of the laying, as the run gives them, but the
// one on the picture: the films here are MPEG-4, which some players do not take.
const notesOf = ({ track, laid: got }) => [...(track ? track.notes : []), ...got.notes].filter((note) => !note.startsWith("video.mp4's picture is MPEG-4, "));
const long = (video) => heard(video).L.length / RATE;

// What a sound is by itself, measured in the effects, lies near what was asked
// for: its own marks reach into each other by a little.
const about = (sounds, want, off = 1) => sounds.forEach(({ lufs }, i) => assert.ok(Math.abs(lufs - want) <= off, `sound ${i}: ${lufs} LUFS, not ${want}`));

test("a video with no sound gets the effects alone, a click at about -24 LUFS", async () => {
  const all = await laid(bare(), CLICKS);
  const { laid: got, track, video, effects } = all;
  assert.equal(track, null);
  assert.equal(got.before, null);
  about(got.sounds, -24);
  assert.deepEqual(got.sounds.map(({ held }) => held), [0, 0, 0]);
  assert.deepEqual(notesOf(all), []);
  assert.deepEqual(got.sounds.map(({ n, letter, kind, sound, time }) => [n, letter, kind, sound, time]), [[1, null, "click", "click", 1], [2, null, "click", "click", 2], [3, null, "popup", "pop", 3]]);
  const [a, b] = [heard(video).L, heard(effects).L];
  assert.ok(Math.abs(gains(a, [b, made(4, (t) => Math.sin(5000 * t))])[0]) < 0.1);
  assert.ok(got.after.peak < -1 && got.after.lufs < -20);
});

test("the old sound is what it was, to 0.05 dB on each side, in place, with the effects on it", async () => {
  const got = await laid(sounding("stereo.mov", bare(), [left, right]), CLICKS);
  kept(got.video, got.effects, left, right);
  assert.equal(got.laid.before.heard, "sound");
  assert.deepEqual(notesOf(got), []);
});

test("the picture is the video's, packet for packet, and shown at the same times", async () => {
  // look() refuses a finished file that is not: this looks once more, by ffmpeg.
  const file = bare();
  const { video } = await laid(file, CLICKS);
  const packets = (one) => {
    const crc = path.join(dir, `${path.basename(path.dirname(one))}.crc`);
    ffmpeg(["-i", one, "-map", "0:v:0", "-c", "copy", "-f", "streamhash", crc]);
    return fs.readFileSync(crc, "utf8");
  };
  assert.equal(packets(video), packets(file));
  shown(video).forEach((t, i) => assert.ok(Math.abs(t - shown(file)[i]) < 0.0001));
});

test("a silent sound counts as none, and stays", async () => {
  const { laid: got, track } = await laid(sounding("silent.mov", bare(), [new Float32Array(4 * RATE)]), CLICKS);
  assert.equal(track.heard, "silence");
  assert.deepEqual([got.before.heard, got.before.lufs, got.before.peak], ["silence", -Infinity, -Infinity]);
  about(got.sounds, -24);
});

test("a sound of one channel is as loud on both sides as it was on its one", async () => {
  const got = await laid(sounding("mono.mov", bare(), [left]), CLICKS);
  kept(got.video, got.effects, left, left);
  assert.deepEqual(notesOf(got), []);
});

test("six channels are brought to two, and the note says so", async () => {
  const six = [left, right, times(left, 0.5), noise(4).map((v) => v * 0.05), times(right, 0.3), times(left, 0.3)];
  const notes = notesOf(await laid(sounding("six.mov", bare(), six, ["-ac", "6", "-c:a", "pcm_f32le"]), CLICKS));
  assert.ok(notes.includes("The video's sound has 6 channels, and is brought to two in the new video"), notes.join("; "));
});

test("a sound of 44.1 kHz keeps its pitch and its place", async () => {
  const at = (rate) => Float32Array.from({ length: 4 * rate }, (_, i) => 0.2 * Math.sin((2 * Math.PI * 440 * i) / rate) * (Math.floor((4 * i) / rate) % 2));
  const file = path.join(dir, "cd.mov");
  ffmpeg(["-i", bare(), "-i", wav("cd.wav", [at(44100), at(44100)], 44100), "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "pcm_f32le", file]);
  const { video, effects } = await laid(file, CLICKS);
  kept(video, effects, at(48000));
});

test("a sound of 44.1 or 32 kHz stays on its picture also where that starts late", async () => {
  const at = (rate) => Float32Array.from({ length: 4 * rate }, (_, i) => 0.2 * Math.sin((2 * Math.PI * 440 * i) / rate) * (Math.floor((4 * i) / rate) % 2));
  for (const rate of [44100, 32000]) {
    const file = path.join(dir, `late-${rate}.mov`);
    ffmpeg(["-itsoffset", "1", "-i", film("three.mp4", { seconds: 3 }), "-i", wav(`late-${rate}.wav`, [at(rate), at(rate)], rate), "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "pcm_f32le", file]);
    const { video, effects } = await laid(file, [[1, "click"]]);
    kept(video, effects, at(48000).subarray(RATE));
  }
});

test("a sound that starts after the picture stays that late", async () => {
  const file = path.join(dir, "lateaudio.mov");
  ffmpeg(["-i", bare(), "-itsoffset", "0.75", "-i", wav("lateaudio.wav", [left.subarray(0, 3 * RATE)]), "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "pcm_f32le", file]);
  const { video, effects } = await laid(file, CLICKS);
  const want = new Float32Array(4 * RATE);
  want.set(left.subarray(0, 3 * RATE), 0.75 * RATE);
  kept(video, effects, want);
});

test("a sound shorter than the picture is followed by silence and the effects", async () => {
  const { video, effects } = await laid(sounding("short.mov", bare(), [left.subarray(0, 1.5 * RATE)]), CLICKS);
  const want = new Float32Array(4 * RATE);
  want.set(left.subarray(0, 1.5 * RATE));
  kept(video, effects, want);
  assert.ok(Math.abs(long(video) - 4) < 0.03, String(long(video)));
});

test("a sound longer than the picture is kept to its end, and one far longer to 60 s past it", async () => {
  const some = await laid(sounding("longer.mov", film("one.mp4", { seconds: 1 }), [left]), [[0.5, "click"]]);
  assert.ok(Math.abs(long(some.video) - 4) < 0.03, String(long(some.video)));
  kept(some.video, some.effects, left);
  assert.deepEqual(notesOf(some), []);
  const far = await laid(sounding("far.mov", film("one.mp4", { seconds: 1 }), [times(noise(64), 0.1)]), [[0.5, "click"]]);
  assert.ok(Math.abs(long(far.video) - 61) < 0.03, String(long(far.video)));
  assert.ok(notesOf(far).some((note) => /runs on for more than 60 s past its picture/.test(note)), notesOf(far).join("; "));
});

test("of two sound tracks and a subtitle the first sound goes on, and the notes say what does not", async () => {
  const file = path.join(dir, "two.mov");
  const srt = path.join(dir, "two.srt");
  fs.writeFileSync(srt, "1\n00:00:01,000 --> 00:00:02,000\nhello\n");
  ffmpeg(["-i", bare(), "-i", wav("two-1.wav", [left]), "-i", wav("two-2.wav", [noise(4)]), "-i", srt, "-map", "0:v", "-map", "1:a", "-map", "2:a", "-map", "3:s", "-c:v", "copy", "-c:a", "pcm_f32le", "-c:s", "mov_text", file]);
  const got = await laid(file, CLICKS);
  kept(got.video, got.effects, left);
  const notes = notesOf(got).join("; ");
  assert.match(notes, /The video has 2 sound tracks, and the new video has one of them, 1 \(mono\)\. For another give its number, as --sound-tracks 2, or --sound-tracks 1,2 for two as one/);
  assert.match(notes, /The video's subtitles are not in the new one/);
  for (const note of notesOf(got)) assert.ok(!/[.\n]$/.test(note), note);
});

// Takes the mark of a key packet from all of a Matroska file's second track, its
// sound, and gives how many there were. Where the first bit of an id or a size is
// set says how many bytes it takes.
function unmarked(file) {
  const bytes = fs.readFileSync(file);
  let marks = 0;
  const number = (at, whole) => {
    const wide = Math.clz32(bytes[at]) - 23;
    let value = whole ? bytes[at] : bytes[at] & (0xff >> wide);
    for (let i = 1; i < wide; i++) value = value * 256 + bytes[at + i];
    return { value, next: at + wide };
  };
  const walk = (at, end) => {
    while (at < end) {
      const id = number(at, true);
      const size = number(id.next, false);
      const to = Math.min(end, size.next + size.value);
      // The segment, its clusters, and in them each packet.
      if (id.value === 0x18538067 || id.value === 0x1f43b675) walk(size.next, to);
      else if (id.value === 0xa3 && bytes[size.next] === 0x82) {
        bytes[size.next + 3] &= 0x7f;
        marks++;
      }
      at = to;
    }
  };
  walk(0, bytes.length);
  fs.writeFileSync(file, bytes);
  return marks;
}

test("sound long before the first picture is left out, and a note says how much, also where the file marks no packet of it as a key one", async () => {
  const early = (name, codec) => {
    const file = path.join(dir, name);
    ffmpeg(["-itsoffset", "1", "-i", film("three.mp4", { seconds: 3 }), "-i", wav("early.wav", [left]), "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", codec, file]);
    return file;
  };
  const { video, effects, track } = await laid(early("early.mov", "pcm_f32le"), [[1, "click"]]);
  assert.match(track.notes.join("; "), /1\.00 s of the video's sound come before its first picture/);
  kept(video, effects, left.subarray(RATE));
  // As a program that marks the pictures alone writes it.
  const plain = early("early-unmarked.mkv", "aac");
  assert.ok(unmarked(plain) > 100);
  const { track: read } = await laid(plain, [[1, "click"]]);
  assert.match(read.notes.join("; "), /1\.0\d s of the video's sound come before its first picture/);
  // Such a sound is one, so a longer length the file states is not the picture's.
  const longer = fs.readFileSync(plain);
  longer.writeDoubleBE(9000, longer.indexOf(Buffer.from([0x44, 0x89, 0x88])) + 3);
  fs.writeFileSync(plain, longer);
  assert.equal((await probe(plain)).stands, null);
});

const speech4 = voice(4);
test("a voice of -41 and of -50 LUFS is a voice in the finished video too", async () => {
  const { integrated: loud } = await measure([Buffer.from(Float32Array.from({ length: 8 * RATE }, (_, i) => speech4[i >> 1]).buffer)]);
  for (const [lufs, says] of [[-41, "quiet"], [-50, "quiet"], [-30, "sound"]]) {
    const file = sounding(`voice${lufs}.mov`, bare(), [times(speech4, 10 ** ((lufs - loud) / 20))]);
    const { laid: got, track } = await laid(file, [[1.9, "click"]]);
    assert.ok(Math.abs(got.before.lufs - lufs) < 0.2, `${got.before.lufs}`);
    assert.equal(got.before.heard, says);
    assert.ok(Math.abs(got.sounds[0].lufs - (got.before.lufs - 10)) < 0.6, `the voice is at ${got.before.lufs}, a click in its pause at ${got.sounds[0].lufs}`);
    assert.equal(track.notes.some((note) => /very quiet/.test(note)), says === "quiet");
  }
});

test("quiet music and a quiet voice in a room's noise have the effects under them, and the noise of a room alone has them over it with a note that says so", async () => {
  const at = async (name, x, lufs) => {
    const { integrated } = await measure([Buffer.from(Float32Array.from({ length: 2 * x.length }, (_, i) => x[i >> 1]).buffer)]);
    const { laid: got, track } = await laid(sounding(`${name}.mov`, bare(), [times(x, 10 ** ((lufs - integrated) / 20))]), [[1.9, "click"]]);
    const steady = track.notes.filter((note) => / is as steady as the noise of a room, so the effects are set nearly as over silence and may be louder than it: if it is music or a voice, a lower level brings them under it$/.test(note));
    return { under: Math.max(got.before.lufs, near(track.own.bins, 1.9)) - got.sounds[0].lufs, steady: steady.length };
  };
  for (const [name, x] of [["quiet-music", left], ["quiet-voice", voice(4, 0.1)]]) {
    const { under, steady } = await at(name, x, -48);
    assert.ok(under > 9 && under < 11, `${name}: a click ${under.toFixed(1)} dB under it`);
    assert.equal(steady, 0, name);
  }
  const room = await at("room", noise(4), -48);
  assert.ok(room.under < -20, `a click ${room.under.toFixed(1)} dB under the noise`);
  assert.equal(room.steady, 1);
});

test("a sound with samples that are no numbers is refused, not laid on", async () => {
  const x = times(left, 1);
  x[RATE] = NaN;
  x[RATE + 1] = Infinity;
  await assert.rejects(laid(sounding("broken.mov", bare(), [x]), CLICKS), /^Error: Cannot read .*broken\.mov: \d+ of the samples of its sound are no loudness a sound can have, so it is damaged$/);
});

test("a WebM keeps its picture and gets its sound as Opus", async () => {
  const file = film("own.webm", { seconds: 4, codec: VP8, sound: "sine=frequency=300:duration=4", audio: ["-ac", "2", "-c:a", "libopus", "-b:a", "160k"] });
  const { laid: got, video, effects, info } = await laid(file, CLICKS);
  assert.equal(got.file, "video.webm");
  const again = await probe(video);
  assert.deepEqual([again.container, again.codec, again.sound, again.channels, again.picture, again.made], ["webm", "vp8", "opus", 2, info.picture, true]);
  // A WebM's clock ticks once a millisecond, and with an ffmpeg before 5 its picture
  // starts at the seventh.
  const was = heard(file, [], info.start);
  kept(video, effects, was.L, was.R, 0.1, { start: again.start, ticks: RATE / 1000 });
});
