import { describe, expect, it } from "vitest";
import { getSchoolDate, isCurrentSemesterRegistrationOpen } from "@/lib/semester-registration";

const openSemester = {
  is_current: true,
  semester_number: 2,
  starts_on: "2026-09-01",
  ends_on: "2026-12-31",
};

describe("current semester registration window", () => {
  it("uses the Institute's East Africa calendar date", () => {
    expect(getSchoolDate(new Date("2026-03-01T22:30:00.000Z"))).toBe("2026-03-02");
  });

  it("allows registration on the configured start and end dates", () => {
    expect(isCurrentSemesterRegistrationOpen(openSemester, "2026-09-01")).toBe(true);
    expect(isCurrentSemesterRegistrationOpen(openSemester, "2026-12-31")).toBe(true);
  });

  it("blocks registration outside the current semester dates", () => {
    expect(isCurrentSemesterRegistrationOpen(openSemester, "2026-08-31")).toBe(false);
    expect(isCurrentSemesterRegistrationOpen(openSemester, "2027-01-01")).toBe(false);
  });

  it("blocks terms not marked current or without a numbered semester", () => {
    expect(
      isCurrentSemesterRegistrationOpen({ ...openSemester, is_current: false }, "2026-10-01"),
    ).toBe(false);
    expect(
      isCurrentSemesterRegistrationOpen({ ...openSemester, semester_number: null }, "2026-10-01"),
    ).toBe(false);
    expect(isCurrentSemesterRegistrationOpen(null, "2026-10-01")).toBe(false);
  });
});
