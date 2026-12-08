# XCoffee MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 交付单店微信原生小程序咖啡点单 + 轻量后台/吧台接单系统（支付 Mock/V3、取餐号、SSE 推单、杯贴打印、经营看板）。

**Architecture:** pnpm Monorepo：`packages/shared` 承载类型/算价/状态机；`apps/server` 用 Hono + Drizzle + SQLite(WAL) 单进程提供 REST/SSE/Webhook 并静态托管 Admin；`apps/admin` 为 Vite+React 吧台与店长后台；`apps/miniapp` 为微信原生小程序。金额一律用整数“分”，支付成功后原子分配取餐号并异步打印。

**Tech Stack:** Node.js 22、pnpm、TypeScript、Hono、Drizzle ORM、better-sqlite3、Zod、Vitest、Vite、React 19、Tailwind CSS、shadcn/ui、Recharts、微信原生小程序（WXML/WXSS/TS）

**Spec:** `docs/superpowers/specs/2026-12-08-xcoffee-design.md`

## Global Constraints

- Node.js ≥ 22.0.0；包管理器固定 `pnpm@10`
- 金额字段一律 `*_cents: number`（整数分）；时间戳一律 Unix 毫秒
- 营业日时区固定 `Asia/Shanghai`；默认门店 ID 固定 `store_default`
- `PAYMENT_MODE` ∈ `mock` | `wechat_v3`；生产禁止 Mock 确认接口
- 一期仅单店、整单退款；表结构必须含 `store_id`
- 共享包入口：`@xcoffee/shared`；服务端包名：`@xcoffee/server`；后台：`@xcoffee/admin`
- 测试：Vitest；提交信息用 conventional commits（`feat:` / `fix:` / `chore:` / `test:`）
- 品牌色：主色 `#3C2A21`、底 `#FAF7F2`、点缀 `#C87D55`

## File Structure (target)

```text
xcoffee/
├── package.json
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── docker-compose.yml
├── Dockerfile
├── scripts/backup-db.sh
├── packages/shared/
│   ├── package.json
│   ├── tsconfig.json
│   ├── vitest.config.ts
│   └── src/
│       ├── index.ts
│       ├── money.ts
│       ├── biz-date.ts
│       ├── order-status.ts
│       ├── pricing.ts
│       ├── pricing.test.ts
│       ├── order-status.test.ts
│       └── types.ts
├── apps/server/
│   ├── package.json
│   ├── tsconfig.json
│   ├── vitest.config.ts
│   ├── .env.example
│   └── src/
│       ├── index.ts
│       ├── env.ts
│       ├── app.ts
│       ├── db/
│       │   ├── client.ts
│       │   ├── schema.ts
│       │   ├── migrate.ts
│       │   └── seed.ts
│       ├── lib/
│       │   ├── ids.ts
│       │   ├── password.ts
│       │   ├── jwt.ts
│       │   └── errors.ts
│       ├── middleware/
│       │   ├── mp-auth.ts
│       │   └── admin-auth.ts
│       ├── domain/
│       │   ├── catalog.ts
│       │   ├── orders.ts
│       │   ├── payment-fulfillment.ts
│       │   ├── queue.ts
│       │   ├── analytics.ts
│       │   └── subscribe.ts
│       ├── payments/
│       │   ├── types.ts
│       │   ├── mock.ts
│       │   ├── wechat-v3.ts
│       │   └── index.ts
│       ├── printers/
│       │   ├── types.ts
│       │   ├── mock-preview.ts
│       │   ├── feie.ts
│       │   ├── xpyun.ts
│       │   └── index.ts
│       ├── realtime/
│       │   └── order-hub.ts
│       ├── jobs/
│       │   └── expire-orders.ts
│       ├── routes/
│       │   ├── mp.ts
│       │   ├── admin.ts
│       │   └── webhooks.ts
│       └── tests/
│           ├── helpers.ts
│           ├── pricing-order.test.ts
│           ├── payment-idempotency.test.ts
│           ├── pickup-code.test.ts
│           ├── queue.test.ts
│           ├── rbac.test.ts
│           └── analytics.test.ts
├── apps/admin/
│   ├── package.json
│   ├── vite.config.ts
│   ├── index.html
│   ├── tsconfig.json
│   └── src/
│       ├── main.tsx
│       ├── App.tsx
│       ├── index.css
│       ├── lib/api.ts
│       ├── lib/auth.tsx
│       ├── lib/sse.ts
│       ├── components/...
│       └── pages/
│           ├── LoginPage.tsx
│           ├── PosPage.tsx
│           ├── ProductsPage.tsx
│           ├── OptionsPage.tsx
│           ├── OrdersPage.tsx
│           ├── AnalyticsPage.tsx
│           └── SettingsPage.tsx
└── apps/miniapp/
    ├── project.config.json
    ├── tsconfig.json
    ├── package.json
    └── miniprogram/
        ├── app.ts
        ├── app.json
        ├── app.wxss
        ├── utils/api.ts
        ├── utils/auth.ts
        └── pages/
            ├── menu/
            ├── checkout/
            ├── orders/
            ├── order-detail/
            └── profile/
```

---

### Task 1: Monorepo scaffolding

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `.gitignore`, `.nvmrc`
- Create: `packages/shared/package.json`, `packages/shared/tsconfig.json`, `packages/shared/src/index.ts`
- Create: `apps/server/package.json`, `apps/server/tsconfig.json`, `apps/server/src/index.ts`
- Create: `apps/admin/package.json`（占位即可，Task 12 再脚手架）
- Create: `apps/miniapp/package.json`, `apps/miniapp/project.config.json`

**Interfaces:**
- Consumes: 无
- Produces: workspace 可 `pnpm install`；根脚本 `pnpm --filter @xcoffee/shared test` 可用

- [ ] **Step 1: 写入根 workspace 配置**

`pnpm-workspace.yaml`:
```yaml
packages:
  - "apps/*"
  - "packages/*"
```

根 `package.json`:
```json
{
  "name": "xcoffee",
  "private": true,
  "packageManager": "pnpm@10.33.0",
  "engines": { "node": ">=22" },
  "scripts": {
    "dev": "pnpm --filter @xcoffee/server dev",
    "test": "pnpm -r --if-present test",
    "build": "pnpm -r --if-present build",
    "typecheck": "pnpm -r --if-present typecheck"
  }
}
```

`.nvmrc` 内容：`22`  
`.gitignore` 至少包含：`node_modules/`, `dist/`, `data/`, `uploads/`, `.env`, `*.db`, `*.db-*`, `.DS_Store`

