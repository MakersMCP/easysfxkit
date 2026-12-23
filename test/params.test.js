"use strict";

// The options as one JSON object (--params -, --params-once <file>, --params
// <file>), as every kit of ours takes them (lib/params.js): the command line,
// the file and the words after it. How a --params-once file is removed is in
// params-removed.test.js, how a run ends whose reader is slow or gone in
// params-ends.test.js, the text of the parameters in params-text.test.js, the
// hostile values in hostile.test.js and each option's own bounds in
// build.test.js.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { spawn, spawnSync } = require("node:child_process");
const { dir, CLI } = require("./helpers");
const { fixture, first, write, kit, asNamed, leftAs, removedAs, HOW, KNOWN, NO_VIDEO, notThere } = require("./params-kit");
const { parse } = require("../skills/easysfxkit/scripts/easysfxkit");

test("with any of the three spellings nothing else stands on the command line: what else was given is named, the run exits with 2 before it reads them, and a --params-once file is left as it was, as the refusal says where one is there", () => {
  const file = write("beside.json", { video: NO_VIDEO, level: 1 });
  const none = path.join(dir, "beside-none.json");
  for (const [argv, flag, named, there] of [
    [["--params", "-", "demo.mp4"], "--params", '"demo.mp4" was given', false],
    [["demo.mp4", "--params-once", file], "--params-once", '"demo.mp4" was given', true],
    [["--params", file, "--analyze"], "--params", '"--analyze" was given', false],
    [["--params=-", "--json"], "--params", '"--json" was given', false],
    [["--level", "1", `--params-once=${file}`], "--params-once", '"--level" and "1" were given', true],
    [["a", "b", "c", "d", "e", "f", "g", "h", "--params", "-"], "--params", '"a", "b", "c", "d", "e", "f" and 2 more were given', false],
    // No file at the name: nothing is said of one.
    [["demo.mp4", "--params-once", none], "--params-once", '"demo.mp4" was given', false],
  ]) {
    const r = kit(argv, { input: "{}" });
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stderr, `easysfxkit: ${flag} takes nothing else on the command line, and ${named} with it: put every option in the parameters${there ? leftAs(file) : ""}\n`);
  }
  assert.ok(fs.existsSync(file));
  for (const [argv, said] of [
    [["--params"], "--params needs a value: the file that holds the parameters, or \"-\" to read them from stdin"],
    [["--params", "--json"], "--params needs a value: the file that holds the parameters, or \"-\" to read them from stdin"],
    [["--params-once"], "--params-once needs a value: a file that holds the parameters"],
    [["--params-once="], "--params-once needs a value: a file that holds the parameters"],
    [["--params-once", "-"], "--params-once takes a file, which it removes once it takes the parameters; --params - reads the parameters from stdin"],
  ]) {
    const r = kit(argv, { input: "{}" });
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stderr, `easysfxkit: ${said}\n`);
  }
  // After -- a spelling is the video's name, and as an option's value it
  // is that value.
  const after = kit(["--level", "1", "--json", "--", "--params"]);
  assert.equal(after.status, 1, after.stderr);
  assert.deepEqual(JSON.parse(after.stdout), { ok: false, error: "Cannot read --params: no such file" });
  assert.equal(parse(["demo.mp4", "--level", "1", "--out=--params"]).out, "--params");
  const value = kit([NO_VIDEO, "--level", "1", "--out=--params"]);
  assert.equal(value.status, 1, value.stderr);
  assert.equal(value.stderr, notThere());
});

// Runs a program in a terminal of its own and gives what it printed there.
const PTY = `
import os, pty, sys
pid, fd = pty.fork()
if pid == 0:
    os.execv(sys.argv[1], sys.argv[1:])
out = b""
while True:
    try:
        chunk = os.read(fd, 65536)
    except OSError:
        break
    if not chunk:
        break
    out += chunk
_, status = os.waitpid(pid, 0)
sys.stdout.write(out.decode("utf8", "replace"))
sys.exit(status >> 8)
`;

