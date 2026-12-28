// Paste into the browser console of screen.html (or run it with a browser tool). Then:
//   measure.contrast({ body: ".text", button: ".primary" })   text against what is really behind it
//   measure.sideways()                                        what sticks out of the window
//   measure.small()                                           controls under 44 px on a touch screen
const measure = {
  _rgba(color) {
    const pen = (this._pen ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true }));
    pen.clearRect(0, 0, 1, 1); pen.fillStyle = color; pen.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  },
  _light: (rgb) => rgb.slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0),
  _behind(element) {
    const layers = [];
    for (let one = element; one; one = one.parentElement) {
      const color = this._rgba(getComputedStyle(one).backgroundColor);
      if (color[3]) layers.push(color);
      if (color[3] === 1) break;
    }
    return layers.reverse().reduce((under, [r, g, b, a]) => [r, g, b].map((v, i) => v * a + under[i] * (1 - a)), [255, 255, 255]);
  },
  contrast(selectors) {
    return Object.fromEntries(Object.entries(selectors).map(([name, selector]) => {
      const element = document.querySelector(selector);
      if (!element) return [name, "not on the page"];
      const back = this._behind(element), [r, g, b, a] = this._rgba(getComputedStyle(element).color);
      const [x, y] = [this._light([r, g, b].map((v, i) => v * a + back[i] * (1 - a))), this._light(back)];
      return [name, Number(((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)).toFixed(1))];
    }));
  },
  sideways: () => [...document.querySelectorAll("body *")].filter((one) => { const box = one.getBoundingClientRect(); return box.width && (box.right > innerWidth + 1 || box.left < -1); }).map((one) => one.className || one.tagName),
  small: () => [...document.querySelectorAll("button, a, input, select, [role=button]")].map((one) => [one, one.getBoundingClientRect()]).filter(([, box]) => box.width && (box.width < 44 || box.height < 44)).map(([one, box]) => `${one.getAttribute("aria-label") || one.textContent.trim().slice(0, 24) || one.tagName} ${Math.round(box.width)}x${Math.round(box.height)}`),
};
