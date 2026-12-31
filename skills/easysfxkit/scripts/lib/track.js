"use strict";

// The sound the video has already, on the clock of its picture. It is read
// once, listened to as it goes by (levels.js) and kept as a file of raw floats
// in the run's scratch folder, so a long one is never held in memory: the run
// reads from that file what it needs (samplesOf() in mix.js). Of a video with
// several sound tracks it is what a player plays (tracks.js).

const fs = require("node:fs");
const { RATE, decode, toldOf, handed, measure, opening, run: ffmpeg } = require("./audio");
const { Ear, floatsOf } = require("./levels");
const { samplesOf } = require("./mix");
const { CEILING } = require("./lay");
const { inWords, tracksWords, TO_METER, Sides, sideOf, sideWords, wideOf, ownSide, lopsided } = require("./tracks");

// How far past the picture an old sound is kept, in seconds.
const TAIL = 60;
// How much sound may come before the first picture with no word on it, in
// seconds: an encoder's own lead is well under it.
const EARLY = 0.1;

// When a sound track of the video begins, in seconds on the file's own clock, or null
// where its first packet has no time. A file can mark no packet of its sound as a
// key one, and ffmpeg copies none before the first of those unless it is told to
// (-copyinkf).
async function soundStart(file, { track }) {
  try {
    const { chunks } = await ffmpeg(["-v", "error", "-copyts", ...opening(file).input, "-map", `0:a:${track - 1}`, "-vn", "-c", "copy", "-copyinkf:a", "-frames:a", "1", "-f", "framecrc", "pipe:1"]);
    const crc = Buffer.concat(chunks).toString("utf8");
    const unit = /^#tb 0: (\d+)\/(\d+)/m.exec(crc);
    const packet = /^0, *-?\d+, *(-?\d+),/m.exec(crc);
    return unit && packet ? (Number(packet[1]) * Number(unit[1])) / Number(unit[2]) : null;
  } catch (err) {
    if (err.stopped || err.unstarted) throw err;
    return null;
  }
}

// How decode() is told of some of the video's tracks: one is read as it is, and
// several as the one sound they make, `lasts` seconds of it.
const reading = (info, tracks, lasts, gain = 0) => {
  const [{ track, channels, side }] = tracks;
  return { from: info.start, most: lasts, ...(tracks.length > 1 ? { several: tracks.map((one) => ({ stream: one.track - 1, channels: one.channels, side: one.side, both: one.both })), gain } : { stream: track - 1, mono: channels === 1, side }) };
};

// Each of several sound tracks by itself, with how loud it is, -Infinity where
// nothing is heard in it, how many samples it has for each side, none where it
// holds nothing, and which `side` it is on alone (sideOf() in tracks.js).
async function weighed(info, most) {
  const out = [];
  for (const one of info.hears) {
    let pairs = 0;
    let sides;
    const sound = handed(async (each) => {
      sides = new Sides();
      const heard = async (some) => {
        sides.take(floatsOf(some));
        await each(some);
      };
      pairs = await decode(info.file, { ...reading(info, [one], most), own: ownSide(one, info.hears), each: heard });
    });
    try {
      const { integrated: lufs } = await measure(sound, `${TO_METER},`);
      out.push({ ...one, side: one.wide === 2 ? sideOf(sides.levels()) : null, lufs, pairs });
    } catch (err) {
      if (!err.noAudio) throw err;
      out.push({ ...one, side: null, lufs: -Infinity, pairs });
    }
  }
  return out;
}

