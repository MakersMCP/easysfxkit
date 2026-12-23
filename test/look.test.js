"use strict";

// The look (lib/look.js): that the time under a picture, given to add, lands on that
// very picture, whatever clock the video has, which pictures it shows and how large,
// and what it tells of as a change. Each picture of the films here has its own number
// in its colors, or stands still but where a test changes it.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { dir, LIB, ffmpeg, probed, withParams } = require("./helpers");
const { gathered } = require("./helpers-moments");
const { numbered, late, moved, uneven, spoiled, levelAt, numberOf, decoded } = require("./helpers-pictures");
const { canvas } = require(path.join(LIB, "draw"));
const { drawLook, chosen, timeText, sudden, layout, placeOfPicture, PAGE, PICTURES, SIDE, TELLS } = require(path.join(LIB, "look"));
const { frameAt, probe } = require(path.join(LIB, "probe"));
const { parseLook, stretchesOf } = require(path.join(LIB, "words"));
const { parse } = require("../skills/easysfxkit/scripts/easysfxkit");

function folder() {
  const at = fs.mkdtempSync(path.join(dir, "look-"));
  return { at, file: (name) => path.join(at, name), scratch: (name) => path.join(at, name), read: (name) => decoded(fs.readFileSync(path.join(at, name))) };
}
// The look `value`, as a call gives it, of a video: what it says, and its pages.
async function looked(info, value = true, moments = []) {
  const run = folder();
  const said = await drawLook(info, stretchesOf(parseLook(value), info), moments, run);
  assert.deepEqual(fs.readdirSync(run.at).sort(), [...said.files].sort());
  return { said, pages: said.files.map((name) => run.read(name)) };
}

// The number each picture of a page shows, read where the larger piece in a corner
// leaves it free: at its two edges and in its middle.
function numbersOn({ px, w }, count, grid) {
  return Array.from({ length: count }, (_, i) => {
    const { x, y } = placeOfPicture(grid, i);
    return numberOf([2, grid.w >> 1, grid.w - 3].map((at) => levelAt(px, w, x + at, y + (grid.h >> 1))));
  });
}
// Whether `text` stands under the picture `i`, in ink or in red.
function captioned({ px, w }, grid, i, text) {
  const { x, y } = placeOfPicture(grid, i);
  return ["#16181d", "#d6321f"].some((color) => {
    const c = canvas(grid.cell, 26, "#f2f4f7");
    c.text(0, 0, text, color, 3);
    for (let row = 0; row < 21; row++) {
      const at = ((y + grid.h + 5 + row) * w + x) * 3;
      if (Buffer.compare(px.subarray(at, at + 140 * 3), c.px.subarray(row * grid.cell * 3, (row * grid.cell + 140) * 3))) return false;
    }
    return true;
  });
}

test("the time under a picture, given to add, lands on that very picture: at 25, 30 and 60 a second, on a clock that starts late, with uneven pictures, and in a stretch far from the start", async () => {
  const films = {
    plain: [await numbered({ frames: 90 }), [true, "1-2"]],
    thirty: [await numbered({ frames: 216, rate: 30 }), [true, "5-6.5"]],
    sixty: [await numbered({ frames: 216, rate: 60 }), [true, "3-3.5"]],
    ntsc: [await numbered({ frames: 120, rate: "30000/1001" }), ["2-3.4"]],
    late: [await late(await numbered({ frames: 60 }), "look-late.mp4"), [true, "0-1"]],
    uneven: [await uneven(await numbered({ frames: 60 }), "look-uneven.mp4"), [true, "0.5-2"]],
    slow: [await numbered({ frames: 216, rate: 6 }), [true, "20-24, 30f-40f"]],
    webm: [await numbered({ frames: 60, name: "look.webm", more: ["-c:v", "libvpx", "-deadline", "realtime", "-b:v", "2M"] }), ["1-2"]],
    transport: [await numbered({ frames: 120, name: "look.ts" }), ["3-4"]],
  };
  for (const [name, [info, looks]] of Object.entries(films)) {
    for (const value of looks) {
      const { said, pages } = await looked(info, value);
      const count = said.pictures.flat().length;
      const grid = layout(Math.min(PAGE, count), info);
      let some = 0;
      for (const [p, times] of said.pictures.entries()) {
        const seen = numbersOn(pages[p], times.length, grid);
        const { moments } = await gathered({ add: times.map((time) => `${time} pop`) }, { info });
        const landed = [...moments].map((m) => m.frame);
        assert.deepEqual(landed, seen, `${name}, ${value}, page ${p + 1}`);
        for (const [i, time] of times.entries()) assert.ok(captioned(pages[p], grid, i, time), `${name}, ${value}: ${time} is not under its picture`);
        some += times.length;
      }
      assert.equal(some, count);
      assert.ok(count >= 11, name);
    }
  }
});

