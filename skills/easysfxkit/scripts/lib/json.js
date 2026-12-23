"use strict";

// The JSON files a run is given: easyscreenshotkit's steps.json and this kit's
// own moments.json. Read whole in one go, as a regular file of 4 MB at most
// that nests 32 levels deep at most, and refused in words that quote nothing
// it holds (kit lessons 3.25, 5.12, 6.14).

const fs = require("node:fs");
const { TextDecoder } = require("node:util");
const { ArgumentError, notFile } = require("./errors");
const { ofFile, keepGiven } = require("./given");
const { cut } = require("./params");

const BYTES = 4 * 1048576;
const DEEPEST = 32;

// Whether a text nests its lists and objects past DEEPEST, by one pass that
// passes over each string: JSON.parse takes one nested thousands deep, and
// what reads it after that runs out of stack.
function tooDeep(text) {
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (quoted) {
      if (c === 0x5c) i++;
      else if (c === 0x22) quoted = false;
    } else if (c === 0x22) quoted = true;
    else if (c === 0x5b || c === 0x7b) {
      if (++depth > DEEPEST) return true;
    } else if (c === 0x5d || c === 0x7d) depth--;
  }
  return false;
}

// The object in the file `at`, named `file` in a refusal. An error of the
// system's keeps its words, as fit for a file that is not there.
function readJson(file, at = file) {
  const refused = (why) => new ArgumentError(`Cannot read ${cut(file)}: ${why}`);
  const changed = keepGiven(at, { once: true });
  if (changed) throw refused(changed);
  let bytes;
  try {
    bytes = ofFile(at, (fd, stat) => {
      if (stat.size > BYTES) return stat.size;
      const all = Buffer.alloc(stat.size);
      let got = 0;
      for (let n; got < all.length && (n = fs.readSync(fd, all, got, all.length - got, got)); ) got += n;
      return all.subarray(0, got);
    });
  } catch (err) {
    throw refused(err.code === "ENOENT" || err.code === "ENOTDIR" ? "no such file" : err.code === "EACCES" || err.code === "EPERM" ? "permission denied" : err.code || err.message);
  }
  if (bytes === null) {
    const stat = fs.statSync(at, { throwIfNoEntry: false });
    throw refused(!stat ? "no such file" : stat.isDirectory() ? "it is a folder" : `it is ${notFile(stat) || "no regular file"}`);
  }
  if (typeof bytes === "number") throw refused(`it is ${(bytes / 1048576).toFixed(1)} MB, and a list of moments takes ${BYTES / 1048576} MB at most`);
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw refused("it is no UTF-8 text");
  }
  if (tooDeep(text)) throw refused(`it nests its lists and objects more than ${DEEPEST} deep`);
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw refused("it is no JSON");
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw refused("it holds no JSON object");
  return value;
}

module.exports = { readJson, BYTES, DEEPEST };
