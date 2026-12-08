# XCoffee 自有品牌咖啡店线上点单与后台管理系统设计规范

- **日期**：2026-12-08
- **状态**：待用户终审
- **业务定位**：单店堂食 / 自提咖啡小程序点单（门店码 + 取餐号模式）+ 轻量化后台管理与吧台接单平台
- **核心架构目标**：微信原生小程序体验、AI 辅助开发高度友好、单进程极致省资源部署（1 核 1G/2G 云服务器稳定运行，常驻内存 < 100 MB）

---

## 1. 业务范围与边界

### 1.1 一期（MVP）核心范围

1. **微信小程序（顾客端）**
   - 扫描门店小程序码或微信搜索直接进店，无感 `wx.login` 鉴权（不强制绑定手机号）。
   - 浏览门店营业状态、公告、精选轮播图、**当前门店排队等待杯数**、左分类右商品点单菜单。
   - 咖啡客制化选品：支持灵活规格组（杯型、温度、糖度、咖啡豆、奶基底、加料等）、单选/多选、动态加价、默认选中项、商品级与原料级实时估清置灰。
   - 选择就餐方式（堂食 / 打包）、填写订单备注、授权取餐订阅消息。
   - 微信支付 V3（JSAPI）收款，并支持开发/验收期一键切换 Mock 模拟支付。
   - 支付后获得当日流水取餐号（如 `A001`），在订单详情页实时查看四段制作进度与“前方还有 X 杯”，咖啡师出杯后推送微信订阅消息取餐提醒。
   - 历史订单列表与“再来一单”快捷复购。

2. **后台管理平台（Web，桌面端 + 吧台 iPad 自适应）**
   - **吧台实时接单看板（咖啡师默认首页）**：SSE 实时推单、浏览器语音播报、大触控卡片一键推进订单状态（待制作 → 制作中 → 待取餐 → 已完成）、快捷估清抽屉、云杯贴/小票自动打印状态提示与一键补打、虚拟杯贴可视化预览。
   - **商品与规格中心（店长）**：菜单分类管理与排序、咖啡商品增删改与本地图片上传、上下架与今日估清、可复用规格模板（含加价与原料级一键估清）、单品排除特定选项（如冷萃排除“热”）。
   - **订单与退款管理（店长）**：按日期/状态/取餐号检索、查看下单不可变规格快照、发起整单退款、查看打印任务日志与补打。
   - **轻量经营数据看板（店长）**：今日 / 近 7 日 / 近 30 日营业额、有效订单数、总出杯数、客单价、营收趋势图、热销单品 Top 10、24 小时高峰时段出杯分布。
   - **门店运营与权限设置（店长）**：一键营业/打烊开关、每日营业时段配置、首页轮播图与门店公告、门店小程序码生成与 PNG 下载、云打印机配置（飞鹅 / 芯烨 / 虚拟预览）与测试打印、店长与咖啡师账号权限管理。

### 1.2 明确不纳入一期（Out of Scope / YAGNI）

- 多门店切换与 LBS 定位（但所有核心业务表均预留 `store_id` 字段，为二期平滑扩展留口）
- 外卖配送与第三方骑手对接
- 会员储值卡、优惠券、积分/集杯营销体系
- 按杯部分退款（一期统一仅支持整单退款）
- 进销存物料库存扣减（ERP）

---

## 2. 系统总体架构与技术选型

### 2.1 技术栈清单

