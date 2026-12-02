# J&T Cargo 启用运行手册（启用前必读）

**状态（2026-12-02）**：代码已上线生产 `staging/luwag-shop-domain` = `bb2c76f0`，两个开关均关闭，仓库档案与地址映射为空，成本快照 0 行。本手册描述从「当前状态」走到「J&T 轨迹 + 成本可用」所需的全部前置条件与操作步骤。

**红线（任何一步都不得违反）**

1. 成本只进后台核算，绝不写入顾客运费、`shippingTotal`、`grandTotal`、COD 应收或结账任何金额字段。
2. 没有生效的仓库档案时，必须显式呈现 `PROFILE_UNCONFIGURED`；零报价不等于免运费，任何 0 或负数金额一律按 `RATE_UNAVAILABLE` 处理，金额列全部留空。
3. 千易仍是订单、出库、取消、运单与签收的唯一权威；J&T 只读，不创建/取消运单，不订阅 `/trace/subscribe`，轨迹事件不推进订单状态。
4. 保险费只在实际投保状态被确认时计入；状态未知时保持 `null`，不得按 0 计。
5. 真实客户编码、密码、私钥、合同费率、真实报价金额只存在于服务器环境与受保护存储，不进 Git、不进 PR、不进日志。

---

## 一、当前生产实况（启用前必须重新核对）

| 项目 | 当前值 | 核对方式 |
| --- | --- | --- |
| 部署提交 | `bb2c76f0`（分支 `staging/luwag-shop-domain`） | `cd /opt/small-house-commerce && git rev-parse HEAD` |
| 迁移 | 101 个已应用 | `select count(*) from _prisma_migrations where finished_at is not null and rolled_back_at is null;` |
| J&T 开关 | `.env.deploy` 中没有任何 `JT_CARGO_*` 变量 | `grep -E "^JT_CARGO" small-house-commerce/.env.deploy`（应无输出） |
| 仓库档案 | 空 | `GET /api/v1/admin/jt-cargo/warehouse-profiles` |
| 地址映射 | 空 | `GET /api/v1/admin/jt-cargo/address-mappings` |
| 成本快照 | 0 行 | `select count(*) from shipping_cost_estimates;` |
| 内部仓库表 | 仅 1 行 `Manila Central`（Metro Manila / Quezon City） | `select id, name, province, city from warehouses;` |
| 千易实际仓 | `PH-DAVAO-01`（`QIANYI_WAREHOUSE`），本地仓 ID 未设置 | `grep -E "^QIANYI_(WAREHOUSE|LOCAL_WAREHOUSE_ID)=" small-house-commerce/.env.deploy` |
| 运单 | 0 条（千易从未成功推过出库） | `select count(*) from shipments;` |

### 已知的两处前置缺口

**缺口 A — 内部仓库与千易出库仓不是同一个地方。**
内部 `warehouses` 只有 `Manila Central`，而千易侧的出库仓是 `PH-DAVAO-01`。`JtWarehouseProfile.warehouseId` 外键指向内部 `warehouses.id`，成本快照按该仓报价。若把档案挂在 `Manila Central` 上，报价起运地会变成 Quezon City，与真实出库地（Davao）不符——这正是设计明令禁止的情况。因此在建立 Davao 内部仓之前，正确状态就是「无档案 → `PROFILE_UNCONFIGURED`」。

**缺口 B — `QIANYI_LOCAL_WAREHOUSE_ID` 未设置。**
千易入站服务要求显式的本地 ACTIVE 仓，否则每个出库推送都会被拒（`Qianyi requires an explicit active local PH warehouse`）。这意味着：即便开了成本开关，`FULFILLMENT` 阶段也永远不会产生快照，因为不会有运单产生。

> 这两点都是启用前必须由业务侧拍板的事：真实出库仓到底是 Davao 还是别处，以及内部仓库表是否要新增 Davao 行并把千易指向它。新增仓库行会改变 `inventory.defaultWarehouse()`（取创建时间最早的 ACTIVE 仓）以外的行为面——Manila Central 创建更早，仍会是默认仓，库存扣减路径不变——但同时会让千易出库开始被接受，订单开始进入 `SHIPPING`，属于**行为变更**，需单独授权。

---

## 二、启用前必须由业务侧提供的材料

以下任何一项缺失，都只能停在 `PROFILE_UNCONFIGURED`，不得半启用：

1. **J&T 起运地字典值**：J&T 自有的省 / 市 / 区字符串（不是 PSGC 原文，需大写连字符字典）。探针阶段已确认普通 PSGC 写法会 `Address matching failed`。
2. **四项请求枚举**：`paymentType`（数值）、`expressType`、`deliveryType`、`goodsType`。
3. **凭据**：Header 用的 `apiAccount` / `privateKey`，业务签名用的 `customerCode` / `passwordCipher`。
4. **三项费率**：`JT_CARGO_FREIGHT_VAT_RATE`、`JT_CARGO_COD_FEE_RATE`、`JT_CARGO_COD_FEE_VAT_RATE`（严格 >0 且 <1）。
5. **凭据轮换**：本会话暴露过的 VIP 密码与可轮换私钥必须先在 J&T 后台重置，再生成新的 `passwordCipher`，然后才写入服务器环境。
   `passwordCipher = upper(hex(MD5(password + "jadada236t2")))`，离线生成，绝不回传明文。

