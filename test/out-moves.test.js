"use strict";

// How the files of a run take their place in the out folder (lib/out.js), step
// by step: what is left where a step fails, where another program or a killed
// run comes between, and where a folder's name comes to stand for another. The
// whole of it, run for run, is in out.test.js.

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const test = require("node:test");
const { dir } = require("./helpers");
const outDir = (name) => path.join(dir, name);
const out = require("../skills/easysfxkit/scripts/lib/out");
const { probe } = require("../skills/easysfxkit/scripts/lib/probe");
const { cut } = require("../skills/easysfxkit/scripts/lib/params");

const FIXTURES = path.join(__dirname, "fixtures");
const posix = { skip: process.platform === "win32" ? "the stand-ins are shell scripts" : false };

// A path in a folder the run holds by that folder's name: on Linux the run
// goes by its descriptor (hold() in out.js).
const byName = (at) => String(at).replace(/^\/proc\/self\/fd\/\d+/, (way) => fs.readlinkSync(way).replace(fs.realpathSync(dir), dir));

// The number of a process that has ended.
function deadPid() {
  return spawnSync(process.execPath, ["-e", ""]).pid;
}

// Every entry of a folder, hidden ones too, with a hash of each file.
function snapshot(folder) {
  const out = {};
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    const at = path.join(folder, entry.name);
    out[entry.name] = entry.isDirectory() ? snapshot(at) : crypto.createHash("md5").update(fs.readFileSync(at)).digest("hex");
  }
  return out;
}

// A run that ended well in a folder: the five files a run writes.
function goodRun(name) {
  const out = outDir(name);
  const run = spawnSync(process.execPath, [path.join(FIXTURES, "good-run.js"), out], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(Object.keys(snapshot(out)).sort(), ["SOUNDS.md", "effects.wav", "moments.json", "sheet-1.png", "video.mp4"]);
  return out;
}

const quote = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// What a full disk says where an earlier run's files are.
const ROOM = "The earlier files there stay until the new ones are in place, so the run needs room for both: free some space, or give another --out";

function age(folder, minutes) {
  const then = new Date(Date.now() - minutes * 60000);
  const walk = (at) => {
    if (fs.statSync(at).isDirectory()) for (const e of fs.readdirSync(at)) walk(path.join(at, e));
    fs.utimesSync(at, then, then);
  };
  walk(folder);
}

test("a commit moves the earlier moments.json aside first and the new one in last, and one that fails half way puts every earlier file back", async () => {
  const folder = goodRun("commit-order");
  const fill = (run) => {
    for (const name of ["effects.wav", "moments.json", "sheet-1.png", "SOUNDS.md"]) fs.writeFileSync(run.file(name), `new ${name}\n`);
  };
  const real = fs.renameSync;
  const moves = [];
  try {
    fs.renameSync = (from, to) => {
      moves.push([from, to].map((at) => path.relative(folder, byName(at))));
      return real(from, to);
    };
    const run = out.begin(folder);
    fill(run);
    await run.commit();
  } finally {
    fs.renameSync = real;
  }
  const part = (at) => at.replace(/^\.easysfxkit-part-\d+-[0-9a-f]{8}/, "part");
  assert.deepEqual(moves[0].map(part), ["moments.json", "part/.old/moments.json"]);
  assert.deepEqual(moves[moves.length - 1].map(part), ["part/moments.json", "moments.json"]);
  assert.deepEqual(fs.readdirSync(folder).sort(), ["SOUNDS.md", "effects.wav", "moments.json", "sheet-1.png"]);

  // A move that fails half way: what had moved goes back.
  const again = goodRun("commit-fails");
  const earlier = snapshot(again);
  let count = 0;
  try {
    fs.renameSync = (from, to) => {
      if (++count === 4) throw Object.assign(new Error("not now"), { code: "EIO" });
      return real(from, to);
    };
    const run = out.begin(again);
    fill(run);
    await assert.rejects(run.commit(), /Could not put the new files in .*: not now\. .* is as it was\./);
    run.abort();
  } finally {
    fs.renameSync = real;
  }
  assert.deepEqual(snapshot(again), earlier);
});

test("a commit that fails never moves back over a file that came in its place, nor takes away one that is not its own", async () => {
  const folder = goodRun("commit-guarded");
  const real = fs.renameSync;
  let count = 0;
  try {
    // The third move puts the new video.mp4 in; at the fourth, another
    // program has put a file of its own there, and the move fails.
    fs.renameSync = (from, to) => {
      if (++count === 4) {
        fs.rmSync(path.join(folder, "video.mp4"));
        fs.writeFileSync(path.join(folder, "video.mp4"), "another program's\n");
        throw Object.assign(new Error("not now"), { code: "EIO" });
      }
      return real(from, to);
    };
    const run = out.begin(folder);
    for (const name of ["video.mp4", "moments.json", "sheet-1.png", "SOUNDS.md"]) fs.writeFileSync(run.file(name), `new ${name}\n`);
    await assert.rejects(run.commit(), /\. The earlier video\.mp4 could not be put back: it is in .*easysfxkit-kept-[^/]+\/\.old\.$/);
    run.abort();
  } finally {
    fs.renameSync = real;
  }
  assert.equal(fs.readFileSync(path.join(folder, "video.mp4"), "utf8"), "another program's\n");
  assert.equal(JSON.parse(fs.readFileSync(path.join(folder, "moments.json"), "utf8")).made, "an earlier run");
  const kept = fs.readdirSync(folder).find((e) => e.startsWith("easysfxkit-kept-"));
  assert.ok(fs.existsSync(path.join(folder, kept, ".old", "video.mp4")), "the earlier video.mp4 is not in the kept folder");
});

test("two runs that put their files in one folder at the same moment take turns, and the later one's files are what is left", async () => {
  const folder = goodRun("taking-turns");
  const fill = async (run, who) => {
    for (const name of ["effects.wav", "sheet-1.png", "SOUNDS.md"]) fs.writeFileSync(run.file(name), `${who} ${name}\n`);
    await out.record(run, { kit: "easysfxkit", version: 1, video: { file: "demo.mp4" }, run: who });
  };
  const a = out.begin(folder);
  await fill(a, "A");
  const b = out.begin(folder);
  await fill(b, "B");
  const real = fs.renameSync;
  let later = null;
  try {
    // B ends while A moves its first file, as another process would.
    fs.renameSync = (from, to) => {
      const done = real(from, to);
      if (!later) later = b.commit();
      return done;
    };
    await a.commit();
  } finally {
    fs.renameSync = real;
  }
  await later;
  for (const name of ["effects.wav", "sheet-1.png", "SOUNDS.md"]) assert.equal(fs.readFileSync(path.join(folder, name), "utf8"), `B ${name}\n`);
  assert.equal(JSON.parse(fs.readFileSync(path.join(folder, "moments.json"), "utf8")).run, "B");
  assert.deepEqual(fs.readdirSync(folder).sort(), ["SOUNDS.md", "effects.wav", "moments.json", "sheet-1.png"]);
});

test("a file another run adds while this one writes its reports stays when this run ends well, as no note of this run names it", async () => {
  const folder = outDir("note-race");
  fs.mkdirSync(folder);
  const writes = ["effects.wav", "moments.json", "sheet-1.png", "SOUNDS.md"];
  const a = out.begin(folder);
  for (const name of ["effects.wav", "sheet-1.png", "SOUNDS.md", "video.mp4"]) fs.writeFileSync(a.file(name), `A ${name}\n`);
  await out.record(a, { kit: "easysfxkit", version: 1, video: { file: "demo.mp4" } });
  // B looks at the folder for its note, then A ends well there.
  const b = out.begin(folder);
  assert.deepEqual(await b.removes(writes), []);
  for (const name of ["effects.wav", "sheet-1.png", "SOUNDS.md"]) fs.writeFileSync(b.file(name), `B ${name}\n`);
  await out.record(b, { kit: "easysfxkit", version: 1, video: { file: "demo.mp4" }, run: "B" });
  await a.commit();
  await b.commit();
  assert.deepEqual(fs.readdirSync(folder).sort(), ["SOUNDS.md", "effects.wav", "moments.json", "sheet-1.png", "video.mp4"]);
  assert.equal(fs.readFileSync(path.join(folder, "video.mp4"), "utf8"), "A video.mp4\n");
  for (const name of ["effects.wav", "sheet-1.png", "SOUNDS.md"]) assert.equal(fs.readFileSync(path.join(folder, name), "utf8"), `B ${name}\n`);
  assert.equal(JSON.parse(fs.readFileSync(path.join(folder, "moments.json"), "utf8")).run, "B");
});

test("the lock a run killed while it moved its files left is taken over", async () => {
  const folder = goodRun("stale-lock");
  fs.writeFileSync(path.join(folder, out.LOCK), `${require("node:os").hostname()} ${deadPid()}\n`);
  const run = out.begin(folder);
  for (const name of ["effects.wav", "moments.json", "sheet-1.png", "SOUNDS.md"]) fs.writeFileSync(run.file(name), `new ${name}\n`);
  await run.commit();
  assert.deepEqual(fs.readdirSync(folder).sort(), ["SOUNDS.md", "effects.wav", "moments.json", "sheet-1.png"]);
});

// A process that has ended and that nobody took up, so its number still
// answers, as in many a container: what the shell turns into never asks for
// the child it started. The shell itself does, before its next words, so the
// child is ended once the shell has turned. Beside it one that runs.
async function untaken(t) {
  const keeper = spawn("/bin/sh", ["-c", "sleep 60 & echo $!; exec sleep 60"], { stdio: ["ignore", "pipe", "ignore"] });
  t.after(() => keeper.kill("SIGKILL"));
  const pid = Number(await new Promise((resolve) => keeper.stdout.once("data", resolve)));
  const told = (of, file) => fs.readFileSync(`/proc/${of}/${file}`, "latin1");
  const until = async (what, holds) => {
    for (const began = Date.now(); !holds(); await new Promise((resolve) => setTimeout(resolve, 5))) assert.ok(Date.now() - began < 40_000, what);
  };
  await until("the shell turns into the other program", () => told(keeper.pid, "cmdline").startsWith("sleep"));
  process.kill(pid, "SIGKILL");
  await until("the child ends", () => /\) Z/.test(told(pid, "stat")));
  process.kill(pid, 0);
  return { ended: pid, runs: keeper.pid };
}

test("the lock and the hidden folder of a run that was killed go where no process takes it up, though its number still answers", { skip: process.platform !== "linux" && "reads /proc", timeout: 60_000 }, async (t) => {
  const { ended, runs } = await untaken(t);
  const folder = goodRun("untaken");
  fs.writeFileSync(path.join(folder, out.LOCK), `${require("node:os").hostname()} ${ended}\n`);
  const hidden = [ended, runs].map((pid) => path.join(folder, `.easysfxkit-part-${pid}-aaaaaaaa`));
  for (const at of hidden) {
    fs.mkdirSync(path.join(at, ".tmp"), { recursive: true });
    age(at, 20);
  }
  const run = out.begin(folder);
  for (const name of ["effects.wav", "moments.json", "sheet-1.png", "SOUNDS.md"]) fs.writeFileSync(run.file(name), `new ${name}\n`);
  const started = Date.now();
  await run.commit();
  assert.ok(Date.now() - started < 5_000, `moved in after ${Date.now() - started} ms`);
  assert.deepEqual(hidden.map((at) => fs.existsSync(at)), [false, true]);
  fs.rmdirSync(path.join(hidden[1], ".tmp"));
  fs.rmdirSync(hidden[1]);
  assert.deepEqual(fs.readdirSync(folder).sort(), ["SOUNDS.md", "effects.wav", "moments.json", "sheet-1.png"]);
});

