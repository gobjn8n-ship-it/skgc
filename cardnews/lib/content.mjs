import { UserError } from "./coupang.mjs";

export const DISCLOSURE = "이 게시물은 쿠팡 파트너스 활동의 일환으로, 이에 따른 일정액의 수수료를 제공받습니다.";

export const won = (price) => `${price.toLocaleString("ko-KR")}원`;

/** 한국 날짜 YYYY-MM-DD */
export function kstDay(now) {
  return new Date(now.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function folderName(day, keyword) {
  const safe = keyword.replace(/[<>:"/\\|?*\x00-\x1f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 40).replace(/[. ]+$/, "");
  return `${day}_${safe || "상품"}`;
}

export function buildContent({ keyword, products, day, title }) {
  return {
    title: title || `${keyword}, 쿠팡에서 찾은 ${products.length}가지`,
    priceDate: day,
    products: products.map((p) => ({ ...p, memo: "" })),
  };
}

/** 사람이 고친 content.json을 확인한다. */
export function parseContent(text) {
  let content;
  try {
    content = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch (error) {
    throw new UserError(`content.json 형식이 잘못됐습니다. 따옴표나 쉼표가 빠졌는지 확인하세요. (${error.message})`);
  }
  if (typeof content?.title !== "string" || !content.title.trim()) throw new UserError("content.json에 title(제목)이 없습니다.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(content.priceDate)) throw new UserError("content.json의 priceDate는 2026-01-31 같은 날짜여야 합니다.");
  if (!Array.isArray(content.products) || !content.products.length || content.products.length > 10)
    throw new UserError("content.json의 products(상품)는 1개에서 10개까지 넣을 수 있습니다.");
  content.products.forEach((p, i) => {
    if (typeof p?.name !== "string" || !p.name.trim()) throw new UserError(`${i + 1}번 상품에 name(상품명)이 없습니다.`);
    if (typeof p.price !== "number" || !(p.price > 0)) throw new UserError(`${i + 1}번 상품의 price(가격)는 따옴표와 쉼표 없는 숫자여야 합니다.`);
    if (typeof p.url !== "string" || !p.url.startsWith("https://")) throw new UserError(`${i + 1}번 상품의 url(링크)이 https://로 시작하지 않습니다.`);
  });
  return content;
}

export const delivery = (p) => (p.rocket ? "로켓배송" : p.freeShipping ? "무료배송" : "");

export function postText(content) {
  const items = content.products.map((p, i) =>
    [`${i + 1}. ${p.name}`, [won(p.price), delivery(p)].filter(Boolean).join(" · "), p.memo?.trim(), p.url].filter(Boolean).join("\n"),
  );
  return [DISCLOSURE, content.title, ...items, `가격은 ${content.priceDate} 조회 기준이며 바뀔 수 있습니다.`].join("\n\n") + "\n";
}
