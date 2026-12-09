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
