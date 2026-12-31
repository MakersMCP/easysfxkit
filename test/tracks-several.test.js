"use strict";

// A video with more than one sound track, as a Mac's recorder writes the
// computer's own sound on one and the microphone on another: which of them the
// new video has, alone or as one, and what a run says of it. tracks.test.js holds
// the rule and the adding, and track.test.js what one track is read as.

// Every call of ffmpeg this process makes, for the test that a video with one
// track is read by the calls it always was.
const programs = require("node:child_process");
const { spawn } = programs;
const calls = [];
programs.spawn = (file, args, options) => {
  calls.push(args);
  return spawn(file, args, options);
};

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { dir, film, ffmpeg, withParams } = require("./helpers");
const { db, laid, heard } = require("./helpers-sound");
const labels = require("./fixtures/chan");

// The computer's sound, quiet and in stereo, and a voice of one channel at another
// rate: [hertz, peak, channels, rate].
const SYSTEM = [300, 0.03, 2, 48000];
const VOICE = [1000, 0.25, 1, 44100];
const tone = ([hz, peak, channels, rate], seconds) => ["-f", "lavfi", "-i", `aevalsrc=${Array.from({ length: channels }, () => `${peak}*sin(2*PI*${hz}*t)`).join("|")}:s=${rate}:d=${seconds}`];
const flags = (on) => on.flatMap((one, i) => [`-disposition:a:${i}`, one ? "default" : "0"]);
const bare = (seconds = 4) => film(`bare${seconds}.mp4`, { seconds });

// A video of 4 seconds with those two, or others in their place. `on` says which a
// player has on, `begins` and `lasts` when the second is there, `together` false makes
// one stand for the other, `late` is when the picture begins, and `jump` how many
// seconds the second one's times jump at 2.
function two(name, { on = [true, true], first = SYSTEM, second = VOICE, begins = 0, lasts = 4, late = 0, together = true, jump = 0, coder = ["-c:a", "aac", "-b:a", "160k"] } = {}) {
  const file = path.join(dir, name);
  ffmpeg([...(late ? ["-itsoffset", String(late)] : []), "-i", bare(), ...tone(first, 4), ...(begins ? ["-itsoffset", String(begins)] : []), ...tone(second, lasts), "-map", "0:v", "-map", "1:a", "-map", "2:a", "-c:v", "copy", ...(jump ? ["-filter:a:1", `asetpts='PTS+gte(T,2)*${jump}/TB'`] : []), ...coder, ...flags(on), file]);
  if (!together) {
    const bytes = fs.readFileSync(file);
    for (let at = bytes.indexOf("tkhd"); at >= 0; at = bytes.indexOf("tkhd", at + 4)) bytes.writeInt16BE(7, at + 38);
    fs.writeFileSync(file, bytes);
  }
  return file;
}
const SILENT = [300, 0, 2, 48000];

// How loud a tone is in a file between two of its seconds, on one side of it.
const samples = new Map();
function level(file, [hz], from = 0.3, to = 3.5, side = "L") {
  if (!samples.has(file)) samples.set(file, heard(file));
  const x = samples.get(file)[side];
  let [s, c] = [0, 0];
  for (let i = Math.round(from * 48000); i < Math.round(to * 48000); i++) {
    const w = (2 * Math.PI * hz * i) / 48000;
    s += (x[i] || 0) * Math.sin(w);
    c += (x[i] || 0) * Math.cos(w);
  }
  return (2 * Math.hypot(s, c)) / Math.round((to - from) * 48000);
}
// The voice is that much louder than the other in the videos.
const APART = db(VOICE[1] / SYSTEM[1]);

let runs = 0;
function run(video, more = {}) {
  const out = path.join(dir, `out-${++runs}`);
  const r = withParams({ video, add: ["3.7 click"], out, json: true, ...more });
  assert.equal(r.status, 0, r.stderr);
  const report = JSON.parse(r.stdout);
  return { out, report, file: path.join(out, "video.mp4"), notes: report.notes.filter((note) => /sound track/i.test(note)) };
}
// Both tones, each as loud as it was in the video, on both sides.
const both = (file, from, to, lower = 0) => {
  for (const side of ["L", "R"]) for (const one of [SYSTEM, VOICE]) {
    const off = db(level(file, one, from, to, side) / one[1]) + lower;
    assert.ok(Math.abs(off) < 0.3, `${one[0]} Hz is ${off.toFixed(2)} dB off on side ${side}`);
  }
};
const alone = (file, one, other) => {
  for (const side of ["L", "R"]) assert.ok(Math.abs(db(level(file, one, 0.3, 3.5, side) / one[1])) < 0.3, `${one[0]} Hz is at ${level(file, one, 0.3, 3.5, side)}`);
  assert.ok(db(level(file, one) / Math.max(1e-9, level(file, other))) > 40, `the other tone is ${db(level(file, one) / level(file, other)).toFixed(1)} dB under it`);
};

