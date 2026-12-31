"use strict";

// The picture's packets, as ffmpeg's framecrc lists them, read a line at a time
// as ffmpeg writes them, so a list of millions is never held: an MP4 of 41 KB can
// say that it has ten million pictures. The kit counts them on the way, and more
// than a run takes end it there.

const crypto = require("node:crypto");
const { breathe } = require("./breathe");
const { run } = require("./audio");

// What framecrc says of the streams it was given in the head of what it
// wrote, `crc`: by each stream's number there its kind (audio, video or
// subtitle), its codec, and a picture's size. All of it is ffmpeg's own
// words and numbers. The streams and the tags ffmpeg lists of an input on
// stderr are not read: it prints a tag's key and a file's name as they are,
// so one that holds a line break made a line that read as a stream's, as a
// tag's or as the end of the list, and a whole video was refused as damaged,
// or lost its own sound.
function headOf(crc) {
  const head = new Map();
  for (const [, key, number, value] of crc.matchAll(/^#(media_type|codec_id|dimensions|channel_layout_name) (\d+): (.*)$/gm)) head.set(Number(number), { ...head.get(Number(number)), [key]: value });
  return [...head.values()];
}

// The packets of the first stream that ffmpeg's `args` give framecrc, with run()'s
// `input` and `options`. `each` is asked for every one, as { at, duration, count }:
// its time and length in seconds, `at` null for one that is never shown, and how many
// came so far, and an error of it ends ffmpeg. Gives `picture`, what the head says of
// the stream, `unit`, a tick of its clock in seconds, `packets`, the time and length of
// each that is shown, in ticks, and whether reading can start at it, `frames`, how many
// those are, one with no time among them, `hidden`, how many are never shown, `ends`,
// whether the last one is such a one, `past`,
// when each of those whose own time comes after all that are shown is decoded, in
// ticks, `hash`, over the size and the checksum of every packet, and `said`, what
// ffmpeg printed.
async function packetsOf(args, input = null, options = {}, each = () => {}) {
  const print = crypto.createHash("sha256");
  const packets = [];
  let head = "";
  let rest = "";
  let unit = 0;
  let frames = 0;
  let hidden = 0;
  let ends = false;
  let last = -Infinity;
  const unseen = [];
  // framecrc lists each packet as: stream, dts, pts, duration, size, crc,
  // and its flags when they are more than a key frame's. A packet flagged
  // to be dropped (0x4) is never shown: an MP4 cut without encoding again
  // keeps the frames before the cut that its first shown frame needs, and
  // an edit list hides them. ffmpeg decodes each of them all the same.
  const line = (text) => {
    if (text.startsWith("#")) {
      if (head.length < 1 << 16) head += `${text}\n`;
      const tb = /^#tb 0: (\d+)\/(\d+)/.exec(text);
      if (tb) unit = Number(tb[1]) / Number(tb[2]);
      return;
    }
    if (!/^\d/.test(text)) return;
    const fields = text.split(",").map((s) => s.trim());
    // What the packet holds, whenever it is shown: a copy of the picture has
    // the same, however it is moved in time.
    print.update(`${fields[4]} ${fields[5]}\n`);
    const written = fields.map((f) => /^F=0x([0-9a-f]+)$/i.exec(f)).find(Boolean);
    const flags = written ? parseInt(written[1], 16) : 1;
    const [, dts, pts, duration] = fields.map(Number);
    ends = (flags & 4) !== 0;
    if (ends) {
      if (pts > last && dts > -1e15) unseen.push({ at: pts, dts });
      return each({ at: null, duration: 0, count: frames + ++hidden });
    }
    frames++;
    const at = pts > -1e15 ? pts : dts > -1e15 ? dts : NaN;
    if (Number.isFinite(at)) packets.push({ at, duration, key: (flags & 1) === 1 });
    if (at > last) last = at;
    each({ at: at * unit, duration: duration * unit, count: frames + hidden });
  };
  const { said } = await run([...args, "-f", "framecrc", "pipe:1"], input, {
    ...options,
    each: async (chunk) => {
      const lines = (rest + chunk.toString("latin1")).split("\n");
      rest = lines.pop();
      if (rest.length > 1 << 16) rest = "";
      for (const text of lines) line(text);
      await breathe();
    },
  });
  if (rest) line(rest);
  const past = unseen.filter(({ at }) => at > last).map(({ dts }) => dts);
  return { picture: headOf(head)[0], unit, packets, frames, hidden, ends, past, hash: print.digest("hex"), said };
}

module.exports = { headOf, packetsOf };
