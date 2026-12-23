"use strict";

// The files a run reads and the folder it writes in, judged before any work.

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { asGiven, quoted, where } = require("./audio");
const { tell } = require("./media");
const { ArgumentError } = require("./errors");
const { readJson } = require("./json");
const { listIn, sealed, sameFile, pastDisk, PATH_MOST, NAME_MOST, ROOM, OUT_MOST } = require("./out");
const { cut } = require("./params");
const { toJson } = require("./report");

// The most a default folder's name adds to the video's: a look's folder, with
// its number.
const LOOK = ".look";
const NEXT_MOST = 99;
const SLUG_MOST = NAME_MOST - Buffer.byteLength(`easysfxkit-${LOOK}-${NEXT_MOST}`);

// The video's name as a folder name: its letters and digits in any script,
// lower case, the rest as dashes, at most 60 of them, and at most SLUG_MOST
// bytes, as 60 letters of 4 bytes take 240. Accents come off Latin letters
// only (café, şarkı); in other scripts the marks on a letter are part of it,
// like the vowel signs of Hindi, Tamil or Thai and the й of Russian, so
// names that differ only in them keep folders of their own. A name cut
// short, to its first 53, or one with no letter or digit at all, ends in a
// short hash of the whole name, so two such videos never share a folder.
function slug(file) {
  const name = path.basename(file).replace(/\.[^.]+$/, "").normalize("NFC");
  const hash = crypto.createHash("sha1").update(name).digest("hex").slice(0, 6);
  const plain = (text) => text.normalize("NFKD").replace(/(\p{Script=Latin})\p{M}+/gu, "$1");
  const words = plain(plain(name).toLowerCase())
    .normalize("NFC")
    // Anything else is a dash, with any mark on it: a mark is kept only on
    // a letter or a digit.
    .replace(/(?:[^\p{L}\p{N}\p{M}]\p{M}*)+/gu, "-")
    .replace(/^\p{M}+/u, "")
    .replace(/^-+|-+$/g, "");
  if (!words) return `video-${hash}`;
  const chars = Array.from(words);
  if (chars.length <= 60 && Buffer.byteLength(words) <= SLUG_MOST) return words;
  return `${chars.slice(0, 53).join("").replace(/-+$/, "")}-${hash}`;
}

// Where a run saves: --out, else a folder named after the video. A look and a
// finished video keep their own folders: slug() never keeps a dot, so no
// finished video's folder ends as a look's does.
const outDir = (options) => options.out || `easysfxkit-${slug(options.video)}${options.look ? LOOK : ""}`;

// The folders a run with no `out` may write in, in the order they are tried, each
// as { dir, fresh, note }, once its video is read (`info`): `fresh` is one that is
// not there yet, and `note` what the run says of the first one, where it was
// passed over. The run takes the first that no other run is at work in (run.js). A
// run that goes on from a list of the kit's own takes a new one, so the video
// before a change stays to be compared with. Every other takes the folder of its
// own video, an earlier run's of the same name, picture and size: another
// demo.mp4, or a new render of this one, gets a folder of its own, and what was
// there stays.
const BEGAN = performance.timeOrigin;
function* folders(options, info) {
  const first = outDir(options);
  const next = Boolean(options.moments) && ownList(options.moments);
  let note = null;
  for (let n = 1; n <= NEXT_MOST; n++) {
    const dir = n === 1 ? first : `${first}-${n}`;
    const there = fs.lstatSync(dir, { throwIfNoEntry: false });
    if (!there) {
      yield { dir, fresh: true, note };
      continue;
    }
    if (next) continue;
    const list = there.isDirectory() ? listIn(dir) : null;
    const of = list && isObject(list.video) ? list.video : null;
    if (of && of.file === info.name && of.picture === info.picture && (of.bytes ?? info.bytes) === info.bytes) yield { dir, fresh: false, note };
    else if (of && n === 1) note = `${cut(first)} holds what a run made of ${of.file === info.name ? `another ${cut(info.name)}` : cut(String(of.file))}, so this one has a folder of its own`;
    // Of the first alone what else lies there is looked at, and refused where the
    // run would write over it: claim() in out.js. An empty one made since this run
    // began is another run's, which puts its hidden folder in it next; one that was
    // there before is the user's, made for the result.
    else if (n === 1 && !(there.isDirectory() && there.mtimeMs >= BEGAN && !fs.readdirSync(dir).length)) yield { dir, fresh: false, note };
    else if (n === 1) note = `${cut(first)} was made while this run worked, as another run would make it, so this one has a folder of its own`;
  }
  throw new ArgumentError(`${cut(first)} and the folders after it, up to -${NEXT_MOST}, are all taken: give another --out`);
}
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

// Whether a file is a list of this kit's, read or not as it was written: what
// is wrong with it is told where it is read (list.js).
function ownList(file) {
  try {
    return readJson(file, where(file)).kit === "easysfxkit";
  } catch {
    return false;
  }
}

// A name like https://example.com/demo.mp4. easysfxkit reads files, so an
// address that is no file is refused before any work.
const ADDRESS = /^[a-z][a-z0-9+.-]*:\/\//i;

// Refuses to run in a folder whose path the system does not give.
function startFolder() {
  try {
    process.cwd();
  } catch (err) {
    if (err.code === "ENOENT") throw new Error("The folder easysfxkit was started in is not there any more: run it from one that is there");
    // The system names no folder past 4095 bytes.
    if (["ENOBUFS", "ERANGE", "ENAMETOOLONG"].includes(err.code)) throw new Error("The folder easysfxkit was started in has a path longer than the system takes: run it from a folder nearer the root");
    // Or it keeps that folder's name from the run, as macOS does of one the
    // terminal has no permission for (EPERM).
    throw new Error(`The system does not give the path of the folder easysfxkit was started in (${err.code}): run it from another folder`);
  }
}

