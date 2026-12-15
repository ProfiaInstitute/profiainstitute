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
  capacity_plan_name: string;
  overall_status: ReportStatus;
  overall_summary: string;
  database_size_bytes: number;
  database_capacity_bytes: number;
  database_remaining_bytes: number;
  database_usage_percent: number;
  database_status: ReportStatus;
  storage_object_count: number;
  storage_size_bytes: number;
  storage_capacity_bytes: number;
  storage_remaining_bytes: number;
  storage_usage_percent: number;
  storage_status: ReportStatus;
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

export type SystemHealthBranding = {
  institutionName: string;
  tagline: string;
  address: string;
  email: string;
  phones: string[];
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

function statusRank(status: ReportStatus) {
  return reportStatuses.indexOf(status);
}

export function mergeSystemHealthCapacity(reportValue: Json, capacityValue: Json): Json {
  const report = objectValue(reportValue, "response");
  const capacity = objectValue(capacityValue, "database capacity");
  const databaseStatus = statusValue(capacity["database_status"], "database status");
  const storageStatus = statusValue(capacity["storage_status"], "storage status");
  const baseStatus = statusValue(report["overall_status"], "overall status");
  const capacityStatus =
    statusRank(databaseStatus) > statusRank(storageStatus) ? databaseStatus : storageStatus;
  const overallStatus =
    statusRank(baseStatus) > statusRank(capacityStatus) ? baseStatus : capacityStatus;
  const databaseUsage = numberValue(capacity["database_usage_percent"], "database usage");
  const storageUsage = numberValue(capacity["storage_usage_percent"], "storage usage");
  const capacityRecommendations: string[] = [];
  if (databaseStatus !== "healthy") {
    capacityRecommendations.push(
      `Database storage is ${databaseUsage.toFixed(1)}% of its configured plan capacity. Review unused data and plan limits.`,
    );
  }
  if (storageStatus !== "healthy") {
    capacityRecommendations.push(
      `Object storage is ${storageUsage.toFixed(1)}% of its configured plan capacity. Review stored files and plan limits.`,
    );
  }

  const rawAreas = report["areas"];
  if (!Array.isArray(rawAreas)) {
    throw new Error("The system health report is missing system areas.");
  }
  const areas = rawAreas.map((value) => {
    const area = objectValue(value, "system area");
    if (area["key"] !== "data-platform") return value;
    const metrics = area["metrics"];
    if (!Array.isArray(metrics)) {
      throw new Error("The system health report contains invalid area metrics.");
    }
    const existingRecommendations = stringArray(area["recommendations"], "area recommendations");
    const areaStatus = statusValue(area["status"], "area status");
    const databaseBytes = numberValue(capacity["database_size_bytes"], "database size");
    const storageBytes = numberValue(capacity["storage_size_bytes"], "storage size");
    return {
      ...area,
      status: statusRank(areaStatus) > statusRank(capacityStatus) ? areaStatus : capacityStatus,
      summary:
        "Database and object-storage usage compared with the configured Supabase plan limits.",
      metrics: [
        ...metrics,
        { label: "Database used", value: databaseBytes },
        {
          label: "Database capacity",
          value: numberValue(capacity["database_capacity_bytes"], "database capacity"),
        },
        {
          label: "Database remaining",
          value: numberValue(capacity["database_remaining_bytes"], "remaining database capacity"),
        },
        { label: "Database usage (%)", value: databaseUsage },
        {
          label: "Object storage capacity",
          value: numberValue(capacity["storage_capacity_bytes"], "storage capacity"),
        },
        {
          label: "Object storage remaining",
          value: numberValue(capacity["storage_remaining_bytes"], "remaining storage capacity"),
        },
        { label: "Object storage usage (%)", value: storageUsage },
      ],
      recommendations: [...existingRecommendations, ...capacityRecommendations],
    };
  });
  const summary = stringValue(report["overall_summary"], "overall summary");
  const recommendations = stringArray(report["recommendations"], "recommendations");

  return {
    ...report,
    capacity_plan_name: stringValue(capacity["plan_name"], "capacity plan name"),
    overall_status: overallStatus,
    overall_summary:
      capacityRecommendations.length > 0
        ? `${summary} ${capacityRecommendations.join(" ")}`
        : summary,
    database_size_bytes: numberValue(capacity["database_size_bytes"], "database size"),
    database_capacity_bytes: numberValue(capacity["database_capacity_bytes"], "database capacity"),
    database_remaining_bytes: numberValue(
      capacity["database_remaining_bytes"],
      "remaining database capacity",
    ),
    database_usage_percent: databaseUsage,
    database_status: databaseStatus,
    storage_size_bytes: numberValue(capacity["storage_size_bytes"], "storage size"),
    storage_capacity_bytes: numberValue(capacity["storage_capacity_bytes"], "storage capacity"),
    storage_remaining_bytes: numberValue(
      capacity["storage_remaining_bytes"],
      "remaining storage capacity",
    ),
    storage_usage_percent: storageUsage,
    storage_status: storageStatus,
    areas,
    recommendations: [...recommendations, ...capacityRecommendations],
  } as Json;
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
    capacity_plan_name: stringValue(report["capacity_plan_name"], "capacity plan name"),
    overall_status: statusValue(report["overall_status"], "overall status"),
    overall_summary: stringValue(report["overall_summary"], "overall summary"),
    database_size_bytes: numberValue(report["database_size_bytes"], "database size"),
    database_capacity_bytes: numberValue(report["database_capacity_bytes"], "database capacity"),
    database_remaining_bytes: numberValue(
      report["database_remaining_bytes"],
      "remaining database capacity",
    ),
    database_usage_percent: numberValue(report["database_usage_percent"], "database usage"),
    database_status: statusValue(report["database_status"], "database status"),
    storage_object_count: numberValue(report["storage_object_count"], "storage object count"),
    storage_size_bytes: numberValue(report["storage_size_bytes"], "storage size"),
    storage_capacity_bytes: numberValue(report["storage_capacity_bytes"], "storage capacity"),
    storage_remaining_bytes: numberValue(
      report["storage_remaining_bytes"],
      "remaining storage capacity",
    ),
    storage_usage_percent: numberValue(report["storage_usage_percent"], "storage usage"),
    storage_status: statusValue(report["storage_status"], "storage status"),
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

function reportLines(report: SystemHealthReport, branding: SystemHealthBranding) {
  const lines = [
    `${branding.institutionName.toUpperCase()} - SYSTEM HEALTH REPORT`,
    `Generated: ${new Date(report.generated_at).toISOString()}`,
    `Overall status: ${report.overall_status.toUpperCase()}`,
    report.overall_summary,
    "",
    "SYSTEM-WIDE SUMMARY",
    `Database used: ${formatBytes(report.database_size_bytes)} of ${formatBytes(report.database_capacity_bytes)} (${report.database_usage_percent.toFixed(1)}%); ${formatBytes(report.database_remaining_bytes)} remaining`,
    `Object storage used: ${formatBytes(report.storage_size_bytes)} of ${formatBytes(report.storage_capacity_bytes)} (${report.storage_usage_percent.toFixed(1)}%); ${formatBytes(report.storage_remaining_bytes)} remaining`,
    `Database capacity status: ${report.database_status.toUpperCase()}`,
    `Object storage capacity status: ${report.storage_status.toUpperCase()}`,
    `Storage objects: ${report.storage_object_count}`,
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

function formatBytes(bytes: number) {
  if (bytes < 1000) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1000;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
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

function docxParagraph(value: string, bold = false, color = "282525") {
  const runProperties = `<w:rPr>${bold ? "<w:b/>" : ""}<w:color w:val="${color}"/><w:sz w:val="${bold ? "22" : "20"}"/></w:rPr>`;
  return `<w:p><w:r>${runProperties}<w:t xml:space="preserve">${xmlText(value)}</w:t></w:r></w:p>`;
}

function imageBytes(dataUrl: string | undefined) {
  if (!dataUrl) return null;
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  const encoded = match?.[1];
  if (!encoded) throw new Error("The institution logo could not be embedded in the report.");
  const binary = atob(encoded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function docxHeader(branding: SystemHealthBranding, hasLogo: boolean) {
  const logo = hasLogo
    ? `<w:p><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="1000000" cy="650000"/><wp:docPr id="1" name="Institution logo"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="logo.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1000000" cy="650000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`
    : "";
  const details = [branding.address, branding.email, branding.phones.join(" · ")]
    .filter(Boolean)
    .join("  |  ");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
  ${logo}
  ${docxParagraph(branding.institutionName, true, "680915")}
  ${branding.tagline ? docxParagraph(branding.tagline) : ""}
  ${details ? docxParagraph(details) : ""}
  <w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="14" w:space="4" w:color="E56B32"/></w:pBdr></w:pPr></w:p>
</w:hdr>`;
}

export function createSystemHealthDocx(
  report: SystemHealthReport,
  branding: SystemHealthBranding,
  logoDataUrl?: string,
) {
  const lines = reportLines(report, branding);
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
    return docxParagraph(
      line,
      index === 0 || headingLines.has(line) || isAreaHeading,
      index === 0 || headingLines.has(line) || isAreaHeading ? "680915" : "282525",
    );
  });
  const logo = imageBytes(logoDataUrl);
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
    ${paragraphs.join("")}
    <w:sectPr><w:headerReference w:type="default" r:id="rId1"/><w:footerReference w:type="default" r:id="rId2"/><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1860" w:right="1080" w:bottom="1080" w:left="1080" w:header="360" w:footer="480"/></w:sectPr>
  </w:body>
</w:document>`;
  const footerXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:color w:val="680915"/><w:sz w:val="16"/></w:rPr><w:t>${xmlText(branding.institutionName)} · Confidential system health report</w:t></w:r></w:p></w:ftr>`;
  const encoder = new TextEncoder();
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": encoder.encode(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>' +
        '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>' +
        (logo ? '<Default Extension="png" ContentType="image/png"/>' : "") +
        "</Types>",
    ),
    "_rels/.rels": encoder.encode(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
        "</Relationships>",
    ),
    "word/document.xml": encoder.encode(documentXml),
    "word/_rels/document.xml.rels": encoder.encode(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>' +
        "</Relationships>",
    ),
    "word/header1.xml": encoder.encode(docxHeader(branding, Boolean(logo))),
    "word/footer1.xml": encoder.encode(footerXml),
  };
  if (logo) {
    files["word/_rels/header1.xml.rels"] = encoder.encode(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/logo.png"/>' +
        "</Relationships>",
    );
    files["word/media/logo.png"] = logo;
  }
  return zipSync(files);
}

function statusRgb(status: ReportStatus): [number, number, number] {
  if (status === "critical") return [185, 28, 28];
  if (status === "attention") return [180, 112, 14];
  return [22, 126, 67];
}

export function createSystemHealthPdf(
  report: SystemHealthReport,
  branding: SystemHealthBranding,
  logoDataUrl?: string,
) {
  const document = new jsPDF();
  const pageHeight = document.internal.pageSize.getHeight();
  const left = 16;
  const width = document.internal.pageSize.getWidth() - left * 2;
  const pageWidth = document.internal.pageSize.getWidth();
  const detailLine = [branding.address, branding.email, branding.phones.join(" · ")]
    .filter(Boolean)
    .join("  |  ");
  if (logoDataUrl) document.addImage(logoDataUrl, "PNG", left, 10, 18, 12);
  document.setFont("helvetica", "bold");
  document.setFontSize(15);
  document.setTextColor(104, 9, 21);
  document.text(branding.institutionName, logoDataUrl ? left + 22 : left, 16);
  document.setFont("helvetica", "normal");
  document.setFontSize(8);
  document.setTextColor(90, 83, 83);
  let headerY = 21;
  if (branding.tagline) {
    document.text(branding.tagline, logoDataUrl ? left + 22 : left, headerY);
    headerY += 4;
  }
  if (detailLine) {
    document.text(document.splitTextToSize(detailLine, width), left, headerY);
    headerY += 6;
  }
  document.setDrawColor(104, 9, 21);
  document.setLineWidth(0.7);
  document.line(left, 34, pageWidth - left, 34);
  document.setDrawColor(229, 107, 50);
  document.setLineWidth(0.25);
  document.line(left, 35, pageWidth - left, 35);
  document.setFont("helvetica", "bold");
  document.setFontSize(13);
  document.setTextColor(40, 37, 37);
  document.text("SYSTEM HEALTH REPORT", left, 44);
  const [red, green, blue] = statusRgb(report.overall_status);
  document.setFillColor(red, green, blue);
  document.roundedRect(pageWidth - left - 34, 38, 34, 8, 2, 2, "F");
  document.setFontSize(8);
  document.setTextColor(255, 255, 255);
  document.text(report.overall_status.toUpperCase(), pageWidth - left - 17, 43.3, {
    align: "center",
  });
  let y = 54;

  reportLines(report, branding)
    .slice(1)
    .forEach((line, index) => {
      const isHeading =
        line === "SYSTEM-WIDE SUMMARY" ||
        line === "RECOMMENDED ACTIONS" ||
        line === "PROVIDER-MANAGED HEALTH CHECKS" ||
        line === "PUBLIC TABLE INVENTORY (row counts are estimates when available)" ||
        report.areas.some((area) => line.startsWith(`${area.title.toUpperCase()} -`));
      const fontSize = isHeading ? 10 : 8.5;
      document.setFont("helvetica", isHeading ? "bold" : "normal");
      document.setFontSize(fontSize);
      if (isHeading) document.setTextColor(104, 9, 21);
      else document.setTextColor(40, 37, 37);
      const wrapped = document.splitTextToSize(line || " ", width) as string[];
      const lineHeight = fontSize * 0.48;
      if (y + wrapped.length * lineHeight > pageHeight - 20) {
        document.addPage();
        y = 18;
      }
      document.text(wrapped, left, y);
      y += wrapped.length * lineHeight + (line ? 2 : 1);
    });

  for (let page = 1; page <= document.getNumberOfPages(); page += 1) {
    document.setPage(page);
    document.setDrawColor(220, 216, 216);
    document.setLineWidth(0.25);
    document.line(left, pageHeight - 13, pageWidth - left, pageHeight - 13);
    document.setFont("helvetica", "normal");
    document.setFontSize(7);
    document.setTextColor(105, 99, 99);
    document.text(`${branding.institutionName} · Confidential`, left, pageHeight - 8);
    document.text(
      `Page ${page} of ${document.getNumberOfPages()}`,
      pageWidth - left,
      pageHeight - 8,
      {
        align: "right",
      },
    );
  }

  return new Uint8Array(document.output("arraybuffer"));
}
