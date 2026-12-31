"use strict";

// What the video holds, read before any work: its picture's packets with their
// times, its rate, its size, the container the result goes into, and what
// sound it has. Every call goes through the same ffmpeg (FFMPEG_PATH), and
// none needs ffprobe.
//
// The video is read on its own timestamps (-copyts), the same in every
// call: ffmpeg would otherwise start each call's streams at 0 by its own
// rule, which in an MPEG-TS or a fragmented MP4 moves the picture against
// the sound. Everything here counts from the picture's first frame.

const fs = require("node:fs");
const path = require("node:path");
const { RATE, RAW, run, gone, where, opening, noTurn, reason, quoted } = require("./audio");
const { damaged, boxes, ownLines, noStream, noIndex, indexError, refusedByBoxes, noData, unopened, unnamed } = require("./unread");
const { writerOf } = require("./matroska");
const { samplesIn, SAMPLES_MOST } = require("./samples");
const { headOf, packetsOf } = require("./packets");
const { ofFile } = require("./given");
const { statedSound, statedEnd, lastStands, heardOf, inWords, aacKeeps, asOne, noDecoder, MOST: TRACKS_MOST } = require("./tracks");
const { FIRST, fieldsFound, madeWhole } = require("./fields");
const { steadyIn } = require("./players");
const { ArgumentError } = require("./errors");

// The lengths a run takes, in seconds, and the most pictures it reads: that long
// at 240 a second.
const LEAST = 1;
const MOST = 600;
const PICTURES_MOST = (MOST + 1) * 240;
const TAKES = `easysfxkit takes videos of ${LEAST} second to ${MOST / 60} minutes`;
// Minutes and seconds, 10:01, a part of a second counted as a whole one: a video
// just past ten minutes is not told that it is 10.0 long.
const clock = (seconds) => `${Math.floor(Math.ceil(seconds) / 60)}:${String(Math.ceil(seconds) % 60).padStart(2, "0")}`;
const tooLong = (name, seconds) => new ArgumentError(`${quoted(name)} is ${clock(Math.max(seconds, MOST + 1))} long, in minutes and seconds, and ${TAKES}: give a shorter cut`);
const tooMany = (name) => new ArgumentError(`${quoted(name)} holds more than ${PICTURES_MOST.toLocaleString("en-US")} pictures, and easysfxkit takes 240 a second for ${MOST / 60} minutes at most: give a copy with fewer`);

// The most a run reads of one picture and of all of them, in pixels. ffmpeg holds
// several pictures as it decodes, 1.1 GB of 6016 by 3384 with full color and 10
// bits and 1.7 GB of 7680 by 4320, and a hosted run has 2 GB for all. The sheet
// decodes the whole video where its moments lie close: PIXELS_MOST is 3840 by 2160
// at 30 a second for ten minutes.
const PICTURE_MOST = 6144 * 3456;
const PIXELS_MOST = 3840 * 2160 * 30 * (MOST + 1);
// The formats whose files have no list of their key frames, so that ffmpeg starts to
// read by the clock, at a place between two of them, and gives no picture or a broken
// one until the next: read from their start alone (kit lessons 2.42).
const STREAMED = new Set(["mpegts", "mpeg"]);
// How ffmpeg decodes the picture, in every call: two threads, as each holds
// pictures of its own, and none larger than a run takes, as a file can turn to
// larger ones on its way. A coder may add a part of a block at each edge.
const DECODE = ["-threads", "2", "-max_pixels", String(Math.round(PICTURE_MOST * 1.05))];
// `hidden` are those of the pictures that an edit list hides, and `copy` gives the
// command of a copy (copyOf()).
async function sized(file, { dimensions = "" }, pictures, hidden, rate, copy) {
  const [width, height] = dimensions.split("x").map(Number);
  if (!(width * height > PICTURE_MOST || width * height * pictures > PIXELS_MOST)) return;
  const smaller = `This makes a copy that works: ${await copy({ size: `scale=1920:1920:force_original_aspect_ratio=decrease:force_divisible_by=2${rate > 61 ? ",fps=60" : ""}`, fields: false })}`;
  if (width * height > PICTURE_MOST) throw new ArgumentError(`The picture of ${quoted(path.basename(file))} is ${width} by ${height}, and easysfxkit takes one of 6144 by 3456 at most, or as many pixels in another form. ${smaller}`);
  throw new ArgumentError(`${quoted(path.basename(file))} has ${pictures.toLocaleString("en-US")} pictures of ${width} by ${height}${hidden ? `, ${hidden.toLocaleString("en-US")} of them hidden by its edit list and decoded all the same` : ""}, and easysfxkit takes as many pixels as ten minutes of 3840 by 2160 at 30 a second have, which is ${Math.floor(PIXELS_MOST / (width * height)).toLocaleString("en-US")} pictures of this size: give a shorter cut or a smaller copy. ${smaller}`);
}

const num = (x, digits) => String(Number(x.toFixed(digits)));

// A frame rate as people write it: 25, 29.97, 23.976.
const fpsText = (fps) => num(fps, 3);

