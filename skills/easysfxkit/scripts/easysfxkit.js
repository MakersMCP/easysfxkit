#!/usr/bin/env node
"use strict";

const os = require("node:os");
const path = require("node:path");
const { fromStart, startFolder, ADDRESS } = require("./lib/place");
const { run } = require("./lib/run");
const { summary, asJson } = require("./lib/summary");
const { oneLine, toJson } = require("./lib/report");
const { stopChildren } = require("./lib/audio");
const { stopAll, PATH_MOST, NAME_MOST, ROOM, OUT_MOST } = require("./lib/out");
const { ArgumentError } = require("./lib/errors");
const { ADD_MOST, parseAdd, parseSkip, parseKinds, parseLook } = require("./lib/words");
const version = require("./lib/version");

const USAGE = `Usage: easysfxkit <video> --add "<time> <sound>" [options]
       easysfxkit --params - | --params-once <file> | --params <file>

Puts clicks, keys and other small sounds on the exact moments of a finished
demo video, under the sound it has. Every sound is made by easysfxkit's own
code, and the picture is copied as it is. Writes the video (video.mp4, or
video.webm for a WebM), effects.wav (the effects alone), moments.json (the
list, to give again), sheet-1.png (what each moment looks like) and SOUNDS.md
(what was done and where to listen).

This version is told where the moments are and does not find them by itself:
give --add, or --moments, or have easyscreenshotkit's steps.json beside the
video. Where nobody knows the times, --look shows them.

Options:
  --add "<time> <sound>"
                    a sound at a time; give it once for each. Sounds: click,
                    tap, key, space, enter, whoosh-in, slide, pop. A stretch,
                    "12.3-13.1 slide", is a slide that long, and
                    "12.3-14.1 keys 18" is 18 keys typed in it. A number
                    alone, "14", switches moment 14 of the list on
  --moments <file>  where the moments are listed: the moments.json of an
                    earlier run or the steps.json of easyscreenshotkit
                    (default: the steps.json beside the video)
  --skip <numbers>  moments that stay silent, e.g. 7,21 or 11.3 for the
                    third key of moment 11
  --kinds <kinds>   which moments of the list sound: clicks, keys, scrolls,
                    slides, cuts, popups, with commas between them, or none
                    for --add alone (default: clicks,keys, and what an
                    earlier moments.json says)
  --mouse <what>    what a click sounds like, of the list and of --add: mouse
                    or tap (default: mouse)
  --keyboard <what> what a key sounds like: laptop or mechanical
                    (default: laptop)
  --level <dB>      every effect louder or quieter, -12 to 12 (default: 0)
  --keys-level <dB> the keys louder or quieter on top of that, -12 to 12
  --sound-tracks <n>
                    which of the video's sound tracks to use, such as 2, or
                    1,2 for two as one (default: those a player plays
                    together)
  --look [<times>]  only look, with no video and no sound. Without moments:
                    look-1.png to look-4.png, pictures of the video each with
                    its time as --add takes it, and how much each changes.
                    With moments: their list, the sheet and SOUNDS.md. With
                    stretches of time, "12.3-14, 20-21.5", 12 at most: those
                    alone, and every picture in them where they have 48 at
                    most. One time, "12.3", is 0.3 s before it to 0.2 s after
  --anyway          go on where the video seems to have such sounds already
  --out <dir>       output folder (default: easysfxkit-<video's name>, and
                    the next free one, as easysfxkit-<name>-2, for a run
                    that goes on from a moments.json)
  --json            print the result as JSON on stdout
  -h, --help
  -v, --version

--params - reads the options as one JSON object from stdin, --params-once
reads them from a file and removes it once they are taken, and --params
reads them from a file and keeps it. Each option is the member named by its
flag without the dashes, add a list of texts, a switch true, and the video
"video", as {"video": "demo.mp4", "add": ["12.3 click"]}. Nothing else is on
the command line then.

Times are seconds from the video's first picture, as 12.3 or 1:05.5, or
frames at the video's own rate, as 375f. The files are files, not addresses.
Needs Node 22 or newer and ffmpeg 4.4 or newer; set FFMPEG_PATH to an
ffmpeg's whole path, or to its name on PATH, to pick it.`;