| 层级 | 技术选型 | 选型理由 |
| --- | --- | --- |
| 顾客端小程序 | 微信原生小程序（WXML + WXSS + TypeScript） | 零跨端框架黑盒与兼容坑，原生对接微信支付/订阅消息/小程序码，微信开发者工具开箱即用 |
| 后台管理端 | Vite + React 19 + TypeScript + Tailwind CSS + shadcn/ui + Recharts | AI 生成与维护准确率最高；纯静态打包后由后端同端口托管，零额外服务端内存 |
| 后端 API 服务 | Node.js 22 LTS + Hono + TypeScript + Drizzle ORM + Zod | 轻量纯函数路由、无重型装饰器样板、无额外二进制引擎开销，单进程常驻内存仅约 50~80 MB |
| 数据库 | SQLite（WAL 模式，通过 `better-sqlite3`） | 零独立数据库进程、单文件部署与热备份、同步事务性能极高，完全满足单店乃至高并发高峰期需求 |
| 实时通信 | SSE（Server-Sent Events） | 标准 HTTP 长连接、原生断线重连、零 Redis/MQ 运维依赖 |
| 密码与鉴权 | Node 原生 `crypto.scrypt` + JWT（`hono/jwt`） | 零原生 C++ 编译依赖、标准无状态鉴权 |
| 共享契约 | `packages/shared`（pnpm workspace） | 共享枚举、DTO、Zod 校验、咖啡客制化计价纯函数与状态机规则 |
| 自动化测试 | Vitest | 极速单元测试与基于内存 SQLite 的后端集成测试 |

### 2.2 运行时部署拓扑

整套服务端运行于**单一 Node.js 进程**中，配合本地 SQLite 数据库文件与本地图片上传目录，通过 Docker Compose 一键启停：

```text
                  ┌──────────────────────┐
                  │   微信小程序（原生）   │
                  └──────────┬───────────┘
                             │ HTTPS / REST API
┌────────────────┐    ┌──────▼───────────────────────────────┐
│ 店长电脑 / 吧台 │───▶│  单进程服务 (Hono + Node.js 22)      │
│ iPad 浏览器    │◀───│  ├─ 静态托管 Admin SPA & 上传图片     │
└────────────────┘SSE │  ├─ REST API (/api/mp/*, /api/admin/*)│
                      │  ├─ 微信支付 V3 回调 Webhook          │
                      │  ├─ SSE 吧台实时推单 + 定时关单任务    │
                      │  └─ 云打印机异步适配器 (HTTP)         │
                      └──────┬───────────────────────────────┘
                             │ Drizzle ORM (WAL)
                      ┌──────▼──────────┐
                      │ data/xcoffee.db │  (+ 每日在线热备份脚本)
                      └─────────────────┘
```

### 2.3 Monorepo 目录结构

```text
xcoffee/
├── apps/
│   ├── miniapp/              # 微信原生小程序（miniprogram/、project.config.json）
│   ├── admin/                # 后台管理与吧台 iPad 接单台（React + Tailwind + shadcn/ui）
│   └── server/               # 轻量单进程后端（Hono + Drizzle + SQLite + 静态托管）
├── packages/
│   └── shared/               # 共享类型、状态机常量、客制化算价纯函数、格式化工具
├── scripts/
│   └── backup-db.sh          # SQLite 在线热备份脚本（保留 14 天）
├── docs/
│   └── superpowers/specs/    # 设计规范文档
├── docker-compose.yml
├── Dockerfile
├── package.json
└── pnpm-workspace.yaml
```

---

## 3. 核心数据模型与业务规则

### 3.1 通用数据约定

- **金额字段**：全部采用 `INTEGER` 存储**整数“分”**（字段名以 `_cents` 结尾），杜绝浮点数精度误差。
- **时间字段**：全部采用 `INTEGER` 存储 **Unix 毫秒时间戳**（`created_at`, `updated_at`, `paid_at` 等），便于 SQLite 索引排序与区间统计。
- **营业日期**：统一采用门店所在时区 `Asia/Shanghai` 计算 `YYYY-MM-DD` 字符串，用于每日取餐号重置与经营报表按日汇总。
- **多店预留**：全部业务主表包含 `store_id`（一期默认关联主店 `store_default`）。

### 3.2 数据库表设计（共 13 张表）

#### 1. `stores`（门店配置表）
| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | TEXT PK | 门店 ID（默认 `store_default`） |
| `name` | TEXT NOT NULL | 门店品牌名称 |
| `logo_url` | TEXT | 门店 Logo URL |
| `address` | TEXT | 门店地址 |
| `phone` | TEXT | 门店联系电话 |
| `announcement` | TEXT | 顶部滚动/提示公告 |
| `banners_json` | TEXT NOT NULL | 首页轮播图数组 JSON：`[{ imageUrl, title, linkProductId? }]` |
| `is_open` | INTEGER NOT NULL | 一键营业开关（1 营业中 / 0 手动打烊） |
| `business_hours_json` | TEXT NOT NULL | 每日营业时段 JSON：`{ start: "08:00", end: "22:00" }` |
| `pickup_prefix` | TEXT NOT NULL | 取餐号前缀（默认 `"A"`） |
| `qr_code_url` | TEXT | 缓存的门店小程序码图片路径 |
| `updated_at` | INTEGER NOT NULL | 更新时间戳 |