// The usual frame rates. A steady rate read from a timebase in whole
// milliseconds comes out a hair off (29.969 for 29.97, 29.999 for 30):
// within a tenth of a percent of one of these, it is the nearest of them.
const RATES = [24000 / 1001, 24, 25, 30000 / 1001, 30, 48000 / 1001, 48, 50, 60000 / 1001, 60, 100, 120000 / 1001, 120, 144, 240];
function nominal(fps) {
  const near = RATES.filter((rate) => Math.abs(fps - rate) < rate * 0.001).sort((a, b) => Math.abs(fps - a) - Math.abs(fps - b));
  return near.length ? near[0] : fps;
}

// The comment easysfxkit writes in its video, so a video it made is known
// when it is given back. It names no file: the video goes out to people, and
// the names of the files it was made from are the user's.
const mark = (version) => `easysfxkit ${version}: effects laid under this picture`;
const MARK = /^easysfxkit \S+: effects laid under this picture$/;

// The codecs of the sound streams and of the subtitle streams of the video
// that `input` opens (see opening() in audio.js), each in the order of its
// kind, and whether it holds a second picture track (`more`). framecrc is given them beside the picture, and no packet of any
// (-fs 1), from past the end of the video (-ss), as ffmpeg 8 else reads on
// to the first line of a subtitle, however late it comes. It takes no sound
// whose sample rate ffmpeg does not know, as one that starts late in an
// MPEG-TS: then each stream is asked for alone, and one it does not take is
// there all the same, its codec unknown.
const STREAMS_MOST = 64;
const PAST_ANY = "1000000";
async function beside(input) {
  const heads = async (...maps) => headOf(await framecrc(["-v", "error", "-ss", PAST_ANY, ...input, ...maps.flatMap((map) => ["-map", map]), "-c", "copy", "-fs", "1"]));
  const failed = (err) => {
    if (err.unstarted || err.stopped) throw err;
    return null;
  };
  const all = await heads("0:V", "0:a?", "0:s?").catch(failed);
  const codecs = (kind) => all.filter((stream) => stream.media_type === kind).map((stream) => stream.codec_id);
  if (all) return { sounds: codecs("audio"), layouts: all.filter((stream) => stream.media_type === "audio").map((stream) => stream.channel_layout_name || ""), subtitles: codecs("subtitle"), more: codecs("video").length > 1 };
  const each = async (kind) => {
    const found = [];
    while (found.length < STREAMS_MOST) {
      let codec = "unknown";
      try {
        codec = (await heads(`0:${kind}:${found.length}`))[0].codec_id;
      } catch (err) {
        failed(err);
        if (noStream(ownLines(err.said, input[input.length - 1]))) break;
      }
      found.push(codec);
    }
    return found;
  };
  return { sounds: await each("a"), layouts: [], subtitles: await each("s"), more: (await each("V")).length > 1 };
}

// Whether any track of sound holds something. A file can mark none of a sound's
// packets as one that playing can start at, and a copy passes over such ones but for
// -copyinkf.
async function heard(input) {
  try {
    return /^\d/m.test(await framecrc(["-v", "error", ...input, "-map", "0:a", "-c", "copy", "-copyinkf:a", "-frames:a", "1"]));
  } catch (err) {
    if (err.unstarted || err.stopped) throw err;
    return true;
  }
}

// What framecrc wrote of the streams `args` give it, as text.
async function framecrc(args) {
  const { chunks } = await run([...args, "-f", "framecrc", "pipe:1"]);
  return Buffer.concat(chunks).toString("utf8");
}

// The comment tag of the video that `input` opens, "" for none, as ffmpeg's
// ffmetadata writes the file's tags: `key=value`, a backslash before each =,
// ;, #, backslash and line break in them, so a tag cannot make another. The
// streams' tags and the chapters come after, each kind under its [line].
async function commentOf(input) {
  const { chunks } = await run(["-v", "error", ...input, "-f", "ffmetadata", "pipe:1"]);
  const dump = Buffer.concat(chunks).toString("utf8");
  for (let from = 0, to = 0; to < dump.length; to++) {
    if (dump[to] === "\\") to++;
    else if (dump[to] === "\n") {
      const tag = dump.slice(from, to);
      if (tag.startsWith("[")) break;
      if (/^comment=/i.test(tag)) return tag.slice("comment=".length).replace(/\\([^])/g, "$1");
      from = to + 1;
    }
  }
  return "";
}

// What ffmpeg lists of the video that `input` opens, "" where it cannot.
async function listed(input) {
  try {
    return (await run(["-v", "info", "-nostats", ...input, "-map", "0:V:0", "-c", "copy", "-fs", "1", "-f", "framecrc", "pipe:1"])).stderr;
  } catch (err) {
    if (err.unstarted || err.stopped) throw err;
    return "";
  }
}

// How long that says the video is, in seconds, or 0: only where one line gives
// it, as a tag's key can hold another.
function lengthIn(text) {
  const lines = text.match(/^ *Duration: .*$/gm) || [];
  const time = lines.length === 1 && /: (\d+):(\d\d):(\d\d(?:\.\d+)?)/.exec(lines[0]);
  return time ? Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3]) : 0;
}
const saysItHolds = async (input) => lengthIn(await listed(input));

