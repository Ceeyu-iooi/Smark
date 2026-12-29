/** Only retain an explicit UD SYM on these exact provider-attested glyphs.
 * The caller must have matched the literal source cell; this is not a glyph classifier. */
export function explicitModelSymbol(word, tag) {
  return (word === "%" || word === "§") && typeof tag === "string" && tag.trim().toUpperCase() === "SYM";
}
