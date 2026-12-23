"use strict";

// The kinds of file easysfxkit reads (lib/media.js): each video is told by its
// own first bytes, so that neither the name of a file nor what is in it has
// ffmpeg open another one.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { dir } = require("./helpers");
const { tell, TABLE, READS } = require("../skills/easysfxkit/scripts/lib/media");

const at = (name) => path.join(dir, name);

// An ID3v2 tag with a comment of `text`, and with a footer when asked.
const seven = (n) => Buffer.from([(n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127]);
function id3(text = "a tag", footer = false) {
  const said = Buffer.from(`\0c\0${text}`, "latin1");
  const body = Buffer.concat([Buffer.from("TXXX", "latin1"), seven(said.length), Buffer.alloc(2), said]);
  const head = Buffer.concat([Buffer.from([0x49, 0x44, 0x33, 4, 0, footer ? 0x10 : 0]), seven(body.length)]);
  return Buffer.concat([head, body, ...(footer ? [Buffer.concat([Buffer.from([0x33, 0x44, 0x49]), head.subarray(3)])] : [])]);
}

const latin = (text) => Buffer.from(text, "latin1");
const u32 = (n) => Buffer.from([n >>> 24, n >>> 16, n >>> 8, n]);
const box = (kind, ...body) => Buffer.concat([u32(8 + Buffer.concat(body).length), latin(kind), ...body]);
const chunk = (kind, length) => Buffer.concat([u32(length), latin(kind), Buffer.alloc(length + 4)]);
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
// `n` frames of `length` bytes, each starting with `header`.
const frames = (header, length, n = 4) => Buffer.concat(Array(n).fill(Buffer.concat([Buffer.from(header), Buffer.alloc(length - header.length, 0x11)])));
const ebml = (type) => Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x80 | (7 + type.length), 0x42, 0x86, 0x81, 1, 0x42, 0x82, 0x80 | type.length]), latin(type)]);
const packetsOf = (size, first = 0) => Buffer.concat([Buffer.alloc(first), ...Array(6).fill(Buffer.concat([Buffer.from([0x47, 1, 0, 0x10]), Buffer.alloc(size - 4, 0xff)]))]);
// Bytes of no kind, as a part of a packet or a recorder's own head can be.
const junk = (length) => Buffer.alloc(length, 0x55);
// A pack of an MPEG-PS, as MPEG-2 and as MPEG-1 have it, and a packet.
const pack2 = Buffer.from([0, 0, 1, 0xba, 0x44, 0, 4, 0, 4, 1, 0, 0, 3, 0xf8 | 2, 0xff, 0xff]);
const pack1 = Buffer.from([0, 0, 1, 0xba, 0x21, 0, 1, 0, 1, 0x80, 0, 1]);
const packet = (id, length = 200) => Buffer.concat([Buffer.from([0, 0, 1, id, length >> 8, length & 255]), Buffer.alloc(length, 0x33)]);
// Null packets of an MPEG-TS, which say that they hold nothing.
const nulls = (n) => Buffer.concat(Array(n).fill(Buffer.concat([Buffer.from([0x47, 0x1f, 0xff, 0]), Buffer.alloc(184)])));
// A MOV whose one track is an MPEG-PS, as QuickTime wrapped an MPEG-1 film.
const packed = (ps) => Buffer.concat([box("moov", box("trak", box("mdia", box("hdlr", Buffer.alloc(4), latin("mhlrMPEG"), Buffer.alloc(12))))), box("mdat", ps)]);
// The sectors of a Video CD, 2352 bytes each, which hold `ps`, 2324 bytes a
// sector, between their own, after `empty` ones.
const sectors = (ps, empty = 0) =>
  Buffer.concat(
    Array.from({ length: empty + Math.ceil(ps.length / 2324) }, (_, n) => {
      const sector = Buffer.alloc(2352);
      Buffer.from([0, ...Array(10).fill(0xff), 0, 0, 2, n % 75, 2, 1, 1, 0x62, 0x0f, 1, 1, 0x62, 0x0f]).copy(sector);
      if (n >= empty) ps.copy(sector, 24, (n - empty) * 2324, (n - empty + 1) * 2324);
      return sector;
    }),
  );