test("a time is told to the millisecond, and to more places only where that would name the picture beside it", () => {
  const info = probed({ seconds: 100, fps: 30 });
  for (let n = 0; n < info.frames; n++) {
    const text = timeText(info, n);
    assert.equal(frameAt(info, Number(text)), n);
    assert.ok(text.length <= 6, text);
  }
  const near = { ...info, frames: 4, times: Float64Array.of(0, 0.5, 0.5006, 0.5012), seconds: 1 };
  for (let n = 0; n < 4; n++) assert.equal(frameAt(near, Number(timeText(near, n))), n);
  assert.deepEqual([1, 2].map((n) => timeText(near, n)), ["0.5", "0.5006"]);
});

test("a look shows every picture of its stretches while there are 48 or fewer, else 48 at even distances, the first and the last of each stretch among them", () => {
  const info = probed({ seconds: 60, fps: 30 });
  const numbers = (value) => chosen(info, stretchesOf(parseLook(value), info));
  assert.deepEqual(numbers("2-2.5"), Array.from({ length: 16 }, (_, i) => 60 + i));
  assert.deepEqual(numbers("2-2.1, 1-1.1"), [30, 31, 32, 33, 60, 61, 62, 63]);
  // One that begins between two pictures begins with the one that is up.
  assert.deepEqual(numbers("2.02-2.05"), [60, 61]);
  assert.equal(numbers("10-11.5667").length, PICTURES);
  const all = numbers(true);
  assert.equal(all.length, PICTURES);
  assert.equal(PICTURES, 48);
  assert.deepEqual([all[0], all[47]], [0, 1799]);
  const steps = all.slice(1).map((n, i) => n - all[i]);
  assert.ok(Math.max(...steps) - Math.min(...steps) <= 2, steps.join());
  const two = numbers("10-20, 40-41");
  assert.equal(two.length, PICTURES);
  assert.ok(two.includes(300) && two.includes(1200));
  assert.ok(two.every((n) => (n >= 300 && n <= 600) || (n >= 1200 && n <= 1230)));
  // As many stretches as a call takes have four pictures each at the least.
  const many = numbers(Array.from({ length: 12 }, (_, i) => `${i + 1}-${i + 1}.5`).join());
  assert.equal(many.length, PICTURES);
  for (let i = 1; i <= 12; i++) {
    const own = many.filter((n) => n >= i * 30 && n <= i * 30 + 15);
    assert.ok(own.length === 4 && own[0] === i * 30 && own[3] === i * 30 + 15, own.join());
  }
  assert.throws(() => parseLook(Array.from({ length: 13 }, (_, i) => `${i}-${i}.5`).join()), { exitCode: 2, message: "--look takes at most 12 stretches of time, as it has 48 pictures for all of them, and was given 13: look at the others in a second look" });
});

test("where the pictures come at uneven distances a look still shows 48 of them, or all there are", () => {
  // As a browser records: a second with ten pictures, then four with none, twelve times.
  const times = [];
  for (let s = 0; s < 60; s += 5) for (let i = 0; i < 10; i++) times.push(s + i / 10);
  const info = { ...probed({ seconds: 60, steady: false }), frames: times.length, times: Float64Array.from(times) };
  assert.equal(chosen(info, stretchesOf(true, info)).length, PICTURES);
  assert.equal(chosen(info, [{ from: 0, to: 60 }], [100, 24, 77]).length, PICTURES);
  assert.equal(chosen({ ...info, frames: 40, times: info.times.slice(0, 40) }, [{ from: 0, to: 30 }]).length, 40);
});

// The same numbers for the same call: a small one of its own.
function dice(seed) {
  let at = seed;
  return () => (at = (at * 1103515245 + 12345) % 2147483648) / 2147483648;
}

