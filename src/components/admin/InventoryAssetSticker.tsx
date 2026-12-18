import { useMemo } from "react";
import { QRCodeSVG } from "qrcode.react";
import type { Tables } from "@/integrations/supabase/types";
import { encodeCode39 } from "@/lib/code39";

type StickerItem = Pick<Tables<"inventory_items">, "name" | "serial_number" | "barcode_value">;

export function Code39({ value }: { value: string }) {
  const barcode = useMemo(() => encodeCode39(value), [value]);
  return (
    <svg
      role="img"
      aria-label={`Barcode ${value}`}
      className="h-10 w-full max-w-56"
      viewBox={`0 0 ${barcode.width} 48`}
      preserveAspectRatio="none"
      shapeRendering="crispEdges"
    >
      <rect width={barcode.width} height="48" fill="white" />
      {barcode.bars.map((bar, index) => (
        <rect key={index} x={bar.x} y="0" width={bar.width} height="48" fill="black" />
      ))}
    </svg>
  );
}

export function InventoryAssetSticker({ item }: { item: StickerItem }) {
  return (
    <div className="inventory-sticker-area hidden" aria-label="Computer asset sticker">
      <div className="flex min-w-0 flex-1 items-center gap-1.5 text-black">
        <img
          src="/images/logo.png"
          alt="Profia Institute"
          className="h-7 w-auto max-w-8 shrink-0 object-contain"
        />
        <div className="min-w-0 flex-1">
          <p className="text-[7px] font-bold uppercase tracking-wider text-[#680915]">
            Profia Institute
          </p>
          <p className="truncate text-[9px] font-semibold">{item.name}</p>
          <div className="mt-1 w-full max-w-48">
            <Code39 value={item.barcode_value} />
          </div>
          <p className="mt-0.5 truncate font-mono text-[8px] font-bold">
            Serial: {item.serial_number}
          </p>
          <p className="truncate font-mono text-[6px]">{item.barcode_value}</p>
        </div>
      </div>
      <QRCodeSVG
        value={item.barcode_value}
        size={76}
        level="M"
        title={`QR code for ${item.barcode_value}`}
        className="h-[18mm] w-[18mm] shrink-0"
      />
    </div>
  );
}
