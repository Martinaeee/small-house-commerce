# J&T Cargo 轨迹与后台物流成本设计

**日期：** 2026-11-30
**状态：** 已完成真实只读探针并经业务设计确认；等待书面 spec 审阅
**范围：** J&T Cargo 开放平台轨迹查询、后台物流成本快照、管理端与顾客端展示
**不包含：** J&T 下单、取消、面单、轨迹订阅、结账运费变更、自动承运商状态推进

## 1. 背景与目标

LUWAG 的唯一履约链路保持不变：

```text
顾客订单
→ 独立站推送千易 ERP
→ 千易负责仓库、出库和物流下单
→ 千易回写实际仓、包裹与运单号
```

J&T Cargo 开放平台只提供两个只读补充能力：

1. 按运单号查询比千易更细的扫描轨迹；
2. 在后台保存订单确认时和实际出库后的物流成本估算。

成功标准：

- 千易仍是订单、Shipment 状态和签收状态的唯一履约权威；
- J&T 查询失败不得阻断下单、确认、出库或签收；
- J&T 轨迹可以幂等落库并显示，但第一版绝不改变业务状态；
- 成本估算按实际仓库档案执行，缺少档案或返回零金额时明确显示不可用；
- 初始估算与出库后估算都保留，不能相互覆盖；
- 成本仅供后台核算，不改变顾客结账运费或应付总额；
- 公开仓库中不得出现任何真实凭据、客户编码、专属 URL 参数、合同费率、真实报价金额或合同 PII。

## 2. 已验证事实

### 2.1 生产接口

使用 J&T Cargo 菲律宾开放平台生产基址：

```text
https://openapi.jtcargo.com.ph/webopenplatformapi/api
```

本设计使用：

```text
POST /logistics/trace
POST /agingCost/get
```

不使用：

```text
Create Order
Cancel Order
/trace/subscribe
旧版 TRACKQUERY
```

沙箱账号尚未协调，因此真实探针使用生产只读接口。探针没有创建、取消、订阅或修改任何 J&T 数据。

### 2.2 两级签名

所有请求都需要 Header 签名：

```text
bizContent = JSON 序列化一次得到的原始字符串
headerDigest = Base64(raw MD5(bizContent + privateKey))
```

Header：

```text
apiAccount: <secret>
digest: <headerDigest>
timestamp: <epoch milliseconds>
Content-Type: application/x-www-form-urlencoded
```

运费接口还需要业务签名：

```text
passwordCipher = MD5(customerPassword + "jadada236t2")
                 → uppercase hex

businessDigest = Base64(
  raw MD5(customerCode + passwordCipher + privateKey)
)
```

生产不保存 VIP 明文密码；部署前离线生成 `passwordCipher`，运行时直接使用它。

### 2.3 表单编码约束

`bizContent` 必须参与签名后原样发送。Base64 可能包含 `+`，而
`application/x-www-form-urlencoded` 会把未转义的 `+` 解码为空格。

因此表单编码必须把：

```text
+ → %2B
/ → %2F
= → %3D
```

否则服务端会返回 Header 签名失败。实现不得使用会保留裸 `+` 的查询字符串编码器。

### 2.4 轨迹请求和响应

请求业务参数只有：

```json
{
  "billCodes": "waybill-1,waybill-2"
}
```

约束：

- 最多 30 票；
- `billCodes` 最长 500 字符；
- 多票使用英文逗号；
- 轨迹接口不需要 `customerCode` 或业务密码。

响应顶层：

```ts
interface JtTraceResponse {
  code: string;
  msg: string;
  data?: JtTraceItem[] | JtTraceItem | null;
}
```

扫描详情可能包含：

```text
billCode
scanTime
scanCode（可缺失）
scanType
desc
problemType
picUrl[]
scanNetworkName / scanNetworkId
staffName / staffContact
scanNetworkProvince / scanNetworkCity / scanNetworkArea
nextStopName
weight
insuredFee / freight / totalFreight
```

目前没有一票由千易实际生成的 J&T 运单，因此没有验证真实 `scanCode` 语义或跨账号可见性。这不是待猜测项；第一版明确禁止 J&T 轨迹推进状态。

### 2.5 成本接口行为

请求参数：

```ts
interface JtAgingCostRequest {
  paymentType: number;
  expressType: string;
  weight: string;
  totalQuantity: number;

  sendProv: string;
  sendCity: string;
  sendArea: string;

  receiveProv: string;
  receiveCity: string;
  receiveArea: string;

  deliveryType: string;
  goodsType: string;
  offerFee?: string;

  customerCode: string;
  digest: string;
}
```

已验证的平台行为：

