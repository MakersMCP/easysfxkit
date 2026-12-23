"use strict";

// Films whose pictures tell their own number by their colors, and how a page the
// kit drew is read back, for the tests of the sheet and of the look.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const { dir, LIB, VFR, ffmpeg } = require("./helpers");
const { probe } = require(path.join(LIB, "probe"));

// Three upright stripes, each one of six greys: 216 numbers that no coding of a
// flat color mixes up.
const greys = (n) => [n % 6, Math.floor(n / 6) % 6, Math.floor(n / 36) % 6].map((digit) => 20 + 40 * digit);
const numberOf = (levels) => levels.map((v) => Math.round((v - 20) / 40)).reduce((sum, digit, i) => sum + digit * 6 ** i, 0);

let films = 0;
// A film of `frames` such pictures; `more` is what ffmpeg is told of the output.
async function numbered({ frames = 60, w = 162, h = 96, rate = 25, more = [], name = `numbers-${++films}.mp4` } = {}) {
  const raw = path.join(dir, `${name}.rgb`);
  const all = Buffer.alloc(frames * w * h * 3);
  for (let n = 0; n < frames; n++) {
    const row = Buffer.alloc(w * 3);
    greys(n).forEach((v, i) => row.fill(v, i * w, (i + 1) * w));
    for (let y = 0; y < h; y++) row.copy(all, (n * h + y) * w * 3);
  }
  fs.writeFileSync(raw, all);
  const file = path.join(dir, name);
  ffmpeg(["-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${w}x${h}`, "-r", String(rate), "-i", raw, "-c:v", "mpeg4", "-q:v", "2", "-g", "50", ...more, file]);
  fs.unlinkSync(raw);
  return probe(file, { sound: false });
}
// The same film with a sound that starts before its picture does.
function late({ file }, name) {
  const to = path.join(dir, name);
  ffmpeg(["-itsoffset", "0.7", "-i", file, "-f", "lavfi", "-i", "sine=duration=2", "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", to]);
  return probe(to, { sound: false });
}
// The same film with each picture `later` than it was, in 12,800ths of a second,
// by ffmpeg's words for a number that may name N, the picture's own.
function moved(file, later, to) {
  ffmpeg(["-i", file, "-vf", `settb=1/12800,setpts='PTS+${later}'`, ...VFR, "-enc_time_base", "1/12800", "-video_track_timescale", "12800", "-c:v", "mpeg4", "-q:v", "2", "-g", "50", to]);
}
// The same film with its pictures up to half their length late, each by another.
function uneven({ file }, name) {
  const to = path.join(dir, name);
  moved(file, "mod(N,7)*40", to);
  return probe(to, { sound: false });
}
// The same film, an MP4 with the picture alone, with nothing but ones in place of the
// packets of these numbers: it lists them all, and ffmpeg gives none for those.
function spoiled({ file }, numbers, name) {
  const bytes = fs.readFileSync(file);
  // How many bytes each packet has, one after the other from the first chunk on.
  const table = (kind) => bytes.indexOf(kind, 0, "latin1") + 4;
  let at = bytes.readUInt32BE(table("stco") + 8);
  const [sizes, count] = [table("stsz") + 12, bytes.readUInt32BE(table("stsz") + 8)];
  for (let n = 0; n < count; n++) {
    const long = bytes.readUInt32BE(sizes + 4 * n);
    if (numbers.includes(n)) bytes.fill(0xff, at, at + long);
    at += long;
  }
  const to = path.join(dir, name);
  fs.writeFileSync(to, bytes);
  return probe(to, { sound: false });
}
const levelAt = (rgb, w, x, y) => rgb[(y * w + x) * 3];
// The number a picture shows between two edges of a row of points.
const shown = (rgb, w, y, from, to) => numberOf([1, 3, 5].map((sixth) => levelAt(rgb, w, Math.round(from + ((to - from) * sixth) / 6), y)));

function decoded(png) {
  assert.equal(png.toString("latin1", 1, 4), "PNG");
  const [w, h] = [png.readUInt32BE(16), png.readUInt32BE(20)];
  const data = [];
  for (let at = 8; at < png.length; at += png.readUInt32BE(at) + 12) if (png.toString("latin1", at + 4, at + 8) === "IDAT") data.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
  const raw = zlib.inflateSync(Buffer.concat(data));
  const px = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) {
    const line = y * (w * 3 + 1);
    // Each row is written against the point to its left (see png() in draw.js).
    assert.equal(raw[line], 1);
    for (let x = 0; x < w * 3; x++) px[y * w * 3 + x] = raw[line + 1 + x] + (x < 3 ? 0 : px[y * w * 3 + x - 3]);
  }
  return { w, h, px };
}

module.exports = { greys, numberOf, numbered, late, moved, uneven, spoiled, levelAt, shown, decoded };
