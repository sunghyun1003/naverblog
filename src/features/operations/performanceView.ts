import type { ManualMetricEntry, MeasuredPost } from "../../../shared/performance";

/** Rank text for a measured value. null means "not found within the checked depth", never zero. */
export function rankLabel(rank: number | null | undefined, depth: number): string {
  return typeof rank === "number" ? `${rank}위` : `${depth}위 밖`;
}

/** Change against the previous measured day. Positive = moved up. */
export function rankChange(history: MeasuredPost["history"] | undefined, field: "keywordRank" | "titleRank"): number | null {
  const points = (history ?? []).filter(point => typeof point[field] === "number");
  if (points.length < 2) return null;
  return (points.at(-2)![field] as number) - (points.at(-1)![field] as number);
}

export function latestMetric(entries: ManualMetricEntry[] | undefined): ManualMetricEntry | null {
  return entries?.length ? entries.at(-1)! : null;
}

export function daysSince(iso: string | null, now = new Date()): number | null {
  if (!iso) return null;
  const time = new Date(iso).getTime();
  return Number.isFinite(time) ? Math.max(0, Math.floor((now.getTime() - time) / 86_400_000)) : null;
}

export function todayKey(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}
