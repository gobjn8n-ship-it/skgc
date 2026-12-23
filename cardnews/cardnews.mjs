import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs, parseEnv } from "node:util";
import { UserError, searchProducts } from "./lib/coupang.mjs";
import { buildContent, folderName, kstDay, parseContent, postText } from "./lib/content.mjs";
import { renderCards } from "./lib/render.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ENV_FILE = join(HERE, ".env");
const HELP = `쿠팡 상품으로 카드뉴스 만들기

  node cardnews.mjs "텀블러"              검색해서 카드 만들기
  node cardnews.mjs "텀블러" --count 3    상품 수 정하기 (1~10, 기본 5)
  node cardnews.mjs "텀블러" --title "…"  표지 제목 정하기
  node cardnews.mjs "텀블러" --fresh      오늘 저장된 결과 대신 다시 검색
  node cardnews.mjs --edit "output/폴더"  글이나 사진을 고친 뒤 카드만 다시 만들기
  node cardnews.mjs --sample              키 없이 예시로 만들어 보기`;

async function ask(question) {
  if (!process.stdin.isTTY) throw new UserError(`입력이 필요합니다: ${question}\n사용법은 node cardnews.mjs --help 로 볼 수 있습니다.`);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await rl.question(question)).trim();
  } catch (error) {
    if (error.code === "ABORT_ERR") throw new UserError("입력을 취소했습니다.");
    throw error;
  } finally {
    rl.close();
  }
}

async function loadKeys() {
  const file = existsSync(ENV_FILE) ? parseEnv(readFileSync(ENV_FILE, "utf8").replace(/^\uFEFF/, "")) : {};
  const get = (name) => (process.env[name] || file[name] || "").trim();
  let accessKey = get("COUPANG_ACCESS_KEY");
  let secretKey = get("COUPANG_SECRET_KEY");
  const subId = get("COUPANG_SUB_ID");
  if (!accessKey || !secretKey) {
    console.log("쿠팡 파트너스 API 키를 한 번만 입력하세요. 이 컴퓨터의 cardnews/.env 파일에만 저장됩니다.");
    accessKey = await ask("Access Key: ");
    secretKey = await ask("Secret Key: ");
    if (!/^\S+$/.test(accessKey) || !/^\S+$/.test(secretKey)) throw new UserError("키가 비었거나 빈칸이 들어 있습니다. 다시 실행해 입력하세요.");
    writeFileSync(ENV_FILE, `COUPANG_ACCESS_KEY=${accessKey}\nCOUPANG_SECRET_KEY=${secretKey}\nCOUPANG_SUB_ID=${subId}\n`, { mode: 0o600 });
  }
  return { accessKey, secretKey, subId };
}

const EXTENSIONS = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

export async function downloadPhotos(products, dir, fetchImpl = fetch) {
  await Promise.all(
    products.map(async (p, i) => {
      try {
        if (!p.image.startsWith("https://")) return;
        const res = await fetchImpl(p.image, { signal: AbortSignal.timeout(20000) });
        const ext = EXTENSIONS[res.headers.get("content-type")?.split(";")[0].trim().toLowerCase()];
        if (res.ok && ext) writeFileSync(join(dir, `${i + 1}.${ext}`), Buffer.from(await res.arrayBuffer()));
      } catch {
        // 받지 못한 사진은 카드를 만든 뒤 번호로 알린다.
      }
    }),
  );
}

/** 앞서 만든 결과를 덮어쓰지 않도록 비어 있는 폴더 이름을 고른다. */
function newFolder(name) {
  const base = join(HERE, "output", name);
  let dir = base;
  for (let i = 2; existsSync(dir); i++) dir = `${base}_${i}`;
  mkdirSync(join(dir, "photos"), { recursive: true });
  return dir;
}

async function finish(content, dir) {
  const { files, missingPhotos } = await renderCards(content, dir);
  writeFileSync(join(dir, "post.txt"), postText(content));
  console.log(`\n완료: 카드 ${files.length}장과 게시글(post.txt)을 만들었습니다.\n폴더: ${dir}`);
  if (missingPhotos.length)
    console.log(`사진이 없는 상품: ${missingPhotos.join(", ")}번. photos 폴더에 ${missingPhotos[0]}.jpg처럼 번호로 사진을 넣고 아래 명령을 실행하세요.`);
  console.log(`고친 뒤 다시 만들기: node cardnews.mjs --edit "${dir}"`);
}

async function main() {
  let args;
  try {
    args = parseArgs({
      allowPositionals: true,
      options: {
        count: { type: "string", default: "5" },
        title: { type: "string" },
        edit: { type: "string" },
        fresh: { type: "boolean" },
        sample: { type: "boolean" },
        help: { type: "boolean" },
      },
    });
  } catch (error) {
    throw new UserError(`${error.message}\n\n${HELP}`);
  }
  const { values, positionals } = args;
  if (values.help) return console.log(HELP);

  if (values.edit) {
    const dir = resolve(values.edit);
    const file = join(dir, "content.json");
    if (!existsSync(file)) throw new UserError(`content.json이 없는 폴더입니다: ${dir}`);
    mkdirSync(join(dir, "photos"), { recursive: true });
    return finish(parseContent(readFileSync(file, "utf8")), dir);
  }

  const count = Number(values.count);
  if (!Number.isInteger(count) || count < 1 || count > 10) throw new UserError("--count는 1에서 10 사이의 숫자여야 합니다.");
  const now = new Date();
  const day = kstDay(now);

  let keyword = "예시";
  let found;
  if (values.sample) {
    found = JSON.parse(readFileSync(join(HERE, "sample", "products.json"), "utf8"));
  } else {
    const keys = await loadKeys();
    keyword = positionals.join(" ").trim() || (await ask("검색할 상품 이름: "));
    if (!keyword) throw new UserError("검색할 상품 이름을 입력하세요.");
    const result = await searchProducts({ ...keys, keyword, day, now, fresh: values.fresh, cacheDir: join(HERE, ".cache") });
    if (result.cached) console.log("오늘 이미 검색한 결과를 다시 씁니다. 새로 검색하려면 --fresh를 붙이세요.");
    found = result.products;
  }
  const products = found.slice(0, count);
  if (!products.length) throw new UserError(`'${keyword}' 검색 결과가 없습니다. 다른 상품 이름으로 해 보세요.`);
  if (products.length < count) console.log(`검색된 상품이 ${products.length}개뿐이라 ${products.length}개로 만듭니다.`);

  const dir = newFolder(folderName(day, keyword));
  const content = buildContent({ keyword, products, day, title: values.title });
  writeFileSync(join(dir, "content.json"), `${JSON.stringify(content, null, 2)}\n`);
  if (values.sample) {
    const photos = join(HERE, "sample", "photos");
    for (const f of readdirSync(photos)) copyFileSync(join(photos, f), join(dir, "photos", f));
  } else {
    await downloadPhotos(products, join(dir, "photos"));
  }
  await finish(content, dir);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof UserError ? `\n${error.message}` : error);
    process.exitCode = 1;
  });
}