#### 2. `staff_users`（后台员工表）
| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | TEXT PK | 员工 ID |
| `store_id` | TEXT NOT NULL | 所属门店 |
| `username` | TEXT UNIQUE NOT NULL | 登录用户名 |
| `password_hash` | TEXT NOT NULL | `scrypt` 盐值与哈希串 |
| `display_name` | TEXT NOT NULL | 显示姓名 |
| `role` | TEXT NOT NULL | `MANAGER`（店长）或 `BARISTA`（咖啡师） |
| `is_active` | INTEGER NOT NULL | 是否启用（1/0） |
| `created_at` | INTEGER NOT NULL | 创建时间 |

#### 3. `printers`（云打印机配置表）
| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | TEXT PK | 打印机 ID |
| `store_id` | TEXT NOT NULL | 所属门店 |
| `name` | TEXT NOT NULL | 备注名称（如“吧台杯贴机”） |
| `vendor` | TEXT NOT NULL | `FEIE` / `XPYUN` / `MOCK_PREVIEW` |
| `printer_type` | TEXT NOT NULL | `LABEL_CUP`（杯贴机）或 `RECEIPT`（出品小票机） |
| `config_json` | TEXT NOT NULL | 厂商凭证 JSON（如 `{ user, ukey, sn }`，虚拟打印机为空对象） |
| `auto_print` | INTEGER NOT NULL | 支付成功是否自动打印（1/0） |
| `is_enabled` | INTEGER NOT NULL | 是否启用（1/0） |
| `updated_at` | INTEGER NOT NULL | 更新时间 |

#### 4. `categories`（菜单分类表）
| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | TEXT PK | 分类 ID |
| `store_id` | TEXT NOT NULL | 所属门店 |
| `name` | TEXT NOT NULL | 分类名称 |
| `sort_order` | INTEGER NOT NULL | 升序排序号 |
| `is_visible` | INTEGER NOT NULL | 是否展示（1/0） |

#### 5. `products`（咖啡商品表）
| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | TEXT PK | 商品 ID |
| `store_id` | TEXT NOT NULL | 所属门店 |
| `category_id` | TEXT NOT NULL | 所属分类 FK |
| `name` | TEXT NOT NULL | 商品名 |
| `subtitle` | TEXT | 副标题/风味简述 |
| `description` | TEXT | 详细介绍 |
| `image_url` | TEXT | 商品主图路径 |
| `base_price_cents` | INTEGER NOT NULL | 基础价格（分） |
| `badge` | TEXT | 标签（如“招牌”、“新品”、“低因”） |
| `is_available` | INTEGER NOT NULL | 上下架状态（1 上架 / 0 下架） |
| `is_sold_out` | INTEGER NOT NULL | 今日估清状态（1 已估清 / 0 可售） |
| `sort_order` | INTEGER NOT NULL | 分类内排序 |
| `created_at` | INTEGER NOT NULL | 创建时间 |
| `updated_at` | INTEGER NOT NULL | 更新时间 |

#### 6. `option_groups`（可复用规格组模板表）
| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | TEXT PK | 规格组 ID |
| `store_id` | TEXT NOT NULL | 所属门店 |
| `name` | TEXT NOT NULL | 组名（如：杯型、温度、糖度、咖啡豆、奶基底、加料） |
| `selection_type` | TEXT NOT NULL | `SINGLE`（单选）或 `MULTIPLE`（多选） |
| `is_required` | INTEGER NOT NULL | 是否必选（1/0） |
| `max_select` | INTEGER NOT NULL | 最多可选数量（单选固定为 1） |
| `sort_order` | INTEGER NOT NULL | 默认排序 |

