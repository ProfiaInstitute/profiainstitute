import { describe, expect, it } from "vitest";
import { PROFILE_PHOTO_MAX_BYTES, PROFILE_PHOTO_TYPES } from "@/lib/profile-photos";

describe("profile photo upload limits", () => {
  it("allows profile photos up to exactly 5 MB", () => {
    expect(PROFILE_PHOTO_MAX_BYTES).toBe(5 * 1024 * 1024);
  });

  it("allows only JPG PNG and WebP profile photos", () => {
    expect(PROFILE_PHOTO_TYPES).toEqual(["image/jpeg", "image/png", "image/webp"]);
  });
});
