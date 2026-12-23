"use strict";

// How many samples (pictures, pieces of sound) the index of an MP4, a MOV or one
// of their kin has ffmpeg make an entry for, counted in its own boxes before ffmpeg
// opens it. ffmpeg makes one in memory for each, 40 to 70 bytes, and as many as the
// index says, whether the file holds them or not: 240 kilobytes that say 60 million
// took it 4 GB, and a fragment of a hundred bytes 8 GB. BLOCK in audio.js is the
// bound that holds where this one does not.

const fs = require("node:fs");
const zlib = require("node:zlib");
const { afterTags } = require("./unread");

// The most a video a run takes has: ten minutes at 240 pictures a second are
// 144,000, and of a sound cut as finely as any is, 2.5 ms, 240,000. A film of some
// hours is under it too and is then told how long it is.
const SAMPLES_MOST = 2000000;
// The boxes whose content ffmpeg reads as boxes again, whatever box they lie in:
// each of these was seen to with ffmpeg 8.0.1, among all the kinds it knows
// (moov, meta, stsd and a free one are below).
const OUTER = new Set(["moov", "trak", "mdia", "minf", "stbl", "moof", "traf", "dinf", "edts", "mvex", "tref", "udta", "wave", "sinf", "schi", "ilst"]);
// What an old QuickTime calls a moov it has no use for, and what lies first in one.
const SPARE = new Set(["free", "hoov"]);
const FIRST = new Set(["mvhd", "cmov"]);
// What no description of a picture or a sound has in it. ffmpeg would read them there.
const INDEX = ["stsz", "stz2", "stts", "stsc", "trun", "hdlr", "cmov", "elst"];
// The most boxes looked at, for a file made of nothing else, how deep they lie, more
// than ffmpeg goes, and the most bytes of one table or of a packed index.
const BOXES_MOST = 2000000;
const DEEP = 16;
const TABLE_MOST = 64 << 20;
// Of a sound with a sample for each of its 48,000 a second ffmpeg makes an entry for
// this many together.
const TOGETHER = 1024;

// The samples of every stream of the file `at` together, read past the ID3v2 tags at
// its head as ffmpeg reads it, or 0 where it is no such file or cannot be read, which
// other checks tell. Infinity where the index is larger than any this reads.
function samplesIn(at) {
  let fd;
  try {
    fd = fs.openSync(at, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0));
    return counted({ start: afterTags(fd), size: fs.fstatSync(fd).size, read: (to, pos) => fs.readSync(fd, to, 0, to.length, pos) });
  } catch (err) {
    return err === LARGE ? Infinity : 0;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}
const LARGE = new Error("larger than any this reads");

