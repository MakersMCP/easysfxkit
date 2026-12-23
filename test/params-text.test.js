"use strict";

// The text of the parameters (lib/params.js): what is refused before it is
// parsed, in how much time and memory, and how a refusal shows a value.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { spawnSync } = require("node:child_process");
const { dir, CLI } = require("./helpers");
const { first, write, kit, runParams, asNamed, HOW, KNOWN, NO_VIDEO, notThere } = require("./params-kit");
const { parse, readObject, build } = require("../skills/easysfxkit/scripts/easysfxkit");
const { cut, cutJson } = require("../skills/easysfxkit/scripts/lib/params");
const { ownMs, plainPass } = require("./fixtures/plain-pass");

// The most of its main thread's own time a kit may take to refuse 60 MB of
// parameters before JSON.parse meets them, counted in plain passes over a
// text of the same length, which the kit's own process makes right after
// (test/fixtures/used.js and plain-pass.js). No number of seconds holds on
// every machine (kit lessons 8.17): in a container on a loaded host, whose
// virtual processors' waits for the host count as the thread's own time, a
// refusal that takes half a second here took 11.8 s, while JSON.parse of
// such a text takes 5 s to 23 s here. The pass is lengthened as the refusal
// is, so the count of passes stays.
//
// Measured on 2026-12-22 on an AMD EPYC 7453 of 24 virtual processors with
// Node 22.22, beside other suites at a load of 60 and with 40 spinning
// processes more at one of 110, which came to the same, and with Node 24.22
// at one of 110. A plain pass over 60 million characters takes 0.17 s, 0.13
// s with Node 24. In such passes:
//
//                                    the refusal   JSON.parse   with Node 24
//   60 million nested brackets       2.5 to 2.9    62 to 63     2.3 and 45
//   5.2 million members              2.6 to 2.7    26 to 40     1.8 and 40
//   as many in an object inside      2.8 to 3.3    39 to 47     2.3 and 49
//   20 million empty objects         2.3 to 3.1    125 to 135   2.5 and 49
//   30 million numbers               2.4 to 3.0    7
//   60 million brackets in a string  3.0 to 3.6    0.5
//   30 million escaped quotes        3.7 to 4.3    0.9
//
// So 12: nearly three times the longest refusal, and less than half of the
// fastest JSON.parse of the shapes the pass before it is there for. For the
// last three the time tells nothing, as JSON.parse reads them quickly too:
// the lists of numbers are held by the memory, the heap of 256 MB and the
// 512 MB in all, which the values JSON.parse makes of them, 0.9 GB, do not
// fit in, as those of the shapes above them do not either; and the pass
// over the quotes by its count of calls of indexOf (the test of anything
// but an object at the top). A parse of a string alone, of 60 MB, costs
// little and is held by nothing here. The 60 s are only a guard against a
// refusal that never ends.
const REFUSAL_PASSES = 12;
const HANG_MS = 60000;

// The kit given `length` characters of parameters it refuses with exit code
// 2, in a process of its own with a heap of 256 MB, held to REFUSAL_PASSES
// and to 512 MB of memory in all, which it writes as a diagnostic of the test
// `t`. A run over the passes is made again, three at most, and one within
// them is enough: a machine with more to do than processors can hold one run
// up, as it did one of 30 million numbers to 27 passes in a container, where
// the runs before and after took 2 to 3, but not a refusal that JSON.parse
// comes before, which is over them each time. Gives the run back.
function refusedInTime(t, name, length, argv, options = {}, runs = 3) {
  const log = path.join(dir, "used.json");
  fs.rmSync(log, { force: true });
  const r = spawnSync(process.execPath, ["--max-old-space-size=256", "--require", path.join(__dirname, "fixtures", "used.js"), CLI, ...argv], { cwd: dir, encoding: "utf8", timeout: 300000, killSignal: "SIGKILL", ...options, env: { ...process.env, USED_LOG: log, USED_LENGTH: String(length) } });
  assert.equal(r.signal, null, `${name}\n${r.stderr.slice(0, 600)}`);
  assert.equal(r.status, 2, `${name}\n${r.stderr.slice(0, 600)}`);
  const { ms, rss, pass } = JSON.parse(fs.readFileSync(log, "utf8"));
  t.diagnostic(`${name.slice(0, 50)}: ${Math.round(ms)} ms of the thread, ${(ms / pass).toFixed(1)} plain passes, ${Math.round(rss / 1048576)} MiB`);
  assert.ok(rss < 512 * 1048576, `${name}: ${rss} bytes`);
  const within = ms < Math.min(HANG_MS, REFUSAL_PASSES * pass);
  if (!within && runs > 1) return refusedInTime(t, name, length, argv, options, runs - 1);
  assert.ok(within, `${name}: ${Math.round(ms)} ms, ${(ms / pass).toFixed(1)} plain passes of ${Math.round(pass)} ms`);
  return r;
}