test("the hidden folder is made only when the run writes its first file, and one that cannot be made leaves nothing and says why", () => {
  const folder = path.join(dir, "lazy", "deeper", "run");
  const run = out.begin(folder);
  assert.ok(!fs.existsSync(path.join(dir, "lazy")), "begin() made a folder");
  const real = fs.mkdirSync;
  try {
    fs.mkdirSync = (at, ...rest) => {
      if (path.basename(at) === ".tmp") throw Object.assign(new Error(`ENOSPC: no space left on device, mkdir '${at}'`), { code: "ENOSPC" });
      return real(at, ...rest);
    };
    assert.throws(() => run.file("effects.wav"), new RegExp(`^Error: Cannot write to ${quote(folder)}: the disk is full$`));
  } finally {
    fs.mkdirSync = real;
  }
  run.abort();
  assert.ok(!fs.existsSync(path.join(dir, "lazy")), "a folder made for the hidden one is still there");
  // Where an earlier run's files are, a full disk says they took room too.
  const earlier = goodRun("lazy-full");
  const before = snapshot(earlier);
  const again = out.begin(earlier);
  try {
    fs.mkdirSync = (at, ...rest) => {
      if (path.basename(at).startsWith(".easysfxkit-part-")) throw Object.assign(new Error(`ENOSPC: no space left on device, mkdir '${at}'`), { code: "ENOSPC" });
      return real(at, ...rest);
    };
    assert.throws(() => again.file("effects.wav"), new RegExp(`^Error: Cannot write to ${quote(earlier)}: the disk is full\\. ${quote(ROOM)}$`));
  } finally {
    fs.mkdirSync = real;
  }
  again.abort();
  assert.deepEqual(snapshot(earlier), before);
});

test("a process that exits with a run not ended takes its hidden folder with it", () => {
  const folder = path.join(dir, "exits", "run");
  const script = `const out = require(${JSON.stringify(path.resolve(__dirname, "../skills/easysfxkit/scripts/lib/out"))}); const run = out.begin(${JSON.stringify(folder)}); require("node:fs").writeFileSync(run.file("effects.wav"), "half"); process.exit(3);`;
  const run = spawnSync(process.execPath, ["-e", script], { encoding: "utf8" });
  assert.equal(run.status, 3, run.stderr);
  assert.ok(!fs.existsSync(path.join(dir, "exits")), `left: ${fs.existsSync(path.join(dir, "exits")) ? JSON.stringify(snapshot(path.join(dir, "exits"))) : ""}`);
});

const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

test("an earlier file is read once in a run, whether its folder is named as the user gave it or by its full path, so no long hash holds the main thread later on", async () => {
  const folder = goodRun("read-once");
  const named = path.relative(process.cwd(), folder);
  assert.notEqual(named, folder);
  const names = ["SOUNDS.md", "effects.wav", "moments.json", "sheet-1.png", "video.mp4"];
  await out.claim(named, names);
  const real = fs.openSync;
  const opened = [];
  try {
    fs.openSync = (at, ...rest) => {
      opened.push(path.basename(String(at)));
      return real(at, ...rest);
    };
    assert.deepEqual(out.earlier(path.resolve(named)).sort(), names);
  } finally {
    fs.openSync = real;
  }
  assert.deepEqual(opened.filter((name) => name !== "moments.json"), []);
});

test("a disk that fills as the lock is made leaves nothing of it: the out folder is as it was, and one the run made goes again", async () => {
  const real = { openSync: fs.openSync, writeSync: fs.writeSync, writeFileSync: fs.writeFileSync };
  const full = () => Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
  const lockAt = (at) => typeof at === "string" && path.basename(at) === out.LOCK;
  const fill = (run) => {
    for (const name of ["effects.wav", "moments.json", "sheet-1.png", "SOUNDS.md"]) fs.writeFileSync(run.file(name), `new ${name}\n`);
  };
  const lockFds = new Set();
  // The file is made, and its line does not fit on the disk: however the
  // lock is written, with a descriptor or in one go.
  const stub = () => {
    fs.openSync = (at, ...rest) => {
      const fd = real.openSync(at, ...rest);
      if (lockAt(at)) lockFds.add(fd);
      return fd;
    };
    fs.writeSync = (fd, ...rest) => {
      if (lockFds.has(fd)) throw full();
      return real.writeSync(fd, ...rest);
    };
    fs.writeFileSync = (at, ...rest) => {
      if (!lockAt(at)) return real.writeFileSync(at, ...rest);
      fs.closeSync(real.openSync(at, "wx"));
      throw full();
    };
  };
  const folder = goodRun("lock-full");
  const before = snapshot(folder);
  const fresh = path.join(dir, "lock-full-new", "run");
  for (const [at, check] of [[folder, () => assert.deepEqual(snapshot(folder), before)], [fresh, () => assert.ok(!fs.existsSync(path.dirname(fresh)), "the folders the run made are still there")]]) {
    const run = out.begin(at);
    fill(run);
    try {
      stub();
      await assert.rejects(run.commit(), new RegExp(`^Error: Could not put the new files in ${quote(at)}: the disk is full\\. ${quote(at)} is as it was\\.$`));
    } finally {
      Object.assign(fs, real);
    }
    run.abort();
    check();
  }
});

test("a lock that names no process and was made a while ago is taken over at once", { timeout: 120000 }, async () => {
  const folder = goodRun("bare-lock");
  const lock = path.join(folder, out.LOCK);
  fs.writeFileSync(lock, "");
  const then = new Date(Date.now() - 10000);
  fs.utimesSync(lock, then, then);
  const run = out.begin(folder);
  for (const name of ["effects.wav", "moments.json", "sheet-1.png", "SOUNDS.md"]) fs.writeFileSync(run.file(name), `new ${name}\n`);
  const started = Date.now();
  await run.commit();
  assert.ok(Date.now() - started < 5000, `the commit waited ${Date.now() - started} ms`);
  assert.deepEqual(fs.readdirSync(folder).sort(), ["SOUNDS.md", "effects.wav", "moments.json", "sheet-1.png"]);
});

test("a moments.json that nests its lists thousands deep is no file of easysfxkit's, though it says so, and stops the run in easysfxkit's own words", async () => {
  const root = path.join(dir, "deep-list");
  fs.mkdirSync(root, { recursive: true });
  const nest = "[".repeat(100_000) + "]".repeat(100_000);
  const text = `{"easysfxkit":"0.3.2","files":["SOUNDS.md","moments.json"],"sha256":{"moments.json":"${"0".repeat(64)}"},"x":${nest}}`;
  fs.writeFileSync(path.join(root, "moments.json"), text);
  await assert.rejects(out.claim(root, ["SOUNDS.md", "moments.json"]), (err) => /moments\.json is a file no easysfxkit moments\.json there lists/.test(err.message) && !/call stack/.test(err.message));
  assert.equal(fs.readFileSync(path.join(root, "moments.json"), "utf8"), text);
});

const LINK = "it is a link, and easysfxkit writes to no folder that is one: give the folder it leads to as --out";

test("where a path leads is asked of the system alone: Node.js's own fs.realpathSync goes back over a link at a .. in another link's text, and can go on without end", () => {
  const scripts = path.join(__dirname, "..", "skills", "easysfxkit", "scripts");
  const files = fs.readdirSync(scripts, { recursive: true }).filter((name) => name.endsWith(".js"));
  assert.ok(files.length > 10, String(files.length));
  for (const name of files) assert.doesNotMatch(fs.readFileSync(path.join(scripts, name), "utf8"), /\bfs\.realpath(?:Sync)?\(/, name);
});

test("an --out that goes up again after a link is the folder its text names, and what is there is looked at before any work", posix, async () => {
  const root = path.join(dir, "up-again");
  fs.mkdirSync(path.join(root, "away", "deep"), { recursive: true });
  fs.mkdirSync(path.join(root, "x"));
  fs.symlinkSync(path.join("away", "deep"), path.join(root, "media"));
  fs.writeFileSync(path.join(root, "x", "effects.wav"), "mine");
  await assert.rejects(out.claim(`${root}/media/../x`, ["effects.wav"]), { message: `${path.join(root, "x", "effects.wav")} is a file no easysfxkit moments.json there lists, and this run would replace it: move it, or give another --out` });
});

test("a link put at the out folder's name while the run works is not gone through: a run that has written nothing says so before it does, and one that has puts no file in place", posix, async () => {
  const folder = outDir("became-a-link");
  const elsewhere = goodRun("became-a-link-elsewhere");
  const before = snapshot(elsewhere);
  const early = out.begin(folder);
  fs.symlinkSync(elsewhere, folder);
  assert.throws(() => early.file("effects.wav"), { message: `Cannot write to ${folder}: ${LINK}` });
  early.abort();
  fs.unlinkSync(folder);
  const late = out.begin(folder);
  for (const name of ["effects.wav", "moments.json", "sheet-1.png", "SOUNDS.md"]) fs.writeFileSync(late.file(name), `new ${name}\n`);
  fs.symlinkSync(elsewhere, folder);
  await assert.rejects(late.commit(), { message: `Could not put the new files in ${folder}: ${LINK}. ${folder} is as it was.` });
  assert.deepEqual(snapshot(elsewhere), before);
  assert.deepEqual(fs.readdirSync(dir).filter((e) => e.startsWith(".easysfxkit-")), []);
});

// A folder to run in, with a video and, where `there` says so, an earlier run
// in runs/one, whose files are only as easysfxkit records them.
async function placeAt(at, there) {
  fs.mkdirSync(path.join(at, "runs"), { recursive: true });
  fs.writeFileSync(path.join(at, "demo.mp4"), `the video of ${path.basename(at)}\n`);
  if (there) await (await written(out.begin(path.join(at, "runs", "one")), `earlier, of ${path.basename(at)}`)).commit();
}
async function written(run, what) {
  for (const name of ["effects.wav", "sheet-1.png", "SOUNDS.md"]) fs.writeFileSync(run.file(name), `${name}, ${what}\n`);
  await out.record(run, { kit: "easysfxkit", version: 1, file: "effects.wav" });
  return run;
}
// Every file below a folder, by its path from there, and what is in it.
const filesBelow = (folder) =>
  Object.fromEntries(
    fs
      .readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(entry.parentPath, entry.name))
      .sort()
      .map((at) => [path.relative(folder, at), fs.readFileSync(at, "utf8")]),
  );
// Has `act` done right after the first call of a function of fs that `is`
// picks.
function after(name, is, act) {
  const real = fs[name];
  fs[name] = (...args) => {
    const did = real(...args);
    if (is(...args)) {
      fs[name] = real;
      act();
    }
    return did;
  };
}

