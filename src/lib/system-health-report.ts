import { jsPDF } from "jspdf";
import { zipSync } from "fflate";
import type { Json } from "@/integrations/supabase/types";

export type ReportStatus = "healthy" | "attention" | "critical";

export type SystemHealthMetric = {
  label: string;
  value: string | number | boolean | null | Record<string, number>;
};

export type SystemHealthArea = {
  key: string;
  title: string;
  status: ReportStatus;
  summary: string;
  metrics: SystemHealthMetric[];
  recommendations: string[];
};

export type SystemHealthProviderCheck = {
  title: string;
  status: "provider_managed";
  detail: string;
};

export type SystemHealthTable = {
  schema_name: string;
  table_name: string;
  row_estimate: number | null;
  total_size_bytes: number;
  rls_enabled: boolean;
};

export type SystemHealthReport = {
  generated_at: string;
  overall_status: ReportStatus;
  overall_summary: string;
  database_size_bytes: number;
  storage_object_count: number;
  storage_size_bytes: number;
  public_table_count: number;
  tables_with_rls: number;
  tables_without_rls: number;
  auth_user_count: number;
  active_student_count: number;
  application_count: number;
  open_cat_count: number;
  online_user_count: number;
  audit_event_count_24h: number;
  areas: SystemHealthArea[];
  provider_checks: SystemHealthProviderCheck[];
  recommendations: string[];
  table_inventory: SystemHealthTable[];
};

const reportStatuses: ReportStatus[] = ["healthy", "attention", "critical"];

function objectValue(value: Json, label: string): { [key: string]: Json | undefined } {
  if (!value || Array.isArray(value) || typeof value !== "object") {
    throw new Error(`The system health report contains an invalid ${label}.`);
  }
  return value;
}

function stringValue(value: Json | undefined, label: string): string {
  if (typeof value !== "string")
    throw new Error(`The system health report contains an invalid ${label}.`);
  return value;
}

function numberValue(value: Json | undefined, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`The system health report contains an invalid ${label}.`);
  }
  return value;
}

function statusValue(value: Json | undefined, label: string): ReportStatus {
  if (typeof value !== "string" || !reportStatuses.includes(value as ReportStatus)) {
    throw new Error(`The system health report contains an invalid ${label}.`);
  }
  return value as ReportStatus;
}

function stringArray(value: Json | undefined, label: string): string[] {
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
    throw new Error(`The system health report contains an invalid ${label}.`);
  }
  return value;
}

function parseMetric(value: Json): SystemHealthMetric {
  const metric = objectValue(value, "metric");
  const metricValue = metric["value"];
  if (
    metricValue !== null &&
    typeof metricValue !== "string" &&
    typeof metricValue !== "number" &&
    typeof metricValue !== "boolean" &&
    (Array.isArray(metricValue) || typeof metricValue !== "object")
  ) {
    throw new Error("The system health report contains an invalid metric value.");
  }
  if (metricValue && typeof metricValue === "object" && !Array.isArray(metricValue)) {
    for (const count of Object.values(metricValue)) {
      if (typeof count !== "number" || !Number.isFinite(count)) {
        throw new Error("The system health report contains an invalid status breakdown.");
      }
    }
  }
  return {
    label: stringValue(metric["label"], "metric label"),
    value: metricValue as SystemHealthMetric["value"],
  };
}

function parseArea(value: Json): SystemHealthArea {
  const area = objectValue(value, "system area");
  const metrics = area["metrics"];
  if (!Array.isArray(metrics))
    throw new Error("The system health report contains invalid area metrics.");
  return {
    key: stringValue(area["key"], "area key"),
    title: stringValue(area["title"], "area title"),
    status: statusValue(area["status"], "area status"),
    summary: stringValue(area["summary"], "area summary"),
    metrics: metrics.map(parseMetric),
    recommendations: stringArray(area["recommendations"], "area recommendations"),
  };
}