// `file` has a start, a size and read(buffer, position), which gives how many bytes it
// read.
function counted(file) {
  let seen = 0;
  let all = 0;
  let unpacked = 0;
  const table = (from, to, source) => {
    if (to - from > TABLE_MOST) throw LARGE;
    const bytes = Buffer.alloc(Math.max(0, to - from));
    return bytes.subarray(0, bytes.length && source.read(bytes, from));
  };

  // The boxes of `source` from `from` to `to`; `track` is what is known of the track
  // they are of.
  const walk = (source, from, to, depth, track) => {
    const head = Buffer.alloc(32);
    for (let pos = from; pos + 8 <= to && all <= SAMPLES_MOST; ) {
      if (++seen > BOXES_MOST || depth > DEEP) throw LARGE;
      const got = source.read(head, pos);
      if (got < 8) return;
      const kind = head.toString("latin1", 4, 8);
      let long = head.readUInt32BE(0);
      let own = 8;
      if (long === 1 && got >= 16) {
        long = Number(head.readBigUInt64BE(8));
        own = 16;
      } else if (long === 0) long = to - pos;
      if (long < own) return;
      const number = (k) => (got >= own + k + 4 ? head.readUInt32BE(own + k) : 0);
      const body = pos + own;
      const end = Math.min(to, pos + long);
      if (kind === "trak") {
        const inner = { samples: 0, tables: 0, single: 0, edits: 0, kinds: new Set(), runs: null, chunks: 0 };
        walk(source, body, end, depth + 1, inner);
        all += entries(inner);
      } else if (OUTER.has(kind) || (SPARE.has(kind) && FIRST.has(head.toString("latin1", own + 4, own + 8)))) walk(source, body, end, depth + 1, track);
      else if (kind === "meta") {
        const first = handler(source, body, end);
        if (first !== null) walk(source, first, end, depth + 1, track);
      } else if (kind === "cmov") {
        // After two boxes, or their heads: the way it is packed, and its length.
        const packed = table(body + 24, end, source);
        const bytes = unpack(packed, TABLE_MOST - unpacked);
        unpacked += bytes.length;
        walk({ read: (into, at) => bytes.copy(into, 0, at) }, 0, bytes.length, depth + 1, track);
      } else if (kind === "trun") all += number(4);
      else if (kind === "stsd") {
        const about = table(body, end, source);
        if (INDEX.some((name) => about.includes(name, 0, "latin1"))) throw LARGE;
      }
      // After the version and the flags: how large each is, and how many.
      else if ((kind === "stsz" || kind === "stz2") && !track) all += number(8);
      else if (kind === "stsz" || kind === "stz2") track.samples = Math.max(track.samples, number(8));
      else if (track && kind === "hdlr") track.kinds.add(head.toString("latin1", own + 8, own + 12));
      else if (track && kind === "elst") track.edits += number(4);
      else if (track && (kind === "stco" || kind === "co64")) track.chunks = Math.max(track.chunks, number(4));
      else if (track && kind === "stsc") track.runs = table(body + 8, Math.min(end, body + 8 + 12 * number(4)), source);
      // How many rows, and of the first how many samples and how long each is.
      else if (track && kind === "stts") {
        track.tables++;
        if (number(4) === 1 && number(12) === 1) track.single++;
      }
      pos += long;
    }
  };
  walk(file, file.start, file.size, 0, null);
  return all;
}

// How many entries ffmpeg makes for a track. Each part of an edit list has the ones it
// shows made again, and where a file means it each part shows another stretch: a
// quarter of all is counted for it.
function entries({ samples, tables, single, edits, kinds, runs, chunks }) {
  let made = samples;
  const sound = kinds.has("soun") && !["vide", "subp", "clcp", "m1a "].some((kind) => kinds.has(kind));
  if (sound && tables && single === tables) {
    // By its chunks: rows of the first chunk each is of and the samples in each.
    made = 0;
    for (let i = 0; runs && i + 12 <= runs.length; i += 12) {
      const next = i + 24 <= runs.length ? runs.readUInt32BE(i + 12) : chunks + 1;
      made += Math.max(0, Math.min(next, chunks + 1) - runs.readUInt32BE(i)) * Math.ceil(runs.readUInt32BE(i + 4) / TOGETHER);
    }
  }
  return edits > 1 ? made + Math.ceil((made * edits) / 4) : made;
}

// Where the boxes of a meta box start: ffmpeg looks for its hdlr, four bytes at a
// time, and reads from there. null where there is none.
function handler(source, from, to) {
  const some = Buffer.alloc(1 << 16);
  for (let pos = from; pos < to; pos += some.length) {
    const got = Math.min(source.read(some, pos), to - pos);
    for (let i = 0; i + 4 <= got; i += 4) if (some.toString("latin1", i, i + 4) === "hdlr") return pos + i - 4;
    if (got < some.length) return null;
  }
  return null;
}

// What a packed index holds, `most` bytes at most, or nothing where it is damaged,
// which ffmpeg says of it too.
function unpack(packed, most) {
  if (most <= 0) throw LARGE;
  try {
    return zlib.inflateSync(packed, { maxOutputLength: most });
  } catch (err) {
    if (err.code === "ERR_BUFFER_TOO_LARGE") throw LARGE;
    return Buffer.alloc(0);
  }
}

module.exports = { samplesIn, SAMPLES_MOST };
