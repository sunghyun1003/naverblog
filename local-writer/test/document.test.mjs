import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { transferPlan, previewHtml, assertDocumentOrder } from "../document.mjs";

const payload = (overrides = {}) => {
  const value = { schemaVersion: 1, contentId: "123", versionId: "v2", title: "테스트 원고", body: "# 테스트 원고\n\n처음 문단\n\n## 3줄 요약\n\n- 하나\n- 둘\n- 셋\n\n## 주요 내용\n\n**중요한 설명**\n\n## FAQ\n\n### 질문은?\n\n답변입니다.\n\n## 출처\n\n[공식 근거](https://example.com)\n\n> 개별 약관을 확인해주세요.",
    assets: [{ id: "hero", role: "hero", afterSection: 0, altText: "대표 이미지", sha256: "a".repeat(64) },
      { id: "visual-01", role: "inline", afterSection: 2, altText: "본문 이미지", sha256: "b".repeat(64) }], ...overrides };
  return { ...value, fingerprint: createHash("sha256").update(JSON.stringify(value)).digest("hex") };
};

const reorderKeys = value => Array.isArray(value) ? value.map(reorderKeys)
  : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().reverse().map(key => [key, reorderKeys(value[key])])) : value;

test("DB가 항목 순서를 바꿔도 V1/V2 전송은 유지하고 실제 변경은 거절한다", () => {
  for (const version of [1, 2]) {
    const value = version === 1 ? payload() : payload({ schemaVersion: 2, approvalNumber: "확인필-테스트",
      assets: [...payload().assets, { id: "footer", role: "footer", afterSection: 0, altText: "가입 안내", sha256: "c".repeat(64) }] });
    const reordered = reorderKeys(value);
    assert.deepEqual(transferPlan(reordered), transferPlan(value));
    for (const change of [
      copy => { copy.body += "변경"; },
      copy => { copy.title += "변경"; },
      copy => { copy.assets[0].sha256 = "d".repeat(64); },
      copy => { copy.assets.reverse(); },
      copy => { copy.assets[0].altText += "변경"; },
      copy => { copy.unknown = "추가"; },
      copy => { copy.assets[0].unknown = "추가"; },
      ...(version === 2 ? [copy => { copy.approvalNumber += "변경"; }] : []),
    ]) {
      const changed = structuredClone(reordered); change(changed);
      assert.throws(() => transferPlan(changed), /내용이 변경/);
    }
  }
});
test("제목 중복 없이 원문·3줄 요약·FAQ·링크·안내문과 이미지 순서를 보존", () => {
  const value = payload(); const plan = transferPlan(value);
  assert.equal(plan[0].asset.id, "hero");
  assert.equal(plan[3].html, '<p>&nbsp;</p><p><strong><span style="font-size:19px;font-weight:bold">주요 내용</span></strong></p><p>&nbsp;</p><p><span style="font-size:16px"><strong>중요한 설명</strong></span></p>');
  assert.equal(plan[4].asset.id, "visual-01");
  const html = previewHtml(value, plan);
  assert.equal((html.match(/<h1>/g) ?? []).length, 1);
  assert.equal((html.match(/<li>/g) ?? []).length, 3);
  for (const text of ["FAQ", "답변입니다.", "https://example.com", "개별 약관"]) assert.ok(html.includes(text));
  assert.doesNotMatch(html, /<figcaption>/);
});

test("이미지 캡션은 생략하고 대체 설명은 안전하게 보존한다", () => {
  const value = payload({ assets: [{ ...payload().assets[0], altText: "<script>설명</script>" }] });
  const html = previewHtml(value, transferPlan(value));
  assert.doesNotMatch(html, /<figcaption>/);
  assert.match(html, /alt="&lt;script&gt;설명&lt;\/script&gt;"/);
  assert.doesNotMatch(html, /<script>/);
});
test("일치하지 않는 이미지 위치를 조용히 버리지 않는다", () => {
  const value = payload(); value.assets[1].afterSection = 999;
  assert.throws(() => transferPlan(value), /변경/);
  assert.throws(() => transferPlan(payload({ assets: value.assets })), /이미지 위치/);
});
test("원고 HTML과 위험한 링크는 실행되지 않게 처리", () => {
  const value = payload({ body: "<script>alert(1)</script>\n\n[위험](javascript:alert%281%29)\n\n![외부](https://evil.example/tracker)", assets: [payload().assets[0]] });
  const html = previewHtml(value, transferPlan(value));
  assert.ok(!html.includes("<script>"));
  assert.ok(!html.includes('href="javascript:'));
  assert.ok(!html.includes("evil.example"));
  assert.ok(html.includes("Content-Security-Policy"));
});
test("이미지 수뿐 아니라 본문의 앞뒤 순서와 텍스트 유실까지 검사", () => {
  const text = text => ({ kind: "text", text }); const image = { kind: "image" };
  const expected = [image, text("문단 하나"), text("요약과 FAQ"), image, text("출처")];
  assert.doesNotThrow(() => assertDocumentOrder(expected, [image, text("문단 하나\n요약과 FAQ"), image, text("출처")]));
  assert.throws(() => assertDocumentOrder(expected, [image, text("문단 하나"), image, text("요약과 FAQ출처")]), /이미지 위치/);
  assert.throws(() => assertDocumentOrder(expected, [image, text("문단 하나"), image, text("출처")]), /문장/);
});

