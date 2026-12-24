# Ask another model

Status: COMPLETE
Approved: Yes
Type: Feature

This file began as the plan and now says what was built.
Where the two differ is listed under [Where it differs from the plan](#where-it-differs-from-the-plan).

## What the reader wants

The reader asks the book a question, then wants the same question answered by another AI model, to see where the two differ.
One model may be biased about a subject, so one answer is not enough.
Switching must take one tap, last only as long as the reader wants, and keep the card as tidy as it is now.

## What there was before

- There were three helpers: Claude Code, Codex and the API model.
- The API model held one address, one key and one model at a time.
- The helper was chosen under Aa, and it answered everything: words, passages, previews, quizzes and questions.
- An answer did not say which model wrote it.

## What was built

### For the reader

1. Under each question stands a row of names, one for each answer, with "Ask another model" at its end ("Another" once there are two).
   A question takes at most three answers, and a press on a name turns to that answer.
2. "Ask another model" opens a list of models beside its button, or as a sheet from the foot of the screen on a phone.
   It is grouped by service where there is more than one, and each model has its maker and country where the app knows them.
   A model that has answered is marked "Answered" and cannot be pressed.
3. The tabs above the page edge are the shown answer's lines.
   The tabs below it, each with a letter for its model, are where the other answers looked, and a press on one turns to that answer at that line.
4. A line that two answers share is drawn right through the pages, and the slip says "Also in" with the model's name.
   A sentence over the page edge counts it: "1 of these 3 lines is also in DeepSeek V3's answer."
5. A small button with a model's name stands in the question box beside Send.
   It picks the model for the next questions in this card only, and a new card starts with the usual model.
6. The Notebook and its export show a question once, and each answer under its model's name.

None of this shows where a reader has only one model: the card then says nothing of models.

### For the admin

1. The admin page has one card, "AI services", where the "API Model" card was.
   Readers still see the helper as the "API Model".
2. Each service has the name readers see, its address, the last four characters of its key, and "Change" for the name and the key.
   "Take this service away" is inside "Change", and removes the service with its key and models; answers readers saved stay.
3. Under a service stand its models, each with "Test", "Make usual" and "Remove", and a switch for Ask.
   The usual model has no "Make usual" or "Remove", and its switch is always on.
4. "Add a model" lists what the service has and narrows as the admin types.
   A name typed in full adds a model the service does not list.
5. "Add a service" offers OpenRouter, Anthropic, OpenAI, DeepSeek, Groq, Ollama, LM Studio and "Custom" (any address that answers the way OpenAI's API does), with a name for readers and a key.
6. One line says what readers see in Ask, and the daily limit says it counts over all services together.

### On the server

- `AiProviderId` stays closed (`claude`, `codex`, `openrouter`), so what the admin gave each reader does not change.
  The list of services lives under the API model.
- `server/api-services.ts` is new: it reads `openrouter.json` and says which service and model are in use.
  `server/openrouter.ts` stays one object, with one day count and one queue for all services.
- An `openrouter.json` of the old shape is read as the first service, and nothing is rewritten until the admin saves.
  A test holds this with a file of the old shape, and with a server set up by `.env` alone (`server/openrouter.test.ts`, "several services").
- `/api/ai/ask` takes an optional `model`: an id from the server's own list, and never an address or a model name of the browser's making.
  It is refused unless the reader may use the API model and the admin still offers that model, with a sentence that says so.
  The pick does not change the reader's helper under Aa, and both model calls of one question use it.
- One question counts once against the reader's day, and the day is shared by all services.
  A second answer is another question, so it counts too.
- A second answer is a turn of its own with the same question, marked `again`, and the card groups the two.
  The first model's answer to that question is left out of the history sent, so the second model is not led by it.
- The stream's `done` names the model that answered (`by`), and the browser keeps it on the turn.
  A kept turn without one is still valid, for the note checker in `server/routes-books.ts` too, and beside a named answer it is called "First answer".
- A reader is told an id, a model's name, a service's name and the model's maker: never an address or any part of a key.
- The limit of 8 counts questions, not answers, so a second answer does not use the thread up twice as fast.
  A note keeps at most 3 answers to one question.

## Where it differs from the plan

- **Who gets the choice.**
  The plan spoke of readers who have the API model, and left Claude Code and Codex for later.
  As built, every reader who was given the API model has the choice, also one whose helper is Claude Code or Codex.
  Their own helper is then the first entry of the list and its "Usual" one (`askModels` in `server/ai.ts`).
  By the code the same holds without profiles for whoever reads; that was not tried in a browser.
- **The usual model.**
  The plan called it the model "for everything outside Ask".
  As built it answers in Ask too, unless the reader picks another, and it is always offered there: its switch cannot be turned off.
  A newly added model starts offered, and the first model added anywhere becomes the usual one by itself.
- **The pick beside Send.**
  It holds for the next questions in the card, as on the approved screen, and not for one question only.
  It is kept in the page's memory, so after the page is loaded again a card starts with the usual model.
- **A follow-up question.**
  Where a question has more than one answer, a follow-up goes on from the answer the reader has in view.
  The plan did not say which.
- **The names.**
  They stand in a row of their own under each question, as on the approved screen, and the sentence over the page edge is one more line.
  "How it is built" had said that no new row is added.
- **Models the service does not list.**
  Before, the admin page refused a name the service did not list.
  Now such a name is asked for one word, and it is added when it answers, so a model of the admin's own, or one newer than the list, can be used.
  Where a service gives no list at all, the name is kept unchecked.
- **Storage.**
  `usual` is kept as `{ service, model }`, and `service:model` is how the routes and the browser name a pick.
  The top level also has `name`, what readers see the first service called.
  Making another model of the first service the usual one writes it to the top-level `model` and drops `usual`, so only a model of another service is named by `usual`.
- **What is kept by address.**
  The lists of models are kept by address, as planned.
  What a key has spent is kept by key.
- **What a reader is told.**
  Also the model's maker and country (`shared/modelMakers.ts`).
  It is told from the model's own name, and says nothing of the admin's setup.
- **The admin page.**
  "Change" covers the name and the key, where the plan had "Change key".
  Each model also has "Test" and "Remove", and a service can be taken away.
  What readers will see in Ask is one sentence, not a panel.
  The page has limits the plan did not name: 12 services, 30 models from one service, and a service name of 1 to 40 characters that no other service has.
- **Outside the plan.**
  Dropdowns in the app open as a list in the app's own look where the browser supports `appearance: base-select` (`src/styles.css`), and as the browser's own menu elsewhere.

## Decisions

- The owner saw a clickable prototype and approved it: answers one behind the other with a name for each, and an admin page that lists many services and models.
- API services came first; Claude Code and Codex join the list later, once they run where DeepRead runs.
- The pick is offered in Ask only: explanations, previews and quizzes keep the usual model.
- Readers may pick only among the models the admin chose to offer, and only if they have the API model.

## Storage as built

- The top-level fields of `openrouter.json` (`apiKey`, `model`, `baseUrl`, `name`, `models`, `dailyLimit`) are the service with the id `main`, so going back to an older version still leaves a working helper.
  The first service added to an empty setup takes this place.
- `models` at the top level holds `main`'s models, each `{ id, name, offered }`.
  Its own `model` counts as one of them whether the list has it or not.
- `services` holds the others: `{ id, name, baseUrl, apiKey?, models: [{ id, name, offered }] }`.
- `usual` is `{ service, model }`, and is absent while the usual model is one of `main`'s.
  A `usual` that names a model no longer kept is passed over, and `main`'s own model answers.
- A key that comes from `.env` stays where it is: a service or a model set in `.env` is taken away there, not on the admin page.
- A pick is refused when its service or model is gone or no longer offered, with a sentence that says so.

## Limits to say plainly

- Two answers show that the models differ, not which one is right.
  The checked lines of the book are what the reader judges by.
- Claude Code and Codex can only be offered where they are installed and signed in for the user DeepRead runs as.
  The admin cannot offer them as models yet: each is in a reader's list only as that reader's own helper.

## What could come next

- Claude Code and Codex on the server as extra models in Ask.
- Each reader bringing their own key.

Both are in `docs/ROADMAP.md` under "Next up".

## Done when

- [x] The same question can be answered by two models from two services, and the reader can flip between the answers.
- [x] Each answer names its model in the card, in the Notebook and in exports.
- [x] An existing key, address and model keep working after the update with nothing to set again.
- [x] A reader can only pick what the admin offers, and the daily limit holds across services.
- [x] The card still fits windows 700, 746 and 1000 px high and phones 320 and 390 px wide, in light, sepia and dark.

The first four are ticked from the code and the tests beside it: `server/openrouter.test.ts`, `src/reader/ask/useAsk.test.ts`, `src/reader/ask/AskCard.test.tsx` and `src/reader/notebookExport.test.ts`.
The last one was looked at in Chrome, with two stand-in services on the same computer; two real keys were not tried.
The third was also tried for real: the app was started on a settings file as the older version wrote it, and it answered with the same key, model and daily limit.