const VALUED = new Set(["--add", "--moments", "--skip", "--kinds", "--mouse", "--keyboard", "--level", "--keys-level", "--sound-tracks", "--out"]);
const SWITCHES = new Set(["--anyway", "--json"]);
// What each member of the parameters takes: a file's path, a text, a number as
// text or as a JSON number, a list of texts, a text or a list of them, the numbers
// of sound tracks, or a switch. A Map, so __proto__,
// constructor and toString are no members (kit lessons 3.5).
const MEMBERS = new Map([
  ["video", "path"],
  ["moments", "path"],
  ["out", "path"],
  ["add", "list"],
  ["skip", "numbers"],
  ["kinds", "texts"],
  ["mouse", "text"],
  ["keyboard", "text"],
  ["level", "number"],
  ["keys-level", "number"],
  ["sound-tracks", "tracks"],
  ["look", "look"],
  ...[...SWITCHES].map((flag) => [flag.slice(2), "switch"]),
]);
// What a call can have, as a refusal of a member that is none names them.
const KNOWN = `the parameters are ${[...MEMBERS.keys()].join(", ")}`;
// No number or word an option takes is longer, and one past it is refused in
// that option's own words before any pattern reads it.
const WORD_MOST = 100;
const { cut, cutJson, writeAll } = require("./lib/params");
const { tracksAsked } = require("./lib/tracks");

// A value as an option's pattern reads it, or null past WORD_MOST.
const word = (value) => {
  const text = String(value);
  return text.length <= WORD_MOST ? text : null;
};

// A number as people write it. Number() also reads a blank as 0, and takes
// hex and exponents, none of which anyone means here: those read as no number,
// and each flag refuses it in its own words. A JSON number in the parameters
// is that number.
const number = (value) => {
  if (typeof value === "number") return value;
  const text = word(value);
  return text !== null && /^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(text.trim()) ? Number(text) : NaN;
};

// The fewest bytes a path takes once it is made whole, from whatever folder
// a run starts in, and the words that say so of a relative one: a whole
// path as it is once its . and .. are read, a relative one after the root
// at the least, the .. it starts with climbing there. A slash at its end
// counts for nothing.
function whole(value) {
  let plain = path.normalize(String(value));
  if (plain.endsWith(path.sep) && path.dirname(plain) !== plain) plain = plain.slice(0, -1);
  if (path.isAbsolute(plain)) return [Buffer.byteLength(plain), ""];
  const parts = plain.split(path.sep);
  let up = 0;
  while (parts[up] === "..") up++;
  return [1 + Buffer.byteLength(parts.slice(up).join(path.sep)), " at the least from any folder"];
}

// A name of a file or a folder in a path past NAME_MOST characters, more
// than NTFS or ext4 takes, or undefined.
const longName = (value) =>
  String(value)
    .split(process.platform === "win32" ? /[\\/]/ : "/")
    .find((name) => name.length > NAME_MOST);

// A word an option takes in any case, or "" past WORD_MOST, which none is.
const lower = (value) => (word(value) || "").toLowerCase();

// The two readers of options, the command line's words (readArgv) and the
// parameters' JSON object (readObject), fill one record: the raw values by
// option name, `add` a list, the switches and the videos given. build() checks
// that record and makes the options from it, so each value meets the same
// checks and the same words, and none goes back through a reader of words.
const record = (from) => ({ from, raw: new Map(), switches: new Set(), videos: [], help: false, version: false });

