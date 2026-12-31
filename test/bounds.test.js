"use strict";

// What a file can cost: a small one that says it holds millions of pictures, or
// whose sound has ffmpeg print an error for each of millions of pieces, and an
// ffmpeg that gives no sign any more. Each is refused in the kit's words, in
// little time and memory.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const zlib = require("node:zlib");
const { spawnSync } = require("node:child_process");
const { dir, CLI, LIB, FFMPEG, film, ffmpeg } = require("./helpers");
const { costly, putInto, u32, box, full } = require("./costly");
const { saying, LOUD } = require(path.join(LIB, "said"));
const { samplesIn, SAMPLES_MOST } = require(path.join(LIB, "samples"));
const { run, flowing } = require(path.join(LIB, "audio"));
const { PICTURE_MOST, PIXELS_MOST } = require(path.join(LIB, "probe"));

const picture = film("one-picture.mp4", { seconds: 0.04 });
const tone = path.join(dir, "tone.m4a");
ffmpeg(["-f", "lavfi", "-i", "sine=d=1", "-c:a", "aac", tone]);
const pictures = (name, chunks, per, scale) => costly(path.join(dir, name), [{ from: picture, chunks, per, scale, delta: 10, size: per > 1 ? 1 : null }]);

// The kit's command on a file, with the most memory its process had, in MB. That
// of its ffmpeg is not in it.
const PEAK = path.join(dir, "peak.js");
fs.writeFileSync(PEAK, `process.on("exit", () => require("node:fs").writeSync(2, "\\npeak " + Math.round(process.resourceUsage().maxRSS / 1024) + "\\n"));\n`);
function cost(file) {
  const ran = spawnSync(process.execPath, ["--require", PEAK, CLI, "--params", "-"], { cwd: dir, encoding: "utf8", timeout: 240000, input: JSON.stringify({ video: file, add: ["1 click"], json: true }) });
  return { code: ran.status, said: ran.stderr.replace(/\npeak \d+\n$/, "").trim(), json: ran.stdout ? JSON.parse(ran.stdout) : null, peak: Number(/\npeak (\d+)\n$/.exec(ran.stderr)[1]) };
}
const BROKEN = "it is damaged, and ffmpeg fails at one piece of it after another";
const small = ({ peak }) => assert.ok(peak < 260, `${peak} MB`);

test("a video that lists more pictures than a run takes ends at the first one too many, and a list of millions is refused before ffmpeg opens it", () => {
  const more = 'holds more than 144,240 pictures, and easysfxkit takes 240 a second for 10 minutes at most: give a copy with fewer';
  // One whole picture, listed that many times.
  const listed = cost(pictures("listed.mp4", 145000, 1, 100000));
  assert.equal(listed.said, `easysfxkit: "listed.mp4" ${more}`);
  assert.deepEqual([listed.code, listed.json.ok], [2, false]);
  small(listed);
  // A million pictures of one byte: an ffmpeg before 7 finds no size in them, or
  // has printed too much before it says so.
  const many = pictures("many.mp4", 1000, 1000, 100000);
  assert.ok(fs.statSync(many).size < 12000);
  const ran = cost(many);
  const cannot = `easysfxkit: Cannot read ${many}:`;
  assert.ok([`easysfxkit: "many.mp4" ${more}`, `${cannot} ffmpeg finds no size for its picture`, `${cannot} ${BROKEN}`].includes(ran.said), ran.said);
  assert.ok(ran.code > 0 && ran.json.ok === false);
  small(ran);
  const millions = cost(pictures("millions.mp4", 10000, 1000, 1000000));
  assert.match(millions.said, /^easysfxkit: "millions\.mp4" says it holds more than 2,000,000 pictures and pieces of sound, and a video of 10 minutes, .* give a shorter cut$/);
  assert.deepEqual([millions.code, millions.json.ok], [2, false]);
  small(millions);
});

