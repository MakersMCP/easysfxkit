"use strict";

// How texts, pictures and work outside the main thread are made
// (lib/report.js, lib/draw.js, lib/thread.js).

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");
const { dir, LIB, FFMPEG } = require("./helpers");
const { terminal, oneLine, toJson, md } = require(path.join(LIB, "report"));
const { canvas, drawable, png } = require(path.join(LIB, "draw"));
const { inThread } = require(path.join(LIB, "thread"));

test("a name reaches a terminal on one line with nothing that acts on it, a page without Markdown of its own, and JSON as escapes that read back the same", () => {
  const name = "a\x1b[31m\nb\u202ec\x9b\u2028.mp4";
  assert.equal(oneLine(name), "a?[31m?b?c??.mp4");
  assert.equal(terminal("one\ntwo\t"), "one\ntwo?");
  assert.equal(oneLine("\u2764\ufe0f"), "\u2764\ufe0f");
  const text = toJson({ name }, 2);
  assert.doesNotMatch(text, /[\x1b\x9b\u202e\u2028]/);
  assert.deepEqual(JSON.parse(text), { name });
  assert.equal(md("# a [b](c) <i> `x` *y*\n- z &amp;"), "\\# a \\[b\\](c) &lt;i\\> \\`x\\` \\*y\\*?- z &amp;amp;");
  assert.equal(md("1. go"), "1\\. go");
});

test("a sheet's canvas takes pieces of pictures, also over its edges, and its PNG reads back as it was drawn", async () => {
  const c = canvas(40, 20, "#102030");
  const piece = Buffer.alloc(8 * 6 * 3, 200);
  c.image(-3, -2, 8, 6, piece);
  c.image(36, 17, 8, 6, piece);
  c.image(50, 50, 8, 6, piece);
  c.rect(10, 10, 2, 2, "#ff0000");
  c.text(20, 2, "7a", "#ffffff", 1);
  const file = path.join(dir, "sheet.png");
  fs.writeFileSync(file, await png(c));
  const read = spawnSync(FFMPEG, ["-v", "error", "-i", file, "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], { maxBuffer: 1 << 20 });
  assert.ok(read.stdout.equals(c.px), String(read.stderr));
  const at = (x, y) => [...c.px.subarray((y * 40 + x) * 3, (y * 40 + x) * 3 + 3)];
  assert.deepEqual([at(0, 0), at(4, 3), at(5, 3), at(4, 4), at(36, 17), at(39, 19), at(35, 17), at(10, 10)], [[200, 200, 200], [200, 200, 200], [16, 32, 48], [16, 32, 48], [200, 200, 200], [200, 200, 200], [16, 32, 48], [255, 0, 0]]);
  assert.deepEqual([drawable("Şarkı.mp4"), drawable("Привет.mp4")], ["SARKI.MP4", null]);
});

test("a function of the kit runs in a thread of its own while the main one stays free, and its error is the caller's", async () => {
  assert.deepEqual(await inThread("words", "parseAdd", ["1.5 click", 4]), { at: 4, from: { seconds: 1.5 }, to: null, word: "click", count: null });
  await assert.rejects(inThread("words", "parseAdd", ["soon", 4]), /takes a time and a sound/);
});

test("the README has the words of --help as they are, and the lines it shows for the terminal are ones the kit takes", () => {
  const { parse } = require("../skills/easysfxkit/scripts/easysfxkit");
  const root = path.join(__dirname, "..");
  const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
  const help = spawnSync(process.execPath, [path.join(root, "skills/easysfxkit/scripts/easysfxkit.js"), "--help"], { encoding: "utf8" }).stdout.trimEnd();
  assert.ok(readme.includes(`\n\`\`\`\n${help}\n\`\`\`\n`));
  const lines = [...readme.matchAll(/^npx easysfxkit@latest (?!--params)(.*)$/gm)].map(([, line]) => parse([...line.matchAll(/"([^"]*)"|(\S+)/g)].map(([, quoted, bare]) => quoted ?? bare)));
  assert.equal(lines.length, 6);
  for (const line of lines) assert.equal(line.video, "demo.mp4");
});
