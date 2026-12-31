"use strict";

// The sheet a person checks the moments with: a strip of time with every
// moment and its number, then a card for each one that sounds, each maybe and
// each typing that waits for its letters: where it is, just before and just
// after. Drawn from the finished list with the letters of draw.js, so no font of
// the computer is needed and every computer draws the same sheet.

const { opening, run: ffmpeg } = require("./audio");
const { breathe } = require("./breathe");
const { canvas, drawable, png } = require("./draw");
const { NEW, SHEETS } = require("./out");
const { DECODE, frameAt, fpsText } = require("./probe");
const { typedBy, these } = require("./moments");
const fs = require("node:fs");
const path = require("node:path");

// A page stays under 1.15 million pixels, so that an assistant that looks at it
// sees it as it is and not made smaller.
const W = 1200;
const H = 956;
const PAD = 14;
const CARDS = 8;
const CARD = { w: (W - 2 * PAD - 10) / 2, h: 176 };
const PIC = { w: 186, h: 105 };
const TOP = 206;
const INK = "#16181d";
const SOFT = "#5d6470";
const LINE = "#d5d9e0";
const PAPER = "#ffffff";
const BACK = "#f2f4f7";
const COLOR = { click: "#d6321f", keys: "#1f5fd6", scroll: "#0c8a4d", slide: "#0c8a4d", cut: "#8a35c9", popup: "#b36a00" };
const ROWS = [["clicks", ["click"]], ["keys", ["keys"]], ["scroll, slide", ["scroll", "slide"]], ["cuts", ["cut"]], ["popups", ["popup"]]];
const ROW = 23;

const secs = (t) => t.toFixed(2);
const lasts = (m) => m.end !== undefined && m.end > m.time;

// Which moments have a card, in the order of time.
const carded = (moments) => moments.filter((m) => m.play || m.why === "maybe" || (m.why === "typing" && !typedBy(m, moments))).sort((a, b) => a.time - b.time || a.n - b.n);

// The pictures of a card by their numbers: just before the moment, the one that
// shows where it is, and just after, when what it did can be seen: a tenth of a
// second on, three for what comes in, or the first one past the end of what
// lasts.
function pictures(m, info) {
  const last = info.frames - 1;
  // The picture that is up at the moment, which is not always the one its frame
  // would be the number of (frameTime() in probe.js).
  const now = frameAt(info, m.time);
  const next = lasts(m) ? Math.min(last, frameAt(info, m.end) + 1) : now;
  const after = (seconds) => Math.min(last, Math.max(now + 1, frameAt(info, m.time + seconds)));
  const before = Math.max(0, now - 1);
  if (m.kind === "scroll" || m.kind === "slide") return { before, on: frameAt(info, (m.time + m.end) / 2), after: lasts(m) ? next : after(0.1) };
  if (m.kind === "keys" && lasts(m)) return { before, on: frameAt(info, m.end), after: next };
  if (m.kind === "cut" || m.kind === "popup") return { before, on: now, after: after(0.3) };
  return { before, on: now, after: after(0.1) };
}

// ─── pictures from the video ───────────────────────────────────────────────

// Pictures are read at this many pixels on their longer side: enough to cut a
// button out of, and a page of cards holds 24 of them at most.
const READ = 1280;
function readSize(info) {
  const k = Math.min(1, READ / Math.max(info.width, info.height));
  return { w: Math.max(2, Math.round(info.width * k)), h: Math.max(2, Math.round(info.height * k)) };
}

// A gap this long between two pictures is passed over by a call of its own,
// which starts at the key frame before the next one, so a long video with few
// moments is not read whole. Where no key frame lies in the gap, as in what a
// browser records, which can have its first alone, that call would read all there is
// before it once more, so there is none, and none in a kind of file that has no list
// of its key frames (streamed, in probe.js).
const APART = 8;
const EARLY = 0.5;
function groupsOf(info, wanted) {
  const groups = [];
  let last = -Infinity;
  for (const n of wanted) {
    const at = info.times[n];
    if (at - last > APART && (!groups.length || (!info.streamed && info.keys.some((key) => key > last && key <= at - EARLY)))) groups.push([n]);
    else groups[groups.length - 1].push(n);
    last = at;
  }
  return groups;
}
// Where a call for the picture `n` starts to read: at the last key frame before it.
const startOf = (info, n) => (info.streamed ? 0 : info.keys.findLast((key) => key <= info.times[n] - EARLY) ?? 0);

