const QUOTE_HOSTS = [
  "push2.eastmoney.com",
  "82.push2.eastmoney.com",
  "push2delay.eastmoney.com",
  "push2test.eastmoney.com",
];
const UT = "bd1d9ddb04089700cf9c27f6f7426281";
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
function rows(v) {
  if (Array.isArray(v)) return v;
  if (v && typeof v === "object") return Object.values(v);
  return [];
}
function code6(v) {
  return String(v ?? "").replace(/\D/g, "").slice(-6).padStart(6, "0");
}
function marketId(code) {
  return /^(6|5|9)/.test(code) ? 1 : 0;
}
function number(v) {
  if (v === null || v === undefined || v === "" || v === "-") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function parseJson(text) {
  const s = String(text || "").trim();
  const a = s.indexOf("{");
  const b = s.lastIndexOf("}");
  if (a < 0 || b < a) throw new Error("上游响应不是有效 JSON");
  return JSON.parse(s.slice(a, b + 1));
}
async function fetchJson(url, timeout = 9000) {
  const res = await fetch(url, {
    headers: HEADERS,
    signal: AbortSignal.timeout(timeout),
    cf: { cacheTtl: 30, cacheEverything: true },
  });
  if (!res.ok) throw new Error(`${new URL(url).hostname} HTTP ${res.status}`);
  return parseJson(await res.text());
}
function eastmoneyUrl(host, path, params) {
  const u = new URL(`https://${host}${path}`);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
  return u.toString();
}
async function fetchQuoteApi(path, params) {
  const errors = [];
  for (const host of QUOTE_HOSTS) {
    try {
      const data = await fetchJson(eastmoneyUrl(host, path, params));
      if (data && (data.data || data.rc === 0)) return data;
      throw new Error(`${host} 返回空数据`);
    } catch (e) {
      errors.push(String(e?.message || e));
    }
  }
  throw new Error(errors.join("；"));
}
function secuCode(code) {
  if (/^(4|8|92)/.test(code)) return `${code}.BJ`;
  return `${code}.${marketId(code) ? "SH" : "SZ"}`;
}
async function getBasicQuote(code) {
  const data = await fetchQuoteApi("/api/qt/stock/get", {
    secid: `${marketId(code)}.${code}`,
    fltt: "2", invt: "2", ut: UT,
    fields: "f43,f57,f58,f84,f85,f116,f117,f127,f189",
  });
  const d = data?.data || {};
  return {
    code: code6(d.f57 || code),
    name: String(d.f58 || ""),
    industry: String(d.f127 || ""),
    total_shares: number(d.f84),
    float_shares: number(d.f85),
    market_cap: number(d.f116),
    float_cap: number(d.f117),
    listing_date: d.f189 ? String(d.f189) : "",
  };
}
async function getSlistBoards(code) {
  const data = await fetchQuoteApi("/api/qt/slist/get", {
    secid: `${marketId(code)}.${code}`,
    spt: "3", pi: "0", pz: "200", po: "1", fid: "f3",
    fltt: "2", invt: "2", ut: UT,
    fields: "f12,f14,f3,f128",
  });
  return rows(data?.data?.diff).map(x => ({
    code: String(x.f12 || ""),
    name: String(x.f14 || ""),
    pct: number(x.f3),
    leader_stock: String(x.f128 || ""),
  })).filter(x => x.code && x.name && /^BK/.test(x.code));
}
async function getF10(code) {
  const params = {
    reportName: "RPT_F10_BASIC_ORGINFO",
    columns: "ALL",
    filter: `(SECUCODE=\"${secuCode(code)}\")`,
    pageNumber: "1",
    pageSize: "1",
    source: "HSF10",
    client: "PC",
  };
  const hosts = [
    "https://datacenter.eastmoney.com/securities/api/data/v1/get",
    "https://datacenter-web.eastmoney.com/api/data/v1/get",
  ];
  const errors = [];
  for (const base of hosts) {
    try {
      const u = new URL(base);
      for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
      const data = await fetchJson(u.toString(), 7000);
      const result = data?.result?.data ?? data?.data?.result?.data ?? data?.data ?? [];
      const record = rows(result)[0] || {};
      if (Object.keys(record).length) return record;
      errors.push(`${new URL(base).hostname} 未返回公司资料`);
    } catch (e) {
      errors.push(String(e?.message || e));
    }
  }
  return { _warning: errors.join("；") };
}
async function getBoardMembers(board) {
  const data = await fetchQuoteApi("/api/qt/clist/get", {
    pn: "1", pz: "250", po: "1", np: "1", fid: "f3",
    fltt: "2", invt: "2", ut: UT,
    fs: `b:${board.code}`,
    fields: "f2,f3,f6,f8,f10,f12,f13,f14",
  });
  return rows(data?.data?.diff).map(x => ({
    code: code6(x.f12), name: String(x.f14 || ""),
    price: number(x.f2), pct: number(x.f3), amount: number(x.f6),
    turnover: number(x.f8), volume_ratio: number(x.f10), market_id: number(x.f13),
  })).filter(x => x.code && x.name && !/^(ST|\*ST)/i.test(x.name));
}
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const i = cursor++;
      if (i >= items.length) return;
      try { out[i] = await fn(items[i], i); }
      catch (e) { out[i] = { error: String(e?.message || e) }; }
    }
  });
  await Promise.all(workers);
  return out;
}
const REGION_WORDS = [
  "北京", "天津", "河北", "山西", "内蒙古", "辽宁", "吉林", "黑龙江", "上海", "江苏", "浙江", "安徽", "福建", "江西", "山东", "河南", "湖北", "湖南", "广东", "广西", "海南", "重庆", "四川", "贵州", "云南", "西藏", "陕西", "甘肃", "青海", "宁夏", "新疆", "深圳", "厦门", "宁波", "青岛", "大连", "苏州", "西安", "成都", "杭州", "广州", "珠海", "武汉", "南京", "济南", "郑州", "合肥", "长沙", "昆明", "福州", "南宁", "乌鲁木齐",
];
const NOISE_BOARD = /昨日涨停|昨日连板|龙虎榜|融资融券|转融通|沪股通|深股通|HS300|中证\d|上证\d|深证\d|百元股|大盘股|中盘股|小盘股|基金重仓|机构重仓|指数|ETF|股东增持|股东减持|破净股|新股与次新股/;
function boardType(board, industry) {
  const name = board.name;
  if (REGION_WORDS.some(x => name.includes(x)) && /(板块|地区|区域)/.test(name)) return "地域关联";
  if (industry && (name === industry || name.includes(industry) || industry.includes(name))) return "行业关联";
  return "概念关联";
}
function pickText(record, ...keys) {
  for (const key of keys) {
    const v = record?.[key];
    if (typeof v === "string" && v.trim() && v !== "-") return v.trim();
  }
  return "";
}
function seedProfile(code) {
  if (code === "000721") {
    return {
      province: "陕西省", city: "西安市",
      reg_place: "西安市曲江新区西影路508号西影大厦7层",
      main_business: "餐饮服务及食品加工与销售",
      business_keywords: ["餐饮", "食品加工", "食品销售", "老字号", "预制菜", "旅游酒店"],
      evidence: "西安饮食2025年年度报告及2026年半年度报告公开披露",
      evidence_url: "https://money.finance.sina.com.cn/corp/view/vCB_AllBulletinDetail.php?id=12507067&stockid=000721",
    };
  }
  return null;
}
function deriveKeywords(text) {
  const dictionary = [
    "餐饮", "食品", "食品加工", "食品销售", "预制菜", "老字号", "旅游", "文旅", "酒店", "零售", "免税", "白酒", "啤酒", "乳业", "饮料", "机器人", "人工智能", "半导体", "芯片", "算力", "数据中心", "光模块", "通信", "5G", "光伏", "储能", "电池", "新能源", "汽车", "智能驾驶", "低空经济", "商业航天", "卫星", "军工", "医药", "创新药", "医疗器械", "化工", "有色", "黄金", "煤炭", "电力", "电网", "水利", "环保", "农业", "养殖", "物流", "航运", "游戏", "传媒", "跨境电商", "家电", "消费电子",
  ];
  return dictionary.filter(k => text.includes(k)).slice(0, 12);
}
function buildProfile(code, quote, f10) {
  const seed = seedProfile(code) || {};
  const fullName = pickText(f10, "ORG_NAME", "ORG_NAME_ABBR", "SECURITY_NAME_ABBR") || quote.name;
  const industry = pickText(f10, "BELONG_INDUSTRY", "INDUSTRY", "INDUSTRY_EM2016") || quote.industry || "";
  const regPlace = pickText(f10, "REG_PLACE", "REG_ADDRESS", "REGISTER_ADDRESS", "ADDRESS") || seed.reg_place || "";
  const mainBusiness = pickText(f10, "MAIN_BUSINESS", "BUSINESS_SCOPE", "ORG_PROFILE", "MAIN_BUSINESS_SCOPE") || seed.main_business || "";
  const profileText = [
    mainBusiness,
    pickText(f10, "ORG_PROFILE", "COMPANY_PROFILE", "ORG_DESC"),
    pickText(f10, "BUSINESS_SCOPE", "SCOPE", "BUSINESS_DESCRIPTION"),
  ].filter(Boolean).join("；");
  const province = seed.province || REGION_WORDS.find(x => regPlace.includes(x) && x.length >= 2) || "";
  const city = seed.city || (province ? REGION_WORDS.find(x => regPlace.includes(x) && x !== province && x.length >= 2) || "" : "");
  const businessKeywords = [...new Set([...(seed.business_keywords || []), ...deriveKeywords(profileText)])].slice(0, 12);
  return {
    code, name: quote.name || fullName, full_name: fullName,
    industry, province, city, reg_place: regPlace,
    main_business: mainBusiness,
    business_keywords: businessKeywords,
    profile_excerpt: pickText(f10, "ORG_PROFILE", "COMPANY_PROFILE", "ORG_DESC"),
    evidence: seed.evidence || (Object.keys(f10 || {}).length && !f10._warning ? "东方财富F10公司资料" : "公司资料接口未完整返回，需人工核验"),
    evidence_url: seed.evidence_url || "",
    f10_available: Boolean(Object.keys(f10 || {}).length && !f10._warning),
    warning: f10?._warning || "",
  };
}
async function handle(codeInput, fallbackName = "") {
  const code = code6(codeInput);
  if (!/^\d{6}$/.test(code)) return json({ ok: false, error: "请传入6位A股代码" }, 400);
  const warnings = [];
  try {
    let quote;
    try { quote = await getBasicQuote(code); }
    catch (e) {
      quote = { code, name: String(fallbackName || ""), industry: "" };
      warnings.push(`个股基础行情暂不可用：${String(e?.message || e)}`);
    }
    if (!quote.name && !fallbackName) return json({ ok: false, error: "未找到该股票，请核对代码" }, 404);
    if (!quote.name) quote.name = String(fallbackName || code);
    const f10 = await getF10(code);
    const profile = buildProfile(code, quote, f10);
    if (profile.warning) warnings.push(`F10公司资料暂不可用：${profile.warning}`);
    let allBoards = [];
    try { allBoards = await getSlistBoards(code); }
    catch (e) { warnings.push(`个股所属板块列表暂不可用：${String(e?.message || e)}`); }
    if (!allBoards.length) warnings.push("个股所属板块列表暂不可用；仍返回公司基础资料。");
    const filteredBoards = allBoards.filter(b => !NOISE_BOARD.test(b.name)).map(b => ({
      ...b, type: boardType(b, profile.industry),
    }));
    // A leader's direct board membership is the strongest relation evidence available in this public feed.
    // To control upstream load, expand no more than 14 boards in one user-initiated scan.
    const selectedBoards = filteredBoards.slice(0, 14);
    const memberResults = await mapLimit(selectedBoards, 3, getBoardMembers);
    const candidateMap = new Map();
    const boards = selectedBoards.map((b, i) => {
      const members = Array.isArray(memberResults[i]) ? memberResults[i] : [];
      if (memberResults[i]?.error) warnings.push(`${b.name}成分暂不可用：${memberResults[i].error}`);
      for (const member of members) {
        if (member.code === code) continue;
        let item = candidateMap.get(member.code);
        if (!item) {
          item = { ...member, types: [], reasons: [], sources: [], board_names: [] };
          candidateMap.set(member.code, item);
        }
        if (!item.types.includes(b.type)) item.types.push(b.type);
        item.reasons.push(`共同所属${b.type.replace("关联", "板块")}：${b.name}`);
        item.sources.push("东方财富个股所属板块及板块成分");
        item.board_names.push(b.name);
      }
      return { ...b, member_count: members.length, members: members.slice(0, 80) };
    });
    const conceptBoards = boards.filter(b => b.type === "概念关联");
    const industryBoards = boards.filter(b => b.type === "行业关联");
    const regionBoards = boards.filter(b => b.type === "地域关联");
    return json({
      ok: true,
      code,
      profile,
      board_count: allBoards.length,
      expanded_board_count: boards.length,
      boards,
      attributes: {
        region: regionBoards.map(x => x.name),
        industry: industryBoards.map(x => x.name),
        concepts: conceptBoards.map(x => x.name),
        secondary: conceptBoards.map(x => x.name),
        name_keywords: [profile.name.slice(0, 2), profile.name.slice(-2)].filter((x, i, a) => x && x.length === 2 && a.indexOf(x) === i),
        business_keywords: profile.business_keywords,
        industrial_chain: [],
      },
      candidates: [...candidateMap.values()].slice(0, 700),
      warnings,
      meta: { source: "东方财富公开行情/个股所属板块/F10资料", updated_at: new Date().toISOString(), on_demand: true },
      relationship_note: "概念、行业、地域关系来自个股所属板块；业务关键词仅用于寻找线索；供应商/客户及产业链关系必须有公告、年报等证据，不自动臆造。",
    });
  } catch (error) {
    return json({ ok: false, error: `龙头属性挖掘失败：${String(error?.message || error)}` }, 502);
  }
}

export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  return handle(url.searchParams.get("code") || "", url.searchParams.get("name") || "");
}
export async function onRequestPost({ request }) {
  try {
    const body = await request.json();
    return handle(body?.code || "", body?.name || "");
  } catch {
    return json({ ok: false, error: "请求内容不是有效 JSON" }, 400);
  }
}
