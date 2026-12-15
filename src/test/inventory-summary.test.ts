import { describe, expect, it } from "vitest";
import { summarizeInventory } from "@/lib/inventory-summary";

describe("inventory dashboard summary", () => {
  it("totals item counts and recorded purchase value by category", () => {
    expect(
      summarizeInventory(
        [
          { category_id: "computers", purchase_cost: 45_000, status: "in_use" },
          { category_id: "computers", purchase_cost: null, status: "in_storage" },
          { category_id: "furniture", purchase_cost: 12_500, status: "maintenance" },
        ],
        [
          { id: "computers", name: "Computers" },
          { id: "furniture", name: "Furniture" },
        ],
      ),
    ).toEqual({
      total_items: 3,
      purchase_value: 57_500,
      unvalued_item_count: 1,
      in_use_count: 1,
      maintenance_count: 1,
      categories: [
        { category_id: "computers", name: "Computers", item_count: 2, purchase_value: 45_000 },
        { category_id: "furniture", name: "Furniture", item_count: 1, purchase_value: 12_500 },
      ],
    });
  });
});