function readArgv(argv) {
  const r = record("argv");
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    // Everything after -- is the video, also a name that starts with a dash.
    if (arg === "--") {
      r.videos.push(...argv.slice(i + 1));
      break;
    }
    const eq = arg.indexOf("=");
    const name = arg.startsWith("--") && eq > 0 ? arg.slice(0, eq) : arg;
    if (arg === "-h" || arg === "--help") r.help = true;
    else if (arg === "-v" || arg === "--version") r.version = true;
    else if (SWITCHES.has(arg)) r.switches.add(arg.slice(2));
    else if (name === "--look") {
      const value = name !== arg ? arg.slice(eq + 1) : STRETCHES.test(argv[i + 1]) ? argv[++i] : true;
      if (value === "") throw new ArgumentError("--look= needs stretches of time after it, such as 12.3-14; --look alone looks at the whole video");
      r.raw.set("look", value);
    }
    else if (VALUED.has(name)) {
      const value = name !== arg ? arg.slice(eq + 1) : argv[++i];
      if (value === undefined || value === "" || (name === arg && /^--[a-z]/.test(value))) throw new ArgumentError(`${name} needs a value`);
      if (name === "--add") r.raw.set("add", [...(r.raw.get("add") || []), value]);
      else r.raw.set(name.slice(2), value);
    } else if (arg.startsWith("-") && arg.length > 1) throw new ArgumentError(`Unknown option: ${cut(eq > 0 ? arg.slice(0, eq) : arg)}`);
    else r.videos.push(arg);
  }
  return r;
}

// A value of the parameters as a message shows it: as JSON writes it, a
// number as JavaScript writes it, cut.
const shown = (value) => (typeof value === "number" ? cut(String(value), 60) : cutJson(value, 60));

// What --look takes as its own from the next word: a time or a stretch of time and
// what is written after one, and no name of a video.
const STRETCHES = /^\s*\d[\d.:]*[fs]?\s*(?:[-,]\s*\d[\d.:fs,\s-]*)?$/i;

// What each kind of member takes, in words.
const TAKES = { path: "a file's path", text: "a text", numbers: "a text or a whole number", number: "a text or a finite number", list: "a list of texts", texts: "a text or a list of texts", switch: "true or false", tracks: "the numbers of the video's sound tracks, counted from 1, such as 2 or 1,2", look: 'true or false, or stretches of time such as "12.3-14"' };

function readObject(object) {
  const r = record("params");
  for (const [name, value] of Object.entries(object)) {
    if (name === "help" || name === "version") throw new ArgumentError(`--${name} is not an option of the parameters; see easysfxkit --${name}`);
    const kind = MEMBERS.get(name);
    if (!kind) throw new ArgumentError(name.startsWith("-") ? `Unknown option: ${cut(name)}; the parameters name each option by its flag without the two dashes` : `Unknown option: --${cut(name)}; ${KNOWN}`);
    const label = name === "video" ? name : `--${name}`;
    const text = typeof value === "string";
    const fits = { path: text, text, numbers: text || typeof value === "number", number: text || (typeof value === "number" && Number.isFinite(value)), list: text || Array.isArray(value), texts: text || Array.isArray(value), switch: typeof value === "boolean", tracks: text || typeof value === "number" || Array.isArray(value), look: text || typeof value === "boolean" || Array.isArray(value) };
    if (!fits[kind]) throw new ArgumentError(`${label} takes ${name === "out" ? "a folder's path" : TAKES[kind]}, not ${shown(value)}`);
    // A NUL ends a name for the system and is in no option's value.
    if (text && value.includes("\0")) throw new ArgumentError(`${label} holds a NUL character, which no file's name and no option's value holds`);
    if (name === "video") r.videos = [value];
    else if (value === "") throw new ArgumentError(`${label} needs a value`);
    else if (kind === "switch") {
      if (value) r.switches.add(name);
    } else if (value !== false) r.raw.set(name, kind === "list" && text ? [value] : value);
  }
  return r;
}

// A level in decibels, or 0 where none is given.
function level(name, value) {
  if (value === undefined) return 0;
  const db = number(value);
  if (!(db >= -12 && db <= 12)) throw new ArgumentError(`--${name} takes -12 to 12 dB, for example -3`);
  return db;
}

// The places of the sound tracks a call names, from 0, or null where it names none.
function tracks(value) {
  if (value === undefined) return null;
  const places = Array.isArray(value) || word(value) !== null ? tracksAsked(value) : null;
  if (!places) throw new ArgumentError(`--sound-tracks takes ${TAKES.tracks}`);
  return places;
}

