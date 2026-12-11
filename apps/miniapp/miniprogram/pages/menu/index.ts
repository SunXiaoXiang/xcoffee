import { DEFAULT_STORE_ID } from '../../config';
import { request } from '../../utils/api';
import { ensureLogin } from '../../utils/auth';
import {
  cartLineKey,
  cartTotals,
  defaultSelectedOptionIds,
  setCartLineQuantity,
  upsertCartLine,
  type CartLine,
} from '../../utils/cart';
import { formatCents } from '../../utils/money';

type OptionItem = {
  id: string;
  name: string;
  priceDeltaCents: number;
  isDefault: boolean;
  isSoldOut: boolean;
};

type OptionGroup = {
  id: string;
  name: string;
  selectionType: 'SINGLE' | 'MULTIPLE';
  isRequired: boolean;
  maxSelect: number;
  items: OptionItem[];
};

type Product = {
  id: string;
  categoryId: string;
  name: string;
  subtitle: string | null;
  basePriceCents: number;
  isSoldOut: boolean;
  optionGroups: Array<{ groupId: string; excludedItemIds: string[] }>;
};

Page({
  data: {
    store: {} as Record<string, unknown>,
    waitingCups: 0,
    banners: [] as Array<{ imageUrl: string }>,
    categories: [] as Array<{ id: string; name: string }>,
    products: [] as Product[],
    optionGroups: [] as OptionGroup[],
    activeCategoryId: '',
    visibleProducts: [] as Array<Product & { priceText: string }>,
    diningType: 'DINE_IN',
    cart: [] as CartLine[],
    cartCount: 0,
    cartTotalText: '¥0.00',
    cartOpen: false,
    sheetOpen: false,
    sheetProduct: {} as Product,
    sheetGroups: [] as unknown[],
    sheetSelected: [] as string[],
    sheetQty: 1,
    sheetPriceText: '¥0.00',
    paymentMode: 'mock',
    subscribeTemplateId: null as string | null,
  },

  onShow() {
    const app = getApp<{ globalData: { cart: CartLine[]; diningType: string } }>();
    const cart = app.globalData.cart || [];
    const diningType = app.globalData.diningType || 'DINE_IN';
    this.setData({ cart, diningType });
    this.refreshCartSummary(cart);
    void this.loadBootstrap();
  },

  async loadBootstrap() {
    try {
      await ensureLogin();
      const data = await request<{
        store: Record<string, unknown>;
        waitingCups: number;
        banners?: Array<{ imageUrl: string }>;
        categories: Array<{ id: string; name: string; isVisible?: boolean }>;
        products: Product[];
        optionGroups: OptionGroup[];
        paymentMode: string;
        subscribeTemplateId: string | null;
      }>(`/api/mp/bootstrap?storeId=${DEFAULT_STORE_ID}`);

      const categories = (data.categories || []).filter((c) => c.isVisible !== false);
      const activeCategoryId = categories[0]?.id || '';
      this.setData({
        store: data.store,
        waitingCups: data.waitingCups,
        banners: ((data.store.banners as Array<{ imageUrl: string }> | undefined) || data.banners || []),
        categories,
        products: data.products,
        optionGroups: data.optionGroups,
        activeCategoryId,
        paymentMode: data.paymentMode,
        subscribeTemplateId: data.subscribeTemplateId,
      });
      this.applyCategory(activeCategoryId, data.products);
      getApp().globalData.bootstrap = data;
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '菜单加载失败', icon: 'none' });
    }
  },

  applyCategory(categoryId: string, products?: Product[]) {
    const list = (products || this.data.products)
      .filter((p) => p.categoryId === categoryId)
      .map((p) => ({ ...p, priceText: formatCents(p.basePriceCents) }));
    this.setData({ activeCategoryId: categoryId, visibleProducts: list });
  },

  onSelectCategory(e: { currentTarget: { dataset: { id: string } } }) {
    this.applyCategory(e.currentTarget.dataset.id);
  },

  onDining(e: { currentTarget: { dataset: { type: string } } }) {
    const diningType = e.currentTarget.dataset.type;
    this.setData({ diningType });
    getApp().globalData.diningType = diningType;
  },

  onOpenProduct(e: { currentTarget: { dataset: { id: string } } }) {
    const product = this.data.products.find((p) => p.id === e.currentTarget.dataset.id);
    if (!product || product.isSoldOut) return;

    const bound = product.optionGroups || [];
    const groups = bound
      .map((b) => {
        const g = this.data.optionGroups.find((x) => x.id === b.groupId);
        if (!g) return null;
        const excluded = new Set(b.excludedItemIds || []);
        return {
          ...g,
          excludedItemIds: b.excludedItemIds || [],
          items: g.items
            .filter((i) => !excluded.has(i.id))
            .map((i) => ({
              ...i,
              disabled: i.isSoldOut,
              selected: false,
              deltaText: formatCents(i.priceDeltaCents),
            })),
        };
      })
      .filter(Boolean) as Array<OptionGroup & { items: Array<OptionItem & { disabled: boolean; selected: boolean; deltaText: string }>; excludedItemIds: string[] }>;

    const selected = defaultSelectedOptionIds(groups);
    const sheetGroups = groups.map((g) => ({
      ...g,
      items: g.items.map((i) => ({ ...i, selected: selected.includes(i.id) })),
    }));

    this.setData({
      sheetOpen: true,
      cartOpen: false,
      sheetProduct: product,
      sheetGroups,
      sheetSelected: selected,
      sheetQty: 1,
    });
    this.refreshSheetPrice(product, selected, 1);
  },

  refreshSheetPrice(product: Product, selected: string[], qty: number) {
    let delta = 0;
    const names: string[] = [];
    for (const group of this.data.sheetGroups as Array<{ items: Array<{ id: string; name: string; priceDeltaCents: number }> }>) {
      for (const item of group.items) {
        if (selected.includes(item.id)) {
          delta += item.priceDeltaCents;
          names.push(item.name);
        }
      }
    }
    const unit = product.basePriceCents + delta;
    this.setData({
      sheetPriceText: formatCents(unit * qty),
      sheetOptionsText: names.join(' / '),
      sheetUnitCents: unit,
    });
  },

  onToggleOption(e: {
    currentTarget: { dataset: { group: string; id: string; type: string } };
  }) {
    const { group, id, type } = e.currentTarget.dataset;
    const groups = this.data.sheetGroups as Array<{
      id: string;
      selectionType: string;
      items: Array<{ id: string; selected: boolean; disabled: boolean; name: string; priceDeltaCents: number }>;
    }>;
    const target = groups.find((g) => g.id === group);
    const opt = target?.items.find((i) => i.id === id);
    if (!opt || opt.disabled) return;

    let selected = this.data.sheetSelected.slice();
    if (type === 'SINGLE') {
      const groupIds = new Set((target?.items || []).map((i) => i.id));
      selected = selected.filter((x) => !groupIds.has(x));
      selected.push(id);
    } else {
      if (selected.includes(id)) selected = selected.filter((x) => x !== id);
      else selected.push(id);
    }

    const sheetGroups = groups.map((g) => ({
      ...g,
      items: g.items.map((i) => ({ ...i, selected: selected.includes(i.id) })),
    }));
    this.setData({ sheetSelected: selected, sheetGroups });
    this.refreshSheetPrice(this.data.sheetProduct as Product, selected, this.data.sheetQty);
  },

  onSheetQty(e: { currentTarget: { dataset: { delta: string } } }) {
    const delta = Number(e.currentTarget.dataset.delta);
    const sheetQty = Math.max(1, Math.min(99, this.data.sheetQty + delta));
    this.setData({ sheetQty });
    this.refreshSheetPrice(this.data.sheetProduct as Product, this.data.sheetSelected, sheetQty);
  },

  onAddSheet() {
    const product = this.data.sheetProduct as Product;
    const selected = this.data.sheetSelected;
    const unitPriceCents = (this.data as { sheetUnitCents?: number }).sheetUnitCents
      || product.basePriceCents;
    const optionsText = (this.data as { sheetOptionsText?: string }).sheetOptionsText || '';
    const line: CartLine = {
      key: cartLineKey(product.id, selected),
      productId: product.id,
      productName: product.name,
      quantity: this.data.sheetQty,
      unitPriceCents,
      optionItemIds: selected,
      optionsText,
      soldOut: false,
    };
    const cart = upsertCartLine(this.data.cart, line);
    getApp().globalData.cart = cart;
    this.setData({ cart, sheetOpen: false });
    this.refreshCartSummary(cart);
  },

  refreshCartSummary(cart: CartLine[]) {
    const totals = cartTotals(cart);
    this.setData({
      cartCount: totals.itemCount,
      cartTotalText: formatCents(totals.totalCents),
    });
  },

  onToggleCart() {
    this.setData({ cartOpen: !this.data.cartOpen, sheetOpen: false });
  },

  onCloseOverlays() {
    this.setData({ cartOpen: false, sheetOpen: false });
  },

  onChangeQty(e: { currentTarget: { dataset: { key: string; delta: string } } }) {
    const { key, delta } = e.currentTarget.dataset;
    const line = this.data.cart.find((l) => l.key === key);
    if (!line) return;
    const cart = setCartLineQuantity(this.data.cart, key, line.quantity + Number(delta));
    getApp().globalData.cart = cart;
    this.setData({ cart, cartOpen: cart.length > 0 });
    this.refreshCartSummary(cart);
  },

  onCheckout() {
    if (!this.data.cart.length) return;
    wx.navigateTo({ url: '/pages/checkout/index' });
  },
});
