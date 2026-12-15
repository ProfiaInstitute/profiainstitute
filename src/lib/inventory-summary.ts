type InventoryItemValue = {
  category_id: string;
  purchase_cost: number | null;
  status: string;
};

type InventoryCategoryLabel = { id: string; name: string };

export function summarizeInventory(
  items: InventoryItemValue[],
  categories: InventoryCategoryLabel[],
) {
  const categoryTotals = new Map(
    categories.map((category) => [
      category.id,
      { category_id: category.id, name: category.name, item_count: 0, purchase_value: 0 },
    ]),
  );
  let purchaseValue = 0;
  let unvaluedItemCount = 0;

  for (const item of items) {
    const category = categoryTotals.get(item.category_id);
    if (category) category.item_count += 1;
    if (item.purchase_cost === null) {
      unvaluedItemCount += 1;
      continue;
    }
    purchaseValue += item.purchase_cost;
    if (category) category.purchase_value += item.purchase_cost;
  }

  return {
    total_items: items.length,
    purchase_value: purchaseValue,
    unvalued_item_count: unvaluedItemCount,
    in_use_count: items.filter((item) => item.status === "in_use").length,
    maintenance_count: items.filter((item) => item.status === "maintenance").length,
    categories: [...categoryTotals.values()].sort((first, second) =>
      first.name.localeCompare(second.name),
    ),
  };
}