test("--params - is refused with exit 2 past 64 MiB on stdin, when stdin has not ended in its time, 120 s, as the kit waits for no input without end, and when stdin is a terminal", async (t) => {
  // 64 MiB is taken, and the run goes on to its video; a byte more is not.
  const object = Buffer.from(JSON.stringify({ video: NO_VIDEO, level: 1 }));
  const full = Buffer.alloc(64 * 1048576, 0x20);
  object.copy(full, 0);
  const at = kit(["--params", "-"], { input: full });
  assert.equal(at.status, 1, at.stderr);
  assert.equal(at.stderr, notThere());
  const over = kit(["--params", "-"], { input: Buffer.concat([full, Buffer.from(" ")]) });
  assert.equal(over.status, 2, over.stderr);
  assert.equal(over.stderr, "easysfxkit: --params - read more than 64 MiB on stdin, more than any parameters may hold\n");
  // stdin that held nothing, as from a program that wrote no parameters:
  // said as such, where it read as text that is no JSON. A closed stdin
  // reads as an empty one, as Node gives it /dev/null.
  for (const [input, said] of [["", "nothing"], [" \n\t\r\n", "nothing but white space"], ["\ufeff\n", "nothing but white space"]]) {
    const r = kit(["--params", "-"], { input });
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stderr, `easysfxkit: --params - read ${said} on stdin: ${HOW}\n`);
  }
  for (const redirect of ["</dev/null", "0<&-"]) {
    if (process.platform === "win32") break;
    const r = spawnSync("sh", ["-c", `exec "$0" "$1" --params - ${redirect}`, process.execPath, CLI], { cwd: dir, encoding: "utf8", timeout: 120000, killSignal: "SIGKILL" });
    assert.equal(r.status, 2, `${redirect}: ${r.stderr}`);
    assert.equal(r.stderr, `easysfxkit: --params - read nothing on stdin: ${HOW}\n`, redirect);
  }
  // A pipe that stays open, with part of an object in it: refused once the
  // wait ends, set here to 0.4 s, where the kit gives it 120 s. The words
  // name the wait the kit held, so no clock of the test's tells it.
  const child = spawn(process.execPath, ["--require", path.join(__dirname, "fixtures", "params-wait.js"), CLI, "--params", "-"], { cwd: dir, env: { ...process.env, PARAMS_WAIT: "400" }, stdio: ["pipe", "pipe", "pipe"] });
  child.stdin.on("error", () => {});
  child.stdin.write('{"video": "no-video.mp4"');
  let stderr = "";
  child.stderr.on("data", (d) => (stderr += d));
  // Killed after 120 s, a bound no machine nears, so a kit that waits
  // without end fails the test.
  const bound = setTimeout(() => child.kill("SIGKILL"), 120000);
  const code = await new Promise((resolve) => child.on("close", (c) => resolve(c)));
  clearTimeout(bound);
  child.stdin.destroy();
  assert.equal(code, 2, stderr);
  assert.equal(stderr, "easysfxkit: --params - read no end of stdin in 0.4 s, and easysfxkit waits for no input without end: write the parameters and close stdin\n");
  // The bound the kit itself holds, read from its module.
  assert.deepEqual(require("../skills/easysfxkit/scripts/lib/params").LIMITS, { bytes: 64 * 1048576, wait: 120000 });
  // A terminal: refused at once, as no program writes parameters to one.
  if (spawnSync("python3", ["-c", "import pty"]).status !== 0) {
    t.diagnostic("no python3 with its pty module here: the terminal is not tried");
    return;
  }
  const tty = spawnSync("python3", ["-c", PTY, process.execPath, CLI, "--params", "-"], { cwd: dir, encoding: "utf8", timeout: 120000, killSignal: "SIGKILL" });
  assert.equal(tty.status, 2, tty.stdout);
  assert.match(tty.stdout, /^easysfxkit: --params - reads the parameters from stdin, and stdin is a terminal here: pipe them in, or give them in a file with --params-once or --params\r?\n$/);
});

