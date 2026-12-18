# 潜风雷达：龙头属性发散选股网站原型

## 当前版本
- 响应式中文网站界面：市场总览、潜风股榜单、龙头属性图谱、策略回测、数据源设置。
- 前端交互：页面切换、候选股筛选排序、单股关系详情、手工添加关系、CSV 导出。
- FastAPI 后端：健康检查、数据源状态、关系库增删查询、扫描接口占位。
- Docker / Render 部署配置。

**重要：当前页面使用虚构演示数据，不能用于真实证券决策。** 后端默认 `DATA_MODE=demo`。`DATA_MODE=live` 在没有授权数据提供方时会 fail closed，不会把空数据冒充真实结果。

## 本地运行

Windows：双击 `run_windows.bat`，浏览器访问 `http://127.0.0.1:8000`。

macOS / Linux：

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
DATA_MODE=demo uvicorn app.main:app --host 0.0.0.0 --port 8000
```

## 当前技术边界

1. 东方财富：网页行情端点可用于开发验证，但不是等同于稳定、开放、可再分发的正式 API。公开上线和长期服务应确认东方财富 Choice API 的授权范围；若通过 AKShare 等封装访问网页数据，需接受限流、字段变化和服务不稳定风险。
2. 同花顺：预留官方 iFinD 数据接口适配位置，需正式账号、接口权限和合同许可。
3. 开盘啦、韭研公社：当前未配置或验证可供第三方长期使用的公开开发者 API。不得绕过登录、验证码、付费墙、访问频率限制或复制受限内容。应使用平台许可的数据接口、用户授权导出文件或人工录入的研究关系。
4. 新浪 / 腾讯：可以作为字段交叉验证或备用行情源，但上线前必须对齐复权口径、市场覆盖、延迟和数据授权。
5. 历史回测：必须保存每日概念成分、龙头识别结果、关系证据的时间快照。不能使用今天的概念成分回填历史，也不能只用当前仍上市的股票进行历史测试。
6. 股票范围：产品设计目标为沪深京 A 股。接入真实数据后必须校验北交所覆盖、ST 规则、不同板块涨跌幅限制、停牌与退市状态。

## 真实数据适配的下一步

建议先确定一种可获授权的主数据源（Choice / iFinD / 其他合规数据服务），再实现统一接口：
- `get_market_snapshot(trade_date)`
- `get_daily_bars(symbols, start, end, adj)`
- `get_limit_up_pool(trade_date)`
- `get_limit_down_pool(trade_date)`
- `get_concept_members(trade_date)`
- `get_stock_profile(symbol, asof_date)`
- `get_announcement_and_news(asof_time)`

各源返回统一字段并写入 SQLite / PostgreSQL，保存 `provider`, `asof_time`, `published_at`, `effective_from`, `effective_to`。再由扫描引擎输出 top 30。

## 部署

### Docker

```bash
docker build -t longtou-radar .
docker run --rm -p 8000:8000 -e DATA_MODE=demo longtou-radar
```

### Render

将项目推送到用户自己的 Git 仓库，在 Render 选择 Blueprint 并导入 `render.yaml`。完成部署后会生成网站 URL。生产数据源凭证通过 Render 环境变量配置，不要写入源代码。

## API

- `GET /api/health`
- `GET /api/providers`
- `GET /api/relations?leader_code=...`
- `POST /api/relations`
- `POST /api/scan`（当前只有 demo 占位；live 模式未配置授权源时返回 503）
- `GET /api/export/relations`
