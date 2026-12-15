# 任务：元件库存站点 全功能审核 + 优化改进

## 背景

仓库 `/opt/claw/workspace/parts-inventory/`，部署在 Vercel（静态站点 + 两个 Node Serverless Function）。
主要使用者是 **EDA agent**（通过 HTTP 读 JSON），次要使用者是人（手机浏览器）。
已有文件：`index.html`、`app.js`、`style.css`、`api/parts.js`、`api/parts/[id].js`、`data/parts.json`、
`llms.txt`、`AGENTS.md`、`README.md`、`vercel.json`。

用户反馈：`curl /llm.txt` 返回 404（实际文件叫 `llms.txt`）。需要一次**全功能审核 + 优化改进**。

## 硬约束

- 不改 `data/parts.json` 的现有数据（19 条元件的字段内容保持；schema 不变）
- 零依赖、零构建（不要引入 npm 包/打包器/CDN）
- 不要删除 `llms.txt`、`api/*`、`vercel.json`
- **只改本目录下的文件**
- 改完必须本地真实验证并贴输出

## 一、审核范围（先审后改，产出 `AUDIT.md`）

逐项检查并记录「问题 / 严重性 / 是否已修」：

### A. 路由与可达性
1. `/llm.txt` 404 → 用 `vercel.json` 加 rewrite（`/llm.txt` → `/llms.txt`），也考虑 `/llms.txt` 是标准路径
2. 未知路径（如 `/foo`）返回什么？是否有合理 404
3. 尾部斜杠 `/api/parts/` 会怎样？（可能被路由到 `[id]` 且 id 为空 → 应该返回 404 或全部列表，确认行为合理）
4. `/api/parts/P0001?fields=lean` 单条接口是否无视多余参数（合理即可）
5. 静态资源缓存头/ Content-Type（`.txt`、`.json`、`.css`、`.js`）是否正确

### B. API 行为边界（`api/parts.js`）
1. `q` 含中文/空格/特殊字符/URL 编码（如 `q=%E7%94%B5%E9%98%BB`、`q=0603+10k`）是否正确
2. `q` 大小写、多词 AND 逻辑、空 `q=`、只有空格
3. `category`/`package` 带空格、大小写敏感（`category=电阻`）
4. `in_stock`/`has_location` 传 `0`/`false`/`true`/乱值
5. `limit`/`offset`：`0`、负、浮点、超大、非数字；`offset` 超过 total
6. `fields` 未知值；`full` 与 `lean` 数据是否完全一致（除 `avail`）
7. 方法：POST/PUT/DELETE 是否 405 + Allow 头；HEAD 是否正常
8. 响应头：`Content-Type`、`Cache-Control`、是否缺 `Access-Control-Allow-Origin`（agent 跨域读取可能需要，评估要不要加 `*`）
9. 数据文件缺失/坏 JSON 时的 500 是否优雅（不泄露路径/堆栈）

### C. 单条接口（`api/parts/[id].js`）
1. id URL 编码、大小写（`p0001` 要不要兼容？——建议精确匹配，文档写清）
2. 数组/重复 id、无 id（`/api/parts/` 情况见 A3）

### D. 文档一致性
1. `llms.txt` 示例里 `count:12` 等数字与实际（19）不符
2. `llms.txt` / `README.md` / `AGENTS.md` 里所有端点、参数、字段与实际实现逐条核对
3. 字段说明是否完整（`used` 含义、`avail`、`location` 空串、`order_no`、日期格式）
4. 是否方便 agent 发现：首页页脚链接、`robots.txt`、`sitemap` 评估

### E. 前端（index.html / app.js / style.css）
1. 去掉汇总统计后有没有残留死代码/无引用 DOM/样式
2. 搜索筛选是否仍正常（尤其分类 chips 现在有 9 类）
3. 无障碍/移动端明显问题（最少：`lang` 属性、按钮可点区域、表格可读性）

## 二、优化改进（在审核后直接做）

按优先级修 P0/P1，并补：

1. `vercel.json` 加 `/llm.txt` → `/llms.txt` rewrite；如果有友好做法让 `/api/parts` 与 `/api/parts/` 都合理
2. 补 `robots.txt`（允许抓取，`Sitemap:` 可省，写一句指向 `/llms.txt`——给 agent 发现用）
3. API 响应补 `Access-Control-Allow-Origin: *`（只读公开数据，方便 agent 跨域拉），并处理 `OPTIONS`（204）
4. `405` 响应加 `Allow: GET, HEAD, OPTIONS`
5. 修文档里的过时数字/描述
6. 在 `llms.txt` 顶部加一段「快速开始（给 agent 的 3 步）」：发现 `/llms.txt` → 调 `/api/parts?q=...` → 需要完整字段用 `fields=full`
7. 新增 `scripts/test_api.mjs`（Node 内置，不引依赖）：本地 mock req/res 跑一份断言清单，可重复执行（至少覆盖 B 组和 C 组的用例）

## 三、验证（必须真实执行并贴输出）

- `node --check` 所有 js
- 运行 `scripts/test_api.mjs`，显示全部通过
- `python3 -m json.tool data/parts.json > /dev/null`
- 检查 `git status --short` / `git diff --stat`

## 四、交付

1. `AUDIT.md`（问题清单 + 修复状态）
2. 改动文件列表与 diff 摘要
3. 验证输出
4. 未完成/建议后续项（如有）