test("--params-once and --params read only a regular file of the user who runs the kit, opened without following a link and without waiting: a link, a folder, a named pipe, a file past 64 MiB, a missing one and another user's are refused with exit 2 before any read, and left as they were, as a refusal of --params-once says", (t) => {
  const good = write("good.json", { video: NO_VIDEO, level: 1 });
  const link = path.join(dir, "params-link.json");
  fs.symlinkSync(good, link);
  const folder = path.join(dir, "params-folder");
  fs.mkdirSync(folder);
  const fifo = path.join(dir, "params-fifo");
  assert.equal(spawnSync("mkfifo", [fifo]).status, 0);
  const big = path.join(dir, "params-big.json");
  fs.closeSync(fs.openSync(big, "w"));
  fs.truncateSync(big, 64 * 1048576 + 1);
  // A loop of links on the way to a name, and a folder on the way that
  // this user may not enter, which keeps nothing from root.
  const loop = path.join(dir, "params-loop");
  fs.symlinkSync(loop, loop);
  const root = typeof process.getuid === "function" && process.getuid() === 0;
  const locked = root ? null : path.join(dir, "params-locked");
  if (locked) {
    fs.mkdirSync(locked);
    fs.writeFileSync(path.join(locked, "params.json"), "{}");
    fs.chmodSync(locked, 0o000);
  }
  try {
    for (const flag of ["--params-once", "--params"]) {
      for (const [file, said] of [
        [link, "is a link: give the file itself, which a link could lead away from"],
        [folder, "is a folder, not a file"],
        [fifo, "is a named pipe, not a file"],
        [big, `holds ${64 * 1048576 + 1} bytes, more than the 64 MiB any parameters may hold`],
      ]) {
        const r = kit([flag, file], { timeout: 120000, killSignal: "SIGKILL" });
        assert.equal(r.signal, null, `${flag} ${file}: held`);
        assert.equal(r.status, 2, `${flag} ${file}: ${r.stderr}`);
        assert.equal(r.stderr, `easysfxkit: ${flag} ${asNamed(file)} ${said}${flag === "--params-once" ? leftAs(file) : ""}\n`);
      }
      // A file that is not there, or that no name of a path can give, as
      // one under a file or one of a name too long: nothing to leave or
      // remove.
      const missing = kit([flag, path.join(dir, "no-params.json")]);
      assert.equal(missing.status, 2, missing.stderr);
      assert.equal(missing.stderr, `easysfxkit: Cannot read ${asNamed(path.join(dir, "no-params.json"))}: no such file\n`);
      for (const [file, said] of [[path.join(good, "params.json"), "no such file"], ["p".repeat(5000), "its path or a name in it is too long"], [path.join(loop, "params.json"), "its path goes round through links"], ...(locked ? [[path.join(locked, "params.json"), "permission denied"]] : [])]) {
        const r = kit([flag, file]);
        assert.equal(r.status, 2, r.stderr);
        assert.equal(r.stderr, `easysfxkit: Cannot read ${asNamed(file)}: ${said}\n`);
      }
    }
  } finally {
    // Opened again, so the test's folder can be removed whatever failed.
    if (locked) fs.chmodSync(locked, 0o755);
  }
  for (const f of [link, good, folder, fifo, big]) assert.ok(fs.lstatSync(f), f);
  assert.ok(fs.lstatSync(link).isSymbolicLink());
  if (typeof process.getuid !== "function") {
    t.diagnostic("no owner of a file to tell on this system: not tried, as the README says");
    return;
  }
  // A file of the user's own, read by a kit that runs as another user, as a
  // preload makes it: refused on every machine, as root too.
  const other = write("other-user.js", "process.getuid = () => Number(process.env.OTHER_UID);\n");
  for (const flag of ["--params-once", "--params"]) {
    const mine = write("mine.json", { video: NO_VIDEO, level: 1 });
    const r = spawnSync(process.execPath, ["--require", other, CLI, flag, mine], { cwd: dir, encoding: "utf8", timeout: 120000, killSignal: "SIGKILL", env: { ...process.env, OTHER_UID: String(process.getuid() + 1) } });
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stderr, `easysfxkit: ${flag} ${asNamed(mine)} belongs to another user: easysfxkit reads parameters only from a file of the user it runs as${flag === "--params-once" ? leftAs(mine) : ""}\n`);
    assert.ok(fs.existsSync(mine));
  }
  // And a file of another user of this machine, where it has one this user
  // may read.
  const theirs = ["/etc/hostname", "/etc/hosts", "/etc/passwd"].find((f) => {
    try {
      const s = fs.lstatSync(f);
      return s.isFile() && s.uid !== process.getuid();
    } catch {
      return false;
    }
  });
  if (!theirs) {
    t.diagnostic("no file of another user here: that case is not tried");
    return;
  }
  for (const flag of ["--params-once", "--params"]) {
    const r = kit([flag, theirs]);
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stderr, `easysfxkit: ${flag} ${asNamed(theirs)} belongs to another user: easysfxkit reads parameters only from a file of the user it runs as${flag === "--params-once" ? leftAs(theirs) : ""}\n`);
  }
  assert.ok(fs.existsSync(theirs));
});