// Numbers of pictures with others put between them, so that one comes for every ten
// seconds of the video a call goes through that starts to read at `from`: an ffmpeg
// that writes nothing for two minutes is taken for one that stands still, and large
// pictures take that long to pass over.
const SIGN = 10;
function signed(info, numbers, from = startOf(info, numbers[0])) {
  const all = new Set(numbers);
  let at = from;
  for (const n of numbers) {
    for (at += SIGN; at < info.times[n]; at += SIGN) all.add(frameAt(info, at));
    at = info.times[n];
  }
  return [...all].sort((a, b) => a - b);
}
// How near the time a picture has in the file ffmpeg's own is.
const NEAR = 0.0005;
// How far apart ffmpeg writes them, in seconds.
const SPACE = 1000;

// Reads the pictures of the video with these numbers, each once, into the file
// `store`, rgb24 of readSize(), so that a sheet holds those of one card at a time,
// however far apart in the video they lie. They are told by their time on the
// file's own clock (-copyts), as a count starts anew wherever ffmpeg starts to read,
// and as a damaged video gives fewer than it lists: ffmpeg says which came. What did
// not come from a place in the middle is asked for once more from the video's start.
// Gives { has, get, close }: get(n) is a Buffer, or undefined where ffmpeg gives no
// picture for that number, which has(n) tells.
async function readPictures(info, numbers, store) {
  const wanted = [...new Set(numbers)].sort((a, b) => a - b);
  const { w, h } = readSize(info);
  const size = w * h * 3;
  const fd = fs.openSync(store, "wx+");
  const places = new Map();
  let end = 0;
  const some = async (group, start) => {
    const from = end;
    const came = await readGroup(info, group, `${store}.times`, start, (picture) => {
      fs.writeSync(fd, picture, 0, size, end);
      end += size;
    });
    // As many times as pictures, or it is not known which is which.
    if (came.length === (end - from) / size) came.forEach((n, i) => places.set(n, from + i * size));
  };
  try {
    const groups = groupsOf(info, wanted);
    for (const group of groups) await some(signed(info, group), seekTo(info, group[0]));
    const missing = wanted.filter((n) => !places.has(n));
    if (missing.length && groups.some((group) => seekTo(info, group[0]).length)) await some(signed(info, missing, 0), []);
    // An MPEG-PS can list two pictures at one time, and then both are the one that comes.
    for (const n of missing) {
      const twin = places.has(n) ? undefined : [n - 1, n + 1].find((k) => places.has(k) && Math.abs(info.times[k] - info.times[n]) < NEAR);
      if (twin !== undefined) places.set(n, places.get(twin));
    }
  } catch (err) {
    fs.closeSync(fd);
    throw err;
  }
  return {
    has: (n) => places.has(n),
    get: (n) => {
      if (!places.has(n)) return undefined;
      const picture = Buffer.allocUnsafe(size);
      for (let got = 0, more; got < size && (more = fs.readSync(fd, picture, got, size - got, places.get(n) + got)); ) got += more;
      return picture;
    },
    close: () => fs.closeSync(fd),
  };
}

