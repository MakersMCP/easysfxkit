"use strict";

// The kit's own moments.json (lib/list.js): what a run writes reads back as the
// same moments, a copy a person changed does what it says, and what no moment
// can be is refused by its place.

const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const { LIB } = require("./helpers");
const { demo, stepsJson, gathered, refusal, loud, why, again } = require("./helpers-moments");
const { listOf, readList, spread, seeds } = require(path.join(LIB, "list"));
const { BYTES } = require(path.join(LIB, "json"));
const VERSION = require(path.join(LIB, "version"));

const info = demo();
// The list a run of that call writes.
const written = async (params = {}) => again(listOf(await gathered(params, { given: stepsJson() })));
const read = (list) => readList(list, "moments.json", info);
// A list of a few moments written by hand, each with only what is needed.
const byHand = (...moments) => ({ kit: "easysfxkit", version: 1, video: { picture: info.picture }, moments });
const no = (list) => {
  try {
    read(list);
  } catch (err) {
    assert.equal(err.exitCode, 2, err.stack);
    return err.message;
  }
  return "taken";
};

test("a list says whose video it is by its picture, in the shape every list has, and reads back as the same moments, once and twice", async () => {
  const run = await gathered({ add: ["5", "12.3-14.1 slide", "3 enter", "20-21 keys 12"], skip: "2, 5.3", kinds: "clicks,keys,cuts", keyboard: "mechanical" }, { given: stepsJson() });
  const list = again(listOf(run));
  assert.deepEqual({ ...list, moments: 0 }, { kit: "easysfxkit", version: 1, made: VERSION, video: { file: "demo.mp4", width: 1920, height: 1080, fps: 30, frames: 714, picture: "0".repeat(64) }, moments: 0 });
  const back = read(list);
  assert.deepEqual(back, run.moments);
  assert.deepEqual(read(again(listOf({ ...run, moments: back }))), run.moments);
  // What record() of out.js adds to it is of no concern to a reader.
  assert.deepEqual(read({ ...list, sizes: { "video.mp4": 3 }, sha256: { "video.mp4": "ab" } }), run.moments);
  assert.deepEqual(Object.keys(back[1]), ["n", "kind", "time", "frame", "sure", "from", "by", "side", "play", "why", "sound", "seed"]);
  const off = await written();
  assert.deepEqual(Object.keys(off.moments[4]), ["n", "kind", "time", "frame", "end", "endFrame", "sure", "from", "side", "play", "why", "sound", "seed", "keys", "count"]);
});

test("a list fits every video with the same picture, whatever its name and its sound, and no other", async () => {
  const list = await written();
  assert.equal(readList(list, "moments.json", { ...info, name: "with-music.mp4", sound: "aac", channels: 2 }).length, 11);
  assert.match(no({ ...list, video: { ...list.video, picture: "1".repeat(64) } }), /^Cannot use moments\.json: it was made for another video than demo\.mp4, as their pictures are not the same/);
  assert.match(no({ ...list, video: 3 }), /does not say which video it is for$/);
});

test("a moment a hand wrote needs a number, a kind and a time; the rest is filled in, and it plays", () => {
  const moments = read(byHand({ n: 30, kind: "keys", time: 12.3 }, { n: 4, kind: "click", time: 1 }, { n: 5, kind: "popup", time: 1 }, { n: 6, kind: "slide", time: 2, end: 2.5 }, { n: 7, kind: "cut", time: 3, sure: 0.3 }, { n: 8, kind: "keys", time: 5, end: 6, count: 9 }));
  assert.deepEqual(moments.map((m) => m.n), [4, 5, 6, 7, 8, 30]);
  assert.deepEqual(moments[0], { n: 4, kind: "click", time: 1, frame: 30, sure: 1, from: "list", by: "press", side: 0, play: true, why: null, sound: "click", seed: 480 });
  assert.deepEqual([moments[1].sound, moments[1].seed], ["pop", 481]);
  assert.deepEqual([moments[2].endFrame, moments[2].sound], [75, "slide"]);
  assert.deepEqual([moments[3].play, moments[3].why], [false, "maybe"]);
  assert.deepEqual([moments[4].keys.length, moments[4].keys[0].time, moments[4].keys[8].time, moments[4].count], [9, 5, 6, undefined]);
  assert.deepEqual(moments[5].keys, [{ time: 12.3, frame: 369, key: "letter", play: true, seed: 5904 }]);
});

