# 元件库存

一个纯静态、只读的元件库存查看页面：从立创商城 / 淘宝订单整理出的 `data/parts.json` 读取数据，提供搜索、分类 / 封装筛选、排序、行内展开详情和复制 LCSC 编号。中文界面，移动端优先，自动适配深色 / 浅色模式。

- **零依赖、零构建**：纯 HTML + CSS + 原生 JavaScript + Vercel 原生 Node Serverless Functions，不需要 `npm install`。
- **资源全部本地化**：不引用任何 CDN、在线字体或第三方脚本。
- **只读**：页面不提供在线编辑，数据修改统一通过编辑 `data/parts.json` 完成。
- **agent 友好**：提供只读 JSON API（`/api/parts`、`/api/parts/:id`）和面向 LLM 的 `llms.txt`。

## 文件结构

```text
parts-inventory/
├── index.html            页面结构
├── app.js                数据加载、筛选排序、渲染与交互
├── style.css             样式（CSS 变量、响应式、深浅色）
├── api/
│   ├── parts.js          GET /api/parts（筛选、分页、lean/full 字段）
│   └── parts/[id].js     GET /api/parts/:id（按 id 取单条完整数据）
├── data/
│   └── parts.json        库存数据（只读数据源，勿改结构）
├── scripts/
│   └── test_api.mjs      零依赖 API 断言脚本（mock req/res）
├── llms.txt              面向 LLM / agent 的接口与字段说明（/llm.txt 为别名）
├── robots.txt            抓取说明，指向 /llms.txt
├── AGENTS.md             面向仓库编码 agent 的协作说明
├── vercel.json           Vercel 函数配置与 /llm.txt、/api/parts/ rewrite
├── 404.html              静态友好 404 页面
├── README.md             本文档
├── AUDIT.md              本次全功能审核问题清单与修复记录
└── DESIGN.md 等          历史设计与构建记录
```

## 本地预览

在本目录启动任意静态文件服务器（不能直接双击 `index.html`，浏览器会拦截 `file://` 下的 `fetch`）：

```bash
cd /opt/claw/workspace/parts-inventory
python3 -m http.server 8000
```

然后打开 <http://localhost:8000/>。

> 注意：`python3 -m http.server` 只能提供静态文件，不会执行 `api/*.js`。要在本地调试 API，请使用 `npx vercel dev`（会启动 Vercel Serverless 环境），或直接部署到 Vercel 后访问；API 也由零依赖的 Node handler 实现，可在 Node 测试脚本中直接 `require` 并构造 mock `req`/`res` 验证。

不启动服务器也可以直接跑 API 断言脚本（Node 内置模块，无依赖）：

```bash
node scripts/test_api.mjs
```

静态服务器不会执行 `vercel.json` 的 rewrite，因此 `/llm.txt` 和 `/api/parts/` 别名需在 Vercel 环境（或 `npx vercel dev`）验证。

想让同一局域网的手机访问，可改用：

```bash
python3 -m http.server 8000 --bind 0.0.0.0
```

再用手机访问 `http://<电脑的局域网 IP>:8000/`。

## 如何修改数据

只需编辑 `data/parts.json`，页面代码不需要改。保存后刷新浏览器即可（页面请求带 `cache: 'no-store'`）；如果已经部署在 Vercel，则需要重新部署或推送提交后才会生效。

`data/parts.json` 的结构：

```json
{
  "schema": 1,
  "updated_at": "2026-12-18",
  "parts": [ { "id": "P0001", "...": "..." } ]
}
```

单条元件字段：

| 字段                      | 说明                                                                       |
| ------------------------- | -------------------------------------------------------------------------- |
| `id`                      | 唯一条目编号                                                               |
| `lcsc`                    | LCSC 编号（可点击复制）                                                    |
| `name`                    | 名称（搜索、名称排序、标题显示）                                           |
| `brand` / `mpn`           | 品牌、原厂型号（详情展示，可搜索）                                         |
| `package`                 | 封装（作为筛选选项自动汇总，可搜索）                                       |
| `category`                | 分类（作为筛选 chips 自动汇总）                                            |
| `qty` / `used`            | 入库总数 / 已用数量；**剩余 = `qty - used`**，剩余 `< 10` 时高亮「低库存」 |
| `unit_price`              | 目录单价（表格「单价」列，排序用该值）                                     |
| `paid_unit`               | 实付单价（详情展示）                                                       |
| `paid_total`              | 实付小计（历史实付记录，可能为 0/空）                                      |
| `location`                | 存放位置；为空时页面显示「未分配」                                         |
| `order_no` / `order_date` | 订单号 / 订单日期（排序选项「到货日期」使用 `order_date`）                 |
| `notes`                   | 备注（可搜索；为空时详情显示「无备注」）                                   |

修改后建议校验 JSON 语法：

```bash
python3 -m json.tool data/parts.json > /dev/null && echo "JSON OK"
```

说明：

- 页面顶部只保留标题与数据更新日期，不显示汇总统计；分类 chips 与封装下拉框内会显示各自条目数，展开详情可查看数量拆分。
- `updated_at` 会显示在页面标题区域，修改数据时请一并更新。
- 新增分类或封装无需改代码，筛选选项会根据数据自动生成。

## Agent 接口

站点根路径提供两个只读 JSON API（Vercel Serverless Functions，位于 `api/`，零第三方依赖），完整说明见 [`llms.txt`](./llms.txt)（`/llm.txt` 通过 rewrite 指向同一文件，`/robots.txt` 也指向它）：

