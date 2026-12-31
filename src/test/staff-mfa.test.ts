import { describe, expect, it } from "vitest";
import {
  extractEmailMfaCode,
  extractSmsMfaCode,
  hasStaffEmailMfaVerification,
  requiresStaffMfa,
  type AppRole,
} from "@/lib/auth";

describe("staff MFA policy", () => {
  it("requires MFA for every staff role, including facilitators", () => {
    const staffRoles: AppRole[] = [
      "super_admin",
      "admissions_admin",
      "academic_admin",
      "content_admin",
      "facilitator",
    ];

    for (const role of staffRoles) expect(requiresStaffMfa([role])).toBe(true);
  });

  it("does not require staff MFA for student-only or roleless accounts", () => {
    expect(requiresStaffMfa(["student"])).toBe(false);
    expect(requiresStaffMfa([])).toBe(false);
    expect(requiresStaffMfa(undefined)).toBe(false);
  });

  it("requires MFA when an account has both student and staff roles", () => {
    expect(requiresStaffMfa(["student", "facilitator"])).toBe(true);
  });

  it("accepts staff access only after the server confirms the email code", () => {
    expect(hasStaffEmailMfaVerification(true)).toBe(true);
    expect(hasStaffEmailMfaVerification(false)).toBe(false);
    expect(hasStaffEmailMfaVerification(null)).toBe(false);
  });

  it("extracts a six-digit code pasted from an email", () => {
    expect(extractEmailMfaCode("Your one-time code is: 012345")).toBe("012345");
    expect(extractEmailMfaCode("012345")).toBe("012345");
    expect(extractEmailMfaCode("No code is included.")).toBeNull();
  });

  it("extracts a six-digit code pasted from an SMS", () => {
    expect(
      extractSmsMfaCode("Profia Institute staff sign-in code: 654321. Expires in 10 minutes."),
    ).toBe("654321");
    expect(extractSmsMfaCode("654321")).toBe("654321");
    expect(extractSmsMfaCode("The verification code is not visible.")).toBeNull();
  });
});
