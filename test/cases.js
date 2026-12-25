"use strict";

// The call's cases, as the parameters give them; each is run through both
// readers, the parameters and the flags (build.test.js), for the same words,
// and the purity test reads them too.

const LONG = "9".repeat(200);

// Calls build() refuses, each with these words. `only` names the one reader
// that can be given it.
const REFUSALS = [
  [{}, /^Give one video, for example: /],
  [{ video: "" }, /^Give one video, for example: /],
  [{ video: "a/".repeat(2100) + "b.mp4" }, /^video takes a path, and was given \d+ bytes, longer than any file's path: /],
  [{ video: `${"v".repeat(256)}.mp4` }, /^video holds a name of 260 characters, longer than the 255 a disk takes/],
  [{ video: "d.mp4", moments: "m".repeat(300) }, /^--moments holds a name of 300 characters/],
  [{ video: "d.mp4", out: "o/".repeat(2025) }, /^--out takes a folder of at most \d+ bytes, as easysfxkit makes paths up to \d+ bytes longer in it/],
  [{ video: "d.mp4", add: ["12.3"] }, /^--add, item 1, names no sound for its time: give one of click, tap, key, /],
  [{ video: "d.mp4", add: ["1 click", "soon click"] }, /^--add, item 2, takes a time and a sound, such as .* not "soon click"$/],
  [{ video: "d.mp4", add: ["-3 click"] }, /^--add, item 1, takes a time and a sound/],
  [{ video: "d.mp4", add: ["1-2-3 slide"] }, /^--add, item 1, takes a time and a sound/],
  [{ video: "d.mp4", add: ["0"] }, /^--add, item 1, names no sound/],
  [{ video: "d.mp4", add: ["12.3 bang"] }, /^--add, item 1, takes one of click, .* as its sound, not bang$/],
  [{ video: "d.mp4", add: ["12.3 constructor"] }, /as its sound, not constructor$/],
  [{ video: "d.mp4", add: ["12.3 click click"] }, /^--add, item 1, has more than a time and a sound: "12\.3 click click"$/],
  [{ video: "d.mp4", add: ["1-2 click"] }, /^--add, item 1, gives a stretch of time, which only slide and keys take: give click one time$/],
  [{ video: "d.mp4", add: ["2-1 slide"] }, /^--add, item 1, ends its stretch where it starts, or before$/],
  [{ video: "d.mp4", add: ["25f-25f slide"] }, /ends its stretch where it starts, or before$/],
  [{ video: "d.mp4", add: ["3 keys 4"] }, /^--add, item 1, gives keys one time: give the stretch/],
  [{ video: "d.mp4", add: ["3-4 keys"] }, /^--add, item 1, takes how many keys are typed after the word keys, 1 to 999/],
  [{ video: "d.mp4", add: ["3-4 keys 0"] }, /takes how many keys are typed/],
  [{ video: "d.mp4", add: ["3-4 keys 4 5"] }, /takes how many keys are typed/],
  [{ video: "d.mp4", add: ["3-4 keys 21"] }, /^--add, item 1, puts 21 keys in 1 s, and easysfxkit takes at most 20 a second$/],
  [{ video: "d.mp4", add: ["1 click", "601 click"] }, /^--add, item 2, is at 601 s, and easysfxkit takes videos of 10 minutes at most$/],
  [{ video: "d.mp4", add: ["1-9999 slide"] }, /^--add, item 1, is at 9999 s, and easysfxkit takes videos of 10 minutes at most$/],
  [{ video: "d.mp4", add: ["10:01 click"] }, /^--add, item 1, is at 601 s, and easysfxkit takes videos of 10 minutes at most$/],
  [{ video: "d.mp4", add: ["144240f click"] }, /^--add, item 1, is at frame 144240, and easysfxkit takes videos of 10 minutes at most, 240 pictures a second$/],
  [{ video: "d.mp4", add: [`1 ${"click ".repeat(40)}`] }, /^--add, item 1, is 242 characters long, and takes 200 at most: /],
  [{ video: "d.mp4", add: Array(501).fill("1 click") }, /^--add takes at most 500 sounds, and was given 501$/],
  [{ video: "d.mp4", skip: "7; 8" }, /^--skip takes numbers of moments with commas between them.* not "7; 8"$/],
  [{ video: "d.mp4", skip: "0" }, /^--skip takes numbers of moments/],
  [{ video: "d.mp4", skip: "7," }, /^--skip takes numbers of moments.* not ""$/],
  [{ video: "d.mp4", skip: "11.0" }, /^--skip takes numbers of moments/],
  [{ video: "d.mp4", skip: Array(2001).fill("1").join(",") }, /^--skip takes at most 2000 numbers, and was given 2001$/],
  [{ video: "d.mp4", skip: "1".repeat(30000) }, /^--skip takes at most 2000 numbers, and was given 30000 characters$/],
  [{ video: "d.mp4", skip: "7", add: ["7"] }, /^Moment 7 is in --skip and in --add: give it in one of them$/],
  [{ video: "d.mp4", kinds: "clicks, noises" }, /^--kinds takes some of clicks, keys, scrolls, slides, cuts, popups, as a list or with commas between them, or none, not noises$/],
  [{ video: "d.mp4", kinds: "none, clicks" }, /^--kinds takes none alone, or some of /],
  [{ video: "d.mp4", kinds: "none" }, /^--kinds none plays only what --add gives, and there is no --add/],
  [{ video: "d.mp4", kinds: "clicks,".repeat(60) }, /^--kinds takes some of /],
  [{ video: "d.mp4", mouse: "rat" }, /^--mouse takes mouse or tap$/],
  [{ video: "d.mp4", keyboard: LONG }, /^--keyboard takes laptop or mechanical$/],
  [{ video: "d.mp4", level: "13" }, /^--level takes -12 to 12 dB, for example -3$/],
  [{ video: "d.mp4", level: LONG }, /^--level takes -12 to 12 dB/],
  [{ video: "d.mp4", level: "0x1" }, /^--level takes -12 to 12 dB/],
  [{ video: "d.mp4", "keys-level": "-12.5" }, /^--keys-level takes -12 to 12 dB/],
  [{ video: "d.mp4", wat: "x" }, /^Unknown option: --wat; the parameters are video, moments, out, add, skip, kinds, mouse, keyboard, level, keys-level, look, anyway, json$/],
  // What only the parameters can give.
  [{ video: "d.mp4", kinds: ["clicks", "noises"] }, /^--kinds takes some of clicks, .*, or none, not noises$/, "params"],
  [{ video: "d.mp4", kinds: [] }, /^--kinds takes some of clicks, .*, or none, not \[\]$/, "params"],
  [{ video: "d.mp4", kinds: ["clicks", 3] }, /^--kinds takes some of clicks, .*, or none, not 3$/, "params"],
  [{ video: "d.mp4", kinds: ["none", "clicks"] }, /^--kinds takes none alone, or some of /, "params"],
  [{ video: "d.mp4", kinds: 3 }, /^--kinds takes a text or a list of texts, not 3$/, "params"],
  [{ video: "d.mp4", kinds: Array(300).fill("") }, /^--kinds takes some of clicks, .{0,200}$/, "params"],
  [{ video: ["a", "b"] }, /^video takes a file's path, not \["a","b"\]$/, "params"],
  [{ video: "d\0.mp4" }, /^video holds a NUL character/, "params"],
  [{ video: "d.mp4", out: 7 }, /^--out takes a folder's path, not 7$/, "params"],
  [{ video: "d.mp4", out: "" }, /^--out needs a value$/, "params"],
  [{ video: "d.mp4", add: { a: 1 } }, /^--add takes a list of texts, not \{"a":1\}$/, "params"],
  [{ video: "d.mp4", add: [["1 click"]] }, /^--add, item 1, takes a text such as .* not \["1 click"\]$/, "params"],
  [{ video: "d.mp4", add: [1.5] }, /^--add, item 1, takes a text such as .* not 1\.5$/, "params"],
  [{ video: "d.mp4", skip: 11.3 }, /^--skip takes a letter of a run as text, for example "11\.3", as a number would lose a last 0$/, "params"],
  [{ video: "d.mp4", skip: true }, /^--skip takes a text or a whole number, not true$/, "params"],
  [{ video: "d.mp4", level: null }, /^--level takes a text or a finite number, not null$/, "params"],
  [{ video: "d.mp4", look: "yes" }, /^--look takes true for the whole video, or stretches of time with commas between them, such as "12\.3-14, 20-21\.5", not "yes"$/],
  [{ video: "d.mp4", look: 7 }, /^--look takes true or false, or stretches of time such as "12\.3-14", not 7$/, "params"],
  [{ video: "d.mp4", look: {} }, /^--look takes true or false, or stretches of time such as "12\.3-14", not \{\}$/, "params"],
  [{ video: "d.mp4", look: ["1-2", 3] }, /^--look takes true for the whole video, or stretches .*, not 3$/, "params"],
  [{ video: "d.mp4", look: [] }, /^--look takes true for the whole video, or stretches .*, not \[\]$/, "params"],
  [{ video: "d.mp4", look: "" }, /^--look needs a value$/, "params"],
  [{ video: "d.mp4", look: "3-" }, /^--look takes true for the whole video, or stretches .*, not "3-"$/],
  [{ video: "d.mp4", look: "1-2-3" }, /^--look takes .*, not "1-2-3"$/],
  [{ video: "d.mp4", look: "1-2, x-4" }, /^--look takes .*, not "x-4"$/],
  [{ video: "d.mp4", look: "1-2," }, /^--look takes .*, not ""$/],
  [{ video: "d.mp4", look: "2-2" }, /^--look ends a stretch where it starts, or before: "2-2"$/],
  [{ video: "d.mp4", look: "30f-20f" }, /^--look ends a stretch where it starts, or before: "30f-20f"$/],
  [{ video: "d.mp4", look: "1-2, 601" }, /^--look is at 601 s, and easysfxkit takes videos of 10 minutes at most$/],
  [{ video: "d.mp4", look: "11:00-11:30" }, /^--look is at 660 s, and easysfxkit takes videos of 10 minutes at most$/],
  [{ video: "d.mp4", look: "144240f-1" }, /^--look is at frame 144240, and easysfxkit takes videos of 10 minutes at most, 240 pictures a second$/],
  [{ video: "d.mp4", look: Array(13).fill("1-2").join(",") }, /^--look takes at most 12 stretches of time, as it has 48 pictures for all of them, and was given 13: look at the others in a second look$/],
  [{ video: "d.mp4", look: "1-2,".repeat(600) }, /^--look takes at most 12 stretches of time, and was given 2400 characters$/],
  [{ video: "d.mp4", help: true }, /^--help is not an option of the parameters; see easysfxkit --help$/, "params"],
  [{ video: "d.mp4", volume: -6 }, /^Unknown option: --volume; the parameters are video, moments, out, add, skip, kinds, mouse, keyboard, level, keys-level, look, anyway, json$/],
  [{ video: "d.mp4", "--level": 3 }, /^Unknown option: --level; the parameters name each option by its flag without the two dashes$/, "params"],
  [JSON.parse('{"video": "d.mp4", "__proto__": {"look": true}}'), /^Unknown option: --__proto__; the parameters are video, moments, out, add, skip, kinds, mouse, keyboard, level, keys-level, look, anyway, json$/, "params"],
];

// Calls build() takes, each with what it makes of it past the defaults.
const TAKEN = [
  [{ video: "d.mp4" }, {}],
  [{ video: "-d.mp4" }, { video: "-d.mp4" }],
  [{ video: "d.mp4", moments: "steps.json", out: "/abs/out", json: true, look: true, anyway: true }, { moments: "steps.json", out: "/abs/out", json: true, look: true, anyway: true }],
  [{ video: "d.mp4", add: ["12.3 click", "1:05.5 Whoosh-In", "375f pop", "12.3-13.1 slide", "12s slide", "10f-1.5 slide", "12.3-14.1 keys 18", "0 enter", "14"] }, {
    add: [
      { at: 1, from: { seconds: 12.3 }, to: null, word: "click", count: null },
      { at: 2, from: { seconds: 65.5 }, to: null, word: "whoosh-in", count: null },
      { at: 3, from: { frames: 375 }, to: null, word: "pop", count: null },
      { at: 4, from: { seconds: 12.3 }, to: { seconds: 13.1 }, word: "slide", count: null },
      { at: 5, from: { seconds: 12 }, to: null, word: "slide", count: null },
      { at: 6, from: { frames: 10 }, to: { seconds: 1.5 }, word: "slide", count: null },
      { at: 7, from: { seconds: 12.3 }, to: { seconds: 14.1 }, word: "keys", count: 18 },
      { at: 8, from: { seconds: 0 }, to: null, word: "enter", count: null },
      { at: 9, n: 14 },
    ],
  }],
  [{ video: "d.mp4", add: ["1-2 keys 20"], kinds: "none" }, { add: [{ at: 1, from: { seconds: 1 }, to: { seconds: 2 }, word: "keys", count: 20 }], kinds: [] }],
  [{ video: "d.mp4", skip: "7, 21,11.30", add: ["11"] }, { skip: [{ n: 7, letter: null }, { n: 21, letter: null }, { n: 11, letter: 30 }], add: [{ at: 1, n: 11 }] }],
  [{ video: "d.mp4", skip: Array(2000).fill("99999").join(", ") }, { skip: Array(2000).fill({ n: 99999, letter: null }) }],
  [{ video: "d.mp4", kinds: "Clicks, popups,clicks" }, { kinds: ["click", "popup"] }],
  [{ video: "d.mp4", kinds: "none", look: true }, { kinds: [], look: true }],
  [{ video: "d.mp4", kinds: ["Clicks", "popups, clicks"] }, { kinds: ["click", "popup"] }, "params"],
  [{ video: "d.mp4", kinds: ["none"], look: true }, { kinds: [], look: true }, "params"],
  [{ video: "d.mp4", look: "12.3-14, 1:05-1:05.5,300f - 10.5s" }, { look: [{ from: { seconds: 12.3 }, to: { seconds: 14 } }, { from: { seconds: 65 }, to: { seconds: 65.5 } }, { from: { frames: 300 }, to: { seconds: 10.5 } }] }],
  [{ video: "d.mp4", mouse: "TAP", keyboard: "mechanical", level: "-12", "keys-level": "+12" }, { mouse: "tap", keyboard: "mechanical", level: -12, keysLevel: 12 }],
  // Just past ten minutes, as the last picture of a video that is still taken can be,
  // and a stretch that goes on past any video's end.
  [{ video: "d.mp4", look: "600.9, 144239f, 590-9999" }, { look: [{ at: { seconds: 600.9 } }, { at: { frames: 144239 } }, { from: { seconds: 590 }, to: { seconds: 9999 } }] }],
  [{ video: "d.mp4", add: ["600.02 click"] }, { add: [{ at: 1, from: { seconds: 600.02 }, to: null, word: "click", count: null }] }],
  [{ video: "d.mp4", look: "12.3, 300f" }, { look: [{ at: { seconds: 12.3 } }, { at: { frames: 300 } }] }],
  [{ video: "d.mp4", look: ["12.3-14", "3, 4-5"] }, { look: [{ from: { seconds: 12.3 }, to: { seconds: 14 } }, { at: { seconds: 3 } }, { from: { seconds: 4 }, to: { seconds: 5 } }] }, "params"],
  [{ video: "d.mp4", skip: 7, level: 1e-7, "keys-level": -3.5, look: false }, { skip: [{ n: 7, letter: null }], level: 1e-7, keysLevel: -3.5 }, "params"],
  [{ video: "d.mp4", add: "3 tap" }, { add: [{ at: 1, from: { seconds: 3 }, to: null, word: "tap", count: null }] }, "params"],
  [{ video: "d.mp4", add: [14] }, { add: [{ at: 1, n: 14 }] }, "params"],
];
const DEFAULTS = { help: false, version: false, json: false, video: "d.mp4", moments: null, out: null, add: [], skip: [], kinds: null, mouse: null, keyboard: null, level: 0, keysLevel: 0, look: null, anyway: false };

// The command line that gives the same call.
function argvOf({ video, ...params }) {
  const flags = Object.entries(params).flatMap(([name, value]) => (value === true ? [`--${name}`] : value === false ? [] : (Array.isArray(value) ? value : [value]).map((one) => `--${name}=${one}`)));
  return [...flags, ...(video === undefined ? [] : ["--", video])];
}

module.exports = { REFUSALS, TAKEN, DEFAULTS, argvOf };