test("a --params-once file whose path goes through a link that leads out of the folder the run starts in is refused with exit 2 before any work and left as it was, by its whole path and by a link that leads there too, as the README and SKILL.md say, where the run removed a file wherever a project's link led; --params reads it there, and --params-once takes it by its real path and below a link that stays in that folder", () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(dir, "params-led-")));
  const project = path.join(root, "project");
  const elsewhere = path.join(root, "elsewhere");
  for (const at of [path.join(project, "jobs"), elsewhere]) fs.mkdirSync(at, { recursive: true });
  fs.symlinkSync("../elsewhere", path.join(project, "media"));
  fs.symlinkSync("jobs", path.join(project, "own"));
  fs.symlinkSync("project/media", path.join(root, "way"));
  const text = JSON.stringify({ video: NO_VIDEO, level: 1 });
  const job = path.join(elsewhere, "job.json");
  fs.writeFileSync(job, text);
  for (const [value, by, is] of [
    ["media/job.json", "media", "is"],
    [path.join(project, "media", "job.json"), path.join(project, "media"), "is"],
    ["../way/job.json", "../way", "leads through"],
  ]) {
    const r = kit(["--params-once", value], { cwd: project });
    assert.equal(r.status, 2, `${value}: ${r.stdout}${r.stderr}`);
    assert.equal(r.stdout, "");
    assert.equal(r.stderr, `easysfxkit: --params-once ${asNamed(value)} is not read, as the flag removes the file it takes: ${asNamed(by)}, on its way, ${is} a link that leads out of the folder easysfxkit runs in, and ${asNamed(value)} was left as it was: give the file by its real path, or keep it with --params\n`);
    assert.equal(fs.readFileSync(job, "utf8"), text, value);
    const kept = kit(["--params", value], { cwd: project });
    assert.equal(kept.stderr, notThere());
    assert.equal(fs.readFileSync(job, "utf8"), text, value);
  }
  const mine = path.join(project, "jobs", "job.json");
  fs.writeFileSync(mine, text);
  for (const [value, file] of [["own/job.json", mine], [job, job]]) {
    const r = kit(["--params-once", value], { cwd: project });
    assert.equal(r.stderr, notThere(removedAs(value)));
    assert.ok(!fs.existsSync(file), value);
  }
});