// The folders whose name can come to stand for another one while a run works:
// which each is of such a place, whether the run was started in the place and
// names its out folder from there, and what is said of it.
const WAYS = {
  "the folder the run was started in": { of: ".", inside: true, says: () => "the folder easysfxkit runs in was moved or removed, or another came in its place, while the run worked" },
  "the folder its video is in": { of: ".", video: true, says: (at) => `the folder ${path.join(at, "demo.mp4")} is in was moved or removed, or another came in its place, while the run worked` },
  "the folder above its out folder": { of: "runs", says: (at, there) => `another folder came in ${there ? "its place" : `the place of ${path.join(at, "runs")}`} while the run worked` },
  "its out folder": { of: path.join("runs", "one"), says: (at, there, kind) => (kind === "link" ? LINK : "another folder came in its place while the run worked") },
};
// The line of a lock that a run going now holds.
const HELD = `${require("node:os").hostname()} ${process.pid}\n`;
// The steps at which one does: `turn` has the name stand for the other.
const FIRST = "Cannot write to";
const LAST = "Could not put the new files in";
const failing = (run, err) => (run.abort(), run.explain(err));
const TURNED = {
  "before it looks at its out folder": { says: FIRST, go: async (run, turn, { to, files }) => (turn(), out.claim(to, WRITES, files, run.way)) },
  "before it writes its first file": { says: FIRST, go: async (run, turn) => (turn(), run.file("effects.wav")) },
  "before it writes a later one": {
    says: FIRST,
    go: async (run, turn) => {
      await written(run, "new");
      turn();
      try {
        run.file("video.mp4");
      } catch (err) {
        throw failing(run, err);
      }
    },
  },
  "before ffmpeg writes a later one": {
    says: FIRST,
    go: async (run, turn) => {
      await written(run, "new");
      turn();
      throw failing(run, new Error("ffmpeg: it cannot open its output"));
    },
  },
  "before its reports name the files it removes": { says: FIRST, go: async (run, turn) => (await written(run, "new"), turn(), run.removes(WRITES)) },
  "before its files go in": { says: LAST, go: async (run, turn) => (await written(run, "new"), turn(), run.commit()) },
  "once it has made its out folder": { says: LAST, there: false, go: async (run, turn, { target }) => (await written(run, "new"), after("mkdirSync", (at) => at === target, turn), run.commit()) },
  "as it waits for its turn in the folder another run made there": {
    says: LAST,
    there: false,
    go: async (run, turn, { target }) => {
      await written(run, "new");
      fs.mkdirSync(target);
      fs.writeFileSync(path.join(target, out.LOCK), HELD);
      const went = run.commit();
      turn();
      return went;
    },
  },
  // Where another run has its turn in the one that comes.
  "once it has its turn there": { says: LAST, held: true, go: async (run, turn, { target }) => (await written(run, "new"), after("openSync", (at) => at === path.join(target, out.LOCK), turn), run.commit()) },
  "right before it holds the folders it moves files between": { says: LAST, there: true, go: async (run, turn) => (await written(run, "new"), after("mkdirSync", (at) => OLD.test(at), turn), run.commit()) },
  "once its files are in": { says: null, go: async (run, turn) => (await written(run, "new"), after("rmdirSync", (at) => PART.test(at), turn), run.commit()) },
};

test("where the name of the folder a run was started in, of its video's, of the one above its out folder or of the out folder itself comes to stand for another folder while the run works, by a link or as that one is moved there, the run makes, moves and removes nothing in it, takes no fit there for its own earlier one, and says what became of the folder", posix, async () => {
  const from = process.cwd();
  const calls = Object.fromEntries(["mkdirSync", "openSync", "renameSync", "rmSync", "rmdirSync", "unlinkSync", "writeFileSync"].map((name) => [name, fs[name]]));
  const root = path.join(fs.realpathSync(dir), "ways");
  const dead = deadPid();
  let n = 0;
  for (const [which, way] of Object.entries(WAYS)) {
    for (const [when, step] of Object.entries(TURNED)) {
      for (const there of [true, false]) {
        if (step.there === !there) continue;
        // A folder that comes to a free name is another run's.
        if (!there && which === "its out folder") continue;
        for (const kind of ["link", "folder"]) {
          const label = `${which}, by a ${kind}, ${when}, an earlier run ${there ? "there" : "not there"}`;
          const at = path.join(root, String(++n), "project");
          const other = path.join(root, String(n), "other");
          for (const place of [at, other]) await placeAt(place, there);
          if (step.held && there) fs.writeFileSync(path.join(other, "runs", "one", out.LOCK), HELD);
          // What killed runs left in the other one long ago.
          for (const home of there ? ["runs", path.join("runs", "one")] : ["runs"]) {
            const killed = path.join(other, home, `.easysfxkit-part-${dead}-aaaaaaaa`);
            fs.mkdirSync(path.join(killed, ".tmp"), { recursive: true });
            fs.writeFileSync(path.join(killed, "effects.wav"), "of a killed run\n");
            age(killed, 20);
          }
          const name = path.resolve(at, way.of);
          const comes = path.resolve(other, way.of);
          const own = filesBelow(name);
          const others = filesBelow(comes);
          const acts = [];
          const turn = () => {
            fs.renameSync(name, `${name}-was`);
            if (kind === "link") fs.symlinkSync(comes, name);
            else fs.renameSync(comes, name);
            // All that is made, moved or removed by a name in it from here on.
            for (const [call, real] of Object.entries(calls)) {
              fs[call] = (...args) => {
                const reads = call === "openSync" && typeof args[1] === "number";
                if (!reads && args.some((arg) => typeof arg === "string" && `${byName(arg)}/`.startsWith(`${name}/`))) acts.push(`${call} ${args[0]}`);
                return real(...args);
              };
            }
          };
          const target = path.join(at, "runs", "one");
          const to = way.inside ? path.join("runs", "one") : target;
          const files = way.video ? [path.join(at, "demo.mp4")] : [];
          try {
            if (way.inside) process.chdir(at);
            const run = out.begin(to, files);
            const went = step.go(run, turn, { to, files, target });
            if (step.says) await assert.rejects(went, { message: `${step.says} ${to}: ${way.says(at, there, kind)}${step.says === LAST ? `. ${to} is as it was.` : ""}` }, label);
            else await went;
            run.abort();
          } finally {
            process.chdir(from);
            Object.assign(fs, calls);
          }
          assert.deepEqual(acts, [], label);
          assert.deepEqual(filesBelow(kind === "link" ? comes : name), others, label);
          if (!step.says) continue;
          // Its lock stays there, for the next run to take over.
          const was = filesBelow(`${name}-was`);
          delete was[path.relative(name, path.join(target, out.LOCK))];
          assert.deepEqual(was, own, label);
        }
      }
    }
  }
});

test("a run takes away the lock it made and no other: one another run has put there since stays, as where this one stood still so long that its lock was taken for a killed run's; and on a disk that numbers a file anew at each look its own is told by its line", posix, async () => {
  const folder = outDir("own-lock");
  const at = path.join(folder, out.LOCK);
  const theirs = `another-machine ${process.pid}\n`;
  const { lstatSync } = fs;
  const lstat = (name, options) => {
    const s = lstatSync(name, options);
    if (s && name === at) s.ino += typeof s.ino === "bigint" ? 1n : 1;
    return s;
  };
  for (const [which, act, left] of [
    ["its own", () => {}, null],
    ["another's", () => (fs.rmSync(at), fs.writeFileSync(at, theirs)), theirs],
    ["its own, numbered anew", () => (fs.lstatSync = lstat), null],
  ]) {
    const run = await written(out.begin(folder), which);
    try {
      after("closeSync", () => fs.existsSync(at), act);
      await run.commit();
    } finally {
      fs.lstatSync = lstatSync;
    }
    assert.equal(fs.existsSync(at) ? fs.readFileSync(at, "utf8") : null, left, which);
    assert.equal(fs.readFileSync(path.join(folder, "SOUNDS.md"), "utf8"), `SOUNDS.md, ${which}\n`);
    fs.rmSync(at, { force: true });
  }
});

// So Node 22.12 to 22.16, 24.0 and 24.1 look at a file on Windows 11.
test("a run takes away its own lock from another folder that came in its folder's place, where a look at the lock by its name gives no disk too", async () => {
  const folder = outDir("no-disk-lock");
  fs.mkdirSync(folder);
  const at = path.join(folder, out.LOCK);
  const { lstatSync } = fs;
  const run = await written(out.begin(folder), "one");
  try {
    after("closeSync", () => fs.existsSync(at), () => {
      fs.renameSync(folder, `${folder}-was`);
      fs.mkdirSync(folder);
      fs.renameSync(path.join(`${folder}-was`, out.LOCK), at);
      fs.lstatSync = (name, options) => {
        const s = lstatSync(name, options);
        return s && name === at && options.bigint ? Object.assign(s, { dev: 0n }) : s;
      };
    });
    await assert.rejects(async () => run.commit(), /another folder came in its place/);
  } finally {
    fs.lstatSync = lstatSync;
  }
  assert.deepEqual(fs.readdirSync(folder), []);
});

// Runs `body` with each path that `whose` gives a user for, by its number,
// as that user's, as the system would say of a file another user put in a
// folder they may write in too, by its path or held open. This user cannot
// make one.
async function ownedBy(whose, body) {
  const { openSync } = fs;
  const held = new Map();
  fs.openSync = (at, ...rest) => {
    const fd = openSync(at, ...rest);
    held.set(fd, at);
    return fd;
  };
  const real = { lstatSync: fs.lstatSync, statSync: fs.statSync, fstatSync: fs.fstatSync };
  for (const name of Object.keys(real)) {
    fs[name] = (at, ...rest) => {
      const s = real[name](at, ...rest);
      const uid = s && whose(path.resolve(String(held.has(at) ? held.get(at) : at)));
      return uid === undefined || !s ? s : Object.assign(s, { uid: typeof s.uid === "bigint" ? BigInt(uid) : uid });
    };
  }
  try {
    return await body();
  } finally {
    Object.assign(fs, real, { openSync });
  }
}
const users = { skip: process.platform === "win32" ? "Windows names no user of a file" : false };
const ANOTHER = 54321;
const WRITES = ["effects.wav", "moments.json", "sheet-1.png", "SOUNDS.md"];

test("a link another user put on the way to the out folder is not gone through, where that user may write and the folder is not theirs", users, async () => {
  const root = path.join(dir, "shared-way");
  const real = path.join(dir, "shared-way-real");
  fs.mkdirSync(root);
  fs.mkdirSync(real);
  fs.symlinkSync(real, path.join(root, "way"));
  const at = path.join(root, "way", "run");
  const link = path.join(fs.realpathSync(dir), "shared-way", "way");
  await ownedBy((file) => (file === path.join(root, "way") ? ANOTHER : undefined), () => {
    assert.throws(() => out.writable(at), { message: `Cannot write to ${at}: ${path.join(root, "way")}, on its way, is a link another user made: give the folder by its real path as --out` });
  });
  // Theirs in a folder of theirs, which the user named, and the system's.
  await ownedBy((file) => ([path.join(root, "way"), link, root, path.dirname(link)].includes(file) ? ANOTHER : undefined), () => out.writable(at));
  await ownedBy((file) => (file === path.join(root, "way") ? 0 : undefined), () => out.writable(at));
  out.writable(at);
});