// The same of a Matroska or a WebM, or 0 where ffmpeg wrote it into a pipe, as
// what makes a clip on a server may: it leaves the length of the film it read
// in there, however short a part of it the clip is. Such a file says that ffmpeg
// wrote it and gives no length of its picture alone, which ffmpeg writes into
// every file it can go back in.
async function ownLength(file, { input, skip }) {
  const text = await listed(input);
  const [read] = text.split(/^(?:Stream mapping:|Output #0,)/m);
  return !/^ +DURATION *: \d/m.test(read) && writerOf(file, skip).startsWith("Lavf") ? 0 : lengthIn(text);
}

// What ffmpeg's reader of Matroska and WebM says of one whose bytes go wrong
// part way, as a copy that broke off in a file that had its whole size from the
// start: a line of its own, whatever it met. Of a whole one it says nothing.
const AMISS = /^\[(?:in#\d+\/)?matroska,webm @ [^\]\n]+\] /m;

// What ffmpeg says, on a line of its own, of a picture it finds no size of,
// as where a file stops before it says, or where what says it is damaged:
// ffmpeg 4.4 will not even start to copy such a picture, and an MP4 cannot
// take it, so ffmpeg 8 and 9, which copy what packets it has, fail to start
// the MP4 the picture goes into.
const SIZELESS = /^\[[^\]\n]+\] dimensions not set\r?$/m;

// The refusal of a video whose picture ffmpeg lists with no size, as it
// does where the file is cut short or damaged, and also where a whole file's
// picture starts after what ffmpeg reads to learn its streams, so it says
// no more than that.
const noSize = (file) => new Error(`Cannot read ${file}: ffmpeg finds no size for its picture`);

// The refusal of a video ffmpeg finds no frame of, which a file cut short
// can list a picture with.
const noFrames = (file) => new Error(`Cannot read ${file}: it is cut short or damaged, so ffmpeg finds no frames in it`);

// Why `file` cannot be read as a video, from what ffmpeg printed when it
// failed, `said`, and from the file's own boxes, `layout` (see boxes() in
// unread.js): an Error, or null when ffmpeg's lines name none of these.
// Only ffmpeg's own lines are read for them, with the file's name taken
// out.
function unread(file, said, layout) {
  const name = path.basename(file);
  const at = where(file);
  const own = ownLines(said, at);
  const index = noIndex(own, layout);
  if (index === "picture") return new Error(`${name} reads as a still picture, not a video`);
  if (index) return indexError(file);
  // No picture listed: a file of sound alone, or one damaged so that ffmpeg
  // lists none of its streams, so the words say only what ffmpeg found.
  if (noStream(own)) return new Error(`ffmpeg finds no picture in ${name}`);
  if (damaged(own)) return new Error(`Cannot read ${file}: it is cut short or damaged`);
  if (/Invalid data found/.test(own)) return noData(file);
  if (SIZELESS.test(own)) return noSize(file);
  // A file ffmpeg could not open, in ffmpeg's words for it.
  if (unopened(said, at)) return new Error(`Cannot read ${file}: ${reason(unnamed(said, at))}`);
  return null;
}

// The command that makes a copy every run takes, H.264 and AAC in an MP4, for
// a video whose picture goes into neither container as it is, or where the
// ffmpeg at hand cannot write the sound a WebM takes. A name of plain letters
// stands in it as it is; any other is left for the person to put in, as a
// shell would act on what such a name can hold. On Windows a path is written
// with /, which every shell there takes, and may start with a drive and hold
// the ~ of a short name. The AAC coder is named, as the one ffmpeg 9.1 takes by itself
// can stand still for good. `whole` are filters before that of its `size`, `even` whether its
// pictures come at a steady rate, and `sound` says which sound it takes, and how many times
// more it reads the video for that (copyOf()).
//
// Of pictures at uneven times ffmpeg keeps as many as their average rate has places for, half
// of a browser's recording, so they get 60 places a second. ffmpeg 4.4 and 6.1 can lose the
// last one there, so it stands a tenth of a second longer before that.
const EVEN = "crop=trunc(iw/2)*2:trunc(ih/2)*2";
const PLACES = "tpad=stop_duration=0.1:stop_mode=clone,fps=60,";
function goodCopy(file, { size = EVEN, whole = "", even = true, sound: { again = 0, maps = "" } = {} } = {}) {
  const windows = process.platform === "win32";
  const named = windows ? file.replaceAll("\\", "/") : file;
  const plain = (windows ? /^(?:[A-Za-z]:)?[A-Za-z0-9_./][A-Za-z0-9_./~-]*$/ : /^[A-Za-z0-9_./][A-Za-z0-9_./-]*$/).test(named);
  const name = plain ? named : `in${/\.[a-z0-9]{1,5}$/i.test(file) ? path.extname(file).toLowerCase() : ".mov"}`;
  return `${plain ? "" : `with your video's name in place of ${name}, `}ffmpeg${` -i ${name}`.repeat(1 + again)}${maps} -vf "${whole}${even ? "" : PLACES}${size}" -c:v libx264 -crf 16 -pix_fmt yuv420p -c:a aac -aac_coder twoloop -b:a 256k good-copy.mp4`;
}

// The same with what such a copy of this video would lose, for good, or fail on. Where each
// frame holds two fields, as a camcorder's do, an H.264 that says nothing of them would show
// the lines of both (fields.js). And ffmpeg takes one of several sound tracks by itself, and
// into AAC none whose channels have names it does not know, as those of a MiniDV tape or of
// a film's 5.1 can: what the run would hear goes in as the one sound it makes (tracks.js),
// as far as the picture, which `ends` that many seconds in. A look that fails adds nothing.
async function copyOf(file, input, { codec, format, asked, ends, size, even, fields = true }) {
  const look = (wanted) =>
    wanted.catch((err) => {
      if (err.unstarted || err.stopped) throw err;
    });
  return goodCopy(file, { size, even, whole: fields ? await look(wholeFrames(input, codec)) : "", sound: await look(soundOf(file, input, { format, asked, ends })) });
}

async function wholeFrames(input, codec) {
  const look = async (how) => {
    const { chunks, said } = await run(["-loglevel", "info", "-nostats", ...DECODE, "-noautorotate", ...input, "-map", "0:V:0", ...how]);
    return `${Buffer.concat(chunks)}\n${said}`;
  };
  // The first look tells what the file says of its picture too: "top first", "bottom coded
  // first (swapped)" or "progressive", and "displaymatrix: rotation of …", "Display Matrix: …"
  // from ffmpeg 9 on.
  const first = await look(FIRST);
  const [, stream = ""] = /^ *Stream #(\d+:\d+) -> /m.exec(first) || [];
  const [line = ""] = first.split("\n").filter((one) => one.trim().startsWith(`Stream #${stream}`) && one.includes(" Video: "));
  const [, order = ""] = /[(,] ?(top|bottom|progressive)(?: coded)?(?: first)?\b/.exec(line) || [];
  const found = await fieldsFound({ codec, fieldOrder: { top: "tt", bottom: "bb", progressive: "progressive" }[order] }, (how) => (how === FIRST ? first : look(how)));
  const [, turn = 0] = /display ?matrix: rotation of (-?[\d.]+) degrees/i.exec(first) || [];
  return found ? `${madeWhole(-turn, found)},` : "";
}

async function soundOf(file, input, { format, asked, ends }) {
  const { sounds, layouts } = await beside(input);
  const tracks = [];
  for (let n = 0; n < sounds.length; n++) tracks.push(n < TRACKS_MOST ? await channelsOf(input, n) : null);
  const heard = hearing(file, format, tracks, asked).hears.map(({ track, channels }) => ({ index: `a:${track - 1}`, channels, layout: layouts[track - 1] }));
  // Each is read from an input of its own, the picture from the first: out of one for all,
  // ffmpeg waits for ever where one begins later than the rest.
  if (heard.length > 1 || !heard.every(aacKeeps)) return { again: heard.length, maps: ` -filter_complex "${asOne(heard, { seconds: ends, out: "sound", inputs: heard.map((_, n) => n + 1) })}" -map 0:V:0 -map "[sound]"` };
  return { maps: heard.length < sounds.length ? ["V:0", ...heard.map(({ index }) => index)].map((map) => ` -map 0:${map}`).join("") : "" };
}

// The container the result goes into. A picture a browser records, VP8, VP9
// or AV1 in a WebM or a Matroska file, comes back in a WebM, and every other in
// an MP4; VP8 goes into no MP4.
const WEBM = new Set(["vp9", "av1"]);
const containerOf = (codec, format) => (codec === "vp8" || (format === "matroska" && WEBM.has(codec)) ? "webm" : "mp4");
// How ffmpeg writes each to a pipe, to see that it holds the picture: an MP4 in
// pieces of a MiB, so that no more of it is held.
const HOLDS = { mp4: ["-f", "mp4", "-movflags", "frag_keyframe+empty_moov+delay_moov", "-frag_size", "1048576"], webm: ["-f", "webm"] };

// Whether an MP4 of ffmpeg's says of its picture, in the track's header, that it is
// turned or mirrored to be shown.
function turned(mp4) {
  const at = mp4.indexOf("tkhd");
  const matrix = at + (mp4[at + 4] === 1 ? 56 : 44);
  return at > 0 && mp4.length >= matrix + 20 && [65536, 0, 0, 0, 65536].some((n, i) => mp4.readInt32BE(matrix + 4 * i) !== n);
}

// Refuses where the container does not hold the picture as it is. Gives whether the
// file says itself how the picture is turned, which ffmpeg copies along, as it does not
// what the picture's frames say of it. Those of a kind that goes into a WebM say nothing.
// `copy` gives the command of a copy (copyOf()).
async function holds(file, input, container, copy) {
  try {
    const { chunks } = await run(["-v", "error", ...input, "-map", "0:V:0", "-c", "copy", "-frames:v", "1", ...HOLDS[container], "pipe:1"]);
    return container !== "mp4" || turned(Buffer.concat(chunks));
  } catch (err) {
    if (err.stopped || err.unstarted) throw err;
    const own = ownLines(err.said, where(file));
    const tag = /^\[[^\]\n]+\] Could not find tag for codec (\w+)/m.exec(own);
    if (tag) throw new Error(`The picture of ${quoted(path.basename(file))} is ${tag[1]}, which neither an MP4 nor a WebM holds without coding it again. This makes a copy that works: ${await copy()}`);
    // A picture of no size, which no MP4 takes: ffmpeg 8 and 9 read its
    // packets, and fail here.
    if (SIZELESS.test(own)) throw noSize(file);
    // Else the line that says why, after the file's name.
    throw new Error(`Cannot read ${file}: ${err.message}`);
  }
}

// Refuses where this ffmpeg cannot write Opus, the sound a WebM takes: asked
// before any work, by coding a tenth of a second of silence.
async function opusReady(file, copy) {
  try {
    await run(["-v", "error", ...RAW, "-c:a", "libopus", "-f", "webm", "pipe:1"], new Float32Array(2 * RATE * 0.1));
  } catch (err) {
    if (err.stopped || err.unstarted) throw err;
    throw new Error(`${quoted(path.basename(file))} comes back as a WebM, whose sound is Opus, and this ffmpeg has no Opus encoder (libopus). This makes an MP4 copy that works: ${await copy()}`);
  }
}

// An AVI says of none of its pictures when it is shown. Where it stores some in another
// order than they are shown in, those that need a later one to be decoded (B), as most
// H.264 does, a copy into an MP4 would show them in the stored one. Refuses where one of
// the first 250 is such a one.
async function timed(file, input, copy) {
  let found = "";
  try {
    found = await framecrc(["-v", "error", ...DECODE, ...input, "-map", "0:V:0", "-vf", "trim=end_frame=250,select='eq(pict_type,B)'", "-frames:v", "1"]);
  } catch (err) {
    if (err.unstarted || err.stopped) throw err;
  }
  if (/^\d/m.test(found)) throw new Error(`${quoted(path.basename(file))} stores pictures in another order than they are shown in, and an AVI says of none when it is shown, so a copy of them would play out of order. This makes a copy that works: ${await copy()}`);
}

// The picture's size as it is shown, turned where the file says so, and the
// proof that its first frame can be decoded.
async function sizeOf(file, input, turn) {
  const [shown] = headOf(await framecrc(["-v", "error", ...DECODE, ...turn, ...input, "-map", "0:V:0", "-frames:v", "1", "-c:v", "rawvideo"]));
  const [width, height] = shown && shown.dimensions ? shown.dimensions.split("x").map(Number) : [0, 0];
  if (!width || !height) throw noFrames(file);
  return { width, height };
}

// How the picture is stored: the format of its pixels, the curve of its light, which of two
// fields its first frame shows first, and the matrix its colors are read by, for a scale of
// ffmpeg's to be told, or null where the picture says it itself, or is stored as red, green
// and blue or grey and has none. A recorder can leave it out, and ffmpeg then reads every size as
// BT.601, where players take BT.709 from 720 lines on, so the sheet showed other
// colors than the video does. Asked of the first frame itself (showinfo); where ffmpeg
// does not say, its own rule stays. The file's tags are anybody's words and can hold
// such a line too: ffmpeg lists them before the frame, so the last line counts, and
// not again after it (-map_metadata).
const RGB_FORMATS = /^(rgb|bgr|argb|abgr|rgba|bgra|gbr|0rgb|0bgr|rgb0|bgr0|pal8|ya8|gray)/;
const SHOWN = /^\[Parsed_showinfo_0 @ [^\]\n]+\] .*?\bfmt:(\S+)(?:.*? i:([PTB])\b)?/gm;
const STORED = /^\[Parsed_showinfo_0 @ [^\]\n]+\] *color_range:\S+ color_space:(\S+) color_primaries:(\S+) color_trc:(\S+)/gm;
async function storedAs(input, height) {
  const unsaid = { matrix: null, pixFmt: "", transfer: "", fields: "" };
  let said;
  try {
    said = (await run(["-v", "info", "-nostats", ...DECODE, ...input, "-map", "0:V:0", "-map_metadata", "-1", "-map_chapters", "-1", "-vf", "showinfo", "-frames:v", "1", "-f", "null", "-"])).stderr;
  } catch (err) {
    if (err.unstarted || err.stopped) throw err;
    return unsaid;
  }
  const [format, stored] = [SHOWN, STORED].map((line) => [...said.matchAll(line)].pop());
  if (!format || !stored) return unsaid;
  const [, space, primaries, transfer] = stored;
  const own = RGB_FORMATS.test(format[1]) || !/^(unknown|reserved)$/.test(space);
  const wide = /bt2020/.test(primaries) || /smpte2084|arib-std-b67/.test(transfer);
  return { matrix: own ? null : wide ? "bt2020" : height >= 720 ? "bt709" : null, pixFmt: format[1], transfer, fields: { T: "tt", B: "bb" }[format[2]] || "" };
}

// The sound tracks a run hears of a video, out of all its `tracks`, how many channels
// each has: the ones it was `asked` for, by their places from 0, else those a player
// plays together (tracks.js), each with its number from 1. And `others`, the numbers
// of the rest that this ffmpeg reads.
function hearing(file, format, tracks, asked) {
  const reads = tracks.map((channels) => channels !== null);
  if (asked) {
    const name = quoted(path.basename(file));
    const past = asked.filter((n) => n >= tracks.length).map((n) => n + 1);
    if (past.length) throw new ArgumentError(`--sound-tracks asks for ${inWords(past)}, and ${name} has ${tracks.length > 1 ? `${tracks.length} sound tracks` : tracks.length ? "one sound track" : "no sound track"}`);
    const unread = asked.filter((n) => !reads[n]).map((n) => n + 1);
    if (unread.length) throw new ArgumentError(`--sound-tracks asks for ${inWords(unread)}, which this ffmpeg does not read in ${name}`);
  }
  const places = asked || heardOf(reads.map((read) => ({ codec: read ? "read" : "none" })), format === "mov" && tracks.length > 1 ? stated(file, statedSound) : null);
  return { hears: places.map((n) => ({ track: n + 1, channels: tracks[n] || 2 })), others: tracks.map((_, n) => n + 1).filter((track) => reads[track - 1] && !places.includes(track - 1)) };
}
// What the index of an MP4 or a MOV says of its tracks, as one of the readers of
// tracks.js takes it from there, or null.
function stated(file, reader) {
  try {
    // ofFile() gives it the open file and what the disk says of it: the first alone.
    return ofFile(where(file), (fd) => reader(fd));
  } catch {
    return null;
  }
}

// How many channels the sound stream numbered `stream` from 0 has, by the head of a
// WAV ffmpeg makes of its first moment, which reads the same whatever its version; 2
// where it gives none, as of a stream with nothing in it, and null for one this ffmpeg
// has no decoder of. An iPhone writes the sound of a video a second time in such a
// form, for headphones, which ffmpeg 9 names and cannot read.
async function channelsOf(input, stream) {
  try {
    const { chunks } = await run(["-v", "error", ...input, "-map", `0:a:${stream}`, "-vn", "-frames:a", "1", "-c:a", "pcm_s16le", "-f", "wav", "pipe:1"]);
    const head = Buffer.concat(chunks);
    return (head.length > 24 && head.readUInt16LE(22)) || 2;
  } catch (err) {
    if (err.stopped || err.unstarted) throw err;
    return noDecoder(ownLines(err.said, input[input.length - 1])) ? null : 2;
  }
}

// A time as every list, sheet and sound of a run holds it: seconds to the
// millionth, so that what moments.json gives back is what it was given.
const micro = (seconds) => Math.round(seconds * 1e6) / 1e6;

// What packetsOf() asks for each picture: ends the reading at the first one past
// what a run takes, by the time it is shown or by how many came before it, hidden ones
// too, as ffmpeg decodes all of them to reach the first that is shown, so
// that a video says no at once however many it lists.
const over = (kind, seconds) => Object.assign(new Error(`more than a run takes: ${kind}`), { over: kind, seconds });
function within() {
  let first = null;
  return ({ at, duration, count }) => {
    if (count > PICTURES_MOST) throw over("many");
    if (at === null || !Number.isFinite(at)) return;
    first = first === null ? at : Math.min(first, at);
    if (at - first > MOST + 1) throw over("long", at + Math.max(0, duration) - first);
  };
}

// The video as its packets give it (a Probe, see the contract): how long its
// picture is, the time and a hash of its packets, its frame rate and whether
// that holds steady, its size, what sound it has, and whether easysfxkit made
// it. One frame is copied into the container the result goes into, to see that
// it holds the picture as it is, and with `sound`, as a run that writes a video
// asks, this ffmpeg has to be able to write that container's sound. `asked` are the
// sound tracks to hear in place of those a player plays (hearing()).
// Refused with the reason when the video cannot be read, is cut short or
// damaged, has no picture or a still one, or holds a picture neither container
// takes without coding it again.
async function probe(file, { sound = true, asked = null } = {}) {
  const name = path.basename(file);
  const at = where(file);
  // How every call here opens it: by the format its own first bytes tell,
  // which refuses a file of no kind easysfxkit reads.
  const { format, skip, input } = opening(file);
  // An MP4 or a MOV whose index stops part way, as one whose recording or
  // download was cut off inside it: where it stops in the list of where the
  // picture's chunks are, or before the sound's part of it, ffmpeg says
  // nothing of it and reads a shorter video, or one with no sound. And one
  // behind an ID3v2 tag, whose picture ffmpeg can read from the wrong place.
  const layout = boxes(at);
  const early = refusedByBoxes(file, layout);
  if (early) throw early;
  const samples = format === "mov" ? samplesIn(at) : 0;
  if (samples === Infinity) throw new ArgumentError(`The index of ${quoted(name)} is larger than that of any video of ${MOST / 60} minutes, the most easysfxkit takes: give a shorter cut`);
  if (samples > SAMPLES_MOST) throw new ArgumentError(`${quoted(name)} says it holds more than ${SAMPLES_MOST.toLocaleString("en-US")} pictures and pieces of sound, and a video of ${MOST / 60} minutes, the most easysfxkit takes, has a fraction of that: give a shorter cut`);
  let read;
  try {
    read = await packetsOf(["-v", "warning", "-nostats", "-copyts", ...input, "-map", "0:V:0", "-c", "copy"], null, {}, within());
  } catch (err) {
    if (err.unstarted || err.stopped) throw err;
    if (err.over) throw err.over === "long" ? tooLong(name, (await saysItHolds(input)) || err.seconds) : tooMany(name);
    const why = err.said || err.message;
    if (/No such file|does not exist/.test(why) && gone(file)) throw new Error(`Cannot read ${file}: no such file`);
    // Else the line that says why, after the file's name.
    throw unread(file, why, layout) || new Error(`Cannot read ${file}: ${err.message}`);
  }
  const { picture, unit, packets, frames, said } = read;

  // The step from frame to frame: the middle one of the gaps between their
  // times, else of their durations.
  const times = packets.map((p) => p.at).sort((a, b) => a - b);
  const gaps = times.slice(1).map((t, i) => t - times[i]).filter((d) => d > 0);
  const durations = packets.map((p) => p.duration).filter((d) => d > 0);
  const middle = (xs) => [...xs].sort((a, b) => a - b)[xs.length >> 1];
  const step = gaps.length ? middle(gaps) : durations.length ? middle(durations) : 0;
  // How long the last picture stands an MP4 or a MOV says beside its packet only
  // where tracks.js lastStands() finds it so. Any other file says it of each.
  let first = Infinity;
  let last = -Infinity;
  let final = { at: -Infinity, duration: 0 };
  let before = false;
  for (const p of packets) {
    first = Math.min(first, p.at);
    last = Math.max(last, p.at + (p.duration > 0 ? p.duration : step));
    before = p.at < final.at;
    if (p.at > final.at) final = p;
  }
  if (format === "mov" && packets.length) {
    const its = { at: final.at * unit, own: final.duration * unit, tail: packets[packets.length - 1].duration * unit, before: before && !read.ends };
    last = final.at + (lastStands(its, stated(file, statedEnd)) / unit || step);
  }
  // A recorder that says nothing of its rate gives the last one no time to stand, or a
  // thousandth of a second, and no player shows such a one: it gets a step, and where the
  // file says a thousandth, a tenth of a second at most.
  const brief = format !== "mov" && packets.length > 1 && !(final.duration * unit > 0.0015) && step * unit > 0.0015;
  if (brief) last = final.at + (final.duration > 0 ? Math.min(step, 0.1 / unit) : step);
  // Where the picture starts on the video's timeline, and how long it is
  // from its first frame.
  const start = Number.isFinite(first) ? first * unit : 0;
  const seconds = Number.isFinite(last) ? (last - first) * unit : 0;
  // What ffmpeg itself said as it read the packets.
  if (damaged(ownLines(said, at))) {
    const whole = await saysItHolds(input);
    throw new Error(`Cannot read ${file}: it is cut short or damaged (ffmpeg could read ${frames} ${frames === 1 ? "frame" : "frames"}, ${seconds.toFixed(2)} s${whole > seconds + 0.05 ? ` of the ${whole.toFixed(2)} s it says it holds` : ""})`);
  }
  // A still picture has its one frame, or comes in a kind of file that holds
  // pictures, whether or not ffmpeg finds its size, as ffmpeg 9 does not for
  // a PNG behind an ID3v2 tag. A video damaged rather than cut can read as
  // one too, so the words say only how it reads.
  if (frames && (frames <= 1 || /_pipe$/.test(format) || !(seconds > 0) || !step)) throw new Error(`${name} reads as a still picture, not a video`);
  // A file cut short can list a picture with no frame of it, and with no
  // size, which ffmpeg 4.4 fails on before this.
  if (!frames) throw picture && picture.dimensions === "0x0" ? noSize(file) : noFrames(file);
  // A file made to be sent as it is read starts its clock anywhere.
  const copy = (how) => copyOf(file, input, { codec: picture.codec_id, format, asked, ends: (STREAMED.has(format) ? 0 : Math.max(0, start)) + seconds, even: steadyIn(times.map((t) => t * unit)), ...how });
  await sized(file, picture, frames + read.hidden, read.hidden, frames / seconds, copy);
  // The rate holds steady when every gap is a whole number of steps, give
  // or take a tick of the timebase or a millisecond (a 29.97 fps video in a
  // millisecond timebase steps 33 and 34, and keeps those steps when it is
  // copied into a finer one). A gap of two steps or more is frames left
  // out, the one before it shown for longer: a recording that dropped
  // frames, or a cut made without encoding again that keeps a frame from
  // after the cut. Its frames still count at the rate, empty places
  // included. A step is measured as the mean of the gaps of one step.
  const tolerance = Math.max(1, step * 0.01, 0.0011 / unit);
  const single = gaps.filter((g) => Math.abs(g - step) <= tolerance);
  const period = single.length ? single.reduce((sum, g) => sum + g, 0) / single.length : step;
  const steps = gaps.map((g) => Math.round(g / period));
  const constant = gaps.every((g, i) => steps[i] >= 1 && Math.abs(g - steps[i] * period) <= tolerance);
  const places = steps.reduce((sum, k) => sum + k, 0);

  const container = containerOf(picture.codec_id, format);
  if (format === "avi") await timed(file, input, copy);
  // How ffmpeg is told to leave out a turn that the file does not name (noTurn()).
  const turn = (await holds(file, input, container, copy)) ? [] : await noTurn();
  if (sound && container === "webm") await opusReady(file, copy);
  const [{ sounds, subtitles, more }, comment, size] = await Promise.all([beside(input), commentOf(input), sizeOf(file, input, turn)]).catch((err) => {
    throw err.stopped || err.unstarted || err.message.startsWith("Cannot read") ? err : new Error(`Cannot read ${file}: ${err.message}`);
  });
  const tracks = [];
  for (let n = 0; n < sounds.length; n++) tracks.push(n < TRACKS_MOST ? await channelsOf(input, n) : null);
  const { hears, others } = hearing(file, format, tracks, asked);
  // A recording of the screen with no sound, as a browser makes it, holds a picture
  // where the screen changed and says of none how long it is shown: the last can
  // have stood until the recording was over, which a web app then writes into the
  // file as its length, counted from the clock's 0. The video runs to there, where a
  // moment on that last screen was refused as past its end. Not by a length that is
  // an hour more, as a wrong one can state days, nor by that of a file whose bytes go
  // wrong. A recorder can name a track of sound that none ever came to.
  const alone = format === "matroska" && !subtitles.length && !more && !AMISS.test(ownLines(said, at));
  const whole = alone ? (await ownLength(at, { input, skip })) - Math.max(0, start) : 0;
  const stands = whole > seconds + 0.5 && whole <= seconds + 3600 && !(sounds.length && (await heard(input)));
  // After sizeOf(), so that one ffmpeg alone holds pictures. By the lines the file
  // stores, whichever way it is turned to be shown.
  const stored = await storedAs(input, Number((picture.dimensions || "").split("x")[1]));

  // A steady rate from the first frame to the last, which a timebase in
  // whole milliseconds rounds no frame of; else frames over the time.
  const span = (times[times.length - 1] - times[0]) * unit;
  const since = (t) => micro((t - times[0]) * unit);
  const steady = constant && span > 0;
  return {
    file,
    name,
    bytes: fs.statSync(at).size,
    container,
    codec: picture.codec_id,
    ...size,
    turn,
    ...stored,
    seconds: micro(stands ? whole : seconds),
    // When its last picture comes, where the file's length alone says how long that
    // one stands, else null.
    stands: stands ? since(times[times.length - 1]) : null,
    // The last picture the file stores, from 0, which mux() has to give the time to the end
    // where the last one shown has none of its own, else null.
    brief: brief ? frames + read.hidden - 1 : null,
    // How long the last picture stands, where a packet says that its own does so well
    // past that end, else 0.
    over: packets.some((p) => (p.at + p.duration - last) * unit > 0.05) ? (last - final.at) * unit : 0,
    start,
    fps: steady ? nominal(places / span) : frames / seconds,
    steady,
    // The pictures a steady rate has places for and the file leaves out.
    skipped: steady ? places - (times.length - 1) : 0,
    frames: times.length,
    times: Float64Array.from(times, since),
    // When each picture is decoded, from the first one shown, that the file holds past
    // the end an editor cut the video to, and hides.
    past: read.past.map(since),
    // The times of the pictures that reading can start at.
    keys: packets.filter((p) => p.key).map((p) => since(p.at)).sort((a, b) => a - b),
    streamed: STREAMED.has(format),
    picture: read.hash,
    // Of its `sounds` sound tracks those a run hears, the first of which `sound` and
    // `channels` are of, the others it could, and whether it was told which.
    sound: hears.length ? sounds[hears[0].track - 1] : null,
    channels: hears.length ? hears[0].channels : 0,
    sounds: sounds.length,
    hears,
    others,
    asked: Boolean(asked),
    subtitles: subtitles.length,
    made: MARK.test(comment.trim()),
  };
}

// The picture on the screen at a time, by its number from 0: the last one that
// has come by then, give or take half a millisecond.
function frameAt(info, time) {
  let low = 0;
  let high = info.times.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (info.times[middle] <= time + 0.0005) low = middle;
    else high = middle - 1;
  }
  return low;
}