test("a --params-once file that cannot be removed refuses the run with exit 2 before any work, and one swapped for another while it is opened, or between the read and the removal, is not read or not removed: the file there is left as it was, and the refusal says so", (t) => {
  const swap = path.join(__dirname, "fixtures", "swap.js");
  for (const at of ["open", "close"]) {
    const file = write(`swap-${at}.json`, { video: NO_VIDEO, level: 1 });
    const other = write(`swap-${at}-other.json`, { video: "other.wav", level: 1 });
    const r = spawnSync(process.execPath, ["--require", swap, CLI, "--params-once", file], { cwd: dir, encoding: "utf8", env: { ...process.env, SWAP_AT: at, SWAP_FROM: other, SWAP_TO: file } });
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stderr, `${at === "open" ? `easysfxkit: --params-once ${asNamed(file)} changed while it was opened, so it is not read` : `easysfxkit: --params-once ${asNamed(file)} changed while it was read, so the run is refused`}${leftAs(file)}\n`);
    // What was put in its place is left as it is, and no work was done.
    assert.match(fs.readFileSync(file, "utf8"), /other\.wav/);
    assert.equal(r.stdout, "");
  }
  // One taken away between the read and the removal: the run is refused,
  // with nothing left to say was left.
  const gone = write("swap-gone.json", { video: NO_VIDEO, level: 1 });
  const taken = spawnSync(process.execPath, ["--require", swap, CLI, "--params-once", gone], { cwd: dir, encoding: "utf8", env: { ...process.env, SWAP_AT: "close", SWAP_FROM: "", SWAP_TO: gone } });
  assert.equal(taken.status, 2, taken.stderr);
  assert.equal(taken.stderr, `easysfxkit: --params-once ${asNamed(gone)} was taken away while it was read, so the run is refused\n`);
  assert.equal(taken.stdout, "");
  // A named pipe swapped in as it is opened is not waited on, and a link
  // swapped in then is not followed.
  for (const kind of ["pipe", "link"]) {
    const file = write(`swap-${kind}.json`, { video: NO_VIDEO, level: 1 });
    const other = path.join(dir, `swap-${kind}-other`);
    if (kind === "pipe") assert.equal(spawnSync("mkfifo", [other]).status, 0);
    else fs.symlinkSync(write(`swap-${kind}-target.json`, { video: "other.wav", level: 1 }), other);
    const r = spawnSync(process.execPath, ["--require", swap, CLI, "--params-once", file], { cwd: dir, encoding: "utf8", timeout: 120000, killSignal: "SIGKILL", env: { ...process.env, SWAP_AT: "open", SWAP_FROM: other, SWAP_TO: file } });
    assert.equal(r.signal, null, `${kind}: held`);
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stderr, `${kind === "pipe" ? `easysfxkit: --params-once ${asNamed(file)} changed while it was opened, so it is not read` : `easysfxkit: Cannot read ${asNamed(file)}: it is a link`}${leftAs(file)}\n`);
  }
  // Where a folder's mode keeps no file from being removed (root, Windows,
  // a disk that keeps no modes, as Docker Desktop's bind mounts), no file
  // can be made that cannot be removed: tried first in a folder of its own.
  const probe = path.join(dir, "params-probe");
  fs.mkdirSync(probe);
  fs.writeFileSync(path.join(probe, "x"), "");
  fs.chmodSync(probe, 0o555);
  let stays = true;
  try {
    fs.unlinkSync(path.join(probe, "x"));
    stays = false;
  } catch {
    // Kept, as the part below needs.
  } finally {
    fs.chmodSync(probe, 0o755);
    fs.rmSync(probe, { recursive: true, force: true });
  }
  if (!stays) {
    t.diagnostic("a folder's mode keeps no file from being removed here: the file that cannot be removed is not tried");
    return;
  }
  const kept = path.join(dir, "params-readonly");
  fs.mkdirSync(kept);
  const file = path.join(kept, "job.json");
  const out = path.join(dir, "params-readonly-out");
  fs.writeFileSync(file, JSON.stringify({ video: fixture("house").file, level: 1, out }));
  fs.chmodSync(kept, 0o555);
  try {
    const r = kit(["--params-once", file]);
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stderr, `easysfxkit: --params-once ${asNamed(file)} could not be removed (permission denied), so the run is refused${leftAs(file)}: --params-once removes its file once it takes the parameters, so give one in a folder you may write to, or keep the file with --params\n`);
    assert.ok(fs.existsSync(file));
    assert.ok(!fs.existsSync(out));
  } finally {
    fs.chmodSync(kept, 0o755);
  }
});

test("a refusal before any work is its one line on stderr after a run made with the parameters, in each spelling and for a spelling refused itself, and comes with the usage of the flags after a run made with flags, which a person types", () => {
  const job = (name) => write(name, { video: "a.mp3", wat: 1 });
  for (const [argv, input, said] of [
    [["--params", "-"], JSON.stringify({ video: "a.mp3", wat: 1 }), `Unknown option: --wat${KNOWN}`],
    [["--params", "-"], JSON.stringify({ video: "a.mp3", wat: 1, json: true }), `Unknown option: --wat${KNOWN}`],
    [["--params-once", job("usage-once.json")], "", `Unknown option: --wat${KNOWN}${leftAs(path.join(dir, "usage-once.json"))}`],
    [["--params", job("usage-kept.json")], "", `Unknown option: --wat${KNOWN}`],
    [["--params"], "", '--params needs a value: the file that holds the parameters, or "-" to read them from stdin'],
    [["--params-once", "-"], "", "--params-once takes a file, which it removes once it takes the parameters; --params - reads the parameters from stdin"],
  ]) {
    const r = kit(argv, { input });
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stderr, `easysfxkit: ${said}\n`, argv.join(" "));
  }
  for (const argv of [["a.mp3", "--level", "1", "--wat"], ["--json", "a.mp3", "--level", "1", "--wat"]]) {
    const r = kit(argv);
    assert.equal(r.status, 2, r.stderr);
    assert.ok(r.stderr.startsWith("easysfxkit: Unknown option: --wat\n\nUsage: easysfxkit <video> --add \"<time> <sound>\" [options]\n"), r.stderr.slice(0, 200));
  }
});

