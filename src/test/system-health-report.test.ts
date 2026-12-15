import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  createSystemHealthDocx,
  createSystemHealthPdf,
  parseSystemHealthReport,
} from "@/lib/system-health-report";

const report = parseSystemHealthReport({
  generated_at: "2026-07-14T12:00:00.000Z",
  overall_status: "attention",
  overall_summary: "Review failed email delivery.",
  database_size_bytes: 4096,
  storage_object_count: 2,
  storage_size_bytes: 1024,
  public_table_count: 1,
  tables_with_rls: 1,
  tables_without_rls: 0,
  auth_user_count: 3,
  active_student_count: 2,
  application_count: 1,
  open_cat_count: 0,
  online_user_count: 1,
  audit_event_count_24h: 4,
  areas: [
    {
      key: "communications",
      title: "Communications and public content",
      status: "attention",
      summary: "One failed email.",
      metrics: [
        { label: "Email outbox by status", value: { failed: 1 } },
        { label: "Contact messages", value: 2 },
      ],
      recommendations: ["Investigate failed email delivery."],
    },
  ],
  provider_checks: [
    {
      title: "Automated backups",
      status: "provider_managed",
      detail: "Check backup health in Supabase.",
    },
  ],
  recommendations: ["Investigate failed email delivery."],
  table_inventory: [
    {
      schema_name: "public",
      table_name: "messages",
      row_estimate: null,
      total_size_bytes: 2048,
      rls_enabled: true,
    },
  ],
});

describe("system health report exports", () => {
  it("creates a valid Word document containing report areas and provider checks", () => {
    const files = unzipSync(createSystemHealthDocx(report));
    const documentXml = files["word/document.xml"];
    if (!documentXml) throw new Error("The generated Word document is missing its document body.");
    const document = strFromU8(documentXml);

    expect(document).toContain("PROFIA INSTITUTE - SYSTEM HEALTH REPORT");
    expect(document).toContain("COMMUNICATIONS AND PUBLIC CONTENT - ATTENTION");
    expect(document).toContain("Automated backups");
    expect(document).toContain("public.messages");
  });

  it("creates a PDF document with a PDF signature", () => {
    const pdf = createSystemHealthPdf(report);
    expect(new TextDecoder().decode(pdf.subarray(0, 4))).toBe("%PDF");
  });

  it("rejects incomplete or unsupported report shapes instead of exporting partial data", () => {
    expect(() => parseSystemHealthReport({ generated_at: "2026-07-14" })).toThrow(
      "missing system areas or inventories",
    );
  });
});
