"use strict";

// easyscreenshotkit's steps.json as moments: what its recorder pressed, typed,
// scrolled and opened, in the frames of the demo.mp4 it was written beside. It
// says when each press was made, but not when each letter was typed.
//
// What its fields mean, by its own code (lib/demo.js and lib/record.js there,
// version 1 of the file, written by 0.1.1 to 0.2.2): a frame is a time in the
// video, to the millisecond, times the rate, to the nearest whole number;
// `pressedFrame` is when the button goes down, `at` where, in the video's own
// pixels; a `type` step presses into its field first, starts to type 0.15 s
// later, and goes on for a moment after the last letter; a `key` step presses
// its key as it starts; a page's `startFrame` is when it comes on camera.

const { frameNumber, frameTime, micro } = require("./probe");
const { SOUNDS, moment, seeds, unusable, isObject, whole } = require("./list");

const KIND = "demo";
const FORMAT = 1;
// How long after its press into a field the recorder starts to type.
const SETTLE = 0.15;
// A text the recorder types holds 500 characters at most, so a longer one is
// no text it typed.
const TEXT_MOST = 999;
// Two rates this near are one: 29.97 and 30000/1001.
const SAME_RATE = 0.001;

// The key a `key` step presses, of the three the kit's keyboards have: which of
// the others it was is told nowhere. In Meta+Enter it is the last one.
function keyKind(name) {
  const last = typeof name === "string" ? name.slice(name.lastIndexOf("+") + 1) : "";
  return last === "Enter" ? "enter" : last === "Space" ? "space" : "letter";
}

// The moments of a steps.json, without numbers, in the order of time, a press
// before what it brings: the parsed object, the file's name for messages, and
// the video's Probe. Gives { moments, notes }. Refused where it is of another
// kind, version or video, or holds what its recorder does not write.
function readSteps(value, name, info) {
  const refused = (why) => unusable(name, why);
  if (value.kind !== KIND) throw refused("it is not of a demo: easysfxkit reads the steps.json easyscreenshotkit writes beside its demo.mp4");
  if (value.version !== FORMAT) throw refused(`it has another version than ${FORMAT}, the one this easysfxkit reads`);
  if (!Array.isArray(value.steps)) throw refused("it has no list of steps");
  if (value.pages !== undefined && !Array.isArray(value.pages)) throw refused("its pages are no list");
  const { video } = value;
  // The size, the rate and the number of pictures tell whose it is; the presses
  // decide nothing.
  const other = isObject(video) ? [["size", video.width === info.width && video.height === info.height], ["frame rate", Number.isFinite(video.fps) && Math.abs(video.fps - info.fps) <= SAME_RATE], ["number of pictures", video.frames === info.frames]].filter(([, same]) => !same).map(([what]) => what) : null;
  if (!other) throw refused("it does not say which video it is for");
  if (other.length) throw refused(`it is of another video, as its ${other.join(" and its ")} ${other.length === 1 ? "is" : "are"} not this one's`);

  const found = [];
  let alone = 0;
  // A frame a step names, held to the video: a step may end where the video
  // does, one frame past its last.
  const frameOf = (step, field, place, most = info.frames - 1) => {
    if (!whole(step[field], 0, most)) throw refused(`${place} has ${field === "endFrame" ? "an" : "a"} ${field} that is no frame of the video`);
    return step[field];
  };
  const add = (kind, at, more = {}) => {
    const time = micro(at);
    const long = more.end === undefined ? {} : { end: Math.max(time, micro(more.end)) };
    const m = { kind, time, frame: frameNumber(info, time), sure: 1, from: "steps", by: "press", side: 0, play: kind === "click" || kind === "keys", why: null, sound: SOUNDS.get(kind)[0], ...more, ...long };
    if (long.end !== undefined) m.endFrame = frameNumber(info, m.end);
    if (!m.play && !m.why) m.why = "kind";
    found.push(m);
    return m;
  };
  const ending = (step, place) => {
    const end = frameOf(step, "endFrame", place, info.frames);
    return end < info.frames ? frameTime(info, end) : info.seconds;
  };

  for (const [i, step] of value.steps.entries()) {
    const place = `step ${i + 1}`;
    if (!isObject(step) || typeof step.action !== "string") throw refused(`${place} is no step of a demo`);
    let pressed = null;
    if (step.pressedFrame !== undefined) {
      pressed = frameTime(info, frameOf(step, "pressedFrame", place));
      const x = Array.isArray(step.at) ? step.at[0] : undefined;
      if (!Number.isFinite(x)) throw refused(`${place} was pressed and does not say where`);
      add("click", pressed, { side: Math.round(Math.max(-1, Math.min(1, (2 * x) / info.width - 1)) * 100) / 100 + 0 });
    }
    if (step.action === "type") {
      const count = typeof step.text === "string" ? [...step.text.slice(0, 2 * TEXT_MOST + 2)].length : 0;
      if (!count || count > TEXT_MOST) throw refused(`${place} types, and does not say a text its recorder could have typed`);
      const end = ending(step, place);
      const from = pressed === null ? frameTime(info, frameOf(step, "startFrame", place)) : pressed + SETTLE;
      add("keys", Math.min(from, Math.max(end, pressed ?? 0), info.seconds - 1e-6), { end, play: false, why: "typing", keys: [], count });
    } else if (step.action === "key") {
      alone++;
      const at = frameTime(info, frameOf(step, "startFrame", place));
      add("keys", at, { end: at, keys: [{ time: at, frame: frameNumber(info, at), key: keyKind(step.key), play: true, seed: 0 }] });
    } else if (step.action === "scroll") add("scroll", frameTime(info, frameOf(step, "startFrame", place)), { end: ending(step, place) });
  }
  for (const [i, page] of (value.pages || []).entries()) {
    const place = `page ${i + 1}`;
    if (!isObject(page)) throw refused(`${place} is no page of a demo`);
    if (i) add("cut", frameTime(info, frameOf(page, "startFrame", place)));
  }

  // By time, and at one time a click, then keys, then the rest.
  const rank = (m) => ["click", "keys"].indexOf(m.kind) + 1 || 3;
  found.sort((a, b) => a.time - b.time || rank(a) - rank(b));
  const seedFor = seeds();
  for (const m of found) {
    m.seed = seedFor(m.frame);
    if (m.keys && m.keys.length) m.keys[0].seed = m.seed;
  }
  const notes = alone ? [`${name} has no press time for a key pressed by itself, so ${alone === 1 ? "one key sits" : `${alone} keys sit`} where ${alone === 1 ? "its step starts" : "their steps start"}, which is about right and not to the frame`] : [];
  return { moments: found.map(moment), notes };
}

module.exports = { readSteps };