test("README.md says the bounds the kit has", () => {
  const readme = fs.readFileSync(path.join(__dirname, "../README.md"), "utf8");
  assert.deepEqual([PICTURE_MOST, PIXELS_MOST], [6144 * 3456, 3840 * 2160 * 30 * 601]);
  assert.match(readme, /A picture of 6144 by 3456 at most, .* as many pixels as ten minutes of 3840 by 2160 at 30 a second have: five minutes at 60\./);
  assert.match(readme, /1 second to 10 minutes of video, up to 500 texts in `add`, 5,000 sounds, and ten minutes of slides and scrolls that sound/);
});

test("a picture too large to decode in a run's memory, and more pixels in all than a run reads, are refused by the size the file gives, before one is decoded, with a command that makes a copy that works", () => {
  const large = cost(film("large.mp4", { size: "6400x3600", rate: 5 }));
  assert.equal(large.said.replaceAll(`${dir.replaceAll("\\", "/")}/`, ""), 'easysfxkit: The picture of "large.mp4" is 6400 by 3600, and easysfxkit takes one of 6144 by 3456 at most, or as many pixels in another form. This makes a copy that works: ffmpeg -i large.mp4 -vf "scale=1920:1920:force_original_aspect_ratio=decrease:force_divisible_by=2" -c:v libx264 -crf 16 -pix_fmt yuv420p -c:a aac -aac_coder twoloop -b:a 256k good-copy.mp4');
  assert.deepEqual([large.code, large.json.ok], [2, false]);
  small(large);
  // Ten minutes of 1920 by 1080 at 240 a second.
  const wide = path.join(dir, "one-wide.mp4");
  ffmpeg(["-f", "lavfi", "-i", "color=s=1920x1080:r=25:d=0.04", "-c:v", "mpeg4", wide]);
  const fast = cost(costly(path.join(dir, "fast.mp4"), [{ from: wide, chunks: 144000, per: 1, scale: 240, delta: 1 }]));
  assert.match(fast.said, /^easysfxkit: "fast\.mp4" has 144,000 pictures of 1920 by 1080, and easysfxkit takes as many pixels as ten minutes of 3840 by 2160 at 30 a second have, which is 72,120 pictures of this size: give a shorter cut or a smaller copy\. This makes a copy that works: ffmpeg -i \S*fast\.mp4 -vf "[^"]*,fps=60" /);
  assert.deepEqual([fast.code, fast.json.ok], [2, false]);
  small(fast);
});

test("the samples of an index are counted in every track and every fragment, but not those of a sound with one for each of its 48,000 a second", () => {
  assert.equal(samplesIn(film("plain.mp4", { sound: "sine=d=2" })) > 50, true);
  const pcm = film("pcm.mov", { sound: "sine=d=2", audio: ["-c:a", "pcm_s16le"] });
  // 50 pictures, and an entry for each thousand of its 88,200 pieces of sound.
  assert.ok(samplesIn(pcm) > 50 + 80 && samplesIn(pcm) < 200, String(samplesIn(pcm)));
  const pieces = film("pieces.mp4", { more: ["-movflags", "frag_keyframe+empty_moov"] });
  assert.equal(samplesIn(pieces), 50);
  // A fragment that says it holds 60 million, in a hundred bytes.
  const more = path.join(dir, "fragment.mp4");
  fs.writeFileSync(more, Buffer.concat([fs.readFileSync(pieces), box("moof", box("traf", full("trun", u32(60000000)))), box("mdat", Buffer.alloc(8))]));
  assert.ok(samplesIn(more) > SAMPLES_MOST);
  for (const none of [tone.replace("m4a", "none"), dir, PEAK]) assert.equal(samplesIn(none), 0);
});

// 60 million pictures as a file of 246 KB or less says them, in ways the boxes do not
// show at a first look. ffmpeg made an entry for each and took 3 to 4 GB.
const SIXTY = (name, delta) => fs.readFileSync(costly(path.join(dir, name), [{ from: picture, chunks: 60000, per: 1000, scale: 1000000, delta, size: 1 }]));
const packed = (moov) => box("moov", box("cmov", box("dcom", Buffer.from("zlib")), box("cmvd", u32(moov.length), zlib.deflateSync(moov))));
function renamed(bytes, from, to) {
  const out = Buffer.from(bytes);
  out.write(to, out.indexOf(from), "latin1");
  return out;
}
const moovAt = (bytes) => bytes.indexOf("moov") - 4;
const HIDING = {
  // Each a tick long, as the pieces of a plain sound are.
  ticks: () => SIXTY("s.mp4", 1),
  packed: (all) => Buffer.concat([all.subarray(0, moovAt(all)), packed(all.subarray(moovAt(all)))]),
  // In another box than the one they belong in, which ffmpeg reads all the same.
  dinf: (all) => renamed(all, "minf", "dinf"),
  udta: (all) => renamed(all, "minf", "udta"),
  free: (all) => renamed(all, "moov", "free"),
  // A tag of a sound file before it, which is refused for itself.
  tagged: (all) => Buffer.concat([Buffer.from("ID3\x04\0\0\0\0\0\x0a"), Buffer.alloc(10), all]),
};