// First bytes of each format of the table, one or more of each.
const HEADS = {
  wav: [latin("RIFF\0\0\0\0WAVEfmt "), latin("RF64\0\0\0\0WAVEds64"), latin("BW64\0\0\0\0WAVEds64")],
  w64: [Buffer.concat([latin("riff\x2e\x91\xcf\x11\xa5\xd6\x28\xdb\x04\xc1\0\0"), Buffer.alloc(8), latin("wave\xf3\xac\xd3\x11\x8c\xd1\0\xc0\x4f\x8e\xdb\x8a")])],
  aiff: [latin("FORM\0\0\0\0AIFFCOMM"), latin("FORM\0\0\0\0AIFCFVER")],
  caf: [latin("caff\0\x01\0\0desc")],
  au: [latin(".snd\0\0\0\x18\0\0\0\0")],
  flac: [latin("fLaC\0\0\0\x22")],
  ogg: [latin("OggS\0\x02")],
  wv: [latin("wvpk\0\0\0\0")],
  ape: [latin("MAC \x96\x0f")],
  tta: [latin("TTA1\x01\0")],
  tak: [latin("tBaK\x01")],
  mpc: [latin("MP+\x07"), latin("MP+\x17")],
  mpc8: [latin("MPCKSH")],
  dsf: [latin("DSD \x1c\0\0\0\0\0\0\0")],
  iff: [latin("FRM8\0\0\0\0\0\0\0\x20DSD FVER")],
  // One with no zero byte in it, whose sound holds the letters a list is told by.
  amr: [latin("#!AMR\n<"), latin("#!AMR-WB\n\x04"), latin(`#!AMR\n${"<".repeat(300)}<MPD\nc=IN IP4 ${"<".repeat(3000)}`)],
  // With its type, and with a header that gives none and an empty one.
  matroska: [ebml("matroska"), ebml("webm"), Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x84, 0x42, 0x86, 0x81, 1, 0x18, 0x53, 0x80, 0x67]), Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x80, 0x18, 0x53, 0x80, 0x67])],
  asf: [Buffer.from([0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11, 0xa6, 0xd9, 0, 0xaa, 0, 0x62, 0xce, 0x6c])],
  avi: [latin("RIFF\0\0\0\0AVI LIST")],
  flv: [latin("FLV\x01\x05\0\0\0\x09\0\0\0\0")],
  mxf: [Buffer.from([6, 0x0e, 0x2b, 0x34, 2, 5, 1, 1, 0x0d, 1, 2, 1, 1, 2, 4, 0, 0x83, 0, 0, 0x78, 0, 1, 0, 3])],
  dv: [Buffer.from([0x1f, 7, 0, 0x3f, 0, 0]), Buffer.from([0x1f, 7, 0, 0xbf, 0, 0])],
  ivf: [latin("DKIF\0\0\x20\0VP80")],
  apng: [Buffer.concat([Buffer.from(PNG), chunk("IHDR", 13), chunk("acTL", 8), chunk("IDAT", 4)])],
  gif: [latin("GIF87a\x01\0"), latin("GIF89a\x01\0")],
  png_pipe: [Buffer.concat([Buffer.from(PNG), chunk("IHDR", 13), chunk("IDAT", 4), chunk("acTL", 8)])],
  jpeg_pipe: [Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16])],
  webp_pipe: [latin("RIFF\0\0\0\0WEBPVP8 ")],
  bmp_pipe: [latin("BM\x36\x10\0\0\0\0\0\0\x36\0\0\0\x28\0\0\0\x10\0\0\0")],
  tiff_pipe: [latin("II*\0\x08\0\0\0"), latin("MM\0*\0\0\0\x08")],
  mov: [Buffer.concat([box("ftyp", latin("isom\0\0\0\0")), box("moov", Buffer.alloc(8))]), box("wide"), Buffer.concat([box("abcd", Buffer.alloc(4)), box("moov")])],
  mpegts: [packetsOf(188), packetsOf(192, 4), packetsOf(204), nulls(6)],
  mpeg: [Buffer.from([0, 0, 1, 0xba, 0x44]), latin("RIFF\0\0\0\0CDXAfmt "), packed(pack2)],
  truehd: [Buffer.from([0x40, 0, 0, 0, 0xf8, 0x72, 0x6f, 0xba])],
  mlp: [Buffer.from([0x40, 0, 0, 0, 0xf8, 0x72, 0x6f, 0xbb])],
  dts: [[0x7f, 0xfe, 0x80, 1], [0xfe, 0x7f, 1, 0x80], [0x1f, 0xff, 0xe8, 0], [0xff, 0x1f, 0, 0xe8]].map((sync) => Buffer.from([...sync, 0, 0])),
  ac3: [frames([0x0b, 0x77, 0, 0, 0x14, 0x40], 768), Buffer.concat([Buffer.alloc(300), frames([0x0b, 0x77, 0, 0, 0x14, 0x40], 768)]), Buffer.concat([junk(100), frames([0x0b, 0x77, 0, 0, 0x14, 0x40], 768, 40)])],
  eac3: [frames([0x0b, 0x77, 0, 0xff, 0x34, 0x80], 512), Buffer.concat([Buffer.alloc(300), frames([0x0b, 0x77, 0, 0xff, 0x34, 0x80], 512)]), Buffer.concat([junk(100), frames([0x0b, 0x77, 0, 0xff, 0x34, 0x80], 512, 40)])],
  mp3: [frames([0xff, 0xfb, 0x90, 0], 417), Buffer.concat([Buffer.alloc(300), frames([0xff, 0xfb, 0x90, 0], 417)]), Buffer.concat([junk(100), frames([0xff, 0xfb, 0x90, 0], 417, 40)]), Buffer.concat([junk(100), frames([0xff, 0xfb, 0x90, 0], 417, 4), junk(50), frames([0xff, 0xfb, 0x90, 0], 417, 40)])],
  aac: [frames([0xff, 0xf1, 0x50, 0x80, 0x0c, 0x9f, 0xfc], 100)],
};