// The video's sound as a Track (see the contract), or null where it has none.
// Beside what the contract names it holds `file`, the raw floats, `pairs`,
// how many of them there are for each side, and `own`, what aim() in levels.js
// takes.
async function readTrack(info, run) {
  if (!info.sound) return null;
  const file = run.scratch("old.f32");
  const kept = Math.round((info.seconds + TAIL) * RATE);
  const most = info.seconds + TAIL + 1;
  // What the channels of each are called, of which some can be marked as not in use, and
  // how many it has without those.
  const hears = await Promise.all(
    info.hears.map(async (one) => {
      const { layout } = await toldOf(info.file, one.track - 1);
      return { ...one, layout, wide: wideOf({ ...one, layout }) };
    }),
  );
  // One that is silent, or holds nothing, says nothing beside another one.
  const all = hears.length > 1 ? await weighed({ ...info, hears }, most) : hears;
  const holding = all.filter(({ pairs }) => pairs !== 0);
  const loudest = holding.filter(({ lufs }) => lufs !== -Infinity);
  const some = [loudest, holding, all.slice(0, 1)].find((these) => these.length);
  const pair = lopsided(some, some.map(({ lufs }) => lufs));
  let tracks = some.map((one) => ({ ...one, both: pair.includes(one) }));
  const lasts = tracks.length > 1 ? Math.max(...tracks.map(({ pairs }) => pairs)) / RATE : most;

  let ear;
  let sides;
  let read;
  let empty = false;
  const take = async (gain) => {
    ear = new Ear();
    sides = new Sides();
    read = 0;
    const out = await fs.promises.open(file, "wx");
    try {
      read = await decode(info.file, {
        ...reading(info, tracks, lasts, gain),
        each: async (chunk) => {
          const some = chunk.subarray(0, Math.max(0, kept - ear.pairs) * 8);
          if (!some.length) return;
          ear.take(some);
          sides.take(floatsOf(some));
          await out.writeFile(some);
        },
      });
    } catch (err) {
      if (!err.noAudio) throw err;
      empty = true;
    } finally {
      await out.close();
    }
    if (ear.wrong) throw new Error(`Cannot read ${info.file}: ${ear.wrong} of the samples of its sound are no loudness a sound can have, so it is damaged`);
    return ear.pairs ? measure(samplesOf([file], ear.pairs)) : { integrated: -Infinity, truePeak: -Infinity };
  };
  // What the video had before is said of it as it was, so the sound is read again where a
  // track of it is on one side alone, now with that one on both, or the one of a left and a
  // right track beside which the other holds next to nothing. Of the only one this reading
  // tells it.
  let to = tracks;
  tracks = to.map((one) => ({ ...one, side: null, both: false }));
  let { integrated, truePeak } = await take(0);
  const had = { lufs: integrated, peak: truePeak };
  if (to.length === 1 && to[0].wide === 2 && !to[0].side) to = [{ ...to[0], side: sideOf(sides.levels()) }];
  const moved = to.some(({ side, both }) => side || both);
  if (moved) {
    tracks = to;
    fs.unlinkSync(file);
    ({ integrated, truePeak } = await take(0));
  }
  // One sound of the video's stays as it is, however high it peaks. That several do
  // so together is the kit's adding, and a player would clip what it wrote of it.
  const over = tracks.length > 1 ? Math.max(0, truePeak - CEILING) : 0;
  if (over) {
    fs.unlinkSync(file);
    ({ integrated, truePeak } = await take(-over));
  }
  const pairs = ear.pairs;
  const own = ear.own();
  const notes = tracksNotes(info, all, empty);
  for (const one of tracks) if (one.side) notes.push(sideWords(one.side, info.hears.length + info.others.length > 1 ? `sound track ${one.track} of the video` : "the video's sound", "The new video has it on both"));
  if (over) notes.push(`The sound tracks peak at ${(over + CEILING).toFixed(1)} dBTP together, so the new video has them ${over.toFixed(1)} dB quieter`);
  const wide = Math.max(...tracks.map((one) => one.wide));
  if (wide > 2) notes.push(`The video's sound has ${wide} channels, and is brought to two in the new video`);
  if (read > kept) notes.push(`The video's sound runs on for more than ${TAIL} s past its picture: the new one ends ${TAIL} s past it`);
  const starts = info.start > EARLY && !empty ? await Promise.all(tracks.map((one) => soundStart(info.file, one))) : [];
  const begins = Math.min(...starts.filter((at) => at !== null));
  if (info.start - begins > EARLY) notes.push(`${(info.start - begins).toFixed(2)} s of the video's sound come before its first picture, and are not in the new video, which starts with the picture`);
  const loud = integrated === -Infinity ? "under -70" : integrated.toFixed(1);
  // The kit goes by numbers and may take a held note for a noise: the one who
  // hears the video knows, so the run says what it took it for.
  if (own.steady) notes.push(`The video's own sound, ${loud} LUFS, is as steady as the noise of a room, so the effects are set nearly as over silence and may be louder than it: if it is music or a voice, a lower level brings them under it`);
  else if (own.heard === "quiet") notes.push(`The video's own sound is very quiet, ${loud} LUFS, and the effects are set by it, so they are quiet too: level turns them up`);
  return { ...had, moved: moved || over > 0, heard: own.heard, notes, file, pairs, own };
}

// What a run says of which of the video's sound tracks the new one has: whether it was
// told so or a player plays them, how loud each of several is, and of one that holds
// nothing that. `all` are those it hears, weighed() where they are several, and
// `empty` says that none of them holds anything. One this ffmpeg does not read is not
// counted.
function tracksNotes({ others, asked }, all, empty) {
  const sounds = all.length + others.length;
  const hollow = all.filter(({ pairs }) => pairs === 0 || empty).map(({ track }) => track);
  const heard = all.filter(({ track }) => !hollow.includes(track));
  const more = hollow.length > 1;
  const another = others.length ? `For another give its number, as --sound-tracks ${others[0]}` : "";
  if (!heard.length) {
    if (sounds < 2) return ["ffmpeg reads no sound in the video's sound track, so the new one holds the effects alone"];
    return [`Sound track${more ? "s" : ""} ${inWords(hollow)} of the video${asked ? `, the one${more ? "s" : ""} --sound-tracks asks for,` : ""} ${more ? "hold" : "holds"} nothing, so the new video has the effects alone${another ? `. ${another}` : ""}`];
  }
  const notes = hollow.length ? [`Sound track${more ? "s" : ""} ${inWords(hollow)} of the video ${more ? "hold" : "holds"} nothing`] : [];
  if (sounds < 2 && !asked) return notes;
  const one = heard.length < 2;
  // The one named for its own: the second, which is the microphone's of a Mac's recorder, unless nothing is heard in it.
  const alone = heard.slice(1).find(({ lufs }) => lufs !== -Infinity) || heard[0];
  const which = tracksWords(heard, one ? null : heard.map(({ lufs }) => (lufs === -Infinity ? null : lufs)));
  if (asked) notes.push(`The new video has the video's sound track${one ? "" : "s"} ${which}${one ? "" : " as one"}, as --sound-tracks says`);
  else if (one) notes.push(`The video has ${sounds} sound tracks, and the new video has one of them, ${which}${another ? `. ${another}, or --sound-tracks ${[heard[0].track, others[0]].sort((a, b) => a - b).join(",")} for two as one` : ""}`);
  else notes.push(`The video has ${sounds} sound tracks, and ${heard.length < sounds ? `${heard.length} of them` : heard.length > 2 ? "they all" : "both"} play together: ${which}. The new video has them as one. For one alone give its number, as --sound-tracks ${alone.track}`);
  return notes;
}

module.exports = { readTrack, TAIL };