#### 7. `option_items`（规格选项明细表）
| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | TEXT PK | 选项 ID |
| `group_id` | TEXT NOT NULL | 所属规格组 FK |
| `name` | TEXT NOT NULL | 选项名（如：大杯、燕麦奶、少冰、额外浓缩） |
| `price_delta_cents` | INTEGER NOT NULL | 加价金额（分，可为 0） |
| `is_default` | INTEGER NOT NULL | 是否默认选中（1/0） |
| `is_sold_out` | INTEGER NOT NULL | 原料级一键估清（1 估清 / 0 可选） |
| `sort_order` | INTEGER NOT NULL | 组内排序 |

#### 8. `product_option_groups`（商品与规格组关联表）
| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | TEXT PK | 关联 ID |
| `product_id` | TEXT NOT NULL | 商品 FK |
| `group_id` | TEXT NOT NULL | 规格组 FK |
| `sort_order` | INTEGER NOT NULL | 该商品内的展示顺序 |
| `excluded_item_ids_json` | TEXT NOT NULL | 该商品排除的选项 ID 数组 JSON（如冷萃排除“热饮”） |

> 唯一约束：`UNIQUE(product_id, group_id)`

#### 9. `customers`（小程序顾客表）
| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | TEXT PK | 顾客 ID |
| `openid` | TEXT UNIQUE NOT NULL | 微信 OpenID |
| `nickname` | TEXT | 昵称（可选） |
| `avatar_url` | TEXT | 头像（可选） |
| `created_at` | INTEGER NOT NULL | 首次访问时间 |

#### 10. `daily_pickup_counters`（当日取餐号原子计数器）
| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `store_id` | TEXT NOT NULL | 门店 ID |
| `biz_date` | TEXT NOT NULL | 营业日期 `YYYY-MM-DD`（`Asia/Shanghai`） |
| `current_seq` | INTEGER NOT NULL | 当前已分配最大序号 |

> 主键：`PRIMARY KEY(store_id, biz_date)`

#### 11. `orders`（订单主表）、12. `order_items`（订单快照表）与 13. `print_jobs`（打印任务表）
- **`orders`（订单主表）**：
  - `id` (TEXT PK), `order_no` (TEXT UNIQUE NOT NULL), `store_id` (TEXT NOT NULL), `customer_id` (TEXT NOT NULL), `biz_date` (TEXT NOT NULL)
  - `pickup_code` (TEXT, 支付成功后分配，格式 `{prefix}{seq.padStart(3, '0')}`)
  - `dining_type` (TEXT NOT NULL: `DINE_IN` | `TAKEAWAY`)
  - `status` (TEXT NOT NULL: `PENDING_PAYMENT` | `PAID_WAITING` | `MAKING` | `READY_FOR_PICKUP` | `COMPLETED` | `CANCELLED` | `REFUNDING` | `REFUNDED`)
  - `total_cents` (INTEGER NOT NULL), `paid_cents` (INTEGER NOT NULL DEFAULT 0), `refunded_cents` (INTEGER NOT NULL DEFAULT 0)
  - `item_count` (INTEGER NOT NULL, 订单总杯/件数，加速排队杯数聚合)
  - `customer_remark` (TEXT)
  - `subscribe_granted` (INTEGER NOT NULL DEFAULT 0)
  - `payment_provider` (TEXT NOT NULL: `WECHAT_V3` | `MOCK`)
  - `wx_transaction_id` (TEXT), `wx_refund_id` (TEXT), `refund_reason` (TEXT)
  - `paid_at` (INTEGER), `making_at` (INTEGER), `ready_at` (INTEGER), `completed_at` (INTEGER), `refunded_at` (INTEGER), `expires_at` (INTEGER NOT NULL)
  - `created_at` (INTEGER NOT NULL), `updated_at` (INTEGER NOT NULL)
  - 索引：`(store_id, biz_date, status)`, `(customer_id, created_at DESC)`, `(status, expires_at)`