- 合法 GMA 起运报价与私有合同的区域价格一致；
- 返回值是不含合同税费的基础金额；
- 地址必须使用 J&T 自有大写/连字符字典，普通 PSGC 名称会匹配失败；
- 非整数重量由 J&T 先向上取整到整公斤后定价；
- 跨越重量档位后，API 可能返回包含小数的金额，不能强制取整为整数；
- 文档中的申报金额参数没有让当前账号返回保险费用；
- GMA 合同账号用于 Davao 起运时，接口可能返回 `code=1` 但费用为零；
- 当前账号成功响应未返回文档声称的预计时效字段。

因此，`code=1` 不足以判定报价成功。业务成功还要求存在正数基础费用。

### 2.6 商业数据保密

仓库是公开 GitHub 仓库。以下信息只保存在服务器 Secret、受控数据库或私有运维记录：

- API 账号、privateKey、客户编码、密码或 passwordCipher；
- 账号专属沙箱 UUID；
- 合同费率表、COD/保险合同费率；
- 真实生产报价样本；
- 合同联系人、证件、银行、邮箱、电话等 PII。

自动化测试必须使用合成账号、合成签名向量和合成金额，不复制真实探针值。

## 3. 系统边界

### 3.1 千易继续负责

- 创建和取消履约订单；
- 决定实际出库仓；
- 创建包裹和运单；
- 回传承运商、运单号与包裹状态；
- 驱动现有 Shipment/Order 状态机；
- 通过现有 `signShipmentWithin` 完成签收。

### 3.2 J&T 模块只负责

- 查询扫描明细；
- 保存只读轨迹事件；
- 生成后台成本估算；
- 提供后台连接健康和错误可见性。

### 3.3 明确非目标

第一版不做：

- J&T Create Order / Cancel Order；
- 电子面单申请；
- J&T 轨迹订阅和公网回调；
- 用 J&T 轨迹覆盖千易状态；
- 用 J&T 预计费用修改顾客运费；
- 自动抓取需要验证码登录的 VIP Dashboard 私有接口；
- 将 GMA 账号价格套用到 Davao 实际仓；
- 将零报价显示成免费；
- 将合同费率硬编码进公开仓库。

## 4. 总体架构

```text
订单确认事务
  └─ 创建 INITIAL 成本快照任务（不调用外部 API）
       └─ 成本 worker
            ├─ 解析计划仓库档案
            ├─ 冻结地址与包装输入
            ├─ 解析 PSGC → J&T 地址映射
            ├─ 调用 /agingCost/get
            └─ 保存结果或明确失败状态

千易出库回调事务
  ├─ 创建/更新 Shipment 与运单号
  ├─ 千易继续写业务 LogisticsEvent
  ├─ 设置明确 trackingProvider
  └─ 创建 FULFILLMENT 成本快照任务
       └─ 成本 worker 按实际仓和最终包裹重新报价

J&T 轨迹 scheduler
  ├─ 选择到期的 JT_CARGO Shipment
  ├─ 按 30 票/500 字符拆批
  ├─ 调用 /logistics/trace
  ├─ 幂等保存信息型 LogisticsEvent
  └─ 更新轮询健康字段，不调用状态机
```

外部请求不得在订单确认或千易回调数据库事务中执行。

## 5. 模块结构

新增后端模块建议：

```text
backend/src/modules/jt-cargo/
  jt-cargo.module.ts
  jt-cargo.config.ts
  jt-cargo.types.ts
  jt-cargo.signing.ts
  jt-cargo.client.ts
  jt-trace.mapper.ts
  jt-trace.service.ts
  jt-trace.scheduler.ts
  jt-cost-input.service.ts
  jt-cost.service.ts
  jt-cost.scheduler.ts
  jt-address-mapper.ts
  jt-admin.controller.ts
```

职责：

- `config`：功能开关、Secret 校验、公开商业参数校验；
- `signing`：纯函数生成 Header 与业务签名；
- `client`：序列化一次、正确表单编码、超时、响应解析和错误分类；
- `trace mapper`：不猜状态，只规范字段与时间；
- `trace service/scheduler`：拆批、轮询公平性、二分隔离坏运单、幂等落库；
- `cost input`：冻结仓库、地址、包装、COD 和保险输入；
- `cost service/scheduler`：异步报价、重试、费用拆分和快照状态；
- `address mapper`：PSGC 候选转换和显式映射；
- `admin controller`：健康、手动刷新、地址映射和手动重查。

## 6. 数据模型

### 6.1 Shipment 扩展

