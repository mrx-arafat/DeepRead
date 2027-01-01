<div align="center">

# DeepRead

**Your own reading library for hard books in English, with an AI tutor beside every page.**

Tap a word for its meaning in your own language.
Select a passage and get it explained in simple words.
Listen to the book read aloud, in a natural voice if you like.
Come back to the exact line you left, on any device.
Share a book with the people you read with, and each of you keeps your own place and notes.
Your books stay on your computer, and AI help comes from your own Claude Code or Codex, or from an API key you choose.

[![License: MIT](https://img.shields.io/badge/license-MIT-1d3bb8)](LICENSE)
[![Node.js 24+](https://img.shields.io/badge/node-24%2B-1d3bb8)](https://nodejs.org)
[![macOS, Linux, Windows (WSL)](https://img.shields.io/badge/runs%20on-macOS%20%C2%B7%20Linux%20%C2%B7%20Windows%20(WSL)-1d3bb8)](#install-in-one-line)

[Install](#install-in-one-line) · [AI helpers](#ai-helpers) · [How to use it](#how-to-use-deepread) · [Read together](#read-together-profiles-and-sharing) · [Host it on a server](docs/self-hosting.md) · [Troubleshooting](#troubleshooting) · [How it works](#how-it-works)

<table><tr><td><img src="docs/images/explain.webp" alt="DeepRead explaining a selected passage in the margin: In simple words, In context and Deeper meaning, with Save to notebook, Go deeper, Go deeper with ChatGPT and Show less under the answer" width="900"></td></tr></table>

</div>

## Why

Reading a difficult book in a second language usually goes like this.
You hit a sentence you do not understand.
You copy it, switch to a chat window, and ask for an explanation.
A word in the answer is hard too, so you ask for a translation.
By the time you come back, you have lost your place and your focus.

DeepRead keeps all of that inside the book.
The explanation appears beside the paragraph you are reading, and you keep going.

## What you can do

| You want to | DeepRead gives you |
| --- | --- |
| Know a word | A card in your language with a simple English meaning and an example, chosen for the sentence you are in ([Tap a word](#4-tap-a-word)) |
| Understand a passage | The passage in simple words, in context, with its deeper meaning and hard words, pinned beside the paragraph like a teacher's note ([Explain a passage](#5-explain-a-passage)) |
| Ask what you really want to know | An answer to your own question, in your language, with the lines of the book it comes from one tap away, and nothing from the pages you have not read ([Ask the book](#6-ask-the-book)) |
| Say it instead of typing | On a server with a hearing box, speak your question or your note and see it become words, in English or Bangla ([Speak instead of typing](#speak-instead-of-typing)) |
| Find out what you hold of a chapter | **Explain it back**: tell the chapter in your own words, spoken or typed, and see what you have, what you left out and where the book says otherwise, each with its line of the book and no score ([Before and after a chapter](#7-before-and-after-a-chapter)) |
| Keep the words you learn | **My words**: a dictionary of your own, made from the words you chose to keep, each with the line you met it in and the way back to its page ([Keep a word](#keep-a-word)) |
| Bring your books together | **Connect**: two lines that belong together, from one book or two, with your own words for why ([Connect two lines](#connect-two-lines)) |
| Listen instead of read | The book read aloud with the sentence and word marked, in your browser's voice or an optional natural voice that works offline ([Listen](#8-listen), [A more natural voice](#9-a-more-natural-voice)) |
| Ask while you listen | Stop the voice with one tap, ask about the sentence by voice, hear the answer, and the book reads on from where it stopped ([Listen](#8-listen)) |
| Practise reading faster | A pace mark, a skim view and a flash view at the speed you set, with three questions after a run to show what stayed ([Read faster](#10-read-faster)) |
| Never lose your place | Every book opens on the line you stopped at, on any device, and the shelf shows how far you are ([Your library](#2-your-library)) |
| Read with other people | A profile for each reader, and books you can share with them, read only, each with their own place and notes ([Read together](#read-together-profiles-and-sharing)) |
| Read the way you like | Light, sepia or dark, two fonts, text size, margins, and scrolling or pages ([Make it yours](#12-make-it-yours)) |
| Keep it your own | Your books on your computer or in your own Cloudflare R2 bucket, and AI help from your own Claude Code or Codex, or an API key ([AI helpers](#ai-helpers), [Cloudflare R2](#keep-your-books-in-cloudflare-r2)) |

It suits one person on one computer.
If a family, a class or a book club reads on the same DeepRead, turn on profiles: everyone gets a library of their own, and anyone can share a book with the others.

## Install in one line

You do not need to install anything first.

1. Open the Terminal app.
   On a Mac, press Command and Space together, type `Terminal`, and press Return.
   On Windows, open **On Windows** just below and follow it instead.
2. Copy this line, paste it into the Terminal window, and press Return:

   ```bash
   curl -fsSL https://raw.githubusercontent.com/mrx-arafat/DeepRead/main/scripts/install.sh | bash
   ```

3. If it asks you something, press Return to accept the suggested answer.
4. When it says DeepRead is ready, press Return to start it.
   DeepRead opens in your web browser.

That is the whole installation, and it takes a minute or two.
It asks before it installs anything optional, and your books stay on your computer.

<table>
<tr><td width="34%"><b>What it checks</b></td><td width="66%"><b>What it does about it</b></td></tr>
<tr><td>git</td><td>Tells you the one command to install it if it is missing.</td></tr>
<tr><td>Node.js 24 or newer, the engine DeepRead runs on</td><td>Uses one already on your computer, even if your terminal normally runs an older one (from Homebrew, nvm, fnm, Volta, asdf or mise). If there is none, it downloads a private copy from <a href="https://nodejs.org">nodejs.org</a> just for DeepRead, checks that the download is genuine, and changes nothing else on your computer.</td></tr>
<tr><td>An AI helper</td><td>Looks for Claude Code or Codex, including where their installers put them when your terminal cannot see them yet. If neither is there, it lets you pick one to install, or none (the default): reading and listening work without one, and an API key can stand in for them (see <a href="#ai-helpers">AI helpers</a>). Nothing is installed unless you pick it.</td></tr>
<tr><td>DeepRead itself</td><td>Downloads it to <code>~/DeepRead</code> (or updates it), installs its packages, builds it, and adds the <code>deepread</code> command.</td></tr>
</table>

### Start, stop, update

| To | Do this |
| --- | --- |
| Start DeepRead | Open Terminal, type `deepread`, and press Return. It opens http://127.0.0.1:8787 in your browser. |
| Stop it | Press `Control` and `C` together in the Terminal window where it runs. |
| Get the latest version | Type `deepread update` and press Return, or paste the install line again. |
| See every option | Type `deepread help` and press Return. |

If Terminal says `deepread: command not found` right after installing, close the Terminal window, open a new one, and try again.
Or type the full path instead, which always works: `~/.local/bin/deepread`

<details>
<summary><b>On Windows</b></summary>

DeepRead runs on Windows inside WSL, Microsoft's built-in Linux.

1. Open PowerShell as administrator and run `wsl --install`.
   Restart your computer when it asks.
2. Open **Ubuntu** from the Start menu and choose a user name and password.
3. In Ubuntu, paste the install line above and press Return.
4. Type `deepread` and press Return.
   It opens DeepRead in your normal Windows browser.

</details>

<details>
<summary><b>Install somewhere else, or uninstall</b></summary>

To install into another folder, put `DEEPREAD_DIR` in front of the command:

```bash
curl -fsSL https://raw.githubusercontent.com/mrx-arafat/DeepRead/main/scripts/install.sh | DEEPREAD_DIR=~/Apps/DeepRead bash
```

To uninstall, delete the folder, the command, and the private Node.js copy if the installer made one:

```bash
rm -rf ~/DeepRead ~/.local/bin/deepread ~/.local/share/deepread
```

This also deletes your books and notes, which live in `~/DeepRead/data` unless you keep them in Cloudflare R2.
Books and notes kept in R2 stay in your bucket, so this does not remove them (see [Keep your books in Cloudflare R2](#keep-your-books-in-cloudflare-r2)).
The installer may have added a line mentioning `.local/bin` to `~/.zshrc`, `~/.bashrc` or `~/.bash_profile`; you can delete it too.

</details>

## AI helpers

DeepRead has no account of its own.
It explains words and passages through an AI you already have, and there are three ways to get one:

| AI helper | What it is | Set it up |
| --- | --- | --- |
| **Claude Code** | Runs on this computer, signed in with your Claude account (Claude Pro or Max). | `curl -fsSL https://claude.ai/install.sh \| bash`, then run `claude` and follow the steps |
| **Codex** | Runs on this computer, signed in with your ChatGPT account (ChatGPT Plus or Pro). | `npm install -g @openai/codex`, then run `codex` and choose **Sign in with ChatGPT** |
| **API Model** | An API call to an AI model, paid for with an API key from [OpenRouter](https://openrouter.ai). It uses nobody's Claude Code or Codex sign-in. | Put `OPENROUTER_API_KEY` and `OPENROUTER_MODEL` in `.env` (see [The API Model](#the-api-model)) |

DeepRead finds the first two by itself.
Open **Aa**, then **Reader preferences** in the reader: **AI helper** lists all three, the ones that work to pick and the others greyed with the reason (**Not installed on this computer**, or what the API Model still needs).
DeepRead remembers your pick, and if you install one later it shows up the next time you open the menu.

With profiles on, the helpers are the admin's to give.
Claude Code and Codex run on the admin's computer under the admin's own sign-in, and the API Model runs on the admin's key, so a reader uses only what the admin has given them (see [Read together](#read-together-profiles-and-sharing)).
The API Model is given one service at a time, whole or only some of its models: a service is the admin's alone until the admin shares it with someone.
Everyone else sees the same list, with a helper they do not have yet greyed and an **Ask** button beside it.
A reader who is using one is told whose it is: "You are using Arafat's Claude Code. Sharing is caring."

**With no AI helper at all**, you can still read, listen, change settings, and tap a word to see a quick translation in your language.
Only the explanations (the meaning, the example sentence and the passage notes) need an AI helper, and DeepRead tells you how to add one.

> [!NOTE]
> Antigravity's command-line tool is not supported.
> When asked a question from a script, it runs commands on your computer, even in its plan and sandbox modes, so text inside a book could make it do things you did not ask for.
> Claude Code and Codex are both run with their tools switched off.

### The API Model

The API Model is for a computer that has neither Claude Code nor Codex, and for readers the admin wants to give an AI to without lending their own sign-in.
Each question is one call to a model on [OpenRouter](https://openrouter.ai), with the admin's API key.
It never uses anyone's Claude Code or Codex sign-in, and it gives the model no tools, so text in a book cannot make it do anything.

To set it up:

1. Make a key at [openrouter.ai/keys](https://openrouter.ai/keys), and choose a model from [openrouter.ai/models](https://openrouter.ai/models).
   A model's name looks like `vendor/model-name`.
2. Put them in `.env` (see [.env.example](.env.example)), then restart DeepRead:

   ```bash
   OPENROUTER_API_KEY=sk-or-...
   OPENROUTER_MODEL=vendor/model-name
   ```

   With profiles on, the admin page can set the key, the model and the limit below as well, under **AI services**.
   What is saved there wins over `.env`, and **Test** beside a model asks it for one word and says how long it took.
3. With profiles on, share it with each reader who should have it (see [Read together](#read-together-profiles-and-sharing)).

One model is the usual one, and the admin chooses it: it answers everyone who has its service.
The admin can add more services and models beside it, and decide person by person who gets which (see [More services and models](#more-services-and-models)).
DeepRead also keeps a reader from using up your credit: each reader may make 100 requests of the API Model a day, counted over all services together (set `OPENROUTER_DAILY_LIMIT` or change it on the admin page; 0 means no limit), and the admin's own requests are never counted.
The admin can give one reader a limit of their own, higher or lower, or none at all (see [Read together](#read-together-profiles-and-sharing)).
When a provider behind OpenRouter is briefly busy, DeepRead tries again before the reader sees anything.

The API Model does not have to be OpenRouter.
Any service with an OpenAI-compatible API works: add it on the admin page with **Add a service**, or set its address with `OPENROUTER_BASE_URL` in `.env`, for example `https://api.openai.com/v1`, `https://api.deepseek.com/v1` or `https://api.groq.com/openai/v1`.
That includes a free model on a computer of your own through [Ollama](https://ollama.com) (`http://127.0.0.1:11434/v1`) or [LM Studio](https://lmstudio.ai) (`http://127.0.0.1:1234/v1`), which needs no key.
**Anthropic** (`https://api.anthropic.com/v1`) takes a key from the [Anthropic Console](https://platform.claude.com) and a Claude model such as `claude-haiku-5-5` (quickest and cheapest) or `claude-opus-5-5` (most thorough).
DeepRead asks Claude through Anthropic's own API at low effort, so the thinking Claude does before every answer stays short; when a Claude model declines a question, the API can hand it to another model in the same call.
The address must be reachable from the computer DeepRead runs on: `127.0.0.1` means that same computer.
Only OpenRouter reports how much of the key's credit has gone.

A key is read from `.env` (the first service's only) or kept in `data/openrouter.json`, which only your user can read.
It is never sent to a browser: the admin page shows only its last four characters.

#### More services and models

With profiles on, the **AI services** card on the admin page holds up to 12 services, each with its own name, key and models (up to 30 from one service).
Every service is yours alone until you share it: a new one is shared with nobody.

- **Add a service** offers OpenRouter, Anthropic, OpenAI, DeepSeek, Groq, Ollama and LM Studio by name, and **Custom** for any other address that answers the way OpenAI's API does.
  Give it the name its readers will see and its key, if it needs one, and **Check and add** tries the key at the service and does not keep one the service refuses.
- **Add a model** under a service lists what that service has: type to narrow the list, or type a model's own name in full for one it does not list.
  A name the list does not have is asked for one word first, and is added only if it answers.
  Where a service gives no list at all, the name is kept as typed.
- The **usual model** is the one the API Model answers with, for everything: words, passages, previews, translations and questions.
  A reader who does not have it is answered by the first model they do have, in the order of the page.
  While there is none, the first model you add becomes the usual one by itself, and **Make usual** beside another model moves it there.
  To remove the usual model, make another one usual first.
- **In Ask** is the switch beside each model.
  While it is on, a reader the service is shared with can put a question to that model as well as to the one that answers them ([Ask the book](#6-ask-the-book)).
  A new model starts with it on, and the usual model is always in Ask.
  A model with it off is private: nobody gets it with the service, and you can still give it to one person.
- **Share** on a service says who can use it: switch it on or off for each person, and it takes effect at once.
  A service with no model on offer cannot be shared whole until it has one.
- **Choose models** gives one person only some models of a service, private ones too: press **Change** beside their name under **Who gets what**, then **Choose models** under the service, then **Only these**, and tick them.
  They are answered by those and no other, also when your usual model is in the same service, and a model you add later is not given to them until you tick it.
  **All models on offer** goes back to the whole service, and unticking the last one takes the service away from them.
  Chapter translation has its own choice of model, the same for everyone who reads the book (**Read in** in [Make it yours](#12-make-it-yours)).
- **Change** on a service renames it or replaces its key, and **Take this service away** removes it with its key and models, and everyone's use of it; the answers readers saved stay.
- The daily limit is shared: it is one count for each reader over all services, so an answer from a second model uses it like any other request.

A reader is told only about the models they have, never the names of your other services or models, or any key.
**Who gets what**, at the foot of the card, says for each person which model answers them and which others they may pick.

## How to use DeepRead

DeepRead opens straight to your library, with no sign-in, unless the person who set it up turned on profiles (see [Read together](#read-together-profiles-and-sharing)).
With profiles on, DeepRead opens on **Who's reading?** first: click your picture, type your code, and you are in your own library for the next 30 days on that browser.
Your books, your place in each book, your notes and your saved answers belong to your profile, and other profiles cannot see them.
The one exception is yours to make: your highlights in a shared book, for a friend you let see them (see [Share a book](#13-share-a-book)).
The steps below are the same for every profile.

### 1. Add a book

Click **Add a book**, or drop PDF or EPUB files anywhere on the page. The library header's **Appearance** menu offers Light, Sepia, and Dark themes beside your profile menu. On phones, Add a book, Appearance and your profile picture are three buttons beside the name, and the shelf filters are a bar along the bottom.
You can choose or drop several files at once. DeepRead adds them one after another, puts each on the shelf as it arrives, and opens none of them by itself.
At the end it says how many were added, how many you already had, and why any file failed. **Cancel** adds no more files; a book DeepRead is already reading still arrives.
A file cut off while it was being sent may have got there all the same, so the summary names it for you to check.
DeepRead works with PDFs whose text you can select (most e-books and Project Gutenberg books).
Scanned books, where each page is a photo, are recognized locally when the server has Tesseract installed (see [PDF import](docs/pdf-import.md)).

#### Collections

No book at hand? Click **Collections** next to **Add a book** (on a phone it sits under the search box).
It opens on 14 picked public-domain volumes, from short modern stories to the Apostolic Fathers, and **All shelves** lists the rest: every subject of Project Gutenberg's catalogue of more than 60,000 English books, its best known books, and the ones most downloaded from the Internet Archive.
Type two letters or more to search Project Gutenberg, and three or more to search the Internet Archive too, by title, author or subject.
Project Gutenberg's answers come first, because its list is kept on your server; a source that is slow or does not answer says so and never holds up the other.
A search and every shelf show a grid of covers with title and author, and a mark on the books you have; more load as you go down.
One press opens a book large, and **Back to results**, Escape or Back returns to the same place in the grid. The arrow keys, Home and End move through it, and Enter opens.
A large book fills the window in its own colours, with what it is about, its author, translator, licence and source; **Picked for you** shows its books this way, one at a time.
Turn to the next one with the arrows, the arrow keys or a swipe, or pick any cover from the strip below; Home and End go to its two ends.
**Add to my books** puts the book in your library while the window stays open, so you can choose several: they are added one after another, also after you close the window, and the library tells you how they are getting on.
A book you already have shows **Open book**.
The address of the page keeps your place, so you can reload it, or send someone a link to a shelf, a search or a book.

<table><tr><td><img src="docs/images/collections.webp" alt="The Collections window with one book in the spotlight: its title, what it is about and the Add to my books button beside a large drawn cover, and a strip of every cover below" width="900"></td></tr></table>

DeepRead fetches only the book you choose, from [Project Gutenberg](https://www.gutenberg.org/) or the [Internet Archive](https://archive.org/), and adds it like an upload.
The line under the button says what the source says about its rights; public domain in the USA may not be so where you live, so check the rule there.
About once a week, the server fetches Project Gutenberg's list of books (about 21 MB) and keeps it in the data folder.

For any EPUB added from now on, **...** then **Edition and sources** shows the translator, source and licence the file names.

<table><tr><td><img src="docs/images/library-empty.webp" alt="The first screen: a welcome box with the DeepRead mark, the Add a book button and Collections" width="900"></td></tr></table>

### 2. Your library

Your books stand on a shelf with their own covers when the PDF has a cover on its first page.
Otherwise DeepRead makes a cloth cover from the title, and shows it too when a cover image is slow or broken.
To use a picture of your own, open **...** then **Edit**, and choose **Choose a picture** (a PNG, JPEG or WebP up to 5 MB, saved at once; large photos are made smaller first). **Use the book's own cover** puts back the PDF's first page, or the made cover. A book shared with you keeps its owner's cover.
The shelf has your books by status on one side (**All books**, **Reading**, **Saved for later**, **Finished**; a bar at the bottom of the screen on a phone), and a choice of a grid of covers or a list.
The side panel, search and your profile stay on every page of the library.
The book you read last waits under **Continue reading** (at the foot of the side panel, or at the top on a phone), with the chapter you stopped in and how much is left, and wears a ribbon on its cover.
When you have books saved for later, the first one not in **Continue reading** appears under it as **Up next** on **All books** (compactly beneath it on a phone).
Click either to open it right there.
**Where I left off** opens an optional dialog over the shelf with a short passage before your saved position and the nearest saved highlight before that position in the same chapter, when one exists.
That passage is the book's own text, and opening the shelf or a book never asks the AI.
After two days or more away, pressing **Where I left off** also asks your AI helper for **Last time you read**: two or three sentences, over that passage, on what you read last.
One row says that it is being written, and then **Read it** opens it, so the passage does not move while you read it; a recap you already have is there at once.
They are written from only the text before your saved position (the last 12,000 characters or so), so nothing ahead of you is given away, and a sentence that no line of the book bears out is left out.
The small mark after each sentence shows its line, and pressing the line takes you to it, with **Back to my page** to return.
The recap is in English, or in your own language when **Read in** has the book in both or in your language only.
It costs one request, counts toward your daily limit and is kept for the paragraph you stopped in, on every screen, so looking again asks nothing; **Write it again** asks once more.
Without an AI helper, or when you have read fewer than 500 words before that position, the dialog shows the book's own passage only.
Close it to stay on the shelf, or press **Continue** to read without a detour.
Open a book after two days or more away and one line at its foot says how long it has been. **Remind me** there opens the same dialog over the page, and the line goes when you close it or read on.
When it shows a highlight, **View highlight in book** opens that exact passage. **Back to my page** brings back your saved line, even after changing screen size or reading layout. DeepRead holds your saved progress during the visit; **Read from here** deliberately adopts the new location instead.
At the beginning of a chapter there may be no preceding passage yet; if the saved passage is missing, DeepRead says so.
Under each cover and in the list, a thin line and label show how far you are, with the time left, or **New** and the time it takes to read for a book you have not opened.
Under **All books**, a short line shows how many books are in your library, with the way to **Your reading** beside it.

Each book also has a **Reading status** menu (under its cover, and in its row in the list): **Reading**, **Saved for later**, or **Finished**. New books start in Reading; you can change the status at any time, including for a book shared with you. It belongs to your profile and survives reloads. The progress line remains your last place, not a judgement that you finished; even reaching the end never changes the status for you. Choose a status at the side to see only those books. Moving a book out of Reading removes it from **Continue reading** until you put it back.

With more than one book, the **Search books and authors** box filters the shelf by title or author as you type, keeping the matching books in their existing order.
Clear the search to show the whole shelf again.

**Where you stopped.**
Click a cover, or the title, to open that book on the very line you stopped at.
DeepRead keeps that place for every book, as you read and again the moment you leave, so the next visit starts there, on any device that opens this DeepRead.
The percentage counts the text above that line over the whole book, by length, so a long paragraph counts for more than a short one.
Contents, notes and index pages do not count.
Jumping ahead from the chapter list moves your place, and the percentage with it: it says where you are in the book, not how much you have read.

**Your reading.**
Press **Your reading** under **All books**, or in the sidebar on a wide screen, to see this week from Monday to Sunday, with a bar for each day you read, and reading and listening in two colours.
Point at a day, tap it or use the arrow keys to see its time.
Beside the bars stand the week's time and about how many pages that was.
**Earlier weeks** unfolds one bar for each of up to eleven weeks before this one.
It starts from nothing and says since when it counts, so what you read before that is not guessed at.
Time counts while a book is open in front of you, and goes on after your last scroll, page turn or tap for as long as the text on the screen takes a slow reader, 5 minutes at most.
Listening is a figure of its own, and no minute counts as both.
Pages are counted from the words you read on past, 250 to a page.
Jumps, and pages you have been through already in one sitting, are left out, so the number can come out low.
A day or a week without reading, or with under a minute of it, stays an empty place and is not remarked on.
**Count my reading** turns it off and **Clear my reading** forgets all of it, on each of your devices as soon as it has a connection.
With profiles, nobody else sees it in DeepRead, not even an admin who reads as you (see [Privacy](#privacy)).

**More actions.**
The **...** button under a cover lets you pin the book to the top, edit its title and author or choose a different cover picture, share it with other profiles (see [Share a book](#13-share-a-book)), fix its text, or remove it.
**Pin to top** moves a book into a **Pinned** row above **Your books**, the one you pinned last first, and **Unpin** puts it back.
Pins are yours alone, even on a book someone shared with you, and they follow you to any device that opens this DeepRead.
A book someone shared with you shows their picture in a small circle at the top corner of its cover (point at it to see their name), and only lets you remove it from your library.

**Fix broken text** reads a PDF you added earlier again, with everything DeepRead has learned about PDFs since.
Use it when words are cut in two, or when the voice stops in the middle of sentences.
Your place, notes, kept words and connections move to the same words in the new text, and the book stays as it was if anything goes wrong.
A page that still shows the old text, on this device or another, opens the book again by itself.
Paragraphs that change are translated again when you open them, and the results of an earlier [PDF review](#pdf-review) go with the old text.
A book is left alone while someone you share it with has a place or notes in it.
A line under **Fix broken text** in the menu says what it does: "Joins cut words, finds chapters, links note numbers. Your place and notes stay."
The question before the Fix says the rest: that the PDF is read again, how long it takes, and what is translated again.
A PDF that was read before DeepRead's newest way of reading PDFs also says there "DeepRead reads PDFs better now."
That line never shows for an EPUB, for a book someone shares with you, for a book you share with someone now, or for a book whose PDF is no longer kept, and it goes when the text is fixed.

From two such PDFs on, the library says it once for all of them, under **All books**: how many were added before DeepRead learned something new about PDFs, and what that was.
**Fix their text** reads them again, one after another, and each book says where it is: added before, waiting, being read, fixed, or left as it was.
You can read your other books meanwhile, and **Stop after this book** ends it early.
At the end the library says how many are fixed, and names each book it left alone with the reason.
A book whose text check is not done yet, or corrected something, is left out, because a Fix would lose that; **Fix broken text** in its own menu still does it.
Books you share with someone now are not counted, and neither are books someone shares with you.
While DeepRead is not answering the offer is not shown, since nothing could be fixed; it is back when DeepRead is.
It goes on while DeepRead is open in that tab: when you close it, the book being read is finished on the server, the others keep their text, and the library counts them the next time.
**Not now** hides it until DeepRead learns to read PDFs better still.
That is kept in this browser, for each reader.
Nothing is read again by itself: a book keeps its text until you choose **Fix broken text** or **Fix their text**.

<table><tr><td><img src="docs/images/library.webp" alt="The library: status filters and the Continue reading card with Where I left off and Up next in the side panel, and a grid of book covers with reading progress under All books, with search, sort and grid or list above it" width="900"></td></tr></table>

### 3. Read

The book reads as one long page.
It opens at the book itself, past the title page and contents, and the next chapter follows as you scroll.
Scroll up from the start of a chapter and the one before it comes in above, without moving the text you are on, so you can re-read how the last chapter ended.
Your place is saved as you go.

Use the magnifying glass in the reader toolbar (**Find**, at the foot of the screen on a phone), `/`, or `Ctrl` / `⌘` + `F` to **Find in this book**.
A bar opens at the foot of the window and the page you are reading stays in view above it.
The bar shows the whole book as one line: every mark is a place that has your words, the tinted part is the chapter on screen, and the dotted mark is **my page**.
Point at a mark to read that place, and press to go there; on a phone, slide your finger along the line and lift it.
`Enter` or the arrows go to the next place after the page you are on, and the found words are marked in the text.
**Back to my page** (or `Esc`) brings back the line you were reading, with your saved progress as it was; **Read from here** makes the found place your new one.
**All books** shows the same line for every book you can open, your own and those shared with you, and pressing a line opens that book at that place.
On the library page the same list is the **Inside books** button at the right end of the search box.
Several words find the paragraphs that hold all of them, `"an exact phrase"` finds it as written, and `-word` leaves out paragraphs with a word starting that way.
Where your words stand together as you typed them, the place is that phrase; otherwise it is where most of them stand closest together.
The line shows the first 1,000 places of a book and says so when there are more.
It is a plain scan of the book text, not an AI answer.
If DeepRead's server cannot be reached, **Find in this book** still searches the chapters this device has, and says how many that was.

<table><tr><td><img src="docs/images/reader.webp" alt="The reading view in the sepia theme at the start of a chapter: a centred chapter title, a link to the original pages, a Before you read box and the book text in one column" width="900"></td></tr></table>

### 4. Tap a word

Tap or click any word.
A card shows its meaning in your language, a simple English meaning, and an everyday example.
The meaning is chosen for the sentence you are in, so "minute sums of money" is "very small", not a unit of time.
Terms like "sense-data" and "a priori" are looked up whole.
A character's name or a term the book keeps using is written the same way every time, because the card follows the book's translator's notes (see [Explain a passage](#5-explain-a-passage)).
The speaker button says the word aloud.

<table><tr><td><img src="docs/images/word-card.webp" alt="A tapped word with its card in the margin: Bangla meaning with a Keep button, simple meaning, example, Listen from here and four highlight colours" width="900"></td></tr></table>

Where there is room beside the text, the card sits there, level with the word, and never covers the text.
In a narrower window, or with large letters, it opens above or below the word, clear of the sentence you are reading where both fit; a long answer scrolls inside the card.

#### Keep a word

Press **Keep** on the card to put the word in **My words**.
Looking a word up keeps nothing: only the words you choose are there.
A kept word holds the line you met it in, what it means in that line, and the book and chapter.
On the page it gets a dotted underline, and if you tap the same word in another book, the card shows where you kept it before.
Press **Kept** to take it out again.

**My words** is in the library, under the reading filters (on a phone or a tablet, the **Kept** tab, beside **My connections**).
It is set out like a dictionary, A to Z.
The same word kept from two places is one entry with both lines.
Open an entry to hear the word, **Go to page**, or **Remove** it, with **Undo**.
Search finds a word, its meaning, its line or its book.
**Practise** shows each word in its own line and asks what it means there; nothing is scored or scheduled.

A kept word stays when its book is removed or no longer shared with you.
Each profile has its own list, of up to 2,000 words.
The list can be read offline.
A word kept or removed without a connection shows at once, waits in this browser, and is saved when DeepRead can be reached again.
A word kept without its translation is looked up then, which counts as one of your AI requests for the day.

### 5. Explain a passage

Select a sentence or a paragraph, then choose what you want.
A selection that starts or ends inside a word takes the whole word.
A short row holds what is used most, and **More** opens the rest:

| Button | You get |
| --- | --- |
| **Explain** | The passage in simple words, in context (who is speaking, what just happened), its deeper meaning, and its hard words |
| **Ask** | A box for your own question about the passage ([Ask the book](#6-ask-the-book)) |
| **In Bangla** (named after your language) | A translation that reads like a published edition of the book (the meaning in context, natural everyday Bangla, and the right আপনি, তুমি or তুই for who is speaking to whom), then a short explanation |
| **Listen** | Reading aloud from that passage |
| The four colours | The passage highlighted in yellow, green, blue or pink |
| **More** > **Deep dive** | A slower, closer reading of the passage: the people or the idea in it |
| **More** > **Example** | The idea retold as an everyday situation |
| **More** > **Ask ChatGPT**, or the chat you choose with the arrow beside it | The passage and a prompt opened in your own account there |
| **More** > **Write a note** | Your own note on the selected passage, written in a small box beside it while the page stays where it is; the Notebook keeps it as a reflection |
| **More** > **Connect** | The passage joined to another one you saved, with why they belong together ([Connect two lines](#connect-two-lines)) |
| **More** > **Bookmark**, **Copy link** and **Share** | Your place kept, or the passage's address to pass on |

On a phone the row is **Explain**, **Ask**, **Highlight** (in the colour you picked last) and **More**, which holds everything else.

Press a highlight to change it: a small card opens with the four colours (its own ticked), **Write a note**, **Connect**, **Remove highlight** and the meaning of the word you pressed.
Press the highlight again to close the card.
A note you wrote on a highlight shows in that card, where **Edit note** opens it again.

<table><tr><td><img src="docs/images/select-passage.webp" alt="A selected passage with one short row above it: Explain, Ask, In Bangla, Listen, four highlight colours, and More opened on its menu" width="900"></td></tr></table>

**The book's translator's notes.**
A translator keeps notes beside the manuscript, so that a name is spelled one way, a recurring term has one rendering, and two people always address each other the same way.
DeepRead does the same for each book and language.
The first time you use **In Bangla** in a book, your AI helper reads a sample of the book once (the parts with the most talk, from up to 12 chapters) and writes its notes: how the main characters' names are spelled in your language, a few terms the book keeps using, and whether each pair of speakers says আপনি, তুমি or তুই to each other.
That first answer does not wait for the notes.
The next **In Bangla** answers and tapped words follow them, and so does the AI helper's chapter translation.
The notes are kept with the book, so every reader of it and every device uses the same ones.
A name or a term that is in the notes is never changed later; when a new chapter brings a character the notes have not seen, they only grow.
They are short (under 1,400 characters in a prompt): a passage gets the names and terms that appear in it, and how the book's pairs of speakers address each other.
Because the speaker of a line is often named many paragraphs before it, **In Bangla** looks back up to 20 paragraphs from your selection (Explain looks back 6).
Without an AI helper there are no notes, and everything works as before.

The answer is pinned beside the paragraph like a teacher's note. Choose **Save to notebook** on a completed explanation to keep its exact text for later, even if the AI helper is unavailable.
Apart from that, every answer that finishes is kept with its card as it arrives (the `answer` of the note, as against the `savedAnswer` of a saved one), so the card shows it at once when the book is opened again, never asks the AI again, and a book with many explanations scrolls as lightly as one without ([`pinnedForNotes`](src/reader/chunkWindow.ts) keeps only a card still waiting for its answer on the page).
The notebook lists only what you save: a kept answer is not in it until you choose **Save to notebook**.
Once DeepRead confirms **Notes saved**, these notes are kept with the book, so clearing your browser does not lose them and they show on your phone too.
A book you already have open picks up notes made on another device when you come back to it, and while it stays on screen it checks again every 30 seconds on a computer and every two minutes on a phone, so you never need to reload.
On a slower phone with **Light reading** on, it checks when you come back to the book instead of on a timer.
Notes that were saved in a browser before are moved up automatically the next time you open that book.
The reader shows whether notes are saving, saved or waiting for a connection.
Waiting is said quietly in the top bar (on a phone, a small sign there), and the notebook says the rest; a message over the text comes only when you have to do something, such as sign in again.
When DeepRead cannot be reached, or someone else is signed in by now, it holds changes in this browser when browser storage is available; other devices do not have them until DeepRead saves them.
**Try again** sends held changes again. If DeepRead refuses a change, it stays available for retry; **Discard these changes** removes only those refused changes.
If recovery is unavailable, follow the message and keep the page open while unsaved changes are present. Clearing browser storage can remove changes DeepRead has not saved yet.
Your reading settings under **Aa** are different: they stay in each browser, so a phone has its own.

<table><tr><td><img src="docs/images/explain.webp" alt="An explanation note in the margin beside the passage" width="900"></td></tr></table>

To mark a passage instead of asking about it, pick one of the four colours.
To change a highlight's colour, select any part of it and pick another colour.
The eraser beside the colours (**Remove** on a phone) takes it away, and **Undo** brings it back.
Highlights are kept with the book like your notes, so they show on your other devices, work offline, and stay yours alone on a shared book until you let a friend see them (see [Share a book](#13-share-a-book)).
They never become cards in the margin and never ask the AI anything.
The word card has the same Highlight row as the selection bar, so a single word or a short term can be highlighted too.

Open **Notebook** in the reader toolbar to find your highlights, saved explanations, saved questions, and reflections together.
They are listed by chapter, in the order they come in the book, each as one short row: what it is, the passage, and the first line of what you kept.
Show only **Highlights**, **Answers** or **Reflections**, search, or pick a chapter to narrow the list.
Choose a row to read that entry in full: a saved answer is laid out as it was in the margin, beside the list on a wide screen and in its place on a phone.
From there, **Open passage** returns to the exact passage without changing your saved reading place, and you can edit or remove a reflection and undo a removal.
What you remove stays in its row, crossed out, with **Undo**, so the list never moves under your pointer.
**Export all** saves the notebook as one Markdown file named after the book, which Obsidian opens as it is and Notion can import on a computer.
It has your highlights with their colours, bookmarks, reflections, saved questions and AI answers by chapter, then the book's connections and the words you kept from it.
Each one links back to its passage; the links open only for somebody who can open your DeepRead.
On a phone the file goes to the share sheet where the phone can share it, and is downloaded otherwise.
To bring it up to date in Obsidian, export again and replace the old file, and keep notes of your own in another one.
In Notion, delete the old page before you import again, or you may have two.
Choose **Select** first to export only some entries; that file has a name of its own, and no connections or words.
A source that has changed or disappeared is shown as unavailable rather than taking you to a different passage.
Older question notes remain readable; opening one does not silently regenerate or save an answer.

#### Connect two lines

When a line reminds you of another one, in this book or a different one, select it and choose **More** > **Connect**.
An entry in the **Notebook** has **Connect** too.
Choose the other line from what you saved in your books: your highlights, bookmarks, saved answers and reflections.
The other line does not have to be saved first: type a few words of it in **Search your books**.
Under your saved passages, **In your books** lists every book in your library that has those words, found the way **Find** looks through all books, with its first three lines; **Show more from this book** gives the rest.
Press a line to take its whole sentence as the other side.
Nothing is saved in that book for it.
Searching your books needs a connection to DeepRead; without one, your saved passages can still be chosen.
One book can be shown at a time.
Then write why they belong together, or leave that for later.
Nothing is suggested by AI: every connection is one you made.

On the page a connected line gets a thin underline with two small rings after it.
Press the rings to see what it is connected with and why, to **Open** the other line in its book, or to change or remove the connection.
When you open the other line, **Back to** at the foot of the page returns you to the one you came from, and your saved place does not move unless you choose **Read from here**.

**My connections** is in the library, under the reading filters (on a phone or a tablet, the **Kept** tab, beside **My words**).
It lists your thoughts, the newest first, each with the two lines and the way to both.
**Remove** has an **Undo**.

A connection keeps its own copy of both lines, so it stays when you remove a highlight, or when a book is removed or no longer shared with you.
Connecting a line does not highlight it.
Each profile has its own list, of up to 1,000 connections.
The list can be read offline.
A connection made, changed or removed without a connection to DeepRead waits in this browser too, and is saved later.
If you had rewritten it on another device meanwhile, that version stays and your unsent words are shown for you to copy.

<table><tr><td><img src="docs/images/notebook.webp" alt="The Notebook: Friends' highlights at the top, filters for All, Highlights, Answers, Reflections and Bookmarks, entries grouped by chapter as short rows, and a saved explanation open in full beside the list" width="900"></td></tr></table>

**Bookmarks and links.** Select a passage and choose **More**, then **Bookmark**, to keep your place there as well. Bookmarks are listed under their chapters in the chapter list and in the Notebook; opening one is a visit, so your saved place stays until you press **Read from here**, and both lists let you remove one and undo.
**Copy link**, also under **More**, gives the paragraph's address (`/book/<id>/<chapter>#<block>`), and **Share** opens your device's share sheet, or copies the link where there is none. The link opens that paragraph, marked for a moment, for anyone who can already read the book on this DeepRead; anyone else is told it is not available. It does not share the book.

### 6. Ask the book

Select a passage and choose **Ask**, or open **Ask about this chapter** at the end of a chapter.
Tap one of the ready questions, or write your own.
Ask in English, in Bangla, or in any language: the answer comes in the language you asked in.

**It shows where it got it.**
Under the answer lies the book itself, closed and seen from its side.
Small numbers in the answer stand for lines of the book, and each has a paper tab at the place in the book where its line is.
Tap a number or a tab to read the line with the words around it, then **Read it there** to see it on its page, marked.
**Back to my page** returns you to where you were.
The app looks every line up in the book, word for word, before it shows it.
A line the AI helper made up is not there, so it is dropped.

**It does not tell you what comes later.**
The red ribbon on the closed book is your place, and the pages after it are shut: the helper is given the book's text up to the passage you asked about, or up to the end of the chapter, and nothing after it.
Press **Open the rest** to ask about all of it, for example when you read a book for the second time.
Every new card starts with those pages shut again.

**It says when the book does not say.**
If those pages do not answer your question, you are told so in one sentence, not given a guess.
What a word means or a fact about the time may still come from general knowledge, and then it stands in a frame of its own named **Outside the book**.

**Another model can answer the same question.**
One model may lean one way on a subject, so one answer is not always enough.
Where you have more than one model to choose between, each answer has the name of its model under the question, with **Ask another model** beside it.
That is when the admin gives you more than one model (see [More services and models](#more-services-and-models)), or when your helper is Claude Code or Codex and you have the API Model too.
Pick a model from the list, where each has its maker and country if DeepRead knows them, and it answers the same question without being told what the first one said.
A question takes up to three answers, and pressing a name turns to that answer.
The tabs over the closed book are the lines of the answer you are reading, and the tabs under it, each with a letter for its model, are the lines the other answers stand on: press one to turn to that answer at that line.
A line that two answers share says **Also in** with the other model's name, and a sentence over the book says how many lines they share.
Two answers show that the models differ, not which one is right: the lines of the book are what you judge by.
The small button with a model's name in the question box picks the model for your next questions, in that card only.
A follow-up goes on from the answer you have in view.
Every answer from one of the API Model's models counts as one request towards your daily limit, a second answer too, and the 8 questions of a card count questions, not answers.

Ask again in the same card to go on, in your own words or with one of the next questions offered under the answer: the helper remembers the questions before it, up to 8 in one card.
**Stop** ends an answer that is coming, and a question that failed stays in the box so you can send it again.
A finished answer stays with the book like your notes: on your other devices, readable without a connection, and yours alone on a shared book.
**Save to notebook** also puts the questions and answers in your Notebook and in what you export from it, each question once and each answer under the name of the model that wrote it.

### Speak instead of typing

On a DeepRead server that has a [hearing box](docs/self-hosting.md#a-hearing-box-for-speaking), you can say what you would type.
Press the microphone beside a writing box and speak: each time you pause, what you said appears in the box as words, and you can change them like anything you typed.
The first time, your browser asks whether DeepRead may use the microphone.
It hears English and Bangla, one language at a time, and the other reading languages when the server has their model files.
A phrase can be up to 15 seconds long, so pause where you would put a full stop.
The microphone is shown only while the server can listen, so a DeepRead without a hearing box has none, and you type.
The sound goes to your own DeepRead server and from there to its hearing box, which turns it into words.
Neither keeps it: the sound and the words are not saved or written to a log, and no other company hears them.

### 7. Before and after a chapter

Each chapter starts with a **Before you read** box: **Get a preview** gives a short preview with the words to watch.
It ends with a **What you just read** box: **Get a summary** tells the whole chapter, so that you could tell it to somebody else.

- **In short** is the chapter in a few sentences, and **Point by point** is every point it makes, in the order of the chapter.
- **Cause and effect** says what led to what.
- **Links to earlier chapters** shows where the book spoke of the same before, each with its line.
  Only chapters before this one are named, so nothing that comes later is given away.
- **Who and what**, **Lines worth keeping** and **Try this** come only when the chapter has something for them.

The small quote mark after a point opens the line of the book it stands on, and pressing that line takes you to it, with **Back to my page** to return.
The app looks every line up in the book first, as it does in [Ask the book](#6-ask-the-book), and drops one that is not there.
The summary is in simple English, or in your own language while **Read in** is your language only, and a link at its foot gives you the other one.
It is written once and kept, so opening it again asks the AI nothing.

**Ask about this chapter** opens a box for your own questions about it ([Ask the book](#6-ask-the-book)).

Under them is a small card for a pause, if you want one:

- The words you kept in this chapter ([Keep a word](#keep-a-word)).
  See if you still know one, then tap it for its meaning and its line.
- **One thought to keep**, in your own words.
  It is saved in your Notebook under this chapter, also without a connection, and **Change** edits it.
  What you typed and did not save is still there when you come back in the same tab.
- **Ask me a question** gives one question on the chapter, with the reason for its answer, and another if you want it.
  Your AI helper writes it only when you ask; without a helper it is not there.
  Nothing is scored.
- **Explain it back** lets you tell the chapter in your own words and see what you missed.
  Type it in any language you speak, or say it with the round microphone where the server hears your language, for up to 3 minutes ([Speak instead of typing](#speak-instead-of-typing)).
  You check your words first, then press **Check it**.
  The answer has up to three short parts, each left out when it has nothing to say.
  **You have it** is the main points you told rightly.
  **You left out** is the points that matter most among those you did not tell, three at most.
  **Look again** is where the book says otherwise, with what it does say.
  Each point has its line of the book behind the small quote mark, as in the summary, and a line that is not in the chapter is dropped.
  It draws only on this chapter and those before it, so nothing that comes later is given away.
  A name or an odd word the microphone misheard is read as the one in the chapter, never as your mistake.
  If you said very little, or spoke of something else, it says so kindly and gives you one question to start from.
  The answer is in the language the summary is in.
  There is no score, no percent and no praise, and the server neither keeps nor logs what you said.
  The answer comes as it is written, and **Stop** ends it; if it fails, your words are still in the box.
  What you said and the answer stay in the card while the page is open, and **Explain it again** starts over with an empty box.
  Your AI helper writes the answer; without a helper it is not there.

You can pass all of it by reading on, or press **Next chapter** under it (in Pages, **Next** at the foot of the page).
A chapter of less than 500 words, and pages such as the contents or the notes, have no card.

After the card, a short note in softer ink says one thing from the chapter you can now explain or notice, and the question the next chapter takes up.
It never praises you, scores you or counts a streak: it only points at something true in the book.
Your AI helper writes it as you near the end of the chapter, so it is there when you arrive, and the server keeps it for next time.
Without an AI helper, or if one is not available, it says what the book and your own marks show instead: the passage you highlighted, that this was the longest chapter, that half the book is behind you, or that the next chapter is a short one.
Turn the card and the note off under **Aa → Reader preferences** with **End-of-chapter notes**.

### 8. Listen

Press **Listen** in the top bar, or at the foot of the screen on a phone.
DeepRead reads from the line you are looking at, chapter titles included, and marks the sentence in green and the word being spoken in a stronger green.
If you stop and press **Listen** again on the same page, it goes on with the sentence it was in.
The player has previous and next sentence, pause, speed (0.6x to 1.5x), a timer, voice settings and stop.
The timer makes the voice stop by itself: at the end of the chapter, or after 15 or 30 minutes of listening.
It finishes its sentence first, and **Play** goes on from the next one.
Read ahead as you like: the page stays where you put it, and it follows the voice again once the voice has caught up with you.
Until then the player offers **Back to the voice**, and **Listen from here** to bring the voice to you.
It leaves them out where they would lie over the buttons at the end of a chapter, such as **Check it**.

On a server that can hear you, and with an AI helper, the player also has the round microphone ([Speak instead of typing](#speak-instead-of-typing)).
Tap it to stop the voice at once and ask about the sentence you were hearing: a small line says which sentence it is about.
When you stop speaking and press stop, your question goes to the book by itself, because a listener may not be looking at the screen.
A question in Bangla waits for you first, because more of its words are misheard: look it over and press **Ask**.
Your question stays in sight, with **Change** to correct it and **Cancel** until the answer comes.
**Change** puts it into the box of its card, and stops its answer if that is on its way; you correct it there and send it. After **Cancel** the book waits for **Play**.
The answer is an ordinary Ask card on that passage, in the same thread as your other questions there ([Ask the book](#6-ask-the-book)).
It is read aloud in the voice the book has, without its marks for sources.
Where your device has no voice for the answer's language, the answer is only shown and the book waits for **Play**.
Then the book goes on by itself, from the beginning of the sentence it was stopped in.
Whatever you do in between wins: a second question, **Play** to go on now, stop, or closing the card.
If nothing was heard, no answer came or the connection is gone, a short line says so and the book waits for **Play**.
The timer does not count while you ask and hear the answer, and your place in the book does not move.
The voice also stops while any other microphone on the page is on (a note, a thought, a chapter you explain back), so that it does not hear the book, and reads on from the beginning of its sentence when your words are in.
On a phone narrower than 408 px the player leaves out the voice settings to make room for the microphone, and under 360 px **Next sentence** as well; the voice is still under Display, in Reader preferences.

<table><tr><td><img src="docs/images/listen.webp" alt="Reading aloud with the sentence and spoken word highlighted, and the player at the bottom with its timer set to 15 minutes" width="900"></td></tr></table>

Listening uses the voices built into your browser and computer, so it works without an AI helper.
A browser that has none can still listen when the DeepRead server has a [voice box](docs/self-hosting.md#a-voice-box-for-the-natural-voice).
DeepRead pauses where a person would: a little after each sentence, longer between paragraphs, and longest after a chapter title.

### 9. A more natural voice

By default DeepRead reads with the voice built into your browser and computer.
For a more human one, open **Aa → Reader preferences → Voice settings** and choose **Natural** under **Read-aloud voice**.
You can also open **Voice settings** from the player while listening, except on the narrowest phones.
If DeepRead runs on a server with a voice box, the server reads the natural voice: it works at once on every device, phones included, and nothing is downloaded to or run on your device (see [A voice box for the natural voice](docs/self-hosting.md#a-voice-box-for-the-natural-voice)).
Otherwise it downloads once (326 MB, with a progress figure in the menu), and from then on it runs on your computer's graphics card and works offline.
It needs a browser with WebGPU, which means a recent Chrome or Edge on a computer from the last few years.
If your browser or computer cannot run it, or runs it too slowly to keep up with the reading, DeepRead says so in the menu and keeps the voice built into your computer.
It remembers that in this browser, so the next book opens without trying the voice again.
On a computer the natural voice gets ready as a book opens.
On a phone it starts only when you press **Listen** or choose **Natural**, so opening a book and scrolling stay smooth.
While it downloads or gets ready, reading aloud carries on with the built-in voice, and a single word said from its card always uses it.
The built-in voice also takes over if the natural one cannot be loaded or reached, and the player tells you when it does.
When the server reads the voice, it makes the coming sentences before you get to them, and once you have listened on a device the first ones are made ready while you read, so **Listen** starts at once.
In a part nobody has listened to yet the first sentence can take a few seconds; the player then says "Getting the voice ready" and waits for it instead of changing to the built-in voice.
The built-in voice reads on only when the server says that the natural one cannot be reached or stops answering, and the natural one takes over again at the start of a sentence as soon as it is back.
If the browser stops the natural voice's sound partway, as it may for a call, the player says so, and **Play** goes on from the same word.
The player also says so when the built-in voice stops in the middle of a sentence: a few seconds after its last word, or later when that voice does not report its words.
Choosing **This device** again lets go of the natural voice and its memory.
The code for it (kokoro-js, pinned to one version) comes from jsDelivr and the voice model from Hugging Face, and only that download uses the network.
The book text is never sent anywhere to be read aloud, except to your own DeepRead server's voice box when it has one.

### 10. Read faster

Open **Aa** (**Display** on a phone) and pick a **Reading mode**.
**Normal** is reading as always.
The other three are for practice, and nothing about them is on the page until you choose one.

| Mode | What it does |
| --- | --- |
| **Pacer** | A mark moves through the page a few words at a time, at the speed you set, and the page follows it |
| **Skim** | The first sentence of each paragraph stays dark and the rest steps back, so you can run down a chapter for its main points; press a paragraph to read it whole |
| **Flash** | The words come one small group at a time in the middle of an empty page, so your eyes stay still; pause to see the whole sentence |

For Pacer and Flash, set the speed (100 to 800 words a minute) and press **Start here**: it begins at the line you are looking at.
While it runs, the bar holds pause, one sentence back or forward, the speed and **Leave**, in the place of the usual tools.
A press on the page pauses it too.
The speed is a true one: a long word or the end of a sentence gets a little more of the time, and the total stays what you set.

**Find my speed** times your own reading: read as you always do down to the line that says so, then press **Done**.
After a run DeepRead shows how fast it was and, with an AI helper, offers three questions on only the text you just read.
Your answers decide the next speed it suggests: faster when most are right, slower when most are wrong.
**Your practice**, under the speed in **Aa**, shows your last runs with the speed and the answers of each.
The runs are kept in this browser, for each reader, and nowhere else.

Very high speeds cost understanding: [a review of the research on speed reading](https://www.psychologicalscience.org/publications/journals/pspi/speed_reading.html) found no way round that trade.
That is why the questions are there, and why the suggestion follows your answers and not the clock.

Pacer and Skim need a browser from the last few years (Safari 17.2 or later); Flash works in all of them.
Listen and the reading modes do not run together: starting one stops the other.

### 11. Jump to a chapter

The list button at the top left (**Chapters**, at the foot of the screen on a phone) shows every chapter with its reading time.
A chapter whose title is only a number sits under the heading it belongs to, and is named with it: "I. A Scandal in Bohemia · II."
Front and back matter (contents, notes, index, licences) are listed but do not count toward your progress.
After a jump, the browser's Back button returns you to the paragraph you were reading, and Forward to where you jumped.

<table><tr><td><img src="docs/images/chapters.webp" alt="The chapter list" width="900"></td></tr></table>

### 12. Make it yours

Open **Aa** at the top right (**Display**, at the foot of the screen on a phone) to set the page the way an e-reader does: a light, sepia or dark theme, the book's font (Literata or Atkinson), text size, line spacing, margins and justified text.
**Reader preferences** at the bottom opens a separate panel for your language (used for word meanings, explanations and translations), end-of-chapter notes and your AI helper.
Its **Voice settings** button opens the read-aloud voice choices (see [A more natural voice](#9-a-more-natural-voice)).
Opening one panel closes the previous one. Escape closes it, returning focus to **Aa** after settings navigation, or to the player's **Voice settings** button when opened there.

**Light reading for slower phones** is also in **Reader preferences**, with three choices: **Auto**, **On** and **Off**.
**Auto** (the default) turns it on for a phone that reports 2 GB of memory or less, or that has Save-Data on, or that shows long frames while you read.
It stays off on a computer.
**On** and **Off** set it either way.
When it is on, DeepRead keeps only the text near the reader on the page, sends one translation request at a time, and drops the animations.
The footer under the text tells you how many minutes of the chapter are left, then marks the end of the book when you reach its closing panel.
Scroll fast and a button offers the rest of the way: **End of chapter** when you scroll down, **Start of chapter** when you scroll up.
After the jump it becomes **Back to where you were** for a few seconds.

**Layout** chooses how you move through the book: **Scroll** (the default) reads it as one long page, and **Pages** turns it a page at a time like an e-reader.
In Pages, turn with the on-screen Previous page and Next page buttons, the arrow keys, Page Up and Page Down, Space, a flick of the mouse wheel or trackpad, a swipe, or a click in the margin beside the text.
Every page starts on a whole line and no line is ever cut at the bottom, and each chapter opens on a page of its own.
The top bar slides away while you read: move the pointer to the top of the window or tap the top margin to bring it back (on a phone, a tap on bare paper does it too).
The footer then counts the pages left in the chapter and shows how far through the book you are.
Tapping a word still looks it up, and read-aloud turns the page as the voice reaches the next one.
Explanation languages: Bangla (the default), Hindi, Urdu, Arabic, Spanish, French, Indonesian and Turkish.

**Read in** in **Aa** chooses the language of the page, in any of the eight languages you can pick under Reader preferences:

- **English** is the book as it was written.
- **Both** puts each paragraph's translation right under it, like a bilingual edition.
- **Side by side** puts it beside the paragraph instead, as a printed book in two languages does: English on the left, your language on the right, and the next pair starts under the longer of the two.
  It is offered where the window has room for two columns of reading width, so never on a phone.
  In a window too narrow for it the page is in Both, and it goes back to two columns when you widen the window.
  Press **Both** there to keep the translation under the English in every window.
  Notes and explanations open under their paragraph there, because the second column has taken the margin.
- **Bangla only** (named after your language) is the whole page in your language, the chapter's title too.
  Press a paragraph to see its English: it opens under the paragraph, or in the margin on a wide screen, and there you can tap a word, highlight or make a note as usual.
  Select words in the translation and you get the same bar: highlight, Explain, Ask, bookmark and the rest.
  They work on the whole paragraph, which is shaded as you select, because DeepRead knows which paragraphs belong together but not which words.
  Tables, code and figures keep the book's own words, and so does a paragraph that has no translation yet.
  A paragraph you highlighted whole has its colour here too, and a press on it lets you change or remove the highlight; one with only some words highlighted ends with a dab of the colour.
  Find, a note's passage and a link to a passage open the English they point at.
  While you listen or read with Pacer, Flash or Skim, the English shows as well, since that is what is being read.

With translation on, two small buttons in the top bar, **En** and your language, choose the language of this book without losing your line; the one that is lit does nothing.
Each book keeps your choice on this device, and a book you have not chosen for follows **Aa**.
The `T` key changes over as well; hold it, or a button, to glance at the English for as long as you hold.
Where a chapter has no translation yet, the place of the buttons says so: "Not translated yet", or "Translating..." while it is being made.
While a book is on English, a chapter that is not translated yet is not sent to the AI.

Under **Automatic** (the default), an AI makes it: with profiles on, for the readers the admin allows AI translation.
The AI reads the book around each paragraph (up to 20 paragraphs before each batch, with the Bangla it has already written for them) and follows the book's translator's notes, so it knows who is speaking to whom and what a word means at that point.
It writes the way a published edition would: natural spoken-style Bangla, with the right level of address (আপনি, তুমি or তুই) and verb forms for each pair of people, kept the same through the book.
The first chapter translated in a book waits about half a minute, once, while its notes are made; after that, a chapter that brings a character the notes have not seen adds the name to them behind the translation.
It works through the chapter a few paragraphs at a time, so the first ones show after about ten to twenty seconds (about half a minute for the first chapter of a book, which also makes the book's notes) and the rest follow while you read, with a line under the chapter title saying it is still translating.
Each batch is checked before it is kept: every paragraph must be there once, in Bangla, ending where the English ends, and not cut short or padded, and the helper must close its answer with an end line.
A web address is not sent for translation, and a note that names a source (author, title, publisher, year) may stay in its own letters, as in a printed edition: both stand on the page once, as the book has them.
A paragraph the helper cannot get right is made by a free translation service instead.
When the admin chose the AI helper alone, such a paragraph stays in English and the rest of the chapter goes on; the helper is asked for it on at most three tries.
A translated chapter is kept with the book for everyone who reads it, so opening it again, on any device, asks no AI helper and costs nothing.
Changing what translates does not make it again either.
The admin can choose what translates one book, under the Translation switch in **Aa** or with **Edit** in the book's menu in the library (there it can be set before the first chapter is translated).
It can be anything the server has: Claude Code with Sonnet, Opus, Fable or Haiku, Codex, any model added under AI services (whether or not readers may pick it in Ask), or a free service for that book alone.
Every other book is translated by the library's own choice, on the admin page.
The choice holds for everyone who may translate the book, and only for chapters not translated yet; if it is taken away, the library's choice translates again.
Code, tables and text with no words in it are never sent to the helper: a free translation service translates them, whatever the admin chose.
For a reader without AI translation, or when the AI fails, a free translation service (Microsoft Translator, or Google Translate when Microsoft cannot answer) makes the chapter at once and at no cost.
It works a paragraph at a time with no memory of the book, so it can miss what a word means in its context, for example "table" as a chart instead of the furniture.
A chapter a free service made is made again by the AI the next time a reader who may use AI translation opens it, except for a paragraph the helper already failed at.
Each paragraph is translated once by whatever made it and kept with the book, together with what made it, so the chapter shows translated at once the next time, on any device, and for anyone it is shared with.
The chapter you open starts first; other chapters begin translating as you approach them, keeping distant chapters from competing with reading on your phone.
The translation uses the admin's AI: with a model of an API service, each question to it counts as one request towards your daily limit.
A batch of paragraphs is one question, a second question for paragraphs that failed the checks is another, and the first batch of a chapter is smaller (about 1,500 characters) than the rest (about 4,000).
When the meaning matters, select the passage and choose **Explain** or **In Bangla**.
With profiles on, the admin decides whether readers may use it, what makes it, and who may use AI for it.
If the admin picks **Microsoft Translator** or **Google Translate**, only that free service is used, with no AI and no notes, except for a book they put to an AI.

<table><tr><td><img src="docs/images/translation.webp" alt="A chapter read in Both: each English paragraph followed by its Bangla translation in a softer colour" width="900"></td></tr></table>

On a phone, the reading tools sit at the foot of the screen, where your thumb is: **Chapters**, **Find**, **Listen**, **Notebook** and **Display**.
They step aside as you scroll on, so the page has the whole screen; scroll up a little, or tap bare paper, to bring them back.
The text never moves when they come and go.
A word card, or the bar for a selected passage, opens on the side of the screen away from your word, so it never covers the word you tapped.
An answer from the tutor opens at the edge of the screen, away from the lines you asked about, and the text stays where it is.
Close it or read on, and it stands under its paragraph and scrolls with the text.
In Chrome on Android, Back closes an open card or the search first, and leaves the book only when nothing is open.
With no connection, one small line above the tools says that your new notes are waiting; the notebook says the rest.

Here it is in the dark theme:

<table><tr><td><img src="docs/images/phone-dark.webp" alt="DeepRead on a phone in the dark theme, with a word card at the foot of the screen, clear of the word" width="320"></td></tr></table>

### 13. Share a book

With profiles on (see [Read together](#read-together-profiles-and-sharing)), you can lend a book to the people you read with.
Open the **...** menu under its cover, choose **Share**, and turn on the switch beside each person.

<table><tr><td><img src="docs/images/share-dialog.webp" alt="The Share dialog for a book, with a switch for each other profile: one is on and says Can read it, the others are off" width="900"></td></tr></table>

The book appears in their library with your picture in the corner of its cover, and they read it with their own place, notes and saved answers.
Nothing is copied, and they cannot change it, rename it or pass it on.

<table><tr><td><img src="docs/images/shared-shelf.webp" alt="Another profile's library: the shared book on the shelf with the sharer's picture in a small circle at the top corner of its cover, and New with the time it takes to read under it" width="900"></td></tr></table>

Turn the switch off, or press the cross beside their name on the **Sharing** page, and the book leaves their library at once.
What they kept of it waits out of sight, so sharing it again lets them carry on where they were.
Their notebook is private too: unsharing hides it and revokes access immediately, while sharing the same book again restores their own entries. Removing the owner's book or deleting a profile ends the share and removes the recipient's retained copy, including notebook entries.
The **Sharing** page, in the profile menu, lists the books you share and with whom, and the books shared with you.
The cross beside a person stops sharing at once and offers **Undo** for a few seconds; a share that begins again within ten minutes keeps its date and its place in their library.

<table><tr><td><img src="docs/images/sharing.webp" alt="The Sharing page: a book shared with Reader One, with a cross to stop sharing and a button to share with more people" width="900"></td></tr></table>

**Friends' highlights** at the top of the **Notebook**, in a book that is shared, has two switches for each person you share it with, or for the one who shared it with you.
**Let Nadia see my highlights** shows them the words you marked, with your name, and never your notes, colours, bookmarks, questions, words or place.
**Show Nadia's highlights in the text** puts a line of grey dashes under what they marked, once they let you; select marked words and the bar says whose they are.
Both are off until you turn them on yourself, and you can turn them off whenever you like: your highlights then leave their page within a minute.
Friends' highlights need a connection, and none are kept on a device.

The rules behind sharing are under [Sharing a book](#sharing-a-book).

### 14. By keyboard

| Key | Does |
| --- | --- |
| `Tab` | Moves to the first button or paragraph where you are reading; the page stays where it is |
| `↑` `↓` | Moves between paragraphs |
| `←` `→` | Moves word by word |
| `Enter` | Looks up the word, or opens the Explain bar for the selection |
| `Shift` + `←` `→` | Selects a passage word by word |
| `Esc` | Closes the word card or the Explain bar and returns you to your place; with nothing open, stops listening |
| `/`, `Ctrl` / `⌘` + `F` | Finds in this book |
| `Enter`, `Shift` + `Enter` | In the search, goes to the next or the previous place |
| `F3`, `Ctrl` / `⌘` + `G` | Goes to the next place from the book text as well; with `Shift`, to the previous one |
| `Esc` | In the search, goes back to my page, then closes the search |
| `Space` | In Pacer and Flash, pauses and goes on |
| `←` `→` | In Pacer and Flash, one sentence back or forward |
| `↑` `↓` | In Pacer and Flash, faster or slower |
| `Esc` | In Pacer and Flash, ends the run and shows how it went |
| `Enter` | In Skim, brings back the whole paragraph the word cursor is in |
| `T` | With translation on, turns the page into the other language and back; hold it to glance at the English |
| `?` | Shows every key, also from the keyboard button in the reader toolbar |

## Install it, and read offline

DeepRead can be installed as an app: **Install** in the address bar or menu of Chrome, or **Share → Add to Home Screen** on an iPhone. It then opens without the browser's bars, and the **Continue reading** shortcut opens the book you read last.

On an iPhone or iPad, DeepRead needs iOS 15.4 or later.
Before iOS 17 the settings and menus open in a simpler way, but do the same.

- A chapter you have opened opens again with no network, with its pictures, and your place is sent when the network returns.
  A translation you have read there opens again too.
  Explanations, word cards and new translations need a connection.
  A chapter whose translation is not on this device says so in one line, once for all the chapters like it that follow, and the translation is asked for by itself when DeepRead answers again.
- To read a whole book offline, choose **Keep on this device** in the book's menu on the shelf.
  DeepRead brings every chapter with its pictures, one after another, starting where you are, and the shelf shows how far it is.
  You can go on reading meanwhile, but leave DeepRead open until it is done.
  Translations that are already made come with the book, in the language you have chosen; none is made for this.
- A book that is kept has a small device mark on the shelf, and its menu says **Remove from this device**.
  That takes only the copy away: the book stays in your library.
- If you choose **Stop keeping**, or the device has no more room, the chapters that came stay, and **Keep the rest** goes on from there.
  After a lost connection or a closed page it goes on by itself, the next time your library is open and DeepRead can be reached.
- When the text of a kept book changes, after **Fix broken text** or a text check, DeepRead brings the new text by itself.
  A book that is removed, or no longer shared with you, goes from the device too.
- With no network, the shelf says which books can be read, and shows the others paler.
- When the connection is so weak that no answer comes, DeepRead shows what is kept on the device after 6 seconds, and what you open next after 1 second.
  An answer that comes later is still used.
  If it names a place you have read to on another device, the book opens there, unless you have already begun to read.
- Your place is the last one saved, on whichever device that was.
  When a page saves over a place it had not seen, because you read on elsewhere meanwhile, a line at the foot says "You were last at" that chapter, with **Go there**.
  The page never moves by itself, and from there **Back to my page** and **Read from here** work as they do from the notebook.
  The line goes when you have used it, close it, or read on for two screens, and after a week.
- **My words** and **My connections** can be read offline, as they were when DeepRead was last reachable, with your own changes since.
  If a list was never loaded on this device, only your own waiting changes are shown, and the page says so.
- Offline, **Find in this book** searches the chapters that are on this device. Searching all books and showing saved bookmarks need a connection.
- The shelf keeps up to 200 covers on the device: they are there at once when you open DeepRead, and offline too.
- The offline copies belong to whoever is reading. Signing out or switching profile deletes them from that device.
  They also go when a sign-in ends, 30 days after you signed in: sign in again and keep the book again.
  In the last 7 days the book's menu says until which day it stays.
  Notes, places, words and connections that DeepRead has not saved yet stay in the browser for their own reader, and are saved when that reader is back.
  How long they read in the last few days stays there too, and nobody else is shown it.
- On an iPhone or iPad, add DeepRead to the Home Screen first, open it from there, and keep your books there.
  The app on the Home Screen has its own copies, and Safari may delete the copies of a tab after 7 days of use without a visit to DeepRead.
- A chapter that is not on the device cannot be read offline: the page says so, and lists the chapters that can.
- After an update, DeepRead shows **Reload** and changes nothing until you tap it.

Installing and offline reading need the production server (`pnpm build`, then `pnpm start`) on `127.0.0.1` or an `https` address. The development server does neither.

## Troubleshooting

<details>
<summary><b><code>deepread: command not found</code></b></summary>

Open a new terminal window: the installer added the command to your PATH, and only new windows see it.
You can also start DeepRead directly with `node ~/DeepRead/scripts/deepread.mjs`.

</details>

<details>
<summary><b>"DeepRead could not start" or port 8787 is in use</b></summary>

Another program uses that port.
Start DeepRead on another one: `DEEPREAD_PORT=8790 deepread`.

</details>

<details>
<summary><b>Explanations say "not signed in"</b></summary>

Open a terminal and sign in to your AI helper once: run `claude` for Claude Code, or `codex` for Codex.
Then press **Try again** on the card.

</details>

<details>
<summary><b>Explanations say "DeepRead needs an AI helper"</b></summary>

No AI helper is set up on this computer.
Install Claude Code or Codex as shown in [AI helpers](#ai-helpers), or set up the [API Model](#the-api-model), then open **Aa → Reader preferences** in the reader.

</details>

<details>
<summary><b>Explanations say "You do not have an AI helper yet"</b></summary>

With profiles on, the admin decides who may use which AI helper.
Open **Aa → Reader preferences**, find the helper you would like under **AI helper**, and press **Ask** beside it.
The admin sees your request on their page, and the helper works for you as soon as they switch it on.
Reading and listening work in the meantime.

</details>

<details>
<summary><b>Explanations say "You have used today's 100 requests"</b></summary>

The admin limits how many questions each reader may ask of the API Model in a day, so one reader cannot use up the credit.
The count is one for all the API Model's services, so an answer from a second model in Ask uses it too.
It starts again tomorrow, or the admin can raise the limit on their page: for everyone with **Daily limit** under **AI services**, or for one reader with **Daily limit** in that reader's AI window.

</details>

<details>
<summary><b>The API Model says its key was refused, or is out of credit</b></summary>

For the admin: the key is wrong, was revoked, or the account behind it has no credit left.
Replace the key (**Change** on its service, under **AI services** on the admin page) or add credit at the service, such as [openrouter.ai](https://openrouter.ai), then press **Test** beside the model.

</details>

<details>
<summary><b>Adding a book says it is a scan</b></summary>

The pages are pictures, not text.
DeepRead tries local text recognition when Tesseract is installed on the server. On Ubuntu/Debian, install it with `sudo apt-get install tesseract-ocr tesseract-ocr-eng`; on macOS, use `brew install tesseract`.
For other languages, install their Tesseract language data and set `DEEPREAD_OCR_LANG` (for example `eng+ben`) before starting DeepRead.
If recognition cannot recover enough words, find a version whose text you can select, or run it through OCR first (for example with `ocrmypdf`), then add the new PDF.

</details>

<details>
<summary><b>Where are my books and notes?</b></summary>

By default, in `~/DeepRead/data`.
Copy that folder to back them up.
`deepread update` never touches it.
If you chose Cloudflare R2, they are in your bucket instead (see [Keep your books in Cloudflare R2](#keep-your-books-in-cloudflare-r2)).
The `data` folder then holds only a few small things, such as your AI helper choice.
With profiles on, each profile's books are in a folder of their own, under `profiles`.

</details>

<details>
<summary><b>I forgot a profile's code</b></summary>

The admin can set a new one.
Open http://127.0.0.1:8787/admin, sign in with the admin passkey, choose **Edit** on that profile, and type a new code (see [Read together](#read-together-profiles-and-sharing)).
That profile is signed out everywhere, and it opens again with the new code.
DeepRead keeps each code only in a scrambled form, so the old one cannot be read back.

</details>

<details>
<summary><b>I forgot the admin passkey</b></summary>

The admin passkey is the `ADMIN_PASSKEY` line in the `.env` or `.env.local` file in your DeepRead folder.
Open that file in a text editor to read it.
To choose a new one, change that line and restart DeepRead.
Everyone is then signed out and signs in again.
This is the only place the admin's code can be changed: /admin cannot do it.

</details>

<details>
<summary><b>Everyone was signed out</b></summary>

The most likely reason is that the sign-in secret was removed.
It is the file `session-secret` in the `data` folder, and deleting it signs everyone out at once.
Changing `ADMIN_PASSKEY` does the same.

If only one profile was signed out, its code was changed, which signs that profile out everywhere.
A sign-in also ends by itself after 30 days.

Either way, choose your profile and type its code again.

</details>

<details>
<summary><b>A profile's sign-in is locked</b></summary>

After 5 wrong codes in a row, DeepRead locks that profile's sign-in on that device for 5 minutes.
Each further lock on the same device lasts twice as long, up to a day.
Other devices are not locked, so someone guessing on one device cannot lock you out of yours.
Wait, then type the right code.
If the code was forgotten, the admin can set a new one in /admin.
Restarting DeepRead also clears the lock.

</details>

<details>
<summary><b>The natural voice will not turn on</b></summary>

Open **Voice settings** from the player or **Aa → Reader preferences**, and read the line under **Read-aloud voice**: it says why.
A message about the graphics card means this browser has no WebGPU, so try a recent Chrome or Edge.
A message about speed means this computer could not make speech as fast as it is read, so DeepRead keeps the voice built into it.
A message that the voice stopped the page means the device ran out of memory while loading it, so DeepRead does not load it again by itself.
DeepRead remembers both in this browser.
To have it try once more, or if the download stopped partway (check your connection first), choose **This device** and then **Natural** again.

</details>

<details>
<summary><b>A shared book is gone from my library</b></summary>

Its owner stopped sharing it, removed it, or the profile it came from was deleted.
If the owner shares it again, it comes back with your place and notes as you left them.
If the book or the profile was removed, what you kept of it went with it.

</details>

## Read on your phone

With a developer setup (see [For developers](#for-developers)), run:

```bash
pnpm phone
```

`pnpm phone` runs the development server, so a phone reading this way cannot install DeepRead or open it with no network (see [Install it, and read offline](#install-it-and-read-offline)).

This runs DeepRead and shares it through a [Cloudflare quick tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/) (needs `cloudflared`, on macOS `brew install cloudflared`).
It prints a link to open on your phone.
The link carries a secret key, kept in `data/remote-key`, that unlocks DeepRead on that device.
Without the key, the tunnel answers nothing but the empty page shell.
Anyone who has the link can use DeepRead and your AI helper's usage, so do not share it.

## Host it on a server

To let the people you read with use DeepRead from anywhere, put it on a server at its own web address, such as `https://read.example.com`.
They open the address, tap their profile and type their code, with nothing to install and no key link.

Set `DEEPREAD_PUBLIC_URL` to that address and turn profiles on with an `ADMIN_PASSKEY` of 12 characters or more; DeepRead refuses to start without them.
**[Host DeepRead on your own server](docs/self-hosting.md)** walks through the whole setup on a Linux server: Node.js, a service that restarts on its own, HTTPS with Caddy or nginx, Cloudflare in front, backups, updates, and the problems people run into.

## Keep your books in Cloudflare R2

By default your books stay in the `data` folder on your computer.
If you would rather keep them online, DeepRead can keep them in a [Cloudflare R2](https://developers.cloudflare.com/r2/) bucket, which is a storage folder in your own Cloudflare account.
Then your library does not depend on this one computer.
You can also set the most space your books may take, whether they are kept on your computer or in R2.

What goes into the bucket: each book's PDF, its parsed text, its cover, the AI answers saved for it, its translated chapters, and your notes.
With profiles on (see [Read together](#read-together-profiles-and-sharing)), the list of profiles and the shares go there too.
A few small things always stay on your computer: your AI helper choice, the chapter translation settings, saved quick word translations, the folder DeepRead keeps for Codex, the phone key, the sign-in secret that profiles use, and a book's file while it is being added.

1. In your Cloudflare account, create an R2 bucket.
2. Still in Cloudflare, open **R2**, then **Manage API tokens**, then **Create API token**.
   Give the token **Object Read & Write** on your bucket.
   Cloudflare then shows an access key id, a secret access key and an endpoint (a web address ending in `r2.cloudflarestorage.com`).
3. Open Terminal and make your settings file from the template that comes with DeepRead:

   ```bash
   cd ~/DeepRead
   cp .env.example .env.local
   ```

   If you installed DeepRead into another folder, use that folder instead of `~/DeepRead`.
4. Open `.env.local` in a text editor (on a Mac, `open -e .env.local` does it) and fill it in.
   It looks like this, with your own values in place of the `<...>` parts:

   ```bash
   DEEPREAD_STORAGE=r2
   DEEPREAD_STORAGE_LIMIT=8GB
   DEEPREAD_R2_ENDPOINT=https://<account_id>.r2.cloudflarestorage.com
   DEEPREAD_R2_BUCKET=<bucket-name>
   DEEPREAD_R2_ACCESS_KEY_ID=<access-key-id>
   DEEPREAD_R2_SECRET_ACCESS_KEY=<secret-access-key>
   DEEPREAD_R2_PREFIX=deepread/
   ```

5. Stop DeepRead (press `Control` and `C` in its Terminal window) and start it again with `deepread`.

What each setting means:

- `DEEPREAD_STORAGE` is `local` (the default, your computer's `data` folder) or `r2`.
- `DEEPREAD_STORAGE_LIMIT` is the most space your books may take, for example `8GB`, `500MB` or `1.5TB`.
  Here 1 GB is 1000 MB.
  Write `GiB` or `MiB` to count in 1024s instead.
  Leave it empty for no limit.
  With profiles on, the limit is shared: every profile's books count toward it together.
- `DEEPREAD_R2_ENDPOINT` is the endpoint Cloudflare showed you.
  If your bucket belongs to a region group such as the EU, use the endpoint that has it, like `https://<account_id>.eu.r2.cloudflarestorage.com`.
- `DEEPREAD_R2_BUCKET` is your bucket's name.
- `DEEPREAD_R2_ACCESS_KEY_ID` and `DEEPREAD_R2_SECRET_ACCESS_KEY` are the two keys Cloudflare showed you.
- `DEEPREAD_R2_PREFIX` is the folder inside the bucket that DeepRead uses, `deepread/` unless you change it.
  The bucket can hold other things too: DeepRead does not list, count or remove anything outside that folder.

DeepRead reads `.env.local` first, then a file called `.env` in the same folder.
A value in `.env.local` wins over `.env`, and a value you already set in Terminal wins over both.
`.env.local` holds your secret key, and Git ignores it.
Do not share it.

When DeepRead starts it checks the bucket.
If a setting is wrong, such as a bad key, a missing bucket or no way to reach Cloudflare, it stops and says what is wrong in a plain sentence.
Otherwise the start-up message says where your books are kept and what the limit is.
Under your books, the library shows a quiet line such as "Your books take 1.2 GB, kept online." (or "kept on this computer").
It shows what is kept and never how much room the limit leaves.

When adding a book would go past the limit, DeepRead does not add it.
The library says the book could not be added because there is no room, how much your books take of what they may use, and how much the new book needs.
Remove a book to make room.

To go back to your computer, set `DEEPREAD_STORAGE=local` and restart.
Books already in the bucket stay there, and the library shows the books in the place you chose.

### Move the books you already have

If you already have books on your computer, copy them into the bucket once:

1. Stop DeepRead.
2. Check that `.env.local` is filled in with `DEEPREAD_STORAGE=r2`.
3. In Terminal, run:

   ```bash
   cd ~/DeepRead
   pnpm storage:migrate
   ```

   If Terminal does not know `pnpm`, `npm run storage:migrate` does the same.
4. Start DeepRead again.

It copies every book the bucket does not have yet, with its notes and saved AI answers, and the lists of pinned books, kept words, connections and reading days.
With profiles on, it also copies the profiles, each with its books and photo, the books shared between them with what readers kept of them, and the list of profiles last.
If the bucket already has profiles of its own, it copies none from your computer: the two lists are not merged.
It skips books that are already in the bucket, and books that would not fit under your limit.
It never changes or removes anything on your computer, so your `data` folder stays as it was.
Run it only while DeepRead is stopped.

### Encrypt your books

By default your books sit in the `data` folder or the R2 bucket as ordinary files, so anyone who gets a copy of either can read them.
To lock them, give DeepRead a key:

1. Make one: `openssl rand -hex 32` prints 64 hexadecimal characters.
2. Keep a copy somewhere safe and apart from the books, such as a password manager.
   Never put it in the bucket, in the `data` folder, or in Git.
3. Put it in `.env.local` as `DEEPREAD_ENCRYPTION_KEY=` followed by the key, and restart DeepRead.
   The start-up lines then say "Books are encrypted at rest."
4. To lock the books you already have, stop DeepRead and run `pnpm storage:encrypt`.
   It encrypts each file in place, skips the ones that are already encrypted, and is safe to stop and run again.

New books are encrypted as they are added.
Books you already have stay readable until you run the command, so turning the key on never breaks a library.
If you use R2 and have books on your computer too, run `pnpm storage:migrate` first and `pnpm storage:encrypt` after it.

What is encrypted: the books, their notes, covers and saved AI answers, the pinned books, the kept words and connections, how long each reader read, and the list of profiles, whether they are in the `data` folder or the bucket.
What an encrypted copy gives away: the names of the files, which include a short form of each book's title and the profile's id, and how big each file is.
What is not covered: anyone who can run DeepRead on this computer, or who can read `.env.local`, can read everything.
Encryption keeps your books private; it does not stop someone who can write to your bucket from putting in a plain file of their own, or an older copy of a file, which DeepRead would read as it finds it.
The one file it protects against that is `profiles.json`, the list of profiles and their code hashes: once DeepRead has seen it encrypted (it notes that in `profiles-encrypted` in the data folder on this computer) it refuses an unencrypted one, so a plain copy with a code someone knows cannot be put in its place.
So give the R2 token that DeepRead uses to nobody else, and make a token for any other tool read-only.
The Claude Code and Codex helpers that DeepRead starts do not receive the key, your R2 secrets, the API key, the voice box's token or the admin code.
A few small files stay as plain text in the `data` folder: `openrouter.json` (the API keys, readable only by you), `openrouter-usage.json`, `locks.json`, `settings.json`, `translate-cache.json`, `session-secret`, `remote-key` and `codex-home/`, and `tmp/` while a PDF is being read.

Two things to know before you turn it on:

- If you lose the key, you lose the books.
  Nothing can open them without it, and the key cannot be changed later.
- DeepRead stops at start-up with a message that names `DEEPREAD_ENCRYPTION_KEY` when the key is missing or wrong, so a mistake never shows up as a book full of nonsense.

## Read together: profiles and sharing

By default DeepRead has one library and no sign-in.
That suits one person on one computer, and it stays that way until you turn profiles on.
If several people read on the same DeepRead, such as a family, a class or a book club, you can give each of them a profile, like "Who's watching?" on a streaming service.
Everyone picks their own picture, types their own code, and reads in their own library, and anyone can [share a book](#13-share-a-book) with the others.

### Turn profiles on

1. Think of a long passphrase for the admin, such as several unrelated words in a row.
   Anyone who knows it can manage every profile, so keep it to yourself.
2. Open Terminal and make your settings file from the template that comes with DeepRead:

   ```bash
   cd ~/DeepRead
   cp .env.example .env.local
   ```

   Skip this step if you already have a `.env.local` or `.env` file in that folder, for example from the R2 steps above: the copy would replace it.
   If you installed DeepRead into another folder, use that folder instead of `~/DeepRead`.
3. Open the file in a text editor (on a Mac, `open -e .env.local` does it) and add these lines, with your own values in place of the `<...>` parts:

   ```bash
   ADMIN_PASSKEY=<a long passphrase>
   ADMIN_NAME=<your name>
   ```

4. Stop DeepRead (press `Control` and `C` in its Terminal window) and start it again with `deepread`.

`ADMIN_PASSKEY` turns profiles on, and it is also the admin's code.
`ADMIN_NAME` is the name on the admin's profile.
It is optional: when you leave it out, the name is `Admin`.
DeepRead reads these two settings the same way as the R2 ones: `.env.local` first, then `.env`, and a value you already set in Terminal wins over both.

The first time DeepRead starts with profiles on, the books already in your library move into the admin's profile.
Nothing is lost, and the other profiles you add later start empty.

Without `ADMIN_PASSKEY`, DeepRead works exactly as before: one library, no sign-in.

### Who's reading?

With profiles on, DeepRead opens on **Who's reading?**, which shows every profile's picture and name.
Click yours and type its code.
You stay signed in on that browser for 30 days.
To read as someone else, open the profile menu at the top of the library and choose **Switch profile**.
Your own profile, marked with a green check, opens without a code; anyone else's asks for theirs.
**Sign out** in the same menu ends your sign-in on that browser.
Coming back to your own profile after reading as someone else asks for your code again.
If you switch profile in another tab, this one follows when you come back to it; a book that is open stays until you leave it, and what you do in it is kept for you, never saved for the other reader.

<table><tr><td><img src="docs/images/whos-reading.webp" alt="The Who's reading page: a picture and name for each profile, with the badges Admin, Editor and Kid" width="900"></td></tr></table>

A profile can carry a small badge beside its name, such as **Editor** or **Kid**, which the admin chooses.

### What each profile gets

- Its own library: its own books, reading progress, notes, saved answers, kept words and connections.
  Other profiles cannot see them, but for highlights in a shared book that it lets a friend see (see [Sharing a book](#sharing-a-book)).
- Its own **Your reading**, which even an admin reading as that profile cannot see.
- Its own picture: one of the built-in ones, or a photo the admin uploads.
- Its own code, which it types to sign in.
- The books other profiles share with it, to read (see [Sharing a book](#sharing-a-book)).
- The AI helpers the admin gives it, and none until they do (see [AI helpers for each profile](#ai-helpers-for-each-profile)).
- The same storage limit as everyone else.
  `DEEPREAD_STORAGE_LIMIT` is shared by all profiles, so the books of every profile count toward it together.
  The line under the shelf shows only that reader's own books, such as "Your books take 1.2 GB, kept on this computer."
  What other profiles keep is never sent to a reader's browser, but for the highlights they let that reader see, and when the shared room is full the message says so without saying how much the others keep.

### Sharing a book

How to share a book is in [Share a book](#13-share-a-book).
These are the rules behind it:

- Only a book's owner can change it, rename it or share it.
  Everyone it is shared with reads it.
- A shared book is read from its owner's copy, so it takes no extra room, and it shows the owner's name on the reader's shelf.
  A reader it is shared with cannot download its PDF; that stays with the owner.
- Each reader keeps their own place, notes and saved answers for it, in their own profile.
- Highlights can be seen only between the owner and a reader of the book, one person at a time, after the one who made them says yes.
  Two readers of the same book are not told of each other.
- The yes ends with the share: sharing the book again, with **Undo** too, asks for it again.
- Nobody can say yes for someone else, the admin included.
- Stopping a share hides the book and keeps what the reader made, so sharing it again brings it back as they left it.
- A reader can remove a shared book from their own library, which ends that share and leaves the owner's book alone.
- If the owner removes the book, or the admin removes a profile, the shares that go with it end and what others kept of that book is removed too.
- The admin sees every share on the dashboard under **Shared books**, and can stop any of them.
- Sharing needs profiles: without them there is nobody to share with.

### AI helpers for each profile

A new profile has no AI helper.
Claude Code and Codex run under the admin's own sign-in and the API Model runs on the admin's key, so the admin decides who may use which.
The API Model is shared one service at a time, whole or only the models you tick (see [More services and models](#more-services-and-models)), so two readers can have different models of one service.
A reader sees all three in **Aa → Reader preferences**, under **AI helper**, each in the state it is in for them:

- **Given to them.** It can be picked, and says who shared it: "Shared with you by Arafat."
- **Installed but not given.** It is greyed, says "Needs Arafat's approval", and has an **Ask Arafat** button.
  After they press it, it says "Asked Arafat. Waiting for the answer."
- **Given, but nothing can answer just now.** It is greyed and says "Not available right now. Ask Arafat."
- **Not there.** It is greyed with the reason, such as "Not available here."

A request reaches the admin without anyone having to look for it:

- When something is waiting, the admin page opens with a **Waiting for you** box that says who asked for which helper and how long ago, with **Approve** and **Not now** on each line.
  **Approve** gives the helper at once, and **Not now** answers the request without giving anything.
  A reader who asked for the API Model is listed as asking for an AI service: tick the services to share with them, then press **Approve**.
  With only one service that could answer them, it is ticked already.
- The page checks for new requests every 15 seconds and when you come back to its tab, so a request appears without reloading.
- The tab title carries the count, for example "(2) Admin - DeepRead", and the profile menu shows it on the admin's picture and beside **Admin**.
- The profile's row names the helpers it asked for, for example **Asked for Claude Code, Codex**.

To give something without waiting for a request, press **AI helpers** on a profile's row.
The window says what that person gets now, then has a switch for each of your services under **Your AI services**, with the models each one gives, and one for Claude Code and Codex under **On this server**.
A helper that this server does not have, or a service with no model on offer, cannot be switched on.
Taking one back takes effect at once, and a reader who was using it moves to another they have, if they have one.
The admin's own profile can use everything that works.

If you had the API Model set up before services could be shared one by one, each reader who had it keeps the service of your usual model and nothing else.
The other services are yours alone until you share them, and where no usual model was set, readers keep none.

When a reader selects a passage to explain, the bar over it says the help is a gift: "AI help is on the house, from your admin".
Without profiles there is no admin to ask: whoever reads uses what is on the computer.

### The admin dashboard

The admin adds and changes profiles on one page.
Open http://127.0.0.1:8787/admin, or choose **Admin** in the profile menu (only the admin sees it).
Sign in with the admin passkey.
From there you can:

- **Add a profile.**
  Give it a name, a code of 6 to 64 characters, and one of the built-in pictures.
  You can also give it a badge: a small label of up to 20 characters, such as Editor or Kid, shown beside its name on **Who's reading?**.
- **Edit a profile.**
  Rename it, give it a new code, pick another picture, upload a photo (a PNG, JPEG or WebP of up to 5 MB), or remove the photo.
  Change or clear its badge, yours included: the admin's badge reads **Admin** until you choose another word, and goes back to it when you clear it.
  A new code signs that profile out everywhere.
- **Sign a profile out everywhere.**
  Every phone and computer it is signed in on goes back to **Who's reading?**.
  Use it when a device is lost or was borrowed: **Sign out** in the profile menu only signs out the device you are on.
- **Delete a profile.**
  Its books, notes and saved answers are removed for good, so DeepRead asks you to confirm first.
  The admin's own profile cannot be deleted.
- **Answer requests for AI.**
  **Waiting for you** at the top lists what readers asked for, with **Approve** and **Not now** on each.
- **Give AI helpers.**
  **AI helpers** on a profile's row switches Claude Code, Codex, each of your AI services and AI translation on or off for that reader, shows what they get now, and shows what they have asked for.
  **Daily limit** at the foot of that window says how many requests they made today and to which models, and lets you keep them at everyone's limit, give them a number of their own, or take the limit off.
  It counts requests to your AI services only: Claude Code and Codex have no daily limit.
- **Set up the API Model.**
  Under the profiles, the **AI services** card shows whether it works (**Ready** or what it still needs), the usual model and its service, how much credit the key has used, and how many requests were made today.
  Below that is each service with who it is shared with and a **Share** button, then its key and its models: **Test**, **Make usual** and the **In Ask** switch beside each model, **Add a model** under them, and **Add a service** for one more (see [More services and models](#more-services-and-models)).
  A service is OpenRouter, Anthropic, another OpenAI-compatible API such as OpenAI, DeepSeek or Groq, Ollama or LM Studio on a computer of your own, or any other address that answers the way OpenAI's API does.
  Then come the daily limit with a button to change it, and **Who gets what**: each reader with what they get in words, a bar for how much of the day's limit they have used, which models their requests went to, and a **Change** button that opens their AI window.
  A reader who asked for an AI service is marked, with a **Choose** button.
- **Turn chapter translation on or off.**
  The **Chapter translation** card under **AI services** lets readers show chapters in their language or not, chooses what translates them, and has a **Try it** button that translates a sample sentence.
  **Automatic** uses AI for the readers you allow, and Microsoft, then Google, for everyone else or when the AI fails.
  **AI only, book-aware** uses only AI for the text, which reads the book around each paragraph, and shows an error instead of a lesser translation when it cannot (code, tables and text with no words still go to the free services); a reader you have not allowed cannot translate at all.
  **Microsoft Translator** and **Google Translate** are the free services alone.
  **Which AI** chooses what translates every book without a choice of its own: Claude Code with the Claude model you want, Codex, or any model under AI services; left alone, it is the usual AI helper.
  **Who can use AI translation** has a switch for each reader, off until you turn it on.
  They need no AI helper of their own for it: it runs on yours, and each request to an API service counts in their day.
  The admin can always translate.
- **Check scans and damaged PDFs.**
  On the **PDF review** card, an AI repairs the doubtful pages of new uploads (see [PDF review](#pdf-review)).
- **See and stop shared books.**
  Under the profiles, **Shared books** lists every book one profile shares with another, with a **Stop sharing** button on each.
- **Read as a profile.**
  You see DeepRead the way that person does, with a banner at the top that says who you are reading as.
  Their **Your reading** stays closed to you, and nothing you read as them is counted.
  Press **Back to** and your own name in the banner (for example **Back to Admin**) to return to your own library.

<table><tr><td><img src="docs/images/admin.webp" alt="The admin page: a Waiting for you box with two requests for AI helpers and an Approve button on each, then each profile with how many books it has, the AI services it uses and its buttons, and the list of shared books below" width="900"></td></tr></table>

<table><tr><td><img src="docs/images/api-model.webp" alt="The AI services card: Anthropic with the usual model Claude Haiku 5.5, shared with Mina and Sam, and OpenRouter with DeepSeek V3 and Qwen3 235B, shared with Mina, a Share button on each service, an In Ask switch beside each model, the daily limit, and what each person gets" width="900"></td></tr></table>

<table><tr><td><img src="docs/images/translation-admin.webp" alt="The Chapter translation card: On for readers, a switch to let readers translate chapters, what translates them (Automatic, AI only, Microsoft Translator or Google Translate), which AI, a switch for each reader who may use AI translation, and Try it with a sample sentence and its Bangla translation" width="900"></td></tr></table>

DeepRead keeps each code only in a scrambled form, so nobody, the admin included, can read one back.
If someone forgets theirs, give that profile a new one.
The admin's code is the one exception: it can only be changed by editing `ADMIN_PASSKEY` in `.env` or `.env.local` and restarting DeepRead.
That signs everyone out, so they type their codes again.

### PDF review

Scans and damaged PDFs often come out with wrong letters or mixed-up lines.
With PDF review on, an AI that can see pictures looks at just those pages after an upload and repairs the text.
It repairs text that is there: a scan has text only when [Tesseract](docs/pdf-import.md) is installed on the server.
It is off until you turn it on, on the **PDF review** card of the admin page.

<table><tr><td><img src="docs/images/pdf-review.webp" alt="The PDF review card: On, checked by Claude Haiku 5.5 at Anthropic, a switch to check new PDFs, a switch for each person, how many pages of one book are checked, and how the last check went" width="900"></td></tr></table>

- **Checked by** is the model that does the reading: any model of any service on the **AI services** card, offered in Ask or not.
  Choosing one tries it on a sample page first, and it is kept only if it could read that page.
- **Check new PDFs** turns the check on and off.
  Turning it on with nobody chosen chooses your own profile.
- **Whose PDFs** has a switch for each person.
- **Pages of one book** limits how many doubtful pages of one book are checked.

The doubtful pages of those people's PDFs are sent to that model's service, as pictures with the text read from them.
This does not share the service with anyone: they get no model from it, and it does not count against their day.

On the shelf, a book being checked shows how far the check is.
Its owner can open it and press **Read now**, which ends the check and opens the book with no repairs.
Until it is started, a checked book says how many pages were repaired, or **Text checked** when there was nothing to repair.
If a check failed, the book can be read as it is, and its owner can press **Try again** before starting it.
Once someone has a place or notes in a book, its text is not changed.

If you set PDF review up before it used your AI services, its address and key keep working until you choose a model; choosing one erases them.

### The passkey and the lock

- Choose a long `ADMIN_PASSKEY`.
  When DeepRead starts, it warns you if the passkey is shorter than 12 characters.
- The passkey lives only in `.env` or `.env.local` on this computer, and Git ignores both.
  Do not commit it, paste it into a chat, or share it.
- 5 wrong codes in a row lock that profile's sign-in on that device for 5 minutes, and each further lock there lasts twice as long, up to a day.
  Wait, and then type the right code.

### Where it is kept

- `profiles.json` is the list of profiles.
  It sits next to the books: in the `data` folder, or in your R2 bucket folder.
- Each profile's books are under `profiles/<id>/books/`, in the same place.
- `shares.json` says who shares which book with whom, in the same place.
- What a profile keeps of a book shared with it (its place, notes and saved answers) is under `profiles/<id>/shared/`.
- The books a profile pinned are in `profiles/<id>/pins.json`, or `pins.json` next to `books/` without profiles.
  The book itself stays in its owner's folder.
- The words a profile kept are in `profiles/<id>/words.json`, and its connections in `profiles/<id>/connections.json`; without profiles, both files are next to `books/`.
- How long a profile read on each day is in `profiles/<id>/reading.json`, or `reading.json` next to `books/` without profiles.
- The sign-in secret is a file named `session-secret` in the `data` folder, on this computer even when your books are in R2.
  Deleting it signs everyone out.

### Turn profiles off

Remove the `ADMIN_PASSKEY` line from `.env.local` or `.env` and restart DeepRead.
It then works exactly as before: one library, no sign-in.
Nothing is deleted by this: `profiles.json`, `shares.json` and the profiles' books stay where they are, and setting `ADMIN_PASSKEY` again brings the profiles back.
The one library you see without profiles does not include the books kept in profiles.

## How it works

```mermaid
flowchart LR
    PDF[Book PDF] --> Parser
    Parser -->|chapters and paragraphs| Library[(Library in the data folder or an R2 bucket)]
    Library --> Reader[Reader in the browser]
    Reader -->|tap or select| Server
    Server -->|prompt with surrounding paragraphs| AI[Claude Code, Codex or an API model]
    AI -->|streamed answer| Reader
    Server <-->|answers by prompt and model| Library
    Reader <-->|notes, one change at a time| Server
```

### The parser

PDFs store positioned glyphs, not paragraphs, so the parser rebuilds the book:

- Chapters come from the PDF outline when there is one. Without one they come from the headings on the pages, or from the book's own contents page.
  Where nothing names them, the book is split into parts of about ten pages that start at a paragraph, and the chapter list says so.
- Front matter (title page, copyright, contents) and back matter (notes, index, appendices, Project Gutenberg's header and licence) are marked as such, so the reader can skip them.
- Running headers, footers and page numbers are removed.
- Lines are joined into paragraphs, hyphenated line breaks are healed, and paragraphs that continue across a page break are stitched back together.
- Words cut in two are made whole, so they read and sound right: soft hyphens that pdf.js leaves out are taken from the page's glyphs, and in English books false spaces inside a word ("exam ples") are closed when the word list and the book itself agree.
- A picture or a box with running prose printed on it, such as the paper of a scan saved with its own text, is background: it neither cuts the text into lines nor shows up as a figure.
- Scanned PDFs and unreadable text layers are recognized locally with Tesseract when installed. Failed recognition produces a clear message; recognition never sends a document anywhere. Only [PDF review](#pdf-review), once the admin turns it on, sends doubtful pages to an AI service.
- Parsing runs in a worker thread with a hard timeout, so a malformed PDF cannot hang the server.

Checked against the raw text layer of an 86 page novel, the parsed book kept 36,353 of 36,358 words (99.98%).
Every upload runs the same kind of check, and the book carries a warning naming the pages if text was lost.
A 527 page book parses in about a second.

### The library

The library keeps its files in an `ObjectStore` ([`server/storage.ts`](server/storage.ts)).
A store knows only keys and bytes: it can read, size, stream (all of an object, or a byte range of it, for the PDF), write, put a file, download, list, and remove one object or everything under a prefix.
It knows nothing about books: [`server/library.ts`](server/library.ts) gives the keys their meaning.

There are two stores.
The local one keeps each object as a file under the data folder, at its key, and writes it atomically through [`server/atomic-write.ts`](server/atomic-write.ts).
The R2 one ([`server/storage-r2.ts`](server/storage-r2.ts)) uses `@aws-sdk/client-s3` against R2's S3 API.
It puts every key under the configured prefix (`deepread/` by default), so the bucket can hold other things.
When DeepRead starts it checks the bucket with `HeadBucket`, and stops with a plain sentence if it cannot use it.
It is loaded with a dynamic import only when `DEEPREAD_STORAGE=r2`, so a library on your computer never loads the SDK.
[`server/storage-config.ts`](server/storage-config.ts) turns the settings into a config, or into a sentence that says which setting is wrong.
[`server/env.ts`](server/env.ts) reads them from `.env.local`, then `.env`, and a file never overrides a variable that is already set.

Each book is a folder of keys:

```text
books/<id>/source.pdf
books/<id>/book.json
books/<id>/meta.json
books/<id>/notes.json
books/<id>/cover.webp            (cover.jpg where WebP cannot be written)
books/<id>/cache/<sha256>.json   (one saved AI answer)
words.json                       (the words kept in My words)
connections.json                 (the lines connected in My connections)
reading.json                     (how long the reader read on each day, for Your reading)
```

`words.json` sits beside the books, not inside one, so a word outlives its book; each word carries its own line, meaning, and book and chapter titles ([`server/routes-words.ts`](server/routes-words.ts)).
`GET /api/words` lists them, `PUT /api/words/:id` keeps one and `DELETE /api/words/:id` removes it, one word at a time so two devices never overwrite each other's list.
A `words.json` that cannot be read refuses changes rather than being overwritten.

`connections.json` is kept the same way, beside the books, because a connection can join two of them ([`server/routes-connections.ts`](server/routes-connections.ts)).
Each connection carries both lines with their book and chapter titles, the reader's own words for why, and when it was made.
`GET /api/connections` lists them, and `PUT` and `DELETE /api/connections/:id` change one at a time.
`GET /api/connections/passages` answers with what the reader saved in each book on their shelf, a part at a time, for choosing the other line.

`reading.json` holds a row for each day and device: the date where the reader was, the seconds read, the seconds listened and the words passed, and never which book ([`server/routes-reading.ts`](server/routes-reading.ts)).
A device sends its own totals for a day, and the larger of two is kept, so sending again never counts twice; days are dropped after 400.
`GET /api/reading` answers with the record, `PUT /api/reading/days` takes a device's totals, `PUT /api/reading/on` turns the counting on or off, and `DELETE /api/reading` clears it.
Each clear raises a number in the record, and totals sent with an older number are ignored, so a device that was offline cannot bring cleared days back.
All four answer the admin's **Read as** session with 403 and the code `reading_private`.

`meta.json` is written last and removed first, so a book exists exactly while its `meta.json` does.
It holds everything the shelf shows, so listing the library never opens `book.json`.
If DeepRead stops while a book is being added or removed, what is left has no `meta.json`, so no listing shows it.
The first time the library is used after a start, it clears every book folder without a `meta.json` (only folders named like a book id), and its local `tmp` folder.
That listing is then kept in memory, with each `meta.json` once read, so later visits to the library ask the store nothing; every change DeepRead makes updates both.

An upload is written to `tmp` in the data folder on this computer and parsed there, whatever the store, because the parser reads a file.
It is then stored, with `meta.json` last.
Adding books runs one at a time, so two uploads cannot both fit in the room left for one.
A book that takes more than 20 seconds to read is answered with `202` and an upload id, and the browser asks `GET /api/books/uploads/<id>` until the book is there, so a proxy that gives up on slow answers does not turn a working upload into an error.
An upload waits up to 60 seconds for its turn before it is told that DeepRead is busy.
Each add also runs in its own book's queue, so it never meets a removal of the same book that is still clearing files.

Usage is the sum of the sizes of the objects under `books/`.
`GET /api/storage` returns `{ used, total, limit, where }`, which the library page shows under the shelf.
`total` is the same as `used` unless profiles are on (see below).
When an upload would go past `DEEPREAD_STORAGE_LIMIT`, it is refused with HTTP 507 and the code `storage_full`.
The check runs when the file arrives, before the slow parse, and again just before the book is stored.

With profiles on (`ADMIN_PASSKEY` is set), the store holds a list of the profiles and one library for each:

```text
profiles.json
shares.json
profiles/<id>/books/<book id>/...    (the same keys as books/<id>/ above)
profiles/<id>/shared/<owner id>--<book id>/{progress.json, notes.json, cache/<sha256>.json}
profiles/<id>/pins.json
profiles/<id>/words.json
profiles/<id>/connections.json
profiles/<id>/reading.json
```

`pins.json` maps each pinned book's id to when it was pinned, a shared book under its `<owner id>--<book id>` id; without profiles it sits at the root of the store.
`PUT /api/books/:id/pin` pins a book and answers `{ pinnedAt }`, `DELETE /api/books/:id/pin` unpins it, and the book list carries `pinnedAt` for the client to split the shelf.
`PUT /api/books/:id/reading-status` accepts `{ "status": "saved" | "reading" | "finished" }` and answers `{ readingStatus }`. The book list and detail carry that per-reader status; shared-book recipients keep their own choice. Existing books without a stored status default to Reading, without changing their saved progress.
Like the list of books, it is kept in memory and written one change at a time; a `pins.json` that cannot be read refuses further pins rather than being overwritten, and removing a book drops its pin.
`pnpm storage:migrate` and the move into the admin's profile carry it along.

Each profile has its own `Library`, which sees the store only through its own `profiles/<id>/` folder, and its own `tmp` folder for uploads.
So one profile's books, notes and saved answers never mix with another's.
The first time profiles are on, the books already under `books/` move into the admin's profile.
The limit is shared: each `Library` reports its own `used` and also `total`, the books of every profile together, and an upload is checked against `total`.
Adding books still runs one at a time across all profiles, so two uploads cannot both fit in the room left for one.

[`shared/types.ts`](shared/types.ts) defines what the browser and the server say about profiles: `PublicProfile`, `AdminProfile`, `Session` and `SessionInfo`.
`GET /api/session` tells the web app which mode it is in: `{ mode: "single" }` opens the library, and `{ mode: "profiles", session: null }` shows **Who's reading?**.
`GET /api/profiles` lists every profile's name and picture for that page, `POST /api/session` with `{ profileId, code }` signs in, and `DELETE /api/session` signs out.
A session is a signed cookie that lasts 30 days.
It says who signed in and until when, and its signature stops anyone forging or editing it, so the server keeps nothing for each session.
The signing key comes from the secret in `session-secret` in the data folder together with `ADMIN_PASSKEY`, so deleting that file or changing the passkey ends every session.
Changing a profile's code ends that profile's sessions.
When a session ends, the web app goes back to **Who's reading?**.
The server counts wrong codes for each profile and device (the tunnel's `cf-connecting-ip`, or this computer) while it runs: after 5 in a row it refuses that pair for 5 minutes, doubling with each further lock up to a day, and a restart clears the count.
**Sign out** in the profile menu only clears the cookie on that device; `POST /api/admin/profiles/:id/sign-out` ends every session of a profile.
**Switch profile** keeps the session until another profile's code is accepted, which then replaces it.

The admin is a profile like the others, named `ADMIN_NAME`, whose code is `ADMIN_PASSKEY` and which cannot be deleted.
Its routes are under `/api/admin/` and need an admin session: `GET` and `POST /api/admin/profiles`, `PATCH` and `DELETE /api/admin/profiles/:id` (a profile's name, code, picture and badge), `PUT` and `DELETE /api/admin/profiles/:id/photo`, `POST /api/admin/profiles/:id/sign-out`, and `GET /api/admin/shares` with `DELETE /api/admin/shares/:owner/:book/:recipient`.
Changing the AI helper (`PUT /api/ai/provider`) also needs the admin when profiles are on.
**Read as** is a session for the profile being read, with `impersonatedBy` set to the admin: `POST /api/admin/impersonate/:id` starts it and `DELETE /api/admin/impersonate` goes back.

A profile shares one of its books with `PUT /api/books/:id/shares/:profileId`, stops with `DELETE` on the same address, and lists who has it with `GET /api/books/:id/shares`; `GET /api/shares` feeds the Sharing page.
`GET /api/books/:id/friends` gives the other side of a shared book, each with whether they show this reader their highlights and, where both want it, the marked words as they stand in the book; `PUT /api/books/:id/friends/:profileId` with `showing`, `looking` or both sets the reader's own choices.
Both answer the admin's **Read as** session with 403 and the code `highlights_private`, and a person the book is not shared with like one who does not exist.
[`server/shares.ts`](server/shares.ts) keeps the list in `shares.json` and builds each profile's shelf: its own `Library` with the books shared with it alongside.
A shared book goes by `<owner id>--<book id>` on that shelf, which no ordinary book id can look like, and every address of it works on that id.
Reading it goes through the owner's `Library`, while the reader's own place, notes and cached answers are written under `profiles/<reader id>/shared/<that id>/`, so nobody else ever writes to the owner's book.
Anything that would change the book (rename, share) is refused with `shared_read_only`, and removing it only ends that share.
Removing a book, or a profile, ends the shares that go with it and clears what other readers kept of it.

Notes are kept one change at a time.
[`shared/notes.ts`](shared/notes.ts) defines a `NoteChange` (`put` or `remove`) and `applyNoteChange`, and the server and the browser both apply each change with that one function, so what the reader sees is what is kept.
A highlight is a note too: `mode: "highlight"` with a `color` (`yellow`, `green`, `blue` or `pink`) and the `offset` of its words in the paragraph, so a word that appears twice is marked in the right place.
A reflection is `mode: "reflection"` with its own text and an exact source offset. A question may carry an exact offset and an explicitly saved answer snapshot. The server bounds personal writing and saved answers, and refuses unknown colours, a colour on a question, and a highlight without one.
[`src/reader/useNoteMarks.ts`](src/reader/useNoteMarks.ts) paints each colour with the browser's CSS Custom Highlight API, so the text itself is never changed.
The API takes them as `GET /api/books/:id/notes`, `PUT /api/books/:id/notes/:noteId` with `{ note, before }`, and `DELETE /api/books/:id/notes/:noteId`.
The server applies each change inside the book's queue, so two devices never overwrite each other.
In the browser, [`src/reader/noteSync.ts`](src/reader/noteSync.ts) (`createNoteSync`) shows a change at once and keeps each pending operation separately in `localStorage`, under `deepread.pendingNotes.<profileId>.<bookId>.operations.<operationId>` (`single` replaces the profile id without profiles), until the server has taken it.
It sends operations in order, using Web Locks when available to coordinate sending across tabs.
It retains refused changes for explicit retry or discard; connection failures, expired sign-ins and temporary refusals wait for another attempt.
[`src/reader/NoteSyncStatus.tsx`](src/reader/NoteSyncStatus.tsx) distinguishes acknowledged saves from changes held only in this browser, and exposes retry, discard and storage-recovery warnings.
It also adopts notes from the old `localStorage` keys, `deepread.notes.<bookId>` and `deepread.notes.<bookId>.<chapterId>`.
[`src/reader/useNotes.ts`](src/reader/useNotes.ts) is a thin React hook around it.
It calls `refresh()` when the page comes back into view, gets focus or goes online, and, while it is visible, every 30 seconds on a computer or every 120 seconds on a phone, so notes made on another device appear without a reload; a refresh that finds nothing new does not draw the page again.
The light tier has no timer and refreshes on those events only.

Whatever the store, a few small things stay in the data folder on this computer: `tmp/`, `settings.json` (your AI helper choice), `translate-cache.json` (quick word translations), `openrouter-usage.json` (each reader's API Model requests today), `codex-home/`, the phone key `remote-key`, and the sign-in secret `session-secret` and the wrong-code locks `locks.json` when profiles are on.

### The tutor

Every prompt lives in [`server/prompts.ts`](server/prompts.ts).
The model sees the paragraph you are on plus the paragraphs before and after it, so it explains what the sentence means at that point in the book rather than in general.

The note at the end of a chapter is `POST /api/ai/chapter` with `kind: "closing"`, answered whole like the quiz, in English and cached once per chapter.
The prompt gets the chapter, the next chapter's title and opening words, and one of five sentence frames chosen by the chapter's place in the book, so two chapters in a row never open the same way.
`checkClosing` in [`server/prompts.ts`](server/prompts.ts) refuses a reply with praise words, an exclamation mark, emoji, markdown, no "you", more than two sentences or more than 55 words; a refused reply is asked for once more, then the server answers 502 `closing_invalid` and the page shows its own note from [`src/reader/closingPresets.ts`](src/reader/closingPresets.ts).

The questions after a run of speed reading are the same route with `kind: "check"` and two places, `from` and `to`, each a block id and an offset in its text.
The server cuts the text between them out of the chapter itself, refuses fewer than 100 words, and answers with exactly three questions, checked and cached like the chapter quiz and counted as one request.

"Last time you read" is the same route with `kind: "reminder"` and one place, `at`, the reader's saved one.
[`server/reminder.ts`](server/reminder.ts) cuts the text there, checks each sentence's line as an answer's is and keeps only the sentences that have one.
It is cached under the text to the end of that paragraph (never sent), the model and the language, because the same place is another letter on another screen; two requests at once share one call, a reader who closes the dialog early still gets it the next time, and with `keptOnly` the route gives a kept one, or says that one can be written for this reader (`writable`), and never asks the AI.

Explaining a chapter back is `POST /api/ai/explain-back` with what the reader said, 6,000 characters at most ([`shared/explain-back.ts`](shared/explain-back.ts)).
The model gets the chapter and what the summary gets from the chapters before it, never a later one, and the reader's words inside a fence that nothing in them can close.
Only the chapter's own paragraphs have numbers, and the answer comes in the summary's events with each line looked up in the chapter, so a point whose line is not there arrives without one.
It is written by the model that writes the summary and counted as one request, and it is never cached: what the reader said is neither kept nor logged.

A reader's own question is `POST /api/ai/ask`, answered by [`server/ask.ts`](server/ask.ts), and nothing in it is trusted because the model said so.
The server cuts the book at the end of the asked passage before anything is sent, so while the rest of the book is shut the model never sees what comes after it.
Text of up to 120,000 characters is sent whole.
Of a longer text it sends the 30,000 characters nearest the passage and up to 60,000 found by a word search of the rest; the model names the words to search for in a short call of its own first, because a question in Bangla shares no words with an English book.
Both calls count as one request towards a reader's daily limit.
The model is told to follow each statement with the words it stands on, copied from a numbered paragraph.
The server looks for those words in that paragraph, then in the others it sent, as the reply streams, sends the reader the exact place with the words around it (`source` {n, chapterId, blockId, offset, quote, before, after, part}) and then the mark that uses it, and drops a quote it cannot find.
Only what stands between the reply's `<answer>` tags is passed on, so a model that thinks aloud does not do it in front of the reader.
The thread is kept as a note with `mode: "ask"` ([`shared/types.ts`](shared/types.ts)), so it is saved, synced, removed and undone as every other note is; it is made when the first answer is finished, and an answer that was cut off is never kept.
A question may carry `model`, the id of one of the models that `GET /api/ai/providers` lists for that reader under `ask`; the usual one is asked by sending no `model`.
The server then asks that model in both calls, and refuses an id that is not on that reader's own list, so a model of a service not shared with them cannot be asked by hand, and a browser never names an address or a key.
The stream ends with `done` {by}, the model that answered, and the turn keeps it.
Another model's answer to the same question is a turn of its own marked `again`, and that model is not sent what the first one answered to it.

Claude Code and Codex are run headless, one process per answer, in an empty folder, with their tools switched off ([`server/llm.ts`](server/llm.ts)).
The API Model ([`server/openrouter.ts`](server/openrouter.ts)) is one streamed chat-completion request per answer, with no tools, asked not to think first (measured: the first word in 0.6 s instead of 4 s, for the same answer at half the cost).
It retries a briefly busy provider before any of the answer has arrived, counts each reader's requests against their day (one count, whichever service answers), and keeps the admin's services, keys and models in `data/openrouter.json` (mode 0600), the first service's also in `.env` ([`server/api-services.ts`](server/api-services.ts)).
With Claude Code every answer comes from Claude Sonnet, chosen by measuring models on real passages and words.
Claude Haiku is about twice as fast, but it invented events and wrote broken Bangla on full passages, and on single words it gave the term of the wrong field, such as the physics word for "induction" in a chapter on logic.
Each kind of answer runs at a Claude Code effort level DeepRead picks for it, whatever yours is set to, chosen by timing it and checking what it writes.
A tapped word runs at "high", so an everyday word shows its Bangla line in about a second and only a term of the book's subject waits while Sonnet thinks.
The quiz runs at "high" too: it arrives whole, in about 10 seconds either way, so it keeps the extra thought for its answers.
A book's translator's notes run at "high" as well, once per book and language, since they fix who says আপনি or তুমি to whom for every later translation of the book.
Notes, your own questions, previews and summaries run at "medium", so their first words come in about a second and a half instead of the 4 to 8 seconds they took at "xhigh".
With Codex, answers come from Codex's default model at low reasoning effort; its own coding instructions are replaced by DeepRead's.
Codex runs in a Codex home of DeepRead's own, `data/codex-home`, signed in through a link to your own sign-in, so your personal `~/.codex/AGENTS.md`, skills and settings stay out of its answers.

[`server/ai.ts`](server/ai.ts) decides which helper answers whom.
`ai.for(access)` is the one place a reader's questions are answered, and it uses only a helper the admin gave that reader, so a request made by hand gets the same answer as the screen.
What is installed is looked at once per half minute and shared by everyone asking, so a reader with nothing given cannot make the server start programs.
An API service is the admin's alone until it is shared: a profile keeps the ids of its services in `aiServices` (`profiles.json`), and `reachedModels` in [`shared/apiReach.ts`](shared/apiReach.ts) is the one rule for which models a reader reaches and which answers them, used by the server and shown on the admin page.
`GET /api/ai/providers` tells each reader every helper in their own state, `PUT /api/ai/provider` is their pick among their own, and `POST /api/ai/request` asks the admin for one; the admin gives Claude Code and Codex with `PATCH /api/admin/profiles/:id` (`ai`, `aiDismiss`), shares a service with `PUT /api/admin/profiles/:id/services/:service` and stops with `DELETE`, approves a request for the API Model with the services to share (`POST /api/admin/ai-requests/:profile/openrouter/approve`), and manages the services, their keys and models, the usual model and the limit under `/api/admin/openrouter` (`GET`, `PUT`, `POST .../services`, `PUT` and `DELETE .../services/:id`, `PUT .../usual`, `POST .../test`, `GET .../models`).

Answers stream as they are written and are cached with the book (on disk, or in your R2 bucket), keyed by the prompt and the model, so asking again is instant and editing a prompt never serves a stale answer.

### The reader

The reading view is plain React and CSS.
A dropdown opens as a list in DeepRead's own look where the browser lets a page draw it (`appearance: base-select`), and as the browser's own menu everywhere else.
Each paragraph is a single text node, and word and sentence highlights are painted with the CSS Custom Highlight API.
On a phone, text far from the reader is kept out of the page, so the DOM stays light even for long books.
On a computer, every chapter you have scrolled through stays in the page.
Explanations sit in the margin beside their paragraph on wide screens and directly under it on narrow ones.

Where the reader is comes from the line at the top of the window.
`PUT /api/books/:id/progress` takes its chapter, block and character offset, and the server turns that into a percentage with `textFraction` ([`src/reader/book.ts`](src/reader/book.ts)): the characters above the line over the characters of the chapter, then the words of the earlier chapters plus that share of this one, over the words of the book's own text.
The page names its reader in `x-deepread-reader` on every request, and DeepRead answers 409 `reader_changed`, before anything is read or saved, when someone else is signed in by now.
The place also takes the `textVersion` of the book as the page shows it, and answers 409 `text_changed` when the book has been read again since, because the same paragraph id can name another paragraph in the new text.
The top bar and the library use the same functions, so they agree.
The place is saved a second after the reader stops scrolling, and again as they leave the book or hide the tab, and the library waits for a save on its way before it lists the books.
It is kept on the device first ([`src/reader/placeStore.ts`](src/reader/placeStore.ts)), before any request, and marked as not on the server until the server answers; a save that fails (a phone losing its network as the reader leaves) is sent again when the page comes back, when the network does, on a timer that waits longer each time, and by the library whenever it lists the books (so the shelf is right even if that book is never opened again), one request per book at a time.
A book opens at the newer of the two places: the one kept on the device when the server never got it, else the server's, which wins when another device saved a good while later.
The last save wins, so each one also says which of the server's places this browser has seen (`PlaceSeen` in [`shared/types.ts`](shared/types.ts)): the one the book last opened at, or its own last answered save.
When a save replaces another one, 500 words or more away, the server keeps it beside the new place as `progress.left` and answers with it, and the reader is told once ([`src/reader/LastRead.tsx`](src/reader/LastRead.tsx)).
It stays through later saves until one says that the reader is done with it, or a week has passed, so nothing is lost when the phone is put away a second after the first save.
Nothing is saved while the opening is still looking for the text of the place it opens at, so a place is never replaced with the start of the book.

Reading aloud goes through `speak` in [`src/reader/speech.ts`](src/reader/speech.ts), which uses the browser's voices, or the natural voice ([`src/reader/natural.ts`](src/reader/natural.ts)) once it is chosen and ready.
The natural voice is Kokoro-82M run on the graphics card, in a worker of its own ([`src/reader/naturalWorker.ts`](src/reader/naturalWorker.ts)), so loading it and making a sentence never hold up the page.
Ending that worker is what gives the voice's memory back, and `natural.ts` remembers a device that was too slow for the voice, or whose page stopped while loading it, so it is not loaded again on every book.
On the phone tiers it starts at the first Listen rather than as the book opens (`voiceWarmup` in [`src/deviceTier.ts`](src/deviceTier.ts)).
Each sentence is made while the one before it is read, the silence the voice leaves round a sentence is trimmed so the pauses are DeepRead's own ([`src/reader/voicing.ts`](src/reader/voicing.ts)), and the spoken word is marked by estimating where it falls in the sentence, because the voice reports no word positions.

## Privacy

- By default, your PDFs, locally rendered covers, the parsed books, your notes, the words you keep, the connections you make, how long you read and the answer cache stay in `data/` on your computer.
  Cover rendering sends nothing to another service.
  If you choose Cloudflare R2, those go to your own bucket instead (see [Keep your books in Cloudflare R2](#keep-your-books-in-cloudflare-r2)).
- The server listens on `127.0.0.1` only and rejects requests from other websites.
  With `pnpm phone`, remote devices are refused until they open the link with the secret key.
  With `DEEPREAD_PUBLIC_URL` (see [Host it on a server](#host-it-on-a-server)), anyone can open the profile picker at that address, and each profile's code guards its books.
- With profiles on, each profile's code is stored in a scrambled (hashed) form, never as it was typed.
  The admin passkey lives only in `.env` or `.env.local` on this computer, which Git ignores, and is never committed.
- With profiles on, other profiles cannot see your books, notes, saved answers, kept words, connections or how long you read, except a book you choose to share, which they read from your copy for as long as you share it, and your highlights in a shared book for a friend you let see them.
  The admin can see everything but how long you read and the highlights friends show you, by choosing **Read as** your profile.
  Whoever runs DeepRead could still open the file that is kept in, or reset your code and sign in as you.
- The natural voice, if you choose it, downloads its code from jsDelivr and its model from Hugging Face once.
  The book text is never sent to either.
- Speaking instead of typing, on a server with a hearing box, sends the sound of each phrase you say to your own DeepRead server, which passes it to its hearing box to be turned into words.
  Neither keeps the sound or the words, on disk or in a log, and the speech engine runs on the hearing box itself, so they go to no other company.
  What you then send or save, a question or a note, is treated like anything you typed.
- A chapter's summary sends the helper that chapter (a very long one as its first and last 200,000 characters) and up to about 40,000 characters of the chapters before it, once for each language it is asked in.
- **Where I left off**, pressed after two days or more away, sends the helper up to about 12,000 characters of the text before your saved position, and nothing after it, once for each paragraph you stop in and each language.
- A question of your own ([Ask the book](#6-ask-the-book)) sends the helper more of the book than an explanation does: up to about 120,000 characters of it for each question, with your question and the earlier ones in that card.
  Until you press **Open the rest**, that is only text you have already passed.
- The text you ask about goes to Anthropic (Claude Code) or OpenAI (Codex) through the sign-in of whoever runs DeepRead, the same as any session they start themselves.
  With the API Model it goes to the service the answering model is asked at (OpenRouter and the company that runs the model, or another service the admin added), on the admin's API key, under that service's terms and the settings of the admin's account there.
  A question you put to another model goes to that model's service as well, with the same text of the book.
  Only readers the admin gave a helper to can use it, and the admin's key is never sent to a browser.
  The first **In Bangla** answer in a book also sends the helper about 30,000 characters of the book's text, from up to 12 chapters, once, to make the book's translator's notes.
  A chapter that brings characters the notes have not seen sends the helper up to 10,000 characters of that chapter, once, to add them.
- A fallback word translation uses an unofficial Google endpoint, or Microsoft's when Google refuses, and only if the AI answer fails or there is no AI helper.
- **Translation**, only while **Read in** is Both, Side by side or your language only, sends the chapter's text, with the book's title and author, to the AI the admin chose for it (the companies above) when the reader may use AI translation, and otherwise to Microsoft Translator or Google Translate through their free public services, with no account; nothing goes while it is off.
  The free services get only the paragraphs, a paragraph at a time, and they get code, tables and text with no words in it whichever engine the admin chose.
  Each paragraph is sent once, since the translation is kept with the book.
  The first chapter translated in a book also sends the helper the same sample of the book as the first **In Bangla** answer, once, to make the book's translator's notes.

## For developers

Picking up the work? Start with [docs/ROADMAP.md](docs/ROADMAP.md): what was just built, what is left and how to do it.

```bash
git clone https://github.com/mrx-arafat/DeepRead.git
cd DeepRead
pnpm install
pnpm dev
```

Open http://127.0.0.1:5173.
Typing `localhost` works too: it moves to this address, so a profile's 30-day sign-in is kept whichever name you use.
You need [Node.js](https://nodejs.org) 24 or newer and [pnpm](https://pnpm.io).

| Command | Does |
| --- | --- |
| `pnpm dev` | Server on 8787 and web app on 5173, with reload |
| `pnpm phone` | The same, plus a locked tunnel link for reading on your phone |
| `pnpm build` then `pnpm start` | Production build, served by the server on 8787 (what `deepread` runs) |
| `pnpm storage:migrate` | Copies the books in your data folder, and the profiles with theirs, into your R2 bucket (see [Keep your books in Cloudflare R2](#keep-your-books-in-cloudflare-r2)) |
| `pnpm storage:encrypt` | Encrypts the books and profiles you already have with `DEEPREAD_ENCRYPTION_KEY`, with DeepRead stopped (see [Encrypt your books](#encrypt-your-books)) |
| `pnpm test` | Unit and functional tests |
| `pnpm typecheck` | TypeScript check |
| `pnpm e2e:run notebook` | One headless journey with an automatic scratch library, server, browser session, and cleanup; see [E2E journeys](e2e/README.md) for supported names |
| `pnpm verify:code` | Full tests, typecheck, and production build once before pushing |

For a tight edit loop, run the affected test file with `pnpm exec vitest run <path>`; reserve `pnpm verify:code` for the final code gate. UI changes still need the affected browser journey, but the runner removes manual server and fixture setup.

The server reads `.env.local` too, so once it points at your R2 bucket, `pnpm dev` and `pnpm start` use that bucket.
To work against the data folder instead, put `DEEPREAD_STORAGE=local` in front, for example `DEEPREAD_STORAGE=local pnpm dev`: a value set in the shell wins over the file.

| Path | What lives there |
| --- | --- |
| `shared/types.ts` | The contract between the server and the web app |
| `shared/notes.ts`, `src/reader/noteSync.ts`, `src/reader/useNotes.ts`, `src/reader/NoteSyncStatus.tsx` | A note change and the one function that applies it, used by the server and the browser; profile-scoped pending operations, save status and recovery controls; the React hook around them |
| `src/reader/highlights.ts`, `HighlightGroup.tsx`, `useHighlightChoice.ts` | Highlights: deciding whether a selection lies inside one, the colour row shared by the selection bar and the word card, and the choice and last colour behind it |
| `server/ask.ts`, `src/reader/ask/` | Ask the book: which text is sent, checking the quoted lines and the reply as it streams; and the card, the chapter's box, the thread and its drafts; `answers.ts` and `AskModels.tsx` are the answers of several models to one question, their names and the list to pick a model from |
| `server/recap.ts`, `src/reader/recap/` | The summary after a chapter: which text is sent, with its lines checked as in Ask the book; and its parts, the lines under its points, and the way to them and back |
| `server/reminder.ts`, `src/library/lastTime.ts`, `LastTime.tsx`, `src/reader/LastRead.tsx` | "Last time you read": which text before the reader's place is sent, and dropping a sentence no line bears out; when it is asked for and how it is shown in **Where I left off**; and the line at the foot of a book opened again after some days |
| `src/reader/ChapterClosing.tsx`, `closingPresets.ts` | The note after a chapter: asked for near the end, shown only once the reader gets there and never swapped after, and the note built from the book's shape and the reader's marks when no AI writes one |
| `src/reader/pause/`, `src/reader/QuizAnswer.tsx` | The pause after a chapter: the words kept in it, one thought for the notebook, a question, and the way to the next chapter; and the options and the reason under a question, shared with the card after a run of speed reading |
| `shared/bytes.ts` | Sizes as text, such as `1.2 GB`, the same in server messages and on the library page |
| `server/parser/` | PDF to chapters and paragraphs |
| `server/prompts.ts` | Every prompt sent to the model |
| `server/ai.ts` | Which AI helper answers whom: detection, the first-come default, and the helper for one reader |
| `shared/apiReach.ts` | Which models of the admin's services a reader reaches, and which answers them |
| `server/openrouter.ts`, `server/api-services.ts`, `server/routes-openrouter.ts` | The API Model: its services with their keys and models, the usual model and the ones offered in Ask, streaming, retries, the daily limit, the test; how the services are kept in `openrouter.json`; and the admin's routes for them |
| `shared/modelMakers.ts` | Who makes a model and in which country, and a readable name for it, told from the name a service gives it |
| `server/llm.ts` | Running Claude Code or Codex: streaming, timeouts, concurrency |
| `server/library.ts` | The books on top of a store: key layout, adding and removing, usage and the limit, notes |
| `server/storage*.ts`, `server/atomic-write.ts` | The `ObjectStore` interface and the local store (`storage.ts`), the R2 store (`storage-r2.ts`), reading the storage settings (`storage-config.ts`), atomic file writes |
| `server/env.ts`, `.env.example` | Loading `.env.local`, then `.env`; the template for the settings |
| `server/copy-books.ts`, `scripts/storage-migrate.ts` | Copying books from one store into another, and `pnpm storage:migrate`, which uses it |
| `server/encrypted-store.ts`, `scripts/storage-encrypt.ts` | Encryption at rest: a store that wraps another and seals every object (AES-256-GCM in 64 KiB chunks, so a range of a PDF opens only the chunks it needs), and `pnpm storage:encrypt`, which seals what is already stored |
| `server/routes-*.ts` | HTTP routes |
| `server/profiles.ts`, `server/codes.ts`, `server/throttle.ts`, `server/avatar.ts` | The list of profiles (`profiles.json`) and each one's library, hashed codes, the lock after wrong codes, profile photos, and moving the books from before profiles into the admin's |
| `server/sessions.ts`, `server/session-token.ts`, `server/app-env.ts` | The signed 30-day session cookie, and the middleware that picks each request's library |
| `server/routes-session.ts`, `server/routes-admin.ts` | The routes under `/api/session`, `/api/profiles` and `/api/admin` |
| `server/shares.ts`, `server/routes-shares.ts` | Who shares which book with whom (`shares.json`), each profile's shelf with the shared books on it, and the sharing routes |
| `server/routes-friends.ts`, `src/reader/friends/` | Friends' highlights in a shared book: who said yes (kept with the share), what is sent, the switches in the Notebook and the dashes in the text |
| `src/` | The web app: library and reader |
| `src/reader/helperState.ts`, `aiStatusStore.ts`, `helperCredit.ts` | The AI helper list in Reader preferences, and whose AI it says is answering |
| `src/admin/AiAccessDialog.tsx`, `AiRequestsInbox.tsx`, `AdminApiModel.tsx`, `ApiServiceItem.tsx`, `ApiServiceShare.tsx`, `ApiModelReaders.tsx`, `ApiModelPicker.tsx`, `AdminApiService.tsx`, `sharing.ts` | What each reader may use and the requests for it, and the AI services card: each service with who it is shared with, its key and models, the usual model and the In Ask switches, adding a model or a service, the limit and the test |
| `src/library/` | The shelf: covers, the book menu, the Share dialog and the Sharing page; `ResumeContext.tsx` and `resumeText.ts` show a read-only reminder before the saved position; `bookText.ts` filters titles and authors; `shelfCache.ts` keeps each reader's last shelf in memory, so coming back to the library shows it at once while it is brought up to date; `readyCovers.ts` loads the covers of the first screen while the list of books is on its way |
| `src/reader/speed/` | Reading faster: how long each group of words gets, the mark that moves through the page, Skim, Flash, the questions after a run and the practice history |
| `src/reader/speech.ts`, `natural*.ts`, `voicing.ts` | Reading aloud: the device voice, the natural voice, and where the pauses fall |
| `public/`, `scripts/make-icons.mjs` | The icon: `favicon.svg` is the source, and the script draws the PNG sizes from it |
| `src/favicon.ts`, `src/Mark.tsx` | DeepRead's mark, a D that goes inward level by level: the tab icon on the ground of the reader's theme, swapped in while the app runs, and the same mark in the pages |
| `src/profiles/`, `src/admin/` | The **Who's reading?** page, the profile menu and the pictures; the `/admin` page where the admin adds, edits, deletes and reads as profiles |
| `scripts/install.sh`, `scripts/deepread.mjs` | The one-line installer and the `deepread` command |
| `e2e/` | End-to-end browser tests of reader journeys |

## Limits

- Scanned PDFs need Tesseract and its language data installed on the server for local text recognition. Recognition can make mistakes, especially with handwriting, rotated text or poor scans; the original scanned page is retained alongside the recovered text.
- Newly added PDFs preserve figures, many vector diagrams, lists, code spacing, two-column prose, inline bold/italic, font families, relative sizes, captions and clearly aligned tables. **Original pages** opens the actual printed layout with zoom, including exact embedded fonts, equations and complex tables. Reflow uses conservative layout detection and source font families; complex magazine layouts and merged table cells may need the original-page view. Markdown symbols printed in a PDF remain literal book text.
- Import improvements apply to newly added books. A PDF already on the shelf keeps the text it was added with until you choose **Fix broken text** in its **More actions** menu, or **Fix their text** above the books.
- Reading aloud uses the voices built into your browser and operating system, unless you choose the natural voice.
  The natural voice speaks English with one voice, needs WebGPU, and marks the spoken word by estimating where it falls in the sentence, so the green word can be a little early or late.
- On phones, the browser's own find searches only the text near the reader.
  Use **Find in this book** in the reader toolbar to search the whole book.
- An answer takes a few seconds to start, even for a single word, because accuracy was chosen over speed.
- **Ask** checks that every line it shows is in the book, not that the answer reads it rightly: tap the line when it matters.
  While the rest of the book is shut the helper is not given the later pages and is told not to hint at them, but it may know a famous book from its training, so DeepRead cannot promise that nothing ever slips out.
  In a long book it reads the pages near you and those a word search finds, not every page, so it can miss a detail told once in other words.
- Run one DeepRead server for each folder of a bucket.
  When it starts, it removes any book folder that has no `meta.json`, which could be a book another server is adding at that moment.
  It also keeps the list of books in memory, so a change made to the store by anything else shows only after a restart.
- With R2, the secret key sits in `.env.local` on this computer.
- The count of each reader's requests of the API Model is kept in `openrouter-usage.json` in the data folder, so a restart does not give anyone a fresh day.
  It holds only reader ids and counts, never the key.
  The day still ends at midnight UTC, as before.
- With profiles on, wrong codes and the locks they cause are saved in `locks.json` in the data folder, so a restart does not lift a lock.
  Each DeepRead server keeps its own count, so two servers with separate data folders do not share their tries or locks.
  It tracks at most 1000 clients per profile, forgets one after a day without a wrong try, and counts every address in one IPv6 block as one client.
- A book shared with a profile is read from its owner's copy, so whoever it is shared with can read every word of it in DeepRead for as long as the share lasts.
  Only the owner can download the PDF file itself.
- Profiles keep readers apart inside DeepRead, and by themselves they encrypt nothing.
  Set `DEEPREAD_ENCRYPTION_KEY` (see [Encrypt your books](#encrypt-your-books)) to encrypt the books, notes and profiles, so a copy of the `data` folder or the R2 bucket is unreadable without the key.
  File names (book titles, profile ids) stay visible, and anyone who can use the computer running DeepRead can read everything.

## License

[MIT](LICENSE)

## Acknowledgements

- [pdf.js](https://github.com/mozilla/pdf.js) reads the PDF text layer.
- [Read Frog](https://github.com/mengxi-ream/read-frog) inspired the tap-to-translate and select-to-explain interactions.
- The fonts are [Literata](https://github.com/googlefonts/literata), drawn for long reading on screens, [Atkinson Hyperlegible Next](https://www.brailleinstitute.org/freefont/), drawn so similar letters are hard to confuse, and [Noto Sans Bengali](https://fonts.google.com/noto/specimen/Noto+Sans+Bengali).
  Translations are set in [Noto Serif Bengali](https://fonts.google.com/noto/specimen/Noto+Serif+Bengali), [Noto Serif Devanagari](https://fonts.google.com/noto/specimen/Noto+Serif+Devanagari), [Noto Naskh Arabic](https://fonts.google.com/noto/specimen/Noto+Naskh+Arabic) and [Noto Nastaliq Urdu](https://fonts.google.com/noto/specimen/Noto+Nastaliq+Urdu), each downloaded only when its language is read.
- The natural voice is [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) by hexgrad, run in the browser with [kokoro-js](https://github.com/hexgrad/kokoro).
- Speech is turned into words by [tinyasr](https://github.com/dkaraush/tinyasr) (Apache-2.0), which finds the pauses with [Silero VAD](https://github.com/snakers4/silero-vad) (MIT), on the server's hearing box.
- The sample book in the screenshots is Bertrand Russell's *The Problems of Philosophy*, from Project Gutenberg.