test("a moments.json another user put in the folder vouches for no file there, nor does this user's for another's: a run is refused before any work, and the files stay; one the folder's own user put there, as a service that lays out an earlier run's folder does, or the system's, vouches for the files of the same user", users, async () => {
  const folder = goodRun("shared-list");
  const before = snapshot(folder);
  const list = path.join(folder, "moments.json");
  await ownedBy((at) => (at === list ? ANOTHER : undefined), async () => {
    assert.deepEqual(out.earlier(folder), []);
    await assert.rejects(out.claim(folder, WRITES), {
      message: `The moments.json in ${folder} belongs to another user, so this run does not take effects.wav, moments.json, sheet-1.png and SOUNDS.md there for an earlier run's, and it would replace them: move them, or give another --out`,
    });
  });
  await ownedBy((at) => (at === path.join(folder, "effects.wav") ? ANOTHER : undefined), async () => {
    assert.ok(!out.earlier(folder).includes("effects.wav"));
    await assert.rejects(out.claim(folder, WRITES), { message: `${path.join(folder, "effects.wav")} is not the effects.wav easysfxkit wrote there, and this run would replace it: move it, or give another --out` });
  });
  // The folder and all in it another user's, and all in it the system's.
  for (const whose of [(at) => (at === folder || at.startsWith(folder + path.sep) ? ANOTHER : undefined), (at) => (at.startsWith(folder + path.sep) ? 0 : undefined)]) {
    await ownedBy(whose, async () => {
      assert.deepEqual(out.earlier(folder).sort(), ["SOUNDS.md", "effects.wav", "moments.json", "sheet-1.png", "video.mp4"]);
      await out.claim(folder, WRITES);
    });
  }
  assert.deepEqual(snapshot(folder), before);
});

test("the hidden folder of another user's run is neither put back nor swept: a half done commit another user left, or made up, moves no file of theirs in and none of this user's out, and the run says whose it is", users, async () => {
  const folder = goodRun("shared-half-done");
  const work = await cutShort(folder);
  const before = snapshot(folder);
  const theirs = (at) => (at === work ? ANOTHER : undefined);
  const said = `an easysfxkit run of another user was killed there while it put its files in place, which that user's next run there puts right. Where nothing of that run is to be kept, remove ${path.join(folder, out.LOCK)} and, where your account may, ${work}`;
  await ownedBy(theirs, async () => {
    await assert.rejects(out.claim(folder, WRITES), { message: `Cannot write to ${folder}: ${said}, or give another --out` });
    const late = out.begin(folder);
    for (const name of WRITES) fs.writeFileSync(late.file(name), `new ${name}\n`);
    await assert.rejects(late.commit(), { message: `Could not put the new files in ${folder}: ${said}. ${folder} is as it was.` });
  });
  assert.deepEqual(snapshot(folder), before);
  // This user's own is put back by the next run, as before.
  await out.claim(folder, WRITES);
  assert.ok(!fs.existsSync(work));
  // A dead run's hidden folder, old enough to go: this user's goes.
  const old = path.join(folder, `.easysfxkit-part-${deadPid()}-0badc0de`);
  fs.mkdirSync(old);
  const then = new Date(Date.now() - 60 * 60 * 1000);
  fs.utimesSync(old, then, then);
  await ownedBy((at) => (at === old ? ANOTHER : undefined), () => out.sweep(folder));
  assert.ok(fs.existsSync(old));
  out.sweep(folder);
  assert.ok(!fs.existsSync(old));
});

test("an out folder on a drive or a share that is not there is refused, not looked for forever", () => {
  // Every folder up to the top is missing, as on a drive that is not plugged in.
  const root = path.parse(process.cwd()).root;
  const at = path.join(root, "no-such-drive", "run");
  const script = `const fs = require("node:fs"); fs.existsSync = () => false; try { require(${JSON.stringify(path.resolve(__dirname, "../skills/easysfxkit/scripts/lib/out"))}).writable(${JSON.stringify(at)}); } catch (err) { console.log(err.message); }`;
  const run = spawnSync(process.execPath, ["-e", script], { encoding: "utf8", timeout: 60000 });
  assert.equal(run.signal, null, "writable() never returned");
  assert.equal(run.stdout, `Cannot write to ${at}: ${root} is not there\n`);
});

// A commit whose fourth move fails, as a file held open does, and whose new
// effects.wav cannot go back to the hidden folder either. With `unlink`
// false, it cannot be removed from the out folder too.
async function commitHeld(name, { unlink = true, rename = true } = {}) {
  const folder = goodRun(name);
  const before = snapshot(folder);
  const real = { renameSync: fs.renameSync, unlinkSync: fs.unlinkSync };
  let count = 0;
  const run = out.begin(folder);
  for (const file of ["video.mp4", "moments.json", "sheet-1.png", "SOUNDS.md"]) fs.writeFileSync(run.file(file), `new ${file}\n`);
  let error = null;
  try {
    fs.renameSync = (from, to) => {
      const busy = Object.assign(new Error("resource busy or locked"), { code: "EBUSY" });
      // Back from the out folder into the hidden one, not aside into .old.
      if (byName(from) === path.join(folder, "video.mp4") && path.basename(path.dirname(byName(to))).startsWith(".easysfxkit-part-")) throw busy;
      if (!rename && path.basename(to).startsWith("easysfxkit-kept-")) throw busy;
      if (++count === 4) throw Object.assign(new Error("not now"), { code: "EIO" });
      return real.renameSync(from, to);
    };
    fs.unlinkSync = (at) => {
      if (!unlink && byName(at) === path.join(folder, "video.mp4")) throw Object.assign(new Error("resource busy or locked"), { code: "EBUSY" });
      return real.unlinkSync(at);
    };
    await run.commit();
  } catch (err) {
    error = err;
  } finally {
    Object.assign(fs, real);
  }
  run.abort();
  return { folder, before, error };
}

test("a commit that fails takes its new file out of the out folder when it cannot move it back, so every earlier file returns", async () => {
  const { folder, before, error } = await commitHeld("held-new");
  assert.match(String(error), new RegExp(`: not now\\. ${quote(folder)} is as it was\\.$`));
  assert.deepEqual(snapshot(folder), before);
});

