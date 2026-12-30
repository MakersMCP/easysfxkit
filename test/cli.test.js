"use strict";

// The kit as a program or a person starts it: how the call comes in, what a
// refusal says and where, its exit code, and that nothing is left behind.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const test = require("node:test");
const { dir, CLI, LIB, film, ffmpeg, cli, withParams } = require("./helpers");
const { mark } = require(path.join(LIB, "probe"));

const write = (name, value) => {
  const file = path.join(dir, name);
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
  return file;
};
const ADD = ["1 click"];
const NONE = { video: "no-video.mp4", add: ADD };
const SAID = "easysfxkit: Cannot read no-video.mp4: no such file";
const folders = () => fs.readdirSync(dir).filter((name) => /^\.?easysfxkit-/.test(name));

test("--help prints the usage and --version the version, on stdout, and the usage names every option", () => {
  const help = cli(["--help"]);
  assert.deepEqual([help.status, help.stderr], [0, ""]);
  assert.match(help.stdout, /^Usage: easysfxkit <video> --add /);
  for (const name of ["add", "moments", "skip", "kinds", "mouse", "keyboard", "level", "keys-level", "sound-tracks", "look", "anyway", "out", "json", "params", "params-once"]) assert.match(help.stdout, new RegExp(`--${name}\\b`));
  for (const line of help.stdout.split("\n")) assert.ok(line.length <= 80, line);
  assert.doesNotMatch(help.stdout, /[\u2013\u2014]/);
  const version = cli(["-v"]);
  assert.deepEqual([version.status, version.stdout, version.stderr], [0, `${require("../package.json").version}\n`, ""]);
});

test("the parameters come from stdin, from a file that is removed once they are taken and from one that is kept, each alone on the command line", () => {
  const line = withParams(NONE);
  assert.deepEqual([line.status, line.stdout, line.stderr], [1, "", `${SAID}\n`]);
  const once = write("once.json", NONE);
  const taken = cli(["--params-once", "once.json"]);
  assert.deepEqual([taken.status, taken.stderr, fs.existsSync(once)], [1, `${SAID}, and once.json was removed\n`, false]);
  const kept = write("kept.json", NONE);
  assert.deepEqual([cli(["--params", kept]).stderr, fs.existsSync(kept)], [`${SAID}\n`, true]);
  const beside = cli(["--params", kept, "--look"]);
  assert.deepEqual([beside.status, beside.stderr], [2, 'easysfxkit: --params takes nothing else on the command line, and "--look" was given with it: put every option in the parameters\n']);
});

test("a wrong call exits with 2 before any work: one line after the parameters, the usage after it for a person's flags, JSON on stdout where it was asked for, and a --params-once file stays", () => {
  const wrong = { video: "demo.mp4", add: ["1 bang"], json: true };
  const file = write("wrong.json", wrong);
  const r = cli(["--params-once", "wrong.json"]);
  const words = "--add, item 1, takes one of click, tap, key, space, enter, keys, whoosh-in, slide, pop as its sound, not bang";
  assert.deepEqual([r.status, r.stderr, JSON.parse(r.stdout)], [2, `easysfxkit: ${words}, and wrong.json was left as it was\n`, { ok: false, error: `${words}, and wrong.json was left as it was` }]);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), wrong);
  const flags = cli(["demo.mp4", "--add", "1 bang"]);
  assert.equal(flags.status, 2);
  assert.ok(flags.stderr.startsWith(`easysfxkit: ${words}\n\nUsage: easysfxkit <video>`), flags.stderr.slice(0, 300));
  for (const [text, expected] of [["{", /^easysfxkit: .*give the parameters as one JSON object, like \{"video": "demo\.mp4", "add": \["12\.3 click"\]\}/], ["[1]", /^easysfxkit: /], [`${"[".repeat(9)}${"]".repeat(9)}`, /^easysfxkit: /]]) {
    const bad = withParams(text);
    assert.equal(bad.status, 2);
    assert.match(bad.stderr, expected);
    assert.equal(bad.stderr.trimEnd().split("\n").length, 1);
  }
});