```prisma
enum CarrierTrackingProvider {
  JT_CARGO
}

model Shipment {
  // existing fields remain unchanged
  trackingProvider   CarrierTrackingProvider? @map("tracking_provider")
  trackingCheckedAt  DateTime? @map("tracking_checked_at") @db.Timestamptz(3)
  trackingNextCheckAt DateTime? @map("tracking_next_check_at") @db.Timestamptz(3)
  trackingFailures   Int @default(0) @map("tracking_failures")
  trackingError      String? @map("tracking_error")

  costEstimates ShippingCostEstimate[]

  @@index([trackingProvider, trackingNextCheckAt])
}
```

不再通过 `carrier` 自由文本猜测 J&T。当前千易配置只有一个物流渠道时，新增非敏感配置明确声明该渠道的 tracking provider。手工 Shipment 只有在管理员明确选择 provider 后才进入 J&T 队列。

现有 `Shipment.shippingCost` 不复用为预计成本。它保留给旧数据或未来实际账单；预计值全部进入新快照表。

### 6.2 LogisticsEvent 扩展

```prisma
enum LogisticsEventStatus {
  UNKNOWN
  SHIPPED
  IN_TRANSIT
  OUT_FOR_DELIVERY
  SIGNED
  FAILED_DELIVERY
  RETURNING
  RETURNED
}

enum LogisticsEventSource {
  QIANYI
  JT_CARGO
  ADMIN
}

model LogisticsEvent {
  // existing fields remain unchanged
  source          LogisticsEventSource @default(QIANYI)
  description     String?
  scanCode        String? @map("scan_code")
  scanType        String? @map("scan_type")
  area            String?
  networkName     String? @map("network_name")
  nextStopName    String? @map("next_stop_name")
  problemType     String? @map("problem_type")
  staffName       String? @map("staff_name")
  staffContact    String? @map("staff_contact")
  photoUrls       Json? @map("photo_urls")
  rawPayload      Json? @map("raw_payload")
}
```

所有 J&T 事件第一版写 `normalizedStatus=UNKNOWN`。现有千易事件继续使用原有规范状态并保持现有签收逻辑。

`rawPayload` 在写入前移除账号、签名、请求 Header 和未使用字段；它仍可能含配送 PII，因此只允许后台授权接口读取。

### 6.3 仓库报价档案

```prisma
enum JtWarehouseProfileStatus {
  ACTIVE
  UNCONFIGURED
  DISABLED
}

model JtWarehouseProfile {
  id                 String @id @default(uuid(7)) @db.Uuid
  warehouseId        String @unique @map("warehouse_id") @db.Uuid
  status             JtWarehouseProfileStatus
  credentialKey      String? @map("credential_key")
  currency           String @default("PHP") @db.VarChar(3)
  paymentType        Int? @map("payment_type")
  expressType        String? @map("express_type")
  deliveryType       String? @map("delivery_type")
  goodsType          String? @map("goods_type")
  sendProvince       String? @map("send_province")
  sendCity           String? @map("send_city")
  sendArea           String? @map("send_area")
  createdAt          DateTime @default(now()) @map("created_at") @db.Timestamptz(3)
  updatedAt          DateTime @updatedAt @map("updated_at") @db.Timestamptz(3)

  warehouse     Warehouse @relation(fields: [warehouseId], references: [id], onDelete: Restrict)
  costEstimates ShippingCostEstimate[]

  @@map("jt_warehouse_profiles")
}
```

`credentialKey` 是非敏感配置键，只用于选择服务器 Secret。第一版只支持一个已配置凭据集合；Davao 档案明确为 `UNCONFIGURED`。未来第二个合同账号作为独立扩展，不在第一版泛化 Secret 存储。

`ACTIVE` 档案必须同时具备 J&T 请求所需的 `paymentType`、`expressType`、`deliveryType`、`goodsType` 和三层标准起运地址；这些枚举由受保护的运行时配置创建，不在公开迁移里写账号实值。缺少任一字段时档案不能启用。

实际起运地址不得通过公开迁移种子写入；部署后由受保护的后台或运维命令配置。

### 6.4 地址映射

```prisma
enum JtAddressMappingStatus {
  AUTO_VERIFIED
  MANUAL_VERIFIED
  DISABLED
}

model JtAddressMapping {
  id              String @id @default(uuid(7)) @db.Uuid
  psgcKey         String @unique @map("psgc_key") @db.VarChar(64)
  psgcProvince    String @map("psgc_province")
  psgcCity        String @map("psgc_city")
  psgcBarangay    String? @map("psgc_barangay")
  jtProvince      String @map("jt_province")
  jtCity          String @map("jt_city")
  jtArea          String @map("jt_area")
  status          JtAddressMappingStatus
  verifiedAt      DateTime? @map("verified_at") @db.Timestamptz(3)
  createdAt       DateTime @default(now()) @map("created_at") @db.Timestamptz(3)
  updatedAt       DateTime @updatedAt @map("updated_at") @db.Timestamptz(3)

  @@index([psgcProvince, psgcCity])
  @@map("jt_address_mappings")
}
```