export function parseSystemHealthReport(value: Json): SystemHealthReport {
  const report = objectValue(value, "response");
  const areas = report["areas"];
  const providerChecks = report["provider_checks"];
  const tableInventory = report["table_inventory"];
  if (!Array.isArray(areas) || !Array.isArray(providerChecks) || !Array.isArray(tableInventory)) {
    throw new Error("The system health report is missing system areas or inventories.");
  }

  const parsedProviderChecks = providerChecks.map((value) => {
    const check = objectValue(value, "provider check");
    if (check["status"] !== "provider_managed") {
      throw new Error("The system health report contains an invalid provider check status.");
    }
    return {
      title: stringValue(check["title"], "provider check title"),
      status: "provider_managed" as const,
      detail: stringValue(check["detail"], "provider check detail"),
    };
  });
  const parsedTableInventory = tableInventory.map((value) => {
    const table = objectValue(value, "table inventory entry");
    const rowEstimate = table["row_estimate"];
    if (
      rowEstimate !== null &&
      (typeof rowEstimate !== "number" || !Number.isFinite(rowEstimate))
    ) {
      throw new Error("The system health report contains an invalid table row estimate.");
    }
    if (typeof table["rls_enabled"] !== "boolean") {
      throw new Error("The system health report contains an invalid table security status.");
    }
    return {
      schema_name: stringValue(table["schema_name"], "table schema"),
      table_name: stringValue(table["table_name"], "table name"),
      row_estimate: rowEstimate,
      total_size_bytes: numberValue(table["total_size_bytes"], "table size"),
      rls_enabled: table["rls_enabled"],
    };
  });

  return {
    generated_at: stringValue(report["generated_at"], "generation time"),
    overall_status: statusValue(report["overall_status"], "overall status"),
    overall_summary: stringValue(report["overall_summary"], "overall summary"),
    database_size_bytes: numberValue(report["database_size_bytes"], "database size"),
    storage_object_count: numberValue(report["storage_object_count"], "storage object count"),
    storage_size_bytes: numberValue(report["storage_size_bytes"], "storage size"),
    public_table_count: numberValue(report["public_table_count"], "public table count"),
    tables_with_rls: numberValue(report["tables_with_rls"], "RLS table count"),
    tables_without_rls: numberValue(report["tables_without_rls"], "unprotected table count"),
    auth_user_count: numberValue(report["auth_user_count"], "user account count"),
    active_student_count: numberValue(report["active_student_count"], "active student count"),
    application_count: numberValue(report["application_count"], "application count"),
    open_cat_count: numberValue(report["open_cat_count"], "open CAT count"),
    online_user_count: numberValue(report["online_user_count"], "online user count"),
    audit_event_count_24h: numberValue(report["audit_event_count_24h"], "audit event count"),
    areas: areas.map(parseArea),
    provider_checks: parsedProviderChecks,
    recommendations: stringArray(report["recommendations"], "recommendations"),
    table_inventory: parsedTableInventory,
  };
}

function metricText(metric: SystemHealthMetric) {
  if (metric.value === null) return "Not available";
  if (typeof metric.value !== "object") return String(metric.value);
  return (
    Object.entries(metric.value)
      .map(([status, count]) => `${status}: ${count}`)
      .join(", ") || "No records"
  );
}

function reportLines(report: SystemHealthReport) {
  const lines = [
    "PROFIA INSTITUTE - SYSTEM HEALTH REPORT",
    `Generated: ${new Date(report.generated_at).toISOString()}`,
    `Overall status: ${report.overall_status.toUpperCase()}`,
    report.overall_summary,
    "",
    "SYSTEM-WIDE SUMMARY",
    `Database size: ${report.database_size_bytes} bytes`,
    `Storage: ${report.storage_object_count} objects, ${report.storage_size_bytes} bytes`,
    `Public tables: ${report.public_table_count} (${report.tables_with_rls} with RLS, ${report.tables_without_rls} without RLS)`,
    `Auth accounts: ${report.auth_user_count}`,
    `Active students: ${report.active_student_count}`,
    `Applications: ${report.application_count}`,
    `CATs open now: ${report.open_cat_count}`,
    `Online users: ${report.online_user_count}`,
    `Audit events in last 24 hours: ${report.audit_event_count_24h}`,
    "",
  ];

  report.areas.forEach((area) => {
    lines.push(`${area.title.toUpperCase()} - ${area.status.toUpperCase()}`, area.summary);
    area.metrics.forEach((metric) => lines.push(`${metric.label}: ${metricText(metric)}`));
    area.recommendations.forEach((recommendation) =>
      lines.push(`Recommended action: ${recommendation}`),
    );
    lines.push("");
  });

  lines.push("RECOMMENDED ACTIONS");
  if (report.recommendations.length === 0)
    lines.push("No database-level actions were flagged by this report.");
  report.recommendations.forEach((recommendation) => lines.push(`- ${recommendation}`));
  lines.push("", "PROVIDER-MANAGED HEALTH CHECKS");
  report.provider_checks.forEach((check) => lines.push(`${check.title}: ${check.detail}`));
  lines.push("", "PUBLIC TABLE INVENTORY (row counts are estimates when available)");
  report.table_inventory.forEach((table) => {
    lines.push(
      `${table.schema_name}.${table.table_name} | rows: ${table.row_estimate ?? "unknown"} | size: ${table.total_size_bytes} bytes | RLS: ${table.rls_enabled ? "enabled" : "disabled"}`,
    );
  });
  return lines;
}

