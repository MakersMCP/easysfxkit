"use strict";

// The look: pages of pictures of the video, each with its time as `add` takes it,
// under a strip of time that shows how much the picture changes from one picture
// to the next. It is how an assistant that has a video and no times gets them. What
// it tells is a change of the picture: whether that is a click, a key, a cut or an
// animation is for the one who looks at it.

const fs = require("node:fs");
const path = require("node:path");
const { opening, run: ffmpeg } = require("./audio");
const { breathe } = require("./breathe");
const { canvas, drawable, png } = require("./draw");
const { NEW, LOOKS } = require("./out");
const { frameAt, fpsText } = require("./probe");
const sheet = require("./sheet");
const { readPictures, groupsOf, signed, seekTo, readSize, changedPart, clockOf, NEAR, PIC, COLOR, INK, SOFT, LINE, PAPER, BACK, PAD } = sheet;

// The most pictures of a look and of a page.
const PAGE = 12;
const PICTURES = LOOKS * PAGE;
// The longer side of a page, in points: an assistant is shown a larger picture
// made smaller.
const SIDE = 1568;

// ─── which pictures ────────────────────────────────────────────────────────

// How far apart in time pictures are at the most that are looked at one by one, in
// seconds: a picture is held against the one shown before it where that is no longer
// ago than this.
const NEAREST = 0.1;

// The pictures of some stretches, by their numbers, one that is up as a stretch begins
// among them.
const within = (info, spans) => [...new Set(spans.flatMap(({ from, to }) => range(frameAt(info, from), frameAt(info, to))))].sort((a, b) => a - b);

// The pictures a look shows, by their numbers: every one of its stretches where they
// fit. Else the first and the last of each, those in `told`, the pictures that change
// at once, the clearest first, and others between them, so far apart in time from each
// other as they can be. Pictures close together have the one before each change too, to
// see what it changed; those of a long stretch show one change in each forty-eighth of
// it, so that the rest is still seen.
function chosen(info, spans, told = []) {
  const all = within(info, spans);
  if (all.length <= PICTURES) return all;
  const some = new Set(spans.flatMap(({ from, to }) => [frameAt(info, from), frameAt(info, to)]));
  const take = (n) => some.size < PICTURES && some.add(n);
  const step = spans.reduce((sum, { from, to }) => sum + to - from, 0) / PICTURES;
  const close = step <= NEAREST;
  const taken = [];
  for (const n of told) {
    if (!close && taken.some((one) => Math.abs(info.times[one] - info.times[n]) < step)) continue;
    taken.push(n);
    take(n);
  }
  const inside = new Set(all);
  if (close) for (const n of told) if (inside.has(n - 1)) take(n - 1);
  return filled(info, inside, some);
}

// Adds to `some` of the pictures `inside` the stretches as many as a look has room for,
// each time in the gap where they would be the farthest apart.
function filled(info, inside, some) {
  const at = [...some].sort((a, b) => a - b);
  const gaps = at.slice(1).map((to, i) => ({ from: at[i], to, more: 0 })).filter(({ from, to }) => to - from > 1 && inside.has(from + 1));
  const apart = ({ from, to, more }) => (to - from - 1 > more ? (info.times[to] - info.times[from]) / (more + 1) : 0);
  for (let left = PICTURES - some.size; left > 0; left--) {
    const widest = gaps.reduce((best, gap) => (!best || apart(gap) > apart(best) ? gap : best), null);
    if (!widest || !apart(widest)) break;
    widest.more++;
  }
  for (const { from, to, more } of gaps) {
    let last = from;
    for (let i = 1; i <= more; i++) {
      const n = frameAt(info, info.times[from] + ((info.times[to] - info.times[from]) * i) / (more + 1));
      // One after another, and room for those that come yet.
      last = Math.min(Math.max(n, last + 1), to - 1 - (more - i));
      some.add(last);
    }
  }
  return [...some].sort((a, b) => a - b);
}
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

// The time of a picture as `add` takes it: to the millisecond, and to more places
// only where that would name the picture beside it.
function timeText(info, n) {
  const t = info.times[n];
  for (let places = 3; places < 6; places++) {
    const text = String(Number(t.toFixed(places)));
    if (frameAt(info, Number(text)) === n) return text;
  }
  return String(t);
}

// ─── how much changes ──────────────────────────────────────────────────────