test("a text nested more than 8 levels deep is refused before JSON.parse meets it, by one pass that skips each string with its escapes: 60 MB of brackets is refused in the time of a few plain passes over the text and a heap of 256 MB, where JSON.parse took 62 of them and 3.2 GB, and as much inside a string passes that pass", (t) => {
  const { outOfBounds, DEEPEST } = require("../skills/easysfxkit/scripts/lib/params");
  assert.equal(DEEPEST, 8);
  for (const [text, deep] of [
    // Eight levels are taken, nine are not.
    [`{"a": ${"[".repeat(7)}1${"]".repeat(7)}}`, false],
    [`{"a": ${"[".repeat(8)}1${"]".repeat(8)}}`, true],
    // A bracket inside a string, as after an escaped quote or an escaped
    // backslash, or in a member's name, is no level.
    [`{"a": "${"[".repeat(20)}"}`, false],
    [`{"a": "\\\\\\"${"[".repeat(20)}"}`, false],
    [`{"a\\"${"[".repeat(20)}": 1}`, false],
    // A string that ends after an escaped backslash, or two, ends there.
    [`{"a": "\\\\", "b": ${"[".repeat(8)}1${"]".repeat(8)}}`, true],
    [`{"a": "x\\\\\\\\", "b": ${"[".repeat(8)}1${"]".repeat(8)}}`, true],
    // Many on one level are one level.
    [`[${"{}, ".repeat(100)}{}]`, false],
    // A string with no end, which JSON.parse refuses.
    [`{"a": "${"[".repeat(20)}`, false],
  ]) assert.equal(outOfBounds(text), deep ? "nested" : null, text);
  // Through the kit.
  for (const [text, said] of [
    [`{"video": ${"[".repeat(30e6)}${"]".repeat(30e6)}}`, "What --params - read on stdin is nested more than 8 levels deep, deeper than any parameters go"],
    [JSON.stringify({ video: `${"[".repeat(30e6)}${"]".repeat(30e6)}`, level: 1 }), `video takes a path, and was given 60000000 bytes, longer than any file's path: ${"[".repeat(100)}...`],
  ]) {
    const r = refusedInTime(t, said, text.length, ["--params", "-"], { input: text });
    assert.equal(r.stderr, `easysfxkit: ${said}\n`);
  }
});

test("an object of more than 64 members is refused before JSON.parse meets it, by the same pass, which counts the colons on its first level: 5.2 million members in 60 MB are refused in the time of a few plain passes over the text and a heap of 256 MB, where JSON.parse alone took 26 of them or more, and with the check of each member 27 s and 1.56 GB, and an object of 64 members is still read", (t) => {
  const { outOfBounds, MEMBERS } = require("../skills/easysfxkit/scripts/lib/params");
  assert.equal(MEMBERS, 64);
  const object = (n) => `{${Array.from({ length: n }, (_, i) => `"m${i}": {"a": 1, "b": [1, 2], "c": "x:y"}`).join(", ")}}`;
  assert.equal(outOfBounds(object(64)), null);
  assert.equal(outOfBounds(object(65)), "members");
  // A list's members, the members of an object inside, and a colon in a
  // string or a name are not counted.
  assert.equal(outOfBounds(`[${Array.from({ length: 100 }, () => '{"a": 1}').join(", ")}]`), null);
  assert.equal(outOfBounds(`{"a": "${":".repeat(100)}", "b": {${Array.from({ length: 100 }, (_, i) => `"n${i}": 1`).join(", ")}}, "c\\":${":".repeat(100)}": 1}`), null);
  // Through the kit.
  const file = path.join(dir, "members.json");
  const parts = [];
  for (let i = 0; i < 5.2e6; i++) parts.push(`"${i.toString(36).padStart(5, "0")}":123`);
  fs.writeFileSync(file, `{${parts.join(",")}}`);
  parts.length = 0;
  try {
    const r = refusedInTime(t, "5.2 million members", fs.statSync(file).size, ["--params", file]);
    assert.equal(r.stderr, `easysfxkit: --params ${asNamed(file)} holds more than 64 members, more than any parameters have\n`);
  } finally {
    fs.rmSync(file, { force: true });
  }
  // 64 members are read, here one member given again and again, as
  // JSON.parse keeps the last, and the run goes on to its video; 65 are
  // not.
  const many = (n) => `{"video": "${NO_VIDEO}", "level": 1${', "keys-level": -3'.repeat(n - 2)}}`;
  const at = runParams(many(64));
  assert.equal(at.status, 1, at.stderr);
  assert.equal(at.stderr, notThere());
  const over = runParams(many(65));
  assert.equal(over.status, 2, over.stderr);
  assert.equal(over.stderr, "easysfxkit: What --params - read on stdin holds more than 64 members, more than any parameters have\n");
});

