# 构建任务：元件库存站点（静态，可部署 Vercel）

## 背景

用户有一份立创商城订单导出的 12 条元件（`data/parts.json`，已由我解析完成，**不要改这个文件的 schema 和内容**）。
目标：一个**纯静态**的库存查看站点，放到 Vercel 上，手机随时能看。

## 约束

- **零依赖、零构建**：纯 HTML + CSS + 原生 JS。不要 Next.js/Vite/React/npm 包。
- 所有资源本地化：不要引用任何 CDN（字体、图标、CSS 库都不要）
- 中文界面，移动端优先
- 只读：不提供在线编辑（数据改动通过改 `data/parts.json`）
- 文件放 `/opt/claw/workspace/parts-inventory/`，不要动 `data/parts.json`

## 数据（data/parts.json 的结构，只读）

```json
{"schema":1,"updated_at":"2026-12-15","parts":[
  {"id":"P0001","lcsc":"C27592","brand":"UNI-ROYAL(厚声)","mpn":"0603WAF680JT5E",
   "package":"0603","name":"厚膜电阻 68Ω ±1% 编带","category":"电阻","qty":100,"used":0,
   "unit_price":0.01228,"paid_unit":0.0121,"paid_total":1.21,
   "location":"","order_no":"SO2608309394","order_date":"2026-08-30","notes":""}
]}
```

## 要做的文件

1. `index.html` — 页面
2. `app.js` — 逻辑（fetch `data/parts.json`）
3. `style.css` — 样式
4. `README.md` — 怎么改数据、怎么部署到 Vercel（写清三种方式：Vercel 网页拖拽、GitHub 导入、`npx vercel` 命令行）

## 必需功能

1. **顶部汇总**：元件种类数、总数量、已用数量、总成本（`paid_total` 求和）
2. **搜索框**：匹配 name / mpn / lcsc / package / brand / notes（不区分大小写）
3. **筛选**：分类（chips，从数据里自动汇总：电阻/电容/MOSFET/开关按键 等）、封装
4. **排序**：名称 / 数量 / 单价 / 到货日期
5. **表格列**：LCSC 编号、名称、封装、数量（剩余 = qty - used，低库存 <10 高亮）、位置、单价、订单日期
6. **点一行展开详情**：品牌、MPN、分类、已用、实付小计、订单号、备注
7. **复制 LCSC 编号**按钮（方便去立创搜）
8. **空状态**：没有匹配结果显示"没有匹配的元件"
9. **响应式**：手机上表格转成卡片式，不能横向溢出错位
10. `location` 为空时显示"未分配"并用弱化样式

## 额外要求

- 顶部显示 `updated_at`
- 页面标题：「元件库存」
- 支持深色/浅色自适应（`prefers-color-scheme`）
- 代码整洁，注释少量且有用
- 本地验收：用 `python3 -m http.server` 跑起来，用一个无头浏览器/或至少 fetch 检查确认页面能加载到 12 条数据（如果环境没有浏览器，就用 node 解析 JS 语法 + 静态检查 html/js 的引用关系，并在报告里说明）

## 交付

1. 文件清单
2. 如何本地预览
3. 如何部署到 Vercel（README 里那段的摘要）
4. 明确说明有无未完成项
