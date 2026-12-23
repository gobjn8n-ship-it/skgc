import { createHash, createHmac } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const HOST = "https://api-gateway.coupang.com";
const SEARCH_PATH = "/v2/providers/affiliate_open_api/apis/openapi/v1/products/search";
const HOUR = 60 * 60 * 1000;

// 문서상 한도는 1분 50회지만 1시간 10회에서 막혔다는 사례가 있고,
// 반복해서 넘기면 계정이 정지될 수 있어 가장 낮은 값에 맞춘다.
export const MAX_CALLS_PER_HOUR = 10;

export class UserError extends Error {}

// URL 파서가 나중에 바꾸는 글자(' 등)까지 미리 인코딩해야 서명한 쿼리와 보낸 쿼리가 같다.
const encode = (value) =>
  encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export function signedDate(now) {
  return `${now.toISOString().slice(2, 19).replace(/[-:]/g, "")}Z`;
}

export function authorization({ method, path, query, accessKey, secretKey, now }) {
  const date = signedDate(now);
  const signature = createHmac("sha256", secretKey).update(date + method + path + query).digest("hex");
  return `CEA algorithm=HmacSHA256, access-key=${accessKey}, signed-date=${date}, signature=${signature}`;
}

export function searchQuery(keyword, subId) {
  const params = { keyword, limit: 10, imageSize: "512x512", ...(subId ? { subId } : {}) };
  return Object.entries(params).map(([k, v]) => `${k}=${encode(String(v))}`).join("&");
}

export function normalizeProducts(body) {
  const items = body?.data?.productData;
  if (!Array.isArray(items)) throw new UserError("쿠팡 응답 형식이 예상과 다릅니다. 상품 목록을 찾지 못했습니다.");
  return items
    .filter((p) => p.productName && p.productUrl && Number(p.productPrice) > 0)
    .map((p) => ({
      name: String(p.productName),
      price: Number(p.productPrice),
      url: String(p.productUrl),
      image: String(p.productImage ?? ""),
      rocket: p.isRocket === true,
      freeShipping: p.isFreeShipping === true,
    }));
}

function failure(status, message) {
  const detail = message ? ` (쿠팡 메시지: ${message})` : "";
  if (status === 401)
    return new UserError(`쿠팡이 키를 거부했습니다.${detail}\nAccess Key와 Secret Key, 컴퓨터 시각이 맞는지 확인하세요. 키를 다시 입력하려면 cardnews 폴더의 .env 파일을 지우고 실행하세요.`);
  if (status === 403 || status === 429)
    return new UserError(
      `쿠팡이 요청을 막았습니다(${status}).${detail}\nAPI 사용 승인이 안 됐거나 호출 한도를 넘은 경우입니다. 반복 실행하면 계정이 정지될 수 있으니, 파트너스 화면에서 상태를 먼저 확인하세요.`,
    );
  return new UserError(`쿠팡 API 오류입니다(${status}).${detail}`);
}

function readJson(file, fallback) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function reserveCall(cacheDir, now) {
  const file = join(cacheDir, "calls.json");
  const recent = readJson(file, []).filter((t) => now.getTime() - t < HOUR);
  if (recent.length >= MAX_CALLS_PER_HOUR) {
    const minutes = Math.ceil((recent[0] + HOUR - now.getTime()) / 60000);
    throw new UserError(`계정 보호를 위해 검색을 1시간에 ${MAX_CALLS_PER_HOUR}번으로 제한합니다. 약 ${minutes}분 뒤에 다시 실행하세요.`);
  }
  writeFileSync(file, JSON.stringify([...recent, now.getTime()]));
}

/** 같은 날 같은 검색어는 저장해 둔 결과를 쓴다. 실패해도 자동으로 다시 호출하지 않는다. */
export async function searchProducts({ keyword, accessKey, secretKey, subId, cacheDir, day, fresh = false, now = new Date(), fetchImpl = fetch }) {
  mkdirSync(cacheDir, { recursive: true });
  const id = createHash("sha256").update(JSON.stringify([day, keyword, subId ?? ""])).digest("hex").slice(0, 24);
  const cacheFile = join(cacheDir, `search-${id}.json`);
  const cached = fresh ? null : readJson(cacheFile, null);
  if (cached) return { products: cached, cached: true };

  reserveCall(cacheDir, now);
  const query = searchQuery(keyword, subId);
  let response;
  try {
    response = await fetchImpl(`${HOST}${SEARCH_PATH}?${query}`, {
      headers: { Authorization: authorization({ method: "GET", path: SEARCH_PATH, query, accessKey, secretKey, now }) },
      signal: AbortSignal.timeout(20000),
    });
  } catch (error) {
    throw new UserError(`쿠팡에 연결하지 못했습니다. 인터넷 연결을 확인하세요. (${error.cause?.code ?? error.message})`);
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) throw failure(response.status, body?.rMessage || body?.message);
  // HTTP 200이어도 본문의 rCode가 0이 아니면 실패다.
  if (body?.rCode != null && String(body.rCode) !== "0") throw failure(Number(body.rCode), body.rMessage);

  const products = normalizeProducts(body);
  if (products.length) writeFileSync(cacheFile, JSON.stringify(products));
  return { products, cached: false };
}
