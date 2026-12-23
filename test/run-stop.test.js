"use strict";

// Runs that do not end well: stopped at each part of the work, killed outright,
// on a disk that is full, or with the video changed under them. The earlier
// run's files stay as they were, and nothing is added to the folder.

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { spawn, spawnSync } = require("node:child_process");
const { dir, CLI, film, ffmpeg, withParams } = require("./helpers");

const posix = { skip: process.platform === "win32" };
const hash = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const bytes = (folder) => Object.fromEntries(fs.readdirSync(folder).sort().map((name) => [name, hash(path.join(folder, name))]));
const HIDDEN = /^\.easysfxkit-/;

const video = film("stopped.mp4", { seconds: 5, sound: "sine=f=220:d=5" });
const ADD = ["1 click", "2-3 keys 7", "4 pop"];
// A folder with the video and an earlier run's files in `there`.
function place() {
  const home = fs.mkdtempSync(path.join(dir, "stop-"));
  fs.copyFileSync(video, path.join(home, "demo.mp4"));
  const run = withParams({ video: "demo.mp4", add: ADD, out: "there" }, { cwd: home });
  assert.equal(run.status, 0, run.stderr);
  return home;
}

// An ffmpeg that is the real one, but that writes its number into a file and
// waits first where it is given all of these words, until `go` is there.
const real = process.env.FFMPEG_PATH || spawnSync("sh", ["-c", "command -v ffmpeg"], { encoding: "utf8" }).stdout.trim();
function waiting(home, words) {
  const bin = path.join(home, "ffmpeg");
  const mark = path.join(home, "mark");
  const has = words.map((word) => `case " $* " in *" ${word} "*) ;; *) exec '${real}' "$@";; esac`).join("\n");
  fs.writeFileSync(bin, `#!/bin/sh\n${has}\necho $$ > '${mark}.new'; mv '${mark}.new' '${mark}'\ni=0\nwhile [ $i -lt 1200 ] && [ ! -e '${mark}.go' ]; do sleep 0.05; i=$((i + 1)); done\nexec '${real}' "$@"\n`, { mode: 0o755 });
  return { mark, env: { ...process.env, FFMPEG_PATH: bin } };
}
// A thread of the kit's that waits as it starts its work on the samples.
function threadWaits(home) {
  const mark = path.join(home, "mark");
  const hook = path.join(home, "hook.js");
  fs.writeFileSync(hook, `const { isMainThread, workerData } = require("node:worker_threads");
if (!isMainThread && workerData && workerData.easysfxkit && workerData.easysfxkit.name === "placeAll") {
  require("node:fs").writeFileSync(${JSON.stringify(mark)}, "0");
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60000);
}\n`);
  return { mark, env: { ...process.env, NODE_OPTIONS: `--require ${JSON.stringify(hook)}` } };
}