test("a track whose times jump hours on, as in a damaged file, is heard as far as the picture goes, and the new video is no longer than that", () => {
  const { file } = run(two("jump.mp4", { jump: 7200 }));
  both(file, 0.3, 1.7);
  assert.ok(level(file, SYSTEM, 2.3, 3.5) > 0.01);
  assert.ok(level(file, VOICE, 2.3, 3.5) < 0.0001);
  assert.ok(Math.abs(samples.get(file).L.length / 48_000 - 4) < 0.1, `${samples.get(file).L.length / 48_000} s of sound`);
});

test("a sound shorter than the four tenths of a second a meter reads at a time is not taken for silence, wherever in a tenth it ends", () => {
  for (const [name, begins, lasts] of [["chime", 0, 0.2], ["click", 1.5, 0.2], ["tick", 1.52, 0.05]]) {
    const { file, notes } = run(two(`${name}.mp4`, { begins, lasts }));
    assert.ok(level(file, VOICE, begins + 0.01, begins + 0.04) > 0.1, name);
    assert.match(notes[0], /: 1 \(stereo, -\d+\.\d LUFS\) and 2 \(mono, -\d+\.\d LUFS\)\. The new video has them as one\./, name);
  }
});

test("two sound tracks a player plays together are both in the new video, each as loud as it was", () => {
  const { file, notes, out, report } = run(two("both.mp4"));
  both(file);
  assert.equal(notes.length, 1);
  const said = /^The video has 2 sound tracks, and both play together: 1 \(stereo, (-\d+\.\d) LUFS\) and 2 \(mono, (-\d+\.\d) LUFS\)\. The new video has them as one\. For one alone give its number, as --sound-tracks 2$/.exec(notes[0]);
  assert.ok(said, notes[0]);
  // The meter hears both tones on two sides, the higher one a little louder.
  assert.ok(Math.abs(Number(said[2]) - Number(said[1]) - APART) < 1.5, notes[0]);
  assert.ok(Math.abs(report.before.lufs - Number(said[2])) < 0.3, `${report.before.lufs}`);
  assert.ok(Math.abs(heard(file).L.length / 48000 - 4) < 0.05, "the new video goes on past the sound");
  assert.match(fs.readFileSync(path.join(out, "SOUNDS.md"), "utf8"), /both play together: 1 \(stereo, .*as --sound-tracks 2\./);
});

test("a voice on one side alone is on both in the new video, as loud as it was, and one whose sides take each other away too", () => {
  const voice = "0.25*sin(2*PI*1000*t)";
  const sides = (name, left, right) => {
    const file = path.join(dir, name);
    ffmpeg(["-i", bare(), "-f", "lavfi", "-i", `aevalsrc=${left}|${right}:s=48000:d=4`, "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", file]);
    return file;
  };
  const single = "as a microphone on one input of an audio interface is recorded. The new video has it on both";
  // An open input hisses, 73 dB under full scale.
  for (const [name, left, right, wanted] of [
    ["left.mp4", voice, "0", `The video's sound is on the left side alone, ${single}`],
    ["right.mov", "0.0003*(2*random(0)-1)", voice, `The video's sound is on the right side alone, ${single}`],
    ["against.mp4", voice, `-${voice}`, "The two sides of the video's sound take each other away, as a cable wired the other way round gives them: on a phone's one speaker little or nothing of it is heard. The new video has it on both"],
  ]) {
    const video = sides(name, left, right);
    const { file, report } = run(video);
    assert.deepEqual(report.notes.filter((note) => /side/.test(note)), [wanted]);
    for (const side of ["L", "R"]) assert.ok(Math.abs(db(level(file, VOICE, 0.3, 3.5, side) / VOICE[1])) < 0.3, `${name}, side ${side}: ${level(file, VOICE, 0.3, 3.5, side)}`);
    // Before, a tone of 0.25 is at -15 LUFS on one side, and at -12 on the two.
    assert.ok(Math.abs(report.before.lufs + (name === "against.mp4" ? 12 : 15)) < 0.6, `${name}: ${report.before.lufs} LUFS before`);
    assert.ok(Math.abs(report.after.lufs + 12) < 0.8, `${name}: ${report.after.lufs} LUFS after`);
  }
  // A beep of the computer's on both sides, for a moment, is not cut off at full scale, and
  // what the run says the video had is what it had.
  const beep = "0.8*sin(2*PI*600*t)*gte(t\\,2)*lt(t\\,2.01)";
  const loud = run(sides("beep.mp4", `0.5*sin(2*PI*1000*t)+${beep}`, beep));
  const { L } = heard(loud.file);
  const top = (from, to) => L.subarray(Math.round(48000 * from), Math.round(48000 * to)).reduce((most, v) => Math.max(most, Math.abs(v)), 0);
  assert.ok(top(1.9, 2.1) > 0.7 && top(1.9, 2.1) < 0.95, `the beep reaches ${top(1.9, 2.1)}`);
  assert.ok(Math.abs(top(3, 3.5) - 0.5) < 0.03, `the voice after it reaches ${top(3, 3.5)}`);
  assert.ok(Math.abs(loud.report.before.lufs + 9) < 0.6, `${loud.report.before.lufs} LUFS before`);
  // One with a quieter side stays as it is.
  const { file, report } = run(sides("quieter.mp4", voice, `0.2*${voice}`));
  assert.deepEqual(report.notes.filter((note) => /side/.test(note)), []);
  assert.ok(Math.abs(db(level(file, VOICE, 0.3, 3.5, "L") / level(file, VOICE, 0.3, 3.5, "R")) - 14) < 0.3);
});

test("of two sound tracks the one on one side alone is on both, beside the other as it is, and its loudness is told as the video has it", () => {
  const video = path.join(dir, "one-of-two.mp4");
  ffmpeg(["-i", bare(), ...tone(SYSTEM, 4), "-f", "lavfi", "-i", "aevalsrc=0|0.25*sin(2*PI*1000*t):s=48000:d=4", "-map", "0:v", "-map", "1:a", "-map", "2:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", ...flags([true, true]), video]);
  const { file, notes, report } = run(video, { "sound-tracks": "1,2" });
  both(file);
  assert.ok(Math.abs(Number(/and 2 \(stereo, (\S+) LUFS/.exec(notes[0])[1]) + 15) < 0.6, notes[0]);
  assert.ok(Math.abs(report.before.lufs + 15) < 0.6, `${report.before.lufs} LUFS before`);
  assert.equal(notes[1], "Sound track 2 of the video is on the right side alone, as a microphone on one input of an audio interface is recorded. The new video has it on both");
});

test("a sound that lacks a few packets, or has a few too many, stays beside the picture", () => {
  // A tone for a second, then a voice half a second into the next part, which begins some
  // hundredths of a second after the tone's end, or before it.
  const part = (name, sound) => {
    ffmpeg(["-f", "lavfi", "-i", `aevalsrc=${sound}`, "-c:a", "aac", "-b:a", "128k", path.join(dir, name)]);
    return `file '${path.join(dir, name)}'`;
  };
  const [a, b] = [part("hole-a.m4a", "0.2*sin(2*PI*300*t):s=48000:d=1"), part("hole-b.m4a", "0.25*sin(2*PI*1000*t)*gte(t\\,0.5):s=48000:d=2.5")];
  for (const begins of [1.08, 0.96]) {
    const list = path.join(dir, `hole-${begins}.txt`);
    fs.writeFileSync(list, [a, `duration ${begins}`, b].join("\n"));
    const video = path.join(dir, `hole-${begins}.mp4`);
    ffmpeg(["-i", bare(), "-f", "concat", "-safe", "0", "-i", list, "-map", "0:v", "-map", "1:a", "-c", "copy", video]);
    const voice = (file) => heard(file).L.findIndex((v, i) => i > 48000 * 1.2 && Math.abs(v) > 0.1) / 48000;
    // Where it is by the times of its packets, and where ffmpeg has it that lets a tenth
    // of a second go.
    const [held, loose] = [":min_hard_comp=0.001", ""].map((most, n) => {
      const wav = path.join(dir, `hole-${begins}-${n}.wav`);
      ffmpeg(["-i", video, "-map", "0:a", "-af", `aresample=48000:async=1:first_pts=0${most}`, wav]);
      return voice(wav);
    });
    assert.ok(Math.abs(held - loose) > 0.03, `${held}, ${loose}`);
    const at = voice(run(video).file);
    assert.ok(Math.abs(at - held) < 0.003, `the voice begins at ${at} s, not at ${held}`);
    // So it does beside another track.
    const more = path.join(dir, `hole-${begins}-two.mp4`);
    ffmpeg(["-i", video, "-f", "lavfi", "-i", "aevalsrc=0.001*sin(2*PI*300*t):s=48000:d=3", "-map", "0:v", "-map", "0:a", "-map", "1:a", "-c", "copy", "-c:a:1", "aac", ...flags([true, true]), more]);
    const beside = voice(run(more).file);
    assert.ok(Math.abs(beside - held) < 0.003, `beside another track it begins at ${beside} s, not at ${held}`);
  }
});

test("a sound whose channels ffmpeg's converter has no place for is in the new video, each channel on its side", () => {
  // Each channel has a tone of its own, 300 Hz and on, in PCM, and the names given it.
  const made = (name, tracks, names) => {
    const file = path.join(dir, name);
    let n = 0;
    const tones = (count) => Array.from({ length: count }, () => `0.1*sin(2*PI*${300 * ++n}*t)`).join("|");
    ffmpeg(["-i", bare(), ...tracks.flatMap(([count, said]) => ["-f", "lavfi", "-i", `aevalsrc=${tones(count)}:s=48000:d=4${said}`]), "-map", "0:v", ...tracks.flatMap((_, i) => ["-map", `${i + 1}:a`]), "-c:v", "copy", "-c:a", "pcm_s16le", ...flags(tracks.map(() => true)), file]);
    if (names) labels(file, names);
    return file;
  };
  // On which sides each of `count` tones is.
  const where = (file, count) => Array.from({ length: count }, (_, n) => ["L", "R"].filter((side) => level(file, [300 * (n + 1)], 0.3, 3.5, side) > 0.05));
  // What iMovie makes of a MiniDV tape: a left and a right channel and two not in use, which
  // ffmpeg before 7 takes for four in use.
  const tape = made("tape.mov", [[4, ""]], [1, 2, 0, 0]);
  const { stdout } = programs.spawnSync("ffprobe", ["-v", "error", "-select_streams", "a", "-show_entries", "stream=channel_layout", "-of", "csv=p=0", tape], { encoding: "utf8" });
  if (/UNSD/.test(stdout)) {
    const { file, report } = run(tape);
    assert.deepEqual(where(file, 4), [[0], [1], [], []].map((sides) => sides.map((n) => "LR"[n])));
    assert.deepEqual(report.notes.filter((note) => /channels|side/.test(note)), []);
  }
  // Two behind and nothing before them.
  assert.deepEqual(where(run(made("behind.mov", [[2, ":c=BL+BR"]])).file, 2), [["L"], ["R"]]);
  // The left and the right channel as a track each, as an editing program writes them, each
  // told as loud as it is there, and one alone on both sides.
  const pair = made("pair.mov", [[1, ":c=FL"], [1, ":c=FR"]]);
  const { file, notes, report } = run(pair);
  assert.deepEqual(where(file, 2), [["L"], ["R"]]);
  for (const [, told] of notes[0].matchAll(/\(mono, (\S+) LUFS\)/g)) assert.ok(Math.abs(Number(told) + 23.3) < 0.8, notes[0]);
  assert.deepEqual(where(run(pair, { "sound-tracks": 2 }).file, 2), [[], ["L", "R"]]);
  // One microphone on a recorder with two inputs: its voice on the left one, on the right next to nothing.
  const hiss = path.join(dir, "pair-hiss.mov");
  ffmpeg(["-i", pair, "-map", "0", "-c:v", "copy", "-c:a", "pcm_s16le", "-filter:a:1", "volume=-34dB", ...flags([true, true]), hiss]);
  const both = run(hiss);
  assert.deepEqual(where(both.file, 2), [["L", "R"], []]);
  assert.match(both.notes[0], /1 \(mono, -23\.\d LUFS\) and 2 \(mono, -5\d\.\d LUFS\)/);
  assert.ok(Math.abs(both.report.before.lufs - report.before.lufs + 3) < 0.4, `${both.report.before.lufs}, of the one side it was on, against ${report.before.lufs}`);
});

test("a track that is off, or that stands for another one, is left out, and --sound-tracks takes any of them", () => {
  for (const [name, more] of [["off.mp4", { on: [true, false] }], ["instead.mov", { together: false }]]) {
    const video = two(name, more);
    const plain = run(video);
    alone(plain.file, SYSTEM, VOICE);
    assert.deepEqual(plain.notes, ["The video has 2 sound tracks, and the new video has one of them, 1 (stereo). For another give its number, as --sound-tracks 2, or --sound-tracks 1,2 for two as one"]);
    const second = run(video, { "sound-tracks": 2 });
    alone(second.file, VOICE, SYSTEM);
    assert.deepEqual(second.notes, ["The new video has the video's sound track 2 (mono), as --sound-tracks says"]);
    assert.equal(second.report.next["sound-tracks"], "2");
    const asked = run(video, { "sound-tracks": [2, 1] });
    both(asked.file);
    assert.match(asked.notes[0], /^The new video has the video's sound tracks 1 \(stereo, -\d+\.\d LUFS\) and 2 \(mono, -\d+\.\d LUFS\) as one, as --sound-tracks says$/);
    assert.equal(asked.report.next["sound-tracks"], "1,2");
  }
  // The second alone is on.
  const { file, notes } = run(two("second-on.mp4", { on: [false, true] }));
  alone(file, VOICE, SYSTEM);
  assert.deepEqual(notes, ["The video has 2 sound tracks, and the new video has one of them, 2 (mono). For another give its number, as --sound-tracks 1, or --sound-tracks 1,2 for two as one"]);
});

test("a voice that begins later, or goes on past the picture, is heard there", () => {
  const { file } = run(two("later.mp4", { begins: 2 }));
  assert.ok(level(file, VOICE, 0.3, 1.9) < 0.001, "the voice is there before it begins");
  assert.ok(Math.abs(db(level(file, VOICE, 1.9, 2.1) / VOICE[1]) + 6) < 0.5, "the voice does not begin at 2 s");
  both(file, 2.2, 3.6);
  // The picture of this one ends at 4 s, and the voice at 6.
  assert.ok(Math.abs(heard(file).L.length / 48000 - 6) < 0.05, String(heard(file).L.length / 48000));
  assert.ok(level(file, VOICE, 4.3, 5.8) > 0.2 && level(file, SYSTEM, 4.3, 5.8) < 0.001);
});

test("both tracks stay on a picture that starts later than the sound", () => {
  const { file, report } = run(two("behind.mov", { late: 1, begins: 2, coder: ["-c:a", "pcm_f32le"] }));
  assert.ok(level(file, VOICE, 0.2, 0.9) < 0.001, "the voice is there before it begins");
  assert.ok(Math.abs(db(level(file, VOICE, 0.9, 1.1) / VOICE[1]) + 6) < 0.3, "the voice does not begin 1 s into the picture");
  both(file, 1.2, 2.8);
  assert.ok(report.notes.some((note) => note.startsWith("1.00 s of the video's sound come before its first picture")), report.notes.join("; "));
});

test("a file that says nothing of its tracks gives the first, and others where --sound-tracks asks", () => {
  const video = two("two.mkv");
  const stream = path.join(dir, "two.ts");
  ffmpeg(["-i", video, "-map", "0", "-c", "copy", "-c:v", "mpeg2video", "-q:v", "4", stream]);
  for (const one of [video, stream]) {
    const plain = run(one);
    alone(plain.file, SYSTEM, VOICE);
    assert.match(plain.notes[0], /^The video has 2 sound tracks, and the new video has one of them, 1 \(stereo\)\. For another give its number, as --sound-tracks 2,/);
    both(run(one, { "sound-tracks": "1, 2" }).file);
    alone(run(one, { "sound-tracks": "2" }).file, VOICE, SYSTEM);
  }
});

// The calls that read the sound of the video, as they were given.
const reads = async (file) => {
  const from = calls.length;
  await laid(file, [[3.7, "click"]]);
  return calls.splice(from).filter((args) => args.includes(file) && args.some((arg, i) => args[i - 1] === "-map" && arg.startsWith("0:a:")) && !args.includes("framecrc")).map((args) => args.slice(args.indexOf(file) + 1));
};
const last = (some) => some[some.length - 1];

const plain = (track) => ["-map", `0:a:${track}`, "-vn", "-af", "atrim=end=65.000000,asetpts=PTS-round(0.000000/TB),aresample=48000:async=1:first_pts=0,pan=stereo|c0=c0|c1=c0", "-ac", "2", "-ar", "48000", "-f", "f32le", "pipe:1"];

test("a video with one sound track is read by the calls it always was", async () => {
  const one = film("one.mp4", { seconds: 4, sound: "aevalsrc=0.25*sin(2*PI*1000*t):s=44100:d=4" });
  assert.deepEqual(await reads(one), [["-map", "0:a:0", "-vn", "-frames:a", "1", "-c:a", "pcm_s16le", "-f", "wav", "pipe:1"], plain(0)]);
});

test("one track of several is read by the same calls: of a video whose other is off, and of one whose other is silent", async () => {
  assert.deepEqual(last(await reads(two("second-alone.mp4", { on: [false, true] }))), plain(1));
  assert.deepEqual(last(await reads(two("first-silent.mp4", { first: SILENT }))), plain(1));
});

test("a track in which nothing is heard is left out beside another one, and the note says that it is silent", () => {
  const one = run(film("voice.mp4", { seconds: 4, sound: `aevalsrc=${VOICE[1]}*sin(2*PI*1000*t):s=44100:d=4`, audio: ["-c:a", "aac", "-b:a", "160k"] }));
  for (const [name, more, said] of [
    ["silent-first.mp4", { first: SILENT }, /both play together: 1 \(stereo, silent\) and 2 \(mono, -\d+\.\d LUFS\)\. The new video has them as one\. For one alone give its number, as --sound-tracks 2$/],
    ["silent-second.mp4", { first: VOICE, second: SILENT }, /both play together: 1 \(mono, -\d+\.\d LUFS\) and 2 \(stereo, silent\)\. The new video has them as one\. For one alone give its number, as --sound-tracks 1$/],
  ]) {
    const { file, notes } = run(two(name, more));
    assert.match(notes[0], said);
    // The very samples of a video that has the voice alone.
    const [got, want] = [heard(file), heard(one.file)];
    assert.equal(got.L.length, want.L.length);
    assert.ok(got.L.every((v, i) => v === want.L[i]) && got.R.every((v, i) => v === want.R[i]), name);
  }
  // Where nothing is heard in any, there is nothing to tell them apart by.
  const { notes, report } = run(two("silent-both.mp4", { first: SILENT, second: SILENT }));
  assert.match(notes[0], /1 \(stereo, silent\) and 2 \(stereo, silent\)/);
  assert.equal(report.before.lufs, null);
});

test("a track that holds nothing is said to, and the others are in the new video", () => {
  const video = path.join(dir, "hollow.mkv");
  ffmpeg(["-i", bare(), "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo,atrim=end_sample=0", ...tone(VOICE, 4), "-map", "0:v", "-map", "1:a", "-map", "2:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", video]);
  const { file, notes } = run(video, { "sound-tracks": "1,2" });
  alone(file, VOICE, SYSTEM);
  assert.deepEqual(notes, ["Sound track 1 of the video holds nothing", "The new video has the video's sound track 2 (mono), as --sound-tracks says"]);
  // By the rule it is the first alone, and the note says where the sound is.
  assert.deepEqual(run(video).notes, ["Sound track 1 of the video holds nothing, so the new video has the effects alone. For another give its number, as --sound-tracks 2"]);
  // An MP4 as a recorder leaves it that opened both and got the voice alone.
  const recorded = path.join(dir, "hollow.mp4");
  ffmpeg(["-i", video, "-map", "0", "-c", "copy", "-disposition:a", "default", "-movflags", "+empty_moov+frag_keyframe", recorded]);
  const by = run(recorded);
  alone(by.file, VOICE, SYSTEM);
  assert.deepEqual(by.notes, ["Sound track 1 of the video holds nothing", "The video has 2 sound tracks, and the new video has one of them, 2 (mono)"]);
});

test("two loud tracks that go over the ceiling together are both turned down as far as that takes, and a note says by how much", () => {
  const loud = two("loud.mov", { first: [300, 0.8, 2, 48000], second: [1000, 0.8, 1, 48000], coder: ["-c:a", "pcm_f32le"] });
  const { file, notes, report } = run(loud);
  const [low, high] = [[300, 0.8], [1000, 0.8]].map(([hz, peak]) => db(level(file, [hz]) / peak));
  assert.ok(Math.abs(low - high) < 0.1 && low < -4.5 && low > -6, `${low.toFixed(2)} and ${high.toFixed(2)} dB`);
  // What the video had before is said as it was: 0.8 and 0.8 together.
  assert.ok(Math.abs(report.before.peak - 4.1) < 0.3 && report.after.peak <= -0.5, JSON.stringify([report.before, report.after]));
  assert.match(notes[1], /^The sound tracks peak at \d\.\d dBTP together, so the new video has them \d\.\d dB quieter$/);
});

test("a track in a form ffmpeg has no decoder for is passed over and not counted, and is refused where it is asked for", () => {
  // As an iPhone writes the sound of a video a second time, for headphones.
  const named = (name, n) => {
    const file = two(name);
    const bytes = fs.readFileSync(file);
    const all = (word) => {
      const at = [];
      for (let i = bytes.indexOf(word); i >= 0; i = bytes.indexOf(word, i + 4)) at.push(i);
      return at;
    };
    const entry = all("mp4a")[n];
    bytes.write("apac", entry, "latin1");
    bytes.write("dapa", all("esds").find((at) => at > entry), "latin1");
    fs.writeFileSync(file, bytes);
    return file;
  };
  const second = named("phone.mp4", 1);
  const plain = run(second);
  alone(plain.file, SYSTEM, VOICE);
  // It is not counted, so there is nothing to choose and nothing to say.
  assert.deepEqual(plain.notes, []);
  assert.deepEqual(run(second, { "sound-tracks": 1 }).notes, ["The new video has the video's sound track 1 (stereo), as --sound-tracks says"]);
  const r = withParams({ video: second, add: ["1 click"], "sound-tracks": 2 });
  assert.equal(r.status, 2, r.stdout);
  assert.equal(r.stderr, 'Reading the video\neasysfxkit: --sound-tracks asks for 2, which this ffmpeg does not read in "phone.mp4"\n');
  alone(run(named("phone-first.mp4", 0)).file, VOICE, SYSTEM);
});

test("a second track with samples that are no numbers is refused, not laid on", async () => {
  const file = path.join(dir, "broken.mov");
  ffmpeg(["-i", bare(), ...tone(SYSTEM, 4), "-f", "lavfi", "-i", "aevalsrc='if(gt(t,1),0/0,0.1*sin(2000*t))':s=48000:d=4", "-map", "0:v", "-map", "1:a", "-map", "2:a", "-c:v", "copy", "-c:a", "pcm_f32le", ...flags([true, true]), file]);
  await assert.rejects(laid(file, [[1, "click"]]), /^Error: Cannot read .*broken\.mov: \d+ of the samples of its sound are no loudness a sound can have, so it is damaged$/);
});

test("--sound-tracks is refused where it asks for a track the video does not have, before any work", () => {
  const few = two("few.mp4");
  const refused = (video, tracks, words) => {
    const out = path.join(dir, "refused");
    const r = withParams({ video, add: ["1 click"], out, "sound-tracks": tracks });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.equal(r.stderr, `Reading the video\neasysfxkit: ${words}\n`);
    assert.ok(!fs.existsSync(out));
  };
  refused(few, 3, '--sound-tracks asks for 3, and "few.mp4" has 2 sound tracks');
  refused(few, "1,3,4", '--sound-tracks asks for 3 and 4, and "few.mp4" has 2 sound tracks');
  refused(film("single.mp4", { seconds: 2, sound: "sine=d=2" }), 2, '--sound-tracks asks for 2, and "single.mp4" has one sound track');
  refused(bare(), 1, '--sound-tracks asks for 1, and "bare4.mp4" has no sound track');
});

test("a look says which tracks the video would have, and its next call names them again", () => {
  const { report, notes } = run(two("looked.mp4"), { look: true, "sound-tracks": "2" });
  assert.deepEqual(notes, ["The new video has the video's sound track 2 (mono), as --sound-tracks says"]);
  assert.equal(report.next["sound-tracks"], "2");
  // One of the pictures alone reads no sound, and hands the tracks on.
  const pictures = withParams({ video: path.join(dir, "looked.mp4"), look: true, json: true, out: path.join(dir, "pictures"), "sound-tracks": "2" });
  assert.equal(pictures.status, 0, pictures.stderr);
  assert.equal(JSON.parse(pictures.stdout).next["sound-tracks"], "2");
});