`tsconfig.base.json`:
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "skipLibCheck": true,
    "esModuleInterop": true,
    "forceConsistentCasingInFileNames": true,
    "resolveJsonModule": true,
    "declaration": true,
    "declarationMap": true,
    "sourceMap": true
  }
}
```

- [ ] **Step 2: 创建 shared / server 最小包**

`packages/shared/package.json`:
```json
{
  "name": "@xcoffee/shared",
  "version": "0.0.1",
  "private": true,
  "type": "module",
  "main": "./src/index.ts",
  "types": "./src/index.ts",
  "exports": { ".": "./src/index.ts" },
  "scripts": {
    "test": "vitest run",
    "typecheck": "tsc -p tsconfig.json --noEmit"
  },
  "devDependencies": {
    "typescript": "^5.8.2",
    "vitest": "^3.0.9"
  }
}
```

`packages/shared/src/index.ts`:
```ts
export const XCOFFEE_VERSION = "0.0.1";
```

`apps/server/package.json`（依赖在后续任务补齐，此处先挂空入口）:
```json
{
  "name": "@xcoffee/server",
  "version": "0.0.1",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "tsx watch src/index.ts",
    "start": "node --import tsx src/index.ts",
    "test": "vitest run",
    "typecheck": "tsc -p tsconfig.json --noEmit"
  },
  "dependencies": {
    "@xcoffee/shared": "workspace:*"
  },
  "devDependencies": {
    "tsx": "^4.19.3",
    "typescript": "^5.8.2",
    "vitest": "^3.0.9"
  }
}
```

`apps/server/src/index.ts`:
```ts
console.log("xcoffee server scaffold ready");
```

`apps/admin/package.json` / `apps/miniapp/package.json` 先写 private workspace 占位名 `@xcoffee/admin`、`@xcoffee/miniapp`。

- [ ] **Step 3: 安装依赖并验证**

Run: `pnpm install`
Expected: 成功，无 peer 错误阻断

Run: `pnpm --filter @xcoffee/server exec node -e "console.log('ok')"`
Expected: `ok`

- [ ] **Step 4: Commit**

```bash
git add package.json pnpm-workspace.yaml tsconfig.base.json .gitignore .nvmrc pnpm-lock.yaml packages apps
git commit -m "$(cat <<'EOF'
chore: scaffold pnpm monorepo for xcoffee mvp

EOF
)"
```

---

### Task 2: Shared money, biz-date, order status machine

**Files:**
- Create: `packages/shared/src/money.ts`
- Create: `packages/shared/src/biz-date.ts`
- Create: `packages/shared/src/order-status.ts`
- Create: `packages/shared/src/types.ts`
- Create: `packages/shared/src/order-status.test.ts`
- Create: `packages/shared/vitest.config.ts`
- Modify: `packages/shared/src/index.ts`

**Interfaces:**
- Consumes: 无
- Produces:
  - `formatCents(cents: number): string`
  - `getBizDate(nowMs: number, timeZone?: string): string`
  - `OrderStatus` 联合类型与常量
  - `canTransition(from: OrderStatus, to: OrderStatus): boolean`
  - `assertTransition(from: OrderStatus, to: OrderStatus): void`

- [ ] **Step 1: 写失败测试（状态机）**

`packages/shared/src/order-status.test.ts`:
```ts
import { describe, expect, it } from "vitest";
import { assertTransition, canTransition } from "./order-status.js";

