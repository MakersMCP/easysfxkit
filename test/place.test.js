"use strict";

// The files a run reads and the folder it writes in (lib/place.js,
// lib/json.js), judged before any work.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { spawnSync } = require("node:child_process");
const { dir, LIB, film } = require("./helpers");
const { files, folders, slug, outDir } = require(path.join(LIB, "place"));
const { readJson } = require(path.join(LIB, "json"));
const { forgetGiven } = require(path.join(LIB, "given"));
const { toJson } = require(path.join(LIB, "report"));
const { readObject, build } = require("../skills/easysfxkit/scripts/easysfxkit");

const options = (params) => build(readObject(params));
// What a call comes to in a folder of its own, where relative names count from.
function inside(name, body) {
  const at = fs.mkdtempSync(path.join(dir, `${name}-`));
  const here = process.cwd();
  process.chdir(at);
  try {
    return body(at);
  } finally {
    process.chdir(here);
    forgetGiven();
  }
}
const why = (params, code) => {
  try {
    files(options(params));
  } catch (err) {
    if (code !== undefined) assert.equal(err.exitCode === 2 ? 2 : 1, code, err.message);
    return err.message;
  }
  return "taken";
};
const ADD = ["1 click"];
// What of a video its folder goes by.
const OF = { name: "demo.mp4", picture: "one", bytes: 5 };

test("the default folder has the video's name in any script, another for a look, and a name cut short or without a letter ends in a hash", () => {
  assert.deepEqual(["/a/My Demo (final).mp4", "Şarkı.mov", "9:16.mp4", "Привет й.mp4", "a.b.webm"].map(slug), ["my-demo-final", "sarkı", "9-16", "привет-й", "a-b"]);
  assert.match(slug("???.mp4"), /^video-[0-9a-f]{6}$/);
  assert.match(slug(`${"x".repeat(80)}.mp4`), /^x{53}-[0-9a-f]{6}$/);
  assert.ok(Buffer.byteLength(outDir({ video: `${"𝒳".repeat(60)}.mp4`, look: true })) + 3 <= 255);
  assert.deepEqual([outDir({ video: "d.mp4" }), outDir({ video: "d.mp4", look: true }), outDir({ video: "d.mp4", out: "x", look: true })], ["easysfxkit-d", "easysfxkit-d.look", "x"]);
});

test("a run that goes on from a list of the kit's own, changed or not, writes to the next free folder, and so does a video whose folder another video's run wrote, of the same name too; every other run to its own", () => {
  inside("next", () => {
    for (const name of ["demo.mp4", "demo.mov"]) fs.copyFileSync(film("plain.mp4"), name);
    const to = (params, info = OF) => {
      const call = options({ video: "demo.mp4", ...params });
      assert.equal(files(call).dir, outDir(call));
      return params.out ? params.out : folders(call, info).next().value.dir;
    };
    const list = (folder, value) => {
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(path.join(folder, "moments.json"), toJson(value));
      return path.join(folder, "moments.json");
    };
    const own = { kit: "easysfxkit", version: 1, video: { file: "demo.mp4", picture: "one", bytes: 5 } };
    assert.equal(to({ add: ADD }), "easysfxkit-demo");
    // A list from elsewhere, with nothing at the default folder.
    assert.equal(to({ moments: list("else", own) }), "easysfxkit-demo");
    const first = list("easysfxkit-demo", own);
    assert.equal(to({ add: ADD }), "easysfxkit-demo");
    assert.equal(to({ moments: first }), "easysfxkit-demo-2");
    const second = list("easysfxkit-demo-2", own);
    for (const one of [first, second]) assert.equal(to({ moments: one }), "easysfxkit-demo-3");
    assert.equal(to({ moments: first, out: "mine" }), "mine");
    assert.equal(to({ moments: first, look: true }), "easysfxkit-demo.look");
    // steps.json is no list of the kit's own.
    fs.writeFileSync("steps.json", '{"version": 1, "steps": []}');
    assert.equal(to({ moments: "steps.json" }), "easysfxkit-demo");
    assert.equal(to({ video: "demo.mov" }, { ...OF, name: "demo.mov" }), "easysfxkit-demo-3");
    // Another demo.mp4, by its picture or, with other sound, by its size; and one
    // whose list is of a version that kept no size.
    const [other] = folders(options({ video: "demo.mp4", add: ADD }), { ...OF, picture: "two" });
    assert.deepEqual(other, { dir: "easysfxkit-demo-3", fresh: true, note: "easysfxkit-demo holds what a run made of another demo.mp4, so this one has a folder of its own" });
    assert.equal(to({ add: ADD }, { ...OF, bytes: 6 }), "easysfxkit-demo-3");
    list("easysfxkit-demo-2", { ...own, video: { file: "demo.mp4", picture: "two" } });
    assert.equal(to({ add: ADD }, { ...OF, picture: "two" }), "easysfxkit-demo-2");
  });
  // As they are tried: past what a list says is another's, each new one after.
  inside("tried", () => {
    fs.copyFileSync(film("plain.mp4"), "demo.mp4");
    fs.mkdirSync("easysfxkit-demo-2");
    fs.mkdirSync("easysfxkit-demo-4");
    const all = [...folders(options({ video: "demo.mp4", add: ADD }), OF).take(3)];
    assert.deepEqual(all, [["easysfxkit-demo", true], ["easysfxkit-demo-3", true], ["easysfxkit-demo-5", true]].map(([dir, fresh]) => ({ dir, fresh, note: null })));
    // An empty one that was made this moment is another run's, which has just begun.
    fs.mkdirSync("easysfxkit-demo");
    assert.equal(folders(options({ video: "demo.mp4", add: ADD }), OF).next().value.dir, "easysfxkit-demo-3");
    fs.utimesSync("easysfxkit-demo", 1e9, 1e9);
    assert.deepEqual(folders(options({ video: "demo.mp4", add: ADD }), OF).next().value, { dir: "easysfxkit-demo", fresh: false, note: null });
  });
});

