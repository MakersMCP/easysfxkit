"use strict";

// A whole run: the files and the folder judged, the video read, its moments
// gathered, the sounds laid under what it has, and everything written in a
// hidden folder that takes the place of the earlier files only once the run
// has ended well (see out.js).

const fs = require("node:fs");
const { ready } = require("./audio");
const { ArgumentError } = require("./errors");
const { forgetGiven } = require("./given");
const { NAMES, NOTES, VIDEOS, claim, begin, record, NEW } = require("./out");
const { files, folders } = require("./place");
const { probe, taken } = require("./probe");
const { gather } = require("./moments");
const { listOf } = require("./list");
const { drawSheets } = require("./sheet");
const { drawLook } = require("./look");
const { stretchesOf } = require("./words");
const { readTrack } = require("./track");
const { already } = require("./already");
const { lay } = require("./lay");
const { soundsMarkdown, question } = require("./summary");

// `options` as build() makes them; `log` takes a line of progress. Gives a
// Result (see the contract).
async function run(options, { log = () => {} } = {}) {
  try {
    return await oneRun(options, log);
  } finally {
    // The next run of this process may be given another file by the same name.
    forgetGiven();
  }
}

async function oneRun(options, log) {
  const { dir, steps, inputs } = files(options);
  // Begun first, so a stop while it waits for another run in that folder is said.
  const out = begin(dir, inputs);
  try {
    // An ffmpeg that cannot be used stops the run before it looks at the out
    // folder.
    await ready();
    // How many sheets there will be, and which container, is not known yet: a
    // file of the user's under any name a run may write stops this one.
    if (options.out) await claim(dir, NAMES, inputs, out.way);
    log("Reading the video");
    const info = await probe(options.video, { sound: !options.look, asked: options.soundTracks });
    taken(info);
    const { moments, notes, source } = await gather(options, info, { steps });
    // A look has pictures of the video where the call names stretches of it, or has
    // no moments whose sheet it could draw.
    const spans = options.look && (options.look !== true || !moments.length) ? stretchesOf(options.look, info) : null;
    // Which folder a run takes that was given none depends on the video, and it is
    // this run's from here on.
    if (!options.out) notes.push(...(await ownFolder(out, options, info, inputs)));
    const result = { dir: out.dir, options, info, moments, source, notes: [...notes], track: null, laid: null, looked: null, files: [], removed: [] };
    const sounding = moments.filter((m) => m.play);
    if (!spans) result.track = await readTrack(info, out);
    if (result.track) result.notes.push(...result.track.notes);
    const heard = result.track && sounding.length ? await already(result.track, moments) : null;
    // What a run stops with is a question for the user; a look says it and
    // goes on.
    const asked = spans ? null : question(result, heard);
    if (asked && !options.look && !(options.anyway && sounding.length)) throw new ArgumentError(asked);
    if (asked && !options.anyway) result.notes.push(asked);
    if (!options.look) {
      log(`Laying ${sounding.length === 1 ? "one moment" : `${sounding.length} moments`} under the video`);
      result.laid = await lay(info, result.track, moments, options, out);
      result.notes.push(...result.laid.notes);
    }
    log(spans ? "Reading the pictures and drawing them" : "Drawing the sheet");
    const drawn = spans ? await drawLook(info, spans, moments, out) : await drawSheets(info, moments, out);
    if (spans) result.looked = drawn;
    result.notes.push(...drawn.notes);
    result.files = NAMES.filter((name) => (!options.look && (name === VIDEOS[info.container] || name === "effects.wav")) || drawn.files.includes(name) || name === NOTES || name === "moments.json");
    result.removed = await out.removes(result.files);
    fs.writeFileSync(out.file(NOTES), soundsMarkdown(result), NEW);
    await record(out, listOf(result));
    await out.commit();
    return result;
  } catch (err) {
    out.abort();
    throw out.explain(err);
  }
}

// Takes the first folder that no other run is at work in, and gives what is to be
// said of it.
async function ownFolder(out, options, info, inputs) {
  for (const { dir, fresh, note } of folders(options, info)) {
    out.goTo(dir);
    await claim(dir, NAMES, inputs, out.way);
    if (out.reserve(fresh)) return note ? [note] : [];
  }
  return [];
}

module.exports = { run };