function xmlText(value: string) {
  const validXmlText = Array.from(value)
    .filter((character) => {
      const codePoint = character.codePointAt(0) ?? 0;
      return (
        codePoint === 0x09 ||
        codePoint === 0x0a ||
        codePoint === 0x0d ||
        (codePoint >= 0x20 && codePoint <= 0xd7ff) ||
        (codePoint >= 0xe000 && codePoint <= 0xfffd) ||
        (codePoint >= 0x10000 && codePoint <= 0x10ffff)
      );
    })
    .join("");
  return validXmlText
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function docxParagraph(value: string, bold = false) {
  const runProperties = bold ? "<w:rPr><w:b/></w:rPr>" : "";
  return `<w:p><w:r>${runProperties}<w:t xml:space="preserve">${xmlText(value)}</w:t></w:r></w:p>`;
}

export function createSystemHealthDocx(report: SystemHealthReport) {
  const lines = reportLines(report);
  const headingLines = new Set([
    "SYSTEM-WIDE SUMMARY",
    "RECOMMENDED ACTIONS",
    "PROVIDER-MANAGED HEALTH CHECKS",
    "PUBLIC TABLE INVENTORY (row counts are estimates when available)",
  ]);
  const paragraphs = lines.map((line, index) => {
    const isAreaHeading = report.areas.some((area) =>
      line.startsWith(`${area.title.toUpperCase()} -`),
    );
    return docxParagraph(line, index === 0 || headingLines.has(line) || isAreaHeading);
  });
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${paragraphs.join("")}
    <w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080"/></w:sectPr>
  </w:body>
</w:document>`;
  const encoder = new TextEncoder();
  return zipSync({
    "[Content_Types].xml": encoder.encode(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        "</Types>",
    ),
    "_rels/.rels": encoder.encode(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
        "</Relationships>",
    ),
    "word/document.xml": encoder.encode(documentXml),
  });
}

export function createSystemHealthPdf(report: SystemHealthReport) {
  const document = new jsPDF();
  const pageHeight = document.internal.pageSize.getHeight();
  const left = 16;
  const width = document.internal.pageSize.getWidth() - left * 2;
  let y = 18;

  reportLines(report).forEach((line, index) => {
    const isHeading =
      index === 0 ||
      line === "SYSTEM-WIDE SUMMARY" ||
      line === "RECOMMENDED ACTIONS" ||
      line === "PROVIDER-MANAGED HEALTH CHECKS" ||
      line === "PUBLIC TABLE INVENTORY (row counts are estimates when available)" ||
      report.areas.some((area) => line.startsWith(`${area.title.toUpperCase()} -`));
    const fontSize = index === 0 ? 15 : isHeading ? 11 : 9;
    document.setFont("helvetica", isHeading ? "bold" : "normal");
    document.setFontSize(fontSize);
    if (isHeading) document.setTextColor(104, 9, 21);
    else document.setTextColor(40, 37, 37);
    const wrapped = document.splitTextToSize(line || " ", width) as string[];
    const lineHeight = fontSize * 0.48;
    if (y + wrapped.length * lineHeight > pageHeight - 14) {
      document.addPage();
      y = 18;
    }
    document.text(wrapped, left, y);
    y += wrapped.length * lineHeight + (line ? 2 : 1);
  });

  return new Uint8Array(document.output("arraybuffer"));
}
