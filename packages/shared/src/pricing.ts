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