`psgcKey` 是规范化省/市/Barangay 的哈希，避免 PostgreSQL nullable unique 对缺失 Barangay 的歧义。

### 6.5 成本快照

```prisma
enum ShippingCostEstimatePhase {
  INITIAL
  FULFILLMENT
  MANUAL_RECHECK
}

enum ShippingCostEstimateStatus {
  PENDING
  SUCCESS
  PROFILE_UNCONFIGURED
  ADDRESS_UNMAPPED
  MISSING_PACKAGE_DATA
  RATE_UNAVAILABLE
  AMOUNT_MISMATCH
  API_ERROR
}

enum InsuranceKnowledge {
  UNKNOWN
  NOT_INSURED
  INSURED
}

model ShippingCostEstimate {
  id                    String @id @default(uuid(7)) @db.Uuid
  orderId               String @map("order_id") @db.Uuid
  shipmentId            String? @map("shipment_id") @db.Uuid
  warehouseProfileId    String? @map("warehouse_profile_id") @db.Uuid
  phase                 ShippingCostEstimatePhase
  status                ShippingCostEstimateStatus @default(PENDING)
  dedupeKey             String @unique @map("dedupe_key") @db.VarChar(64)
  inputHash             String @map("input_hash") @db.VarChar(64)
  currency              String @default("PHP") @db.VarChar(3)

  totalQuantity         Int? @map("total_quantity")
  actualWeightKg        Decimal? @map("actual_weight_kg") @db.Decimal(12, 3)
  volumetricWeightKg    Decimal? @map("volumetric_weight_kg") @db.Decimal(12, 3)
  submittedWeightKg     Decimal? @map("submitted_weight_kg") @db.Decimal(12, 3)
  pricingWeightKg       Decimal? @map("pricing_weight_kg") @db.Decimal(12, 3)

  estimateSumFreight    Decimal? @map("estimate_sum_freight") @db.Decimal(12, 2)
  baseFreightPreVat     Decimal? @map("base_freight_pre_vat") @db.Decimal(12, 2)
  freightVat            Decimal? @map("freight_vat") @db.Decimal(12, 2)
  codCollectible        Decimal? @map("cod_collectible") @db.Decimal(12, 2)
  codFeePreVat          Decimal? @map("cod_fee_pre_vat") @db.Decimal(12, 2)
  codFeeVat             Decimal? @map("cod_fee_vat") @db.Decimal(12, 2)
  insuranceKnowledge    InsuranceKnowledge @default(UNKNOWN) @map("insurance_knowledge")
  insuranceFee          Decimal? @map("insurance_fee") @db.Decimal(12, 2)
  estimatedTotal        Decimal? @map("estimated_total") @db.Decimal(12, 2)

  jtCode                String? @map("jt_code")
  jtMessage             String? @map("jt_message")
  originSnapshot        Json @map("origin_snapshot")
  destinationSnapshot   Json @map("destination_snapshot")
  packageSnapshot       Json @map("package_snapshot")
  responseSnapshot      Json? @map("response_snapshot")

  attempts              Int @default(0)
  nextAttemptAt         DateTime? @map("next_attempt_at") @db.Timestamptz(3)
  completedAt           DateTime? @map("completed_at") @db.Timestamptz(3)
  createdAt             DateTime @default(now()) @map("created_at") @db.Timestamptz(3)
  updatedAt             DateTime @updatedAt @map("updated_at") @db.Timestamptz(3)

  order             Order @relation(fields: [orderId], references: [id], onDelete: Restrict)
  shipment          Shipment? @relation(fields: [shipmentId], references: [id], onDelete: Restrict)
  warehouseProfile JtWarehouseProfile? @relation(fields: [warehouseProfileId], references: [id], onDelete: Restrict)

  @@index([orderId, createdAt])
  @@index([shipmentId, createdAt])
  @@index([status, nextAttemptAt])
  @@map("shipping_cost_estimates")
}
```

现有模型同时增加 Prisma 反向关系：

```prisma
model Order {
  // existing fields remain unchanged
  shippingCostEstimates ShippingCostEstimate[]
}

model Warehouse {
  // existing fields remain unchanged
  jtWarehouseProfile JtWarehouseProfile?
}
```

`Shipment.costEstimates` 和 `JtWarehouseProfile.costEstimates` 已在上述模型扩展中定义；实现时必须通过 `prisma format` 与 `prisma validate` 验证所有关系成对存在。

快照行同时充当异步任务。调用方先在本地事务里冻结输入并插入 `PENDING` 行，worker 再执行外部请求并更新该行。

`dedupeKey` 包含订单、Shipment、阶段和输入哈希；同一输入重试不会重复建行，输入变化会产生新快照。

