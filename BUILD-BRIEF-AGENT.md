# 构建任务：把库存站点改成"agent 友好"

## 背景与目标

这个静态站（index.html / app.js / style.css / data/parts.json，部署在 Vercel）**主要使用者是 EDA agent**，
不是人。agent 要看的是：**能直接 HTTP 拿到结构化数据、能按条件筛选、字段语义清楚**。

用户明确说：顶部「元件种类 / 总数量 / 已用数量 / 总成本」四个汇总数字**没有意义，去掉**。

## 硬约束

- 不改 `data/parts.json` 的内容和 schema
- 零构建（不要 package.json 里的打包器、不要 next/vite）；`api/*.js` 用 Vercel 原生 Serverless Function（Node 运行时）
- 不引入第三方依赖（Node 内置模块即可）
- 不要 CDN
- 改完必须本地跑通验证，并给出验证输出

## 要做的事

### 1) 去掉首页的汇总统计

- `index.html` 里 `<section class="summary">` 整块删除
- `app.js` 里对应的 `renderSummary()` 与 `els.kinds/kindsSub/qty/qtySub/used/usedSub/cost` 清理掉
- `style.css` 里只属于 `.summary/.stat` 的样式删掉（别删到别的）
- 保留「数据更新于 …」

### 2) 新增 `/api/parts`（Vercel Serverless Function：`api/parts.js`）

GET 参数（都可选）：

| 参数 | 说明 |
|---|---|
| `q` | 全文搜索：name / mpn / lcsc / package / brand / notes（不区分大小写） |
| `category` | 精确匹配分类（如 `电阻`、`MCU`） |
| `package` | 精确匹配封装（如 `0603`、`QFN-16`） |
| `in_stock=1` | 只返回 可用量>0 的（可用量 = qty - used） |
| `has_location=1` | 只返回 location 非空的 |
| `limit` | 默认 50，最大 200 |
| `offset` | 默认 0 |
| `fields=lean` | 默认返回精简字段；`fields=full` 返回全部字段 |

响应（`Content-Type: application/json; charset=utf-8`）：

```json
{"count": 12, "total": 12, "offset": 0, "limit": 50, "parts": [ ... ]}
```

- `lean` 字段：`id, lcsc, mpn, name, package, category, qty, used, avail, location, brand`
- `full` 字段：原样返回 parts.json 里的对象
- 排序：`category` 升序 → `name` 升序（稳定）
- 无匹配：200 + `count:0, parts:[]`
- 非法参数（如 `limit=abc`、超过 200）：用安全默认值，不报 500
- `Cache-Control: public, max-age=0, s-maxage=60`

### 3) 新增 `/api/parts/[id].js`（按 id 取单条）

`/api/parts/P0001` → 返回 `{"part": {...}}`（full）；不存在返回 404 `{"error":"not found"}`。
（Vercel 的 `api/parts/[id].js` 动态路由，与 `api/parts.js` 可共存；注意 `api/parts.js` 处理 `/api/parts`，`api/parts/[id].js` 处理 `/api/parts/<id>`）

### 4) 给 agent 的说明文件：`/llms.txt` 与 `/AGENTS.md`

根目录放 `llms.txt`（纯文本，面向 LLM/agent）写清楚：

- 这是什么：个人电子元件库存，静态站点 + JSON API
- 端点清单与示例（curl）：
  - `GET /api/parts?q=0603&in_stock=1`
  - `GET /api/parts?category=MCU&fields=full`
  - `GET /api/parts/P0001`
  - `GET /data/parts.json`（全量原始数据）
- 字段字典（每个字段含义、单位、示例值），特别是 `qty`（购入数量）、`used`（已用）、`avail = qty - used`、`location`（空=未分配）、`package`、`mpn`、`lcsc`
- 数据更新频率（跟着 git push 更新）与 `updated_at`
- 注意：价格字段是历史实付，可能为 0/空

`AGENTS.md` 给仓库的编码 agent 看：仓库结构、改数据只改 `data/parts.json`、改完 push 即部署。

### 5) 页面本身

- 首页保留搜索/筛选/排序/展开/复制 LCSC，交互不变（因为去掉 summary 后不能报错）
- 在页脚加一行小字：机器可读接口 `/api/parts`、`/data/parts.json`（方便人/agent 发现）

### 6) README.md

补一段「Agent 接口」用法。

## 本地验证（必须真实执行并贴输出）

1. `node --check app.js` 与 `node --check api/parts.js`、`node --check api/parts/[id].js`
2. 写一个临时测试脚本（放 /tmp）直接 require/import `api/parts.js` 的 handler，构造 mock req/res 测试：
   - 无参数 → count=19
   - `q=0603` → 命中 10 条（0603 封装 10 条：7 电阻 + 3 电容）
   - `category=MCU` → 2 条
   - `in_stock=1` 与 `in_stock=0`（应过滤掉 avail=0 的）
   - `limit=abc` 不崩、`limit=999` 被夹到 200
   - `fields=full` 有 `order_no`
   - 单条接口 `P0001` 命中、`P9999` 404
3. `python3 -m http.server` 只能测静态文件，API 需用 node 测试；在报告里说明

## 部署注意（Vercel）

Serverless Function 在 Vercel 上不一定会把 `data/parts.json` 打进函数包。请：
- 用 `fs.readFileSync(path.join(process.cwd(),'data/parts.json'))` 读取
- 加一个 `vercel.json`，用 `functions` 的 `includeFiles` 把 `data/parts.json` 包含进 `api/**` 的函数包
- 在报告里说明你的 vercel.json 怎么写的

## 交付

文件清单 + 验证输出 + 未完成项（如有）