test("a commit that can put neither its new file out nor the earlier one back says which is where, and the note says the same", async () => {
  const { folder, error } = await commitHeld("held-both", { unlink: false });
  const kept = fs.readdirSync(folder).find((e) => e.startsWith("easysfxkit-kept-"));
  assert.ok(kept, "no kept folder");
  assert.equal(String(error), `Error: Could not put the new files in ${folder}: ${path.join(folder, "effects.wav")}: not now. The earlier video.mp4 could not be put back: it is in ${path.join(folder, kept, ".old")}. The new video.mp4 could not be taken out again, so in ${folder} it is this run's.`);
  assert.equal(fs.readFileSync(path.join(folder, "video.mp4"), "utf8"), "new video.mp4\n");
  assert.ok(fs.existsSync(path.join(folder, kept, ".old", "video.mp4")));
  // It keeps the earlier files and the note, not the new files moved back into it.
  assert.deepEqual(fs.readdirSync(path.join(folder, kept)).sort(), [".old", "easysfxkit-kept.txt"]);
  const note = fs.readFileSync(path.join(folder, kept, "easysfxkit-kept.txt"), "utf8");
  assert.match(note, new RegExp(`\n  \\.old/video\\.mp4, which belongs in ${quote(folder)} as video\\.mp4\n`));
  assert.match(note, new RegExp(`In ${quote(folder)}, video\\.mp4 is that run's new file: remove it first\\.`));
  assert.doesNotMatch(note, /\.\.\//);
});

test("a commit that fails with only a new file stuck in the out folder leaves no hidden folder", async () => {
  const folder = outDir("new-stuck");
  fs.mkdirSync(folder);
  for (const name of ["effects.wav", "sheet-1.png", "SOUNDS.md"]) fs.writeFileSync(path.join(folder, name), `old ${name}\n`);
  await out.record({ file: (name) => path.join(folder, name) }, { kit: "easysfxkit", version: 1, video: { file: "demo.mp4" } });
  const run = out.begin(folder);
  for (const name of ["effects.wav", "moments.json", "sheet-1.png", "SOUNDS.md", "video.mp4"]) fs.writeFileSync(run.file(name), `new ${name}\n`);
  const real = { renameSync: fs.renameSync, unlinkSync: fs.unlinkSync };
  const busy = () => Object.assign(new Error("resource busy or locked"), { code: "EBUSY" });
  let error = null;
  try {
    // The last move fails, and the new video.mp4, which no earlier file
    // had the name of, can be neither moved back nor removed.
    fs.renameSync = (from, to) => {
      if (byName(from) === path.join(folder, "video.mp4")) throw busy();
      if (byName(to) === path.join(folder, "moments.json") && !byName(from).includes(`${path.sep}.old${path.sep}`)) throw Object.assign(new Error("not now"), { code: "EIO" });
      return real.renameSync(from, to);
    };
    fs.unlinkSync = (at) => {
      if (byName(at) === path.join(folder, "video.mp4")) throw busy();
      return real.unlinkSync(at);
    };
    await run.commit();
  } catch (err) {
    error = err;
  } finally {
    Object.assign(fs, real);
  }
  run.abort();
  assert.equal(String(error), `Error: Could not put the new files in ${folder}: ${path.join(folder, "moments.json")}: not now. The new video.mp4 could not be taken out again, so in ${folder} it is this run's.`);
  assert.deepEqual(fs.readdirSync(folder).sort(), ["SOUNDS.md", "effects.wav", "moments.json", "sheet-1.png", "video.mp4"]);
  for (const name of ["effects.wav", "sheet-1.png", "SOUNDS.md"]) assert.equal(fs.readFileSync(path.join(folder, name), "utf8"), `old ${name}\n`);
});

test("a run that has put its files in place ends well, though its own hidden folder cannot be looked at once it is removed", async () => {
  const folder = goodRun("unseen-hidden");
  const run = out.begin(folder);
  for (const name of ["effects.wav", "moments.json", "sheet-1.png", "SOUNDS.md"]) fs.writeFileSync(run.file(name), `new ${name}\n`);
  const real = fs.lstatSync;
  try {
    // The system refuses the look that says whether the folder has gone.
    fs.lstatSync = (at, ...rest) => {
      if (String(at) === run.work && !fs.existsSync(at)) throw Object.assign(new Error("permission denied"), { code: "EACCES" });
      return real(at, ...rest);
    };
    await run.commit();
  } finally {
    fs.lstatSync = real;
  }
  assert.deepEqual(fs.readdirSync(folder).sort(), ["SOUNDS.md", "effects.wav", "moments.json", "sheet-1.png"]);
  for (const name of ["effects.wav", "sheet-1.png", "SOUNDS.md"]) assert.equal(fs.readFileSync(path.join(folder, name), "utf8"), `new ${name}\n`);
});

// Node 24's fs.rmSync gives up without an error, and leaves the folder, once
// something in it is gone before it comes to it. The other process here has
// the names of 400 files in the hidden folder, and removes them from the
// moment the run removes the folder.
const EMPTIES = `const fs = require("fs"); const path = require("path");
const [folder, go] = process.argv.slice(1);
const names = fs.readdirSync(folder);
process.stdout.write("ready");
while (!fs.existsSync(go));
for (const name of names) try { fs.unlinkSync(path.join(folder, name)); } catch {}`;

test("a hidden folder that a removal leaves without an error, as Node 24's does where another process empties it meanwhile, or with one that has no code, as Node 24's for a folder in use, is removed again, and one that stays is told as there", async () => {
  const folder = goodRun("left-quietly");
  const before = snapshot(folder);
  const begun = () => {
    const run = out.begin(folder);
    fs.writeFileSync(run.file("effects.wav"), "new\n");
    return run;
  };
  const hidden = () => fs.readdirSync(folder).filter((e) => e.startsWith(".easysfxkit-part-"));
  for (let round = 0; round < 3; round++) {
    const run = begun();
    const work = path.join(folder, hidden()[0]);
    for (let i = 0; i < 400; i++) fs.writeFileSync(path.join(work, `f${i}`), "");
    const go = path.join(dir, `left-quietly-go-${round}`);
    const other = spawn(process.execPath, ["-e", EMPTIES, work, go], { stdio: ["ignore", "pipe", "inherit"] });
    const over = new Promise((resolve) => other.once("exit", resolve));
    await new Promise((resolve) => other.stdout.once("data", resolve));
    fs.writeFileSync(go, "");
    run.abort();
    await over;
    assert.deepEqual(snapshot(folder), before, `round ${round}`);
  }
  // The same on every Node: a first removal that ends without a word, and one
  // that never removes the folder.
  const real = fs.rmSync;
  try {
    let asked = 0;
    fs.rmSync = (at, ...rest) => (asked++ ? real(at, ...rest) : undefined);
    begun().abort();
    assert.equal(asked, 2);
    assert.deepEqual(snapshot(folder), before);
    asked = 0;
    fs.rmSync = (at, ...rest) => {
      if (asked++ < 2) throw Object.assign(new Error(", Unknown error: Device or resource busy"), { code: "" });
      return real(at, ...rest);
    };
    begun().abort();
    assert.equal(asked, 3);
    assert.deepEqual(snapshot(folder), before);
    // One that may pass. A disk mounted through FUSE, as Linux mounts an NTFS
    // one, gives ENOTEMPTY for a folder while a program still holds a file
    // that was removed from it, as ffmpeg does for a moment after a stop.
    for (const code of ["EBUSY", "EMFILE", "ENFILE", "ENOENT", "ENOTEMPTY", "EPERM"]) {
      const at = [];
      fs.rmSync = (...given) => {
        at.push(Date.now());
        if (at.length < 3) throw Object.assign(new Error(code), { code });
        return real(...given);
      };
      assert.equal(begun().abort(), null, code);
      assert.equal(at.length, 3, code);
      assert.ok(at[1] - at[0] >= 95 && at[2] - at[1] >= 195, `${code}: tried after ${at.map((time) => time - at[0]).join(", ")} ms`);
      assert.deepEqual(snapshot(folder), before);
    }
    // And one that does not, for which no time is spent.
    asked = 0;
    fs.rmSync = () => {
      asked++;
      throw Object.assign(new Error("permission denied"), { code: "EACCES" });
    };
    const refused = begun();
    const [closed] = hidden();
    assert.equal(refused.abort(), path.join(folder, closed));
    assert.equal(asked, 1);
    real(path.join(folder, closed), { recursive: true });
    fs.rmSync = () => {};
    const stays = begun();
    const [name] = hidden();
    assert.equal(stays.abort(), path.join(folder, name));
    assert.deepEqual(hidden(), [name]);
    real(path.join(folder, name), { recursive: true });
  } finally {
    fs.rmSync = real;
  }
  assert.deepEqual(snapshot(folder), before);
});

// A run killed in the moment it moved its files in: its hidden folder with
// its new files and its moments.json, and in .old the earlier moments.json and
// effects.wav, moved aside; its new effects.wav moved in; its lock, naming its
// process, which is gone.
async function cutShort(folder, dead = deadPid()) {
  const work = path.join(folder, `.easysfxkit-part-${dead}-0badc0de`);
  fs.mkdirSync(path.join(work, ".old"), { recursive: true });
  for (const name of ["effects.wav", "sheet-1.png", "SOUNDS.md"]) fs.writeFileSync(path.join(work, name), `killed run's ${name}\n`);
  await out.record({ file: (name) => path.join(work, name) }, { kit: "easysfxkit", version: 1, video: { file: "demo.mp4" } });
  for (const name of ["moments.json", "effects.wav"]) fs.renameSync(path.join(folder, name), path.join(work, ".old", name));
  fs.renameSync(path.join(work, "effects.wav"), path.join(folder, "effects.wav"));
  fs.writeFileSync(path.join(folder, out.LOCK), `${require("node:os").hostname()} ${dead}\n`);
  return work;
}

test("a commit that waits on a lock a run killed as it moved its files in has left puts the earlier files back, then ends well with only its own files there", async () => {
  const folder = goodRun("cut-short-commit");
  const earlierCues = fs.readFileSync(path.join(folder, "moments.json"), "utf8");
  const run = out.begin(folder);
  for (const name of ["effects.wav", "sheet-1.png", "SOUNDS.md"]) fs.writeFileSync(run.file(name), `new ${name}\n`);
  await out.record(run, { kit: "easysfxkit", version: 1, video: { file: "demo.mp4" }, run: "new" });
  // As make() does: its note of what it removes, then its reports.
  assert.deepEqual(await run.removes(["effects.wav", "moments.json", "sheet-1.png", "SOUNDS.md"]), ["video.mp4"]);
  // The lock goes stale only now, while this run waits for its turn.
  const work = await cutShort(folder);
  await run.commit();
  assert.ok(!fs.existsSync(work), "the killed run's hidden folder is still there");
  assert.ok(!fs.existsSync(path.join(folder, out.LOCK)), "the lock is still there");
  assert.deepEqual(fs.readdirSync(folder).sort(), ["SOUNDS.md", "effects.wav", "moments.json", "sheet-1.png"]);
  for (const name of ["effects.wav", "sheet-1.png", "SOUNDS.md"]) assert.equal(fs.readFileSync(path.join(folder, name), "utf8"), `new ${name}\n`);
  const c = JSON.parse(fs.readFileSync(path.join(folder, "moments.json"), "utf8"));
  assert.equal(c.run, "new");
  assert.notEqual(earlierCues, fs.readFileSync(path.join(folder, "moments.json"), "utf8"));
});

test("a link named like a killed run's hidden folder, next to its lock, is never followed: no file of the out folder goes through it", posix, async () => {
  const folder = goodRun("half-done-link");
  const elsewhere = path.join(dir, "half-done-elsewhere");
  fs.mkdirSync(elsewhere);
  fs.copyFileSync(path.join(folder, "moments.json"), path.join(elsewhere, "moments.json"));
  const before = snapshot(folder);
  const dead = deadPid();
  const link = path.join(folder, `.easysfxkit-part-${dead}-deadbeef`);
  fs.symlinkSync(elsewhere, link);
  const lock = path.join(folder, out.LOCK);
  fs.writeFileSync(lock, `${require("node:os").hostname()} ${dead}\n`);
  await out.claim(folder, ["effects.wav", "video.mp4", "moments.json", "sheet-1.png", "SOUNDS.md"]);
  assert.ok(!fs.existsSync(lock), "the stale lock is still there");
  fs.unlinkSync(link);
  assert.deepEqual(snapshot(folder), before);
  assert.deepEqual(fs.readdirSync(elsewhere), ["moments.json"]);
});

test("the earlier files a run says it removes are read after the takeover of a run killed in that folder's commit, so what the takeover brings back goes too", async () => {
  const folder = goodRun("removes-after-kill");
  const writes = ["effects.wav", "moments.json", "sheet-1.png", "SOUNDS.md"];
  const run = out.begin(folder);
  for (const name of ["effects.wav", "sheet-1.png", "SOUNDS.md"]) fs.writeFileSync(run.file(name), `new ${name}\n`);
  // Killed as it moved its files in, after this run's claim() and before the note.
  await cutShort(folder);
  // As make() does, once the work is done.
  assert.deepEqual(await run.removes(writes), ["video.mp4"]);
  await out.record(run, { kit: "easysfxkit", version: 1, video: { file: "demo.mp4" }, run: "new" });
  await run.commit();
  assert.deepEqual(fs.readdirSync(folder).sort(), ["SOUNDS.md", "effects.wav", "moments.json", "sheet-1.png"]);
  assert.deepEqual(out.listed(folder).sort(), ["SOUNDS.md", "effects.wav", "moments.json", "sheet-1.png"]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(folder, "moments.json"), "utf8")).run, "new");
});

// The lock of a run killed as it moved its files in, as cutShort() leaves it.
const killedLock = (pid) => `${require("node:os").hostname()} ${pid}\n`;

test("a .old that is a link is no folder of earlier files: nothing comes back through it", posix, async () => {
  const folder = goodRun("old-link");
  const elsewhere = path.join(dir, "old-link-elsewhere");
  fs.mkdirSync(elsewhere);
  fs.writeFileSync(path.join(elsewhere, "video.mp4"), "not an earlier file\n");
  fs.rmSync(path.join(folder, "video.mp4"));
  const dead = deadPid();
  const work = path.join(folder, `.easysfxkit-part-${dead}-0badc0de`);
  fs.mkdirSync(work);
  for (const name of ["effects.wav", "sheet-1.png", "SOUNDS.md"]) fs.writeFileSync(path.join(work, name), `killed run's ${name}\n`);
  await out.record({ file: (name) => path.join(work, name) }, { kit: "easysfxkit", version: 1, video: { file: "demo.mp4" } });
  fs.symlinkSync(elsewhere, path.join(work, ".old"));
  fs.writeFileSync(path.join(folder, out.LOCK), killedLock(dead));
  await out.claim(folder, ["effects.wav", "moments.json", "sheet-1.png", "SOUNDS.md"]);
  assert.ok(!fs.existsSync(path.join(folder, "video.mp4")), "a file came through the link");
  assert.equal(fs.readFileSync(path.join(elsewhere, "video.mp4"), "utf8"), "not an earlier file\n");
});