test("60 million pictures are refused before ffmpeg opens the file whichever way its boxes say them: a tick long, in a packed index, in a box they do not belong in, after a tag", () => {
  const all = SIXTY("sixty.mp4", 2);
  for (const [name, of] of Object.entries(HIDING)) {
    const file = path.join(dir, `sixty-${name}.mp4`);
    fs.writeFileSync(file, of(all));
    assert.ok(fs.statSync(file).size < 250000);
    assert.ok(samplesIn(file) > SAMPLES_MOST, `${name}: ${samplesIn(file)}`);
    const ran = cost(file);
    assert.match(ran.said, name === "tagged" ? /it starts with an ID3v2 tag/ : /^easysfxkit: "sixty-\w+\.mp4" says it holds more than 2,000,000 pictures and pieces of sound, /, name);
    assert.deepEqual([ran.code, ran.json.ok], [name === "tagged" ? 1 : 2, false]);
    small(ran);
  }
});

test("an index that shows its pictures over and over, one packed to more than any has, and one that lies in the description of a picture count too", () => {
  const few = fs.readFileSync(costly(path.join(dir, "few.mp4"), [{ from: picture, chunks: 2000, per: 10, scale: 1000, delta: 10, size: 1 }]));
  const kept = path.join(dir, "kept.mp4");
  const counts = (bytes) => {
    fs.writeFileSync(kept, bytes);
    return samplesIn(kept);
  };
  assert.equal(counts(few), 20000);
  const edits = (n) => box("edts", full("elst", u32(n), Buffer.concat(Array(n).fill(u32(200000, 0, 0x10000)))));
  assert.equal(counts(putInto(few, ["moov", "trak"], edits(1))), 20000);
  assert.ok(counts(putInto(few, ["moov", "trak"], edits(5000))) > SAMPLES_MOST);
  const zeros = Buffer.concat([u32(80 << 20), Buffer.from("free"), Buffer.alloc((80 << 20) - 8)]);
  assert.equal(counts(packed(box("moov", zeros))), Infinity);
  assert.equal(counts(putInto(few, ["moov", "trak", "mdia", "minf", "stbl", "stsd"], full("stsz", u32(1, 60000000)))), Infinity);
  // Two million boxes with nothing in them, 16 MB.
  assert.equal(counts(Buffer.concat(Array(2000001).fill(u32(8, 0x66726565)))), Infinity);
});

test("whatever a file says, ffmpeg makes no table of more than 256 MB of it: it is told so in every call, and an index of 60 million ends there at once", { timeout: 240000 }, async () => {
  const { BLOCK } = require(path.join(LIB, "audio"));
  assert.equal(BLOCK, 256 << 20);
  const file = path.join(dir, "table.mp4");
  fs.writeFileSync(file, SIXTY("sixty.mp4", 2));
  const args = ["-v", "error", "-f", "mov", "-i", file, "-map", "0:V:0", "-c", "copy", "-f", "null", "-"];
  // With no table it has no pictures; without the bound it lists all 60 million.
  await assert.rejects(run(args), /^Error: ffmpeg/);
  if (posix.skip) return;
  let said = "";
  await standIn('echo "$@"', () => run(["-x"], null, { each: (chunk) => (said += chunk) }));
  assert.match(said, new RegExp(`^(?:.* )?-max_alloc ${BLOCK} .*-x`));
});

