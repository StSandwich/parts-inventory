# AGENTS.md

本文件面向在本仓库工作的编码 agent。

## 项目概览

个人电子元件库存站点，部署在 Vercel。**零依赖、零构建**：纯 HTML/CSS/原生 JS + Vercel 原生 Node Serverless Functions，不使用打包器、npm 依赖或 CDN。

主要使用者包含 EDA agent，因此除页面外还提供只读 JSON API。

## 仓库结构

```text
parts-inventory/
├── index.html          页面结构（无顶部汇总统计）
├── app.js              页面逻辑：加载 /data/parts.json、搜索、筛选、排序、展开、复制 LCSC
├── style.css           样式（CSS 变量、响应式、深浅色）
├── api/
│   ├── parts.js        GET /api/parts（筛选、分页、lean/full 字段）
│   └── parts/[id].js   GET /api/parts/:id（按 id 取单条完整对象）
├── data/
│   └── parts.json      唯一数据源（只读消费，修改数据只需改这里）
├── scripts/
│   └── test_api.mjs    零依赖 API 断言脚本（mock req/res，可重复执行）
├── llms.txt            面向 LLM/agent 的 API 与字段说明（/llm.txt 为 rewrite 别名）
├── robots.txt          抓取说明，指向 /llms.txt
├── vercel.json         Vercel 函数配置（打包 data/parts.json）+ rewrite
├── 404.html            静态友好 404 页面
├── AGENTS.md           本文件
├── README.md           人类可读文档
├── AUDIT.md            全功能审核问题清单与修复记录
└── DESIGN.md / BUILD-BRIEF*.md / DESIGN-BRIEF.md   历史设计与构建记录
```

## 修改数据的规则

- **改数据只改 `data/parts.json`**，不要改 schema：顶层保持 `{ "schema": 1, "updated_at": "YYYY-MM-DD", "parts": [...] }`。
- 新增条目沿用现有字段：`id` 唯一递增（如 `P0020`），字段保持与现有条目一致；缺省字符串用 `""`，数量/价格为数字。
- 更新数据时同步更新顶层 `updated_at`。
- 修改后校验 JSON 语法：

  ```bash
  python3 -m json.tool data/parts.json > /dev/null && echo "JSON OK"
  ```

- 页面和 API 会按分类、封装、库存状态自动适配，无需改代码；新增分类/封装不需要枚举列表。
- API 只读数据，不要在 `api/*.js` 中引入写操作。

## 修改页面 / API 的规则

- 保持零依赖、零构建：不要添加 `package.json` 打包器、框架、第三方依赖或 CDN 引用；API 只用 Node 内置能力（`fs` / `path`）。
- 保持页面现有交互：搜索、分类 chips、封装筛选、排序、展开详情、复制 LCSC、重置筛选、深浅色适配；页面不显示顶部汇总统计。
- 保持 `data/parts.json` 为唯一数据源；API 用 `fs.readFileSync(path.join(process.cwd(), 'data/parts.json'))` 读取，并由 `vercel.json` 的 `functions.*.includeFiles` 打入函数包。
- 修改 API 参数或返回结构时，同步更新 `llms.txt` 和 `README.md`。

## 本地验证

```bash
# 语法检查
node --check app.js
node --check api/parts.js
node --check 'api/parts/[id].js'
node --check scripts/test_api.mjs

# API 断言（Node 内置模块，本地 mock req/res）
node scripts/test_api.mjs

# 数据 JSON 校验
python3 -m json.tool data/parts.json > /dev/null && echo "JSON OK"

# 页面静态预览（只能测静态文件，不执行 API 与 vercel.json rewrite）
python3 -m http.server 8000
```

注意：`python3 -m http.server` 只能提供静态文件，不会执行 `api/*.js`。本地验证 API 需在 Node 中直接 require handler 构造 mock req/res，或使用 `npx vercel dev` 启动 Serverless 环境。

## 部署

- 推送到 Git 仓库默认分支（`git push`）即触发 Vercel 自动部署；无需构建命令。
- `api/parts.js` 对应 `/api/parts`，`api/parts/[id].js` 对应 `/api/parts/<id>`，根目录静态文件（`index.html`、`llms.txt`、`robots.txt`、`404.html`、`AGENTS.md`、`data/parts.json` 等）直接作为静态资源提供。
- `vercel.json` 通过 `functions` 的 `includeFiles` 将 `data/parts.json` 包含进 `api/**/*.js` 函数包，并用 `rewrites` 提供 `/llm.txt` → `/llms.txt` 与 `/api/parts/` → `/api/parts`。
- API 支持 `GET` / `HEAD` / `OPTIONS`，其余方法 `405` + `Allow`；响应带 `Access-Control-Allow-Origin: *`。
- 改完数据或代码后，记得 `git add` / `git commit` / `git push`，并在提交前跑上面的语法检查与 JSON 校验。
