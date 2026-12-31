"use strict";

// A whole run for each kind of file README.md names, and for the ways a picture
// lies in one: the kit reads its own finished video back and holds its picture
// against the one it was given, so a run that ends well has shown that it is the
// same. H.264 and HEVC lie in an MPEG-TS, and here in an AVI and an MXF, with a
// start code before each part, and ffmpeg writes them another way into an MP4.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { spawn, spawnSync } = require("node:child_process");
const { dir, CLI, LIB, FFMPEG, film, ffmpeg, VP8 } = require("./helpers");
const { READS } = require(path.join(LIB, "media"));

const encoders = spawnSync(FFMPEG, ["-hide_banner", "-encoders"], { encoding: "utf8" }).stdout;
const has = (...names) => names.every((name) => new RegExp(`^ \\S+ +${name}\\b`, "m").test(encoders));

const TONE = "sine=f=220:d=2";
const H264 = ["-c:v", "libx264", "-preset", "ultrafast", "-bf", "2"];
const H265 = ["-c:v", "libx265", "-preset", "ultrafast", "-x265-params", "log-level=none"];
const MPEG2 = ["-c:v", "mpeg2video"];
const START = ["-bsf:v", "h264_mp4toannexb"];
const copied = (name, more = [], from = film("h264.mp4", { codec: H264, sound: TONE })) => {
  const file = path.join(dir, name);
  ffmpeg(["-i", from, "-c", "copy", ...more, file]);
  return file;
};
// A silent WebM of AV1 as Chrome writes one: each picture begins with a temporal
// delimiter, the two bytes 12 00, which ffmpeg leaves out of those it writes. An id and
// a size say by their first bit how many bytes they take; its index, which the longer
// blocks would put wrong, goes.
const chromes = (name, from) => {
  const bytes = fs.readFileSync(from);
  const sized = (n) => Buffer.from([1, ...Array.from({ length: 7 }, (_, i) => Math.floor(n / 256 ** (6 - i)) % 256)]);
  const longer = (at, end) => {
    const parts = [];
    while (at < end) {
      const id = bytes.toString("hex", at, (at += Math.clz32(bytes[at]) - 23));
      const long = Math.clz32(bytes[at]) - 23;
      let size = bytes[at] & (0xff >> long);
      for (let i = 1; i < long; i++) size = size * 256 + bytes[at + i];
      at += long;
      const to = Math.min(end, at + size);
      const holds = ["18538067", "1f43b675", "a0"].includes(id) ? longer(at, to) : ["a3", "a1"].includes(id) ? Buffer.concat([bytes.subarray(at, at + 4), Buffer.from([0x12, 0]), bytes.subarray(at + 4, to)]) : bytes.subarray(at, to);
      if (!["1c53bb6b", "114d9b74", "ec"].includes(id)) parts.push(Buffer.from(id, "hex"), sized(holds.length), holds);
      at = to;
    }
    return Buffer.concat(parts);
  };
  const file = path.join(dir, name);
  fs.writeFileSync(file, longer(0, bytes.length));
  return file;
};
const inOrder = () => film("in-order.mp4", { codec: [...H264, "-bf", "0"], sound: TONE });
// The kind as README.md names it, the encoder it needs, and the file.
const KINDS = [
  ["MP4", "libx264", () => copied("a.mp4")],
  ["MP4", "libx264", () => copied("pieces.mp4", ["-movflags", "frag_keyframe+empty_moov"])],
  ["M4V", "libx264", () => copied("a.m4v")],
  ["MOV", "libx264", () => copied("a.mov")],
  ["3GP", "libx264", () => copied("a.3gp")],
  ["WebM", "libvpx", () => film("a.webm", { codec: VP8 })],
  ["WebM", "libaom-av1", () => chromes("chrome.webm", film("av1.webm", { codec: ["-c:v", "libaom-av1", "-cpu-used", "8", "-b:v", "200k", "-pix_fmt", "yuv420p"] }))],
  ["Matroska", "libx264", () => copied("a.mkv")],
  ["Matroska", "libx265", () => film("hevc.mkv", { codec: H265 })],
  ["IVF", "libvpx", () => copied("a.ivf", [], film("a.webm", { codec: VP8 }))],
  // An AVI holds none whose pictures are stored in another order than they are shown in (probe.test.js).
  ["AVI", "libx264", () => copied("a.avi", [], inOrder())],
  ["AVI", "libx264", () => copied("codes.avi", [...START, "-tag:v", "H264", "-an"], inOrder())],
  ["AVI", "mpeg4", () => film("mpeg4.avi", { sound: TONE, audio: ["-c:a", "mp2"] })],
  ["FLV", "libx264", () => copied("a.flv")],
  ["MPEG-TS", "libx264", () => copied("h264.ts")],
  ["MPEG-TS", "libx265", () => film("hevc.ts", { codec: H265, sound: TONE })],
  ["MPEG-TS", "mpeg2video", () => film("mpeg2.ts", { codec: MPEG2, sound: TONE, audio: ["-c:a", "mp2"] })],
  ["MPEG-PS", "mpeg2video", () => film("a.mpg", { codec: MPEG2, sound: TONE, audio: ["-c:a", "mp2"] })],
  ["MXF", "mpeg2video", () => film("a.mxf", { codec: MPEG2 })],
  ["MXF", "libx264", () => film("h264.mxf", { codec: [...H264, "-bf", "0", "-pix_fmt", "yuv420p"] })],
];

const running = (file) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, "--params", "-"], { cwd: dir, stdio: ["pipe", "pipe", "pipe"] });
    child.stdin.end(JSON.stringify({ video: path.basename(file), add: ["0.4 click", "0.8-1.4 keys 4"], out: `out-${path.basename(file)}`, json: true }));
    const said = { stdout: "", stderr: "" };
    for (const name of ["stdout", "stderr"]) child[name].on("data", (data) => (said[name] += data));
    child.on("close", (code) => resolve({ code, ...said }));
  });

test("every kind of file the README names comes back with its picture, whatever way H.264 and HEVC lie in it", { timeout: 240000 }, async () => {
  assert.deepEqual([...new Set(KINDS.map(([kind]) => kind))].sort(), READS.split(/, | and /).sort());
  assert.ok(fs.readFileSync(path.join(__dirname, "../README.md"), "utf8").includes(`never by its name: ${READS}.`));
  const files = KINDS.filter(([, encoder]) => has(encoder)).map(([kind, , make]) => [kind, make()]);
  const next = files.values();
  const done = [];
  const one = async () => {
    for (const [kind, file] of next) {
      const { code, stderr, stdout } = await running(file);
      assert.equal(code, 0, `${kind}, ${path.basename(file)}: ${stderr}`);
      assert.equal(JSON.parse(stdout).sounds.count, 5);
      done.push(file);
    }
  };
  await Promise.all([one(), one(), one(), one()]);
  assert.equal(done.length, files.length);
});

test("the picture of a WMV, of an old FLV and of an old 3GP goes into neither container, and the refusal gives the command of a copy", { skip: !has("wmv2", "flv", "h263") && "this ffmpeg has no such encoder" }, async () => {
  for (const [name, codec] of [["old.wmv", "wmv2"], ["old.flv", "flv"], ["old.3gp", "h263"]]) {
    const { code, stderr } = await running(film(name, { size: "176x144", codec: ["-c:v", codec] }));
    assert.equal(code, 1);
    assert.match(stderr, /^easysfxkit: The picture of "old\.\w+" is \w+, which neither an MP4 nor a WebM holds without coding it again\. This makes a copy that works: ffmpeg -i /);
  }
});
