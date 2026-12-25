"use strict";

// The words and the numbers of a call: the kinds of moment, the sounds `add`
// names, and how its texts, `skip` and `kinds` read. Nothing here opens a file:
// build() reads every call through these before any work (kit lessons 7.66).

const { ArgumentError } = require("./errors");
const { cut, cutJson } = require("./params");
const { frameTime, micro, MOST, PICTURES_MOST } = require("./probe");

// The kinds a call names, each with the `kind` its moments have in a list.
const KINDS = new Map([["clicks", "click"], ["keys", "keys"], ["scrolls", "scroll"], ["slides", "slide"], ["cuts", "cut"], ["popups", "popup"]]);
// The kinds that sound where a call names none.
const ALONE = ["clicks", "keys"];

// The sounds `add` names: the kind its moment has, the sound it plays where
// the word says which (a key plays on the call's keyboard), the key it is, and
// whether it takes a stretch of time.
const WORDS = new Map([
  ["click", { kind: "click", sound: "click" }],
  ["tap", { kind: "click", sound: "tap" }],
  ["key", { kind: "keys", key: "letter" }],
  ["space", { kind: "keys", key: "space" }],
  ["enter", { kind: "keys", key: "enter" }],
  ["keys", { kind: "keys", key: "letter", stretch: "needed" }],
  ["whoosh-in", { kind: "cut", sound: "whoosh-in" }],
  ["slide", { kind: "slide", sound: "slide", stretch: "may" }],
  ["pop", { kind: "popup", sound: "pop" }],
]);

// The bounds of a call and of a run.
const ADD_MOST = 500;
const ADD_LONG = 200;
const SKIP_MOST = 2000;
// As text: that many numbers of up to nine characters with a comma and a space.
const SKIP_LONG = 11 * SKIP_MOST;
const SOUNDS_MOST = 5000;
// The most keys a second of one stretch: past it the sounds run into one noise.
const FASTEST = 20;

const EXAMPLES = '"12.3 click", "1:05.5 whoosh-in", "375f pop", "12.3-13.1 slide" or "12.3-14.1 keys 18"';

// A time as `add` gives it: { seconds } from "12.3", "12.3s" or "1:05.5", or
// { frames } from "375f", or null.
function timeOf(text) {
  let m;
  if ((m = /^(\d{1,7}(?:\.\d{1,9})?)f$/i.exec(text))) return { frames: Number(m[1]) };
  if ((m = /^(\d{1,7}(?:\.\d{1,9})?)s?$/i.exec(text))) return { seconds: Number(m[1]) };
  if ((m = /^(\d{1,3}):(\d{1,2}(?:\.\d{1,9})?)$/.exec(text))) return { seconds: Number(m[1]) * 60 + Number(m[2]) };
  return null;
}

// Refuses a time no video a run takes can have, before the video is opened. A video
// of a little over ten minutes is still taken (taken() in probe.js), so the bound is
// a second past them, and of frames the most pictures a run reads.
function within(label, time) {
  if (time.seconds >= MOST + 1) throw new ArgumentError(`${label} is at ${time.seconds} s, and easysfxkit takes videos of ${MOST / 60} minutes at most`);
  if (time.frames >= PICTURES_MOST) throw new ArgumentError(`${label} is at frame ${time.frames}, and easysfxkit takes videos of ${MOST / 60} minutes at most, 240 pictures a second`);
}

