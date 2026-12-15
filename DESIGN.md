# 元件库存系统设计文档

范围：单人、约 10³ 条元件、手机查看为主、偶尔修改；部署 Vercel。原则：**流水是账，库存由流水计算**；主数据、订单快照、库存流水分开保存。

## 1 存储选型

| 方案 | 优势 | 不足 | 结论 |
|---|---|---|---|
| JSON 单文件 | 无需额外运维，现有静态页可直接读取 | 无事务、约束、并发；Vercel 函数无法持久写入文件；难以审计 | 仅用于导出和降级快照 |
| SQLite（本地）/Turso libSQL（线上） | 事务、约束、SQL 汇总齐全；规模绰绰有余；提供免费托管 | 多一个托管依赖；需要自行管理备份 | **推荐** |
| PostgreSQL（Neon） | 生态成熟，适合多人、复杂查询 | 单人使用下运维和计费更重，免费实例可能休眠 | 暂不推荐，多人时再迁移 |

**推荐**：Turso + 轻量的 Serverless API + 静态前端。**迁移**：校验 v0 JSON 后导入本地 SQLite；按订单号新建相应订单，补全各订单行；原 qty 记作“期初入库”，used=0，空位置标为“未分配”；再与 12 条、785 个、$¥21.84$ 核对一致。过渡期间，受保护的静态页读取导出的 v0 同构 JSON；到 v2 再改为读取 API。

## 2 数据模型

| 表 | 关键字段 | 约束与说明 |
|---|---|---|
| parts 元件 | id、name、category、package、params(JSON)、brand、mpn、lcsc、datasheet_url、unit、min_qty、default_location_id、status、notes | 规范化 `(brand_norm, mpn_norm, package_norm)` 唯一；lcsc 可空且唯一；status=draft/active/archived |
| locations 位置 | id、code（如 A1）、note | code 唯一；parts 存默认位置，余量按流水、按位置汇总 |
| orders 订单 | id、supplier(lcsc/taobao/manual)、order_no、order_date、goods_paid、freight、paid_total、batch_id、note | `(supplier,order_no)` 非空唯一；无单号可 NULL；paid_total=商品实付+运费 |
| order_lines 订单行 | id、order_id、part_id、line_no、qty、list_unit_price、paid_unit、paid_amount、freight_share | `(order_id,line_no)` 唯一；价格是历史快照；运费按行实付占比分摊，尾差给最大行 |
| stock_moves 流水 | id、part_id、type、qty_delta、used_delta、lent_delta、location_id、to_location_id、occurred_at、order_line_id、idempotency_key、note | 只追加；idempotency_key 唯一；改错时用反向记录冲销 |
| part_alternatives 替代料 | part_id、alt_part_id、note | 联合主键；仅提示，不自动替代 |
| import_batches 导入批次 | id、source、file_hash、status、errors | file_hash 唯一；通过 orders.batch_id 关联；失败批次可追溯 |

**流水**：IN `qty+n`；OUT `qty−n, used+n`；BORROW `lent+n`；RETURN `lent−n`；LOST `qty−n`（借出丢失同时 `lent−n`）；ADJUST `qty±n`（盘点差额）；TRANSFER 只换位置。`qty=Σqty_delta`（含借出），`used=Σused_delta`，可用=`qty−Σlent_delta`；可用≤min_qty 即低库存。parts 数量只是流水缓存，可全量重算，不能手改。盘点时输入盒内实盘数，系统加上借出未还数量后生成 ADJUST。

**去重与价格**：品牌、MPN、封装规范化（去首尾空格、合并连续空格、全角转半角、统一大小写）后作唯一键，原始值照常展示。匹配顺序：LCSC→品牌+MPN+封装；名称、标题、价格不参与合并。不同品牌或封装分条，可替代的记入 part_alternatives。同料多订单仍是一条 parts、多条订单行；改价不覆盖历史，只展示最近购入价；实付以订单行为准，不用单价×数量倒推；不做移动加权和 FIFO。

## 3 录入与维护

| 来源 | 流程 | 校验与责任 |
|---|---|---|
| 立创 xls | 上传→解析到暂存区→列映射与合并预览→确认→在单个事务中写入订单、订单行、入库流水 | 系统强制校验必填项、整数数量、金额勾稽、文件与订单是否重复；用户确认同料匹配、新料、异常价；失败整单回滚 |
| 淘宝截图 | 先裁去个人信息→OCR 只出草稿→逐行对照修正→确认→入库 | OCR 不自动入账；无单号留空；缺品牌/MPN/封装只存草稿，不产生库存 |
| 手工/盘点 | 先搜已有料→选已有或新建→录入库/出库/借出/实盘数→提交流水 | 实盘数由系统换算成 ADJUST；移动端不能直接改 qty；数量、单位、位置必填 |

单用户下操作者即校验人：系统做确定性检查与差异预览，不设第二人复核。文件哈希、订单唯一键、idempotency_key 防重。schema 用 `schema_migrations` 记录，只做顺序向前迁移；迁移前全量导出、本地副本演练、再迁线上；应用发现版本不符即拒绝写入；JSON 导出带版本。