test("the pictures that change at once are among those a look shows, the clearest first, as many as there is room for, and the ones before them where the look is a short one", () => {
  const info = probed({ seconds: 100, fps: 30 });
  const rand = dice(7);
  for (let round = 0; round < 400; round++) {
    const long = [2, 4, 20, 100][round % 4];
    const from = Math.floor(rand() * (100 - long));
    const spans = [{ from, to: from + long }];
    const inside = frameAt(info, from + long) - frameAt(info, from);
    // At least 0.2 s apart, as those the look tells of are.
    const told = [];
    for (let n = frameAt(info, from) + 3; n < frameAt(info, from) + inside && told.length < TELLS; n += 7 + Math.floor(rand() * (inside / 12))) told.push(n);
    told.sort(() => rand() - 0.5);
    const numbers = chosen(info, spans, told);
    assert.equal(numbers.length, PICTURES);
    assert.deepEqual(numbers, [...new Set(numbers)].sort((a, b) => a - b));
    const step = long / PICTURES;
    const left = told.filter((n) => !numbers.includes(n));
    if (step <= 0.1) assert.deepEqual(left, [], `${long} s`);
    // One left out lies closer than a forty-eighth of the look to one that is shown.
    for (const n of left) assert.ok(told.some((other) => numbers.includes(other) && Math.abs(info.times[other] - info.times[n]) < step), `${n} of ${long} s`);
    if (step <= 0.05) for (const n of told.slice(0, 20)) assert.ok(numbers.includes(n - 1), `the one before ${n}`);
  }
});

test("stretches as long as the kit, SKILL.md and README.md say show every picture in them, at any rate, and a tenth more can show fewer", async () => {
  const rand = dice(11);
  const { closeMost, FIVE } = require(path.join(LIB, "summary"));
  assert.deepEqual([5, 24, 25, 30, 50, 60, 240].map((fps) => closeMost({ steady: true, fps })), [7.8, 1.6, 1.5, 1.3, 0.7, 0.6, 0.1]);
  assert.deepEqual([closeMost({ steady: true, fps: 1 }), closeMost({ steady: false, fps: 30 }), FIVE], [39, null, 5]);
  const all = (info, spans) => new Set(chosen(info, spans)).size === new Set(spans.flatMap(({ from, to }) => info.times.reduce((some, t, n) => (n >= frameAt(info, from) && n <= frameAt(info, to) ? [...some, n] : some), []))).size;
  for (const fps of [24, 25, 30, 60]) {
    const info = probed({ seconds: 20, fps });
    const some = (long, count) => {
      const parts = Array.from({ length: count }, () => 0.05 + rand());
      const sum = parts.reduce((a, b) => a + b, 0);
      return parts.map((part, i) => {
        const from = Math.round((i * 4 + rand() * 2) * 1000) / 1000;
        return `${from}-${Math.floor((from + (part / sum) * long) * 1000) / 1000}`;
      });
    };
    let fewer = 0;
    for (let round = 0; round < 120; round++) {
      const long = closeMost(info);
      const text = some(long, 1 + (round % FIVE)).filter((one) => new Set(one.split("-")).size === 2);
      assert.ok(all(info, stretchesOf(parseLook(text.join()), info)), `${fps}: ${text}`);
      fewer += !all(info, stretchesOf(parseLook(some(long + 0.4, FIVE).join()), info));
    }
    assert.ok(fewer > 0, String(fps));
  }
  const read = (name) => fs.readFileSync(path.join(__dirname, name), "utf8");
  assert.match(read("../skills/easysfxkit/SKILL.md"), /at 30 a second give 1\.3 s at the most for all stretches together, in five of them at the most/);
  assert.match(read("../README.md"), /at 30 a second that is sure for 1\.3 seconds together, in five stretches at the most/);
});