test("a --params-once file whose parameters the kit takes is gone before the run looks at its video, its list or any folder and before it starts its first program, with steps.json beside the video too", () => {
  const { file } = fixture("house");
  const list = write("once-steps.json", { version: 1, kind: "demo", video: {}, steps: [] });
  const spawns = /^\S+ (spawn|spawnSync|execFile|execFileSync|exec|execSync|fork) /;
  for (const [name, params] of [["add", { video: file, add: ["1 click"], out: path.join(dir, "once-add") }], ["list", { video: file, moments: list, look: true, out: path.join(dir, "once-list") }]]) {
    const job = write(`once-${name}.json`, params);
    const log = path.join(dir, `once-${name}.log`);
    const r = spawnSync(process.execPath, ["--require", path.join(__dirname, "fixtures", "spawned.js"), CLI, "--params-once", job], { cwd: dir, encoding: "utf8", env: { ...process.env, SPAWNED_WATCH: job, SPAWNED_LOG: log }, timeout: 300000 });
    // However the run ends: a list of no moments is refused, once it is read.
    assert.ok([0, 1, 2].includes(r.status), r.stderr);
    assert.ok(!fs.existsSync(job));
    const lines = fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean);
    // The video looked at, and the list, the folder the run goes to, and
    // ffmpeg asked its version and its reads: each once the file was gone.
    for (const input of name === "list" ? [file, list] : [file]) assert.ok(lines.some((l) => / (existsSync|statSync|lstatSync|accessSync) /.test(l) && l.includes(JSON.stringify(input))), `${name}: ${input}\n${lines.join("\n")}`);
    assert.ok(lines.some((l) => l.includes(JSON.stringify(params.out))), `${name}: ${params.out}\n${lines.join("\n")}`);
    assert.ok(lines.filter((l) => spawns.test(l)).length >= 2, lines.join("\n"));
    // While it is there the run looks at the folders on its own way alone,
    // for a link that leads out of the one the kit runs in (lib/links.js).
    const its = [dir, fs.realpathSync(dir)].flatMap((at) => at.split(path.sep).map((_, i, names) => names.slice(0, i + 1).join(path.sep) || path.sep));
    const onItsWay = (l) => /^there (statSync|lstatSync|realpathSync\.native) /.test(l) && its.includes(JSON.parse(l.slice(l.indexOf('"'))));
    assert.deepEqual(lines.filter((l) => !l.startsWith("gone ") && !onItsWay(l)), []);
  }
});

test("a check of the world comes once a --params-once file is gone, and its refusal says the file was removed, on stderr and in JSON: a video that is not there, an address, a folder given as the list, an out folder with a file in its way, and a call only the picture could answer, refused with 2 and without the usage of the flags", () => {
  const { file } = fixture("house");
  const blocked = write("world-blocked", "a file in the way\n");
  const folder = path.join(dir, "world-voice");
  fs.mkdirSync(folder, { recursive: true });
  const missing = path.join(dir, "world-missing.wav");
  for (const [name, object, status, said] of [
    ["missing", { video: missing, level: 1 }, 1, `Cannot read ${asNamed(missing)}: no such file`],
    ["address", { video: "https://example.com/demo.mp4", level: 1 }, 1, 'Cannot read "https://example.com/demo.mp4": easysfxkit reads files, not addresses, so give it the file saved from that address'],
    ["list", { video: file, moments: folder }, 2, `Cannot read ${asNamed(folder)}: it is a folder`],
    ["out", { video: file, add: ["1 click"], out: path.join(blocked, "out") }, 1, `Cannot write to ${path.join(blocked, "out")}: a file is in the way`],
    ["finder", { video: file, out: path.join(dir, "world-finder") }, 2, `This version of easysfxkit does not find clicks, keys or other moments in the picture by itself. To see when things happen, run {"video": ${JSON.stringify(file)}, "look": true}, which writes pictures of the video with their times. Then give those times with add, such as {"add": ["12.3 click"]}. Or give moments: the steps.json easyscreenshotkit wrote beside its video, or the moments.json of an earlier run`],
  ]) {
    for (const json of [false, true]) {
      const job = write(`world-${name}-${json}.json`, { ...object, json });
      const r = kit(["--params-once", job]);
      assert.equal(r.status, status, `${name}: ${r.stderr}`);
      const words = `${said}${removedAs(job)}`;
      assert.equal(r.stderr, `easysfxkit: ${words}\n`, name);
      assert.equal(r.stdout, json ? `${JSON.stringify({ ok: false, error: words })}\n` : "", name);
      assert.ok(!fs.existsSync(job), name);
    }
  }
});