test("every edit does what it says: a moment moved by its time, silenced, given a sound, taken out; typing switched on in the file is typed out; a run whose keys are all silent is silent", async () => {
  const list = await written({ add: ["20-21 keys 3"] });
  const at = (n) => list.moments.find((m) => m.n === n);
  at(2).time = 6.5;
  at(4).play = false;
  at(7).sound = "tap";
  at(5).play = true;
  Object.assign(at(3), { play: true });
  for (const key of at(12).keys) key.play = false;
  list.moments = list.moments.filter((m) => m.n !== 9);
  const run = await gathered({}, { given: list });
  const now = Object.fromEntries(run.moments.map((m) => [m.n, m]));
  assert.deepEqual([now[2].time, now[2].frame, now[2].seed], [6.5, 195, 2864]);
  assert.deepEqual([now[4].play, now[4].why, now[7].sound, now[3].why, now[9]], [false, "list", "tap", null, undefined]);
  assert.deepEqual([now[5].play, now[5].keys.length, now[5].count], [true, 18, undefined]);
  assert.deepEqual([now[12].play, now[12].why], [false, "skip"]);
  assert.deepEqual(run.notes, ["In moments.json the frame of moment 2 is not the one at its time: the time counts, and the frame was set by it"]);
  assert.deepEqual(loud(run.moments), [2, 3, 5, 6, 7, 10]);
});

test("typing that runs to the end of the video is typed out on its last picture at the latest, and the list of it reads back", () => {
  const [m] = read(byHand({ n: 1, kind: "keys", time: 23, end: 23.8, count: 6, play: true }));
  assert.ok(m.end < info.seconds && m.keys[5].time === m.end && m.endFrame === 713);
  assert.deepEqual(read(again(listOf({ info, moments: [m] }))), [m]);
});

test("keys fall in a stretch by their seed: first at the start, last at the end, in order, none nearer than 45 ms, the gaps uneven and others for another seed", () => {
  for (const [count, from, to] of [[2, 1, 1.05], [18, 12.3, 14.1], [40, 3, 5], [999, 0, 60]]) {
    const times = spread(count, from, to, 5904);
    assert.deepEqual([times.length, times[0], times[count - 1]], [count, from, to]);
    const gaps = times.slice(1).map((t, i) => t - times[i]);
    assert.ok(Math.min(...gaps) >= 0.045 - 2e-6, String(Math.min(...gaps)));
    if (count > 2) assert.ok(Math.max(...gaps) > 1.05 * Math.min(...gaps));
  }
  assert.deepEqual(spread(18, 12.3, 14.1, 5904), spread(18, 12.3, 14.1, 5904));
  assert.notDeepEqual(spread(18, 12.3, 14.1, 5904), spread(18, 12.3, 14.1, 5905));
  // More than there is room for stay in order.
  const tight = spread(9, 1, 1.1, 1);
  assert.ok(tight.every((t, i) => !i || t > tight[i - 1]));
});

test("a seed is 16 times the frame and a count, and one the list has is never given again", () => {
  const next = seeds([160, 162]);
  assert.deepEqual([next(10), next(10), next(10), next(11)], [161, 163, 164, 176]);
});

test("a run of keys is moved by the times of its keys alone: its own time, end and frames follow them, and a note says so", async () => {
  const list = await written({ add: ["10-11 keys 5"] });
  const run = list.moments.find((m) => m.n === 12);
  for (const key of run.keys) key.time += 2;
  const moved = await gathered({}, { given: list });
  const now = moved.moments.find((m) => m.n === 12);
  assert.deepEqual([now.time, now.frame, now.end, now.endFrame, now.keys[0].frame], [12, 360, 13, 390, 360]);
  const about = (notes) => notes.filter((note) => /first and last key/.test(note));
  assert.deepEqual(about(moved.notes), ["In moments.json moment 12 has its time or its end elsewhere than its first and last key: the keys count, and it was set by them"]);
  // Its list reads back with nothing more to say, and an end past the video that is
  // no key's end is none.
  const listed = again(listOf({ info: demo(), moments: moved.moments }));
  assert.deepEqual(about((await gathered({}, { given: listed })).notes), []);
  assert.equal(readList(byHand({ n: 1, kind: "keys", time: 5, end: 3, keys: [{ time: 1 }, { time: 2 }] }), "moments.json", demo())[0].end, 2);
});

