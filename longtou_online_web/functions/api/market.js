const EM_HOSTS = [
  "push2.eastmoney.com",
  "82.push2.eastmoney.com",
  "push2delay.eastmoney.com",
  "push2test.eastmoney.com",
];
const EM_EX = "https://push2ex.eastmoney.com";
const EM_HIS = "https://push2his.eastmoney.com/api/qt/stock/kline/get";
const UT = "bd1d9ddb04089700cf9c27f6f7426281";
const POOL_UT = "7eea3edcaed734bea9cbfc24409ed989";
const HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36",
  "Referer": "https://quote.eastmoney.com/",
  "Accept": "application/json,text/plain,*/*",
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
function num(v) {
  if (v === null || v === undefined || v === "-" || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function asRows(value) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object") return Object.values(value);
  return [];
}
function ymdInShanghai(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date);
  const p = Object.fromEntries(parts.map(x => [x.type, x.value]));
  return `${p.year}${p.month}${p.day}`;
}
function shiftDate(ymd, days) {
  const d = new Date(Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)) - 1, Number(ymd.slice(6, 8))));
  d.setUTCDate(d.getUTCDate() + days);
  return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;
}
function isoDate(ymd) { return `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`; }
function parseJsonMaybeJsonp(text) {
  const t = text.trim();
  const start = t.indexOf("{");
  const end = t.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("上游没有返回 JSON 数据");
  return JSON.parse(t.slice(start, end + 1));
}
async function fetchJson(url, timeout = 9000) {
  const res = await fetch(url, {
    headers: HEADERS,
    signal: AbortSignal.timeout(timeout),
    cf: { cacheTtl: 12, cacheEverything: true },
  });
  if (!res.ok) throw new Error(`上游 ${new URL(url).hostname} HTTP ${res.status}`);
  return parseJsonMaybeJsonp(await res.text());
}
function clistUrl(params, host = EM_HOSTS[0]) {
  const u = new URL(`https://${host}/api/qt/clist/get`);
  const defaults = {
    pn: "1", po: "1", np: "1", fltt: "2", invt: "2", ut: UT,
    fields: "f2,f3,f5,f6,f8,f9,f10,f12,f13,f14,f15,f16,f17,f18,f20,f21",
  };
  for (const [k, v] of Object.entries({ ...defaults, ...params })) u.searchParams.set(k, String(v));
  return u.toString();
}
function poolUrl(path, date) {
  const u = new URL(`${EM_EX}/${path}`);
  Object.entries({
    ut: POOL_UT, dpt: "wz.ztzt", Pageindex: "0", pagesize: "200",
    sort: "fbt:asc", date,
  }).forEach(([k, v]) => u.searchParams.set(k, v));
  return u.toString();
}
async function fetchClist(params, timeout = 9000) {
  const errors = [];
  for (const host of EM_HOSTS) {
    try {
      const payload = await fetchJson(clistUrl(params, host), timeout);
      if (!payload || !payload.data) {
        throw new Error(`${host} 返回异常数据结构或 rc=${payload?.rc ?? "未知"}`);
      }
      return payload;
    } catch (error) {
      errors.push(String(error?.message || error));
    }
  }
  throw new Error(`东方财富行情列表主备节点均不可用：${errors.join("；")}`);
}
async function getPool(path, date) {
  const data = await fetchJson(poolUrl(path, date));
  return asRows(data?.data?.pool ?? data?.data?.diff ?? data?.pool ?? []);
}
function code6(v) { return String(v ?? "").replace(/\D/g, "").slice(-6).padStart(6, "0"); }
function poolCode(r) { return code6(r.c ?? r.f12 ?? r.code); }
function streakOf(r) {
  const n = num(r.lbc ?? r.streak ?? r.连板数);
  if (n !== null) return Math.max(0, Math.round(n));
  const m = String(r.zttj ?? "").match(/(\d+)天(\d+)板/);
  return m ? Number(m[2]) : 0;
}
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      try { out[i] = await fn(items[i], i); } catch (e) { out[i] = { error: String(e?.message || e) }; }
    }
  });
  await Promise.all(workers);
  return out;
}
async function getBoardMembers(board) {
  const bcode = String(board.f12 || "");
  if (!/^BK[0-9A-Za-z]+$/.test(bcode)) return [];
  const data = await fetchClist({
    pz: "80", fid: "f3", fs: `b:${bcode}`,
    fields: "f2,f3,f6,f8,f10,f12,f13,f14",
  });
  return asRows(data?.data?.diff).map(r => ({
    code: code6(r.f12), name: String(r.f14 || ""), price: num(r.f2), pct: num(r.f3),
    amount: num(r.f6), turnover: num(r.f8), volume_ratio: num(r.f10), market_id: num(r.f13),
  })).filter(x => x.code && x.name);
}
function normalizePool(rows, quoteMap, isUp = false) {
  return rows.map(r => {
    const code = poolCode(r);
    const q = quoteMap.get(code) || {};
    return {
      code,
      name: String(r.n ?? r.f14 ?? r.name ?? q.name ?? ""),
      pct: num(r.zdp ?? r.f3 ?? q.pct),
      price: (num(r.p) !== null ? num(r.p) / 1000 : num(r.f2 ?? q.price)),
      amount: num(r.f6 ?? q.amount),
      turnover: num(r.hs ?? r.f8 ?? q.turnover),
      industry: String(r.hybk ?? r.industry ?? q.industry ?? ""),
      streak: isUp ? streakOf(r) : 0,
      broken_count: num(r.zbc ?? r.f20) ?? 0,
      first_seal_time: String(r.fbt ?? ""),
      last_seal_time: String(r.lbt ?? ""),
    };
  }).filter(x => x.code && x.name);
}

