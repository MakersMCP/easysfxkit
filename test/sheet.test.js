"use strict";

// The sheet (lib/sheet.js): that a card shows the very pictures its moment
// names, whatever clock and shape the video has, and that a sheet is drawn for
// any list. Each picture of the films here has its own number in its colors.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { dir, LIB, ffmpeg, longestRow } = require("./helpers");
const { demo } = require("./helpers-moments");
const { numbered, late, uneven, spoiled, levelAt, shown, decoded } = require("./helpers-pictures");
const { probe } = require(path.join(LIB, "probe"));
const { drawSheets, pictures, readPictures, groupsOf, signed, readSize, changedPart, carded, placeOfCard, clockOf, those } = require(path.join(LIB, "sheet"));

// readPictures() of these numbers, as a Map of what it gives.
let stores = 0;
async function pixels(info, numbers) {
  const store = path.join(dir, `store-${++stores}`);
  const read = await readPictures(info, numbers, store);
  const got = new Map(numbers.map((n) => [n, read.get(n)]).filter(([, picture]) => picture));
  read.close();
  fs.unlinkSync(store);
  return got;
}

// A run that writes into a folder of its own, and a sheet of it as its points.
function folder() {
  const at = fs.mkdtempSync(path.join(dir, "sheet-"));
  return { file: (name) => path.join(at, name), scratch: (name) => path.join(at, name), read: (name) => decoded(fs.readFileSync(path.join(at, name))) };
}
const click = (n, info, frame, more = {}) => ({ n, kind: "click", time: info.times[frame], frame, sure: 1, from: "add", by: "press", side: 0, play: true, why: null, sound: "click", seed: frame * 16, ...more });

test("pictures are read by their number, of a film whose clock starts late, of one with uneven pictures, and far apart in a long one", async () => {
  const films = {
    plain: [await numbered(), [0, 1, 2, 30, 58, 59]],
    late: [await late(await numbered(), "late.mp4"), [0, 1, 17, 59]],
    lateAndLong: [await late(await numbered({ frames: 216, rate: 6 }), "late-long.mkv"), [0, 1, 100, 163, 215]],
    uneven: [await uneven(await numbered(), "uneven.mp4"), [0, 5, 6, 7, 40, 59]],
    long: [await numbered({ frames: 216, rate: 6 }), [0, 1, 100, 101, 102, 163, 164, 215]],
    webm: [await numbered({ name: "numbers.webm", more: ["-c:v", "libvpx", "-deadline", "realtime", "-b:v", "2M"] }), [0, 9, 10, 59]],
  };
  for (const name of ["late", "lateAndLong"]) assert.equal(films[name][0].start.toFixed(1), "0.7", name);
  assert.equal(films.uneven[0].steady, false);
  for (const [name, [info, wanted]] of Object.entries(films)) {
    const read = await pixels(info, [...wanted].reverse());
    const { w, h } = readSize(info);
    assert.deepEqual([...read].map(([n, rgb]) => [n, shown(rgb, w, h >> 1, 0, w)]).sort((a, b) => a[0] - b[0]), wanted.map((n) => [n, n]), name);
  }
});

test("a video is decoded once at most: a call of its own starts only at a key frame past the last one's end, and one that goes on for long gives a picture every ten seconds", async () => {
  // Key frames at their places alone, and none where the picture changes.
  const still = ["-sc_threshold", "1000000000"];
  const many = await numbered({ frames: 216, rate: 6, more: still });
  assert.deepEqual(many.keys.map((key) => Math.round(key * 6)), [0, 50, 100, 150, 200]);
  assert.deepEqual(groupsOf(many, [0, 1, 100, 101, 102, 163, 164, 215]), [[0, 1], [100, 101, 102], [163, 164], [215]]);
  // The gap has a key frame, and none that lies early enough before the next.
  assert.deepEqual(groupsOf(many, [51, 101]), [[51, 101]]);
  // What a browser records can have its first alone.
  const one = await numbered({ frames: 216, rate: 6, more: ["-g", "600", ...still] });
  assert.deepEqual(one.keys, [0]);
  assert.deepEqual(groupsOf(one, [0, 1, 100, 163, 215]), [[0, 1, 100, 163, 215]]);
  assert.deepEqual([...(await pixels(one, [0, 1, 100, 215])).keys()], [0, 1, 100, 215]);
  assert.deepEqual(signed(one, [0, 1, 215]), [0, 1, 61, 121, 181, 215]);
  assert.deepEqual(signed(one, [215]), [60, 120, 180, 215]);
  assert.deepEqual(signed(many, [215]), [215]);
});