| 端点                   | 说明                                                                                                          |
| ---------------------- | ------------------------------------------------------------------------------------------------------------- |
| `GET /api/parts`       | 查询库存列表，支持筛选、分页、精简 / 完整字段；`/api/parts/` 尾部斜杠等价                                     |
| `GET /api/parts/<id>`  | 按 `id` 取单条完整数据（精确匹配、区分大小写），如 `/api/parts/P0001`；不存在返回 404 `{"error":"not found"}` |
| `GET /data/parts.json` | 全量原始数据                                                                                                  |

- 只读方法：支持 `GET` / `HEAD` / `OPTIONS`；`OPTIONS` 返回 `204` 预检；其他方法返回 `405` 并带 `Allow: GET, HEAD, OPTIONS`。
- 所有 API 响应带 `Access-Control-Allow-Origin: *`、`Access-Control-Allow-Methods`、`Access-Control-Allow-Headers`，方便 agent 跨域读取。
- 数据文件缺失或 JSON 损坏时返回 500 `{"error":"data unavailable"}`，不泄露路径或堆栈。

`GET /api/parts` 查询参数（全部可选）：

| 参数             | 说明                                                                                                                                                  |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `q`              | 全文搜索，不区分大小写：`name` / `mpn` / `lcsc` / `package` / `brand` / `notes`；空格分隔多词按 AND；空值 / 纯空格不过滤；支持 URL 编码，`+` 视为空格 |
| `category`       | 精确匹配分类（去首尾空格、区分大小写），如 `电阻`、`MCU`                                                                                              |
| `package`        | 精确匹配封装（去首尾空格、区分大小写），如 `0603`、`QFN-16`                                                                                           |
| `in_stock=1`     | 只返回可用量 `qty - used > 0` 的条目；仅 `1` 生效，其他值忽略                                                                                         |
| `has_location=1` | 只返回 `location` 非空的条目；仅 `1` 生效，其他值忽略                                                                                                 |
| `limit`          | 默认 50，最大 200；`0` / 负数 / 非数字回退默认，浮点向下取整，超限夹到 200                                                                            |
| `offset`         | 默认 0；负数 / 非数字回退 0，浮点向下取整；超过 `total` 返回空数组并保留 `total`                                                                      |
| `fields`         | 默认 `lean`（`id, lcsc, mpn, name, package, category, qty, used, avail, location, brand`）；`full` 返回原样完整对象；未知值回退 `lean`                |

响应格式（当前全量数据示例）：

```json
{"count": 19, "total": 19, "offset": 0, "limit": 50, "parts": [ ... ]}
```

- `count` 为本次返回条数，`total` 为筛选后总数；结果按 `category` 升序 → `name` 升序稳定排序。
- 响应头带 `Content-Type: application/json; charset=utf-8`、`Cache-Control: public, max-age=0, s-maxage=60` 与 CORS 头。
- 无匹配返回 200 与空数组；非法参数使用安全默认值，不会 500。
- 单条接口忽略查询参数（例如 `?fields=lean` 仍返回完整对象）；路径 id 支持 URL 编码，区分大小写。

示例：

```bash
curl 'https://<你的项目>.vercel.app/api/parts?q=0603&in_stock=1'
curl 'https://<你的项目>.vercel.app/api/parts?category=MCU&fields=full'
curl 'https://<你的项目>.vercel.app/api/parts/P0001'
curl 'https://<你的项目>.vercel.app/data/parts.json'
```

本地开发 API 可用：

```bash
npx vercel dev
# 然后访问 http://localhost:3000/api/parts
```

### 关于 `vercel.json`

Serverless Function 在 Vercel 上不一定会自动把 `data/parts.json` 打进函数包，因此根目录的 `vercel.json` 通过 `functions` 的 `includeFiles` 把它显式包含进 `api/**/*.js` 的函数包：

```json
{
  "functions": {
    "api/**/*.js": {
      "includeFiles": "data/parts.json"
    }
  },
  "rewrites": [
    { "source": "/llm.txt", "destination": "/llms.txt" },
    { "source": "/api/parts/", "destination": "/api/parts" }
  ]
}
```

函数内使用 `fs.readFileSync(path.join(process.cwd(), 'data/parts.json'))` 读取；静态页面与 `data/parts.json` 仍由 CDN 直接提供，不需要构建命令。`rewrites` 为 `/llm.txt` 提供 `llms.txt` 别名，并让 `/api/parts/` 尾部斜杠回到列表接口。

## 功能与实现备注

- **搜索**：不区分大小写，匹配 `name` / `mpn` / `lcsc` / `package` / `brand` / `notes`；多个空格分隔的关键词按「同时包含」匹配。
- **筛选**：分类以 chips 形式自动汇总并显示条目数，封装用下拉框筛选；两者与搜索可叠加。
- **排序**：名称 / 数量（按剩余数量）/ 单价（`unit_price`）/ 到货日期（`order_date`），支持升序、降序切换。
- **响应式**：`< 960px` 时表格转为卡片列表，`≥ 960px` 恢复为表格；所有内容均可换行，不产生横向溢出。
- **展开详情**：点击整行或聚焦后按 Enter / 空格展开 / 收起，展示品牌、MPN、分类、位置、订单信息、数量拆分、单价与实付小计、备注。
- **复制 LCSC**：优先使用 `navigator.clipboard`，不可用时回退到 `document.execCommand('copy')`，并给出轻提示。
- **异常与空状态**：无匹配结果时显示「没有匹配的元件」并提供清空筛选按钮；加载失败时显示错误说明和重试按钮。
- **深浅色**：通过 `prefers-color-scheme` 自动切换，无需手动开关。
- **页面精简**：顶部只保留标题与「数据更新于 …」，不展示汇总统计数字；页脚提供机器可读接口与说明链接。
- **无障碍 / 移动端**：`lang="zh-CN"`、表格 `caption` / `th scope` / 移动端 `data-label`；按钮与筛选控件保证足够触控区域，支持键盘 Enter / 空格展开行。
