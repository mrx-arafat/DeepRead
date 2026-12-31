/**
 * What the PDF import knows, as a number kept with each book it reads. Raise it by one with a change to the import
 * that would give a PDF already on the shelf a better text (words, chapters, notes): books read before it then say in
 * their menu that Fix broken text can read them better. Nothing is read again by itself.
 */
export const PDF_READING = 1;