describe("order status machine", () => {
  it("allows pending_payment -> paid_waiting", () => {
    expect(canTransition("PENDING_PAYMENT", "PAID_WAITING")).toBe(true);
  });

  it("allows paid_waiting -> making -> ready -> completed", () => {
    expect(canTransition("PAID_WAITING", "MAKING")).toBe(true);
    expect(canTransition("MAKING", "READY_FOR_PICKUP")).toBe(true);
    expect(canTransition("READY_FOR_PICKUP", "COMPLETED")).toBe(true);
  });

  it("rejects paid_waiting -> completed", () => {
    expect(canTransition("PAID_WAITING", "COMPLETED")).toBe(false);
    expect(() => assertTransition("PAID_WAITING", "COMPLETED")).toThrow(/illegal/i);
  });

  it("allows refund path from paid states", () => {
    expect(canTransition("PAID_WAITING", "REFUNDING")).toBe(true);
    expect(canTransition("REFUNDING", "REFUNDED")).toBe(true);
    expect(canTransition("COMPLETED", "REFUNDING")).toBe(true);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @xcoffee/shared test`
Expected: FAIL（模块不存在或导出缺失）

- [ ] **Step 3: 实现 money / biz-date / status / types**

`packages/shared/src/money.ts`:
```ts
export function formatCents(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const yuan = Math.floor(abs / 100);
  const fen = String(abs % 100).padStart(2, "0");
  return `${sign}¥${yuan}.${fen}`;
}
```

`packages/shared/src/biz-date.ts`:
```ts
export function getBizDate(nowMs: number, timeZone = "Asia/Shanghai"): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(nowMs));
}
```

`packages/shared/src/order-status.ts`:
```ts
export const ORDER_STATUSES = [
  "PENDING_PAYMENT",
  "PAID_WAITING",
  "MAKING",
  "READY_FOR_PICKUP",
  "COMPLETED",
  "CANCELLED",
  "REFUNDING",
  "REFUNDED",
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

const TRANSITIONS: Record<OrderStatus, ReadonlySet<OrderStatus>> = {
  PENDING_PAYMENT: new Set(["PAID_WAITING", "CANCELLED"]),
  PAID_WAITING: new Set(["MAKING", "REFUNDING"]),
  MAKING: new Set(["READY_FOR_PICKUP", "REFUNDING"]),
  READY_FOR_PICKUP: new Set(["COMPLETED", "REFUNDING"]),
  COMPLETED: new Set(["REFUNDING"]),
  CANCELLED: new Set(),
  REFUNDING: new Set(["REFUNDED", "PAID_WAITING", "MAKING", "READY_FOR_PICKUP", "COMPLETED"]),
  REFUNDED: new Set(),
};

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return TRANSITIONS[from].has(to);
}

export function assertTransition(from: OrderStatus, to: OrderStatus): void {
  if (!canTransition(from, to)) {
    throw new Error(`Illegal order status transition: ${from} -> ${to}`);
  }
}
```

`packages/shared/src/types.ts` 导出核心字面量类型：`DiningType = "DINE_IN" | "TAKEAWAY"`、`StaffRole = "MANAGER" | "BARISTA"`、`PaymentProviderName = "WECHAT_V3" | "MOCK"`、`PrinterVendor = "FEIE" | "XPYUN" | "MOCK_PREVIEW"`、`PrinterType = "LABEL_CUP" | "RECEIPT"`。

`packages/shared/vitest.config.ts`:
```ts
import { defineConfig } from "vitest/config";
export default defineConfig({ test: { environment: "node" } });
```

`index.ts` 重新导出上述模块。

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm --filter @xcoffee/shared test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/shared
git commit -m "$(cat <<'EOF'
feat(shared): add money helpers and order status machine

EOF
)"
```

---

### Task 3: Shared coffee pricing engine

**Files:**
- Create: `packages/shared/src/pricing.ts`
- Create: `packages/shared/src/pricing.test.ts`
- Modify: `packages/shared/src/index.ts`

**Interfaces:**
- Consumes: `types.ts` 中商品/规格形状
- Produces:
  - `PricingProduct`, `PricingOptionGroup`, `PricingOptionItem`, `CartLineInput`
  - `calculateLinePricing(product, groups, selectedItemIds, quantity): LinePricingResult`
  - `calculateOrderPricing(lines): OrderPricingResult`
  - 校验错误码：`PRODUCT_UNAVAILABLE` | `PRODUCT_SOLD_OUT` | `OPTION_REQUIRED` | `OPTION_INVALID` | `OPTION_SOLD_OUT` | `OPTION_EXCLUDED` | `OPTION_MAX_EXCEEDED`

- [ ] **Step 1: 写失败测试**

`packages/shared/src/pricing.test.ts`（核心用例）:
```ts
import { describe, expect, it } from "vitest";
import { calculateLinePricing, calculateOrderPricing } from "./pricing.js";

const milk = {
  id: "g_milk",
  name: "奶基底",
  selectionType: "SINGLE" as const,
  isRequired: true,
  maxSelect: 1,
  excludedItemIds: [] as string[],
  items: [
    { id: "i_cow", name: "牛奶", priceDeltaCents: 0, isDefault: true, isSoldOut: false },
    { id: "i_oat", name: "燕麦奶", priceDeltaCents: 500, isDefault: false, isSoldOut: false },
  ],
};

const latte = {
  id: "p_latte",
  name: "拿铁",
  basePriceCents: 2800,
  isAvailable: true,
  isSoldOut: false,
};

describe("calculateLinePricing", () => {
  it("adds option deltas and multiplies quantity", () => {
    const line = calculateLinePricing(latte, [milk], ["i_oat"], 2);
    expect(line.unitBasePriceCents).toBe(2800);
    expect(line.unitOptionsDeltaCents).toBe(500);
    expect(line.lineTotalCents).toBe(6600);
    expect(line.optionsSnapshot[0].itemName).toBe("燕麦奶");
  });

  it("rejects sold-out option", () => {
    const soldOutMilk = {
      ...milk,
      items: milk.items.map((i) =>
        i.id === "i_oat" ? { ...i, isSoldOut: true } : i,
      ),
    };
    expect(() => calculateLinePricing(latte, [soldOutMilk], ["i_oat"], 1)).toThrow(
      /OPTION_SOLD_OUT/,
    );
  });

  it("rejects excluded option", () => {
    const coldBrewGroups = [{ ...milk, excludedItemIds: ["i_cow"] }];
    expect(() => calculateLinePricing(latte, coldBrewGroups, ["i_cow"], 1)).toThrow(
      /OPTION_EXCLUDED/,
    );
  });

  it("rejects missing required group", () => {
    expect(() => calculateLinePricing(latte, [milk], [], 1)).toThrow(/OPTION_REQUIRED/);
  });
});

describe("calculateOrderPricing", () => {
  it("sums line totals", () => {
    const order = calculateOrderPricing([
      { product: latte, groups: [milk], optionItemIds: ["i_oat"], quantity: 1 },
      { product: latte, groups: [milk], optionItemIds: ["i_cow"], quantity: 2 },
    ]);
    expect(order.totalCents).toBe(3300 + 5600);
    expect(order.itemCount).toBe(3);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @xcoffee/shared test`
Expected: FAIL（`pricing` 未实现）

- [ ] **Step 3: 实现 pricing.ts**

实现要点：
1. 按 `groups` 校验：必选至少 1；`SINGLE` ≤ 1；`MULTIPLE` ≤ `maxSelect`
2. 每个 `optionItemId` 必须属于某一组且不在 `excludedItemIds`，且 `!isSoldOut`
3. `unitOptionsDeltaCents = sum(selected.priceDeltaCents)`
4. `lineTotalCents = (base + deltas) * quantity`
5. `optionsSnapshot` 按组排序输出 `{ groupId, groupName, itemId, itemName, deltaCents }`
6. 商品 `!isAvailable` → `PRODUCT_UNAVAILABLE`；`isSoldOut` → `PRODUCT_SOLD_OUT`
7. 抛错消息包含错误码字符串，便于服务端映射 HTTP 400

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm --filter @xcoffee/shared test`
Expected: 全部 PASS

- [ ] **Step 5: Commit**

```bash
git add packages/shared
git commit -m "$(cat <<'EOF'
feat(shared): add coffee customization pricing engine

EOF
)"
```

---

### Task 4: Server env, DB schema, migrate, seed

**Files:**
- Create: `apps/server/.env.example`
- Create: `apps/server/src/env.ts`
- Create: `apps/server/src/db/schema.ts`
- Create: `apps/server/src/db/client.ts`
- Create: `apps/server/src/db/migrate.ts`
- Create: `apps/server/src/db/seed.ts`
- Create: `apps/server/src/lib/ids.ts`
- Create: `apps/server/src/lib/password.ts`
- Create: `apps/server/vitest.config.ts`
- Create: `apps/server/src/tests/helpers.ts`
- Modify: `apps/server/package.json`（加入依赖）
- Modify: `apps/server/src/index.ts`

**Interfaces:**
- Consumes: `@xcoffee/shared` 类型常量
- Produces:
  - `getDb(filePath?: string)` → Drizzle DB（`:memory:` 用于测试）
  - `migrate(db)` / `seed(db)`
  - schema 表：`stores`, `staffUsers`, `printers`, `categories`, `products`, `optionGroups`, `optionItems`, `productOptionGroups`, `customers`, `dailyPickupCounters`, `orders`, `orderItems`, `printJobs`
  - Seed 默认：`store_default`、店长 `manager` / 密码 `manager123`、咖啡师 `barista` / `barista123`、虚拟打印机、规格模板与示例商品

- [ ] **Step 1: 安装 server 依赖**

Run:
```bash
pnpm --filter @xcoffee/server add hono drizzle-orm better-sqlite3 zod
pnpm --filter @xcoffee/server add -D @types/better-sqlite3 @types/node drizzle-kit
```

- [ ] **Step 2: 写 schema.ts（完整 13 表）**

按 design spec §3.2 用 `drizzle-orm/sqlite-core` 定义全部表与索引。关键片段：

```ts
import { sqliteTable, text, integer, primaryKey, uniqueIndex, index } from "drizzle-orm/sqlite-core";

export const stores = sqliteTable("stores", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  logoUrl: text("logo_url"),
  address: text("address"),
  phone: text("phone"),
  announcement: text("announcement"),
  bannersJson: text("banners_json").notNull().default("[]"),
  isOpen: integer("is_open").notNull().default(1),
  businessHoursJson: text("business_hours_json").notNull(),
  pickupPrefix: text("pickup_prefix").notNull().default("A"),
  qrCodeUrl: text("qr_code_url"),
  updatedAt: integer("updated_at").notNull(),
});