// One word of a few, or null where none is given.
function oneOf(name, value, words) {
  if (value === undefined) return null;
  const said = lower(value);
  if (!words.includes(said)) throw new ArgumentError(`--${name} takes ${words.join(" or ")}`);
  return said;
}

// The options of a run (Options, see the contract), from either reader's
// record. It opens no file, so makersmcp and MakersMCP-Api can judge a call
// with it before a job starts (kit lessons 7.66).
function build(r) {
  const flags = { help: r.help, version: r.version, json: r.switches.has("json") };
  if (flags.help || flags.version) return flags;
  const raw = Object.fromEntries(r.raw);
  // Bounded before any work: a path past PATH_MOST as it is given, or as a
  // whole path from any folder a run starts in, names no file (whole()), and
  // an out folder past OUT_MOST leaves no room for what easysfxkit makes in
  // it. A name past NAME_MOST characters is refused; one its own disk does not
  // take is told once the parameters are taken (files() in lib/place.js).
  const example = r.from === "params" ? '{"video": "demo.mp4", "add": ["12.3 click"]}' : 'easysfxkit demo.mp4 --add "12.3 click"';
  // An empty name, as a script gives for a variable never set, is no video.
  if (r.videos.length !== 1 || !r.videos[0]) throw new ArgumentError(`Give one video, for example: ${example}`);
  const sizes = (value) => (Buffer.byteLength(value) > PATH_MOST ? [Buffer.byteLength(value), ""] : whole(value));
  for (const [label, value] of [["video", r.videos[0]], ["--moments", raw.moments], ["--out", raw.out]]) {
    if (value === undefined) continue;
    const [size, from] = sizes(value);
    if (size > PATH_MOST) throw new ArgumentError(`${label} takes a path, and was given ${size} bytes${from}, longer than any file's path: ${cut(value)}`);
    if (label === "--out" && size > OUT_MOST) throw new ArgumentError(`--out takes a folder of at most ${OUT_MOST} bytes, as easysfxkit makes paths up to ${ROOM} bytes longer in it, and was given ${size} bytes${from}: ${cut(value)}`);
    const name = label !== "--out" && ADDRESS.test(value) ? undefined : longName(value);
    if (name !== undefined) throw new ArgumentError(`${label} holds a name of ${name.length} characters, longer than the ${NAME_MOST} a disk takes in one name: ${cut(name)}`);
  }
  const add = raw.add === undefined ? [] : raw.add;
  if (add.length > ADD_MOST) throw new ArgumentError(`--add takes at most ${ADD_MOST} sounds, and was given ${add.length}`);
  const options = {
    ...flags,
    video: r.videos[0],
    moments: raw.moments === undefined ? null : raw.moments,
    out: raw.out === undefined ? null : raw.out,
    add: add.map((item, i) => parseAdd(item, i + 1)),
    skip: raw.skip === undefined ? [] : parseSkip(raw.skip),
    kinds: raw.kinds === undefined ? null : parseKinds(raw.kinds),
    mouse: oneOf("mouse", raw.mouse, ["mouse", "tap"]),
    keyboard: oneOf("keyboard", raw.keyboard, ["laptop", "mechanical"]),
    level: level("level", raw.level),
    keysLevel: level("keys-level", raw["keys-level"]),
    soundTracks: tracks(raw["sound-tracks"]),
    look: raw.look === undefined ? null : parseLook(raw.look),
    anyway: r.switches.has("anyway"),
  };
  const both = options.add.find((added) => added.n !== undefined && options.skip.some((one) => one.n === added.n && one.letter === null));
  if (both) throw new ArgumentError(`Moment ${both.n} is in --skip and in --add: give it in one of them`);
  if (options.kinds && !options.kinds.length && !options.add.length && !options.look) throw new ArgumentError("--kinds none plays only what --add gives, and there is no --add: give one, or leave --kinds out");
  return options;
}

// The options a command line gives.
const parse = (argv) => build(readArgv(argv));

