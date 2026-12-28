// The prototype screen's skeleton. One state, one draw(): a control, a step and a key press all change `state` and draw again.
const root = document.documentElement;
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const START = { theme: "light", ready: true };
const state = { ...START };

function draw() {
  root.dataset.theme = state.theme;
  // Write the screen from `state` here.
}

// ----- the person's place: the same line of the same block stays on the same line of the screen -----
const eyeLine = () => innerHeight * 0.4;
function placeNow() {
  if (scrollY < 60) return { top: scrollY };
  const eye = eyeLine(), blocks = [...document.querySelectorAll("[data-place]")];
  const at = blocks.find((one) => one.getBoundingClientRect().bottom > eye) ?? blocks.at(-1);
  if (!at) return null;
  const box = at.getBoundingClientRect();
  return { id: at.dataset.place, part: Math.min(1, Math.max(0, (eye - box.top) / box.height)), eye };
}
function goTo(place) {
  if (!place) return;
  if ("top" in place) return scrollTo(0, place.top);
  const at = document.querySelector(`[data-place="${CSS.escape(place.id)}"]`);
  if (!at) return;
  const box = at.getBoundingClientRect();
  scrollBy({ top: box.top + box.height * place.part - place.eye, behavior: "instant" });
}
/** Changes the state and draws, with a view transition where there is one and motion is welcome. */
function change(next) {
  const place = placeNow();
  const swap = () => { Object.assign(state, next); draw(); goTo(place); };
  if (!document.startViewTransition || calm.matches) { swap(); return Promise.resolve(); }
  const run = document.startViewTransition(swap);
  run.ready.catch(() => {});
  return run.finished;
}

// ----- what the stage sends -----
// A choice keeps the page as it is. Name every key of `state` that is a choice here: a step does not reset it.
const CHOICES = ["theme"];
// A step starts from START and is a list of moments. A newer step, or a touch on the screen, ends it at the next one.
const ACTS = {
  signature: [{}, 500, () => change({})],
  waiting: [{ ready: false }, 1500, () => change({ ready: true })],
};
let playing = 0;
async function play([first, ...moments]) {
  const mine = ++playing, kept = Object.fromEntries(CHOICES.map((key) => [key, state[key]]));
  Object.assign(state, START, kept, first);
  draw();
  for (const moment of moments) {
    if (typeof moment === "number") await new Promise((done) => setTimeout(done, moment));
    else await moment();
    if (mine !== playing) return;
  }
}
addEventListener("message", ({ data }) => {
  if (!data) return;
  if (CHOICES.includes(data.act)) change({ [data.act]: data.value });
  else if (Object.hasOwn(ACTS, data.act)) play(ACTS[data.act]);
});
addEventListener("pointerdown", () => { playing += 1; });
draw();
