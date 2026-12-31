import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { can } from "@/lib/auth";

const ownerMigration = readFileSync(
  resolve(process.cwd(), "drizzle/migrations/0084_system_owner_global_access.sql"),
  "utf8",
);
const ownerControlMigration = readFileSync(
  resolve(process.cwd(), "drizzle/migrations/0099_system_owner_unrestricted_control.sql"),
  "utf8",
);

describe("system role access", () => {
  it("lets a System Owner use every application role's sections", () => {
    const roles = [
      "super_admin",
      "system_owner",
      "system_auditor",
      "admissions_admin",
      "academic_admin",
      "content_admin",
      "student",
      "facilitator",
    ] as const;
    for (const role of roles) {
      expect(can(["system_owner"], [role])).toBe(true);
    }
  });

  it("keeps the System Auditor limited to explicitly assigned read-only areas", () => {
    expect(can(["system_auditor"], ["system_auditor"])).toBe(true);
    expect(can(["system_auditor"], ["system_owner"])).toBe(false);
    expect(can(["system_auditor"], ["super_admin"])).toBe(false);
  });

  it("makes global server access owner-only and audits MFA-verified account inspection", () => {
    expect(ownerMigration).toContain("role = 'system_owner'");
    expect(ownerMigration).toContain("public.staff_email_mfa_verified()");
    expect(ownerMigration).toContain("'system_owner_account_viewed'");
    expect(ownerMigration).toContain(
      "revoke all on function public.get_system_owner_account_snapshot",
    );
    expect(ownerMigration).toContain(
      "grant execute on function public.get_system_owner_account_snapshot",
    );
  });

  it("makes role assignment and emergency account access owner-exclusive", () => {
    expect(ownerControlMigration).toContain(
      "Only the System Owner can assign or remove system roles",
    );
    expect(ownerControlMigration).toContain("Emergency owner account views");
    expect(ownerControlMigration).toContain("System Owner role operations");
    expect(ownerControlMigration).toContain("super owner and auditor read audit");
  });
});