// A run stopped with Ctrl-C or a signal stops its ffmpeg and removes what
// it had made, so the out folder is left as it was, says so, and ends by
// that signal. It says so too when its ffmpeg was stopped a moment before
// it, by the same Ctrl-C, and the run has just failed over that. A
// second signal, like the copy makersmcp's supervisor passes on a moment
// after the one its process group got, changes nothing: the first has by
// then tidied up, without yielding, and ended the process. The signals are
// those that end a process and can be caught: Ctrl-C, Ctrl-\, a hang-up,
// and those a supervisor, a timer or a limit on processor time sends;
// Ctrl-Break on Windows. A signal no process can catch, as kill -9 sends,
// leaves the hidden folder (see out.js).
const SIGNALS = process.platform === "win32" ? ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"] : ["SIGINT", "SIGTERM", "SIGHUP", "SIGQUIT", "SIGUSR2", "SIGALRM", "SIGXCPU"];
// Raised again, these would write the whole process to a core file: the run
// ends with their exit code instead.
const CORE = new Set(["SIGQUIT", "SIGXCPU"]);
let stopping = false;

// Written whole at once, as the process ends next: a pipe that is full,
// as a reader that reads slowly leaves it, answers EAGAIN, and writeAll()
// writes on as the reader takes it, giving up once it has taken nothing for
// 10 s, so a stop is never held without end by a reader that does not read
// (lib/params.js). An error but EAGAIN, as when nobody reads any more, ends
// the writing.
const say = (fd, text) => writeAll(fd, text);

// Whether the command line asks for JSON: --json before a -- that ends the
// options, the words read as readArgv reads them, so a -- that is an
// option's value, as in --out --, ends nothing.
function jsonAsked(argv) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--") return false;
    if (argv[i] === "--json") return true;
    if (VALUED.has(argv[i]) && argv[i + 1] !== undefined && !/^--[a-z]/.test(argv[i + 1])) i++;
  }
  return false;
}

function stopOnSignals(json) {
  for (const signal of SIGNALS) {
    process.on(signal, () => {
      stopping = true;
      const stopped = stopAll();
      for (const said of stopped) {
        const message = `stopped, so ${said}`;
        if (json) say(1, toJson({ ok: false, error: message }) + "\n");
        say(2, stated(message));
      }
      for (const name of SIGNALS) process.removeAllListeners(name);
      const code = 128 + os.constants.signals[signal];
      if (CORE.has(signal)) process.exit(code);
      try {
        process.kill(process.pid, signal);
      } catch {
        // Windows cannot raise every signal.
        process.exit(code);
      }
      // Only reached where that signal does not end a process.
      setTimeout(() => process.exit(code), 100);
    });
  }
}

// A message as stderr gets it, on one line after the kit's name (see
// oneLine in report.js), as every line easysfxkit prints goes.
const stated = (message) => `easysfxkit: ${oneLine(message)}\n`;

// The refusal of a --params-once file named from the folder the run was started
// in, where the system does not give that folder's path, or null. No link on
// the file's way can be told there, so lib/params.js refuses it and asks for
// its whole path, which helps nobody: no run works in such a folder, whatever
// file it takes. That is said here, as it is of a file that was read.
function fromNowhere(file) {
  if (path.isAbsolute(file)) return null;
  try {
    startFolder();
    return null;
  } catch (err) {
    return Object.assign(new Error(`${err.message}, and ${cut(file)} was left as it was`), { exitCode: 1 });
  }
}