- **`order_items`（订单不可变明细快照表）**：
  - `id` (TEXT PK), `order_id` (TEXT NOT NULL FK), `product_id` (TEXT NOT NULL)
  - `product_name_snapshot` (TEXT NOT NULL), `product_image_snapshot` (TEXT)
  - `unit_base_price_cents` (INTEGER NOT NULL), `unit_options_delta_cents` (INTEGER NOT NULL)
  - `options_snapshot_json` (TEXT NOT NULL: `[{ groupId, groupName, itemId, itemName, deltaCents }]`)
  - `quantity` (INTEGER NOT NULL), `line_total_cents` (INTEGER NOT NULL)
- **`print_jobs`（打印任务与虚拟预览记录表）**：
  - `id` (TEXT PK), `order_id` (TEXT NOT NULL), `printer_id` (TEXT NOT NULL)
  - `job_type` (TEXT NOT NULL: `LABEL_CUP` | `RECEIPT`)
  - `status` (TEXT NOT NULL: `PENDING` | `SUCCESS` | `FAILED`)
  - `payload_json` (TEXT NOT NULL, 结构化杯贴/小票内容，支持后台可视化渲染预览与补打)
  - `retry_count` (INTEGER NOT NULL DEFAULT 0), `error_message` (TEXT)
  - `created_at` (INTEGER NOT NULL), `updated_at` (INTEGER NOT NULL)

---

## 4. 核心业务流程与容错设计

### 4.1 营业状态与权威算价校验

1. 下单请求体仅接受 `{ diningType, customerRemark, subscribeGranted, items: [{ productId, quantity, optionItemIds }] }`，服务端忽略任何客户端传入金额。
2. 服务端校验链路：
   - 门店处于营业中：`store.is_open === 1` 且当前 `Asia/Shanghai` 时间位于 `business_hours` 起止区间内（支持当日 `start <= now <= end`）。
   - 每个 `product` 必须存在、`is_available === 1` 且 `is_sold_out === 0`。
   - 校验商品挂载的每个 `option_group`：必选组至少选 1 项；单选组不超过 1 项；多选组不超过 `max_select`；所选项均属于对应组、不在 `excluded_item_ids` 内且 `is_sold_out === 0`。
   - 调用 `packages/shared` 中的 `calculateOrderPricing()` 纯函数计算每行 `line_total_cents` 与整单 `total_cents`，写入订单与快照。

### 4.2 支付策略层（`PaymentProvider`）与严格幂等

```ts
interface PaymentProvider {
  createJsapiPayment(params: CreatePaymentParams): Promise<JsapiPayPayload>;
  verifyAndParseWebhook(req: Request): Promise<VerifiedPaymentResult>;
  queryOrderPayment(orderNo: string): Promise<PaymentQueryResult>;
  refundOrder(params: RefundParams): Promise<RefundResult>;
}
```

- **双实现**：
  - `WechatV3PaymentProvider`（`PAYMENT_MODE=wechat_v3`）：完整实现微信支付 V3 JSAPI 下单、RSA-SHA256 回调验签与 AES-256-GCM 解密、主动查单、整单退款。
  - `MockPaymentProvider`（`PAYMENT_MODE=mock`）：开发与演示环境使用，小程序点击“确认模拟支付”后调用专用测试确认接口触发完全相同的后置履约流程（生产环境 `PAYMENT_MODE=wechat_v3` 时禁用 Mock 确认接口）。
- **支付成功事务与幂等保障**：
  1. 校验回调金额 `paidCents === order.totalCents`。
  2. 在单个 SQLite 事务内执行条件更新：`UPDATE orders SET status = 'PAID_WAITING', ... WHERE order_no = ? AND status = 'PENDING_PAYMENT'`。
  3. 若受影响行数为 `0`：若订单已处于 `PAID_WAITING` 及之后状态，说明为重复回调，直接返回成功响应（严格幂等）；若订单因临界点刚被置为 `CANCELLED` 但微信侧已真实扣款，当门店仍在营业时恢复为 `PAID_WAITING` 正常出杯，若已打烊则自动触发原路退款并记录告警日志，避免顾客扣款无单。
  4. 若更新成功，在同一事务内对 `daily_pickup_counters` 执行 `INSERT ... ON CONFLICT(store_id, biz_date) DO UPDATE SET current_seq = current_seq + 1 RETURNING current_seq`，生成 `pickup_code` 回写订单。
  5. 事务提交后，异步触发：① SSE 向吧台广播 `NEW_ORDER`；② 投递云打印机任务。