// How a call starts to read at the picture `n`: half a second early, and from the key
// frame before that. ffmpeg counts -ss from where the file starts, which is never
// after its picture does.
const seekTo = (info, n) => (info.times[n] > APART && !info.streamed ? ["-noaccurate_seek", "-ss", (info.times[n] - EARLY).toFixed(3)] : []);
// Many terms added up, as an ffmpeg expression: in halves, each in parentheses, as in a
// plain row every + lies one deeper than the one before it, and ffmpeg 9 refuses an
// expression more than a hundred deep.
const sumOf = (terms) => (terms.length < 3 ? terms.join("+") : `(${sumOf(terms.slice(0, terms.length >> 1))}+${sumOf(terms.slice(terms.length >> 1))})`);
// The time of a picture on the file's own clock, and what `select` takes for the
// pictures at some such times.
const clockOf = (info, n) => info.start + info.times[n];
const those = (times) => sumOf(times.map((t) => `lt(abs(t-${t.toFixed(6)})\\,${NEAR})`));
// Where a call ends whose last picture is `n`: as the next one comes. A moment after it
// is not enough, as a file whose clock has one tick for a picture rounds that back.
const endOf = (info, n) => {
  const next = info.times.findIndex((t, i) => i > n && t > info.times[n] + NEAR);
  return next < 0 ? clockOf(info, n) + 1 : clockOf(info, next);
};
// The pictures `chosen` takes, up to the time `end`, w by h in `format`, for one
// output of a call; `clock` is the last of its filters, and `matrix` what its colors
// are read by, where the video does not say (matrixOf() in probe.js).
const taking = (chosen, end, { w, h }, format, clock, matrix = null) => ["-map", "0:V:0", "-vf", [`trim=end=${end.toFixed(6)}`, `select=${chosen}`, `scale=${w}:${h}:flags=area${matrix ? `:in_color_matrix=${matrix}` : ""}`, `format=${format}`, clock].join(",")];
// As raw points: one picture every thousand seconds on a clock of its own, so that
// none is left out or given twice. ffmpeg writes a picture again for as long as it
// lasts in the video, which at six a second is four times at a rate of 25, and
// -fps_mode, which would stop that, is not in every ffmpeg.
const written = (chosen, end, size, format, matrix) => [...taking(chosen, end, size, format, `settb=1,setpts=N*${SPACE}`, matrix), "-r", `1/${SPACE}`, "-f", "rawvideo"];
// And the times of the same pictures, to the millionth of a second on the file's own
// clock, in the new file `name`, which cameIn() reads. With a rate (-r) for it ffmpeg 8
// writes a line for each millionth of a second.
const TICKS = 1000000;
const timed = (chosen, end, name) => [...taking(chosen, end, { w: 16, h: 16 }, "gray", `settb=1/${TICKS}`), "-enc_time_base", `1:${TICKS}`, "-f", "framecrc", "-n", name];
// A picture the file has damaged is one missing here, not the end of the run.
const LENIENT = ["-v", "error", "-max_error_rate", "1", ...DECODE, "-copyts"];

// The numbers of the pictures that came, by their times in `file`, which goes; -1 for
// one the video does not list there.
function cameIn(info, file) {
  const text = fs.readFileSync(file, "latin1");
  fs.unlinkSync(file);
  const [, num, den] = /^#tb 0: (\d+)\/(\d+)/m.exec(text) || [0, 1, TICKS];
  return [...text.matchAll(/^0, *-?\d+, *(-?\d+),/gm)].map(([, pts]) => {
    const at = (pts * num) / den - info.start;
    const n = frameAt(info, at);
    // Where two lie that near to each other, the nearer one.
    const near = [n - 1, n].filter((k) => Math.abs(info.times[k] - at) < NEAR + 2 / TICKS).sort((a, b) => Math.abs(info.times[a] - at) - Math.abs(info.times[b] - at));
    return near.length ? near[0] : -1;
  });
}

// Takes the chunks of a pipe apart into pictures of `size` bytes, each given to
// `take` in the one Buffer.
function pieces(size, take) {
  const picture = Buffer.allocUnsafe(size);
  let have = 0;
  return (chunk) => {
    for (let from = 0; from < chunk.length; ) {
      const some = Math.min(size - have, chunk.length - from);
      chunk.copy(picture, have, from, from + some);
      have += some;
      from += some;
      if (have < size) continue;
      take(picture);
      have = 0;
    }
  };
}

// Gives `take` the pictures with these numbers that ffmpeg gives, one after another
// in the one Buffer, and their numbers. `list` is a new file for their times, `start`
// what seekTo() says.
async function readGroup(info, numbers, list, start, take) {
  const size = readSize(info);
  const chosen = those(numbers.map((n) => clockOf(info, n)));
  const end = endOf(info, numbers[numbers.length - 1]);
  const each = pieces(size.w * size.h * 3, take);
  await ffmpeg([...LENIENT, ...info.turn, ...start, ...opening(info.file).input, ...written(chosen, end, size, "rgb24", info.matrix), "pipe:1", ...timed(chosen, end, path.basename(list))], null, { each, cwd: path.dirname(list) });
  return cameIn(info, list);
}

// ─── where it is ───────────────────────────────────────────────────────────

const BLOCK = 8;
// How far, of 255, a block's points have to differ in the mean to count as
// changed: over what a video's coding does to a picture that stands still.
const CHANGED = 7;

