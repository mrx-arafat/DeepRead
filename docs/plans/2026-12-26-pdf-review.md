# PDF review: one place for AI keys, and results you can see

Status: COMPLETE
Type: Feature
Worktree: No

## What is wrong today

1. PDF review has its own address, key and API kind, though the admin already keeps services with keys on the **AI services** card.
2. A check that fails is silent. The server can retry one, but no button does it, and neither the reader nor the admin is told.
3. **Test** answers "The test failed" and hides the reason the service gave.
4. The card is a long form of small checkboxes. It never says whether PDF review is on, for whom, or whether it works. Settings must be saved before they can be tested.
5. OpenAI's reasoning models refuse `max_tokens`, so every check with one of them fails.
6. A check that worked is silent too: nobody is told that pages were repaired.

Seen on the version before this change, with scanned PDFs and stand-in services:

| Service | What **Test** said | The book |
| --- | --- | --- |
| Reads pictures | "The model read HELLO 42." | The check ended well; nothing on screen says so |
| Wrong key | "The test failed. Check the endpoint, key, and vision model." | Failed at the first page; nothing on screen says so |
| Refuses `max_tokens` | The same words | The same |

The refusal of `max_tokens` is taken from the public API reference and a stand-in, not from a real key.

## How it will work

- **The model comes from AI services.** The admin picks one model of one service. The key and address are the service's own. There is no second key form.
- **Choosing is trying.** Picking a model sends it one small sample picture. If it reads it, it is the model from then on; if not, the one before stays and the card gives the service's own reason.
- **One switch turns it on**, and each person has a switch of their own. Turning it on for the first time chooses the admin's own profile, so "on" always does something.
- **The card says how it is going:** off, on and for whom, needs a model, or the last check failed and why.
- **A reader sees what came of it** on their own book, until they begin to read it (table below).
- PDF review does not share the service with anyone. A reader whose PDFs are checked gets no model from it, and it does not count against their day.

## What the reader sees on a book

| The check | The book has not been started | It has been started |
| --- | --- | --- |
| Waiting or running | How far it is; opening the book offers to read at once, which ends the check | The same |
| Done, pages repaired | "3 pages repaired" | Nothing |
| Done, nothing to repair | "Text checked" | Nothing |
| Failed | "Text check failed." with **Try again** | Nothing: repairs are not put into a book someone has a place or notes in |
| Skipped (nothing doubtful, or they chose to read at once) | Nothing | Nothing |

Pages the model was not sure about keep their text, and the reader is not told: there is nothing for them to do.

## Rules

- `source` is `{ service, model }`, one of the models the service lists on the card, on offer in Ask or not.
- The service and the key are looked up when a page is sent, never copied into the PDF review settings.
- `max_tokens` stays the field that is sent. When a service refuses it by name, the page is sent again with `max_completion_tokens`, because many local servers know only the first.
- A service that is removed or moved to another address is no longer the source, in the same step that ends its sharing (`forget`). Pages never go to an address the admin did not choose.
- A source whose model is no longer listed, or whose service has lost its key, stops the checks and shows "Needs a model".
- **Upgrade:** settings saved before (an address and key of their own) go on working and are shown as they are. Choosing a model from AI services replaces them and erases the old key. No new ones can be made.
- A book in the middle of its check when the model is changed fails with a reason and can be tried again.
- The reason of a failure goes to the admin only, without keys. The reader is told that the check did not finish and that the book can be read as it is.

## Tasks

- [x] Contract: `shared/pdf-review.ts`, `src/api.ts`
- [x] Server: `server/pdf-review/*`, the endpoint of a service in `server/openrouter.ts`, `forget` for both users of a service, `max_completion_tokens`
- [x] Admin card: `src/admin/AdminPdfReview.tsx`
- [x] Reader: the failed check on a book, the waiting page
- [x] README and its admin pictures, ROADMAP
- [x] Checked in a browser: three themes, 320 to 1405 widths, keyboard, a real PDF from upload to repaired text

Done: 6, Left: 0