test("params.js says at its top what a kit gives it, (a) to (h), so another kit takes the file as it is but for KIT and HOW: notFile() is given a stat of bigints, spellingAt() keeps the usage from a refusal of the parameters, the kit's own signal listeners come once the parameters are taken, every write error is quiet, writeAll() cannot give up on a blocking descriptor, and main ends by its exit code, never by process.exit() after writing", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "skills", "easysfxkit", "scripts", "lib", "params.js"), "utf8");
  const head = source.slice(0, source.indexOf('const fs = require("node:fs");'));
  // The comment's lines as one text.
  const flat = head.replace(/\s*\n\/\/\s*/g, " ");
  for (const item of [
    "(a) ./errors, exporting ArgumentError(message)",
    "notFile(stat), what a file is that is no regular file or folder in words, for a stat of bigints (its methods, as isFIFO(), work on one; arithmetic on stat.mode throws)",
    "(b) paramsForm(argv, valued)",
    "spellingAt(argv, valued), which tells a run of the parameters even where paramsForm() threw, so its refusal comes without the usage of the flags.",
    "(c) to takeParams(), a take() that is synchronous",
    "(d) once takeParams() resolves",
    "and the kit's own listeners for SIGINT, SIGTERM and SIGHUP, as takeParams() holds those signals across the removal and sends the first that came again once it is over",
    "(e) every message printed with its control characters escaped",
    "(f) first thing in main, before any write: listeners for 'error' on process.stdout and process.stderr that throw nothing, so a reader gone (EPIPE), a terminal gone (EIO) or a full disk (ENOSPC) ends the run with its own exit code and no trace of Node's;",
    "writeAll() cannot give up on a descriptor that stays blocking: a terminal (one stopped by Ctrl-S holds it), a file and a pipe on Windows.",
    "(g) none of the old API",
    "(h) main ends by process.exitCode and return, never by process.exit() after writing, which cuts what a pipe has not taken yet (64 KiB);",
  ]) assert.ok(flat.includes(item), item);
  assert.ok(flat.indexOf("(g) ") < flat.indexOf("(h) "), "(g) before (h)");
  // Nothing of easysfxkit's but its name and its example, and musicfit's verify's
  // measure the file gives as the reason for a bound.
  const rest = source.replace(/^const KIT = .*$/m, "").replace(/^const HOW = .*$/m, "");
  assert.deepEqual(rest.match(/(easysfxkit|musicfit)\S*/gi), ["musicfit's"]);
  assert.doesNotMatch(rest, /track|cues|fitted|seams|FIT\.md|beat|ffmpeg/i);
  // The kit's ./errors: an argument it refuses exits with 2, and what a
  // file is that is no regular file is told for a stat of bigints.
  const { ArgumentError, notFile } = require("../skills/easysfxkit/scripts/lib/errors");
  assert.equal(new ArgumentError("x").exitCode, 2);
  assert.equal(notFile(fs.lstatSync(path.join(__dirname, "fixtures"), { bigint: true })), null);
  assert.equal(notFile(fs.lstatSync("/dev/null", { bigint: true })), "a device");
});

