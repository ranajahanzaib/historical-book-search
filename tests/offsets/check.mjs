import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(process.argv[2], "utf8");
const chars = Array.from(source);
const doc = JSON.parse(readFileSync(process.argv[3], "utf8"));
const tokens = doc.tokens;

function position(p) {
  const prefix = chars.slice(0, p.character).join("");
  assert.equal(Buffer.byteLength(prefix, "utf8"), p.byte);
  assert.equal(prefix.length, p.utf16);
}
function span(s) {
  position(s.start);
  position(s.end);
  const start = s.start.character, end = s.end.character;
  assert.ok(start <= end);
  const first = tokens.filter(t => t.end.character <= start).length;
  const last = start === end ? first : tokens.filter(t => t.start.character < end).length;
  assert.deepEqual(s.tokens, { start: first, end: last });
  return chars.slice(start, end).join("");
}
for (const t of tokens) { position(t.start); position(t.end); }
for (const group of ["sections", "paragraphs", "sentences"]) {
  for (const item of doc.structure[group]) span(item.span);
}
for (const passage of doc.passages) assert.equal(span(passage.span), passage.text);
assert.equal(doc.normalized_source_ranges.length, Array.from(doc.normalized_text).length);
for (const r of doc.normalized_source_ranges) assert.ok(0 <= r.start && r.start < r.end && r.end <= chars.length);
console.log("JavaScript offsets verified");
