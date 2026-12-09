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
