import assert from "node:assert/strict";
import test from "node:test";
import { buildApp } from "../server/http/app.js";
import { GitHubAutomationService } from "../server/services/github-automation.js";
import { MemoryPerformanceMetricsStore, performanceMetricsDocumentSchema, saveManualMetric } from "../server/services/performance.js";
import { daysSince, latestMetric, rankChange, rankLabel } from "../src/features/operations/performanceView.js";
import { testSystem } from "./helpers.js";

const input = { date: "2026-12-18", views: 120, likes: 3, comments: null };

test("manual metrics keep one entry per date, are ordered, and refuse stale revisions", async () => {
  const store = new MemoryPerformanceMetricsStore();
  const first = await saveManualMetric(store, "123", 0, input, "publisher");
  assert.deepEqual(performanceMetricsDocumentSchema.parse(first), first);
  const second = await saveManualMetric(store, "123", 1, { ...input, date: "2026-12-10", views: 40 }, "publisher");
  const replaced = await saveManualMetric(store, "123", 2, { ...input, views: 150 }, "publisher");
  assert.deepEqual(replaced.posts["123"]!.map(entry => [entry.date, entry.views]), [["2026-12-10", 40], ["2026-12-18", 150]]);
  assert.equal(second.revision + 1, replaced.revision);
  await assert.rejects(saveManualMetric(store, "123", 1, input, "publisher"), { code: "PERFORMANCE_METRICS_CONFLICT" });
  assert.equal(latestMetric(replaced.posts["123"])?.views, 150);
});

test("rank labels never turn a missing rank into a number", () => {
  assert.equal(rankLabel(7, 300), "7위");
  assert.equal(rankLabel(null, 300), "300위 밖");
  assert.equal(rankChange([{ date: "a", keywordRank: 12, titleRank: null }, { date: "b", keywordRank: 9, titleRank: null }], "keywordRank"), 3);
  assert.equal(rankChange([{ date: "a", keywordRank: 12, titleRank: null }], "keywordRank"), null);
  assert.equal(daysSince("2026-12-01T00:00:00Z", new Date("2026-12-18T00:00:00Z")), 17);
  assert.equal(daysSince(null), null);
});

test("performance API reads without GitHub and writes metrics only for published content with publish permission", async t => {
  const system = testSystem();
  const content = await system.contentService.create({ title: "성과 기록 테스트", topic: "자동차보험", strategy: "original", idempotencyKey: "performance" }, { id: "a", roles: ["admin"] });
  const app = buildApp({ system }); t.after(() => app.close());
  const empty = await app.inject({ method: "GET", url: "/api/performance" });
  assert.equal(empty.statusCode, 200);
  assert.deepEqual(empty.json(), { measurement: null, metrics: { schemaVersion: 1, revision: 0, posts: {} } });
  const url = `/api/performance/metrics/${content.id}`;
  const payload = { expectedRevision: 0, input };
  assert.equal((await app.inject({ method: "PUT", url, payload })).statusCode, 409);
  await system.repository.updateContent({ ...content, state: "published", publishedAt: content.createdAt });
  const before = await system.contentService.detail(content.id);
  assert.equal((await app.inject({ method: "PUT", url, payload, headers: { "x-user-roles": "editor" } })).statusCode, 403);
  const saved = await app.inject({ method: "PUT", url, payload, headers: { "x-user-roles": "publisher" } });
  assert.equal(saved.statusCode, 200, saved.body);
  for (const invalid of [{ ...input, views: -1 }, { ...input, views: 1.5 }, { ...input, date: "12/18" }, { date: input.date, views: null, likes: null, comments: null }, { ...input, extra: 1 }]) {
    assert.equal((await app.inject({ method: "PUT", url, payload: { expectedRevision: 1, input: invalid } })).statusCode, 400);
  }
  assert.equal((await app.inject({ method: "GET", url: "/api/performance" })).json().metrics.posts[content.id][0].views, 120);
  assert.deepEqual(await system.contentService.detail(content.id), before);
});

test("GitHub reads the measurement file and writes only the metrics file with SHA protection", async () => {
  let metrics: unknown = null;
  let sha = "";
  const calls: Array<{ url: string; method: string }> = [];
  const measurement = { schemaVersion: 1, measuredAt: "2026-12-18T01:23:00Z", dateKey: "2026-12-18", source: "NAVER", keywordDepth: 300, titleDepth: 30, posts: [] };
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    const path = String(url);
    calls.push({ url: path, method: init?.method ?? "GET" });
    if (path.includes("output/performance/latest.json")) return Response.json({ encoding: "base64", content: Buffer.from(JSON.stringify(measurement)).toString("base64") });
    if (init?.method === "PUT") {
      const body = JSON.parse(String(init.body));
      assert.equal(body.sha ?? "", sha);
      metrics = JSON.parse(Buffer.from(body.content, "base64").toString("utf8")); sha = "next";
      return Response.json({});
    }
    return metrics ? Response.json({ sha, encoding: "base64", content: Buffer.from(JSON.stringify(metrics)).toString("base64") }) : Response.json({}, { status: 404 });
  }) as typeof fetch;
  const store = new GitHubAutomationService({ owner: "fixture", repository: "private", branch: "main", token: "fixture-token" }, fetcher);
  assert.equal((await store.getPerformanceMeasurement())?.measuredAt, measurement.measuredAt);
  const saved = await saveManualMetric(store, "123", 0, input, "publisher");
  assert.deepEqual(await store.getPerformanceMetrics(), saved);
  await assert.rejects(saveManualMetric(store, "123", 0, input, "publisher"), { code: "PERFORMANCE_METRICS_CONFLICT" });
  assert.ok(calls.filter(call => call.method !== "GET").every(call => call.url.includes("/contents/dashboard/performance-metrics.json")));
  metrics = { schemaVersion: 9 };
  await assert.rejects(store.getPerformanceMetrics(), { code: "PERFORMANCE_METRICS_DATA_INVALID" });
});