// Changes are looked for in grey pictures this wide or high, whichever is more: a
// typed letter is still about one point there, and ten minutes are read through
// while the pictures come.
const SMALL = 320;
const greySize = ({ width, height }) => {
  const k = Math.min(1, SMALL / Math.max(width, height));
  return { w: Math.max(2, Math.round(width * k)), h: Math.max(2, Math.round(height * k)) };
};
// How far, of 255, a point has to move to count as changed: what the coding of a
// picture that stands still stays under (the same as CHANGED in sheet.js).
const MOVED = 7;
// How long little has to have changed before it, in seconds: less than people rest the
// pointer before they press, and more than there is between two typed letters.
const STILL = 0.2;
// Little enough: nothing in that time changed a tenth as much as this does. So a
// caret or a small animation somewhere does not hide a button, and a page that answers
// a press with a small change first is told at the large one that follows.
const TIMES = 10;
// The most a look tells of.
const TELLS = 40;

// How many points of two grey pictures differ.
function moved(a, b) {
  let n = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    if (d >= MOVED || d <= -MOVED) n++;
  }
  return n;
}

// The pictures, of those with `numbers`, that change at once and much more than any in
// the 0.2 s before them, by `share`, how much of each differs from the one before:
// { n, size }. Of two within that time the first alone is told, as a press comes before
// what it does to the page, and `size` is the larger of the two.
function sudden(info, share, numbers) {
  const found = [];
  for (const n of numbers) {
    // One that ffmpeg did not give has no share, and neither has the first.
    if (!(share[n] > 0)) continue;
    // As a video begins nothing has stood still yet.
    if (!(info.times[n] >= STILL)) continue;
    let before = 0;
    for (let i = n - 1; i > 0 && info.times[i] > info.times[n] - STILL; i--) before = Math.max(before, share[i] || 0);
    if (!(before * TIMES <= share[n])) continue;
    const last = found[found.length - 1];
    if (last && info.times[n] - info.times[last.n] < STILL) last.size = Math.max(last.size, share[n]);
    else found.push({ n, size: share[n] });
  }
  return found;
}

// ─── reading ───────────────────────────────────────────────────────────────

// Reads the stretch of the video from the first of `numbers` to the last in one call
// of ffmpeg, which starts as `start` says (seekTo() in sheet.js): every picture small and
// grey to `grey(picture, number)`, with -1 for one the video does not list.
async function readStretch(info, numbers, start, grey, run) {
  const [first, last] = [numbers[0], numbers[numbers.length - 1]];
  // Where reading starts far before the first, pictures on the way are a sign that
  // ffmpeg is at work (signed() in sheet.js).
  const signs = signed(info, [first], start.length ? undefined : 0).slice(0, -1);
  const size = greySize(info);
  const end = sheet.endOf(info, last);
  const picked = [`gte(t\\,${(clockOf(info, first) - NEAR).toFixed(6)})`, ...(signs.length ? [sheet.those(signs.map((n) => clockOf(info, n)))] : [])].join("+");
  const list = run.scratch("look.times");
  // Which picture each is, ffmpeg says as it ends, so what is asked of two that follow
  // each other is asked here, by their places.
  let read = 0;
  const each = sheet.pieces(size.w * size.h, (picture) => grey(picture, read++));
  await ffmpeg([...sheet.LENIENT, ...info.turn, ...start, ...opening(info.file).input, ...sheet.written(picked, end, size, "gray"), "pipe:1", ...sheet.timed(picked, end, path.basename(list))], null, { each, cwd: path.dirname(list) });
  const came = sheet.cameIn(info, list);
  return came.length === read ? came : [];
}