---

## 三、启用步骤（按顺序，每步都有验收点）

### 步骤 0 — 让路门禁

重建容器前查最近 2–5 分钟是否有活跃顾客（`/checkout`、`/checkout/confirm`、`POST /orders`、checkout drafts）。有活跃顾客就等，本次流程不涉及重建则只需在下单高峰前避免。

### 步骤 1 — 建立仓库档案（需要先解决缺口 A）

档案绑定的是内部 `warehouses.id`，因此必须先有对应的内部仓行。若确定使用 Davao：

```sql
-- 需单独授权后执行；created_at 晚于 Manila Central，默认仓不变
INSERT INTO warehouses (id, name, country, province, city, status, created_at, updated_at)
VALUES (gen_random_uuid(), 'Davao Warehouse', 'PH', 'Davao del Sur', 'Davao City', 'ACTIVE', now(), now());
```

随后建档案（先 UNCONFIGURED，材料齐了再改 ACTIVE）：

```bash
# 管理员令牌：容器内用 @nestjs/jwt 自签（容器内没有 jsonwebtoken 直依赖）
TOKEN=$(docker exec small-house-prod-backend-1 node -e "
const {JwtService}=require('@nestjs/jwt');
const svc=new JwtService({secret:process.env.JWT_SECRET});
process.stdout.write(svc.sign({sub:process.argv[1],email:'admin@luwag.shop'},{expiresIn:'20m'}));
" <users.id> | tr -d '\r\n')

curl -X PUT https://luwag.shop/api/v1/admin/jt-cargo/warehouse-profiles/<warehouseId> \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"status":"UNCONFIGURED"}'
```

档案一旦带 `status=ACTIVE`，`paymentType` / `expressType` / `deliveryType` / `goodsType` 与三层起运地址缺一不可，后端会用 strict schema 直接拒绝。

### 步骤 2 — 写入环境并重启后端

`.env.deploy` 追加（值来自第二步材料，不落 Git）：

```
JT_CARGO_TRACE_ENABLED=true
JT_CARGO_COST_ENABLED=true
JT_CARGO_API_ACCOUNT=...
JT_CARGO_PRIVATE_KEY=...
JT_CARGO_CUSTOMER_CODE=...
JT_CARGO_PASSWORD_CIPHER=...
JT_CARGO_FREIGHT_VAT_RATE=...
JT_CARGO_COD_FEE_RATE=...
JT_CARGO_COD_FEE_VAT_RATE=...
```

改完环境后只需重建后端容器（`docker compose --env-file .env.deploy -f docker-compose.prod.yml up -d backend`），无需重新构建镜像。

### 步骤 3 — 验收

```bash
# 1) 健康接口：两个 enabled 都应为 true，counts 应全 0
curl -H "Authorization: Bearer $TOKEN" https://luwag.shop/api/v1/admin/jt-cargo/health

# 2) 无成本快照的订单在后台显示 PROFILE_UNCONFIGURED（不是 ₱0）

# 3) 出库后产生 FULFILLMENT 快照；确认后产生 INITIAL 快照
select phase, status, currency, estimated_total from shipping_cost_estimates order by created_at desc limit 10;

# 4) 后端日志无 J&T 错误
docker logs --tail 200 small-house-prod-backend-1 2>&1 | grep -iE "jt|cost" | tail -20
```

报价成功但金额为 0，或报价失败却落了非空金额列，都属于必须立刻停线排查的缺陷。

### 步骤 4 — 回滚

- 关开关：`.env.deploy` 把两个 `JT_CARGO_*_ENABLED` 改回 `false` 并重启后端。
- 回代码：`docker compose ... up -d backend frontend` 换回 `small-house-prod-{backend,frontend}:rollback-pre-jt-cargo-20261202T051707Z` 镜像。
- 数据库：两个迁移都是纯增量（新增枚举值、新增三张表、新增列），**不要**回滚迁移；表留着无害，成本行可按需删除。

---

## 四、常踩的坑

- **报价请求必须发 `bizContent=<签名 JSON>`**，不能拆成扁平表单字段，否则 J&T 服务端签名校验失败（错误码 `145003066`）。
- **表单编码**：`+`→`%2B`、`/`→`%2F`、`=`→`%3D`。Swift `URLComponents` 会保留裸 `+`，服务端按空格解码后报 Header 签名失败。
- **重量向上取整**：12.0kg 与 12.1kg 落在不同计费档；跨档后金额可能是小数，不能强制取整。
- **事务内不能靠捕获唯一冲突**：`catch P2002` 后再在同一事务里查询会触发 `25P02` 把整个事务回滚（订单确认/出库会被一起回滚）。成本快照写入必须用原子 upsert。
- **地址候选最多 2 个**：`Metro Manila` / `Quezon City` 这类 PSGC 原文需要规范成 J&T 字典（`City of X` → `X-CITY`、去重、大写连字符）。
- **零金额不是免费**：同账号从 Davao 起运会返回 `code=1` 且三项费用全 0，业务层必须判 `RATE_UNAVAILABLE` 并把所有金额列留空。