test("each format of the table is told by the file's own first bytes, also behind one ID3v2 tag or more, whatever the file is called, and a kind of file outside the table is told as none", () => {
  const formats = new Set(TABLE.map((row) => row.format));
  assert.deepEqual([...formats].filter((format) => !HEADS[format]), []);
  const tags = [id3(), id3("with a footer", true), id3("x".repeat(3000))];
  const file = at("told.mp3");
  // A sound alone is a kind of file the sibling kits read and easysfxkit does
  // not, and none of the kinds it does read is told of one.
  const [ours, sounds] = [true, false].map((mine) => Object.entries(HEADS).filter(([format]) => formats.has(format) === mine));
  assert.ok(sounds.length > 15 && sounds.some(([format]) => format === "wav"));
  for (const [format, heads] of sounds) {
    for (const [i, head] of heads.entries()) {
      fs.writeFileSync(file, head);
      assert.throws(() => tell("it", file), { message: /^Cannot read it: it is not a kind of file easysfxkit reads/ }, `${format} ${i}`);
    }
  }
  for (const [format, heads] of ours) {
    for (const [i, head] of heads.entries()) {
      fs.writeFileSync(file, head);
      assert.deepEqual(tell("it", file), { format, skip: 0 }, `${format} ${i}`);
      for (const behind of [tags.slice(0, 1), tags.slice(0, 2), tags]) {
        const length = Buffer.concat(behind).length;
        fs.writeFileSync(file, Buffer.concat([...behind, head]));
        assert.deepEqual(tell("it", file), { format, skip: format === "mov" ? 0 : length }, `${format} ${i} behind ${behind.length}`);
      }
    }
  }
  const none = `Cannot read it: it is not a kind of file easysfxkit reads, or it is cut short or damaged. It reads ${READS}: turn any other into one of them first`;
  // Text, bytes with no mark, a document type no Matroska file has, a
  // Matroska's header cut before its type, a RIFF of another kind, a JPEG
  // XL in its box, a raw H.264 stream, a tag with nothing after it, and
  // three MP3 frames after other bytes.
  const others = [latin("some notes\n"), Buffer.alloc(5000), Buffer.alloc(5000, 0xff), ebml("other"), ebml("matroska").subarray(0, 9), latin("RIFF\0\0\0\0ACONanih"), Buffer.concat([box("JXL ", Buffer.from([0x0d, 0x0a, 0x87, 0x0a])), box("ftyp", latin("jxl \0\0\0\0jxl "))]), Buffer.from([0, 0, 0, 1, 0x67, 0x42]), id3(), Buffer.concat([Buffer.alloc(100, 0x55), frames([0xff, 0xfb, 0x90, 0], 417, 3), Buffer.alloc(100, 0x55)])];
  for (const [i, body] of others.entries()) {
    fs.writeFileSync(file, body);
    assert.throws(() => tell("it", file), { message: none }, `other ${i}`);
  }
});