// The part of the picture that two pictures differ in, as { x, y, w, h } in the
// pixels of readSize(), or null where nothing does or where much of the picture
// does: the changed blocks that lie together and change the most, near `x`
// where the list says that.
function changedPart(a, b, { w, h }, x = null) {
  const cols = Math.floor(w / BLOCK);
  const rows = Math.floor(h / BLOCK);
  const much = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let sum = 0;
      for (let y = r * BLOCK; y < (r + 1) * BLOCK; y++) {
        const from = (y * w + c * BLOCK) * 3;
        for (let i = from; i < from + BLOCK * 3; i++) sum += Math.abs(a[i] - b[i]);
      }
      much[r * cols + c] = sum / (BLOCK * BLOCK * 3);
    }
  }
  const seen = new Uint8Array(cols * rows);
  let best = null;
  for (let i = 0; i < much.length; i++) {
    if (seen[i] || much[i] < CHANGED) continue;
    const part = { l: cols, r: 0, t: rows, b: 0, sum: 0 };
    const open = [i];
    seen[i] = 1;
    while (open.length) {
      const at = open.pop();
      const c = at % cols;
      const r = (at - c) / cols;
      part.l = Math.min(part.l, c);
      part.r = Math.max(part.r, c);
      part.t = Math.min(part.t, r);
      part.b = Math.max(part.b, r);
      part.sum += much[at];
      // Two blocks off is still together, as the letters of a word are.
      for (let rr = Math.max(0, r - 2); rr <= Math.min(rows - 1, r + 2); rr++) {
        for (let cc = Math.max(0, c - 2); cc <= Math.min(cols - 1, c + 2); cc++) {
          const next = rr * cols + cc;
          if (seen[next] || much[next] < CHANGED) continue;
          seen[next] = 1;
          open.push(next);
        }
      }
    }
    if (x !== null && (x < (part.l - 6) * BLOCK || x > (part.r + 7) * BLOCK)) continue;
    if (!best || part.sum > best.sum) best = part;
  }
  if (!best) return null;
  const box = { x: best.l * BLOCK, y: best.t * BLOCK, w: (best.r - best.l + 1) * BLOCK, h: (best.b - best.t + 1) * BLOCK };
  return box.w * box.h > 0.2 * w * h || box.w > 0.7 * w || box.h > 0.7 * h ? null : box;
}

// The piece of the picture around a box, in the form of the picture on a card.
function around(box, { w, h }) {
  const ratio = PIC.w / PIC.h;
  let ww = Math.max(0.16 * Math.max(w, h), box.w * 1.5, box.w + 48);
  let hh = Math.max(ww / ratio, box.h * 1.5, box.h + 32);
  ww = Math.max(ww, hh * ratio);
  hh = ww / ratio;
  const k = Math.min(1, w / ww, h / hh);
  ww *= k;
  hh *= k;
  return { x: Math.max(0, Math.min(w - ww, box.x + box.w / 2 - ww / 2)), y: Math.max(0, Math.min(h - hh, box.y + box.h / 2 - hh / 2)), w: ww, h: hh };
}

// A piece of a picture made to fit w by h, by the mean of the points under each.
function shrink(from, { w: wide, h: high }, piece, w, h) {
  const out = Buffer.allocUnsafe(w * h * 3);
  const [kx, ky] = [piece.w / w, piece.h / h];
  for (let y = 0; y < h; y++) {
    const y0 = Math.min(high - 1, Math.floor(piece.y + y * ky));
    const y1 = Math.min(high, Math.max(y0 + 1, Math.floor(piece.y + (y + 1) * ky)));
    for (let x = 0; x < w; x++) {
      const x0 = Math.min(wide - 1, Math.floor(piece.x + x * kx));
      const x1 = Math.min(wide, Math.max(x0 + 1, Math.floor(piece.x + (x + 1) * kx)));
      let [r, g, b] = [0, 0, 0];
      for (let yy = y0; yy < y1; yy++) {
        for (let i = (yy * wide + x0) * 3; i < (yy * wide + x1) * 3; i += 3) {
          r += from[i];
          g += from[i + 1];
          b += from[i + 2];
        }
      }
      const n = (y1 - y0) * (x1 - x0);
      const at = (y * w + x) * 3;
      out[at] = r / n;
      out[at + 1] = g / n;
      out[at + 2] = b / n;
    }
  }
  return out;
}

// ─── drawing ───────────────────────────────────────────────────────────────

