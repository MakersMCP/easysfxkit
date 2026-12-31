"use strict";

// Whole runs of the command: what is in the folder after one, what the next one
// does there, and that a file of the user's is never written over.

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { spawn, spawnSync } = require("node:child_process");
const { dir, CLI, film, ffmpeg, VP8, FFMPEG, withParams } = require("./helpers");
const { stepsJson, step, pressed } = require("./helpers-moments");

const lists = (word) => spawnSync(FFMPEG, ["-hide_banner", "-encoders"], { encoding: "utf8" }).stdout.includes(word);
const webm = { skip: !(lists("libvpx") && lists("libopus")) && "this ffmpeg has no VP8 or Opus encoder" };
const vp9 = { skip: !(lists("libvpx-vp9") && lists("libopus")) && "this ffmpeg has no VP9 or Opus encoder" };
const FILES = ["SOUNDS.md", "effects.wav", "moments.json", "sheet-1.png", "video.mp4"];
const hash = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
// Every file of a folder by its name, as the hash of its bytes.
const bytes = (folder) => Object.fromEntries(fs.readdirSync(folder).sort().map((name) => [name, hash(path.join(folder, name))]));

// A folder of its own with a video of 5 s at 25 pictures a second and a steps.json
// of it: a scroll, a click, typing after a press, and Enter.
const music = "aevalsrc='0.1*sin(2*PI*220*t)*(1+sin(2*PI*2*t))':s=48000:c=stereo";
const video = film("whole.mp4", { seconds: 5, sound: music });
function place(name = "demo.mp4", from = video) {
  const home = fs.mkdtempSync(path.join(dir, "run-"));
  fs.copyFileSync(from, path.join(home, name));
  const steps = [step(1, "scroll", 5, 15), step(2, "click", 20, 30, pressed(25, 40, 40)), step(3, "type", 35, 75, { text: "seven l", ...pressed(38, 80, 40) }), step(4, "key", 90, 95, { key: "Enter" })];
  fs.writeFileSync(path.join(home, "steps.json"), JSON.stringify({ ...stepsJson({ video: { width: 160, height: 96, fps: 25, frames: 125 } }), pages: [], steps }));
  return home;
}
const ok = (run) => {
  assert.equal(run.status, 0, run.stderr);
  return run.stdout;
};
const refused = (run, code, pattern) => {
  assert.equal(run.status, code, run.stdout + run.stderr);
  assert.match(run.stderr, pattern);
};