// How much of each picture of the stretches differs from the one that ffmpeg gave before
// it, from 0 to 1, by its number, 0 for the video's first, or NaN where ffmpeg gave none.
async function changesIn(info, spans, run) {
  // With what came before each stretch, to know how much changed there.
  const needed = [...new Set(spans.flatMap(({ from, to }) => range(Math.max(0, frameAt(info, Math.max(0, from - STILL)) - 1), frameAt(info, to))))].sort((a, b) => a - b);
  const { w, h } = greySize(info);
  const share = new Float64Array(info.frames).fill(NaN);
  for (const numbers of groupsOf(info, needed)) {
    // Once more from the video's start where not all came from a place in the middle.
    for (const start of [seekTo(info, numbers[0]), []]) {
      const before = Buffer.alloc(w * h);
      const differs = [];
      const grey = (picture, place) => {
        differs.push(place ? moved(picture, before) / (w * h) : 0);
        picture.copy(before);
      };
      const came = await readStretch(info, numbers, start, grey, run);
      came.forEach((n, i) => {
        if (n >= numbers[0]) share[n] = n > numbers[0] ? differs[i] : 0;
      });
      // An MPEG-PS can list two pictures at one time, and one comes.
      for (const n of numbers) if (!(share[n] >= 0) && n && info.times[n] - info.times[n - 1] < NEAR) share[n] = 0;
      if (!start.length || range(numbers[0], numbers[numbers.length - 1]).every((n) => share[n] >= 0)) break;
    }
  }
  return share;
}

// ─── drawing ───────────────────────────────────────────────────────────────

const GAP = 10;
// The line with a picture's time under it, and the room of the longest one.
const CAPTION = 29;
const TIME = 150;
const STRIP = { y: 58, h: 108 };
const TOP = STRIP.y + STRIP.h + 12;
const MARK = "#d6321f";

// How the pictures of a page of `count` stand, as large as the page lets them be.
function layout(count, info) {
  let best = null;
  for (let cols = 1; cols <= count; cols++) {
    const rows = Math.ceil(count / cols);
    const wide = Math.floor((SIDE - 2 * PAD - (cols - 1) * GAP) / cols);
    const high = Math.floor((SIDE - TOP - PAD - (rows - 1) * GAP) / rows) - CAPTION;
    if (cols > 1 && wide < TIME) break;
    const k = Math.min(wide / info.width, high / info.height);
    const w = Math.max(1, Math.round(info.width * k));
    if (!best || w > best.w) best = { cols, w, h: Math.max(1, Math.round(info.height * k)), cell: Math.max(w, TIME) };
  }
  return best;
}
// Where the picture `i` of a page stands.
const placeOfPicture = ({ cols, h, cell }, i) => ({ x: PAD + (i % cols) * (cell + GAP), y: TOP + Math.floor(i / cols) * (h + CAPTION + GAP) });

// The strip: the stretches side by side on one scale of time, and in them for each
// moment how much of the picture changed, on a scale where each line is a hundred
// times the one below, as a letter is a ten thousandth of what a cut is. `page` is
// the first and the last picture this page shows.
const DECADES = 5;
function strip(c, info, spans, { share, clear }, page) {
  const { y, h } = STRIP;
  const [left, right, top, foot] = [PAD + 74, c.width - PAD - 34, y + 12, y + h - 22];
  c.rect(PAD, y, c.width - 2 * PAD, h, PAPER);
  const long = spans.reduce((sum, { from, to }) => sum + to - from, 0);
  const apart = Math.min(14, (right - left) / 4 / spans.length);
  const scale = (right - left - apart * (spans.length - 1)) / long;
  let x = left;
  const parts = spans.map((span) => {
    const part = { ...span, x };
    x += (span.to - span.from) * scale + apart;
    return part;
  });
  const height = (one) => Math.max(2, Math.round((foot - top) * Math.min(1, 1 + Math.log10(one) / DECADES)));
  // This page's part, where there are others.
  if (page) {
    for (const part of parts) {
      const [from, to] = [Math.max(part.from, info.times[page[0]]), Math.min(part.to, info.times[page[1]])];
      if (to >= from) c.rect(part.x + (from - part.from) * scale - 2, y + 1, (to - from) * scale + 4, foot - y, "#dfe8f8");
    }
  }
  for (const [part, text] of [[1, "100%"], [0.01, "1%"], [0.0001, "0.01%"]]) {
    const line = foot - (part === 1 ? foot - top : height(part));
    c.text(left - 10 - c.textWidth(text), line - 6, text, SOFT);
    for (const { x, from, to } of parts) c.rect(x, line, (to - from) * scale, 1, LINE);
  }
  // Labels at round times where there is room, and where a stretch begins.
  const step = [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 30, 60, 120].find((s) => scale * s >= 90) || 300;
  let free = 0;
  const label = (t, at) => {
    const text = String(Number(t.toFixed(3)));
    const start = Math.min(at - c.textWidth(text) / 2, c.width - PAD - c.textWidth(text) - 2);
    if (start < free) return;
    c.rect(at, foot, 1, 5, SOFT);
    c.text(start, foot + 7, text, SOFT);
    free = start + c.textWidth(text) + 14;
  };
  for (const { x, from, to } of parts) {
    c.rect(x, foot, Math.max(1, (to - from) * scale), 1, SOFT);
    if (from > 0 || spans.length > 1) label(from, x);
    for (let i = Math.ceil(from / step - 1e-6); i * step <= to + 1e-6; i++) label(i * step, x + (i * step - from) * scale);
  }
  if (!share) return void c.text(left + 10, top + 8, "how much changes was not measured", SOFT);
  const most = new Map();
  for (const { x, from, to } of parts) {
    for (let n = frameAt(info, from); n < info.frames && info.times[n] <= to; n++) {
      const at = Math.round(x + (Math.max(from, info.times[n]) - from) * scale);
      if (share[n] > (most.get(at) || 0)) most.set(at, share[n]);
    }
    for (const n of clear) if (info.times[n] >= from && info.times[n] <= to) c.rect(Math.round(x + (info.times[n] - from) * scale) - 1, y + 2, 3, 8, MARK);
  }
  const wide = Math.max(1, Math.min(4, Math.round((0.7 * scale) / info.fps)));
  for (const [at, one] of most) c.rect(at, foot - height(one), wide, height(one), INK);
  if (!most.size) c.text(left + 10, top + 8, "nothing changes from one picture to the next", SOFT);
}