成本快照只保存报价所需的路由字段（省、市、Barangay、邮编）和包装数据，不复制收件人姓名、电话、街道门牌、备注或 landmark。`responseSnapshot` 只保存 J&T 响应 allowlist，不保存请求 Header、签名、客户编码或完整请求体。

## 7. 轨迹轮询设计

### 7.1 Provider 赋值

新增非敏感配置将当前千易物流渠道映射为 `JT_CARGO`。千易创建 Shipment 时写入 `trackingProvider`。回调只更新承运商文本时不得清除 provider。

### 7.2 到期选择

定时任务每 5 分钟运行，查询：

```text
trackingProvider = JT_CARGO
trackingNumber IS NOT NULL
trackingNextCheckAt IS NULL OR <= now
Shipment 尚未由千易进入终态
shippedAt 不早于 30 天前
```

排序：

```text
trackingCheckedAt NULLS FIRST
shippedAt ASC
id ASC
```

该排序防止固定的最老 30 票永久占满队列。

### 7.3 拆批

一个请求同时满足：

- 运单数不超过 30；
- 逗号连接后的 `billCodes` 不超过 500 字符。

如果批量请求返回全局“非法运单号”，服务按二分法拆批，直到定位单票坏运单。合法运单仍可更新；单票坏运单记录错误并按较慢节奏重试，不污染其余队列。

### 7.4 轮询节奏

- 新运单：立即查询；
- 活动运单：成功后 15 分钟；
- 可重试网络错误：指数退避，封顶 6 小时；
- 明确非法或账号不可见：24 小时后重试，并在后台提示；
- 千易终态或发货超过 30 天：停止自动轮询；
- 后台手动刷新：同一 Shipment 60 秒限流。

### 7.5 时间与幂等

`scanTime` 没有时区后缀时按菲律宾 `UTC+08:00` 解析。

事件指纹：

```text
SHA-256(
  "JT_CARGO" + billCode + scanTime +
  scanCode + scanType + networkName + desc
)
```

写入 `externalEventId`，使用现有 `(shipmentId, externalEventId)` 唯一键幂等。

### 7.6 状态隔离

J&T 事件始终：

```text
source = JT_CARGO
normalizedStatus = UNKNOWN
```

J&T service 不允许导入或调用：

```text
signShipmentWithin
订单状态机
库存状态机
退款/退货状态机
```

千易 `PUSH_TRACKING_PACKAGE` 仍保留当前行为，包括它自己的已验证签收逻辑。

## 8. 成本报价设计

### 8.1 两个自动时点

#### INITIAL

订单确认事务内冻结：

- 计划仓库；
- 订单地址快照；
- SKU 包装重量、尺寸、包裹数；
- 支付方式和 COD 应收金额；
- 当时的仓库档案 ID 与地址映射输入。

事务只创建 `PENDING` 快照，不等待 J&T。

#### FULFILLMENT

千易出库创建 Shipment 时冻结：

- 实际仓库；
- Shipment 关联的订单行；
- 千易提供的实际包裹数和重量；
- 缺少实际尺寸时保留初始包装快照，并标记数据来源；
- 最终订单地址快照。

一个订单多个 Shipment 时，每个 Shipment 单独生成 FULFILLMENT 快照；后台订单总成本按每个 Shipment 的最新有效快照求和。

### 8.2 包装与计费重

每件包裹：

```text
volumetricWeightKg = lengthCm × widthCm × heightCm ÷ 5000
chargeableWeightKg = max(actualWeightKg, volumetricWeightKg)
```

提交重量是各包裹计费重之和，不预先强制取整；J&T API 自己处理整公斤计价。

以下任一缺失则不猜值：

- 包裹数量；
- 实际重或可用的 SKU 包装重量；
- 用于体积重的必要尺寸。

结果写 `MISSING_PACKAGE_DATA`。

### 8.3 仓库档案门禁

- `ACTIVE`：允许报价；
- `UNCONFIGURED`：写 `PROFILE_UNCONFIGURED`，不发请求；
- `DISABLED`：不自动创建报价任务。

当前实际 Davao 仓必须设为 `UNCONFIGURED`，直到取得该起运仓对应的 J&T 客户账号或费率。禁止使用 GMA 凭据试算后把零值当结果。

### 8.4 地址映射

本站地址是 PSGC 名称字符串。映射顺序：

1. 查精确 `JtAddressMapping`；
2. 若无映射，生成有限的确定性候选：
   - trim；
   - Unicode/标点规范化；
   - uppercase；
   - 省市空格转连字符；
   - `City of X` 转 `X-CITY`；
   - Barangay 保留内容并 uppercase；