test("a run leaves its five files and nothing else, its list has the size and SHA-256 of the others, the JSON on stdout names them, and the video holds one picture and one sound and no word of the user's, its own title and place among them", () => {
  const home = place("my secret plan.mp4", film("tagged.mp4", { seconds: 5, sound: music, more: ["-metadata", "title=the plan", "-metadata", "location=+41.0+029.0/", "-metadata:s:v:0", "handler_name=plan", "-metadata:s:a:0", "handler_name=plan"] }));
  assert.ok(fs.readFileSync(path.join(home, "my secret plan.mp4")).includes("the plan"));
  const said = JSON.parse(ok(withParams({ video: "my secret plan.mp4", json: true }, { cwd: home })));
  assert.deepEqual([said.ok, said.dir, said.sounds, said.source], [true, "easysfxkit-my-secret-plan", { count: 3, kinds: { click: 2, keys: 1 }, from: { steps: 3 } }, "steps"]);
  assert.deepEqual(fs.readdirSync(home).sort(), ["easysfxkit-my-secret-plan", "my secret plan.mp4", "steps.json"]);
  const out = path.join(home, said.dir);
  assert.deepEqual(fs.readdirSync(out).sort(), FILES);
  assert.deepEqual([...said.files].sort(), FILES);
  const list = JSON.parse(fs.readFileSync(path.join(out, "moments.json"), "utf8"));
  for (const name of FILES.filter((one) => one !== "moments.json")) assert.deepEqual([list.sizes[name], list.sha256[name]], [fs.statSync(path.join(out, name)).size, hash(path.join(out, name))], name);
  if (process.platform !== "win32") for (const name of FILES) assert.equal(fs.statSync(path.join(out, name)).mode & 0o777, 0o666 & ~process.umask(), name);
  const about = spawnSync(FFMPEG, ["-hide_banner", "-i", path.join(out, "video.mp4")], { encoding: "utf8" }).stderr;
  assert.deepEqual([...about.matchAll(/Stream #0:\d+.*?: (Video|Audio): (\w+)/g)].map((m) => [m[1], m[2]]), [["Video", "mpeg4"], ["Audio", "aac"]]);
  assert.match(about, /comment +: easysfxkit /);
  const finished = fs.readFileSync(path.join(out, "video.mp4"));
  for (const word of ["secret", "plan", "+41.0", home]) assert.equal(finished.includes(word), false, word);
});

test("the same call gives the same bytes, in its folder, over its own files, and in another one", () => {
  const home = place();
  const params = { video: "demo.mp4", add: ["1.4-3 keys 7", "4.2 pop"], keyboard: "mechanical" };
  ok(withParams({ ...params, out: "one" }, { cwd: home }));
  const first = bytes(path.join(home, "one"));
  ok(withParams({ ...params, out: "one" }, { cwd: home }));
  assert.deepEqual(bytes(path.join(home, "one")), first);
  ok(withParams({ ...params, out: "two" }, { cwd: home }));
  // SOUNDS.md alone names the folder, in the call it offers.
  const [one, two] = ["one", "two"].map((name) => fs.readFileSync(path.join(home, name, "SOUNDS.md"), "utf8"));
  assert.equal(two.replaceAll("two", "one"), one);
  const { "SOUNDS.md": a, "moments.json": b, ...second } = bytes(path.join(home, "two"));
  const { "SOUNDS.md": c, "moments.json": d, ...same } = first;
  assert.deepEqual(second, same);
  const moments = (name) => JSON.parse(fs.readFileSync(path.join(home, name, "moments.json"), "utf8")).moments;
  assert.deepEqual(moments("two"), moments("one"));
});

test("a WebM comes back as a WebM with Opus, and a look in a run's own folder takes its video away and says so", webm, () => {
  const home = place("demo.webm", film("whole.webm", { seconds: 5, codec: VP8 }));
  assert.match(ok(withParams({ video: "demo.webm", out: "mine" }, { cwd: home })), /\nThe video had no sound\. .*\nFiles: video\.webm, effects\.wav, sheet-1\.png, SOUNDS\.md, moments\.json\n/);
  const about = spawnSync(FFMPEG, ["-hide_banner", "-i", path.join(home, "mine", "video.webm")], { encoding: "utf8" }).stderr;
  assert.match(about, /Input #0, matroska,webm[\s\S]*Video: vp8[\s\S]*Audio: opus, 48000 Hz, stereo/);
  assert.match(ok(withParams({ video: "demo.webm", out: "mine", look: true }, { cwd: home })), /\nRemoved from the run before: video\.webm, effects\.wav\n/);
  assert.deepEqual(fs.readdirSync(path.join(home, "mine")).sort(), ["SOUNDS.md", "moments.json", "sheet-1.png"]);
});

test("a picture some players do not take in an MP4 is told of, with the command of a copy they take, and one in H.264 is not", () => {
  const home = place();
  const said = JSON.parse(ok(withParams({ video: "demo.mp4", json: true }, { cwd: home })));
  const note = said.notes.filter((one) => one.startsWith("video.mp4's picture is "));
  assert.equal(note.length, 1);
  assert.match(note[0], /^video\.mp4's picture is MPEG-4, copied as it was: Chrome shows no picture\. In its folder, this makes a copy that plays there: ffmpeg -i video\.mp4 /);
  const out = path.join(home, said.dir);
  const [, line] = /In its folder, this makes a copy that plays there: `(ffmpeg -i [^`]+)`\.$/m.exec(fs.readFileSync(path.join(out, "SOUNDS.md"), "utf8"));
  assert.ok(note[0].endsWith(line), line);
  const words = line.match(/"[^"]*"|\S+/g).slice(1).map((one) => one.replace(/^"|"$/g, ""));
  const copy = spawnSync(FFMPEG, ["-hide_banner", "-nostdin", "-v", "error", ...words], { cwd: out, encoding: "utf8" });
  assert.equal(copy.status, 0, copy.stderr);
  assert.match(spawnSync(FFMPEG, ["-hide_banner", "-i", path.join(out, "video-copy.mp4")], { encoding: "utf8" }).stderr, /Video: h264 .*yuv420p[\s\S]*Audio: aac/);
  // The fields of a camcorder's film are made whole frames in the copy, before anything turns it.
  const tape = place("tape.mov", film("tape.mov", { seconds: 5, codec: ["-c:v", "mpeg2video", "-q:v", "4", "-vf", "setfield=tff", "-flags", "+ilme+ildct"], sound: music }));
  const [fields] = JSON.parse(ok(withParams({ video: "tape.mov", json: true }, { cwd: tape }))).notes.filter((one) => one.startsWith("video.mp4's picture is MPEG-2, "));
  assert.match(fields, / ffmpeg -noautorotate -i video\.mp4 -vf "bwdif=mode=send_frame:deint=all,crop=/);
  const usual = place("usual.mp4", film("usual.mp4", { seconds: 5, codec: ["-c:v", "libx264", "-pix_fmt", "yuv420p"], sound: music }));
  assert.deepEqual(JSON.parse(ok(withParams({ video: "usual.mp4", json: true }, { cwd: usual }))).notes.filter((one) => /picture is|makes a copy/.test(one)), []);
  // ffmpeg by itself makes H.264 in 4:4:4 of pictures.
  const lines = place("lines.mp4", film("lines.mp4", { seconds: 5, codec: ["-c:v", "libx264", "-pix_fmt", "yuv444p"], sound: music }));
  assert.match(JSON.parse(ok(withParams({ video: "lines.mp4", json: true }, { cwd: lines }))).notes.join("\n"), /^video\.mp4's picture is H\.264 in 4:4:4, copied as it was: Windows' own player shows no picture\. In its folder, this makes a copy that plays there: ffmpeg -i video\.mp4 /m);
});

test("nothing is said of a WebM, which comes back as one, and a picture in HDR gets no command, as H.264 would spoil it", vp9, () => {
  const codec = ["-c:v", "libvpx-vp9", "-deadline", "realtime", "-cpu-used", "8"];
  const noted = (name, options) => JSON.parse(ok(withParams({ video: name, json: true }, { cwd: place(name, film(name, { seconds: 5, codec: options })) }))).notes.filter((one) => /'s picture is /.test(one));
  assert.deepEqual(noted("web.webm", codec), []);
  assert.deepEqual(noted("hdr.mp4", ["-vf", "format=yuv420p10le,setparams=color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc", ...codec, "-color_primaries", "bt2020", "-color_trc", "arib-std-b67", "-colorspace", "bt2020nc"]), ["video.mp4's picture is VP9 in 10 bits, copied as it was: QuickTime Player and an iPhone's Photos do not open it, and Windows' own player shows no picture"]);
});

test("the call a run offers goes through as it stands: after a run it makes the same video beside it, after a look the video that look was of, and a look the user changed by skip and add gives the changed one", () => {
  const home = place();
  const call = (params) => JSON.parse(ok(withParams({ json: true, ...params }, { cwd: home })));
  const first = call({ video: "demo.mp4", add: ["4.2 pop"] });
  const second = call(first.next);
  assert.deepEqual([first.dir, second.dir, second.sounds.count], ["easysfxkit-demo", "easysfxkit-demo-2", first.sounds.count]);
  for (const name of ["video.mp4", "effects.wav", "sheet-1.png"]) assert.equal(hash(path.join(home, second.dir, name)), hash(path.join(home, first.dir, name)), name);
  const look = call({ video: "demo.mp4", add: ["4.2 pop"], look: true });
  assert.deepEqual([look.dir, look.files], ["easysfxkit-demo.look", ["sheet-1.png", "SOUNDS.md", "moments.json"]]);
  const made = call({ ...look.next, out: "made" });
  assert.equal(hash(path.join(home, made.dir, "video.mp4")), hash(path.join(home, first.dir, "video.mp4")));
  const changed = call({ ...look.next, skip: "2", add: ["1 click", "2 click"], out: "changed" });
  assert.equal(changed.sounds.count, first.sounds.count + 1);
});

test("a run that goes on from a list writes beside it, also where the list was changed by hand, and never into the folder the list lies in", () => {
  const home = place();
  ok(withParams({ video: "demo.mp4" }, { cwd: home }));
  const first = path.join(home, "easysfxkit-demo");
  const from = { video: "demo.mp4", moments: "easysfxkit-demo/moments.json" };
  const before = bytes(first);
  refused(withParams({ ...from, out: "easysfxkit-demo" }, { cwd: home }), 1, /which this run replaces once it ends well: copy it somewhere else first, or give another --out/);
  // Changed by hand: a click moved by its time alone, and one brought.
  const list = JSON.parse(fs.readFileSync(path.join(first, "moments.json"), "utf8"));
  list.moments.find((m) => m.kind === "click").time = 2;
  list.moments.push({ n: 40, kind: "popup", time: 4.5 });
  fs.writeFileSync(path.join(first, "moments.json"), JSON.stringify(list));
  const said = ok(withParams(from, { cwd: home }));
  assert.match(said, /^Saved in easysfxkit-demo-2\n/);
  assert.match(said, /\nNote: In moments\.json the frame of moment 2 is not the one at its time: the time counts/);
  const second = JSON.parse(fs.readFileSync(path.join(home, "easysfxkit-demo-2", "moments.json"), "utf8")).moments;
  assert.deepEqual([second.find((m) => m.n === 2).frame, second.find((m) => m.n === 40).play], [50, true]);
  const { "moments.json": changed, ...rest } = before;
  const { "moments.json": now, ...left } = bytes(first);
  assert.deepEqual(left, rest);
  assert.notEqual(now, changed);
  // The plain call would write over the first folder, whose list is not as it
  // was written any more.
  refused(withParams({ video: "demo.mp4" }, { cwd: home }), 1, /moments\.json was changed since easysfxkit wrote it/);
  assert.deepEqual(bytes(first), { ...left, "moments.json": now });
});

test("a file of the user's under a name a run writes stops it before any work, and one under another name stays", () => {
  const home = place();
  fs.mkdirSync(path.join(home, "mine"));
  fs.writeFileSync(path.join(home, "mine", "video.webm"), "the user's own");
  // The run would write video.mp4 here, and asks before it knows that.
  refused(withParams({ video: "demo.mp4", out: "mine" }, { cwd: home }), 1, /video\.webm is a file no easysfxkit moments\.json there lists, and this run would replace it/);
  fs.renameSync(path.join(home, "mine", "video.webm"), path.join(home, "mine", "cut.webm"));
  ok(withParams({ video: "demo.mp4", out: "mine" }, { cwd: home }));
  assert.equal(fs.readFileSync(path.join(home, "mine", "cut.webm"), "utf8"), "the user's own");
});

test("a second demo.mp4, from another folder or a new render, leaves the first one's result, and says so; each is found again by its own next run", () => {
  const home = place();
  fs.mkdirSync(path.join(home, "b"));
  fs.copyFileSync(film("whole-2.mp4", { seconds: 5, size: "176x96" }), path.join(home, "b", "demo.mp4"));
  const run = (params) => JSON.parse(ok(withParams({ json: true, add: ["1 click"], ...params }, { cwd: home })));
  assert.equal(run({ video: "demo.mp4" }).dir, "easysfxkit-demo");
  const first = bytes(path.join(home, "easysfxkit-demo"));
  const second = run({ video: "b/demo.mp4" });
  assert.equal(second.dir, "easysfxkit-demo-2");
  assert.ok(second.notes.includes("easysfxkit-demo holds what a run made of another demo.mp4, so this one has a folder of its own"), second.notes.join("\n"));
  assert.deepEqual(bytes(path.join(home, "easysfxkit-demo")), first);
  assert.equal(run({ video: "b/demo.mp4", level: 1 }).dir, "easysfxkit-demo-2");
  assert.deepEqual(run({ video: "demo.mp4" }).dir, "easysfxkit-demo");
  // The same picture with other sound is another video.
  ffmpeg(["-i", video, "-map", "0:v", "-c", "copy", path.join(home, "silent.mp4")]);
  fs.renameSync(path.join(home, "silent.mp4"), path.join(home, "demo.mp4"));
  assert.equal(run({ video: "demo.mp4" }).dir, "easysfxkit-demo-3");
  assert.deepEqual(fs.readdirSync(home).filter((name) => name.startsWith("easysfxkit-")).length, 3);
});

test("runs at once keep every result: two from one list, and three of one video", { timeout: 240000 }, async () => {
  const home = place();
  const run = (params) =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [CLI, "--params", "-"], { cwd: home, stdio: ["pipe", "pipe", "inherit"] });
      child.stdin.end(JSON.stringify({ video: "demo.mp4", json: true, ...params }));
      let said = "";
      child.stdout.on("data", (data) => (said += data));
      child.on("close", () => resolve(JSON.parse(said)));
    });
  const kept = (all) => {
    assert.equal(new Set(all.map(({ dir }) => dir)).size, all.length);
    for (const { dir, sounds } of all) assert.equal(JSON.parse(fs.readFileSync(path.join(home, dir, "moments.json"), "utf8")).moments.filter((m) => m.play).length, sounds.count);
  };
  kept(await Promise.all([run({ add: ["1 click"] }), run({ add: ["1 click", "2 click"] }), run({ add: ["1 click", "2 click", "3 click"] })]));
  const from = { moments: "easysfxkit-demo/moments.json" };
  kept(await Promise.all([run({ ...from, add: ["3.5 pop"] }), run({ ...from, add: ["3.5 pop", "4 pop"] })]));
  assert.deepEqual(fs.readdirSync(home).filter((name) => /^(easysfxkit-|\.)/.test(name)).sort(), ["easysfxkit-demo", "easysfxkit-demo-2", "easysfxkit-demo-3", "easysfxkit-demo-4", "easysfxkit-demo-5"]);
});

test("an empty folder of the default name that was there as the run began is the user's own and is used, however young it is", () => {
  const home = place();
  fs.mkdirSync(path.join(home, "easysfxkit-demo"));
  assert.match(ok(withParams({ video: "demo.mp4" }, { cwd: home })), /^Saved in easysfxkit-demo\n/);
  assert.deepEqual(fs.readdirSync(path.join(home, "easysfxkit-demo")).sort(), FILES);
  fs.mkdirSync(path.join(home, "easysfxkit-demo.look"));
  assert.match(ok(withParams({ video: "demo.mp4", look: "1-1.2" }, { cwd: home })), /^Saved in easysfxkit-demo\.look\n/);
  assert.deepEqual(fs.readdirSync(home).sort(), ["demo.mp4", "easysfxkit-demo", "easysfxkit-demo.look", "steps.json"]);
});

test("mouse as tap gives the clicks of add the very sound that tap in add has", () => {
  const home = place();
  fs.unlinkSync(path.join(home, "steps.json"));
  const effects = (more, out) => {
    ok(withParams({ video: "demo.mp4", out, ...more }, { cwd: home }));
    return hash(path.join(home, out, "effects.wav"));
  };
  const tap = effects({ add: ["1 tap", "2 tap"] }, "tap");
  assert.equal(effects({ add: ["1 click", "2 click"], mouse: "tap" }, "mouse"), tap);
  assert.notEqual(effects({ add: ["1 click", "2 click"] }, "plain"), tap);
});

test("another video of the same name gets a folder of its own", () => {
  const home = place();
  ok(withParams({ video: "demo.mp4" }, { cwd: home }));
  const first = bytes(path.join(home, "easysfxkit-demo"));
  ffmpeg(["-i", path.join(home, "demo.mp4"), "-c", "copy", path.join(home, "demo.mov")]);
  assert.match(ok(withParams({ video: "demo.mov" }, { cwd: home })), /^Saved in easysfxkit-demo-2\nvideo\.mp4 is demo\.mov /);
  assert.deepEqual(bytes(path.join(home, "easysfxkit-demo")), first);
});

test("a look at a WebM asks for no Opus encoder, which only a run that writes the video needs", { skip: webm.skip || (process.platform === "win32" && "the stand-in is a shell script") }, () => {
  const home = place("demo.webm", film("whole.webm", { seconds: 5, codec: VP8 }));
  const real = process.env.FFMPEG_PATH || spawnSync("sh", ["-c", "command -v ffmpeg"], { encoding: "utf8" }).stdout.trim();
  const bare = path.join(home, "ffmpeg");
  fs.writeFileSync(bare, `#!/bin/sh\nfor arg do\n  if [ "$arg" = libopus ]; then echo "Unknown encoder 'libopus'" >&2; exit 1; fi\ndone\nexec '${real}' "$@"\n`, { mode: 0o755 });
  const env = { ...process.env, FFMPEG_PATH: bare };
  refused(withParams({ video: "demo.webm" }, { cwd: home, env }), 1, /this ffmpeg has no Opus encoder/);
  assert.deepEqual(fs.readdirSync(home).sort(), ["demo.webm", "ffmpeg", "steps.json"]);
  assert.match(ok(withParams({ video: "demo.webm", look: true }, { cwd: home, env })), /^Saved in easysfxkit-demo\.look\n/);
});
