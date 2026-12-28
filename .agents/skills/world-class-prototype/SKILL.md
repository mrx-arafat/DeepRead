---
name: world-class-prototype
description: Use when the user wants to see a design before it is built - "show me a prototype", "a mockup first", "how would it look", "show me the design", "make the UI/UX world-class", "more creative" - for a new feature, screen, interaction or redesign in a web app or site, or when an earlier design was turned down as basic, generic or not creative.
---

# World-class prototype

The owner says yes when they can **use** the idea inside their own product.
Four things do that: it looks exactly like their product, it has one new idea, every choice in it works, and nothing on the screen needs explaining.

A prototype is a folder of plain HTML, CSS and JavaScript, outside the product's code.
The product's repository stays untouched until the owner says to build it.

| File | Holds |
|---|---|
| `index.html` | The stage: the screen in a phone or computer frame, with steps that play each part. Copy `assets/stage.html`. |
| `screen.html`, `screen.js` | The product's screen, really working. Start from `assets/screen.js`. |
| `app.css`, `fonts/`, `icons.js` | The product's own look, collected by a script. Never edited. Load `icons.js` with a `<script>` tag. |
| `proto.css` | Only what is new. |
| `words.js` | Content, and one table for each thing a person can choose. |

## 1. Look at the real screen

Open the running product at 390 px and at 1360 px wide, on the screens the idea touches, and read their markup and styles.
If it cannot be run, read the components and say in the hand-over that you did not see it running.
Search the product for the idea itself and for the name you want to give it: it may be half there already, and the word may mean something else.

**Done when** you can name the control the new one sits beside, and the setting it joins or replaces.

## 2. One sentence, one move

Write the idea as one sentence with a physical picture in it.
Example: "The original lies under the translation", for a book page that can switch language.
The interactions then follow by themselves: a tapped paragraph parts the paper, and holding the switch lets the original show through.

- Pick **one** signature move, the thing the owner will show somebody else. Keep everything around it quiet.
- If the sentence would fit any other app, or the answer is a list, a grid of cards or a settings toggle, look for the picture again.
- Answer these before building: how is it found, done, undone and done fast; what shows while it loads, when it is empty and when it is not allowed; what does it do to the person's place.

**Done when** the sentence is written, and you have told it to the owner in one line while you carry on.

## 3. Borrow the real look

```bash
node scripts/collect-look.mjs <built css folder> <prototype folder> --icons <app folder> ArrowLeft Search
```

Use the product's class names and CSS variables in `screen.html`, so its bars, buttons and panels are the real ones.
Rebuilding them by eye is what makes a prototype look like a mockup.

- Search `app.css` before naming a new class: a name the product uses already brings its styles along.
- Copy the attributes the product sets while it runs (`data-theme`, `data-compact` and the like) from the live page, or the matching styles never apply.

**Done when** the unchanged parts of the screen cannot be told from the real product in two screenshots side by side.

## 4. Real content, every choice

- Write full-length, believable content: public domain or your own words. Never the owner's private data, and never "Lorem ipsum".
- Put everything a person can choose in a table in `words.js`: language, theme, text size, device. The code reads the table, so a new value is one new line.
- If the product has languages, include **all** of them. A language line holds its name, the short name a small button shows, its direction, and a font and line height only where `app.css` does not set them already. Use `margin-inline-start` and `dir`, so right-to-left scripts work without extra code.

**Done when** a loop over every value of every table draws the screen correctly.

## 5. Build it working

- One `state`, one `draw()`. Buttons, keys and the stage's steps all go through them.
- Hold the person's place: `placeNow()` before a change and `goTo()` after it.
- Motion shows where something came from or went, starts at the point being looked at, and ends within 500 ms. With reduced motion the change is instant.
- Write a step as a list of moments for `play()` in `assets/screen.js`: it starts from a known state and stops when another step or a touch takes over, so steps work in any order.
- A phone and a computer may answer differently: open under the finger on a phone, use the empty margin on a computer.

## 6. The stage

Name each step in plain words by what happens: "The page turns into your language", not "Transition".
On a real phone the stage disappears and only the screen is left, because demo buttons there read as part of the product.

## 7. Use it as the owner will

Click everything yourself in a browser, then measure with `assets/measure.js`: what looks right in one state is often broken in the next.

| Check | Pass |
|---|---|
| Every step, in order, in reverse, and pressed while another plays | Same result each time |
| Every value of every table | Right font, direction and labels |
| Place before and after a change | Same line, same block |
| Widths 320, 390 and 1360, and `index.html` itself at 390 | Nothing sideways, cut or overlapping |
| Text contrast in every theme | 4.5:1 or more |
| Keyboard, and typing a letter in a form field | Focus visible; shortcuts stay quiet in fields |
| Reduced motion | Instant, same end state |

With no browser at hand, loop over every table in a small script, compute the contrast from the colour values, and say in the first line of the hand-over that nobody has clicked it yet.

Look at one screenshot of each theme and each script at full size.
Fix what looks slightly off now: cramped labels, dull greys, edges that nearly line up.

## 8. Hand it over

Show it where the owner already is: beside their terminal if the environment can open a page there, and as a private page they can open on their phone if you can make one.
Otherwise give the full path of `index.html`.

Say, in this order and in plain words:

1. What to press first.
2. What the prototype has that the product does not have yet, such as fonts, data or a permission.
3. What it does not cover.
4. One question: build it like this, or change something?

## Common mistakes

| Mistake | Instead |
|---|---|
| Three quick variants to choose from, when no variants were asked for | One idea, finished |
| Works for one language, one theme or one size | The table, and the loop over it |
| Pictures of states | The states, working |
| Explaining the screen in the hand-over | Change the screen until it needs no explaining |
| Telling the owner it works before clicking it | Step 7, then tell them |
