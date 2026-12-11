export type AdminCategory = {
  id: string;
  name: string;
  sortOrder: number;
  isVisible: boolean;
};

export type AdminProduct = {
  id: string;
  categoryId: string;
  name: string;
  subtitle: string | null;
  description: string | null;
  imageUrl: string | null;
  basePriceCents: number;
  badge: string | null;
  isAvailable: boolean;
  isSoldOut: boolean;
  sortOrder: number;
  optionGroups: Array<{ groupId: string; sortOrder: number; excludedItemIds: string[] }>;
};

export type AdminOptionItem = {
  id: string;
  groupId: string;
  name: string;
  priceDeltaCents: number;
  isDefault: boolean;
  isSoldOut: boolean;
  sortOrder: number;
};

export type AdminOptionGroup = {
  id: string;
  name: string;
  selectionType: 'SINGLE' | 'MULTIPLE';
  isRequired: boolean;
  maxSelect: number;
  sortOrder: number;
  items: AdminOptionItem[];
};

export type AdminCatalog = {
  categories: AdminCategory[];
  products: AdminProduct[];
  optionGroups: AdminOptionGroup[];
};