test("a page has 12 pictures at most and is never larger than 1568 points, whatever form the video has, and its times have room", async () => {
  assert.deepEqual([PAGE, SIDE], [12, 1568]);
  for (const [width, height] of [[1920, 1080], [1080, 1920], [1080, 1080], [4096, 100], [100, 4096], [16, 16], [3840, 2160]]) {
    for (let count = 1; count <= PAGE; count++) {
      const grid = layout(count, { width, height });
      const last = placeOfPicture(grid, count - 1);
      const right = placeOfPicture(grid, Math.min(count, grid.cols) - 1).x + grid.cell;
      assert.ok(right <= SIDE && last.y + grid.h + 29 <= SIDE, `${count} of ${width} by ${height}`);
      assert.ok(grid.cell >= 150 && grid.w >= 1 && grid.h >= 1);
    }
  }
  // As large as the page lets them be.
  assert.ok(layout(12, { width: 1920, height: 1080 }).w >= 500);
  for (const [w, h] of [[162, 96], [96, 162], [402, 48]]) {
    const { said, pages } = await looked(await numbered({ frames: 60, w, h }));
    assert.deepEqual(said.pictures.map((times) => times.length), [12, 12, 12, 12]);
    assert.equal(said.count, 60);
    assert.equal(said.every, false);
    for (const page of pages) assert.ok(page.w <= SIDE && page.h <= SIDE, `${page.w} by ${page.h}`);
  }
});

test("a change is told where the picture changes at once after it stood still for 0.2 s: not as the video begins, not in what goes on moving, and of two at once the first", () => {
  const info = probed({ seconds: 10, fps: 30 });
  const shares = (some) => Object.assign(new Float64Array(info.frames), some);
  const all = Array.from({ length: info.frames }, (_, n) => n);
  const told = (some, numbers = all) => sudden(info, shares(some), numbers).map(({ n }) => n);
  assert.deepEqual(told({}), []);
  assert.deepEqual(told({ 60: 0.01, 120: 0.5 }), [60, 120]);
  assert.deepEqual(told({ 3: 0.5 }), []);
  assert.deepEqual(told({ 6: 0.5 }), [6]);
  // Something small, as a caret, hides no button, and something as large does.
  assert.deepEqual(told({ 58: 0.0001, 60: 0.01 }), [58]);
  assert.deepEqual(told({ 50: 0.0001, 55: 0.0001, 60: 0.01 }), [50, 60]);
  assert.deepEqual(told({ 50: 0.01, 55: 0.01, 60: 0.01 }), [50]);
  assert.deepEqual(told(Object.fromEntries(all.map((n) => [n, 0.3]))), []);
  // The press, and what it does three pictures later, which is larger.
  assert.deepEqual(sudden(info, shares({ 60: 0.001, 63: 0.4 }), all), [{ n: 60, size: 0.4 }]);
  // Of a stretch, its own alone.
  assert.deepEqual(told({ 60: 0.01, 120: 0.5 }, all.slice(100, 130)), [120]);
});

// A grey film with a square that grows darker from some pictures on: [number, side].
async function still(name, { frames = 120, rate = 30, steps = [], w = 640, h = 360 } = {}) {
  const raw = path.join(dir, `${name}.gray`);
  const picture = Buffer.alloc(w * h, 230);
  const all = [];
  let v = 200;
  for (let n = 0; n < frames; n++) {
    for (const [at, side, value] of steps) {
      if (at !== n) continue;
      v -= 30;
      for (let y = 100; y < 100 + side; y++) picture.fill(value === undefined ? v : value, y * w + 60, y * w + 60 + side);
    }
    all.push(Buffer.from(picture));
  }
  fs.writeFileSync(raw, Buffer.concat(all));
  const file = path.join(dir, `${name}.mp4`);
  ffmpeg(["-f", "rawvideo", "-pix_fmt", "gray", "-s", `${w}x${h}`, "-r", String(rate), "-i", raw, "-c:v", "mpeg4", "-q:v", "2", "-g", "50", file]);
  fs.unlinkSync(raw);
  return probe(file, { sound: false });
}
const isRed = (px, w, x, y) => [0, 1, 2].every((i) => px[(y * w + x) * 3 + i] === [0xd6, 0x32, 0x1f][i]);