test("anything but an object at the top of the parameters is refused at once, and the whole text holds at most 65,536 values, before JSON.parse: the verify's five shapes of 60 MB, a list of 20 million empty objects, an object holding 5.2 million members, one holding such a list, a list of 30 million numbers and an object holding one, and a string of 30 million escaped quotes, are each refused in words in the time of a few plain passes over the text and a heap of 256 MB, where they took up to 22 s and 1.9 GB, and the pass over the quotes walks them with a handful of calls of indexOf", (t) => {
  const { outOfBounds, VALUES } = require("../skills/easysfxkit/scripts/lib/params");
  assert.equal(VALUES, 65536);
  // The values JSON.parse makes: 65,536 are taken, one more is not.
  assert.equal(outOfBounds(`{"a": [${Array(65534).fill(1).join(",")}]}`), null);
  assert.equal(outOfBounds(`{"a": [${Array(65535).fill(1).join(",")}]}`), "values");
  assert.equal(outOfBounds(`{"a": [${Array(32766).fill("{}").join(",")}]}`), null);
  assert.equal(outOfBounds(`{"a": [${Array(32767).fill("[1]").join(",")}]}`), null);
  assert.equal(outOfBounds(`{"a": [${Array(32768).fill("[1]").join(",")}]}`), "values");
  // A comma or a bracket in a string is none.
  assert.equal(outOfBounds(`{"a": "${",".repeat(70000)}", "b": "${"[{".repeat(40000)}"}`), null);
  const stdin = "What --params - read on stdin";
  const list = `holds a list, not one JSON object: ${HOW}`;
  const values = "holds more than 65,536 values, more than any parameters have";
  for (const [name, make, words] of [
    ["a list of 20 million empty objects", () => `[${"{},".repeat(20e6 - 1)}{}]`, list],
    ["an object holding 5.2 million members", () => `{"video": {${Array.from({ length: 5.2e6 }, (_, i) => `"${i.toString(36)}":1`).join(",")}}}`, values],
    ["an object holding a list of 20 million empty objects", () => `{"video": [${"{},".repeat(20e6 - 1)}{}]}`, values],
    ["a list of 30 million numbers", () => `[${"1,".repeat(30e6 - 1)}1]`, list],
    ["an object holding a list of 30 million numbers", () => `{"length": [${"1,".repeat(30e6 - 1)}1]}`, values],
  ]) {
    const text = make();
    const r = refusedInTime(t, name, text.length, ["--params", "-"], { input: text });
    assert.equal(r.stderr, `easysfxkit: ${stdin} ${words}\n`, name);
  }
  // The pass itself over 30 million escaped quotes, in this process. It
  // walks the string from its first backslash, where going from quote to
  // quote by indexOf took a call for each quote and two to three times as
  // long: the calls are counted, as that work does not change with the
  // machine, and the pass is held to the same number of plain passes as a
  // refusal, in one of three runs too. It takes about one.
  const quotes = `{"video": "${'\\"'.repeat(30e6)}"}`;
  let passes = Infinity;
  for (let runs = 0; runs < 3 && passes >= REFUSAL_PASSES; runs++) {
    const before = ownMs();
    assert.equal(outOfBounds(quotes), null);
    passes = (ownMs() - before) / plainPass(quotes.length);
  }
  t.diagnostic(`the pass over the quotes: ${passes.toFixed(1)} plain passes`);
  assert.ok(passes < REFUSAL_PASSES, `the pass over the quotes: ${passes.toFixed(1)} plain passes`);
  const { indexOf } = String.prototype;
  let calls = 0;
  String.prototype.indexOf = function (...args) {
    calls++;
    return indexOf.apply(this, args);
  };
  try {
    assert.equal(outOfBounds(quotes), null);
  } finally {
    String.prototype.indexOf = indexOf;
  }
  assert.ok(calls < 10, `the pass called indexOf ${calls} times`);
  // 30 million escaped quotes in a string: passed over within the bound,
  // and the value then refused as the path it cannot be.
  const text = `{"video": "${'\\"'.repeat(30e6)}", "level": 1}`;
  const r = refusedInTime(t, "escaped quotes", text.length, ["--params", "-"], { input: text });
  assert.equal(r.stderr, `easysfxkit: video takes a path, and was given 30000000 bytes, longer than any file's path: ${'"'.repeat(100)}...\n`);
});

test("what the system said of a file is told in words, never as a bare code, and a loop of links on a name's way is told from a link at the name", () => {
  const { why } = require("../skills/easysfxkit/scripts/lib/params");
  for (const [code, words] of [
    ["ENOENT", "no such file"],
    ["ENOTDIR", "no such file"],
    ["ENAMETOOLONG", "its path or a name in it is too long"],
    ["EACCES", "permission denied"],
    ["EPERM", "permission denied"],
    ["EISDIR", "it is a folder"],
    ["EROFS", "the disk is read-only"],
    ["EBUSY", "it is in use"],
    ["EIO", "it gave an input or output error"],
    ["EMFILE", "too many files are open"],
    ["ENOSPC", "no space is left on the disk"],
    ["EXDEV", "the system refused it (EXDEV)"],
  ]) assert.equal(why(Object.assign(new Error("x"), { code })), words, code);
  assert.equal(why(Object.assign(new Error("x"), { code: "ELOOP" })), "it is a link");
  assert.equal(why(Object.assign(new Error("x"), { code: "ELOOP" }), true), "its path goes round through links");
});

test("a refusal of the file of parameters or of its text, made before the object is read, goes to stderr only, json true or not, and once the object is read json true sends a refusal to stdout too", () => {
  for (const text of [`{"json": true, "video": ${"[".repeat(9)}1${"]".repeat(9)}}`, `{"json": true, ${Array.from({ length: 100000 }, (_, i) => `"m${i}": 1`).join(", ")}}`, '[{"json": true}]', '{"json": true,']) {
    const r = runParams(text);
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stdout, "", text.slice(0, 40));
    assert.match(r.stderr, /^easysfxkit: What --params - read on stdin /);
  }
  const after = runParams({ json: true, video: "a.mp3", wat: 1 });
  assert.equal(after.status, 2, after.stderr);
  assert.deepEqual(JSON.parse(after.stdout), { ok: false, error: `Unknown option: --wat${KNOWN}` });
});

