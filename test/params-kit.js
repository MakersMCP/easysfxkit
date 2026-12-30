"use strict";

// What the tests of the parameters share (params.test.js, params-text.test.js):
// a run made with them, and the ends of the kit's sentences about their file.

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { dir, CLI, film } = require("./helpers");
const { cut } = require("../skills/easysfxkit/scripts/lib/params");

// A video a run may be given, and a folder it may be told to write in.
const fixture = (name) => ({ file: film(`${name}.mp4`) });
const outDir = (name) => path.join(dir, name);

const escapedRe = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
const first = (text) => String(text).split("\n")[0];
const write = (name, value) => {
  const file = path.join(dir, name);
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
  return file;
};
const kit = (argv, options = {}) => spawnSync(process.execPath, [CLI, ...argv], { cwd: dir, encoding: "utf8", timeout: 300000, ...options });
const runParams = (params, options = {}) => kit(["--params", "-"], { ...options, input: typeof params === "string" ? params : JSON.stringify(params) });
// A file of parameters as the kit's words name it: its path cut after 100
// characters, as lib/params.js cuts it, which a long TMPDIR makes a test's
// paths reach.
const asNamed = (file) => cut(file);
// What a refusal of a --params-once run says at its end of the file: left
// where the kit refused its parameters, removed where it took them.
const leftAs = (file) => `, and ${asNamed(file)} was left as it was`;
const removedAs = (file) => `, and ${asNamed(file)} was removed`;
const HOW = 'give the parameters as one JSON object, like {"video": "demo.mp4", "add": ["12.3 click"]}';
// What a refusal of a member the kit does not know says after its name.
const KNOWN = "; the parameters are video, moments, out, add, skip, kinds, mouse, keyboard, level, keys-level, sound-tracks, look, anyway, json";
// A video no run finds, so a run given it ends before any work.
const NO_VIDEO = "no-video.mp4";
const notThere = (more = "") => `easysfxkit: Cannot read ${NO_VIDEO}: no such file${more}\n`;

module.exports = { fixture, outDir, escapedRe, first, write, kit, runParams, asNamed, leftAs, removedAs, HOW, KNOWN, NO_VIDEO, notThere };
