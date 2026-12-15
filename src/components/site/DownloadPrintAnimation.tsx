import { useEffect, useState } from "react";
import { Printer } from "lucide-react";
import { PRINT_ANIMATION_EVENT } from "@/lib/print-document";

type PrintState = { label: string; id: number; action: "print" | "download" } | null;
const downloadAction =
  /\b(download|export|save|receipt|answer sheet|admission letter|fee statement)\b/i;
const receiptAction = /\breceipt\b/i;

export function DownloadPrintAnimation() {
  const [printState, setPrintState] = useState<PrintState>(null);

  useEffect(() => {
    let hideTimer: number | undefined;
    let nextId = 0;
    const showAnimation = (label: string, action: "print" | "download") => {
      const normalizedLabel = label
        .replace(/\b(print|download|export|save)\b/gi, "")
        .replace(/\s+/g, " ")
        .trim();
      setPrintState({
        id: ++nextId,
        label: normalizedLabel || "Your document",
        action,
      });
      if (hideTimer !== undefined) window.clearTimeout(hideTimer);
      hideTimer = window.setTimeout(() => setPrintState(null), action === "print" ? 3500 : 2600);
    };
    const onClick = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return;
      const control = event.target.closest<HTMLElement>(
        "button, a[href], [role='button'], [data-document-download]",
      );
      if (!control || control.dataset["documentDownload"] === "false") return;
      if (!event.isTrusted && control instanceof HTMLAnchorElement) return;
      const label =
        control.dataset["documentName"] ||
        control.getAttribute("aria-label") ||
        control.getAttribute("title") ||
        control.textContent?.replace(/\s+/g, " ").trim() ||
        "";
      const hasDownloadAttribute =
        control instanceof HTMLAnchorElement && control.hasAttribute("download");
      if (!hasDownloadAttribute && !downloadAction.test(label)) return;
      if (receiptAction.test(label)) return;
      showAnimation(label, "download");
    };
    const onPrint = (event: Event) => {
      const label = (event as CustomEvent<{ label?: unknown }>).detail?.label;
      if (typeof label === "string") showAnimation(label, "print");
    };

    document.addEventListener("click", onClick, true);
    window.addEventListener(PRINT_ANIMATION_EVENT, onPrint);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener(PRINT_ANIMATION_EVENT, onPrint);
      if (hideTimer !== undefined) window.clearTimeout(hideTimer);
    };
  }, []);

  if (!printState) return null;
  const isSticker = /sticker/i.test(printState.label);
  return (
    <div
      key={printState.id}
      className={`document-print-toast ${printState.action === "print" ? "document-print-toast-printing" : ""}`}
      role="status"
      aria-live="polite"
    >
      <div className="document-print-machine">
        <div className="document-print-machine-top">
          <span className="document-print-brand">P</span>
          <Printer aria-hidden="true" className="h-4 w-4 text-white/75" />
        </div>
        <div className="document-print-slot" />
        <div className={`document-print-paper ${isSticker ? "document-print-paper-sticker" : ""}`}>
          <span className="document-print-paper-brand">PROFIA INSTITUTE</span>
          <span className="document-print-paper-title">{printState.label}</span>
          {isSticker ? (
            <span className="document-print-paper-sticker-preview" aria-hidden="true">
              <span className="document-print-paper-barcode" />
              <span className="document-print-paper-qr" />
            </span>
          ) : (
            <span className="document-print-paper-lines" />
          )}
        </div>
      </div>
      <div className="document-print-copy">
        <span className="document-print-status">
          {printState.action === "print" ? "Sending to printer" : "Preparing download"}
        </span>
        <span className="document-print-name">{printState.label}</span>
      </div>
    </div>
  );
}
