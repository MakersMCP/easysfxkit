"use strict";

// How loud an effect is meant to be: under what the video's own sound is, by
// ITU-R BS.1770, where a quiet voice is a voice and the noise of a room is not,
// and turning one of them up a little never makes the effects jump.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { LIB } = require("./helpers");
const { RATE, noise, voice, music, times, made } = require("./helpers-sound");
const { Ear, heardIn, changing, near, aim, loudest } = require(path.join(LIB, "levels"));
const { measure } = require(path.join(LIB, "audio"));

const buffer = (L, R = L) => {
  const x = new Float32Array(2 * L.length);
  for (let i = 0; i < L.length; i++) [x[2 * i], x[2 * i + 1]] = [L[i], R[i]];
  return Buffer.from(x.buffer);
};
// What the levels keep of a sound that comes in pieces of `size` bytes.
function own(L, R = L, size = 65536) {
  const [ear, all] = [new Ear(), buffer(L, R)];
  for (let i = 0; i < all.length; i += size) ear.take(all.subarray(i, i + size));
  return ear.own();
}
const at = (x, lufs) => times(x, 10 ** ((lufs - own(x).loud) / 20));
const speech = voice(20);
const hiss = noise(20);
const click = (x) => aim(own(x), "click", 1e6);

test("the loudness kept from a sound is the meter's, in pieces of any size", async () => {
  for (const [name, L, R] of [["voice", speech, speech], ["music", music(20, 1), times(music(20, 2), 0.5)], ["noise", hiss, noise(20, 6)]]) {
    const { integrated } = await measure([buffer(L, R)]);
    const got = own(L, R);
    assert.ok(Math.abs(got.loud - integrated) < 0.15, `${name}: ${got.loud.toFixed(2)}, the meter says ${integrated}`);
    const pieces = own(L, R, 8 * 777);
    got.bins.forEach((v, i) => assert.ok(Math.abs(v - pieces.bins[i]) <= 1e-12 + 1e-9 * v, `${name}, bin ${i}`));
  }
});

test("a quiet voice is no silence: a click lies 10 dB under it, down to one of -60 LUFS", () => {
  for (const lufs of [-16, -23, -30, -39, -41, -50, -60]) {
    const got = own(at(speech, lufs));
    assert.ok(Math.abs(aim(got, "click", 1e6) - (lufs - 10)) < 0.2, `a voice of ${lufs} LUFS: a click at ${aim(got, "click", 1e6).toFixed(1)}`);
    assert.equal(got.heard, lufs < -40 ? "quiet" : "sound", String(lufs));
  }
  // With the hiss of its microphone 25 dB under it.
  for (const lufs of [-30, -41, -50]) {
    const [v, h] = [at(speech, lufs), at(hiss, lufs - 25)];
    const got = click(v.map((x, i) => x + h[i]));
    assert.ok(Math.abs(got - (lufs - 10)) < 1, `a voice of ${lufs} LUFS over hiss: a click at ${got.toFixed(1)}`);
  }
});

test("the noise of a room counts as silence, and so does no sound at all", () => {
  assert.equal(aim(null, "click", 1), -24);
  const silent = own(new Float32Array(5 * RATE));
  assert.deepEqual([silent.heard, aim(silent, "click", 1)], ["silence", -24]);
  for (const lufs of [-46, -50, -60, -75]) {
    const got = own(at(hiss, lufs));
    assert.equal(got.heard, "noise", String(lufs));
    assert.ok(Math.abs(aim(got, "click", 1e6) + 24) < 1, `noise of ${lufs} LUFS: a click at ${aim(got, "click", 1e6).toFixed(1)}`);
  }
  // As loud as music is, it is something to lie under.
  assert.ok(Math.abs(click(at(hiss, -20)) + 30) < 0.2);
});

