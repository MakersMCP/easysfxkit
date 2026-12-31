"use strict";

// What a run says: SOUNDS.md, the lines and the JSON on stdout, the question it
// stops with and the next call it offers. Everything here is read from the
// result run.js gathers, says only what is true of it, and names files alone of
// what the user gave.

const fs = require("node:fs");
const path = require("node:path");
const { VIDEOS, OUT_MOST, NAME_MOST, sameFile } = require("./out");
const { fpsText, frameAt } = require("./probe");
const { oneLine, toJson, md } = require("./report");
const { these, count, kindName, typedBy, CLOSE } = require("./moments");
const { ALONE, KINDS, LOOK_MOST, LEAD, TRAIL } = require("./words");
const { SURE } = require("./list");
const { PICTURES } = require("./look");
const { COMMAND } = require("./players");

const secs = (t) => t.toFixed(2);
const round = (x, places) => Math.round(x * 10 ** places) / 10 ** places;
// A sentence of names: "a", "a and b", "a, b and c".
const listing = (words) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`);

// ─── what sounds and what does not ─────────────────────────────────────────

const ONE = { click: "click", keys: "key", scroll: "scroll", slide: "slide", cut: "cut", popup: "popup" };
// What `add` brings goes by the sound it names, and not by the kind it has in the
// list.
const NAMED = { "whoosh-in": "whoosh", pop: "pop", tap: "tap" };
const called = (one) => (one.from === "add" && NAMED[one.sound]) || ONE[one.kind];
const FROM = { steps: "steps.json", add: "add", picture: "the picture", list: "the list" };

// The sounds of a list, one row each, in the order of time: a moment, or one
// letter of a run, "16.1".
function soundRows(moments) {
  const rows = [];
  for (const m of moments) {
    if (!m.play) continue;
    if (m.kind !== "keys") rows.push({ n: m.n, letter: null, kind: m.kind, sound: m.sound, time: m.time, frame: m.frame, from: m.from });
    else m.keys.forEach((key, i) => key.play && rows.push({ n: m.n, letter: m.keys.length > 1 ? i + 1 : null, place: i + 1, kind: "keys", key: key.key, sound: m.sound, time: key.time, frame: key.frame, from: m.from }));
  }
  return rows.sort((a, b) => a.time - b.time || a.n - b.n || (a.letter || 0) - (b.letter || 0));
}

// "7 clicks and 18 keys", "3 clicks from steps.json, 18 keys from add".
function tally(rows, by) {
  const groups = new Map();
  for (const row of rows) groups.set(by(row), [...(groups.get(by(row)) || []), row]);
  return groups;
}
const kindsOf = (rows) => {
  const groups = tally(rows, called);
  const names = [...KINDS.values()].flatMap((kind) => [ONE[kind], ...[...groups.keys()].filter((name) => name !== ONE[kind] && groups.get(name)[0].kind === kind)]);
  return listing(names.filter((name) => groups.has(name)).map((name) => count(groups.get(name).length, name, name === "whoosh" ? "whooshes" : undefined)));
};
// "24 sounds, 4 clicks, 18 keys and 2 cuts", or "7 clicks" where that is all.
const soundsOf = (rows) => (tally(rows, called).size > 1 ? `${rows.length} sounds, ${kindsOf(rows)}` : kindsOf(rows));
// ", from add", or how many from each where there is more than one source.
function sources(rows) {
  const all = tally(rows, (row) => row.from);
  const groups = Object.keys(FROM).filter((from) => all.has(from)).map((from) => [from, all.get(from)]);
  return groups.length === 1 ? `, from ${FROM[groups[0][0]]}` : ` (${listing(groups.map(([from, some]) => `${some.length} from ${FROM[from]}`))})`;
}

// What stayed silent, a sentence for each reason, with what would play it.
// `kinds` has to name the kinds that sound now too, as it chooses among all.
function silent({ moments, options, source }) {
  const said = [];
  const why = (reason) => moments.filter((m) => m.why === reason);
  const kinds = why("kind");
  if (kinds.length) {
    const would = playing(kinds, moments);
    const names = [...KINDS.values()].filter((kind) => would.some((m) => m.kind === kind));
    const quiet = kinds.filter((m) => m.kind === "cut" && !would.includes(m));
    const rest = kinds.filter((m) => !would.includes(m) && !quiet.includes(m));
    const offers = [];
    if (would.length) offers.push(`${kindsToAsk(moments, options, source, names)} plays ${kinds.length === 1 ? "it" : would.length === kinds.length || quiet.length ? "them" : `${would.length} of them`} too`);
    if (quiet.length && would.length) offers.push(`but for ${count(quiet.length, "cut")} right after a click that sounds, ${these(quiet.map((m) => m.n))}, where ${byNumber(quiet)}`);
    else if (quiet.length) offers.push(`${quiet.length < kinds.length ? "the cuts come" : quiet.length === 1 ? "it comes" : "they come"} right after a click that sounds, and ${byNumber(quiet)}`);
    if (rest.length && !would.length) offers.push(byNumber(rest));
    said.push(`${kindCounts(kinds)} not asked for: ${offers.join(", ")}`);
  }
  for (const m of why("typing")) if (typedBy(m, moments)) said.push(`${count(m.count, "letter")} typed in moment ${m.n}, as moment ${typedBy(m, moments).n} plays keys there`);
  const typing = why("typing").filter((m) => !typedBy(m, moments));
  if (typing.length) said.push(`${count(typing.reduce((sum, m) => sum + m.count, 0), "letter")} typed in ${these(typing.map((m) => m.n))}, as the list has no times for them: the note says how to play them`);
  const close = why("close");
  if (close.length) said.push(`${count(close.length, "cut")} right after a click that sounds, ${these(close.map((m) => m.n))}: ${byNumber(close)}`);
  const added = why("added");
  if (added.length) said.push(`${these(added.map((m) => m.n))} of the list, as add brought the same kind of sound there: ${byNumber(added)}`);
  const maybe = why("maybe");
  if (maybe.length) said.push(`${count(maybe.length, "maybe")}, ${these(maybe.map((m) => `${m.n} at ${secs(m.time)} s`))}: ${byNumber(maybe)}`);
  const taken = [...why("skip"), ...why("list")].sort((a, b) => a.n - b.n);
  if (taken.length) said.push(`${these(taken.map((m) => m.n))}, taken away: ${byNumber(taken)}`);
  const letters = moments.filter((m) => m.play && m.kind === "keys").flatMap((m) => m.keys.flatMap((key, i) => (key.play ? [] : [`${m.n}.${i + 1}`])));
  if (letters.length) said.push(`${count(letters.length, "key")} taken out of ${letters.length === 1 ? "its run" : "their runs"}, ${letters.slice(0, 12).join(", ")}${letters.length > 12 ? ` and ${letters.length - 12} more` : ""}: the number of the run in add plays it whole`);
  return said;
}
const byNumber = (some) => `"add": ["${some[0].n}"] plays ${some.length === 1 ? "it" : `${some[0].n}, and so on`}`;

// Those of `kinds`, moments silent for their kind alone, that would sound if their
// kind were asked for: not typing with no time for its keys, not a maybe, and not a
// cut right after a click that sounds then (yielding() in moments.js). Their
// numbers play the others.
function playing(kinds, moments) {
  const would = kinds.filter((m) => m.sure >= SURE && (m.kind !== "keys" || m.keys.length));
  const clicks = [...moments.filter((m) => m.play), ...would].filter((m) => m.kind === "click");
  return would.filter((m) => m.kind !== "cut" || !clicks.some((one) => one.time <= m.time && m.time - one.time < CLOSE - 1e-9));
}

// The `kinds` that plays what sounds now and `more`: ["clicks", "keys", "scrolls"].
function kindsToAsk(moments, options, source, more) {
  // Of what the call names or a steps.json plays by itself, the kinds the list has.
  const has = (kind) => moments.some((m) => m.kind === kind && m.from !== "add");
  const now = (options.kinds || (source === "steps" ? ALONE.map((name) => KINDS.get(name)) : moments.filter((m) => (m.play && m.from !== "add") || m.why === "typing").map((m) => m.kind))).filter(has);
  return `"kinds": [${[...KINDS].filter(([, kind]) => now.includes(kind) || more.includes(kind)).map(([name]) => `"${name}"`).join(", ")}]`;
}

// ─── the next call ─────────────────────────────────────────────────────────

// A call as the parameters take it, on one line: what a person or an assistant
// writes into the file for --params-once. Members with nothing in them stay out.
const list = (value) => (Array.isArray(value) ? `[${value.map((one) => toJson(one)).join(", ")}]` : toJson(value));
const members = (params) => Object.entries(params).filter(([, value]) => value !== undefined && value !== null && value !== 0 && value !== false);
const call = (params) => `{${members(params).map(([name, value]) => `${toJson(name)}: ${list(value)}`).join(", ")}}`;

// The names that lead from the folder the run was started in to `file`, or null where
// that folder is not above it. A link can lead to that folder, so each folder on the way
// up is held against it by the disk's numbers, once: a real path asked for each took a
// minute where there were 1,900.
function belowStart(file) {
  const names = [];
  for (let at = file; !sameFile(at, "."); at = path.dirname(at)) {
    if (path.dirname(at) === at) return null;
    names.unshift(path.basename(at));
  }
  return names;
}
// A folder's path with every link on it followed, whether the folder is there yet or not:
// the real path of the nearest one above it that is there, and the names below that.
function followed(folder) {
  let there = folder;
  while (!fs.existsSync(there) && path.dirname(there) !== there) there = path.dirname(there);
  try {
    return path.join(fs.realpathSync.native(there), path.relative(there, folder));
  } catch {
    return folder;
  }
}
// How a call in SOUNDS.md names a file. SOUNDS.md stays with the video and goes to other
// people, and a whole path tells them each folder above the file, on a hosted service
// those of its machine. So a file in the folder the run was started in is named from
// there, after ./, also where only a link leads into that folder, and any other as it was
// given.
function fromHere(file) {
  if (!path.isAbsolute(file)) return file;
  const names = belowStart(file) || belowStart(path.join(followed(path.dirname(file)), path.basename(file)));
  return names ? [".", ...names].join(path.sep) : file;
}
// A call as SOUNDS.md has it.
const callFromHere = (params) => call(Object.fromEntries(members(params).map(([name, value]) => [name, ["video", "moments", "out"].includes(name) ? fromHere(value) : value])));

// A folder beside a named one that nothing has the name of yet, or undefined
// where that would be too long a name: the default folder is used then.
function beside(dir) {
  let at = path.normalize(dir).replace(/(?<=[^/\\])[/\\]+$/, "");
  // . and .. and / name no folder that a number can follow.
  if (/(^|[/\\])\.{0,2}$/.test(at)) at = path.resolve(at);
  if (path.dirname(at) === at) return undefined;
  // After mine-2 comes mine-3.
  const [, stem, last] = /^(.*[^/\\])-([2-9]|[1-9]\d)$/s.exec(at) || [null, at, 1];
  for (let n = Number(last) + 1; n <= 99; n++) {
    const next = `${stem}-${n}`;
    if (Buffer.byteLength(path.resolve(next)) > OUT_MOST || path.basename(next).length > NAME_MOST) return undefined;
    if (!fs.lstatSync(next, { throwIfNoEntry: false })) return next;
  }
  return undefined;
}

// What every next call says again of this run: its levels, the sound tracks it was
// told to take, and that the user said to go on over sounds the video has. The kinds, the mouse and the
// keyboard are in the list.
const again = ({ options }) => ({ level: options.level, "keys-level": options.keysLevel, "sound-tracks": tracksOf(options), anyway: options.anyway });
const tracksOf = ({ soundTracks }) => (soundTracks ? soundTracks.map((n) => n + 1).join(",") : undefined);

// The call that goes on from this run's list, with `more` in it.
function nextCall({ options, dir }, more = {}) {
  const out = options.out ? beside(options.out) : undefined;
  return { video: options.video, moments: path.join(dir, "moments.json"), ...more, ...again({ options }), ...(out ? { out } : {}) };
}
// An example of a change, a moment taken away and one brought, and what it does
// in words, so that nobody takes it for the change to make. Both hold in this
// video, so the call runs as it is.
function example({ info, moments }) {
  const loud = moments.filter((m) => m.play);
  const at = info.seconds > 12.4 ? 12.3 : halfway(info);
  const skip = loud.length ? loud[Math.min(loud.length - 1, 1)].n : null;
  return { more: { ...(skip === null ? {} : { skip: String(skip) }), add: [`${at} click`] }, does: `${skip === null ? "" : `take moment ${skip} away and `}add a click at ${at} s` };
}

// ─── the questions ─────────────────────────────────────────────────────────

// The results whose video seems to have effects already, so that what a look
// offers next goes on over them only as the user's answer.
const doubted = new WeakSet();
// The calls a question gave, by its Result, each with its parameters: a look has it as a
// note, and SOUNDS.md writes a call as code, with its own names for the files.
const offered = new WeakMap();

// What stops a run before it writes, a question for the user, or null. Without
// a full stop at its end, as a look has it as a note.
function question(result, heard) {
  const { options, moments, notes, source, info } = result;
  // The call as it was given, for one that says the same again.
  const given = { video: options.video, moments: options.moments, ...edits(options), mouse: options.mouse, keyboard: options.keyboard, level: options.level, "keys-level": options.keysLevel, "sound-tracks": tracksOf(options), anyway: options.anyway, out: options.out };
  const calls = new Map();
  const again = (more) => {
    const params = { ...given, ...more };
    calls.set(call(params), params);
    return call(params);
  };
  offered.set(result, calls);
  if (!moments.some((m) => m.play)) {
    const quiet = [...KINDS].filter(([, kind]) => playing(moments.filter((m) => m.why === "kind"), moments).some((m) => m.kind === kind)).map(([name]) => name);
    const some = kindCounts(moments);
    const has = some ? `all of its moments are silent, ${some}` : source ? "its list has no moment" : "there is no list of moments that can be used";
    const add = again({ add: [...(given.add || []), `${halfway(info)} click`] });
    const seen = moments.length ? "" : `, once you have seen when things happen with ${again({ look: true })}`;
    return `Nothing would sound in this video: ${has}${notes.length && !options.look ? ` (${notes.join("; ")})` : ""}. Ask the user where a sound belongs and give it with add${seen}, as in ${add}${quiet.length ? `, or have the ${listing(quiet)} sound with ${again({ kinds: quiet })}` : ""}`;
  }
  if (heard && heard.seems) {
    doubted.add(result);
    return `The video seems to have clicks or keys in its sound already, at ${count(heard.count, "moment")} of this list, one of them at ${secs(heard.listen)} s. Ask the user to listen there: if they are heard, leave the video as it is, or lay these on top of them with ${again({ anyway: true })}`;
  }
  return null;
}

// ─── a look at the pictures ────────────────────────────────────────────────

// Stretches as `look` takes them, for pictures to be seen one by one: around the
// changes a look tells of, in the order of time, more before each than after it, as a
// press comes before what it does to the page, and as many as fit into one look. With
// no change, the middle of what this look was of.
function closer({ info, looked }) {
  const spans = [];
  let room = PICTURES;
  for (const { time } of looked.changes || []) {
    const from = round(Math.max(0, Number(time) - LEAD), 2);
    const to = round(Math.min(info.seconds, Number(time) + TRAIL), 2);
    const last = spans[spans.length - 1];
    const joined = last && from <= last.to + 1e-9;
    const count = frameAt(info, to) - (joined ? frameAt(info, last.to) : frameAt(info, from) - 1);
    if (count > room || (!joined && spans.length === LOOK_MOST)) break;
    room -= count;
    if (joined) last.to = to;
    else spans.push({ from, to });
  }
  return (spans.length ? spans : [middle(looked.spans)]).map(({ from, to }) => `${round(from, 2)}-${round(to, 2)}`).join(", ");
}

// 0.4 s in the middle of some stretches, or as much as the one there has.
function middle(spans) {
  let left = spans.reduce((sum, { from, to }) => sum + to - from, 0) / 2;
  const span = spans.find(({ from, to }) => left <= to - from || ((left -= to - from), false)) || spans[spans.length - 1];
  const from = Math.max(span.from, Math.floor((span.from + left) * 10) / 10);
  return { from, to: Math.min(span.to, from + 0.4) };
}
// The most seconds a look can have in FIVE stretches together, so that every picture in
// them is shown, or null where the pictures come at uneven distances: a stretch has up to
// two more than its length alone would say, those at its two ends.
const FIVE = 5;
function closeMost(info) {
  if (!info.steady) return null;
  const most = (PICTURES + 1 - 2 * FIVE) / info.fps;
  return most < 10 ? Math.floor(most * 10 + 1e-6) / 10 : Math.floor(most);
}

// What a look shows, in one sentence, and where the picture that is up as a stretch
// begins came well before it, that.
function lookedAt({ info, looked, options }, name) {
  const { spans, every, count: all, pictures, among } = looked;
  const told = (looked.changes || []).length;
  const shown = pictures.flat().length;
  const where = options.look === true ? `its ${secs(info.seconds)} s` : `${listing(spans.map(({ from, to }) => `${round(from, 3)} to ${round(to, 3)}`))} s`;
  return `A look at ${name}, with no video and no sound written. It shows ${every ? (shown === 1 ? "the one picture" : `every one of the ${shown} pictures`) : `${shown} of the ${all} pictures`} of ${where}${every ? "" : `, spread over all of it${told ? `, ${among === told ? "every change named below" : `${among} of the ${told} changes named below`} among them` : ""}`}, ${shown === 1 ? "with its time" : "each with its time"} as add takes it${held(info, spans)}`;
}

function held(info, spans) {
  const early = spans.map(({ from }) => ({ from, came: info.times[frameAt(info, from)] })).find(({ from, came }) => from - came > 1.01 / info.fps);
  return early ? `. The picture that is up at ${round(early.from, 3)} s came at ${round(early.came, 3)} s, and that is the time under it` : "";
}

// The changes of a look in words, each with how much of the picture it is.
const partOf = (share) => (share < 0.0001 ? "under 0.01%" : `${share >= 0.1 ? Math.round(share * 100) : share >= 0.001 ? round(share * 100, 1) : round(share * 100, 2)}%`);
function changesOf({ looked, options }) {
  const { changes, clear } = looked;
  if (!changes) return [];
  const where = options.look === true ? "" : " there";
  if (looked.still) return [`The picture does not change${where}`];
  if (!changes.length) return [`At no time${where} does much more of the picture change at once than in the 0.2 s before`];
  const list = changes.map(({ time, share }) => `${time} s (${partOf(share)})`).join(", ");
  return [
    `At ${count(clear, "time")}${where} much more of the picture changes at once than in the 0.2 s before${clear > changes.length ? `, here the ${changes.length} where the most changes` : ""}: ${list}`,
    "In brackets is how much of the picture changes at that moment itself. Each may be a click, a key, a cut, an animation or a pointer that starts to move, and a press can lie up to 0.3 s before it: look before you put a sound on it",
  ];
}

// What to do after a look: look closer, or give what was seen, each call as `written`
// writes it.
function asksOfLook(result, written) {
  const { info, looked, moments } = result;
  const names = result.files.filter((name) => name.startsWith("look-"));
  const lines = [`Look at ${names.length > 2 ? `${names[0]} to ${names[names.length - 1]}` : listing(names)} yourself.`];
  const { look, add, one } = afterLook(result);
  const most = closeMost(info);
  if (look) lines.push(`To see every picture where something happens, give stretches ${most ? `of up to ${most} s together, ${FIVE} at the most` : `with ${PICTURES} pictures at the most together`}, as here ${(looked.changes || []).length ? "around the first changes" : "in the middle"}, ${written(look)}`);
  lines.push(`To put sounds on what you saw${moments.length ? " beside the moments of the list" : ""}, give the times under those pictures, as here if the one at ${one} s is a click, ${written(add)}`);
  return lines;
}
// The calls it offers: `look`, null where every picture has been shown, and `add`, a
// click on a change of the look, the middle one by size as the largest is most often a
// new page, or on the picture in its middle.
function afterLook(result) {
  const { options, looked, moments } = result;
  const changes = [...(looked.changes || [])].sort((a, b) => b.share - a.share);
  const all = looked.pictures.flat();
  const one = changes.length ? changes[changes.length >> 1].time : all[all.length >> 1];
  const out = options.out ? beside(options.out) : undefined;
  return {
    one,
    look: looked.every ? null : { video: options.video, look: closer(result), "sound-tracks": tracksOf(options), out },
    add: moments.length ? nextCall(result, { add: [`${one} click`] }) : { video: options.video, add: [`${one} click`], mouse: options.mouse, keyboard: options.keyboard, ...again(result), out },
  };
}

// A time inside every video a run takes.
const halfway = (info) => Math.floor((info.seconds / 2) * 10) / 10;

// "3 scrolls and 2 moments of keys", of moments whatever they do.
const kindCounts = (moments) =>
  listing(
    [...KINDS.values()]
      .map((kind) => [kind, moments.filter((m) => m.kind === kind).length])
      .filter(([, n]) => n)
      .map(([kind, n]) => (kind === "keys" ? count(n, "moment of keys", "moments of keys") : count(n, ONE[kind])))
  );

// What the call itself changed, as its parameters say it.
function edits(options) {
  const time = ({ seconds, frames }) => (frames === undefined ? String(seconds) : `${frames}f`);
  return {
    add: options.add.length ? options.add.map((one) => (one.n !== undefined ? String(one.n) : `${time(one.from)}${one.to ? `-${time(one.to)}` : ""} ${one.word}${one.count === null ? "" : ` ${one.count}`}`)) : undefined,
    skip: options.skip.length ? options.skip.map(({ n, letter }) => (letter === null ? n : `${n}.${letter}`)).join(", ") : undefined,
    kinds: options.kinds ? (options.kinds.length ? options.kinds.map(kindName) : ["none"]) : undefined,
  };
}

// ─── the result in words ───────────────────────────────────────────────────

const lufs = (x) => (Number.isFinite(x) ? `${x.toFixed(1)} LUFS` : "silent");
const peak = (x) => (Number.isFinite(x) ? `${x.toFixed(1)} dBTP` : "no peak");
// A very quiet one is a note of track.js already.
const HEARD = { noise: "it is as steady as the noise of a room" };

// Loudness and true peak before and after, each a sentence.
function levels({ laid }) {
  const { before, after } = laid;
  const said = [];
  if (!before) said.push(`The video had no sound. With the effects it is at ${lufs(after.lufs)}, its true peak at ${peak(after.peak)}`);
  else if (before.heard === "silence") said.push(`The sound the video had is silent. With the effects it is at ${lufs(after.lufs)}, its true peak at ${peak(after.peak)}`);
  else {
    said.push(`Before: ${lufs(before.lufs)}, true peak ${peak(before.peak)}${HEARD[before.heard] ? `; ${HEARD[before.heard]}` : ""}`, `After: ${lufs(after.lufs)}, true peak ${peak(after.peak)}`);
    // One the kit put on both sides or turned down is under it by that (track.js).
    if (!before.moved && before.peak > -1 && after.peak > -1) said.push("The sound the video had is over -1 dBTP by itself and stays as it is, so the new video is over it too");
  }
  return said;
}

const sheetsOf = ({ files }) => files.filter((name) => /^sheet-\d+\.png$/.test(name));

// The three lines every run ends with, each a sentence or two, its calls as `written`
// writes them.
function asks(result, written = call) {
  const { options, laid, info } = result;
  if (result.looked) return asksOfLook(result, written);
  const { more, does } = example(result);
  const sheets = sheetsOf(result);
  const lines = [`Show ${sheets.length > 2 ? `${sheets[0]} to ${sheets[sheets.length - 1]}` : listing(sheets)} to the user and ask whether a moment is wrong or missing.`];
  if (laid) lines.push(`Nobody has listened to it. Ask the user to play ${VIDEOS[info.container]} on a laptop and on a phone before it goes out.`);
  if (options.look) {
    if (result.moments.some((m) => m.play)) lines.push(`To make the video with these moments${doubted.has(result) ? ", once the user has said that it may go on" : ""}, ${written({ ...nextCall(result), ...(doubted.has(result) ? { anyway: true } : {}) })}`);
    lines.push(`To change them first, as here to ${does}, ${written({ ...nextCall(result, more), ...(doubted.has(result) ? { anyway: true } : {}) })}`);
  } else lines.push(`To change it, as here to ${does}, ${written(nextCall(result, more))}`);
  return lines;
}

// What was laid, in one sentence.
function headline(result, name) {
  const { moments, options, info } = result;
  const rows = soundRows(moments);
  if (result.looked) return lookedAt(result, name);
  if (options.look) return rows.length ? `A look at ${name}, with no video and no sound written. It would lay ${soundsOf(rows)}${sources(rows)}` : `A look at ${name}, with no video and no sound written. Nothing would sound`;
  return `${VIDEOS[info.container]} is ${name} with sounds laid under its picture: ${soundsOf(rows)}${sources(rows)}`;
}

// The lines a run prints.
function summary(result) {
  const { dir, laid, files, removed, notes } = result;
  const lines = [`Saved in ${dir}`, `${headline(result, result.info.name)}.`];
  if (result.looked) for (const one of changesOf(result)) lines.push(`${one}.`);
  else for (const one of silent(result)) lines.push(`Silent: ${one}.`);
  if (laid) for (const one of levels(result)) lines.push(`${one}.`);
  lines.push(`Files: ${files.join(", ")}`);
  if (removed.length) lines.push(`Removed from the run before: ${removed.join(", ")}`);
  for (const note of notes) lines.push(`Note: ${note}`);
  return [...lines, "", ...asks(result)].map(oneLine).join("\n");
}

// As many backticks as it takes to hold a text as code, so that none in it ends
// it.
const ticks = (text, least) => "`".repeat(Math.max(least, ...(text.match(/`+/g) || []).map((run) => run.length + 1)));
const code = (text) => (text.includes("`") ? `${ticks(text, 2)} ${text} ${ticks(text, 2)}` : `\`${text}\``);

