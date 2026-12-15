import { describe, expect, it } from "vitest";
import { can } from "@/lib/auth";

describe("system role access", () => {
  it("lets a System Owner use existing administrative sections", () => {
    expect(can(["system_owner"], ["academic_admin"])).toBe(true);
    expect(can(["system_owner"], ["super_admin"])).toBe(true);
  });

  it("keeps the System Auditor limited to explicitly assigned read-only areas", () => {
    expect(can(["system_auditor"], ["system_auditor"])).toBe(true);
    expect(can(["system_auditor"], ["system_owner"])).toBe(false);
    expect(can(["system_auditor"], ["super_admin"])).toBe(false);
  });
});