// One text of `add` as an Added (see the contract), `at` its place from 1. A
// whole number alone switches that moment of the list on.
function parseAdd(value, at) {
  const label = `--add, item ${at},`;
  if (Number.isSafeInteger(value) && value > 0 && value < 1e5) return { at, n: value };
  if (typeof value !== "string") throw new ArgumentError(`${label} takes a text such as ${EXAMPLES}, not ${cutJson(value, 60)}`);
  if (value.length > ADD_LONG) throw new ArgumentError(`${label} is ${value.length} characters long, and takes ${ADD_LONG} at most: ${cut(value)}`);
  const parts = value.trim().split(/\s+/);
  if (parts.length === 1 && /^[1-9]\d{0,4}$/.test(parts[0])) return { at, n: Number(parts[0]) };
  const [span, word, count, more] = parts;
  const [from, to, extra] = span.split("-");
  const start = timeOf(from);
  const end = to === undefined ? null : timeOf(to);
  if (!start || (to !== undefined && !end) || extra !== undefined) throw new ArgumentError(`${label} takes a time and a sound, such as ${EXAMPLES}, or the number of a moment, such as "14", not ${cutJson(value, 60)}`);
  if (word === undefined) throw new ArgumentError(`${label} names no sound for its time: give one of ${[...WORDS.keys()].join(", ")} after it, as in ${EXAMPLES}`);
  const sound = WORDS.get(word.toLowerCase());
  if (!sound) throw new ArgumentError(`${label} takes one of ${[...WORDS.keys()].join(", ")} as its sound, not ${cut(word)}`);
  const name = word.toLowerCase();
  if (end && !sound.stretch) throw new ArgumentError(`${label} gives a stretch of time, which only slide and keys take: give ${name} one time`);
  if (!end && sound.stretch === "needed") throw new ArgumentError(`${label} gives keys one time: give the stretch they are typed in and how many they are, as in "12.3-14.1 keys 18", or key for a single one`);
  if (sound.stretch === "needed") {
    if (count === undefined || more !== undefined || !/^[1-9]\d{0,2}$/.test(count)) throw new ArgumentError(`${label} takes how many keys are typed after the word keys, 1 to 999, as in "12.3-14.1 keys 18"`);
  } else if (count !== undefined) throw new ArgumentError(`${label} has more than a time and a sound: ${cutJson(value, 60)}`);
  for (const time of end ? [start, end] : [start]) within(label, time);
  const added = { at, from: start, to: end, word: name, count: sound.stretch === "needed" ? Number(count) : null };
  if (end && (start.seconds === undefined) === (end.seconds === undefined)) stretched(added, start.seconds ?? start.frames, end.seconds ?? end.frames, start.seconds === undefined ? null : end.seconds - start.seconds);
  return added;
}

// The rules of a stretch, as soon as both its ends are known: `long` is its
// length in seconds, or null while its frames have no rate.
function stretched(added, from, to, long) {
  const label = `--add, item ${added.at},`;
  if (!(to > from)) throw new ArgumentError(`${label} ends its stretch where it starts, or before`);
  if (long !== null && added.count !== null && added.count > Math.ceil(long * FASTEST - 1e-6)) throw new ArgumentError(`${label} puts ${added.count} keys in ${Number(long.toFixed(3))} s, and easysfxkit takes at most ${FASTEST} a second`);
}

// A time of a call in seconds of the video a probe tells of. Refused where frames
// are counted in a video whose rate does not hold steady.
function secondsOf(label, time, info) {
  if (time.frames !== undefined && !info.steady) throw new ArgumentError(`${label} counts frames, and this video has no steady frame rate, so a number of a frame names no one moment of it: give the time in seconds`);
  return Math.round((time.frames === undefined ? time.seconds : frameTime(info, time.frames)) * 1e6) / 1e6;
}
const past = (label, t, info) => new ArgumentError(`${label} is at ${Number(t.toFixed(3))} s, and the video ends at ${Number(info.seconds.toFixed(3))} s`);

// Where an Added lies in the video: { from, to } in seconds from the first
// picture, `to` null without a stretch. Refused where a time is past the
// picture's end.
function placeOf(added, info) {
  const label = `--add, item ${added.at},`;
  const seconds = (time) => {
    if (time === null) return null;
    const t = secondsOf(label, time, info);
    if (t >= info.seconds) throw past(label, t, info);
    return t;
  };
  const from = seconds(added.from);
  const to = seconds(added.to);
  if (to !== null) stretched(added, from, to, to - from);
  return { from, to };
}

// `skip` as [{ n, letter }], `letter` null for a whole moment and a place from
// 1 for one letter of a run: "7, 21, 11.3". A JSON number is a whole one: 11.30
// as a number would be 11.3, another letter.
function parseSkip(value) {
  const wrong = (item) => new ArgumentError(`--skip takes numbers of moments with commas between them, and a letter of a run as 11.3, for example "7, 21, 11.3", not ${cutJson(item, 60)}`);
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) throw new ArgumentError(`--skip takes a letter of a run as text, for example "11.3", as a number would lose a last 0`);
    value = String(value);
  }
  if (value.length > SKIP_LONG) throw new ArgumentError(`--skip takes at most ${SKIP_MOST} numbers, and was given ${value.length} characters`);
  const items = value.split(",").map((item) => item.trim());
  if (items.length > SKIP_MOST) throw new ArgumentError(`--skip takes at most ${SKIP_MOST} numbers, and was given ${items.length}`);
  return items.map((item) => {
    const m = /^([1-9]\d{0,4})(?:\.([1-9]\d{0,2}))?$/.exec(item);
    if (!m) throw wrong(item);
    return { n: Number(m[1]), letter: m[2] === undefined ? null : Number(m[2]) };
  });
}

