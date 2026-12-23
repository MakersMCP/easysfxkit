"use strict";

// What the tests of the moments share: a steps.json as easyscreenshotkit 0.2.2
// writes one, a call taken as a run takes it, and a Result made up by hand.

const fs = require("node:fs");
const path = require("node:path");
const { dir, LIB, probed } = require("./helpers");
const { gather } = require(path.join(LIB, "moments"));
const { forgetGiven } = require(path.join(LIB, "given"));
const { readObject, build } = require("../skills/easysfxkit/scripts/easysfxkit");

// A video of 23.8 s at 30 pictures a second, as the demo below is of.
const demo = (more = {}) => ({ ...probed({ seconds: 23.8, fps: 30 }), ...more });

const page = (n, startFrame, endFrame) => ({ n, url: `https://site.example/${n}`, title: `Page ${n}`, start: startFrame / 30, end: endFrame / 30, startFrame, endFrame });
const step = (n, action, startFrame, endFrame, more = {}) => ({ n, action, label: `Step ${n}`, start: startFrame / 30, end: endFrame / 30, startFrame, endFrame, page: "https://site.example/1", ...more });
const pressed = (frame, x, y = 400) => ({ target: "#button", at: [x, y], pressedAt: frame / 30, pressedFrame: frame });

// A demo with one of everything its recorder does: numbers 1 to 11 are, in the
// order of time, a scroll, a click that opens page 2, that cut, a click into a
// field, its typing, a key, a click that opens page 3 half a second later, that
// cut, a click, a click at the right edge and a scroll to the end.
function stepsJson({ text = "Calathea orbifolia", video = {}, more = [] } = {}) {
  return {
    version: 1,
    kind: "demo",
    tool: "easyscreenshotkit 0.2.2",
    url: "https://site.example/",
    site: "Site",
    madeAt: "2026-12-23T03:33:44.302Z",
    video: { file: "demo.mp4", width: 1920, height: 1080, fps: 30, frames: 714, duration: 23.8, codec: "h264", encoder: "libx264", ...video },
    gif: null,
    poster: { file: "poster.png", width: 1920, height: 1080, at: 0.962 },
    page: { viewport: { width: 1600, height: 900 }, density: 1.35, box: [160, 112, 1600, 900], framed: true },
    zoom: 1.35,
    pages: [page(1, 0, 185), page(2, 185, 525), page(3, 525, 714)],
    steps: [
      step(1, "visit", 0, 30, { url: "https://site.example/" }),
      step(2, "scroll", 30, 95),
      step(3, "click", 95, 185, { ...pressed(179, 960), opened: "https://site.example/2" }),
      step(4, "wait", 185, 208),
      step(5, "type", 389, 478, { text, ...pressed(414, 480) }),
      step(6, "key", 480, 495, { key: "Enter" }),
      step(7, "click", 495, 525, { ...pressed(510, 811), opened: "https://site.example/3" }),
      step(8, "hover", 530, 540, { at: [100, 100] }),
      step(9, "click", 540, 561, pressed(541, 960)),
      step(10, "click", 561, 636, pressed(586, 1920)),
      step(11, "scroll", 636, 714),
      ...more,
    ],
    notes: [],
  };
}

let files = 0;
// An object, or a text, as a file of its own, by its name in a folder of its own.
function saved(value, name = "steps.json") {
  const folder = path.join(dir, `list-${++files}`);
  fs.mkdirSync(folder);
  const file = path.join(folder, name);
  fs.writeFileSync(file, typeof value === "string" || Buffer.isBuffer(value) ? value : JSON.stringify(value));
  return file;
}

const options = (params) => build(readObject({ video: "demo.mp4", ...params }));

// What a call makes of a list or a steps.json: `given` the object the call
// names, `beside` one that lies beside the video.
async function gathered(params, { info = demo(), given = null, beside = null, name } = {}) {
  try {
    const call = options({ ...params, ...(given ? { moments: saved(given, name || (given.kit ? "moments.json" : "steps.json")) } : {}) });
    return { options: call, info, ...(await gather(call, info, { steps: beside ? saved(beside) : null })) };
  } finally {
    forgetGiven();
  }
}
// Its refusal, in words, with the exit code it ends with.
async function refusal(...call) {
  try {
    await gathered(...call);
  } catch (err) {
    if (err.exitCode !== 2) throw err;
    return err.message;
  }
  return "taken";
}

// The numbers of the moments that play, and why each other does not.
const loud = (moments) => moments.filter((m) => m.play).map((m) => m.n);
const why = (moments) => Object.fromEntries(moments.filter((m) => !m.play).map((m) => [m.n, m.why]));
// A list as moments.json gives it back.
const again = (value) => JSON.parse(JSON.stringify(value));

module.exports = { demo, stepsJson, step, pressed, page, saved, options, gathered, refusal, loud, why, again };
