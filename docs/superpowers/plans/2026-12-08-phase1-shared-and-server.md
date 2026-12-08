# XCoffee Phase 1（共享契约层 + 单进程轻量后端服务）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 构建 XCoffee 咖啡点单系统的共享业务契约层（`packages/shared`）与单进程轻量后端服务（`apps/server`），通过完整自动化单元与集成测试验证从扫码拉菜单、客制化算价下单、微信支付 V3/Mock 幂等回调、原子取餐号、排队等待杯数、吧台 SSE 实时推单、云杯贴打印与重试、整单退款到经营数据看板的完整后端闭环。

**Architecture:** 采用 pnpm Monorepo，将类型契约、订单状态机与咖啡客制化算价纯函数沉淀在 `packages/shared` 中，供后端、后台管理端（Phase 2）与小程序端（Phase 3）复用。后端基于 Node.js 22 + Hono + Drizzle ORM + SQLite（WAL 模式）运行于单一进程内，内置 SSE 推单、定时器超时关单、微信支付 V3/Mock 策略层、飞鹅/芯烨/虚拟预览打印适配层与静态资源托管，并通过 `createApp(deps)` 工厂函数支持内存 SQLite 零侵入集成测试。

**Tech Stack:** Node.js 22 LTS, pnpm 10, TypeScript 5, Hono 4, `@hono/node-server`, Drizzle ORM, `better-sqlite3`, Zod, Vitest, Docker Compose

## Global Constraints

- 所有金额均使用整数“分”（`INTEGER`，字段以 `_cents` 结尾），禁止使用浮点数存储或计算金额。
- 所有时间字段统一使用 Unix 毫秒时间戳（`INTEGER`），营业日期 `biz_date` 统一按 `Asia/Shanghai` 时区格式化为 `YYYY-MM-DD`。
- 所有核心业务表均保留 `store_id` 字段（一期默认主店 `store_default`）。
- 下单价格由服务端权威重算，忽略任何客户端传入金额；订单明细必须保存下单瞬间不可变快照（`order_items`）。
- 仅在支付成功落库事务内原子递增 `daily_pickup_counters` 分配取餐号；微信支付回调必须严格幂等；超时关单临界点若微信已真实扣款，营业中恢复为 `PAID_WAITING`，已打烊则自动原路退款。
- 退款一期仅支持**整单退款**，且仅允许 `MANAGER` 对 `PAID_WAITING | MAKING | READY_FOR_PICKUP | COMPLETED` 订单发起。
- 打印任务异步投递，绝不阻塞支付回调，失败自动重试 2 次并向吧台广播失败状态。
- 后台严格执行后端 RBAC 中间件鉴权：`BARISTA` 访问任何 `MANAGER` 专属接口一律返回 `403`。
- 密码使用 Node 原生 `crypto.scrypt` 加盐哈希，不引入原生编译加密依赖。

## 整体三阶段路线图

- **Phase 1（本计划）**：Monorepo 脚手架 + `packages/shared` + `apps/server` 全部后端能力 + 运维热备份与 Docker 部署（独立可测试交付）
- **Phase 2（后续独立计划）**：`apps/admin` 后台管理平台 + 吧台 iPad 实时接单台（React 19 + Tailwind + shadcn/ui + Recharts）
- **Phase 3（后续独立计划）**：`apps/miniapp` 微信原生小程序（WXML + WXSS + TypeScript，5 大核心页面 + 全链路联调）

---

### Task 1: Monorepo 脚手架与 `packages/shared`（类型、状态机、咖啡客制化算价引擎）

**Files:**
- Create: `package.json`
- Create: `pnpm-workspace.yaml`
- Create: `tsconfig.base.json`
- Create: `.gitignore`
- Create: `.env.example`
- Create: `packages/shared/package.json`
- Create: `packages/shared/tsconfig.json`
- Create: `packages/shared/vitest.config.ts`
- Create: `packages/shared/src/types.ts`
- Create: `packages/shared/src/state-machine.ts`
- Create: `packages/shared/src/pricing.ts`
- Create: `packages/shared/src/index.ts`
- Test: `packages/shared/test/state-machine.test.ts`
- Test: `packages/shared/test/pricing.test.ts`

**Interfaces:**
- Consumes: 无（首任务）
- Produces: `@xcoffee/shared` 导出：
  - 枚举/联合类型：`StaffRole`, `DiningType`, `OrderStatus`, `PaymentProviderType`, `PrinterVendor`, `PrinterType`, `PrintJobStatus`, `SelectionType`
  - 数据结构：`OptionItemSnapshot`, `CupLabelPayload`, `ReceiptPayload`, `PricedOrderItem`, `OrderPricingResult`, `OptionGroupRule`, `OptionItemRule`
  - 纯函数：`canTransitionOrderStatus(from, to)`, `canRefundOrderStatus(status)`, `canCancelOrderStatus(status)`, `validateAndPriceCartItem(input)`, `calculateOrderPricing(items)`, `formatCents(cents)`

- [ ] **Step 1: 创建根 Monorepo 配置与 `packages/shared` 工程配置**

写入 `package.json`：
```json
{
  "name": "xcoffee",
  "private": true,
  "packageManager": "pnpm@10.33.0",
  "scripts": {
    "dev:server": "pnpm --filter @xcoffee/server dev",
    "build": "pnpm -r build",
    "test": "pnpm -r test",
    "typecheck": "pnpm -r typecheck"
  }
}
```

写入 `pnpm-workspace.yaml`：
```yaml
packages:
  - "packages/*"
  - "apps/*"
```