// A frame as the calls and the lists count it, 375f, is a place on the video's
// clock at its own rate. In most videos each has its picture, and is that
// picture's time. A recording can leave out the pictures that show nothing new, so
// that the one before them stays: there the picture with that number comes later
// than the frame, and what counts is where the frame falls, on the picture that is
// up then.
function frameTime(info, n) {
  // Past the last picture lies the video's end, or a last screen that stands on.
  if (!info.skipped) return info.times[n] ?? (info.stands === null ? Math.max(info.seconds, n / info.fps) : n / info.fps);
  const at = micro(n / info.fps);
  const k = frameAt(info, at);
  // The time of the frame's own picture, where it has one, as the file rounds it.
  return [info.times[k], info.times[k + 1]].find((t) => Math.abs(t - at) < 0.25 / info.fps) ?? at;
}
// The frame at a time, by that count: the last that has begun. Where the rate is not
// steady it is a picture's own number, also on a last screen that stands on.
function frameNumber(info, time) {
  if (!info.skipped && !(info.steady && info.stands !== null && time > info.stands)) return frameAt(info, time);
  const n = Math.round(time * info.fps);
  return n && frameTime(info, n) > time + 0.0005 ? n - 1 : n;
}

// Refuses, before any work, a video that easysfxkit made or that is shorter or
// longer than a run takes.
function taken(info) {
  if (info.made) throw new ArgumentError(`${quoted(info.name)} is a video easysfxkit made, so its effects are in its sound already: give the video it was made from, with the moments.json that came with this one as moments`);
  if (info.seconds < LEAST) throw new ArgumentError(`${quoted(info.name)} is ${info.seconds.toFixed(3)} s long, and ${TAKES}`);
  if (info.seconds > MOST + 1 / info.fps) throw tooLong(info.name, info.seconds);
}

module.exports = { probe, DECODE, PICTURE_MOST, PIXELS_MOST, taken, frameAt, frameTime, frameNumber, micro, goodCopy, mark, HOLDS, fpsText, unread, LEAST, MOST, PICTURES_MOST };
