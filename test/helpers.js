"use strict";

// Small films made with ffmpeg's own test sources, once per test file, in a
// temporary folder that goes once the file's tests have run, and what runs the
// kit as a person or a program does.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "easysfxkit-test-"));
process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));

const CLI = path.resolve(__dirname, "../skills/easysfxkit/scripts/easysfxkit.js");
const LIB = path.join(path.dirname(CLI), "lib");
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";

function ffmpeg(args) {
  const run = spawnSync(FFMPEG, ["-hide_banner", "-nostdin", "-v", "error", "-y", ...args], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
}

// What has ffmpeg keep the pictures it is given at their own times: before 7 it
// makes an MP4 of a steady rate by itself. -fps_mode came with 5.1, and the
// -vsync before it goes.
const VFR = /^-fps_mode/m.test(spawnSync(FFMPEG, ["-hide_banner", "-h", "full"], { encoding: "utf8", maxBuffer: 1 << 26 }).stdout) ? ["-fps_mode", "vfr"] : ["-vsync", "vfr"];

// A film of a test picture by its name in `dir`, made once: `seconds` at
// `rate`, `size` wide and high, `codec` its picture's, and `sound` the
// source of its own sound or null; `more` goes before the file's name.
function film(name, { seconds = 2, rate = 25, size = "160x96", codec = ["-c:v", "mpeg4", "-q:v", "6"], sound = null, audio = ["-c:a", "aac", "-b:a", "128k"], more = [] } = {}) {
  const file = path.join(dir, name);
  if (!fs.existsSync(file)) ffmpeg(["-f", "lavfi", "-i", `testsrc2=s=${size}:r=${rate}:d=${seconds}`, ...(sound ? ["-f", "lavfi", "-i", sound] : []), "-map", "0:v:0", ...(sound ? ["-map", "1:a:0", ...audio] : []), ...codec, "-t", String(seconds), ...more, file]);
  return file;
}
const VP8 = ["-c:v", "libvpx", "-deadline", "realtime", "-b:v", "300k"];

// The kit run to its end in `dir`, with flags or with an object of parameters.
const cli = (argv, options = {}) => spawnSync(process.execPath, [CLI, ...argv], { cwd: dir, encoding: "utf8", timeout: 120000, ...options });
const withParams = (params, options = {}) => cli(["--params", "-"], { ...options, input: typeof params === "string" ? params : JSON.stringify(params) });

// The video as a Probe a test makes up, for what reads one and opens no file.
function probed({ seconds = 10, fps = 25, steady = true } = {}) {
  const frames = Math.round(seconds * fps);
  return { keys: [0], file: "/abs/demo.mp4", name: "demo.mp4", container: "mp4", codec: "h264", width: 1920, height: 1080, seconds, stands: null, start: 0, fps, steady, frames, times: Float64Array.from({ length: frames }, (_, i) => Math.round((i / fps) * 1e6) / 1e6), picture: "0".repeat(64), sound: null, channels: 0, sounds: 0, subtitles: 0, made: false };
}

// The most + in one row of an expression, whatever parentheses it stands in. In a
// plain row each + lies one deeper than the one before it, and ffmpeg 9 refuses an
// expression more than a hundred deep, so the longest row counts on any ffmpeg.
function longestRow(expression) {
  const row = [0];
  let [level, most] = [0, 0];
  for (const c of expression) {
    if (c === "(") row[++level] = 0;
    else if (c === ")") level--;
    else if (c === "+") most = Math.max(most, ++row[level]);
  }
  return most;
}

// Runs a program with stdout or stderr on a pipe of one page that is full
// before it starts, sends it SIGTERM once a file is there when one is
// named, and reads that pipe only a second later, or the seconds FULL_WAIT
// gives, slowly: what came after the filler, and how the program ended.
const FULL = `
import fcntl, json, os, signal, subprocess, sys, time
which, mark = sys.argv[1], sys.argv[2]
r, w = os.pipe()
fcntl.fcntl(w, fcntl.F_SETPIPE_SZ, 4096)
size = fcntl.fcntl(w, fcntl.F_GETPIPE_SZ)
os.write(w, b"f" * size)
child = subprocess.Popen(sys.argv[3:], stdin=subprocess.DEVNULL, stdout=w if which == "stdout" else subprocess.DEVNULL, stderr=w if which == "stderr" else subprocess.DEVNULL)
os.close(w)
if mark != "-":
    for _ in range(18000):
        if os.path.exists(mark):
            break
        time.sleep(0.01)
    child.send_signal(signal.SIGTERM)
time.sleep(float(os.environ.get("FULL_WAIT", "1")))
out = b""
while True:
    chunk = os.read(r, 256)
    if not chunk:
        break
    out += chunk
    time.sleep(0.002)
child.wait()
sys.stdout.write(json.dumps({"code": child.returncode, "filler": out[:size] == b"f" * size, "after": out[size:].decode("utf8", "replace")}))
`;

module.exports = { dir, CLI, LIB, FFMPEG, ffmpeg, film, VFR, VP8, cli, withParams, probed, longestRow, FULL };
