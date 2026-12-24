import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Code2,
  ChevronDown,
  ExternalLink,
  FileCheck2,
  Globe2,
  Images,
  LayoutTemplate,
  Languages,
  Pencil,
  RefreshCw,
  SearchCheck,
  ShieldAlert,
  Trash2,
  UserRound,
  Copy,
  Download,
} from "lucide-react";
import { Fragment, lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ApiError, cancelContentSchedule, contentImageUrl, generateContentImages, getContentCopyAssets, getContentWord, selectContentImages } from "../../api/client";
import { markdownBlocks, renderableImages } from "./imageUsage";
import type { ApiContent, ApiContentVersion, ApiGeneratedImagePackage } from "../../api/types";
import { Button } from "../../components/Button";
import { PageLoadingState } from "../../components/PageLoadingState";
import { StatusBadge } from "../../components/StatusBadge";
import type { ContentStatus } from "../../types/content";
import { RejectDialog } from "./RejectDialog";
import { EditContentDialog } from "./EditContentDialog";
import { approvalNumber, COMPLIANCE_IMAGE_ALT, COMPLIANCE_IMAGE_PATH, complianceFooterHtml } from "../../../shared/compliance-footer";

import { EvidenceReviewPanel, evidenceReviewFrom } from "./EvidenceReviewPanel";
import { useContentDetail } from "./useContentDetail";
import { NaverDraftButton } from "./NaverDraftButton";

const complianceImageSrc = `${import.meta.env.BASE_URL}${COMPLIANCE_IMAGE_PATH.slice(1)}`;

const ComplianceFeedbackPanel = lazy(() => import("./ComplianceFeedbackPanel"));
type ReviewTab = "draft" | "sources" | "images" | "history" | "compliance";

interface VisualPlanItem {
  afterSection: number;
  purpose: "concept" | "comparison" | "checklist" | "process";
  brief: string;
  altText: string;
}

interface NativeKoreanQuality {
  status: "passed" | "warning" | "failed";
  score: number;
  counts: { high: number; medium: number; low: number };
  naturalVoice?: { sentenceCount: number; flaggedCount: number; ratio: number; items: Array<{ path: string; sentence: string }> };
  issues: Array<{
    id: string;
    path: string;
    severity: "HIGH" | "MEDIUM" | "LOW";
    category: string;
    excerpt: string;
    feedback: string;
    suggestedDirection: string;
    rewriteExample?: string;
  }>;
}

const visualPurposeLabel: Record<VisualPlanItem["purpose"], string> = {
  concept: "개념 설명",
  comparison: "비교",
  checklist: "체크리스트",
  process: "절차",
};

function visualPlanFrom(version: ApiContentVersion | null): VisualPlanItem[] {
  const value = version?.metadata.visualPlan;
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const candidate = item as Record<string, unknown>;
    const purpose = candidate.purpose;
    if (!Number.isInteger(candidate.afterSection)
      || !["concept", "comparison", "checklist", "process"].includes(String(purpose))
      || typeof candidate.brief !== "string"
      || typeof candidate.altText !== "string") return [];
    return [{
      afterSection: candidate.afterSection as number,
      purpose: purpose as VisualPlanItem["purpose"],
      brief: candidate.brief,
      altText: candidate.altText,
    }];
  });
}

function imagePackageFrom(version: ApiContentVersion | null): ApiGeneratedImagePackage | null {
  const value = version?.metadata.imagePackage;
  if (!value || typeof value !== "object") return null;
  const candidate = value as Record<string, unknown>;
  if (!['queued', 'ready', 'failed'].includes(String(candidate.status)) || typeof candidate.runId !== "string") return null;
  return candidate as unknown as ApiGeneratedImagePackage;
}

function queuedImagePackage(content: ApiContent): ApiGeneratedImagePackage | null {
  if (content.imageGenerationStatus !== "queued") return null;
  return {
    schemaVersion: 1,
    status: "queued",
    runId: content.id,
    assets: [],
  };
}

function nativeKoreanQualityFrom(version: ApiContentVersion | null): NativeKoreanQuality | null {
  const value = version?.metadata.nativeKoreanQuality;
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<NativeKoreanQuality>;
  if (!candidate.counts || !Array.isArray(candidate.issues) || !["passed", "warning", "failed"].includes(String(candidate.status))) return null;
  return candidate as NativeKoreanQuality;
}

/** Sentences that stopped completion, in the reviewer's own words. */
function blockingIssuesFrom(version: ApiContentVersion | null): Array<{ excerpt: string; direction: string }> {
  const review = version?.metadata.toneReview as { issues?: unknown } | null | undefined;
  if (!Array.isArray(review?.issues)) return [];
  return (review.issues as Array<Record<string, unknown>>)
    .filter((issue) => issue?.severity === "HIGH" && typeof issue.excerpt === "string")
    .map((issue) => ({ excerpt: String(issue.excerpt), direction: String(issue.suggestedDirection || issue.feedback || "") }));
}

const pipelineStageLabel: Record<string, string> = {
  collect_trends: "트렌드 수집",
  verify_sources: "공식 근거 검증",
  create_brief: "기획서 생성",
  write_draft: "초안 작성",
  optimize_seo: "SEO 최적화",
  optimize_geo: "GEO 최적화",
  humanize_tone: "문장 편집",
  quality_assurance: "품질 검사",
  notify_review: "검토 요청",
};

const recoveryStageLabel = {
  evidence: "공식 근거 수집",
  article: "원고 작성",
  tone: "문장 편집",
  render: "원고 저장 (AI 호출 없음)",
  images: "이미지 생성",
} as const;

const generationStageLabel: Record<string, string> = {
  preflight: "사전 점검",
  evidence_research: "공식 근거 수집",
  evidence_validation: "공식 근거 검증",
  article_generation: "원고 작성",
  content_quality: "원고 품질 검사",
  tone_review: "문장 편집",
  package_render: "원고 패키지 저장",
  completion: "완성 상태 확인",
  completed: "원고 생성 완료",
};