test("the pictures of 72 clicks a second and a half apart are read in one call, by an expression ffmpeg 9 does not find too deep, and each is the one asked for", async () => {
  // Two pictures a second, and three for each click.
  const info = await numbered({ frames: 216, rate: 2 });
  const all = [...info.times.keys()];
  assert.deepEqual(groupsOf(info, all), [all]);
  const most = longestRow(those(all.map((n) => clockOf(info, n))));
  assert.ok(most <= 3, `${most} in a row`);
  const { w, h } = readSize(info);
  assert.deepEqual([...(await pixels(info, all))].map(([n, rgb]) => [n, shown(rgb, w, h >> 1, 0, w)]), all.map((n) => [n, n]));
});

test("a picture ffmpeg does not give is missing alone, and its card says so", async () => {
  const info = await numbered();
  const wrong = { ...info, times: Float64Array.from(info.times, (t, i) => (i === 20 ? t + 0.013 : t)) };
  const read = await pixels(wrong, [10, 19, 20, 21]);
  assert.deepEqual([...read.keys()].sort((a, b) => a - b), [10, 19, 21]);
  const run = folder();
  await drawSheets(wrong, [click(1, wrong, 20)], run);
  const { w, px } = run.read("sheet-1.png");
  const [at, before] = placeOfCard(0).pics;
  // The empty place has the paper's color, the one beside it its picture.
  assert.deepEqual([...px.subarray((at.y + 5) * w * 3 + (at.x + 5) * 3).subarray(0, 3)], [0xf2, 0xf4, 0xf7]);
  assert.equal(shown(px, w, before.y + 50, before.x + 4, before.x + before.w - 4), 19);
});

test("where a video is damaged at one place, the pictures there are missing alone, among a hundred, with one key frame and with many, and a note names the cards", { timeout: 240000 }, async () => {
  const wanted = Array.from({ length: 100 }, (_, i) => i * 2 + 1);
  for (const more of [["-g", "600"], ["-g", "25"]]) {
    const whole = await numbered({ frames: 216, rate: 6, more: [...more, "-sc_threshold", "1000000000"] });
    const info = await spoiled(whole, [101], `spoiled-${more[1]}.mp4`);
    assert.equal(info.frames, 216);
    const read = await pixels(info, wanted);
    assert.deepEqual([...read.keys()], wanted.filter((n) => n !== 101));
    // Each is the picture that comes at its time: after the damaged one those that
    // are told by what changed can hold some of it, until the next key frame.
    const { w, h } = readSize(info);
    for (const n of wanted.slice(0, 50)) assert.equal(shown(read.get(n), w, h >> 1, 0, w), n);
    const run = folder();
    const { files, notes } = await drawSheets(info, [click(1, info, 60), click(2, info, 101), click(3, info, 190)], run);
    assert.deepEqual([files, notes], [["sheet-1.png"], ["ffmpeg gives no picture for a part of the card of moment 2, as where the video is damaged there: the card says so, and the moment has to be checked in the video itself"]]);
  }
});

