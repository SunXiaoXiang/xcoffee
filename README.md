# XCoffee

单店咖啡点单系统：微信原生小程序（顾客端）+ React 吧台/店长后台 + 单进程 Hono/SQLite 后端。

## Monorepo

| 包 | 说明 |
| --- | --- |
| `packages/shared` | 类型、状态机、客制化算价 |
| `apps/server` | API / SSE / 支付回调 / Admin 静态托管 |
| `apps/admin` | 吧台 POS + 店长后台（Vite + React） |
| `apps/miniapp` | 微信原生小程序 |

金额一律整数「分」；营业日时区 `Asia/Shanghai`；默认门店 `store_default`。

## 本地开发

要求：Node.js ≥ 22、pnpm 10。

```bash
pnpm install
cp .env.example .env
pnpm --filter @xcoffee/shared build
pnpm --filter @xcoffee/server dev          # http://127.0.0.1:3000
pnpm --filter @xcoffee/admin dev           # http://127.0.0.1:5173 （代理 /api → :3000）
```

全量测试：

```bash
pnpm test
pnpm typecheck
```

### 默认种子账号

| 角色 | 用户名 | 密码 |
| --- | --- | --- |
| 店长 | `admin` | `admin123` |
| 咖啡师 | `barista` | `barista123` |

### Mock 支付

`.env` 中保持 `PAYMENT_MODE=mock` 与 `MOCK_WX_LOGIN=true`：

1. 小程序/接口创建订单后调用 `POST /api/mp/orders/:id/mock-pay` 完成履约（出取餐号、SSE 推单、打印任务）。
2. 生产环境请设 `PAYMENT_MODE=wechat_v3`；此时 Mock 确认接口返回 403。

### 微信小程序联调

1. 用微信开发者工具打开 `apps/miniapp`。
2. 详情 → 本地设置：勾选「不校验合法域名」。
3. `miniprogram/config.ts` 中 `API_BASE` 默认 `http://127.0.0.1:3000`。

## Docker 部署

```bash
cp .env.example .env
# 编辑 JWT_SECRET / 微信与支付凭证
docker compose up -d --build
```

- 服务端口：`${PORT:-3000}`
- 数据卷：`./data`（SQLite）、`./uploads`、`./backups`
- 镜像会构建 Admin SPA，并由服务端同端口静态托管

健康检查：`GET /api/health`

## 数据库热备份

```bash
chmod +x scripts/backup-db.sh
./scripts/backup-db.sh
# 或
DB_PATH=./data/xcoffee.db BACKUP_DIR=./backups ./scripts/backup-db.sh
```

使用 SQLite `VACUUM INTO` 在线备份，并自动删除 14 天前的 `xcoffee-*.db` 快照。

## 环境变量

见根目录 [`.env.example`](.env.example) 与 [`apps/server/.env.example`](apps/server/.env.example)。

关键变量：`PORT`、`DB_PATH`、`UPLOAD_DIR`、`ADMIN_DIST_DIR`、`JWT_SECRET`、`PUBLIC_BASE_URL`、`PAYMENT_MODE`、`MOCK_WX_LOGIN`、微信小程序与微信支付 V3 相关字段。

## 文档

- 设计规范：`docs/superpowers/specs/2026-12-08-xcoffee-design.md`
- Phase 1 计划：`docs/superpowers/plans/2026-12-08-phase1-shared-and-server.md`
- MVP 计划：`docs/superpowers/plans/2026-12-08-xcoffee-mvp.md`
