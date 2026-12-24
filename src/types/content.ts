export type ContentStatus =
  | "drafting"
  | "ready"
  | "scheduled"
  | "published"
  | "deleted";

export interface ContentItem {
  id: string;
  number?: number;
  title: string;
  status: ContentStatus;
  createdAt?: string;
  updatedAt: string;
  /** Raw timestamp for sorting; updatedAt is display text. */
  updatedAtRaw?: string;
  publishAt: string | null;
}

export interface ActivityItem {
  id: string;
  title: string;
  message: string;
  time: string;
  tone: "brand" | "warning" | "info" | "neutral";
}