3. 每个候选最多请求一次；
4. 首个返回正数报价的候选写入 `AUTO_VERIFIED` 映射；
5. 全部地址匹配失败则写 `ADDRESS_UNMAPPED`。

不得自动枚举无限变体。后台允许运营填写 J&T 标准省、市、区并执行 `MANUAL_RECHECK`；成功后写 `MANUAL_VERIFIED`。

### 8.5 报价成功条件

```text
HTTP = 200
body.code = "1"
base amount exists
base amount > 0
```

基础金额规则：

```text
baseFreightPreVat = estimateCustomerCost ?? estimateSumFreight
```

如果两个字段都存在且不同，保存原值并写 `AMOUNT_MISMATCH`，不得静默选择较低值。

`code=1` 但金额为 0 或负数写 `RATE_UNAVAILABLE`。

### 8.6 税费、COD 和保险

合同百分比不进入公开代码默认值。部署时通过受保护配置提供：

```text
freightVatRate
codFeeRate
codFeeVatRate
```

费用拆分：

```text
freightVat = baseFreightPreVat × freightVatRate

if paymentMethod == COD:
  codCollectible = 服务端权威订单应收金额
  codFeePreVat = codCollectible × codFeeRate
  codFeeVat = codFeePreVat × codFeeVatRate
else:
  codCollectible = 0
  codFeePreVat = 0
  codFeeVat = 0
```

保险规则：

- SLA API 返回的保险估算不代表千易实际下单已投保；
- 只有千易/J&T 明确回传 `INSURED` 与实际保险费用时才计入；
- 未确认时写 `insuranceKnowledge=UNKNOWN`，`insuranceFee=null`；
- UI 显示“预计总成本（保险未确认）”，不能把 null 当 0。

`estimatedTotal` 是当前已知费用之和：基础运费、运费税、COD 费用、COD 税，以及仅在 `INSURED` 时存在的保险费。保险未知时仍可保存已知部分总额，但 API/CSV/UI 必须同时返回 `insuranceKnowledge=UNKNOWN`，不得把该总额描述为最终全包成本。

金额统一使用 Decimal，并保留两位小数；不得强制取整到整数菲律宾比索。

### 8.7 快照展示规则

- 未出库：默认显示最新成功 INITIAL；
- 已出库：默认显示每个 Shipment 的最新成功 FULFILLMENT；
- 保留初始值、出库值与差额；
- 无成功值时显示最新失败状态，而不是回退为 ₱0；
- 手动重查追加 `MANUAL_RECHECK`，不覆盖历史；
- 预计成本永不写入顾客运费或订单总额。

## 9. 管理端与顾客端

### 9.1 订单列表

新增 `Est. logistics cost` 列：

- 成功：PHP 金额；
- 多包裹：Shipment 最新有效值之和；
- 保险未知：金额旁显示提示；
- 失败：显示明确状态徽标；
- 禁止把零金额显示成成功。

状态文案至少覆盖：

```text
Warehouse profile not configured
Address mapping required
Package data incomplete
Carrier rate unavailable
Carrier quote failed
Insurance not confirmed
```

### 9.2 订单抽屉/详情

新增两个区块：

1. **J&T tracking**
   - 最近查询时间；
   - 查询错误；
   - 手动刷新；
   - 扫描时间线；
   - 后台可见原始状态码、网点、问题类型和当前配送员信息。

2. **Logistics cost**
   - INITIAL / FULFILLMENT / MANUAL_RECHECK 时间线；
   - 仓库、地址、包裹和重量快照；
   - 基础运费、税费、COD、保险和总额；
   - 初始与出库差额；
   - 重查入口。

### 9.3 CSV

新增：

```text
initial_cost_status
initial_estimated_total
fulfillment_cost_status
fulfillment_estimated_total
base_freight_pre_vat
freight_vat
cod_fee_pre_vat
cod_fee_vat
insurance_knowledge
insurance_fee
cost_warehouse
cost_currency
```

### 9.4 顾客订单查询

复用现有订单查询验证，不新增公开匿名运单接口。

顾客可见：

- 时间；
- J&T 描述；
- 省、市、区或网点；
- 当前最新事件确属派送阶段时的配送员电话。

顾客不可见：

- 原始 JSON；
- J&T 错误码；
- 历史配送员电话；
- 成本数据；
- 内部映射状态。

由于第一版不映射 J&T `scanCode`，顾客端配送员电话还必须满足保守文本规则和“最新事件”条件；不满足时只在后台显示。

### 9.5 J&T 设置页

管理端提供：

- 功能开关状态；
- 最近轨迹成功/失败时间；
- 最近成本成功/失败时间；
- 到期轮询积压；
- 未知 `scanCode` 计数；
- 未映射地址计数；
- 零报价计数；
- 仓库档案状态；
- 地址映射维护。

