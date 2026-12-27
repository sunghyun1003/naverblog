import { createHash } from "node:crypto";
import { Marked } from "marked";

export const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export function compactOrder(items) {
  const result = [];
  for (const item of items) {
    if (item.kind === "image") { result.push({ kind: "image" }); continue; }
    const text = item.text.replace(/\s+/g, "").normalize("NFC");
    if (!text) continue;
    if (result.at(-1)?.kind === "text") result.at(-1).text += text;
    else result.push({ kind: "text", text });
  }
  return result;
}
export function assertDocumentOrder(expected, actual) {
  if (JSON.stringify(compactOrder(expected)) !== JSON.stringify(compactOrder(actual))) {
    throw new Error("네이버 본문의 문장 또는 이미지 위치가 원본과 다릅니다. 열린 편집기를 확인해주세요.");
  }
}
const markdown = new Marked({ async: false, gfm: true, breaks: true });
// Readable Naver formatting (2026-12-08 user request). The 11-11 attempt that
// forced a font family, split the paste per paragraph and paused between
// paragraphs regressed in SmartEditor and was removed. This keeps one paste
// per section and only uses sizes SmartEditor offers (16/19px), bold, line
// breaks and empty lines. Text, order, links and images are unchanged.
// No background colors: SmartEditor carries the caret's background into every
// later paste, which shaded whole posts (user report 2026-12-27).
const BODY_SIZE = 16;
const HEADING_SIZE = 19;
const BRAND = "#ff5a1f";
export const EMPTY_LINE = "<p>&nbsp;</p>";
const sized = (size, html) => `<span style="font-size:${size}px">${html}</span>`;
// Bold outside and on the sized span: <span><strong> lost its weight in SmartEditor.
const bold = (size, html, color = "") => `<strong><span style="font-size:${size}px;font-weight:bold${color && `;color:${color}`}">${html}</span></strong>`;
// One sentence per line: break after . ? ! followed by a space, never inside a tag.
const sentenceLines = html => html.replace(/([.?!])\s+(?![^<]*>)(?=\S)/gu, "$1<br>");
markdown.use({ renderer: {
  heading({ tokens, depth }) {
    const text = this.parser.parseInline(tokens);
    return depth <= 2
      ? `${EMPTY_LINE}<p>${bold(HEADING_SIZE, text)}</p>${EMPTY_LINE}`
      : `<p>${bold(BODY_SIZE, text, BRAND)}</p>`;
  },
  paragraph({ tokens }) {
    return `<p>${sized(BODY_SIZE, sentenceLines(this.parser.parseInline(tokens)))}</p>${EMPTY_LINE}`;
  },
  // SmartEditor turns <blockquote> into an italic quotation; keep it a plain paragraph
  // whose own bold lead-in ("먼저 답하면", "기억할 점") marks it.
  blockquote({ tokens }) {
    const inner = tokens.map(token => token.type === "paragraph" ? this.parser.parseInline(token.tokens) : this.parser.parse([token])).join("<br>");
    return `<p>${sized(BODY_SIZE, inner)}</p>${EMPTY_LINE}`;
  },
  listitem({ tokens }) {
    const inline = tokens.map(token => token.tokens ? this.parser.parseInline(token.tokens) : escapeHtml(token.raw ?? "")).join("");
    return `<li>${sized(BODY_SIZE, inline)}</li>`;
  },
  html: ({ text }) => escapeHtml(text),
  image: ({ text }) => escapeHtml(text), // Only server-approved manifest images.
  link({ href, text, tokens }) {
    const label = tokens ? this.parser.parseInline(tokens) : escapeHtml(text);
    return /^https?:\/\//i.test(href) ? `<a href="${escapeHtml(href)}">${label}</a>` : label;
  },
} });

