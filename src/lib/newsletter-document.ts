import DOMPurify from "dompurify";
import { strToU8, zipSync } from "fflate";
import type { NewsletterDocumentSignature } from "@/lib/newsletter-signatures";

const documentMimeType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const maroon = "680915";
const orange = "F1582B";
const gray = "74686B";
const ink = "34252A";

type InlineStyle = {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: string;
};

function escapeXml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function cssColorToHex(color: string) {
  const hex = color.match(/^#([0-9a-f]{6})$/i);
  if (hex) return hex[1].toUpperCase();
  const rgb = color.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
  if (!rgb) return undefined;
  return rgb
    .slice(1, 4)
    .map((channel) => Number(channel).toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
}

function textRun(text: string, style: InlineStyle = {}, size = 21) {
  if (!text) return "";
  const properties = [
    '<w:rFonts w:ascii="Arial" w:hAnsi="Arial"/>',
    style.bold ? "<w:b/>" : "",
    style.italic ? "<w:i/>" : "",
    style.underline ? '<w:u w:val="single"/>' : "",
    style.strike ? "<w:strike/>" : "",
    `<w:color w:val="${style.color ?? ink}"/>`,
    `<w:sz w:val="${size}"/>`,
  ].join("");
  return `<w:r><w:rPr>${properties}</w:rPr><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
}

function inlineRuns(node: Node, inherited: InlineStyle = {}, size = 21): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return textRun(node.textContent ?? "", inherited, size);
  }
  if (!(node instanceof Element)) return "";
  if (node.tagName === "BR") return "<w:r><w:br/></w:r>";

  const nextStyle = { ...inherited };
  if (["B", "STRONG"].includes(node.tagName)) nextStyle.bold = true;
  if (["I", "EM"].includes(node.tagName)) nextStyle.italic = true;
  if (node.tagName === "U") nextStyle.underline = true;
  if (["S", "DEL"].includes(node.tagName)) nextStyle.strike = true;
  const parsedColor = cssColorToHex((node as HTMLElement).style.color);
  if (parsedColor) nextStyle.color = parsedColor;
  return Array.from(node.childNodes)
    .map((child) => inlineRuns(child, nextStyle, size))
    .join("");
}

function paragraph(
  content: string,
  options: { align?: string; indent?: number; before?: number; after?: number } = {},
) {
  const pPr = [
    options.align ? `<w:jc w:val="${options.align}"/>` : "",
    options.indent ? `<w:ind w:left="${options.indent}"/>` : "",
    `<w:spacing w:before="${options.before ?? 0}" w:after="${options.after ?? 100}"/>`,
  ].join("");
  return `<w:p><w:pPr>${pPr}</w:pPr>${content}</w:p>`;
}

function renderTable(table: HTMLTableElement) {
  const rows = Array.from(table.rows);
  const columnCount = Math.max(1, ...rows.map((row) => row.cells.length));
  const availableWidth = 14200;
  const columnWidth = Math.floor(availableWidth / columnCount);
  const borders =
    '<w:tblBorders><w:top w:val="single" w:sz="5" w:color="E5D6D1"/><w:left w:val="single" w:sz="5" w:color="E5D6D1"/><w:bottom w:val="single" w:sz="5" w:color="E5D6D1"/><w:right w:val="single" w:sz="5" w:color="E5D6D1"/><w:insideH w:val="single" w:sz="4" w:color="E5D6D1"/><w:insideV w:val="single" w:sz="4" w:color="E5D6D1"/></w:tblBorders>';
  const renderedRows = rows
    .map((row, rowIndex) => {
      const cells = Array.from(row.cells)
        .map((cell) => {
          const isHeader = cell.tagName === "TH";
          const fill = isHeader ? maroon : rowIndex % 2 === 0 ? "FFF6ED" : "FFFFFF";
          const cellRuns = inlineRuns(cell, {
            bold: isHeader,
            color: isHeader ? "FFFFFF" : ink,
          });
          return `<w:tc><w:tcPr><w:tcW w:w="${columnWidth}" w:type="dxa"/><w:shd w:fill="${fill}"/><w:tcMar><w:top w:w="80" w:type="dxa"/><w:left w:w="90" w:type="dxa"/><w:bottom w:w="80" w:type="dxa"/><w:right w:w="90" w:type="dxa"/></w:tcMar></w:tcPr>${paragraph(cellRuns, { after: 0 })}</w:tc>`;
        })
        .join("");
      return `<w:tr><w:trPr><w:cantSplit/></w:trPr>${cells}</w:tr>`;
    })
    .join("");
  return `<w:tbl><w:tblPr><w:tblW w:w="${availableWidth}" w:type="dxa"/><w:tblLayout w:type="fixed"/>${borders}</w:tblPr><w:tblGrid>${Array.from({ length: columnCount }, () => `<w:gridCol w:w="${columnWidth}"/>`).join("")}</w:tblGrid>${renderedRows}</w:tbl>`;
}

function renderBlocks(node: Node): string {
  if (!(node instanceof Element)) {
    return node.nodeType === Node.TEXT_NODE && node.textContent?.trim()
      ? paragraph(inlineRuns(node))
      : "";
  }
  if (node.tagName === "TABLE") return renderTable(node as HTMLTableElement);
  if (node.tagName === "UL" || node.tagName === "OL") {
    return Array.from(node.children)
      .filter((child) => child.tagName === "LI")
      .map((child, index) => {
        const marker = node.tagName === "UL" ? "• " : `${index + 1}. `;
        return paragraph(textRun(marker, { bold: true, color: maroon }) + inlineRuns(child), {
          indent: 360,
        });
      })
      .join("");
  }
  if (["P", "H1", "H2", "H3", "BLOCKQUOTE"].includes(node.tagName)) {
    const headingSize = node.tagName === "H1" ? 30 : node.tagName === "H2" ? 26 : 23;
    const style: InlineStyle =
      node.tagName === "P"
        ? {}
        : {
            bold: true,
            color: node.tagName === "BLOCKQUOTE" ? gray : maroon,
          };
    const runs = Array.from(node.childNodes)
      .map((child) => inlineRuns(child, style, node.tagName === "P" ? 21 : headingSize))
      .join("");
    const align = (node as HTMLElement).style.textAlign;
    return paragraph(runs, {
      align: align === "center" || align === "right" ? align : undefined,
      before: node.tagName === "P" ? 0 : 140,
      after: node.tagName === "P" ? 100 : 80,
      indent: node.tagName === "BLOCKQUOTE" ? 360 : undefined,
    });
  }
  return Array.from(node.childNodes).map(renderBlocks).join("");
}

function imageParagraph() {
  return `<w:p><w:pPr><w:jc w:val="center"/><w:spacing w:after="30"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="914400" cy="914400"/><wp:docPr id="1" name="Profia Institute logo"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="logo.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="914400" cy="914400"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
}

function signatureImageParagraph() {
  return `<w:p><w:pPr><w:spacing w:before="40" w:after="40"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="1828800" cy="914400"/><wp:docPr id="2" name="Authorized signatory signature"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="1" name="signature"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1828800" cy="914400"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
}

function signatureBlock(signature?: NewsletterDocumentSignature) {
  if (!signature) return "";
  const name = paragraph(textRun(signature.name, { bold: true, color: maroon }), {
    after: signature.title ? 0 : 100,
  });
  const title = signature.title
    ? paragraph(textRun(signature.title.toUpperCase(), { bold: true, color: gray }), { after: 100 })
    : "";
  return `${signatureImageParagraph()}${name}${title}`;
}

function buildDocumentXml(
  title: string,
  safeHtml: string,
  signature?: NewsletterDocumentSignature,
) {
  const parsedBody = new DOMParser().parseFromString(safeHtml, "text/html").body;
  const hasWideTable = Array.from(parsedBody.querySelectorAll("table")).some(
    (table) => (table as HTMLTableElement).rows[0]?.cells.length >= 5,
  );
  const institute = paragraph(
    textRun("PROFIA INSTITUTE OF PROFESSIONALS", { bold: true, color: maroon }, 25),
    { align: "center", after: 30 },
  );
  const heading = paragraph(textRun(title, { bold: true, color: orange }, 32), {
    align: "center",
    after: 180,
  });
  const footer = paragraph(
    textRun("Profia Institute of Professionals  ·  Homa Bay  ·  profiainstitute@gmail.com", {
      color: gray,
    }),
    { align: "center", before: 240, after: 0 },
  );
  const body = Array.from(parsedBody.childNodes).map(renderBlocks).join("");
  const pageSize = hasWideTable
    ? '<w:pgSz w:w="15840" w:h="12240" w:orient="landscape"/>'
    : '<w:pgSz w:w="12240" w:h="15840"/>';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${imageParagraph()}${institute}${heading}${body}${signatureBlock(signature)}${footer}<w:sectPr>${pageSize}<w:pgMar w:top="720" w:right="850" w:bottom="720" w:left="850" w:header="360" w:footer="360" w:gutter="0"/></w:sectPr></w:body></w:document>`;
}

function packageTree(
  documentXml: string,
  logo: Uint8Array,
  signature?: NewsletterDocumentSignature,
) {
  const media: Record<string, Uint8Array> = { "logo.png": logo };
  if (signature) {
    media[`signature.${signature.imageExtension}`] = signature.imageBytes;
  }
  const signatureRelationship = signature
    ? `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/signature.${signature.imageExtension}"/>`
    : "";
  const defaultPngContentType =
    signature?.imageExtension === "png" ? "" : '<Default Extension="png" ContentType="image/png"/>';
  const signatureContentType = signature
    ? `<Default Extension="${signature.imageExtension}" ContentType="${signature.imageContentType}"/>`
    : "";
  return {
    "[Content_Types].xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${defaultPngContentType}${signatureContentType}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
    ),
    _rels: {
      ".rels": strToU8(
        '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
      ),
    },
    word: {
      "document.xml": strToU8(documentXml),
      _rels: {
        "document.xml.rels": strToU8(
          `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/logo.png"/>${signatureRelationship}</Relationships>`,
        ),
      },
      media,
    },
  };
}

export function newsletterHtmlToPlainText(html: string) {
  const safeHtml = DOMPurify.sanitize(html);
  const body = new DOMParser().parseFromString(safeHtml, "text/html").body;
  const parts = Array.from(body.children).map((element) => {
    if (element.tagName !== "TABLE") return element.textContent?.trim() ?? "";
    return Array.from((element as HTMLTableElement).rows)
      .map((row) =>
        Array.from(row.cells)
          .map((cell) => cell.textContent?.trim() ?? "")
          .join(" | "),
      )
      .join("\n");
  });
  return parts.filter(Boolean).join("\n").trim();
}

export function sanitizeNewsletterHtml(html: string) {
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: [
      "a",
      "b",
      "blockquote",
      "br",
      "del",
      "em",
      "h1",
      "h2",
      "h3",
      "i",
      "li",
      "ol",
      "p",
      "s",
      "span",
      "strong",
      "table",
      "tbody",
      "td",
      "th",
      "thead",
      "tr",
      "u",
      "ul",
    ],
    ALLOWED_ATTR: ["colspan", "href", "rowspan", "style"],
  });
}

export async function buildBrandedNewsletterDocx(
  title: string,
  html: string,
  signature?: NewsletterDocumentSignature,
) {
  const response = await fetch("/images/logo.png");
  if (!response.ok) {
    throw new Error("The Profia logo could not be loaded for the newsletter document.");
  }
  const logo = new Uint8Array(await response.arrayBuffer());
  const safeHtml = sanitizeNewsletterHtml(html);
  return zipSync(packageTree(buildDocumentXml(title, safeHtml, signature), logo, signature));
}

export async function generateBrandedNewsletterDocx(
  title: string,
  html: string,
  signature?: NewsletterDocumentSignature,
) {
  const bytes = await buildBrandedNewsletterDocx(title, html, signature);
  const safeTitle =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 100) || "newsletter";
  return new File([bytes], `${safeTitle}.docx`, { type: documentMimeType });
}
