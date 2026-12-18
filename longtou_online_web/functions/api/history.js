const BASE = "https://push2his.eastmoney.com/api/qt/stock/kline/get";
const HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36",
  "Referer": "https://quote.eastmoney.com/",
  "Accept": "application/json,text/plain,*/*",
};
function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
}
function code6(v) { return String(v ?? "").replace(/\D/g, "").slice(-6).padStart(6, "0"); }
function num(v) { if (v === null || v === undefined || v === "-" || v === "") return null; const n = Number(v); return Number.isFinite(n) ? n : null; }
function secidFor(stock) {
  const code = code6(stock.code);
  const market = Number.isFinite(Number(stock.market_id)) ? Number(stock.market_id) : (/^(6|9|5)/.test(code) ? 1 : 0);
  return `${market}.${code}`;
}
function metrics(klines) {
  const rows = klines.map(line => String(line).split(",")).filter(x => x.length >= 5).map(x => ({
    date: x[0], open: num(x[1]), close: num(x[2]), high: num(x[3]), low: num(x[4]),
    pct: num(x[8]), amount: num(x[6]), volume: num(x[5]),
  })).filter(x => x.close !== null && x.close > 0).slice(-60);
  const result = { history_days: rows.length, gain5: null, gain20: null, pos60: null, drawdown20: null, volume_ratio_5d: null };
  if (rows.length >= 6) {
    result.gain5 = Number(((rows.at(-1).close / rows.at(-6).close - 1) * 100).toFixed(2));
    const priorVolumes = rows.slice(-6, -1).map(x => x.volume).filter(x => x !== null && x > 0);
    const currentVolume = rows.at(-1).volume;
    if (currentVolume !== null && priorVolumes.length) {
      const avg = priorVolumes.reduce((a, b) => a + b, 0) / priorVolumes.length;
      if (avg > 0) result.volume_ratio_5d = Number((currentVolume / avg).toFixed(2));
    }
  }
  if (rows.length >= 21) result.gain20 = Number(((rows.at(-1).close / rows.at(-21).close - 1) * 100).toFixed(2));
  if (rows.length >= 60) {
    const last = rows.slice(-60);
    const hi = Math.max(...last.map(x => x.high ?? x.close));
    const lo = Math.min(...last.map(x => x.low ?? x.close));
    result.pos60 = hi > lo ? Number(((last.at(-1).close - lo) / (hi - lo) * 100).toFixed(2)) : 50;
  }
  if (rows.length >= 20) {
    let peak = rows.at(-20).close, dd = 0;
    for (const row of rows.slice(-20)) {
      peak = Math.max(peak, row.close);
      if (peak > 0) dd = Math.max(dd, (peak - row.close) / peak * 100);
    }
    result.drawdown20 = Number(dd.toFixed(2));
  }
  return result;
}
async function fetchHistory(stock) {
  const u = new URL(BASE);
  const now = new Date();
  const end = new Date(now.getTime() + 86400000).toISOString().slice(0, 10).replaceAll("-", "");
  const beg = `${now.getUTCFullYear() - 1}0101`;
  Object.entries({
    secid: secidFor(stock), fields1: "f1,f2,f3,f4,f5,f6",
    fields2: "f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61",
    klt: "101", fqt: "1", beg, end, lmt: "60",
  }).forEach(([k, v]) => u.searchParams.set(k, v));
  const res = await fetch(u.toString(), { headers: HEADERS, signal: AbortSignal.timeout(8000), cf: { cacheTtl: 30, cacheEverything: true } });
  if (!res.ok) throw new Error(`历史行情 HTTP ${res.status}`);
  const payload = await res.json();
  return metrics(payload?.data?.klines || []);
}
export async function onRequestPost({ request }) {
  try {
    const body = await request.json();
    const stocks = Array.isArray(body?.stocks) ? body.stocks : [];
    if (!stocks.length) return json({ ok: true, items: {} });
    if (stocks.length > 12) return json({ ok: false, error: "单次最多查询12只候选股历史数据" }, 400);
    const items = {};
    const errors = [];
    // Avoid bursts to the public upstream. History is loaded only after the user picks a leader.
    for (let i = 0; i < stocks.length; i += 3) {
      const batch = stocks.slice(i, i + 3);
      const results = await Promise.all(batch.map(async stock => {
        const code = code6(stock.code);
        try { return [code, await fetchHistory({ ...stock, code })]; }
        catch (e) { errors.push(`${code}: ${String(e?.message || e)}`); return [code, null]; }
      }));
      for (const [code, value] of results) if (value) items[code] = value;
    }
    return json({ ok: true, items, errors, source: "东方财富日K公开接口", requested: stocks.length, returned: Object.keys(items).length });
  } catch (error) {
    return json({ ok: false, error: `历史K线获取失败：${String(error?.message || error)}` }, 502);
  }
}
