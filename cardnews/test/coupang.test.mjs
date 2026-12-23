import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { MAX_CALLS_PER_HOUR, searchProducts, signedDate } from "../lib/coupang.mjs";

const item = { productName: "텀블러", productPrice: 18900, productUrl: "https://link.coupang.com/a", productImage: "https://img/1.jpg", isRocket: true, isFreeShipping: false };
const ok = { rCode: "0", rMessage: "", data: { landingUrl: "https://x", productData: [item] } };
const reply = (body, status = 200) => async () => new Response(JSON.stringify(body), { status });
const options = (extra) => ({
  keyword: "텀블러", accessKey: "AK", secretKey: "SK", subId: "", day: "2026-12-23",
  now: new Date("2026-12-23T03:15:53Z"), cacheDir: mkdtempSync(join(tmpdir(), "cn-")), fetchImpl: reply(ok), ...extra,
});

test("서명 날짜는 GMT yyMMddTHHmmssZ 형식", () => {
  assert.equal(signedDate(new Date("2026-12-23T03:15:53.123Z")), "261223T031553Z");
});

test("실제로 보내는 쿼리와 서명한 쿼리가 특수문자에서도 같다", async () => {
  let sent;
  await searchProducts(options({
    keyword: "Men's 텀블러 (1+1) & 컵*", subId: "my-blog",
    fetchImpl: async (url, init) => {
      sent = { request: new Request(url), auth: init.headers.Authorization };
      return new Response(JSON.stringify(ok));
    },
  }));
  const url = new URL(sent.request.url);
  assert.equal(url.host, "api-gateway.coupang.com");
  assert.equal(url.pathname, "/v2/providers/affiliate_open_api/apis/openapi/v1/products/search");
  assert.equal(url.searchParams.get("keyword"), "Men's 텀블러 (1+1) & 컵*");
  assert.equal(url.searchParams.get("subId"), "my-blog");
  const expected = createHmac("sha256", "SK").update(`261223T031553ZGET${url.pathname}${url.search.slice(1)}`).digest("hex");
  assert.equal(sent.auth, `CEA algorithm=HmacSHA256, access-key=AK, signed-date=261223T031553Z, signature=${expected}`);
});

test("subId가 없으면 보내지 않는다", async () => {
  await searchProducts(options({ fetchImpl: async (url) => {
    assert.equal(new URL(url).searchParams.has("subId"), false);
    return new Response(JSON.stringify(ok));
  } }));
});

test("같은 날 같은 검색은 저장된 결과를 쓰고, 날짜가 바뀌거나 fresh면 다시 부른다", async () => {
  let calls = 0;
  const o = options({ fetchImpl: async () => (calls++, new Response(JSON.stringify(ok))) });
  const first = await searchProducts(o);
  const second = await searchProducts(o);
  assert.deepEqual(second.products, first.products);
  assert.equal(second.cached, true);
  assert.equal(calls, 1);
  await searchProducts({ ...o, fresh: true });
  await searchProducts({ ...o, day: "2026-12-24" });
  assert.equal(calls, 3);
});

test("한 시간 한도를 넘으면 요청을 보내지 않고, 한 시간이 지나면 풀린다", async () => {
  let calls = 0;
  const o = options({ fresh: true, fetchImpl: async () => (calls++, new Response("{}", { status: 500 })) });
  for (let i = 0; i < MAX_CALLS_PER_HOUR; i++) await assert.rejects(searchProducts(o), /500/);
  await assert.rejects(searchProducts(o), /1시간에 10번/);
  assert.equal(calls, MAX_CALLS_PER_HOUR);
  await searchProducts({ ...o, now: new Date(o.now.getTime() + 3600_000), fetchImpl: reply(ok) });
});

test("오류를 구분해 알리고 실패는 저장하지 않는다", async () => {
  const o = options();
  await assert.rejects(searchProducts({ ...o, fetchImpl: reply({ code: "ERROR", message: "Invalid signature" }, 401) }), /키를 거부.*Invalid signature/s);
  await assert.rejects(searchProducts({ ...o, fetchImpl: reply({}, 403) }), /반복 실행하면/);
  await assert.rejects(searchProducts({ ...o, fetchImpl: reply({ rCode: "403", rMessage: "limit" }) }), /limit/);
  await assert.rejects(searchProducts({ ...o, fetchImpl: reply({ rCode: "0", data: {} }) }), /형식이 예상과/);
  await assert.rejects(searchProducts({ ...o, fetchImpl: async () => { throw new TypeError("fetch failed"); } }), /연결하지 못했습니다/);
  assert.equal((await searchProducts(o)).cached, false);
});
