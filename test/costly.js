"use strict";

// MP4 files of a few kilobytes whose index says far more than they hold, as a
// person who means harm can make one: `chunks` chunks of `per` samples each, all
// on the same few bytes. The picture's and the sound's description and their
// bytes are those of two real files.

const fs = require("node:fs");

const u32 = (...values) => {
  const bytes = Buffer.alloc(4 * values.length);
  values.forEach((v, i) => bytes.writeUInt32BE(v >>> 0, 4 * i));
  return bytes;
};
const box = (kind, ...bodies) => {
  const body = Buffer.concat(bodies);
  return Buffer.concat([u32(8 + body.length), Buffer.from(kind, "latin1"), body]);
};
const full = (kind, ...bodies) => box(kind, u32(0), ...bodies);
const MATRIX = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);

// The box `kind` of a file, whole, by its name in the bytes.
function boxOf(bytes, kind) {
  const at = bytes.indexOf(kind, 0, "latin1") - 4;
  return bytes.subarray(at, at + bytes.readUInt32BE(at));
}
// The first sample of a file of one stream.
function sampleOf(bytes) {
  const sizes = boxOf(bytes, "stsz");
  const at = boxOf(bytes, "stco").readUInt32BE(16);
  return bytes.subarray(at, at + (sizes.readUInt32BE(12) || sizes.readUInt32BE(20)));
}

// `tracks`: { from, chunks, per, scale, delta, size, junk }, where `from` is a
// file of one stream, `scale` its ticks a second, `delta` the ticks of a sample,
// `size` a sample's bytes, or null for the first sample's own, and `junk` bytes
// of 0xff in place of it.
function costly(file, tracks) {
  const ftyp = box("ftyp", Buffer.from("isom"), u32(512), Buffer.from("isomiso2mp41"));
  const read = tracks.map(({ from, junk }) => {
    const bytes = fs.readFileSync(from);
    return { stsd: boxOf(bytes, "stsd"), sample: junk ? Buffer.alloc(junk, 0xff) : sampleOf(bytes) };
  });
  let at = ftyp.length + 8;
  const traks = tracks.map(({ chunks, per, scale, delta, size = null, sound = false }, i) => {
    const samples = chunks * per;
    const { stsd, sample } = read[i];
    const from = at;
    at += sample.length;
    const stbl = box("stbl", stsd, full("stts", u32(1, samples, delta)), full("stsc", u32(1, 1, per, 1)), full("stsz", u32(size || sample.length, samples)), full("stco", u32(chunks), Buffer.concat(Array(chunks).fill(u32(from)))));
    const head = sound ? full("smhd", u32(0)) : box("vmhd", u32(1, 0, 0));
    const minf = box("minf", head, box("dinf", full("dref", u32(1), box("url ", u32(1)))), stbl);
    const mdia = box("mdia", full("mdhd", u32(0, 0, scale, samples * delta), Buffer.from([0x55, 0xc4, 0, 0])), full("hdlr", u32(0), Buffer.from(sound ? "soun" : "vide"), Buffer.alloc(12), Buffer.from([0x76, 0])), minf);
    const seconds = Math.floor((samples * delta * 1000) / scale);
    return box("trak", box("tkhd", u32(7, 0, 0, i + 1, 0, seconds), Buffer.alloc(16), MATRIX, u32(sound ? 0 : 160 << 16, sound ? 0 : 96 << 16)), mdia);
  });
  const mvhd = full("mvhd", u32(0, 0, 1000, 10000, 0x10000, 0x1000000), Buffer.alloc(8), MATRIX, Buffer.alloc(24), u32(tracks.length + 1));
  fs.writeFileSync(file, Buffer.concat([ftyp, box("mdat", ...read.map(({ sample }) => sample)), box("moov", mvhd, ...traks)]));
  return file;
}

// The bytes of an MP4 with `extra` put at the end of the box that `kinds` lead to, one
// in the other, each the first of its name.
function putInto(bytes, kinds, extra) {
  const places = [];
  let [from, to] = [0, bytes.length];
  for (const kind of kinds) {
    let at = from;
    while (at < to && bytes.toString("latin1", at + 4, at + 8) !== kind) at += bytes.readUInt32BE(at);
    places.push(at);
    [from, to] = [at + 8, at + bytes.readUInt32BE(at)];
  }
  const out = Buffer.concat([bytes.subarray(0, to), extra, bytes.subarray(to)]);
  for (const at of places) out.writeUInt32BE(out.readUInt32BE(at) + extra.length, at);
  return out;
}

module.exports = { costly, putInto, u32, box, full };