不提供 Secret 查看、回显或编辑。

## 10. 后台 API

建议管理端接口：

```text
GET  /admin/jt-cargo/health
POST /admin/shipments/:shipmentId/jt-trace/refresh
GET  /admin/jt-cargo/warehouse-profiles
PUT  /admin/jt-cargo/warehouse-profiles/:id
GET  /admin/jt-cargo/address-mappings
POST /admin/jt-cargo/address-mappings
PUT  /admin/jt-cargo/address-mappings/:id
POST /admin/orders/:orderId/shipping-cost/recheck
```

原则：

- 使用现有后台 RBAC；
- 手动刷新和重查写审计；
- API 响应不包含 Secret、签名或私有 Header；
- 输入只允许受控枚举和长度；
- 地址映射修改不回写顾客原始地址。

## 11. 配置与 Secret

公开配置示意：

```text
JT_CARGO_TRACKING_ENABLED=false
JT_CARGO_COST_ENABLED=false
QIANYI_TRACKING_PROVIDER=JT_CARGO
```

高敏感 Secret：

```text
JT_CARGO_API_ACCOUNT
JT_CARGO_PRIVATE_KEY
JT_CARGO_CUSTOMER_CODE
JT_CARGO_PASSWORD_CIPHER
```

私有商业配置：

```text
JT_CARGO_FREIGHT_VAT_RATE
JT_CARGO_COD_FEE_RATE
JT_CARGO_COD_FEE_VAT_RATE
```

安全要求：

- 无任何 Secret 默认值；
- 功能开关开启时缺配置必须启动失败；
- Secret 只存在服务器 Secret/权限为 600 的部署环境；
- 日志统一以字段名 allowlist 输出，禁止打印请求 Header、完整 `bizContent`、签名或凭据；
- 当前会话中使用过的 VIP 密码和可轮换 privateKey 在正式启用前轮换；
- 轮换后重新生成 `passwordCipher`；
- API 账号即使页面标记为测试，只要生产接受，就按生产凭据管理。

## 12. 错误分类和重试

### 12.1 HTTP 与业务码

J&T 常以 HTTP 200 返回业务错误。客户端必须先解析 JSON，再判断 `code`。

分类：

- `SUCCESS`：业务码成功且业务结果满足正数/有效数据条件；
- `AUTH_ERROR`：API 账号或 Header 签名失败；
- `BUSINESS_AUTH_ERROR`：客户编码或业务签名失败；
- `VALIDATION_ERROR`：地址、运单、枚举或请求参数非法；
- `RATE_UNAVAILABLE`：成功但费用为零/负数；
- `TRANSPORT_ERROR`：超时、连接中断、DNS、TLS、5xx；
- `PARSE_ERROR`：非 JSON 或响应结构不合法。

### 12.2 重试规则

自动重试：

- 连接失败；
- 超时；
- 响应体中断；
- 5xx；
- 明确可重试的限流。

不自动重试：

- 认证错误；
- 地址映射失败；
- 仓库档案未配置；
- 包装数据缺失；
- 零报价；
- 不支持的枚举。

认证错误触发健康告警并暂停对应 worker，防止持续请求。

### 12.3 故障隔离

- J&T 模块异常不回滚千易事务；
- 一票坏运单不阻塞同批其他运单；
- 一个订单报价失败不阻塞其他订单；
- 手动重查产生新快照，不篡改失败证据；
- 所有后台错误文案不包含原始 Secret 或完整请求。

## 13. 测试策略

所有生产代码遵循 TDD。

### 13.1 签名和客户端

- Header digest 使用原始 MD5 字节再 Base64；
- 业务 digest 使用 uppercase password cipher；
- `bizContent` 只序列化一次；
- 签名字符串与发送字符串完全一致；
- Base64 含 `+` 时表单必须输出 `%2B`；
- 不把 MD5 hex 文本误做 Base64；
- HTTP 200 业务失败分类；
- `response.text()` 中断归为 transport error；
- 日志脱敏。

签名向量必须是合成值。

### 13.2 轨迹

- `data` 是数组、对象、null；
- `details` 缺失或为空；
- `scanCode` 缺失；
- `picUrl` 是数组或单值异常；
- UTC+8 时间解析；
- 30 票和 500 字符双门禁；
- 坏运单二分隔离；
- `trackingCheckedAt NULLS FIRST` 公平性；
- 唯一键并发冲突后幂等成功；
- 未知状态仍落库；
- J&T service 不调用签收或订单状态机；
- 顾客端配送员电话隐私门禁。

### 13.3 成本

使用合成价格验证：

