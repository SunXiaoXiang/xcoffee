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