// A frame of lines around a box, white inside its color, so it shows on any
// picture.
function outline(c, x, y, w, h, color, wide = 2) {
  for (const [o, col, t] of [[wide, color, wide], [0, PAPER, 1]]) {
    c.rect(x - o, y - o, w + 2 * o, t, col);
    c.rect(x - o, y + h + o - t, w + 2 * o, t, col);
    c.rect(x - o, y - o, t, h + 2 * o, col);
    c.rect(x + w + o - t, y - o, t, h + 2 * o, col);
  }
}

// The strip of time: a row for each kind, a filled mark for what sounds and a
// hollow one for what stays silent, and each one's number beside it where there
// is room.
function strip(c, info, moments, page, pages) {
  const x0 = PAD + 172;
  const x1 = W - PAD - 30;
  const y = 58;
  const h = 22 + ROWS.length * ROW;
  const at = (t) => x0 + ((x1 - x0) * t) / info.seconds;
  c.rect(PAD, y, W - 2 * PAD, h, PAPER);
  const step = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 30, 60, 120].find((s) => ((x1 - x0) * s) / info.seconds >= 62) || 300;
  for (let i = 0; i * step <= info.seconds + 1e-6; i++) {
    const text = String(Number((i * step).toFixed(1)));
    c.rect(at(i * step), y + 20, 1, h - 22, LINE);
    c.text(at(i * step) - c.textWidth(text) / 2, y + 4, text, SOFT);
  }
  c.text(PAD + 6, y + 4, "seconds", SOFT);
  // Where this page's cards lie, where there are others.
  if (pages > 1) {
    const from = at(page[0].time) - 5;
    c.rect(from, y + 21, at(Math.max(...page.map((m) => m.end ?? m.time))) + 6 - from, h - 23, "#dfe8f8", 0.6);
  }
  ROWS.forEach(([name, kinds], i) => {
    const top = y + 22 + i * ROW;
    c.text(PAD + 6, top + 4, name, INK);
    c.rect(PAD, top + ROW - 2, W - 2 * PAD, 1, LINE);
    let free = 0;
    const row = moments.filter((m) => kinds.includes(m.kind)).sort((a, b) => a.time - b.time || a.n - b.n);
    for (const [k, m] of row.entries()) {
      const color = COLOR[m.kind];
      const from = Math.round(at(m.time));
      const to = Math.max(from + 5, Math.round(at(m.end ?? m.time)));
      if (m.kind === "keys" && m.play && m.keys.length > 1) {
        c.rect(from, top + 9, to - from, 2, color, 0.4);
        for (const key of m.keys) if (key.play) c.rect(at(key.time), top + 3, 2, 14, color);
      } else {
        c.rect(from, top + 3, to - from, 14, color);
        if (!m.play) c.rect(from + 1, top + 4, to - from - 2, 12, PAPER);
      }
      // The number after its mark, large where the next mark leaves room for
      // that, else small, and else not here: its card and SOUNDS.md have it.
      const start = Math.max(to + 3, free);
      free = start;
      const later = row.slice(k + 1, k + 9).map((one) => at(one.time) - 2).find((x) => x > start);
      const next = later ?? (k + 9 < row.length ? start : W - PAD);
      const text = String(m.n);
      const scale = [2, 1].find((s) => start + c.textWidth(text, s) <= next);
      if (!scale) continue;
      c.text(start, top + (scale === 2 ? 3 : 6), text, color, scale);
      // A letter's room to the next number, as 9 and 14 side by side are 914.
      free = start + c.textWidth(text, scale) + 10;
    }
  });
}

// What a card says of its moment, above its pictures.
const SAID = { click: "click", scroll: "scroll", slide: "slide", cut: "cut", popup: "popup" };
function heading(m) {
  const keys = m.keys && (m.keys.length || m.count);
  const what = m.kind === "keys" ? (keys === 1 ? (m.keys.length && m.keys[0].key !== "letter" ? m.keys[0].key : "key") : `${keys} keys`) : m.sound === "tap" ? "tap" : SAID[m.kind];
  const when = lasts(m) ? `${secs(m.time)} to ${secs(m.end)} s` : `${secs(m.time)} s, frame ${m.frame}`;
  return `${m.why === "maybe" ? "maybe a " : ""}${what} ${when}${m.play ? "" : ", silent"}`;
}

