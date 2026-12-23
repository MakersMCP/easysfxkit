"use strict";

// The sheet without a dependency: a small RGB canvas that takes pieces of the
// video's pictures too, a 5x7 pixel font and a PNG writer.

const zlib = require("node:zlib");
const { promisify } = require("node:util");

// Compressed in the thread pool, not on the main thread, which has to stay
// free to hear a stop.
const deflate = promisify(zlib.deflate);

// ─── canvas ────────────────────────────────────────────────────────────────

function canvas(width, height, background) {
  const px = Buffer.alloc(width * height * 3);
  const [r, g, b] = rgb(background);
  for (let i = 0; i < width * height; i++) {
    px[i * 3] = r;
    px[i * 3 + 1] = g;
    px[i * 3 + 2] = b;
  }
  const blend = (x, y, color, alpha = 1) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const i = (y * width + x) * 3;
    px[i] = Math.round(px[i] * (1 - alpha) + color[0] * alpha);
    px[i + 1] = Math.round(px[i + 1] * (1 - alpha) + color[1] * alpha);
    px[i + 2] = Math.round(px[i + 2] * (1 - alpha) + color[2] * alpha);
  };
  const c = {
    width,
    height,
    px,
    rect(x, y, w, h, color, alpha = 1) {
      const col = rgb(color);
      for (let yy = Math.max(0, Math.round(y)); yy < Math.min(height, Math.round(y + h)); yy++) {
        for (let xx = Math.max(0, Math.round(x)); xx < Math.min(width, Math.round(x + w)); xx++) blend(xx, yy, col, alpha);
      }
    },
    vline(x, y0, y1, color, alpha = 1) {
      c.rect(Math.round(x), y0, 1, y1 - y0, color, alpha);
    },
    // A picture of `w` by `h` pixels, three bytes each, red, green and blue, as
    // ffmpeg writes rgb24, laid down as it is.
    image(x, y, w, h, rgb24) {
      const left = Math.round(x);
      const top = Math.round(y);
      const from = Math.max(0, -left);
      const to = Math.min(w, width - left);
      for (let yy = Math.max(0, -top); yy < Math.min(h, height - top) && to > from; yy++) {
        px.set(rgb24.subarray((yy * w + from) * 3, (yy * w + to) * 3), ((top + yy) * width + left + from) * 3);
      }
    },
    text(x, y, string, color, scale = 2) {
      const col = rgb(color);
      let cx = Math.round(x);
      for (const ch of String(string).toUpperCase()) {
        const glyph = FONT[ch] || FONT["?"];
        for (let row = 0; row < 7; row++) {
          for (let k = 0; k < 5; k++) {
            if (glyph[row][k] !== "#") continue;
            for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) blend(cx + k * scale + dx, Math.round(y) + row * scale + dy, col, 1);
          }
        }
        cx += 6 * scale;
      }
      return cx;
    },
    textWidth: (string, scale = 2) => String(string).length * 6 * scale - scale,
  };
  return c;
}

