/**
 * What the PDF import knows, as a number kept with each book it reads. Raise it by one with a change to the import
 * that would give a PDF already on the shelf a better text (words, chapters, notes): books read before it then say in
 * their menu that Fix broken text can read them better, and the library offers to fix all of them. Nothing is read
 * again by itself. The library page reads this file too, so it imports nothing.
 */
export const PDF_READING = 1;

/**
 * What the import learned with that number, after "DeepRead learned to": the library's notice says it. Only the number
 * now has a half sentence, so a raise does not compile until it has written its own.
 */
export const PDF_LEARNED: Record<typeof PDF_READING, string> = {
  1: "find chapters and link note numbers",
};