// Starts a run and gives `act` the child once the mark is there, then how it
// ended.
async function during(home, { mark, env }, params, act) {
  const child = spawn(process.execPath, [CLI, "--params", "-"], { cwd: home, env, stdio: ["pipe", "ignore", "pipe"] });
  child.stdin.end(JSON.stringify(params));
  let said = "";
  child.stderr.on("data", (data) => (said += data));
  const ended = new Promise((resolve) => child.on("exit", (code, signal) => resolve(signal || code)));
  const closed = new Promise((resolve) => child.stderr.on("close", resolve));
  while (!fs.existsSync(mark) && child.exitCode === null) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(fs.existsSync(mark), said);
  const pid = Number(fs.readFileSync(mark, "utf8"));
  await act(child, pid);
  const how = await ended;
  return { how, said: () => closed.then(() => said), pid };
}
const gone = async (pid) => {
  for (let i = 0; i < 300; i++) {
    // One that waits to be reaped has ended.
    const stat = spawnSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" }).stdout.trim();
    if (!stat || stat.startsWith("Z")) return true;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return false;
};

const PARTS = [
  ["the video's sound is read", (home) => waiting(home, ["f32le", "-map 0:a:0"]), "SIGTERM"],
  ["a thread lays the sounds", threadWaits, "SIGINT"],
  ["the new sound is coded", (home) => waiting(home, ["-aac_coder"]), "SIGHUP"],
  ["the picture is copied beside it", (home) => waiting(home, ["+faststart"]), "SIGTERM"],
  ["the finished file is looked at", (home) => waiting(home, ["framecrc", "video.mp4"]), "SIGINT"],
  ["the sheet is drawn", (home) => waiting(home, ["rawvideo"]), "SIGTERM"],
  ["a look measures what changes", (home) => waiting(home, ["look.times"]), "SIGTERM", { look: "1-2" }],
  ["a look reads its pictures", (home) => waiting(home, ["look.rgb.times"]), "SIGINT", { look: "1-2" }],
];
for (const [what, wait, signal, more] of PARTS) {
  test(`stopped while ${what}, a run ends by that signal, says that the folder is as it was, and it is; its ffmpeg ends too`, { ...posix, timeout: 240000 }, async () => {
    const home = place();
    const before = bytes(path.join(home, "there"));
    for (const out of ["there", "new/below"]) {
      const gate = wait(home);
      const { how, said, pid } = await during(home, gate, { video: "demo.mp4", add: ADD, level: 3, out, ...more }, (child) => child.kill(signal));
      assert.equal(how, signal);
      assert.match(await said(), /\neasysfxkit: stopped, so /);
      if (pid) assert.ok(await gone(pid));
      assert.deepEqual(bytes(path.join(home, "there")), before);
      assert.equal(fs.existsSync(path.join(home, "new")), false);
      assert.deepEqual(fs.readdirSync(home).filter((name) => HIDDEN.test(name)), []);
      fs.unlinkSync(gate.mark);
    }
  });
}

test("killed outright while it copies the picture, a run leaves the earlier files as they were and its hidden folder; the next run goes on, and one that ends well a quarter of an hour later takes that folder away", { ...posix, timeout: 240000 }, async () => {
  const home = place();
  const there = path.join(home, "there");
  const before = bytes(there);
  const gate = waiting(home, ["+faststart"]);
  const { how, pid } = await during(home, gate, { video: "demo.mp4", add: ADD, level: 3, out: "there" }, (child, ffmpegs) => {
    child.kill("SIGKILL");
    process.kill(ffmpegs, "SIGKILL");
  });
  assert.equal(how, "SIGKILL");
  assert.ok(await gone(pid));
  const [hidden, ...more] = fs.readdirSync(there).filter((name) => HIDDEN.test(name));
  assert.deepEqual(more, []);
  const files = Object.keys(before);
  for (const name of files) assert.equal(hash(path.join(there, name)), before[name], name);
  const again = () => withParams({ video: "demo.mp4", add: ADD, out: "there" }, { cwd: home });
  assert.equal(again().status, 0);
  assert.ok(fs.existsSync(path.join(there, hidden)));
  const old = new Date(Date.now() - 16 * 60 * 1000);
  const all = (at) => fs.readdirSync(at, { withFileTypes: true }).flatMap((one) => [...(one.isDirectory() ? all(path.join(at, one.name)) : []), path.join(at, one.name)]);
  for (const at of [...all(path.join(there, hidden)), path.join(there, hidden)]) fs.utimesSync(at, old, old);
  assert.equal(again().status, 0);
  assert.deepEqual(fs.readdirSync(there).sort(), files);
});

test("a video that another program writes over while the run works ends it, by the video's name, and nothing is put in place", { ...posix, timeout: 240000 }, async () => {
  const home = place();
  const before = bytes(path.join(home, "there"));
  // Waits as the sheet is drawn, the last time the video is read, and goes on.
  const gate = waiting(home, ["rawvideo"]);
  const other = path.join(home, "other.mp4");
  ffmpeg(["-i", path.join(home, "demo.mp4"), "-t", "3", "-c", "copy", other]);
  const { how, said } = await during(home, gate, { video: "demo.mp4", add: ADD, level: 3, out: "there" }, () => {
    fs.writeFileSync(path.join(home, "demo.mp4"), fs.readFileSync(other));
    fs.writeFileSync(`${gate.mark}.go`, "");
  });
  assert.equal(how, 1);
  assert.match(await said(), /\neasysfxkit: .*demo\.mp4/);
  assert.deepEqual(bytes(path.join(home, "there")), before);
});

// A disk of a few megabytes, in a user namespace of this test's own.
test("a file that may grow no further is said in plain words too, with nothing left", { skip: process.platform === "win32", timeout: 240000 }, () => {
  const home = place();
  const before = bytes(path.join(home, "there"));
  let said = 0;
  // In 1024 bytes, what a file of this process may have: stopped at one after the
  // other of what a run writes.
  for (const most of [40, 400, 1200]) {
    fs.writeFileSync(path.join(home, "job.json"), JSON.stringify({ video: "demo.mp4", add: ADD, out: "there" }));
    const r = spawnSync("bash", ["-c", 'ulimit -f "$1"; exec "$2" "$3" --params job.json', "bash", String(most), process.execPath, CLI], { cwd: home, encoding: "utf8" });
    if (r.status === 0) continue;
    said++;
    assert.deepEqual([r.status, r.stderr.trim().split("\n").pop()], [1, "easysfxkit: Cannot write to there: a file grew past the size this disk or this account allows"], String(most));
    assert.deepEqual(bytes(path.join(home, "there")), before);
    assert.deepEqual(fs.readdirSync(home).filter((name) => HIDDEN.test(name)), []);
  }
  assert.ok(said >= 2, String(said));
});

const small = (() => {
  if (process.platform !== "linux") return "needs Linux's user namespaces";
  const at = fs.mkdtempSync(path.join(dir, "small-"));
  const r = spawnSync("unshare", ["-Urm", "mount", "-t", "tmpfs", "-o", "size=1m", "none", at], { encoding: "utf8" });
  return r.error || r.status ? "this machine makes no small disk for a user of no rights" : false;
})();
test("a full disk is said in plain words wherever it fills, with nothing left on it, and an earlier run's files stay as they were", { skip: small, timeout: 240000 }, () => {
  const at = fs.mkdtempSync(path.join(dir, "small-"));
  const job = path.join(dir, "small.json");
  fs.writeFileSync(job, JSON.stringify({ video, add: ADD, out: "out" }));
  const script = `mount -t tmpfs -o size="$1" none "$2" && cd "$2" || exit 9
"$3" "$4" --params "$5" >said 2>&1; echo "exit $?"
tail -1 said; rm said; ls -A . out 2>/dev/null | tr '\\n' ' '
[ -d out ] || exit 0
sha256sum out/* >"$6"
dd if=/dev/zero of=fill bs=1k count=$(($(df -k . | awk 'NR == 2 { print $4 }') - 1500)) 2>/dev/null
echo; "$3" "$4" --params "$5" >"$6.said" 2>&1; echo "exit $?"
tail -1 "$6.said"; sha256sum -c --status "$6" && echo same; ls -A . out | tr '\\n' ' '`;
  const ran = (size) => spawnSync("unshare", ["-Urm", "sh", "-c", script, "sh", size, at, process.execPath, CLI, job, path.join(dir, "small.sums")], { encoding: "utf8" }).stdout.split("\n");
  let full = 0;
  let whole = 0;
  for (const size of ["200k", "1500k", "3m", "5m", "16m"]) {
    const [code, said, left, ...second] = ran(size);
    if (code === "exit 0") {
      whole++;
      assert.deepEqual(second.slice(0, 3), ["exit 1", "easysfxkit: Cannot write to out: the disk is full. The earlier files there stay until the new ones are in place, so the run needs room for both: free some space, or give another --out", "same"], size);
      assert.equal(second[3].trim().replace(/ +/g, " "), ".: fill out out: SOUNDS.md effects.wav moments.json sheet-1.png video.mp4", size);
    } else {
      full++;
      assert.deepEqual([code, said, left.trim()], ["exit 1", "easysfxkit: Cannot write to out: the disk is full", ".:"], size);
    }
  }
  assert.ok(full >= 3 && whole >= 1, `${full} full, ${whole} whole`);
});