test("a killed run's hidden folder that has become a link by the time the next run puts things back is never followed", posix, async () => {
  const folder = goodRun("work-link");
  const before = snapshot(folder);
  const elsewhere = path.join(dir, "work-link-elsewhere");
  fs.mkdirSync(elsewhere);
  // A moments.json that vouches for the out folder's files, there through the link.
  fs.copyFileSync(path.join(folder, "moments.json"), path.join(elsewhere, "moments.json"));
  const dead = deadPid();
  const work = path.join(folder, `.easysfxkit-part-${dead}-0badc0de`);
  fs.mkdirSync(work);
  fs.copyFileSync(path.join(folder, "moments.json"), path.join(work, "moments.json"));
  const lock = path.join(folder, out.LOCK);
  fs.writeFileSync(lock, killedLock(dead));
  const real = fs.openSync;
  try {
    // Once the folder has been found, as the lock is taken for the takeover.
    fs.openSync = (at, flags, ...rest) => {
      if (at === lock && flags === "wx") {
        fs.rmSync(work, { recursive: true });
        fs.symlinkSync(elsewhere, work);
      }
      return real(at, flags, ...rest);
    };
    await out.claim(folder, ["effects.wav", "video.mp4", "moments.json", "sheet-1.png", "SOUNDS.md"]);
  } finally {
    fs.openSync = real;
  }
  fs.unlinkSync(work);
  assert.deepEqual(snapshot(folder), before);
  assert.deepEqual(fs.readdirSync(elsewhere), ["moments.json"]);
});

test("a file that came, while the run worked, at a name the run writes stays, and the run fails and says so", async () => {
  const folder = outDir("came-meanwhile");
  fs.mkdirSync(folder);
  const run = out.begin(folder);
  for (const name of ["effects.wav", "sheet-1.png", "SOUNDS.md"]) fs.writeFileSync(run.file(name), `new ${name}\n`);
  await out.record(run, { kit: "easysfxkit", version: 1, video: { file: "demo.mp4" } });
  fs.writeFileSync(path.join(folder, "SOUNDS.md"), "the user's notes\n");
  await assert.rejects(run.commit(), new RegExp(`^Error: Could not put the new files in ${quote(folder)}: ${quote(path.join(folder, "SOUNDS.md"))}: a file came there while the run worked\\. ${quote(folder)} is as it was\\.$`));
  run.abort();
  assert.equal(fs.readFileSync(path.join(folder, "SOUNDS.md"), "utf8"), "the user's notes\n");
  assert.deepEqual(fs.readdirSync(folder), ["SOUNDS.md"]);
});

test("an earlier file whose place was taken when the next run puts things back stays in the hidden folder, and the file in its place stays too", async () => {
  const folder = goodRun("place-taken");
  const earlier = fs.readFileSync(path.join(folder, "effects.wav"));
  const work = await cutShort(folder);
  // The killed run's new effects.wav has gone, and the user has put another there.
  fs.rmSync(path.join(folder, "effects.wav"));
  fs.writeFileSync(path.join(folder, "effects.wav"), "the user's own\n");
  await out.claim(folder, ["sheet-1.png", "SOUNDS.md"]);
  assert.equal(fs.readFileSync(path.join(folder, "effects.wav"), "utf8"), "the user's own\n");
  assert.ok(fs.readFileSync(path.join(work, ".old", "effects.wav")).equals(earlier), "the earlier effects.wav is not in the hidden folder");
  // moments.json had its place free.
  assert.ok(out.listed(folder).includes("moments.json"));
  assert.ok(!fs.existsSync(path.join(work, ".old", "moments.json")));
});

test("a lock found stale is looked at again before it is taken away, so one another run has made since then stays", async () => {
  const folder = goodRun("lock-looked-again");
  const lock = path.join(folder, out.LOCK);
  fs.writeFileSync(lock, killedLock(deadPid()));
  const live = killedLock(process.pid);
  const real = fs.openSync;
  let looks = 0;
  let claimed;
  try {
    // Another run takes over the stale lock, and makes its own, between the
    // first look at it and the second.
    fs.openSync = (at, ...rest) => {
      if (at === lock && ++looks === 2) fs.writeFileSync(lock, live);
      return real(at, ...rest);
    };
    claimed = out.claim(folder, ["effects.wav", "video.mp4", "moments.json", "sheet-1.png", "SOUNDS.md"]);
  } finally {
    fs.openSync = real;
  }
  assert.ok(looks >= 2, "the lock was looked at once");
  assert.equal(fs.readFileSync(lock, "utf8"), live);
  // claim() waits for that run, which now ends.
  fs.unlinkSync(lock);
  await claimed;
});

test("a lock held far longer than any commit takes is taken over, though the process it names still runs", { timeout: 120000 }, async () => {
  const folder = goodRun("lock-too-old");
  const lock = path.join(folder, out.LOCK);
  fs.writeFileSync(lock, killedLock(process.pid));
  const then = new Date(Date.now() - 70000);
  fs.utimesSync(lock, then, then);
  const run = out.begin(folder);
  for (const name of ["effects.wav", "moments.json", "sheet-1.png", "SOUNDS.md"]) fs.writeFileSync(run.file(name), `new ${name}\n`);
  const started = Date.now();
  await run.commit();
  assert.ok(Date.now() - started < 5000, `the commit waited ${Date.now() - started} ms`);
  assert.ok(!fs.existsSync(lock));
  assert.equal(fs.readFileSync(path.join(folder, "SOUNDS.md"), "utf8"), "new SOUNDS.md\n");
});

// A folder as another run leaves it in the middle of its commit: its lock
// held, by a process that runs, and moments.json moved aside. Returns what ends
// that commit.
function midCommit(folder) {
  const list = path.join(folder, "moments.json");
  const aside = `${folder}.list-aside`;
  const lock = path.join(folder, out.LOCK);
  fs.renameSync(list, aside);
  fs.writeFileSync(lock, killedLock(process.pid));
  return () => {
    fs.renameSync(aside, list);
    fs.unlinkSync(lock);
  };
}
const moment = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("the earlier files a run says it removes are read once another run in that folder has finished moving its files", async () => {
  const folder = goodRun("removes-waits");
  const writes = ["effects.wav", "moments.json", "sheet-1.png", "SOUNDS.md"];
  const run = out.begin(folder);
  for (const name of ["effects.wav", "sheet-1.png", "SOUNDS.md"]) fs.writeFileSync(run.file(name), `new ${name}\n`);
  const done = midCommit(folder);
  const removing = run.removes(writes);
  await moment(150);
  done();
  assert.deepEqual(await removing, ["video.mp4"]);
  run.abort();
});

test("a killed run's folder behind a link put at the out folder's name while a run works, or while it waits for another run to move its files in, is not put right: nothing there changes, and the run says it is a link", posix, async () => {
  const elsewhere = goodRun("late-link-elsewhere");
  await cutShort(elsewhere);
  const before = snapshot(elsewhere);
  const folder = outDir("late-link");
  const run = out.begin(folder);
  for (const name of ["effects.wav", "sheet-1.png", "SOUNDS.md"]) fs.writeFileSync(run.file(name), `new ${name}\n`);
  fs.symlinkSync(elsewhere, folder);
  await assert.rejects(run.removes(WRITES), { message: `Cannot write to ${folder}: ${LINK}` });
  run.abort();
  assert.deepEqual(snapshot(elsewhere), before);
  const waits = goodRun("late-link-waits");
  midCommit(waits);
  const claimed = out.claim(waits, WRITES);
  await moment(150);
  fs.renameSync(waits, `${waits}-was`);
  fs.symlinkSync(elsewhere, waits);
  await assert.rejects(claimed, { message: `Cannot write to ${waits}: ${LINK}` });
  assert.deepEqual(snapshot(elsewhere), before);
});

test("a run that does not end well removes the empty folders it made and none that has come in their place, as through a link put on the way while it worked", posix, async () => {
  const root = path.join(dir, "made-by-the-run");
  fs.mkdirSync(path.join(root, "elsewhere", "b"), { recursive: true });
  // The folders above the out folder, made as the run first writes.
  const run = out.begin(path.join(root, "a", "b", "run"));
  fs.writeFileSync(run.file("effects.wav"), "new\n");
  fs.renameSync(path.join(root, "a"), path.join(root, "a-was"));
  fs.symlinkSync("elsewhere", path.join(root, "a"));
  run.abort();
  assert.deepEqual(fs.readdirSync(path.join(root, "elsewhere")), ["b"]);
  // The out folder itself, made as the files go in, with another there by the
  // time they cannot.
  const folder = path.join(root, "own", "run");
  const late = out.begin(folder);
  for (const name of WRITES) fs.writeFileSync(late.file(name), `new ${name}\n`);
  const real = fs.openSync;
  try {
    fs.openSync = (at, ...rest) => {
      if (at !== path.join(folder, out.LOCK)) return real(at, ...rest);
      fs.renameSync(folder, `${folder}-was`);
      fs.mkdirSync(folder);
      throw Object.assign(new Error("EIO: i/o error, open"), { code: "EIO", syscall: "open" });
    };
    await assert.rejects(late.commit(), /^Error: Could not put the new files in /);
  } finally {
    fs.openSync = real;
  }
  assert.deepEqual(fs.readdirSync(path.join(root, "own")).sort(), ["run", "run-was"]);
  // What a mkdir made before it failed partway, as on a disk that fills, goes.
  const { mkdirSync } = fs;
  const partway = out.begin(path.join(root, "c", "d", "e", "run"));
  try {
    fs.mkdirSync = (at, ...rest) => {
      if (at !== path.join(root, "c", "d", "e")) return mkdirSync(at, ...rest);
      mkdirSync(path.join(root, "c", "d"), { recursive: true });
      throw Object.assign(new Error("ENOSPC: no space left on device, mkdir"), { code: "ENOSPC" });
    };
    assert.throws(() => partway.file("effects.wav"), /the disk is full/);
  } finally {
    fs.mkdirSync = mkdirSync;
  }
  partway.abort();
  assert.ok(!fs.existsSync(path.join(root, "c")), "a folder the run made stays");
});

// A run that wrote below the same new folder, and failed, takes that folder away
// again. One that has made nothing there yet makes it anew; one that has its
// hidden folder there has lost that.
test("a folder above the out folder that another run made and took away again is made anew, until the run has its hidden folder there", async () => {
  const root = path.join(dir, "made-by-another");
  for (const asked of [false, true]) {
    fs.mkdirSync(path.join(root, "new"), { recursive: true });
    const run = out.begin(path.join(root, "new", "run"));
    fs.rmdirSync(path.join(root, "new"));
    if (asked) assert.deepEqual(await run.removes(WRITES), []);
    for (const name of WRITES) fs.writeFileSync(run.file(name), `new ${name}\n`);
    await run.commit();
    assert.deepEqual(fs.readdirSync(path.join(root, "new", "run")).sort(), [...WRITES].sort());
    fs.rmSync(root, { recursive: true });
  }
  const folder = path.join(root, "new", "run");
  fs.mkdirSync(path.join(root, "new"), { recursive: true });
  const late = out.begin(folder);
  fs.writeFileSync(late.file("effects.wav"), "new\n");
  fs.renameSync(path.join(root, "new"), path.join(root, "was"));
  await assert.rejects(late.removes(WRITES), { message: `Cannot write to ${folder}: ${path.join(root, "new")} was moved or removed while the run worked` });
  late.abort();
  assert.deepEqual(fs.readdirSync(root), ["was"]);
});

