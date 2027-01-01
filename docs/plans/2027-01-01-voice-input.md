# Voice input: speak instead of type

Where it stands: built in DeepRead, with its tests, and tried in a desktop browser at computer and phone sizes with the real engine.
Readers see the microphone once a hearing box runs; [Self-hosting](../self-hosting.md#a-hearing-box-for-speaking) says how to set one up.

## Goal

A reader presses a microphone beside a typing box, speaks, and the words appear in the box.
It should work on the oldest phone that reads with DeepRead today, an iPhone 7 on iOS 15.

## The engine: tinyasr

[tinyasr](https://github.com/dkaraush/tinyasr) is a speech-to-text library under Apache-2.0, with one model per language or language group.
It has a browser demo and prebuilt WebAssembly, and no server program.
This plan pins commit `caecfc07cc1ebc5cc13337642ae7641c56455a6d`.

Every DeepRead reading language has a model.

| Language | Model file | Download |
|---|---|---|
| English | `en-ru-uk` | 33 MB |
| Bangla | `bn` | 36 MB |
| Hindi, Urdu | `hi-mr-ur` | 32 MB |
| Arabic | `ar` | 31 MB |
| Spanish | `en-es-it-pt` | 32 MB |
| French | `fr-de` | 32 MB |
| Indonesian | `id-ms` | 31 MB |
| Turkish | `tr-az` | 31 MB |

All of them together are about 260 MB of disk on the server.
The project says a loaded model takes about 120 MB of memory, so all eight at once are about 1 GB.
Every model loads when the service starts, so the first phrase is as fast as any other.
The container gets a memory limit of 2 GB.

The project's own benchmark, on clear read speech, gets 8 to 14 words in 100 wrong in English and 10 to 14 in Bangla.
A real voice in a real room will do worse.
Names, book terms and Bangla mixed with English are untested.

## Where it runs: on your server

The iPhone 7 decides this.
The WebAssembly build needs SIMD, which Safari has from version 16.4, so it cannot run on iOS 15.
A server also means no download on phones, one place to update, and one service your other apps can call.

The cost is that the sound of the reader's voice leaves the phone.
It goes only to your own server, is turned into text, and is never written to disk or to a log.

Running the engine in the browser is a later option for newer phones.
It would be private and work offline, at 31 to 36 MB of download per language.

## Design

```
phone  ->  DeepRead server        ->  voice box: "hear" service
           sign-in and limits          sound in, text out
```

### The service on the voice box

- A small service in its own container, not inside the voice's process.
  The voice's process answers nothing while it reads a sentence, so dictation would wait behind listening.
- The same protection as the voice: HTTPS with a pinned certificate, and a token.
- A second port, which the firewall must open to the DeepRead server only.
  Check how the box is firewalled today before choosing the rule.
  The other way, one front process on the existing port, changes the working voice, so it is not the first choice.

### The DeepRead server

- `POST /api/hear?lang=bn`, for a signed-in reader only.
- The body is one phrase: 16 kHz mono 16-bit sound, at most 15 seconds (about 480 kB).
- A limit on requests per reader, like the voice's.
- The microphone is offered only when the server has a hearing service.

### The browser

- One voice card used by the four boxes where a reader writes: Ask, the margin note, "One thought to keep", and "Why do they belong together?".
  The notebook can use the same card later.
- The language comes from the reader's language and the book's, with a one-tap switch.
  No automatic detection: the project itself says it is not reliable on the first seconds of sound.

## What was measured (1 January 2027)

One thread of the prebuilt WebAssembly in Node, on the Mac and on the voice server while it was busy with other work.
The numbers are seconds of work for one second of speech.

| | Mac | Voice server |
|---|---|---|
| Live words, English | 0.5 | 0.85 |
| Live words, Bangla | 1.2 | 1.2 |
| A whole recording, English | 0.06 | 0.15 |
| A whole recording, Bangla | 0.17 | 0.37 |

- Words that appear one by one while the reader speaks are out: in Bangla the engine falls further behind with every second, and in English one speaker fills a whole processor core.
- So the browser cuts the sound at the speaker's pauses and sends one phrase at a time, and the words land phrase by phrase.
  A phrase of 2.5 seconds took 0.4 to 0.9 seconds of work on the server.
- The prebuilt WebAssembly is fast enough for that, so there is no native build for now.
  A native build is the next step if several readers speak at once and the words come late.
- The whole-recording pass answered nothing for one short Bangla clip that the live pass did hear.
  The service asks the live pass when the first answer is empty.
- Half a second of silence added before and after a phrase gave better words.
  In short Bangla clips it put right several words that were wrong without it.
- Two languages loaded took 300 to 400 MB of memory, Node included.

## Steps

1. Done: the prototype runs with the real engine.
   Still to do there: your own voice in Bangla, and Bangla mixed with English.
2. Done: the speed on the voice server is measured (above).
3. Done: the hearing service, the DeepRead route, the microphone in the four boxes, asking while listening, and explaining back.
4. Build the hearing box's image, start it on the voice server and open its port to the DeepRead server only.
5. Try it on the iPhone 7, in Safari and from the Home Screen.
6. Add the other languages.

Later: the engine in the browser for offline use.

## Not proven yet

- The accuracy with a real voice in Bangla is unknown.
  A synthetic Bangla voice was understood with some wrong letters, and a synthetic English voice without mistakes.
- Bangla mixed with English in one sentence is untried with a real voice.
- The microphone on iOS 15, in the installed app, is untried.
- Several readers speaking at once is only simulated, not tried on the real server.

## Prototype

It is outside this repository, in `~/AI/voice-input-prototype`, with its own README.
It shows one voice card in the four places where a reader writes today: Ask, the note, the thought at the end of a chapter, and the reason for a link.

- One round button without a word sits in the same corner of every box.
  A tap floods the card with the pen's blue; the microphone turns into bars that move with the voice, inside a soft ring, and then the middle bar becomes the stop square, with small bars still moving beside it.
- The voice stands in the card as yellow bars, about as wide as its words will be.
- At each pause the bars fold up and the words rise in their place.
- English and Bangla are both in sight, and one tap changes between them.
- Stop puts the words into the box, where the reader can change them before sending or saving.
- Cancel and Escape leave what was typed before.

## Two more uses, added on 1 January

**Ask while listening.**
The player has the same round button.
A tap stops the voice, the reader asks about the sentence being read, and the question goes to the book when they press Stop.
The answer is an ordinary Ask card on that passage, and it is also read aloud.
Then the book goes on by itself from the beginning of the sentence it was stopped in.
This is the one place where the words are not checked before they are sent, because a listener may not be looking at the screen; the question stays in sight and can be changed.
Since 2 January a question in Bangla is the exception: both test clips came back with misheard words, so it is shown first and sent with **Ask**.
The languages that wait are one list, `LOOKED_OVER` in `src/hear/languages.ts`.

**Explain it back.**
At the end of a chapter the reader tells it in their own words, spoken or typed.
The AI helper answers with what they have, what they left out and what the book says otherwise, each point with its line of the book.
There is no score, and the explanation is not stored on the server.

Order: the hearing box and the four boxes first, then asking while listening, then explaining back.