export function ReviewPage() {
  const navigate = useNavigate();
  const { contentId } = useParams();
  const { detail, connectionStatus, loadError, reload, refresh, applyDetail, reject: rejectApi, resumeTone: resumeToneApi, retryFailed: retryFailedApi, edit: editApi, remove: removeApi } = useContentDetail(contentId);
  const [tab, setTab] = useState<ReviewTab>("draft");
  const [feedbackOpened, setFeedbackOpened] = useState(false);
  const [activeOutline, setActiveOutline] = useState("summary");
  const [expandedQuality, setExpandedQuality] = useState("");
  const [rejectOpen, setRejectOpen] = useState(false);
  const [decisionBusy, setDecisionBusy] = useState<"reject" | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [editBusy, setEditBusy] = useState(false);
  const [editSnapshot, setEditSnapshot] = useState<{ version: ApiContentVersion; updatedAt: string } | null>(null);
  const [editError, setEditError] = useState("");
  const [editConflict, setEditConflict] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [cancelScheduleBusy, setCancelScheduleBusy] = useState(false);
  const [rewritePending, setRewritePending] = useState(false);
  const [toneResumeBusy, setToneResumeBusy] = useState(false);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [imagePending, setImagePending] = useState(false);
  const [imageBusy, setImageBusy] = useState(false);
  const [imageRequestStartedAt, setImageRequestStartedAt] = useState<number | null>(null);
  const [copyBusy, setCopyBusy] = useState(false);
  const [wordBusy, setWordBusy] = useState(false);
  const [toast, setToast] = useState("");
  useEffect(() => {
    if (detail?.content.rewriteStatus === "queued") setRewritePending(true);
  }, [detail?.content.id, detail?.content.rewriteStatus]);

  useEffect(() => {
    if (!rewritePending) return;
    let stopped = false;
    let attempts = 0;
    const poll = async () => {
      attempts += 1;
      try {
        const next = await refresh();
        if (stopped) return;
        if (next.content.rewriteStatus === "completed") {
          setRewritePending(false);
          setToast("원고 수정이 완료됐습니다. 이미지 진행 상태는 이미지 탭에서 별도로 확인할 수 있어요.");
          window.setTimeout(() => setToast(""), 5000);
        } else if (next.content.rewriteStatus === "failed") {
          setRewritePending(false);
          setToast("원고 수정이 중단됐습니다. 저장된 원고와 실패 단계부터 재작업할 수 있습니다.");
          window.setTimeout(() => setToast(""), 5000);
        } else if (attempts >= 40) {
          setRewritePending(false);
          setToast("재작성 시간이 길어지고 있습니다. 실행 이력에서 원고 수정 작업을 확인해주세요.");
          window.setTimeout(() => setToast(""), 7000);
        }
      } catch {
        if (attempts >= 40 && !stopped) setRewritePending(false);
      }
    };
    void poll();
    const interval = window.setInterval(() => void poll(), 15_000);
    return () => {
      stopped = true;
      window.clearInterval(interval);
    };
  }, [refresh, rewritePending]);

  useEffect(() => {
    if (!imagePending) return;
    let stopped = false;
    let attempts = 0;
    const poll = async () => {
      attempts += 1;
      try {
        const next = await refresh();
        if (stopped) return;
        const nextPackage = imagePackageFrom(next.versions.at(-1) ?? null);
        const packageTime = Date.parse(nextPackage?.generatedAt ?? nextPackage?.updatedAt ?? "");
        const isNewResult = imageRequestStartedAt === null || (Number.isFinite(packageTime) && packageTime >= imageRequestStartedAt - 5_000);
        if (nextPackage?.status === "ready" && isNewResult) {
          setImagePending(false);
          setImageRequestStartedAt(null);
          setTab("images");
          setToast("대표 이미지와 본문 이미지가 완성됐어요. 사용 전 미리보기를 확인해주세요.");
          window.setTimeout(() => setToast(""), 5000);
        } else if (nextPackage?.status === "failed" && isNewResult) {
          setImagePending(false);
          setImageRequestStartedAt(null);
          setTab("images");
          setToast(nextPackage?.assets?.length
            ? "이미지는 저장됐지만 일부 검수를 통과하지 못했습니다. 이미지 탭에서 이유를 보고 본문에 적용하거나 해당 이미지만 수정할 수 있어요."
            : "이미지 생성이 중단됐습니다. 원고는 보존되어 있으며 이미지 탭에서 오류를 확인하고 다시 요청할 수 있어요.");
          window.setTimeout(() => setToast(""), 5000);
        } else if (attempts >= 40) {
          setImagePending(false);
          setToast("이미지 생성 시간이 길어지고 있습니다. 실행 이력에서 이미지 생성 작업을 확인해주세요.");
          window.setTimeout(() => setToast(""), 7000);
        }
      } catch {
        if (attempts >= 40 && !stopped) setImagePending(false);
      }
    };
    void poll();
    const interval = window.setInterval(() => void poll(), 15_000);
    return () => {
      stopped = true;
      window.clearInterval(interval);
    };
  }, [imagePending, imageRequestStartedAt, refresh]);

  // Automatic generation starts in a separate Actions job. Keep the detail
  // view in sync while that job is queued so users do not mistake the empty
  // image tab for a missing package.
  useEffect(() => {
    if (imagePending || detail?.content.imageGenerationStatus !== "queued") return;
    let stopped = false;
    let attempts = 0;
    let timer: number | null = null;
    const poll = async () => {
      if (stopped) return;
      attempts += 1;
      try {
        const next = await refresh();
        if (stopped) return;
        if (next.content.imageGenerationStatus !== "queued") {
          setTab("images");
          setToast("이미지 생성 결과가 반영되었습니다.");
          window.setTimeout(() => setToast(""), 4200);
        } else if (attempts >= 40) {
          if (timer !== null) window.clearInterval(timer);
          setToast("이미지 생성이 아직 진행 중입니다. 잠시 후 새로고침해주세요.");
          window.setTimeout(() => setToast(""), 5000);
        }
      } catch {
        // A transient GitHub read failure should not interrupt the poll loop.
      }
    };
    void poll();
    timer = window.setInterval(() => void poll(), 15_000);
    return () => {
      stopped = true;
      if (timer !== null) window.clearInterval(timer);
    };
  }, [detail?.content.imageGenerationStatus, imagePending, refresh]);

  if (connectionStatus === "loading") {
    return (
      <div className="review-page">
        <header className="review-header">
          <div className="review-header__title">
            <button className="icon-button" type="button" aria-label="콘텐츠 목록으로 돌아가기" onClick={() => navigate("/contents")}><ArrowLeft size={22} /></button>
            <h1>원고를 불러오는 중입니다</h1>
          </div>
        </header>
        <div className="review-state"><PageLoadingState label="최신 원고와 검수 결과를 불러오는 중입니다." /></div>
      </div>
    );
  }

  if (connectionStatus === "offline" || !detail) {
    return (
      <div className="review-page">
        <header className="review-header">
          <div className="review-header__title">
            <button className="icon-button" type="button" aria-label="콘텐츠 목록으로 돌아가기" onClick={() => navigate("/contents")}><ArrowLeft size={22} /></button>
            <h1>원고를 표시할 수 없습니다</h1>
          </div>
        </header>
        <div className="review-state review-state--error">
          <strong>최신 원고를 불러오지 못했습니다.</strong>
          <p>{loadError || "자동화 서버 연결을 확인한 뒤 다시 시도해주세요."}</p>
          <Button variant="brand" onClick={reload}>다시 시도</Button>
        </div>
      </div>
    );
  }

  const apiState = detail.content.state;
  const status: ContentStatus = apiState === "review_ready" || apiState === "approved"
      ? "ready"
      : apiState === "deleted"
        ? "deleted"
        : apiState === "scheduled"
          ? "scheduled"
          : apiState === "published" || apiState === "measured"
            ? "published"
            : apiState === "drafting"
              ? "drafting"
              : "drafting";
  const staleDetail = detail.freshness?.stale === true;
  const generationRecovery = detail.recovery?.recoverable ? detail.recovery : null;
  const latestJob = detail.jobs[0] ?? null;
  const autoReady = detail.automation?.autoApproved === true && detail.automation.reviewStatus === "approved";
  const pipelineBusy = ["queued", "running"].includes(latestJob?.status ?? "")
    || detail.content.rewriteStatus === "queued";
  // A failed quality run is still actionable: the reviewer should be able to
  // reject it and trigger a rewrite instead of being trapped on this page.
  const canReject = (autoReady || status === "ready" || status === "drafting")
    && !["scheduled", "published", "deleted"].includes(status)
    && connectionStatus === "connected"
    && !staleDetail
    && !pipelineBusy
    && decisionBusy === null;
  const currentSources = detail.sources.map((source) => ({
    organization: source.organization,
    date: source.collectedAt.slice(0, 10),
    note: source.title,
    url: /^https?:\/\//i.test(source.url) ? source.url : "",
  }));
  const latestVersion = detail.versions.at(-1) ?? null;
  // Age of the read cache and manual publication tracking do not lock an
  // article. The save endpoint checks the authoritative version for conflicts.
  const editUnavailableReason = status === "deleted" ? "삭제된 원고는 수정할 수 없습니다."
    : !latestVersion?.body.trim() ? "수정할 원고 본문이 없습니다."
      : connectionStatus !== "connected" ? "서버 연결을 확인해주세요."
        : editBusy || deleteBusy || cancelScheduleBusy ? "처리 중입니다." : "";
  const imagePackage = imagePackageFrom(latestVersion) ?? queuedImagePackage(detail.content);
  const renderableImagePackage = renderableImages(imagePackage);
  const imageGenerationFailed = !renderableImagePackage && (imagePackage?.status === "failed" || detail.content.imageGenerationStatus === "failed");
  const imageGenerationReady = renderableImagePackage !== null;
  const imageGenerationQueued = imagePackage?.status === "queued";
  const evidenceReview = evidenceReviewFrom(latestVersion);
  const effectiveQualityItems = detail.qualityResults.map((result) => {
        const definition = {
          facts: { label: "사실 근거", icon: CheckCircle2, tone: "positive" },
          seo: { label: "SEO 점검", icon: SearchCheck, tone: "info" },
          geo: { label: "GEO 점검", icon: Globe2, tone: "info" },
          editorial: { label: "편집 품질", icon: LayoutTemplate, tone: "positive" },
          tone: { label: "최종 검수", icon: UserRound, tone: "positive" },
          native_korean: { label: "한국어 표현 패턴", icon: Languages, tone: "positive" },
          advertising: { label: "광고 위험", icon: ShieldAlert, tone: "warning" },
        }[result.category];
        return {
          id: result.category,
          label: result.category === "native_korean" ? definition.label : `${definition.label} ${result.score}점`,
          status: result.status,
          icon: definition.icon,
          tone: result.status === "warning" || result.status === "failed" ? "warning" : definition.tone,
          detail: `${result.category === "native_korean" ? "지정된 표현 패턴을 검사한 결과이며, 글 전체의 자연스러움을 보장하는 점수가 아닙니다. " : ""}${result.messages.join(" ")}`,
        };
      });
  const failedQualityItems = effectiveQualityItems.filter((item) => item.status === "failed");
  const toneResumeAvailable = failedQualityItems.some((item) => item.id === "tone")
    && detail.content.rewriteStatus !== "queued"
    && status !== "deleted"
    && status !== "scheduled"
    && status !== "published";
  const toneDiffSummary = Array.isArray(latestVersion?.metadata.diffSummary)
    ? latestVersion.metadata.diffSummary.filter((item): item is string => typeof item === "string")
    : [];
  const visualPlan = visualPlanFrom(latestVersion);
  const nativeKoreanQuality = nativeKoreanQualityFrom(latestVersion);
  const blockingIssues = generationRecovery?.resumeFrom === "tone" ? blockingIssuesFrom(latestVersion) : [];
  const complianceNumber = approvalNumber(latestVersion?.metadata.approvalNumber);
  const copyBody = typeof latestVersion?.metadata.copyPackage === "string" ? latestVersion.metadata.copyPackage : latestVersion?.body ?? "";
  const copyPackage = copyBody.trim() ? `${copyBody.trim()}\n\n${complianceNumber}` : "";
  const storedCopyHtml = detail.automation?.manualEdit ? "" : typeof latestVersion?.metadata.copyPackageHtml === "string" ? latestVersion.metadata.copyPackageHtml : "";
  const hasCopyContent = Boolean(storedCopyHtml.trim() || latestVersion?.body?.trim());
  // Cache age is not an export failure. The Word endpoint reads the source and
  // checks this version + image hashes on every click, without exporting a stale fallback.
  const wordUnavailableReason = wordBusy ? "Word 파일을 준비하고 있습니다."
    : !latestVersion?.body.trim() ? "저장된 원고 본문이 없습니다."
      : status === "deleted" ? "삭제된 원고는 내려받을 수 없습니다."
        : pipelineBusy || imageGenerationQueued ? "원고 또는 이미지 작업이 끝난 뒤 내려받아주세요."
          : connectionStatus !== "connected" ? "서버 연결을 확인해주세요."
            : "";
  const downloadWord = async () => {
    if (!latestVersion || wordBusy) return;
    setWordBusy(true);
    try {
      const result = await getContentWord(detail.content.id, latestVersion.id, detail.content.updatedAt);
      const url = URL.createObjectURL(result.blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = result.filename;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setToast(`Word 파일을 내려받았습니다. 필수 안내 이미지와 심의필을 포함했습니다.${result.imageCount ? ` 생성 이미지 ${result.imageCount}장도 포함했습니다.` : ""}${result.excludedImageCount ? " 본문에서 제외된 이미지는 포함하지 않았습니다." : ""}`);
    } catch (error) {
      if (error instanceof ApiError && error.code === "WORD_EXPORT_STALE") {
        try {
          const current = await refresh(true);
          setToast(current.freshness?.stale
            ? "최신 원고를 확인하지 못했습니다. 잠시 후 Word 다운로드를 다시 눌러주세요."
            : "원고가 변경되어 최신 내용을 화면에 불러왔습니다. 확인 후 Word 다운로드를 다시 눌러주세요.");
        } catch {
          setToast("최신 원고를 불러오지 못했습니다. 잠시 후 Word 다운로드를 다시 눌러주세요.");
        }
        return;
      }
      setToast(error instanceof Error && !["TimeoutError", "AbortError"].includes(error.name) ? error.message : "Word 파일 준비 시간이 초과됐습니다. 잠시 후 다시 시도해주세요.");
    } finally {
      setWordBusy(false);
    }
  };
  const prepareCopyHtml = async () => {
    const response = await getContentCopyAssets(detail.content.id);
    const imageUrls = Object.fromEntries(response.items.map((item) => [item.assetId, item.url]));
    if (renderableImagePackage?.assets?.some(asset => !imageUrls[asset.id])) throw new Error("이미지 선택 또는 생성 결과가 변경됐습니다. 새로고침 후 다시 복사해주세요.");
    return buildCopyHtml(storedCopyHtml, latestVersion?.title ?? detail.content.title, latestVersion?.body ?? "", detail.content.id, renderableImagePackage, imageUrls, complianceNumber);
  };
  const copySource = async () => {
    setCopyBusy(true);
    try {
      await copyHtmlSource(await prepareCopyHtml(), setToast);
    } catch (error) {
      setToast(error instanceof Error ? error.message : "HTML 소스 복사에 실패했습니다.");
    } finally {
      setCopyBusy(false);
    }
  };
  const copyWithImages = async () => {
    setCopyBusy(true);
    try {
      await copyRichContent(await prepareCopyHtml(), copyPackage, setToast);
    } catch (error) {
      setToast(error instanceof Error ? error.message : "이미지 포함 복사에 실패했습니다.");
    } finally {
      setCopyBusy(false);
    }
  };
  const jumpTo = (id: string) => {
    setActiveOutline(id);
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const generateImages = async (assetId?: string, feedback?: string) => {
    if (!contentId || imageBusy) return;
    setImageBusy(true);
    try {
      setImageRequestStartedAt(Date.now());
      await generateContentImages(contentId, assetId || feedback ? { assetId, feedback } : undefined);
      setImagePending(true);
      setToast("이미지 생성을 요청했어요. 완료되면 자동으로 새 결과를 불러옵니다.");
    } catch (error) {
      setImageRequestStartedAt(null);
      setToast(error instanceof Error ? error.message : "이미지 생성 요청에 실패했습니다.");
    } finally {
      setImageBusy(false);
      window.setTimeout(() => setToast(""), 4200);
    }
  };

  const selectImage = async (assetId: string) => {
    if (!contentId || imageBusy || !imagePackage?.manifestKey || !imagePackage.selectionStateUpdatedAt) return;
    const selected = new Set(imagePackage.appliedAssetIds ?? renderableImagePackage?.assets?.map(asset => asset.id) ?? []);
    const rejected = imagePackage.visualQuality?.assets?.find(asset => asset.id === assetId)?.passed !== true;
    const acknowledged = new Set(imagePackage.selection?.acknowledgedRejectedIds ?? []);
    if (selected.has(assetId)) selected.delete(assetId);
    else {
      if (rejected) {
        const review = imagePackage.visualQuality?.assets?.find(asset => asset.id === assetId);
        if (!window.confirm(`반려 이유: ${review?.defects.join(" · ") || review?.recommendation || "자동 검수 미통과"}\n\n이미지를 직접 확인했으며 이대로 본문에 사용하시겠어요? 자동 검수 기록은 변경하지 않습니다.`)) return;
        acknowledged.add(assetId);
      }
      selected.add(assetId);
    }
    setImageBusy(true);
    try {
      const updated = await selectContentImages(contentId, {
        manifestKey: imagePackage.manifestKey, revision: imagePackage.currentRevision ?? 1,
        expectedUpdatedAt: imagePackage.selectionStateUpdatedAt, assetIds: [...selected], acknowledgedRejectedIds: [...acknowledged],
      });
      applyDetail(updated);
      setToast(`본문과 이미지 포함 복사에 ${selected.size}장을 적용했습니다. 재생성 비용은 발생하지 않습니다.`);
    } catch (error) {
      setToast(error instanceof Error ? error.message : "이미지 적용에 실패했습니다.");
    } finally { setImageBusy(false); window.setTimeout(() => setToast(""), 5000); }
  };

  const reject = async (reason: string) => {
    if (decisionBusy !== null) return;
    setDecisionBusy("reject");
    try {
      const updated = await rejectApi(reason);
      setRejectOpen(false);
      setRewritePending(updated?.rewriteQueued === true);
      if (updated?.rewriteQueued === false) {
        setToast("수정 의견은 저장됐지만 자동 재작성 요청에 실패했습니다. 실행 이력에서 원고 수정 작업을 다시 실행해주세요.");
      } else if (updated?.mirrorSynced === false) {
        setToast("반려 의견을 저장하고 자동 재작성을 시작했어요. 운영 DB는 다음 조회에서 다시 동기화합니다.");
      } else if (updated?.rewriteQueued === true) {
        setToast("수정 의견을 저장하고 자동 재작성을 시작했어요. 완료되면 다시 완성 상태로 돌아옵니다.");
      } else {
        setToast("반려 의견을 저장했어요.");
      }
    } catch (error) {
      setToast(error instanceof Error ? error.message : "반려 처리에 실패했습니다.");
      throw error;
    } finally {
      setDecisionBusy(null);
      window.setTimeout(() => setToast(""), 3600);
    }
  };

  const resumeTone = async () => {
    if (!toneResumeAvailable || toneResumeBusy) return;
    setToneResumeBusy(true);
    try {
      const updated = await resumeToneApi();
      setRewritePending(updated?.rewriteQueued === true);
      setToast("저장된 원고와 말투 피드백만 다시 검사하도록 요청했습니다. 새 원고를 처음부터 만들지 않습니다.");
    } catch (error) {
      setToast(error instanceof Error ? error.message : "저장 원고 재시도를 시작하지 못했습니다.");
    } finally {
      setToneResumeBusy(false);
      window.setTimeout(() => setToast(""), 5200);
    }
  };

  const retryFailedStage = async () => {
    if (!generationRecovery || recoveryBusy) return;
    setRecoveryBusy(true);
    try {
      const updated = await retryFailedApi();
      setRewritePending(updated?.rewriteQueued === true);
      setImagePending(updated?.imagesQueued === true);
      setToast("저장된 산출물은 유지하고 실패한 단계부터 다시 시작했어요.");
    } catch (error) {
      setToast(error instanceof Error ? error.message : "실패 단계 재작업을 시작하지 못했습니다.");
    } finally {
      setRecoveryBusy(false);
      window.setTimeout(() => setToast(""), 5200);
    }
  };

  const saveEdit = async (input: { title: string; body: string; reason: string | null; approvalNumber: string }) => {
    if (!editSnapshot || editBusy) return;
    setEditBusy(true);
    setEditError("");
    try {
      const saved = await editApi({ ...input, expected: { versionId: editSnapshot.version.id, updatedAt: editSnapshot.updatedAt } });
      setEditOpen(false);
      setToast(saved.freshness?.mirrorSynced === false
        ? "수정본은 원본 저장소에 저장됐습니다. 목록 반영은 지연되고 있지만 이 화면은 저장한 최신 내용입니다."
        : "수정본을 저장했어요. 발행 기록은 유지되며 네이버 글 변경이나 자동 재생성은 하지 않습니다.");
    } catch (error) {
      setEditError(error instanceof Error ? error.message : "원고 수정에 실패했습니다. 입력 내용은 유지됩니다.");
      setEditConflict(error instanceof ApiError && ["CONTENT_EDIT_STALE", "CONTENT_STATE_CONFLICT"].includes(error.code));
      throw error;
    } finally {
      setEditBusy(false);
      window.setTimeout(() => setToast(""), 3600);
    }
  };

  const openEdit = () => {
    if (!latestVersion || editUnavailableReason) return;
    setEditSnapshot({ version: latestVersion, updatedAt: detail.content.updatedAt });
    setEditError(""); setEditConflict(false); setEditOpen(true);
  };

  const reloadEdit = async () => {
    if (editBusy || !window.confirm("입력 중인 수정 내용을 지우고 최신 원고로 다시 열까요? 필요한 내용은 먼저 복사해주세요. 저장된 원고는 변경되지 않습니다.")) return;
    setEditBusy(true);
    try {
      const current = await refresh(true);
      const version = current.versions.at(-1);
      if (current.freshness?.stale || !version) throw new Error("최신 원본을 확인하지 못했습니다. 입력 내용은 유지됩니다. 잠시 후 다시 시도해주세요.");
      setEditSnapshot({ version, updatedAt: current.content.updatedAt });
      setEditError(""); setEditConflict(false);
    } catch (error) { setEditError(error instanceof Error ? error.message : "최신 원고를 불러오지 못했습니다."); }
    finally { setEditBusy(false); }
  };

  const remove = async () => {
    if (deleteBusy) return;
    if (!window.confirm("이 원고를 저장소와 운영 DB에서 영구 삭제할까요? 원문·변경 이력·생성 이미지를 복구할 수 없습니다.")) return;
    setDeleteBusy(true);
    try {
      await removeApi();
      navigate("/contents");
    } catch (error) {
      setToast(error instanceof Error ? error.message : "원고 삭제에 실패했습니다.");
      setDeleteBusy(false);
      window.setTimeout(() => setToast(""), 3600);
    }
  };

  return (
    <div className="review-page">
      <header className="review-header">
        <div className="review-header__title">
          <button className="icon-button" type="button" aria-label="콘텐츠 목록으로 돌아가기" onClick={() => navigate("/contents")}>
            <ArrowLeft size={22} />
          </button>
          <div>
            <h1>{detail.content.title}</h1>
            <StatusBadge status={status} />
          </div>
        </div>
        <div className="review-header__actions">
          <NaverDraftButton key={detail.content.id} contentId={detail.content.id} versionId={latestVersion?.id ?? ""}
            disabled={pipelineBusy || !["approved", "review_ready", "scheduled", "published", "measured"].includes(detail.content.state) || !latestVersion} />
          {generationRecovery ? (
            <Button variant="brand" icon={<RefreshCw size={17} />} disabled={recoveryBusy || pipelineBusy} onClick={() => void retryFailedStage()}>
              {recoveryBusy ? "재작업 요청 중..." : `${recoveryStageLabel[generationRecovery.resumeFrom]}부터 재작업`}
            </Button>
          ) : null}
          {status === "scheduled" ? <Button disabled={cancelScheduleBusy || deleteBusy || connectionStatus !== "connected"} onClick={() => {
            if (cancelScheduleBusy) return;
            setCancelScheduleBusy(true);
            void cancelContentSchedule(detail.content.id).then(async result => {
              applyDetail({ ...detail, content: result.content });
              setToast("예약을 해제했습니다. 원고와 이미지는 보존됩니다.");
              if (result.mirrorSynced !== false) await refresh().catch(() => {});
            }).catch((error: unknown) => setToast(error instanceof Error ? error.message : "예약 해제에 실패했습니다."))
              .finally(() => setCancelScheduleBusy(false));
          }}>{cancelScheduleBusy ? "해제 중..." : "예약 해제"}</Button> : null}
          <Button icon={<Pencil size={17} />} title={editUnavailableReason || "대시보드에 저장된 원고 수정 · 네이버 게시글은 변경하지 않음"} disabled={Boolean(editUnavailableReason)} onClick={openEdit}>직접 수정</Button>
          <Button variant="danger" icon={<Trash2 size={17} />} disabled={["published", "deleted"].includes(status) || connectionStatus !== "connected" || staleDetail || editBusy || deleteBusy || cancelScheduleBusy} onClick={() => void remove()}>삭제</Button>
          <Button icon={<Download size={17} />} title={wordUnavailableReason || "저장된 제목·본문·적용 이미지와 AI 이미지 주석을 Word 파일로 다운로드"}
            disabled={Boolean(wordUnavailableReason)}
            onClick={() => void downloadWord()}>
            {wordBusy ? "Word 준비 중..." : "Word 다운로드"}
          </Button>
          <Button icon={<Code2 size={17} />} disabled={!hasCopyContent || copyBusy} onClick={() => void copySource()}>
            HTML 소스 복사
          </Button>
          <Button icon={<Copy size={17} />} disabled={!hasCopyContent || copyBusy} onClick={() => void copyWithImages()}>
            이미지 포함 복사
          </Button>
          <Button icon={<Copy size={17} />} disabled={!copyPackage.trim()} onClick={() => {
            void navigator.clipboard.writeText(copyPackage).then(() => {
              setToast("네이버 블로그에 붙여넣을 원고를 복사했습니다.");
              window.setTimeout(() => setToast(""), 3200);
            });
          }}>텍스트 복사</Button>
          {toneResumeAvailable ? (
            <Button icon={<RefreshCw size={17} />} disabled={toneResumeBusy || connectionStatus !== "connected"} onClick={() => void resumeTone()}>
              {toneResumeBusy ? "재시도 요청 중..." : "저장 원고 재시도"}
            </Button>
          ) : null}
          {status !== "deleted" ? (
            <Button onClick={() => setRejectOpen(true)} disabled={!canReject}>수정 요청</Button>
          ) : null}
        </div>
      </header>

      <div className="review-workspace">
        <aside className="document-outline" aria-label="문서 구성">
          <strong>문서 구성</strong>
          {[
            ["summary", "핵심 요약"],
            ["differences", "주요 내용"],
            ["before-switch", "점검 기준"],
            ["faq", "자주 묻는 질문"],
          ].map(([id, label]) => (
            <button key={id} type="button" className={activeOutline === id ? "document-outline__active" : ""} onClick={() => jumpTo(id)}>
              <span />{label}
            </button>
          ))}
        </aside>

        <section className="editor-region">
          <div className="editor-tabs" role="tablist" aria-label="원고 정보">
            <button type="button" role="tab" aria-selected={tab === "draft"} onClick={() => setTab("draft")}>원고</button>
            <button type="button" role="tab" aria-selected={tab === "sources"} onClick={() => setTab("sources")}>근거</button>
            <button type="button" role="tab" aria-selected={tab === "images"} onClick={() => setTab("images")}>이미지</button>
            <button type="button" role="tab" aria-selected={tab === "history"} onClick={() => setTab("history")}>변경 이력</button>
            <button type="button" role="tab" aria-selected={tab === "compliance"} onClick={() => { setFeedbackOpened(true); setTab("compliance"); }}>준법심의 피드백</button>
          </div>

          {tab === "draft" ? <ArticleDraft title={latestVersion?.title} body={latestVersion?.body} contentId={detail.content.id} imagePackage={renderableImagePackage} complianceNumber={complianceNumber} /> : null}
          {tab === "sources" ? <EvidenceReviewPanel evidence={evidenceReview} sources={detail.sources} claims={detail.claims} /> : null}
          {tab === "images" ? <ImageAssetsView contentId={detail.content.id} packageState={imagePackage} contentStatus={status} pending={imagePending || pipelineBusy} busy={imageBusy} onSelect={(assetId) => void selectImage(assetId)} onGenerate={(assetId, feedback) => void generateImages(assetId, feedback)} /> : null}
          {tab === "history" ? <HistoryView versions={detail.versions} /> : null}
          <div hidden={tab !== "compliance"}>
            {feedbackOpened ? <Suspense fallback={<p className="review-content-empty">피드백 화면을 준비하는 중입니다.</p>}>
              <ComplianceFeedbackPanel key={detail.content.id} contentId={detail.content.id} topic={detail.content.topic}
                originalBody={typeof latestVersion?.metadata.originalBody === "string" ? latestVersion.metadata.originalBody : null} editedBody={latestVersion?.body ?? ""} />
            </Suspense> : null}
          </div>
        </section>

        <aside className="quality-inspector">
          <h2>검수 결과</h2>
          <div className={`review-connection review-connection--${staleDetail ? "offline" : connectionStatus}`} role={staleDetail ? "alert" : undefined}>
            <span />
            {staleDetail ? "최신 원고 조회 지연 · 저장된 내용 표시 중" : "최신 원고와 자동 실행 기록 확인 완료"}
          </div>
          <section className="inspector-section auto-completion-state" aria-live="polite">
            <h3>{imagePackage?.selection ? "선택 이미지 적용됨" : imageGenerationFailed ? "이미지 보완 필요" : imageGenerationReady ? "자동 완성 완료" : imageGenerationQueued ? "이미지 생성 중" : "자동 완성 상태"}</h3>
            <p>{imagePackage?.selection
              ? `직접 선택한 ${renderableImagePackage?.assets?.length ?? 0}장이 본문과 복사에 반영됩니다. 자동 검수 결과는 이미지 탭에 그대로 보존됩니다.`
              : imageGenerationFailed
              ? "원고는 저장되어 있습니다. 이미지 탭에서 반려 이유를 확인하고 본문에 적용하거나 해당 이미지만 다시 생성할 수 있습니다."
              : imageGenerationReady
                ? "원고와 이미지가 모두 저장되었습니다. 필요할 때만 수정 요청을 사용하세요."
                : imageGenerationQueued
                  ? "원고는 저장되어 있으며 이미지 생성 결과를 기다리고 있습니다."
                  : "원고는 자동으로 저장됩니다. 별도의 최종 확인 체크 없이 바로 확인하고 수정할 수 있습니다."}</p>
          </section>
          {generationRecovery ? (
            <section className="inspector-section review-recovery review-recovery--checkpoint" role="alert">
              <h3>{blockingIssues.length ? `고칠 문장이 ${blockingIssues.length}개 남아 완성 전에 멈췄습니다` : `${recoveryStageLabel[generationRecovery.resumeFrom]} 단계에서 멈췄습니다`}</h3>
              {blockingIssues.length ? (
                <ul className="review-recovery__issues">
                  {blockingIssues.map((issue) => (
                    <li key={issue.excerpt}><strong>{issue.excerpt}</strong>{issue.direction ? <span>{issue.direction}</span> : null}</li>
                  ))}
                </ul>
              ) : <p>원고와 자료는 저장되어 있습니다. 멈춘 단계부터 이어서 실행할 수 있습니다.</p>}
              <small>
                마지막 완료 단계: {generationRecovery.lastCompletedStage
                  ? generationStageLabel[generationRecovery.lastCompletedStage] ?? "저장된 단계"
                  : "시작 전"}
                {generationRecovery.artifacts.length ? ` · 저장된 자료 ${generationRecovery.artifacts.length}개` : ""}
              </small>
              <details className="review-recovery__log"><summary>기술 기록 보기</summary><pre>{generationRecovery.message}</pre></details>
              <Button variant="brand" icon={<RefreshCw size={16} />} disabled={recoveryBusy || pipelineBusy} onClick={() => void retryFailedStage()}>
                {recoveryBusy ? "재작업 요청 중..." : "실패 단계부터 다시 실행"}
              </Button>
            </section>
          ) : null}
          {latestJob ? (
            <section className="pipeline-progress" aria-label="자동화 단계">
              <header><strong>자동화 단계</strong><small>{latestJob.steps.filter((step) => step.status === "succeeded").length}/{latestJob.steps.length}</small></header>
              <ol>
                {latestJob.steps.map((step) => (
                  <li key={step.stage} className={`pipeline-progress__${step.status}`}>
                    <span>{step.status === "succeeded" ? <Check size={13} /> : null}</span>
                    {pipelineStageLabel[step.stage] ?? step.stage}
                  </li>
                ))}
              </ol>
            </section>
          ) : null}
          <div className="quality-list">
            {effectiveQualityItems.map(({ id, label, tone, icon: Icon, detail: qualityDetail }) => {
              const expanded = expandedQuality === id;
              return (
                <div className="quality-item" id={`quality-${id}`} key={id}>
                  <button type="button" aria-expanded={expanded} onClick={() => setExpandedQuality(expanded ? "" : id)}>
                    <Icon className={`quality-icon quality-icon--${tone}`} size={20} />
                    <span>{label}</span>
                    <ChevronDown className={expanded ? "chevron--open" : ""} size={17} />
                  </button>
                  {expanded ? <p>{qualityDetail}</p> : null}
                </div>
              );
            })}
            {!effectiveQualityItems.length ? <p className="review-empty-inline">저장된 품질 검사 결과가 없습니다.</p> : null}
          </div>

          {toneResumeAvailable ? (
            <section className="inspector-section review-recovery" role="status">
              <h3>원고 저장 완료 · 보완 가능</h3>
              <p>원고와 출처는 저장되어 있습니다. 말투 검수만 다시 실행하면 되므로 처음부터 생성해 토큰을 다시 쓰지 않습니다.</p>
              <Button icon={<RefreshCw size={16} />} disabled={toneResumeBusy} onClick={() => void resumeTone()}>
                {toneResumeBusy ? "재시도 요청 중..." : "말투 검수만 다시 실행"}
              </Button>
            </section>
          ) : null}

          <section className="inspector-section">
            <h3>말투 보정 변경</h3>
            <div className="diff-card">
              {toneDiffSummary.length ? (
                <div className="diff-extra">
                  {toneDiffSummary.map((summary) => <p key={summary}>{summary}</p>)}
                </div>
              ) : (
                <p className="review-empty-inline">저장된 말투 보정 변경 요약이 없습니다.</p>
              )}
            </div>
          </section>

          <section className="inspector-section">
            <h3>한국어 표현 패턴 검사</h3>
            {nativeKoreanQuality ? (
              <>
                <div className="diff-card">
                  <p>{nativeKoreanQuality.status === "passed" ? "등록된 표현 패턴에서 문제를 찾지 못했습니다." : "문맥을 검토할 표현이 있습니다."}</p>
                  <small>패턴 검사는 글 전체의 자연스러움이나 정보의 유용성을 평가하지 않습니다.</small>
                  <small>높음 {nativeKoreanQuality.counts.high}건 · 보통 {nativeKoreanQuality.counts.medium}건 · 낮음 {nativeKoreanQuality.counts.low}건</small>
                </div>
                {nativeKoreanQuality.naturalVoice ? (
                  <div className="diff-card natural-voice">
                    <p>기계적·번역식 문장 {nativeKoreanQuality.naturalVoice.ratio}%</p>
                    <small>자동 생성본 {nativeKoreanQuality.naturalVoice.sentenceCount}문장 중 {nativeKoreanQuality.naturalVoice.flaggedCount}개. 참고용이며 완성을 막지 않습니다.</small>
                    {nativeKoreanQuality.naturalVoice.items.length ? (
                      <details><summary>해당 문장 보기</summary><ul>{nativeKoreanQuality.naturalVoice.items.slice(0, 12).map((item) => <li key={item.path + item.sentence}>{item.sentence}</li>)}</ul></details>
                    ) : null}
                  </div>
                ) : null}
                {nativeKoreanQuality.issues.length ? (
                  <ul className="native-korean-issues">
                    {nativeKoreanQuality.issues.slice(0, 8).map((issue) => (
                      <li key={issue.id}>
                        <strong>{issue.excerpt}</strong>
                        {issue.rewriteExample ? <span>권장 표현: {issue.rewriteExample}</span> : null}
                        <small>{issue.suggestedDirection}</small>
                      </li>
                    ))}
                  </ul>
                ) : <p className="review-empty-inline">검출된 번역체 표현이 없습니다.</p>}
              </>
            ) : <p className="review-empty-inline">이 원고에는 한국어 자연스러움 검사 결과가 없습니다.</p>}
          </section>

          <section className="inspector-section">
            <h3>시각 자료 계획</h3>
            {visualPlan.length ? (
              <ol className="visual-plan-list">
                {visualPlan.map((visual, index) => (
                  <li key={`${visual.afterSection}-${visual.purpose}-${index}`}>
                    <span><Images size={16} />{visualPurposeLabel[visual.purpose]} · 본문 {visual.afterSection}절 뒤</span>
                    <p>{visual.brief}</p>
                    <small>대체 텍스트: {visual.altText}</small>
                  </li>
                ))}
              </ol>
            ) : <p className="review-empty-inline">저장된 시각 자료 계획이 없습니다.</p>}
          </section>

          <section className="inspector-section">
            <h3>출처</h3>
            <div className="source-list">
              {currentSources.map((source) => (
                <button type="button" key={`${source.organization}-${source.url}`} title={source.note} onClick={() => source.url && window.open(source.url, "_blank", "noopener,noreferrer")}>
                  <span><FileCheck2 size={16} />{source.organization}</span>
                  <small>{source.date}</small>
                  <ExternalLink size={15} />
                </button>
              ))}
              {!currentSources.length ? <p className="review-empty-inline">저장된 출처가 없습니다.</p> : null}
            </div>
          </section>

        </aside>
      </div>

      <RejectDialog open={rejectOpen} busy={decisionBusy !== null} mode="rewrite" onClose={() => setRejectOpen(false)} onReject={reject} />
      <EditContentDialog
        open={editOpen}
        busy={editBusy}
        initialTitle={editSnapshot?.version.title ?? ""}
        initialBody={editSnapshot?.version.body ?? ""}
        initialApprovalNumber={approvalNumber(editSnapshot?.version.metadata.approvalNumber)}
        error={editError}
        onReload={editConflict ? reloadEdit : undefined}
        onClose={() => setEditOpen(false)}
        onSave={saveEdit}
      />
      {toast ? <div className="snackbar" role="status">{toast}</div> : null}
    </div>
  );
}

function ImageAssetsView({
  contentId,
  packageState,
  contentStatus,
  pending,
  busy,
  onGenerate,
  onSelect,
}: {
  contentId: string;
  packageState: ApiGeneratedImagePackage | null;
  contentStatus: ContentStatus;
  pending: boolean;
  busy: boolean;
  onGenerate: (assetId?: string, feedback?: string) => void;
  onSelect: (assetId: string) => void;
}) {
  const [feedback, setFeedback] = useState<Record<string, string>>({});
  // Image generation is independent from editorial approval. A draft can be
  // generated, reviewed, and repaired before any publication decision.
  const canGenerate = contentStatus !== "deleted";
  const readyPackage = renderableImages(packageState);
  const ready = readyPackage !== null;
  // Keep every candidate visible; applied IDs independently control article/copy.
  const inspectablePackage = packageState && (packageState.assets?.length ?? 0) > 0 ? packageState : null;
  const assets = inspectablePackage?.assets ?? [];
  const previewOnly = inspectablePackage?.status === "failed";
  const displayable = assets.length > 0;
  const packageGeneratedAt = packageState?.generatedAt;
  const visualQuality = packageState?.visualQuality;
  const visualQualityByAsset = new Map((visualQuality?.assets ?? []).map((item) => [item.id, item]));
  const failedVisuals = visualQuality?.assets?.filter((item) => !item.passed) ?? [];
  return (
    <section className="image-assets" aria-label="생성 이미지">
      <header className="image-assets__header">
        <div>
          <h2>블로그 이미지</h2>
          <p>자동 생성된 원고에 대표 1장과 본문 2장을 실사 또는 고급 일러스트로 함께 제공합니다.</p>
        </div>
        {canGenerate ? (
          <Button variant={ready ? "outline" : "brand"} disabled={pending || busy} icon={<Images size={17} />} onClick={() => onGenerate()}>
            {pending ? "생성 중" : busy ? "요청 중" : ready ? "다시 생성" : "이미지 생성"}
          </Button>
        ) : null}
      </header>

      {pending ? (
        <div className="image-assets__state"><PageLoadingState label="고품질 대표 이미지와 본문 이미지를 생성하는 중입니다." /></div>
      ) : displayable ? (
        <>
          {previewOnly ? (
            <div className="image-assets__preview-warning" role="status">
              일부 이미지가 자동 검수에서 반려되었습니다. 이유를 확인한 뒤 ‘본문에 적용’을 누르면 재생성 없이 사용할 수 있습니다. 원본 검수 기록은 유지됩니다.
            </div>
          ) : null}
          <div className="image-assets__grid">
            {assets.map((asset) => (
              <figure className={asset.role === "hero" ? "image-asset image-asset--hero" : "image-asset"} key={asset.id}>
                <img src={contentImageUrl(contentId, asset.id, packageGeneratedAt, previewOnly)} alt={asset.altText} loading="lazy" />
                <figcaption>
                  {(() => {
                    const quality = visualQualityByAsset.get(asset.id);
                    if (!quality || quality.passed) return null;
                    const detail = quality.defects.length > 0 ? quality.defects.join(" · ") : quality.recommendation;
                    return (
                      <div className="image-asset__quality image-asset__quality--failed">
                        <strong>재생성 권장</strong>
                        <p>{detail}</p>
                      </div>
                    );
                  })()}
                  <div className="image-asset__caption-heading"><strong>{asset.role === "hero" ? "대표 이미지" : `본문 ${asset.afterSection}절 뒤`}</strong><span>AI 실사·일러스트</span></div>
                  <Button size="small" variant={readyPackage?.assets?.some(item => item.id === asset.id) ? "outline" : "brand"}
                    disabled={pending || busy || !packageState?.technicalQualityPassed || !packageState.manifestKey || contentStatus === "scheduled" || contentStatus === "published" || contentStatus === "deleted"}
                    onClick={() => onSelect(asset.id)}>
                    {readyPackage?.assets?.some(item => item.id === asset.id) ? "본문에서 제외" : "본문에 적용"}
                  </Button>
                  {visualQualityByAsset.get(asset.id)?.passed ? <small>자동 검수 통과</small> : null}
                  {packageState?.selection?.acknowledgedRejectedIds.includes(asset.id) ? <small>반려 이유 확인 후 사용자 선택</small> : null}
                  <div className="image-asset__feedback">
                    <label>
                      <span className="sr-only">{asset.id} 수정 의견</span>
                      <textarea
                        value={feedback[asset.id] ?? ""}
                        onChange={(event) => setFeedback((current) => ({ ...current, [asset.id]: event.target.value }))}
                        placeholder="이 이미지만 바꿀 의견을 적어주세요"
                        rows={2}
                      />
                    </label>
                    <Button
                      size="small"
                      disabled={pending || busy || !canGenerate}
                      onClick={() => {
                        const value = feedback[asset.id]?.trim();
                        onGenerate(asset.id, value);
                      }}
                    >
                      이 이미지만 다시 생성
                    </Button>
                  </div>
                  <small>{asset.width}×{asset.height} · {Math.round(asset.bytes / 1024)}KB</small>
                </figcaption>
              </figure>
            ))}
          </div>
          <div className="image-assets__checks">
            <strong>자동 품질 검사</strong>
            {(packageState?.checks ?? []).map((check) => <span key={check.id} className={check.passed ? "passed" : "failed"}><CheckCircle2 size={16} />{check.label} · {check.detail}</span>)}
            <span className={visualQuality?.overallPassed ? "passed" : "failed"}><CheckCircle2 size={16} />AI 시각 품질 검사 · {visualQuality?.overallPassed ? "통과" : "확인 필요"}</span>
            <p>{visualQuality?.summary ?? "해상도·비율·용량 기준을 통과했습니다."} 최종 사용 전에는 사람·손·차량 디테일과 주제 적합성을 눈으로 한 번 더 확인해주세요.</p>
          </div>
        </>
      ) : packageState?.status === "queued" ? (
        <div className="image-assets__state">
          <strong>이미지 생성 대기 중입니다.</strong>
          <p>원고는 먼저 저장되었고, 이미지 작업은 별도 Actions에서 진행 중입니다. 잠시 후 새로고침하면 결과가 표시됩니다.</p>
        </div>
      ) : packageState?.status === "failed" ? (
        <div className="image-assets__state image-assets__state--failed">
          <strong>이미지 생성이 완료되지 않았습니다.</strong>
          <p>{visualQuality?.summary ?? packageState.message ?? "실행 이력을 확인하거나 이미지를 다시 생성해주세요."}</p>
          {failedVisuals.map((asset) => (
            <p key={asset.id}><strong>{asset.id}</strong> · {asset.defects.length > 0 ? asset.defects.join(" · ") : asset.recommendation}</p>
          ))}
        </div>
      ) : (
        <div className="image-assets__state">
          <strong>{canGenerate ? "아직 생성된 이미지가 없습니다." : "원고 패키지 완료 후 이미지를 생성합니다."}</strong>
          <p>{canGenerate ? "이미지 생성을 누르면 대표 이미지 1장과 본문 이미지 2장을 만듭니다." : "원고·말투·품질 검사가 끝난 뒤 생성해 사용 한도와 재작업을 줄입니다."}</p>
        </div>
      )}
    </section>
  );
}

function renderGeneratedBlocks(body: string): ReactNode[] {
  let sectionIndex = 0;
  const sectionIds = ["summary", "differences", "before-switch", "faq"];
  return body.split("\n\n").flatMap((block, index) => {
    const text = block.trim();
    if (!text) return [];
    if (text.startsWith("### ")) return [<h4 key={index}>{renderInlineBold(text.slice(4), `h4-${index}`)}</h4>];
    if (text.startsWith("## ")) {
      const id = sectionIds[Math.min(sectionIndex++, sectionIds.length - 1)];
      return [<h3 id={id} key={index}>{renderInlineBold(text.slice(3), `h3-${index}`)}</h3>];
    }
    if (text.startsWith("# ")) return [<h2 id="summary" key={index}>{renderInlineBold(text.slice(2), `h2-${index}`)}</h2>];
    if (text.startsWith("- ")) {
      return [<ul key={index}>{text.split("\n").map((line, lineIndex) => <li key={`${lineIndex}-${line}`}>{renderInlineBold(line.replace(/^-\s*/, ""), `li-${index}-${lineIndex}`)}</li>)}</ul>];
    }
    if (text.startsWith("> ")) return [<p className="article-note" key={index}>{renderInlineBold(text.slice(2), `note-${index}`)}</p>];
    return [<p key={index}>{renderInlineBold(text, `p-${index}`)}</p>];
  });
}

function renderGeneratedBlocksWithImages(body: string, contentId: string, imagePackage: ApiGeneratedImagePackage | null): ReactNode[] {
  const usableImagePackage = renderableImages(imagePackage);
  const assets = usableImagePackage?.assets ?? [];
  const imagesBySection = new Map<number, typeof assets>();
  for (const asset of assets.filter((item) => item.role === "inline")) {
    const current = imagesBySection.get(asset.afterSection) ?? [];
    current.push(asset);
    imagesBySection.set(asset.afterSection, current);
  }
  const hero = assets.find((asset) => asset.role === "hero");
  let sectionIndex = 0;
  const output: ReactNode[] = [];
  const pushSectionImages = (index: number) => {
    for (const asset of imagesBySection.get(index) ?? []) {
      output.push(
        <figure className="article-inline-image" key={`image-${asset.id}-${index}`}>
          <img src={contentImageUrl(contentId, asset.id, usableImagePackage?.generatedAt)} alt={asset.altText} loading="lazy" />
        </figure>,
      );
    }
  };
  for (const [index, block] of markdownBlocks(body).entries()) {
    const text = block.trim();
    if (!text) continue;
    if (text.startsWith("### ")) {
      output.push(<h4 key={index}>{renderInlineBold(text.slice(4), `h4-${index}`)}</h4>);
      continue;
    }
    if (text.startsWith("## ")) {
      if (sectionIndex > 0) pushSectionImages(sectionIndex);
      sectionIndex += 1;
      output.push(<h3 id={["differences", "before-switch", "faq"][Math.min(sectionIndex - 1, 2)]} key={index}>{renderInlineBold(text.slice(3), `h3-${index}`)}</h3>);
      continue;
    }
    if (text.startsWith("# ")) {
      output.push(<h2 id="summary" key={index}>{renderInlineBold(text.slice(2), `h2-${index}`)}</h2>);
      if (hero) {
        output.push(
          <figure className="article-inline-image article-inline-image--hero" key={`image-${hero.id}`}>
            <img src={contentImageUrl(contentId, hero.id, usableImagePackage?.generatedAt)} alt={hero.altText} />
          </figure>,
        );
      }
      continue;
    }
    if (text.startsWith("- ")) {
      output.push(<ul key={index}>{text.split("\n").map((line, lineIndex) => <li key={`${lineIndex}-${line}`}>{renderInlineBold(line.replace(/^-\s*/, ""), `li-${index}-${lineIndex}`)}</li>)}</ul>);
      continue;
    }
    if (text.startsWith("> ")) {
      output.push(<p className="article-note" key={index}>{renderInlineBold(text.slice(2), `note-${index}`)}</p>);
      continue;
    }
    output.push(<p key={index}>{renderInlineBold(text, `p-${index}`)}</p>);
  }
  pushSectionImages(sectionIndex);
  return output;
}

const inlineBoldPattern = /(\*\*[^*]+\*\*)/g;

function renderInlineBold(text: string, keyPrefix: string): ReactNode[] {
  return text.split(inlineBoldPattern).filter(Boolean).map((part, index) => {
    const key = `${keyPrefix}-${index}`;
    return part.startsWith("**") && part.endsWith("**")
      ? <strong key={key}>{part.slice(2, -2)}</strong>
      : <Fragment key={key}>{part}</Fragment>;
  });
}

function escapeCopyHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function buildCopyHtml(
  storedHtml: string,
  title: string,
  body: string,
  contentId: string,
  imagePackage: ApiGeneratedImagePackage | null,
  imageUrls: Record<string, string> = {},
  complianceNumber?: string,
): string {
  const usableImagePackage = renderableImages(imagePackage);
  const assets = usableImagePackage?.assets ?? [];
  const source = storedHtml.trim() || `<article><h1>${escapeCopyHtml(title)}</h1>${markdownBlocks(body).map((block) => {
    const text = block.trim();
    if (!text) return "";
    if (text.startsWith("### ")) return `<h3>${escapeCopyHtml(text.slice(4))}</h3>`;
    if (text.startsWith("## ")) return `<h2>${escapeCopyHtml(text.slice(3))}</h2>`;
    if (text.startsWith("# ")) return `<h1>${escapeCopyHtml(text.slice(2))}</h1>`;
    if (text.startsWith("- ")) return `<ul>${text.split("\n").map((line) => `<li>${escapeCopyHtml(line.replace(/^-\s*/, ""))}</li>`).join("")}</ul>`;
    if (text.startsWith("> ")) return `<blockquote><p>${escapeCopyHtml(text.slice(2))}</p></blockquote>`;
    return `<p>${escapeCopyHtml(text)}</p>`;
  }).join("")}</article>`;
  // Stored HTML can still contain a previously rejected/deselected image.
  // Rebuild its images exclusively from the current server-approved selection.
  const withoutUnavailableImages = removeUnavailableImages(source);
  const decorated = decorateNaverCopyHtml(withoutUnavailableImages, assets, imageUrls, contentId, usableImagePackage?.generatedAt);
  const copy = new DOMParser().parseFromString(decorated, "text/html");
  const article = copy.querySelector("article") ?? copy.body;
  article.insertAdjacentHTML("beforeend", complianceFooterHtml(complianceNumber, new URL(complianceImageSrc, window.location.origin).href));
  return article.outerHTML;
}

function removeUnavailableImages(html: string): string {
  const documentCopy = new DOMParser().parseFromString(html, "text/html");
  documentCopy.querySelectorAll("[data-compliance-footer]").forEach(footer => footer.remove());
  documentCopy.querySelectorAll("img").forEach((image) => {
    const figure = image.closest("figure");
    if (figure) figure.remove();
    else image.remove();
  });
  return documentCopy.body.innerHTML;
}

function decorateNaverCopyHtml(
  html: string,
  assets: NonNullable<ApiGeneratedImagePackage["assets"]>,
  imageUrls: Record<string, string>,
  contentId: string,
  version?: string,
): string {
  const documentCopy = new DOMParser().parseFromString(html, "text/html");
  const article = documentCopy.querySelector("article") ?? documentCopy.body;
  article.querySelectorAll("figcaption").forEach(caption => {
    if (caption.textContent?.includes("AI로 생성한 이미지입니다")) caption.remove();
  });
  if (!article.querySelector("img") && assets.length) {
    const headings = [...article.querySelectorAll("h2")];
    for (const asset of assets) {
      const figure = documentCopy.createElement("figure");
      const image = documentCopy.createElement("img");
      image.src = imageUrls[asset.id] ?? contentImageUrl(contentId, asset.id, version);
      image.alt = asset.altText;
      figure.append(image);
      if (asset.role === "hero") (article.querySelector("h1") ?? article.firstElementChild)?.after(figure);
      else (headings[Math.max(0, asset.afterSection - 1)] ?? article.lastElementChild)?.after(figure);
    }
  }
  article.setAttribute("style", "max-width:760px;margin:0 auto;color:#202124;font-family:Arial,'Noto Sans KR',sans-serif;font-size:16px;line-height:1.9;word-break:keep-all;");
  article.querySelectorAll("h1").forEach((element) => element.setAttribute("style", "margin:0 0 32px;font-size:32px;line-height:1.35;font-weight:800;word-break:keep-all;"));
  article.querySelectorAll("h2").forEach((element) => element.setAttribute("style", "margin:44px 0 18px;font-size:24px;line-height:1.45;font-weight:800;word-break:keep-all;"));
  article.querySelectorAll("h3").forEach((element) => element.setAttribute("style", "margin:32px 0 14px;font-size:20px;line-height:1.5;font-weight:750;word-break:keep-all;"));
  article.querySelectorAll("p").forEach((element) => element.setAttribute("style", "margin:0 0 22px;line-height:1.9;white-space:pre-wrap;word-break:keep-all;"));
  article.querySelectorAll("ul,ol").forEach((element) => element.setAttribute("style", "margin:0 0 24px;padding-left:24px;"));
  article.querySelectorAll("li").forEach((element) => element.setAttribute("style", "margin:0 0 10px;line-height:1.8;word-break:keep-all;"));
  article.querySelectorAll("blockquote").forEach((element) => element.setAttribute("style", "margin:24px 0;padding:18px 20px;border-left:4px solid #ff6f0f;background:#fff6f0;"));
  article.querySelectorAll("figure").forEach((element) => element.setAttribute("style", "margin:30px 0 34px;text-align:center;"));
  article.querySelectorAll("figcaption").forEach((element) => element.setAttribute("style", "margin:8px 0 0;font-size:13px;line-height:1.6;color:#5f6368;word-break:keep-all;"));
  article.querySelectorAll("img").forEach((element) => element.setAttribute("style", "display:block;width:100%;max-width:760px;height:auto;margin:0 auto;border:0;"));
  return article.outerHTML;
}

async function copyHtmlSource(html: string, setToast: (message: string) => void): Promise<void> {
  await navigator.clipboard.writeText(html);
  setToast("이미지 주소와 줄 간격을 포함한 HTML 소스를 복사했습니다.");
}

function copyViaSelection(html: string): boolean {
  const container = document.createElement("div");
  container.contentEditable = "true";
  container.style.position = "fixed";
  container.style.left = "-10000px";
  container.style.top = "0";
  container.innerHTML = html;
  document.body.append(container);
  const selection = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(container);
  selection?.removeAllRanges();
  selection?.addRange(range);
  try {
    return document.execCommand("copy");
  } finally {
    selection?.removeAllRanges();
    container.remove();
  }
}

async function copyRichContent(html: string, plainText: string, setToast: (message: string) => void): Promise<void> {
  const normalizedText = plainText.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  try {
    if (typeof ClipboardItem !== "undefined" && typeof navigator.clipboard.write === "function") {
      const item = new ClipboardItem({
        "text/html": new Blob([html], { type: "text/html" }),
        "text/plain": new Blob([normalizedText], { type: "text/plain" }),
      });
      await navigator.clipboard.write([item]);
    } else if (!copyViaSelection(html)) {
      throw new Error("서식 클립보드를 지원하지 않는 브라우저입니다.");
    }
    setToast("이미지와 문단 간격을 포함해 복사했습니다. 15분 안에 네이버 편집기에 붙여넣으세요.");
  } catch {
    if (copyViaSelection(html)) setToast("이미지와 문단 간격을 포함해 복사했습니다. 15분 안에 붙여넣으세요.");
    else throw new Error("브라우저의 서식 복사 권한을 확인해주세요.");
  }
}

function ArticleDraft({ title, body, contentId, imagePackage, complianceNumber }: { title?: string; body?: string; contentId: string; imagePackage: ApiGeneratedImagePackage | null; complianceNumber: string }) {
  if (!body?.trim()) return <div className="review-content-empty">저장된 원고 본문이 없습니다.</div>;
  return (
    <article className="article-draft article-draft--generated" aria-label={`${title ?? "생성된 원고"} 본문`}>
      {imagePackage
        ? renderGeneratedBlocksWithImages(body, contentId, imagePackage)
        : renderGeneratedBlocks(body)}
      <section className="article-compliance-footer" aria-label="가입 안내 및 심의필" data-compliance-footer="true">
        <img src={complianceImageSrc} alt={COMPLIANCE_IMAGE_ALT} width={1220} height={1280} loading="lazy" />
        <p>{complianceNumber}</p>
      </section>
    </article>
  );
}

function HistoryView({ versions }: { versions: ApiContentVersion[] }) {
  const historyItems = [...versions].reverse().map((version) => [
        `v${version.sequence}`,
        { human_tone: "문장 편집", geo: "GEO 편집", seo: "SEO 편집", draft: "초안 생성", brief: "기획서 생성", manual: "사람 수정" }[version.stage],
        version.stage === "human_tone" ? "skill runner" : "자동화 작업",
        Number.isFinite(new Date(version.createdAt).getTime())
          ? new Intl.DateTimeFormat("ko-KR", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(version.createdAt))
          : "기록 없음",
      ]);
  return (
    <div className="history-view">
      <header><h2>변경 이력</h2><p>각 자동화 단계가 만든 버전을 시간순으로 확인할 수 있어요.</p></header>
      {historyItems.map(([version, title, actor, time]) => (
        <section key={version}><span>{version}</span><div><h3>{title}</h3><p>{actor}</p></div><time>{time}</time></section>
      ))}
      {!historyItems.length ? <div className="review-content-empty">저장된 변경 이력이 없습니다.</div> : null}
    </div>
  );
}
