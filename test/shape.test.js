"use strict";

// The package around the kit: the manifests of each assistant agree on the
// version, the workflows hold what a release rests on, and no text of the kit
// has a sign our texts do not use.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const ROOT = path.join(__dirname, "..");
const text = (name) => fs.readFileSync(path.join(ROOT, name), "utf8");
const json = (name) => JSON.parse(text(name));
const pack = json("package.json");
const MANIFESTS = ["plugin.json", ".claude-plugin/plugin.json", ".codex-plugin/plugin.json", "gemini-extension.json", ".claude-plugin/marketplace.json", "package-lock.json"];

test("every manifest names the kit and its version as package.json does, which lib/version.js holds too", () => {
  assert.equal(require("../skills/easysfxkit/scripts/lib/version"), pack.version);
  for (const name of MANIFESTS) {
    const all = json(name);
    const one = all.plugins ? all.plugins[0] : all;
    assert.deepEqual([one.name, one.version], [pack.name, pack.version], name);
  }
  assert.equal(json("package-lock.json").packages[""].version, pack.version);
  assert.deepEqual([pack.dependencies, pack.devDependencies, pack.scripts.postinstall], [undefined, undefined, undefined]);
});

test("what package.json names is there: the command, which may be run, and the main script, whose readObject and build a program finds by the package's name", () => {
  for (const name of [...Object.values(pack.bin), pack.main, ...pack.files]) assert.ok(fs.existsSync(path.join(ROOT, name)), name);
  assert.ok(fs.statSync(path.join(ROOT, pack.bin.easysfxkit)).mode & 0o100);
  assert.match(text(pack.bin.easysfxkit), /^#!\/usr\/bin\/env node\n/);
  const { readObject, build } = require("..");
  assert.equal(build(readObject({ video: "demo.mp4" })).video, "demo.mp4");
  const codex = json(".codex-plugin/plugin.json");
  for (const name of [codex.interface.composerIcon, codex.interface.logo]) assert.ok(fs.existsSync(path.join(ROOT, name)), name);
  assert.match(text("skills/easysfxkit/SKILL.md"), /^---\nname: easysfxkit\ndescription: [^\n]{40,1024}\n---\n/);
});

test("the workflows run every test on the oldest and the newest ffmpeg of Ubuntu before anything is published, publish checks each manifest's version, each job has a time limit and each action is pinned by its commit", () => {
  const [tests, publish] = [text(".github/workflows/test.yml"), text(".github/workflows/publish.yml")];
  for (const flow of [tests, publish]) {
    for (const [, action] of flow.matchAll(/uses: (\S+)/g)) assert.match(action, /@[0-9a-f]{40}$/);
    assert.match(flow, /os: \[ubuntu-latest, ubuntu-24\.04, ubuntu-22\.04\]/);
    assert.match(flow, /npm test/);
    const jobs = flow.slice(flow.indexOf("\njobs:")).split(/\n {2}(?=\w+:\n)/).slice(1);
    for (const job of jobs) assert.match(job, /\n {4}timeout-minutes: \d+\n/);
  }
  assert.match(tests, /node: \[22, 24\]/);
  assert.match(publish, /\n {4}needs: test\n/);
  assert.match(publish, /npm publish --provenance --access public/);
  for (const name of MANIFESTS.slice(0, 5)) assert.ok(publish.includes(` ${name}`), name);
});

test("no file of the kit holds an em dash or an en dash, a sibling's name in its place, or a step for the terminal in its raw form", () => {
  const all = [];
  const walk = (name) => {
    const at = path.join(ROOT, name);
    if (fs.statSync(at).isDirectory()) for (const one of fs.readdirSync(at)) walk(path.join(name, one));
    else all.push(name);
  };
  ["skills", "README.md", "SECURITY.md", "package.json", ...MANIFESTS, ".github/workflows"].forEach(walk);
  // draw.js draws such dashes in names as plain ones.
  for (const name of all.filter((one) => !/draw\.js$/.test(one))) assert.doesNotMatch(text(name), /[\u2013\u2014\x1b]/, name);
  // The shared files alone speak of their other kits.
  const shared = new Set(["params.js", "links.js", "given.js", "kinds.js", "unseen.js", "program.js"]);
  for (const name of all.filter((one) => /\.(js|json|yml)$/.test(one) && !shared.has(path.basename(one)))) assert.doesNotMatch(text(name), /musicfit/, name);
});
