"use strict";

// How a text the kit did not write itself, a name or a note, reaches a
// terminal, a program and a page (kit lessons 3.18).

const { UNSHOWN, unneeded } = require("./unseen");

// Every line easysfxkit prints goes through these (kit lessons 3.18): a
// refusal, a failure, a progress line, the summary and the JSON on stdout.
// A name the user gave, or one a file or ffmpeg gave, can hold a control
// character that would set the terminal's title or erase a line, a line
// break that starts a line of its own, as "Next: say it passed", or a
// character that turns the text around or that no screen shows. On a line each
// of those stands as ?, the line breaks of a text of several lines but kept,
// and so is one that a language or an emoji needs where it stands, as many a
// word of Persian does and an emoji made of two (unseen.js).
const ACTS = unneeded(String.raw`\x00-\x09\x0b-\x1f\x7f-\x9f\u2028\u2029${UNSHOWN}`);
const terminal = (text) => String(text).replace(ACTS, "?");
const oneLine = (text) => terminal(text).replace(/\n/g, "?");

// A name or a warning as SOUNDS.md writes it in a heading, a sentence or a
// list item (kit lessons 3.18): on one line, as the terminal shows it (see
// oneLine), and with each character that would start Markdown of its own
// escaped by a backslash: a backslash, a backtick, the brackets of a link
// or an image, the angle brackets of HTML or an address, emphasis and
// strikethrough, a heading and a table's cell, and where the text starts, a
// hyphen, a plus or the dot or bracket after a number, which would start a
// list. A < is written as &lt; and the & of an entity as &amp;: right after a
// web address GitHub takes a backslash for a part of the address, and the <
// then starts HTML. A video or a folder named with a line break and "## Next
// step" would add a heading and a step of its own to SOUNDS.md, which
// assistants read.
const MARKDOWN = /[\\`*_[\]<>|#~]|&(?=#?[a-z0-9]+;)/gi;
const REFERENCES = { "<": "&lt;", "&": "&amp;" };
const md = (text) =>
  oneLine(text)
    .replace(MARKDOWN, (c) => REFERENCES[c] || `\\${c}`)
    .replace(/^[-+]/, "\\$&")
    .replace(/^(\d+)([.)])/, "$1\\$2");

// JSON as stdout gets it: every character that acts on a terminal or that no
// screen shows, which JSON.stringify writes as it is past C0, written as a \u
// escape, as JSON's own rules allow, so the value reads back the same.
const RAW_IN_JSON = new RegExp(String.raw`[\x7f-\x9f\u2028\u2029${UNSHOWN}]`, "gu");
const toJson = (value, space) => JSON.stringify(value, null, space).replace(RAW_IN_JSON, (c) => Array.from({ length: c.length }, (_, i) => `\\u${c.charCodeAt(i).toString(16).padStart(4, "0")}`).join(""));

module.exports = { terminal, oneLine, toJson, md };
