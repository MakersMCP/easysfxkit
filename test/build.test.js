"use strict";

// How a call is taken: both readers, the flags and the parameters, make the
// same options or refuse in the same words, and nothing in it opens a file.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { REFUSALS, TAKEN, DEFAULTS, argvOf } = require("./cases");
const { LIB, probed } = require("./helpers");
const { parse, readObject, build } = require("../skills/easysfxkit/scripts/easysfxkit");
const { ArgumentError } = require(path.join(LIB, "errors"));
const { placeOf, parseAdd, WORDS, KINDS } = require(path.join(LIB, "words"));

const fromParams = (object) => build(readObject(object));
const words = (run) => {
  try {
    return { taken: run() };
  } catch (err) {
    assert.ok(err instanceof ArgumentError, err.stack);
    assert.equal(err.exitCode, 2);
    return { refused: err.message };
  }
};

test("each wrong call is refused in the kit's words as an argument's error, on one line, the same through the parameters and the flags", () => {
  for (const [params, expected, only] of REFUSALS) {
    const said = words(() => fromParams(params));
    assert.match(said.refused || JSON.stringify(said), expected);
    assert.ok(said.refused.length < 700, said.refused);
    if (only) continue;
    const flags = words(() => parse(argvOf(params)));
    // The example is the parameters' object for one and a command for the other,
    // and the flags' usage, which follows, lists what the parameters name here.
    const plain = (text) => text.replace(/for example: .*$|; the parameters are .*$/, "");
    // A flag with nothing after it is told before what it is for.
    assert.equal(plain(flags.refused || JSON.stringify(flags)), plain(said.refused));
  }
});

test("each right call makes the options the contract names, the same through the parameters and the flags", () => {
  for (const [params, more, only] of TAKEN) {
    const want = { ...DEFAULTS, video: params.video, ...more };
    assert.deepEqual(fromParams(params), want);
    if (!only) assert.deepEqual(parse(argvOf(params)), want);
  }
});

test("on the command line a flag takes the next word, --add once for each sound, and what is wrong there alone is said", () => {
  assert.deepEqual(parse(["demo.mp4", "--add", "1 click", "--level", "-3", "--add", "2 tap"]), { ...DEFAULTS, video: "demo.mp4", level: -3, add: [parseAdd("1 click", 1), parseAdd("2 tap", 2)] });
  for (const [argv, expected] of [
    [["demo.mp4", "--add"], /^--add needs a value$/],
    [["demo.mp4", "--out="], /^--out needs a value$/],
    [["demo.mp4", "--add", "--json"], /^--add needs a value$/],
    [["demo.mp4", "two.mp4"], /^Give one video, for example: easysfxkit demo\.mp4 --add "12\.3 click"$/],
    [["--video", "demo.mp4"], /^Unknown option: --video$/],
    [["-x"], /^Unknown option: -x$/],
    // By its name alone, as what follows can hold a password.
    [["--wat=//ada:word@files.example/x"], /^Unknown option: --wat$/],
    [["-wat=//ada:word@files.example/x"], /^Unknown option: -wat$/],
  ]) assert.match(words(() => parse(argv)).refused, expected);
  assert.deepEqual(parse(["--help", "whatever"]), { help: true, version: false, json: false });
});

test("a time of add becomes a place in the video, frames at its own rate, and one past its end or counted in frames of an uneven video is refused", () => {
  const info = probed({ seconds: 10, fps: 25 });
  const at = (text, video = info) => placeOf(parseAdd(text, 3), video);
  assert.deepEqual(at("1.23456789 click"), { from: 1.234568, to: null });
  assert.deepEqual(at("30f click"), { from: 1.2, to: null });
  assert.deepEqual(at("30f-2.2 slide"), { from: 1.2, to: 2.2 });
  assert.deepEqual(at("10f click", probed({ fps: 30000 / 1001 })), { from: 0.333667, to: null });
  for (const [text, expected, video] of [
    ["10 click", /^--add, item 3, is at 10 s, and the video ends at 10 s$/],
    ["9-10.5 slide", /^--add, item 3, is at 10\.5 s, and the video ends at 10 s$/],
    ["50f-1.5 slide", /^--add, item 3, ends its stretch where it starts, or before$/],
    ["25f-50f keys 21", /^--add, item 3, puts 21 keys in 1 s, and easysfxkit takes at most 20 a second$/],
    ["30f click", /^--add, item 3, counts frames, and this video has no steady frame rate/, probed({ steady: false })],
  ]) assert.match(words(() => at(text, video)).refused, expected);
});

test("a long value is refused in the time of a short one: no pattern of the call reads past a value's bound", () => {
  const long = "1".repeat(1 << 20);
  const began = process.hrtime.bigint();
  for (const params of [{ level: long }, { mouse: long }, { kinds: `${long},` }, { skip: long }, { "sound-tracks": long }, { add: [`${long} click`] }, { add: [`1 ${long}`] }]) assert.ok(words(() => fromParams({ video: "d.mp4", ...params })).refused.length < 700);
  assert.ok(Number(process.hrtime.bigint() - began) / 1e6 < 1000);
});

test("the objects README.md and SKILL.md show are calls the kit takes, and both name every option, every sound and every kind", () => {
  for (const name of ["README.md", "skills/easysfxkit/SKILL.md"]) {
    const text = fs.readFileSync(path.join(__dirname, "..", name), "utf8");
    const shown = [...text.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => JSON.parse(m[1]));
    assert.ok(shown.length, name);
    for (const object of shown) fromParams(object);
    for (const option of ["video", "add", "moments", "skip", "kinds", "mouse", "keyboard", "level", "keys-level", "sound-tracks", "look"]) assert.ok(text.includes(`\`${option}\``), `${name} does not name ${option}`);
    for (const word of WORDS.keys()) assert.ok(text.includes(word), `${name} does not name ${word}`);
    for (const m of text.matchAll(/`"([^"`]*)"`/g)) if (/^\d/.test(m[1]) && / /.test(m[1]) && !m[1].includes(",")) parseAdd(m[1], 1);
    // No em dash or en dash.
    assert.doesNotMatch(text, /[\u2013\u2014]/, name);
  }
  const readme = fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf8");
  for (const kind of KINDS.keys()) assert.ok(readme.includes(`\`${kind}\``), kind);
});
