"use strict";

// The finished video: the new sound coded, and the picture copied beside it,
// packet for packet, never encoded again.

const fs = require("node:fs");
const path = require("node:path");
const { RAW, run, flowing, opening } = require("./audio");
const { packetsOf } = require("./packets");
const { mark, HOLDS } = require("./probe");
const version = require("./version");

// The sound each container takes: how a file of it alone is named, ffmpeg's
// name for that file's format, and the arguments that write it. AAC at 256 kb/s
// with the fast coder on every ffmpeg: at 192, and with twoloop, the default
// since 5.0, the coder's own noise lifts the peaks of a sharp sound further
// (kit lessons 2.14). Without intensity stereo, which at this rate saves nothing:
// in a noise that is alike on both sides it turned a click a little to one side
// into peaks 5 dB higher than the sound had, and none of the ceiling's lowering
// helped.
const SOUND = {
  mp4: { name: (name) => `${name}.m4a`, format: "mov", args: ["-c:a", "aac", "-aac_coder", "fast", "-aac_is", "0", "-b:a", "256k"] },
  webm: { name: (name) => `${name}.webm`, format: "matroska", args: ["-c:a", "libopus", "-b:a", "256k"] },
};

// The samples, an iterable of Buffers, coded into a file of sound alone, by its
// name from its own folder.
async function encode(samples, file) {
  const name = path.basename(file);
  const { args } = Object.values(SOUND).find((kind) => name === kind.name(name.slice(0, name.lastIndexOf("."))));
  await run(["-v", "error", ...RAW, ...args, "-n", name], samples, { writes: name, cwd: path.dirname(file) });
}

// HEVC in an MP4 is tagged hvc1, the tag QuickTime, Safari and iOS play.
const tagOf = (info) => (info.container === "mp4" && info.codec === "hevc" ? ["-tag:v", "hvc1"] : []);

// An editor can cut a video to its end without coding it again: the file still holds the
// pictures after that end, and hides them. ffmpeg copies all of them, and before its
// version 9 they were shown again. So the picture of such a video is copied to its own
// end first, and that copy is laid beside the sound, which can be longer. The few that
// its last pictures are decoded from come along.
const cutTo = (info) => (info.past.some((at) => at >= info.seconds) ? ["-t", info.seconds.toFixed(6)] : []);
// How many of them can come along into such a copy, and be shown past the end, which
// ffmpeg holds a time against in whole microseconds.
const along = (info) => info.past.filter((at) => at < info.seconds + 0.00001).length;

// The video's picture alone, as ffmpeg copies it into the container the result
// goes into, as an iterable of Buffers.
const copyOf = (info) => flowing(["-v", "error", "-copyts", "-itsoffset", (-info.start).toFixed(6), ...opening(info.file).input, "-map", "0:V:0", "-c", "copy", ...cutTo(info), ...tagOf(info), ...HOLDS[info.container], "pipe:1"]);

// The video's picture, copied, over `sound`, a file encode() wrote, copied too,
// as `out`. The picture is moved so that its first frame is at 0 with the sound. The
// comment says that the kit made it and names no file; no other tag of the video's,
// its chapters or its timecode go along, as they are the user's and the file goes out
// to people. An MP4 has its index first, so it plays as it downloads.
//
// Opus starts 6.5 ms before its first sample. An ffmpeg before 5, as the 4.4.2
// of Ubuntu 22.04, takes that off the time of a sound it copies into a WebM and
// moves all of the file later instead, so the picture came 7 ms after its sound.
// Where the picture does not start at 0 the file is written once more, with the
// sound given that much later.
//
// A last picture that stands on by the file's length alone (probe()'s `stands`) ends
// in an MP4 with the time the video's own packet gives it, so that the picture ended
// before the sound: the copy says there how long it stands, with the times of every
// packet named beside it, as setts by itself puts a packet's decoding time in the place
// of the time it is shown at. ffmpeg 4.4's setts sets no length: the picture then ends
// before the sound, and Chrome holds its last one until the sound is over.
//
// A packet whose own length goes `over` the video's end (see probe()) is given the time
// to that end the same way, as the file would say that its picture stands there for
// seconds after the sound: `over` is how long the last one stands, and the file's last
// packet, where that is another one, then lasts no longer either, as whoever reads the
// file next takes the last picture's length from it.
//
// A last picture that stands for no time at all in the video (`brief`, see probe()) is given
// the time to its end so too. ffmpeg 4.4 writes it as one that no player shows, but reads it
// back from there with a picture's length, which a second copy then keeps.
async function mux(info, sound, out) {
  const tail = info.stands !== null ? info.frames - 1 : info.brief;
  const which = tail !== null ? `eq(N,${tail})` : info.over ? `lt(PTS*TB,${info.seconds})*gt((PTS+DURATION)*TB,${info.seconds})` : "";
  const rest = tail === null ? `if(eq(NEXT_DTS,NOPTS),min(DURATION,${info.over.toFixed(6)}/TB),DURATION)` : "DURATION";
  const holds = which && info.container === "mp4" ? [`setts=pts=PTS:dts=DTS:duration='if(${which},${info.seconds}/TB-PTS,${rest})'`] : [];
  if (holds.length) {
    try {
      return await lay(info, sound, out, 0, ["-bsf:v", ...holds]);
    } catch (err) {
      if (err.unstarted || err.stopped) throw err;
      fs.rmSync(out, { force: true });
    }
  }
  await lay(info, sound, out, 0);
  if (info.brief !== null && info.container === "mp4") {
    const first = path.join(path.dirname(sound), "video.first.mp4");
    fs.renameSync(out, first);
    await lay(info, sound, out, 0, [], ["-f", "mov", "-i", path.basename(first)]);
    fs.rmSync(first);
  }
  if (info.container !== "webm") return;
  const late = await startOf(out, info.container);
  if (late < LATE) return;
  fs.rmSync(out);
  await lay(info, sound, out, late);
}
// Two ticks of a WebM's clock, in seconds.
const LATE = 0.002;

// When the picture of a file mux() wrote starts, in seconds.
async function startOf(file, container) {
  const { packets, unit } = await packetsOf(["-v", "error", "-copyts", "-f", SOUND[container].format, "-i", path.basename(file), "-map", "0:V:0", "-c", "copy", "-frames:v", "1"], null, { cwd: path.dirname(file) });
  return packets.length ? packets[0].at * unit : 0;
}

// Writes the file, the sound `later` seconds after its own time, the picture out of the
// video or, where it is given, out of a copy of it (`from`).
async function lay(info, sound, out, later, more = [], from = null) {
  const { format } = SOUND[info.container];
  const cut = cutTo(info).length > 0;
  await run(
    [
      ...["-v", "error", "-copyts"],
      ...(from || (cut ? ["-f", format, "-i", "pipe:0"] : ["-itsoffset", (-info.start).toFixed(6), ...opening(info.file).input])),
      ...["-itsoffset", later.toFixed(6), "-f", format, "-i", path.basename(sound)],
      ...["-map", "0:V:0", "-map", "1:a:0", "-c", "copy", ...more, ...tagOf(info), "-map_metadata", "-1", "-map_metadata:s", "-1", "-map_chapters", "-1", "-metadata", `comment=${mark(version)}`],
      ...(info.container === "mp4" ? ["-movflags", "+faststart"] : []),
      ...["-n", path.resolve(out)],
    ],
    cut && !from ? copyOf(info) : null,
    { writes: path.resolve(out), cwd: path.dirname(sound) },
  );
}

module.exports = { SOUND, along, copyOf, encode, mux };
