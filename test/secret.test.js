"use strict";

// Nothing a run gives tells which letters were typed: not a sound, a time, a
// sheet, a word of its texts, a list, or what it says when it is refused. Two
// lists that differ in the text alone, as long as each other, give the same
// bytes.

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { dir, film, withParams } = require("./helpers");
const { stepsJson, step, pressed, gathered, refusal } = require("./helpers-moments");

// As long as each other, of other letters, cases, signs and spaces.
const TEXTS = ["hunter2 Secret!", "qQ9 -zzzzzzzzzz"];
const KEYS = ["p", "w"];
const steps = (i) => ({
  ...stepsJson({ text: TEXTS[i], video: { width: 160, height: 96, fps: 25, frames: 125 } }),
  pages: [],
  steps: [step(1, "type", 10, 60, { text: TEXTS[i], label: `Type ${TEXTS[i]}`, ...pressed(12, 80, 40) }), step(2, "key", 70, 72, { key: KEYS[i], label: `Press ${KEYS[i]}` }), step(3, "click", 80, 90, { ...pressed(82, 80, 40), text: TEXTS[i], target: TEXTS[i] })],
});

test("the texts of this test are as long as each other and differ in every place", () => {
  assert.equal(TEXTS[0].length, TEXTS[1].length);
  assert.ok([...TEXTS[0]].every((ch, i) => ch !== TEXTS[1][i]));
});

test("two demos that differ in what was typed alone give the same files, byte for byte, the same words and the same JSON, with the letters played and with them silent", () => {
  const video = film("typed.mp4", { seconds: 5 });
  for (const params of [{ add: ["2"] }, {}, { look: true }, { skip: "3" }]) {
    const seen = TEXTS.map((text, i) => {
      const home = fs.mkdtempSync(path.join(dir, "typed-"));
      fs.copyFileSync(video, path.join(home, "demo.mp4"));
      fs.writeFileSync(path.join(home, "steps.json"), JSON.stringify(steps(i)));
      const said = [];
      for (const json of [false, true]) {
        const run = withParams({ video: "demo.mp4", out: "out", ...params, ...(json ? { json } : {}) }, { cwd: home });
        assert.equal(run.status, 0, run.stderr);
        said.push(run.stdout, run.stderr);
      }
      const files = fs.readdirSync(path.join(home, "out")).sort();
      for (const word of [text, text.split(" ")[0], ...(i ? [] : ["hunter", "Secret"])]) {
        for (const one of said) assert.ok(!one.includes(word), `${word} in what the run says`);
        for (const file of files) assert.ok(!fs.readFileSync(path.join(home, "out", file)).includes(word), `${word} in ${file}`);
      }
      return { said, files: files.map((file) => [file, crypto.createHash("sha256").update(fs.readFileSync(path.join(home, "out", file))).digest("hex")]) };
    });
    assert.deepEqual(seen[0], seen[1], JSON.stringify(params));
    assert.ok(seen[0].files.length >= (params.look ? 3 : 5), JSON.stringify(seen[0].files));
  }
});

test("the length of the text alone is used, so another length gives another run: this test sees a difference where there is one", async () => {
  const at = async (text) => (await gathered({ add: ["5"] }, { given: stepsJson({ text }) })).moments;
  assert.deepEqual(await at("aaaa bbbb"), await at("B7!x\nq 0%"));
  assert.notDeepEqual(await at("aaaa bbbb"), await at("aaaa bbb"));
});

test("no refusal of a steps.json and no note says a word of its text or a key that was pressed", async () => {
  const word = /hunter|Secret|Meta|\bw\b/;
  const video = { frames: 714 };
  const typed = (more) => ({ given: { ...stepsJson({ text: TEXTS[0], video }), ...more } });
  const bad = stepsJson({ text: TEXTS[0] });
  const wrong = [
    [{ skip: "5.99" }, typed()],
    [{ skip: "5.1" }, typed()],
    [{ add: ["99"] }, typed()],
    [{}, typed({ version: 2 })],
    [{}, typed({ video: { ...bad.video, frames: 3 } })],
    [{}, { given: { ...bad, steps: bad.steps.map((one) => (one.action === "type" ? { ...one, endFrame: TEXTS[0] } : one)) } }],
    [{}, { given: { ...bad, steps: bad.steps.map((one) => (one.action === "type" ? { ...one, text: Array(1000).fill(TEXTS[0]).join("") } : one)) } }],
  ];
  for (const [params, more] of wrong) {
    const said = await refusal(params, more);
    assert.notEqual(said, "taken", JSON.stringify(params));
    assert.doesNotMatch(said, word);
  }
  const key = { ...bad, steps: bad.steps.map((one) => (one.action === "key" ? { ...one, key: "Meta+w" } : one)) };
  assert.doesNotMatch((await gathered({}, { given: key })).notes.join("\n"), word);
});
