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

export const INVENTORY_STICKER_WIDTH_MM = 80;
export const INVENTORY_STICKER_HEIGHT_MM = 50;

export function addPngResolutionMetadata(png: Uint8Array, dpi: number) {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (signature.some((byte, index) => png[index] !== byte)) {
    throw new Error("The sticker image is not a valid PNG.");
  }
  if (!Number.isFinite(dpi) || dpi <= 0) {
    throw new Error("PNG resolution must be a positive number.");
  }

  let offset = signature.length;
  let resolutionChunkOffset = -1;
  let imageDataChunkOffset = -1;
  while (offset + 12 <= png.length) {
    const length = readUint32(png, offset);
    const chunkEnd = offset + length + 12;
    if (chunkEnd > png.length) throw new Error("The sticker PNG is incomplete.");
    const type = String.fromCharCode(...png.subarray(offset + 4, offset + 8));
    if (type === "pHYs") {
      if (length !== 9) throw new Error("The sticker PNG has invalid resolution metadata.");
      resolutionChunkOffset = offset;
    }
    if (type === "IDAT") {
      imageDataChunkOffset = offset;
      break;
    }
    offset = chunkEnd;
  }
  if (imageDataChunkOffset < 0) throw new Error("The sticker PNG is missing image data.");

  const pixelsPerMeter = Math.round(dpi / 0.0254);
  const chunk = new Uint8Array(21);
  writeUint32(chunk, 0, 9);
  chunk.set([0x70, 0x48, 0x59, 0x73], 4);
  writeUint32(chunk, 8, pixelsPerMeter);
  writeUint32(chunk, 12, pixelsPerMeter);
  chunk[16] = 1;
  writeUint32(chunk, 17, crc32(chunk, 4, 17));

  if (resolutionChunkOffset >= 0) {
    const result = new Uint8Array(png);
    result.set(chunk, resolutionChunkOffset);
    return result;
  }

  const result = new Uint8Array(png.length + chunk.length);
  result.set(png.subarray(0, imageDataChunkOffset));
  result.set(chunk, imageDataChunkOffset);
  result.set(png.subarray(imageDataChunkOffset), imageDataChunkOffset + chunk.length);
  return result;
}

export function buildInventoryStickerSvg(item: InventoryStickerItem, logoDataUrl = "") {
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

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${INVENTORY_STICKER_WIDTH_MM}mm" height="${INVENTORY_STICKER_HEIGHT_MM}mm" viewBox="0 0 800 500">
  <rect x="4" y="4" width="792" height="492" rx="22" fill="#fff" stroke="#680915" stroke-width="8"/>
  <rect x="4" y="4" width="792" height="18" rx="8" fill="#c65a24"/>
  ${logoDataUrl ? `<image x="24" y="34" width="100" height="76" href="${escapeXml(logoDataUrl)}" preserveAspectRatio="xMidYMid meet"/>` : ""}
  <text x="145" y="76" fill="#680915" font-family="Arial, Helvetica, sans-serif" font-size="27" font-weight="700" letter-spacing="2">PROFIA INSTITUTE</text>
  <text x="145" y="108" fill="#6b5b54" font-family="Arial, Helvetica, sans-serif" font-size="17" font-weight="600" letter-spacing="1">HOMA BAY, KENYA</text>
  <text x="24" y="164" fill="#171717" font-family="Arial, Helvetica, sans-serif" font-size="31" font-weight="700">${itemName}</text>
  <svg x="24" y="190" width="490" height="116" viewBox="0 0 ${barcode.width} 48" preserveAspectRatio="none">
    <rect width="${barcode.width}" height="48" fill="#fff"/>
    <g fill="#000">${bars}</g>
  </svg>
  <text x="24" y="386" fill="#171717" font-family="Arial, Helvetica, sans-serif" font-size="25" font-weight="700">Serial: ${serialNumber}</text>
  <text x="24" y="432" fill="#333" font-family="monospace" font-size="20">${barcodeValue}</text>
  ${qrCode.replace("<svg ", '<svg x="572" y="204" ')}
</svg>`;
}

export function inventoryStickerFileName(
  item: InventoryStickerItem,
  format: "svg" | "pdf" | "png" = "svg",
) {
  return `${safeFilePart(item.serial_number)}-${safeFilePart(item.name)}-sticker.${format}`;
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

function readUint32(bytes: Uint8Array, offset: number) {
  return (
    bytes[offset]! * 0x1000000 +
    (bytes[offset + 1]! << 16) +
    (bytes[offset + 2]! << 8) +
    bytes[offset + 3]!
  );
}

function writeUint32(bytes: Uint8Array, offset: number, value: number) {
  bytes[offset] = value >>> 24;
  bytes[offset + 1] = (value >>> 16) & 0xff;
  bytes[offset + 2] = (value >>> 8) & 0xff;
  bytes[offset + 3] = value & 0xff;
}

function crc32(bytes: Uint8Array, start: number, end: number) {
  let crc = 0xffffffff;
  for (let index = start; index < end; index += 1) {
    crc ^= bytes[index]!;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}