// The letters of a run: a mark where each falls in its stretch, and its number
// below, as "11.3" in skip names the third of moment 11. The numbers stand
// evenly, each with a line to its mark, and every second, fifth or tenth alone
// where all would not fit.
function ladder(c, x, y, w, m, color) {
  const at = (t) => x + 1 + ((w - 4) * (t - m.time)) / (m.end - m.time);
  const every = [1, 2, 5, 10, 20, 50, 100, 200].find((k) => Math.ceil(m.keys.length / k) * (String(m.keys.length).length * 12 + 6) <= w) || 500;
  const named = m.keys.map((key, i) => i + 1).filter((n) => every === 1 || n === 1 || n % every === 0);
  m.keys.forEach((key) => {
    c.rect(at(key.time), y, 2, 8, color);
    if (!key.play) c.rect(at(key.time), y + 2, 2, 4, PAPER);
  });
  named.forEach((n, i) => {
    const text = String(n);
    const cell = w / named.length;
    const left = x + i * cell + (cell - c.textWidth(text)) / 2;
    const key = m.keys[n - 1];
    line(c, at(key.time) + 1, y + 8, left + c.textWidth(text) / 2, y + 15, key.play ? color : LINE);
    c.text(left, y + 17, text, key.play ? color : SOFT);
    if (!key.play) c.rect(left - 1, y + 23, c.textWidth(text) + 2, 2, SOFT);
  });
}

function line(c, x0, y0, x1, y1, color) {
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
  for (let i = 0; i <= steps; i++) c.rect(x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps, 1, 1, color, 0.6);
}

// Where the card `i` of a page stands, and its three pictures.
function placeOfCard(i) {
  const x = PAD + (i % 2) * (CARD.w + 10);
  const y = TOP + Math.floor(i / 2) * (CARD.h + 9);
  return { x, y, pics: [0, 1, 2].map((k) => ({ x: x + 10 + k * (PIC.w + 5), y: y + 30, ...PIC })) };
}

function card(c, i, m, info, read) {
  const { x, y, pics } = placeOfCard(i);
  const color = COLOR[m.kind];
  const size = readSize(info);
  c.rect(x, y, CARD.w, CARD.h, PAPER);
  c.rect(x, y, 4, CARD.h, color);
  const label = String(m.n);
  const lw = c.textWidth(label) + 10;
  c.rect(x + 10, y + 4, lw, 21, color);
  if (!m.play) c.rect(x + 12, y + 6, lw - 4, 17, PAPER);
  c.text(x + 15, y + 8, label, m.play ? PAPER : color);
  c.text(x + 10 + lw + 8, y + 8, heading(m), INK);

  const numbers = pictures(m, info);
  const shown = [numbers.on, numbers.before, numbers.after];
  const [on, before, after] = ["on", "before", "after"].map((which) => read.get(numbers[which]));
  // A list from steps.json says how far to the side its clicks are.
  const across = m.kind === "click" && m.from === "steps" ? ((m.side + 1) / 2) * size.w : null;
  // A press shows at once, and what it did a moment later, often elsewhere.
  const press = m.kind === "click" && before && on ? changedPart(before, on, size, across) : null;
  const box = press || (["click", "keys", "popup"].includes(m.kind) && before && after ? changedPart(before, after, size, across) : null);
  const whole = { x: 0, y: 0, ...size };
  // A whole picture stands in its place as it is, upright ones in the middle.
  const k = Math.min(PIC.w / size.w, PIC.h / size.h);
  const fit = { w: Math.max(1, Math.round(size.w * k)), h: Math.max(1, Math.round(size.h * k)) };
  const near = box && around(box, size);
  pics.forEach((p, j) => {
    c.rect(p.x - 1, p.y - 1, p.w + 2, p.h + 2, "#c3c9d3");
    c.rect(p.x, p.y, p.w, p.h, BACK);
    const from = [on, before, after][j];
    const cut = near && j ? near : whole;
    const f = cut === near ? { x: p.x, y: p.y, ...PIC } : { x: p.x + Math.round((PIC.w - fit.w) / 2), y: p.y + Math.round((PIC.h - fit.h) / 2), ...fit };
    if (from) c.image(f.x, f.y, f.w, f.h, shrink(from, size, cut, f.w, f.h));
    else c.text(p.x + 45, p.y + 40, "no picture", SOFT);
    if (from && near && !j) outline(c, Math.round(f.x + near.x * k), Math.round(f.y + near.y * k), Math.round(near.w * k), Math.round(near.h * k), color);
    const text = `${["at", "before", "after"][j]} ${secs(info.times[shown[j]])}`;
    c.rect(p.x, p.y + p.h - 18, c.textWidth(text) + 6, 18, "#101318", 0.8);
    c.text(p.x + 3, p.y + p.h - 16, text, PAPER);
  });

  const foot = y + 30 + PIC.h + 5;
  const w = CARD.w - 20;
  if (m.kind === "keys" && m.keys.length > 1) ladder(c, x + 10, foot, w, m, color);
  else c.text(x + 10, foot + 10, m.why === "typing" ? "no times for its letters: add the stretch" : m.why === "maybe" ? `"add": ["${m.n}"] plays it` : m.kind === "keys" ? `on the ${m.sound} keyboard` : `plays ${m.sound}`, SOFT);
}

