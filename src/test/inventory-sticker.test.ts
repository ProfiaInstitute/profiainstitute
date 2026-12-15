import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  buildInventoryStickerArchive,
  buildInventoryStickerSvg,
  inventoryStickerFileName,
} from "@/lib/inventory-sticker";

const sticker = {
  name: "Issued laptop",
  serial_number: "COMP-000123",
  barcode_value: "PF-COMP-000123",
};

describe("inventory sticker downloads", () => {
  it("builds a print-sized SVG with serial, barcode, and QR code", () => {
    const svg = buildInventoryStickerSvg(sticker);

    expect(svg).toContain('width="2.5in" height="1.25in"');
    expect(svg).toContain("Serial: COMP-000123");
    expect(svg).toContain("PF-COMP-000123");
    expect(svg).toContain('<svg x="492" y="88" height="192" width="192"');
    expect(svg.match(/<svg x="492" y="88" height=/g)).toHaveLength(1);
  });

  it("bundles one uniquely named SVG for every item", () => {
    const second = {
      name: "Staff desktop",
      serial_number: "COMP-000124",
      barcode_value: "PF-COMP-000124",
    };
    const files = unzipSync(buildInventoryStickerArchive([sticker, second]));

    expect(Object.keys(files).sort()).toEqual(
      [inventoryStickerFileName(sticker), inventoryStickerFileName(second)].sort(),
    );
    expect(strFromU8(files[inventoryStickerFileName(second)]!)).toContain("Serial: COMP-000124");
  });

  it("rejects empty sticker archives", () => {
    expect(() => buildInventoryStickerArchive([])).toThrow("There are no inventory stickers");
  });
});
