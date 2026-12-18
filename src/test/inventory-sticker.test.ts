import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  addPngResolutionMetadata,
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
  it("adds print resolution metadata to PNGs", () => {
    const png = new Uint8Array([
      0x89,
      0x50,
      0x4e,
      0x47,
      0x0d,
      0x0a,
      0x1a,
      0x0a,
      0,
      0,
      0,
      13,
      0x49,
      0x48,
      0x44,
      0x52,
      ...new Array<number>(13).fill(0),
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0x49,
      0x44,
      0x41,
      0x54,
      0,
      0,
      0,
      0,
    ]);

    const result = addPngResolutionMetadata(png, 300);
    const text = String.fromCharCode(...result);
    const chunkOffset = text.indexOf("pHYs");

    expect(chunkOffset).toBeGreaterThan(0);
    expect(result.slice(chunkOffset + 4, chunkOffset + 12)).toEqual(
      new Uint8Array([0, 0, 46, 35, 0, 0, 46, 35]),
    );
    expect(String.fromCharCode(...result)).toContain("IDAT");
  });

  it("builds a branded sticker within the physical size limit", () => {
    const svg = buildInventoryStickerSvg(sticker, "data:image/png;base64,logo");

    expect(svg).toContain('width="80mm" height="50mm"');
    expect(svg).toContain('href="data:image/png;base64,logo"');
    expect(svg).toContain('fill="#680915"');
    expect(svg).toContain("Serial: COMP-000123");
    expect(svg).toContain("PF-COMP-000123");
    expect(svg).toContain('<svg x="572" y="204" height="192" width="192"');
    expect(svg.match(/<svg x="572" y="204" height=/g)).toHaveLength(1);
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
