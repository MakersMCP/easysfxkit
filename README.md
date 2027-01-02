<img src=".github/assets/icon.svg" alt="" width="72" height="72">

# easysfxkit

Put clicks, keys and other small sounds on the exact moments of a finished demo video. easysfxkit makes every sound itself, in code, lays it under the sound the video already has, and copies the picture as it is.

```json
{"video": "demo.mp4", "add": ["3.2 click", "4.1-5.6 keys 14", "6 enter"]}
```

```bash
npx easysfxkit@latest --params-once job.json
```

The parameters go as one JSON object in a file, here job.json, which `--params-once` reads and, once easysfxkit takes the parameters, removes before any other work. A file it refuses stays as it was, and the refusal says so. That way your file names and numbers stay off the command line that starts easysfxkit, where other users of the machine can read them and a shell would act on them. The absolute paths of your files and of the output folder can still stand on the command lines of the ffmpeg it runs, which takes files by their paths. An assistant writes that file with its own file tool and never types a value from you, a page or a file into a shell. Each option is the member named by its flag without the two dashes, as `anyway` for `--anyway`, and `video` is the video. People typing their own file names can give the same as flags, as [Use it from the command line](#use-it-from-the-command-line) shows.

Putting such sounds under a finished video by hand means finding the frame of each click, dropping a sound on it, turning it down until it lies under the music, and doing all of it again when the cut changes. easysfxkit takes the list of moments, puts a sound on each to within a fraction of a frame, sets how loud it is by what is heard at that place, and draws a sheet with a card for each moment, so that a wrong one is seen before anyone listens.

easysfxkit is one of the kits of [MakersMCP](https://github.com/MakersMCP/makersmcp), one MCP server that brings them all to your agent. MakersMCP is also hosted at `https://mcp.makersmcp.com/v1`, where easysfxkit's tools, `add_sound_effects` and `plan_sound_effects`, run on makersmcp.com with nothing to install. Add that address to your AI app as a remote MCP server, which some apps call a custom connector. The first time, the app opens the MakersMCP sign-in in your browser: sign in with Google, GitHub or a code by email and allow the app, and if you are new, the same steps make your free account. There the tools take no paths on your computer: give them the video, and a `moments.json` or `steps.json` where you have one, as a link or as a file an earlier job made, and they hand back links to the files they make, which anyone with the link can download for a limited time after the job ends, so save what you need right away. On makersmcp.com it runs on Ubuntu 24.04 with FFmpeg 9.0.2. The hosted MakersMCP has a Free plan and Pro, a paid plan with higher limits, and [makersmcp.com/setup](https://makersmcp.com/setup/) says which apps can sign in and what a free account gives. On your own machine easysfxkit stays free and open source, with no account and no key, as below.

## Where the moments come from

This version does not find moments by itself. It is told where they are, in one of these ways:

- `add`, a list of texts with a time and a sound each, as above.
- The `steps.json` that [easyscreenshotkit](https://github.com/MakersMCP/easyscreenshotkit) writes beside its demo video. Leave it beside the video and it is read without being asked for. It is taken for this video when the size, the frame rate and the number of pictures agree, and a note says so when they do not.
- `moments`, a file: the `moments.json` of an earlier run, or a `steps.json` that lies somewhere else.

A call can have both a list and `add`. Where nobody knows the times, `look` shows them.

`steps.json` says when each click was pressed, but not when each letter was typed. So typing is listed with its number and stays silent, and a note says how to switch it on: give the stretch in which the picture shows the letters, as `"52-53.4 keys 15"`, or the number of the moment, which spreads them over all of it. It has no time for a key pressed by itself either, such as Enter, so that key sits where its step starts, which is about right and not to the frame; a note says that too.

The sounds are `click`, `tap`, `key`, `space`, `enter`, `keys`, `whoosh-in`, `slide` and `pop`. A time is seconds from the video's first picture, `12.3` or `1:05.5`, or a frame at the video's own rate, `375f`. A recording can leave out frames that show nothing new; they count all the same, so `375f` at 30 a second is 12.5 s in every video with that rate. `slide` takes a stretch of time too, and `keys` needs one, with how many keys are typed in it, at most 20 a second. easysfxkit spreads them unevenly over the stretch, the first at its start and the last at its end.

No sound, file or message of easysfxkit tells which letter was typed. The picture still shows what it shows.

## See when things happen

```json
{"video": "demo.mp4", "look": true}
```

This writes no video. It writes `look-1.png` to `look-4.png` into `easysfxkit-demo.look`: 48 pictures at most, 12 on a page, spread over the whole video. Under each stands its time, and that time given to `add` lands on that very picture. A strip over them shows how much of the picture changes from each picture to the next.

Stretches of time show those alone:

```json
{"video": "demo.mp4", "look": "41.2-41.7, 48.6-49.1"}
```

They show every picture while there are 48 or fewer. A stretch has the pictures at both its ends, so at 30 a second that is sure for 1.3 seconds together, in five stretches at the most. Otherwise the changes named below are shown first, and others between them. A call takes twelve stretches at the most, as one text or a list of them, and a single time stands for 0.3 seconds before it to 0.2 seconds after it. Where a picture differs from the one before it, the part that changed the most has a red frame and is shown larger in a corner, so that a button that turns a shade darker and a single typed letter can be seen.

The run also prints the times at which much more of the picture changes at once, ten times as much or more, than in any picture of the 0.2 seconds before, 40 at most, those where the most changes. They are red under their pictures and on the strip. It says what they are: changes of the picture. Each may be a click, a key, a cut, an animation or a pointer that starts to move. None goes into a list. A press can lie up to 0.3 seconds before such a change, where a button turns a shade darker first and the page changes when it is let go, and one that follows the pointer at once is often not among them.

With moments, as from `add` or a `steps.json`, `"look": true` writes their list, the sheet and SOUNDS.md instead, to be looked at before a video is made.

## Requirements

- Node.js 22 or newer.
- ffmpeg 4.4 or newer, Ubuntu 22.04's 4.4.2 included. easysfxkit does not use ffprobe, and it needs no video encoder, as the picture is copied. A video that comes back as a WebM needs ffmpeg's Opus encoder, libopus; an ffmpeg without it is told before any work, with the command that makes an MP4 copy. Set `FFMPEG_PATH` to use another build, as its whole path or a name on your PATH. easysfxkit looks for ffmpeg in the whole folders of PATH only, never in an empty entry of it, `.` or any other relative one.
- Linux, where it is tested with Node.js 22 and 24: on Ubuntu 22.04 with its ffmpeg 4.4.2, on Ubuntu 24.04 with its ffmpeg 6.1 and on GitHub's ubuntu-latest runner, on every push and before every release. This release has also run on Ubuntu 26.04 with ffmpeg 8.0 and 9.0. It is written for macOS and Windows as well: 0.1.1, as npm gives it, ran once on macOS 15 (arm64) and once on Windows Server 2025, on 2026-12-23.
- Room on the disk. A ten minute video of 80 MB needed 0.5 GB while it ran and left 0.2 GB of files, of which `effects.wav` takes 11.5 MB a minute. The files of the run before stay until the new ones are in place, so there has to be room for both.
- Memory: that video, 1920 by 1068 with music and 690 sounds, took 0.55 GB at most, node and ffmpeg together, and 43 seconds on a desktop. A look at a whole ten minute video of that size took 0.27 GB and 62 seconds, or 88 where the file has one key frame, as it is read twice: for what changes, then for the pictures.
- No network, no browser, no API key and no npm dependency. easysfxkit reads files on your disk, and nothing leaves your machine.

## What you get

```
easysfxkit-demo/
  video.mp4      the picture as it was, with the effects under its sound (video.webm for a WebM)
  effects.wav    the effects alone, 48 kHz, 16 bit, stereo
  sheet-1.png    a strip of time with every moment, and a card for each one that sounds or waits
                 for its times or a yes
  SOUNDS.md      what was laid where, how loud, what stayed silent and why
  moments.json   the list of moments, to give again as moments
```

- The picture is copied, never encoded again: the video has the same pictures at the same distances, and starts with the first of them. A video that was turned on a phone stays turned.
- VP8, and VP9 or AV1 from a WebM or a Matroska file, come back as `video.webm` with Opus. Every other picture comes back as `video.mp4` with AAC. Where some players do not take that picture in an MP4, as QuickTime Player does not open VP9 and Windows' own player shows no H.264 in 4:4:4, a note names them and, but for a picture in HDR or with transparent parts, gives the command of a copy that plays there. Of HEVC, which phones film in, nothing is said, though Chrome and Windows show it only where the computer has a decoder for it.
- A silent recording of a screen in WebM or Matroska, as a browser makes it, can say how long its last picture stands by the file's length alone: the video then runs to there, and a sound can lie on that last screen.
- The sound is encoded once more, at 256 kb/s, as the effects are in it now. Its loudness is not touched, but a sound that was on one side alone is on both now, which a meter reads as 3 LUFS more. A mono sound becomes two equal sides.
- A video with more than one sound track gives the new one all of them that a player plays together, as one, each as loud beside the others as in the video. A Mac's recorder can write the computer's sound on one track and the microphone on another. A note says which tracks the new video has, and of several how loud each is; `sound-tracks`, as `2` or `"1,2"`, takes the ones you name. Where the tracks go over -1 dBTP together, all of them are turned down by the same few dB, and a note says by how many.
- The video's title, place and other tags, its chapters, its timecode and its subtitles are left out. The new file carries one comment, which says that easysfxkit made it and names no file.
- A card shows the picture at its moment, the one just before and the one just after, with the part that changed enlarged where one is found. There are eight cards on a sheet and twelve sheets at most; SOUNDS.md lists every moment.
- A look writes `look-1.png` and on, or the sheet, with SOUNDS.md and `moments.json`, in `easysfxkit-demo.look`.

## What sounds

Of a `steps.json`, the clicks and the keys sound. Its scrolls and its page changes, which are cuts here, are listed and stay silent unless `kinds` asks for them, as `["clicks", "keys", "scrolls", "cuts"]`. The kinds are `clicks`, `keys`, `scrolls`, `slides`, `cuts` and `popups`, and a list that has been changed or added to can hold any of them. A cut less than 0.35 s after a click that sounds stays silent even then, as the two are one event; its number in `add` plays it. What `add` brings sounds whatever `kinds` says, and `"kinds": "none"` leaves `add` alone.

Each effect lies about 10 dB under what is heard where it lands: the video's sound around that moment, or the video's sound as a whole where that is louder. A passage counts for at most 6 dB more than the whole, so a shout does not pull a click up with it. Keys, slides, scrolls and cuts lie 3 dB lower than clicks and pops, and the keys of one run sink by up to 3 dB more. Where the video has no sound, a click comes out at about -24 LUFS in its loudest tenth of a second. Faint noise as steady as that of a room counts the more as silence the fainter it is. A quiet voice and quiet music do not, also with noise under them: the effects stay under them, and a note says that the video is very quiet.

What tells music and a voice from noise is that they change, as a whole or within the low, middle and high of the sound. A quiet hum or one long held note does not, so easysfxkit takes it for noise and may lay the effects over it. A note says so with the loudness it measured, and a lower `level` brings them under it.

The finished sound is held under -1 dBTP, and only the effects give way for that; SOUNDS.md has how much each one did. A video whose own sound peaks higher by itself stays as it is.

`level` turns every effect up or down, and `keys-level` the keys on top of that, by -12 to 12 dB. `mouse` is `mouse` or `tap`, the sound of a finger on a phone, for the clicks of a list and of `add` alike; `tap` in `add` is a finger whatever `mouse` says. `keyboard` is `laptop` or `mechanical`. A click from a `steps.json` leans a little to the side of the picture it was made on.

## Change it

Every moment has a number, on the sheet and in SOUNDS.md. A run ends with the call that goes on from its own list, here with a moment taken away and a click brought:

```json
{"video": "demo.mp4", "moments": "easysfxkit-demo/moments.json", "skip": "4", "add": ["12.3 click"]}
```

- `skip` keeps moments silent by their numbers, `"7, 21"`, or one key of a run, `"11.3"`. The numbers are those of all moments, the silent ones too, so moment 3 is not always the third click.
- A number alone in `add`, `"14"`, plays a moment of the list that is silent.
- A sound in `add` within a tenth of a second of a moment of the list of the same kind takes that moment's place, so that the two do not sound twice, and a note says so. Letters lie closer together than that, so a single `key`, `space` or `enter` takes the place of one key alone, the one within 0.02 seconds of it, and is one key more where there is none.
- `moments.json` can be changed by hand too. A moment needs an `n`, a `kind` and a `time`; the time counts, and its `frame` is there to be read. A run of keys is moved by the times of its keys.

A run that goes on from such a list writes to the next free folder, `easysfxkit-demo-2`, so both versions stay to be compared. The same call gives the same files again with the same ffmpeg; only in the head of a WebM does ffmpeg write a few numbers of chance.

## When it asks

easysfxkit stops with a question, and exit code 2, where the answer is yours:

- It was given no moments: no `add`, no `moments` and no `steps.json` beside the video.
- None of the moments would sound. It says what there is and why it is silent, with calls that would go on.
- The video seems to have clicks or keys in its sound already. It asks you to listen at a time it names. If they are heard, leave the video as it is; `anyway` lays the effects on top of them.

With `look` the last two are notes and the look goes on, and a call without moments shows the video.

## What a failed run leaves

A run makes its files in a hidden `.easysfxkit-part-` folder, inside the out folder or next to it when the out folder is not there yet, and puts them in place only once it has ended well. A run that fails, is refused or is stopped with Ctrl-C or a signal leaves the out folder as it was: the earlier run's files stay and nothing is added.

A run that ends well replaces the earlier run's files in its folder and removes those it does not make again, and says which. The earlier run's files are the ones its `moments.json` lists, while they are as it wrote them: `moments.json` records the size and the SHA-256 of each. Any other file under one of easysfxkit's names is taken for yours, and a run that could write over it is refused before any work; so is one whose video or list is a file it would replace. A file you changed is no longer the earlier run's.

An `out` that is a link is refused before any work, and so is one whose way goes through a link that leads out of the folder easysfxkit runs in or out of the folder of a file you gave it, as a project or an archive can bring such a link. Give the folder by its real path. A video or a list that another program writes over while the run works fails the run, by its name.

A run killed outright (`kill -9`, or the system when memory runs out) cannot tidy up, and its hidden folder stays. A later run that ends well in the same place removes it once the killed run is gone and nothing in it has changed for 15 minutes. A run killed in the moment it moved its files in is undone by the next run there, which puts the earlier files back first.

## Use it with your agent

easysfxkit is made as an [Agent Skill](https://agentskills.io). This installs it for Claude Code, Codex, Cursor and the other agents the [`skills`](https://github.com/vercel-labs/skills) CLI supports:

```bash
npx skills add MakersMCP/easysfxkit
```

In Claude Code it can be a plugin instead:

```
/plugin marketplace add MakersMCP/easysfxkit
/plugin install easysfxkit@easysfxkit
```

In Pi it is one package:

```bash
pi install npm:easysfxkit
```

In DeepSeek Harness it is a plugin of a profile, here of `web`:

```bash
dsh plugin --profile web add easysfxkit
```

Then ask as usual:

> Put click sounds on demo.mp4, at 3.2 and 7.8 seconds, and typing from 9 to 11

The skill carries its own script, so it installs nothing else and needs no API key. It has your agent write each run's options into a new file with its own file tool and run the script with `--params-once`, as above, so no name or number of yours stands in a command your agent types.

## Use it from the command line

```
Usage: easysfxkit <video> --add "<time> <sound>" [options]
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
ffmpeg's whole path, or to its name on PATH, to pick it.
```

Some runs, with flags as a person types them:

```bash
npx easysfxkit@latest demo.mp4
npx easysfxkit@latest demo.mp4 --add "3.2 click" --add "4.1-5.6 keys 14" --add "6 enter"
npx easysfxkit@latest demo.mp4 --moments easysfxkit-demo/moments.json --skip 4
npx easysfxkit@latest demo.mp4 --kinds clicks,keys,cuts --level -3
npx easysfxkit@latest demo.mp4 --look
npx easysfxkit@latest demo.mp4 --look "41.2-41.7, 48.6-49.1"
```

The first and the fourth need a `steps.json` beside the video.

In the parameters `add` is a list of texts, numbers may be numbers or text, `sound-tracks` may be a list of numbers too, `anyway` and `json` are true or false, and `look` is true, false or stretches of time. `"add": [14]` is the moment with that number. A member easysfxkit does not know is refused, and so is a value its option does not take, each with exit code 2 and one line that says what it takes. A file that cannot be read or a disk that is full ends the run with exit code 1. `--params <file>` reads the parameters from a file it keeps, and `--params -` from stdin.

The video is read as what it holds, never by its name: MP4, M4V, MOV, 3GP, WebM, Matroska, IVF, AVI, FLV, MPEG-TS, MPEG-PS and MXF. H.264 and HEVC lie in an MPEG-TS, and at times in an AVI or an MXF, in another form than in an MP4: ffmpeg brings them into it as it copies them, and the finished picture is held against such a copy. An address, a playlist, a named pipe and a device are refused.

## How it works

1. Reads the video's packets with ffmpeg: the time of every picture, the frame rate and whether it holds steady, the size, and what sound it has.
2. Reads the list, and makes of it and of `kinds`, `skip` and `add` the moments that sound and the ones that stay silent, each with the reason.
3. Decodes the video's sound, of several tracks the ones that play together as one, and measures how loud it is, as a whole and around each moment, by ITU-R BS.1770, and how much it changes, which tells music and a voice from noise.
4. Makes each sound in code, from short knocks, tones that ring out and noise, with small differences from one click or key to the next that depend on its moment alone, so that the same list gives the same sounds.
5. Lays each sound so that its knock is on the time of its moment, holds the sum under the ceiling by turning effects down, encodes it, and measures the encoded file. Where the encoder pushed a peak over the ceiling it goes again, four times at most.
6. Puts the new sound beside the copied picture, reads the finished file back, draws the sheet and writes the list.

## Limits

- It does not find moments by itself. A video without a `steps.json` needs the times from you, or from your agent, who can see them with `look`.
- A look measures changes in grey pictures of 320 points on their longer side. A change of color alone, with the same brightness, and one smaller than about a letter of a full HD recording can be missing from the strip and from the times it prints. Over a background that keeps moving a press is not among those times either, and the red frame follows the background.
- Nobody has judged your video's sound when a run ends. Play it on a laptop and on a phone before it goes out.
- 1 second to 10 minutes of video, up to 500 texts in `add`, 5,000 sounds, and ten minutes of slides and scrolls that sound, all of them together.
- A picture of 6144 by 3456 at most, or as many pixels in another form, and in all as many pixels as ten minutes of 3840 by 2160 at 30 a second have: five minutes at 60. A larger video is refused before any work, with the ffmpeg command that makes a smaller copy.
- It does not see whether something happens on the screen at a time you give. The sheet is there for that.
- Keys spread over a stretch are a guess at a rhythm and do not follow the letters on the screen one by one. For that, give each its own `key` and time.
- Whether a video has clicks in its sound already is a guess from how suddenly its sound rises at the moments, and it needs three moments that sound or more. It can miss them, in loud music or where they come very evenly, and it can ask where there are none.
- Which sound tracks play together an MP4 or a MOV says itself: those that are on, but of several that stand for one another, as OBS writes them, the first alone. Another kind of file is not asked, so of a WebM, a Matroska file or an MPEG-TS the new video has the first track, also where the file marks another one as the one to play, and `sound-tracks` takes others. Tracks are added as they are: a voice too quiet beside the computer's sound stays too quiet. More than two channels are brought to two.
- A sound on one side alone, as a microphone on one input of an audio interface is recorded, is on both in the new video, and so is one whose two sides take each other away on a phone's one speaker, as a cable wired the other way round gives them. A side counts as empty where it is 20 dB or more under the other, and a note says so. The effects keep their own places.
- A video whose frame rate does not hold steady takes times in seconds and not in frames.
- A picture that neither an MP4 nor a WebM holds as it is, such as ProRes, or that of most WMV, DV, old FLV and old 3GP files, is refused, and the refusal gives the ffmpeg command that makes a copy that works. So is an AVI that stores its pictures in another order than they are shown in, as one with B-frames does: an AVI does not say when each is shown, so a copy would play them out of order.
- A video easysfxkit made is refused, as its effects are in its sound already: give the video it was made from.
- The sounds are the ones it makes. It takes no sound files of yours and has no music.

## See also

- [easyscreenshotkit](https://github.com/MakersMCP/easyscreenshotkit) records a demo video of a website, with the `steps.json` easysfxkit reads.
- [voiceoverfit](https://github.com/MakersMCP/voiceoverfit) fits a voice to a video, each line on its step or scene.
- [musicfit](https://github.com/MakersMCP/musicfit) fits a music track to a video cut and lays it under a voice.
- [launch-film](https://github.com/MakersMCP/launch-film) turns a site into a short launch film, with sounds of its own.

## License

MIT
