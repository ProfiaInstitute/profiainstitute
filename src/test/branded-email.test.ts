import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  brandedEmailText,
  wrapBrandedEmailHtml,
} from "../../supabase/functions/_shared/branded-email";

describe("branded bulk email rendering", () => {
  it("uses the Institute letterhead and safely renders formal message text", () => {
    const subject = "Christmas <Greetings>";
    const message = "Dear colleague,\n\nYours sincerely,\nManagement";
    const html = wrapBrandedEmailHtml(subject, brandedEmailText(message));

    expect(html).toContain("https://www.profiainstitute.com/images/logo.png");
    expect(html).toContain("#680915");
    expect(html).toContain("#e56b32");
    expect(html).toContain("&lt;Greetings&gt;");
    expect(html).toContain("Dear colleague,<br><br>Yours sincerely,<br>Management");
  });
});

describe("branded authentication email templates", () => {
  it.each([
    ["confirmation.html", false],
    ["invite.html", false],
    ["magic_link.html", true],
    ["recovery.html", false],
    ["email_change.html", false],
    ["reauthentication.html", true],
  ])(
    "uses the school letterhead and preserves the required token placeholder in %s",
    (templateName, hasOtpToken) => {
      const template = readFileSync(
        resolve(process.cwd(), "supabase", "templates", templateName),
        "utf8",
      );

      expect(template).toContain("https://www.profiainstitute.com/images/logo.png");
      expect(template).toContain("INSTITUTE OF PROFESSIONALS · HOMA BAY");
      expect(template).toContain("font-family: Arial, Helvetica, sans-serif");
      expect(template).toContain("#680915");
      expect(template).toContain("#e56b32");
      if (hasOtpToken) expect(template).toContain("{{ .Token }}");
      else expect(template).toContain("{{ .ConfirmationURL }}");
    },
  );
});
