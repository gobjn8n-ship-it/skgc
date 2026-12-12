// 핫 영상 파인더 대시보드 (프레임워크 없음)
// 모든 문자열은 textContent로 넣는다(영상 제목 등으로 인한 HTML 삽입 방지).

const $app = document.getElementById("app");
const $status = document.getElementById("status");
const $drawer = document.getElementById("drawer");
const $toast = document.getElementById("toast");

// ---------- 공통 ----------
function el(tag, attrs = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") n.className = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (k === "dataset") Object.assign(n.dataset, v);
    else n.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    n.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return n;
}
const svgEl = (tag, attrs = {}) => {
  const n = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  return n;
};

class AuthError extends Error {}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: { ...(opts.body ? { "content-type": "application/json" } : {}), ...(opts.headers || {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (res.status === 401) throw new AuthError();
  const data = res.headers.get("content-type")?.includes("json") ? await res.json() : await res.text();
  if (!res.ok) throw new Error((data && data.error) || `요청 실패 (${res.status})`);
  return data;
}

function toast(msg) {
  $toast.textContent = msg;
  $toast.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => ($toast.hidden = true), 2500);
}

function fmtNum(n) {
  if (n === null || n === undefined) return "-";
  const a = Math.abs(n);
  if (a >= 1e8) return (n / 1e8).toFixed(a >= 1e9 ? 0 : 1).replace(/\.0$/, "") + "억";
  if (a >= 1e4) return (n / 1e4).toFixed(a >= 1e5 ? 0 : 1).replace(/\.0$/, "") + "만";
  return Math.round(n).toLocaleString("ko-KR");
}
const fmtRatio = (r) => (r === null || r === undefined ? "-" : `${r >= 10 ? r.toFixed(0) : r.toFixed(1)}배`);
const fmtPct = (r) => (r === null || r === undefined ? "-" : `${(r * 100).toFixed(0)}%`);
function ago(iso) {
  if (!iso) return "-";
  const m = (Date.now() - Date.parse(iso)) / 60000;
  if (m < 60) return `${Math.max(1, Math.round(m))}분 전`;
  if (m < 60 * 24) return `${Math.round(m / 60)}시간 전`;
  return `${Math.round(m / 1440)}일 전`;
}
function thumbImg(src, cls = "thumb") {
  // 썸네일이 없거나 불러오지 못하면 회색 칸만 보여 준다(깨진 이미지 아이콘 방지)
  if (!src) return el("span", { class: `${cls} noimg` });
  const img = el("img", { class: cls, src, alt: "", loading: "lazy", referrerpolicy: "no-referrer" });
  img.addEventListener("error", () => img.replaceWith(el("span", { class: `${cls} noimg` })));
  return img;
}

// ---------- 해시 라우팅 ----------
function parseHash() {
  const [path, qs] = location.hash.replace(/^#\/?/, "").split("?");
  return { route: path || "home", params: new URLSearchParams(qs || "") };
}
function setParams(route, params) {
  const qs = params.toString();
  const next = `#/${route}${qs ? "?" + qs : ""}`;
  if (location.hash !== next) location.hash = next;
  else render();
}

const routes = { home: renderHome, videos: renderVideos, channels: renderChannels, settings: renderSettings };
let groupsCache = null;
async function getGroups(force = false) {
  if (!groupsCache || force) groupsCache = (await api("/api/groups")).items;
  return groupsCache;
}

async function render() {
  const { route, params } = parseHash();
  document.querySelectorAll(".tabs a").forEach((a) => a.classList.toggle("active", a.dataset.route === route));
  closeDrawer();
  $app.replaceChildren(el("div", { class: "empty" }, "불러오는 중…"));
  try {
    await (routes[route] || renderHome)(params);
  } catch (e) {
    if (e instanceof AuthError) return renderLogin();
    $app.replaceChildren(el("div", { class: "empty" }, `오류: ${e.message}`));
  }
}
window.addEventListener("hashchange", render);

// ---------- 상태 줄 ----------
async function refreshStatus() {
  try {
    const s = await api("/api/status");
    const level = (used, limit) => (used >= limit ? "danger" : used >= limit * 0.8 ? "warn" : "");
    const run = s.last_run;
    const hook = s.webhook;
    $status.replaceChildren(
      el("span", { class: `pill ${level(s.yt_units, s.yt_limit)}` }, `유튜브 ${fmtNum(s.yt_units)} / ${fmtNum(s.yt_limit)} 유닛`),
      el("span", { class: `pill ${level(s.d1_rows_written, s.d1_write_limit)}` }, `D1 쓰기 ${fmtNum(s.d1_rows_written)} / ${fmtNum(s.d1_write_limit)}`),
      el(
        "span",
        { class: `pill ${run && run.status === "failed" ? "danger" : "ok"}`, title: run?.error || "" },
        run ? `마지막 수집 ${ago(run.finished_at)} · ${run.status === "succeeded" ? "성공" : "실패"}` : "아직 수집 기록 없음",
      ),
      el("span", { class: `pill ${hook && !hook.ok ? "danger" : ""}` }, hook ? `n8n ${hook.ok ? "전송 성공" : `전송 실패(${hook.status})`} · ${ago(hook.at)}` : "n8n 전송 기록 없음"),
      el("span", { class: "pill" }, `감시 ${s.channels?.active ?? 0} · 후보 ${s.channels?.candidate ?? 0}`),
    );
  } catch (e) {
    if (!(e instanceof AuthError)) $status.textContent = "상태를 불러오지 못했습니다";
  }
}

// ---------- 공통 필터 ----------
function segmented(options, value, onChange) {
  return el(
    "div",
    { class: "seg" },
    options.map(([v, label]) => el("button", { class: v === value ? "on" : "", onclick: () => onChange(v) }, label)),
  );
}
async function groupSeg(value, onChange) {
  const groups = await getGroups();
  return segmented([["", "전체"], ...groups.map((g) => [g.name, g.name])], value, onChange);
}
const FORMS = [["all", "전체"], ["short", "쇼츠"], ["long", "일반"]];

// ---------- 스파크라인 / 그래프 ----------
function sparkline(points, w = 80, h = 24) {
  const svg = svgEl("svg", { class: "spark", viewBox: `0 0 ${w} ${h}`, preserveAspectRatio: "none" });
  if (points.length < 2) return svg;
  const ys = points.map((p) => p.views);
  const min = Math.min(...ys);
  const max = Math.max(...ys);
  const xs = points.map((p) => Date.parse(p.fetched_at));
  const x0 = xs[0];
  const dx = xs[xs.length - 1] - x0 || 1;
  const d = points.map((p, i) => `${((xs[i] - x0) / dx) * w},${h - 2 - ((p.views - min) / (max - min || 1)) * (h - 4)}`).join(" ");
  svg.append(svgEl("polyline", { points: d, fill: "none", stroke: "currentColor", "stroke-width": 1.5 }));
  return svg;
}
function chart(points) {
  const w = 400;
  const h = 140;
  const svg = svgEl("svg", { class: "chart", viewBox: `0 0 ${w} ${h}` });
  if (points.length < 2) {
    const t = svgEl("text", { x: w / 2, y: h / 2, "text-anchor": "middle", fill: "currentColor", "font-size": 12 });
    t.textContent = "조회수 기록이 2개 이상 쌓이면 그래프가 표시됩니다";
    svg.append(t);
    return svg;
  }
  const ys = points.map((p) => p.views);
  const min = Math.min(...ys);
  const max = Math.max(...ys);
  const xs = points.map((p) => Date.parse(p.fetched_at));
  const pad = 24;
  const sx = (x) => pad + ((x - xs[0]) / (xs[xs.length - 1] - xs[0] || 1)) * (w - pad * 2);
  const sy = (y) => h - pad - ((y - min) / (max - min || 1)) * (h - pad * 2);
  svg.append(svgEl("polyline", { points: points.map((p, i) => `${sx(xs[i])},${sy(p.views)}`).join(" "), fill: "none", stroke: "var(--accent)", "stroke-width": 2 }));
  for (const [y, label] of [[max, fmtNum(max)], [min, fmtNum(min)]]) {
    const t = svgEl("text", { x: 2, y: sy(y) + 4, fill: "currentColor", "font-size": 10 });
    t.textContent = label;
    svg.append(t);
  }
  return svg;
}

// ---------- 상세 패널 ----------
function closeDrawer() {
  $drawer.hidden = true;
  $drawer.replaceChildren();
}
async function openVideo(id) {
  $drawer.hidden = false;
  $drawer.replaceChildren(el("div", { class: "empty" }, "불러오는 중…"));
  const { video: v, snapshots } = await api(`/api/videos/${encodeURIComponent(id)}`);
  $drawer.replaceChildren(
    el("div", { class: "row", style: "justify-content:space-between" }, el("strong", {}, "영상 상세"), el("button", { class: "small", onclick: closeDrawer }, "닫기")),
    el("p", {}, thumbImg(v.thumbnail_url, "hero")),
    el("div", { class: "vtitle" }, v.title || "(제목 없음)"),
    el("div", { class: "vmeta" }, `${v.channel_name || "-"} · ${v.group_name || "-"} · ${ago(v.published_at)} 게시 · ${v.is_short ? "쇼츠" : "일반"}`),
    el(
      "dl",
      { class: "kv" },
      ...[
        ["조회수", fmtNum(v.views)],
        ["구독자", fmtNum(v.subscribers)],
        ["구독자 대비", fmtRatio(v.views_per_sub)],
        ["채널 평균(중앙값)", fmtNum(v.median_views)],
        ["채널 평균 대비", fmtRatio(v.channel_ratio)],
        ["시간당 조회수", fmtNum(v.views_per_hour)],
        ["24시간 증가", v.growth_24h === null ? "-" : `+${fmtNum(v.growth_24h)}`],
        ["핫 점수", fmtPct(v.hot_score)],
        ["좋아요 / 댓글", `${fmtNum(v.likes)} / ${fmtNum(v.comments)}`],
      ].flatMap(([k, val]) => [el("dt", {}, k), el("dd", {}, val)]),
    ),
    el("div", { class: "muted" }, "조회수 기록"),
    chart(snapshots),
    v.tags ? el("p", {}, v.tags.split(" ").filter(Boolean).slice(0, 20).map((t) => el("span", { class: "tag" }, `#${t}`) )) : null,
    el("div", { class: "row" },
      el("a", { href: v.url, target: "_blank", rel: "noopener" }, el("button", { class: "primary" }, "유튜브에서 열기")),
      v.channel_url ? el("a", { href: v.channel_url, target: "_blank", rel: "noopener" }, el("button", {}, "채널 열기")) : null,
    ),
  );
}

// ---------- 영상 줄(홈) ----------
function videoRow(v, statLabel, statValue) {
  const spark = el("span", { class: "muted" });
  const row = el(
    "div",
    { class: "vrow", onclick: () => openVideo(v.id).catch((e) => toast(e.message)) },
    thumbImg(v.thumbnail_url),
    el("div", {},
      el("div", { class: "vtitle" }, v.title || "(제목 없음)"),
      el("div", { class: "vmeta" }, `${v.channel_name || "-"} (구독 ${fmtNum(v.subscribers)}) · 조회 ${fmtNum(v.views)} · ${ago(v.published_at)}${v.is_short ? " · 쇼츠" : ""}`),
    ),
    el("div", { class: "vstat" }, el("div", { class: "big" }, statValue), el("div", { class: "muted" }, statLabel), spark),
  );
  api(`/api/videos/${encodeURIComponent(v.id)}`).then((d) => spark.append(sparkline(d.snapshots))).catch(() => {});
  return row;
}

// ---------- 홈 ----------
async function renderHome(params) {
  const group = params.get("group") || "";
  const form = params.get("form") || "all";
  const q = new URLSearchParams();
  if (group) q.set("group", group);
  if (form !== "all") q.set("form", form);
  const data = await api(`/api/overview?${q}`);
  const update = (k, v) => {
    const p = new URLSearchParams(params);
    v ? p.set(k, v) : p.delete(k);
    setParams("home", p);
  };
  const section = (title, hint, items, label, value) =>
    el("section", {},
      el("h2", {}, title, " ", el("span", { class: "muted", style: "font-weight:400;font-size:12px" }, hint)),
      items.length ? el("div", { class: "list" }, items.map((v) => videoRow(v, label, value(v)))) : el("div", { class: "panel empty" }, "아직 데이터가 없습니다. 채널을 등록하면 다음 수집(15분 이내)부터 채워집니다."),
    );
  $app.replaceChildren(
    el("div", { class: "toolbar" },
      el("span", { class: "muted" }, "그룹"), await groupSeg(group, (v) => update("group", v)),
      el("span", { class: "muted" }, "형태"), segmented(FORMS, form, (v) => update("form", v === "all" ? "" : v)),
    ),
    section("아웃라이어 Top 10", "최근 7일 · 채널 평균 대비", data.outliers, "채널 평균 대비", (v) => fmtRatio(v.channel_ratio)),
    section("급상승 Top 10", "최근 24시간 증가량", data.rising, "24시간 증가", (v) => `+${fmtNum(v.growth_24h)}`),
    section("새 영상 Top 10", "최근 48시간 · 시간당 조회수", data.fresh, "시간당 조회수", (v) => fmtNum(v.views_per_hour)),
  );
}

// ---------- 영상 탐색 ----------
const SORT_OPTIONS = [
  ["hot", "핫 점수"], ["channel_ratio", "채널 평균 대비"], ["views_per_sub", "구독자 대비"], ["views_per_hour", "시간당 조회수"],
  ["growth_24h", "24시간 증가"], ["views", "조회수"], ["newest", "최신"],
];
async function renderVideos(params) {
  const p = new URLSearchParams(params);
  if (!p.get("period")) p.set("period", "7d");
  if (!p.get("sort")) p.set("sort", "hot");
  const groups = await getGroups();
  const channels = (await api("/api/channels?status=active")).items;
  const form = el("form", { class: "toolbar", onsubmit: (e) => { e.preventDefault(); apply(); } });
  const sel = (name, options, value) => el("select", { name }, options.map(([v, l]) => el("option", { value: v, selected: v === value }, l)));
  const fGroup = sel("group", [["", "전체 그룹"], ...groups.map((g) => [g.name, g.name])], p.get("group") || "");
  const fChannel = sel("channel_id", [["", "전체 채널"], ...channels.map((c) => [c.id, c.name || c.id])], p.get("channel_id") || "");
  const fForm = sel("form", FORMS.map(([v, l]) => [v, `형태: ${l}`]), p.get("form") || "all");
  const fPeriod = sel("period", [["24h", "24시간"], ["7d", "7일"], ["30d", "30일"]], p.get("period"));
  const fSort = sel("sort", SORT_OPTIONS, p.get("sort"));
  const fMin = el("input", { name: "min_views", type: "number", min: 0, placeholder: "최소 조회수", value: p.get("min_views") || "", style: "width:110px" });
  const fQ = el("input", { name: "q", placeholder: "제목 검색", value: p.get("q") || "" });
  function apply() {
    const n = new URLSearchParams();
    for (const f of [fGroup, fChannel, fForm, fPeriod, fSort, fMin, fQ]) if (f.value && !(f.name === "form" && f.value === "all")) n.set(f.name, f.value);
    setParams("videos", n);
  }
  [fGroup, fChannel, fForm, fPeriod, fSort].forEach((f) => f.addEventListener("change", apply));
  const csvHref = () => {
    const n = new URLSearchParams(p);
    n.set("format", "csv");
    n.set("limit", "100");
    return `/api/videos?${n}`;
  };
  form.append(fGroup, fChannel, fForm, fPeriod, fSort, fMin, fQ, el("button", { class: "primary", type: "submit" }, "검색"), el("a", { href: csvHref() }, el("button", { type: "button" }, "CSV")));

  const tbody = el("tbody");
  const table = el("table", { class: "responsive" },
    el("thead", {}, el("tr", {}, ["제목 · 채널", "조회수", "구독자", "구독자 대비", "채널 대비", "시간당", "24h 증가", "게시"].map((h, i) => el("th", { class: i ? "num" : "" }, h)))),
    tbody,
  );
  const more = el("button", {}, "더 보기");
  const info = el("div", { class: "muted", style: "margin:8px 0" });
  let offset = 0;
  async function load() {
    const q = new URLSearchParams(p);
    q.set("limit", "50");
    q.set("offset", String(offset));
    const r = await api(`/api/videos?${q}`);
    for (const v of r.items) {
      tbody.append(
        el("tr", { onclick: () => openVideo(v.id).catch((e) => toast(e.message)) },
          el("td", {}, el("div", { class: "tcell" }, thumbImg(v.thumbnail_url, ""), el("div", {},
            el("div", { class: "vtitle" }, v.title || "(제목 없음)"),
            el("div", { class: "vmeta" }, `${v.channel_name || "-"} · ${v.group_name || "-"}${v.is_short ? " · 쇼츠" : ""}`)))),
          el("td", { class: "num", "data-label": "조회수" }, fmtNum(v.views)),
          el("td", { class: "num", "data-label": "구독자" }, fmtNum(v.subscribers)),
          el("td", { class: "num", "data-label": "구독자 대비" }, fmtRatio(v.views_per_sub)),
          el("td", { class: "num", "data-label": "채널 대비" }, fmtRatio(v.channel_ratio)),
          el("td", { class: "num", "data-label": "시간당" }, fmtNum(v.views_per_hour)),
          el("td", { class: "num", "data-label": "24h 증가" }, v.growth_24h === null ? "-" : `+${fmtNum(v.growth_24h)}`),
          el("td", { class: "num", "data-label": "게시" }, ago(v.published_at)),
        ),
      );
    }
    offset += r.items.length;
    info.textContent = `${fmtNum(r.total)}개 중 ${fmtNum(offset)}개 표시`;
    more.hidden = offset >= r.total;
    if (!r.total) tbody.append(el("tr", {}, el("td", { colspan: 8, class: "empty" }, "조건에 맞는 영상이 없습니다")));
  }
  more.onclick = () => load().catch((e) => toast(e.message));
  $app.replaceChildren(form, info, table, el("p", {}, more));
  await load();
}

// ---------- 채널 ----------
async function renderChannels(params) {
  const tab = params.get("tab") || "active";
  const groups = await getGroups(true);
  const groupOptions = (value) => groups.map((g) => el("option", { value: g.name, selected: g.name === value }, g.name));

  const lines = el("textarea", { placeholder: "채널 주소를 한 줄에 하나씩 붙여넣으세요 (최대 20줄)\n예) https://www.youtube.com/@채널핸들\n    https://www.youtube.com/channel/UC...\n    영상 주소(쇼츠 포함)도 됩니다" });
  const groupSel = el("select", {}, groupOptions(groups[0]?.name));
  const results = el("div", { class: "results" });
  const addBtn = el("button", { class: "primary" }, "등록");
  addBtn.onclick = async () => {
    const all = lines.value.split("\n").map((s) => s.trim()).filter(Boolean);
    if (!all.length) return toast("주소를 입력하세요");
    addBtn.disabled = true;
    results.replaceChildren();
    try {
      for (let i = 0; i < all.length; i += 20) {
        const r = await api("/api/channels", { method: "POST", body: { lines: all.slice(i, i + 20), group: groupSel.value } });
        const label = { added: "등록됨", exists: "이미 있음", not_found: "찾을 수 없음", invalid: "주소 형식 오류", error: "오류" };
        for (const x of r.results) results.append(el("div", { class: x.result === "added" ? "added" : x.result === "exists" ? "" : "bad" }, `${label[x.result] || x.result} · ${x.name || x.line}${x.error ? ` (${x.error})` : ""}`));
      }
      lines.value = "";
      render();
      toast("등록을 마쳤습니다. 영상은 15분 안에 수집됩니다");
    } catch (e) {
      toast(e.message);
    } finally {
      addBtn.disabled = false;
    }
  };

  const items = (await api(`/api/channels?status=${tab}`)).items;
  const patch = async (id, body) => {
    await api(`/api/channels/${encodeURIComponent(id)}`, { method: "PATCH", body });
  };
  const rows = items.map((c) => {
    const actions = el("td", {});
    const groupPick = el("select", { onchange: (e) => patch(c.id, { group_name: e.target.value }).then(() => toast("그룹을 바꿨습니다")).catch((er) => toast(er.message)) }, groupOptions(c.group_name));
    if (tab === "candidate") {
      actions.append(
        el("button", { class: "small primary", onclick: () => patch(c.id, { pool_status: "active", group_name: groupPick.value }).then(render) }, "승인"), " ",
        el("button", { class: "small", onclick: () => patch(c.id, { pool_status: "dismissed" }).then(render) }, "무시"),
      );
    } else if (tab === "active") {
      actions.append(el("button", { class: "small", onclick: () => patch(c.id, { pool_status: "paused" }).then(render) }, "일시 정지"));
    } else {
      actions.append(el("button", { class: "small", onclick: () => patch(c.id, { pool_status: "active" }).then(render) }, "다시 감시"));
    }
    const memo = el("input", { value: c.memo || "", placeholder: "메모", style: "width:100%", onchange: (e) => patch(c.id, { memo: e.target.value }).then(() => toast("메모를 저장했습니다")) });
    return el("tr", {},
      el("td", {}, el("div", { class: "tcell" }, thumbImg(c.thumbnail_url, ""), el("div", {},
        el("a", { href: c.url, target: "_blank", rel: "noopener" }, c.name || c.id),
        c.last_error ? el("div", { class: "vmeta", style: "color:var(--danger)" }, `오류: ${c.last_error}`) : null,
        tab === "candidate" ? el("div", { class: "vmeta" }, `키워드 "${c.candidate_keyword || "-"}" · `, c.candidate_video_url ? el("a", { href: c.candidate_video_url, target: "_blank", rel: "noopener" }, c.candidate_video_title || "영상") : "") : null,
      ))),
      el("td", {}, groupPick),
      el("td", { class: "num", "data-label": "구독자" }, fmtNum(c.subscribers)),
      el("td", { class: "num", "data-label": "중앙값" }, fmtNum(c.median_views)),
      el("td", { class: "num", "data-label": "30일 최고" }, fmtRatio(c.best_ratio_30d)),
      el("td", { class: "num", "data-label": "확인" }, ago(c.last_checked_at)),
      el("td", {}, memo),
      actions,
    );
  });
  const tabs = segmented([["active", "감시 중"], ["paused", "일시 정지"], ["candidate", "후보"], ["dismissed", "무시함"]], tab, (v) => setParams("channels", new URLSearchParams({ tab: v })));
  $app.replaceChildren(
    el("section", { class: "panel" }, el("strong", {}, "URL로 채널 추가"), el("p", { class: "muted" }, "그룹을 고르고 주소를 붙여넣으세요. 등록한 채널의 최근 영상 20개는 다음 수집 때 가져옵니다."), lines, el("div", { class: "row", style: "margin-top:8px" }, groupSel, addBtn), results),
    el("div", { class: "toolbar", style: "margin-top:16px" }, tabs),
    items.length
      ? el("table", { class: "responsive" }, el("thead", {}, el("tr", {}, ["채널", "그룹", "구독자", "중앙값", "30일 최고 배율", "마지막 확인", "메모", ""].map((h, i) => el("th", { class: i >= 2 && i <= 5 ? "num" : "" }, h)))), el("tbody", {}, rows))
      : el("div", { class: "panel empty" }, tab === "candidate" ? "후보가 없습니다. 설정에서 씨앗 키워드를 추가하면 하루 1회 후보를 찾습니다." : "채널이 없습니다."),
  );
}

// ---------- 설정 ----------
const SETTING_LABELS = {
  check_interval_hours: ["채널 확인 주기(시간)", "number"],
  short_max_sec: ["쇼츠 기준 길이(초)", "number"],
  region: ["지역 코드(씨앗 검색)", "text"],
  yt_daily_unit_limit: ["유튜브 하루 유닛 상한", "number"],
  d1_daily_write_limit: ["D1 하루 쓰기 상한(넘으면 조회수 기록 중단)", "number"],
  snapshot_retention_days: ["조회수 기록 보관(일)", "number"],
  raw_retention_days: ["R2 원본 보관(일, setup 때 적용)", "number"],
  seed_results: ["씨앗 검색 결과 수(최대 50)", "number"],
};
async function renderSettings() {
  const [kw, groups, settings] = await Promise.all([api("/api/keywords"), getGroups(true), api("/api/settings")]);

  const kwInput = el("input", { placeholder: "예) 다이소 추천템, 제주 여행" });
  const kwGroup = el("select", {}, el("option", { value: "" }, "그룹 없음"), groups.map((g) => el("option", { value: g.name }, g.name)));
  const kwRows = kw.items.map((k) =>
    el("tr", {},
      el("td", {}, k.keyword),
      el("td", {}, k.group_name || "-"),
      el("td", {}, el("label", {}, el("input", { type: "checkbox", checked: !!k.active, onchange: (e) => api(`/api/keywords/${k.id}`, { method: "PATCH", body: { active: e.target.checked } }).then(() => toast("저장했습니다")) }), " 사용")),
      el("td", { class: "num" }, ago(k.last_run_at)),
      el("td", {}, el("button", { class: "small", onclick: () => confirm(`"${k.keyword}"를 삭제할까요?`) && api(`/api/keywords/${k.id}`, { method: "DELETE" }).then(render) }, "삭제")),
    ),
  );
  const activeCount = kw.items.filter((k) => k.active).length;

  const gInput = el("input", { placeholder: "새 그룹 이름" });
  const gRows = groups.map((g) =>
    el("tr", {}, el("td", {}, g.name), el("td", { class: "num" }, `${g.channels}개 채널`),
      el("td", {}, el("button", { class: "small", onclick: () => api(`/api/groups/${encodeURIComponent(g.name)}`, { method: "DELETE" }).then(() => getGroups(true)).then(render).catch((e) => toast(e.message)) }, "삭제"))),
  );

  const inputs = {};
  const form = el("form", { class: "panel", onsubmit: async (e) => {
    e.preventDefault();
    const body = {};
    for (const [k, inp] of Object.entries(inputs)) body[k] = SETTING_LABELS[k][1] === "number" ? Number(inp.value) : inp.value;
    try {
      await api("/api/settings", { method: "PUT", body });
      toast("설정을 저장했습니다");
      refreshStatus();
    } catch (er) {
      toast(er.message);
    }
  } },
    el("strong", {}, "수집 설정"),
    el("dl", { class: "kv" }, Object.entries(SETTING_LABELS).flatMap(([k, [label, type]]) => {
      inputs[k] = el("input", { type, value: settings[k], style: "width:120px;text-align:right" });
      return [el("dt", {}, label), el("dd", {}, inputs[k])];
    })),
    el("button", { class: "primary", type: "submit" }, "저장"),
  );

  $app.replaceChildren(
    el("div", { class: "grid2" },
      el("section", { class: "panel" },
        el("strong", {}, "씨앗 키워드"),
        el("p", { class: "muted" }, `키워드마다 하루 1회 검색해서, 감시하지 않는 채널을 후보로 올립니다. 키워드 1개 = 하루 약 ${kw.estimated_daily_units_per_keyword}유닛 (현재 ${activeCount}개 → 약 ${fmtNum(activeCount * kw.estimated_daily_units_per_keyword)}유닛).`),
        el("div", { class: "row" }, kwInput, kwGroup, el("button", { class: "primary", onclick: async () => {
          try {
            const r = await api("/api/keywords", { method: "POST", body: { keyword: kwInput.value, group_name: kwGroup.value } });
            toast(`추가했습니다 (하루 약 ${r.estimated_daily_units}유닛)`);
            render();
          } catch (e) {
            toast(e.message);
          }
        } }, "추가")),
        kw.items.length ? el("table", { style: "margin-top:8px" }, el("tbody", {}, kwRows)) : el("div", { class: "empty" }, "키워드가 없습니다"),
      ),
      el("section", { class: "panel" },
        el("strong", {}, "그룹"),
        el("div", { class: "row", style: "margin:8px 0" }, gInput, el("button", { onclick: () => api("/api/groups", { method: "POST", body: { name: gInput.value } }).then(() => getGroups(true)).then(render).catch((e) => toast(e.message)) }, "추가")),
        el("table", {}, el("tbody", {}, gRows)),
      ),
    ),
    el("div", { style: "margin-top:16px" }, form),
  );
}

// ---------- 로그인(AUTH_ENABLED=true일 때만) ----------
function renderLogin() {
  const pw = el("input", { type: "password", placeholder: "비밀번호", autocomplete: "current-password" });
  const go = async (e) => {
    e.preventDefault();
    try {
      await api("/api/login", { method: "POST", body: { password: pw.value } });
      render();
      refreshStatus();
    } catch (er) {
      toast(er.message);
    }
  };
  $app.replaceChildren(el("form", { class: "login panel", onsubmit: go }, el("strong", {}, "로그인"), pw, el("button", { class: "primary", type: "submit" }, "들어가기")));
}

document.addEventListener("keydown", (e) => e.key === "Escape" && closeDrawer());
render();
refreshStatus();
setInterval(refreshStatus, 60000);
