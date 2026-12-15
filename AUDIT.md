# 元件库存站点 · 全功能审核清单（AUDIT）

审核日期：2026-12-15
审核范围：路由与可达性、两个 API 的边界行为、文档一致性、前端交互 / 无障碍 / 死代码。

状态说明：`已修` = 本次已修改并验证；`已核查` = 行为合理，仅补充测试 / 文档；`保留` = 评估后有意保留现状。

## 问题清单

### A. 路由与可达性

| 编号 | 问题 | 严重性 | 处理 | 状态 |
| --- | --- | --- | --- | --- |
| A1 | `/llm.txt` 返回 404（实际文件为 `/llms.txt`） | P1 | 在 `vercel.json` 增加 rewrite：`/llm.txt` → `/llms.txt`；文档注明别名 | 已修 |
| A2 | 未知路径（如 `/foo`）没有友好 404 页面，仅平台默认 404 | P2 | 新增静态 `404.html`（指向首页与 `/llms.txt`）；Vercel 静态站点会自动使用 | 已修 |
| A3 | `/api/parts/` 尾部斜杠可能被路由到 `[id]` 且 id 为空，返回 404 而非列表 | P1 | `vercel.json` 增加 `/api/parts/` → `/api/parts` rewrite；`[id].js` 空 id 保持 404 | 已修 |
| A4 | `/api/parts/P0001?fields=lean` 的查询参数被忽略，始终返回完整对象 | P2 | 行为合理（单条接口固定返回完整对象），在文档中写明 | 已修 |
| A5 | 静态资源 Content-Type / 缓存头 | 核查项 | `.txt` / `.json` / `.css` / `.js` 由 Vercel 与本地静态服务器按 MIME 提供；`Cache-Control` 由平台/CDN 管理，无需额外配置 | 已核查 |

### B. API 行为边界（`api/parts.js`）

| 编号 | 问题 | 严重性 | 处理 | 状态 |
| --- | --- | --- | --- | --- |
| B1 | `q` 中文 / 空格 / `+` / URL 编码 / 特殊字符处理 | 核查项 | `new URL(...).searchParams` 已正确解码 UTF-8；`+` 视为空格；测试覆盖 | 已核查 |
| B2 | `q` 大小写、多词 AND、空 `q=` / 纯空格 | 核查项 | 统一 `trim().toLowerCase()` 后按空白拆分，多词 AND；空/纯空格等价于不过滤；测试覆盖 | 已核查 |
| B3 | `category` / `package` 首尾空格与大小写 | 核查项 | 已做 `trim()`，精确匹配且区分大小写；文档写明 | 已核查 |
| B4 | `in_stock` / `has_location` 传 `0` / `false` / `true` / 其他值 | 核查项 | 仅 `1` 启用过滤，其余值忽略；文档写明；用临时夹具验证 `used > 0` 与空/非空 location | 已核查 |
| B5 | `limit` / `offset`：`0`、负数、浮点、超大、非数字、越界 offset | 核查项 | `0`/非法值回退默认（limit 50 / offset 0），负数回退，浮点向下取整，limit 上限 200，offset 超过 total 返回空页并保留 total；补充文档与测试 | 已核查 |
| B6 | `fields` 未知值；`lean` 与 `full` 字段一致性 | 核查项 | 未知值回退 `lean`；同一页面数据除 `avail` 与 lean 省略字段外完全一致；测试覆盖 | 已核查 |
| B7 | 非 GET/HEAD 方法未返回 `Allow`；HEAD 在 handler 层仍写 body | P1 | 405 增加 `Allow: GET, HEAD, OPTIONS`；HEAD 响应不写 body；测试覆盖 | 已修 |
| B8 | 缺少 CORS 头与 `OPTIONS` 预检处理 | P1 | 所有响应补 `Access-Control-Allow-Origin: *`、`Access-Control-Allow-Methods`、`Access-Control-Allow-Headers`；`OPTIONS` 返回 204 | 已修 |
| B9 | 数据文件缺失 / 坏 JSON 时的 500 是否泄露信息 | 核查项 | 已捕获异常返回通用 500 `{"error":"data unavailable"}`，不含路径/堆栈；测试用临时目录验证 | 已核查 |