// `kinds` as the `kind`s of the moments that sound, none for "none": from a text
// with commas between them, or from a list of texts, as this kit prints it.
const KINDS_LONG = 200;
function parseKinds(value) {
  const all = [...KINDS.keys()].join(", ");
  const wrong = (item) => new ArgumentError(`--kinds takes some of ${all}, as a list or with commas between them, or none, not ${typeof item === "string" ? cut(item) : cutJson(item)}`);
  const texts = Array.isArray(value) ? value : [value];
  if (!texts.length || texts.length > KINDS_LONG) throw wrong(value);
  for (const text of texts) if (typeof text !== "string") throw wrong(text);
  if (texts.reduce((sum, text) => sum + text.length, 0) > KINDS_LONG) throw wrong(value);
  const names = texts.flatMap((text) => text.split(",")).map((name) => name.trim().toLowerCase());
  if (names.length === 1 && names[0] === "none") return [];
  if (names.includes("none")) throw new ArgumentError(`--kinds takes none alone, or some of ${all}`);
  for (const name of names) if (!KINDS.has(name)) throw wrong(name || value);
  return [...new Set(names)].map((name) => KINDS.get(name));
}

// `look`: true for the whole video, or its stretches as [{ from, to }], times as in
// `add`, from a text or a list of them. One time alone, { at }, is a stretch around it.
// So many that a look, which has 48 pictures, shows four of each at the least: with one
// of each what happens in none of them would be seen.
const LOOK_MOST = 12;
const LOOK_LONG = 2000;
const [LEAD, TRAIL] = [0.3, 0.2];
function parseLook(value) {
  if (value === true) return true;
  const wrong = (item) => new ArgumentError(`--look takes true for the whole video, or stretches of time with commas between them, such as "12.3-14, 20-21.5", not ${cutJson(item, 60)}`);
  const texts = Array.isArray(value) ? value : [value];
  if (!texts.length) throw wrong(value);
  for (const text of texts) if (typeof text !== "string") throw wrong(text);
  const long = texts.reduce((sum, text) => sum + text.length, 0);
  if (long > LOOK_LONG) throw new ArgumentError(`--look takes at most ${LOOK_MOST} stretches of time, and was given ${long} characters`);
  const items = texts.flatMap((text) => text.split(",")).map((item) => item.trim());
  if (items.length > LOOK_MOST) throw new ArgumentError(`--look takes at most ${LOOK_MOST} stretches of time, as it has 48 pictures for all of them, and was given ${items.length}: look at the others in a second look`);
  return items.map((item) => {
    const [from, to, more] = item.split("-").map((time) => timeOf(time.trim()));
    if (!from || to === null || more !== undefined) throw wrong(item);
    // Its end alone may lie past any video, as a stretch stops at the video's own end.
    within("--look", from);
    if (to === undefined) return { at: from };
    if ((from.frames === undefined) === (to.frames === undefined) && !((to.seconds ?? to.frames) > (from.seconds ?? from.frames))) throw new ArgumentError(`--look ends a stretch where it starts, or before: ${cutJson(item, 60)}`);
    return { from, to };
  });
}

// The stretches of a look in seconds, in order and apart: those that touch are one,
// and one that goes on past the video's end stops there.
function stretchesOf(look, info) {
  if (look === true) return [{ from: 0, to: info.seconds }];
  const spans = look.map((one) => {
    if (one.at) {
      const at = secondsOf("--look", one.at, info);
      if (at >= info.seconds) throw past("--look", at, info);
      return { from: micro(Math.max(0, at - LEAD)), to: micro(Math.min(at + TRAIL, info.seconds)) };
    }
    const [from, to] = [one.from, one.to].map((time) => secondsOf("--look", time, info));
    if (from >= info.seconds) throw past("--look", from, info);
    if (!(to > from)) throw new ArgumentError(`--look ends a stretch where it starts, or before, at ${Number(from.toFixed(3))} s`);
    return { from, to: Math.min(to, info.seconds) };
  });
  const joined = [];
  for (const span of spans.sort((a, b) => a.from - b.from)) {
    const last = joined[joined.length - 1];
    if (last && span.from <= last.to) last.to = Math.max(last.to, span.to);
    else joined.push(span);
  }
  return joined;
}

module.exports = { KINDS, ALONE, WORDS, ADD_MOST, SKIP_MOST, SOUNDS_MOST, FASTEST, LOOK_MOST, LEAD, TRAIL, parseAdd, parseSkip, parseKinds, parseLook, placeOf, stretchesOf };