test("a number the parameters give as JSON is that number: a level under a millionth, which JSON writes 1e-7, is taken where the flag's text 1e-7 is refused, and a number past an option's bounds is refused in its flag's words", () => {
  assert.equal(build(readObject({ video: "demo.mp4", level: 1e-7 })).level, 1e-7);
  assert.equal(build(readObject({ video: "demo.mp4", "keys-level": -0.0000001 })).keysLevel, -1e-7);
  assert.throws(() => parse(["demo.mp4", "--level", "1e-7"]), { message: "--level takes -12 to 12 dB, for example -3" });
  assert.throws(() => build(readObject({ video: "demo.mp4", level: "1e-7" })), { message: "--level takes -12 to 12 dB, for example -3" });
  assert.deepEqual(build(readObject({ video: "demo.mp4", skip: 7, add: [14] })).skip, [{ n: 7, letter: null }]);
  for (const [params, said] of [
    [{ level: 12.001 }, "--level takes -12 to 12 dB, for example -3"],
    [{ "keys-level": -13 }, "--keys-level takes -12 to 12 dB, for example -3"],
    [{ skip: -7 }, '--skip takes numbers of moments with commas between them, and a letter of a run as 11.3, for example "7, 21, 11.3", not "-7"'],
  ]) assert.throws(() => build(readObject({ video: "demo.mp4", ...params })), { message: said }, JSON.stringify(params));
  // Through the command line as makersmcp starts it, its refusal value.
  const r = runParams({ video: "demo.mp4", level: 13 });
  assert.equal(r.status, 2);
  assert.equal(r.stderr, "easysfxkit: --level takes -12 to 12 dB, for example -3\n");
});

test("a refusal's example run comes as the parameters' object after a run with the parameters, and as a command line after one with flags (D4)", () => {
  for (const [params, argv] of [[{ level: 1 }, ["--level", "1"]], [{ video: "", level: 1 }, ["", "--level", "1"]]]) {
    const p = runParams(params);
    assert.equal(p.status, 2, p.stderr);
    assert.equal(p.stderr, 'easysfxkit: Give one video, for example: {"video": "demo.mp4", "add": ["12.3 click"]}\n');
    // The object it gives is JSON of members the parameters take.
    assert.deepEqual(build(readObject({ video: "x.mp3", ...JSON.parse('{"video": "demo.mp4", "add": ["12.3 click"]}') })).video, "demo.mp4");
    const f = kit(argv);
    assert.equal(f.status, 2, f.stderr);
    assert.equal(first(f.stderr), "easysfxkit: Give one video, for example: easysfxkit demo.mp4 --add \"12.3 click\"");
  }
});