test("a sound turned down in steps of 2.5 dB never moves a click by more than that", () => {
  for (const [name, x] of [["voice", speech], ["noise", hiss], ["music", music(20)]]) {
    let last = null;
    for (let lufs = -10; lufs >= -100; lufs -= 2.5) {
      const now = click(at(x, lufs));
      if (last !== null) assert.ok(Math.abs(now - last) <= 2.75, `${name} from ${lufs + 2.5} to ${lufs} LUFS: a click from ${last.toFixed(1)} to ${now.toFixed(1)}`);
      assert.ok(now <= -20 + 0.2 || now <= lufs - 10 + 0.2, `${name} of ${lufs} LUFS: a click at ${now.toFixed(1)}`);
      last = now;
    }
  }
});

// Six recorded voices and five pieces of music, as nothing but how loud they are,
// in whole dB for each 100 ms: all of it first, then each of the seven bands, at
// -20 LUFS. No sound can be made of these numbers. `room` is pink noise.
const BEDS = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/beds.json"), "utf8"));
// What the levels hear of one at `lufs`, with the room `under` dB under it.
function bed(name, lufs, under = Infinity, [from, to] = [0, Infinity]) {
  const [there, room] = [10 ** ((lufs + 20) / 10), 10 ** ((lufs + 20 - under) / 10)];
  const rows = BEDS[name].map((row, r) => row.slice(from, to).map((v, i) => 10 ** (v / 10) * there + 10 ** (BEDS.room[r][i % BEDS.room[r].length] / 10) * room));
  const bins = Float64Array.from({ length: 10 * rows[0].length }, (_, i) => rows[0][Math.floor(i / 10)]);
  return { bins, ...heardIn(bins, changing(rows.slice(1))) };
}

test("a recorded voice in a room's noise and quiet music keep a click about 10 dB under them, turned down to -60 LUFS in steps, and neither is called a steady noise", () => {
  for (const name of Object.keys(BEDS)) {
    if (name === "room") continue;
    for (const under of name.startsWith("voice") ? [Infinity, 25, 20, 15, 10] : [Infinity, 25]) {
      for (let lufs = -16; lufs >= -60; lufs -= 2) {
        const got = bed(name, lufs, under);
        const off = aim(got, "click", 1e6) - (got.loud - 10);
        const said = `${name} of ${lufs} LUFS, noise ${under} dB under it: a click ${(10 - off).toFixed(1)} dB under it`;
        assert.ok(Math.abs(off) < 0.5, said);
        assert.deepEqual([got.steady, got.heard === "noise"], [false, false], said);
      }
    }
  }
});

test("music is heard for music in a piece of 5 s too, and noise of 5 s for noise", () => {
  for (const name of Object.keys(BEDS)) {
    for (let from = 0; from + 50 <= BEDS[name][0].length; from += 10) {
      const got = bed(name, -45, Infinity, [from, from + 50]);
      const off = aim(got, "click", 1e6) - (got.loud - 10);
      const said = `${name} from ${from / 10} s on: a click ${(10 - off).toFixed(1)} dB under it, ${got.over.toFixed(1)} and ${got.moves.toFixed(1)}`;
      if (name === "room") assert.ok(got.steady && got.heard === "noise", said);
      else assert.ok(Math.abs(off) < 1 && !got.steady, said);
    }
  }
});

test("where an effect is set over a sound that is as steady as noise, or nearly as loud, `steady` says so, and where it is not", () => {
  for (let lufs = -16; lufs >= -80; lufs -= 1) {
    for (const got of [bed("room", lufs), own(at(hiss, lufs))]) {
      const under = got.loud - aim(got, "click", 1e6);
      assert.equal(got.steady, under < 6, `noise of ${lufs} LUFS, a click ${under.toFixed(1)} dB under it`);
    }
  }
  assert.equal(own(new Float32Array(RATE)).steady, false);
});

test("a voice that comes up out of a room's noise takes the click over by degrees", () => {
  const room = at(hiss, -55);
  let last = null;
  for (let lufs = -65; lufs <= -20; lufs += 2.5) {
    const v = at(speech, lufs);
    const now = click(room.map((x, i) => x + v[i]));
    if (last !== null) assert.ok(Math.abs(now - last) < 7, `voice of ${lufs} LUFS: a click from ${last.toFixed(1)} to ${now.toFixed(1)}`);
    last = now;
  }
});