### C. 单条接口（`api/parts/[id].js`）

| 编号 | 问题 | 严重性 | 处理 | 状态 |
| --- | --- | --- | --- | --- |
| C1 | id URL 编码、大小写、多余路径段 | P2 | 路径 id 使用 `decodeURIComponent`；保持精确区分大小写并在文档写明；额外路径段（`/api/parts/P0001/foo`）收紧为 404 | 已修 |
| C2 | 数组 / 重复 id、无 id | 核查项 | 查询参数数组取首项，URL 查询重复参数取首项；无 id 返回 404；测试覆盖 | 已核查 |

### D. 文档一致性

| 编号 | 问题 | 严重性 | 处理 | 状态 |
| --- | --- | --- | --- | --- |
| D1 | `llms.txt` 示例 `count: 12`、`README.md` 示例 `count: 12` 与当前 19 条数据不符 | P1 | 同步改为 `19`，并核对 `updated_at` 示例 | 已修 |
| D2 | `README.md` 称「筛选后的条目数和剩余数量显示在列表上方」，与已移除顶部汇总统计矛盾；端点/参数/方法/别名说明不全 | P1 | 修正过时描述，补齐 CORS、OPTIONS、405、`/llm.txt`、`/api/parts/` 别名；`llms.txt` 增加快速开始；`AGENTS.md` 同步结构与验证命令 | 已修 |
| D3 | 字段说明完整性：`used`、`avail`、`location` 空串、`order_no`、日期格式 | P2 | 明确 `avail` 仅在 `lean` API 响应计算返回，`used` 含义，`location` 空串，`order_date` 为 `YYYY-MM-DD` 或空 | 已修 |
| D4 | agent 发现路径不足：首页页脚非链接、无 `robots.txt` | P1 | 新增 `robots.txt` 并指向 `/llms.txt`；首页页脚改为可点击链接并加 `<link rel="alternate">`；无固定域名故不写 Sitemap | 已修 |

### E. 前端（`index.html` / `app.js` / `style.css`）

| 编号 | 问题 | 严重性 | 处理 | 状态 |
| --- | --- | --- | --- | --- |
| E1 | 去掉顶部汇总后残留：重置按钮隐藏时 `.result-bar` 仍显示上边框和留白 | P2 | `updateResetButton` 同步隐藏整个 `.result-bar`；排查其余 JS/CSS 无未引用死代码 | 已修 |
| E2 | 搜索筛选、9 个分类 chips | 核查项 | 分类 chips 由数据自动汇总（当前 9 类），搜索字段与 API 一致，筛选可叠加 | 已核查 |
| E3 | 无障碍 / 移动端：`lang` 已有，但复制/清空/重置/下拉等触控目标偏小 | P2 | 保持 `lang="zh-CN"`、表格 caption/th scope/data-label；放大复制、清空、重置、下拉、排序、chips 触控区域；页脚链接化 | 已修 |

## 优化补充

| 编号 | 项目 | 处理 | 状态 |
| --- | --- | --- | --- |
| F1 | 可重复执行的零依赖 API 断言脚本 | 新增 `scripts/test_api.mjs`（Node 内置模块，mock req/res，覆盖 B 组与 C 组及 CORS/OPTIONS/HEAD/405/坏数据） | 已修 |

## 验证记录

- `node --check`：`app.js`、`api/parts.js`、`api/parts/[id].js`、`scripts/test_api.mjs` 全部通过。
- `node scripts/test_api.mjs`：14 组测试、405 条断言全部通过。
- `python3 -m json.tool data/parts.json` 与 `vercel.json` 校验通过。
- 本地静态服务器核对：`.txt` → `text/plain`、`.json` → `application/json`、`.css` → `text/css`、`.js` → `text/javascript`；未知路径返回 404。
- 未改动 `data/parts.json` 任何字段内容。
