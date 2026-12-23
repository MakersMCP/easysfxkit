"use strict";

// The moments of a run: from the list given or the steps.json beside the video,
// and what the call's own kinds, skip and add make of it. Of what a list says
// and what the call says, the call wins: skip over kinds, and a number in add
// over both.

const path = require("node:path");
const { where } = require("./audio");
const { ArgumentError } = require("./errors");
const { readJson } = require("./json");
const { readList, moment, typeOut, roomFor, seeds, fits, quiet, unusable, isObject, SOUNDS, SURE, MOMENTS_MOST, LETTERS_MOST, NUMBER_MOST } = require("./list");
const { cut } = require("./params");
const { frameNumber, micro } = require("./probe");
const { readSteps } = require("./steps");
const { KINDS, ALONE, WORDS, SOUNDS_MOST, FASTEST, LOOK_MOST, placeOf } = require("./words");

// A cut this soon after a click that sounds is what the click did: one event,
// one sound.
const CLOSE = 0.35;
// How long a slide is that `add` gives one time.
const SLIDE = 0.34;
// How long one sounds, in seconds, whatever the move takes, and how long all of a
// run's together may: to make a second of one takes about as long as ten clicks.
const SOUNDING = [0.2, 3];
const SLIDES_MOST = 600;
const slides = (m) => m.sound === "slide";
const lasts = (m) => Math.min(SOUNDING[1], Math.max(SOUNDING[0], m.end > m.time ? m.end - m.time : SLIDE));

const count = (n, one, many = `${one}s`) => (n === 1 ? `one ${one}` : `${n} ${many}`);
const secs = (t) => Number(t.toFixed(2));
const kindName = (kind) => [...KINDS].find(([, k]) => k === kind)[0];

// The list a file holds, told by what is in it: { moments, notes, source }.
// `said` is the file as a refusal names it.
function listed(file, said, info) {
  const name = path.basename(said);
  const value = readJson(said, where(file));
  if (value.kit === "easysfxkit") {
    const moments = readList(value, name, info);
    // A person moved a moment by its time and left its frame as it was, or
    // changed the frame alone: the time is what counts, and that is said.
    // Of a run of keys the times of its keys count, and its own time and end follow
    // them.
    const given = new Map(value.moments.map((m) => [m.n, m]));
    const moved = moments.filter((m) => m.keys && m.keys.length && (micro(given.get(m.n).time) !== m.time || (given.get(m.n).end !== undefined && micro(given.get(m.n).end) !== m.end))).map((m) => m.n);
    const off = moments.filter((m) => !moved.includes(m.n) && given.get(m.n).frame !== undefined && given.get(m.n).frame !== m.frame).map((m) => m.n);
    const notes = off.length ? [`In ${cut(name)} the frame of ${these(off)} is not the one at its time: the time counts, and the frame was set by it`] : [];
    if (moved.length) notes.push(`In ${cut(name)} ${these(moved)} ${moved.length === 1 ? "has its time or its end" : "have their time or their end"} elsewhere than ${moved.length === 1 ? "its" : "their"} first and last key: the keys count, and ${moved.length === 1 ? "it was" : "they were"} set by them`);
    return { moments, notes, source: "list" };
  }
  if (Array.isArray(value.steps) && isObject(value.video)) return { ...readSteps(value, name, info), source: "steps", of: typeof value.video.file === "string" ? value.video.file : null };
  throw unusable(name, "it is neither the moments.json of an earlier run of easysfxkit nor the steps.json of an easyscreenshotkit demo");
}

