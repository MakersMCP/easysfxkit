"use strict";

// The two questions and the next calls in whole runs: a run that stops ends
// with exit code 2 and leaves the folder as it was, and each call the kit
// prints is run as it is printed.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { dir, film, ffmpeg, withParams } = require("./helpers");

const home = fs.mkdtempSync(path.join(dir, "says-"));
fs.copyFileSync(film("says.mp4", { seconds: 10 }), path.join(home, "demo.mp4"));
const run = (params) => withParams(params, { cwd: home });
const calls = (text) => [...text.matchAll(/\{"video": .*?\}(?=$|\n|, or |, as in |\)|`)/gm)].map(([json]) => json);
const seen = () => fs.readdirSync(home).sort();
function goes(json, folder) {
  const done = run(json);
  assert.equal(done.status, 0, `${json}\n${done.stderr}`);
  assert.match(done.stdout, new RegExp(`^Saved in ${folder}\\n`), json);
  return done.stdout;
}
function stops(params, pattern) {
  const before = seen();
  const done = run(params);
  assert.equal(done.status, 2, done.stdout + done.stderr);
  assert.equal(done.stdout, "");
  assert.match(done.stderr, pattern);
  assert.deepEqual(seen(), before);
  return done.stderr;
}

test("a run where nothing sounds stops with a call that runs; that one's next call runs, and so does the next one's", () => {
  // Of a video of another length, so that it is not used.
  const steps = path.join(home, "steps.json");
  fs.writeFileSync(steps, JSON.stringify({ kind: "demo", version: 1, video: { width: 160, height: 96, fps: 25, frames: 125 }, pages: [], steps: [] }));
  const [look, first] = calls(stops({ video: "demo.mp4", out: "one" }, /easysfxkit: Nothing would sound in this video: there is no list of moments that can be used \(The steps\.json beside the video was not used: it is of another video, as its number of pictures is not this one's\)\. Ask the user where/));
  const [second] = calls(goes(first, "one"));
  const [third] = calls(goes(second, "one-2"));
  goes(third, "one-3");
  assert.deepEqual(JSON.parse(look), { video: "demo.mp4", out: "one", look: true });
  goes(JSON.stringify({ ...JSON.parse(look), out: "seen" }), "seen");
  fs.unlinkSync(steps);
  assert.deepEqual(seen().filter((name) => name.startsWith("one")), ["one", "one-2", "one-3"]);
});

test("a look's two calls run, the first with the very moments of the look", () => {
  const look = goes({ video: "demo.mp4", add: ["1 click", "2-3 keys 7"], look: true }, "easysfxkit-demo\\.look");
  assert.deepEqual(fs.readdirSync(path.join(home, "easysfxkit-demo.look")).sort(), ["SOUNDS.md", "moments.json", "sheet-1.png"]);
  const [make, change] = calls(look);
  goes(make, "easysfxkit-demo");
  const list = (folder) => JSON.parse(fs.readFileSync(path.join(home, folder, "moments.json"), "utf8")).moments;
  assert.deepEqual(list("easysfxkit-demo"), list("easysfxkit-demo.look"));
  assert.match(goes(change, "easysfxkit-demo-2"), /one click, from add|clicks/);
});

test("a run that is given whole paths, as a program gives them, writes none of them into SOUNDS.md, and each call there goes on from the folder the run was started in", { skip: process.platform === "win32" && "a link takes rights of its own there" }, () => {
  // That folder through a link, as makersmcp can name the one it starts a kit in.
  const link = `${home}-link`;
  fs.symlinkSync(home, link);
  const video = path.join(link, "demo.mp4");
  let offered = 0;
  for (const [name, more] of [["made", { add: ["1 click", "4 pop"] }], ["seen", { look: true }]]) {
    const out = path.join(link, name);
    const said = goes({ video, out, ...more }, out);
    assert.ok(calls(said).every((json) => json.includes(`"video": "${video}"`)), said);
    const page = fs.readFileSync(path.join(home, name, "SOUNDS.md"), "utf8");
    assert.ok(!page.includes(path.dirname(home)), page);
    for (const [, json] of page.matchAll(/^ {2}(\{.*\})$/gm)) {
      goes(json, `\\./${name}-2`);
      fs.rmSync(path.join(home, `${name}-2`), { recursive: true });
      offered++;
    }
  }
  assert.equal(offered, 3);
});

test("a video that has the sounds already stops the run with a question, whose call goes on; a look says it and goes on", () => {
  const add = ["0.7 click", "1.9 click", "2.6 click", "4.3 click", "5.1 click", "7.4 click", "8.8 click"];
  goes({ video: "demo.mp4", add, out: "clicks" }, "clicks");
  // The same clicks in a file another program put together.
  ffmpeg(["-i", path.join(home, "demo.mp4"), "-i", path.join(home, "clicks", "effects.wav"), "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", path.join(home, "has.mp4")]);
  const params = { video: "has.mp4", add, out: "twice" };
  const [on] = calls(stops(params, /The video seems to have clicks or keys in its sound already, at \d moments of this list, one of them at \d\.\d\d s\. Ask the user to listen there/));
  assert.deepEqual(JSON.parse(on), { ...params, anyway: true });
  assert.doesNotMatch(goes(on, "twice"), /seems to have/);
  const look = goes({ ...params, out: "look", look: true }, "look");
  assert.match(look, /\nNote: The video seems to have clicks/);
  assert.match(look, /\nTo make the video with these moments, once the user has said that it may go on, /);
  const make = calls(look).find((json) => /look\/moments\.json/.test(json));
  goes(make, "look-2");
});
