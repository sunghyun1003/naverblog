import { z } from "zod";
import { DomainError } from "../domain/errors.js";
import type { ManualMetricInput, PerformanceMetricsDocument } from "../../shared/performance.js";

const count = z.number().int().min(0).max(1_000_000_000).nullable();
const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const manualMetricInputSchema = z.object({ date: dateKey, views: count, likes: count, comments: count }).strict()
  .refine(value => value.views !== null || value.likes !== null || value.comments !== null, "조회수·공감·댓글 중 하나 이상 입력해주세요.");
export const performanceMetricsDocumentSchema = z.object({
  schemaVersion: z.literal(1), revision: z.number().int().nonnegative(),
  posts: z.record(z.string().min(1).max(64), z.array(z.object({
    date: dateKey, views: count, likes: count, comments: count, recordedAt: z.iso.datetime(), recordedBy: z.string(),
  })).max(400)),
});

export interface PerformanceMetricsStore {
  getPerformanceMetrics(): Promise<PerformanceMetricsDocument>;
  comparePerformanceMetrics(value: PerformanceMetricsDocument, expectedRevision: number): Promise<boolean>;
}
export const emptyPerformanceMetrics = (): PerformanceMetricsDocument => ({ schemaVersion: 1, revision: 0, posts: {} });
const conflict = () => new DomainError("PERFORMANCE_METRICS_CONFLICT", "다른 화면에서 성과 기록이 변경되었습니다. 새로고침 후 다시 저장해주세요.", 409);

/** One entry per post and date: saving the same date again replaces that day's numbers. */
export async function saveManualMetric(store: PerformanceMetricsStore, contentId: string, expectedRevision: number,
  input: ManualMetricInput, actor: string): Promise<PerformanceMetricsDocument> {
  const current = await store.getPerformanceMetrics();
  if (current.revision !== expectedRevision) throw conflict();
  const entry = { ...input, recordedAt: new Date().toISOString(), recordedBy: actor };
  const entries = [...(current.posts[contentId] ?? []).filter(item => item.date !== input.date), entry]
    .sort((a, b) => a.date.localeCompare(b.date)).slice(-400);
  const next: PerformanceMetricsDocument = { ...current, revision: current.revision + 1, posts: { ...current.posts, [contentId]: entries } };
  if (!await store.comparePerformanceMetrics(next, current.revision)) throw conflict();
  return next;
}

/** Local demo only. Production records live in the private repository. */
export class MemoryPerformanceMetricsStore implements PerformanceMetricsStore {
  private document = emptyPerformanceMetrics();
  async getPerformanceMetrics() { return structuredClone(this.document); }
  async comparePerformanceMetrics(value: PerformanceMetricsDocument, revision: number) {
    if (this.document.revision !== revision) return false;
    this.document = structuredClone(value);
    return true;
  }
}