test("a small change is told at its very picture, has a red frame around it and stands larger in the corner; in a film that stands still nothing is told or framed", async () => {
  const info = await still("still-button", { steps: [[60, 24], [100, 60]] });
  const { said, pages } = await looked(info, "1.9-2.1");
  assert.deepEqual(said.changes.map(({ time }) => time), ["2"]);
  assert.ok(Math.abs(said.changes[0].share - (24 * 24) / (640 * 360)) < 0.001, String(said.changes[0].share));
  assert.deepEqual(said.pictures, [["1.9", "1.933", "1.967", "2", "2.033", "2.067", "2.1"]]);
  const grid = layout(7, info);
  const k = grid.w / 640;
  const [{ px, w }] = pages;
  const framed = said.pictures[0].map((_, i) => {
    const { x, y } = placeOfPicture(grid, i);
    let red = 0;
    for (let row = y; row < y + grid.h; row++) for (let col = x; col < x + grid.w; col++) red += isRed(px, w, col, row);
    return red > 0;
  });
  assert.deepEqual(framed, [false, false, false, true, false, false, false]);
  // The larger piece, in the corner far from the square: more dark points than the square.
  const { x, y } = placeOfPicture(grid, 3);
  let dark = 0;
  for (let row = y + (grid.h >> 1); row < y + grid.h; row++) for (let col = x + (grid.w >> 1); col < x + grid.w; col++) dark += levelAt(px, w, col, row) < 185 && !isRed(px, w, col, row);
  assert.ok(dark > (24 * k) ** 2 * 2, `${dark} points of ${(24 * k) ** 2}`);

  const whole = await looked(info);
  assert.deepEqual(whole.said.changes.map(({ time }) => time), ["2", "3.333"]);
  assert.equal(whole.said.still, false);
  const never = await looked(await still("still-never"));
  assert.deepEqual([never.said.changes, never.said.clear, never.said.still], [[], 0, true]);
});

test("the first picture of a stretch is held against the one before it, which is not shown", async () => {
  const info = await still("still-first", { steps: [[60, 24]] });
  const { said, pages } = await looked(info, "2-2.1");
  assert.deepEqual([said.pictures, said.changes.length], [[["2", "2.033", "2.067", "2.1"]], 1]);
  const { x, y } = placeOfPicture(layout(4, info), 0);
  let red = 0;
  for (let row = y; row < y + 200; row++) for (let col = x; col < x + 200; col++) red += isRed(pages[0].px, pages[0].w, col, row);
  assert.ok(red > 0);
});

test("a look tells of 40 changes at most, the largest in the order of time, and of how many there are", async () => {
  const steps = Array.from({ length: 50 }, (_, i) => [10 + i * 8, i % 5 ? 60 : 10, i % 2 ? 230 : 120]);
  const info = await still("still-many", { frames: 420, w: 320, h: 180, steps });
  const { said } = await looked(info);
  assert.equal(TELLS, 40);
  assert.equal(said.changes.length, 40);
  assert.ok(said.clear > 40, String(said.clear));
  const times = said.changes.map(({ time }) => Number(time));
  assert.deepEqual(times, [...times].sort((a, b) => a - b));
});

test("where ffmpeg gives fewer pictures than the video lists, one that is missing says so, and the changes of the others are told", async () => {
  const info = await numbered({ frames: 216 });
  // A picture whose time in the list is not the one it has in the file.
  const wrong = { ...info, times: Float64Array.from(info.times, (t, i) => (i === 105 ? t + 0.013 : t)) };
  const { said, pages } = await looked(wrong, "4-4.4");
  assert.deepEqual(said.notes, ["ffmpeg gives no picture for 1 of the 11 that this video lists there, the first at 4.213 s, as where a file is damaged: one that is missing says so, and how much changes is told from each that came to the next"]);
  assert.deepEqual([said.changes, said.still, said.pictures[0].length], [[], false, 11]);
  const seen = numbersOn(pages[0], 11, layout(11, wrong));
  assert.deepEqual([...seen.slice(0, 5), ...seen.slice(6)], [100, 101, 102, 103, 104, 106, 107, 108, 109, 110]);
  // Paper where picture 105 would be, with its time.
  const at = placeOfPicture(layout(11, wrong), 5);
  assert.deepEqual([...pages[0].px.subarray(((at.y + 60) * pages[0].w + at.x + 60) * 3).subarray(0, 3)], [255, 255, 255]);
  assert.ok(captioned(pages[0], layout(11, wrong), 5, "4.213"));
});