export async function onRequestGet() {
  const warnings = [];
  const providerStatus = [];
  try {
    // Find the latest date with a usable limit-up pool. This also handles weekends and exchange holidays.
    let tradeDate = ymdInShanghai();
    let upRaw = [];
    for (let i = 0; i <= 7; i++) {
      const testDate = shiftDate(ymdInShanghai(), -i);
      try {
        const test = await getPool("getTopicZTPool", testDate);
        if (test.length) { tradeDate = testDate; upRaw = test; break; }
      } catch (e) {
        warnings.push(`查找最近交易日时上游请求失败：${String(e?.message || e)}`);
        break; // Do not hammer the upstream when it is already refusing requests.
      }
    }
    if (!upRaw.length) {
      return json({ ok: false, error: "东方财富暂未返回最近交易日涨停池。可能是接口限流、网络异常或非正常交易日，请稍后重试。" }, 503);
    }

    const [quoteData, downResult, brokenResult] = await Promise.allSettled([
      fetchClist({
        pz: "6000", fid: "f3",
        fs: "m:0+t:6,m:0+t:80,m:1+t:2,m:1+t:23",
        fields: "f2,f3,f5,f6,f8,f9,f10,f12,f13,f14,f15,f16,f17,f18,f20,f21",
      })),
      getPool("getTopicDTPool", tradeDate),
      getPool("getTopicZBPool", tradeDate),
    ]);
    if (quoteData.status !== "fulfilled") throw quoteData.reason;
    const quotePayload = quoteData.value;
    const downRaw = downResult.status === "fulfilled" ? downResult.value : [];
    const brokenRaw = brokenResult.status === "fulfilled" ? brokenResult.value : [];
    if (downResult.status !== "fulfilled") warnings.push(`跌停池暂不可用：${String(downResult.reason?.message || downResult.reason)}`);
    if (brokenResult.status !== "fulfilled") warnings.push(`炸板池暂不可用：${String(brokenResult.reason?.message || brokenResult.reason)}`);
    const quoteRows = asRows(quotePayload?.data?.diff).map(r => ({
      code: code6(r.f12), name: String(r.f14 || ""), price: num(r.f2), pct: num(r.f3),
      volume: num(r.f5), amount: num(r.f6), turnover: num(r.f8), pe: num(r.f9),
      volume_ratio: num(r.f10), market_id: num(r.f13), high: num(r.f15), low: num(r.f16),
      open: num(r.f17), prev_close: num(r.f18), market_cap: num(r.f20), float_cap: num(r.f21),
      gain5: null, gain20: null, pos60: null, drawdown20: null, history_days: 0, industry: "",
    })).filter(x => x.code && x.name && !/^(ST|\*ST)/i.test(x.name));
    if (quoteRows.length < 500) throw new Error(`行情返回数量异常：${quoteRows.length} 只`);
    const quoteMap = new Map(quoteRows.map(x => [x.code, x]));
    const up = normalizePool(upRaw, quoteMap, true);
    const down = normalizePool(downRaw, quoteMap);
    const broken = normalizePool(brokenRaw, quoteMap);
    for (const x of up) if (quoteMap.has(x.code)) quoteMap.get(x.code).streak = x.streak;
    for (const x of up) if (quoteMap.has(x.code)) quoteMap.get(x.code).industry = x.industry;

    // Yesterday's limit-up premium is calculated from the most recent prior trading day's limit-up list.
    let prevUpRaw = [];
    for (let i = 1; i <= 7; i++) {
      try {
        prevUpRaw = await getPool("getTopicZTPool", shiftDate(tradeDate, -i));
        if (prevUpRaw.length) break;
      } catch (e) {
        warnings.push(`昨日涨停溢价暂不可计算：${String(e?.message || e)}`);
        break;
      }
    }
    const prevPct = prevUpRaw.map(r => quoteMap.get(poolCode(r))?.pct).filter(v => v !== null && v !== undefined);
    const yesterdayPremium = prevPct.length ? prevPct.reduce((a, b) => a + b, 0) / prevPct.length : null;

    // Only the strongest currently visible concepts/industries are expanded to constituents on each request.
    const [conceptResult, industryResult] = await Promise.allSettled([
      fetchClist({ pz: "12", fid: "f3", fs: "m:90+t:3", fields: "f2,f3,f6,f12,f14" }),
      fetchClist({ pz: "8", fid: "f3", fs: "m:90+t:1", fields: "f2,f3,f6,f12,f14" }),
    ]);
    const conceptData = conceptResult.status === "fulfilled" ? conceptResult.value : null;
    const industryData = industryResult.status === "fulfilled" ? industryResult.value : null;
    if (!conceptData) warnings.push("概念板块暂不可用，本次仅提供行情和涨停梯队。");
    if (!industryData) warnings.push("行业板块暂不可用，本次仅提供行情和涨停梯队。");
    const topConcepts = asRows(conceptData?.data?.diff).slice(0, 6);
    const topIndustries = asRows(industryData?.data?.diff).slice(0, 3);
    const conceptMembers = await mapLimit(topConcepts, 4, getBoardMembers);
    const industryMembers = await mapLimit(topIndustries, 2, getBoardMembers);
    const concepts = topConcepts.map((b, i) => ({
      name: String(b.f14 || ""), pct: num(b.f3), up_count: null, down_count: null,
      leader_stock: "", leader_pct: null, members_count: conceptMembers[i]?.length || 0,
      members: Array.isArray(conceptMembers[i]) ? conceptMembers[i] : [], provider: "东方财富公开概念行情",
    })).filter(x => x.name);
    const industries = topIndustries.map((b, i) => ({
      name: String(b.f14 || ""), pct: num(b.f3), up_count: null, down_count: null,
      leader_stock: "", leader_pct: null, members_count: industryMembers[i]?.length || 0,
      members: Array.isArray(industryMembers[i]) ? industryMembers[i] : [], provider: "东方财富公开行业行情",
    })).filter(x => x.name);

    const pcts = quoteRows.map(x => x.pct).filter(v => v !== null);
    const adv = pcts.filter(x => x > 0).length;
    const dec = pcts.filter(x => x < 0).length;
    const flat = pcts.filter(x => x === 0).length;
    const maxStreak = Math.max(0, ...up.map(x => x.streak || 0));
    const breakRate = (broken.length + up.length) ? broken.length / (broken.length + up.length) * 100 : 0;
    const advRatio = pcts.length ? adv / pcts.length * 100 : 0;
    let score = 0;
    score += advRatio >= 65 ? 4 : advRatio >= 55 ? 3 : advRatio >= 45 ? 2 : advRatio >= 35 ? 1 : 0;
    score += up.length >= 80 ? 4 : up.length >= 60 ? 3 : up.length >= 35 ? 2 : up.length >= 15 ? 1 : 0;
    score += maxStreak >= 6 ? 4 : maxStreak >= 5 ? 3 : maxStreak >= 4 ? 2 : maxStreak >= 3 ? 1 : 0;
    score += yesterdayPremium !== null ? (yesterdayPremium >= 2 ? 4 : yesterdayPremium >= 1 ? 3 : yesterdayPremium >= 0 ? 2 : 0) : 0;
    score += down.length <= 5 && breakRate <= 20 ? 4 : down.length <= 10 && breakRate <= 30 ? 3 : down.length <= 20 && breakRate <= 40 ? 2 : down.length <= 30 ? 1 : 0;
    const mood = score >= 14 ? "强" : score >= 9 ? "中性" : "弱";
    const leaders = [...up].sort((a, b) => (b.streak - a.streak) || ((b.amount || 0) - (a.amount || 0)) || ((b.pct || 0) - (a.pct || 0))).slice(0, 20);
    const defaultLeader = leaders[0] || null;
    const market = {
      mood_score: score, mood_label: mood, advancers: adv, decliners: dec, unchanged: flat,
      stock_count: pcts.length, limit_up_count: up.length, limit_down_count: down.length,
      broken_count: broken.length, break_rate: Number(breakRate.toFixed(2)), max_streak: maxStreak,
      yesterday_limit_up_avg_pct: yesterdayPremium === null ? null : Number(yesterdayPremium.toFixed(2)),
      advancer_ratio: Number(advRatio.toFixed(2)),
    };
    const updated = new Date().toISOString();
    providerStatus.push({ name: "东方财富行情", status: "success", detail: `报价 ${quoteRows.length} 只；交易日 ${isoDate(tradeDate)}` });
    providerStatus.push({ name: "东方财富涨停/跌停/炸板池", status: "success", detail: `涨停 ${up.length} / 跌停 ${down.length} / 炸板 ${broken.length}` });
    providerStatus.push({ name: "东方财富概念/行业", status: concepts.length || industries.length ? "partial" : "failed", detail: `热门概念 ${concepts.length} 个 / 行业 ${industries.length} 个；仅按需扩展强势板块` });
    providerStatus.push({ name: "同花顺", status: "not_connected", detail: "本次不自动抓取；待确认稳定公开接口或正式授权" });
    providerStatus.push({ name: "通达信", status: "not_connected", detail: "可后续增加本地自选股/板块 CSV 导入，不连接未知行情服务器" });
    providerStatus.push({ name: "韭研公社 / 开盘啦", status: "manual_or_authorized", detail: "暂不绕过登录、验证码或付费权限；可人工录入研究证据" });
    return json({
      ok: true, status: "on_demand_live", schema_version: "0.3",
      meta: {
        trade_date: isoDate(tradeDate), updated_at: updated, timezone: "UTC timestamp; trade date Asia/Shanghai",
        quote_source: "东方财富公开行情接口（按需查询）", data_mode: "on_demand",
        quote_rows: quoteRows.length, history_sessions: 0, history_ready_for_60d: false,
        warnings, disclaimer: "公开网页行情可能延迟、限流或变更；不属于授权实时行情服务，不保证连续可用或再分发权。",
      },
      market, default_leader: defaultLeader, leaders, limit_up: up.slice(0, 100),
      limit_down: down.slice(0, 100), broken_board: broken.slice(0, 100),
      concepts, industries, ths_crosscheck: [], stocks: quoteRows,
      manual_relations: [], sources: providerStatus, provider_status: providerStatus,
    });
  } catch (error) {
    return json({ ok: false, error: `按需行情查询失败：${String(error?.message || error)}。请稍后再试；不要连续快速刷新。` }, 502);
  }
}

export async function onRequestPost({ request }) {
  // Optional POST handler for compatibility with browser/API clients.
  return onRequestGet();
}