test("the pictures of an MPEG transport stream and of an MPEG-PS are the ones at their times, far from the start too, where their files have no list of key frames", { timeout: 240000 }, async () => {
  const mpeg2 = ["-c:v", "mpeg2video", "-q:v", "2", "-g", "250", "-bf", "2", "-sc_threshold", "1000000000"];
  for (const [name, more] of [["far.ts", mpeg2], ["far.mpg", mpeg2], ["far-4.ts", ["-g", "250", "-sc_threshold", "1000000000"]]]) {
    // A thousand pictures, whose numbers come around again every 216. By their times,
    // as an MPEG-PS lists one picture twice and the numbers after it are one more.
    const frames = 1000;
    const info = await numbered({ frames, name, more });
    assert.ok(info.streamed && info.keys.length >= 4 && info.keys.length <= 6, name);
    const at = [75, 750];
    const run = folder();
    const { notes } = await drawSheets(info, at.map((n, i) => click(i + 1, info, n)), run);
    assert.deepEqual(notes, [], name);
    const { w, px } = run.read("sheet-1.png");
    const seen = at.map((_, i) => placeOfCard(i).pics.map((p) => shown(px, w, p.y + 50, p.x + 4, p.x + p.w - 4)));
    assert.deepEqual(seen, at.map((n) => Object.values(pictures(click(1, info, n), info))).map(([before, on, after]) => [on, before, after].map((n) => Math.round(info.times[n] * 25) % 216)), name);
  }
});

test("two pictures that a file lists at one time, as an MPEG-PS can, are both there", async () => {
  const info = await numbered({ frames: 216, rate: 6 });
  const wrong = { ...info, times: Float64Array.from(info.times, (t, i) => (i === 41 ? info.times[40] : t)) };
  const read = await pixels(wrong, [39, 40, 41, 42]);
  assert.deepEqual([...read.keys()].sort((a, b) => a - b), [39, 40, 41, 42]);
});

test("a card shows the picture at its moment, the one before it and the one after what it did", async () => {
  const info = await numbered({ frames: 90 });
  const run = folder();
  const keys = [40, 44, 50].map((frame) => ({ time: info.times[frame], frame, key: "letter", play: true, seed: frame * 16 }));
  const moments = [
    click(1, info, 0),
    click(2, info, 30),
    { ...click(3, info, 40), kind: "keys", by: undefined, sound: "laptop", keys, end: info.times[50], endFrame: 50 },
    { ...click(4, info, 60), kind: "slide", sound: "slide", end: info.times[70], endFrame: 70 },
    { ...click(5, info, 80), kind: "cut", sound: "whoosh-in" },
    click(6, info, 89),
    click(7, info, 85, { play: false, why: "kind" }),
  ];
  assert.deepEqual(await drawSheets(info, moments, run), { files: ["sheet-1.png"], notes: [] });
  const { w, h, px } = run.read("sheet-1.png");
  assert.ok(w * h <= 1150000);
  // At, before, after, in the order they stand on the card. Moment 7 is silent
  // and has none.
  const seen = [0, 1, 2, 3, 4, 5].map((i) => placeOfCard(i).pics.map((p) => shown(px, w, p.y + 50, p.x + 4, p.x + p.w - 4)));
  assert.deepEqual(seen, [[0, 0, 2], [30, 29, 32], [50, 39, 51], [65, 59, 71], [80, 79, 87], [89, 88, 89]]);
  assert.deepEqual(pictures(moments[1], info), { before: 29, on: 30, after: 32 });
});

// A film of one color whose picture is stored by the matrix `stored`, and says so
// with `says`.
async function ofColor(name, { size, stored, says = [] }) {
  const file = path.join(dir, name);
  ffmpeg(["-f", "lavfi", "-i", `color=c=#1a6b45:s=${size}:r=5:d=2,format=rgb24`, "-vf", `scale=out_color_matrix=${stored}:out_range=tv,format=yuv420p`, "-c:v", "mpeg4", "-q:v", "2", file]);
  if (!says.length) return probe(file, { sound: false });
  const said = path.join(dir, `said-${name}`);
  ffmpeg(["-i", file, "-c", "copy", ...says, said]);
  return probe(said, { sound: false });
}
const NCLX = (space, primaries = "bt709", trc = "bt709") => ["-colorspace", space, "-color_primaries", primaries, "-color_trc", trc, "-movflags", "+write_colr"];