- **弱网兜底**：小程序支付成功返回后若轮询见订单仍为 `PENDING_PAYMENT`，后端 `POST /api/mp/orders/:id/sync-payment` 主动向微信查单一次并触发同一套状态流转逻辑。
- **超时自动关单**：后端定时任务每 60 秒扫描 `status = 'PENDING_PAYMENT' AND expires_at < now`，批量置为 `CANCELLED`。

### 4.3 排队等待杯数计算规则

- **点单主页（门店全局等待杯数）**：`SELECT COALESCE(SUM(item_count), 0) FROM orders WHERE store_id = ? AND status IN ('PAID_WAITING', 'MAKING')`。
- **顾客订单详情页（前方等待杯数）**：
  - 当订单处于 `PAID_WAITING` 或 `MAKING` 时，计算 `SELECT COALESCE(SUM(item_count), 0) FROM orders WHERE store_id = ? AND status IN ('PAID_WAITING', 'MAKING') AND paid_at < ?`（传入本订单 `paid_at`）。
  - 当订单进入 `READY_FOR_PICKUP` / `COMPLETED` / `CANCELLED` / `REFUNDED` 时返回 `0` 且不展示排队提示。

### 4.4 吧台实时接单（SSE）、语音播报与微信取餐通知

- **SSE 通道**：`GET /api/admin/orders/stream`（需有效后台 JWT），每 25 秒推送心跳注释防代理超时断开；前端断线自动重连，并在每次重连成功后立即调用活跃订单列表接口校准状态，彻底杜绝漏单。
- **事件类型**：`NEW_ORDER`、`ORDER_UPDATED`、`PRINT_STATUS_UPDATED`。
- **吧台语音防静默**：接单台顶部提供醒目的「开启语音播报」切换按钮；首次点击解锁浏览器音频上下文，后续 `NEW_ORDER` 自动播报“您有新的咖啡订单，取餐号 A012”（Web Speech API，若浏览器不支持则降级播放内嵌提示音）。
- **微信订阅消息**：当订单状态流转至 `READY_FOR_PICKUP` 且 `order.subscribe_granted === 1` 时，后端异步调用微信 `cgi-bin/message/subscribe/send` 发送取餐通知（包含取餐号、商品名称摘要、门店提示）；调用失败仅记录告警日志，不阻断出杯流程。

### 4.5 云打印机适配层与故障隔离

- 抽象 `PrinterAdapter` 接口，一期实现 3 个驱动：
  - `FeiePrinterAdapter`（飞鹅云打印 API）
  - `XpyunPrinterAdapter`（芯烨云打印 API）
  - `MockPreviewPrinterAdapter`（虚拟预览器，立即标记 `SUCCESS` 并将杯贴与小票结构化内容存入 `print_jobs`，后台可直接可视化预览）
- **杯贴拆分规则**：针对一笔订单，按 `order_items` 展开总杯数 `N`，依次生成 `1/N` 至 `N/N` 共 `N` 张独立杯贴（展示：大号取餐号、`1/3` 进度、堂食/打包标记、商品名、所有客制化项与备注、下单时间）。
- **容错机制**：打印任务异步投递，失败时自动延迟重试 2 次（3s / 10s）；仍失败则记录 `FAILED` 并通过 SSE 推送 `PRINT_STATUS_UPDATED`，吧台卡片亮红提示「打印失败 · 一键补打」；任意已支付订单均支持人工补打杯贴或小票。

### 4.6 退款规则

- 仅允许 `MANAGER` 角色对处于 `PAID_WAITING`、`MAKING`、`READY_FOR_PICKUP`、`COMPLETED` 状态的订单发起**整单退款**（需填写退款原因）。
- 后端先将订单置为 `REFUNDING` 防重复提交，调用 `PaymentProvider.refundOrder()`；成功后更新为 `REFUNDED` 并记录 `wx_refund_id` 与 `refunded_cents`；若网关失败则回滚至原状态并返回明确错误信息。

