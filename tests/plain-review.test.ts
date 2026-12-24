import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { editCandidates } from "../shared/edit-candidates.js";
import { suggestFeedbackScope } from "../shared/compliance-feedback.js";
import { feedbackInputSchema } from "../server/services/compliance-feedback.js";

const original = `# 차를 바꾸면 보험은?

어떤 항목을 비교해야 하는지 먼저 봐야 해요. 보험사에 차량 변경을 알리고 승인을 받아야 합니다.

![이미지](x.png)

- 삭제될 문장이라 짝이 없습니다 그래서 후보가 아닙니다.
> **승인일은 보험증권에서 확인합니다.**`;

test("직접 고친 문장만 원문과 짝지어 제안한다", () => {
  const edited = original.replace("어떤 항목을 비교해야 하는지 먼저 봐야 해요.", "어떤 항목을 비교해야 하는지 두 가지만 알려드릴게요.")
    .replace("- 삭제될 문장이라 짝이 없습니다 그래서 후보가 아닙니다.\n", "")
    .replace("승인일은 보험증권에서 확인합니다.", "승인일은  보험증권에서 확인합니다");
  assert.deepEqual(editCandidates(original, edited), [{ before: "어떤 항목을 비교해야 하는지 먼저 봐야 해요.", after: "어떤 항목을 비교해야 하는지 두 가지만 알려드릴게요." }]);
  assert.deepEqual(editCandidates(original, original), []);
  assert.deepEqual(editCandidates(original, "완전히 다른 이야기를 새로 썼습니다."), []);
  for (const pair of editCandidates("가".repeat(600) + " 봐야 해요.", "가".repeat(599) + " 봅니다.")) assert.ok(pair.before.length <= 500);
});

test("고친 표현은 기존 피드백 형식으로 저장되고 특약 주제도 자동차보험 범위로 제안한다", () => {
  assert.equal(feedbackInputSchema.safeParse({ excerpt: "먼저 봐야 해요.", guidance: "직접 고친 문장", replacement: "두 가지만 보면 됩니다.", scope: "auto", kind: "style", active: true }).success, true);
  for (const topic of ["마일리지 특약은 차를 바꾸면 어떻게 되나요?", "블랙박스 할인특약은 언제 등록하나요?", "단기운전자 확대특약 적용 시점"]) assert.equal(suggestFeedbackScope(topic), "auto", topic);
  assert.equal(suggestFeedbackScope("암보험 진단비"), "cancer");
  assert.equal(suggestFeedbackScope("보험금 청구 서류"), "general");
});

test("목록은 담당자 열 없이 최근 수정 순서로 활동을 보여준다", async () => {
  const dashboard = await readFile(new URL("../src/features/dashboard/DashboardPage.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(dashboard, /담당자|내 담당/);
  assert.match(dashboard, /updatedAtRaw/);
});

test("멈춘 원고는 고칠 문장을 먼저 보여주고 기술 기록은 접어 둔다", async () => {
  const review = await readFile(new URL("../src/features/review/ReviewPage.tsx", import.meta.url), "utf8");
  assert.match(review, /고칠 문장이/);
  assert.match(review, /<details className="review-recovery__log">/);
  assert.doesNotMatch(review, /<p>\{generationRecovery\.message\}<\/p>/);
  const mapper = await readFile(new URL("../server/services/github-content-mapper.ts", import.meta.url), "utf8");
  assert.doesNotMatch(mapper, /Humanizer|33개/);
});