// The files a call names.
const inputsOf = (options) => [options.video, options.moments].filter(Boolean);

// What the folder the run was started in refuses, before any work, which
// build() could not know: a folder whose path the system does not give, whole
// paths given or not; a file whose whole path from there is longer than any
// file's; and an out folder whose whole path leaves no room for what the run
// makes in it. An address names no file, which files() says. Nothing on the
// disk is read, and the command asks as it takes its parameters
// (easysfxkit.js), so a --params-once file stays where one of these refuses
// them.
function fromStart(options) {
  startFolder();
  for (const name of inputsOf(options)) {
    const size = Buffer.byteLength(where(name));
    if (size > PATH_MOST && !ADDRESS.test(name)) throw new Error(`Cannot read ${cut(name)}: from the folder easysfxkit runs in its whole path is ${size} bytes, longer than any file's path: give it from a folder nearer the root`);
  }
  const dir = outDir(options);
  const size = Buffer.byteLength(path.resolve(dir));
  if (size > OUT_MOST) throw new Error(`Cannot write to ${cut(dir)}: from the folder easysfxkit runs in its whole path is ${size} bytes, and an out folder takes at most ${OUT_MOST}, as easysfxkit makes paths up to ${ROOM} bytes longer in it: give ${options.out ? "a shorter --out" : "a folder with --out"}, or run easysfxkit from a folder nearer the root`);
}

// The steps.json easyscreenshotkit writes beside its video, or null.
function stepsBeside(video) {
  const at = path.join(path.dirname(where(video)), "steps.json");
  const stat = fs.statSync(at, { throwIfNoEntry: false });
  return stat && stat.isFile() ? at : null;
}

// Every file of the call is looked at before any work, and one that is not
// there, is a folder, a pipe or a device, may not be read, or is of no kind
// easysfxkit reads (see tell() in media.js) is refused by its name. The out
// folder's path is looked at with them, each path by the disk it is on or
// would be made on, which has a bound of its own on a name (pastDisk() in
// out.js). Then what the call wants is held to what this version can do
// (needsFinder()). Gives { dir, steps, inputs }: the folder to write in, or where
// the call names none the first of those folders() tries, the
// steps.json beside the video where the call names no moments, and every file
// the run reads.
function files(options) {
  fromStart(options);
  const denied = (err) => err.code === "EACCES" || err.code === "EPERM";
  // Each name cut after 100 characters, as every value a refusal shows is
  // (see cut() in params.js), and what the system said in words, never its
  // own message, which holds the whole path.
  const refused = (name, err) => {
    const why = err.code === "ENOENT" || err.code === "ENOTDIR" ? "no such file" : denied(err) ? "permission denied" : err.code === "ELOOP" ? "it goes through a loop of links" : err.code === "ENAMETOOLONG" ? "it goes through a link to a name too long for its disk" : err.code || err.message;
    // A folder can be no list, a wrong argument as every other file that is none.
    return new (err.code === null && name === options.moments ? ArgumentError : Error)(`Cannot read ${cut(name)}: ${why}`);
  };
  for (const name of inputsOf(options)) {
    if (ADDRESS.test(name) && !fs.existsSync(name)) throw new Error(`Cannot read ${quoted(name)}: easysfxkit reads files, not addresses, so give it the file saved from that address`);
    const past = pastDisk(where(name));
    if (past) throw new Error(`Cannot read ${cut(name)}: ${past}`);
    try {
      if (fs.statSync(name).isDirectory()) throw Object.assign(new Error("it is a folder"), { code: null });
      fs.accessSync(name, fs.constants.R_OK);
    } catch (err) {
      throw refused(name, err);
    }
  }
  // The video kept as it is now, before it is opened for the first time.
  asGiven(options.video);
  tell(cut(options.video), where(options.video));
  if (options.moments && sameFile(options.video, options.moments)) throw new ArgumentError("video and moments name one file: give the list of moments as moments, or leave it out");
  const steps = options.moments ? null : stepsBeside(options.video);
  needsFinder(options, steps);
  const dir = outDir(options);
  const past = pastDisk(path.resolve(dir), ROOM);
  if (past) throw new Error(`Cannot write to ${cut(dir)}: ${past}: give another --out`);
  return { dir, steps, inputs: [...inputsOf(options), ...(steps ? [steps] : [])] };
}

// Refuses a call whose moments only the picture could give, as this version
// does not find any in it: with no list, no steps.json beside the video
// and no sound of `add`, and with `kinds` asked for where nothing lists them. It
// offers the look, which shows the video with its times, and takes such a call.
// Goes once easysfxkit finds them in the picture by itself.
function needsFinder(options, steps) {
  if (options.moments || steps) return;
  const adds = options.add.some((added) => added.n === undefined);
  const kinds = options.kinds && options.kinds.length;
  if (!kinds && (adds || options.look)) return;
  const places = `To see when things happen, run {"video": ${toJson(options.video)}, "look": true}, which writes pictures of the video with their times. Then give those times with add, such as {"add": ["12.3 click"]}. Or give moments: the steps.json easyscreenshotkit wrote beside its video, or the moments.json of an earlier run`;
  throw new ArgumentError(`This version of easysfxkit does not find clicks, keys or other moments in the picture by itself${kinds ? ", and kinds chooses among those a list has" : ""}. ${places}`);
}

module.exports = { files, folders, fromStart, startFolder, slug, outDir, ADDRESS };
