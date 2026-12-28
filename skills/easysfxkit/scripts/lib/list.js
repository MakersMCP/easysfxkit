"use strict";

// moments.json, the kit's own list: how a moment is made whole, how a list is
// read back, also one a person changed, and how it is written.

const { ArgumentError } = require("./errors");
const { cut } = require("./params");
const { frameNumber, micro } = require("./probe");
const { FASTEST, SOUNDS_MOST } = require("./words");
const version = require("./version");

// The format a list has, by its `version`.
const FORMAT = 1;

// The sounds each kind of moment may have, the first where nothing says which.
const SOUNDS = new Map([["click", ["click", "tap"]], ["keys", ["laptop", "mechanical"]], ["scroll", ["slide"]], ["slide", ["slide"]], ["cut", ["whoosh-in"]], ["popup", ["pop"]]]);
// The kinds that last for a stretch of time.
const LONG = new Set(["keys", "scroll", "slide"]);
const SOURCES = ["steps", "add", "picture", "list"];
const WHYS = ["kind", "skip", "typing", "close", "added", "maybe", "list"];
const KEYS = ["letter", "space", "enter"];

// Under this a moment is a maybe, and silent until its number is in `add`.
const SURE = 0.6;
// The most moments of one run, sounding or not, and letters in one list, so
// that a list a run writes stays under what json.js reads.
const MOMENTS_MOST = 5000;
const LETTERS_MOST = 2 * SOUNDS_MOST;
// The highest number `add` and `skip` can name.
const NUMBER_MOST = 99999;

// The seeds of a run: 16 times the frame number, and a count from 0 for each
// further sound on that frame. A seed the list has is never given again, so a
// new sound changes none that was there.
function seeds(used = []) {
  const taken = new Set(used);
  const next = new Map();
  return (frame) => {
    let k = next.get(frame) || 0;
    while (taken.has(16 * frame + k)) k++;
    next.set(frame, k + 1);
    taken.add(16 * frame + k);
    return 16 * frame + k;
  };
}

