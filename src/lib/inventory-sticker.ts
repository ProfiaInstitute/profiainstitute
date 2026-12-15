import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { zipSync, strToU8 } from "fflate";
import { QRCodeSVG } from "qrcode.react";
import type { Tables } from "@/integrations/supabase/types";
import { encodeCode39 } from "@/lib/code39";

export type InventoryStickerItem = Pick<
  Tables<"inventory_items">,
  "name" | "serial_number" | "barcode_value"
>;

export function buildInventoryStickerSvg(item: InventoryStickerItem) {
  const barcode = encodeCode39(item.barcode_value);
  const bars = barcode.bars
    .map((bar) => `<rect x="${bar.x}" y="0" width="${bar.width}" height="48"/>`)
    .join("");
  const qrCode = renderToStaticMarkup(
    createElement(QRCodeSVG, {
      value: item.barcode_value,
      size: 192,
      level: "M",
      title: `QR code for ${item.barcode_value}`,
    }),
  );
  const itemName = escapeXml(truncate(item.name, 32));
  const serialNumber = escapeXml(item.serial_number);
  const barcodeValue = escapeXml(item.barcode_value);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="2.5in" height="1.25in" viewBox="0 0 720 360">
  <rect x="4" y="4" width="712" height="352" rx="18" fill="#fff" stroke="#262626" stroke-width="6"/>
  <text x="32" y="51" fill="#680915" font-family="Arial, Helvetica, sans-serif" font-size="24" font-weight="700" letter-spacing="2">PROFIA INSTITUTE</text>
  <text x="32" y="95" fill="#171717" font-family="Arial, Helvetica, sans-serif" font-size="29" font-weight="700">${itemName}</text>
  <svg x="32" y="112" width="420" height="116" viewBox="0 0 ${barcode.width} 48" preserveAspectRatio="none">
    <rect width="${barcode.width}" height="48" fill="#fff"/>
    <g fill="#000">${bars}</g>
  </svg>
  <text x="32" y="271" fill="#171717" font-family="Arial, Helvetica, sans-serif" font-size="25" font-weight="700">Serial: ${serialNumber}</text>
  <text x="32" y="316" fill="#333" font-family="monospace" font-size="20">${barcodeValue}</text>
  ${qrCode.replace("<svg ", '<svg x="492" y="88" ')}
</svg>`;
}

export function inventoryStickerFileName(item: InventoryStickerItem) {
  return `${safeFilePart(item.serial_number)}-${safeFilePart(item.name)}-sticker.svg`;
}

export function buildInventoryStickerArchive(items: readonly InventoryStickerItem[]) {
  if (items.length === 0) throw new Error("There are no inventory stickers to download.");
  const files: Record<string, Uint8Array> = {};
  for (const item of items) {
    files[inventoryStickerFileName(item)] = strToU8(buildInventoryStickerSvg(item));
  }
  return zipSync(files, { level: 6 });
}

function escapeXml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function truncate(value: string, maxLength: number) {
  const trimmed = value.trim();
  return trimmed.length > maxLength ? `${trimmed.slice(0, maxLength - 1)}…` : trimmed;
}

function safeFilePart(value: string) {
  return value.replace(/[^a-z0-9._-]+/gi, "-").replace(/^-+|-+$/g, "") || "inventory-item";
}
