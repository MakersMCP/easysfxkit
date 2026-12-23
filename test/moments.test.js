"use strict";

// Which moments of a run sound (lib/moments.js): what kinds, skip and add make
// of a list, what wins over what, and that a number stays the same moment.

const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const { LIB, probed } = require("./helpers");
const { demo, stepsJson, gathered, refusal, loud, why, again } = require("./helpers-moments");
const { listOf } = require(path.join(LIB, "list"));

// The demo of helpers-moments.js: 1 scroll, 2 click, 3 cut, 4 click, 5 typing,
// 6 key, 7 click, 8 cut, 9 click, 10 click, 11 scroll.
const steps = () => ({ given: stepsJson() });
const of = async (params) => gathered(params, steps());
const numbered = (run) => Object.fromEntries(run.moments.map((m) => [m.n, m]));
const goOn = (run) => ({ given: again(listOf(run)) });

test("clicks and keys alone sound by themselves; kinds chooses among all; every moment keeps its number whatever sounds", async () => {
  const cases = [
    [{}, [2, 4, 6, 7, 9, 10]],
    [{ kinds: "clicks" }, [2, 4, 7, 9, 10]],
    [{ kinds: "scrolls,cuts" }, [1, 3, 8, 11]],
    [{ kinds: "clicks,keys,cuts" }, [2, 4, 6, 7, 8, 9, 10]],
    [{ skip: "7, 2" }, [4, 6, 9, 10]],
    [{ add: ["3"] }, [2, 3, 4, 6, 7, 9, 10]],
    [{ kinds: "none", add: ["1", "3 pop"] }, [1, 12]],
  ];
  const first = (await of({})).moments.map((m) => [m.n, m.kind, m.time, m.seed]);
  assert.deepEqual(first.map(([n]) => n), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  for (const [params, sounds] of cases) {
    const { moments } = await of(params);
    assert.deepEqual(loud(moments), sounds, JSON.stringify(params));
    assert.deepEqual(moments.slice(0, 11).map((m) => [m.n, m.kind, m.time, m.seed]), first, JSON.stringify(params));
  }
});

test("each silent moment says why, and the last word is the call's: skip over kinds, a number in add over all", async () => {
  assert.deepEqual(why((await of({})).moments), { 1: "kind", 3: "kind", 5: "typing", 8: "kind", 11: "kind" });
  assert.deepEqual(why((await of({ kinds: "keys,cuts,clicks", skip: "8,2" })).moments), { 1: "kind", 2: "skip", 5: "typing", 8: "skip", 11: "kind" });
  assert.deepEqual(why((await of({ kinds: "scrolls" })).moments), { 2: "kind", 3: "kind", 4: "kind", 5: "kind", 6: "kind", 7: "kind", 8: "kind", 9: "kind", 10: "kind" });
});

test("a cut less than 0.35 s after a click that sounds stays silent, but not after one that is silent, nor when its number is in add", async () => {
  const cuts = { kinds: "clicks,cuts" };
  // Cut 3 comes 0.2 s after click 2, cut 8 half a second after click 7.
  assert.deepEqual([why((await of(cuts)).moments)[3], why((await of(cuts)).moments)[8]], ["close", undefined]);
  assert.equal(why((await of({ kinds: "cuts" })).moments)[3], undefined);
  assert.equal(why((await of({ ...cuts, skip: "2" })).moments)[3], undefined);
  assert.equal(why((await of({ ...cuts, add: ["3"] })).moments)[3], undefined);
  assert.equal(why((await of({ kinds: "cuts", add: ["2"] })).moments)[3], "close");
  // A click of add's own counts, and add's own cut never gives way.
  const near = await of({ kinds: "cuts", add: ["17.2 click", "17.3 whoosh-in"] });
  assert.deepEqual([why(near.moments)[8], loud(near.moments)], ["close", [3, 12, 13]]);
  // 0.35 s is far enough, and a cut before its click is no answer to it.
  const at = async (time) => why((await of({ kinds: "cuts", add: [`${time} click`] })).moments)[3];
  assert.deepEqual([await at(5.816667), await at(5.816668), await at(6.166667), await at(6.17)], [undefined, "close", "close", undefined]);
});

test("what add brings is numbered after the last moment in the order of the call, with the sound, the length and the place its text says", async () => {
  const run = await of({ add: ["12.3 tap", "2 space", "3.5 enter", "375f pop", "4 slide", "4-4.8 slide", "0:05 whoosh-in", "6 key"] });
  const added = run.moments.slice(11);
  assert.deepEqual(added.map((m) => [m.n, m.kind, m.sound, m.time, m.frame, m.end ?? null]), [
    [12, "click", "tap", 12.3, 369, null], [13, "keys", "laptop", 2, 60, 2], [14, "keys", "laptop", 3.5, 105, 3.5], [15, "popup", "pop", 12.5, 375, null],
    [16, "slide", "slide", 4, 120, 4.34], [17, "slide", "slide", 4, 120, 4.8], [18, "cut", "whoosh-in", 5, 150, null], [19, "keys", "laptop", 6, 180, 6],
  ]);
  assert.deepEqual(added.filter((m) => m.keys).map((m) => m.keys[0].key), ["space", "enter", "letter"]);
  assert.ok(added.every((m) => m.from === "add" && m.play && m.sure === 1));
  // Two sounds on one frame have seeds of their own.
  assert.deepEqual([added[4].seed, added[5].seed], [1920, 1921]);
  // A slide near the end ends with the video.
  assert.equal((await of({ add: ["23.7 slide"] })).moments[11].end, 23.8);
});

test("a stretch of keys is one moment whose keys fall unevenly in it, the same for the same call; its number is one, and each key has its place in it", async () => {
  const typed = async (text) => (await of({ add: [text] })).moments[11];
  const m = await typed("12.3-14.1 keys 18");
  assert.deepEqual([m.kind, m.keys.length, m.time, m.end, m.keys[0].time, m.keys[17].time, m.seed, m.keys[0].seed], ["keys", 18, 12.3, 14.1, 12.3, 14.1, 5904, 5904]);
  assert.ok(m.keys.every((key) => key.key === "letter" && key.play));
  assert.equal(new Set(m.keys.map((key) => key.seed)).size, 18);
  assert.deepEqual(await typed("12.3-14.1 keys 18"), m);
  const one = await typed("12.3-14.1 keys 1");
  assert.deepEqual([one.keys.length, one.end, one.endFrame], [1, 12.3, 369]);
});

test("typing switched on by its number is spread over its stretch, and skip takes one key out of it in the same call or the next; its number brings the whole run back", async () => {
  const on = await of({ add: ["5"] });
  const run = numbered(on)[5];
  assert.deepEqual([run.play, run.keys.length, run.count, run.keys[0].time, run.keys[17].time], [true, 18, undefined, 13.95, 15.933333]);
  const silentKeys = (r, n = 5) => numbered(r)[n].keys.flatMap((key, i) => (key.play ? [] : [i + 1]));
  assert.deepEqual(silentKeys(await of({ add: ["5"], skip: "5.3, 5.18" })), [3, 18]);
  const less = await gathered({ skip: "5.3,6.1" }, goOn(on));
  assert.deepEqual([silentKeys(less), numbered(less)[6].play, numbered(less)[6].why], [[3], false, "skip"]);
  // Taking one key out changes none of the others.
  assert.deepEqual(numbered(less)[5].keys.filter((key) => key.play), run.keys.filter((key, i) => i !== 2));
  assert.deepEqual(silentKeys(await gathered({ add: ["5", "6"] }, goOn(less))), []);
});

test("a list of an earlier run plays what it says; kinds over it changes neither what was taken away by hand nor what add brought", async () => {
  const first = await of({ skip: "4", add: ["1", "20 pop"] });
  const plain = await gathered({}, goOn(first));
  assert.deepEqual([plain.source, plain.moments], ["list", first.moments]);
  const wide = await gathered({ kinds: "clicks,keys,cuts" }, goOn(first));
  assert.deepEqual(loud(wide.moments), [2, 6, 7, 8, 9, 10, 12]);
  assert.deepEqual([why(wide.moments)[4], why(wide.moments)[1], why(wide.moments)[3]], ["skip", "kind", "close"]);
  assert.deepEqual(loud((await gathered({ add: ["4", "2 click"], skip: "12" }, goOn(first))).moments), [1, 2, 4, 6, 7, 9, 10, 13]);
  // One cut switched on by hand right after a click stays on.
  const cut = await of({ add: ["3"] });
  assert.ok(loud((await gathered({ kinds: "clicks,cuts" }, goOn(cut))).moments).includes(3));
});

test("a maybe is silent, says so, and plays by its number", async () => {
  const list = again(listOf(await of({})));
  Object.assign(list.moments[8], { sure: 0.4, play: false, why: "maybe" });
  for (const kinds of [undefined, "clicks"]) assert.equal(why((await gathered(kinds ? { kinds } : {}, { given: list })).moments)[9], "maybe");
  assert.ok(loud((await gathered({ add: ["9"] }, { given: list })).moments).includes(9));
});

test("mouse and keyboard give one sound to the clicks and the keys of a list and of add, a list keeps its own without them, and keys that are added take its keyboard", async () => {
  const sounds = (run) => [...new Set(run.moments.filter((m) => ["click", "keys"].includes(m.kind)).map((m) => m.sound))].sort();
  const other = await of({ mouse: "tap", keyboard: "mechanical", add: ["5"] });
  assert.deepEqual(sounds(other), ["mechanical", "tap"]);
  const next = await gathered({ add: ["3 enter", "3 click", "4 tap"] }, goOn(other));
  assert.deepEqual(next.moments.slice(11).map((m) => m.sound), ["mechanical", "click", "tap"]);
  assert.deepEqual(sounds(await gathered({ mouse: "mouse", keyboard: "laptop" }, goOn(other))), ["click", "laptop"]);
  // A click of add is a finger's where mouse says so, the same as a tap, and a tap is
  // one whatever mouse says.
  const heard = async (add, mouse) => (await gathered({ add, ...(mouse ? { mouse } : {}) })).moments.map(({ sound, seed }) => [sound, seed]);
  assert.deepEqual(await heard(["3 click", "4 click"], "tap"), await heard(["3 tap", "4 tap"]));
  assert.deepEqual((await heard(["3 click", "4 tap"], "mouse")).map(([sound]) => sound), ["click", "tap"]);
});

test("a number that is not in the list, a key that is not in its run and a time past the end are refused, in words that say what there is", async () => {
  const said = (params, more) => refusal(params, { ...steps(), ...more });
  assert.equal(await said({ skip: "44" }), "--skip names moment 44, and the list has no such number: its 11 moments go from 1 to 11");
  assert.equal(await said({ add: ["2 click", "44"] }), "--add, item 2, names moment 44, and the list has no such number: its 11 moments go from 1 to 11");
  // What add brings has its number in the next run's list, not in this one.
  assert.match(await said({ add: ["2 click"], skip: "12" }), /^--skip names moment 12/);
  assert.equal(await said({ skip: "2.1" }), "--skip names letter 1 of moment 2, which is no run of keys: give 2 alone");
  assert.equal(await said({ skip: "5.19", add: ["5"] }), "--skip names letter 19 of moment 5, which has 18 keys");
  assert.equal(await said({ skip: "6.2" }), "--skip names letter 2 of moment 6, which has one key");
  assert.equal(await said({ skip: "5.3" }), "--skip names letter 3 of moment 5, whose letters have no times and are silent already");
  assert.equal(await said({ add: ["23.8 click"] }), "--add, item 1, is at 23.8 s, and the video ends at 23.8 s");
  assert.match(await refusal({ add: ["1 click", "7"] }), /^--add, item 2, names moment 7, and this call has no list of moments: give the moments\.json of the run whose sheet has that number as moments$/);
  assert.match(await refusal({ add: ["7"] }, { beside: "{" }), /this call has no list of moments \(The steps\.json beside the video was not used: it is no JSON\)/);
  const fast = stepsJson({ text: "x".repeat(60) });
  assert.match(await refusal({ add: ["5"] }, { given: fast }), /^--add, item 1, plays the 60 keys of moment 5 in 1\.98 s, and easysfxkit takes at most 20 a second$/);
});

test("a run holds 5,000 sounds, 5,000 moments, 10,000 keys and numbers of five digits, and is refused over each", async () => {
  const info = probed({ seconds: 600, fps: 10 });
  const add = (n, keys) => Array.from({ length: n }, (_, i) => `${i}-${i + 50} keys ${keys}`);
  const full = await gathered({ add: [...add(5, 999), "1-2 keys 5"] }, { info });
  assert.equal(full.moments.reduce((sum, m) => sum + m.keys.length, 0), 5000);
  assert.match(await refusal({ add: [...add(5, 999), "1-2 keys 6"] }, { info }), /^This run would lay 5001 sounds, and easysfxkit lays 5000 at most/);
  const list = (moments) => ({ given: { kit: "easysfxkit", version: 1, video: { picture: info.picture }, moments }, info });
  const many = Array.from({ length: 5000 }, (_, i) => ({ n: i + 1, kind: "click", time: i / 10, play: i < 10 }));
  assert.equal((await gathered({}, list(many))).moments.length, 5000);
  assert.match(await refusal({ add: ["1 click"] }, list(many)), /^This run would have 5001 moments/);
  assert.match(await refusal({ add: ["1 click"] }, list([{ n: 99999, kind: "click", time: 1 }])), /there is no number left after 99999/);
  const keys = [{ n: 1, kind: "keys", time: 0, play: false, keys: Array.from({ length: 10000 }, (_, i) => ({ time: i / 100 })) }];
  assert.equal((await gathered({ add: ["1 click"] }, list(keys))).moments.length, 2);
  assert.match(await refusal({ add: ["1 key"] }, list(keys)), /^This run would list 10001 keys, silent ones too/);
});

test("where add brings the same kind of sound within 0.1 s of one the list has, only the added one sounds, and a note says so", async () => {
  // The clicks of the demo are at 5.967, 13.8, 17, 18.033 and 19.533 s.
  const near = await gathered({ add: ["5.9 click", "13.85 tap", "17.2 click", "18.0 pop"] }, { given: stepsJson() });
  assert.deepEqual(why(near.moments), { 1: "kind", 2: "added", 3: "kind", 4: "added", 5: "typing", 8: "kind", 11: "kind" });
  assert.ok(near.notes.includes("Moments 2 and 4 of the list are silent, as add brings the same kind of sound at those times: only what add brings sounds there"), near.notes.join("\n"));
  // The next run has it so too, also with a kind asked for, and its number brings
  // it back.
  const list = again(listOf(near));
  assert.deepEqual([(await gathered({ kinds: "clicks" }, { given: list })).moments[1].why, (await gathered({ add: ["2"] }, { given: list })).moments[1].play], ["added", true]);
  // What add brought before gives way as well, and a number in the same call does not.
  const twice = await gathered({ add: ["5.9 click"] }, { given: list });
  assert.deepEqual(twice.moments.filter((m) => m.play && Math.abs(m.time - 5.9) < 0.2).map((m) => m.n), [16]);
  assert.ok(loud((await gathered({ add: ["2", "5.9 click"] }, { given: stepsJson() })).moments).includes(2));
  // Keys: those in the stretch that is brought, and a run that keeps some.
  const typed = await gathered({ add: ["5"] }, { given: stepsJson() });
  const [one] = typed.moments.filter((m) => m.n === 5);
  const half = await gathered({ add: [`${one.keys[0].time}-${one.keys[8].time} keys 9`] }, { given: again(listOf(typed)) });
  const left = half.moments.find((m) => m.n === 5).keys.map((key) => key.play);
  assert.deepEqual([left[0], left[8], left[17]], [false, false, true]);
  assert.match(half.notes.join("\n"), /Some keys of moment 5 of the list are silent, as add brings/);
  // Two sounds one call brings itself are what it asks for.
  assert.equal(loud((await gathered({ add: ["1 click", "1.05 click"] })).moments).length, 2);
});

test("one key that is brought is one more among letters that lie close, and takes the place of the one key it lies on alone", async () => {
  // 24 letters at 12 a second, and between the tenth and the eleventh one is missing.
  const times = Array.from({ length: 25 }, (_, i) => Math.round((2 + i / 12) * 1000) / 1000);
  const missed = times[10];
  const moments = [{ n: 1, kind: "keys", time: times[0], keys: times.filter((t) => t !== missed).map((time) => ({ time })) }];
  const given = { kit: "easysfxkit", version: 1, video: { picture: demo().picture }, moments };
  const playing = (run) => run.moments.filter((m) => m.play).flatMap((m) => m.keys.filter((key) => key.play).map(({ time }) => time)).sort((a, b) => a - b);
  for (const word of ["key", "space", "enter"]) {
    const run = await gathered({ add: [`${missed} ${word}`] }, { given });
    assert.deepEqual(playing(run), times, word);
    assert.ok(!run.notes.some((note) => /are silent/.test(note)), run.notes.join());
  }
  // On a letter, or two hundredths from it, that one gives way and no other.
  for (const off of [0, 0.019, -0.019]) {
    const at = Math.round((times[5] + off) * 1000) / 1000;
    const run = await gathered({ add: [`${at} enter`] }, { given });
    assert.deepEqual(playing(run), times.filter((t) => t !== missed && t !== times[5]).concat(at).sort((a, b) => a - b), String(off));
    assert.match(run.notes.join("\n"), /Some keys of moment 1 of the list are silent, as add brings/);
  }
  // A key that is all its moment has takes the moment with it.
  const alone = { ...given, moments: [{ n: 1, kind: "keys", time: 3, keys: [{ time: 3 }] }] };
  assert.deepEqual(why((await gathered({ add: ["3.01 key"] }, { given: alone })).moments), { 1: "added" });
  assert.equal(loud((await gathered({ add: ["3.05 key"] }, { given: alone })).moments).length, 2);
  // A run of keys stands for all in its stretch and a tenth of a second around it:
  // 7 for 9 here.
  const stretch = await gathered({ add: [`${times[2]}-${times[8]} keys 7`] }, { given });
  assert.equal(playing(stretch).length, 22);
});

test("a number in skip or add that changes nothing is said, and which moment the click of that number is", async () => {
  const notes = async (params) => (await gathered(params, { given: stepsJson() })).notes.filter((note) => /changed nothing/.test(note));
  assert.deepEqual(await notes({ skip: "3" }), ["Moment 3 is a cut and was silent already, so skip changed nothing there. A number counts every moment and not the clicks alone: click number 3 is moment 7"]);
  assert.deepEqual(await notes({ skip: "8" }), ["Moment 8 is a cut and was silent already, so skip changed nothing there"]);
  assert.deepEqual(await notes({ skip: "1, 8" }), ["Moments 1 and 8 were silent already, so skip changed nothing there. A number counts every moment and not the clicks alone: click number 1 is moment 2"]);
  assert.deepEqual(await notes({ add: ["2"] }), ["Moment 2 is a click and sounded already, so its number in add changed nothing there"]);
  for (const params of [{ skip: "2, 4, 4" }, { add: ["3", "5"] }, { skip: "5" }, { add: ["5"], skip: "5.3" }]) assert.deepEqual(await notes(params), [], JSON.stringify(params));
  const typed = again(listOf(await gathered({ add: ["5"], skip: "5.3" }, { given: stepsJson() })));
  const later = async (params) => (await gathered(params, { given: typed })).notes.filter((note) => /changed nothing/.test(note));
  assert.deepEqual(await later({ add: ["5"] }), []);
  assert.deepEqual(await later({ skip: "5.4" }), []);
  assert.deepEqual(await later({ skip: "5.3" }), ["Key 5.3 was silent already, so skip changed nothing there"]);
  assert.deepEqual(await later({ skip: "5.4, 5.4, 5.3" }), ["Key 5.3 was silent already, so skip changed nothing there"]);
});

test("the slides and scrolls of a run sound for 600 s together at most, as long as each is laid, and the refusal says how long they are", async () => {
  const info = probed({ seconds: 600, fps: 10 });
  const slides = (n, long) => Array.from({ length: n }, (_, i) => `${i}-${i + long} slide`);
  // A slide of 9 s sounds for 3.
  assert.equal((await gathered({ add: slides(200, 9) }, { info })).moments.length, 200);
  assert.equal(await refusal({ add: slides(201, 3) }, { info }), "This run would lay 201 slides and scrolls that sound for 603 s together, and easysfxkit lays 600 s of them at most: take some away with skip or by kinds, or give shorter ones");
  assert.equal((await gathered({ add: slides(500, 1) }, { info })).moments.length, 500);
  // Scrolls of a list count, and those that stay silent do not.
  const moments = Array.from({ length: 300 }, (_, i) => ({ n: i + 1, kind: "scroll", time: i, end: i + 2.5, play: i >= 60 }));
  const given = { kit: "easysfxkit", version: 1, video: { picture: info.picture }, moments };
  assert.equal((await gathered({}, { given, info })).moments.length, 300);
  assert.match(await refusal({ kinds: "scrolls", add: ["1.5 slide"] }, { given: { ...given, moments: moments.map((m) => ({ ...m, play: true })) }, info }), /^This run would lay 301 slides and scrolls that sound for 751 s together/);
});

test("a run says that typing waits, with a stretch and a number the next call takes, that kinds asks for what is not there, and that upright clicks may be taps, each only where it is true", async () => {
  const { notes } = await of({});
  assert.equal(notes.length, 2);
  assert.match(notes[1], /^Moment 5 is typing, 18 letters from 13\.95 to 15\.93 s, and is silent, as steps\.json has no time for a letter: /);
  const offers = [...notes[1].matchAll(/"add": (\[[^\]]*\])/g)].map(([, json]) => JSON.parse(json));
  assert.deepEqual(offers, [["13.95-15.53 keys 18"], ["5"]]);
  for (const add of offers) assert.equal((await of({ add })).moments.filter((m) => m.play && m.keys && m.keys.length === 18).length, 1);
  assert.ok(!(await of({ add: ["5"] })).notes.some((note) => /typing/.test(note)));
  assert.ok(!(await of({ kinds: "clicks" })).notes.some((note) => /typing/.test(note)));
  // Nor where keys that add gave play there already.
  assert.ok(!(await of({ add: offers[0] })).notes.some((note) => /typing/.test(note)));
  assert.ok((await of({ add: ["16-17 keys 5"] })).notes.some((note) => /typing/.test(note)));
  // More letters than a second takes: no offer that would be refused.
  const fast = await gathered({}, { given: stepsJson({ text: "x".repeat(60) }) });
  assert.match(fast.notes[1], /: look at it with "look": "13\.95-15\.95", and give the stretch in which the picture shows the letters typed, with the number of keys you see$/);
  // Just as many as fit, for which the hundredths are too coarse or the wait is needed.
  const tight = await gathered({}, { given: stepsJson({ text: "x".repeat(40) }) });
  const [, text] = /"add": \["([^"]*keys 40)"\]/.exec(tight.notes[1]);
  assert.equal((await gathered({ add: [text] }, { given: stepsJson({ text: "x".repeat(40) }) })).moments[11].keys.length, 40);
  const two = stepsJson();
  two.steps.push({ ...two.steps[4], startFrame: 640, endFrame: 700, pressedFrame: 645 });
  assert.match((await gathered({}, { given: two })).notes[1], /^Moments 5 and 13 are typing and are silent/);

  assert.deepEqual((await of({ kinds: "clicks,popups,slides" })).notes.slice(1), ["The list has no popups and no slides, which kinds asks for"]);
  const upright = (params, info = demo({ width: 1080, height: 1920 })) => gathered(params, { info }).then((run) => run.notes.join());
  assert.match(await upright({ add: ["1 click"] }), /^The picture is upright and its clicks sound like a mouse: if it shows a phone, "mouse": "tap" gives/);
  assert.equal(await upright({ add: ["1 tap", "2 key"] }), "");
  assert.equal(await upright({ add: ["1 click"], mouse: "mouse" }), "");
  assert.equal(await upright({ add: ["1 click"] }, demo()), "");
});
