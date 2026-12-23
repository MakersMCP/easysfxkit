"use strict";

// easyscreenshotkit's steps.json as moments (lib/steps.js): what each of its
// steps gives, whose video it is of, and how a file of another kind is refused.

const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const { LIB } = require("./helpers");
const { demo, stepsJson, step, pressed, gathered, refusal, loud, again } = require("./helpers-moments");
const { readSteps } = require(path.join(LIB, "steps"));

const read = (value, info = demo()) => readSteps(value, "steps.json", info);
const short = ({ moments }) => moments.map((m) => [m.kind, m.frame, ...(m.end === undefined ? [] : [m.endFrame])]);

test("each press, typing, key, scroll and new page of a demo is a moment at the frame its recorder gives, in the order of time, a press before what it brings", () => {
  assert.deepEqual(short(read(stepsJson())), [
    ["scroll", 30, 95], ["click", 179], ["cut", 185], ["click", 414], ["keys", 418, 478], ["keys", 480, 480], ["click", 510], ["cut", 525], ["click", 541], ["click", 586], ["scroll", 636, 713],
  ]);
  const { moments } = read(stepsJson());
  assert.deepEqual(moments[1], { kind: "click", time: 5.966667, frame: 179, sure: 1, from: "steps", by: "press", side: 0, play: true, why: null, sound: "click", seed: 2864 });
  assert.deepEqual(moments[4], { kind: "keys", time: 13.95, frame: 418, end: 15.933333, endFrame: 478, sure: 1, from: "steps", side: 0, play: false, why: "typing", sound: "laptop", seed: 6688, keys: [], count: 18 });
  assert.deepEqual(moments[5], { kind: "keys", time: 16, frame: 480, end: 16, endFrame: 480, sure: 1, from: "steps", side: 0, play: true, why: null, sound: "laptop", seed: 7680, keys: [{ time: 16, frame: 480, key: "enter", play: true, seed: 7680 }] });
  assert.deepEqual(moments[2], { kind: "cut", time: 6.166667, frame: 185, sure: 1, from: "steps", side: 0, play: false, why: "kind", sound: "whoosh-in", seed: 2960 });
  // A step that ends where the video does ends at its length, on its last picture.
  assert.deepEqual([moments[10].end, moments[10].endFrame, moments[10].sound], [23.8, 713, "slide"]);
  // How far to the side, from the pixel the pointer was on.
  assert.deepEqual(moments.filter((m) => m.kind === "click").map((m) => m.side), [0, -0.5, -0.16, 0, 1]);
});

test("a time is the one its picture has in the file, not its number over the rate", () => {
  const info = demo();
  info.times = info.times.map((t, i) => (i > 170 ? Math.round((t + 0.007) * 1e6) / 1e6 : t));
  assert.equal(read(stepsJson(), info).moments[1].time, 5.973667);
});

test("a typing step without a press starts with its step, and an empty line in a text counts as a letter; a key is a letter, a space or an enter and no more is told of it", () => {
  const value = stepsJson({ more: [step(12, "type", 640, 700, { text: "ab\ncd😀" })] });
  const typed = read(value).moments.filter((m) => m.kind === "keys" && !m.keys.length);
  assert.deepEqual(typed.map((m) => [m.frame, m.endFrame, m.count]), [[418, 478, 18], [640, 700, 6]]);
  const keys = ["Enter", "Meta+Enter", "Space", "Tab", "Meta+K", "Shift++", "q", undefined].map((key) => {
    const only = { ...stepsJson(), steps: [step(1, "key", 60, 75, { key })] };
    const { moments, notes } = read(only);
    assert.equal(notes.length, 1);
    return moments[0].keys[0].key;
  });
  assert.deepEqual(keys, ["enter", "enter", "space", "letter", "letter", "letter", "letter", "letter"]);
  assert.match(read(stepsJson()).notes[0], /^steps\.json has no press time for a key pressed by itself, so one key sits where its step starts, which is about right/);
  const none = stepsJson();
  none.steps = none.steps.filter((one) => one.action !== "key");
  assert.deepEqual(read(none).notes, []);
});