写入 `tsconfig.base.json`：
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "resolveJsonModule": true,
    "declaration": true,
    "sourceMap": true
  }
}
```

写入 `.gitignore`：
```gitignore
node_modules/
dist/
data/*.db
data/*.db-wal
data/*.db-shm
uploads/*
!uploads/.gitkeep
backups/
.env
.DS_Store
```

写入 `.env.example`：
```dotenv
PORT=3000
NODE_ENV=development
DB_PATH=./data/xcoffee.db
UPLOAD_DIR=./uploads
JWT_SECRET=change-me-in-production-32-chars-minimum
PAYMENT_MODE=mock
MOCK_WX_LOGIN=true

# 生产环境微信小程序配置
WECHAT_APP_ID=
WECHAT_APP_SECRET=
WECHAT_SUBSCRIBE_TEMPLATE_ID=

# 生产环境微信支付 V3 配置（PAYMENT_MODE=wechat_v3 时必填）
WECHAT_MCH_ID=
WECHAT_MCH_SERIAL_NO=
WECHAT_API_V3_KEY=
WECHAT_PRIVATE_KEY_PEM=
WECHAT_PLATFORM_CERT_PEM=
WECHAT_NOTIFY_URL=https://api.example.com/api/webhooks/wechat-pay
```

写入 `packages/shared/package.json`：
```json
{
  "name": "@xcoffee/shared",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "main": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "exports": {
    ".": {
      "types": "./dist/index.d.ts",
      "import": "./dist/index.js"
    }
  },
  "scripts": {
    "test": "vitest run",
    "typecheck": "tsc --noEmit",
    "build": "tsc"
  },
  "devDependencies": {
    "typescript": "^5.8.2",
    "vitest": "^3.1.1"
  }
}
```

写入 `packages/shared/tsconfig.json`：
```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "rootDir": "src",
    "outDir": "dist"
  },
  "include": ["src"]
}
```

写入 `packages/shared/vitest.config.ts`：
```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
  },
});
```

- [ ] **Step 2: 安装依赖并先编写状态机与算价失败测试（TDD）**

运行：`pnpm install`

写入 `packages/shared/test/state-machine.test.ts`：
```ts
import { describe, expect, it } from 'vitest';
import {
  canCancelOrderStatus,
  canRefundOrderStatus,
  canTransitionOrderStatus,
} from '../src/state-machine.js';

describe('order state machine', () => {
  it('allows valid barista forward transitions', () => {
    expect(canTransitionOrderStatus('PAID_WAITING', 'MAKING')).toBe(true);
    expect(canTransitionOrderStatus('MAKING', 'READY_FOR_PICKUP')).toBe(true);
    expect(canTransitionOrderStatus('READY_FOR_PICKUP', 'COMPLETED')).toBe(true);
  });

  it('rejects skipping or backward transitions', () => {
    expect(canTransitionOrderStatus('PENDING_PAYMENT', 'MAKING')).toBe(false);
    expect(canTransitionOrderStatus('PAID_WAITING', 'COMPLETED')).toBe(false);
    expect(canTransitionOrderStatus('COMPLETED', 'MAKING')).toBe(false);
    expect(canTransitionOrderStatus('CANCELLED', 'MAKING')).toBe(false);
  });

  it('validates refund and cancel eligibility', () => {
    expect(canRefundOrderStatus('PAID_WAITING')).toBe(true);
    expect(canRefundOrderStatus('MAKING')).toBe(true);
    expect(canRefundOrderStatus('READY_FOR_PICKUP')).toBe(true);
    expect(canRefundOrderStatus('COMPLETED')).toBe(true);
    expect(canRefundOrderStatus('PENDING_PAYMENT')).toBe(false);
    expect(canRefundOrderStatus('REFUNDED')).toBe(false);

    expect(canCancelOrderStatus('PENDING_PAYMENT')).toBe(true);
    expect(canCancelOrderStatus('PAID_WAITING')).toBe(false);
  });
});
```

写入 `packages/shared/test/pricing.test.ts`：
```ts
import { describe, expect, it } from 'vitest';
import {
  calculateOrderPricing,
  formatCents,
  validateAndPriceCartItem,
} from '../src/pricing.js';
import type { OptionGroupRule } from '../src/types.js';

const baseGroups: OptionGroupRule[] = [
  {
    id: 'grp_size',
    name: '杯型',
    selectionType: 'SINGLE',
    isRequired: true,
    maxSelect: 1,
    excludedItemIds: [],
    items: [
      { id: 'opt_m', name: '中杯', priceDeltaCents: 0, isSoldOut: false },
      { id: 'opt_l', name: '大杯', priceDeltaCents: 300, isSoldOut: false },
    ],
  },
  {
    id: 'grp_temp',
    name: '温度',
    selectionType: 'SINGLE',
    isRequired: true,
    maxSelect: 1,
    excludedItemIds: ['opt_hot'],
    items: [
      { id: 'opt_ice', name: '正常冰', priceDeltaCents: 0, isSoldOut: false },
      { id: 'opt_hot', name: '热', priceDeltaCents: 0, isSoldOut: false },
    ],
  },
  {
    id: 'grp_milk',
    name: '奶基底',
    selectionType: 'SINGLE',
    isRequired: false,
    maxSelect: 1,
    excludedItemIds: [],
    items: [
      { id: 'opt_oat', name: '燕麦奶', priceDeltaCents: 500, isSoldOut: true },
      { id: 'opt_coconut', name: '椰奶', priceDeltaCents: 300, isSoldOut: false },
    ],
  },
  {
    id: 'grp_addon',
    name: '加料',
    selectionType: 'MULTIPLE',
    isRequired: false,
    maxSelect: 2,
    excludedItemIds: [],
    items: [
      { id: 'opt_shot', name: '额外浓缩', priceDeltaCents: 400, isSoldOut: false },
      { id: 'opt_cream', name: '奶油顶', priceDeltaCents: 300, isSoldOut: false },
      { id: 'opt_syrup', name: '香草糖浆', priceDeltaCents: 200, isSoldOut: false },
    ],
  },
];

describe('coffee pricing engine', () => {
  it('calculates unit and line totals in integer cents with snapshots', () => {
    const item = validateAndPriceCartItem({
      productId: 'prod_latte',
      productName: '冰拿铁',
      productImage: '/uploads/latte.jpg',
      basePriceCents: 2600,
      quantity: 2,
      groups: baseGroups,
      selectedOptionItemIds: ['opt_l', 'opt_ice', 'opt_coconut', 'opt_shot', 'opt_cream'],
    });

    // 2600 + 300 + 0 + 300 + 400 + 300 = 3900 * 2 = 7800
    expect(item.unitBasePriceCents).toBe(2600);
    expect(item.unitOptionsDeltaCents).toBe(1300);
    expect(item.lineTotalCents).toBe(7800);
    expect(item.optionsSnapshot).toHaveLength(5);

    const order = calculateOrderPricing([item]);
    expect(order.totalCents).toBe(7800);
    expect(order.itemCount).toBe(2);
    expect(formatCents(order.totalCents)).toBe('78.00');
  });

  it('rejects missing required option group', () => {
    expect(() =>
      validateAndPriceCartItem({
        productId: 'prod_latte',
        productName: '冰拿铁',
        productImage: null,
        basePriceCents: 2600,
        quantity: 1,
        groups: baseGroups,
        selectedOptionItemIds: ['opt_m'],
      }),
    ).toThrow(/必选规格/);
  });

  it('rejects sold out ingredient option', () => {
    expect(() =>
      validateAndPriceCartItem({
        productId: 'prod_latte',
        productName: '冰拿铁',
        productImage: null,
        basePriceCents: 2600,
        quantity: 1,
        groups: baseGroups,
        selectedOptionItemIds: ['opt_m', 'opt_ice', 'opt_oat'],
      }),
    ).toThrow(/已估清/);
  });

  it('rejects product-excluded option item', () => {
    expect(() =>
      validateAndPriceCartItem({
        productId: 'prod_coldbrew',
        productName: '冷萃',
        productImage: null,
        basePriceCents: 2800,
        quantity: 1,
        groups: baseGroups,
        selectedOptionItemIds: ['opt_m', 'opt_hot'],
      }),
    ).toThrow(/不支持该规格选项/);
  });

  it('rejects exceeding maxSelect for multiple choice group', () => {
    expect(() =>
      validateAndPriceCartItem({
        productId: 'prod_latte',
        productName: '冰拿铁',
        productImage: null,
        basePriceCents: 2600,
        quantity: 1,
        groups: baseGroups,
        selectedOptionItemIds: ['opt_m', 'opt_ice', 'opt_shot', 'opt_cream', 'opt_syrup'],
      }),
    ).toThrow(/最多可选/);
  });
});
```

- [ ] **Step 3: 运行测试确认失败**

Run: `pnpm --filter @xcoffee/shared test`
Expected: FAIL（`../src/state-machine.js` 与 `../src/pricing.js` 尚未创建）

- [ ] **Step 4: 实现 `types.ts`, `state-machine.ts`, `pricing.ts`, `index.ts`**

写入 `packages/shared/src/types.ts`：
```ts
export type StaffRole = 'MANAGER' | 'BARISTA';
export type DiningType = 'DINE_IN' | 'TAKEAWAY';
export type SelectionType = 'SINGLE' | 'MULTIPLE';
export type PaymentProviderType = 'WECHAT_V3' | 'MOCK';
export type PrinterVendor = 'FEIE' | 'XPYUN' | 'MOCK_PREVIEW';
export type PrinterType = 'LABEL_CUP' | 'RECEIPT';
export type PrintJobStatus = 'PENDING' | 'SUCCESS' | 'FAILED';

export type OrderStatus =
  | 'PENDING_PAYMENT'
  | 'PAID_WAITING'
  | 'MAKING'
  | 'READY_FOR_PICKUP'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'REFUNDING'
  | 'REFUNDED';

export interface OptionItemRule {
  id: string;
  name: string;
  priceDeltaCents: number;
  isSoldOut: boolean;
}

export interface OptionGroupRule {
  id: string;
  name: string;
  selectionType: SelectionType;
  isRequired: boolean;
  maxSelect: number;
  excludedItemIds: string[];
  items: OptionItemRule[];
}

export interface OptionItemSnapshot {
  groupId: string;
  groupName: string;
  itemId: string;
  itemName: string;
  deltaCents: number;
}

export interface PricedOrderItem {
  productId: string;
  productNameSnapshot: string;
  productImageSnapshot: string | null;
  unitBasePriceCents: number;
  unitOptionsDeltaCents: number;
  optionsSnapshot: OptionItemSnapshot[];
  quantity: number;
  lineTotalCents: number;
}

export interface OrderPricingResult {
  items: PricedOrderItem[];
  totalCents: number;
  itemCount: number;
}

export interface CupLabelPayload {
  orderNo: string;
  pickupCode: string;
  cupIndex: number;
  totalCups: number;
  diningType: DiningType;
  productName: string;
  optionsText: string;
  remark: string | null;
  paidAtText: string;
}

export interface ReceiptPayload {
  storeName: string;
  orderNo: string;
  pickupCode: string;
  diningType: DiningType;
  totalCents: number;
  itemCount: number;
  remark: string | null;
  paidAtText: string;
  lines: Array<{
    productName: string;
    optionsText: string;
    quantity: number;
    lineTotalCents: number;
  }>;
}
```

写入 `packages/shared/src/state-machine.ts`：
```ts
import type { OrderStatus } from './types.js';

const BARISTA_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  PENDING_PAYMENT: [],
  PAID_WAITING: ['MAKING'],
  MAKING: ['READY_FOR_PICKUP'],
  READY_FOR_PICKUP: ['COMPLETED'],
  COMPLETED: [],
  CANCELLED: [],
  REFUNDING: [],
  REFUNDED: [],
};

const REFUNDABLE_STATUSES = new Set<OrderStatus>([
  'PAID_WAITING',
  'MAKING',
  'READY_FOR_PICKUP',
  'COMPLETED',
]);

export function canTransitionOrderStatus(from: OrderStatus, to: OrderStatus): boolean {
  return BARISTA_TRANSITIONS[from].includes(to);
}

export function canRefundOrderStatus(status: OrderStatus): boolean {
  return REFUNDABLE_STATUSES.has(status);
}

export function canCancelOrderStatus(status: OrderStatus): boolean {
  return status === 'PENDING_PAYMENT';
}
```

写入 `packages/shared/src/pricing.ts`：
```ts
import type {
  OptionGroupRule,
  OptionItemSnapshot,
  OrderPricingResult,
  PricedOrderItem,
} from './types.js';

export class PricingValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PricingValidationError';
  }
}

export interface ValidateCartItemInput {
  productId: string;
  productName: string;
  productImage: string | null;
  basePriceCents: number;
  quantity: number;
  groups: OptionGroupRule[];
  selectedOptionItemIds: string[];
}

export function validateAndPriceCartItem(input: ValidateCartItemInput): PricedOrderItem {
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 99) {
    throw new PricingValidationError(`商品「${input.productName}」数量无效`);
  }
  if (!Number.isInteger(input.basePriceCents) || input.basePriceCents < 0) {
    throw new PricingValidationError(`商品「${input.productName}」价格配置异常`);
  }

  const uniqueSelectedIds = Array.from(new Set(input.selectedOptionItemIds));
  const itemLookup = new Map<
    string,
    { group: OptionGroupRule; item: OptionGroupRule['items'][number] }
  >();

  for (const group of input.groups) {
    const excludedSet = new Set(group.excludedItemIds);
    for (const item of group.items) {
      if (excludedSet.has(item.id)) {
        continue;
      }
      itemLookup.set(item.id, { group, item });
    }
  }

  const selectedByGroup = new Map<string, OptionItemSnapshot[]>();
  for (const itemId of uniqueSelectedIds) {
    const found = itemLookup.get(itemId);
    if (!found) {
      throw new PricingValidationError(
        `商品「${input.productName}」不支持该规格选项（${itemId}）`,
      );
    }
    if (found.item.isSoldOut) {
      throw new PricingValidationError(
        `规格选项「${found.item.name}」已估清，请重新选择`,
      );
    }
    const list = selectedByGroup.get(found.group.id) ?? [];
    list.push({
      groupId: found.group.id,
      groupName: found.group.name,
      itemId: found.item.id,
      itemName: found.item.name,
      deltaCents: found.item.priceDeltaCents,
    });
    selectedByGroup.set(found.group.id, list);
  }

  const orderedSnapshots: OptionItemSnapshot[] = [];
  for (const group of input.groups) {
    const chosen = selectedByGroup.get(group.id) ?? [];
    if (group.isRequired && chosen.length === 0) {
      throw new PricingValidationError(
        `商品「${input.productName}」缺少必选规格「${group.name}」`,
      );
    }
    const maxAllowed = group.selectionType === 'SINGLE' ? 1 : Math.max(1, group.maxSelect);
    if (chosen.length > maxAllowed) {
      throw new PricingValidationError(
        `商品「${input.productName}」规格「${group.name}」最多可选 ${maxAllowed} 项`,
      );
    }
    orderedSnapshots.push(...chosen);
  }

  const unitOptionsDeltaCents = orderedSnapshots.reduce((sum, opt) => sum + opt.deltaCents, 0);
  const unitTotalCents = input.basePriceCents + unitOptionsDeltaCents;
  const lineTotalCents = unitTotalCents * input.quantity;

  return {
    productId: input.productId,
    productNameSnapshot: input.productName,
    productImageSnapshot: input.productImage,
    unitBasePriceCents: input.basePriceCents,
    unitOptionsDeltaCents,
    optionsSnapshot: orderedSnapshots,
    quantity: input.quantity,
    lineTotalCents,
  };
}

export function calculateOrderPricing(items: PricedOrderItem[]): OrderPricingResult {
  if (items.length === 0) {
    throw new PricingValidationError('订单至少包含一件商品');
  }
  const totalCents = items.reduce((sum, item) => sum + item.lineTotalCents, 0);
  const itemCount = items.reduce((sum, item) => sum + item.quantity, 0);
  return { items, totalCents, itemCount };
}

export function formatCents(cents: number): string {
  return (cents / 100).toFixed(2);
}
```

写入 `packages/shared/src/index.ts`：
```ts
export * from './types.js';
export * from './state-machine.js';
export * from './pricing.js';
```

- [ ] **Step 5: 运行测试与类型检查并提交**

Run: `pnpm --filter @xcoffee/shared build && pnpm --filter @xcoffee/shared test && pnpm --filter @xcoffee/shared typecheck`
Expected: PASS（`packages/shared/dist` 构建成功，2 个测试文件全部通过，零 TS 报错）

```bash
git add package.json pnpm-workspace.yaml tsconfig.base.json .gitignore .env.example packages/shared
git commit -m "feat: initialize monorepo and shared coffee pricing & state-machine package"
```

---

### Task 2: `apps/server` 骨架、SQLite WAL 数据库（13 张表）与幂等 Seed

**Files:**
- Create: `apps/server/package.json`
- Create: `apps/server/tsconfig.json`
- Create: `apps/server/vitest.config.ts`
- Create: `apps/server/src/config.ts`
- Create: `apps/server/src/lib/crypto.ts`
- Create: `apps/server/src/lib/time.ts`
- Create: `apps/server/src/db/schema.ts`
- Create: `apps/server/src/db/client.ts`
- Create: `apps/server/src/db/seed.ts`
- Test: `apps/server/test/db-seed.test.ts`

**Interfaces:**
- Consumes: `@xcoffee/shared` 类型
- Produces:
  - `loadConfig(env?)`: `AppConfig`
  - `createDatabase(dbPath: string)`: `{ sqlite: Database.Database, db: AppDb, close(): void }`
  - `seedDatabase(db: AppDb)`: `Promise<void>`（幂等初始化主店、店长/咖啡师、6 组规格模板、10 款示例商品、1 台默认启用虚拟杯贴机）
  - `hashPassword(plain)`, `verifyPassword(plain, stored)`, `generateId(prefix)`, `generateOrderNo()`
  - `getBizDate(nowMs?)`, `isWithinBusinessHours(hours, nowMs?)`, `formatLocalTime(nowMs)`

- [ ] **Step 1: 创建 `apps/server` 配置文件并安装依赖**

写入 `apps/server/package.json`：
```json
{
  "name": "@xcoffee/server",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "tsx watch src/index.ts",
    "build": "tsc",
    "start": "node dist/index.js",
    "test": "vitest run",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "@hono/node-server": "^1.14.0",
    "@xcoffee/shared": "workspace:*",
    "better-sqlite3": "^11.9.1",
    "dotenv": "^16.4.7",
    "drizzle-orm": "^0.41.0",
    "hono": "^4.7.5",
    "zod": "^3.24.2"
  },
  "devDependencies": {
    "@types/better-sqlite3": "^7.6.13",
    "@types/node": "^22.13.10",
    "tsx": "^4.19.3",
    "typescript": "^5.8.2",
    "vitest": "^3.1.1"
  }
}
```

写入 `apps/server/tsconfig.json`：
```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "rootDir": "src",
    "outDir": "dist"
  },
  "include": ["src"]
}
```

写入 `apps/server/vitest.config.ts`：
```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
  },
});
```

运行：`pnpm install`

- [ ] **Step 2: 先编写数据库初始化、WAL、Seed 幂等与时间工具失败测试**

写入 `apps/server/test/db-seed.test.ts`：
```ts
import { describe, expect, it } from 'vitest';
import { createDatabase } from '../src/db/client.js';
import { seedDatabase } from '../src/db/seed.js';
import { categories, optionGroups, printers, products, staffUsers, stores } from '../src/db/schema.js';
import { hashPassword, verifyPassword } from '../src/lib/crypto.js';
import { getBizDate, isWithinBusinessHours } from '../src/lib/time.js';

describe('database initialization and seed', () => {
  it('initializes all 13 tables in memory and seeds idempotently', async () => {
    const { db, sqlite, close } = createDatabase(':memory:');
    try {
      const tables = sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
        .all() as Array<{ name: string }>;
      expect(tables.map((t) => t.name).sort()).toEqual([
        'categories',
        'customers',
        'daily_pickup_counters',
        'option_groups',
        'option_items',
        'order_items',
        'orders',
        'print_jobs',
        'printers',
        'product_option_groups',
        'products',
        'staff_users',
        'stores',
      ]);

      await seedDatabase(db);
      await seedDatabase(db); // 幂等重复执行不重复插入

      expect(db.select().from(stores).all()).toHaveLength(1);
      expect(db.select().from(staffUsers).all()).toHaveLength(2);
      expect(db.select().from(printers).all()).toHaveLength(1);
      expect(db.select().from(categories).all().length).toBeGreaterThanOrEqual(4);
      expect(db.select().from(optionGroups).all()).toHaveLength(6);
      expect(db.select().from(products).all().length).toBeGreaterThanOrEqual(8);
    } finally {
      close();
    }
  });

  it('hashes and verifies password via scrypt', () => {
    const hashed = hashPassword('coffee123!');
    expect(verifyPassword('coffee123!', hashed)).toBe(true);
    expect(verifyPassword('wrong', hashed)).toBe(false);
  });

  it('computes Shanghai biz_date and business hours accurately', () => {
    // 2026-12-08T02:00:00Z === Asia/Shanghai 2026-12-08 10:00:00
    const ts10am = Date.parse('2026-12-08T02:00:00Z');
    expect(getBizDate(ts10am)).toBe('2026-12-08');
    expect(isWithinBusinessHours({ start: '08:00', end: '22:00' }, ts10am)).toBe(true);
    expect(isWithinBusinessHours({ start: '11:00', end: '22:00' }, ts10am)).toBe(false);
  });
});
```

- [ ] **Step 3: 运行测试确认失败**

Run: `pnpm --filter @xcoffee/server test`
Expected: FAIL（模块尚未实现）

- [ ] **Step 4: 实现 `config.ts`, `lib/crypto.ts`, `lib/time.ts`, `db/schema.ts`, `db/client.ts`, `db/seed.ts`**

写入 `apps/server/src/config.ts`：
```ts
import { z } from 'zod';

const configSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DB_PATH: z.string().default('./data/xcoffee.db'),
  UPLOAD_DIR: z.string().default('./uploads'),
  ADMIN_DIST_DIR: z.string().default('../admin/dist'),
  JWT_SECRET: z.string().min(16).default('xcoffee-dev-jwt-secret-please-change'),
  PAYMENT_MODE: z.enum(['mock', 'wechat_v3']).default('mock'),
  MOCK_WX_LOGIN: z
    .string()
    .default('true')
    .transform((v) => v === 'true'),
  WECHAT_APP_ID: z.string().default(''),
  WECHAT_APP_SECRET: z.string().default(''),
  WECHAT_SUBSCRIBE_TEMPLATE_ID: z.string().default(''),
  WECHAT_MCH_ID: z.string().default(''),
  WECHAT_MCH_SERIAL_NO: z.string().default(''),
  WECHAT_API_V3_KEY: z.string().default(''),
  WECHAT_PRIVATE_KEY_PEM: z.string().default(''),
  WECHAT_PLATFORM_CERT_PEM: z.string().default(''),
  WECHAT_NOTIFY_URL: z.string().default(''),
});

export type AppConfig = z.infer<typeof configSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return configSchema.parse(env);
}
```

写入 `apps/server/src/lib/crypto.ts`：
```ts
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export function hashPassword(plain: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(plain, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(plain: string, stored: string): boolean {
  const [salt, keyHex] = stored.split(':');
  if (!salt || !keyHex) return false;
  const derived = scryptSync(plain, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return timingSafeEqual(derived, keyBuf);
}

export function generateId(prefix: string): string {
  return `${prefix}_${randomBytes(8).toString('hex')}`;
}

export function generateOrderNo(nowMs = Date.now()): string {
  const d = new Date(nowMs);
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  const stamp = `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(
    d.getUTCHours(),
  )}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
  const rand = randomBytes(3).toString('hex').toUpperCase();
  return `XC${stamp}${rand}`;
}
```

写入 `apps/server/src/lib/time.ts`：
```ts
const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;

function toShanghaiDate(nowMs = Date.now()): Date {
  return new Date(nowMs + SHANGHAI_OFFSET_MS);
}

export function getBizDate(nowMs = Date.now()): string {
  const d = toShanghaiDate(nowMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatLocalTime(nowMs = Date.now()): string {
  const d = toShanghaiDate(nowMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(
    d.getUTCHours(),
  )}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

export function getLocalHour(nowMs = Date.now()): number {
  return toShanghaiDate(nowMs).getUTCHours();
}

export function isWithinBusinessHours(
  hours: { start: string; end: string },
  nowMs = Date.now(),
): boolean {
  const d = toShanghaiDate(nowMs);
  const curMinutes = d.getUTCHours() * 60 + d.getUTCMinutes();
  const [sh, sm] = hours.start.split(':').map(Number);
  const [eh, em] = hours.end.split(':').map(Number);
  if ([sh, sm, eh, em].some((n) => Number.isNaN(n))) return true;
  const startMinutes = sh * 60 + sm;
  const endMinutes = eh * 60 + em;
  return curMinutes >= startMinutes && curMinutes <= endMinutes;
}
```

写入 `apps/server/src/db/schema.ts`：
```ts
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

export const DEFAULT_STORE_ID = 'store_default';

export const stores = sqliteTable('stores', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  logoUrl: text('logo_url'),
  address: text('address'),
  phone: text('phone'),
  announcement: text('announcement'),
  bannersJson: text('banners_json').notNull().default('[]'),
  isOpen: integer('is_open').notNull().default(1),
  businessHoursJson: text('business_hours_json')
    .notNull()
    .default('{"start":"08:00","end":"22:00"}'),
  pickupPrefix: text('pickup_prefix').notNull().default('A'),
  qrCodeUrl: text('qr_code_url'),
  updatedAt: integer('updated_at').notNull(),
});

export const staffUsers = sqliteTable('staff_users', {
  id: text('id').primaryKey(),
  storeId: text('store_id').notNull(),
  username: text('username').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  displayName: text('display_name').notNull(),
  role: text('role').notNull(), // MANAGER | BARISTA
  isActive: integer('is_active').notNull().default(1),
  createdAt: integer('created_at').notNull(),
});

export const printers = sqliteTable('printers', {
  id: text('id').primaryKey(),
  storeId: text('store_id').notNull(),
  name: text('name').notNull(),
  vendor: text('vendor').notNull(), // FEIE | XPYUN | MOCK_PREVIEW
  printerType: text('printer_type').notNull(), // LABEL_CUP | RECEIPT
  configJson: text('config_json').notNull().default('{}'),
  autoPrint: integer('auto_print').notNull().default(1),
  isEnabled: integer('is_enabled').notNull().default(1),
  updatedAt: integer('updated_at').notNull(),
});

export const categories = sqliteTable('categories', {
  id: text('id').primaryKey(),
  storeId: text('store_id').notNull(),
  name: text('name').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  isVisible: integer('is_visible').notNull().default(1),
});

export const products = sqliteTable('products', {
  id: text('id').primaryKey(),
  storeId: text('store_id').notNull(),
  categoryId: text('category_id')
    .notNull()
    .references(() => categories.id, { onDelete: 'restrict' }),
  name: text('name').notNull(),
  subtitle: text('subtitle'),
  description: text('description'),
  imageUrl: text('image_url'),
  basePriceCents: integer('base_price_cents').notNull(),
  badge: text('badge'),
  isAvailable: integer('is_available').notNull().default(1),
  isSoldOut: integer('is_sold_out').notNull().default(0),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const optionGroups = sqliteTable('option_groups', {
  id: text('id').primaryKey(),
  storeId: text('store_id').notNull(),
  name: text('name').notNull(),
  selectionType: text('selection_type').notNull(), // SINGLE | MULTIPLE
  isRequired: integer('is_required').notNull().default(1),
  maxSelect: integer('max_select').notNull().default(1),
  sortOrder: integer('sort_order').notNull().default(0),
});

export const optionItems = sqliteTable('option_items', {
  id: text('id').primaryKey(),
  groupId: text('group_id')
    .notNull()
    .references(() => optionGroups.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  priceDeltaCents: integer('price_delta_cents').notNull().default(0),
  isDefault: integer('is_default').notNull().default(0),
  isSoldOut: integer('is_sold_out').notNull().default(0),
  sortOrder: integer('sort_order').notNull().default(0),
});

export const productOptionGroups = sqliteTable(
  'product_option_groups',
  {
    id: text('id').primaryKey(),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    groupId: text('group_id')
      .notNull()
      .references(() => optionGroups.id, { onDelete: 'cascade' }),
    sortOrder: integer('sort_order').notNull().default(0),
    excludedItemIdsJson: text('excluded_item_ids_json').notNull().default('[]'),
  },
  (table) => [uniqueIndex('uq_product_option_group').on(table.productId, table.groupId)],
);

export const customers = sqliteTable('customers', {
  id: text('id').primaryKey(),
  openid: text('openid').notNull().unique(),
  nickname: text('nickname'),
  avatarUrl: text('avatar_url'),
  createdAt: integer('created_at').notNull(),
});

export const dailyPickupCounters = sqliteTable(
  'daily_pickup_counters',
  {
    storeId: text('store_id').notNull(),
    bizDate: text('biz_date').notNull(),
    currentSeq: integer('current_seq').notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.storeId, table.bizDate] })],
);

export const orders = sqliteTable(
  'orders',
  {
    id: text('id').primaryKey(),
    orderNo: text('order_no').notNull().unique(),
    storeId: text('store_id').notNull(),
    customerId: text('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'restrict' }),
    bizDate: text('biz_date').notNull(),
    pickupCode: text('pickup_code'),
    diningType: text('dining_type').notNull(), // DINE_IN | TAKEAWAY
    status: text('status').notNull(),
    totalCents: integer('total_cents').notNull(),
    paidCents: integer('paid_cents').notNull().default(0),
    refundedCents: integer('refunded_cents').notNull().default(0),
    itemCount: integer('item_count').notNull(),
    customerRemark: text('customer_remark'),
    subscribeGranted: integer('subscribe_granted').notNull().default(0),
    paymentProvider: text('payment_provider').notNull(), // WECHAT_V3 | MOCK
    wxTransactionId: text('wx_transaction_id'),
    wxRefundId: text('wx_refund_id'),
    refundReason: text('refund_reason'),
    paidAt: integer('paid_at'),
    makingAt: integer('making_at'),
    readyAt: integer('ready_at'),
    completedAt: integer('completed_at'),
    refundedAt: integer('refunded_at'),
    expiresAt: integer('expires_at').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    index('idx_orders_store_date_status').on(table.storeId, table.bizDate, table.status),
    index('idx_orders_customer_created').on(table.customerId, table.createdAt),
    index('idx_orders_status_expires').on(table.status, table.expiresAt),
  ],
);

export const orderItems = sqliteTable('order_items', {
  id: text('id').primaryKey(),
  orderId: text('order_id')
    .notNull()
    .references(() => orders.id, { onDelete: 'cascade' }),
  productId: text('product_id').notNull(),
  productNameSnapshot: text('product_name_snapshot').notNull(),
  productImageSnapshot: text('product_image_snapshot'),
  unitBasePriceCents: integer('unit_base_price_cents').notNull(),
  unitOptionsDeltaCents: integer('unit_options_delta_cents').notNull(),
  optionsSnapshotJson: text('options_snapshot_json').notNull(),
  quantity: integer('quantity').notNull(),
  lineTotalCents: integer('line_total_cents').notNull(),
});

export const printJobs = sqliteTable('print_jobs', {
  id: text('id').primaryKey(),
  orderId: text('order_id')
    .notNull()
    .references(() => orders.id, { onDelete: 'cascade' }),
  printerId: text('printer_id')
    .notNull()
    .references(() => printers.id, { onDelete: 'cascade' }),
  jobType: text('job_type').notNull(), // LABEL_CUP | RECEIPT
  status: text('status').notNull(), // PENDING | SUCCESS | FAILED
  payloadJson: text('payload_json').notNull(),
  retryCount: integer('retry_count').notNull().default(0),
  errorMessage: text('error_message'),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});
```

写入 `apps/server/src/db/client.ts`：
```ts
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import * as schema from './schema.js';

export type AppDb = BetterSQLite3Database<typeof schema>;

export interface DatabaseHandle {
  sqlite: Database.Database;
  db: AppDb;
  close(): void;
}

const INIT_SQL = `
CREATE TABLE IF NOT EXISTS stores (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  logo_url TEXT,
  address TEXT,
  phone TEXT,
  announcement TEXT,
  banners_json TEXT NOT NULL DEFAULT '[]',
  is_open INTEGER NOT NULL DEFAULT 1,
  business_hours_json TEXT NOT NULL DEFAULT '{"start":"08:00","end":"22:00"}',
  pickup_prefix TEXT NOT NULL DEFAULT 'A',
  qr_code_url TEXT,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS staff_users (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS printers (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL,
  name TEXT NOT NULL,
  vendor TEXT NOT NULL,
  printer_type TEXT NOT NULL,
  config_json TEXT NOT NULL DEFAULT '{}',
  auto_print INTEGER NOT NULL DEFAULT 1,
  is_enabled INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_visible INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL,
  category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  subtitle TEXT,
  description TEXT,
  image_url TEXT,
  base_price_cents INTEGER NOT NULL,
  badge TEXT,
  is_available INTEGER NOT NULL DEFAULT 1,
  is_sold_out INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS option_groups (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL,
  name TEXT NOT NULL,
  selection_type TEXT NOT NULL,
  is_required INTEGER NOT NULL DEFAULT 1,
  max_select INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS option_items (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES option_groups(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  price_delta_cents INTEGER NOT NULL DEFAULT 0,
  is_default INTEGER NOT NULL DEFAULT 0,
  is_sold_out INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS product_option_groups (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  group_id TEXT NOT NULL REFERENCES option_groups(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  excluded_item_ids_json TEXT NOT NULL DEFAULT '[]'
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_product_option_group
  ON product_option_groups(product_id, group_id);

CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY,
  openid TEXT NOT NULL UNIQUE,
  nickname TEXT,
  avatar_url TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS daily_pickup_counters (
  store_id TEXT NOT NULL,
  biz_date TEXT NOT NULL,
  current_seq INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (store_id, biz_date)
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  order_no TEXT NOT NULL UNIQUE,
  store_id TEXT NOT NULL,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  biz_date TEXT NOT NULL,
  pickup_code TEXT,
  dining_type TEXT NOT NULL,
  status TEXT NOT NULL,
  total_cents INTEGER NOT NULL,
  paid_cents INTEGER NOT NULL DEFAULT 0,
  refunded_cents INTEGER NOT NULL DEFAULT 0,
  item_count INTEGER NOT NULL,
  customer_remark TEXT,
  subscribe_granted INTEGER NOT NULL DEFAULT 0,
  payment_provider TEXT NOT NULL,
  wx_transaction_id TEXT,
  wx_refund_id TEXT,
  refund_reason TEXT,
  paid_at INTEGER,
  making_at INTEGER,
  ready_at INTEGER,
  completed_at INTEGER,
  refunded_at INTEGER,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orders_store_date_status ON orders(store_id, biz_date, status);
CREATE INDEX IF NOT EXISTS idx_orders_customer_created ON orders(customer_id, created_at);
CREATE INDEX IF NOT EXISTS idx_orders_status_expires ON orders(status, expires_at);

CREATE TABLE IF NOT EXISTS order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL,
  product_name_snapshot TEXT NOT NULL,
  product_image_snapshot TEXT,
  unit_base_price_cents INTEGER NOT NULL,
  unit_options_delta_cents INTEGER NOT NULL,
  options_snapshot_json TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  line_total_cents INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS print_jobs (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  printer_id TEXT NOT NULL REFERENCES printers(id) ON DELETE CASCADE,
  job_type TEXT NOT NULL,
  status TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  retry_count INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
`;

export function createDatabase(dbPath: string): DatabaseHandle {
  if (dbPath !== ':memory:') {
    const dir = path.dirname(dbPath);
    fs.mkdirSync(dir, { recursive: true });
  }
  const sqlite = new Database(dbPath);
  if (dbPath !== ':memory:') {
    sqlite.pragma('journal_mode = WAL');
  }
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 5000');
  sqlite.exec(INIT_SQL);

  const db = drizzle(sqlite, { schema });
  return {
    sqlite,
    db,
    close: () => sqlite.close(),
  };
}
```

写入 `apps/server/src/db/seed.ts`：
```ts
import { eq } from 'drizzle-orm';
import { hashPassword } from '../lib/crypto.js';
import type { AppDb } from './client.js';
import {
  DEFAULT_STORE_ID,
  categories,
  optionGroups,
  optionItems,
  printers,
  productOptionGroups,
  products,
  staffUsers,
  stores,
} from './schema.js';

export async function seedDatabase(db: AppDb): Promise<void> {
  const existing = db.select().from(stores).where(eq(stores.id, DEFAULT_STORE_ID)).get();
  if (existing) return;

  const now = Date.now();

  db.insert(stores)
    .values({
      id: DEFAULT_STORE_ID,
      name: 'XCoffee 精品咖啡',
      address: '上海市静安区愚园路 88 号 1F',
      phone: '021-52881234',
      announcement: '每日现烘 SOE 耶加雪菲已上线，扫码自提免排队',
      bannersJson: JSON.stringify([
        { title: '当季 SOE 耶加雪菲 · 柑橘茉莉花香', imageUrl: '' },
      ]),
      isOpen: 1,
      businessHoursJson: JSON.stringify({ start: '07:30', end: '22:00' }),
      pickupPrefix: 'A',
      updatedAt: now,
    })
    .run();

  db.insert(staffUsers)
    .values([
      {
        id: 'staff_manager_1',
        storeId: DEFAULT_STORE_ID,
        username: 'admin',
        passwordHash: hashPassword('admin123'),
        displayName: '主理人店长',
        role: 'MANAGER',
        isActive: 1,
        createdAt: now,
      },
      {
        id: 'staff_barista_1',
        storeId: DEFAULT_STORE_ID,
        username: 'barista',
        passwordHash: hashPassword('barista123'),
        displayName: '吧台咖啡师',
        role: 'BARISTA',
        isActive: 1,
        createdAt: now,
      },
    ])
    .run();

  db.insert(printers)
    .values({
      id: 'printer_mock_cup',
      storeId: DEFAULT_STORE_ID,
      name: '吧台虚拟杯贴预览器',
      vendor: 'MOCK_PREVIEW',
      printerType: 'LABEL_CUP',
      configJson: '{}',
      autoPrint: 1,
      isEnabled: 1,
      updatedAt: now,
    })
    .run();

  db.insert(categories)
    .values([
      { id: 'cat_featured', storeId: DEFAULT_STORE_ID, name: '人气招牌', sortOrder: 1, isVisible: 1 },
      { id: 'cat_espresso', storeId: DEFAULT_STORE_ID, name: '经典意式', sortOrder: 2, isVisible: 1 },
      { id: 'cat_specialty', storeId: DEFAULT_STORE_ID, name: '风味特调', sortOrder: 3, isVisible: 1 },
      { id: 'cat_bakery', storeId: DEFAULT_STORE_ID, name: '手工烘焙', sortOrder: 4, isVisible: 1 },
    ])
    .run();

  db.insert(optionGroups)
    .values([
      { id: 'grp_size', storeId: DEFAULT_STORE_ID, name: '杯型', selectionType: 'SINGLE', isRequired: 1, maxSelect: 1, sortOrder: 1 },
      { id: 'grp_temp', storeId: DEFAULT_STORE_ID, name: '温度', selectionType: 'SINGLE', isRequired: 1, maxSelect: 1, sortOrder: 2 },
      { id: 'grp_sugar', storeId: DEFAULT_STORE_ID, name: '糖度', selectionType: 'SINGLE', isRequired: 1, maxSelect: 1, sortOrder: 3 },
      { id: 'grp_bean', storeId: DEFAULT_STORE_ID, name: '咖啡豆', selectionType: 'SINGLE', isRequired: 1, maxSelect: 1, sortOrder: 4 },
      { id: 'grp_milk', storeId: DEFAULT_STORE_ID, name: '奶基底', selectionType: 'SINGLE', isRequired: 1, maxSelect: 1, sortOrder: 5 },
      { id: 'grp_addon', storeId: DEFAULT_STORE_ID, name: '加料', selectionType: 'MULTIPLE', isRequired: 0, maxSelect: 3, sortOrder: 6 },
    ])
    .run();

  db.insert(optionItems)
    .values([
      { id: 'opt_size_m', groupId: 'grp_size', name: '中杯 12oz', priceDeltaCents: 0, isDefault: 1, isSoldOut: 0, sortOrder: 1 },
      { id: 'opt_size_l', groupId: 'grp_size', name: '大杯 16oz', priceDeltaCents: 300, isDefault: 0, isSoldOut: 0, sortOrder: 2 },

      { id: 'opt_temp_ice', groupId: 'grp_temp', name: '正常冰', priceDeltaCents: 0, isDefault: 1, isSoldOut: 0, sortOrder: 1 },
      { id: 'opt_temp_less_ice', groupId: 'grp_temp', name: '少冰', priceDeltaCents: 0, isDefault: 0, isSoldOut: 0, sortOrder: 2 },
      { id: 'opt_temp_no_ice', groupId: 'grp_temp', name: '去冰', priceDeltaCents: 0, isDefault: 0, isSoldOut: 0, sortOrder: 3 },
      { id: 'opt_temp_hot', groupId: 'grp_temp', name: '热饮', priceDeltaCents: 0, isDefault: 0, isSoldOut: 0, sortOrder: 4 },

      { id: 'opt_sugar_none', groupId: 'grp_sugar', name: '不另外加糖', priceDeltaCents: 0, isDefault: 1, isSoldOut: 0, sortOrder: 1 },
      { id: 'opt_sugar_half', groupId: 'grp_sugar', name: '半糖', priceDeltaCents: 0, isDefault: 0, isSoldOut: 0, sortOrder: 2 },
      { id: 'opt_sugar_std', groupId: 'grp_sugar', name: '标准糖', priceDeltaCents: 0, isDefault: 0, isSoldOut: 0, sortOrder: 3 },

      { id: 'opt_bean_house', groupId: 'grp_bean', name: '经典坚果拼配', priceDeltaCents: 0, isDefault: 1, isSoldOut: 0, sortOrder: 1 },
      { id: 'opt_bean_soe', groupId: 'grp_bean', name: 'SOE 耶加雪菲', priceDeltaCents: 400, isDefault: 0, isSoldOut: 0, sortOrder: 2 },

      { id: 'opt_milk_fresh', groupId: 'grp_milk', name: '鲜牛奶', priceDeltaCents: 0, isDefault: 1, isSoldOut: 0, sortOrder: 1 },
      { id: 'opt_milk_oat', groupId: 'grp_milk', name: 'OATLY 燕麦奶', priceDeltaCents: 500, isDefault: 0, isSoldOut: 0, sortOrder: 2 },
      { id: 'opt_milk_coconut', groupId: 'grp_milk', name: '厚椰乳', priceDeltaCents: 300, isDefault: 0, isSoldOut: 0, sortOrder: 3 },

      { id: 'opt_addon_shot', groupId: 'grp_addon', name: '额外浓缩 Shot', priceDeltaCents: 400, isDefault: 0, isSoldOut: 0, sortOrder: 1 },
      { id: 'opt_addon_cream', groupId: 'grp_addon', name: '动物奶油顶', priceDeltaCents: 300, isDefault: 0, isSoldOut: 0, sortOrder: 2 },
      { id: 'opt_addon_vanilla', groupId: 'grp_addon', name: '天然香草风味', priceDeltaCents: 200, isDefault: 0, isSoldOut: 0, sortOrder: 3 },
    ])
    .run();

  const sampleProducts = [
    { id: 'prod_latte', categoryId: 'cat_featured', name: '招牌澳白拿铁', subtitle: '丝滑微奶泡 · 焦糖坚果尾韵', basePriceCents: 2600, badge: '招牌', sortOrder: 1, groups: ['grp_size', 'grp_temp', 'grp_sugar', 'grp_bean', 'grp_milk', 'grp_addon'], exclude: {} as Record<string, string[]> },
    { id: 'prod_dirty', categoryId: 'cat_featured', name: '冰博克 Dirty', subtitle: '冷热分层 · 醇厚奶香爆发', basePriceCents: 2800, badge: '人气', sortOrder: 2, groups: ['grp_bean', 'grp_addon'], exclude: {} as Record<string, string[]> },
    { id: 'prod_americano', categoryId: 'cat_espresso', name: '经典美式咖啡', subtitle: '干净明亮 · 黑巧烤杏仁风味', basePriceCents: 2000, badge: null, sortOrder: 1, groups: ['grp_size', 'grp_temp', 'grp_sugar', 'grp_bean', 'grp_addon'], exclude: {} as Record<string, string[]> },
    { id: 'prod_coldbrew', categoryId: 'cat_espresso', name: '16h 冰滴冷萃', subtitle: '低酸柔和 · 酒香可可余韵', basePriceCents: 2800, badge: '限量', sortOrder: 2, groups: ['grp_size', 'grp_temp', 'grp_sugar'], exclude: { grp_temp: ['opt_temp_hot'] } },
    { id: 'prod_osmanthus', categoryId: 'cat_specialty', name: '桂花酒酿拿铁', subtitle: '金桂清香 · 江南米酿微甜', basePriceCents: 3000, badge: '当季', sortOrder: 1, groups: ['grp_size', 'grp_temp', 'grp_sugar', 'grp_milk'], exclude: {} as Record<string, string[]> },
    { id: 'prod_orange_esp', categoryId: 'cat_specialty', name: '鲜橙冷萃美式', subtitle: '现榨脐橙 · 清爽果酸特调', basePriceCents: 2900, badge: '新品', sortOrder: 2, groups: ['grp_size', 'grp_temp', 'grp_sugar'], exclude: { grp_temp: ['opt_temp_hot'] } },
    { id: 'prod_croissant', categoryId: 'cat_bakery', name: '法式黄油可颂', subtitle: '发酵黄油 · 酥脆蜂窝层次', basePriceCents: 1800, badge: null, sortOrder: 1, groups: [], exclude: {} as Record<string, string[]> },
    { id: 'prod_bagel', categoryId: 'cat_bakery', name: '海盐芝士贝果', subtitle: '嚼劲十足 · 搭配拿铁绝配', basePriceCents: 2200, badge: null, sortOrder: 2, groups: [], exclude: {} as Record<string, string[]> },
  ];

  for (const p of sampleProducts) {
    db.insert(products)
      .values({
        id: p.id,
        storeId: DEFAULT_STORE_ID,
        categoryId: p.categoryId,
        name: p.name,
        subtitle: p.subtitle,
        description: p.subtitle,
        basePriceCents: p.basePriceCents,
        badge: p.badge,
        isAvailable: 1,
        isSoldOut: 0,
        sortOrder: p.sortOrder,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    p.groups.forEach((groupId, idx) => {
      db.insert(productOptionGroups)
        .values({
          id: `pog_${p.id}_${groupId}`,
          productId: p.id,
          groupId,
          sortOrder: idx + 1,
          excludedItemIdsJson: JSON.stringify(p.exclude[groupId] ?? []),
        })
        .run();
    });
  }
}
```

- [ ] **Step 5: 运行测试并提交**

Run: `pnpm --filter @xcoffee/server test`
Expected: PASS（`db-seed.test.ts` 3/3 通过）

```bash
git add apps/server
git commit -m "feat(server): add SQLite WAL schema, database client, crypto/time libs, and seed"
```

---

### Task 3: 鉴权模块（JWT、RBAC 中间件）与登录路由（员工 & 小程序）

**Files:**
- Create: `apps/server/src/lib/jwt.ts`
- Create: `apps/server/src/services/wechat.ts`
- Create: `apps/server/src/middleware/auth.ts`
- Create: `apps/server/src/routes/admin-auth.ts`
- Create: `apps/server/src/routes/mp-auth.ts`
- Test: `apps/server/test/auth-rbac.test.ts`

**Interfaces:**
- Consumes: `AppConfig`, `AppDb`, `verifyPassword`, `generateId`
- Produces:
  - `signStaffToken(payload, secret)`, `signCustomerToken(payload, secret)`, `verifyAppToken(token, secret)`
  - `requireStaffAuth(secret)`, `requireManager()`, `requireCustomerAuth(secret)`
  - `createAdminAuthRoutes(deps)`, `createMpAuthRoutes(deps)`
  - `WechatService`: `code2Session(code)`, `sendPickupSubscribeMessage(params)`, `generateStoreQrCode(storeId)`

- [ ] **Step 1: 编写员工登录、RBAC 权限隔离与小程序无感登录失败测试**

写入 `apps/server/test/auth-rbac.test.ts`：
```ts
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { createDatabase } from '../src/db/client.js';
import { seedDatabase } from '../src/db/seed.js';
import { requireCustomerAuth, requireManager, requireStaffAuth } from '../src/middleware/auth.js';
import { createAdminAuthRoutes } from '../src/routes/admin-auth.js';
import { createMpAuthRoutes } from '../src/routes/mp-auth.js';
import { WechatService } from '../src/services/wechat.js';

describe('auth and RBAC middleware', () => {
  it('authenticates manager/barista and enforces manager-only routes', async () => {
    const { db, close } = createDatabase(':memory:');
    await seedDatabase(db);
    const config = loadConfig({});
    const wechat = new WechatService(config);

    const app = new Hono();
    app.route('/api/admin/auth', createAdminAuthRoutes({ db, config }));
    app.route('/api/mp/auth', createMpAuthRoutes({ db, config, wechat }));

    app.get('/api/admin/barista-ok', requireStaffAuth(config.JWT_SECRET), (c) =>
      c.json({ role: c.get('staff').role }),
    );
    app.get(
      '/api/admin/manager-only',
      requireStaffAuth(config.JWT_SECRET),
      requireManager(),
      (c) => c.json({ ok: true }),
    );
    app.get('/api/mp/me', requireCustomerAuth(config.JWT_SECRET), (c) =>
      c.json({ customerId: c.get('customer').customerId }),
    );

    try {
      // Barista login
      const baristaRes = await app.request('/api/admin/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'barista', password: 'barista123' }),
      });
      expect(baristaRes.status).toBe(200);
      const baristaData = (await baristaRes.json()) as { token: string; user: { role: string } };
      expect(baristaData.user.role).toBe('BARISTA');

      // Barista can access barista route, blocked on manager-only route
      const okRes = await app.request('/api/admin/barista-ok', {
        headers: { authorization: `Bearer ${baristaData.token}` },
      });
      expect(okRes.status).toBe(200);

      const forbiddenRes = await app.request('/api/admin/manager-only', {
        headers: { authorization: `Bearer ${baristaData.token}` },
      });
      expect(forbiddenRes.status).toBe(403);

      // Manager login can access manager-only route
      const mgrRes = await app.request('/api/admin/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: 'admin123' }),
      });
      const mgrData = (await mgrRes.json()) as { token: string };
      const allowRes = await app.request('/api/admin/manager-only', {
        headers: { authorization: `Bearer ${mgrData.token}` },
      });
      expect(allowRes.status).toBe(200);

      // Miniapp mock login
      const mpRes = await app.request('/api/mp/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: 'dev_user_001' }),
      });
      expect(mpRes.status).toBe(200);
      const mpData = (await mpRes.json()) as { token: string; customer: { id: string } };
      const meRes = await app.request('/api/mp/me', {
        headers: { authorization: `Bearer ${mpData.token}` },
      });
      expect(meRes.status).toBe(200);
      expect(((await meRes.json()) as { customerId: string }).customerId).toBe(mpData.customer.id);
    } finally {
      close();
    }
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `pnpm --filter @xcoffee/server test test/auth-rbac.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现 `jwt.ts`, `wechat.ts`, `auth.ts`, `admin-auth.ts`, `mp-auth.ts`**

写入 `apps/server/src/lib/jwt.ts`：
```ts
import { sign, verify } from 'hono/jwt';
import type { StaffRole } from '@xcoffee/shared';

export interface StaffJwtPayload {
  aud: 'staff';
  staffId: string;
  storeId: string;
  role: StaffRole;
  displayName: string;
  exp: number;
}

export interface CustomerJwtPayload {
  aud: 'customer';
  customerId: string;
  openid: string;
  exp: number;
}

export async function signStaffToken(
  payload: Omit<StaffJwtPayload, 'aud' | 'exp'>,
  secret: string,
): Promise<string> {
  return sign(
    {
      ...payload,
      aud: 'staff',
      exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 7,
    },
    secret,
  );
}

export async function signCustomerToken(
  payload: Omit<CustomerJwtPayload, 'aud' | 'exp'>,
  secret: string,
): Promise<string> {
  return sign(
    {
      ...payload,
      aud: 'customer',
      exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 30,
    },
    secret,
  );
}

export async function verifyAppToken(
  token: string,
  secret: string,
): Promise<StaffJwtPayload | CustomerJwtPayload> {
  const decoded = await verify(token, secret);
  return decoded as unknown as StaffJwtPayload | CustomerJwtPayload;
}
```

写入 `apps/server/src/services/wechat.ts`：
```ts
import fs from 'node:fs';
import path from 'node:path';
import type { AppConfig } from '../config.js';

export interface SubscribePickupParams {
  openid: string;
  pickupCode: string;
  productSummary: string;
  storeName: string;
}

export class WechatService {
  private cachedAccessToken: { token: string; expiresAt: number } | null = null;

  constructor(private readonly config: AppConfig) {}

  async code2Session(code: string): Promise<{ openid: string }> {
    if (this.config.MOCK_WX_LOGIN || !this.config.WECHAT_APP_ID || !this.config.WECHAT_APP_SECRET) {
      const normalized = code.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'guest';
      return { openid: `mock_openid_${normalized}` };
    }

    const url = new URL('https://api.weixin.qq.com/sns/jscode2session');
    url.searchParams.set('appid', this.config.WECHAT_APP_ID);
    url.searchParams.set('secret', this.config.WECHAT_APP_SECRET);
    url.searchParams.set('js_code', code);
    url.searchParams.set('grant_type', 'authorization_code');

    const resp = await fetch(url);
    const data = (await resp.json()) as { openid?: string; errmsg?: string };
    if (!data.openid) {
      throw new Error(`微信登录失败: ${data.errmsg ?? 'unknown error'}`);
    }
    return { openid: data.openid };
  }

  private async getAccessToken(): Promise<string> {
    if (this.cachedAccessToken && this.cachedAccessToken.expiresAt > Date.now() + 60_000) {
      return this.cachedAccessToken.token;
    }
    const url = new URL('https://api.weixin.qq.com/cgi-bin/token');
    url.searchParams.set('grant_type', 'client_credential');
    url.searchParams.set('appid', this.config.WECHAT_APP_ID);
    url.searchParams.set('secret', this.config.WECHAT_APP_SECRET);

    const resp = await fetch(url);
    const data = (await resp.json()) as { access_token?: string; expires_in?: number; errmsg?: string };
    if (!data.access_token) {
      throw new Error(`获取微信 AccessToken 失败: ${data.errmsg ?? 'unknown'}`);
    }
    this.cachedAccessToken = {
      token: data.access_token,
      expiresAt: Date.now() + (data.expires_in ?? 7200) * 1000,
    };
    return data.access_token;
  }

  async sendPickupSubscribeMessage(params: SubscribePickupParams): Promise<{ sent: boolean; skipped?: boolean }> {
    if (
      this.config.MOCK_WX_LOGIN ||
      !this.config.WECHAT_APP_ID ||
      !this.config.WECHAT_SUBSCRIBE_TEMPLATE_ID
    ) {
      return { sent: false, skipped: true };
    }

    const token = await this.getAccessToken();
    const resp = await fetch(
      `https://api.weixin.qq.com/cgi-bin/message/subscribe/send?access_token=${token}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          touser: params.openid,
          template_id: this.config.WECHAT_SUBSCRIBE_TEMPLATE_ID,
          page: 'pages/orders/index',
          data: {
            character_string1: { value: params.pickupCode },
            thing2: { value: params.productSummary.slice(0, 20) },
            thing3: { value: `${params.storeName} 已出品，请取餐`.slice(0, 20) },
          },
        }),
      },
    );
    const data = (await resp.json()) as { errcode?: number; errmsg?: string };
    if (data.errcode && data.errcode !== 0) {
      throw new Error(`发送订阅消息失败: ${data.errmsg ?? data.errcode}`);
    }
    return { sent: true };
  }

  async generateStoreQrCode(storeId: string): Promise<string> {
    fs.mkdirSync(this.config.UPLOAD_DIR, { recursive: true });
    if (this.config.MOCK_WX_LOGIN || !this.config.WECHAT_APP_ID || !this.config.WECHAT_APP_SECRET) {
      const filename = `store-qr-${storeId}.svg`;
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="360" viewBox="0 0 320 360"><rect width="320" height="360" fill="#FAF7F2"/><rect x="30" y="30" width="260" height="260" rx="16" fill="#FFFFFF" stroke="#3C2A21" stroke-width="4"/><text x="160" y="150" text-anchor="middle" font-size="22" font-family="sans-serif" fill="#3C2A21">XCoffee 小程序码</text><text x="160" y="185" text-anchor="middle" font-size="13" font-family="sans-serif" fill="#C87D55">开发预览占位图 (${storeId})</text><text x="160" y="330" text-anchor="middle" font-size="14" font-family="sans-serif" fill="#3C2A21">微信扫码点单 · 免排队</text></svg>`;
      fs.writeFileSync(path.join(this.config.UPLOAD_DIR, filename), svg, 'utf8');
      return `/uploads/${filename}`;
    }

    const token = await this.getAccessToken();
    const resp = await fetch(
      `https://api.weixin.qq.com/wxa/getwxacodeunlimit?access_token=${token}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          scene: `s=${storeId}`,
          page: 'pages/menu/index',
          width: 430,
        }),
      },
    );
    const contentType = resp.headers.get('content-type') ?? '';
    if (!contentType.includes('image')) {
      const errText = await resp.text();
      throw new Error(`生成小程序码失败: ${errText}`);
    }
    const buf = Buffer.from(await resp.arrayBuffer());
    const filename = `store-qr-${storeId}.png`;
    fs.writeFileSync(path.join(this.config.UPLOAD_DIR, filename), buf);
    return `/uploads/${filename}`;
  }
}
```

写入 `apps/server/src/middleware/auth.ts`：
```ts
import type { MiddlewareHandler } from 'hono';
import {
  verifyAppToken,
  type CustomerJwtPayload,
  type StaffJwtPayload,
} from '../lib/jwt.js';

declare module 'hono' {
  interface ContextVariableMap {
    staff: StaffJwtPayload;
    customer: CustomerJwtPayload;
  }
}

function extractBearerToken(header?: string, queryToken?: string): string | null {
  if (header && header.startsWith('Bearer ')) {
    return header.slice(7).trim();
  }
  if (queryToken) {
    return queryToken.trim();
  }
  return null;
}

export function requireStaffAuth(jwtSecret: string): MiddlewareHandler {
  return async (c, next) => {
    const token = extractBearerToken(c.req.header('authorization'), c.req.query('token'));
    if (!token) {
      return c.json({ error: '未登录或令牌缺失' }, 401);
    }
    try {
      const payload = await verifyAppToken(token, jwtSecret);
      if (payload.aud !== 'staff') {
        return c.json({ error: '无效的员工令牌' }, 401);
      }
      c.set('staff', payload);
      await next();
    } catch {
      return c.json({ error: '登录已过期，请重新登录' }, 401);
    }
  };
}

export function requireManager(): MiddlewareHandler {
  return async (c, next) => {
    const staff = c.get('staff');
    if (!staff || staff.role !== 'MANAGER') {
      return c.json({ error: '需要店长权限' }, 403);
    }
    await next();
  };
}

export function requireCustomerAuth(jwtSecret: string): MiddlewareHandler {
  return async (c, next) => {
    const token = extractBearerToken(c.req.header('authorization'));
    if (!token) {
      return c.json({ error: '未登录' }, 401);
    }
    try {
      const payload = await verifyAppToken(token, jwtSecret);
      if (payload.aud !== 'customer') {
        return c.json({ error: '无效的顾客令牌' }, 401);
      }
      c.set('customer', payload);
      await next();
    } catch {
      return c.json({ error: '会话已过期，请重新进入小程序' }, 401);
    }
  };
}
```

写入 `apps/server/src/routes/admin-auth.ts`：
```ts
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import type { StaffRole } from '@xcoffee/shared';
import type { AppConfig } from '../config.js';
import type { AppDb } from '../db/client.js';
import { staffUsers } from '../db/schema.js';
import { verifyPassword } from '../lib/crypto.js';
import { signStaffToken } from '../lib/jwt.js';
import { requireStaffAuth } from '../middleware/auth.js';

const loginSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
});

export function createAdminAuthRoutes(deps: { db: AppDb; config: AppConfig }) {
  const app = new Hono();

  app.post('/login', async (c) => {
    const parsed = loginSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return c.json({ error: '请输入用户名和密码' }, 400);
    }

    const user = deps.db
      .select()
      .from(staffUsers)
      .where(eq(staffUsers.username, parsed.data.username))
      .get();

    if (!user || !user.isActive || !verifyPassword(parsed.data.password, user.passwordHash)) {
      return c.json({ error: '用户名或密码错误' }, 401);
    }

    const role = user.role as StaffRole;
    const token = await signStaffToken(
      {
        staffId: user.id,
        storeId: user.storeId,
        role,
        displayName: user.displayName,
      },
      deps.config.JWT_SECRET,
    );

    return c.json({
      token,
      user: {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        role,
        storeId: user.storeId,
      },
    });
  });

  app.get('/me', requireStaffAuth(deps.config.JWT_SECRET), (c) => {
    const staff = c.get('staff');
    return c.json({
      user: {
        id: staff.staffId,
        displayName: staff.displayName,
        role: staff.role,
        storeId: staff.storeId,
      },
    });
  });

  return app;
}
```

写入 `apps/server/src/routes/mp-auth.ts`：
```ts
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import type { AppDb } from '../db/client.js';
import { customers } from '../db/schema.js';
import { generateId } from '../lib/crypto.js';
import { signCustomerToken } from '../lib/jwt.js';
import type { WechatService } from '../services/wechat.js';

const mpLoginSchema = z.object({
  code: z.string().min(1),
  nickname: z.string().max(40).optional(),
  avatarUrl: z.string().max(500).optional(),
});

export function createMpAuthRoutes(deps: {
  db: AppDb;
  config: AppConfig;
  wechat: WechatService;
}) {
  const app = new Hono();

  app.post('/login', async (c) => {
    const parsed = mpLoginSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return c.json({ error: '缺少微信登录凭证 code' }, 400);
    }

    const { openid } = await deps.wechat.code2Session(parsed.data.code);
    let customer = deps.db.select().from(customers).where(eq(customers.openid, openid)).get();

    if (!customer) {
      const id = generateId('cust');
      deps.db
        .insert(customers)
        .values({
          id,
          openid,
          nickname: parsed.data.nickname ?? '咖啡爱好者',
          avatarUrl: parsed.data.avatarUrl ?? null,
          createdAt: Date.now(),
        })
        .run();
      customer = deps.db.select().from(customers).where(eq(customers.id, id)).get()!;
    }

    const token = await signCustomerToken(
      { customerId: customer.id, openid: customer.openid },
      deps.config.JWT_SECRET,
    );

    return c.json({
      token,
      customer: {
        id: customer.id,
        nickname: customer.nickname,
        avatarUrl: customer.avatarUrl,
      },
    });
  });

  return app;
}
```

- [ ] **Step 4: 运行测试并提交**

Run: `pnpm --filter @xcoffee/server test test/auth-rbac.test.ts`
Expected: PASS

```bash
git add apps/server/src/lib/jwt.ts apps/server/src/services/wechat.ts apps/server/src/middleware/auth.ts apps/server/src/routes/admin-auth.ts apps/server/src/routes/mp-auth.ts apps/server/test/auth-rbac.test.ts
git commit -m "feat(server): add JWT auth, RBAC middleware, staff and miniapp login routes"
```

---

### Task 4: 商品、分类、规格模板、原料估清与图片上传路由

**Files:**
- Create: `apps/server/src/services/catalog.ts`
- Create: `apps/server/src/routes/admin-catalog.ts`
- Test: `apps/server/test/catalog.test.ts`

**Interfaces:**
- Consumes: `AppDb`, `AppConfig`, `requireStaffAuth`, `requireManager`
- Produces:
  - `getMenuCatalog(db, storeId, includeHidden)`: 返回结构化分类、商品及其挂载规格组（含 `excludedItemIds` 与选项明细）
  - `getProductOptionRules(db, productId)`: 返回 `OptionGroupRule[]` 供算价引擎直接校验
  - `createAdminCatalogRoutes(deps)`: 挂载分类/商品/规格组/规格项 CRUD、咖啡师快捷估清与安全图片上传

- [ ] **Step 1: 编写商品分类、规格挂载、估清与上传校验失败测试**

写入 `apps/server/test/catalog.test.ts`：
```ts
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { createDatabase } from '../src/db/client.js';
import { seedDatabase } from '../src/db/seed.js';
import { createAdminAuthRoutes } from '../src/routes/admin-auth.js';
import { createAdminCatalogRoutes } from '../src/routes/admin-catalog.js';

describe('admin catalog routes', () => {
  it('supports manager CRUD and barista sold-out toggles while blocking barista edits', async () => {
    const { db, close } = createDatabase(':memory:');
    await seedDatabase(db);
    const config = loadConfig({ UPLOAD_DIR: '/tmp/xcoffee-test-uploads' });

    const app = new Hono();
    app.route('/api/admin/auth', createAdminAuthRoutes({ db, config }));
    app.route('/api/admin', createAdminCatalogRoutes({ db, config }));

    const login = async (username: string, password: string) => {
      const res = await app.request('/api/admin/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      return ((await res.json()) as { token: string }).token;
    };

    try {
      const mgrToken = await login('admin', 'admin123');
      const baristaToken = await login('barista', 'barista123');

      // Barista can toggle product sold-out & ingredient sold-out
      const toggleProd = await app.request('/api/admin/products/prod_latte/sold-out', {
        method: 'PATCH',
        headers: {
          authorization: `Bearer ${baristaToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ isSoldOut: true }),
      });
      expect(toggleProd.status).toBe(200);

      const toggleIng = await app.request('/api/admin/option-items/opt_milk_oat/sold-out', {
        method: 'PATCH',
        headers: {
          authorization: `Bearer ${baristaToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ isSoldOut: true }),
      });
      expect(toggleIng.status).toBe(200);

      // Barista cannot create a product
      const blockedCreate = await app.request('/api/admin/products', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${baristaToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          categoryId: 'cat_featured',
          name: '越权咖啡',
          basePriceCents: 2000,
        }),
      });
      expect(blockedCreate.status).toBe(403);

      // Manager creates product with mounted option groups + excluded item
      const createRes = await app.request('/api/admin/products', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${mgrToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          categoryId: 'cat_specialty',
          name: '椰青美式',
          subtitle: '清爽电解质',
          basePriceCents: 2700,
          badge: '限定',
          optionGroups: [{ groupId: 'grp_temp', excludedItemIds: ['opt_temp_hot'] }],
        }),
      });
      expect(createRes.status).toBe(201);
      const created = (await createRes.json()) as { id: string };

      const listRes = await app.request('/api/admin/catalog', {
        headers: { authorization: `Bearer ${baristaToken}` },
      });
      expect(listRes.status).toBe(200);
      const listData = (await listRes.json()) as {
        products: Array<{ id: string; isSoldOut: boolean; optionGroups: Array<{ groupId: string; excludedItemIds: string[] }> }>;
      };
      const newProd = listData.products.find((p) => p.id === created.id);
      expect(newProd?.optionGroups[0]?.excludedItemIds).toEqual(['opt_temp_hot']);
      const latte = listData.products.find((p) => p.id === 'prod_latte');
      expect(latte?.isSoldOut).toBe(true);
    } finally {
      close();
    }
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `pnpm --filter @xcoffee/server test test/catalog.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现 `services/catalog.ts` 与 `routes/admin-catalog.ts`**

写入 `apps/server/src/services/catalog.ts`：
```ts
import { asc, eq } from 'drizzle-orm';
import type { OptionGroupRule, SelectionType } from '@xcoffee/shared';
import type { AppDb } from '../db/client.js';
import {
  categories,
  optionGroups,
  optionItems,
  productOptionGroups,
  products,
} from '../db/schema.js';

export function getProductOptionRules(db: AppDb, productId: string): OptionGroupRule[] {
  const bindings = db
    .select()
    .from(productOptionGroups)
    .where(eq(productOptionGroups.productId, productId))
    .orderBy(asc(productOptionGroups.sortOrder))
    .all();

  if (bindings.length === 0) return [];

  const allGroups = db.select().from(optionGroups).all();
  const groupMap = new Map(allGroups.map((g) => [g.id, g]));
  const allItems = db.select().from(optionItems).orderBy(asc(optionItems.sortOrder)).all();
  const itemsByGroup = new Map<string, typeof allItems>();
  for (const item of allItems) {
    const arr = itemsByGroup.get(item.groupId) ?? [];
    arr.push(item);
    itemsByGroup.set(item.groupId, arr);
  }

  const rules: OptionGroupRule[] = [];
  for (const b of bindings) {
    const group = groupMap.get(b.groupId);
    if (!group) continue;
    const excludedItemIds = JSON.parse(b.excludedItemIdsJson || '[]') as string[];
    const items = (itemsByGroup.get(group.id) ?? []).map((i) => ({
      id: i.id,
      name: i.name,
      priceDeltaCents: i.priceDeltaCents,
      isSoldOut: i.isSoldOut === 1,
    }));
    rules.push({
      id: group.id,
      name: group.name,
      selectionType: group.selectionType as SelectionType,
      isRequired: group.isRequired === 1,
      maxSelect: group.maxSelect,
      excludedItemIds,
      items,
    });
  }
  return rules;
}

export function getMenuCatalog(db: AppDb, storeId: string, includeHidden: boolean) {
  const cats = db
    .select()
    .from(categories)
    .where(eq(categories.storeId, storeId))
    .orderBy(asc(categories.sortOrder))
    .all()
    .filter((c) => includeHidden || c.isVisible === 1);

  const prods = db
    .select()
    .from(products)
    .where(eq(products.storeId, storeId))
    .orderBy(asc(products.sortOrder))
    .all()
    .filter((p) => includeHidden || p.isAvailable === 1);

  const groups = db
    .select()
    .from(optionGroups)
    .where(eq(optionGroups.storeId, storeId))
    .orderBy(asc(optionGroups.sortOrder))
    .all();

  const items = db.select().from(optionItems).orderBy(asc(optionItems.sortOrder)).all();
  const bindings = db
    .select()
    .from(productOptionGroups)
    .orderBy(asc(productOptionGroups.sortOrder))
    .all();

  const itemsByGroup = new Map<string, typeof items>();
  for (const item of items) {
    const arr = itemsByGroup.get(item.groupId) ?? [];
    arr.push(item);
    itemsByGroup.set(item.groupId, arr);
  }

  const bindingsByProd = new Map<string, typeof bindings>();
  for (const b of bindings) {
    const arr = bindingsByProd.get(b.productId) ?? [];
    arr.push(b);
    bindingsByProd.set(b.productId, arr);
  }

  return {
    categories: cats.map((c) => ({
      id: c.id,
      name: c.name,
      sortOrder: c.sortOrder,
      isVisible: c.isVisible === 1,
    })),
    optionGroups: groups.map((g) => ({
      id: g.id,
      name: g.name,
      selectionType: g.selectionType as SelectionType,
      isRequired: g.isRequired === 1,
      maxSelect: g.maxSelect,
      sortOrder: g.sortOrder,
      items: (itemsByGroup.get(g.id) ?? []).map((i) => ({
        id: i.id,
        groupId: i.groupId,
        name: i.name,
        priceDeltaCents: i.priceDeltaCents,
        isDefault: i.isDefault === 1,
        isSoldOut: i.isSoldOut === 1,
        sortOrder: i.sortOrder,
      })),
    })),
    products: prods.map((p) => ({
      id: p.id,
      categoryId: p.categoryId,
      name: p.name,
      subtitle: p.subtitle,
      description: p.description,
      imageUrl: p.imageUrl,
      basePriceCents: p.basePriceCents,
      badge: p.badge,
      isAvailable: p.isAvailable === 1,
      isSoldOut: p.isSoldOut === 1,
      sortOrder: p.sortOrder,
      optionGroups: (bindingsByProd.get(p.id) ?? []).map((b) => ({
        groupId: b.groupId,
        sortOrder: b.sortOrder,
        excludedItemIds: JSON.parse(b.excludedItemIdsJson || '[]') as string[],
      })),
    })),
  };
}
```

写入 `apps/server/src/routes/admin-catalog.ts`：
```ts
import fs from 'node:fs';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import type { AppDb } from '../db/client.js';
import {
  categories,
  optionGroups,
  optionItems,
  productOptionGroups,
  products,
} from '../db/schema.js';
import { generateId } from '../lib/crypto.js';
import { requireManager, requireStaffAuth } from '../middleware/auth.js';
import { getMenuCatalog } from '../services/catalog.js';

const categorySchema = z.object({
  name: z.string().min(1).max(30),
  sortOrder: z.number().int().default(0),
  isVisible: z.boolean().default(true),
});

const productSchema = z.object({
  categoryId: z.string().min(1),
  name: z.string().min(1).max(50),
  subtitle: z.string().max(100).nullable().optional(),
  description: z.string().max(500).nullable().optional(),
  imageUrl: z.string().max(500).nullable().optional(),
  basePriceCents: z.number().int().min(0),
  badge: z.string().max(20).nullable().optional(),
  isAvailable: z.boolean().default(true),
  isSoldOut: z.boolean().default(false),
  sortOrder: z.number().int().default(0),
  optionGroups: z
    .array(
      z.object({
        groupId: z.string().min(1),
        sortOrder: z.number().int().optional(),
        excludedItemIds: z.array(z.string()).default([]),
      }),
    )
    .default([]),
});

const optionGroupSchema = z.object({
  name: z.string().min(1).max(30),
  selectionType: z.enum(['SINGLE', 'MULTIPLE']),
  isRequired: z.boolean().default(true),
  maxSelect: z.number().int().min(1).default(1),
  sortOrder: z.number().int().default(0),
  items: z
    .array(
      z.object({
        id: z.string().optional(),
        name: z.string().min(1).max(30),
        priceDeltaCents: z.number().int().min(0).default(0),
        isDefault: z.boolean().default(false),
        isSoldOut: z.boolean().default(false),
        sortOrder: z.number().int().default(0),
      }),
    )
    .optional(),
});

const ALLOWED_IMAGE_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

export function createAdminCatalogRoutes(deps: { db: AppDb; config: AppConfig }) {
  const app = new Hono();
  app.use('*', requireStaffAuth(deps.config.JWT_SECRET));

  // BARISTA & MANAGER: 查看目录 + 快捷估清
  app.get('/catalog', (c) => {
    const staff = c.get('staff');
    return c.json(getMenuCatalog(deps.db, staff.storeId, true));
  });

  app.patch('/products/:id/sold-out', async (c) => {
    const body = z.object({ isSoldOut: z.boolean() }).safeParse(await c.req.json().catch(() => ({})));
    if (!body.success) return c.json({ error: '参数错误' }, 400);
    const id = c.req.param('id');
    const res = deps.db
      .update(products)
      .set({ isSoldOut: body.data.isSoldOut ? 1 : 0, updatedAt: Date.now() })
      .where(eq(products.id, id))
      .run();
    if (res.changes === 0) return c.json({ error: '商品不存在' }, 404);
    return c.json({ id, isSoldOut: body.data.isSoldOut });
  });

  app.patch('/option-items/:id/sold-out', async (c) => {
    const body = z.object({ isSoldOut: z.boolean() }).safeParse(await c.req.json().catch(() => ({})));
    if (!body.success) return c.json({ error: '参数错误' }, 400);
    const id = c.req.param('id');
    const res = deps.db
      .update(optionItems)
      .set({ isSoldOut: body.data.isSoldOut ? 1 : 0 })
      .where(eq(optionItems.id, id))
      .run();
    if (res.changes === 0) return c.json({ error: '规格项不存在' }, 404);
    return c.json({ id, isSoldOut: body.data.isSoldOut });
  });

  // MANAGER ONLY: 分类管理
  app.post('/categories', requireManager(), async (c) => {
    const parsed = categorySchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: '分类参数错误' }, 400);
    const id = generateId('cat');
    deps.db
      .insert(categories)
      .values({
        id,
        storeId: c.get('staff').storeId,
        name: parsed.data.name,
        sortOrder: parsed.data.sortOrder,
        isVisible: parsed.data.isVisible ? 1 : 0,
      })
      .run();
    return c.json({ id }, 201);
  });

  app.patch('/categories/:id', requireManager(), async (c) => {
    const parsed = categorySchema.partial().safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: '分类参数错误' }, 400);
    const id = c.req.param('id');
    const patch: Record<string, unknown> = {};
    if (parsed.data.name !== undefined) patch.name = parsed.data.name;
    if (parsed.data.sortOrder !== undefined) patch.sortOrder = parsed.data.sortOrder;
    if (parsed.data.isVisible !== undefined) patch.isVisible = parsed.data.isVisible ? 1 : 0;
    const res = deps.db.update(categories).set(patch).where(eq(categories.id, id)).run();
    if (res.changes === 0) return c.json({ error: '分类不存在' }, 404);
    return c.json({ id });
  });

  app.delete('/categories/:id', requireManager(), (c) => {
    const id = c.req.param('id');
    const used = deps.db.select().from(products).where(eq(products.categoryId, id)).get();
    if (used) return c.json({ error: '该分类下仍有商品，请先移走商品' }, 409);
    deps.db.delete(categories).where(eq(categories.id, id)).run();
    return c.json({ deleted: true });
  });

  // MANAGER ONLY: 商品 CRUD
  app.post('/products', requireManager(), async (c) => {
    const parsed = productSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: '商品参数错误', issues: parsed.error.issues }, 400);
    const now = Date.now();
    const id = generateId('prod');
    const data = parsed.data;

    deps.db
      .insert(products)
      .values({
        id,
        storeId: c.get('staff').storeId,
        categoryId: data.categoryId,
        name: data.name,
        subtitle: data.subtitle ?? null,
        description: data.description ?? null,
        imageUrl: data.imageUrl ?? null,
        basePriceCents: data.basePriceCents,
        badge: data.badge ?? null,
        isAvailable: data.isAvailable ? 1 : 0,
        isSoldOut: data.isSoldOut ? 1 : 0,
        sortOrder: data.sortOrder,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    data.optionGroups.forEach((g, idx) => {
      deps.db
        .insert(productOptionGroups)
        .values({
          id: generateId('pog'),
          productId: id,
          groupId: g.groupId,
          sortOrder: g.sortOrder ?? idx + 1,
          excludedItemIdsJson: JSON.stringify(g.excludedItemIds),
        })
        .run();
    });

    return c.json({ id }, 201);
  });

  app.patch('/products/:id', requireManager(), async (c) => {
    const parsed = productSchema.partial().safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: '商品参数错误' }, 400);
    const id = c.req.param('id');
    const existing = deps.db.select().from(products).where(eq(products.id, id)).get();
    if (!existing) return c.json({ error: '商品不存在' }, 404);

    const data = parsed.data;
    deps.db
      .update(products)
      .set({
        categoryId: data.categoryId ?? existing.categoryId,
        name: data.name ?? existing.name,
        subtitle: data.subtitle !== undefined ? data.subtitle : existing.subtitle,
        description: data.description !== undefined ? data.description : existing.description,
        imageUrl: data.imageUrl !== undefined ? data.imageUrl : existing.imageUrl,
        basePriceCents: data.basePriceCents ?? existing.basePriceCents,
        badge: data.badge !== undefined ? data.badge : existing.badge,
        isAvailable: data.isAvailable !== undefined ? (data.isAvailable ? 1 : 0) : existing.isAvailable,
        isSoldOut: data.isSoldOut !== undefined ? (data.isSoldOut ? 1 : 0) : existing.isSoldOut,
        sortOrder: data.sortOrder ?? existing.sortOrder,
        updatedAt: Date.now(),
      })
      .where(eq(products.id, id))
      .run();

    if (data.optionGroups) {
      deps.db.delete(productOptionGroups).where(eq(productOptionGroups.productId, id)).run();
      data.optionGroups.forEach((g, idx) => {
        deps.db
          .insert(productOptionGroups)
          .values({
            id: generateId('pog'),
            productId: id,
            groupId: g.groupId,
            sortOrder: g.sortOrder ?? idx + 1,
            excludedItemIdsJson: JSON.stringify(g.excludedItemIds),
          })
          .run();
      });
    }
    return c.json({ id });
  });

  app.delete('/products/:id', requireManager(), (c) => {
    deps.db.delete(products).where(eq(products.id, c.req.param('id'))).run();
    return c.json({ deleted: true });
  });

  // MANAGER ONLY: 规格组模板 CRUD
  app.post('/option-groups', requireManager(), async (c) => {
    const parsed = optionGroupSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: '规格组参数错误' }, 400);
    const id = generateId('grp');
    const data = parsed.data;

    deps.db
      .insert(optionGroups)
      .values({
        id,
        storeId: c.get('staff').storeId,
        name: data.name,
        selectionType: data.selectionType,
        isRequired: data.isRequired ? 1 : 0,
        maxSelect: data.selectionType === 'SINGLE' ? 1 : data.maxSelect,
        sortOrder: data.sortOrder,
      })
      .run();

    for (const [idx, item] of (data.items ?? []).entries()) {
      deps.db
        .insert(optionItems)
        .values({
          id: generateId('opt'),
          groupId: id,
          name: item.name,
          priceDeltaCents: item.priceDeltaCents,
          isDefault: item.isDefault ? 1 : 0,
          isSoldOut: item.isSoldOut ? 1 : 0,
          sortOrder: item.sortOrder ?? idx + 1,
        })
        .run();
    }
    return c.json({ id }, 201);
  });

  app.patch('/option-groups/:id', requireManager(), async (c) => {
    const parsed = optionGroupSchema.partial().safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: '规格组参数错误' }, 400);
    const id = c.req.param('id');
    const existing = deps.db.select().from(optionGroups).where(eq(optionGroups.id, id)).get();
    if (!existing) return c.json({ error: '规格组不存在' }, 404);

    const data = parsed.data;
    const selType = data.selectionType ?? (existing.selectionType as 'SINGLE' | 'MULTIPLE');
    deps.db
      .update(optionGroups)
      .set({
        name: data.name ?? existing.name,
        selectionType: selType,
        isRequired: data.isRequired !== undefined ? (data.isRequired ? 1 : 0) : existing.isRequired,
        maxSelect: selType === 'SINGLE' ? 1 : (data.maxSelect ?? existing.maxSelect),
        sortOrder: data.sortOrder ?? existing.sortOrder,
      })
      .where(eq(optionGroups.id, id))
      .run();

    if (data.items) {
      deps.db.delete(optionItems).where(eq(optionItems.groupId, id)).run();
      for (const [idx, item] of data.items.entries()) {
        deps.db
          .insert(optionItems)
          .values({
            id: item.id ?? generateId('opt'),
            groupId: id,
            name: item.name,
            priceDeltaCents: item.priceDeltaCents,
            isDefault: item.isDefault ? 1 : 0,
            isSoldOut: item.isSoldOut ? 1 : 0,
            sortOrder: item.sortOrder ?? idx + 1,
          })
          .run();
      }
    }
    return c.json({ id });
  });

  app.delete('/option-groups/:id', requireManager(), (c) => {
    deps.db.delete(optionGroups).where(eq(optionGroups.id, c.req.param('id'))).run();
    return c.json({ deleted: true });
  });

  // MANAGER ONLY: 图片安全上传（<= 2MB, jpg/png/webp）
  app.post('/uploads/image', requireManager(), async (c) => {
    const form = await c.req.parseBody();
    const file = form['file'];
    if (!(file instanceof File)) {
      return c.json({ error: '请上传图片文件字段 file' }, 400);
    }
    const ext = ALLOWED_IMAGE_MIME[file.type];
    if (!ext) {
      return c.json({ error: '仅支持 JPG/PNG/WebP 图片格式' }, 400);
    }
    if (file.size > 2 * 1024 * 1024) {
      return c.json({ error: '图片体积不能超过 2MB' }, 400);
    }
    fs.mkdirSync(deps.config.UPLOAD_DIR, { recursive: true });
    const filename = `${generateId('img')}${ext}`;
    const buf = Buffer.from(await file.arrayBuffer());
    fs.writeFileSync(path.join(deps.config.UPLOAD_DIR, filename), buf);
    return c.json({ url: `/uploads/${filename}` }, 201);
  });

  return app;
}
```

- [ ] **Step 4: 运行测试并提交**

Run: `pnpm --filter @xcoffee/server test test/catalog.test.ts`
Expected: PASS

```bash
git add apps/server/src/services/catalog.ts apps/server/src/routes/admin-catalog.ts apps/server/test/catalog.test.ts
git commit -m "feat(server): add catalog, option templates, sold-out toggles, and image upload"
```

---

### Task 5: 支付策略层（Mock & 微信 V3）、云打印机适配层（含异步重试）与 SSE 广播中心

**Files:**
- Create: `apps/server/src/lib/sse.ts`
- Create: `apps/server/src/services/payment.ts`
- Create: `apps/server/src/services/printer.ts`
- Test: `apps/server/test/payment-printer.test.ts`

**Interfaces:**
- Consumes: `AppConfig`, `AppDb`, `@xcoffee/shared` (`CupLabelPayload`, `ReceiptPayload`, `OptionItemSnapshot`)
- Produces:
  - `SseHub`: `subscribe(storeId, listener)`, `broadcast(storeId, event, data)`
  - `PaymentProvider` + `createPaymentProvider(config)`: `createJsapiPayment`, `verifyAndParseWebhook`, `queryOrderPayment`, `refundOrder`
  - `PrinterService`: `buildCupLabels(order, items)`, `buildReceipt(storeName, order, items)`, `dispatchOrderPrintJobs(orderId, onlyType?)`, `testPrinter(printerId)`

- [ ] **Step 1: 编写按杯拆贴、虚拟预览打印、失败重试与 Mock 支付失败测试**

写入 `apps/server/test/payment-printer.test.ts`：
```ts
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { createDatabase } from '../src/db/client.js';
import { DEFAULT_STORE_ID, customers, orderItems, orders, printJobs, printers } from '../src/db/schema.js';
import { seedDatabase } from '../src/db/seed.js';
import { SseHub } from '../src/lib/sse.js';
import { createPaymentProvider } from '../src/services/payment.js';
import { PrinterService, type PrinterAdapter } from '../src/services/printer.js';

describe('payment provider and printer service', () => {
  it('supports mock payment creation and refund', async () => {
    const provider = createPaymentProvider(loadConfig({ PAYMENT_MODE: 'mock' }));
    const pay = await provider.createJsapiPayment({
      orderNo: 'XC20261208001',
      totalCents: 3100,
      description: 'XCoffee 咖啡订单',
      openid: 'mock_openid_1',
    });
    expect(pay.mode).toBe('mock');

    const refund = await provider.refundOrder({
      orderNo: 'XC20261208001',
      refundNo: 'RF_001',
      totalCents: 3100,
      refundCents: 3100,
      reason: '顾客改单',
    });
    expect(refund.success).toBe(true);
    expect(refund.refundId).toMatch(/^mock_refund_/);
  });

  it('splits cup labels per cup and retries failed printer adapter twice before marking FAILED', async () => {
    const { db, close } = createDatabase(':memory:');
    await seedDatabase(db);
    const sse = new SseHub();
    const events: string[] = [];
    sse.subscribe(DEFAULT_STORE_ID, (ev) => events.push(ev.event));

    try {
      const now = Date.now();
      db.insert(customers).values({ id: 'cust_1', openid: 'op_1', createdAt: now }).run();
      db.insert(orders)
        .values({
          id: 'ord_1',
          orderNo: 'XC_TEST_1',
          storeId: DEFAULT_STORE_ID,
          customerId: 'cust_1',
          bizDate: '2026-12-08',
          pickupCode: 'A001',
          diningType: 'TAKEAWAY',
          status: 'PAID_WAITING',
          totalCents: 8400,
          paidCents: 8400,
          itemCount: 3,
          customerRemark: '少冰',
          paymentProvider: 'MOCK',
          paidAt: now,
          expiresAt: now + 900_000,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      db.insert(orderItems)
        .values([
          {
            id: 'oi_1',
            orderId: 'ord_1',
            productId: 'prod_latte',
            productNameSnapshot: '招牌澳白拿铁',
            unitBasePriceCents: 2600,
            unitOptionsDeltaCents: 500,
            optionsSnapshotJson: JSON.stringify([
              { groupId: 'g1', groupName: '奶基底', itemId: 'i1', itemName: 'OATLY 燕麦奶', deltaCents: 500 },
            ]),
            quantity: 2,
            lineTotalCents: 6200,
          },
          {
            id: 'oi_2',
            orderId: 'ord_1',
            productId: 'prod_americano',
            productNameSnapshot: '经典美式咖啡',
            unitBasePriceCents: 2200,
            unitOptionsDeltaCents: 0,
            optionsSnapshotJson: '[]',
            quantity: 1,
            lineTotalCents: 2200,
          },
        ])
        .run();

      // 1) Mock preview succeeds and splits into 3 cup labels (1/3, 2/3, 3/3)
      const service = new PrinterService(db, sse, { retryDelaysMs: [1, 1] });
      await service.dispatchOrderPrintJobs('ord_1');
      const jobs = db.select().from(printJobs).where(eq(printJobs.orderId, 'ord_1')).all();
      expect(jobs).toHaveLength(1);
      expect(jobs[0].status).toBe('SUCCESS');
      const labels = JSON.parse(jobs[0].payloadJson) as Array<{ cupIndex: number; totalCups: number }>;
      expect(labels).toHaveLength(3);
      expect(labels.map((l) => `${l.cupIndex}/${l.totalCups}`)).toEqual(['1/3', '2/3', '3/3']);

      // 2) Failing adapter retries 2 times (total 3 attempts) and broadcasts failure
      let attempts = 0;
      const flakyAdapter: PrinterAdapter = {
        async printLabels() {
          attempts += 1;
          throw new Error('printer offline');
        },
        async printReceipt() {
          attempts += 1;
          throw new Error('printer offline');
        },
      };
      db.update(printers).set({ vendor: 'FEIE' }).where(eq(printers.id, 'printer_mock_cup')).run();
      const flakyService = new PrinterService(db, sse, {
        retryDelaysMs: [1, 1],
        adapterOverrides: { FEIE: flakyAdapter },
      });
      await flakyService.dispatchOrderPrintJobs('ord_1');
      expect(attempts).toBe(3);
      const updatedJobs = db.select().from(printJobs).where(eq(printJobs.orderId, 'ord_1')).all();
      expect(updatedJobs[1].status).toBe('FAILED');
      expect(updatedJobs[1].retryCount).toBe(2);
      expect(events).toContain('PRINT_STATUS_UPDATED');
    } finally {
      close();
    }
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `pnpm --filter @xcoffee/server test test/payment-printer.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现 `lib/sse.ts`, `services/payment.ts`, `services/printer.ts`**

写入 `apps/server/src/lib/sse.ts`：
```ts
export interface SseEventMessage {
  event: 'NEW_ORDER' | 'ORDER_UPDATED' | 'PRINT_STATUS_UPDATED';
  data: unknown;
}

type Listener = (msg: SseEventMessage) => void;

export class SseHub {
  private readonly listeners = new Map<string, Set<Listener>>();

  subscribe(storeId: string, listener: Listener): () => void {
    let set = this.listeners.get(storeId);
    if (!set) {
      set = new Set();
      this.listeners.set(storeId, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
      if (set && set.size === 0) {
        this.listeners.delete(storeId);
      }
    };
  }

  broadcast(storeId: string, event: SseEventMessage['event'], data: unknown): void {
    const set = this.listeners.get(storeId);
    if (!set) return;
    for (const listener of set) {
      try {
        listener({ event, data });
      } catch {
        // 单个客户端异常不影响其他吧台端推送
      }
    }
  }
}
```

写入 `apps/server/src/services/payment.ts`：
```ts
import { createDecipheriv, createSign, createVerify, randomBytes } from 'node:crypto';
import type { AppConfig } from '../config.js';

export interface CreatePaymentParams {
  orderNo: string;
  totalCents: number;
  description: string;
  openid: string;
}

export interface JsapiPayPayload {
  mode: 'mock' | 'wechat_v3';
  timeStamp: string;
  nonceStr: string;
  package: string;
  signType: 'RSA';
  paySign: string;
}

export interface VerifiedPaymentResult {
  orderNo: string;
  transactionId: string;
  paidCents: number;
  tradeState: 'SUCCESS' | 'NOTPAY' | 'CLOSED' | 'REFUND';
}

export interface RefundParams {
  orderNo: string;
  refundNo: string;
  totalCents: number;
  refundCents: number;
  reason: string;
}

export interface RefundResult {
  success: boolean;
  refundId: string;
  errorMessage?: string;
}

export interface PaymentProvider {
  readonly mode: 'mock' | 'wechat_v3';
  createJsapiPayment(params: CreatePaymentParams): Promise<JsapiPayPayload>;
  verifyAndParseWebhook(headers: Headers, rawBody: string): Promise<VerifiedPaymentResult>;
  queryOrderPayment(orderNo: string): Promise<VerifiedPaymentResult>;
  refundOrder(params: RefundParams): Promise<RefundResult>;
}

export class MockPaymentProvider implements PaymentProvider {
  readonly mode = 'mock' as const;

  async createJsapiPayment(params: CreatePaymentParams): Promise<JsapiPayPayload> {
    return {
      mode: 'mock',
      timeStamp: String(Math.floor(Date.now() / 1000)),
      nonceStr: randomBytes(12).toString('hex'),
      package: `prepay_id=mock_${params.orderNo}`,
      signType: 'RSA',
      paySign: 'MOCK_SIGN',
    };
  }

  async verifyAndParseWebhook(_headers: Headers, rawBody: string): Promise<VerifiedPaymentResult> {
    const parsed = JSON.parse(rawBody) as {
      orderNo: string;
      paidCents: number;
      transactionId?: string;
    };
    return {
      orderNo: parsed.orderNo,
      paidCents: parsed.paidCents,
      transactionId: parsed.transactionId ?? `mock_tx_${parsed.orderNo}`,
      tradeState: 'SUCCESS',
    };
  }

  async queryOrderPayment(orderNo: string): Promise<VerifiedPaymentResult> {
    return {
      orderNo,
      paidCents: 0,
      transactionId: '',
      tradeState: 'NOTPAY',
    };
  }

  async refundOrder(params: RefundParams): Promise<RefundResult> {
    return {
      success: true,
      refundId: `mock_refund_${params.refundNo}`,
    };
  }
}

export class WechatV3PaymentProvider implements PaymentProvider {
  readonly mode = 'wechat_v3' as const;

  constructor(private readonly config: AppConfig) {}

  private signRsaSha256(message: string): string {
    const signer = createSign('RSA-SHA256');
    signer.update(message);
    signer.end();
    return signer.sign(this.config.WECHAT_PRIVATE_KEY_PEM.replace(/\\n/g, '\n'), 'base64');
  }

  private buildAuthHeader(method: string, urlPath: string, body: string): string {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const nonce = randomBytes(16).toString('hex');
    const signature = this.signRsaSha256(`${method}\n${urlPath}\n${timestamp}\n${nonce}\n${body}\n`);
    return `WECHATPAY2-SHA256-RSA2048 mchid="${this.config.WECHAT_MCH_ID}",nonce_str="${nonce}",signature="${signature}",timestamp="${timestamp}",serial_no="${this.config.WECHAT_MCH_SERIAL_NO}"`;
  }

  async createJsapiPayment(params: CreatePaymentParams): Promise<JsapiPayPayload> {
    const urlPath = '/v3/pay/transactions/jsapi';
    const body = JSON.stringify({
      appid: this.config.WECHAT_APP_ID,
      mchid: this.config.WECHAT_MCH_ID,
      description: params.description,
      out_trade_no: params.orderNo,
      notify_url: this.config.WECHAT_NOTIFY_URL,
      amount: { total: params.totalCents, currency: 'CNY' },
      payer: { openid: params.openid },
    });

    const resp = await fetch(`https://api.mch.weixin.qq.com${urlPath}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        authorization: this.buildAuthHeader('POST', urlPath, body),
      },
      body,
    });
    const data = (await resp.json()) as { prepay_id?: string; message?: string };
    if (!resp.ok || !data.prepay_id) {
      throw new Error(`微信下单失败: ${data.message ?? resp.status}`);
    }

    const timeStamp = String(Math.floor(Date.now() / 1000));
    const nonceStr = randomBytes(16).toString('hex');
    const pkg = `prepay_id=${data.prepay_id}`;
    const paySign = this.signRsaSha256(`${this.config.WECHAT_APP_ID}\n${timeStamp}\n${nonceStr}\n${pkg}\n`);

    return {
      mode: 'wechat_v3',
      timeStamp,
      nonceStr,
      package: pkg,
      signType: 'RSA',
      paySign,
    };
  }

  async verifyAndParseWebhook(headers: Headers, rawBody: string): Promise<VerifiedPaymentResult> {
    const timestamp = headers.get('wechatpay-timestamp') ?? '';
    const nonce = headers.get('wechatpay-nonce') ?? '';
    const signature = headers.get('wechatpay-signature') ?? '';

    const verifier = createVerify('RSA-SHA256');
    verifier.update(`${timestamp}\n${nonce}\n${rawBody}\n`);
    verifier.end();
    const cert = this.config.WECHAT_PLATFORM_CERT_PEM.replace(/\\n/g, '\n');
    if (!verifier.verify(cert, signature, 'base64')) {
      throw new Error('微信支付回调验签失败');
    }

    const payload = JSON.parse(rawBody) as {
      resource: { ciphertext: string; nonce: string; associated_data: string };
    };
    const cipherBuf = Buffer.from(payload.resource.ciphertext, 'base64');
    const authTag = cipherBuf.subarray(cipherBuf.length - 16);
    const encrypted = cipherBuf.subarray(0, cipherBuf.length - 16);
    const decipher = createDecipheriv(
      'aes-256-gcm',
      Buffer.from(this.config.WECHAT_API_V3_KEY, 'utf8'),
      Buffer.from(payload.resource.nonce, 'utf8'),
    );
    decipher.setAuthTag(authTag);
    decipher.setAAD(Buffer.from(payload.resource.associated_data ?? '', 'utf8'));
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
    const tx = JSON.parse(decrypted) as {
      out_trade_no: string;
      transaction_id: string;
      trade_state: 'SUCCESS' | 'NOTPAY' | 'CLOSED' | 'REFUND';
      amount: { total: number };
    };

    return {
      orderNo: tx.out_trade_no,
      transactionId: tx.transaction_id,
      paidCents: tx.amount.total,
      tradeState: tx.trade_state,
    };
  }

  async queryOrderPayment(orderNo: string): Promise<VerifiedPaymentResult> {
    const urlPath = `/v3/pay/transactions/out-trade-no/${orderNo}?mchid=${this.config.WECHAT_MCH_ID}`;
    const resp = await fetch(`https://api.mch.weixin.qq.com${urlPath}`, {
      method: 'GET',
      headers: {
        accept: 'application/json',
        authorization: this.buildAuthHeader('GET', urlPath, ''),
      },
    });
    const tx = (await resp.json()) as {
      out_trade_no?: string;
      transaction_id?: string;
      trade_state?: 'SUCCESS' | 'NOTPAY' | 'CLOSED' | 'REFUND';
      amount?: { total: number };
    };
    return {
      orderNo: tx.out_trade_no ?? orderNo,
      transactionId: tx.transaction_id ?? '',
      paidCents: tx.amount?.total ?? 0,
      tradeState: tx.trade_state ?? 'NOTPAY',
    };
  }

  async refundOrder(params: RefundParams): Promise<RefundResult> {
    const urlPath = '/v3/refund/domestic/refunds';
    const body = JSON.stringify({
      out_trade_no: params.orderNo,
      out_refund_no: params.refundNo,
      reason: params.reason,
      amount: {
        refund: params.refundCents,
        total: params.totalCents,
        currency: 'CNY',
      },
    });
    const resp = await fetch(`https://api.mch.weixin.qq.com${urlPath}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        authorization: this.buildAuthHeader('POST', urlPath, body),
      },
      body,
    });
    const data = (await resp.json()) as { refund_id?: string; message?: string };
    if (!resp.ok || !data.refund_id) {
      return {
        success: false,
        refundId: '',
        errorMessage: data.message ?? `HTTP ${resp.status}`,
      };
    }
    return { success: true, refundId: data.refund_id };
  }
}

export function createPaymentProvider(config: AppConfig): PaymentProvider {
  if (config.PAYMENT_MODE === 'wechat_v3') {
    return new WechatV3PaymentProvider(config);
  }
  return new MockPaymentProvider();
}
```

写入 `apps/server/src/services/printer.ts`：
```ts
import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import {
  formatCents,
  type CupLabelPayload,
  type DiningType,
  type OptionItemSnapshot,
  type PrinterType,
  type PrinterVendor,
  type ReceiptPayload,
} from '@xcoffee/shared';
import type { AppDb } from '../db/client.js';
import { orderItems, orders, printJobs, printers, stores } from '../db/schema.js';
import { generateId } from '../lib/crypto.js';
import type { SseHub } from '../lib/sse.js';
import { formatLocalTime } from '../lib/time.js';

export interface PrinterAdapter {
  printLabels(config: Record<string, string>, labels: CupLabelPayload[]): Promise<void>;
  printReceipt(config: Record<string, string>, receipt: ReceiptPayload): Promise<void>;
}

const mockPreviewAdapter: PrinterAdapter = {
  async printLabels() {
    // 虚拟杯贴预览器：payload 已落库 print_jobs，供后台热敏纸可视化预览
  },
  async printReceipt() {},
};

const feieAdapter: PrinterAdapter = {
  async printLabels(config, labels) {
    const { user = '', ukey = '', sn = '' } = config;
    if (!user || !ukey || !sn) throw new Error('飞鹅打印机缺少 user/ukey/sn 配置');
    for (const label of labels) {
      const stime = String(Math.floor(Date.now() / 1000));
      const sig = createHash('sha1').update(`${user}${ukey}${stime}`).digest('hex');
      const diningText = label.diningType === 'DINE_IN' ? '堂食' : '打包';
      const content = [
        `<SIZE>40,30</SIZE>`,
        `<TEXT x="10" y="10" font="12" w="2" h="2">#${label.pickupCode} ${diningText} (${label.cupIndex}/${label.totalCups})</TEXT>`,
        `<TEXT x="10" y="60" font="12" w="1" h="2">${label.productName}</TEXT>`,
        `<TEXT x="10" y="110" font="12" w="1" h="1">${label.optionsText || '标准出品'}</TEXT>`,
        label.remark ? `<TEXT x="10" y="150" font="12" w="1" h="1">备注:${label.remark}</TEXT>` : '',
      ].join('');
      const body = new URLSearchParams({
        user,
        stime,
        sig,
        apiname: 'Open_printLabelMsg',
        sn,
        content,
        times: '1',
      });
      const resp = await fetch('http://api.feieyun.cn/Api/Open/', { method: 'POST', body });
      const data = (await resp.json()) as { ret: number; msg?: string };
      if (data.ret !== 0) throw new Error(`飞鹅打印失败: ${data.msg ?? data.ret}`);
    }
  },
  async printReceipt(config, receipt) {
    const { user = '', ukey = '', sn = '' } = config;
    if (!user || !ukey || !sn) throw new Error('飞鹅打印机缺少 user/ukey/sn 配置');
    const stime = String(Math.floor(Date.now() / 1000));
    const sig = createHash('sha1').update(`${user}${ukey}${stime}`).digest('hex');
    const lines = receipt.lines
      .map((l) => `${l.productName} x${l.quantity}  ¥${formatCents(l.lineTotalCents)}<BR>${l.optionsText}<BR>`)
      .join('');
    const content = `<CB>${receipt.storeName}</CB><BR><B>取餐号: ${receipt.pickupCode}</B><BR>${lines}合计: ¥${formatCents(receipt.totalCents)}<BR>时间: ${receipt.paidAtText}<BR>`;
    const body = new URLSearchParams({
      user,
      stime,
      sig,
      apiname: 'Open_printMsg',
      sn,
      content,
      times: '1',
    });
    const resp = await fetch('http://api.feieyun.cn/Api/Open/', { method: 'POST', body });
    const data = (await resp.json()) as { ret: number; msg?: string };
    if (data.ret !== 0) throw new Error(`飞鹅小票失败: ${data.msg ?? data.ret}`);
  },
};

const xpyunAdapter: PrinterAdapter = {
  async printLabels(config, labels) {
    const { user = '', userKey = '', sn = '' } = config;
    if (!user || !userKey || !sn) throw new Error('芯烨打印机缺少 user/userKey/sn 配置');
    const timestamp = String(Math.floor(Date.now() / 1000));
    const sign = createHash('sha1').update(`${user}${userKey}${timestamp}`).digest('hex');
    for (const label of labels) {
      const content = `<PAGE><TEXT x="8" y="8" w="2" h="2">#${label.pickupCode} (${label.cupIndex}/${label.totalCups})</TEXT><TEXT x="8" y="64" w="1" h="2">${label.productName}</TEXT><TEXT x="8" y="116" w="1" h="1">${label.optionsText || '标准出品'}</TEXT></PAGE>`;
      const resp = await fetch('https://open.xpyun.net/api/openapi/xprinter/printLabel', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ user, timestamp, sign, sn, content }),
      });
      const data = (await resp.json()) as { code: number; msg?: string };
      if (data.code !== 0) throw new Error(`芯烨杯贴打印失败: ${data.msg ?? data.code}`);
    }
  },
  async printReceipt(config, receipt) {
    const { user = '', userKey = '', sn = '' } = config;
    if (!user || !userKey || !sn) throw new Error('芯烨打印机缺少 user/userKey/sn 配置');
    const timestamp = String(Math.floor(Date.now() / 1000));
    const sign = createHash('sha1').update(`${user}${userKey}${timestamp}`).digest('hex');
    const lines = receipt.lines
      .map((l) => `${l.productName} x${l.quantity} ¥${formatCents(l.lineTotalCents)}\n${l.optionsText}\n`)
      .join('');
    const content = `<CB>${receipt.storeName}</CB>\n<B>取餐号: ${receipt.pickupCode}</B>\n${lines}合计: ¥${formatCents(receipt.totalCents)}\n`;
    const resp = await fetch('https://open.xpyun.net/api/openapi/xprinter/print', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ user, timestamp, sign, sn, content }),
    });
    const data = (await resp.json()) as { code: number; msg?: string };
    if (data.code !== 0) throw new Error(`芯烨小票失败: ${data.msg ?? data.code}`);
  },
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class PrinterService {
  private readonly retryDelaysMs: number[];
  private readonly adapters: Record<PrinterVendor, PrinterAdapter>;

  constructor(
    private readonly db: AppDb,
    private readonly sse: SseHub,
    opts?: {
      retryDelaysMs?: number[];
      adapterOverrides?: Partial<Record<PrinterVendor, PrinterAdapter>>;
    },
  ) {
    this.retryDelaysMs = opts?.retryDelaysMs ?? [3000, 10000];
    this.adapters = {
      MOCK_PREVIEW: mockPreviewAdapter,
      FEIE: feieAdapter,
      XPYUN: xpyunAdapter,
      ...opts?.adapterOverrides,
    };
  }

  buildCupLabels(
    order: typeof orders.$inferSelect,
    items: Array<typeof orderItems.$inferSelect>,
  ): CupLabelPayload[] {
    const totalCups = items.reduce((s, i) => s + i.quantity, 0);
    const paidAtText = formatLocalTime(order.paidAt ?? order.createdAt);
    const labels: CupLabelPayload[] = [];
    let cupIndex = 0;

    for (const item of items) {
      const options = JSON.parse(item.optionsSnapshotJson || '[]') as OptionItemSnapshot[];
      const optionsText = options.map((o) => o.itemName).join(' / ');
      for (let q = 0; q < item.quantity; q++) {
        cupIndex += 1;
        labels.push({
          orderNo: order.orderNo,
          pickupCode: order.pickupCode ?? '---',
          cupIndex,
          totalCups,
          diningType: order.diningType as DiningType,
          productName: item.productNameSnapshot,
          optionsText,
          remark: order.customerRemark,
          paidAtText,
        });
      }
    }
    return labels;
  }

  buildReceipt(
    storeName: string,
    order: typeof orders.$inferSelect,
    items: Array<typeof orderItems.$inferSelect>,
  ): ReceiptPayload {
    return {
      storeName,
      orderNo: order.orderNo,
      pickupCode: order.pickupCode ?? '---',
      diningType: order.diningType as DiningType,
      totalCents: order.totalCents,
      itemCount: order.itemCount,
      remark: order.customerRemark,
      paidAtText: formatLocalTime(order.paidAt ?? order.createdAt),
      lines: items.map((item) => {
        const options = JSON.parse(item.optionsSnapshotJson || '[]') as OptionItemSnapshot[];
        return {
          productName: item.productNameSnapshot,
          optionsText: options.map((o) => o.itemName).join(' / '),
          quantity: item.quantity,
          lineTotalCents: item.lineTotalCents,
        };
      }),
    };
  }

  async dispatchOrderPrintJobs(orderId: string, onlyType?: PrinterType): Promise<void> {
    const order = this.db.select().from(orders).where(eq(orders.id, orderId)).get();
    if (!order) return;
    const store = this.db.select().from(stores).where(eq(stores.id, order.storeId)).get();
    const items = this.db.select().from(orderItems).where(eq(orderItems.orderId, orderId)).all();

    const enabledPrinters = this.db
      .select()
      .from(printers)
      .where(and(eq(printers.storeId, order.storeId), eq(printers.isEnabled, 1)))
      .all()
      .filter((p) => (onlyType ? p.printerType === onlyType : p.autoPrint === 1));

    for (const printer of enabledPrinters) {
      const jobType = printer.printerType as PrinterType;
      const payload =
        jobType === 'LABEL_CUP'
          ? this.buildCupLabels(order, items)
          : this.buildReceipt(store?.name ?? 'XCoffee', order, items);

      const now = Date.now();
      const jobId = generateId('pj');
      this.db
        .insert(printJobs)
        .values({
          id: jobId,
          orderId,
          printerId: printer.id,
          jobType,
          status: 'PENDING',
          payloadJson: JSON.stringify(payload),
          retryCount: 0,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      const adapter = this.adapters[printer.vendor as PrinterVendor];
      const cfg = JSON.parse(printer.configJson || '{}') as Record<string, string>;

      let lastErr: unknown = null;
      let retryCount = 0;
      const maxAttempts = 1 + this.retryDelaysMs.length;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          if (jobType === 'LABEL_CUP') {
            await adapter.printLabels(cfg, payload as CupLabelPayload[]);
          } else {
            await adapter.printReceipt(cfg, payload as ReceiptPayload);
          }
          this.db
            .update(printJobs)
            .set({ status: 'SUCCESS', retryCount, errorMessage: null, updatedAt: Date.now() })
            .where(eq(printJobs.id, jobId))
            .run();
          this.sse.broadcast(order.storeId, 'PRINT_STATUS_UPDATED', {
            orderId,
            jobId,
            status: 'SUCCESS',
          });
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          if (attempt < maxAttempts) {
            retryCount += 1;
            await sleep(this.retryDelaysMs[attempt - 1]);
          }
        }
      }

      if (lastErr) {
        const msg = lastErr instanceof Error ? lastErr.message : String(lastErr);
        this.db
          .update(printJobs)
          .set({ status: 'FAILED', retryCount, errorMessage: msg, updatedAt: Date.now() })
          .where(eq(printJobs.id, jobId))
          .run();
        this.sse.broadcast(order.storeId, 'PRINT_STATUS_UPDATED', {
          orderId,
          jobId,
          status: 'FAILED',
          errorMessage: msg,
        });
      }
    }
  }

  async testPrinter(printerId: string): Promise<{ ok: boolean; error?: string }> {
    const printer = this.db.select().from(printers).where(eq(printers.id, printerId)).get();
    if (!printer) return { ok: false, error: '打印机不存在' };
    const adapter = this.adapters[printer.vendor as PrinterVendor];
    const cfg = JSON.parse(printer.configJson || '{}') as Record<string, string>;
    try {
      if (printer.printerType === 'LABEL_CUP') {
        await adapter.printLabels(cfg, [
          {
            orderNo: 'TEST_PRINT',
            pickupCode: 'A000',
            cupIndex: 1,
            totalCups: 1,
            diningType: 'TAKEAWAY',
            productName: '测试杯贴 · 招牌澳白拿铁',
            optionsText: '大杯 / 少冰 / 燕麦奶',
            remark: '打印机连接正常',
            paidAtText: formatLocalTime(),
          },
        ]);
      } else {
        await adapter.printReceipt(cfg, {
          storeName: 'XCoffee 精品咖啡',
          orderNo: 'TEST_PRINT',
          pickupCode: 'A000',
          diningType: 'DINE_IN',
          totalCents: 2600,
          itemCount: 1,
          remark: '小票机连接正常',
          paidAtText: formatLocalTime(),
          lines: [
            {
              productName: '招牌澳白拿铁',
              optionsText: '中杯 / 热饮',
              quantity: 1,
              lineTotalCents: 2600,
            },
          ],
        });
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }
}
```

- [ ] **Step 4: 运行测试并提交**

Run: `pnpm --filter @xcoffee/server test test/payment-printer.test.ts`
Expected: PASS

```bash
git add apps/server/src/lib/sse.ts apps/server/src/services/payment.ts apps/server/src/services/printer.ts apps/server/test/payment-printer.test.ts
git commit -m "feat(server): add SSE hub, payment providers (Mock + Wechat V3), and printer service with retry"
```

---

### Task 6: 订单核心生命周期服务（权威算价、幂等回调、原子取餐号、排队杯数、临界点兜底、退款与超时关单）

**Files:**
- Create: `apps/server/src/services/order-lifecycle.ts`
- Test: `apps/server/test/order-lifecycle.test.ts`

**Interfaces:**
- Consumes: `AppDb`, `Database.Database`, `PaymentProvider`, `PrinterService`, `WechatService`, `SseHub`, `getProductOptionRules`, `@xcoffee/shared`
- Produces: `OrderLifecycleService`:
  - `getGlobalWaitingCups(storeId)`: `number`
  - `getAheadWaitingCups(storeId, order)`: `number`
  - `createOrder(input)`: 创建订单并返回 `order` + `paymentPayload`
  - `handlePaymentSuccess(params)`: 严格幂等回调、原子分配取餐号、超时临界点恢复或打烊自动退款、广播 SSE 与异步打印
  - `advanceOrderStatus(orderId, targetStatus)`: 校验状态机流转，流转到 `READY_FOR_PICKUP` 触发微信订阅消息
  - `cancelPendingOrder(orderId, customerId)`
  - `refundFullOrder(orderId, reason)`
  - `expireOverdueOrders(nowMs?)`: 定时关单扫描

- [ ] **Step 1: 编写订单全生命周期与临界点容错失败测试**

写入 `apps/server/test/order-lifecycle.test.ts`：
```ts
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { createDatabase } from '../src/db/client.js';
import { DEFAULT_STORE_ID, customers, orders, stores } from '../src/db/schema.js';
import { seedDatabase } from '../src/db/seed.js';
import { SseHub } from '../src/lib/sse.js';
import { OrderLifecycleService } from '../src/services/order-lifecycle.js';
import { createPaymentProvider } from '../src/services/payment.js';
import { PrinterService } from '../src/services/printer.js';
import { WechatService } from '../src/services/wechat.js';

describe('OrderLifecycleService', () => {
  const setup = async () => {
    const handle = createDatabase(':memory:');
    await seedDatabase(handle.db);
    // 放宽营业时段至全天，避免测试受当前时钟影响
    handle.db
      .update(stores)
      .set({ businessHoursJson: JSON.stringify({ start: '00:00', end: '23:59' }) })
      .where(eq(stores.id, DEFAULT_STORE_ID))
      .run();
    handle.db
      .insert(customers)
      .values({ id: 'cust_1', openid: 'mock_openid_1', createdAt: Date.now() })
      .run();

    const config = loadConfig({ PAYMENT_MODE: 'mock', MOCK_WX_LOGIN: 'true' });
    const sse = new SseHub();
    const payment = createPaymentProvider(config);
    const printer = new PrinterService(handle.db, sse, { retryDelaysMs: [1, 1] });
    const wechat = new WechatService(config);
    const svc = new OrderLifecycleService({
      db: handle.db,
      sqlite: handle.sqlite,
      payment,
      printer,
      wechat,
      sse,
    });
    return { ...handle, svc, sse };
  };

  it('prices order authoritatively, allocates sequential pickup codes idempotently, and computes waiting cups', async () => {
    const { svc, db, close } = await setup();
    try {
      // Order 1: 2 cups of large oat-milk iced latte -> (2600 + 300 + 500) * 2 = 6800
      const r1 = await svc.createOrder({
        storeId: DEFAULT_STORE_ID,
        customerId: 'cust_1',
        openid: 'mock_openid_1',
        diningType: 'TAKEAWAY',
        customerRemark: '少冰',
        subscribeGranted: true,
        items: [
          {
            productId: 'prod_latte',
            quantity: 2,
            optionItemIds: [
              'opt_size_l',
              'opt_temp_ice',
              'opt_sugar_none',
              'opt_bean_house',
              'opt_milk_oat',
            ],
          },
        ],
      });
      expect(r1.order.totalCents).toBe(6800);
      expect(r1.order.pickupCode).toBeNull();

      // Order 2: 1 croissant -> 1800
      const r2 = await svc.createOrder({
        storeId: DEFAULT_STORE_ID,
        customerId: 'cust_1',
        openid: 'mock_openid_1',
        diningType: 'DINE_IN',
        subscribeGranted: false,
        items: [{ productId: 'prod_croissant', quantity: 1, optionItemIds: [] }],
      });

      // Duplicate payment callback on order 1 must stay strictly idempotent
      await svc.handlePaymentSuccess({
        orderNo: r1.order.orderNo,
        paidCents: 6800,
        transactionId: 'tx_1',
      });
      await svc.handlePaymentSuccess({
        orderNo: r1.order.orderNo,
        paidCents: 6800,
        transactionId: 'tx_1',
      });

      await svc.handlePaymentSuccess({
        orderNo: r2.order.orderNo,
        paidCents: 1800,
        transactionId: 'tx_2',
      });

      const o1 = db.select().from(orders).where(eq(orders.id, r1.order.id)).get()!;
      const o2 = db.select().from(orders).where(eq(orders.id, r2.order.id)).get()!;
      expect(o1.pickupCode).toBe('A001');
      expect(o2.pickupCode).toBe('A002');

      expect(svc.getGlobalWaitingCups(DEFAULT_STORE_ID)).toBe(3);
      expect(svc.getAheadWaitingCups(DEFAULT_STORE_ID, o1)).toBe(0);
      expect(svc.getAheadWaitingCups(DEFAULT_STORE_ID, o2)).toBe(2);

      // Advance o1 to READY_FOR_PICKUP -> o2 ahead waiting cups drops to 0
      await svc.advanceOrderStatus(o1.id, 'MAKING');
      await svc.advanceOrderStatus(o1.id, 'READY_FOR_PICKUP');
      expect(svc.getAheadWaitingCups(DEFAULT_STORE_ID, o2)).toBe(0);

      // Full refund on o2
      const refunded = await svc.refundFullOrder(o2.id, '顾客临时有事');
      expect(refunded.status).toBe('REFUNDED');
      expect(refunded.refundedCents).toBe(1800);
    } finally {
      close();
    }
  });

  it('rejects ordering when store is closed and handles late payment webhook after timeout cancel', async () => {
    const { svc, db, close } = await setup();
    try {
      const r = await svc.createOrder({
        storeId: DEFAULT_STORE_ID,
        customerId: 'cust_1',
        openid: 'mock_openid_1',
        diningType: 'TAKEAWAY',
        subscribeGranted: false,
        items: [{ productId: 'prod_croissant', quantity: 1, optionItemIds: [] }],
      });

      // Simulate timeout expiration -> CANCELLED
      const expiredCount = svc.expireOverdueOrders(Date.now() + 20 * 60 * 1000);
      expect(expiredCount).toBe(1);

      // Late real payment arrives while store is still open -> recovers into PAID_WAITING with pickup code
      await svc.handlePaymentSuccess({
        orderNo: r.order.orderNo,
        paidCents: 1800,
        transactionId: 'tx_late',
      });
      const recovered = db.select().from(orders).where(eq(orders.id, r.order.id)).get()!;
      expect(recovered.status).toBe('PAID_WAITING');
      expect(recovered.pickupCode).toBe('A001');

      // Close store -> new orders rejected
      db.update(stores).set({ isOpen: 0 }).where(eq(stores.id, DEFAULT_STORE_ID)).run();
      await expect(
        svc.createOrder({
          storeId: DEFAULT_STORE_ID,
          customerId: 'cust_1',
          openid: 'mock_openid_1',
          diningType: 'TAKEAWAY',
          subscribeGranted: false,
          items: [{ productId: 'prod_croissant', quantity: 1, optionItemIds: [] }],
        }),
      ).rejects.toThrow(/已打烊/);
    } finally {
      close();
    }
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `pnpm --filter @xcoffee/server test test/order-lifecycle.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现 `src/services/order-lifecycle.ts`**

写入 `apps/server/src/services/order-lifecycle.ts`：
```ts
import type Database from 'better-sqlite3';
import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import {
  calculateOrderPricing,
  canCancelOrderStatus,
  canRefundOrderStatus,
  canTransitionOrderStatus,
  validateAndPriceCartItem,
  type DiningType,
  type OrderStatus,
} from '@xcoffee/shared';
import type { AppDb } from '../db/client.js';
import {
  customers,
  orderItems,
  orders,
  products,
  stores,
} from '../db/schema.js';
import { generateId, generateOrderNo } from '../lib/crypto.js';
import type { SseHub } from '../lib/sse.js';
import { getBizDate, isWithinBusinessHours } from '../lib/time.js';
import { getProductOptionRules } from './catalog.js';
import type { JsapiPayPayload, PaymentProvider } from './payment.js';
import type { PrinterService } from './printer.js';
import type { WechatService } from './wechat.js';

export class BusinessError extends Error {
  constructor(
    message: string,
    public readonly statusCode: 400 | 403 | 404 | 409 = 400,
  ) {
    super(message);
    this.name = 'BusinessError';
  }
}

export interface CreateOrderInput {
  storeId: string;
  customerId: string;
  openid: string;
  diningType: DiningType;
  customerRemark?: string | null;
  subscribeGranted: boolean;
  items: Array<{
    productId: string;
    quantity: number;
    optionItemIds: string[];
  }>;
}

export class OrderLifecycleService {
  constructor(
    private readonly deps: {
      db: AppDb;
      sqlite: Database.Database;
      payment: PaymentProvider;
      printer: PrinterService;
      wechat: WechatService;
      sse: SseHub;
    },
  ) {}

  private isStoreCurrentlyOpen(store: typeof stores.$inferSelect, nowMs = Date.now()): boolean {
    if (store.isOpen !== 1) return false;
    const hours = JSON.parse(store.businessHoursJson || '{"start":"08:00","end":"22:00"}') as {
      start: string;
      end: string;
    };
    return isWithinBusinessHours(hours, nowMs);
  }

  getGlobalWaitingCups(storeId: string): number {
    const row = this.deps.db
      .select({ total: sql<number>`COALESCE(SUM(${orders.itemCount}), 0)` })
      .from(orders)
      .where(and(eq(orders.storeId, storeId), inArray(orders.status, ['PAID_WAITING', 'MAKING'])))
      .get();
    return Number(row?.total ?? 0);
  }

  getAheadWaitingCups(storeId: string, order: typeof orders.$inferSelect): number {
    if ((order.status !== 'PAID_WAITING' && order.status !== 'MAKING') || !order.paidAt) {
      return 0;
    }
    const row = this.deps.db
      .select({ total: sql<number>`COALESCE(SUM(${orders.itemCount}), 0)` })
      .from(orders)
      .where(
        and(
          eq(orders.storeId, storeId),
          inArray(orders.status, ['PAID_WAITING', 'MAKING']),
          lt(orders.paidAt, order.paidAt),
        ),
      )
      .get();
    return Number(row?.total ?? 0);
  }

  async createOrder(
    input: CreateOrderInput,
  ): Promise<{ order: typeof orders.$inferSelect; payment: JsapiPayPayload }> {
    const now = Date.now();
    const store = this.deps.db.select().from(stores).where(eq(stores.id, input.storeId)).get();
    if (!store) throw new BusinessError('门店不存在', 404);
    if (!this.isStoreCurrentlyOpen(store, now)) {
      throw new BusinessError('门店当前已打烊，暂不接单', 400);
    }
    if (input.items.length === 0) {
      throw new BusinessError('请至少选择一杯饮品或商品', 400);
    }

    const pricedItems = input.items.map((reqItem) => {
      const product = this.deps.db
        .select()
        .from(products)
        .where(eq(products.id, reqItem.productId))
        .get();
      if (!product || product.storeId !== input.storeId || product.isAvailable !== 1) {
        throw new BusinessError('所选商品已下架或不存在', 400);
      }
      if (product.isSoldOut === 1) {
        throw new BusinessError(`商品「${product.name}」已估清`, 400);
      }
      const groups = getProductOptionRules(this.deps.db, product.id);
      return validateAndPriceCartItem({
        productId: product.id,
        productName: product.name,
        productImage: product.imageUrl,
        basePriceCents: product.basePriceCents,
        quantity: reqItem.quantity,
        groups,
        selectedOptionItemIds: reqItem.optionItemIds,
      });
    });

    const summary = calculateOrderPricing(pricedItems);
    const orderId = generateId('ord');
    const orderNo = generateOrderNo(now);
    const bizDate = getBizDate(now);
    const expiresAt = now + 15 * 60 * 1000;

    const tx = this.deps.sqlite.transaction(() => {
      this.deps.db
        .insert(orders)
        .values({
          id: orderId,
          orderNo,
          storeId: input.storeId,
          customerId: input.customerId,
          bizDate,
          pickupCode: null,
          diningType: input.diningType,
          status: 'PENDING_PAYMENT',
          totalCents: summary.totalCents,
          paidCents: 0,
          refundedCents: 0,
          itemCount: summary.itemCount,
          customerRemark: input.customerRemark?.trim() || null,
          subscribeGranted: input.subscribeGranted ? 1 : 0,
          paymentProvider: this.deps.payment.mode === 'wechat_v3' ? 'WECHAT_V3' : 'MOCK',
          expiresAt,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      for (const item of summary.items) {
        this.deps.db
          .insert(orderItems)
          .values({
            id: generateId('oi'),
            orderId,
            productId: item.productId,
            productNameSnapshot: item.productNameSnapshot,
            productImageSnapshot: item.productImageSnapshot,
            unitBasePriceCents: item.unitBasePriceCents,
            unitOptionsDeltaCents: item.unitOptionsDeltaCents,
            optionsSnapshotJson: JSON.stringify(item.optionsSnapshot),
            quantity: item.quantity,
            lineTotalCents: item.lineTotalCents,
          })
          .run();
      }
    });
    tx();

    const order = this.deps.db.select().from(orders).where(eq(orders.id, orderId)).get()!;
    const payPayload = await this.deps.payment.createJsapiPayment({
      orderNo,
      totalCents: order.totalCents,
      description: `${store.name} - ${summary.items[0].productNameSnapshot}等${summary.itemCount}件`,
      openid: input.openid,
    });

    return { order, payment: payPayload };
  }

  async handlePaymentSuccess(params: {
    orderNo: string;
    paidCents: number;
    transactionId: string;
  }): Promise<{ processed: boolean; autoRefunded?: boolean; orderId?: string }> {
    const existing = this.deps.db
      .select()
      .from(orders)
      .where(eq(orders.orderNo, params.orderNo))
      .get();
    if (!existing) throw new BusinessError('订单不存在', 404);
    if (params.paidCents !== existing.totalCents) {
      throw new BusinessError('支付金额与订单总额不匹配', 400);
    }

    const store = this.deps.db.select().from(stores).where(eq(stores.id, existing.storeId)).get()!;
    const now = Date.now();
    const bizDate = getBizDate(now);

    const allocatePickupCode = (): string => {
      const row = this.deps.sqlite
        .prepare(
          `INSERT INTO daily_pickup_counters (store_id, biz_date, current_seq)
           VALUES (?, ?, 1)
           ON CONFLICT(store_id, biz_date) DO UPDATE SET current_seq = current_seq + 1
           RETURNING current_seq`,
        )
        .get(existing.storeId, bizDate) as { current_seq: number };
      const seqStr = String(row.current_seq).padStart(3, '0');
      return `${store.pickupPrefix}${seqStr}`;
    };

    let outcome: 'PROCESSED' | 'IDEMPOTENT_SKIP' | 'NEED_AUTO_REFUND' = 'IDEMPOTENT_SKIP';
    let assignedPickupCode: string | null = null;

    const tx = this.deps.sqlite.transaction(() => {
      // 常规路径：PENDING_PAYMENT -> PAID_WAITING
      const res = this.deps.sqlite
        .prepare(
          `UPDATE orders
           SET status = 'PAID_WAITING', paid_cents = ?, wx_transaction_id = ?, paid_at = ?, biz_date = ?, updated_at = ?
           WHERE id = ? AND status = 'PENDING_PAYMENT'`,
        )
        .run(params.paidCents, params.transactionId, now, bizDate, now, existing.id);

      if (res.changes === 1) {
        assignedPickupCode = allocatePickupCode();
        this.deps.sqlite
          .prepare(`UPDATE orders SET pickup_code = ? WHERE id = ?`)
          .run(assignedPickupCode, existing.id);
        outcome = 'PROCESSED';
        return;
      }

      // 临界点检查：若刚被超时关单但微信侧已真实扣款
      const current = this.deps.db.select().from(orders).where(eq(orders.id, existing.id)).get()!;
      if (current.status === 'CANCELLED') {
        if (this.isStoreCurrentlyOpen(store, now)) {
          assignedPickupCode = allocatePickupCode();
          this.deps.sqlite
            .prepare(
              `UPDATE orders
               SET status = 'PAID_WAITING', paid_cents = ?, wx_transaction_id = ?, paid_at = ?, biz_date = ?, pickup_code = ?, updated_at = ?
               WHERE id = ? AND status = 'CANCELLED'`,
            )
            .run(
              params.paidCents,
              params.transactionId,
              now,
              bizDate,
              assignedPickupCode,
              now,
              existing.id,
            );
          outcome = 'PROCESSED';
        } else {
          this.deps.sqlite
            .prepare(
              `UPDATE orders
               SET status = 'REFUNDING', paid_cents = ?, wx_transaction_id = ?, paid_at = ?, refund_reason = '超时回调门店已打烊自动退款', updated_at = ?
               WHERE id = ? AND status = 'CANCELLED'`,
            )
            .run(params.paidCents, params.transactionId, now, now, existing.id);
          outcome = 'NEED_AUTO_REFUND';
        }
      }
    });
    tx();

    if (outcome === 'IDEMPOTENT_SKIP') {
      return { processed: false, orderId: existing.id };
    }

    if (outcome === 'NEED_AUTO_REFUND') {
      const refundRes = await this.deps.payment.refundOrder({
        orderNo: existing.orderNo,
        refundNo: generateId('rf'),
        totalCents: existing.totalCents,
        refundCents: existing.totalCents,
        reason: '超时回调门店已打烊自动退款',
      });
      if (refundRes.success) {
        this.deps.db
          .update(orders)
          .set({
            status: 'REFUNDED',
            refundedCents: existing.totalCents,
            wxRefundId: refundRes.refundId,
            refundedAt: Date.now(),
            updatedAt: Date.now(),
          })
          .where(eq(orders.id, existing.id))
          .run();
      }
      return { processed: true, autoRefunded: true, orderId: existing.id };
    }

    // 异步广播吧台 + 异步投递云打印（不阻塞支付回调返回）
    this.deps.sse.broadcast(existing.storeId, 'NEW_ORDER', {
      orderId: existing.id,
      pickupCode: assignedPickupCode,
    });
    void this.deps.printer.dispatchOrderPrintJobs(existing.id);

    return { processed: true, orderId: existing.id };
  }

  async advanceOrderStatus(orderId: string, targetStatus: OrderStatus) {
    const order = this.deps.db.select().from(orders).where(eq(orders.id, orderId)).get();
    if (!order) throw new BusinessError('订单不存在', 404);
    if (!canTransitionOrderStatus(order.status as OrderStatus, targetStatus)) {
      throw new BusinessError(`订单当前状态「${order.status}」不允许变更为「${targetStatus}」`, 409);
    }

    const now = Date.now();
    const patch: Record<string, unknown> = { status: targetStatus, updatedAt: now };
    if (targetStatus === 'MAKING') patch.makingAt = now;
    if (targetStatus === 'READY_FOR_PICKUP') patch.readyAt = now;
    if (targetStatus === 'COMPLETED') patch.completedAt = now;

    this.deps.db.update(orders).set(patch).where(eq(orders.id, orderId)).run();
    const updated = this.deps.db.select().from(orders).where(eq(orders.id, orderId)).get()!;
    this.deps.sse.broadcast(order.storeId, 'ORDER_UPDATED', {
      orderId,
      status: targetStatus,
      pickupCode: updated.pickupCode,
    });

    if (targetStatus === 'READY_FOR_PICKUP' && updated.subscribeGranted === 1 && updated.pickupCode) {
      const cust = this.deps.db
        .select()
        .from(customers)
        .where(eq(customers.id, updated.customerId))
        .get();
      const store = this.deps.db.select().from(stores).where(eq(stores.id, updated.storeId)).get();
      const items = this.deps.db.select().from(orderItems).where(eq(orderItems.orderId, orderId)).all();
      const summary = items.map((i) => i.productNameSnapshot).join('、');
      if (cust) {
        void this.deps.wechat
          .sendPickupSubscribeMessage({
            openid: cust.openid,
            pickupCode: updated.pickupCode,
            productSummary: summary,
            storeName: store?.name ?? 'XCoffee',
          })
          .catch(() => {});
      }
    }

    return updated;
  }

  cancelPendingOrder(orderId: string, customerId: string) {
    const order = this.deps.db.select().from(orders).where(eq(orders.id, orderId)).get();
    if (!order || order.customerId !== customerId) {
      throw new BusinessError('订单不存在', 404);
    }
    if (!canCancelOrderStatus(order.status as OrderStatus)) {
      throw new BusinessError('仅待支付订单可以取消', 409);
    }
    this.deps.db
      .update(orders)
      .set({ status: 'CANCELLED', updatedAt: Date.now() })
      .where(and(eq(orders.id, orderId), eq(orders.status, 'PENDING_PAYMENT')))
      .run();
    return this.deps.db.select().from(orders).where(eq(orders.id, orderId)).get()!;
  }

  async refundFullOrder(orderId: string, reason: string) {
    const order = this.deps.db.select().from(orders).where(eq(orders.id, orderId)).get();
    if (!order) throw new BusinessError('订单不存在', 404);
    const originalStatus = order.status as OrderStatus;
    if (!canRefundOrderStatus(originalStatus)) {
      throw new BusinessError('当前订单状态不支持退款', 409);
    }

    const lockRes = this.deps.db
      .update(orders)
      .set({ status: 'REFUNDING', refundReason: reason, updatedAt: Date.now() })
      .where(and(eq(orders.id, orderId), eq(orders.status, originalStatus)))
      .run();
    if (lockRes.changes === 0) {
      throw new BusinessError('订单状态正在变更，请重试', 409);
    }

    const refundRes = await this.deps.payment.refundOrder({
      orderNo: order.orderNo,
      refundNo: generateId('rf'),
      totalCents: order.paidCents || order.totalCents,
      refundCents: order.paidCents || order.totalCents,
      reason,
    });

    if (!refundRes.success) {
      this.deps.db
        .update(orders)
        .set({ status: originalStatus, updatedAt: Date.now() })
        .where(eq(orders.id, orderId))
        .run();
      throw new BusinessError(`退款失败: ${refundRes.errorMessage ?? '支付网关异常'}`, 400);
    }

    const now = Date.now();
    this.deps.db
      .update(orders)
      .set({
        status: 'REFUNDED',
        refundedCents: order.paidCents || order.totalCents,
        wxRefundId: refundRes.refundId,
        refundedAt: now,
        updatedAt: now,
      })
      .where(eq(orders.id, orderId))
      .run();

    const updated = this.deps.db.select().from(orders).where(eq(orders.id, orderId)).get()!;
    this.deps.sse.broadcast(order.storeId, 'ORDER_UPDATED', {
      orderId,
      status: 'REFUNDED',
      pickupCode: updated.pickupCode,
    });
    return updated;
  }

  expireOverdueOrders(nowMs = Date.now()): number {
    const res = this.deps.db
      .update(orders)
      .set({ status: 'CANCELLED', updatedAt: nowMs })
      .where(and(eq(orders.status, 'PENDING_PAYMENT'), lt(orders.expiresAt, nowMs)))
      .run();
    return res.changes;
  }
}
```

- [ ] **Step 4: 运行测试并提交**

Run: `pnpm --filter @xcoffee/server test test/order-lifecycle.test.ts`
Expected: PASS

```bash
git add apps/server/src/services/order-lifecycle.ts apps/server/test/order-lifecycle.test.ts
git commit -m "feat(server): implement order lifecycle engine with atomic pickup codes, idempotent webhooks, and refund"
```

---

### Task 7: 小程序端业务路由、微信回调 Webhook 与吧台 SSE 接单/退款路由

**Files:**
- Create: `apps/server/src/routes/mp-orders.ts`
- Create: `apps/server/src/routes/admin-orders.ts`
- Create: `apps/server/src/routes/webhooks.ts`
- Test: `apps/server/test/orders-api.test.ts`

**Interfaces:**
- Consumes: `AppConfig`, `AppDb`, `OrderLifecycleService`, `PaymentProvider`, `PrinterService`, `SseHub`, `getMenuCatalog`
- Produces:
  - `createMpRoutes(deps)`（`/bootstrap`, `/orders`, `/orders/:id`, `/orders/:id/mock-pay`, `/orders/:id/sync-payment`, `/orders/:id/cancel`）
  - `createAdminOrderRoutes(deps)`（`/orders/stream`, `/orders/active`, `/orders`, `/orders/:id/status`, `/orders/:id/reprint`, `/orders/:id/print-jobs`, `/orders/:id/refund`）
  - `createWebhookRoutes(deps)`（`/wechat-pay`）

- [ ] **Step 1: 编写 C 端下单到吧台接单、权限隔离与顾客防越权失败测试**

写入 `apps/server/test/orders-api.test.ts`：
```ts
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { createDatabase } from '../src/db/client.js';
import { DEFAULT_STORE_ID, stores } from '../src/db/schema.js';
import { seedDatabase } from '../src/db/seed.js';
import { SseHub } from '../src/lib/sse.js';
import { createAdminAuthRoutes } from '../src/routes/admin-auth.js';
import { createAdminOrderRoutes } from '../src/routes/admin-orders.js';
import { createMpAuthRoutes } from '../src/routes/mp-auth.js';
import { createMpRoutes } from '../src/routes/mp-orders.js';
import { createWebhookRoutes } from '../src/routes/webhooks.js';
import { BusinessError, OrderLifecycleService } from '../src/services/order-lifecycle.js';
import { createPaymentProvider } from '../src/services/payment.js';
import { PrinterService } from '../src/services/printer.js';
import { WechatService } from '../src/services/wechat.js';

describe('MP and Admin orders API end-to-end', () => {
  it('completes bootstrap -> order -> mock pay -> barista advance -> customer isolation -> manager refund', async () => {
    const { db, sqlite, close } = createDatabase(':memory:');
    await seedDatabase(db);
    db.update(stores)
      .set({ businessHoursJson: JSON.stringify({ start: '00:00', end: '23:59' }) })
      .where(eq(stores.id, DEFAULT_STORE_ID))
      .run();

    const config = loadConfig({ PAYMENT_MODE: 'mock', MOCK_WX_LOGIN: 'true' });
    const sse = new SseHub();
    const payment = createPaymentProvider(config);
    const printer = new PrinterService(db, sse, { retryDelaysMs: [1, 1] });
    const wechat = new WechatService(config);
    const lifecycle = new OrderLifecycleService({ db, sqlite, payment, printer, wechat, sse });

    const app = new Hono();
    app.onError((err, c) => {
      if (err instanceof BusinessError) return c.json({ error: err.message }, err.statusCode);
      return c.json({ error: err.message }, 500);
    });
    app.route('/api/mp/auth', createMpAuthRoutes({ db, config, wechat }));
    app.route('/api/mp', createMpRoutes({ db, config, lifecycle, payment }));
    app.route('/api/admin/auth', createAdminAuthRoutes({ db, config }));
    app.route('/api/admin', createAdminOrderRoutes({ db, config, lifecycle, printer, sse }));
    app.route('/api/webhooks', createWebhookRoutes({ payment, lifecycle }));

    try {
      const loginMp = async (code: string) => {
        const res = await app.request('/api/mp/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ code }),
        });
        return ((await res.json()) as { token: string }).token;
      };
      const loginStaff = async (username: string, password: string) => {
        const res = await app.request('/api/admin/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ username, password }),
        });
        return ((await res.json()) as { token: string }).token;
      };

      const cust1Token = await loginMp('wx_u1');
      const cust2Token = await loginMp('wx_u2');
      const baristaToken = await loginStaff('barista', 'barista123');
      const mgrToken = await loginStaff('admin', 'admin123');

      // Bootstrap
      const boot = await app.request('/api/mp/bootstrap');
      expect(boot.status).toBe(200);
      const bootData = (await boot.json()) as { waitingCups: number; categories: unknown[] };
      expect(bootData.waitingCups).toBe(0);
      expect(bootData.categories.length).toBeGreaterThan(0);

      // Customer 1 creates order
      const createRes = await app.request('/api/mp/orders', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${cust1Token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          diningType: 'TAKEAWAY',
          subscribeGranted: true,
          items: [{ productId: 'prod_croissant', quantity: 2, optionItemIds: [] }],
        }),
      });
      expect(createRes.status).toBe(201);
      const created = (await createRes.json()) as { order: { id: string; totalCents: number } };
      expect(created.order.totalCents).toBe(3600);

      // Customer 2 cannot view Customer 1's order
      const crossView = await app.request(`/api/mp/orders/${created.order.id}`, {
        headers: { authorization: `Bearer ${cust2Token}` },
      });
      expect(crossView.status).toBe(404);

      // Customer 1 pays via mock-pay
      const payRes = await app.request(`/api/mp/orders/${created.order.id}/mock-pay`, {
        method: 'POST',
        headers: { authorization: `Bearer ${cust1Token}` },
      });
      expect(payRes.status).toBe(200);

      // Barista sees active order & advances status
      const activeRes = await app.request('/api/admin/orders/active', {
        headers: { authorization: `Bearer ${baristaToken}` },
      });
      const activeData = (await activeRes.json()) as { orders: Array<{ id: string; pickupCode: string }> };
      expect(activeData.orders).toHaveLength(1);
      expect(activeData.orders[0].pickupCode).toBe('A001');

      const makingRes = await app.request(`/api/admin/orders/${created.order.id}/status`, {
        method: 'PATCH',
        headers: {
          authorization: `Bearer ${baristaToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ status: 'MAKING' }),
      });
      expect(makingRes.status).toBe(200);

      // Barista blocked from refunding (403); Manager succeeds
      const baristaRefund = await app.request(`/api/admin/orders/${created.order.id}/refund`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${baristaToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ reason: '测试' }),
      });
      expect(baristaRefund.status).toBe(403);

      const mgrRefund = await app.request(`/api/admin/orders/${created.order.id}/refund`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${mgrToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ reason: '顾客改主意' }),
      });
      expect(mgrRefund.status).toBe(200);
    } finally {
      close();
    }
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `pnpm --filter @xcoffee/server test test/orders-api.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现 `routes/mp-orders.ts`, `routes/admin-orders.ts`, `routes/webhooks.ts`**

写入 `apps/server/src/routes/mp-orders.ts`：
```ts
import { desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import type { OptionItemSnapshot } from '@xcoffee/shared';
import type { AppConfig } from '../config.js';
import type { AppDb } from '../db/client.js';
import { DEFAULT_STORE_ID, orderItems, orders, stores } from '../db/schema.js';
import { isWithinBusinessHours } from '../lib/time.js';
import { requireCustomerAuth } from '../middleware/auth.js';
import { getMenuCatalog } from '../services/catalog.js';
import type { OrderLifecycleService } from '../services/order-lifecycle.js';
import type { PaymentProvider } from '../services/payment.js';

const createOrderSchema = z.object({
  diningType: z.enum(['DINE_IN', 'TAKEAWAY']),
  customerRemark: z.string().max(120).optional(),
  subscribeGranted: z.boolean().default(false),
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        quantity: z.number().int().min(1).max(99),
        optionItemIds: z.array(z.string()).default([]),
      }),
    )
    .min(1),
});

function formatOrderWithItems(
  order: typeof orders.$inferSelect,
  items: Array<typeof orderItems.$inferSelect>,
  aheadWaitingCups?: number,
) {
  return {
    id: order.id,
    orderNo: order.orderNo,
    pickupCode: order.pickupCode,
    diningType: order.diningType,
    status: order.status,
    totalCents: order.totalCents,
    paidCents: order.paidCents,
    refundedCents: order.refundedCents,
    itemCount: order.itemCount,
    customerRemark: order.customerRemark,
    paymentProvider: order.paymentProvider,
    paidAt: order.paidAt,
    makingAt: order.makingAt,
    readyAt: order.readyAt,
    completedAt: order.completedAt,
    expiresAt: order.expiresAt,
    createdAt: order.createdAt,
    aheadWaitingCups,
    items: items.map((i) => ({
      id: i.id,
      productId: i.productId,
      productName: i.productNameSnapshot,
      productImage: i.productImageSnapshot,
      unitBasePriceCents: i.unitBasePriceCents,
      unitOptionsDeltaCents: i.unitOptionsDeltaCents,
      options: JSON.parse(i.optionsSnapshotJson || '[]') as OptionItemSnapshot[],
      quantity: i.quantity,
      lineTotalCents: i.lineTotalCents,
    })),
  };
}

export function createMpRoutes(deps: {
  db: AppDb;
  config: AppConfig;
  lifecycle: OrderLifecycleService;
  payment: PaymentProvider;
}) {
  const app = new Hono();

  // 公开接口：扫码落地页一次性拉取门店、菜单、规格与排队杯数
  app.get('/bootstrap', (c) => {
    const storeId = c.req.query('storeId') || DEFAULT_STORE_ID;
    const store = deps.db.select().from(stores).where(eq(stores.id, storeId)).get();
    if (!store) return c.json({ error: '门店不存在' }, 404);
    const hours = JSON.parse(store.businessHoursJson || '{"start":"08:00","end":"22:00"}') as {
      start: string;
      end: string;
    };
    const isCurrentlyOpen = store.isOpen === 1 && isWithinBusinessHours(hours);
    const catalog = getMenuCatalog(deps.db, storeId, false);
    const waitingCups = deps.lifecycle.getGlobalWaitingCups(storeId);

    return c.json({
      store: {
        id: store.id,
        name: store.name,
        logoUrl: store.logoUrl,
        address: store.address,
        phone: store.phone,
        announcement: store.announcement,
        banners: JSON.parse(store.bannersJson || '[]'),
        isOpen: store.isOpen === 1,
        isCurrentlyOpen,
        businessHours: hours,
      },
      paymentMode: deps.config.PAYMENT_MODE,
      subscribeTemplateId: deps.config.WECHAT_SUBSCRIBE_TEMPLATE_ID || null,
      waitingCups,
      ...catalog,
    });
  });

  // 需登录接口
  app.use('/orders/*', requireCustomerAuth(deps.config.JWT_SECRET));
  app.use('/orders', requireCustomerAuth(deps.config.JWT_SECRET));

  app.post('/orders', async (c) => {
    const parsed = createOrderSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return c.json({ error: '下单参数无效', issues: parsed.error.issues }, 400);
    }
    const customer = c.get('customer');
    const result = await deps.lifecycle.createOrder({
      storeId: DEFAULT_STORE_ID,
      customerId: customer.customerId,
      openid: customer.openid,
      diningType: parsed.data.diningType,
      customerRemark: parsed.data.customerRemark,
      subscribeGranted: parsed.data.subscribeGranted,
      items: parsed.data.items,
    });
    const items = deps.db
      .select()
      .from(orderItems)
      .where(eq(orderItems.orderId, result.order.id))
      .all();
    return c.json(
      {
        order: formatOrderWithItems(result.order, items, 0),
        payment: result.payment,
      },
      201,
    );
  });

  app.post('/orders/:id/mock-pay', async (c) => {
    if (deps.config.PAYMENT_MODE !== 'mock') {
      return c.json({ error: '生产环境已禁用模拟支付' }, 403);
    }
    const customer = c.get('customer');
    const order = deps.db.select().from(orders).where(eq(orders.id, c.req.param('id'))).get();
    if (!order || order.customerId !== customer.customerId) {
      return c.json({ error: '订单不存在' }, 404);
    }
    await deps.lifecycle.handlePaymentSuccess({
      orderNo: order.orderNo,
      paidCents: order.totalCents,
      transactionId: `mock_tx_${order.orderNo}`,
    });
    const updated = deps.db.select().from(orders).where(eq(orders.id, order.id)).get()!;
    const items = deps.db.select().from(orderItems).where(eq(orderItems.orderId, order.id)).all();
    return c.json({
      order: formatOrderWithItems(
        updated,
        items,
        deps.lifecycle.getAheadWaitingCups(updated.storeId, updated),
      ),
    });
  });

  app.post('/orders/:id/sync-payment', async (c) => {
    const customer = c.get('customer');
    const order = deps.db.select().from(orders).where(eq(orders.id, c.req.param('id'))).get();
    if (!order || order.customerId !== customer.customerId) {
      return c.json({ error: '订单不存在' }, 404);
    }
    if (order.status === 'PENDING_PAYMENT' && deps.payment.mode === 'wechat_v3') {
      const queried = await deps.payment.queryOrderPayment(order.orderNo);
      if (queried.tradeState === 'SUCCESS' && queried.paidCents === order.totalCents) {
        await deps.lifecycle.handlePaymentSuccess({
          orderNo: order.orderNo,
          paidCents: queried.paidCents,
          transactionId: queried.transactionId,
        });
      }
    }
    const latest = deps.db.select().from(orders).where(eq(orders.id, order.id)).get()!;
    const items = deps.db.select().from(orderItems).where(eq(orderItems.orderId, order.id)).all();
    return c.json({
      order: formatOrderWithItems(
        latest,
        items,
        deps.lifecycle.getAheadWaitingCups(latest.storeId, latest),
      ),
    });
  });

  app.post('/orders/:id/cancel', (c) => {
    const customer = c.get('customer');
    const updated = deps.lifecycle.cancelPendingOrder(c.req.param('id'), customer.customerId);
    const items = deps.db.select().from(orderItems).where(eq(orderItems.orderId, updated.id)).all();
    return c.json({ order: formatOrderWithItems(updated, items, 0) });
  });

  app.get('/orders', (c) => {
    const customer = c.get('customer');
    const list = deps.db
      .select()
      .from(orders)
      .where(eq(orders.customerId, customer.customerId))
      .orderBy(desc(orders.createdAt))
      .limit(50)
      .all();

    const formatted = list.map((o) => {
      const items = deps.db.select().from(orderItems).where(eq(orderItems.orderId, o.id)).all();
      return formatOrderWithItems(o, items, deps.lifecycle.getAheadWaitingCups(o.storeId, o));
    });
    return c.json({ orders: formatted });
  });

  app.get('/orders/:id', (c) => {
    const customer = c.get('customer');
    const order = deps.db.select().from(orders).where(eq(orders.id, c.req.param('id'))).get();
    if (!order || order.customerId !== customer.customerId) {
      return c.json({ error: '订单不存在' }, 404);
    }
    const items = deps.db.select().from(orderItems).where(eq(orderItems.orderId, order.id)).all();
    return c.json({
      order: formatOrderWithItems(
        order,
        items,
        deps.lifecycle.getAheadWaitingCups(order.storeId, order),
      ),
    });
  });

  return app;
}
```

写入 `apps/server/src/routes/admin-orders.ts`：
```ts
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { z } from 'zod';
import type { OptionItemSnapshot, OrderStatus, PrinterType } from '@xcoffee/shared';
import type { AppConfig } from '../config.js';
import type { AppDb } from '../db/client.js';
import { orderItems, orders, printJobs } from '../db/schema.js';
import type { SseHub } from '../lib/sse.js';
import { requireManager, requireStaffAuth } from '../middleware/auth.js';
import type { OrderLifecycleService } from '../services/order-lifecycle.js';
import type { PrinterService } from '../services/printer.js';

export function createAdminOrderRoutes(deps: {
  db: AppDb;
  config: AppConfig;
  lifecycle: OrderLifecycleService;
  printer: PrinterService;
  sse: SseHub;
}) {
  const app = new Hono();
  app.use('*', requireStaffAuth(deps.config.JWT_SECRET));

  const hydrateOrders = (rows: Array<typeof orders.$inferSelect>) =>
    rows.map((o) => {
      const items = deps.db.select().from(orderItems).where(eq(orderItems.orderId, o.id)).all();
      const jobs = deps.db
        .select()
        .from(printJobs)
        .where(eq(printJobs.orderId, o.id))
        .orderBy(desc(printJobs.createdAt))
        .all();
      const latestPrintStatus = jobs[0]?.status ?? null;
      return {
        ...o,
        latestPrintStatus,
        items: items.map((i) => ({
          id: i.id,
          productId: i.productId,
          productName: i.productNameSnapshot,
          quantity: i.quantity,
          lineTotalCents: i.lineTotalCents,
          options: JSON.parse(i.optionsSnapshotJson || '[]') as OptionItemSnapshot[],
        })),
      };
    });

  // SSE 实时推单流（BARISTA & MANAGER）
  app.get('/orders/stream', (c) => {
    const storeId = c.get('staff').storeId;
    return streamSSE(c, async (stream) => {
      let alive = true;
      const unsubscribe = deps.sse.subscribe(storeId, (msg) => {
        if (!alive) return;
        void stream.writeSSE({
          event: msg.event,
          data: JSON.stringify(msg.data),
        });
      });

      await stream.writeSSE({ event: 'CONNECTED', data: JSON.stringify({ storeId }) });

      const timer = setInterval(() => {
        if (!alive) return;
        void stream.writeSSE({ event: 'HEARTBEAT', data: String(Date.now()) });
      }, 25_000);

      stream.onAbort(() => {
        alive = false;
        clearInterval(timer);
        unsubscribe();
      });

      while (alive) {
        await stream.sleep(1000);
      }
    });
  });

  // 吧台当前活跃订单看板（BARISTA & MANAGER）
  app.get('/orders/active', (c) => {
    const storeId = c.get('staff').storeId;
    const rows = deps.db
      .select()
      .from(orders)
      .where(
        and(
          eq(orders.storeId, storeId),
          inArray(orders.status, ['PAID_WAITING', 'MAKING', 'READY_FOR_PICKUP']),
        ),
      )
      .orderBy(asc(orders.paidAt))
      .all();
    return c.json({ orders: hydrateOrders(rows) });
  });

  // 推进订单状态（BARISTA & MANAGER）
  app.patch('/orders/:id/status', async (c) => {
    const parsed = z
      .object({ status: z.enum(['MAKING', 'READY_FOR_PICKUP', 'COMPLETED']) })
      .safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: '无效的目标状态' }, 400);
    const updated = await deps.lifecycle.advanceOrderStatus(
      c.req.param('id'),
      parsed.data.status as OrderStatus,
    );
    return c.json({ order: updated });
  });

  // 手动补打杯贴或小票（BARISTA & MANAGER）
  app.post('/orders/:id/reprint', async (c) => {
    const body = z
      .object({ printerType: z.enum(['LABEL_CUP', 'RECEIPT']).optional() })
      .safeParse(await c.req.json().catch(() => ({})));
    await deps.printer.dispatchOrderPrintJobs(
      c.req.param('id'),
      body.success ? (body.data.printerType as PrinterType | undefined) : undefined,
    );
    return c.json({ dispatched: true });
  });

  // 查看打印日志与虚拟杯贴内容（BARISTA & MANAGER）
  app.get('/orders/:id/print-jobs', (c) => {
    const jobs = deps.db
      .select()
      .from(printJobs)
      .where(eq(printJobs.orderId, c.req.param('id')))
      .orderBy(desc(printJobs.createdAt))
      .all();
    return c.json({
      printJobs: jobs.map((j) => ({
        ...j,
        payload: JSON.parse(j.payloadJson || 'null'),
      })),
    });
  });

  // 历史订单查询（仅 MANAGER）
  app.get('/orders', requireManager(), (c) => {
    const storeId = c.get('staff').storeId;
    const status = c.req.query('status');
    const bizDate = c.req.query('bizDate');
    const q = c.req.query('q')?.trim().toLowerCase();

    let rows = deps.db
      .select()
      .from(orders)
      .where(eq(orders.storeId, storeId))
      .orderBy(desc(orders.createdAt))
      .limit(200)
      .all();

    if (status) rows = rows.filter((r) => r.status === status);
    if (bizDate) rows = rows.filter((r) => r.bizDate === bizDate);
    if (q) {
      rows = rows.filter(
        (r) =>
          r.orderNo.toLowerCase().includes(q) ||
          (r.pickupCode?.toLowerCase().includes(q) ?? false),
      );
    }

    return c.json({ orders: hydrateOrders(rows) });
  });

  // 整单退款（仅 MANAGER）
  app.post('/orders/:id/refund', requireManager(), async (c) => {
    const parsed = z
      .object({ reason: z.string().min(1).max(100) })
      .safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: '请填写退款原因' }, 400);
    const refunded = await deps.lifecycle.refundFullOrder(c.req.param('id'), parsed.data.reason);
    return c.json({ order: refunded });
  });

  return app;
}
```

写入 `apps/server/src/routes/webhooks.ts`：
```ts
import { Hono } from 'hono';
import type { OrderLifecycleService } from '../services/order-lifecycle.js';
import type { PaymentProvider } from '../services/payment.js';

export function createWebhookRoutes(deps: {
  payment: PaymentProvider;
  lifecycle: OrderLifecycleService;
}) {
  const app = new Hono();

  app.post('/wechat-pay', async (c) => {
    const rawBody = await c.req.text();
    try {
      const verified = await deps.payment.verifyAndParseWebhook(c.req.raw.headers, rawBody);
      if (verified.tradeState === 'SUCCESS') {
        await deps.lifecycle.handlePaymentSuccess({
          orderNo: verified.orderNo,
          paidCents: verified.paidCents,
          transactionId: verified.transactionId,
        });
      }
      return c.json({ code: 'SUCCESS', message: '成功' }, 200);
    } catch (err) {
      return c.json(
        { code: 'FAIL', message: err instanceof Error ? err.message : '回调处理失败' },
        400,
      );
    }
  });

  return app;
}
```

- [ ] **Step 4: 运行测试并提交**

Run: `pnpm --filter @xcoffee/server test test/orders-api.test.ts`
Expected: PASS

```bash
git add apps/server/src/routes/mp-orders.ts apps/server/src/routes/admin-orders.ts apps/server/src/routes/webhooks.ts apps/server/test/orders-api.test.ts
git commit -m "feat(server): add miniapp order routes, admin POS SSE/order routes, and wechat pay webhook"
```

---

### Task 8: 门店设置、小程序码、打印机配置、员工权限与经营数据看板路由

**Files:**
- Create: `apps/server/src/routes/admin-store.ts`
- Test: `apps/server/test/store-analytics.test.ts`

**Interfaces:**
- Consumes: `AppConfig`, `AppDb`, `WechatService`, `PrinterService`, `requireStaffAuth`, `requireManager`
- Produces: `createAdminStoreRoutes(deps)`（`/store`, `/store/qrcode`, `/printers`, `/printers/:id/test`, `/staff`, `/analytics/overview`）

- [ ] **Step 1: 编写经营看板聚合指标、门店小程序码与员工管理失败测试**

写入 `apps/server/test/store-analytics.test.ts`：
```ts
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { createDatabase } from '../src/db/client.js';
import { DEFAULT_STORE_ID, customers, orderItems, orders } from '../src/db/schema.js';
import { seedDatabase } from '../src/db/seed.js';
import { SseHub } from '../src/lib/sse.js';
import { getBizDate } from '../src/lib/time.js';
import { createAdminAuthRoutes } from '../src/routes/admin-auth.js';
import { createAdminStoreRoutes } from '../src/routes/admin-store.js';
import { PrinterService } from '../src/services/printer.js';
import { WechatService } from '../src/services/wechat.js';

describe('admin store settings and analytics', () => {
  it('computes revenue, cups, top products, hourly distribution, and generates store QR', async () => {
    const { db, close } = createDatabase(':memory:');
    await seedDatabase(db);
    const config = loadConfig({ UPLOAD_DIR: '/tmp/xcoffee-test-qr', MOCK_WX_LOGIN: 'true' });
    const wechat = new WechatService(config);
    const printer = new PrinterService(db, new SseHub(), { retryDelaysMs: [1] });

    const app = new Hono();
    app.route('/api/admin/auth', createAdminAuthRoutes({ db, config }));
    app.route('/api/admin', createAdminStoreRoutes({ db, config, wechat, printer }));

    try {
      const loginRes = await app.request('/api/admin/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: 'admin123' }),
      });
      const token = ((await loginRes.json()) as { token: string }).token;

      // Insert 1 completed order and 1 refunded order (refunded must be excluded from revenue)
      const now = Date.now();
      const today = getBizDate(now);
      db.insert(customers).values({ id: 'c1', openid: 'op1', createdAt: now }).run();
      db.insert(orders)
        .values([
          {
            id: 'o_done',
            orderNo: 'XC_A1',
            storeId: DEFAULT_STORE_ID,
            customerId: 'c1',
            bizDate: today,
            pickupCode: 'A001',
            diningType: 'TAKEAWAY',
            status: 'COMPLETED',
            totalCents: 6000,
            paidCents: 6000,
            itemCount: 2,
            paymentProvider: 'MOCK',
            paidAt: now,
            expiresAt: now,
            createdAt: now,
            updatedAt: now,
          },
          {
            id: 'o_ref',
            orderNo: 'XC_A2',
            storeId: DEFAULT_STORE_ID,
            customerId: 'c1',
            bizDate: today,
            pickupCode: 'A002',
            diningType: 'DINE_IN',
            status: 'REFUNDED',
            totalCents: 3000,
            paidCents: 3000,
            refundedCents: 3000,
            itemCount: 1,
            paymentProvider: 'MOCK',
            paidAt: now,
            expiresAt: now,
            createdAt: now,
            updatedAt: now,
          },
        ])
        .run();
      db.insert(orderItems)
        .values({
          id: 'oi_a1',
          orderId: 'o_done',
          productId: 'prod_latte',
          productNameSnapshot: '招牌澳白拿铁',
          unitBasePriceCents: 3000,
          unitOptionsDeltaCents: 0,
          optionsSnapshotJson: '[]',
          quantity: 2,
          lineTotalCents: 6000,
        })
        .run();

      const statsRes = await app.request('/api/admin/analytics/overview?range=today', {
        headers: { authorization: `Bearer ${token}` },
      });
      expect(statsRes.status).toBe(200);
      const stats = (await statsRes.json()) as {
        revenueCents: number;
        orderCount: number;
        totalCups: number;
        avgOrderCents: number;
        topProducts: Array<{ productName: string; cups: number }>;
        hourlyCups: Array<{ hour: number; cups: number }>;
      };
      expect(stats.revenueCents).toBe(6000);
      expect(stats.orderCount).toBe(1);
      expect(stats.totalCups).toBe(2);
      expect(stats.avgOrderCents).toBe(6000);
      expect(stats.topProducts[0]).toMatchObject({ productName: '招牌澳白拿铁', cups: 2 });
      expect(stats.hourlyCups).toHaveLength(24);

      const qrRes = await app.request('/api/admin/store/qrcode', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
      });
      expect(qrRes.status).toBe(200);
      expect(((await qrRes.json()) as { qrCodeUrl: string }).qrCodeUrl).toMatch(/^\/uploads\/store-qr-/);
    } finally {
      close();
    }
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `pnpm --filter @xcoffee/server test test/store-analytics.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现 `src/routes/admin-store.ts`**

写入 `apps/server/src/routes/admin-store.ts`：
```ts
import { eq, inArray } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import type { AppDb } from '../db/client.js';
import { orderItems, orders, printers, staffUsers, stores } from '../db/schema.js';
import { generateId, hashPassword } from '../lib/crypto.js';
import { getBizDate, getLocalHour } from '../lib/time.js';
import { requireManager, requireStaffAuth } from '../middleware/auth.js';
import type { PrinterService } from '../services/printer.js';
import type { WechatService } from '../services/wechat.js';

const updateStoreSchema = z.object({
  name: z.string().min(1).max(60).optional(),
  logoUrl: z.string().max(500).nullable().optional(),
  address: z.string().max(200).nullable().optional(),
  phone: z.string().max(30).nullable().optional(),
  announcement: z.string().max(200).nullable().optional(),
  banners: z
    .array(
      z.object({
        title: z.string().max(80),
        imageUrl: z.string().max(500),
        linkProductId: z.string().optional(),
      }),
    )
    .optional(),
  isOpen: z.boolean().optional(),
  businessHours: z
    .object({
      start: z.string().regex(/^\d{2}:\d{2}$/),
      end: z.string().regex(/^\d{2}:\d{2}$/),
    })
    .optional(),
  pickupPrefix: z.string().min(1).max(3).optional(),
});

const printerSchema = z.object({
  name: z.string().min(1).max(40),
  vendor: z.enum(['FEIE', 'XPYUN', 'MOCK_PREVIEW']),
  printerType: z.enum(['LABEL_CUP', 'RECEIPT']),
  config: z.record(z.string()).default({}),
  autoPrint: z.boolean().default(true),
  isEnabled: z.boolean().default(true),
});

const staffCreateSchema = z.object({
  username: z.string().min(3).max(30),
  password: z.string().min(6).max(64),
  displayName: z.string().min(1).max(30),
  role: z.enum(['MANAGER', 'BARISTA']),
});

export function createAdminStoreRoutes(deps: {
  db: AppDb;
  config: AppConfig;
  wechat: WechatService;
  printer: PrinterService;
}) {
  const app = new Hono();
  app.use('*', requireStaffAuth(deps.config.JWT_SECRET));

  // 读取门店信息（BARISTA 也可看营业状态）
  app.get('/store', (c) => {
    const store = deps.db
      .select()
      .from(stores)
      .where(eq(stores.id, c.get('staff').storeId))
      .get();
    if (!store) return c.json({ error: '门店不存在' }, 404);
    return c.json({
      store: {
        id: store.id,
        name: store.name,
        logoUrl: store.logoUrl,
        address: store.address,
        phone: store.phone,
        announcement: store.announcement,
        banners: JSON.parse(store.bannersJson || '[]'),
        isOpen: store.isOpen === 1,
        businessHours: JSON.parse(store.businessHoursJson || '{"start":"08:00","end":"22:00"}'),
        pickupPrefix: store.pickupPrefix,
        qrCodeUrl: store.qrCodeUrl,
      },
    });
  });

  // 更新门店信息（仅 MANAGER）
  app.patch('/store', requireManager(), async (c) => {
    const parsed = updateStoreSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: '门店参数错误' }, 400);
    const storeId = c.get('staff').storeId;
    const existing = deps.db.select().from(stores).where(eq(stores.id, storeId)).get();
    if (!existing) return c.json({ error: '门店不存在' }, 404);

    const d = parsed.data;
    deps.db
      .update(stores)
      .set({
        name: d.name ?? existing.name,
        logoUrl: d.logoUrl !== undefined ? d.logoUrl : existing.logoUrl,
        address: d.address !== undefined ? d.address : existing.address,
        phone: d.phone !== undefined ? d.phone : existing.phone,
        announcement: d.announcement !== undefined ? d.announcement : existing.announcement,
        bannersJson: d.banners !== undefined ? JSON.stringify(d.banners) : existing.bannersJson,
        isOpen: d.isOpen !== undefined ? (d.isOpen ? 1 : 0) : existing.isOpen,
        businessHoursJson:
          d.businessHours !== undefined
            ? JSON.stringify(d.businessHours)
            : existing.businessHoursJson,
        pickupPrefix: d.pickupPrefix ?? existing.pickupPrefix,
        updatedAt: Date.now(),
      })
      .where(eq(stores.id, storeId))
      .run();

    return c.json({ updated: true });
  });

  // 生成门店小程序码（仅 MANAGER）
  app.post('/store/qrcode', requireManager(), async (c) => {
    const storeId = c.get('staff').storeId;
    const qrCodeUrl = await deps.wechat.generateStoreQrCode(storeId);
    deps.db
      .update(stores)
      .set({ qrCodeUrl, updatedAt: Date.now() })
      .where(eq(stores.id, storeId))
      .run();
    return c.json({ qrCodeUrl });
  });

  // 打印机配置 CRUD 与测试（仅 MANAGER）
  app.get('/printers', requireManager(), (c) => {
    const rows = deps.db
      .select()
      .from(printers)
      .where(eq(printers.storeId, c.get('staff').storeId))
      .all();
    return c.json({
      printers: rows.map((p) => ({
        id: p.id,
        name: p.name,
        vendor: p.vendor,
        printerType: p.printerType,
        config: JSON.parse(p.configJson || '{}'),
        autoPrint: p.autoPrint === 1,
        isEnabled: p.isEnabled === 1,
      })),
    });
  });

  app.post('/printers', requireManager(), async (c) => {
    const parsed = printerSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: '打印机参数错误' }, 400);
    const id = generateId('prt');
    deps.db
      .insert(printers)
      .values({
        id,
        storeId: c.get('staff').storeId,
        name: parsed.data.name,
        vendor: parsed.data.vendor,
        printerType: parsed.data.printerType,
        configJson: JSON.stringify(parsed.data.config),
        autoPrint: parsed.data.autoPrint ? 1 : 0,
        isEnabled: parsed.data.isEnabled ? 1 : 0,
        updatedAt: Date.now(),
      })
      .run();
    return c.json({ id }, 201);
  });

  app.patch('/printers/:id', requireManager(), async (c) => {
    const parsed = printerSchema.partial().safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: '打印机参数错误' }, 400);
    const id = c.req.param('id');
    const existing = deps.db.select().from(printers).where(eq(printers.id, id)).get();
    if (!existing) return c.json({ error: '打印机不存在' }, 404);
    const d = parsed.data;
    deps.db
      .update(printers)
      .set({
        name: d.name ?? existing.name,
        vendor: d.vendor ?? existing.vendor,
        printerType: d.printerType ?? existing.printerType,
        configJson: d.config !== undefined ? JSON.stringify(d.config) : existing.configJson,
        autoPrint: d.autoPrint !== undefined ? (d.autoPrint ? 1 : 0) : existing.autoPrint,
        isEnabled: d.isEnabled !== undefined ? (d.isEnabled ? 1 : 0) : existing.isEnabled,
        updatedAt: Date.now(),
      })
      .where(eq(printers.id, id))
      .run();
    return c.json({ id });
  });

  app.delete('/printers/:id', requireManager(), (c) => {
    deps.db.delete(printers).where(eq(printers.id, c.req.param('id'))).run();
    return c.json({ deleted: true });
  });

  app.post('/printers/:id/test', requireManager(), async (c) => {
    const result = await deps.printer.testPrinter(c.req.param('id'));
    return c.json(result, result.ok ? 200 : 400);
  });

  // 员工权限管理（仅 MANAGER）
  app.get('/staff', requireManager(), (c) => {
    const rows = deps.db
      .select()
      .from(staffUsers)
      .where(eq(staffUsers.storeId, c.get('staff').storeId))
      .all();
    return c.json({
      staff: rows.map((u) => ({
        id: u.id,
        username: u.username,
        displayName: u.displayName,
        role: u.role,
        isActive: u.isActive === 1,
        createdAt: u.createdAt,
      })),
    });
  });

  app.post('/staff', requireManager(), async (c) => {
    const parsed = staffCreateSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: '员工参数错误' }, 400);
    const exists = deps.db
      .select()
      .from(staffUsers)
      .where(eq(staffUsers.username, parsed.data.username))
      .get();
    if (exists) return c.json({ error: '用户名已存在' }, 409);

    const id = generateId('staff');
    deps.db
      .insert(staffUsers)
      .values({
        id,
        storeId: c.get('staff').storeId,
        username: parsed.data.username,
        passwordHash: hashPassword(parsed.data.password),
        displayName: parsed.data.displayName,
        role: parsed.data.role,
        isActive: 1,
        createdAt: Date.now(),
      })
      .run();
    return c.json({ id }, 201);
  });

  app.patch('/staff/:id', requireManager(), async (c) => {
    const parsed = z
      .object({
        displayName: z.string().min(1).max(30).optional(),
        role: z.enum(['MANAGER', 'BARISTA']).optional(),
        isActive: z.boolean().optional(),
        password: z.string().min(6).max(64).optional(),
      })
      .safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: '员工更新参数错误' }, 400);
    const id = c.req.param('id');
    const existing = deps.db.select().from(staffUsers).where(eq(staffUsers.id, id)).get();
    if (!existing) return c.json({ error: '员工不存在' }, 404);
    const d = parsed.data;
    deps.db
      .update(staffUsers)
      .set({
        displayName: d.displayName ?? existing.displayName,
        role: d.role ?? existing.role,
        isActive: d.isActive !== undefined ? (d.isActive ? 1 : 0) : existing.isActive,
        passwordHash: d.password ? hashPassword(d.password) : existing.passwordHash,
      })
      .where(eq(staffUsers.id, id))
      .run();
    return c.json({ id });
  });

  // 轻量经营数据看板（仅 MANAGER）
  app.get('/analytics/overview', requireManager(), (c) => {
    const range = c.req.query('range') || 'today';
    const days = range === '30d' ? 30 : range === '7d' ? 7 : 1;
    const storeId = c.get('staff').storeId;

    const now = Date.now();
    const allowedDates = new Set<string>();
    const orderedDates: string[] = [];
    for (let i = days - 1; i >= 0; i--) {
      const d = getBizDate(now - i * 86_400_000);
      allowedDates.add(d);
      orderedDates.push(d);
    }

    const validStatuses = ['PAID_WAITING', 'MAKING', 'READY_FOR_PICKUP', 'COMPLETED'];
    const validOrders = deps.db
      .select()
      .from(orders)
      .where(eq(orders.storeId, storeId))
      .all()
      .filter((o) => validStatuses.includes(o.status) && allowedDates.has(o.bizDate));

    const revenueCents = validOrders.reduce((sum, o) => sum + o.paidCents, 0);
    const orderCount = validOrders.length;
    const totalCups = validOrders.reduce((sum, o) => sum + o.itemCount, 0);
    const avgOrderCents = orderCount > 0 ? Math.round(revenueCents / orderCount) : 0;

    // 每日趋势
    const dailyMap = new Map<string, { revenueCents: number; orderCount: number; cups: number }>();
    for (const d of orderedDates) {
      dailyMap.set(d, { revenueCents: 0, orderCount: 0, cups: 0 });
    }
    const hourlyBuckets = Array.from({ length: 24 }, (_, hour) => ({ hour, cups: 0, orderCount: 0 }));

    for (const o of validOrders) {
      const entry = dailyMap.get(o.bizDate);
      if (entry) {
        entry.revenueCents += o.paidCents;
        entry.orderCount += 1;
        entry.cups += o.itemCount;
      }
      const hr = getLocalHour(o.paidAt ?? o.createdAt);
      hourlyBuckets[hr].cups += o.itemCount;
      hourlyBuckets[hr].orderCount += 1;
    }

    // 热销单品 Top 10
    const orderIds = validOrders.map((o) => o.id);
    const items =
      orderIds.length > 0
        ? deps.db.select().from(orderItems).where(inArray(orderItems.orderId, orderIds)).all()
        : [];
    const prodAgg = new Map<string, { productId: string; productName: string; cups: number; revenueCents: number }>();
    for (const item of items) {
      const cur = prodAgg.get(item.productId) ?? {
        productId: item.productId,
        productName: item.productNameSnapshot,
        cups: 0,
        revenueCents: 0,
      };
      cur.cups += item.quantity;
      cur.revenueCents += item.lineTotalCents;
      prodAgg.set(item.productId, cur);
    }
    const topProducts = Array.from(prodAgg.values())
      .sort((a, b) => b.cups - a.cups)
      .slice(0, 10);

    return c.json({
      range,
      revenueCents,
      orderCount,
      totalCups,
      avgOrderCents,
      dailyTrend: orderedDates.map((date) => ({ date, ...dailyMap.get(date)! })),
      topProducts,
      hourlyCups: hourlyBuckets,
    });
  });

  return app;
}
```

- [ ] **Step 4: 运行测试并提交**

Run: `pnpm --filter @xcoffee/server test test/store-analytics.test.ts`
Expected: PASS

```bash
git add apps/server/src/routes/admin-store.ts apps/server/test/store-analytics.test.ts
git commit -m "feat(server): add store settings, QR code, printers, staff RBAC, and analytics overview routes"
```

---

### Task 9: 应用总装、静态资源托管、定时关单入口、SQLite 热备份与 Docker 部署

**Files:**
- Create: `apps/server/src/app.ts`
- Create: `apps/server/src/index.ts`
- Create: `apps/server/test/app-smoke.test.ts`
- Create: `scripts/backup-db.sh`
- Create: `Dockerfile`
- Create: `docker-compose.yml`

**Interfaces:**
- Consumes: 全部路由工厂、服务类与数据库客户端
- Produces:
  - `createApp(deps)`: 返回可测试且含全局错误处理的 Hono 实例（含 `/api/health`、`/uploads/*` 静态服务、以及当 `apps/admin/dist` 存在时的 Admin SPA 静态托管与 history fallback）
  - 完整可运行后端入口 `pnpm dev:server` 与容器化部署

- [ ] **Step 1: 编写应用总装健康检查与全链路冒烟测试**

写入 `apps/server/test/app-smoke.test.ts`：
```ts
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createDatabase } from '../src/db/client.js';
import { seedDatabase } from '../src/db/seed.js';

describe('createApp full server smoke test', () => {
  it('exposes health check and serves seeded miniapp bootstrap', async () => {
    const { db, sqlite, close } = createDatabase(':memory:');
    await seedDatabase(db);
    const config = loadConfig({ PAYMENT_MODE: 'mock', MOCK_WX_LOGIN: 'true' });
    const { app } = createApp({ db, sqlite, config });

    try {
      const health = await app.request('/api/health');
      expect(health.status).toBe(200);
      expect(((await health.json()) as { status: string }).status).toBe('ok');

      const boot = await app.request('/api/mp/bootstrap');
      expect(boot.status).toBe(200);
      const data = (await boot.json()) as { store: { name: string }; products: unknown[] };
      expect(data.store.name).toBe('XCoffee 精品咖啡');
      expect(data.products.length).toBeGreaterThanOrEqual(8);
    } finally {
      close();
    }
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `pnpm --filter @xcoffee/server test test/app-smoke.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现 `src/app.ts`, `src/index.ts`, `scripts/backup-db.sh`, `Dockerfile`, `docker-compose.yml`**

写入 `apps/server/src/app.ts`：
```ts
import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { PricingValidationError } from '@xcoffee/shared';
import type { AppConfig } from './config.js';
import type { AppDb } from './db/client.js';
import { SseHub } from './lib/sse.js';
import { createAdminAuthRoutes } from './routes/admin-auth.js';
import { createAdminCatalogRoutes } from './routes/admin-catalog.js';
import { createAdminOrderRoutes } from './routes/admin-orders.js';
import { createAdminStoreRoutes } from './routes/admin-store.js';
import { createMpAuthRoutes } from './routes/mp-auth.js';
import { createMpRoutes } from './routes/mp-orders.js';
import { createWebhookRoutes } from './routes/webhooks.js';
import { BusinessError, OrderLifecycleService } from './services/order-lifecycle.js';
import { createPaymentProvider } from './services/payment.js';
import { PrinterService } from './services/printer.js';
import { WechatService } from './services/wechat.js';

export function createApp(deps: { db: AppDb; sqlite: Database.Database; config: AppConfig }) {
  const sse = new SseHub();
  const payment = createPaymentProvider(deps.config);
  const printer = new PrinterService(deps.db, sse);
  const wechat = new WechatService(deps.config);
  const lifecycle = new OrderLifecycleService({
    db: deps.db,
    sqlite: deps.sqlite,
    payment,
    printer,
    wechat,
    sse,
  });

  const app = new Hono();

  app.use('/api/*', cors());

  app.onError((err, c) => {
    if (err instanceof BusinessError) {
      return c.json({ error: err.message }, err.statusCode);
    }
    if (err instanceof PricingValidationError) {
      return c.json({ error: err.message }, 400);
    }
    console.error('[xcoffee-server error]', err);
    return c.json({ error: '服务器内部错误，请稍后重试' }, 500);
  });

  app.get('/api/health', (c) =>
    c.json({ status: 'ok', paymentMode: deps.config.PAYMENT_MODE, time: Date.now() }),
  );

  // API 路由挂载
  app.route('/api/mp/auth', createMpAuthRoutes({ db: deps.db, config: deps.config, wechat }));
  app.route('/api/mp', createMpRoutes({ db: deps.db, config: deps.config, lifecycle, payment }));
  app.route('/api/admin/auth', createAdminAuthRoutes({ db: deps.db, config: deps.config }));
  app.route('/api/admin', createAdminCatalogRoutes({ db: deps.db, config: deps.config }));
  app.route(
    '/api/admin',
    createAdminOrderRoutes({ db: deps.db, config: deps.config, lifecycle, printer, sse }),
  );
  app.route(
    '/api/admin',
    createAdminStoreRoutes({ db: deps.db, config: deps.config, wechat, printer }),
  );
  app.route('/api/webhooks', createWebhookRoutes({ payment, lifecycle }));

  // 上传图片静态托管（@hono/node-server/serve-static 要求相对 cwd 的 root 路径）
  const uploadRootRel = path.relative(process.cwd(), path.resolve(deps.config.UPLOAD_DIR)) || '.';
  app.use(
    '/uploads/*',
    serveStatic({
      root: uploadRootRel,
      rewriteRequestPath: (p) => p.replace(/^\/uploads/, ''),
    }),
  );

  // Admin SPA 静态托管（当 Phase 2 构建产物存在时自动生效）
  const adminDist = path.resolve(deps.config.ADMIN_DIST_DIR);
  if (fs.existsSync(adminDist)) {
    const adminRootRel = path.relative(process.cwd(), adminDist) || '.';
    app.use('/*', serveStatic({ root: adminRootRel }));
    app.get('*', (c) => {
      const html = fs.readFileSync(path.join(adminDist, 'index.html'), 'utf8');
      return c.html(html);
    });
  }

  return { app, lifecycle, sse };
}
```

写入 `apps/server/src/index.ts`：
```ts
import 'dotenv/config';
import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createDatabase } from './db/client.js';
import { seedDatabase } from './db/seed.js';

async function main() {
  const config = loadConfig();
  const { db, sqlite, close } = createDatabase(config.DB_PATH);
  await seedDatabase(db);

  const { app, lifecycle } = createApp({ db, sqlite, config });

  // 每 60 秒自动关闭超时未支付订单
  const expireTimer = setInterval(() => {
    try {
      const closed = lifecycle.expireOverdueOrders();
      if (closed > 0) {
        console.log(`[xcoffee] expired ${closed} overdue unpaid orders`);
      }
    } catch (err) {
      console.error('[xcoffee] expireOverdueOrders failed', err);
    }
  }, 60_000);

  const server = serve({ fetch: app.fetch, port: config.PORT }, (info) => {
    console.log(`[xcoffee] server running at http://localhost:${info.port} (mode=${config.PAYMENT_MODE})`);
  });

  const shutdown = () => {
    clearInterval(expireTimer);
    server.close(() => {
      close();
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[xcoffee] fatal startup error', err);
  process.exit(1);
});
```

写入 `scripts/backup-db.sh`：
```bash
#!/usr/bin/env bash
set -euo pipefail

DB_PATH="${1:-./data/xcoffee.db}"
BACKUP_DIR="${2:-./backups}"
TIMESTAMP="$(date +%Y%m%d_%H%M%S)"
TARGET="${BACKUP_DIR}/xcoffee_${TIMESTAMP}.db"

mkdir -p "${BACKUP_DIR}"
sqlite3 "${DB_PATH}" "VACUUM INTO '${TARGET}';"
find "${BACKUP_DIR}" -name "xcoffee_*.db" -type f -mtime +14 -delete
echo "Backup created: ${TARGET}"
```

写入 `Dockerfile`：
```dockerfile
FROM node:22-alpine AS base
RUN corepack enable && corepack prepare pnpm@10.33.0 --activate
WORKDIR /app

COPY package.json pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/

RUN apk add --no-cache python3 make g++ sqlite
RUN pnpm install --frozen-lockfile || pnpm install

COPY packages/shared packages/shared
COPY apps/server apps/server
COPY scripts scripts

RUN pnpm --filter @xcoffee/shared build && pnpm --filter @xcoffee/server build

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

CMD ["node", "apps/server/dist/index.js"]
```

写入 `docker-compose.yml`：
```yaml
services:
  xcoffee:
    build: .
    container_name: xcoffee-server
    restart: unless-stopped
    ports:
      - "${PORT:-3000}:3000"
    env_file:
      - .env
    volumes:
      - ./data:/app/data
      - ./uploads:/app/uploads
      - ./backups:/app/backups
```

- [ ] **Step 4: 全量测试、类型检查、构建验收并提交**

Run: `pnpm build && pnpm test && pnpm typecheck`
Expected: PASS（`@xcoffee/shared` 与 `@xcoffee/server` 构建成功、全部测试套件通过，零 TypeScript 错误，后端编译产物 `apps/server/dist/index.js` 生成成功）

```bash
chmod +x scripts/backup-db.sh
git add apps/server/src/app.ts apps/server/src/index.ts apps/server/test/app-smoke.test.ts scripts/backup-db.sh Dockerfile docker-compose.yml
git commit -m "feat(server): wire Hono app entry, static hosting, backup script, and Docker deployment"
```

