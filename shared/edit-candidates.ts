export interface EditCandidate { before: string; after: string }

/** Reader-facing sentences only: markdown marks, images, and links are ignored. */
function sentences(markdown: string): string[] {
  return markdown.split(/\n+/)
    .filter((line) => !/^\s*(?:!\[|\[이미지|https?:)/.test(line))
    .flatMap((line) => line.replace(/^[>#\-\s*]+/, "").replace(/\*\*/g, "").split(/(?<=[.?!])\s+/))
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 8);
}

function pairs(text: string): Set<string> {
  const compact = text.replace(/[\s.,!?'"‘’“”]/g, "");
  const result = new Set<string>();
  for (let index = 0; index < compact.length - 1; index += 1) result.add(compact.slice(index, index + 2));
  return result;
}

function similarity(left: Set<string>, right: Set<string>): number {
  let shared = 0;
  for (const value of left) if (right.has(value)) shared += 1;
  return left.size + right.size ? (2 * shared) / (left.size + right.size) : 0;
}

/**
 * Finds sentences the operator rewrote by hand. Deleted and newly written
 * sentences have no counterpart and are left out rather than guessed.
 */
export function editCandidates(original: string, edited: string, limit = 30): EditCandidate[] {
  const before = sentences(original);
  const after = sentences(edited);
  const kept = new Set(after);
  const existing = new Set(before);
  const added = after.filter((sentence) => !existing.has(sentence)).map((sentence) => ({ sentence, pairs: pairs(sentence), used: false }));
  const result: EditCandidate[] = [];
  const seen = new Set<string>();
  for (const sentence of before) {
    if (kept.has(sentence) || seen.has(sentence) || sentence.length > 500) continue;
    seen.add(sentence);
    const own = pairs(sentence);
    let best: (typeof added)[number] | null = null;
    let score = 0.45;
    for (const candidate of added) {
      if (candidate.used || candidate.sentence.length > 500) continue;
      const value = similarity(own, candidate.pairs);
      if (value > score) { score = value; best = candidate; }
    }
    // Identical letters mean only spacing or punctuation changed.
    if (!best || score === 1) continue;
    best.used = true;
    result.push({ before: sentence, after: best.sentence });
    if (result.length >= limit) break;
  }
  return result;
}