export const orders = sqliteTable(
  "orders",
  {
    id: text("id").primaryKey(),
    orderNo: text("order_no").notNull().unique(),
    storeId: text("store_id").notNull(),
    customerId: text("customer_id").notNull(),
    bizDate: text("biz_date").notNull(),
    pickupCode: text("pickup_code"),
    diningType: text("dining_type").notNull(),
    status: text("status").notNull(),
    totalCents: integer("total_cents").notNull(),
    paidCents: integer("paid_cents").notNull().default(0),
    refundedCents: integer("refunded_cents").notNull().default(0),
    itemCount: integer("item_count").notNull(),
    customerRemark: text("customer_remark"),
    subscribeGranted: integer("subscribe_granted").notNull().default(0),
    paymentProvider: text("payment_provider").notNull(),
    wxTransactionId: text("wx_transaction_id"),
    wxRefundId: text("wx_refund_id"),
    refundReason: text("refund_reason"),
    paidAt: integer("paid_at"),
    makingAt: integer("making_at"),
    readyAt: integer("ready_at"),
    completedAt: integer("completed_at"),
    refundedAt: integer("refunded_at"),
    expiresAt: integer("expires_at").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => ({
    byStoreBizStatus: index("orders_store_biz_status").on(t.storeId, t.bizDate, t.status),
    byCustomerCreated: index("orders_customer_created").on(t.customerId, t.createdAt),
    byStatusExpires: index("orders_status_expires").on(t.status, t.expiresAt),
  }),
);

// ... remaining tables exactly as design spec
```

`dailyPickupCounters` 使用复合主键 `(storeId, bizDate)`。

- [ ] **Step 3: 实现 client / migrate / seed / password / ids**

`client.ts`：`better-sqlite3` + `drizzle`；若非 memory 则 `pragma journal_mode = WAL`、`foreign_keys = ON`。

`password.ts`：
```ts
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(":");
  const actual = scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
```

`seed.ts`：仅在 `stores` 为空时写入默认门店、2 个员工、1 台 `MOCK_PREVIEW` 打印机、分类（人气/意式/特调/烘焙）、规格组（杯型/温度/糖度/奶基底/加料）、示例商品（拿铁、美式、冷萃、可颂等）及关联。

`helpers.ts`：导出 `createTestDb()` = migrate + seed 内存库。

- [ ] **Step 4: 写种子冒烟测试并跑通**

`apps/server/src/tests/seed.test.ts`:
```ts
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "./helpers.js";
import { products, staffUsers, stores } from "../db/schema.js";
import { verifyPassword } from "../lib/password.js";

describe("seed", () => {
  it("creates default store, staff, and catalog", () => {
    const db = createTestDb();
    const store = db.select().from(stores).all()[0];
    expect(store.id).toBe("store_default");
    const manager = db.select().from(staffUsers).where(eq(staffUsers.username, "manager")).get();
    expect(verifyPassword("manager123", manager!.passwordHash)).toBe(true);
    expect(db.select().from(products).all().length).toBeGreaterThanOrEqual(6);
  });
});
```

Run: `pnpm --filter @xcoffee/server test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/server
git commit -m "$(cat <<'EOF'
feat(server): add sqlite schema, migrate, and demo seed

EOF
)"
```

---

### Task 5: Hono app shell, JWT auth, mp login + bootstrap

**Files:**
- Create: `apps/server/src/app.ts`
- Create: `apps/server/src/lib/jwt.ts`
- Create: `apps/server/src/lib/errors.ts`
- Create: `apps/server/src/middleware/mp-auth.ts`
- Create: `apps/server/src/middleware/admin-auth.ts`
- Create: `apps/server/src/routes/mp.ts`（auth + bootstrap）
- Create: `apps/server/src/domain/catalog.ts`
- Create: `apps/server/src/domain/queue.ts`
- Create: `apps/server/src/tests/bootstrap.test.ts`
- Modify: `apps/server/src/index.ts`, `apps/server/src/env.ts`

**Interfaces:**
- Consumes: schema、seed、`getBizDate`
- Produces:
  - `createApp(deps)` → Hono app
  - `POST /api/mp/auth/login` `{ code }` → `{ token, customer }`
  - `GET /api/mp/bootstrap` → 门店 + 排队杯数 + 分类商品规格树
  - `signCustomerToken` / `signStaffToken` / `verify*Token`
  - env：`JWT_SECRET`, `PORT`, `DATABASE_PATH`, `PAYMENT_MODE`, `MOCK_WX_LOGIN`

- [ ] **Step 1: 写 bootstrap 集成测试（先失败）**

```ts
import { describe, expect, it } from "vitest";
import { createTestApp } from "./helpers.js";

describe("mp bootstrap", () => {
  it("returns store menu and queue cups after login", async () => {
    const { app } = createTestApp();
    const login = await app.request("/api/mp/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: "test-code-1" }),
    });
    expect(login.status).toBe(200);
    const { token } = await login.json();
    const res = await app.request("/api/mp/bootstrap", {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.store.id).toBe("store_default");
    expect(body.queueCups).toBe(0);
    expect(body.categories.length).toBeGreaterThan(0);
    expect(body.categories[0].products[0].optionGroups).toBeDefined();
  });
});
```

扩展 `helpers.ts`：`createTestApp()` 返回 `{ app, db }`，强制 `MOCK_WX_LOGIN=true`、`PAYMENT_MODE=mock`。

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @xcoffee/server test`
Expected: FAIL（路由未实现）

