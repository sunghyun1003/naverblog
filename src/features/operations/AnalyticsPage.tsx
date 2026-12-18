import { BarChart3, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { getPerformance, listContents, saveManualMetric } from "../../api/client";
import type { ApiContent } from "../../api/types";
import { Button } from "../../components/Button";
import type { ManualMetricEntry, MeasuredPost, PerformanceView } from "../../../shared/performance";
import { daysSince, latestMetric, rankChange, rankLabel, todayKey } from "./performanceView";

const seoul = (iso: string) => new Date(iso).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul" });

function Change({ value }: { value: number | null }) {
  if (!value) return null;
  return <span className={value > 0 ? "rank-change rank-change--up" : "rank-change rank-change--down"}>{value > 0 ? `▲${value}` : `▼${-value}`}</span>;
}

function MetricForm({ contentId, latest, revision, onSaved }: {
  contentId: string; latest: ManualMetricEntry | null; revision: number; onSaved: (view: PerformanceView["metrics"]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(todayKey());
  const [values, setValues] = useState({ views: "", likes: "", comments: "" });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const toNumber = (value: string) => value.trim() === "" ? null : Number(value);
  async function save() {
    const input = { date, views: toNumber(values.views), likes: toNumber(values.likes), comments: toNumber(values.comments) };
    if ([input.views, input.likes, input.comments].every(value => value === null)) { setMessage("조회수·공감·댓글 중 하나 이상 입력해주세요."); return; }
    if ([input.views, input.likes, input.comments].some(value => value !== null && (!Number.isInteger(value) || value < 0))) { setMessage("0 이상의 정수로 입력해주세요."); return; }
    setBusy(true);
    try {
      onSaved(await saveManualMetric(contentId, revision, input));
      setValues({ views: "", likes: "", comments: "" });
      setMessage("저장했습니다.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "저장하지 못했습니다. 입력 내용은 유지됩니다.");
    } finally { setBusy(false); }
  }
  return <div className="performance-metrics">
    <p>{latest
      ? <>조회수 <strong>{latest.views ?? "-"}</strong> · 공감 <strong>{latest.likes ?? "-"}</strong> · 댓글 <strong>{latest.comments ?? "-"}</strong> <span>({latest.date} 기준, 직접 입력)</span></>
      : <span>입력된 조회수가 없습니다.</span>}</p>
    <Button onClick={() => setOpen(value => !value)} aria-expanded={open}>{open ? "닫기" : "통계 입력"}</Button>
    {open ? <div className="performance-metrics__form">
      <label><span>기준일</span><input type="date" value={date} max={todayKey()} disabled={busy} onChange={event => setDate(event.target.value)} /></label>
      {(["views", "likes", "comments"] as const).map(key => <label key={key}><span>{key === "views" ? "누적 조회수" : key === "likes" ? "공감" : "댓글"}</span>
        <input type="number" min={0} step={1} inputMode="numeric" value={values[key]} disabled={busy} onChange={event => setValues(current => ({ ...current, [key]: event.target.value }))} /></label>)}
      <Button variant="brand" onClick={() => void save()} disabled={busy || !date}>{busy ? "저장 중..." : "저장"}</Button>
    </div> : null}
    {message ? <p role="status">{message}</p> : null}
  </div>;
}

function Exposure({ post, keywordDepth, titleDepth }: { post: MeasuredPost; keywordDepth: number; titleDepth: number }) {
  return <dl className="performance-exposure">
    <div><dt>키워드 ‘{post.keyword || "없음"}’</dt><dd>{rankLabel(post.keywordRank, keywordDepth)} <Change value={rankChange(post.history, "keywordRank")} /></dd></div>
    <div><dt>제목 검색</dt><dd>{post.titleRank ? `${post.titleRank}위` : `${titleDepth}위 밖 (검색 반영 미확인)`}</dd></div>
    <div><dt>GEO 구조</dt><dd>3줄 요약 {post.structure.keyTakeaways} · FAQ {post.structure.faq} · 직접 답변 {post.structure.directAnswer ? "있음" : "없음"} · 공식 근거 {post.structure.officialSources}</dd></div>
  </dl>;
}

export function AnalyticsPage() {
  const [contents, setContents] = useState<ApiContent[]>([]);
  const [view, setView] = useState<PerformanceView | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const controller = useRef<AbortController | null>(null);
  const load = useCallback(async (refresh = false) => {
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    setLoading(true);
    try {
      const [list, performance] = await Promise.all([listContents(request.signal, refresh), getPerformance(request.signal, refresh)]);
      if (request.signal.aborted) return;
      setContents(list.items.filter(item => item.state === "published" || item.state === "measured"));
      setView(performance);
      setMessage("");
    } catch (error) {
      if (!request.signal.aborted) setMessage(error instanceof Error ? error.message : "성과 정보를 불러오지 못했습니다.");
    } finally {
      if (!request.signal.aborted) setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); return () => controller.current?.abort(); }, [load]);

  const measurement = view?.measurement ?? null;
  const measured = new Map((measurement?.posts ?? []).map(post => [post.contentId, post]));
  const ordered = [...contents].sort((a, b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""));
  const topTen = (measurement?.posts ?? []).filter(post => typeof post.keywordRank === "number" && post.keywordRank <= 10).length;
  const indexed = (measurement?.posts ?? []).filter(post => typeof post.titleRank === "number").length;

  return <div className="operations-page" aria-busy={loading}>
    <header className="operations-heading"><Button icon={<RefreshCw size={17} />} onClick={() => void load(true)} disabled={loading}>새로고침</Button></header>
    <div className="operations-notice" role="note">
      검색 노출은 매일 1회 <strong>네이버 블로그 검색 API(정확도순)</strong>로 측정한 실제 순위입니다. 통합검색·스마트블록 노출과는 다를 수 있습니다.
      조회수·공감·댓글은 네이버가 공개 API를 제공하지 않아 블로그 통계에서 보고 <strong>직접 입력</strong>한 값만 표시합니다. 추정치는 표시하지 않습니다.
    </div>
    {message ? <div className="operations-notice" role="alert">{message}</div> : null}
    <section className="performance-summary" aria-label="성과 요약">
      <div><span>발행 완료</span><strong>{contents.length}건</strong></div>
      <div><span>키워드 10위 이내</span><strong>{measurement ? `${topTen}건` : "-"}</strong></div>
      <div><span>검색 반영 확인</span><strong>{measurement ? `${indexed}건` : "-"}</strong></div>
      <div><span>최근 측정</span><strong>{measurement ? new Date(measurement.measuredAt).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "측정 전"}</strong></div>
    </section>
    <section className="schedule-list performance-list" aria-label="발행 원고별 성과">
      {loading && !contents.length ? <div className="operations-empty" role="status">성과 정보를 불러오는 중입니다.</div> : ordered.map(content => {
        const post = measured.get(content.id);
        const days = daysSince(content.publishedAt);
        return <article key={content.id}>
          <header><h2><Link to={"/contents/" + content.id}>{content.number ? `${content.number}번 · ` : ""}{content.title}</Link></h2>
            {post?.url ? <a className="published-link" href={post.url} target="_blank" rel="noopener noreferrer">게시글 보기 ↗</a> : null}</header>
          <p className="performance-date">{content.publishedAt ? `발행 기록 ${seoul(content.publishedAt)}${days !== null ? ` · ${days}일 경과` : ""}` : "발행일 미기록"}</p>
          {post && measurement ? <Exposure post={post} keywordDepth={measurement.keywordDepth} titleDepth={measurement.titleDepth} />
            : <p className="performance-pending">검색 노출 측정 전입니다. 게시 URL이 등록되어 있으면 다음 측정부터 표시됩니다.</p>}
          {view ? <MetricForm contentId={content.id} latest={latestMetric(view.metrics.posts[content.id])} revision={view.metrics.revision}
            onSaved={metrics => setView(current => current ? { ...current, metrics } : current)} /> : null}
        </article>;
      })}
      {!loading && !contents.length ? <div className="operations-empty analytics-empty"><BarChart3 size={30} aria-hidden="true" /><strong>발행 완료한 원고가 없습니다</strong><span>발행 관리에서 수동 발행 완료를 기록하면 이곳에 표시됩니다.</span></div> : null}
    </section>
  </div>;
}
