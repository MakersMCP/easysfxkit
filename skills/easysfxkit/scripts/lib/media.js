"use strict";

// What kind of file the video is, told by its own first bytes before ffmpeg
// opens it (kinds.js, which the MakersMCP kits share), so that every call
// that opens it names the format with -f (see opening() in audio.js). Left to
// guess, ffmpeg goes by names and by contents that open other files, and an
// HLS playlist, a DASH manifest or an ffconcat list saved as demo.mp4 has it
// open the files it names, whose picture and sound then stood in the result.
// Here are the kinds easysfxkit reads (KINDS), the opening of the file and
// what a refusal says of it. The rule and the tests are the kits' (kit
// lessons 2.10, 2.11 and 2.32).

const fs = require("node:fs");
const { notFile, SHORT } = require("./errors");
const kinds = require("./kinds");

// The kinds given to ffmpeg, by the ids of their rows in kinds.js: those of
// video, and the pictures, told so that a still can be refused as one. A file
// of any other row, a sound among them, is told as none. A kind the shared
// table gains is read only once its id stands here.
const KINDS = new Set([
  ...["mov", "matroska", "ivf", "avi", "asf", "flv", "mpegts", "mpeg", "vcd", "mpeg_in_mov", "mxf", "dv"],
  ...["apng", "gif", "png_pipe", "jpeg_pipe", "webp_pipe", "webp_anim", "bmp_pipe", "tiff_pipe", "heif"],
]);
// An animated WebP is read as the picture any WebP is: only ffmpeg 9 has the
// demuxer that reads it as a video.
const formatOf = ({ id, format }) => (id === "webp_anim" ? "webp_pipe" : format);
const TABLE = kinds.ROWS.filter(({ id }) => KINDS.has(id)).map((row) => ({ id: row.id, format: formatOf(row) }));

// The formats of video in words, as a refusal and the README name them: those
// whose picture can come back as it is. A WMV and a DV are told too, and refused
// with the command of a copy that works, as no MP4 and no WebM takes their
// picture.
const READS = "MP4, M4V, MOV, 3GP, WebM, Matroska, IVF, AVI, FLV, MPEG-TS, MPEG-PS and MXF";

// The lists of other files or streams, by the ids kinds.js has for them: what
// a refusal calls each, and what ffmpeg would do with it.
const FILES = "a list of other files for ffmpeg to open";
const LISTS = {
  hls: `an HLS playlist, ${FILES}`,
  ffconcat: `an ffconcat list, ${FILES}`,
  dash: `a DASH manifest, ${FILES}`,
  imf: `an IMF composition, ${FILES}`,
  sdp: "an SDP description, which has ffmpeg wait for a stream from the network",
  vobsub: `a VobSub index, ${FILES}`,
};

// Up to `length` bytes of a file from `at` on.
function readAt(fd, at, length) {
  const bytes = Buffer.alloc(length);
  let got = 0;
  for (let n; got < length && (n = fs.readSync(fd, bytes, got, length - got, at + got)); ) got += n;
  return bytes.subarray(0, got);
}

// What the file `at`, a whole path, is: { format, skip }, its -f and the
// bytes every read passes before it. It is opened as a regular file, without
// waiting, as a named pipe with nothing writing to it would have it wait.
// One that is none, is empty, is a list of other files or is of no kind in
// the table is refused, named as `file`. An MP4 or a MOV behind an ID3v2 tag
// is told as one, to be read from the file's first byte, and refused where
// its boxes are looked at (refusedByBoxes() in unread.js).
function tell(file, at) {
  const refused = (why) => new Error(`Cannot read ${file}: ${why}`);
  const { O_RDONLY, O_NONBLOCK = 0 } = fs.constants;
  let fd;
  try {
    fd = fs.openSync(at, O_RDONLY | O_NONBLOCK);
    const stat = fs.fstatSync(fd);
    if (stat.isDirectory()) throw refused("it is a folder");
    const kind = notFile(stat);
    if (kind) throw refused(`it is ${kind}, and easysfxkit reads files: save what it gives to one`);
    if (!stat.size) throw refused("it is empty");
    const told = kinds.tell(stat.size, (from, length) => readAt(fd, from, length));
    if (told.list) throw refused(`it is ${LISTS[told.list]}, and easysfxkit reads video files: give it the recording itself`);
    if (!KINDS.has(told.row)) throw refused(`it is not a kind of file easysfxkit reads, or it is cut short or damaged. It reads ${READS}: turn any other into one of them first`);
    return { format: formatOf({ id: told.row, format: told.format }), skip: told.skip };
  } catch (err) {
    if (!err.code) throw err;
    if (["EMFILE", "ENFILE", "ENOMEM"].includes(err.code)) throw refused(`${SHORT[err.code]}.`);
    throw refused(err.code === "ENOENT" || err.code === "ENOTDIR" ? "no such file" : err.code === "EACCES" || err.code === "EPERM" ? "permission denied" : err.code === "ENXIO" ? "it is no file" : err.code);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

module.exports = { tell, TABLE, READS };
