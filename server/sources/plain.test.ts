import { describe, expect, it } from "vitest";
import { plainAuthor, plainTitle, plainTranslator, shortSummary } from "./plain.ts";

describe("plainAuthor", () => {
  it.each([
    ["Hull, Helen R. (Helen Rose), 1888-1971", "Helen R. Hull"],
    ["Tolstoy, Leo, graf, 1828-1910; Maude, Aylmer, 1858-1938 [Translator]", "Leo Tolstoy"],
    ["Voltaire, 1694-1778", "Voltaire"],
    ["Aesop, 621? BCE-565? BCE", "Aesop"],
    ["Smith, Joseph, Jr., 1805-1844", "Joseph Smith Jr."],
    ["Marcus Aurelius, Emperor of Rome, 121-180", "Marcus Aurelius"],
    ["Augustine, of Hippo, Saint, 354-430", "Augustine of Hippo"],
    ["Jane Austen", "Jane Austen"],
    ["Austen, Jane, 1775-1817; Thomson, Hugh, 1860-1920, ill", "Jane Austen"],
    ["Austen, Jane, 1775-1817, author", "Jane Austen"],
    ["Hamilton, Alexander, 1757-1804; Jay, John, 1745-1829; Madison, James, 1751-1836", "Alexander Hamilton, John Jay and James Madison"],
    ["Raymond, Eric S., 1957- [Editor]", "Eric S. Raymond"],
    ["", null],
  ])("should name %s as a cover would", (raw, plain) => expect(plainAuthor(raw)).toBe(plain));
});

it("should tell translations apart", () => {
  expect(plainTranslator("Dostoyevsky, Fyodor, 1821-1881; Garnett, Constance, 1861-1946 [Translator]")).toBe("Translated by Constance Garnett");
  expect(plainTranslator("Austen, Jane, 1775-1817")).toBeNull();
});

it("should put a title of two lines on one", () => {
  expect(plainTitle("Three hundred Aesop's fables\r\nTranslated by George Fyler Townsend")).toBe("Three hundred Aesop's fables: Translated by George Fyler Townsend");
  expect(plainTitle("Pride and prejudice : a novel")).toBe("Pride and prejudice: a novel");
});

it("should shorten a description to whole sentences", () => {
  const first = "It follows a doctor home after eighteen years in the Bastille, to a daughter he has never met.";
  expect(shortSummary(`<p>${first}</p> ${"More of it goes on and on ".repeat(20)}`)).toBe(first);
  expect(shortSummary("Tiny")).toBeNull();
});
