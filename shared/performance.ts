/** Daily NAVER blog search exposure measured by the automation repository (output/performance/latest.json). */
export interface PerformanceHistoryPoint { date: string; keywordRank: number | null; titleRank: number | null }
export interface MeasuredPost {
  contentId: string;
  url: string;
  publishedAt: string | null;
  title: string;
  keyword: string;
  keywordRank: number | null;
  titleRank: number | null;
  history: PerformanceHistoryPoint[];
  structure: { keyTakeaways: number; faq: number; directAnswer: boolean; officialSources: number };
}
export interface PerformanceMeasurement {
  schemaVersion: 1;
  measuredAt: string;
  dateKey: string;
  source: string;
  keywordDepth: number;
  titleDepth: number;
  posts: MeasuredPost[];
}

/** Numbers the operator copied from NAVER blog statistics. Never estimated. */
export interface ManualMetricEntry {
  date: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
  recordedAt: string;
  recordedBy: string;
}
export interface PerformanceMetricsDocument {
  schemaVersion: 1;
  revision: number;
  posts: Record<string, ManualMetricEntry[]>;
}
export interface ManualMetricInput { date: string; views: number | null; likes: number | null; comments: number | null }

export interface PerformanceView { measurement: PerformanceMeasurement | null; metrics: PerformanceMetricsDocument }