- [ ] **Step 3: 实现 app shell 与 mp auth/bootstrap**

要点：
1. `MOCK_WX_LOGIN=true` 时 `code` 直接映射为稳定 `openid = mock_${code}`，否则调用微信 `jscode2session`
2. JWT payload：顾客 `{ typ: "customer", customerId, storeId }`；员工 `{ typ: "staff", staffId, role, storeId }`
3. `catalog.buildMenuTree(db, storeId)` 组装分类→商品→规格组（应用 `excludedItemIds`）
4. `queue.getStoreQueueCups(db, storeId)` 聚合 `PAID_WAITING|MAKING` 的 `item_count`
5. 错误处理：`AppError(status, code, message)` + 全局 `onError`

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm --filter @xcoffee/server test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/server
git commit -m "$(cat <<'EOF'
feat(server): add mp login and menu bootstrap api

EOF
)"
```

---

### Task 6: Create order with authoritative pricing

**Files:**
- Create: `apps/server/src/domain/orders.ts`
- Create: `apps/server/src/tests/pricing-order.test.ts`
- Modify: `apps/server/src/routes/mp.ts`
- Modify: `apps/server/src/domain/catalog.ts`（按 productId 取计价上下文）

**Interfaces:**
- Consumes: `calculateOrderPricing`, store 营业状态
- Produces:
  - `POST /api/mp/orders` body: `{ diningType, customerRemark?, subscribeGranted?, items: [{ productId, quantity, optionItemIds }] }`
  - 返回 `{ order, payment }`；订单状态 `PENDING_PAYMENT`，`expiresAt = now + 15min`
  - `isStoreAcceptingOrders(store, nowMs): boolean`

- [ ] **Step 1: 写失败测试**

```ts
import { describe, expect, it } from "vitest";
import { createTestApp, loginCustomer, getLatteProduct } from "./helpers.js";

describe("create order", () => {
  it("rejects client-side price tampering by recalculating", async () => {
    const { app, db } = createTestApp();
    const token = await loginCustomer(app);
    const latte = getLatteProduct(db);
    const oat = latte.optionItemIds.oat;
    const res = await app.request("/api/mp/orders", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        diningType: "TAKEAWAY",
        items: [{ productId: latte.id, quantity: 1, optionItemIds: [oat] }],
      }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.order.status).toBe("PENDING_PAYMENT");
    expect(body.order.totalCents).toBe(latte.basePriceCents + 500);
    expect(body.order.pickupCode).toBeNull();
  });

  it("rejects when store is closed", async () => {
    const { app, db } = createTestApp({ closeStore: true });
    const token = await loginCustomer(app);
    const latte = getLatteProduct(db);
    const res = await app.request("/api/mp/orders", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        diningType: "DINE_IN",
        items: [{ productId: latte.id, quantity: 1, optionItemIds: [latte.optionItemIds.cow] }],
      }),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe("STORE_CLOSED");
  });
});
```

- [ ] **Step 2: 跑测试确认失败 → Step 3: 实现 → Step 4: 跑通**

实现 `createOrder`：
1. Zod 校验 body
2. 读门店，校验 `is_open` + 营业时段
3. 加载商品与规格，调用 `calculateOrderPricing`
4. 事务写入 `orders` + `order_items`（快照字段）
5. 调用 `paymentProvider.createJsapiPayment`（Task 7 先放 Mock 占位返回 `{ mode: "mock", orderId }`）

- [ ] **Step 5: Commit**

```bash
git add apps/server
git commit -m "$(cat <<'EOF'
feat(server): create orders with server-side pricing

EOF
)"
```

---

### Task 7: Payment providers, fulfillment, pickup codes, expire job

**Files:**
- Create: `apps/server/src/payments/types.ts`
- Create: `apps/server/src/payments/mock.ts`
- Create: `apps/server/src/payments/wechat-v3.ts`
- Create: `apps/server/src/payments/index.ts`
- Create: `apps/server/src/domain/payment-fulfillment.ts`
- Create: `apps/server/src/jobs/expire-orders.ts`
- Create: `apps/server/src/routes/webhooks.ts`
- Create: `apps/server/src/tests/payment-idempotency.test.ts`
- Create: `apps/server/src/tests/pickup-code.test.ts`
- Modify: `apps/server/src/routes/mp.ts`（mock-pay、sync-payment、cancel）
- Modify: `apps/server/src/app.ts`

**Interfaces:**
- Consumes: orders domain、`getBizDate`、order hub（Task 9 可先 no-op emit）
- Produces:
  - `PaymentProvider` 接口：`createJsapiPayment` / `verifyAndParseWebhook` / `queryOrderPayment` / `refundOrder`
  - `fulfillPaidOrder(db, { orderNo, paidCents, wxTransactionId, provider })`：幂等分号 + 状态流转
  - `POST /api/mp/orders/:id/mock-pay`（仅 mock）
  - `POST /api/webhooks/wechat-pay`
  - `POST /api/mp/orders/:id/sync-payment`
  - `POST /api/mp/orders/:id/cancel`
  - 定时 `expirePendingOrders(db, nowMs)`

- [ ] **Step 1: 写幂等与取餐号测试**

```ts
import { describe, expect, it } from "vitest";
import { createTestApp, loginCustomer, createPaidReadyOrder } from "./helpers.js";

