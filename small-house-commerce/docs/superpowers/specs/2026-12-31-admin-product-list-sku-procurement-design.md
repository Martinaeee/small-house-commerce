# 后台商品页改版：SKU 展开表、库存仓库、测试备注与采购成本

**日期：** 2026-12-31
**状态：** 设计已与用户确认，待实现
**范围：** 后台商品列表 `/admin/products`、商品编辑页 `ProductForm`、商品/供应商相关后端接口与数据库迁移
**不包含：** 多仓库管理页面、商品列表直接改库存、成本核算页/商品分析页本身、汇率换算、预估成本自动公式、千易库存同步

## 1. 背景与目标

后台商品列表目前的 SKU 信息把选项名和全部 SKU 编码挤在同一格，颜色/尺寸/售价看不清；千易 SKU 绑定、库存、成本等已有数据没有在列表露出；列表默认展示全部状态；商品缺少测试阶段标记；采购与成本字段分散在旧「高级」区且供应商未接入。本次改版要：

1. 商品绑定千易 SKU 时，在 SKU 列后显示「千易SKU」列；
2. 增加「库存数量」与「可用仓库」（只读展示）；
3. 商品页默认打开「上架」商品，「全部」放最后；
4. 增加「测试数据备注」列：固定阶段标签 + 自由备注；
5. SKU 展示改为可展开结构：默认只显示主商品，展开看 SKU 子表（SKU / 千易SKU / 颜色 / 尺寸 / 售价 / 库存 / 仓库 / 成本）；
6. 增加「采购与成本」：供应商、出厂价、采购链接、预估成本，只建一套数据源，供后续成本核算、商品分析直接读取。

## 2. 关键设计决策（已与用户确认）

- **测试数据备注标签**：固定 4 个阶段标签（测试中 / 稳定销售 / 暂停投放 / 已淘汰）+ 自由备注文本。
- **展开位置**：商品列表行内展开 SKU 子表；编辑页保持现有 SKU 编辑方式。
- **采购与成本粒度**：同一供应商/采购链接一般整个商品共用；同色 SKU 通常同价，尺寸/款式/配件不同才不同价。界面提供「统一出厂价 / 统一预估成本」+ 可展开的按 SKU 单独设置；保存仍只写 `Sku` 行。
- **库存**：只读展示可用库存（`available = onHand - reserved`）与所属仓库名；改库存继续走现有库存页/编辑页。

### 2.1 库存调研结论

Shopify、WooCommerce、Odoo 等主流后台均按仓库记录库存，不允许直接编辑「可用库存」：

- 现货 On hand：仓库实际数量
- 已预留 Reserved / Committed：未发货订单占用
- 可用 Available：`现货 − 已预留`，系统计算
- 库存按仓库（location）分行展示

本系统 `Inventory` 表已按 SKU×仓库存储 `on_hand` / `reserved`，`InventoryMovement` 记录每次变动流水，已具备该模型；V1 只有一个本地仓库（seed 的 `Manila Central`，对应千易 `PH-DAVAO-01`）。因此本次不新增库存字段或表，只把现有库存按仓库拆出展示。

### 2.2 采购与成本唯一数据源

数据源保持现状，不新增重复字段：

- `Sku.supplierId` → 供应商（关联 `Supplier`）
- `Supplier.name` → 供应商名称；`Supplier.supplierUrl` → 采购链接（一个供应商一个链接，多商品共用）
- `Sku.supplierCost` → 出厂价
- `Sku.landedCost` → 预估成本（手填）
- `Sku.costCurrency` → 成本币种

后续成本核算页、商品分析页直接读取 `Sku` + `Supplier`，无需二次录入；在商品编辑页修改后下游自动读取新值。界面「统一值」只是批量写入所有 SKU 行的便捷操作，不存第二份数据。

## 3. 数据库变更

新增迁移 `20261231130000_add_product_test_data_note`（加性、可空、不改旧数据）：

```sql
CREATE TYPE "TestDataTag" AS ENUM ('TESTING', 'STABLE_SALES', 'PAUSED_ADS', 'ELIMINATED');

ALTER TABLE "products"
  ADD COLUMN "test_data_tag" "TestDataTag",
  ADD COLUMN "test_data_note" VARCHAR(500);
```

`Product` 模型新增：

```prisma
enum TestDataTag {
  TESTING
  STABLE_SALES
  PAUSED_ADS
  ELIMINATED
}

testDataTag  TestDataTag? @map("test_data_tag")
testDataNote String?      @map("test_data_note") @db.VarChar(500)
```

## 4. 后端接口变更

### 4.1 商品列表 `GET /api/v1/admin/products`

在现有 `variants[].sku`（已含 `qianyiSkuCode`、`supplierId`、`supplierCost`、`costCurrency`、`landedCost`、`onHand`、`reserved`、`availableInventory`）基础上，按页批量补充（不产生 N+1）：

- `variants[].sku.warehouses`: `[{ warehouseId, warehouseName, onHand, reserved, available }]`，来自 `inventory` 关联 `warehouse`；
- `variants[].sku.supplier`: `{ id, name, supplierUrl } | null`；
- `variants[].optionLabels`: `[{ optionId, optionName, optionPosition, valueLabel, valuePosition }]`，来自 `product_variant_option_values` 关联选项与选项值，用于动态列（颜色/尺寸/款式）。