test("a stream whose own start lies after other bytes, as far in as ffmpeg looks for it, is told as one, as a recording begun in its middle is, behind an ID3v2 tag too, and so is a DV that starts inside a frame, and a list of files whose lines stand as far apart as the packets of an MPEG-TS as a list", () => {
  const file = at("later.mp3");
  const told = (...parts) => {
    fs.writeFileSync(file, Buffer.concat(parts));
    return tell("it", file);
  };
  const packets = packetsOf(188);
  const mxf = HEADS.mxf[0];
  const later = {
    // One sync byte lost among the first, a recorder's head, and a cut.
    mpegts: [Buffer.concat([packets.subarray(0, 188), Buffer.from([0]), packets.subarray(189), packets]), Buffer.concat([junk(3760), packets]), Buffer.concat([junk(1_000_000), packetsOf(192)])],
    // Zeros, the rest of a packet, streams of packets with no pack, and the
    // sectors of a Video CD, each a pack and a packet, cut in one of them.
    mpeg: [Buffer.concat([Buffer.alloc(40), pack2, packet(0xbb, 18), packet(0xe0)]), Buffer.concat([junk(700), pack2, packet(0xe0), packet(0xc0)]), Buffer.concat([junk(1_000_000), pack1, packet(0xe0), packet(0xc0)]), Buffer.concat([packet(0xe0), packet(0xc0), packet(0xe0)]), sectors(Buffer.concat(Array(4).fill(Buffer.concat([pack1, packet(0xe0, 2306)])))).subarray(1000)],
    mxf: [Buffer.concat([junk(1), mxf]), Buffer.concat([junk(65536), mxf])],
    // The header of each of a frame's sequences, the first at 9,000 bytes.
    dv: [Buffer.concat([junk(9000), ...[0, 1, 2, 3, 4].map((n) => Buffer.concat([Buffer.from([0x1f, (n << 4) | 7, 0, 0x3f]), junk(11996)]))])],
  };
  for (const [format, heads] of Object.entries(later)) {
    for (const [i, head] of heads.entries()) {
      assert.deepEqual(told(head), { format, skip: 0 }, `${format} ${i}`);
      const tag = id3();
      assert.deepEqual(told(tag, head), { format, skip: tag.length }, `${format} ${i} behind a tag`);
    }
  }
  // Not one farther in, nor bytes that only read like a packet's first.
  for (const head of [Buffer.concat([junk(1 << 20), packets]), Buffer.concat([junk(1 << 20), pack2, packet(0xe0), packet(0xc0)]), Buffer.concat([junk(65537), mxf]), Buffer.alloc(5000, 0x47), Buffer.concat([packet(0xe0), junk(500)])]) {
    assert.throws(() => told(head), { message: /^Cannot read it: it is not a kind of file easysfxkit reads/ });
  }
  // Nor fifteen that look like packets in the middle of other bytes, nor a
  // long page that holds a letter G at the distance of a packet, however often.
  for (const size of [188, 192, 204]) {
    const some = junk(300_000);
    for (let n = 0; n < 15; n++) some.write("\x47\x01\x00\x10", 9000 + n * size, "latin1");
    assert.throws(() => told(some), { message: /^Cannot read it: it is not a kind of file easysfxkit reads/ }, `fifteen ${size} apart`);
    const page = Buffer.from(`<!DOCTYPE html>\n${"a page of text, ".repeat(20_000)}`);
    for (let n = 0; n < 60; n++) page.write("Gxx1", 9000 + n * size, "latin1");
    assert.throws(() => told(page), { message: /^Cannot read it: it is not a kind of file easysfxkit reads/ }, `a page with letters ${size} apart`);
  }
  const line = (n) => `#EXTINF:6.0,\nhttps://example.com/G/${String(n).padStart(4, "0")}.ts?token=`;
  for (const size of [188, 192, 204]) {
    const list = `#EXTM3U\n${Array.from({ length: 20 }, (_, n) => `${line(n).padEnd(size - 1, "Gx")}\n`).join("")}`;
    assert.throws(() => told(Buffer.from(list)), { message: /^Cannot read it: it is an HLS playlist, a list of other files/ }, `lines of ${size}`);
  }
});

