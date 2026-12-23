import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { DISCLOSURE, delivery, won } from "./content.mjs";
import { UserError } from "./coupang.mjs";

const FONT_CSS = createRequire(import.meta.url).resolve("@fontsource-variable/noto-sans-kr/index.css");
const MIME = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml" };

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** photos 폴더의 1.jpg, 2.png … 을 찾는다. 같은 번호가 여러 개면 가장 최근에 넣은 사진을 쓴다. */
export function findPhoto(dir, number) {
  const matches = readdirSync(dir)
    .filter((f) => MIME[extname(f).toLowerCase()] && f.slice(0, -extname(f).length) === String(number))
    .map((f) => join(dir, f))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  return matches[0] ?? null;
}

const dataUrl = (file) => `data:${MIME[extname(file).toLowerCase()]};base64,${readFileSync(file).toString("base64")}`;

const CSS = `
*{box-sizing:border-box;margin:0}
body{font-family:"Noto Sans KR Variable",sans-serif;color:#17181c;word-break:keep-all;overflow-wrap:anywhere}
.card{position:relative;width:1080px;height:1350px;overflow:hidden;display:flex;flex-direction:column;background:#fff}
.fit{min-height:0;overflow:hidden}
.cover,.end{background:#ffd21f;padding:80px 72px 64px}
.cover h1{flex:1;font-size:124px;line-height:1.16;font-weight:900;letter-spacing:-.045em}
.tiles{display:flex;gap:20px;margin:48px 0}
.tiles div{flex:1;height:300px;max-width:460px;background:#fff;border-radius:20px;padding:20px}
.tiles img,.photo img{width:100%;height:100%;object-fit:contain;display:block}
.ad{font-size:30px;line-height:1.45;font-weight:600;text-wrap:balance}
.photo{height:790px;padding:56px 56px 24px;display:flex;align-items:center;justify-content:center}
.photo span{font-size:360px;font-weight:900;color:#e3e5ea}
.num{position:absolute;left:0;top:0;min-width:128px;height:128px;padding:0 24px;background:#ffd21f;display:grid;place-items:center;font-size:68px;font-weight:900}
.info{flex:1;min-height:0;padding:36px 64px 52px;border-top:3px solid #17181c;display:flex;flex-direction:column}
.name{font-size:46px;line-height:1.35;font-weight:700;letter-spacing:-.025em;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.memo{margin-top:16px;font-size:36px;line-height:1.4;color:#4b4e57;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.price{margin-top:auto;display:flex;align-items:baseline;gap:28px;font-size:92px;line-height:1.15;font-weight:900;letter-spacing:-.04em;white-space:nowrap}
.price small{font-size:38px;font-weight:700;letter-spacing:-.02em;color:#0a5bd8}
.date{margin-top:8px;font-size:28px;color:#4b4e57}
.end h2{font-size:76px;line-height:1.2;font-weight:900;letter-spacing:-.04em}
.end ol{flex:1;list-style:none;padding:0;margin:40px 0 28px;display:flex;flex-direction:column}
.end li{flex:1;max-height:150px;display:flex;align-items:center;gap:24px;border-top:3px solid #17181c;font-size:34px;font-weight:600}
.end li b{width:44px;font-weight:900}
.end li span{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.end li strong{font-weight:900;white-space:nowrap}
.end .ad{font-size:28px}
`;

export function cardsHtml(content, photos) {
  const n = content.products.length;
  const shown = photos.filter(Boolean).slice(0, 3);
  const cover = `<section class="card cover"><h1 class="fit">${esc(content.title)}</h1>${
    shown.length ? `<div class="tiles">${shown.map((src) => `<div><img src="${src}"></div>`).join("")}</div>` : ""
  }<p class="ad">${DISCLOSURE}</p></section>`;
  const items = content.products.map((p, i) => {
    const ship = delivery(p);
    return `<section class="card"><div class="photo">${photos[i] ? `<img src="${photos[i]}">` : `<span>${i + 1}</span>`}</div><div class="num">${i + 1}</div>
<div class="info"><p class="name">${esc(p.name)}</p>${p.memo?.trim() ? `<p class="memo">${esc(p.memo)}</p>` : ""}
<p class="price">${won(p.price)}${ship ? `<small>${ship}</small>` : ""}</p><p class="date">${esc(content.priceDate)} 조회 가격, 바뀔 수 있음</p></div></section>`;
  });
  const end = `<section class="card end"><h2>${n > 1 ? `${n}가지 한눈에 보기` : "상품 정보"}</h2><ol>${content.products
    .map((p, i) => `<li><b>${i + 1}</b><span>${esc(p.name)}</span><strong>${won(p.price)}</strong></li>`)
    .join("")}</ol><p class="ad">가격은 ${esc(content.priceDate)} 조회 기준이며 바뀔 수 있습니다.<br>${DISCLOSURE}</p></section>`;
  return `<!doctype html><html lang="ko"><meta charset="utf-8"><link rel="stylesheet" href="${pathToFileURL(FONT_CSS)}"><style>${CSS}</style><body>${cover}${items.join("")}${end}</body></html>`;
}

async function launch() {
  // 윈도우에 기본으로 있는 엣지를 먼저 쓰고, 없으면 크롬, 그다음 Playwright 브라우저를 쓴다.
  for (const options of [{ channel: "msedge" }, { channel: "chrome" }, {}]) {
    try {
      return await chromium.launch(options);
    } catch {
      // 다음 브라우저를 시도한다.
    }
  }
  throw new UserError("카드 이미지를 만들 브라우저를 찾지 못했습니다. Microsoft Edge나 Chrome을 설치한 뒤 다시 실행하세요.");
}

/** 카드 PNG를 dir에 저장하고 파일 이름과 읽지 못한 사진 번호를 돌려준다. */
export async function renderCards(content, dir) {
  const photoFiles = content.products.map((_, i) => findPhoto(join(dir, "photos"), i + 1));
  const temp = mkdtempSync(join(tmpdir(), "cardnews-"));
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1080, height: 1350 } });
    const html = join(temp, "cards.html");
    // 깨진 사진은 카드에 넣지 않는다.
    const photos = [];
    for (const file of photoFiles) {
      const src = file && dataUrl(file);
      const ok = src && (await page.evaluate(async (s) => {
        const img = new Image();
        img.src = s;
        return img.decode().then(() => true, () => false);
      }, src));
      photos.push(ok ? src : null);
    }
    writeFileSync(html, cardsHtml(content, photos));
    await page.goto(pathToFileURL(html).href);
    await page.evaluate(async () => {
      await document.fonts.ready;
      // 긴 제목은 칸에 들어갈 때까지 글자를 줄인다.
      for (const el of document.querySelectorAll(".fit")) {
        let size = parseFloat(getComputedStyle(el).fontSize);
        while (el.scrollHeight > el.clientHeight && size > 40) el.style.fontSize = `${(size -= 4)}px`;
      }
    });
    for (const old of readdirSync(dir)) if (/^\d{2}\.png$/.test(old)) rmSync(join(dir, old));
    const files = [];
    for (const card of await page.locator(".card").all()) {
      const name = `${String(files.length + 1).padStart(2, "0")}.png`;
      await card.screenshot({ path: join(dir, name) });
      files.push(name);
    }
    return { files, missingPhotos: photos.flatMap((p, i) => (p ? [] : [i + 1])) };
  } finally {
    await browser.close();
    rmSync(temp, { recursive: true, force: true });
  }
}