---

## 5. REST API 契约概览

### 5.1 顾客小程序端（`/api/mp/*`）

- `POST /api/mp/auth/login`：接收 `wx.login` 的 `code`，换取 `openid`（开发环境支持 `MOCK_WX_LOGIN=true` 免真实 AppSecret 本地联调），签发顾客 JWT。
- `GET /api/mp/bootstrap`：一次拉取门店基础信息、营业状态、轮播图、公告、当前排队杯数、完整分类与商品及挂载规格树（含估清态），减少冷启动请求次数。
- `POST /api/mp/orders`：提交点单、服务端验价下单并返回支付参数（微信 JSAPI 参数或 Mock 支付单信息）。
- `POST /api/mp/orders/:id/mock-pay`：仅在 `PAYMENT_MODE=mock` 时启用，模拟支付成功回调。
- `POST /api/mp/orders/:id/sync-payment`：支付后弱网主动查单同步状态。
- `POST /api/mp/orders/:id/cancel`：取消本人 `PENDING_PAYMENT` 订单。
- `GET /api/mp/orders`：分页查询本人订单列表。
- `GET /api/mp/orders/:id`：查询本人订单详情（含动态“前方还有 X 杯”与最新状态）。

### 5.2 后台管理与吧台端（`/api/admin/*`）

- **认证**：`POST /api/admin/auth/login`、`GET /api/admin/auth/me`
- **吧台接单（`BARISTA` & `MANAGER`）**：
  - `GET /api/admin/orders/stream`（SSE 实时事件流）
  - `GET /api/admin/orders/active`（当前待制作/制作中/待取餐看板数据）
  - `PATCH /api/admin/orders/:id/status`（推进状态：`PAID_WAITING -> MAKING -> READY_FOR_PICKUP -> COMPLETED`）
  - `POST /api/admin/orders/:id/reprint`（手动补打杯贴或小票）
  - `GET /api/admin/orders/:id/print-jobs`（查看打印日志与虚拟杯贴预览内容）
  - `PATCH /api/admin/products/:id/sold-out`（快捷切换商品估清状态）
  - `PATCH /api/admin/option-items/:id/sold-out`（快捷切换原料级估清状态）
- **商品与规格中心（仅 `MANAGER`）**：
  - `GET/POST/PATCH/DELETE /api/admin/categories`
  - `GET/POST/PATCH/DELETE /api/admin/products`
  - `POST /api/admin/uploads/image`（本地图片上传，限制 ≤ 2MB，仅 jpg/png/webp）
  - `GET/POST/PATCH/DELETE /api/admin/option-groups` 及选项明细管理
- **订单财务与数据看板（仅 `MANAGER`）**：
  - `GET /api/admin/orders`（历史订单多条件检索）
  - `POST /api/admin/orders/:id/refund`（整单退款）
  - `GET /api/admin/analytics/overview?range=today|7d|30d`（营收、有效订单、总杯数、客单价、趋势、热销 Top 10、24h 时段分布）
- **门店、硬件与权限设置（仅 `MANAGER`）**：
  - `GET/PATCH /api/admin/store`（门店基础信息、营业开关、营业时段、轮播图与公告）
  - `POST /api/admin/store/qrcode`（调用微信 `wxa/getwxacodeunlimit` 生成门店码并缓存，Mock 模式下生成可预览占位二维码）
  - `GET/POST/PATCH/DELETE /api/admin/printers` + `POST /api/admin/printers/:id/test`
  - `GET/POST/PATCH /api/admin/staff`（管理店长与咖啡师账号）

### 5.3 外部回调

- `POST /api/webhooks/wechat-pay`：接收微信支付 V3 异步通知。

---

## 6. UI/UX 设计蓝图

### 6.1 品牌视觉体系

- **主色调**：深烘咖啡棕 `#3C2A21`（主按钮、重要价格、取餐号）
- **页面底色**：温暖奶油米白 `#FAF7F2` + 纯白卡片 `#FFFFFF`
- **点缀色**：焦糖琥珀 `#C87D55`（招牌徽章、选中态边框、加价标签）
- **状态色**：营业绿 `#2E7D5B`、制作中琥珀 `#D97706`、估清中性灰 `#9CA3AF`、异常告警红 `#DC2626`