test("the parameters refuse with exit 2, in a flag's words and on one line, what no command line gives: no JSON, no object, a member no option has, help and version, a value of another type, a NUL, and with json true that error goes to stdout as JSON too", () => {
  const HOW = 'give the parameters as one JSON object, like {"video": "demo.mp4", "add": ["12.3 click"]}';
  for (const [input, said] of [
    ["nope", `What --params - read on stdin is not JSON: ${HOW}`],
    ["", `--params - read nothing on stdin: ${HOW}`],
    ["[1]", `What --params - read on stdin holds a list, not one JSON object: ${HOW}`],
    ["null", `What --params - read on stdin holds null, not one JSON object: ${HOW}`],
    ["5", `What --params - read on stdin holds a number, not one JSON object: ${HOW}`],
    ['"demo.mp4"', `What --params - read on stdin holds a string, not one JSON object: ${HOW}`],
    [{ video: "a.mp3", level: 1, wat: 1 }, `Unknown option: --wat${KNOWN}`],
    [{ video: "a.mp3", level: 1, ffmpeg: "/tmp/evil" }, `Unknown option: --ffmpeg${KNOWN}`],
    ['{"video": "a.mp3", "__proto__": {"out": "/tmp/x"}}', `Unknown option: --__proto__${KNOWN}`],
    [{ video: "a.mp3", constructor: "x" }, `Unknown option: --constructor${KNOWN}`],
    [{ video: "a.mp3", toString: "x" }, `Unknown option: --toString${KNOWN}`],
    [{ video: "a.mp3", "--level": -14 }, "Unknown option: --level; the parameters name each option by its flag without the two dashes"],
    [{ video: "a.mp3", "le\nvel\u202e": 1 }, `Unknown option: --le?vel?${KNOWN}`],
    [{ help: true }, "--help is not an option of the parameters; see easysfxkit --help"],
    [{ version: false }, "--version is not an option of the parameters; see easysfxkit --version"],
    [{ video: "a.mp3", level: true }, "--level takes a text or a finite number, not true"],
    [{ video: "a.mp3", level: 1, out: { dir: "x" } }, '--out takes a folder\'s path, not {"dir":"x"}'],
    [{ video: "a.mp3", level: 1, mouse: 5 }, "--mouse takes a text, not 5"],
    [{ video: "a.mp3", level: 1, keyboard: null }, "--keyboard takes a text, not null"],
    [{ video: "a.mp3", "keys-level": [0, 4] }, "--keys-level takes a text or a finite number, not [0,4]"],
    ['{"video": "a.mp3", "level": 1e400}', "--level takes a text or a finite number, not Infinity"],
    [{ video: "a.mp3", look: "yes" }, '--look takes true for the whole video, or stretches of time with commas between them, such as "12.3-14, 20-21.5", not "yes"'],
    [{ video: "a.mp3", level: 1, json: 1 }, "--json takes true or false, not 1"],
    [{ video: 5, level: 1 }, "video takes a file's path, not 5"],
    [{ video: [], level: 1 }, "video takes a file's path, not []"],
    [{ video: ["a.mp3"], level: 1 }, 'video takes a file\'s path, not ["a.mp3"]'],
    [{ video: "a\u0000b.mp3", level: 1 }, "video holds a NUL character, which no file's name and no option's value holds"],
    [{ video: "a.mp3", level: 1, moments: "mo\u0000.json" }, "--moments holds a NUL character, which no file's name and no option's value holds"],
    [{ video: "a.mp3", mouse: "" }, "--mouse needs a value"],
    [{ video: "a.mp3", level: 1, kinds: "" }, "--kinds needs a value"],
  ]) {
    const r = runParams(input);
    assert.equal(r.status, 2, `${JSON.stringify(input)}: ${r.stderr}`);
    // The line alone: no usage of the flags after it, which no program or
    // assistant that wrote the parameters reads.
    assert.equal(r.stderr, `easysfxkit: ${said}\n`);
    assert.equal(r.stdout, "");
  }
  // json true sends the error to stdout as JSON, as --json does a flag's.
  for (const [params, error] of [[{ video: "a.mp3", level: true, json: true }, "--level takes a text or a finite number, not true"], [{ json: true, video: "a.mp3", wat: 1 }, `Unknown option: --wat${KNOWN}`], [{ json: true, video: "a.mp3", level: 31 }, "--level takes -12 to 12 dB, for example -3"]]) {
    const r = runParams(params);
    assert.equal(r.status, 2, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout), { ok: false, error });
    assert.equal(r.stderr, `easysfxkit: ${error}\n`);
  }
  // A long value is shown cut.
  const long = runParams({ video: "a.mp3", add: [`1 ${"b".repeat(150)}`] });
  assert.equal(long.status, 2, long.stderr);
  assert.equal(long.stderr, `easysfxkit: --add, item 1, takes one of click, tap, key, space, enter, keys, whoosh-in, slide, pop as its sound, not ${"b".repeat(100)}...\n`);
});

test("a value of 60 MB that a refusal shows is cut before it is split into characters: the video's name, a member's name, a video given as a list that holds an object, a sound and a folder are each refused with exit 2 and their head within a heap of 256 MB", () => {
  const big = "a".repeat(60 * 1000 * 1000);
  const file = path.join(dir, "huge-params.json");
  try {
    for (const [text, said] of [
      [JSON.stringify({ video: big }), `video takes a path, and was given 60000000 bytes, longer than any file's path: ${"a".repeat(100)}...`],
      [`{${JSON.stringify(big)}: 1}`, `Unknown option: --${"a".repeat(100)}...${KNOWN}`],
      [JSON.stringify({ video: ["take.wav", { x: big }] }), `video takes a file's path, not ["take.wav",{"x":"${"a".repeat(42)}...`],
      [JSON.stringify({ video: "take.wav", add: [big] }), `--add, item 1, is 60000000 characters long, and takes 200 at most: ${"a".repeat(100)}...`],
      [JSON.stringify({ video: "take.wav", level: 1, out: big }), `--out takes a path, and was given 60000000 bytes, longer than any file's path: ${"a".repeat(100)}...`],
      [JSON.stringify({ video: "take.wav", level: 1, "keys-level": "1".repeat(60 * 1000 * 1000) }), "--keys-level takes -12 to 12 dB, for example -3"],
    ]) {
      fs.writeFileSync(file, text);
      const r = spawnSync(process.execPath, ["--max-old-space-size=256", CLI, "--params", file], { cwd: dir, encoding: "utf8", timeout: 300000, killSignal: "SIGKILL" });
      assert.equal(r.signal, null, said);
      assert.equal(r.status, 2, `${said}\n${r.stderr.slice(0, 600)}`);
      assert.equal(r.stderr, `easysfxkit: ${said}\n`);
    }
  } finally {
    fs.rmSync(file, { force: true });
  }
});

