"use strict";

// The out folder (lib/out.js, the MakersMCP kits' way): a run's files come in
// a hidden folder and take their place together once it has ended well, and
// only files still as a run of the kit recorded them are ever replaced.

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { spawnSync } = require("node:child_process");
const { dir, LIB } = require("./helpers");
const out = require(path.join(LIB, "out"));

const posix = { skip: process.platform === "win32" };
const at = (name) => path.join(dir, name);
const read = (folder) => Object.fromEntries(fs.readdirSync(folder).sort().map((name) => [name, fs.readFileSync(path.join(folder, name), "utf8")]));

// A run that writes `names`, each with `words`, and the record, as run.js does.
async function wrote(folder, names, words, { ending = (run) => run.commit(), list = {} } = {}) {
  const run = out.begin(folder);
  try {
    await out.claim(folder, out.NAMES, [], run.way);
    fs.writeFileSync(run.scratch("old.f32"), "what is not kept", out.NEW);
    for (const name of names) fs.writeFileSync(run.file(name), `${name} ${words}\n`, out.NEW);
    const removed = await run.removes([...names, "moments.json"]);
    await out.record(run, { kit: "easysfxkit", version: 1, video: { file: "de\u202emo.mp4" }, moments: [], ...list });
    await ending(run);
    return removed;
  } catch (err) {
    run.abort();
    throw run.explain(err);
  }
}
const FULL = ["video.mp4", "effects.wav", "sheet-1.png", "sheet-2.png", "SOUNDS.md"];
const nothingHidden = () => assert.deepEqual(fs.readdirSync(dir).filter((name) => name.startsWith(".easysfxkit")), []);

test("a run that ends well leaves its files and nothing else, moments.json with the size and the SHA-256 of each, and the next run in that folder replaces them all", async () => {
  await wrote(at("well"), FULL, "one");
  assert.deepEqual(Object.keys(read(at("well"))), [...FULL, "moments.json"].sort());
  const text = fs.readFileSync(at("well/moments.json"), "utf8");
  // A character that turns text around is written as its escape.
  assert.ok(text.includes("de\\u202emo.mp4"));
  const c = JSON.parse(text);
  for (const name of FULL) assert.deepEqual([c.sizes[name], c.sha256[name]], [fs.statSync(at(`well/${name}`)).size, crypto.createHash("sha256").update(fs.readFileSync(at(`well/${name}`))).digest("hex")]);
  assert.equal(out.sealed(c), true);
  assert.equal(out.sealed({ ...c, version: 2 }), false);
  // What the earlier run made and this one does not is removed, and told.
  assert.deepEqual(await wrote(at("well"), ["sheet-1.png", "SOUNDS.md"], "two"), ["video.mp4", "effects.wav", "sheet-2.png"]);
  assert.deepEqual(Object.keys(read(at("well"))), ["SOUNDS.md", "moments.json", "sheet-1.png"]);
  assert.equal(fs.readFileSync(at("well/SOUNDS.md"), "utf8"), "SOUNDS.md two\n");
  nothingHidden();
});

test("a run that fails leaves the folder as it was, and makes none that was not there", async () => {
  await wrote(at("fails"), FULL, "one");
  const before = read(at("fails"));
  const broken = { ending: () => Promise.reject(new Error("it broke")) };
  await assert.rejects(wrote(at("fails"), FULL, "two", broken), /^Error: it broke$/);
  assert.deepEqual(read(at("fails")), before);
  await assert.rejects(wrote(at("fails-new/below"), FULL, "two", broken), /^Error: it broke$/);
  assert.equal(fs.existsSync(at("fails-new")), false);
  nothingHidden();
});