test("what no moment can be is refused by its number and member, or its place where it has no number, and nothing it holds is quoted", () => {
  const click = { n: 7, kind: "click", time: 1 };
  const keys = { n: 8, kind: "keys", time: 1, keys: [{ time: 1 }, { time: 2 }] };
  const secret = "hunter2-secret";
  const says = (moment, pattern) => {
    const said = no(byHand({ n: 1, kind: "click", time: 0 }, moment));
    assert.match(said, pattern);
    assert.doesNotMatch(said, /hunter2|987654321/);
  };
  says(secret, /: entry 2 of its moments is no JSON object$/);
  says({ kind: "click", time: 1 }, /: entry 2 of its moments has no n$/);
  says({ ...click, n: secret }, /: entry 2 of its moments has an n that is not a whole number from 1 to 99999$/);
  says({ n: 7, time: 1 }, /: moment 7 has no kind$/);
  says({ n: 7, kind: "click" }, /: moment 7 has no time$/);
  says({ ...click, paly: secret }, /: moment 7 has a member this version does not know: it takes n, kind, time, /);
  says({ ...click, kind: secret }, /: moment 7 has a kind that is not one of click, keys, scroll, slide, cut, popup$/);
  for (const time of [secret, -1, null, "1"]) says({ ...click, time }, /: moment 7 has a time that is not a number of seconds from the first picture$/);
  says({ ...click, time: 987654321 }, /: moment 7 is past the end of the video$/);
  says({ ...click, time: 23.8 }, /: moment 7 is past the end of the video$/);
  says({ ...click, end: 2 }, /: moment 7 has an end, which only keys, scroll and slide have$/);
  says({ n: 7, kind: "slide", time: 2, end: 1 }, /: moment 7 ends before it starts$/);
  says({ n: 7, kind: "slide", time: 2, end: 24 }, /: moment 7 ends past the end of the video$/);
  says({ n: 7, kind: "slide", time: 2, by: "press" }, /: moment 7 has a by, which only a click has$/);
  says({ ...click, keys: [] }, /: moment 7 has keys, which only a moment of the kind keys has$/);
  says({ ...click, count: 3 }, /: moment 7 has keys, which/);
  says({ ...click, sound: secret }, /: moment 7 has a sound its kind does not take: click or tap$/);
  says({ ...keys, sound: "click" }, /: moment 8 has a sound its kind does not take: laptop or mechanical$/);
  for (const [name, value] of Object.entries({ sure: 2, side: -3, play: "yes", why: secret, from: secret, by: secret, seed: 1.5, frame: -1 })) says({ ...click, [name]: value }, new RegExp(`: moment 7 has a ${name} that is not `));
  says({ ...keys, keys: [{ time: 1 }, secret] }, /: key 2 of moment 8 is no JSON object$/);
  says({ ...keys, keys: [{ time: 1 }, { time: 2, key: "p" }] }, /: key 2 of moment 8 has a key that is not one of letter, space, enter$/);
  says({ ...keys, keys: [{ time: 1 }, { time: 0.5 }] }, /: key 2 of moment 8 comes before the key in front of it$/);
  says({ ...keys, keys: [{ time: 1 }, { time: 25 }] }, /: key 2 of moment 8 is past the end of the video$/);
  says({ n: 8, kind: "keys", time: 1, end: 1.2, count: 30, play: true }, /: moment 8 is to play 30 keys in 0\.2 s, and easysfxkit takes at most 20 a second$/);
  says({ ...click, n: 1 }, /: it has two moments with the number 1$/);
  assert.match(no({ kit: "easysfxkit", version: 2, video: {}, moments: [] }), /another version than 1/);
  assert.match(no({ ...byHand(), moments: secret }), /it has no list of moments$/);
  assert.match(no(byHand(...Array.from({ length: 5001 }, (_, i) => ({ n: i + 1, kind: "click", time: 1 })))), /it has 5001 moments, and easysfxkit takes 5000 at most$/);
  assert.match(no(byHand({ n: 1, kind: "keys", time: 0, play: false, keys: Array.from({ length: 10001 }, (_, i) => ({ time: i / 1000 })) })), /it has more than 10000 keys$/);
});

test("the largest list a run writes is one the next run reads, by its size", () => {
  const key = { time: 599.123456, frame: 35947, key: "letter", play: false, seed: 575152 };
  const moment = { n: 99999, kind: "keys", time: 599.123456, frame: 35947, end: 599.123456, endFrame: 35947, sure: 0.61, from: "picture", side: -0.66, play: false, why: "typing", sound: "mechanical", seed: 575152, keys: [key] };
  const list = listOf({ info, moments: Array.from({ length: 5000 }, (_, i) => (i ? moment : { ...moment, keys: Array(5000).fill(key) })) });
  const size = Buffer.byteLength(JSON.stringify(list, null, 2));
  assert.ok(size < BYTES, `${size} bytes`);
});

test("a list that is no list is refused before it is read as one", async () => {
  assert.match(await refusal({}, { given: { moments: [] }, name: "x.json" }), /^Cannot use \S*x\.json: it is neither the moments\.json of an earlier run of easysfxkit nor the steps\.json of an easyscreenshotkit demo$/);
  assert.match(await refusal({}, { given: { kit: "musicfit", steps: [], video: null } }), /it is neither/);
  assert.deepEqual(why((await gathered({ kinds: "none", add: ["1 click"] }, { given: await written() })).moments)[2], "kind");
});