async function main() {
  // First, before any write: when a write to stdout or stderr fails, as
  // when whatever reads it went away (EPIPE: a pipe into head or true), a
  // terminal was closed (EIO) or the disk is full (ENOSPC, /dev/full), the
  // run goes on quietly to its end, and ends with its own exit code,
  // instead of failing half way in Node's trace of an unhandled error.
  // Touching both streams also makes a pipe's descriptor not wait, as
  // writeAll() needs to give up on a reader that never reads
  // (lib/params.js).
  let quiet = false;
  for (const stream of [process.stdout, process.stderr]) {
    stream.on("error", () => {
      quiet = true;
    });
  }
  const argv = process.argv.slice(2);
  const { spellingAt, paramsForm, takeParams, removedWords } = require("./lib/params");
  // A run made with one of the parameters' spellings, which a program or an
  // assistant writes: its refusals come as one line, without the usage of
  // the flags after them.
  const params = spellingAt(argv, VALUED) >= 0;
  // Asked for JSON by --json before any --, or by json in the parameters.
  let json = jsonAsked(argv);
  let options;
  let form = null;
  try {
    // The parameters as one JSON object, read and taken before any other
    // work: a --params-once file goes once they are taken, before any file
    // or folder is looked at and before any program starts, and stays where
    // easysfxkit refuses them (lib/params.js takeParams()). Every check here
    // is of a value's form, or of the folder the run was started in, which
    // comes before a relative path (fromStart() in lib/place.js); the video,
    // the list and the folder are looked at once the parameters are taken.
    const startable = (taken) => {
      if (taken.help || taken.version) return taken;
      try {
        fromStart(taken);
      } catch (err) {
        throw Object.assign(err, { exitCode: 1 });
      }
      return taken;
    };
    form = paramsForm(argv, VALUED);
    if (form) {
      options = await takeParams(form, (object) => {
        json = object.json === true;
        return startable(build(readObject(object)));
      });
    } else {
      const r = readArgv(argv);
      json = r.switches.has("json");
      options = startable(build(r));
    }
  } catch (failed) {
    const err = (failed.told && fromNowhere(form.value)) || failed;
    // Asked for JSON, a caller reading stdout gets it for a wrong argument
    // too, as for any other failure. The usage of the flags follows on
    // stderr after a run made with flags, for the person who typed them.
    // A refusal of a --params-once run says what became of its file.
    if (json) process.stdout.write(toJson({ ok: false, error: err.message }) + "\n");
    const code = err.exitCode === 1 ? 1 : 2;
    process.stderr.write(params || code === 1 ? stated(err.message) : `${stated(err.message)}\n${USAGE}\n`);
    // The process ends once what it wrote has left it: process.exit() would
    // drop a line still waiting on a pipe that is full.
    process.exitCode = code;
    return;
  }
  if (options.help) return void process.stdout.write(`${USAGE}\n`);
  if (options.version) return void process.stdout.write(`${version}\n`);
  // The signals stop the run from here on, once the parameters are taken:
  // takeParams() holds SIGINT, SIGTERM and SIGHUP across the removal of a
  // --params-once file, and sends the first that came again once it is
  // over, which a listener there before would hear twice.
  stopOnSignals(options.json);
  // With --json, no progress lines: stdout's JSON is what a program reads.
  if (options.json) quiet = true;
  // A run that fails ends once what it wrote has left the process, as a
  // refusal does, with any ffmpeg it left going stopped, so nothing holds
  // the process past its end. A --params-once file was removed once its
  // parameters were taken, and the words say so.
  const fail = (message, code) => {
    const said = removedWords(message, form);
    if (options.json) process.stdout.write(toJson({ ok: false, error: said }) + "\n");
    process.stderr.write(stated(said));
    stopChildren();
    process.exitCode = code;
  };
  try {
    const log = (line) => {
      if (!quiet) process.stderr.write(`${oneLine(line)}\n`);
    };
    const result = await run(options, { log });
    process.stdout.write(options.json ? toJson({ ok: true, ...asJson(result) }, 2) + "\n" : summary(result) + "\n");
  } catch (err) {
    // When the whole process group is stopped, as with Ctrl-C, ffmpeg can
    // end before this process hears its own signal: an ffmpeg that a
    // signal stopped gives that signal a moment to come. A stopped run has
    // said so and ends by it.
    if (err.stopped) await new Promise((resolve) => setTimeout(resolve, 1000));
    if (stopping) return;
    fail(err.message, err.exitCode === 2 ? 2 : 1);
  }
}

// The process ends once main's last words are written, or 10 s after the
// reader last took any of them (lib/params.js endInTime()).
if (require.main === module) main().finally(() => require("./lib/params").endInTime());

module.exports = { parse, readArgv, readObject, build };