// How wide a piece that is shown larger is, as a part of its picture.
const INSET = { wide: 0.42, upright: 0.62 };

// One picture, `shown`, with its time under it, in red where the picture changes at
// once. Where there is one to hold it against, `last`, the part in which the two differ the
// most has a frame around it and stands larger in the corner that is farthest from
// it: a button that is pressed is a shade darker and a few points high in here.
function picture(c, { x, y }, { w, h }, info, n, { shown, last, clear, moments }) {
  const size = readSize(info);
  const k = w / size.w;
  c.rect(x - 1, y - 1, w + 2, h + 2, "#c3c9d3");
  if (!shown) c.rect(x, y, w, h, PAPER), c.text(x + 10, y + 10, "no picture", SOFT);
  else {
    c.image(x, y, w, h, sheet.shrink(shown, size, { x: 0, y: 0, ...size }, w, h));
    const box = last && changedPart(last, shown, size);
    if (box) {
      sheet.outline(c, Math.round(x + box.x * k) - 2, Math.round(y + box.y * k) - 2, Math.round(box.w * k) + 4, Math.round(box.h * k) + 4, MARK);
      const wide = Math.round(w * (h > w ? INSET.upright : INSET.wide));
      const high = Math.round((wide * PIC.h) / PIC.w);
      const piece = sheet.around(box, size);
      const at = { x: box.x + box.w / 2 < size.w / 2 ? x + w - wide - 5 : x + 5, y: box.y + box.h / 2 < size.h / 2 ? y + h - high - 5 : y + 5 };
      // Not where it would be no larger, or lie on what it shows.
      const over = at.x < x + (box.x + box.w) * k + 4 && at.x + wide > x + box.x * k - 4 && at.y < y + (box.y + box.h) * k + 4 && at.y + high > y + box.y * k - 4;
      if (piece.w * k < wide && !over && high < h * 0.7) {
        c.image(at.x, at.y, wide, high, sheet.shrink(shown, size, piece, wide, high));
        sheet.outline(c, at.x, at.y, wide, high, MARK);
      }
    }
  }
  const text = timeText(info, n);
  const end = c.text(x, y + h + 5, text, clear.includes(n) ? MARK : INK, 3);
  // The moments the call has already, by their numbers, at the picture they are on.
  let next = end + 6;
  for (const m of moments) {
    const on = (m.keys && m.keys.length ? m.keys : [m]).some((one) => frameAt(info, one.time) === n);
    if (!on || next + c.textWidth(String(m.n)) + 8 > x + w) continue;
    c.rect(next, y + h + 5, c.textWidth(String(m.n)) + 8, 20, COLOR[m.kind]);
    c.text(next + 4, y + h + 8, String(m.n), PAPER);
    next += c.textWidth(String(m.n)) + 14;
  }
}