// A row of numbers from 0 to 1 that is the same for the same seed (mulberry32).
function chance(seed) {
  let a = (seed ^ 0x5f3759df) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// `count` letters typed from `from` to `to`: the first at the start, the last
// at the end, the gaps between them uneven by the seed alone, and none under
// 45 ms where there is room. Where each letter falls comes from how many they
// are and from the stretch, never from what they are.
const NEAREST = 0.045;
function spread(count, from, to, seed) {
  if (count === 1) return [micro(from)];
  const random = chance(seed);
  // Now and then a gap twice as long, as between two words.
  const share = Array.from({ length: count - 1 }, () => (0.35 + random()) * (random() < 0.12 ? 2 : 1));
  const all = share.reduce((sum, w) => sum + w, 0);
  const least = Math.min(NEAREST, (to - from) / (count - 1));
  const room = to - from - least * (count - 1);
  let at = from;
  const times = [micro(from)];
  for (const w of share) times.push(micro((at += least + (room * w) / all)));
  times[count - 1] = micro(to);
  return times;
}

// Whether that many keys may be typed in that many seconds, by the rule `add`
// has for a stretch (words.js).
const fits = (count, seconds) => count === 1 || count <= Math.ceil(seconds * FASTEST - 1e-6);

// The latest a letter may start, as a sound has to start inside the video: on the
// last picture, or a frame before the end of a last screen that stands on by the
// file's length alone (probe()'s `stands`).
const latest = (info) => (info.stands === null ? info.times[info.frames - 1] : Math.max(info.stands, info.seconds - 1 / info.fps));

// `count` letters over the stretch of a moment, all of them
// `letter`, which then ends on its last one, at `latest` at the latest.
function typeOut(count, m, info, seedFor) {
  m.end = count === 1 ? m.time : micro(Math.min(m.end, Math.max(m.time, latest(info))));
  m.endFrame = frameNumber(info, m.end);
  m.keys = spread(count, m.time, m.end, m.seed).map((time, i) => {
    const frame = frameNumber(info, time);
    return { time, frame, key: "letter", play: true, seed: i ? seedFor(frame) : m.seed };
  });
}
// Whether that many keys may be typed in the stretch a moment has for them.
const roomFor = (count, m, info) => fits(count, Math.min(m.end, latest(info)) - m.time);

// A moment with its members in the order every list has them, and only those
// its kind has.
function moment(m) {
  const out = { ...(m.n === undefined ? {} : { n: m.n }), kind: m.kind, time: m.time, frame: m.frame };
  if (LONG.has(m.kind)) Object.assign(out, { end: m.end, endFrame: m.endFrame });
  Object.assign(out, { sure: m.sure, from: m.from });
  if (m.kind === "click") out.by = m.by;
  Object.assign(out, { side: m.side, play: m.play, why: m.play ? null : m.why, sound: m.sound, seed: m.seed });
  if (m.kind === "keys") {
    out.keys = m.keys;
    if (!m.keys.length) out.count = m.count;
  }
  return out;
}

// A refusal of a list or a steps.json: `why` alone is what a note says of the
// one beside the video.
const unusable = (name, why) => Object.assign(new ArgumentError(`Cannot use ${cut(name)}: ${why}`), { why });

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const whole = (value, least, most) => Number.isSafeInteger(value) && value >= least && value <= most;

// What each member of a moment in a list may be, in words for a refusal, which
// names the member and its place and never what stands there (kit lessons
// 3.25). `frame` and `endFrame` are for people: what counts is the time.
const MOMENT = {
  n: [(v) => whole(v, 1, NUMBER_MOST), `a whole number from 1 to ${NUMBER_MOST}`],
  kind: [(v) => SOUNDS.has(v), `one of ${[...SOUNDS.keys()].join(", ")}`],
  time: [(v) => Number.isFinite(v) && v >= 0, "a number of seconds from the first picture"],
  frame: [(v) => whole(v, 0, 1e9), "a whole number"],
  end: [(v) => Number.isFinite(v) && v >= 0, "a number of seconds from the first picture"],
  endFrame: [(v) => whole(v, 0, 1e9), "a whole number"],
  sure: [(v) => Number.isFinite(v) && v >= 0 && v <= 1, "a number from 0 to 1"],
  from: [(v) => SOURCES.includes(v), `one of ${SOURCES.join(", ")}`],
  by: [(v) => v === "press" || v === "answer", "press or answer"],
  side: [(v) => Number.isFinite(v) && v >= -1 && v <= 1, "a number from -1, left, to 1, right"],
  play: [(v) => typeof v === "boolean", "true or false"],
  why: [(v) => v === null || WHYS.includes(v), `null or one of ${WHYS.join(", ")}`],
  sound: [(v) => typeof v === "string", "the name of a sound"],
  seed: [(v) => whole(v, 0, 2 ** 31), "a whole number from 0 to 2147483648"],
  keys: [(v) => Array.isArray(v), "a list of keys"],
  count: [(v) => whole(v, 1, 999), "how many keys were typed, 1 to 999"],
};
const LETTER = { time: MOMENT.time, frame: MOMENT.frame, key: [(v) => KEYS.includes(v), `one of ${KEYS.join(", ")}`], play: MOMENT.play, seed: MOMENT.seed };

// Holds an entry to its table: every member known, and each what it may be.
function held(entry, table, needed, refuse) {
  if (!isObject(entry)) throw refuse("is no JSON object");
  for (const name of needed) if (entry[name] === undefined) throw refuse(`has no ${name}`);
  for (const [name, value] of Object.entries(entry)) {
    if (!Object.hasOwn(table, name)) throw refuse(`has a member this version does not know: it takes ${Object.keys(table).join(", ")}`);
    const [good, takes] = table[name];
    if (!good(value)) throw refuse(`has ${/^(e|n$)/.test(name) ? "an" : "a"} ${name} that is not ${takes}`);
  }
}

// The moments of a list of the kit's own, whole and in the order of their
// numbers: the parsed object, the file's name for messages, and the video's
// Probe. What a person left out is filled in: only n, kind and time are
// needed. Refused with the place of what is wrong where it is of another
// video, or holds what no moment can be.
function readList(value, name, info) {
  const refused = (why) => unusable(name, why);
  if (value.kit !== "easysfxkit") throw refused("it is no list easysfxkit wrote");
  if (value.version !== FORMAT) throw refused(`it has another version than ${FORMAT}, the one this easysfxkit reads, so another easysfxkit wrote it`);
  if (!isObject(value.video) || typeof value.video.picture !== "string") throw refused("it does not say which video it is for");
  if (value.video.picture !== info.picture) throw refused(`it was made for another video than ${cut(info.name)}, as their pictures are not the same, and a copy that was coded again counts as another: give the video it was made for, or give this one's moments with add`);
  if (!Array.isArray(value.moments)) throw refused("it has no list of moments");
  if (value.moments.length > MOMENTS_MOST) throw refused(`it has ${value.moments.length} moments, and easysfxkit takes ${MOMENTS_MOST} at most`);
  const seen = new Set();
  let keysIn = 0;
  for (const [i, entry] of value.moments.entries()) {
    const numbered = isObject(entry) && MOMENT.n[0](entry.n);
    const refuse = (why) => refused(`${numbered ? `moment ${entry.n}` : `entry ${i + 1} of its moments`} ${why}`);
    held(entry, MOMENT, ["n", "kind", "time"], refuse);
    if (seen.has(entry.n)) throw refused(`it has two moments with the number ${entry.n}`);
    seen.add(entry.n);
    if (!(entry.time < info.seconds)) throw refuse("is past the end of the video");
    if (entry.end !== undefined && !LONG.has(entry.kind)) throw refuse("has an end, which only keys, scroll and slide have");
    // Of a run of keys that has them, the keys say when it starts and ends.
    if (entry.end !== undefined && !(entry.keys && entry.keys.length)) {
      if (!(entry.end >= entry.time)) throw refuse("ends before it starts");
      if (entry.end > info.seconds) throw refuse("ends past the end of the video");
    }
    if (entry.by !== undefined && entry.kind !== "click") throw refuse("has a by, which only a click has");
    if (entry.kind !== "keys" && (entry.keys !== undefined || entry.count !== undefined)) throw refuse("has keys, which only a moment of the kind keys has");
    if (entry.sound !== undefined && !SOUNDS.get(entry.kind).includes(entry.sound)) throw refuse(`has a sound its kind does not take: ${SOUNDS.get(entry.kind).join(" or ")}`);
    for (const [k, key] of (entry.keys || []).entries()) {
      const wrong = (why) => refused(`key ${k + 1} of moment ${entry.n} ${why}`);
      held(key, LETTER, ["time"], wrong);
      if (!(key.time < info.seconds)) throw wrong("is past the end of the video");
      if (k && !(key.time >= entry.keys[k - 1].time)) throw wrong("comes before the key in front of it");
    }
    keysIn += (entry.keys || []).length;
    if (keysIn > LETTERS_MOST) throw refused(`it has more than ${LETTERS_MOST} keys`);
  }
  const given = [...value.moments].sort((a, b) => a.n - b.n);
  const seedFor = seeds(given.flatMap((m) => [m.seed, ...(m.keys || []).map((key) => key.seed)]).filter((seed) => seed !== undefined));
  return given.map((m) => {
    const refuse = (why) => refused(`moment ${m.n} ${why}`);
    // A run of keys is moved by the times of its keys, so it starts at the first.
    const time = micro(m.keys && m.keys.length ? m.keys[0].time : m.time);
    const frame = frameNumber(info, time);
    const out = { n: m.n, kind: m.kind, time, frame, sure: m.sure ?? 1, from: m.from || "list", by: m.by || "press", side: m.side ?? 0, sound: m.sound || SOUNDS.get(m.kind)[0] };
    out.play = m.play ?? out.sure >= SURE;
    out.why = out.play ? null : m.why || (m.play === undefined ? "maybe" : "list");
    if (LONG.has(m.kind)) out.end = m.end === undefined ? time : micro(m.end);
    if (m.kind === "keys") heardKeys(m, out, info, refuse);
    out.seed = m.seed ?? m.keys?.[0]?.seed ?? seedFor(frame);
    if (LONG.has(m.kind)) out.endFrame = frameNumber(info, out.end);
    if (m.kind === "keys") {
      if (m.keys && m.keys.length) out.keys = m.keys.map((key, i) => ({ time: micro(key.time), frame: frameNumber(info, micro(key.time)), key: key.key || "letter", play: key.play ?? true, seed: key.seed ?? (i ? seedFor(frameNumber(info, micro(key.time))) : out.seed) }));
      // Typing a person switched on in the file itself, with no time for its
      // letters: they are spread as its number in `add` spreads them.
      else if (out.play) typeOut(out.count, out, info, seedFor);
      else out.keys = [];
    }
    return moment(out);
  });
}

// Holds a moment of keys to what its members say together, and fills in its
// end, which is its last key's where it has them, and its count.
function heardKeys(m, out, info, refuse) {
  if (m.keys && m.keys.length) {
    out.end = micro(m.keys[m.keys.length - 1].time);
    return;
  }
  out.count = m.count ?? 1;
  if (out.play && !roomFor(out.count, out, info)) throw refuse(`is to play ${out.count} keys in ${Number((out.end - out.time).toFixed(3))} s, and easysfxkit takes at most ${FASTEST} a second`);
}

// A run of keys whose every key is silent is a silent moment.
function quiet(m) {
  if (m.play && m.keys.length && !m.keys.some((key) => key.play)) Object.assign(m, { play: false, why: "skip" });
}

// The body of moments.json for a Result: record() of out.js adds the sizes and
// the hashes of the run's files.
function listOf({ info, moments }) {
  return {
    kit: "easysfxkit",
    version: FORMAT,
    made: version,
    video: { file: info.name, width: info.width, height: info.height, fps: Math.round(info.fps * 1000) / 1000, frames: info.frames, picture: info.picture, bytes: info.bytes },
    moments,
  };
}

module.exports = { readList, listOf, moment, latest, typeOut, roomFor, seeds, spread, fits, quiet, unusable, isObject, whole, SOUNDS, LONG, SURE, MOMENTS_MOST, LETTERS_MOST, NUMBER_MOST };