test("the steps.json beside the video is read where the call names no list, and is one of the run's files", () => {
  inside("steps", (at) => {
    fs.mkdirSync("rec");
    fs.copyFileSync(film("plain.mp4"), "rec/demo.mp4");
    fs.writeFileSync("rec/steps.json", "{}");
    const beside = path.join(fs.realpathSync(at), "rec", "steps.json");
    const judged = files(options({ video: "rec/demo.mp4" }));
    assert.deepEqual([fs.realpathSync(judged.steps), judged.inputs.length], [beside, 2]);
    assert.equal(files(options({ video: "rec/demo.mp4", kinds: "clicks, scrolls" })).steps, judged.steps);
    fs.writeFileSync("list.json", "{}");
    assert.deepEqual(files(options({ video: "rec/demo.mp4", moments: "list.json" })), { dir: "easysfxkit-demo", steps: null, inputs: ["rec/demo.mp4", "list.json"] });
  });
});

test("a call only the picture could answer is refused before any work, in words that say how to give the moments", () => {
  inside("finder", () => {
    fs.copyFileSync(film("plain.mp4"), "demo.mp4");
    const video = "demo.mp4";
    for (const params of [{ video }, { video, add: ["14"] }, { video, skip: "3" }]) assert.match(why(params, 2), /^This version of easysfxkit does not find clicks, keys or other moments in the picture by itself\. To see when things happen, run \{"video": "demo\.mp4", "look": true\}, which writes .* such as \{"add": \["12\.3 click"\]\}\. Or give moments: the steps\.json/);
    for (const params of [{ video, kinds: "clicks" }, { video, kinds: "clicks", look: true }, { video, kinds: "cuts, popups", add: ADD }]) assert.match(why(params, 2), /^This version .* and kinds chooses among those a list has\. To see when things happen, run /);
    for (const params of [{ video, add: ADD }, { video, add: ADD, look: true }, { video, look: true }, { video, look: "1-1.5" }, { video, look: true, kinds: "none" }, { video, add: ADD, kinds: "none" }]) assert.equal(why(params), "taken");
    assert.deepEqual(fs.readdirSync("."), ["demo.mp4"]);
  });
});