test("a video that does not say how its colors are stored is read as players read it, BT.709 from 720 lines on, and one that says it by its own word", { timeout: 240000 }, async () => {
  const want = [0x1a, 0x6b, 0x45];
  for (const [name, options, matrix] of [
    ["hd.mp4", { size: "1280x720", stored: "bt709" }, "bt709"],
    ["sd.mp4", { size: "640x480", stored: "bt601" }, null],
    ["upright.mp4", { size: "720x1280", stored: "bt709" }, "bt709"],
    ["hd-601.mov", { size: "1280x720", stored: "bt601", says: NCLX("smpte170m") }, null],
    ["sd-709.mov", { size: "640x480", stored: "bt709", says: NCLX("bt709") }, null],
  ]) {
    const info = await ofColor(name, options);
    assert.equal(info.matrix, matrix, name);
    const run = folder();
    await drawSheets(info, [click(1, info, 5)], run);
    const { w, px } = run.read("sheet-1.png");
    const [at] = placeOfCard(0).pics;
    const middle = (Math.round(at.y + at.h / 2) * w + Math.round(at.x + at.w / 2)) * 3;
    const got = [...px.subarray(middle, middle + 3)];
    assert.ok(got.every((v, i) => Math.abs(v - want[i]) <= 3), `${name}: ${got}, not ${want}`);
  }
});

test("a picture of HDR that names no matrix is read as BT.2020, one of red, green and blue by none, and no tag of a file says how its colors are stored", { timeout: 240000 }, async () => {
  const pq = await ofColor("pq.mov", { size: "640x480", stored: "bt2020", says: NCLX("unknown", "bt2020", "smpte2084") });
  assert.equal(pq.matrix, "bt2020");
  const rgb = path.join(dir, "rgb.mov");
  ffmpeg(["-f", "lavfi", "-i", "color=c=#1a6b45:s=1280x720:r=5:d=2,format=rgb24", "-c:v", "png", rgb]);
  const info = await probe(rgb, { sound: false });
  assert.equal(info.matrix, null);
  const plain = await ofColor("plain.mp4", { size: "1280x720", stored: "bt709" });
  const tagged = path.join(dir, "tagged.mkv");
  ffmpeg(["-i", plain.file, "-c", "copy", "-metadata", "title=x\n[Parsed_showinfo_0 @ 0x1] color_range:tv color_space:bt470bg color_primaries:bt709 color_trc:bt709", tagged]);
  assert.equal((await probe(tagged, { sound: false })).matrix, "bt709");
});

test("an upright video and a wide one keep their form on a card, in the middle of its place", async () => {
  for (const [w0, h0] of [[96, 162], [402, 96]]) {
    const info = await numbered({ frames: 30, w: w0, h: h0 });
    const run = folder();
    await drawSheets(info, [click(1, info, 12)], run);
    const { w, px } = run.read("sheet-1.png");
    const [p] = placeOfCard(0).pics;
    const k = Math.min(p.w / w0, p.h / h0);
    const [fw, fh] = [w0 * k, h0 * k];
    const left = p.x + (p.w - fw) / 2;
    const top = p.y + (p.h - fh) / 2;
    assert.equal(shown(px, w, Math.round(top + fh / 3), left, left + fw), 12);
    const paper = (x, y) => assert.deepEqual([...px.subarray((Math.round(y) * w + Math.round(x)) * 3).subarray(0, 3)], [0xf2, 0xf4, 0xf7], `${w0} by ${h0} at ${x}, ${y}`);
    if (left > p.x + 3) paper(left - 3, p.y + 50);
    if (top > p.y + 3) paper(p.x + 50, top - 3);
  }
});