列表项本身随 Prisma `include` 返回 `testDataTag` / `testDataNote`。

### 4.2 测试数据备注 `PATCH /api/v1/admin/products/:id/test-data`

- 权限：`PRODUCT_MANAGE`
- 请求体：`{ tag: TestDataTag | null, note: string | null }`（`note` 最多 500 字，trim）
- 独立接口，不走商品图集版本号，避免与编辑页并发冲突
- 返回 `{ id, testDataTag, testDataNote }`；商品不存在返回 404

### 4.3 供应商

复用现有 `GET/POST/PATCH /api/v1/admin/suppliers`（已存在，`PRODUCT_MANAGE`）。前端补充对应 API 客户端方法。

### 4.4 采购与成本写入

- 旧版商品更新 DTO 的 `skuSchema` 补 `supplierId`（可空 UUID），`ProductsService` 现有 spread 写入即可持久化；
- 新版 catalog graph DTO 已支持 `supplierId`，前端 graph 草稿与 wire payload 补上该字段的读取、比较与提交；
- 不新增采购/成本表或商品级成本字段。

## 5. 前端变更

### 5.1 商品列表页 `/admin/products`

**状态默认与顺序**

- 状态标签顺序：上架（ACTIVE）→ 草稿（DRAFT）→ 下架（DISABLED）→ 全部（ALL，最后）
- URL 缺省 `status` 视为 `ACTIVE`；`status=ALL` 表示全部；筛选面板里的状态下拉同步该顺序
- 默认「上架」不算激活筛选；`ALL`/草稿/下架、搜索、分类、需要处理计入激活筛选数量与「当前筛选」标签
- 清空筛选回到默认「上架」；默认上架时搜索只搜上架商品，切「全部」搜全量

**展开式 SKU 子表**

- 主行 SKU 列只保留「查看 SKU（N）」按钮（带箭头、`aria-expanded`），不再显示选项名×与 SKU 编码串
- 展开后在该商品下方插入一整行子表：
  - 固定列：SKU、[千易SKU]、动态选项列（按商品启用选项依次为颜色/尺寸/款式等）、售价、可用库存、可用仓库、供应商、出厂价、预估成本
  - 千易SKU 列仅当该商品任一 SKU 有 `qianyiSkuCode` 时出现；未绑定的行显示 `—`
  - 可用库存显示 `availableInventory`；可用仓库按仓库列出「仓库名（可用 N）」，无库存记录显示 `—`
  - 供应商显示名称（有链接则新窗口打开采购链接）；出厂价/预估成本带币种
  - 无 SKU 的商品展开显示「暂无 SKU」

**测试数据备注列**

- 新列显示彩色阶段标签 + 备注摘要（截断），无内容显示 `—`
- 点击打开小弹窗：选择标签（可清除）、填写备注（≤500 字）、保存
- 保存调用 `PATCH /admin/products/:id/test-data`，成功后刷新列表
- 标签颜色：测试中（amber）、稳定销售（green）、暂停投放（neutral）、已淘汰（red）

### 5.2 商品编辑页「采购与成本」

- 在「款式与 SKU」页签下方新增「采购与成本」区块（typed graph 与 legacy 两种模式都可用；graphLocked 时只读/隐藏）
- 字段：
  - 供应商：下拉选择已有供应商 + 内联新建（名称、采购链接）；选择后应用到全部 SKU；可在按 SKU 表格中单独改
  - 采购链接：编辑当前供应商的 `supplierUrl`（保存供应商记录，供所有使用该供应商的商品共用）
  - 统一出厂价 / 统一预估成本 / 币种：所有 SKU 相同时编辑即写入全部 SKU；不同时显示「各 SKU 不同」，提示使用按 SKU 表格
  - 按 SKU 单独设置（可展开）：每个 SKU 显示 SKU 编码/选项名、供应商、出厂价、预估成本
- 移除旧「高级」区里重复的出厂价/预估成本/币种输入，统一到该区块（供应商货号保留在高级区）
- 保存仍走商品保存；graph 路径补 `supplierId` 的草稿/差异/提交；legacy 路径补表单字段与序列化

## 6. 测试计划

- 后端：列表补充字段（仓库拆分、供应商、选项值）单测；`PATCH :id/test-data` 权限/校验/清空/404 单测；legacy `supplierId` 持久化测试；迁移 SQL 静态校验（加性、可空）
- 前端：列表页测试（默认上架与全部末尾、展开/收起 SKU 子表、千易列条件显示、仓库/成本列、测试备注弹窗保存）；`admin-product-graph` 映射与提交含 `supplierId`；`ProductProcurementPanel` 统一/按 SKU 行为；ProductForm 保存 payload
- 构建：前后端 `tsc`、相关 vitest、后端 `nest build`、前端 `next build`

## 7. 发布与回滚

- 迁移为加性可空列，向后兼容；部署前按惯例备份 `.env.deploy` + DB dump，打回滚镜像标签
- 回滚：旧镜像 + 旧代码即可运行（新列保留不影响旧代码）；如需彻底清除新列再执行反向 SQL（非默认路径）