describe("payment fulfillment", () => {
  it("assigns pickup code once under duplicate callbacks", async () => {
    const { app, fulfill } = createTestApp();
    const { orderNo } = await createPaidReadyOrder(app, { pay: false });
    const first = fulfill({ orderNo, paidCents: 3300, wxTransactionId: "tx1" });
    const second = fulfill({ orderNo, paidCents: 3300, wxTransactionId: "tx1" });
    expect(first.pickupCode).toMatch(/^A\d{3}$/);
    expect(second.pickupCode).toBe(first.pickupCode);
    expect(second.alreadyFulfilled).toBe(true);
  });

  it("increments pickup sequence without gaps for concurrent pays", async () => {
    const { app, fulfill } = createTestApp();
    const orders = await Promise.all([
      createPaidReadyOrder(app, { pay: false }),
      createPaidReadyOrder(app, { pay: false }),
      createPaidReadyOrder(app, { pay: false }),
    ]);
    const codes = orders
      .map((o) => fulfill({ orderNo: o.orderNo, paidCents: o.totalCents, wxTransactionId: o.orderNo }).pickupCode)
      .sort();
    expect(codes).toEqual(["A001", "A002", "A003"]);
  });
});
```

另写：`mock-pay` HTTP 用例；过期关单用例；金额不匹配拒绝用例；临界关单后真实扣款恢复/退款分支（按 design §4.2）。

- [ ] **Step 2: 跑测试失败 → Step 3: 实现**

`fulfillPaidOrder` 核心伪实现必须遵守：
```ts
db.transaction(() => {
  const updated = db.run(sql`
    UPDATE orders
    SET status = 'PAID_WAITING', paid_cents = ${paidCents}, paid_at = ${now},
        wx_transaction_id = ${wxTransactionId}, payment_provider = ${provider}, updated_at = ${now}
    WHERE order_no = ${orderNo} AND status = 'PENDING_PAYMENT'
  `);
  if (updated.changes === 0) {
    // handle already paid OR cancelled-after-paid recovery/refund
    return;
  }
  const row = db.run(sql`
    INSERT INTO daily_pickup_counters (store_id, biz_date, current_seq)
    VALUES (${storeId}, ${bizDate}, 1)
    ON CONFLICT(store_id, biz_date)
    DO UPDATE SET current_seq = current_seq + 1
    RETURNING current_seq
  `);
  const pickupCode = `${prefix}${String(row.current_seq).padStart(3, "0")}`;
  // write pickupCode
});
// after commit: emit NEW_ORDER + enqueue print jobs
```

`WechatV3PaymentProvider`：用官方 V3 签名（私钥 PEM 来自 env），一期实现真实 HTTP 调用封装；本地默认 `PAYMENT_MODE=mock`。未配置商户参数时构造函数抛明确错误。

- [ ] **Step 4: 跑测试通过**

Run: `pnpm --filter @xcoffee/server test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/server
git commit -m "$(cat <<'EOF'
feat(server): add payment providers and pickup code fulfillment

EOF
)"
```

---

### Task 8: Queue cups, order query APIs

**Files:**
- Modify: `apps/server/src/domain/queue.ts`
- Modify: `apps/server/src/domain/orders.ts`
- Modify: `apps/server/src/routes/mp.ts`
- Create: `apps/server/src/tests/queue.test.ts`

**Interfaces:**
- Produces:
  - `getStoreQueueCups(db, storeId)`
  - `getAheadCups(db, storeId, paidAt, status)`
  - `GET /api/mp/orders`、`GET /api/mp/orders/:id`（强制 `customer_id` 隔离）

- [ ] **Step 1: 写队列测试**

```ts
it("counts only unpaid-ahead cups for an order detail", async () => {
  // create order A paid (2 cups), order B paid later (1 cup)
  // ahead cups for B === 2; for A === 0 after A ready
});
```

- [ ] **Step 2-4: 实现、跑通、提交**

```bash
git commit -m "$(cat <<'EOF'
feat(server): add queue cups and customer order queries

EOF
)"
```

---

### Task 9: Admin auth, RBAC, SSE hub, POS status transitions

**Files:**
- Create: `apps/server/src/realtime/order-hub.ts`
- Create: `apps/server/src/routes/admin.ts`（auth、active orders、status、sold-out）
- Create: `apps/server/src/tests/rbac.test.ts`
- Create: `apps/server/src/tests/pos-status.test.ts`
- Modify: `apps/server/src/domain/orders.ts`、`payment-fulfillment.ts`（emit 事件）
- Modify: `apps/server/src/domain/subscribe.ts`（出杯订阅消息 stub）

**Interfaces:**
- Produces:
  - `POST /api/admin/auth/login` → staff JWT
  - `GET /api/admin/auth/me`
  - `GET /api/admin/orders/stream` SSE：`NEW_ORDER` / `ORDER_UPDATED` / `PRINT_STATUS_UPDATED` + 25s heartbeat
  - `GET /api/admin/orders/active`
  - `PATCH /api/admin/orders/:id/status` `{ status }`
  - `PATCH /api/admin/products/:id/sold-out`、`PATCH /api/admin/option-items/:id/sold-out`（barista 可用）
  - `requireRole(...roles)` 中间件

- [ ] **Step 1: RBAC + 状态流转测试**

```ts
it("blocks barista from patching store settings", async () => {
  const token = await loginStaff(app, "barista", "barista123");
  const res = await app.request("/api/admin/store", {
    method: "PATCH",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ isOpen: 0 }),
  });
  expect(res.status).toBe(403);
});

it("allows barista to advance PAID_WAITING -> MAKING -> READY_FOR_PICKUP", async () => {
  const { app } = createTestApp();
  const baristaToken = await loginStaff(app, "barista", "barista123");
  const order = await createPaidReadyOrder(app, { pay: true });
  const making = await app.request(`/api/admin/orders/${order.id}/status`, {
    method: "PATCH",
    headers: {
      authorization: `Bearer ${baristaToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ status: "MAKING" }),
  });
  expect(making.status).toBe(200);
  const ready = await app.request(`/api/admin/orders/${order.id}/status`, {
    method: "PATCH",
    headers: {
      authorization: `Bearer ${baristaToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ status: "READY_FOR_PICKUP" }),
  });
  expect(ready.status).toBe(200);
});
```

Task 9 需同时提供最小 `GET/PATCH /api/admin/store`（barista 403，manager 可读写），完整门店设置 UI 仍在 Task 14。状态进入 `READY_FOR_PICKUP` 时调用 `subscribe.sendPickupReady(order)`（无微信凭证时只记日志）。

- [ ] **Step 2-4: 实现 SSE hub（内存 Set\<stream\>）、跑通、提交**

```bash
git commit -m "$(cat <<'EOF'
feat(server): add admin auth, rbac, sse, and pos transitions

