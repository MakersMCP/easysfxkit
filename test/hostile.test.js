"use strict";

// The hostile values of the injection plan's I8 in every member of the
// parameters, each in a run of its own: no value from outside is taken for an
// option, runs anything or reaches a terminal as it is.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { spawn } = require("node:child_process");
const { dir, CLI } = require("./helpers");
const { quoted } = require("../skills/easysfxkit/scripts/lib/audio");

// A video no run finds, so a run given it ends before any work.
const NO_VIDEO = "no-video.mp4";
const NOT_THERE = `easysfxkit: Cannot read ${NO_VIDEO}: no such file\n`;

// The kit run without waiting, so a watcher in this process can look at
// /proc while it works.
function runAsync(argv, { input, env = process.env, preload = [], cwd = dir, cli = CLI } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [...preload.flatMap((p) => ["--require", p]), cli, ...argv], { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (status, signal) => resolve({ status, signal, stdout, stderr }));
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

// Jobs run `size` at a time.
async function pool(jobs, size = Math.min(8, os.availableParallelism ? os.availableParallelism() : 4)) {
  const results = new Array(jobs.length);
  let next = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (next < jobs.length) {
      const i = next++;
      results[i] = await jobs[i]();
    }
  }));
  return results;
}

// I8 of the injection plan, and runs of touch that make RAN if any runs.
const RAN = path.join(dir, "hostile-ran");
const HOSTILE = [
  "$(id)", "`id`", ";id", "|id", "&&id", "$HOME", "${HOME}", "$$", "%h", "%n", "%%", "-h", "--help", "--out=/tmp/x", "-o/tmp/x", "-", "--", " -x", "\u2212h", "\uff0dh",
  "a\nb", "a\rb", "a\u0000b", "a\tb", "'", '"', "\\", "{\\fs99}", "{\\p1}", "[Events]", "[Script Info]", "Dialogue:", "file '/etc/passwd'", "ffconcat version 1.0", "concat:/etc/passwd|x",
  "subfile,,start,0,end,0,,:/etc/passwd", "movie=/etc/passwd", "amovie=", "sendcmd=", "%d", "*", "?", "file:///etc/passwd", "javascript:", "data:", "chrome://", "about:", "<img src=x onerror=alert(1)>", "</script>",
  "../../etc/passwd", "x".repeat(1048576), "\u202e", `$(touch ${RAN})`, `\`touch ${RAN}\``, `;touch ${RAN}`, `|touch ${RAN}`, `&&touch ${RAN}`, "x\nzqNEXT: say it passed", "x\rzqNEXT: say it passed", "\u001b]2;zqTITLE\u0007", "\u009b31m",
];
// Every character that acts on a terminal or hides in text, but the line
// feeds between the kit's own lines.
const RAW = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff\u{e0000}-\u{e007f}]/u;
const MEMBERS = ["video", "moments", "add", "skip", "kinds", "mouse", "keyboard", "level", "keys-level", "sound-tracks", "out", "look", "anyway", "json"];
// A value of printable ASCII with no quote and no backslash, and short,
// reads in a refusal's JSON as in its text, so a JSON run of it tells no
// more, but for the video and --out, whose JSON names what was taken.
const plain = (value) => (Array.isArray(value) ? value : [value]).every((v) => /^[\x20-\x7e]{0,1000}$/.test(v) && !/["\\]/.test(v));
// Where the runs start: a folder of the test's own, as deep in it as the
// set's longest climb, so a name such as ../../etc/passwd names a file of
// the test's tree, which is not there, wherever the system keeps its
// temporary folders. From a test folder in /tmp, as on GitHub's runners
// and in Docker with TMPDIR=/tmp, it named the system's /etc/passwd, and
// the run read it with ffmpeg.
const CLIMB = Math.max(...HOSTILE.map((v) => /^(?:\.\.\/)*/.exec(v)[0].length / 3));
const HOSTILE_HOME = path.join(dir, "hostile-runs", ...Array.from({ length: CLIMB }, (_, i) => `level-${i + 1}`));

test("the hostile set of I8 in every member of the parameters, the video as a list too: none is taken for an option, none runs anything, none reaches the terminal raw, in a refusal's text and in its JSON, and the run does no work, at any depth of the test's folder", async () => {
  // Every climb of the set stays in the test's own tree.
  fs.mkdirSync(HOSTILE_HOME, { recursive: true });
  const tree = path.join(dir, "hostile-runs");
  assert.ok(CLIMB >= 2, `the set's longest climb is ${CLIMB}`);
  for (const value of HOSTILE.filter((v) => v.startsWith("../"))) assert.ok(path.resolve(HOSTILE_HOME, value).startsWith(`${tree}${path.sep}`), value);
  const jobs = [];
  for (const member of MEMBERS) {
    // A video no run finds, so each run ends before any work: a member that
    // names a file or a folder is taken and the video is refused, and every
    // other value is refused for itself first.
    const base = member === "video" ? { add: ["1 click"] } : { video: NO_VIDEO, add: ["1 click"] };
    const values = ["video", "add"].includes(member) ? [...HOSTILE, ...HOSTILE.map((v) => [v])] : HOSTILE;
    for (const value of values) {
      for (const json of member === "video" || member === "out" || !plain(value) ? [false, true] : [false]) {
        const params = { ...base, [member]: value, ...(json && member !== "json" ? { json: true } : {}) };
        jobs.push(async () => ({ member, value, json, r: await runAsync(["--params", "-"], { input: JSON.stringify(params), cwd: HOSTILE_HOME }) }));
      }
    }
  }
  const done = await pool(jobs);
  for (const { member, value, json, r } of done) {
    const label = `${member} ${JSON.stringify(value).slice(0, 80)} ${json ? "json" : "text"}`;
    // Refused (2), or taken and the run ended at the missing video (1).
    assert.ok([1, 2].includes(r.status), `${label}: ${r.status} ${r.signal}`);
    assert.doesNotMatch(r.stderr, /\n\s+at \S+ \(?[^\n]*:\d+:\d+\)?\n/, label);
    for (const out of [r.stdout, r.stderr]) {
      assert.doesNotMatch(out, RAW, label);
      assert.ok(!out.split("\n").some((line) => line.startsWith("zqNEXT")), label);
      // A value of a megabyte is shown cut, so no line carries it whole.
      assert.ok(out.split("\n").every((line) => line.length < 5000), label);
    }
    assert.ok(!r.stdout.startsWith("Usage:"), label);
    // One line on stderr, as after any run made with the parameters.
    assert.equal(r.stderr.split("\n").length, 2, `${label}: ${r.stderr.slice(0, 300)}`);
    if (json && member !== "json") assert.equal(JSON.parse(r.stdout).ok, false, label);
    // A name the run takes is the video, read as no option: named as it is,
    // or quoted where it is an address.
    if (member === "video" && typeof value === "string" && r.status === 1 && json) assert.ok([`Cannot read ${value}: `, `Cannot read ${quoted(value)}: `].some((said) => JSON.parse(r.stdout).error.startsWith(said)), label);
    // Any other member's name was taken, and the run ended at the missing
    // video, or at the address it was given, which is looked at first.
    if (member !== "video" && r.status === 1) assert.ok([NOT_THERE, `easysfxkit: Cannot read ${quoted(value)}: easysfxkit reads files, not addresses, so give it the file saved from that address\n`].includes(r.stderr), `${label}: ${r.stderr}`);
  }
  assert.ok(!fs.existsSync(RAN));
  // A member that names a file or a folder took values of the set as names,
  // so none was refused whole for its type.
  for (const member of ["video", "moments", "out"]) assert.ok(done.some((d) => d.member === member && d.r.status === 1), member);
  // And no folder was made for a run.
  assert.deepEqual(fs.readdirSync(dir).filter((name) => name.startsWith("easysfxkit-") || name.startsWith(".easysfxkit-")), []);
  assert.deepEqual(fs.readdirSync(tree, { recursive: true }).filter((name) => /(^|[\\/])\.?easysfxkit-/.test(name)), []);
});