test("a file and a link named like a dead run's old hidden folder are not its hidden folder, and sweep() leaves them alone", posix, () => {
  const folder = outDir("sweep-names");
  fs.mkdirSync(folder);
  const dead = deadPid();
  const then = new Date(Date.now() - 20 * 60000);
  const file = path.join(folder, `.easysfxkit-part-${dead}-aaaaaaaa`);
  fs.writeFileSync(file, "the user's\n");
  fs.utimesSync(file, then, then);
  const elsewhere = path.join(dir, "sweep-names-elsewhere");
  fs.mkdirSync(elsewhere);
  fs.writeFileSync(path.join(elsewhere, "keep.txt"), "kept\n");
  const link = path.join(folder, `.easysfxkit-part-${dead}-bbbbbbbb`);
  fs.symlinkSync(elsewhere, link);
  fs.lutimesSync(link, then, then);
  out.sweep(folder);
  assert.equal(fs.readFileSync(file, "utf8"), "the user's\n");
  assert.ok(fs.lstatSync(link).isSymbolicLink(), "the link went");
  assert.deepEqual(fs.readdirSync(elsewhere), ["keep.txt"]);
});

// A folder of the user's beside an out folder that holds an earlier run's
// files: some of its files have the names a run writes, and one is in .old.
const earlierFiles = { folder: null };
async function sharedFolder(name) {
  const root = path.join(dir, name);
  const folder = path.join(root, "run");
  const photos = path.join(root, "photos");
  if (!earlierFiles.folder) {
    earlierFiles.folder = outDir("earlier-files");
    fs.mkdirSync(earlierFiles.folder);
    for (const file of ["effects.wav", "sheet-1.png", "SOUNDS.md"]) fs.writeFileSync(path.join(earlierFiles.folder, file), `earlier ${file}\n`);
    await out.record({ file: (file) => path.join(earlierFiles.folder, file) }, { kit: "easysfxkit", version: 1, video: { file: "demo.mp4" }, run: "earlier" });
  }
  fs.cpSync(earlierFiles.folder, folder, { recursive: true, preserveTimestamps: true });
  for (const file of [...WRITES, "holiday.jpg", "letters/one.txt", ".old/moments.json", ".old/effects.wav"]) {
    fs.mkdirSync(path.dirname(path.join(photos, file)), { recursive: true });
    fs.writeFileSync(path.join(photos, file), `the user's ${file}\n`);
  }
  return { root, folder, photos };
}

// Does `work` with something else at the name of a run's hidden folder, `part`
// or the one the run makes as `made` tells, which can be .old in it, or at that
// of the folder `of` it is in, from the `n`-th call of node:fs on that `counts`
// tells, right before it, or right `after` it: the folder goes to `aside`, and
// `put` makes what takes its name. Returns the name, or null where the folder
// was gone by then.
async function takenAt(n, { part = null, made = PART, of = null, aside, put, counts, after = false }, work) {
  const names = Object.keys(fs).filter((name) => name.endsWith("Sync"));
  const real = Object.fromEntries(names.map((name) => [name, fs[name]]));
  let seen = 0;
  let took = null;
  const change = () => {
    Object.assign(fs, real);
    const at = of || part;
    if (!fs.existsSync(at)) return;
    fs.renameSync(at, aside);
    put(at);
    took = at;
  };
  for (const name of names) {
    fs[name] = (...args) => {
      const now = Boolean(part) && counts(name, args, of || part) && ++seen === n;
      if (now && !after) change();
      try {
        return real[name](...args);
      } finally {
        if (now && after) change();
        if (!part && name === "mkdirSync" && made.test(String(args[0]))) part = byName(args[0]);
      }
    };
  }
  try {
    await work();
  } finally {
    Object.assign(fs, real);
  }
  return took;
}
const PART = /[\\/]\.easysfxkit-part-\d+-[0-9a-f]{8}$/;
const OLD = /[\\/]\.old$/;

// The ways something else takes the name: right before each step and each look
// at the name where the run goes by the folders it holds, on Linux, and right
// after each step where it goes by names, as on macOS and Windows, or on Linux
// without /proc, so that the look before the next one meets it.
const isStep = (name) => /^(mkdir|open|readdir|rename|rm|rmdir|unlink|writeFile)Sync$/.test(name);
const TAKES = [
  { by: "folder", counts: (name, [at], part) => isStep(name) || (name === "lstatSync" && byName(at) === part), skip: process.platform !== "linux" },
  { by: "name", counts: isStep, after: true },
];
async function going(by, work) {
  const { lstatSync } = fs;
  if (by === "name") {
    fs.lstatSync = (at, ...rest) => {
      if (String(at).startsWith("/proc/self/fd/")) throw Object.assign(new Error("ENOENT: no such file or directory, lstat"), { code: "ENOENT" });
      return lstatSync(at, ...rest);
    };
  }
  try {
    return await work();
  } finally {
    fs.lstatSync = lstatSync;
  }
}
const whose = (at) => (fs.existsSync(at) ? (/\b(earlier|new)\b/.exec(fs.readFileSync(at, "utf8")) || ["the user's"])[0] : "none");
// What takes a name: of the hidden folder, of the out folder it is in, or of the
// folder in it for the earlier files, where others may write in it too.
const KINDS = [["link", "the hidden folder"], ["folder", "the hidden folder"], ["folder", "the out folder"], ["link", ".old in the hidden folder"]];

test("a link to a folder of the user's, or that folder itself, that takes the name of a run's hidden folder, of its out folder, or of .old in the hidden one, at any step keeps every file: the run ends well, or it fails, cannot move a file in or is stopped with every earlier file in its place or named, and says what is no longer its folder", { ...posix, timeout: 300000 }, async () => {
  // A run by the steps of run.js, with files of a few bytes.
  const runs = async (folder, way) => {
    const run = out.begin(folder);
    try {
      await out.claim(folder, WRITES);
      fs.writeFileSync(run.scratch("sound.m4a"), "new sound\n", out.NEW);
      for (const name of ["effects.wav", "sheet-1.png", "SOUNDS.md"]) fs.writeFileSync(run.file(name), `new ${name}\n`, out.NEW);
      await out.record(run, { kit: "easysfxkit", version: 1, video: { file: "demo.mp4" }, run: "new" });
      if (way === "stops") return out.stopAll().pop();
      if (way === "fails") throw new Error("the run failed");
      if (way === "cannot move") {
        const { renameSync } = fs;
        fs.renameSync = (from, to) => {
          if (path.basename(from) === "sheet-1.png" && path.basename(path.dirname(byName(from))) !== ".old" && byName(to) === path.join(folder, "sheet-1.png")) throw Object.assign(new Error("EIO: i/o error, rename"), { code: "EIO" });
          return renameSync(from, to);
        };
      }
      await run.commit();
      return null;
    } catch (err) {
      run.abort();
      return run.explain(err).message;
    }
  };
  for (const { by, counts, after, skip } of TAKES) {
    if (skip) continue;
    for (const way of ["ends well", "fails", "cannot move", "stops"]) {
      for (const [kind, what] of KINDS) {
        const whole = what === "the out folder";
        const old = what.startsWith(".old");
        // No .old is made before the files move.
        if (old && !["ends well", "cannot move"].includes(way)) continue;
        for (let n = 1; ; n++) {
          const label = `${way}, a ${kind} at the name of ${what} by ${by} at call ${n}`;
          const { root, folder, photos } = await sharedFolder("taken-run");
          const before = snapshot(photos);
          const aside = path.join(root, "aside");
          let said;
          const part = await going(by, () => takenAt(n, { made: old ? OLD : PART, of: whole ? folder : null, aside, counts, after, put: (at) => (kind === "link" ? fs.symlinkSync(photos, at) : fs.renameSync(photos, at)) }, async () => (said = await runs(folder, way))));
          if (part) assert.deepEqual(snapshot(kind === "link" ? photos : part), before, `${label}: ${said}`);
          if (part && whole) {
            // The out folder has all its files, wherever it went, or as many as
            // could go back where nothing but its name leads there.
            const hidden = fs.readdirSync(aside).find((name) => PART.test(path.sep + name));
            const now = WRITES.map((name) => whose(path.join(aside, name)));
            if (said === null) assert.deepEqual(now, WRITES.map(() => "new"), label);
            else if (by === "folder") assert.deepEqual(now, WRITES.map(() => "earlier"), `${label}: ${said}`);
            else for (const [i, name] of WRITES.entries()) assert.ok(now[i] === "earlier" || (hidden && whose(path.join(aside, hidden, ".old", name)) === "earlier"), `${label}: ${name}: ${said}`);
          } else if (part && old) {
            // Without the folder held, an earlier file set aside stays in it.
            const now = WRITES.map((name) => whose(path.join(folder, name)));
            const away = WRITES.filter((name, i) => now[i] !== "earlier");
            if (said === null) assert.deepEqual(now, WRITES.map(() => "new"), label);
            else {
              assert.ok(by === "name" || !away.length, `${label}: ${away}: ${said}`);
              for (const name of away) assert.equal(whose(path.join(aside, name)), "earlier", `${label}: ${name}: ${said}`);
              if (away.length) assert.ok(said.includes(` could not be put back: ${away.length > 1 ? "they are" : "it is"} in the folder .old this run made in ${path.dirname(part)}, which is no longer there.`), `${label}: ${said}`);
              else assert.ok(said.includes(`${folder} is as it was`), `${label}: ${said}`);
            }
          } else if (part) {
            const now = WRITES.map((name) => whose(path.join(folder, name)));
            if (said === null) assert.deepEqual(now, WRITES.map(() => "new"), label);
            else {
              // Without the folder held, an earlier file set aside went with it.
              const away = WRITES.filter((name, i) => now[i] !== "earlier");
              assert.ok(by === "name" || !away.length, `${label}: ${away}: ${said}`);
              for (const name of away) assert.equal(whose(path.join(aside, ".old", name)), "earlier", `${label}: ${name}: ${said}`);
              if (away.length) assert.match(said, new RegExp(` The earlier ${away.length > 1 ? "[^ ]+(, [^ ]+)* and " : ""}[^ ]+ could not be put back: (it is|they are) in \\.old in the hidden folder this run made, which is no longer at ${quote(part)}\\.`), label);
              else assert.ok(said.includes(`${folder} is as it was but for ${part}, which is no longer the hidden folder this run made: the run moved and removed nothing there`), `${label}: ${said}`);
            }
          }
          fs.rmSync(root, { recursive: true });
          if (!part) {
            assert.ok(n > 5, `${label}: the run ended before anything took the name`);
            break;
          }
        }
      }
    }
  }
});