EOF
)"
```

---

### Task 10: Printer adapters, auto print, reprint

**Files:**
- Create: `apps/server/src/printers/types.ts`
- Create: `apps/server/src/printers/mock-preview.ts`
- Create: `apps/server/src/printers/feie.ts`
- Create: `apps/server/src/printers/xpyun.ts`
- Create: `apps/server/src/printers/index.ts`
- Create: `apps/server/src/tests/print.test.ts`
- Modify: `apps/server/src/domain/payment-fulfillment.ts`
- Modify: `apps/server/src/routes/admin.ts`（reprint、print-jobs、printers CRUD、test）

**Interfaces:**
- Produces:
  - `PrinterAdapter.print(job): Promise<void>`
  - 支付成功后按杯拆贴：`1/N..N/N`，写入 `print_jobs`
  - `POST /api/admin/orders/:id/reprint` `{ jobType: "LABEL_CUP" | "RECEIPT" }`
  - `GET /api/admin/orders/:id/print-jobs`
  - 失败重试 2 次（3s/10s），SSE `PRINT_STATUS_UPDATED`
  - Feie/Xpyun 可在无凭证时跳过真实 HTTP，用 adapter 内校验 config

- [ ] **Step 1: 测试 Mock 打印机拆贴与补打**

```ts
it("creates one label job per cup after pay", async () => {
  // order with 2 cups => 2 LABEL_CUP jobs SUCCESS via MOCK_PREVIEW
});
```

- [ ] **Step 2-4: 实现、跑通、提交**

```bash
git commit -m "$(cat <<'EOF'
feat(server): add cup-label print adapters and reprint

EOF
)"
```

---

### Task 11: Manager catalog CRUD, uploads, store settings, staff, refund, analytics

**Files:**
- Modify: `apps/server/src/routes/admin.ts`
- Create: `apps/server/src/domain/analytics.ts`
- Create: `apps/server/src/domain/refund.ts`
- Create: `apps/server/src/tests/analytics.test.ts`
- Create: `apps/server/src/tests/refund.test.ts`
- Create: `apps/server/src/tests/catalog-admin.test.ts`

**Interfaces:**
- Produces（均需 `MANAGER`，估清除外）:
  - Categories/Products/OptionGroups CRUD
  - `POST /api/admin/uploads/image`（≤2MB jpg/png/webp → `uploads/`）
  - `GET/PATCH /api/admin/store`、`POST /api/admin/store/qrcode`（mock 生成占位 PNG）
  - Printers CRUD + test
  - Staff list/create/patch
  - `GET /api/admin/orders` 检索
  - `POST /api/admin/orders/:id/refund` `{ reason }`
  - `GET /api/admin/analytics/overview?range=today|7d|30d`

Analytics 返回：
```ts
{
  revenueCents: number;
  orderCount: number;
  cupCount: number;
  avgOrderCents: number;
  trend: { date: string; revenueCents: number; orderCount: number }[];
  topProducts: { productName: string; cupCount: number; revenueCents: number }[];
  hourlyCups: { hour: number; cupCount: number }[]; // 0-23
}
```

退款仅整单；状态经 `REFUNDING` → `REFUNDED`。

- [ ] **Step 1-4: 按 TDD 补齐测试与实现并提交**

```bash
git commit -m "$(cat <<'EOF'
feat(server): add manager catalog, refund, and analytics apis