// Draws a look at `spans`, stretches of time in order and apart, as look-1.png and
// on. Gives { files, notes, spans, every, count, among, pictures, changes, clear, still }:
// whether `every` picture of them is shown, `count`, how many pictures the stretches
// have, `among`, how many of `changes` are shown, `pictures`, the times of those on each
// page as `add` takes them, `changes`, those that change at once and much more than any
// just before, as { time, share }, TELLS at most, those with the largest changes, in the
// order of time, or null where ffmpeg gives no picture at all, `clear`, how many of
// those there are, and `still`, whether nothing in them changes at all.
async function drawLook(info, spans, moments, run) {
  const all = within(info, spans);
  const share = await changesIn(info, spans, run);
  const missing = all.filter((n) => !(share[n] >= 0));
  const known = missing.length < all.length;
  const clear = sudden(info, share, all);
  const ranked = [...clear].sort((a, b) => b.size - a.size || a.n - b.n).slice(0, TELLS).map(({ n }) => n);
  const told = [...ranked].sort((a, b) => a - b);
  const numbers = chosen(info, spans, ranked);
  // With the one before the first of each stretch, to see what that one changes.
  const firsts = numbers.length === all.length ? spans.map(({ from }) => frameAt(info, from) - 1).filter((n) => n >= 0) : [];
  const store = run.scratch("look.rgb");
  const got = await readPictures(info, [...numbers, ...firsts], store);
  try {
    const pages = Math.ceil(numbers.length / PAGE);
    const grid = layout(Math.min(PAGE, numbers.length), info);
    const name = Array.from(drawable(info.name) || "the video");
    const files = [];
    const times = [];
    let before = null;
    for (let p = 0; p < pages; p++) {
      const page = numbers.slice(p * PAGE, (p + 1) * PAGE);
      const wide = Math.min(grid.cols, numbers.length);
      const c = canvas(Math.max(1180, 2 * PAD + wide * grid.cell + (wide - 1) * GAP), placeOfPicture(grid, page.length - 1).y + grid.h + CAPTION + PAD, BACK);
      c.text(PAD, 12, name.length > 32 ? `${name.slice(0, 29).join("")}...` : name.join(""), INK);
      const about = `${info.seconds.toFixed(2)} s, ${info.width} by ${info.height}, ${fpsText(info.fps)} a second, look ${p + 1} of ${pages}`;
      c.text(c.width - PAD - c.textWidth(about), 12, about, SOFT);
      c.text(PAD, 34, "Under each picture its time in seconds, as add takes it, red where much changes at once. Above, how much each changes.", SOFT);
      strip(c, info, spans, { share: known && share, clear: told }, pages > 1 ? [page[0], page[page.length - 1]] : null);
      for (const [i, n] of page.entries()) {
        await breathe();
        const shown = got.get(n);
        const last = before && (before.n === n - 1 || info.times[n] - info.times[before.n] <= NEAREST) ? before.shown : firsts.includes(n - 1) ? got.get(n - 1) : null;
        picture(c, placeOfPicture(grid, i), grid, info, n, { shown, last, clear: told, moments });
        before = { n, shown };
      }
      const file = `look-${p + 1}.png`;
      fs.writeFileSync(run.file(file), await png(c), NEW);
      files.push(file);
      times.push(page.map((n) => timeText(info, n)));
    }
    const notes = [];
    if (missing.length) {
      const there = spans.length === 1 && spans[0].from === 0 && spans[0].to >= info.seconds ? "" : " there";
      notes.push(known
        ? `ffmpeg gives no picture for ${missing.length} of the ${all.length} that this video lists${there}, the first at ${timeText(info, missing[0])} s, as where a file is damaged: one that is missing says so, and how much changes is told from each that came to the next`
        : `ffmpeg gives none of the ${all.length} pictures that this video lists${there}, as where a file is damaged, so nothing is told of what changes`);
    }
    return { files, notes, spans, every: numbers.length === all.length, count: all.length, among: told.filter((n) => numbers.includes(n)).length, pictures: times, changes: known ? told.map((n) => ({ time: timeText(info, n), share: share[n] })) : null, clear: clear.length, still: known && !all.some((n) => share[n] > 0) };
  } finally {
    got.close();
    fs.unlinkSync(store);
  }
}

module.exports = { drawLook, chosen, within, changesIn, timeText, sudden, layout, placeOfPicture, greySize, PAGE, PICTURES, SIDE, STILL, TELLS };