## 4 Vercel 架构与隐私

| 形态 | 说明 | 结论 |
|---|---|---|
| 纯静态 | CDN 直发页面与 JSON；无写入；访客可读价格、订单号 | 仅作脱敏只读快照 |
| 静态 + Serverless API（无持久库） | Vercel 部署的 Serverless 文件系统不会保留写入 | 不能记账 |
| 静态 + API + Turso | 浏览器只访问同源 API，再由 API 访问数据库 | **推荐** |

静态资源放在 Vercel CDN 上；`/api` 负责查询、写流水、确认导入；只有服务端可以访问 Turso。数据库地址、token、口令哈希、会话密钥只放 Vercel 环境变量，不进仓库和前端包。鉴权：单用户口令登录，服务端校验后发签名 HttpOnly、SameSite Cookie；登录限速，写接口校验同源；无注册、无用户表。可叠加 Vercel Deployment Protection，但不依赖它兜底。

**现有 data/parts.json 含价格和订单号，不能原样公开。**公开快照须删 order_no、价格、实付、订单日期；完整数据只走登录后的 API，预览链接也要受保护。日志不打印订单号、价格；原始截图默认不存。费用：Vercel Hobby（个人非商用）与 Turso 免费档足够，额度以账单为准；定期导出本地备份，防免费政策变化和供应商锁定。

## 5 界面演进

- 列表：沿用现有风格；搜名称、MPN、LCSC、参数值；筛类别、封装、位置、低库存、有货；卡片显示可用量，借出另注。
- 详情：在手/可用/已用/借出、阈值、位置、数据手册、替代料、购买记录；价格默认折叠。
- **流水页必做**：按日期、类型、料号筛选并关联订单；误操作从原流水反向冲销，导入记录也在此查看。
- 先保留现有只读页，把数据访问抽成单一入口；API 就绪后替换。PWA、条码不列入首版。

## 6 风险与边界

不做：多用户/角色、多仓库、BOM/自动采购、供应商 API 同步、复杂成本核算、离线同步、微服务。它们只会增加单人维护的负担。

| 长期坑 | 对策 |
|---|---|
| 价格、多订单同料 | 历史价冻结在订单行；一条 parts 对多条 order_lines，库存合并，订单与价格不合并也不覆盖。 |
| 盘点、负库存 | 按盒定期抽盘/全盘；差额走 ADJUST 并写原因；不直接改数，不允许负库存。 |
| 单位、包装 | 定基本单位（个/片），流水只收整数；编带、托盘换算后入账。 |
| 误删、模板变化 | 主数据只归档，流水只冲销；xls 列映射可调，先预览后入库。 |
| OCR、免费额度 | OCR 必须人工确认；定期导出 SQLite/JSON，API 保持轻量。 |

## 7 分阶段实施计划

| 阶段 | 交付 | 用户准备 | 验收 |
|---|---|---|---|
| 0 设计确认 | 本文档与验收口径，不写代码 | 确认方案、盒号规则、公开边界 | 评审通过 |
| 1 只读版 | 本地 SQLite schema、v0 导入核对、v0 同构 JSON、私有部署的移动只读页 | 私有 GitHub 仓库；本地登录 Vercel 账号，或由你在本地配置 Vercel token（不进仓库、不发聊天） | 12 条、785 个、¥21.84 核对一致；手机可看；公开内容无敏感字段 |
| 2 在线账本 | Turso、口令登录、读写 API、流水/盘点/借出/订单页、备份导出 | 在 Vercel 配置 Turso 变量；设定口令 | 重复导入不产生重复记录；qty 和 used 可由流水重算；恢复演练通过 |
| 3 导入提效 | 立创 xls 暂存预览与事务导入；淘宝 OCR 草稿；低库存/异常提示 | 一份真实 xls 样本（可脱敏）；决定是否要 OCR | 金额核对一致；OCR 不自动入账；连续使用两周不改库 |

PWA、条码、多人协作仅在出现真实需求后评估。


---

## 8 决策记录（2026-12-18，用户拍板）

- **不做 Turso / 在线数据库**：保持「静态前端 + data/parts.json」；改数据走本地修改 + git push 触发 Vercel 重新部署
- **不做淘宝 OCR**：新元件手工/半手工录入（可后续再议）
- **价格、订单号、日期保留在线显示**：不做脱敏，页面与仓库按"个人项目、可公开"处理
- **部署**：GitHub 仓库 + Vercel 自动部署（Import Git Repository）
- **SSH**：机器上生成 ed25519 密钥对 `/opt/claw/workspace/keys/github_parts_inventory(.pub)`，由用户把公钥加到 GitHub
- 阶段 2（在线账本/流水页）与阶段 3（OCR）**搁置**；后续若要「出入库流水/盘点」再单独评估（届时再决定是否上 DB）
