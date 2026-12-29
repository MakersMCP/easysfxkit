"use strict";

// The sound the video has already, on the clock of its picture. It is read
// once, listened to as it goes by (levels.js) and kept as a file of raw floats
// in the run's scratch folder, so a long one is never held in memory: the run
// reads from that file what it needs (samplesOf() in mix.js).

const fs = require("node:fs");
const { RATE, decode, measure, opening, run: ffmpeg } = require("./audio");
const { Ear } = require("./levels");
const { samplesOf } = require("./mix");

// How far past the picture an old sound is kept, in seconds.
const TAIL = 60;
// How much sound may come before the first picture with no word on it, in
// seconds: an encoder's own lead is well under it.
const EARLY = 0.1;

// When the video's sound begins, in seconds on the file's own clock, or null
// where its first packet has no time. A file can mark no packet of its sound as a
// key one, and ffmpeg copies none before the first of those unless it is told to
// (-copyinkf).
async function soundStart(file) {
  try {
    const { chunks } = await ffmpeg(["-v", "error", "-copyts", ...opening(file).input, "-map", "0:a:0", "-vn", "-c", "copy", "-copyinkf:a", "-frames:a", "1", "-f", "framecrc", "pipe:1"]);
    const crc = Buffer.concat(chunks).toString("utf8");
    const unit = /^#tb 0: (\d+)\/(\d+)/m.exec(crc);
    const packet = /^0, *-?\d+, *(-?\d+),/m.exec(crc);
    return unit && packet ? (Number(packet[1]) * Number(unit[1])) / Number(unit[2]) : null;
  } catch (err) {
    if (err.stopped || err.unstarted) throw err;
    return null;
  }
}

// The video's first sound track as a Track (see the contract), or null where it
// has none. Beside what the contract names it holds `file`, the raw floats, `pairs`,
// how many of them there are for each side, and `own`, what aim() in levels.js
// takes.
async function readTrack(info, run) {
  if (!info.sound) return null;
  const file = run.scratch("old.f32");
  const most = Math.round((info.seconds + TAIL) * RATE);
  const ear = new Ear();
  const out = await fs.promises.open(file, "wx");
  let read = 0;
  let empty = false;
  try {
    read = await decode(info.file, {
      from: info.start,
      most: info.seconds + TAIL + 1,
      mono: info.channels === 1,
      each: async (chunk) => {
        const kept = chunk.subarray(0, Math.max(0, most - ear.pairs) * 8);
        if (!kept.length) return;
        ear.take(kept);
        await out.writeFile(kept);
      },
    });
  } catch (err) {
    if (!err.noAudio) throw err;
    empty = true;
  } finally {
    await out.close();
  }
  if (ear.wrong) throw new Error(`Cannot read ${info.file}: ${ear.wrong} of the samples of its sound are no loudness a sound can have, so it is damaged`);
  const pairs = ear.pairs;
  const own = ear.own();
  const { integrated, truePeak } = pairs ? await measure(samplesOf([file], pairs)) : { integrated: -Infinity, truePeak: -Infinity };
  const notes = [];
  if (empty) notes.push("ffmpeg reads no sound in the video's sound track, so the new one holds the effects alone");
  if (info.sounds > 1) notes.push(`The video has ${info.sounds} sound tracks: its first is in the new video, and the others are not`);
  if (info.channels > 2) notes.push(`The video's sound has ${info.channels} channels, and is brought to two in the new video`);
  if (read > most) notes.push(`The video's sound runs on for more than ${TAIL} s past its picture: the new one ends ${TAIL} s past it`);
  const begins = info.start > EARLY && !empty ? await soundStart(info.file) : null;
  if (begins !== null && info.start - begins > EARLY) notes.push(`${(info.start - begins).toFixed(2)} s of the video's sound come before its first picture, and are not in the new video, which starts with the picture`);
  const loud = integrated === -Infinity ? "under -70" : integrated.toFixed(1);
  // The kit goes by numbers and may take a held note for a noise: the one who
  // hears the video knows, so the run says what it took it for.
  if (own.steady) notes.push(`The video's own sound, ${loud} LUFS, is as steady as the noise of a room, so the effects are set nearly as over silence and may be louder than it: if it is music or a voice, a lower level brings them under it`);
  else if (own.heard === "quiet") notes.push(`The video's own sound is very quiet, ${loud} LUFS, and the effects are set by it, so they are quiet too: level turns them up`);
  return { lufs: integrated, peak: truePeak, heard: own.heard, notes, file, pairs, own };
}

module.exports = { readTrack, TAIL };