// A note as SOUNDS.md has it: prose through md(), and a call, a parameter or a command
// it offers as code, to be copied as it stands.
const PARAMETER = /("[a-z-]+": (?:\["[^"`\\]*"(?:, "[^"`\\]*")*\]|"[^"`\\]*"))/;
function coded(note, calls) {
  for (const [one, params] of calls) {
    const at = note.indexOf(one);
    if (at >= 0) return `${coded(note.slice(0, at), calls)}${code(oneLine(callFromHere(params)))}${coded(note.slice(at + one.length), calls)}`;
  }
  const asCode = (text, pattern, rest) => text.split(pattern).map((part, i) => (i % 2 ? code(oneLine(part)) : rest(part))).join("");
  return asCode(note, COMMAND, (part) => asCode(part, PARAMETER, md));
}

// SOUNDS.md. Names go through md(), a call stands in a fence of its own that no
// name in it can end.
function soundsMarkdown(result) {
  const { info, moments, laid, notes, files, options } = result;
  const name = md(info.name);
  const rows = soundRows(moments);
  const lines = [result.looked ? `# A look at ${name}` : options.look ? `# The moments of ${name}` : `# The sounds of ${name}`, "", `${headline(result, name)}. The picture is ${secs(info.seconds)} s long, ${info.frames} pictures${info.skipped ? ` (the file leaves out ${info.skipped} that show nothing new: a frame below is counted with them, as 375f in add is)` : ""}, ${info.steady ? `${fpsText(info.fps)} a second` : `${fpsText(info.fps)} a second in the mean`}.`, ""];
  if (laid) lines.push("## How loud", "", ...levels(result).map((one) => `- ${one}.`), "");
  if (result.looked) lines.push("## Where the picture changes", "", ...(result.looked.changes ? changesOf(result) : ["That was not measured"]).map((one) => `- ${one}.`), "", "## The pictures", "", ...result.looked.pictures.map((times, i) => `- \`look-${i + 1}.png\`: ${times.join(", ")}`), "");
  if (notes.length) lines.push("## Notes", "", ...notes.map((note) => `- ${coded(note, offered.get(result) || [])}.`), "");
  lines.push("## What to do next", "");
  for (const line of asks(result, callFromHere)) {
    const [, words, json] = /^(To [^{]*), (\{.*)$/s.exec(line) || [null, line, null];
    lines.push(json ? `- ${words}, run easysfxkit from the folder this run was started in, with these parameters:` : `- ${words}`);
    if (json) {
      const fence = ticks(json, 3);
      lines.push("", `  ${fence}json`, `  ${json}`, `  ${fence}`);
    }
  }
  lines.push("");
  const quiet = silent(result);
  if (quiet.length) lines.push("## What stayed silent", "", ...quiet.map((one) => `- ${coded(`${one[0].toUpperCase()}${one.slice(1)}`, [])}.`), "");

  // Each sound by its moment and letter, as the finished file has it.
  if (rows.length) {
    const measured = new Map((laid ? laid.sounds : []).map((one) => [`${one.n}.${one.letter ?? 1}`, one]));
    lines.push("## The sounds", "", "A number is what `skip` and `add` take: 11.3 is the third key of moment 11.", "");
    lines.push(laid ? "| Moment | Time | Frame | Sound | Loudness | Held back | From |" : "| Moment | Time | Frame | Sound | From |", laid ? "| --- | --- | --- | --- | --- | --- | --- |" : "| --- | --- | --- | --- | --- |");
    for (const row of rows) {
      const one = measured.get(`${row.n}.${row.place ?? 1}`);
      const sound = row.kind === "keys" ? `${row.key === "letter" ? "key" : row.key}, ${row.sound}` : row.sound;
      const loud = laid ? `${one ? lufs(one.lufs) : ""} | ${one && one.held >= 0.05 ? `${one.held.toFixed(1)} dB` : ""} | ` : "";
      lines.push(`| ${row.n}${row.letter === null ? "" : `.${row.letter}`} | ${row.time.toFixed(3)} s | ${row.frame} | ${sound} | ${loud}${FROM[row.from]} |`);
    }
    lines.push("");
    if (laid) lines.push("Loudness is of a sound's loudest tenth of a second. Held back is how much of it gave way to keep the whole under its ceiling.", "");
  }
  const still = moments.filter((m) => !m.play);
  if (still.length) {
    const WHY = { kind: "its kind was not asked for", skip: "taken away", typing: "no times for its letters", close: "right after a click that sounds", added: "add brought the same kind of sound there", maybe: "a maybe", list: "the list says so" };
    lines.push("## The silent moments", "", "| Moment | Time | Kind | Why |", "| --- | --- | --- | --- |");
    for (const m of still) lines.push(`| ${m.n} | ${secs(m.time)}${m.end !== undefined && m.end > m.time ? ` to ${secs(m.end)}` : ""} s | ${m.kind === "keys" ? count(m.keys.length || m.count, "key") : called(m)} | ${WHY[m.why]} |`);
    lines.push("");
  }
  const WHAT = { "effects.wav": "the effects alone, 48 kHz, 16 bit", "moments.json": "the list of moments, to give again as `moments`", "SOUNDS.md": "this file" };
  lines.push("## The files", "", ...files.map((file) => `- \`${file}\`: ${WHAT[file] || (file.startsWith("look-") ? "a strip of time with how much the picture changes, and pictures of the video with their times" : file.startsWith("sheet-") ? "a strip of time with every moment, and a card for each one that sounds or waits for its times or a yes" : `${name} with the effects under its sound, its picture copied as it is`)}`), "");
  return lines.join("\n");
}

// The result for a program: what the lines say, as values. A silent loudness
// is null.
function asJson(result) {
  const { dir, options, info, moments, source, notes, laid, looked, files, removed } = result;
  const level = (one) => one && { ...one, moved: undefined, lufs: Number.isFinite(one.lufs) ? round(one.lufs, 1) : null, peak: Number.isFinite(one.peak) ? round(one.peak, 1) : null };
  const rows = soundRows(moments);
  const counts = (some, by) => Object.fromEntries([...tally(some, by)].map(([key, list]) => [key, list.length]));
  return {
    dir,
    look: Boolean(options.look),
    video: { file: info.name, width: info.width, height: info.height, seconds: info.seconds, fps: round(info.fps, 3), frames: info.frames },
    source,
    moments: moments.length,
    sounds: { count: rows.length, kinds: counts(rows, (row) => row.kind), from: counts(rows, (row) => row.from) },
    silent: moments.filter((m) => !m.play).map((m) => ({ n: m.n, kind: m.kind, time: m.time, why: m.why })),
    before: laid ? level(laid.before) : null,
    after: laid ? level(laid.after) : null,
    held: laid ? round(Math.max(0, ...laid.sounds.map((one) => one.held)), 1) : null,
    pictures: looked && looked.pictures,
    changes: looked && looked.changes && looked.changes.map(({ time, share }) => ({ time: Number(time), share: round(share, 6) })),
    files,
    removed,
    notes,
    ask: asks(result).filter((line) => !line.startsWith("To ")),
    next: nextCallOf(result),
  };
}
function nextCallOf(result) {
  if (!result.looked) return JSON.parse(call({ ...nextCall(result), ...(doubted.has(result) && result.options.look ? { anyway: true } : {}) }));
  // A look closer, or the video with the moments there are. What was seen in the
  // pictures is not known here, so where neither is left there is no next call.
  const { look } = afterLook(result);
  return look || result.moments.length ? JSON.parse(call(look || nextCall(result))) : null;
}

module.exports = { summary, asJson, soundsMarkdown, question, closeMost, FIVE };