- code 成功但零金额为 `RATE_UNAVAILABLE`；
- 两个基础金额字段不一致为 `AMOUNT_MISMATCH`；
- 非整数输入重量保持原值并保存 J&T 结果；
- 体积重除数与多包裹求和；
- 包装缺失不默认填值；
- Davao `UNCONFIGURED` 不发外部请求；
- PSGC 地址候选和显式映射；
- VAT/COD 使用私有配置而非代码默认值；
- 在线支付不计算 COD 费；
- 保险未知保持 null；
- 同一输入幂等，不同输入追加快照；
- 多 Shipment 聚合最新有效 FULFILLMENT；
- 预计值不修改订单总额或顾客运费。

### 13.4 数据库与界面

- 从空库执行所有迁移；
- 从当前生产迁移序列执行增量迁移；
- 迁移时间戳晚于部署时生产最新迁移；
- 轮询队列索引计划；
- 订单列表、抽屉、详情、CSV；
- 设置页 RBAC；
- 顾客查询页只返回允许字段；
- 所有错误状态不会渲染为 ₱0 成功。

### 13.5 真实联调门禁

真实联调不进入自动测试或公开证据。

开启自动轨迹前必须用一票由千易实际生成的 J&T 运单确认：

- 当前 Open Platform 账号可查询该票；
- `data/details` 真实形态；
- `scanTime` 时区；
- `scanCode/scanType`；
- 配送员字段和图片字段；
- 跨账号可见性。

当前没有真实运单，因此自动轨迹开关保持关闭；模块可暗部署、迁移和显示未启用健康状态。

## 14. 发布与回滚

### 14.1 发布顺序

1. 基于部署时最新生产 HEAD 建实现分支；
2. 创建晚于生产最后迁移的加性迁移；
3. 执行 `prisma generate`；
4. 后端、前端、迁移和一次性 PostgreSQL 验证；
5. 部署前检查最近 2–5 分钟结账、确认页、订单与草稿流量；有顾客活跃则让路；
6. 备份数据库、环境和镜像；
7. 两个功能开关关闭状态暗部署；
8. 私下配置新轮换的 Secret、商业费率和仓库档案；
9. 验证后台健康、RBAC、旧订单和千易链路；
10. 成本开关可独立开启；Davao 仍显示未配置；
11. 拿到真实千易运单并通过查询后，才开启自动轨迹。

本设计批准不代表合并、部署、迁移或开启功能的授权。

### 14.2 回滚

- 立即关闭 `JT_CARGO_TRACKING_ENABLED` 和 `JT_CARGO_COST_ENABLED`；
- 旧代码忽略新增表和可空字段；
- 不回滚已应用的加性迁移；
- 恢复旧镜像时保留快照和轨迹数据供审计；
- 千易履约链路不依赖 J&T 模块，因此继续运行。

## 15. 监控

后台健康至少显示：

```text
tracking enabled
cost enabled
last trace success / failure
last cost success / failure
due shipment count
oldest due shipment age
unknown scanCode count
address unmapped count
profile unconfigured count
rate unavailable count
cost API retry backlog
```

结构化日志必须包含 request ID、Shipment/Order 内部 ID 和错误分类，但不得包含完整运单号以外的客户 PII；运单号在普通日志中只保留尾部掩码。

告警：

- 认证错误立即告警并暂停 worker；
- 队列最老任务超过阈值；
- 连续 transport error；
- 零报价或地址未映射比例突增；
- 未知 `scanCode` 首次出现或持续增加。

## 16. 第一版验收条件

第一版只有在以下全部成立时才算完成：

- 千易仍是唯一履约下单和状态权威；
- 公开仓库扫描不到真实凭据、客户编码、合同价格或 PII；
- 签名、表单编码和错误分类测试通过；
- J&T 轨迹只写 `UNKNOWN` 信息事件，不推进状态；
- 轮询满足 30 票/500 字符、幂等、公平和坏票隔离；
- INITIAL 与 FULFILLMENT 快照均为追加式；
- Davao 未配置和零报价不会显示为免费；
- 地址未映射、包装缺失和保险未知都有明确状态；
- 后台和 CSV 展示费用拆分，顾客端不暴露成本；
- 两个功能开关可独立关闭；
- 真实运单联调完成前自动轨迹保持关闭；
- 未经新的发布授权，不执行生产迁移或开启功能。

## 17. 后续增强（不属于第一版）

- J&T 轨迹订阅和签名回调；
- 真实 `scanCode` 验证后的可配置状态映射；
- 多个 J&T 客户账号与 Secret provider；
- Davao 专属合同/费率档案；
- 实际账单导入与 estimated-vs-actual 对账；
- 已投保状态和实际保险费回传；
- 根据稳定地址字典批量预生成 PSGC 映射；
- 经过单独审批的 J&T 直接下单能力。