test("what the files refuse comes after the parameters are taken: exit 1 for a file that cannot be used, 2 for a call that has to change, and no folder is left", () => {
  const before = folders();
  const wav = path.join(dir, "sound.wav");
  ffmpeg(["-f", "lavfi", "-i", "sine=duration=1", wav]);
  const ours = path.join(dir, "ours.mp4");
  ffmpeg(["-i", film("plain.mp4"), "-c", "copy", "-metadata", `comment=${mark("0.1.0")}`, ours]);
  film("short.mp4", { seconds: 0.4 });
  for (const [params, code, expected] of [
    [{ video: "sound.wav", add: ADD }, 1, /^easysfxkit: Cannot read sound\.wav: it is not a kind of file/],
    [{ video: "plain.mp4" }, 2, /^easysfxkit: This version of easysfxkit does not find clicks, keys or other moments in the picture by itself\. To see when things happen, run \{"video": "plain\.mp4", "look": true\}, /],
    [{ video: "ours.mp4", add: ADD }, 2, /"ours\.mp4" is a video easysfxkit made/],
    [{ video: "short.mp4", add: ["0.1 click"] }, 2, /"short\.mp4" is 0\.400 s long/],
  ]) {
    const r = withParams({ ...params, json: true });
    assert.equal(r.status, code, r.stderr);
    const [first, ...rest] = r.stderr.trimEnd().split("\n");
    assert.match(first, expected);
    assert.deepEqual(rest, []);
    assert.equal(JSON.parse(r.stdout).ok, false);
    assert.equal(`easysfxkit: ${JSON.parse(r.stdout).error}`, first);
  }
  assert.deepEqual(folders(), before);
});

test("a name that would act on a terminal is told with ? in its place, and as escapes in the JSON", () => {
  const video = "no\x1b[2J\nsuch\u202e.mp4";
  const r = withParams({ video, add: ADD, json: true });
  assert.equal(r.stderr, "easysfxkit: Cannot read no?[2J?such?.mp4: no such file\n");
  assert.doesNotMatch(r.stdout, /[\x1b\u202e]/);
  assert.equal(JSON.parse(r.stdout).error, `Cannot read ${video}: no such file`);
});

test("a video named with a shell's words runs nothing", { skip: process.platform === "win32" }, () => {
  const evil = `$(touch ${path.join(dir, "ran")}).mp4`;
  const video = path.join(dir, evil.replaceAll("/", "_"));
  fs.copyFileSync(film("plain.mp4"), video);
  withParams({ video, add: ["99 click"] });
  withParams({ video: evil, add: ADD });
  assert.equal(fs.existsSync(path.join(dir, "ran")), false);
});

test("a missing ffmpeg is said in the kit's words before the folder is looked at", { skip: process.platform === "win32" }, () => {
  film("plain.mp4");
  const r = withParams({ video: "plain.mp4", add: ADD }, { env: { ...process.env, FFMPEG_PATH: "/nowhere/ffmpeg" } });
  assert.deepEqual([r.status, r.stderr], [1, "easysfxkit: easysfxkit needs ffmpeg, and FFMPEG_PATH points to /nowhere/ffmpeg, where there is none. Set FFMPEG_PATH to an ffmpeg, or unset it and install one (brew install ffmpeg, sudo apt install ffmpeg or winget install ffmpeg).\n"]);
});

test("a run stopped by a signal while ffmpeg works ends by it, says so and leaves nothing", { skip: process.platform === "win32", timeout: 240000 }, async () => {
  const mark = path.join(dir, "mark");
  const slow = path.join(dir, "slow", "ffmpeg");
  fs.mkdirSync(path.dirname(slow));
  const real = process.env.FFMPEG_PATH || spawnSync("sh", ["-c", "command -v ffmpeg"], { encoding: "utf8" }).stdout.trim();
  fs.writeFileSync(slow, `#!/bin/sh\nfor arg do\n  if [ "$arg" = framecrc ]; then : > '${mark}'; exec sleep 30; fi\ndone\nexec ${real} "$@"\n`, { mode: 0o755 });
  film("plain.mp4");
  const child = spawn(process.execPath, [CLI, "--params", "-"], { cwd: dir, env: { ...process.env, FFMPEG_PATH: slow }, stdio: ["pipe", "pipe", "pipe"] });
  child.stdin.end(JSON.stringify({ video: "plain.mp4", add: ADD, json: true, out: "stopped" }));
  let said = "";
  child.stderr.on("data", (data) => (said += data));
  const ended = new Promise((resolve) => child.on("exit", (code, signal) => resolve(signal || code)));
  while (!fs.existsSync(mark)) await new Promise((resolve) => setTimeout(resolve, 20));
  child.kill("SIGTERM");
  assert.equal(await ended, "SIGTERM");
  assert.match(said, /^easysfxkit: stopped, so /);
  assert.equal(fs.existsSync(path.join(dir, "stopped")), false);
});
