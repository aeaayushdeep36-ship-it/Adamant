/**
 * Deduplicates overlapping or repeated transcript chunks returned by streaming
 * Gemini audio analysis so phrases never repeat in the Live Ephemeral Transcript.
 */

function normalizeWord(w: string): string {
  return w.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}

export function appendTranscriptClean(existing: string, incoming: string): string {
  const prev = existing.trim();
  const next = incoming.trim();
  if (!next) return prev;
  if (!prev) return next;

  const prevNorm = prev
    .split(/\s+/)
    .map(normalizeWord)
    .filter(Boolean);
  const nextRawWords = next.split(/\s+/).filter(Boolean);
  const nextNorm = nextRawWords.map(normalizeWord).filter(Boolean);

  if (nextNorm.length === 0) return prev;

  // 1. Exact or near-exact repeat of a recent suffix (e.g. same opening sentence)
  const prevJoined = prevNorm.join(' ');
  const nextJoined = nextNorm.join(' ');
  if (prevJoined.endsWith(nextJoined) || (nextNorm.length >= 3 && prevJoined.includes(nextJoined))) {
    return prev;
  }

  // 2. Word-level boundary overlap (e.g. last K words of prev == first K words of next)
  const maxOverlap = Math.min(prevNorm.length, nextNorm.length, 16);
  let overlapWords = 0;
  for (let k = maxOverlap; k >= 2; k -= 1) {
    let matches = true;
    for (let i = 0; i < k; i += 1) {
      if (prevNorm[prevNorm.length - k + i] !== nextNorm[i]) {
        matches = false;
        break;
      }
    }
    if (matches) {
      overlapWords = k;
      break;
    }
  }

  if (overlapWords >= nextRawWords.length) {
    return prev;
  }

  const trimmedNext =
    overlapWords > 0 ? nextRawWords.slice(overlapWords).join(' ') : next;
  return trimmedNext ? `${prev} ${trimmedNext}` : prev;
}