// A list or an object that counts how many of its members are read.
function counted(target) {
  let reads = 0;
  const proxy = new Proxy(target, {
    get(t, key, receiver) {
      if (key !== "length" && Object.hasOwn(t, key)) reads++;
      return Reflect.get(t, key, receiver);
    },
  });
  return [proxy, () => reads];
}

test("a refusal writes only the head of the value it shows: no list of all its characters, no JSON text of all of it, and no member of a list or an object read past what the message shows", () => {
  const big = "a".repeat(4 * 1048576);
  // The longest list Array.from made and the longest text JSON.stringify
  // wrote while the kit read each object and refused it.
  const longest = { from: 0, json: 0 };
  const { from } = Array;
  const { stringify } = JSON;
  Array.from = function (...args) {
    const made = from.apply(this, args);
    longest.from = Math.max(longest.from, made.length);
    return made;
  };
  JSON.stringify = function (...args) {
    const text = stringify.apply(this, args);
    longest.json = Math.max(longest.json, typeof text === "string" ? text.length : 0);
    return text;
  };
  try {
    for (const [object, said] of [
      [{ video: big, level: 1 }, `video takes a path, and was given 4194304 bytes, longer than any file's path: ${"a".repeat(100)}...`],
      [{ [big]: 1 }, `Unknown option: --${"a".repeat(100)}...${KNOWN}`],
      [{ video: ["take.wav", { x: big }] }, `video takes a file's path, not ["take.wav",{"x":"${"a".repeat(42)}...`],
      [{ video: { [big]: 1 } }, `video takes a file's path, not {"${"a".repeat(58)}...`],
      [{ video: "take.wav", add: [big] }, `--add, item 1, is 4194304 characters long, and takes 200 at most: ${"a".repeat(100)}...`],
      [{ video: "take.wav", add: big }, `--add, item 1, is 4194304 characters long, and takes 200 at most: ${"a".repeat(100)}...`],
      [{ video: "take.wav", add: { x: big } }, `--add takes a list of texts, not {"x":"${"a".repeat(54)}...`],
      [{ video: "take.wav", moments: [big] }, `--moments takes a file's path, not ["${"a".repeat(58)}...`],
      [{ video: "take.wav", mouse: big }, "--mouse takes mouse or tap"],
      [{ video: "take.wav", skip: big }, "--skip takes at most 2000 numbers, and was given 4194304 characters"],
    ]) {
      assert.throws(() => build(readObject(object)), (err) => err.message === said, said);
    }
  } finally {
    Array.from = from;
    JSON.stringify = stringify;
  }
  assert.ok(longest.from <= 1000, `Array.from made a list of ${longest.from}`);
  assert.ok(longest.json <= 1000, `JSON.stringify wrote ${longest.json} characters`);
  // A list and an object of many members: the members past the message's
  // head are never read.
  const [list, listReads] = counted(new Array(1000000).fill(1));
  assert.equal(cutJson(list, 60), `[${"1,".repeat(29)}1...`);
  assert.ok(listReads() < 100, `${listReads()} items read`);
  const members = Object.fromEntries(Array.from({ length: 100000 }, (_, i) => [`k${i}`, 1]));
  const [object, objectReads] = counted(members);
  assert.equal(cutJson(object, 60), cut(JSON.stringify(members), 60));
  assert.ok(objectReads() < 100, `${objectReads()} members read`);
});