test("a folder of the user's that has a killed run's hidden folder's name stays, an earlier run's out folder too, and so does what takes the name of such a hidden folder, of the out folder it is in, or of .old in it, while a later run removes it or puts its files back", { ...posix, timeout: 300000 }, async () => {
  const dead = deadPid();
  const hidden = `.easysfxkit-part-${dead}-0badc0de`;
  // The user's folder and an earlier run's, long unchanged, under the name.
  for (const which of ["photos", "run"]) {
    const { root, folder, photos } = await sharedFolder(`taken-name-${which}`);
    const at = path.join(folder, hidden);
    fs.rmSync(path.join(photos, ".old"), { recursive: true });
    if (which === "photos") fs.renameSync(photos, at);
    else fs.cpSync(folder, path.join(root, "copy"), { recursive: true });
    if (which === "run") fs.renameSync(path.join(root, "copy"), at);
    age(at, 20);
    const before = snapshot(folder);
    out.sweep(folder);
    assert.deepEqual(snapshot(folder), before, which);
    // As the run that was killed while it held the lock.
    fs.writeFileSync(path.join(folder, out.LOCK), killedLock(dead));
    await out.claim(folder, WRITES);
    assert.deepEqual(snapshot(folder), before, `${which}, with a lock`);
  }
  // A killed run's own, at each step of its removal and of the putting back.
  for (const { by, counts, after, skip } of TAKES) {
    if (skip) continue;
    for (const way of ["removed", "put back"]) {
      for (const [kind, what] of KINDS) {
        const whole = what === "the out folder";
        const old = what.startsWith(".old");
        for (let n = 1; ; n++) {
          const label = `${way}, a ${kind} at the name of ${what} by ${by} at call ${n}`;
          const { root, folder, photos } = await sharedFolder("taken-leftover");
          const before = snapshot(photos);
          const earlier = snapshot(folder);
          const part = path.join(folder, hidden);
          for (const sub of [".tmp", ".old"]) fs.mkdirSync(path.join(part, sub), { recursive: true });
          fs.writeFileSync(path.join(part, ".tmp", "sound.m4a"), "killed run's sound\n");
          for (const name of ["effects.wav", "sheet-1.png", "SOUNDS.md"]) fs.writeFileSync(path.join(part, name), `killed run's ${name}\n`);
          if (way === "put back") {
            await out.record({ file: (name) => path.join(part, name) }, { kit: "easysfxkit", version: 1, video: { file: "demo.mp4" } });
            for (const name of ["moments.json", "effects.wav"]) fs.renameSync(path.join(folder, name), path.join(part, ".old", name));
            fs.renameSync(path.join(part, "effects.wav"), path.join(folder, "effects.wav"));
            fs.writeFileSync(path.join(folder, out.LOCK), killedLock(dead));
          }
          age(part, 20);
          const aside = path.join(root, "aside");
          let said = null;
          const took = await going(by, () => takenAt(n, { part, of: whole ? folder : old ? path.join(part, ".old") : null, aside, counts, after, put: (at) => (kind === "link" ? fs.symlinkSync(photos, at) : fs.renameSync(photos, at)) }, async () => (way === "removed" ? out.sweep(folder) : out.claim(folder, WRITES).catch((err) => (said = err.message)))));
          if (took) {
            assert.deepEqual(snapshot(kind === "link" ? photos : took), before, `${label}: ${said}`);
            // The earlier files are in the out folder or the hidden one, or
            // wherever these went.
            const [home, gone] = whole ? [aside, path.join(aside, hidden)] : [folder, aside];
            for (const name of ["moments.json", "effects.wav", "sheet-1.png", "SOUNDS.md"]) assert.ok([home, path.join(gone, ".old"), gone].some((at) => whose(path.join(at, name)) === "earlier"), `${label}: ${name}: ${said}`);
          } else assert.deepEqual(snapshot(folder), earlier, `${label}: ${said}`);
          fs.rmSync(root, { recursive: true });
          if (!took) break;
        }
      }
    }
  }
});

// Where no mode with the setgid bit may be given to a folder, as in a systemd
// service with RestrictSUIDSGID=yes, whose system answers one with EPERM.
const withoutSetgid = (fchmodSync) => (fd, mode) => {
  if (mode & 0o6000) throw Object.assign(new Error("EPERM: operation not permitted, fchmod"), { code: "EPERM" });
  return fchmodSync(fd, mode);
};

test("where a umask of 002 lets a group write, only the run's user may write in its hidden folder and in .old there, and nobody else look into .tmp, with no change of a mode, which could take a team's group off or be refused; the files put in place, and a folder kept for people to take files out of, have the access the umask gives, the folder also where the system refuses a mode with the setgid bit of a team's folder", posix, async () => {
  const was = process.umask(0o002);
  const { renameSync, fchmodSync } = fs;
  try {
    // A team's folder, whose group what is made in it gets.
    const folder = goodRun("group-writes");
    fs.chmodSync(folder, 0o2775);
    const mode = (at) => (fs.statSync(at).mode & 0o7777).toString(8);
    const plain = path.join(folder, "plain");
    fs.mkdirSync(plain);
    const [open, shut] = [mode(plain), (fs.statSync(plain).mode & 0o7755).toString(8)];
    fs.rmdirSync(plain);
    assert.notEqual(open, shut);
    const filled = async () => {
      const run = out.begin(folder);
      fs.writeFileSync(run.scratch("sound.m4a.0.m4a"), "new sound\n", out.NEW);
      for (const name of ["effects.wav", "sheet-1.png", "SOUNDS.md"]) fs.writeFileSync(run.file(name), `new ${name}\n`, out.NEW);
      await out.record(run, { kit: "easysfxkit", version: 1, video: { file: "demo.mp4" }, run: "new" });
      const hidden = path.dirname(run.file("moments.json"));
      assert.deepEqual([mode(folder), mode(hidden), fs.statSync(path.join(hidden, ".tmp")).mode & 0o777], ["2775", shut, 0o700]);
      return run;
    };
    // The first move puts the earlier moments.json in .old.
    let changes = 0;
    let old = null;
    fs.fchmodSync = (...args) => {
      changes++;
      return fchmodSync(...args);
    };
    fs.renameSync = (from, to) => {
      old ||= mode(path.dirname(to));
      return renameSync(from, to);
    };
    await (await filled()).commit();
    assert.deepEqual([old, changes], [shut, 0]);
    assert.deepEqual(WRITES.map((name) => mode(path.join(folder, name))), WRITES.map(() => "664"));
    for (const [chmod, gives] of [[fchmodSync, open], [withoutSetgid(fchmodSync), open.slice(1)]]) {
      // A good run there again, after the round before.
      Object.assign(fs, { renameSync, fchmodSync: chmod });
      fs.rmSync(path.join(folder, "effects.wav"));
      await (await filled()).commit();
      // The third move puts the new effects.wav in; at the fourth, another
      // program has put a file of its own there, so the earlier one is kept.
      const run = await filled();
      let count = 0;
      fs.renameSync = (from, to) => {
        if (++count === 4) {
          fs.rmSync(path.join(folder, "effects.wav"));
          fs.writeFileSync(path.join(folder, "effects.wav"), "another program's\n");
          throw Object.assign(new Error("not now"), { code: "EIO" });
        }
        return renameSync(from, to);
      };
      await assert.rejects(run.commit(), /could not be put back: it is in .*easysfxkit-kept-/);
      const [kept, ...others] = fs.readdirSync(folder).filter((name) => name.startsWith("easysfxkit-kept-"));
      assert.deepEqual([others, mode(path.join(folder, kept)), mode(path.join(folder, kept, ".old"))], [[], gives, gives]);
      assert.deepEqual(fs.readdirSync(path.join(folder, kept)).sort(), [".old", "easysfxkit-kept.txt"]);
      fs.rmSync(path.join(folder, kept), { recursive: true });
    }
  } finally {
    Object.assign(fs, { renameSync, fchmodSync });
    process.umask(was);
  }
});

test("a folder of the user's own that a team may write in, moved to the name of a run's hidden folder before the run holds it, keeps its files and its access where it has any, and is shut to the others before the run works in it where it is empty, also where the system refuses a mode with the setgid bit it has", posix, () => {
  const folder = goodRun("own-hidden");
  const { mkdirSync, fchmodSync } = fs;
  const mode = (at) => (fs.statSync(at).mode & 0o777).toString(8);
  // Moves the folder made aside and one of the user's own to its name.
  let n = 0;
  const swapped = (files, has = 0o775) => {
    const own = path.join(dir, `own-hidden-${++n}`);
    mkdirSync(own);
    for (const name of files) fs.writeFileSync(path.join(own, name), "mine\n");
    fs.chmodSync(own, has);
    fs.mkdirSync = (at, ...rest) => {
      const made = mkdirSync(at, ...rest);
      if (!PART.test(at)) return made;
      fs.mkdirSync = mkdirSync;
      fs.renameSync(at, `${own}-aside`);
      fs.renameSync(own, at);
      return made;
    };
  };
  try {
    swapped(["letter.txt"]);
    const refused = out.begin(folder);
    assert.throws(() => refused.file("effects.wav"), /something else took the place of the run's hidden folder/);
    refused.abort();
    const [name] = fs.readdirSync(folder).filter((each) => PART.test(path.sep + each));
    assert.deepEqual([mode(path.join(folder, name)), fs.readdirSync(path.join(folder, name))], ["775", ["letter.txt"]]);
    fs.rmSync(path.join(folder, name), { recursive: true });
    for (const [has, chmod] of [[0o775, fchmodSync], [0o2775, withoutSetgid(fchmodSync)]]) {
      swapped([], has);
      fs.fchmodSync = chmod;
      const run = out.begin(folder);
      const hidden = path.dirname(run.file("effects.wav"));
      assert.deepEqual([mode(hidden), fs.readdirSync(hidden)], ["755", [".tmp"]]);
      run.abort();
      assert.ok(!fs.existsSync(hidden));
    }
  } finally {
    Object.assign(fs, { mkdirSync, fchmodSync });
  }
});

test("a run whose hidden folder went while it worked, as a clean-up of the disk takes it, says that, and not what ffmpeg said of a file it could not open", posix, () => {
  const folder = goodRun("hidden-gone");
  const before = snapshot(folder);
  const run = out.begin(folder);
  fs.rmSync(path.dirname(run.file("effects.wav")), { recursive: true });
  run.abort();
  const said = 'ffmpeg: "Error opening output sound.m4a.0.m4a: No such file or directory"';
  assert.equal(run.explain(Object.assign(new Error(said), { said })).message, `Cannot write to ${folder}: the run's hidden folder is not there any more`);
  assert.deepEqual(snapshot(folder), before);
});

test("another user's folder at the name of a run's hidden folder by the time the run holds it is not taken for the one it made, and one on a disk that gives all that is made there to one number is", users, async () => {
  const folder = goodRun("another-hidden");
  const before = snapshot(folder);
  await ownedBy((at) => (PART.test(at) ? ANOTHER : undefined), () => {
    const run = out.begin(folder);
    assert.throws(() => run.file("effects.wav"), { message: `Cannot write to ${folder}: something else took the place of the run's hidden folder` });
    run.abort();
  });
  assert.deepEqual(snapshot(folder), before);
  await ownedBy((at) => (at.startsWith(folder + path.sep) || at.startsWith("/proc/self/fd/") ? ANOTHER : undefined), () => {
    const run = out.begin(folder);
    fs.writeFileSync(run.scratch("sound.m4a.0.m4a"), "new sound\n", out.NEW);
    fs.writeFileSync(run.file("effects.wav"), "new effects.wav\n", out.NEW);
    run.abort();
  });
  assert.deepEqual(snapshot(folder), before);
});

