"use strict";

// Forty takes of each key held against the numbers it has to measure, which were
// written down before any of them was made (TARGETS in helpers-sound.js).

const { test } = require("node:test");
const { TARGETS, holds } = require("./helpers-sound");

for (const name of Object.keys(TARGETS).filter((one) => /^(laptop|mechanical)-/.test(one))) test(`${name} measures what it has to`, () => holds(name));
