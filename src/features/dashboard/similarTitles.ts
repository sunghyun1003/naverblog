// Non-blocking hint for the "콘텐츠 만들기" dialog: lists existing manuscripts
// that share a distinctive situation word (예: 우박, 펑크, 시운전) with the typed
// topic. Character-pair similarity misses "우박 피해 보상" vs "우박에 보닛 손상",
// so this matches whole words instead. It never blocks creation.

// Words that appear across many titles and say nothing about the situation.
const GENERIC = new Set([
  "자동차보험", "자동차", "보험", "한화손보", "캐롯", "보상", "보장", "피해", "손해", "확인", "방법", "기준",
  "경우", "처리", "어떻게", "무엇", "언제", "어디서", "왜", "될까요", "되나요", "할까요", "있을까요", "받을",
  "수", "때", "전", "후", "뒤", "중", "순서", "항목", "이유", "차이", "비교", "정리", "알아보기", "총정리",
  "내", "차", "차량", "운전", "사고", "가입", "특약", "보험료", "보험금", "담보", "계약",
]);
const PARTICLES = /(으로|에서|에게|까지|부터|이나|이면|라면|하면|으면|이랑|와|과|은|는|이|가|을|를|에|의|로|도|만|면)$/u;

export function situationWords(text: string): string[] {
  const words = String(text ?? "").normalize("NFKC").toLowerCase()
    .split(/[^가-힣a-z0-9]+/u)
    .map((word) => (word.length > 2 ? word.replace(PARTICLES, "") : word))
    .filter((word) => word.length >= 2 && !GENERIC.has(word));
  return [...new Set(words)];
}

export interface SimilarTitle { id: string; number?: number; title: string; matched: string[] }

export function findSimilarTitles(
  topic: string,
  contents: { id: string; number?: number; title: string }[],
  limit = 3,
): SimilarTitle[] {
  const words = situationWords(topic);
  if (!words.length) return [];
  return contents
    .map((content) => {
      const title = content.title.normalize("NFKC").toLowerCase().replace(/\s+/g, "");
      return { id: content.id, number: content.number, title: content.title, matched: words.filter((word) => title.includes(word)) };
    })
    .filter((item) => item.matched.length > 0)
    .sort((a, b) => b.matched.length - a.matched.length || (b.number ?? 0) - (a.number ?? 0))
    .slice(0, limit);
}