test("필수 안내 이미지는 출처까지 모두 끝난 뒤 삽입하고 AI 표기 없이 심의필로 끝난다", () => {
  const approvalNumber = "확인필-제2026-자동차CM사업부-블로그12345E-전사(26.10.12~27.10.11)";
  const footer = { id: "compliance-notice", role: "footer", afterSection: 0, altText: "가입 시 알아두실 사항", sha256: "c".repeat(64) };
  const value = payload({ schemaVersion: 2, approvalNumber, assets: [...payload().assets, footer] });
  const plan = transferPlan(value);
  assert.deepEqual(plan.at(-2), { kind: "image", asset: footer });
  assert.equal(plan.at(-1).html, `<p>${approvalNumber}</p>`);
  const html = previewHtml(value, plan);
  assert.doesNotMatch(html, /AI로 생성한 이미지입니다/);
  assert.ok(html.indexOf("compliance-notice.jpg") > html.indexOf("개별 약관을 확인해주세요"));
  assert.ok(html.indexOf(approvalNumber) > html.indexOf("compliance-notice.jpg"));
  assert.throws(() => transferPlan(payload({ schemaVersion: 2, approvalNumber })), /필수 안내/);
  assert.throws(() => transferPlan(payload({ schemaVersion: 2, assets: [...payload().assets, footer] })), /필수 안내/);
});

test("네이버 가독성 서식: 본문 16px·소제목 19px·문장 줄바꿈·빈 줄, 글꼴 강제·인용구 변환 없이 문장은 그대로", () => {
  const body = "# 테스트 원고\n\n첫 문장입니다. 둘째 문장인가요? 셋째!\n\n## 3줄 요약\n\n- 하나\n- 둘\n\n> **먼저 답하면** 결론입니다. 이어집니다.\n\n### 질문은?\n\n답변입니다. [공식 근거](https://example.com/a.b?x=1)";
  const value = payload({ body, assets: [payload().assets[0]] });
  const plan = transferPlan(value);
  const html = plan.filter(item => item.kind === "html").map(item => item.html).join("");
  assert.match(html, /<span style="font-size:16px">첫 문장입니다\.<br>둘째 문장인가요\?<br>셋째!<\/span>/);
  assert.match(html, /<strong><span style="font-size:19px;font-weight:bold">3줄 요약<\/span><\/strong>/);
  assert.match(html, /<\/ul><p>&nbsp;<\/p>/);
  assert.doesNotMatch(html, /<blockquote|<h[1-6]|font-family|line-height/);
  assert.match(html, /<span style="font-size:16px"><strong>먼저 답하면<\/strong> 결론입니다\. 이어집니다\.<\/span>/);
  assert.match(html, /<strong><span style="font-size:16px;font-weight:bold;color:#ff5a1f">질문은\?<\/span><\/strong>/);
  assert.doesNotMatch(html, /background/, "네이버가 배경색을 뒤 문단까지 이어 적용하므로 쓰지 않음");
  assert.match(html, /<a href="https:\/\/example\.com\/a\.b\?x=1">공식 근거<\/a>/);
  for (const item of plan.filter(entry => entry.kind === "html")) assert.doesNotMatch(item.html, /<p>&nbsp;<\/p>$/, "붙여넣기 뒤 Enter와 겹치는 빈 줄 없음");
  const text = html.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, "").replace(/\s+/g, "");
  for (const sentence of ["첫문장입니다.", "결론입니다.", "질문은?", "답변입니다."]) assert.ok(text.includes(sentence), sentence);
});
