import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { InventoryAssetSticker } from "@/components/admin/InventoryAssetSticker";

describe("inventory asset sticker", () => {
  it("prints the item serial, barcode, and matching QR code", () => {
    render(
      <InventoryAssetSticker
        item={{
          name: "Issued laptop",
          serial_number: "COMP-000123",
          barcode_value: "PF-COMP-000123",
        }}
      />,
    );

    expect(screen.getByRole("img", { name: "Profia Institute" })).toHaveAttribute(
      "src",
      "/images/logo.png",
    );
    expect(screen.getByText("Serial: COMP-000123")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Barcode PF-COMP-000123" })).toBeInTheDocument();
    expect(screen.getByTitle("QR code for PF-COMP-000123")).toBeInTheDocument();
  });
});
