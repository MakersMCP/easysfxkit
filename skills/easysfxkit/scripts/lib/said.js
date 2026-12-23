"use strict";

// What ffmpeg printed on its error output, kept within a bound. A video of a few
// kilobytes can have it print gigabytes: an MP4's index may point millions of
// packets at the same few bytes, and each of them is an error of its own. Held
// whole that took all of a machine's memory, and past 512 MB, more than Node puts
// into one string, it ended the run with a trace of Node's in place of the kit's
// words. Why ffmpeg failed is said early and summed up last, so the start and the
// end are kept, and of what lies between them the lines that say a file is cut
// short, which the kit looks for (unread.js).

const { StringDecoder } = require("node:string_decoder");

// The most characters kept of the start, and of the end twice as many.
const KEPT = 200000;
// The lines of the middle that are kept, and how many of them.
const TELLS = /corrupt|partial file|ended prematurely/i;
const TOLD = 100;
// Past this many bytes there is nothing more to learn, and what goes on is
// ffmpeg failing at one packet after another: run() stops it there. ffmpeg 6.1
// writes little more than a megabyte of errors in a second.
const LOUD = 8 * 1048576;

function saying() {
  const decoder = new StringDecoder("utf8");
  let start = "";
  let full = false;
  const told = [];
  let end = "";
  let bytes = 0;
  // Takes text off the front of `end`, up to the end of a line, once there is
  // twice as much as is kept.
  const trim = () => {
    if (end.length <= 2 * KEPT) return;
    const line = end.indexOf("\n", end.length - KEPT);
    const from = line < 0 ? end.length - KEPT : line + 1;
    const gone = end.slice(0, from);
    end = end.slice(from);
    if (told.length < TOLD && TELLS.test(gone)) told.push(...gone.split("\n").filter((text) => text.length < 2000 && TELLS.test(text)).slice(0, TOLD - told.length));
  };
  return {
    add(chunk) {
      bytes += chunk.length;
      let text = decoder.write(chunk);
      if (!full) {
        const line = start.length + text.length > KEPT ? text.indexOf("\n", Math.max(0, KEPT - start.length)) : -1;
        const upTo = line < 0 ? text.length : line + 1;
        start += text.slice(0, upTo);
        text = text.slice(upTo);
        full = line >= 0 || start.length > 4 * KEPT;
      }
      end += text;
      trim();
    },
    get loud() {
      return bytes > LOUD;
    },
    text() {
      const more = told.map((line) => `${line}\n`).join("");
      return start + more + end + decoder.end();
    },
  };
}

module.exports = { saying, LOUD };
