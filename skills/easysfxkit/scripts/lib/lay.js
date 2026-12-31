"use strict";

// The sounds laid under what the video has, coded, put beside the copied
// picture and read back.

const fs = require("node:fs");
const { RATE, encodeWav, measureFile } = require("./audio");
const { VIDEOS } = require("./out");
const { MADE } = require("./sounds");
const { aim } = require("./levels");
const { slides, lasts } = require("./moments");
const { samplesOf } = require("./mix");
const { inThread } = require("./thread");
const { SOUND, encode, mux } = require("./video");
const { look } = require("./check");
const { copiedWords } = require("./players");

// The most a sample of the sum may be, dBTP, and how many times the sound is
// coded at most to stay under it.
const CEILING = -1;
const ENCODES = 4;
// The ceiling is never lowered by more than this, dB, for what the coder adds: a
// peak that is still there then is not the effects', and they would go for
// nothing.
const LOWERED = 6;
// How far to the side a sound leans whose moment is at the picture's edge.
const LEAN = 0.3;
const PLAYS = { slide: "slide", "whoosh-in": "whoosh-in", pop: "pop" };
const round = (x, digits) => Number(x.toFixed(digits));

// Every sound of the moments that play, in the order they are heard: what
// make() is asked for, the time it belongs to, and which mark of it lands there.
function soundsOf(moments) {
  const out = [];
  for (const m of moments) {
    if (!m.play) continue;
    const side = Math.max(-1, Math.min(1, m.side || 0)) * LEAN;
    if (m.kind === "keys") {
      m.keys.forEach((key, i) => {
        if (key.play) out.push({ n: m.n, letter: i + 1, kind: m.kind, sound: m.sound, name: `${m.sound}-${key.key}`, seed: key.seed, side, time: key.time, on: null, place: i });
      });
      continue;
    }
    // A press lands on its first knock. Where only the page's answer to it was
    // seen, the button coming up again lands on that.
    const on = m.sound === "click" && m.by === "answer" ? "up" : null;
    const seconds = slides(m) ? lasts(m) : undefined;
    out.push({ n: m.n, letter: null, kind: m.kind, sound: m.sound, name: PLAYS[m.sound] || m.sound, seed: m.seed, side, seconds, time: m.time, on, place: 0 });
  }
  return out.sort((a, b) => a.time - b.time || a.n - b.n || a.letter - b.letter);
}

// Lays the sounds of `moments` under the video's own (`track`, see track.js, or
// null) and writes the video and effects.wav into the run's folder. Gives a Laid
// (see the contract).
async function lay(info, track, moments, { level, keysLevel }, run) {
  const sounds = soundsOf(moments).map((s) => {
    const lufs = aim(track && track.own, s.kind, s.time, s.place) + level + (s.kind === "keys" ? keysLevel : 0);
    return { ...s, lufs, gain: 10 ** ((lufs - MADE) / 20) };
  });
  const old = track && track.pairs ? track.file : null;
  const length = Math.max(Math.round(info.seconds * RATE), track ? track.pairs : 0);
  const [takes, effects] = [run.scratch("takes.f32"), run.scratch("effects.f32")];
  const placed = await inThread("mix", "takeAll", [sounds.map(({ name, seed, side, seconds, time, on }) => ({ name, seed, side, seconds, time, on })), takes]);
  fs.writeFileSync(effects, "", { flag: "wx" });

  const { name: coded, format } = SOUND[info.container];
  let most = CEILING;
  let alone = null;
  let ceiling = CEILING;
  let encodes = 0;
  let sound;
  let after;
  let gave;
  for (;;) {
    encodes++;
    gave = await inThread("mix", "placeAll", [{ old, takes, effects, length, ceiling: 10 ** (ceiling / 20), sounds: placed.map((p, i) => ({ ...p, gain: sounds[i].gain })) }]);
    sound = run.scratch(coded(`sound-${encodes}`));
    await encode(samplesOf(old ? [old, effects] : [effects], length), sound);
    after = await measureFile(sound, format);
    if (after.truePeak <= most) break;
    // An old sound may come over the ceiling by itself once it is coded again.
    // It stays as it is, and then the finished one may reach what it reaches
    // alone: held to less, the effects would give way for nothing.
    if (old && alone === null) {
      const file = run.scratch(coded("old"));
      await encode(samplesOf([old], length), file);
      alone = (await measureFile(file, format)).truePeak;
      most = Math.max(most, alone);
      fs.unlinkSync(file);
      if (after.truePeak <= most) break;
    }
    if (encodes === ENCODES) break;
    fs.unlinkSync(sound);
    ceiling = Math.max(CEILING - LOWERED, ceiling - (after.truePeak - most + 0.5));
  }
  fs.unlinkSync(takes);

  const file = VIDEOS[info.container];
  await mux(info, sound, run.file(file));
  await encodeWav(samplesOf([effects], length), run.file("effects.wav"));
  const seen = await look(run.file(file), info, { old, effects, length, sounds: sounds.map(({ time, kind }) => ({ time, kind })) });
  if (Math.abs(seen.peak - after.truePeak) > 0.15) throw new Error(`The ${file} this run wrote peaks at ${seen.peak} dBTP, and its sound at ${after.truePeak} before it was put beside the picture, so it was not put in place`);
  for (const one of [sound, effects]) fs.unlinkSync(one);

  const notes = [];
  if (info.subtitles) notes.push(`The video's subtitles are not in the new one`);
  // A WebM comes back as the WebM it was, and plays where that did.
  const copied = info.container === "mp4" && copiedWords(file, { ...info, even: info.steady, until: info.steady && info.stands === null ? 0 : length / RATE }).replace(/\.$/, "");
  if (copied) notes.push(copied);
  if (info.stands !== null) notes.push(`The video's last picture comes at ${info.stands.toFixed(2)} s and stands to its end at ${info.seconds.toFixed(2)} s, and only the length the file states says so`);
  for (const alone of [false, true]) {
    const back = gave.filter((one) => one.held > 1 && one.alone === alone).map((one) => one.held);
    if (back.length) notes.push(`${back.length === 1 ? "One sound was" : `${back.length} sounds were`} held back by more than 1 dB, up to ${back.reduce((a, b) => Math.max(a, b), 0).toFixed(1)} dB, as ${alone ? `the effects by themselves are too loud there for ${CEILING} dBTP: a lower level lets them through whole` : `the video's own sound leaves no room for more under ${CEILING} dBTP`}`);
  }
  if (seen.peak > most) notes.push(`The finished sound still peaks at ${seen.peak} dBTP after ${ENCODES} encodes, over the ${most} it is held to`);
  return {
    file,
    before: track && { lufs: track.lufs, peak: track.peak, heard: track.heard, moved: track.moved },
    after: { lufs: seen.lufs, peak: seen.peak },
    encodes,
    notes,
    sounds: sounds.map(({ n, letter, kind, sound: played, time }, i) => ({ n, letter, kind, sound: played, time, lufs: round(gave[i].loud, 1), held: round(gave[i].held, 1) })),
  };
}

module.exports = { lay, soundsOf, CEILING };