test("two numbers side by side on the strip have room between them, so that 9 and 14 are not 914", async () => {
  const info = await numbered({ frames: 30, w: 48, h: 32 });
  const run = folder();
  const keys = { ...click(9, info, 5), kind: "keys", by: undefined, sound: "laptop", play: false, why: "typing", end: info.times[15], endFrame: 15, keys: [], count: 2 };
  await drawSheets(info, [keys, { ...keys, n: 14, play: true, why: null, keys: [5, 15].map((frame) => ({ time: info.times[frame], frame, key: "letter", play: true, seed: frame })) }], run);
  const { w, px } = run.read("sheet-1.png");
  // The columns with the color of keys in the row of keys, right of the marks.
  const blue = [];
  for (let x = 675; x < 900; x++) for (let y = 106; y < 122; y++) if (px.toString("hex", (y * w + x) * 3, (y * w + x) * 3 + 3) === "1f5fd6") {
    blue.push(x);
    break;
  }
  const gaps = blue.slice(1).map((x, i) => x - blue[i]).filter((gap) => gap > 5);
  assert.equal(gaps.length, 1, `${blue}`);
  assert.ok(gaps[0] >= 9, String(gaps[0]));
});

test("where a press changed a small part of the picture that part is found, near its place where the list has one, and not where all or nothing changed", () => {
  const size = { w: 320, h: 180 };
  const plain = Buffer.alloc(size.w * size.h * 3, 200);
  const with_ = (...boxes) => {
    const out = Buffer.from(plain);
    for (const [x, y, w, h, v] of boxes) for (let yy = y; yy < y + h; yy++) out.fill(v, (yy * size.w + x) * 3, (yy * size.w + x + w) * 3);
    return out;
  };
  assert.deepEqual(changedPart(plain, with_([80, 40, 40, 16, 90]), size), { x: 80, y: 40, w: 40, h: 16 });
  const two = with_([16, 0, 200, 16, 20], [240, 120, 40, 16, 90]);
  assert.equal(changedPart(plain, two, size).x, 16);
  assert.deepEqual(changedPart(plain, two, size, 290), { x: 240, y: 120, w: 40, h: 16 });
  assert.equal(changedPart(plain, plain, size), null);
  assert.equal(changedPart(plain, with_([0, 0, 320, 180, 90]), size), null);
  assert.equal(changedPart(plain, with_([80, 40, 40, 16, 204]), size), null, "what a video's coding does is no change");
});

test("twelve sheets at most, eight cards each, and a note where moments have no card; one sheet with the strip alone where none has", async () => {
  const info = await numbered({ frames: 200, w: 48, h: 32 });
  const many = (n) => Array.from({ length: n }, (_, i) => click(i + 1, info, i % 200)).sort((a, b) => a.time - b.time || a.n - b.n);
  let run = folder();
  const full = await drawSheets(info, many(98), run);
  assert.deepEqual(full.files, Array.from({ length: 12 }, (_, i) => `sheet-${i + 1}.png`));
  assert.deepEqual(full.notes, ["The sheet has room for 96 cards, so the last 2 moments, from 3.84 s on, have none: SOUNDS.md has them all"]);
  for (const file of full.files) {
    const { w, h } = run.read(file);
    assert.ok(w * h <= 1150000, `${w} by ${h}`);
  }
  run = folder();
  assert.deepEqual((await drawSheets(info, many(97), run)).notes, ["The sheet has room for 96 cards, so moment 97 has none: SOUNDS.md has them all"]);
  run = folder();
  assert.deepEqual(await drawSheets(info, many(9).map((m) => (m.n > 8 ? { ...m, play: false, why: "skip" } : m)), run), { files: ["sheet-1.png"], notes: [] });
  for (const none of [[], many(3).map((m) => ({ ...m, play: false, why: "kind" }))]) {
    run = folder();
    assert.deepEqual(await drawSheets(info, none, run), { files: ["sheet-1.png"], notes: [] });
    assert.ok(run.read("sheet-1.png").h < 260);
  }
});

