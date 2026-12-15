import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  createSystemHealthDocx,
  createSystemHealthPdf,
  mergeSystemHealthCapacity,
  parseSystemHealthReport,
} from "@/lib/system-health-report";

const branding = {
  institutionName: "Profia Institute",
  tagline: "Institute of Professionals",
  address: "P.O Box 323-40300, Homa Bay",
  email: "profiainstitute@gmail.com",
  phones: ["0710221122"],
};
const logoDataUrl =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4////fwAJ+wP9KobjigAAAABJRU5ErkJggg==";
const capacityReport = {
  plan_name: "Supabase Free plan",
  database_size_bytes: 250_000_000,
  database_capacity_bytes: 500_000_000,
  database_remaining_bytes: 250_000_000,
  database_usage_percent: 50,
  database_status: "healthy",
  storage_size_bytes: 900_000_000,
  storage_capacity_bytes: 1_000_000_000,
  storage_remaining_bytes: 100_000_000,
  storage_usage_percent: 90,
  storage_status: "attention",
};
const report = parseSystemHealthReport(
  mergeSystemHealthCapacity(
    {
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
        {
          key: "data-platform",
          title: "Database and storage platform",
          status: "healthy",
          summary: "Usage summary.",
          metrics: [{ label: "Tables", value: 1 }],
          recommendations: [],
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
    },
    capacityReport,
  ),
);

describe("system health report exports", () => {
  it("creates a valid Word document containing report areas and provider checks", () => {
    const files = unzipSync(createSystemHealthDocx(report, branding, logoDataUrl));
    const documentXml = files["word/document.xml"];
    if (!documentXml) throw new Error("The generated Word document is missing its document body.");
    const document = strFromU8(documentXml);
    const headerXml = files["word/header1.xml"];
    if (!headerXml) throw new Error("The generated Word document is missing its letterhead.");
    const headerRelationships = files["word/_rels/header1.xml.rels"];
    if (!headerRelationships) throw new Error("The Word logo relationship is missing.");

    expect(document).toContain("PROFIA INSTITUTE - SYSTEM HEALTH REPORT");
    expect(document).toContain("COMMUNICATIONS AND PUBLIC CONTENT - ATTENTION");
    expect(document).toContain("Automated backups");
    expect(document).toContain("public.messages");
    expect(strFromU8(headerXml)).toContain("Institute of Professionals");
    expect(files["word/media/logo.png"]).toBeDefined();
    expect(strFromU8(headerRelationships)).toContain("media/logo.png");
  });

  it("creates a PDF document with a PDF signature", () => {
    const pdf = createSystemHealthPdf(report, branding, logoDataUrl);
    expect(new TextDecoder().decode(pdf.subarray(0, 4))).toBe("%PDF");
  });

  it("reports remaining capacity and escalates full database or storage limits", () => {
    expect(report.database_remaining_bytes).toBe(250_000_000);
    expect(report.storage_remaining_bytes).toBe(100_000_000);
    expect(report.storage_status).toBe("attention");
    expect(report.overall_status).toBe("attention");
    const dataPlatformArea = report.areas.find((area) => area.key === "data-platform");
    expect(dataPlatformArea?.status).toBe("attention");
    expect(dataPlatformArea?.metrics).toContainEqual({
      label: "Object storage remaining",
      value: 100_000_000,
    });

    const fullDatabase = parseSystemHealthReport(
      mergeSystemHealthCapacity(
        {
          generated_at: "2026-07-14T12:00:00.000Z",
          overall_status: "healthy",
          overall_summary: "No issues.",
          database_size_bytes: 0,
          storage_object_count: 0,
          storage_size_bytes: 0,
          public_table_count: 0,
          tables_with_rls: 0,
          tables_without_rls: 0,
          auth_user_count: 0,
          active_student_count: 0,
          application_count: 0,
          open_cat_count: 0,
          online_user_count: 0,
          audit_event_count_24h: 0,
          areas: [],
          provider_checks: [],
          recommendations: [],
          table_inventory: [],
        },
        {
          ...capacityReport,
          database_size_bytes: 500_000_000,
          database_remaining_bytes: 0,
          database_usage_percent: 100,
          database_status: "critical",
        },
      ),
    );
    expect(fullDatabase.database_status).toBe("critical");
    expect(fullDatabase.database_remaining_bytes).toBe(0);
    expect(fullDatabase.overall_status).toBe("critical");
  });

  it("rejects incomplete or unsupported report shapes instead of exporting partial data", () => {
    expect(() => parseSystemHealthReport({ generated_at: "2026-07-14" })).toThrow(
      "missing system areas or inventories",
    );
  });
});
