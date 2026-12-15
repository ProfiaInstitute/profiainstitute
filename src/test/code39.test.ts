import { describe, expect, it } from "vitest";
import { encodeCode39 } from "@/lib/code39";

describe("Code 39 barcode encoding", () => {
  it("encodes generated school asset identifiers with start/stop bars and quiet zones", () => {
    const barcode = encodeCode39("PF-COMP-000001");

    expect(barcode.bars).toHaveLength(("PF-COMP-000001".length + 2) * 5);
    expect(barcode.bars[0]?.x).toBeGreaterThanOrEqual(10);
    expect(barcode.bars.every((bar) => bar.width > 0)).toBe(true);
    const lastBar = barcode.bars[barcode.bars.length - 1];
    expect(lastBar).toBeDefined();
    expect(lastBar!.x + lastBar!.width).toBeLessThanOrEqual(barcode.width - 10);
    expect(encodeCode39("pf-comp-000001")).toEqual(barcode);
  });

  it("rejects values Code 39 cannot encode", () => {
    expect(() => encodeCode39("PF/COMP/000001")).toThrow("Code 39 barcode values");
  });
});