test("one damaged place in a video takes none of its other pictures and changes from a look, and a video of which nothing can be read says that", { timeout: 240000 }, async () => {
  const steps = [[60, 24], [200, 60], [300, 24, 90]];
  const file = await still("whole-steps", { frames: 400, steps });
  const info = await spoiled(file, [120], "still-spoiled.mp4");
  const { said, pages } = await looked(info);
  assert.deepEqual(said.notes, ["ffmpeg gives no picture for 1 of the 400 that this video lists, the first at 4 s, as where a file is damaged: one that is missing says so, and how much changes is told from each that came to the next"]);
  // ffmpeg fills what a damaged picture did not say, so more may be told right after it.
  const times = said.changes.map(({ time }) => time);
  for (const time of ["2", "6.667", "10"]) assert.ok(times.includes(time), times.join());
  assert.ok(times.length <= 5, times.join());
  const grid = layout(PAGE, info);
  const empty = said.pictures.flatMap((some, p) => some.filter((_, i) => {
    const { x, y } = placeOfPicture(grid, i);
    return levelAt(pages[p].px, pages[p].w, x + grid.w - 9, y + 9) === 255;
  }));
  assert.ok(empty.every((time) => time === "4"), empty.join());

  // A list whose times are not those of the file at all.
  const none = { ...file, times: file.times.map((t) => t + 0.013) };
  const nothing = (await looked(none, "1.013-1.513")).said;
  assert.deepEqual([nothing.changes, nothing.still, nothing.notes], [null, false, ["ffmpeg gives none of the 16 pictures that this video lists there, as where a file is damaged, so nothing is told of what changes"]]);
});

test("every change a look tells of stands under a picture where there is room, and the look says how many do", async () => {
  // A long still film: a change between two of 48 even steps was told and not shown.
  const steps = [[47, 24], [211, 24, 90], [333, 60], [334, 60, 60], [352, 60, 100], [500, 24]];
  const { said } = await looked(await still("still-shown", { frames: 600, steps }));
  const shown = said.pictures.flat();
  assert.equal(shown.length, PICTURES);
  assert.deepEqual(said.changes.map(({ time }) => time), ["1.567", "7.033", "11.1", "11.733", "16.667"]);
  for (const { time } of said.changes) assert.ok(shown.includes(time), time);
  assert.equal(said.among, 5);
});

test("the moments the call has stand by their numbers beside the times of their pictures", async () => {
  const info = await numbered({ frames: 60 });
  const { moments } = await gathered({ add: ["1.2 click"] }, { info });
  const plain = await looked(info, "1-1.4");
  const marked = await looked(info, "1-1.4", moments);
  const grid = layout(11, info);
  const strips = [plain, marked].map(({ pages: [{ px, w }] }) =>
    Array.from({ length: 11 }, (_, i) => {
      const { x, y } = placeOfPicture(grid, i);
      return Buffer.concat(Array.from({ length: 20 }, (_, row) => px.subarray(((y + grid.h + 5 + row) * w + x) * 3, ((y + grid.h + 5 + row) * w + x + grid.w) * 3)));
    })
  );
  assert.deepEqual(strips[0].map((one, i) => one.equals(strips[1][i])), [true, true, true, true, true, false, true, true, true, true, true]);
});

test("the stretches of a call are put in order, those that touch are one, one past the end stops there, and one that starts there is refused", () => {
  const info = probed({ seconds: 10, fps: 25 });
  const of = (value) => stretchesOf(parseLook(value), info);
  assert.deepEqual(of(true), [{ from: 0, to: 10 }]);
  assert.deepEqual(of("5-6, 1-2, 1.5-3, 50f-4"), [{ from: 1, to: 4 }, { from: 5, to: 6 }]);
  assert.deepEqual(of("9-0:30"), [{ from: 9, to: 10 }]);
  // One time is a stretch around it, and a list of texts is the text with commas.
  assert.deepEqual(of("4"), [{ from: 3.7, to: 4.2 }]);
  assert.deepEqual(of("0.1, 9.9, 100f"), [{ from: 0, to: 0.3 }, { from: 3.7, to: 4.2 }, { from: 9.6, to: 10 }]);
  assert.deepEqual(of(["5-6", "1-2, 1.5-3"]), of("5-6, 1-2, 1.5-3"));
  for (const wrong of ["", [], ["1-2", ""], ["1-2", 3], [["1-2"]], "1-2,", "1 to 2", "1\u20132"]) assert.throws(() => of(wrong), { exitCode: 2, message: /^--look takes true for the whole video, or stretches of time/ }, JSON.stringify(wrong));
  assert.throws(() => of("10"), { exitCode: 2, message: /^--look .*10/ });
  assert.throws(() => of("10-11"), { exitCode: 2, message: /^--look .*10/ });
  assert.throws(() => of("2-30f"), { exitCode: 2, message: "--look ends a stretch where it starts, or before, at 2 s" });
});