// "moment 7", "moments 7 and 9", "moments 7, 9 and 3 more".
function these(numbers, most = 12) {
  if (numbers.length === 1) return `moment ${numbers[0]}`;
  const shown = numbers.slice(0, most);
  const rest = numbers.length - shown.length;
  return `moments ${rest ? `${shown.join(", ")} and ${rest} more` : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`}`;
}

// The moments of a call, in the order of their numbers: { moments, notes,
// source }. `steps` is the path of the steps.json beside the video, or null;
// one that is of another video, or that cannot be read, is a note.
async function gather(options, info, { steps = null } = {}) {
  const notes = [];
  let base = { moments: [], notes: [], source: null };
  if (options.moments) base = listed(options.moments, options.moments, info);
  else if (steps) {
    try {
      base = listed(steps, "steps.json", info);
      if (base.source !== "steps") throw unusable("steps.json", "it is no steps.json");
      // A copy of the demo under another name, or another video of the same length:
      // the file cannot tell which, so whose moments these are is said.
      if (base.of && base.of !== path.basename(options.video) && base.moments.length) base.notes.push(`The moments come from the steps.json beside the video, which was written for ${cut(base.of, 60)}: this video has its size, frame rate and number of pictures`);
    } catch (err) {
      if (!(err instanceof ArgumentError)) throw err;
      base = { moments: [], notes: [`The steps.json beside the video was not used: ${err.why || err.message.replace(/^Cannot read [^:]*: /, "")}`], source: null };
    }
  }
  notes.push(...base.notes);
  // In time order the steps get their numbers; a list keeps the ones it has.
  const list = base.moments.map((m, i) => ({ ...m, n: m.n ?? i + 1, ...(m.keys ? { keys: m.keys.map((key) => ({ ...key })) } : {}) }));
  if (list.length + options.add.length > MOMENTS_MOST) throw new ArgumentError(`This run would have ${list.length + options.add.length} moments, and easysfxkit takes ${MOMENTS_MOST} at most`);
  const byNumber = new Map(list.map((m) => [m.n, m]));
  const named = (n, label) => {
    if (byNumber.has(n)) return byNumber.get(n);
    if (!list.length) throw new ArgumentError(`${label} names moment ${n}, and this call has no list of moments${notes.length ? ` (${notes[0]})` : ""}: give the moments.json of the run whose sheet has that number as moments`);
    throw new ArgumentError(`${label} names moment ${n}, and the list has no such number: its ${list.length === 1 ? `only one is ${list[0].n}` : `${list.length} moments go from ${list[0].n} to ${list[list.length - 1].n}`}`);
  };

  const seedFor = seeds(list.flatMap((m) => [m.seed, ...(m.keys || []).map((key) => key.seed)]));

  // One sound for all clicks, one for all keys, where the call names it.
  for (const m of list) {
    if (m.kind === "click" && options.mouse) m.sound = options.mouse === "tap" ? "tap" : "click";
    if (m.kind === "keys" && options.keyboard) m.sound = options.keyboard;
  }

  // Cuts that may give way to a click: those switched on by their kind alone.
  const byKind = new Set();
  const asked = options.kinds || (base.source === "steps" ? ALONE.map((name) => KINDS.get(name)) : null);
  if (asked) for (const m of list) judged(m, asked, byKind);

  const adds = options.add.filter((added) => added.n !== undefined).map((added) => ({ added, m: named(added.n, `--add, item ${added.at},`) }));
  // The moments a number of the call says nothing new about.
  const vain = { skip: [], add: [] };
  const taken = new Set();
  for (const { n, letter } of options.skip) {
    const m = named(n, "--skip");
    const plays = m.play && (letter === null || !m.keys || !m.keys[letter - 1] || m.keys[letter - 1].play);
    if (!plays && m.why !== "typing" && !taken.has(n) && !taken.has(`${n}.${letter}`) && !adds.some((one) => one.m === m)) vain.skip.push({ m, letter });
    taken.add(letter === null ? n : `${n}.${letter}`);
    if (letter !== null) {
      if (m.kind !== "keys") throw new ArgumentError(`--skip names letter ${letter} of moment ${n}, which is no run of keys: give ${n} alone`);
      const known = m.keys.length || m.count;
      if (letter > known) throw new ArgumentError(`--skip names letter ${letter} of moment ${n}, which has ${count(known, "key")}`);
      if (!m.keys.length && !adds.some((one) => one.m === m)) throw new ArgumentError(`--skip names letter ${letter} of moment ${n}, whose letters have no times and are silent already`);
    } else silence(m);
  }
  for (const { added, m } of adds) {
    if (m.play && !(m.keys && m.keys.some((key) => !key.play))) vain.add.push({ m, letter: null });
    if (m.kind === "keys") {
      if (!m.keys.length) {
        if (!roomFor(m.count, m, info)) throw new ArgumentError(`--add, item ${added.at}, plays the ${m.count} keys of moment ${m.n} in ${secs(m.end - m.time)} s, and easysfxkit takes at most ${FASTEST} a second`);
        typeOut(m.count, m, info, seedFor);
      }
      // Its number plays a run whole, a letter an earlier call took away too.
      for (const key of m.keys) key.play = true;
    }
    Object.assign(m, { play: true, why: null });
    byKind.delete(m);
  }
  for (const { n, letter } of options.skip) if (letter !== null) byNumber.get(n).keys[letter - 1].play = false;
  for (const m of list) if (m.kind === "keys") quiet(m);

  // What `add` brings, numbered after the last one, in the order of the call.
  let last = list.length ? list[list.length - 1].n : 0;
  const board = options.keyboard || (list.filter((m) => m.kind === "keys").pop() || {}).sound || SOUNDS.get("keys")[0];
  const brought = options.add.filter((added) => added.n === undefined).map((added) => {
    const m = placed(added, info, { board, mouse: options.mouse }, seedFor);
    m.n = ++last;
    return m;
  });
  if (last > NUMBER_MOST) throw new ArgumentError(`What add brings is numbered after the last moment of the list, and there is no number left after ${NUMBER_MOST}: give the list lower numbers`);
  const all = [...list, ...brought];

  const twice = replaced(list.filter((m) => !adds.some((one) => one.m === m)), brought);
  yielding(all, byKind);
  const sounds = all.reduce((sum, m) => sum + (!m.play ? 0 : m.kind === "keys" ? m.keys.filter((key) => key.play).length : 1), 0);
  if (sounds > SOUNDS_MOST) throw new ArgumentError(`This run would lay ${sounds} sounds, and easysfxkit lays ${SOUNDS_MOST} at most: take some away with skip, or with fewer kinds`);
  const sliding = all.filter((m) => m.play && slides(m));
  const long = sliding.reduce((sum, m) => sum + lasts(m), 0);
  if (long > SLIDES_MOST) throw new ArgumentError(`This run would lay ${sliding.length} slides and scrolls that sound for ${Math.ceil(long)} s together, and easysfxkit lays ${SLIDES_MOST} s of them at most: take some away with skip or by kinds, or give shorter ones`);
  const keys = all.reduce((sum, m) => sum + (m.keys ? m.keys.length : 0), 0);
  if (keys > LETTERS_MOST) throw new ArgumentError(`This run would list ${keys} keys, silent ones too, and easysfxkit takes ${LETTERS_MOST} at most: leave the silent runs out of the list`);
  notes.push(...told(list, all, options, info), ...replacing(twice), ...unchanged(vain, all));
  return { moments: all.map(moment), notes, source: base.source };
}

// Whether a moment of the list sounds by its kind. What a person took away by
// its number, or in the file, stays away, and what `add` once brought stays: a
// kind says nothing about either.
function judged(m, asked, byKind) {
  if (m.from === "add" || (!m.play && ["skip", "list", "added"].includes(m.why))) return;
  if (!asked.includes(m.kind)) Object.assign(m, { play: false, why: "kind" });
  else if (m.play) return;
  else if (m.kind === "keys" && !m.keys.length) m.why = "typing";
  else if (m.sure < SURE) m.why = "maybe";
  else {
    Object.assign(m, { play: true, why: null });
    byKind.add(m);
  }
}

function silence(m) {
  Object.assign(m, { play: false, why: "skip" });
}

// One text of `add` as a moment without its number. A click sounds as `mouse` says,
// like those of the list, and a tap is a finger whatever it says.
function placed(added, info, { board, mouse }, seedFor) {
  const { kind, sound, key } = WORDS.get(added.word);
  const { from, to } = placeOf(added, info);
  const frame = frameNumber(info, from);
  const m = { kind, time: from, frame, sure: 1, from: "add", by: "press", side: 0, play: true, why: null, sound: sound === "click" && mouse === "tap" ? "tap" : sound || board, seed: seedFor(frame) };
  if (kind === "slide") m.end = to ?? micro(Math.min(info.seconds, from + SLIDE));
  if (kind === "keys") {
    m.end = to ?? from;
    if (added.count === null) m.keys = [{ time: from, frame, key, play: true, seed: m.seed }];
    else typeOut(added.count, m, info, seedFor);
  }
  if (m.end !== undefined) m.endFrame = frameNumber(info, m.end);
  return m;
}

// One event, one sound: a moment of the list keeps silent where `add` brings the
// same kind of sound this near to it, in seconds, as where the user gives the times
// of clicks the list has. A run of keys that `add` brings stands for every key of
// the list in its stretch. One key alone stands for one of the list, and only where it
// lies on it: those typed before and after it can be a twentieth of a second away, and
// it may be the one that was missing between them. Gives the moments that gave way.
const SAME = 0.1;
const ON_IT = 0.02;
function replaced(list, brought) {
  const family = (m) => (m.kind === "click" || m.kind === "keys" ? m.kind : m.sound);
  const gone = [];
  for (const one of brought) {
    if (one.kind === "keys" && one.end === one.time) {
      const off = (key) => Math.abs(key.time - one.time);
      const all = list.filter((m) => m.play && m.kind === "keys").flatMap((m) => m.keys.filter((key) => key.play && off(key) <= ON_IT + 1e-9).map((key) => ({ m, key })));
      if (!all.length) continue;
      const { m, key } = all.reduce((best, next) => (off(next.key) < off(best.key) ? next : best));
      key.play = false;
      if (!m.keys.some((other) => other.play)) Object.assign(m, { play: false, why: "added" });
      if (!gone.includes(m)) gone.push(m);
      continue;
    }
    const [from, to] = [one.time - SAME - 1e-9, (one.kind === "keys" ? one.end : one.time) + SAME + 1e-9];
    const near = (time) => time >= from && time <= to;
    for (const m of list) {
      if (!m.play || family(m) !== family(one)) continue;
      if (m.kind === "keys") {
        const keys = m.keys.filter((key) => key.play && near(key.time));
        if (!keys.length) continue;
        for (const key of keys) key.play = false;
        if (!m.keys.some((key) => key.play)) Object.assign(m, { play: false, why: "added" });
      } else if (near(m.time)) Object.assign(m, { play: false, why: "added" });
      else continue;
      if (!gone.includes(m)) gone.push(m);
    }
  }
  return gone;
}
function replacing(gone) {
  if (!gone.length) return [];
  const [whole, part] = [gone.filter((m) => !m.play), gone.filter((m) => m.play)];
  const names = [...(whole.length ? [these(whole.map((m) => m.n))] : []), ...(part.length ? [`some keys of ${these(part.map((m) => m.n))}`] : [])].join(" and ");
  const many = gone.length > 1 || part.length;
  return [`${names[0].toUpperCase()}${names.slice(1)} of the list ${many ? "are" : "is"} silent, as add brings the same kind of sound at ${many ? "those times" : "that time"}: only what add brings sounds there`];
}

// What is said of numbers in skip and add that changed nothing, as where someone
// counts the clicks and not the moments.
function unchanged({ skip, add }, all) {
  const notes = [];
  const say = (vain, was, member) => {
    const some = vain.filter(({ letter }) => letter === null).map(({ m }) => m);
    const keys = [...new Set(vain.filter(({ letter }) => letter !== null).map(({ m, letter }) => `${m.n}.${letter}`))];
    if (keys.length) notes.push(`${keys.length === 1 ? `Key ${keys[0]} was` : `Keys ${keys.slice(0, -1).join(", ")} and ${keys[keys.length - 1]} were`} silent already, so ${member} changed nothing there`);
    const numbers = [...new Set(some.map((m) => m.n))];
    if (!numbers.length) return;
    const one = numbers.length === 1;
    const clicks = all.filter((m) => m.kind === "click");
    const off = some.find((m) => m.kind !== "click" && clicks[m.n - 1]);
    const text = these(numbers);
    notes.push(`${text[0].toUpperCase()}${text.slice(1)} ${one ? `${some[0].kind === "keys" ? "is a run of keys" : `is a ${some[0].kind}`} and ${was[0]}` : was[1]}, so ${member} changed nothing there${off ? `. A number counts every moment and not the clicks alone: click number ${off.n} is moment ${clicks[off.n - 1].n}` : ""}`);
  };
  say(skip, ["was silent already", "were silent already"], "skip");
  say(add, ["sounded already", "sounded already"], "its number in add");
  return notes;
}

// One event, one sound: a cut that sounds by its kind alone gives way to a
// click that sounds just before it. One switched on by its number does not.
function yielding(all, byKind) {
  const clicks = all.filter((m) => m.kind === "click" && m.play).map((m) => m.time).sort((a, b) => a - b);
  const cuts = [...byKind].filter((m) => m.kind === "cut" && m.play && m.from !== "add").sort((a, b) => a.time - b.time);
  let i = 0;
  for (const m of cuts) {
    while (i < clicks.length && clicks[i] <= m.time) i++;
    if (i && m.time - clicks[i - 1] < CLOSE - 1e-9) Object.assign(m, { play: false, why: "close" });
  }
}

// The run of keys that sounds in the stretch of a typing moment without times,
// as the user gave it with `add`, or undefined.
const typedBy = (m, all) => all.find((one) => one.play && one.kind === "keys" && one.time <= m.end && one.end >= m.time);

// What a run says about its moments, only where it is true.
function told(list, all, options, info) {
  const notes = [];
  const typed = list.filter((m) => m.why === "typing" && !typedBy(m, all));
  if (typed.length) {
    const one = typed[0];
    const single = typed.length === 1;
    const what = single ? `Moment ${one.n} is typing, ${count(one.count, "letter")} from ${secs(one.time)} to ${secs(one.end)} s, and is silent` : `${these(typed.map((m) => m.n)).replace("m", "M")} are typing and are silent`;
    // The offer is one a run takes, as the rule for a stretch is asked of it.
    const m = typed.find((m) => stretch(m, info));
    const offer = m ? `, as in "add": ["${stretch(m, info)} keys ${m.count}"] with the times you see there, or give its number, "add": ["${m.n}"], to spread them over all of ${single ? "it" : `moment ${m.n}`}` : ", with the number of keys you see";
    notes.push(`${what}, as steps.json has no time for a letter: look at ${single ? "it" : "them"} with "look": "${typed.slice(0, LOOK_MOST).map(lookAt).join(", ")}", and give the stretch in which the picture shows ${single ? "the letters" : "each one's letters"} typed${offer}`);
  }
  if (options.kinds && list.length) {
    const none = options.kinds.filter((kind) => !list.some((m) => m.kind === kind)).map(kindName);
    if (none.length) notes.push(`The list has no ${none.length === 1 ? none[0] : `${none.slice(0, -1).join(", ")} and no ${none[none.length - 1]}`}, which kinds asks for`);
  }
  if (info.height > info.width && !options.mouse && all.some((m) => m.play && m.sound === "click")) notes.push('The picture is upright and its clicks sound like a mouse: if it shows a phone, "mouse": "tap" gives them the sound of a finger');
  return notes;
}

// The stretch of a typing moment as `look` takes it, a hundredth of a second more
// at the most at each end.
const lookAt = (m) => `${Math.floor(m.time * 100 + 1e-6) / 100}-${Math.ceil(m.end * 100 + 1) / 100}`;

// The stretch of a typing moment as `add` takes it, or null where none it takes
// is in there: without the 0.4 s the recorder waits after the last letter where
// there is room for that, to the hundredth of a second where that fits.
const TAIL = 0.4;
function stretch(m, info) {
  const last = Math.min(m.end, info.times[info.frames - 1]);
  for (const [from, to] of [[Math.ceil(m.time * 100 - 1e-6) / 100, Math.floor((last - TAIL) * 100 + 1e-6) / 100], [Math.ceil(m.time * 100 - 1e-6) / 100, Math.floor(last * 100 + 1e-6) / 100], [m.time, last]]) {
    if (to > from && fits(m.count, to - from) && roomFor(m.count, m, info)) return `${from}-${to}`;
  }
  return null;
}

module.exports = { gather, replaced, slides, lasts, typedBy, these, count, kindName, CLOSE };