// Pictures of 1920 by 1080 of which an edit list shows 250.
function hiding(name, hidden, { scale = 25 } = {}) {
  const wide = path.join(dir, "one-hd.mp4");
  if (!fs.existsSync(wide)) ffmpeg(["-f", "lavfi", "-i", "color=s=1920x1080:r=25:d=0.04", "-c:v", "mpeg4", wide]);
  const file = costly(path.join(dir, name), [{ from: wide, chunks: hidden + 250, per: 1, scale, delta: 1 }]);
  const synced = putInto(fs.readFileSync(file), ["moov", "trak", "mdia", "minf", "stbl"], full("stss", u32(1, 1)));
  fs.writeFileSync(file, putInto(synced, ["moov", "trak"], box("edts", full("elst", u32(1, (250 * 1000) / scale, hidden, 0x10000)))));
  return file;
}

test("pictures that an edit list hides are decoded, so they count in how many a video has and how many pixels", () => {
  const many = cost(hiding("hidden.mp4", 200000));
  assert.equal(many.said, 'easysfxkit: "hidden.mp4" holds more than 144,240 pictures, and easysfxkit takes 240 a second for 10 minutes at most: give a copy with fewer');
  const wide = cost(hiding("hidden-wide.mp4", 100000));
  assert.match(wide.said, /^easysfxkit: "hidden-wide\.mp4" has 100,250 pictures of 1920 by 1080, 100,000 of them hidden by its edit list and decoded all the same, and easysfxkit takes /);
  for (const ran of [many, wide]) {
    assert.deepEqual([ran.code, ran.json.ok], [2, false]);
    small(ran);
  }
});

test("a sound of 20 kilobytes with an error in each of a million pieces ends in the kit's words, in little memory", () => {
  const file = costly(path.join(dir, "noisy.mp4"), [
    { from: picture, chunks: 250, per: 1, scale: 25, delta: 1 },
    { from: tone, chunks: 5000, per: 200, scale: 200000, delta: 2, size: 8, junk: 1600, sound: true },
  ]);
  assert.ok(fs.statSync(file).size < 30000);
  const ran = cost(file);
  assert.equal(ran.said, `easysfxkit: Cannot read ${file}: ${BROKEN}`);
  assert.deepEqual([ran.code, ran.json.ok], [1, false]);
  small(ran);
});