test("on the command line --look alone is the whole video, before it or after it, and --look with stretches those; a word after it that is no time is the video", () => {
  const of = (...argv) => {
    const { video, look } = parse(argv);
    return [video, look];
  };
  const some = [{ from: { seconds: 12.3 }, to: { seconds: 14 } }];
  assert.deepEqual(of("a.mp4", "--look"), ["a.mp4", true]);
  assert.deepEqual(of("--look", "a.mp4"), ["a.mp4", true]);
  assert.deepEqual(of("--look", "2-3.mp4"), ["2-3.mp4", true]);
  assert.deepEqual(of("a.mp4", "--look", "12.3-14"), ["a.mp4", some]);
  assert.deepEqual(of("a.mp4", "--look=12.3-14"), ["a.mp4", some]);
  assert.deepEqual(of("--look", "12.3-14", "a.mp4"), ["a.mp4", some]);
  assert.deepEqual(of("a.mp4", "--look", "12.3"), ["a.mp4", [{ at: { seconds: 12.3 } }]]);
  assert.deepEqual(of("--look", "12.3, 14", "a.mp4"), ["a.mp4", [{ at: { seconds: 12.3 } }, { at: { seconds: 14 } }]]);
  assert.throws(() => of("a.mp4", "--look="), { exitCode: 2, message: /^--look= needs stretches of time after it, such as 12\.3-14; --look alone looks at the whole video$/ });
  assert.throws(() => of("a.mp4", "--find"), { exitCode: 2, message: "Unknown option: --find" });
});

test("a video alone: the run says how to look, the look gives times that sound where they are given, and look closer; with a list true draws its sheet, and stretches their pictures", async () => {
  const home = fs.mkdtempSync(path.join(dir, "whole-"));
  const { file } = await still("still-whole", { frames: 150, steps: [[60, 24], [100, 60]] });
  fs.copyFileSync(file, path.join(home, "demo.mp4"));
  const run = (params) => withParams(params, { cwd: home });
  const offered = (text) => [...text.matchAll(/\{"video": .*?\}(?=$|\n|, )/gm)].map(([json]) => json);
  const first = run({ video: "demo.mp4" });
  assert.equal(first.status, 2);
  const [look] = offered(first.stderr);
  assert.deepEqual(JSON.parse(look), { video: "demo.mp4", look: true });
  const whole = run(look);
  assert.equal(whole.status, 0, whole.stderr);
  assert.match(whole.stdout, /^Saved in easysfxkit-demo\.look\nA look at demo\.mp4, with no video and no sound written\. It shows 48 of the 150 pictures of its 5\.00 s, spread over all of it, every change named below among them, each with its time as add takes it\.\n/);
  assert.match(whole.stdout, /\nAt 2 times much more of the picture changes at once than in the 0\.2 s before: 2 s \(0\.3%\), 3\.333 s \(1\.6%\)\.\n/);
  assert.match(whole.stdout, /Each may be a click, a key, a cut, an animation or a pointer that starts to move, and a press can lie up to 0\.3 s before it: look before you put a sound on it\./);
  assert.match(whole.stdout, /\nTo put sounds on what you saw, give the times under those pictures, as here if the one at 2 s is a click, \{/);
  assert.deepEqual(fs.readdirSync(path.join(home, "easysfxkit-demo.look")).sort(), ["SOUNDS.md", "look-1.png", "look-2.png", "look-3.png", "look-4.png", "moments.json"]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, "easysfxkit-demo.look/moments.json"), "utf8")).moments, []);
  const [closer, add] = offered(whole.stdout);
  assert.deepEqual(JSON.parse(closer), { video: "demo.mp4", look: "1.7-2.2, 3.03-3.53" });
  const close = run(closer);
  assert.equal(close.status, 0, close.stderr);
  assert.match(close.stdout, /It shows every one of the 32 pictures of 1\.7 to 2\.2 and 3\.03 to 3\.53 s/);
  // The pages of the look before are gone with it.
  assert.deepEqual(fs.readdirSync(path.join(home, "easysfxkit-demo.look")).sort(), ["SOUNDS.md", "look-1.png", "look-2.png", "look-3.png", "moments.json"]);
  const page = fs.readFileSync(path.join(home, "easysfxkit-demo.look/SOUNDS.md"), "utf8");
  assert.match(page, /^# A look at demo\.mp4\n/);
  assert.match(page, /`look-1\.png`: 1\.7, 1\.733, /);
  const made = run(add);
  assert.equal(made.status, 0, made.stderr);
  const [moment] = JSON.parse(fs.readFileSync(path.join(home, "easysfxkit-demo/moments.json"), "utf8")).moments;
  assert.equal(moment.kind, "click");
  assert.match(add, new RegExp(`"add": \\["${Number(moment.time.toFixed(3))} click"\\]`));

  const json = run({ video: "demo.mp4", look: "1.9-2.1", json: true });
  const said = JSON.parse(json.stdout);
  // Every picture is shown and there is no moment yet: what comes next is in them.
  assert.equal(said.next, null);
  assert.deepEqual([said.look, said.pictures, said.changes.map(({ time }) => time)], [true, [["1.9", "1.933", "1.967", "2", "2.033", "2.067", "2.1"]], [2]]);
  assert.deepEqual(fs.readdirSync(path.join(home, "easysfxkit-demo.look")).sort(), ["SOUNDS.md", "look-1.png", "moments.json"]);

  const list = { video: "demo.mp4", moments: "easysfxkit-demo/moments.json" };
  assert.equal(run({ ...list, look: true, out: "sheet" }).status, 0);
  assert.deepEqual(fs.readdirSync(path.join(home, "sheet")).sort(), ["SOUNDS.md", "moments.json", "sheet-1.png"]);
  const both = run({ ...list, look: "1-2", out: "both" });
  assert.equal(both.status, 0, both.stderr);
  assert.deepEqual(fs.readdirSync(path.join(home, "both")).sort(), ["SOUNDS.md", "look-1.png", "look-2.png", "look-3.png", "moments.json"]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, "both/moments.json"), "utf8")).moments.length, 1);
});

