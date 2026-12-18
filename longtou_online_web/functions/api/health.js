export function onRequestGet() {
  return new Response(JSON.stringify({ ok: true, app: "潜风雷达", mode: "on-demand", scheduled_jobs: false, message: "数据仅在用户打开页面或主动刷新时请求。" }), {
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}