test("of what ffmpeg prints the start, the end and the lines that tell of a file cut short are kept, whole lines, and no more", () => {
  const all = saying();
  const line = (i) => `[aac @ 0x1] line ${i} is of no use\n`;
  let bytes = 0;
  for (let i = 0; bytes < 6e6; i++) {
    const text = i === 70000 ? "[in#0 @ 0x1] corrupt input packet in stream 0\n" : line(i);
    bytes += text.length;
    all.add(Buffer.from(text));
  }
  all.add(Buffer.from("the last \u015fey"));
  const kept = all.text();
  assert.ok(kept.length < 900000, String(kept.length));
  assert.ok(kept.startsWith(line(0) + line(1)));
  assert.ok(kept.endsWith("no use\nthe last \u015fey"));
  assert.match(kept, /^\[in#0 @ 0x1\] corrupt input packet in stream 0$/m);
  assert.ok(kept.split("\n").slice(0, -1).every((text) => /^\[(aac @ 0x1\] line \d+ is of no use|in#0 .*)$/.test(text)));
  assert.equal(all.loud, false);
  all.add(Buffer.alloc(LOUD));
  assert.equal(all.loud, true);
  // Words of one line without an end, and a little, whole.
  assert.ok(all.text().length < 1300000);
  const little = saying();
  for (const part of ["one\ntw", "o\nthree"]) little.add(Buffer.from(part));
  assert.equal(little.text(), "one\ntwo\nthree");
});

// A stand-in that does what a line of the shell says, and answers -version as
// ffmpeg does.
const posix = { skip: process.platform === "win32" && "the stand-in is a shell script" };
async function standIn(body, act) {
  const bin = path.join(fs.mkdtempSync(path.join(dir, "bin-")), "ffmpeg");
  const real = process.env.FFMPEG_PATH || spawnSync("sh", ["-c", "command -v ffmpeg"], { encoding: "utf8" }).stdout.trim();
  fs.writeFileSync(bin, `#!/bin/sh\nif [ "$1" = -version ]; then exec '${real}' -version; fi\n${body}\n`, { mode: 0o755 });
  const before = process.env.FFMPEG_PATH;
  process.env.FFMPEG_PATH = bin;
  try {
    return await act();
  } finally {
    if (before === undefined) delete process.env.FFMPEG_PATH;
    else process.env.FFMPEG_PATH = before;
  }
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("an ffmpeg that gives no sign for that long is stopped and said to be", { ...posix, timeout: 120000 }, async () => {
  const SAID = /^Error: ffmpeg gave no sign for 0\.6 s and was stopped, as where a disk does not answer\. Run it again\.$/;
  const from = Date.now();
  // The program it started holds its pipes open, as a wrapper's would.
  await standIn("sleep 30", () => assert.rejects(run(["x"], null, { quiet: 600 }), SAID));
  await standIn("echo a little; sleep 30", () => assert.rejects(run(["x"], null, { quiet: 600, each: () => {} }), SAID));
  await standIn("sleep 30", () => assert.rejects(run(["x"], (function* () { for (;;) yield Buffer.alloc(1 << 16); })(), { quiet: 600 }), SAID));
  assert.ok(Date.now() - from < 10000);
});

test("one that prints, writes its file, takes its input or waits for the kit is not", { ...posix, timeout: 120000 }, async () => {
  // Each of these goes on for longer than that, and gives a sign eight times as often, as
  // a busy machine can take most of a second to start a program.
  const quiet = 2000;
  const file = path.join(dir, "grows");
  await standIn("for i in 1 2 3 4 5 6 7 8 9 10; do echo word >&2; sleep 0.25; done", () => run(["x"], null, { quiet }));
  await standIn("for i in 1 2 3 4 5 6 7 8 9 10; do echo word; sleep 0.25; done", () => run(["x"], null, { quiet }));
  await standIn(`for i in 1 2 3 4 5 6 7 8 9 10; do echo word >> '${file}'; sleep 0.25; done`, () => run(["x"], null, { quiet, writes: file }));
  await standIn("i=0; while [ $i -lt 60 ]; do head -c 65536 > /dev/null; sleep 0.05; i=$((i + 1)); done", () => run(["x"], (function* () { for (let i = 0; i < 60; i++) yield Buffer.alloc(1 << 16); })(), { quiet }));
  await standIn("echo word", () => run(["x"], null, { quiet, each: () => wait(3000) }));
  await standIn("cat > /dev/null", () => run(["x"], (async function* () { await wait(3000); yield Buffer.alloc(8); })(), { quiet }));
});

test("an error in what comes after ffmpeg has ended is the call's own, and one that gives more than was asked for is stopped", async () => {
  await assert.rejects(run(["-version"], null, { writes: { no: "name" } }), TypeError);
  await assert.rejects(run(["-v", "error", "-f", "lavfi", "-i", "color=s=640x480:d=60", "-f", "rawvideo", "pipe:1"], null, { keeps: 1 << 20 }), /^Error: ffmpeg wrote more than 1 MB where a little was asked for$/);
});

test("what one ffmpeg writes flows into another, a piece at a time, and one that nobody reads any more ends", { timeout: 120000 }, async () => {
  const args = ["-v", "error", "-f", "lavfi", "-i", "color=s=640x480:d=8", "-f", "rawvideo", "-pix_fmt", "gray", "pipe:1"];
  let bytes = 0;
  for await (const chunk of flowing(args)) bytes += chunk.length;
  assert.equal(bytes, 640 * 480 * 200);
  const { chunks } = await run(["-v", "error", "-f", "rawvideo", "-pix_fmt", "gray", "-s", "640x480", "-i", "pipe:0", "-f", "framecrc", "pipe:1"], flowing(args));
  assert.equal(Buffer.concat(chunks).toString().match(/^0,/gm).length, 200);
  for await (const chunk of flowing(args)) if (chunk.length) break;
  await assert.rejects(async () => { for await (const chunk of flowing(["-v", "error", "-i", path.join(dir, "not-there"), "-f", "null", "-"])) assert.fail(String(chunk.length)); }, /ffmpeg/);
});