test("a steps.json belongs to the video whose size, rate and number of pictures it has; its presses decide nothing", async () => {
  const info = demo({ fps: 30000 / 1001 });
  assert.equal(short(read(stepsJson({ video: { fps: 29.97 } }), info)).length, 11);
  const told = async (video, params = {}) => refusal(params, { given: stepsJson({ video }) });
  assert.match(await told({ frames: 713 }), /^Cannot use \S*steps\.json: it is of another video, as its number of pictures is not this one's$/);
  assert.match(await told({ width: 1080, height: 1920 }), /as its size is not this one's$/);
  assert.match(await told({ fps: 30.002, frames: 1 }), /as its frame rate and its number of pictures are not this one's$/);
  assert.match(await told({ fps: "30" }), /frame rate|of another video/);
  // Nothing was clicked anywhere near what this video shows, and nobody can
  // tell: it is taken.
  const none = stepsJson();
  none.steps = [step(1, "click", 0, 30, pressed(3, 5))];
  assert.deepEqual(loud((await gathered({}, { given: none })).moments), [1]);
});

test("the steps.json beside the video that is of another one, or cannot be read, is a note and not a refusal; one the call names is refused; one that fits is used", async () => {
  const add = ["2 click"];
  const other = await gathered({ add }, { beside: stepsJson({ video: { frames: 9 } }) });
  assert.deepEqual([other.source, loud(other.moments), other.notes], [null, [1], ["The steps.json beside the video was not used: it is of another video, as its number of pictures is not this one's"]]);
  const cases = { "{": /not used: it is no JSON$/, "[]": /not used: it holds no JSON object$/, '{"kind": "shots"}': /not used: it is neither/ };
  for (const [text, said] of Object.entries(cases)) assert.match((await gathered({ add }, { beside: text })).notes[0], said);
  // The kit's own list under that name is no steps.json.
  const { moments, notes } = await gathered({ add }, { beside: { kit: "easysfxkit", version: 1, video: { picture: demo().picture }, moments: [] } });
  assert.deepEqual([loud(moments), notes], [[1], ["The steps.json beside the video was not used: it is no steps.json"]]);
  const used = await gathered({}, { beside: stepsJson() });
  assert.deepEqual([used.source, loud(used.moments)], ["steps", [2, 4, 6, 7, 9, 10]]);
});

test("a steps.json beside a video of another name says which video it was written for, once and only where it brings moments", async () => {
  const said = (notes) => notes.filter((note) => /was written for/.test(note));
  const of = async (video, beside) => said((await gathered({ video }, { beside })).notes);
  assert.deepEqual(await of("final.mp4", stepsJson()), ["The moments come from the steps.json beside the video, which was written for demo.mp4: this video has its size, frame rate and number of pictures"]);
  assert.deepEqual(await of("rec/demo.mp4", stepsJson()), []);
  assert.deepEqual(await of("final.mp4", { ...stepsJson(), steps: [], pages: [] }), []);
  assert.deepEqual(await of("final.mp4", stepsJson({ video: { file: 7 } })), []);
  // Its name is the list's own word, so no more than a line's worth of it is told.
  assert.ok((await of("final.mp4", stepsJson({ video: { file: "x".repeat(5000) } })))[0].length < 250);
  // One given as `moments` was named by the call.
  assert.deepEqual(said((await gathered({ video: "final.mp4" }, { given: stepsJson() })).notes), []);
});

test("a file of another kind or version, or with what its recorder does not write, is refused by the place of what is wrong, and nothing it holds is quoted", async () => {
  const SECRET = "hunter2-secret";
  const wrong = async (change) => {
    const value = again(stepsJson({ text: SECRET }));
    change(value);
    const said = await refusal({}, { given: value });
    assert.match(said, /^Cannot use \S*steps\.json: /);
    assert.doesNotMatch(said, /hunter2|secret|987654|NaN|undefined|null/);
    return said.replace(/^Cannot use \S*steps\.json: /, "");
  };
  assert.equal(await wrong((v) => (v.kind = SECRET)), "it is not of a demo: easysfxkit reads the steps.json easyscreenshotkit writes beside its demo.mp4");
  assert.equal(await wrong((v) => (v.version = 987654)), "it has another version than 1, the one this easysfxkit reads");
  assert.match(await wrong((v) => (v.video = SECRET)), /^it is neither the moments\.json of an earlier run of easysfxkit nor the steps\.json/);
  assert.match(await wrong((v) => (v.steps = SECRET)), /^it is neither/);
  assert.equal(await wrong((v) => (v.pages = SECRET)), "its pages are no list");
  assert.equal(await wrong((v) => (v.pages[1] = SECRET)), "page 2 is no page of a demo");
  assert.equal(await wrong((v) => (v.pages[1].startFrame = 987654)), "page 2 has a startFrame that is no frame of the video");
  assert.equal(await wrong((v) => (v.steps[2] = SECRET)), "step 3 is no step of a demo");
  for (const value of [987654, -1, 1.5, SECRET, null, 714]) assert.equal(await wrong((v) => (v.steps[2].pressedFrame = value)), "step 3 has a pressedFrame that is no frame of the video");
  assert.equal(await wrong((v) => (v.steps[1].endFrame = 715)), "step 2 has an endFrame that is no frame of the video");
  for (const at of [undefined, SECRET, [SECRET, 1]]) assert.equal(await wrong((v) => (v.steps[2].at = at)), "step 3 was pressed and does not say where");
  for (const text of [undefined, "", 987654, "x".repeat(1000)]) assert.equal(await wrong((v) => (v.steps[4].text = text)), "step 5 types, and does not say a text its recorder could have typed");
  assert.match(await refusal({}, { given: { ...stepsJson(), steps: Array.from({ length: 5001 }, (_, i) => step(i + 1, "scroll", 1, 2)) } }), /^This run would have 5003 moments, and easysfxkit takes 5000 at most$/);
});
