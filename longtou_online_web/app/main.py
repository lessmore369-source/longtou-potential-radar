from __future__ import annotations
import csv, os, io
from datetime import date, datetime
from pathlib import Path
from typing import Any
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

ROOT = Path(__file__).resolve().parents[1]
STATIC = Path(__file__).resolve().parent / "static"
RELATIONS = ROOT / "data" / "manual_relations.csv"
RELATIONS.parent.mkdir(parents=True, exist_ok=True)

app = FastAPI(title="潜风雷达 API", version="1.0.0", description="龙头对标—属性发散—潜风股研究系统")
app.mount("/static", StaticFiles(directory=str(STATIC)), name="static")

class RelationIn(BaseModel):
    leader_code: str = Field(min_length=1, max_length=16)
    stock_code: str = Field(min_length=1, max_length=16)
    stock_name: str = Field(min_length=1, max_length=40)
    relation_type: str
    evidence: str = Field(min_length=1, max_length=500)
    source_url: str = ""
    valid_from: str = ""
    valid_to: str = ""

class ScanIn(BaseModel):
    trade_date: str = ""
    leader_code: str = ""
    leader_name: str = ""
    leader_role: str = "题材核心"
    market_scope: str = "全部A股（含北交所）"
    top_n: int = Field(default=30, ge=1, le=100)

@app.get("/")
def index():
    return FileResponse(STATIC / "index.html")

@app.get("/api/health")
def health():
    mode = os.getenv("DATA_MODE", "demo").lower()
    return {"ok": True, "app": "潜风雷达", "version": app.version, "mode": mode,
            "timestamp": datetime.now().isoformat(timespec="seconds"),
            "note": "demo 模式不提供真实行情；生产数据源需按授权接入。"}

@app.get("/api/providers")
def providers():
    return {
      "mode": os.getenv("DATA_MODE", "demo"),
      "providers": [
        {"name":"东方财富 / AKShare adapter","type":"market_data","status":"prototype_optional","official_api":"Choice API is the authorized production route"},
        {"name":"同花顺 iFinD","type":"market_data","status":"requires_license"},
        {"name":"开盘啦","type":"sentiment_research","status":"requires_confirmed_authorized_api_or_import"},
        {"name":"韭研公社","type":"research_content","status":"requires_permission_or_manual_import"},
        {"name":"新浪 / 腾讯","type":"backup_quotes","status":"adapter_placeholder"}
      ]
    }

@app.get("/api/relations")
def get_relations(leader_code: str | None = None):
    if not RELATIONS.exists(): return {"items": []}
    with RELATIONS.open("r", encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))
    if leader_code: rows = [r for r in rows if r.get("leader_code") == leader_code]
    return {"items": rows}

@app.post("/api/relations")
def add_relation(item: RelationIn):
    exists = RELATIONS.exists()
    fields = ["leader_code","stock_code","stock_name","relation_type","evidence","source_url","valid_from","valid_to","created_at"]
    with RELATIONS.open("a", encoding="utf-8-sig", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fields)
        if not exists or RELATIONS.stat().st_size == 0: writer.writeheader()
        writer.writerow({**item.model_dump(), "created_at": datetime.now().isoformat(timespec="seconds")})
    return {"ok": True, "message": "关系已保存，默认待人工核验。"}

@app.post("/api/scan")
def scan(req: ScanIn):
    trade_date = req.trade_date or date.today().isoformat()
    mode = os.getenv("DATA_MODE", "demo").lower()
    if mode != "live":
        return {"ok": True, "mode": "demo", "trade_date": trade_date,
                "leader_code": req.leader_code, "leader_name": req.leader_name,
                "candidate_count": 0, "items": [],
                "warning": "当前为演示环境。接入获授权行情和历史概念快照后才能生成真实候选股。"}
    # Deliberately fail closed until a licensed provider is configured.
    raise HTTPException(status_code=503, detail="DATA_MODE=live 已设置，但尚未配置可用且获授权的数据提供方。请勿把非公开网页端点作为生产数据服务。")

@app.get("/api/export/relations")
def export_relations():
    if not RELATIONS.exists():
        raise HTTPException(status_code=404, detail="暂无关系数据")
    return FileResponse(RELATIONS, media_type="text/csv", filename="manual_relations.csv")
