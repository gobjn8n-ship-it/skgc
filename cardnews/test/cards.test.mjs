import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { downloadPhotos } from "../cardnews.mjs";
import { DISCLOSURE, buildContent, folderName, kstDay, parseContent, postText } from "../lib/content.mjs";
import { cardsHtml, findPhoto, renderCards } from "../lib/render.mjs";

const sample = JSON.parse(readFileSync(new URL("../sample/products.json", import.meta.url), "utf8"));
const content = (n = 5) => buildContent({ keyword: "텀블러", products: sample.slice(0, n), day: "2026-12-23" });
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), "cn-"));
  mkdirSync(join(dir, "photos"));
  return dir;
};

test("날짜는 한국 시간 기준이고 폴더 이름은 윈도우에서 쓸 수 있다", () => {
  assert.equal(kstDay(new Date("2026-12-23T15:00:00Z")), "2026-12-24");
  assert.equal(folderName("2026-12-23", 'a/b:c*?"<>|. '), "2026-12-23_a b c");
  assert.equal(folderName("2026-12-23", "???"), "2026-12-23_상품");
});

test("게시글은 수수료 문구로 시작하고 모든 상품 링크를 담는다", () => {
  const text = postText(content());
  assert.ok(text.startsWith(DISCLOSURE));
  for (const p of sample) assert.ok(text.includes(p.url));
  assert.ok(text.includes("18,900원 · 로켓배송"));
});

test("표지에 수수료 문구가 있고 상품명은 HTML로 해석되지 않는다", () => {
  const c = content(1);
  c.products[0].name = "<script>alert(1)</script>";
  const html = cardsHtml(c, [null]);
  assert.ok(html.match(/class="card cover".*?<\/section>/s)[0].includes(DISCLOSURE));
  assert.ok(!html.includes("<script"));
});

test("손으로 고친 파일의 실수를 알려 준다", () => {
  assert.deepEqual(parseContent(`\uFEFF${JSON.stringify(content())}`), content());
  assert.throws(() => parseContent('{"title": "a",}'), /쉼표/);
  assert.throws(() => parseContent(JSON.stringify({ ...content(), products: [] })), /1개에서 10개/);
  const c = content();
  c.products[1].price = "32,500";
  assert.throws(() => parseContent(JSON.stringify(c)), /2번 상품의 price/);
});

test("같은 번호 사진은 나중에 넣은 것을 쓴다", () => {
  const dir = temp();
  for (const f of ["1.jpg", "1.PNG", "10.jpg"]) writeFileSync(join(dir, f), "x");
  utimesSync(join(dir, "1.jpg"), 1, 1);
  assert.equal(findPhoto(dir, 1), join(dir, "1.PNG"));
  assert.equal(findPhoto(dir, 2), null);
});

test("사진이 아닌 응답과 실패한 다운로드는 저장하지 않는다", async () => {
  const dir = temp();
  const type = { "https://a/1": "image/jpeg", "https://a/2": "text/html" };
  await downloadPhotos(["https://a/1", "https://a/2", "https://a/3", ""].map((image) => ({ image })), dir, async (url) => {
    if (!type[url]) throw new Error("down");
    return new Response("x", { headers: { "content-type": type[url] } });
  });
  assert.deepEqual(readdirSync(dir).filter((f) => f !== "photos"), ["1.jpg"]);
});

test("1080x1350 PNG를 상품 수 + 2장 만들고, 다시 만들면 남은 옛 카드를 지운다", async () => {
  const dir = temp();
  writeFileSync(join(dir, "photos", "1.svg"), readFileSync(new URL("../sample/photos/1.svg", import.meta.url)));
  writeFileSync(join(dir, "photos", "2.jpg"), "깨진 파일");
  const first = await renderCards(content(3), dir);
  assert.equal(first.files.length, 5);
  assert.deepEqual(first.missingPhotos, [2, 3]);
  const png = readFileSync(join(dir, "01.png"));
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1080, 1350]);
  await renderCards(content(1), dir);
  assert.deepEqual(readdirSync(dir).filter((f) => f.endsWith(".png")), ["01.png", "02.png", "03.png"]);
});