test("a sound that fades in from nothing takes the clicks along", () => {
  const x = made(20, (t, i) => music20[i] * Math.min(1, t / 8) ** 2);
  const got = own(x);
  const levels = [0.1, 2, 4, 6, 8, 12, 16].map((time) => aim(got, "click", time));
  // Where next to nothing is heard yet a click lies under the whole, not under that.
  assert.ok(Math.abs(levels[0] - (got.loud - 10)) < 0.1);
  for (const level of levels) assert.ok(level >= got.loud - 10 - 0.1 && level <= got.loud - 4 + 0.1, levels.map((v) => v.toFixed(1)).join(", "));
  assert.ok(levels[6] > levels[0]);
});
const music20 = music(20);

test("where it is louder than the whole a click comes up with it, by 6 dB at most", () => {
  // A passage of 2 s, `more` dB over the rest. At 9 dB it stands 6.7 over the
  // whole; one that leaves the rest far behind is the whole.
  const lift = (more) => {
    const got = own(made(20, (t, i) => hiss[i] * (t > 8 && t < 10 ? 10 ** (more / 20) : 1)));
    return aim(got, "click", 9) - aim(got, "click", 15);
  };
  const small = own(made(20, (t, i) => hiss[i] * (t > 8 && t < 10 ? 10 ** (3 / 20) : 1)));
  assert.ok(Math.abs(aim(small, "click", 9) - (near(small.bins, 9) - 10)) < 0.01);
  assert.ok(lift(3) > 1.5 && lift(3) < 3.1, lift(3).toFixed(2));
  assert.ok(Math.abs(lift(9) - 6) < 0.01, lift(9).toFixed(2));
});

test("keys lie 3 dB under a click, and each a little under the one before, down to 3 dB more", () => {
  const keys = Array.from({ length: 12 }, (_, i) => aim(null, "keys", 1, i));
  assert.deepEqual(keys, [-27, -27.5, -28, -28.5, -29, -29.5, -30, -30, -30, -30, -30, -30]);
  assert.deepEqual(["click", "popup", "slide", "scroll", "cut"].map((kind) => aim(null, kind, 1)), [-24, -24, -27, -27, -27]);
});

test("a sound shorter than the picture is judged by itself, and one in the middle of silence too", () => {
  const whole = own(at(speech, -30));
  const padded = new Float32Array(40 * RATE);
  padded.set(at(speech, -30), 10 * RATE);
  const got = own(padded);
  assert.ok(Math.abs(got.loud - whole.loud) < 0.3 && Math.abs(got.counts - whole.counts) < 0.3, `${got.counts} and ${whole.counts}`);
  // Noise with silence at both ends is still noise alone.
  const short = new Float32Array(20 * RATE);
  short.set(at(hiss, -55).subarray(0, 8 * RATE), 3 * RATE);
  assert.equal(own(short).heard, "noise");
});

test("very short sounds have a loudness as well", () => {
  for (const seconds of [0.001, 0.009, 0.05, 0.3, 0.5]) {
    const got = own(times(noise(seconds), 0.3));
    assert.ok(got.loud > -40 && got.loud < -10 && got.counts <= -14, `${seconds} s: ${got.loud}`);
    assert.ok(Number.isFinite(aim(got, "click", 0)) && Number.isFinite(aim(got, "click", 100)));
  }
  assert.equal(own(new Float32Array(0)).heard, "silence");
});

test("the loudest 100 ms of a sound are what a longer meter would miss", () => {
  // A sine of 1 kHz at half of full scale in both ears is at -6 LUFS: the
  // weighting gives it back the 0.69 dB, and two ears are 3 dB over one.
  const tone = made(1, (t) => 0.5 * Math.sin(2 * Math.PI * 1000 * t));
  assert.ok(Math.abs(loudest([tone, tone]) + 6) < 0.1, loudest([tone, tone]).toFixed(2));
  const short = made(0.05, (t) => 0.5 * Math.sin(2 * Math.PI * 1000 * t));
  assert.ok(Math.abs(loudest([short, short]) + 9) < 0.2, loudest([short, short]).toFixed(2));
});