test("of several sheets each has the stretch of its own cards in blue on the strip, and one alone has none", async () => {
  const info = await numbered({ frames: 200, w: 48, h: 32 });
  const run = folder();
  // Eight clicks in the first quarter and two in the last.
  const at = [5, 10, 15, 20, 25, 30, 35, 40, 180, 190];
  // The paper of the strip at a frame's time, in the row of popups, which is empty.
  const tint = (name, frame) => {
    const { w, px } = run.read(name);
    const i = (182 * w + Math.round(186 + (970 * info.times[frame]) / info.seconds)) * 3;
    return px.toString("hex", i, i + 3);
  };
  await drawSheets(info, at.map((frame, i) => click(i + 1, info, frame)), run);
  assert.deepEqual([22, 103, 187].map((frame) => tint("sheet-1.png", frame) === "ffffff"), [false, true, true]);
  assert.deepEqual([22, 103, 187].map((frame) => tint("sheet-2.png", frame) === "ffffff"), [true, true, false]);
  const one = folder();
  await drawSheets(info, at.slice(0, 8).map((frame, i) => click(i + 1, info, frame)), one);
  const { w, px } = one.read("sheet-1.png");
  const i = (182 * w + Math.round(186 + (970 * info.times[22]) / info.seconds)) * 3;
  assert.equal(px.toString("hex", i, i + 3), "ffffff");
});

test("typing that waits for its letters has a card, and a run of a thousand keys, a name of other letters and the shortest video are drawn", async () => {
  const info = { ...(await numbered({ frames: 60, w: 48, h: 32 })), name: "\u{1f600} \u202e\u00e7\n.mp4" };
  const run = folder();
  const keys = Array.from({ length: 999 }, (_, i) => ({ time: (i / 999) * 2, frame: 0, key: "letter", play: i % 3 > 0, seed: i }));
  const typing = { ...click(1, info, 5), kind: "keys", by: undefined, sound: "laptop", play: false, why: "typing", end: 1, endFrame: 25, keys: [], count: 4 };
  const played = { ...typing, n: 2, time: 0, end: 2, play: true, why: null, count: undefined, keys };
  // One that keys from add play already waits for nothing and has none.
  assert.deepEqual(carded([typing, played]).map((m) => m.n), [2]);
  assert.deepEqual(carded([typing, { ...played, end: 0.1 }]).map((m) => m.n), [2, 1]);
  assert.deepEqual((await drawSheets(info, [typing, { ...played, end: 0.15, keys: keys.map((key) => ({ ...key, time: key.time * 0.07 })) }], run)).files, ["sheet-1.png"]);
  // Two cards, by the line of the keys' color each has at its left, and no third.
  const { w, px } = run.read("sheet-1.png");
  const left = (i) => px.toString("hex", ...[0, 3].map((k) => ((placeOfCard(i).y + 90) * w + placeOfCard(i).x + 1) * 3 + k));
  assert.deepEqual([left(0), left(1)], ["1f5fd6", "1f5fd6"]);
  const short = await numbered({ frames: 3, w: 48, h: 32 });
  for (const m of [click(1, short, 0), click(1, short, 2), { ...click(1, short, 0), kind: "slide", sound: "slide", end: short.seconds, endFrame: 2 }]) await drawSheets(short, [m], folder());
  assert.deepEqual(pictures(click(1, short, 2), short), { before: 1, on: 2, after: 2 });
  assert.deepEqual(pictures({ kind: "scroll", time: 1, frame: 30, end: 3, endFrame: 90 }, demo()), { before: 29, on: 60, after: 91 });
});