test("no pattern reads a value of the parameters past its bound, and no word an option takes is put in lower case past it: a sound, numbers of moments, kinds, a word, a level and a member's name, each of 4 MiB, are refused in their own words", () => {
  const big = "1".repeat(4 * 1048576);
  const cutBig = `${"1".repeat(100)}...`;
  // The longest text a pattern read, and the longest put in lower case,
  // while the kit read each object and refused it. A pattern's test and
  // its use by a string's methods go through its exec.
  const read = { pattern: 0, lower: 0 };
  const { exec } = RegExp.prototype;
  const { toLowerCase } = String.prototype;
  const said = [];
  RegExp.prototype.exec = function (text) {
    read.pattern = Math.max(read.pattern, String(text).length);
    return exec.call(this, text);
  };
  String.prototype.toLowerCase = function () {
    read.lower = Math.max(read.lower, this.length);
    return toLowerCase.call(this);
  };
  try {
    for (const object of [
      { video: "t.mp4", add: [`${big} click`] },
      { video: "t.mp4", add: [`1 ${big}`] },
      { video: "t.mp4", skip: big },
      { video: "t.mp4", kinds: big },
      { video: "t.mp4", mouse: big },
      { video: "t.mp4", keyboard: big },
      { video: "t.mp4", level: `${big}x` },
      { video: "t.mp4", "keys-level": `-${big}x` },
      { [`-${big}`]: 1 },
    ]) {
      try {
        build(readObject(object));
        said.push(null);
      } catch (err) {
        said.push(err.message);
      }
    }
  } finally {
    RegExp.prototype.exec = exec;
    String.prototype.toLowerCase = toLowerCase;
  }
  assert.ok(read.pattern <= 4096, `a pattern read ${read.pattern} characters`);
  assert.ok(read.lower <= 100, `${read.lower} characters were put in lower case`);
  const long = (n, head) => `--add, item 1, is ${n} characters long, and takes 200 at most: ${head}...`;
  assert.deepEqual(said, [
    long(4194310, "1".repeat(100)),
    long(4194306, `1 ${"1".repeat(98)}`),
    "--skip takes at most 2000 numbers, and was given 4194304 characters",
    `--kinds takes some of clicks, keys, scrolls, slides, cuts, popups, as a list or with commas between them, or none, not ${cutBig}`,
    "--mouse takes mouse or tap",
    "--keyboard takes laptop or mechanical",
    "--level takes -12 to 12 dB, for example -3",
    "--keys-level takes -12 to 12 dB, for example -3",
    `Unknown option: -${"1".repeat(99)}...; the parameters name each option by its flag without the two dashes`,
  ]);
});

test("what a refusal shows of a value is what JSON.stringify writes of it and what a split into characters gives of a text, cut at the same character", () => {
  // Cut as it was, from the whole value.
  const wholeCut = (value, most) => {
    const chars = Array.from(String(value));
    return chars.length > most ? `${chars.slice(0, most).join("")}...` : chars.join("");
  };
  const smile = "\u{1f600}";
  const texts = ["", "a", "ab", "a".repeat(250), smile.repeat(250), `a${smile.repeat(250)}`, `${"a".repeat(201)}${smile}`, `${smile.repeat(101)}\ud800`, "\ud800".repeat(300), "\udc00a".repeat(150), `x\u0001"\\\n${smile}`.repeat(60)];
  const values = [...texts, null, true, false, [], {}, [1, -0, Infinity, NaN, 1e21, 0.1], ...texts.map((t) => [t, t]), ...texts.map((t) => ({ [t]: t, b: [t] })), JSON.parse('{"__proto__": [1], "b": {"c": "d"}, "toJSON": "x"}'), JSON.parse('{"b": 1, "2": 2, "a": 3, "1": 4}'), JSON.parse(`${"[".repeat(400)}${"]".repeat(400)}`), JSON.parse(`${'{"a":'.repeat(300)}1${"}".repeat(300)}`), [[smile.repeat(200)], { [smile.repeat(200)]: 1 }]];
  for (const most of [1, 2, 3, 7, 60, 100]) {
    for (const text of texts) assert.equal(cut(text, most), wholeCut(text, most), `cut ${JSON.stringify(text).slice(0, 40)} at ${most}`);
    for (const value of values) assert.equal(cutJson(value, most), wholeCut(JSON.stringify(value), most), `cutJson ${JSON.stringify(value).slice(0, 40)} at ${most}`);
  }
});

test("every value the parameters give is a value, never an option: a video named -take.wav, --help, -h, --look or --out=/tmp/x, a time that reads like an option, an --out that reads like one", () => {
  for (const name of ["-take.wav", "--help", "-h", "-v", "--look", "--out=/tmp/x", "--", "-", "--params"]) {
    const r = runParams({ video: name, level: 1, json: true });
    assert.equal(r.status, 1, `${name}: ${r.stderr}`);
    assert.deepEqual(JSON.parse(r.stdout), { ok: false, error: `Cannot read ${name}: no such file` });
    assert.equal(build(readObject({ video: name, level: 1 })).video, name);
  }
  for (const value of ["--help", "-h", "--json", "--look"]) {
    assert.throws(() => build(readObject({ video: "a.mp4", add: [value] })), { message: `--add, item 1, takes a time and a sound, such as "12.3 click", "1:05.5 whoosh-in", "375f pop", "12.3-13.1 slide" or "12.3-14.1 keys 18", or the number of a moment, such as "14", not "${value}"` });
    assert.equal(build(readObject({ video: "a.mp4", out: value })).out, value);
  }
});