EOF
)"
```

---

### Task 12: Admin web app scaffold + auth + API client

**Files:**
- Replace/Create: `apps/admin/**`（Vite React TS）
- Create: `apps/admin/src/lib/api.ts`, `auth.tsx`, `main.tsx`, `App.tsx`, `pages/LoginPage.tsx`
- Modify: `apps/server/src/app.ts`（生产托管 `apps/admin/dist`；开发 CORS）
- Modify: 根 `package.json` scripts

**Interfaces:**
- Consumes: admin auth API
- Produces: 可登录的 Admin SPA；`api` helper 自动带 JWT；未登录跳转 `/login`；`BARISTA` 默认进 `/pos`

- [ ] **Step 1: 脚手架**

```bash
cd apps/admin
pnpm create vite . --template react-ts
pnpm add react-router-dom @xcoffee/shared
pnpm add -D tailwindcss @tailwindcss/vite
# 再按 shadcn 初始化（components.json），安装 button/card/input/toast 等基础组件
```

`vite.config.ts` 开发代理 `/api` → `http://127.0.0.1:8787`。

- [ ] **Step 2: 实现 Login + AuthProvider + 受保护路由**

品牌底色 `#FAF7F2`，主按钮 `#3C2A21`。

- [ ] **Step 3: 手动验证**

Run: `pnpm --filter @xcoffee/server dev` 与 `pnpm --filter @xcoffee/admin dev`  
Expected: 用 `manager` / `manager123` 可登录

- [ ] **Step 4: Commit**

```bash
git commit -m "$(cat <<'EOF'
feat(admin): scaffold vite app with staff login

EOF
)"
```

---

### Task 13: Admin POS board (SSE, voice, sold-out, print preview)

**Files:**
- Create: `apps/admin/src/pages/PosPage.tsx`
- Create: `apps/admin/src/lib/sse.ts`
- Create: `apps/admin/src/components/OrderCard.tsx`
- Create: `apps/admin/src/components/SoldOutDrawer.tsx`
- Create: `apps/admin/src/components/CupLabelPreview.tsx`

**Interfaces:**
- Consumes: `/api/admin/orders/stream`, `active`, `status`, `sold-out`, `print-jobs`, `reprint`
- Produces: 三栏看板；语音开关；SSE 重连后刷新；打印失败红提示与补打；虚拟杯贴预览弹窗

- [ ] **Step 1: 实现 SSE client**

```ts
export function connectOrderStream(token: string, handlers: {
  onEvent: (type: string, data: unknown) => void;
  onError?: () => void;
}): () => void {
  const es = new EventSource(`/api/admin/orders/stream?token=${encodeURIComponent(token)}`);
  // 若 EventSource 不便带 Authorization，改为 fetch stream 或 query token（服务端需同时支持）
  // ...
  return () => es.close();
}
```

服务端 SSE 同时支持 `Authorization` 头与 `?token=`（EventSource 限制）。

- [ ] **Step 2: 实现 PosPage 三栏与语音解锁按钮**

新单到达：若语音开启，调用 `speechSynthesis.speak(new SpeechSynthesisUtterance(\`新订单，取餐号 ${code}\`))`。

- [ ] **Step 3: 联调验证（Mock 下单 + POS 出杯）**

Expected: 支付后卡片出现；推进到待取餐成功

- [ ] **Step 4: Commit**

```bash
git commit -m "$(cat <<'EOF'
feat(admin): add realtime pos board with voice and reprint

EOF
)"
```

---

### Task 14: Admin manager pages (products, options, orders, analytics, settings)

**Files:**
- Create: `apps/admin/src/pages/ProductsPage.tsx`
- Create: `apps/admin/src/pages/OptionsPage.tsx`
- Create: `apps/admin/src/pages/OrdersPage.tsx`
- Create: `apps/admin/src/pages/AnalyticsPage.tsx`
- Create: `apps/admin/src/pages/SettingsPage.tsx`
- Modify: `apps/admin/src/App.tsx`（侧边栏；barista 隐藏管理菜单）

**Interfaces:**
- Consumes: Task 11 全部 manager API
- Produces: 完整店长后台；Analytics 用 Recharts 折线/柱状；Settings 含打烊、时段、轮播、小程序码下载、打印机、员工

- [ ] **Step 1: 逐页实现 CRUD 与图表**
- [ ] **Step 2: 角色菜单守卫（前端隐藏 + 后端 403 双保险）**
- [ ] **Step 3: 桌面与 iPad 宽度手动检查**
- [ ] **Step 4: Commit**

```bash
git commit -m "$(cat <<'EOF'
feat(admin): add manager catalog, analytics, and settings pages

EOF
)"
```

---

### Task 15: WeChat native miniapp (menu → pay → track)

**Files:**
- Create: `apps/miniapp/miniprogram/**`
- Create: `apps/miniapp/project.config.json`
- Create: `apps/miniapp/tsconfig.json`
- Create: `apps/miniapp/package.json`（如需）

**Interfaces:**
- Consumes: `/api/mp/*`
- Produces: 5 个页面：`menu` / `checkout` / `orders` / `order-detail` / `profile`
- `app.json` tabBar：点单、订单、我的
- `utils/api.ts` 封装 token；启动时 `wx.login` → `POST /api/mp/auth/login`
- Mock 模式：checkout 调 `mock-pay`；正式模式：`wx.requestPayment`

- [ ] **Step 1: 初始化原生小程序 TypeScript 工程结构**

`project.config.json` 指向 `miniprogram/`；`app.json` 注册页面与 tabBar。

- [ ] **Step 2: 实现 menu 页（分类、客制化半屏、购物袋、排队杯数）**

视觉：底 `#FAF7F2`，主色 `#3C2A21`，点缀 `#C87D55`；估清置灰。

- [ ] **Step 3: 实现 checkout / 支付 / 订单详情进度与 ahead cups / 再来一单**

支付前 `wx.requestSubscribeMessage`（模板 ID 来自 env 配置写进 bootstrap 或本地 config）。

- [ ] **Step 4: 微信开发者工具联调（服务器域名可先勾选不校验 / 本地）**

Expected: Mock 全流程通：点单→支付出号→POS 出杯→详情进度更新

- [ ] **Step 5: Commit**

```bash
git commit -m "$(cat <<'EOF'
feat(miniapp): add native wechat ordering and pickup tracking

EOF
)"
```

---

### Task 16: Docker, static hosting, backup script, README

**Files:**
- Create: `Dockerfile`
- Create: `docker-compose.yml`
- Create: `scripts/backup-db.sh`
- Create: `README.md`
- Modify: `apps/server/src/app.ts`（托管 `admin/dist` + `/uploads`）
- Modify: `apps/server/package.json` build 脚本串联 admin build
- Modify: `apps/server/.env.example` 补齐全部变量说明

**Interfaces:**
- Produces: `docker compose up` 可启动；备份脚本保留 14 天；README 含本地开发、默认账号、Mock 支付说明

- [ ] **Step 1: Dockerfile 多阶段构建**

```dockerfile
FROM node:22-bookworm-slim AS build
# install pnpm, pnpm install, build shared/admin/server
FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app /app
EXPOSE 8787
CMD ["pnpm", "--filter", "@xcoffee/server", "start"]
```

`docker-compose.yml` 挂载 `./data` 与 `./uploads`。

- [ ] **Step 2: backup-db.sh**

```bash
#!/usr/bin/env bash
set -euo pipefail
DB_PATH="${DB_PATH:-./data/xcoffee.db}"
BACKUP_DIR="${BACKUP_DIR:-./data/backups}"
mkdir -p "$BACKUP_DIR"
TS=$(date +%Y%m%d-%H%M%S)
sqlite3 "$DB_PATH" "VACUUM INTO '${BACKUP_DIR}/xcoffee-${TS}.db'"
find "$BACKUP_DIR" -name 'xcoffee-*.db' -mtime +14 -delete
```

- [ ] **Step 3: README 与 `.env.example` 完整变量**

至少：`PORT`, `DATABASE_PATH`, `JWT_SECRET`, `PAYMENT_MODE`, `MOCK_WX_LOGIN`, `WX_APPID`, `WX_SECRET`, `WX_MCH_ID`, `WX_MCH_SERIAL_NO`, `WX_MCH_PRIVATE_KEY_PATH`, `WX_API_V3_KEY`, `WX_NOTIFY_URL`, `WX_SUBSCRIBE_TEMPLATE_ID`, `PUBLIC_BASE_URL`

- [ ] **Step 4: 全量测试**

Run: `pnpm test`
Expected: shared + server 全绿

- [ ] **Step 5: Commit**

```bash
git add Dockerfile docker-compose.yml scripts README.md apps/server/.env.example
git commit -m "$(cat <<'EOF'
chore: add docker deploy, db backup, and project readme

EOF
)"
```

---

## Spec Coverage Checklist

| Spec 需求 | Task |
| --- | --- |
| 微信原生小程序点单/客制化/堂食打包 | 15 |
| 排队等待杯数 | 8, 15 |
| 微信支付 V3 + Mock | 7, 15 |
| 取餐号原子分配与幂等 | 7 |
| 订阅消息取餐提醒 | 9, 15 |
| 商品/规格/估清 | 4, 5, 11, 14 |
| 吧台 SSE + 语音 + 状态流转 | 9, 13 |
| 云打印/虚拟预览/补打 | 10, 13 |
| 整单退款 | 11, 14 |
| 经营看板 | 11, 14 |
| 门店设置/小程序码/员工 RBAC | 11, 12, 14 |
| SQLite WAL 单进程 + 备份 + Docker | 4, 16 |
| shared 算价与状态机 | 2, 3 |
| 超时关单 / 临界扣款兜底 | 7 |

## Execution Notes

1. 严格按 Task 顺序；每个 Task 结束必须测试通过再 commit。
2. 优先 Subagent-Driven：每 Task 新代理，完成后做实现审查。
3. 微信真实支付/订阅消息/小程序码在缺凭证时保持 Mock 路径可用，不得阻断本地闭环。
4. 不要实现 Out of Scope：多店切换、外卖、会员营销、部分退款、进销存。