test("a file that is not there, a folder, an address, one that may not be read and one that is no video are refused by their names before any work, and a folder given as the list is a wrong argument", { skip: process.platform === "win32" }, () => {
  inside("files", () => {
    fs.copyFileSync(film("plain.mp4"), "demo.mp4");
    fs.mkdirSync("folder");
    fs.writeFileSync("notes.txt", "hello");
    spawnSync("mkfifo", ["pipe"]);
    for (const [params, code, expected] of [
      [{ video: "no.mp4", add: ADD }, 1, /^Cannot read no\.mp4: no such file$/],
      [{ video: "folder", add: ADD }, 1, /^Cannot read folder: it is a folder$/],
      [{ video: "https://example.com/demo.mp4", add: ADD }, 1, /^Cannot read "https:\/\/example\.com\/demo\.mp4": easysfxkit reads files, not addresses/],
      [{ video: "notes.txt", add: ADD }, 1, /^Cannot read notes\.txt: it is not a kind of file easysfxkit reads/],
      [{ video: "pipe", add: ADD }, 1, /^Cannot read pipe: it is a named pipe/],
      [{ video: "demo.mp4", moments: "no.json" }, 1, /^Cannot read no\.json: no such file$/],
      [{ video: "demo.mp4", moments: "folder" }, 2, /^Cannot read folder: it is a folder$/],
      [{ video: "demo.mp4", moments: "./demo.mp4" }, 2, /^video and moments name one file/],
    ]) assert.match(why(params, code), expected);
  });
});

// Windows says of such a name only that nothing is there, and mkdir refused it
// (EINVAL) once the run's work was done.
test("on Windows an out folder with a name that holds one of < > : \" | ? * or a control character, which Windows takes in none, is refused before any work, itself or a folder on the way not made yet, and one that ends in a dot or a blank, NUL and a file to read are not", () => {
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  inside("windows", () => {
    fs.copyFileSync(film("plain.mp4"), "demo.mp4");
    const to = (out) => why({ video: "demo.mp4", add: ADD, out });
    try {
      Object.defineProperty(process, "platform", { ...platform, value: "win32" });
      for (const [sign, words] of [...[...'<>:"|?*'].map((sign) => [sign, `a ${sign}`]), ["\n", "a control character"], ["\x1f", "a control character"]]) {
        for (const out of [`take ${sign} one`, path.join("made", `take ${sign}`, "sounds")]) assert.equal(to(out), `Cannot write to ${out}: it holds a name with ${words} in it, which Windows takes in no name: give another --out`);
      }
      for (const out of ["sounds", path.join("ends. ", "NUL"), "aux.txt", "a&b (1)%;'", "\u7f16\u66f2"]) assert.equal(to(out), "taken", out);
      assert.equal(why({ video: "take: one.mp4", add: ADD }), "Cannot read take: one.mp4: no such file");
    } finally {
      Object.defineProperty(process, "platform", platform);
    }
    if (process.platform !== "win32") assert.equal(to("take: one?"), "taken");
  });
});

test("a JSON file of moments is read whole within its bounds, and a refusal quotes nothing it holds", { skip: process.platform === "win32" }, () => {
  inside("json", () => {
    const at = (name, text) => (fs.writeFileSync(name, text), name);
    assert.deepEqual(readJson(at("good.json", '\ufeff{"a": [1, "[[["]}')), { a: [1, "[[["] });
    fs.mkdirSync("folder");
    spawnSync("mkfifo", ["pipe"]);
    const refused = (name, expected) => assert.throws(() => readJson(name), (err) => (assert.equal(err.exitCode, 2), assert.match(err.message, expected), assert.doesNotMatch(err.message, /secret/), true));
    refused(at("bad.json", '{"a": secret'), /^Cannot read bad\.json: it is no JSON$/);
    refused(at("list.json", '["secret"]'), /^Cannot read list\.json: it holds no JSON object$/);
    refused(at("bytes.json", Buffer.from([0x7b, 0xff, 0x7d])), /it is no UTF-8 text$/);
    refused(at("deep.json", `{"a":${"[".repeat(32)}${"]".repeat(32)}}`), /it nests its lists and objects more than 32 deep$/);
    refused(at("large.json", " ".repeat(4 * 1048576 + 1)), /it is 4\.0 MB, and a list of moments takes 4 MB at most$/);
    refused("no.json", /no such file$/);
    refused("folder", /it is a folder$/);
    refused("pipe", /it is a named pipe$/);
  });
});