### 6.2 微信小程序（C 端）页面规划

1. **点单页（`pages/menu/index`，扫码落地页）**：顶部营业状态/堂食打包切换/前方等待杯数 → 轮播图 → 左侧分类栏 + 右侧商品卡片列表 → 底部悬浮购物袋条与展开清单 → 客制化规格半屏弹窗。
2. **结算确认页（`pages/checkout/index`）**：堂食/打包复核、明细核对、快捷备注标签、支付按钮（拉起订阅消息授权 + 微信支付 / Mock 收银台）。
3. **订单列表页（`pages/orders/index`）**：进行中订单置顶展示取餐号，历史订单支持一键“再来一单”。
4. **取餐进度详情页（`pages/order-detail/index`）**：大号取餐号卡片、四段制作状态条、动态前方等待杯数、商品规格快照与取消按钮。
5. **我的页（`pages/profile/index`）**：顾客轻量卡片、门店营业时间、地址与一键拨打电话。

### 6.3 后台管理平台（Admin Web）双端适配

- **吧台接单台（`/pos`）**：`BARISTA` 登录后直达；针对 iPad 横屏（1024px+）与桌面端优化大号点击区域，按 `待制作` / `制作中` / `待取餐` 三栏展示；顶部常驻语音播报开关、SSE 连接状态、快捷估清抽屉与虚拟杯贴预览弹窗。
- **店长工作台（桌面侧边栏导航）**：涵盖 `/pos`（接单台）、`/products`（商品管理）、`/options`（规格模板）、`/orders`（订单与退款）、`/analytics`（经营看板）、`/settings`（门店/小程序码/打印机/员工权限）。

---

## 7. 安全、运维与测试验收策略

### 7.1 安全与数据保护

- **严格 RBAC 隔离**：后端中间件按 JWT 中的 `role` 强制校验，`BARISTA` 请求任何店长管理接口均返回 `403 Forbidden`。
- **数据隔离**：小程序订单查询/取消接口强制校验 `order.customer_id === auth.customerId`。
- **参数与上传校验**：全接口使用 Zod 校验；上传图片校验文件头与大小（≤ 2MB），使用随机 UUID 文件名存储于独立 `uploads/` 目录。
- **SQLite 热备份**：提供 `scripts/backup-db.sh`，使用 SQLite 在线安全备份能力（`VACUUM INTO`）每日导出时间戳快照并保留最近 14 天，支持挂载宿主机卷持久化。
- **开箱即用种子数据（Seed）**：首次启动自动初始化示例品牌门店（`XCoffee 精品咖啡`）、默认店长与咖啡师测试账号、6 组精品咖啡通用规格模板、10+ 款经典咖啡与烘焙示例商品，以及 1 台默认启用的虚拟杯贴预览打印机。

### 7.2 自动化测试与联调验收

1. **共享层单元测试（Vitest）**：
   - 咖啡客制化算价引擎（多选加价、数量乘法、单品排除选项校验、必选缺失报错、估清原料拦截）。
   - 订单状态机合法转换矩阵与非法流转拦截。
2. **后端 API 集成测试（Vitest + 内存 SQLite）**：
   - 下单服务端验价防篡改、门店打烊拒绝下单。
   - 支付回调幂等测试（重复回调不会生成第二个取餐号或二次打印）。
   - 并发下单支付取餐号唯一递增无跳号测试。
   - 排队等待杯数计算准确性测试。
   - `BARISTA` 与 `MANAGER` 越权访问拦截测试。
   - 整单退款流转与打印机失败重试降级测试。
3. **前端与小程序全链路联调**：
   - Admin Web 验证构建零报错，桌面端与 iPad 视口下完成商品 CRUD、原料估清、接单状态推进、虚拟杯贴预览与经营看板图表渲染。
   - 微信原生小程序在微信开发者工具中配合 `PAYMENT_MODE=mock` 跑通扫码进店 → 客制化点单 → 支付出号 → 吧台实时接单与出杯 → 取餐完成全流程。