export function validateTransfer(payload) {
  if (![1, 2].includes(payload?.schemaVersion) || typeof payload.title !== "string" || typeof payload.body !== "string"
    || !Array.isArray(payload.assets) || !payload.assets.length || payload.assets.length > (payload.schemaVersion === 2 ? 4 : 3)) throw new Error("원고 전송 형식이 올바르지 않습니다. PC 도우미를 업데이트해주세요.");
  if (payload.schemaVersion === 2 && (payload.assets.filter(a => a.role === "footer").length !== 1
    || typeof payload.approvalNumber !== "string" || !payload.approvalNumber.trim() || payload.approvalNumber.length > 200
    || /[<>\u0000-\u001f\u007f]/u.test(payload.approvalNumber))) throw new Error("필수 안내 이미지와 심의필 정보가 필요합니다.");
  for (const asset of payload.assets) {
    if (!/^[a-z0-9-]+$/.test(asset.id) || !/^[a-f0-9]{64}$/.test(asset.sha256)
      || !(payload.schemaVersion === 2 ? ["hero", "inline", "footer"] : ["hero", "inline"]).includes(asset.role) || !Number.isInteger(asset.afterSection)) throw new Error("이미지 정보가 올바르지 않습니다.");
  }
  const { fingerprint, ...data } = payload;
  const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
  // PostgreSQL jsonb does not preserve object key insertion order. Rebuild the
  // producer's V1/V2 wire order, including nested assets, without ignoring any
  // unknown fields or changing strings / array order. Keep legacy wire support.
  const ordered = (value, keys) => Object.fromEntries([
    ...keys.filter(key => Object.hasOwn(value, key)).map(key => [key, value[key]]),
    ...Object.keys(value).filter(key => !keys.includes(key)).sort().map(key => [key, value[key]]),
  ]);
  const restored = ordered({ ...data, assets: data.assets.map(asset => ordered(asset,
    ["id", "role", "afterSection", "altText", "sha256"])) },
  ["schemaVersion", "contentId", "versionId", "title", "body", "assets", "approvalNumber"]);
  if (digest(data) !== fingerprint && digest(restored) !== fingerprint) throw new Error("원고 전송 중 내용이 변경되었습니다.");
}

/** Same section positioning as the dashboard, independent from stale HTML.
 * Source URLs, disclaimer, summary and FAQ are ordinary markdown: none is cut.
 * Unknown/orphan image positions stop transfer rather than silently drop files. */
export function transferPlan(payload) {
  validateTransfer(payload);
  const plan = [];
  const emitted = new Set();
  const addImages = (role, index) => {
    for (const asset of payload.assets.filter(a => a.role === role && (role === "hero" || a.afterSection === index))) {
      if (emitted.has(asset.id)) throw new Error("중복 이미지가 있습니다.");
      emitted.add(asset.id); plan.push({ kind: "image", asset });
    }
  };
  addImages("hero", 0);
  let section = 0;
  let first = true;
  let pending = [];
  const flush = () => {
    // The editor adds a paragraph after each paste; drop the trailing empty line.
    if (pending.length) plan.push({ kind: "html", html: markdown.parse(pending.join("\n\n")).replace(/<\/(ul|ol)>/gu, `</$1>${EMPTY_LINE}`).trim().replace(/(?:<p>&nbsp;<\/p>\s*)+$/u, "") });
    pending = [];
  };
  for (const block of payload.body.replace(/\r\n?/g, "\n").split(/\n\s*\n/)) {
    const text = block.trim();
    if (!text) continue;
    if (first && text === `# ${payload.title}`) { first = false; continue; }
    first = false;
    if (text.startsWith("## ")) {
      flush(); if (section > 0) addImages("inline", section);
      section++;
    }
    pending.push(block);
  }
  flush(); addImages("inline", section);
  if (payload.schemaVersion === 2) {
    addImages("footer", 0);
    plan.push({ kind: "html", html: `<p>${escapeHtml(payload.approvalNumber)}</p>` });
  }
  if (emitted.size !== payload.assets.length) throw new Error("본문 절과 이미지 위치가 맞지 않습니다. 원고의 이미지 위치를 확인해주세요.");
  return plan;
}

export function previewHtml(payload, plan) {
  const body = plan.map(item => item.kind === "html" ? item.html
    : `<figure><img src="${escapeHtml(item.asset.id)}.jpg" alt="${escapeHtml(item.asset.altText)}"></figure>`).join("\n");
  return `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
  <title>${escapeHtml(payload.title)}</title><style>body{font:17px/1.9 system-ui,sans-serif;max-width:760px;margin:32px auto;padding:0 20px;color:#20242a}img{max-width:100%;height:auto}figure{margin:24px 0}figcaption{font-size:13px;color:#69727b}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ddd;padding:8px}pre{white-space:pre-wrap}a{overflow-wrap:anywhere}</style>
  <body><p>전송 원본 미리보기 · 네이버 편집기에서 서식이 일부 달라질 수 있습니다. 실제 발행은 하지 않습니다.</p><h1>${escapeHtml(payload.title)}</h1>${body}</body></html>`;
}