test("a look with no change offers the middle of its own stretches to look closer, one picture has its time, a picture that was up before its stretch is said to be, and no example says that something is a click", async () => {
  const home = fs.mkdtempSync(path.join(dir, "words-"));
  const { file } = await still("still-words", { frames: 600 });
  fs.copyFileSync(file, path.join(home, "demo.mp4"));
  const said = (look, name = "demo.mp4") => {
    const run = withParams({ video: name, look }, { cwd: home });
    assert.equal(run.status, 0, run.stderr);
    return run.stdout;
  };
  const closer = (text) => JSON.parse(/as here in the middle, (\{.*\})/.exec(text)[1]).look;
  assert.equal(closer(said(true)), "10-10.4");
  assert.match(said("1-3, 14-18"), /\nThe picture does not change there\.\n/);
  assert.equal(closer(said("1-3, 14-18")), "15-15.4");
  assert.equal(closer(said("2-12")), "7-7.4");
  const one = said("2-2.01");
  assert.match(one, /It shows the one picture of 2 to 2\.01 s, with its time as add takes it\.\n/);
  assert.match(one, /, give the times under those pictures, as here if the one at 2 s is a click, /);
  // A picture that stays for a second.
  const slow = path.join(home, "slow.mp4");
  moved(file, "gte(N,40)*15360", slow);
  assert.match(said("2-2.2", "slow.mp4"), /, with its time as add takes it\. The picture that is up at 2 s came at 1\.3 s, and that is the time under it\.\n/);
});

test("README.md and SKILL.md say what a look says of itself, and show times of none of the videos it was tried on", () => {
  const read = (name) => fs.readFileSync(path.join(__dirname, name), "utf8");
  for (const text of [read("../README.md"), read("../skills/easysfxkit/SKILL.md")]) {
    assert.match(text, /much more of the picture changes at once/);
    assert.match(text, /can lie up to 0\.3 s(econds)? before (it|such a change)/);
    assert.match(text, /red under their pictures and on the strip/);
    assert.doesNotMatch(text, /after it stood still|spread evenly/);
    for (const time of ["7.867", "7.6-8.1", "11-11.5", "11.3 click", "13.95-15.53", "14.033"]) assert.ok(!text.includes(time), time);
  }
});