function rgb(hex) {
  const v = parseInt(hex.replace("#", ""), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

// ─── font ──────────────────────────────────────────────────────────────────

const GLYPHS = `
A .###. #...# #...# ##### #...# #...# #...#
B ####. #...# #...# ####. #...# #...# ####.
C .###. #...# #.... #.... #.... #...# .###.
D ####. #...# #...# #...# #...# #...# ####.
E ##### #.... #.... ####. #.... #.... #####
F ##### #.... #.... ####. #.... #.... #....
G .###. #...# #.... #.### #...# #...# .####
H #...# #...# #...# ##### #...# #...# #...#
I .###. ..#.. ..#.. ..#.. ..#.. ..#.. .###.
J ..### ...#. ...#. ...#. ...#. #..#. .##..
K #...# #..#. #.#.. ##... #.#.. #..#. #...#
L #.... #.... #.... #.... #.... #.... #####
M #...# ##.## #.#.# #.#.# #...# #...# #...#
N #...# #...# ##..# #.#.# #..## #...# #...#
O .###. #...# #...# #...# #...# #...# .###.
P ####. #...# #...# ####. #.... #.... #....
Q .###. #...# #...# #...# #.#.# #..#. .##.#
R ####. #...# #...# ####. #.#.. #..#. #...#
S .#### #.... #.... .###. ....# ....# ####.
T ##### ..#.. ..#.. ..#.. ..#.. ..#.. ..#..
U #...# #...# #...# #...# #...# #...# .###.
V #...# #...# #...# #...# #...# .#.#. ..#..
W #...# #...# #...# #.#.# #.#.# #.#.# .#.#.
X #...# #...# .#.#. ..#.. .#.#. #...# #...#
Y #...# #...# .#.#. ..#.. ..#.. ..#.. ..#..
Z ##### ....# ...#. ..#.. .#... #.... #####
0 .###. #...# #..## #.#.# ##..# #...# .###.
1 ..#.. .##.. ..#.. ..#.. ..#.. ..#.. .###.
2 .###. #...# ....# ...#. ..#.. .#... #####
3 ##### ...#. ..#.. ...#. ....# #...# .###.
4 ...#. ..##. .#.#. #..#. ##### ...#. ...#.
5 ##### #.... ####. ....# ....# #...# .###.
6 ..##. .#... #.... ####. #...# #...# .###.
7 ##### ....# ...#. ..#.. .#... .#... .#...
8 .###. #...# #...# .###. #...# #...# .###.
9 .###. #...# #...# .#### ....# ...#. .##..
. ..... ..... ..... ..... ..... .##.. .##..
: ..... .##.. .##.. ..... .##.. .##.. .....
- ..... ..... ..... ##### ..... ..... .....
+ ..... ..#.. ..#.. ##### ..#.. ..#.. .....
/ ..... ....# ...#. ..#.. .#... #.... .....
( ...#. ..#.. .#... .#... .#... ..#.. ...#.
) .#... ..#.. ...#. ...#. ...#. ..#.. .#...
% ##... ##..# ...#. ..#.. .#... #..## ...##
, ..... ..... ..... ..... .##.. ..#.. .#...
= ..... ..... ##### ..... ##### ..... .....
> .#... ..#.. ...#. ....# ...#. ..#.. .#...
< ...#. ..#.. .#... #.... .#... ..#.. ...#.
' ..#.. ..#.. .#... ..... ..... ..... .....
? .###. #...# ....# ...#. ..#.. ..... ..#..
_ ..... ..... ..... ..... ..... ..... #####
! ..#.. ..#.. ..#.. ..#.. ..#.. ..... ..#..
& .##.. #..#. #.#.. .#... #.#.# #..#. .##.#
# .#.#. .#.#. ##### .#.#. ##### .#.#. .#.#.
@ .###. #...# #.### #.#.# #.### #.... .###.
[ .###. .#... .#... .#... .#... .#... .###.
] .###. ...#. ...#. ...#. ...#. ...#. .###.
* ..... ..#.. #.#.# .###. #.#.# ..#.. .....
; ..... .##.. .##.. ..... .##.. ..#.. .#...
" .#.#. .#.#. .#.#. ..... ..... ..... .....
~ ..... ..... .#... #.#.# ...#. ..... .....
$ ..#.. .#### #.#.. .###. ..#.# ####. ..#..
| ..#.. ..#.. ..#.. ..#.. ..#.. ..#.. ..#..
{ ...## ..#.. ..#.. .#... ..#.. ..#.. ...##
} ##... ..#.. ..#.. ...#. ..#.. ..#.. ##...
^ ..#.. .#.#. #...# ..... ..... ..... .....
\` .#... ..#.. ..... ..... ..... ..... .....
\\ ..... #.... .#... ..#.. ...#. ....# .....
`;

const FONT = { " ": Array(7).fill(".....") };
for (const line of GLYPHS.trim().split("\n")) {
  const [ch, ...rows] = line.split(" ");
  FONT[ch] = rows;
}

// Latin letters the font draws as others, which no mark comes off of, and
// the punctuation names often have, drawn in its plain form: dashes,
// curly quotes, a times sign, a middle dot.
const FOLD = {
  "Ø": "O", "Æ": "AE", "Œ": "OE", "Ł": "L", "Đ": "D", "Ð": "D", "Þ": "TH", "Ħ": "H", "Ŧ": "T", "Ŋ": "N", "Ŀ": "L", "ẞ": "SS",
  "‐": "-", "‑": "-", "‒": "-", "–": "-", "—": "-", "―": "-", "−": "-", "‘": "'", "’": "'", "‚": ",", "′": "'", "“": '"', "”": '"', "„": '"', "″": '"',
  "×": "X", "·": ".", "•": ".", "«": "<", "»": ">", "‹": "<", "›": ">",
};

// A name as the font draws it: in capitals, Latin letters without their
// marks (ş as S, ø as O), and the signs it has no shape for left out (an
// emoji, a note); null when it has a letter or a digit the font has no
// shape for, as a name in Cyrillic or Chinese, or nothing but signs before
// its extension once those are left out. Such a name is drawn as "the video"
// rather than as question marks.
function drawable(text) {
  const plain = String(text).toUpperCase().normalize("NFKD").replace(/\p{M}/gu, "");
  const folded = Array.from(plain, (ch) => FOLD[ch] || ch);
  if (folded.some((ch) => !FONT[ch] && /[\p{L}\p{N}]/u.test(ch))) return null;
  const all = folded.join("");
  const kept = folded
    .filter((ch) => FONT[ch])
    .join("")
    .replace(/ {2,}/g, " ")
    .replace(/ (\.[A-Z0-9]+)$/, "$1")
    .trim();
  if (kept !== all && !/[A-Z0-9]/.test(kept.replace(/\.[A-Z0-9]+$/, ""))) return null;
  return kept;
}

// ─── PNG ───────────────────────────────────────────────────────────────────

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "latin1");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

// 8-bit RGB, each row filtered against the pixel to its left.
async function png(c, text = {}) {
  const { width, height, px } = c;
  const stride = width * 3;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 1;
    for (let x = 0; x < stride; x++) {
      const v = px[y * stride + x];
      const left = x >= 3 ? px[y * stride + x - 3] : 0;
      raw[y * (stride + 1) + 1 + x] = (v - left) & 0xff;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const notes = Object.entries(text).map(([k, v]) => chunk("tEXt", Buffer.from(`${k}\0${v}`, "latin1")));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), ...notes, chunk("IDAT", await deflate(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

module.exports = { canvas, drawable, png };
