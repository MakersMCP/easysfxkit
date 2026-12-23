"use strict";

// A run that ended well, for the tests of the out folder (out.test.js): the
// files a run writes, small ones of plain text, and their record, put in the
// folder named, as run.js does with what it made.

const fs = require("node:fs");
const { begin, claim, record, NAMES, NEW } = require("../../skills/easysfxkit/scripts/lib/out");

const [dir, ...more] = process.argv.slice(2);
const names = ["effects.wav", "SOUNDS.md", "sheet-1.png", "video.mp4", ...more];
(async () => {
  const run = begin(dir);
  await claim(dir, NAMES, [], run.way);
  for (const name of names) fs.writeFileSync(run.file(name), `an earlier ${name}\n`, NEW);
  await run.removes([...names, "moments.json"]);
  await record(run, { kit: "easysfxkit", version: 1, made: "an earlier run", video: { file: "demo.mp4" }, moments: [] });
  await run.commit();
})();
