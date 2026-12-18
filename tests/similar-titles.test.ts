import assert from "node:assert/strict";
import test from "node:test";
import { findSimilarTitles, situationWords } from "../src/features/dashboard/similarTitles";

const contents = [
  { id: "a", number: 40, title: "우박에 보닛·앞유리 손상, 자동차보험 침수 보장으로 보상될까요?" },
  { id: "b", number: 41, title: "주행 중 타이어 펑크, 자동차보험 긴급출동의 수리 범위는?" },
  { id: "c", number: 42, title: "정비소 직원 시운전 중 사고, 자동차보험 운전자 범위로 보상될까요?" },
];

test("같은 상황 단어(우박)를 쓴 기존 원고를 표현이 달라도 찾아낸다", () => {
  const result = findSimilarTitles("우박 피해 자동차보험 보상", contents);
  assert.deepEqual(result.map((item) => item.id), ["a"]);
  assert.deepEqual(result[0].matched, ["우박"]);
});

test("보험·보상 같은 공통 단어만 겹치면 비슷한 원고로 보지 않는다", () => {
  assert.deepEqual(findSimilarTitles("자동차보험 보상 방법 확인", contents), []);
  assert.deepEqual(situationWords("자동차보험 보상 기준은?"), []);
});

test("조사를 떼고 상황 단어를 비교한다", () => {
  assert.deepEqual(situationWords("타이어가 펑크났을 때"), ["타이어", "펑크났"]);
  assert.deepEqual(findSimilarTitles("타이어가 터졌어요", contents).map((item) => item.id), ["b"]);
});