test("a file that is not as a run recorded it is never replaced: the user's own, one changed since, and those beside a list that was changed", async () => {
  fs.mkdirSync(at("theirs"));
  fs.writeFileSync(at("theirs/video.mp4"), "the user's");
  await assert.rejects(wrote(at("theirs"), FULL, "x"), /video\.mp4 is a file no easysfxkit moments\.json there lists, and this run would replace it: move it, or give another --out$/);
  await wrote(at("changed"), FULL, "one");
  fs.appendFileSync(at("changed/effects.wav"), "!");
  await assert.rejects(wrote(at("changed"), FULL, "two"), /effects\.wav is not the effects\.wav easysfxkit wrote there, and this run would replace it/);
  await wrote(at("edited"), FULL, "one");
  const list = JSON.parse(fs.readFileSync(at("edited/moments.json"), "utf8"));
  list.moments.push({ n: 1 });
  fs.writeFileSync(at("edited/moments.json"), JSON.stringify(list, null, 2));
  await assert.rejects(wrote(at("edited"), FULL, "two"), /moments\.json was changed since easysfxkit wrote it, so this run cannot vouch for /);
  assert.equal(fs.readFileSync(at("edited/video.mp4"), "utf8"), "video.mp4 one\n");
  // SOUNDS.md with the line ends git gives it on Windows is still the run's.
  await wrote(at("crlf"), FULL, "one");
  fs.writeFileSync(at("crlf/SOUNDS.md"), "SOUNDS.md one\r\n");
  await wrote(at("crlf"), FULL, "two");
  // What has another name stays.
  fs.writeFileSync(at("crlf/notes.txt"), "mine");
  await wrote(at("crlf"), FULL, "three");
  assert.equal(fs.readFileSync(at("crlf/notes.txt"), "utf8"), "mine");
});

test("a file the run was given is never one it replaces", async () => {
  await wrote(at("given"), FULL, "one");
  const input = at("given/moments.json");
  const run = out.begin(at("given"), [input]);
  await assert.rejects(out.claim(at("given"), out.NAMES, [input], run.way), /is the moments\.json in .*, which this run replaces once it ends well: copy it somewhere else first, or give another --out$/);
  run.abort();
});

// So Node 22.12 to 22.16, 24.0 and 24.1 look at a file on Windows 11: by its own
// name it has no disk, by a link to it it has one.
test("a file given by a link to one the run replaces is known as that one where a look by its own name gives no disk, and another file is not", async () => {
  await wrote(at("given-by-link"), FULL, "one");
  const own = at("given-by-link/moments.json");
  const [link, other] = ["given-by-link.json", "given-other.json"].map(at);
  fs.symlinkSync(own, link);
  fs.writeFileSync(other, "{}");
  const { statSync } = fs;
  fs.statSync = (at, ...rest) => {
    const s = statSync(at, ...rest);
    return s && typeof s.dev === "bigint" && !fs.lstatSync(at).isSymbolicLink() ? Object.assign(s, { dev: 0n }) : s;
  };
  try {
    assert.deepEqual([[link, own], [own, link], [own, own], [link, other], [other, own]].map(([a, b]) => out.sameFile(a, b)), [true, true, true, false, false]);
  } finally {
    fs.statSync = statSync;
  }
});

test("a folder that is a link is not written through", posix, async () => {
  fs.mkdirSync(at("real"));
  fs.symlinkSync(at("real"), at("link"));
  await assert.rejects(wrote(at("link"), FULL, "x"));
  assert.deepEqual(fs.readdirSync(at("real")), []);
});

test("a run killed outright leaves its hidden folder beside the out folder's files, and those as they were", posix, async () => {
  await wrote(at("killed"), FULL, "one");
  const before = read(at("killed"));
  const code = `const out = require(${JSON.stringify(path.join(LIB, "out"))});
const run = out.begin(${JSON.stringify(at("killed"))});
require("node:fs").writeFileSync(run.file("video.mp4"), "half");
process.kill(process.pid, "SIGKILL");`;
  assert.equal(spawnSync(process.execPath, ["-e", code]).signal, "SIGKILL");
  const hidden = fs.readdirSync(at("killed")).filter((name) => /^\.easysfxkit-part-\d+-[0-9a-f]{8}$/.test(name));
  assert.equal(hidden.length, 1);
  await wrote(at("killed"), FULL, "two");
  assert.equal(before["video.mp4"], "video.mp4 one\n");
  assert.equal(fs.readFileSync(at("killed/video.mp4"), "utf8"), "video.mp4 two\n");
});

test("two runs that end in one folder at the same moment take turns", async () => {
  await Promise.all([wrote(at("both"), FULL, "a"), wrote(at("both"), FULL, "b")]);
  const words = new Set(FULL.map((name) => fs.readFileSync(at(`both/${name}`), "utf8").split(" ")[1]));
  assert.equal(words.size, 1);
  assert.equal(out.earlier(at("both")).length, 6);
});