// The sheets of a run, as sheet-1.png and on: { files, notes }. One at least,
// with the strip alone where no moment has a card, and SHEETS at most: what has
// no card then is a note.
async function drawSheets(info, moments, run) {
  const all = carded(moments);
  const pages = Math.min(SHEETS, Math.max(1, Math.ceil(all.length / CARDS)));
  // All of them at once: the pages would each start at a key frame of their own.
  const store = run.scratch("pictures.rgb");
  const read = await readPictures(info, all.slice(0, pages * CARDS).flatMap((m) => Object.values(pictures(m, info))), store);
  try {
    const { files, notes } = await drawn(info, moments, run, { all, pages, read });
    const without = all.slice(0, pages * CARDS).filter((m) => Object.values(pictures(m, info)).some((n) => !read.has(n)));
    if (without.length) notes.unshift(`ffmpeg gives no picture for a part of the ${without.length === 1 ? `card of moment ${without[0].n}` : `cards of ${these(without.map((m) => m.n))}`}, as where the video is damaged there: the card says so, and the moment has to be checked in the video itself`);
    return { files, notes };
  } finally {
    read.close();
    fs.unlinkSync(store);
  }
}
async function drawn(info, moments, run, { all, pages, read }) {
  const files = [];
  const name = Array.from(drawable(info.name) || "the video");
  for (let p = 0; p < pages; p++) {
    const page = all.slice(p * CARDS, (p + 1) * CARDS);
    await breathe();
    // The last page is as high as its cards are.
    const c = canvas(W, page.length > CARDS - 2 ? H : TOP + Math.ceil(page.length / 2) * (CARD.h + 9) + PAD, BACK);
    c.text(PAD, 12, name.length > 32 ? `${name.slice(0, 29).join("")}...` : name.join(""), INK);
    const about = `${secs(info.seconds)} s, ${info.width} by ${info.height}, ${fpsText(info.fps)} a second, sheet ${p + 1} of ${pages}${pages > 1 ? ", in blue" : ""}`;
    c.text(W - PAD - c.textWidth(about), 12, about, SOFT);
    const loud = moments.filter((m) => m.play).length;
    c.text(PAD, 34, `${loud} of ${moments.length} ${moments.length === 1 ? "moment sounds" : "moments sound"}. A hollow mark is silent. The number is what skip and add take.`, SOFT);
    strip(c, info, moments, page, pages);
    for (const [i, m] of page.entries()) {
      await breathe();
      card(c, i, m, info, read);
    }
    const file = `sheet-${p + 1}.png`;
    fs.writeFileSync(run.file(file), await png(c), NEW);
    files.push(file);
  }
  const left = all.slice(pages * CARDS);
  const notes = left.length ? [`The sheet has room for ${pages * CARDS} cards, so ${left.length === 1 ? `moment ${left[0].n} has none` : `the last ${left.length} moments, from ${secs(left[0].time)} s on, have none`}: SOUNDS.md has them all`] : [];
  return { files, notes };
}

module.exports = { drawSheets, pictures, readPictures, groupsOf, signed, readSize, changedPart, carded, placeOfCard, CARDS };
// What the look (look.js) reads and draws with too.
Object.assign(module.exports, { seekTo, clockOf, those, written, endOf, timed, cameIn, LENIENT, NEAR, pieces, around, shrink, outline, PIC, COLOR, INK, SOFT, LINE, PAPER, BACK, PAD });