test("each part of a kind's mark counts: a file with all but one of them is not told as that kind", () => {
  const file = at("almost.mp3");
  const told = (...parts) => {
    fs.writeFileSync(file, Buffer.concat(parts));
    return tell("it", file).format;
  };
  const none = (name, ...parts) => assert.throws(() => told(...parts), { message: /^Cannot read it: it is not a kind of file easysfxkit reads/ }, name);
  // Packets that hold nothing, and are no null packets by their number.
  const other = Buffer.from(nulls(6));
  for (let n = 0; n < 6; n++) other[n * 188 + 2] = 0xfe;
  none("empty packets of a program", other);
  // The five sequences of a DV: four of them, and five with one byte of the
  // third one's header changed.
  const sequences = (n) => Buffer.concat([junk(9000), ...Array.from({ length: n }, () => Buffer.concat([Buffer.from([0x1f, 7, 0, 0x3f]), junk(11996)]))]);
  assert.equal(told(sequences(5)), "dv");
  none("four sequences", sequences(4));
  for (const [byte, value] of [[0, 0x1e], [1, 0x06], [2, 1], [3, 0x3e]]) {
    const changed = sequences(5);
    changed[9000 + 2 * 12000 + byte] = value;
    none(`byte ${byte} of a sequence`, changed);
  }
  // The sectors of a Video CD: two of them, and more with a pack and no packet.
  const sector = Buffer.concat([pack2, packet(0xe0, 2324 - pack2.length - 6)]);
  assert.equal(told(junk(100), sectors(Buffer.concat([sector, sector, sector]))), "mpeg");
  none("two sectors", junk(100), sectors(Buffer.concat([sector, sector])));
  none("packs alone", junk(100), sectors(Buffer.concat(Array(5).fill(Buffer.concat([pack2, junk(2324 - pack2.length)])))));
  // The handler of an MPEG-PS in a MOV: its words elsewhere in one, and in a
  // file with no box.
  assert.equal(told(packed(pack2)), "mpeg");
  assert.equal(told(box("free", latin("mhlrMPEG")), box("moov", Buffer.alloc(8)), box("mdat", pack2)), "mov");
  none("a text with a handler's words", latin("some notes on hdlr\0\0\0\0mhlrMPEG and the like\n"));
});
