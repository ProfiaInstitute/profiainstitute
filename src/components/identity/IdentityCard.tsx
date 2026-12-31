import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { jsPDF } from "jspdf";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useGeneral } from "@/lib/site";

type IdentityCardProps = {
  identityType: "student" | "staff";
  name: string;
  identityNumber: string;
  role: string;
  photoUrl: string | null | undefined;
};

type CardSide = "front" | "back";
type LoadedImage = { image: HTMLImageElement | null; failed: boolean };

const cardWidth = 638;
const cardHeight = 1012;
const cardFormat: [number, number] = [54, 85.6];

function loadImage(source: string | null): Promise<LoadedImage> {
  if (!source) return Promise.resolve({ image: null, failed: false });
  return new Promise((resolve) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => resolve({ image, failed: false });
    image.onerror = () => resolve({ image: null, failed: true });
    image.src = source;
  });
}

function drawFitText(
  context: CanvasRenderingContext2D,
  value: string,
  x: number,
  y: number,
  maxWidth: number,
  maxSize: number,
  color: string,
  weight = 600,
  align: CanvasTextAlign = "left",
) {
  context.save();
  context.textAlign = align;
  let size = maxSize;
  context.font = `${weight} ${size}px ui-sans-serif, system-ui, sans-serif`;
  while (context.measureText(value).width > maxWidth && size > 22) {
    size -= 2;
    context.font = `${weight} ${size}px ui-sans-serif, system-ui, sans-serif`;
  }
  context.fillStyle = color;
  context.fillText(value, x, y, maxWidth);
  context.restore();
}

function drawIdentitySide(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser could not render the identity card.");
  context.clearRect(0, 0, cardWidth, cardHeight);
  context.save();
  context.beginPath();
  context.roundRect(0, 0, cardWidth, cardHeight, 42);
  context.clip();
  context.fillStyle = "#FFF6ED";
  context.fillRect(0, 0, cardWidth, cardHeight);
  return context;
}

function drawLogoBadge(
  context: CanvasRenderingContext2D,
  logo: HTMLImageElement | null,
  centerX: number,
  centerY: number,
  radius: number,
) {
  context.fillStyle = "#FFFFFF";
  context.beginPath();
  context.arc(centerX, centerY, radius, 0, Math.PI * 2);
  context.fill();
  if (logo) {
    const size = radius * 1.45;
    const scale = Math.min(size / logo.width, size / logo.height);
    const width = logo.width * scale;
    const height = logo.height * scale;
    context.save();
    context.beginPath();
    context.arc(centerX, centerY, radius * 0.82, 0, Math.PI * 2);
    context.clip();
    context.drawImage(logo, centerX - width / 2, centerY - height / 2, width, height);
    context.restore();
  } else {
    drawFitText(
      context,
      "P",
      centerX,
      centerY + radius * 0.35,
      radius * 1.3,
      radius,
      "#680915",
      700,
      "center",
    );
  }
  context.strokeStyle = "#F1582B";
  context.lineWidth = 5;
  context.beginPath();
  context.arc(centerX, centerY, radius, 0, Math.PI * 2);
  context.stroke();
}

function drawPhotoBadge(
  context: CanvasRenderingContext2D,
  photo: HTMLImageElement | null,
  name: string,
  centerX: number,
  centerY: number,
) {
  context.fillStyle = "#FFFFFF";
  context.beginPath();
  context.arc(centerX, centerY, 121, 0, Math.PI * 2);
  context.fill();
  context.strokeStyle = "#F1582B";
  context.lineWidth = 7;
  context.stroke();
  context.fillStyle = "#FFF6ED";
  context.beginPath();
  context.arc(centerX, centerY, 108, 0, Math.PI * 2);
  context.fill();
  if (photo) {
    context.save();
    context.beginPath();
    context.arc(centerX, centerY, 106, 0, Math.PI * 2);
    context.clip();
    const scale = Math.max(212 / photo.width, 212 / photo.height);
    const width = photo.width * scale;
    const height = photo.height * scale;
    context.drawImage(photo, centerX - width / 2, centerY - height / 2, width, height);
    context.restore();
  } else {
    const initials = name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? "")
      .join("");
    drawFitText(
      context,
      initials || "ID",
      centerX,
      centerY + 22,
      185,
      62,
      "#680915",
      700,
      "center",
    );
  }
}

async function paintSide(
  canvas: HTMLCanvasElement,
  side: CardSide,
  props: IdentityCardProps & {
    institution: string;
    academicYear: string;
    logoUrl: string;
    phone: string;
    email: string;
    address: string;
  },
) {
  const [logoResult, photoResult] = await Promise.all([
    loadImage(props.logoUrl),
    side === "front" ? loadImage(props.photoUrl ?? null) : Promise.resolve(null),
  ]);
  const logo = logoResult.image;
  const photo = photoResult?.image ?? null;
  const context = drawIdentitySide(canvas);
  if (side === "front") {
    context.fillStyle = "#680915";
    context.beginPath();
    context.moveTo(0, 0);
    context.lineTo(cardWidth, 0);
    context.lineTo(cardWidth, 242);
    context.lineTo(0, 302);
    context.closePath();
    context.fill();
    context.fillStyle = "#F1582B";
    context.beginPath();
    context.moveTo(0, 238);
    context.lineTo(cardWidth, 292);
    context.lineTo(cardWidth, 342);
    context.lineTo(0, 288);
    context.closePath();
    context.fill();
    context.fillStyle = "#8B3431";
    context.beginPath();
    context.moveTo(0, 282);
    context.lineTo(cardWidth, 334);
    context.lineTo(cardWidth, 370);
    context.lineTo(0, 318);
    context.closePath();
    context.fill();

    drawLogoBadge(context, logo, 76, 80, 42);
    drawFitText(context, props.institution, 137, 72, 455, 30, "#FFFFFF", 700);
    drawFitText(context, "OFFICIAL IDENTITY CARD", 137, 111, 455, 19, "#FFE0D2", 600);
    drawPhotoBadge(context, photo, props.name, cardWidth / 2, 350);

    drawFitText(context, props.name, cardWidth / 2, 500, 556, 40, "#3A1618", 700, "center");
    drawFitText(context, props.role, cardWidth / 2, 542, 540, 24, "#8B3431", 700, "center");
    context.strokeStyle = "#E8C8B7";
    context.lineWidth = 2;
    context.beginPath();
    context.moveTo(64, 576);
    context.lineTo(cardWidth - 64, 576);
    context.stroke();

    drawFitText(context, "IDENTITY NUMBER", 68, 620, 500, 18, "#8B3431", 700);
    drawFitText(context, props.identityNumber, 68, 654, 500, 27, "#680915", 700);
    drawFitText(context, "ACADEMIC YEAR", 68, 704, 500, 18, "#8B3431", 700);
    drawFitText(context, props.academicYear, 68, 738, 500, 25, "#3A1618", 600);
    if (props.email) drawFitText(context, props.email, 68, 795, 500, 20, "#4A3330", 500);
    if (props.phone) drawFitText(context, props.phone, 68, 832, 500, 20, "#4A3330", 500);

    context.fillStyle = "#680915";
    context.fillRect(0, 914, cardWidth, 98);
    context.fillStyle = "#F1582B";
    context.beginPath();
    context.moveTo(0, 914);
    context.lineTo(cardWidth, 914);
    context.lineTo(cardWidth, 945);
    context.closePath();
    context.fill();
    drawFitText(context, props.institution, cardWidth / 2, 976, 540, 20, "#FFFFFF", 700, "center");
  } else {
    context.fillStyle = "#680915";
    context.fillRect(0, 0, cardWidth, 192);
    context.fillStyle = "#F1582B";
    context.beginPath();
    context.moveTo(0, 170);
    context.lineTo(cardWidth, 224);
    context.lineTo(cardWidth, 262);
    context.lineTo(0, 207);
    context.closePath();
    context.fill();
    context.fillStyle = "#8B3431";
    context.beginPath();
    context.moveTo(0, 202);
    context.lineTo(cardWidth, 255);
    context.lineTo(cardWidth, 281);
    context.lineTo(0, 229);
    context.closePath();
    context.fill();

    drawFitText(context, "IDENTITY DETAILS", 42, 72, 420, 26, "#FFFFFF", 700);
    drawFitText(context, "Issued by", 42, 108, 420, 17, "#FFE0D2", 600);
    drawFitText(context, props.institution, 42, 141, 420, 22, "#FFFFFF", 700);
    drawLogoBadge(context, logo, 548, 96, 43);

    drawFitText(context, "CARD HOLDER", 50, 320, 538, 18, "#8B3431", 700);
    drawFitText(context, props.name, 50, 361, 538, 33, "#680915", 700);
    context.strokeStyle = "#E8C8B7";
    context.lineWidth = 2;
    context.beginPath();
    context.moveTo(50, 387);
    context.lineTo(cardWidth - 50, 387);
    context.stroke();

    drawFitText(context, "ID NUMBER", 50, 427, 538, 17, "#8B3431", 700);
    drawFitText(context, props.identityNumber, 50, 458, 538, 24, "#3A1618", 600);
    drawFitText(
      context,
      props.identityType === "staff" ? "POSITION" : "ROLE",
      50,
      501,
      538,
      17,
      "#8B3431",
      700,
    );
    drawFitText(context, props.role, 50, 532, 538, 23, "#3A1618", 600);
    drawFitText(context, "ACADEMIC YEAR", 50, 575, 538, 17, "#8B3431", 700);
    drawFitText(context, props.academicYear, 50, 606, 538, 23, "#3A1618", 600);

    drawFitText(context, "IF FOUND, PLEASE RETURN TO", 50, 683, 538, 18, "#8B3431", 700);
    drawFitText(context, props.address || props.institution, 50, 717, 538, 19, "#4A3330", 500);
    if (props.phone) drawFitText(context, props.phone, 50, 750, 538, 18, "#4A3330", 500);
    if (props.email) drawFitText(context, props.email, 50, 783, 538, 18, "#4A3330", 500);
    drawFitText(
      context,
      "This card remains the property of the Institute and is not transferable.",
      50,
      843,
      538,
      17,
      "#4A3330",
      500,
    );

    context.fillStyle = "#680915";
    context.fillRect(0, 908, cardWidth, 104);
    context.fillStyle = "#F1582B";
    context.beginPath();
    context.moveTo(0, 908);
    context.lineTo(cardWidth, 908);
    context.lineTo(cardWidth, 945);
    context.closePath();
    context.fill();
    drawFitText(context, props.institution, cardWidth / 2, 978, 540, 20, "#FFFFFF", 700, "center");
  }
  context.restore();

  return [
    ...(logoResult.failed
      ? ["The school logo could not be loaded; a text mark is shown instead."]
      : []),
    ...(photoResult?.failed
      ? ["The profile photo could not be loaded; initials are shown instead."]
      : []),
  ];
}

function safeFileName(value: string) {
  return (
    value
      .normalize("NFKD")
      .replace(/[^\w-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .toLowerCase() || "identity-card"
  );
}

export function IdentityCard({
  identityType,
  name,
  identityNumber,
  role,
  photoUrl,
}: IdentityCardProps) {
  const general = useGeneral();
  const academicYearQuery = useQuery({
    queryKey: ["identity-cards", "current-academic-year"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("academic_years")
        .select("name")
        .eq("is_current", true)
        .maybeSingle();
      if (error) throw error;
      return data?.name ?? null;
    },
  });
  const institution = general.institution_name;
  const logoUrl = general.logo_url;
  const phone = general.phones.join(" · ");
  const email = general.email;
  const address = general.address;
  const frontRef = useRef<HTMLCanvasElement>(null);
  const backRef = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  const [drawError, setDrawError] = useState<string | null>(null);
  const [assetWarning, setAssetWarning] = useState<string | null>(null);
  const academicYear = academicYearQuery.data ?? String(new Date().getFullYear());

  useEffect(() => {
    let cancelled = false;
    setReady(false);
    setDrawError(null);
    setAssetWarning(null);
    const props = {
      identityType,
      name,
      identityNumber,
      role,
      photoUrl,
      institution,
      academicYear,
      logoUrl,
      phone,
      email,
      address,
    };
    void Promise.all([
      frontRef.current ? paintSide(frontRef.current, "front", props) : Promise.resolve(),
      backRef.current ? paintSide(backRef.current, "back", props) : Promise.resolve(),
    ])
      .then((warnings) => {
        if (!cancelled) {
          setReady(true);
          const uniqueWarnings = [...new Set(warnings.flat())];
          setAssetWarning(uniqueWarnings.length ? uniqueWarnings.join(" ") : null);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled)
          setDrawError(
            error instanceof Error ? error.message : "The identity card could not be rendered.",
          );
      });
    return () => {
      cancelled = true;
    };
  }, [
    academicYear,
    address,
    email,
    identityNumber,
    identityType,
    institution,
    logoUrl,
    name,
    phone,
    photoUrl,
    role,
  ]);

  function downloadPng(canvas: HTMLCanvasElement | null, side: CardSide) {
    if (!canvas) return;
    try {
      const link = document.createElement("a");
      link.href = canvas.toDataURL("image/png");
      link.download = `${safeFileName(identityNumber)}-${side}.png`;
      link.click();
    } catch (error) {
      toast.error("Could not export identity card image", {
        description: error instanceof Error ? error.message : "The card image is unavailable.",
      });
    }
  }

  function downloadPdf() {
    if (!frontRef.current || !backRef.current) return;
    try {
      const document = new jsPDF({
        orientation: "portrait",
        unit: "mm",
        format: cardFormat,
      });
      document.addImage(frontRef.current.toDataURL("image/png"), "PNG", 0, 0, ...cardFormat);
      document.addPage(cardFormat, "portrait");
      document.addImage(backRef.current.toDataURL("image/png"), "PNG", 0, 0, ...cardFormat);
      document.save(`${safeFileName(identityNumber)}-identity-card.pdf`);
    } catch (error) {
      toast.error("Could not export identity card PDF", {
        description: error instanceof Error ? error.message : "The card image is unavailable.",
      });
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2">
        {(
          [
            ["front", "Front"],
            ["back", "Back"],
          ] as const
        ).map(([side, label]) => (
          <div key={side} className="space-y-2">
            <p className="text-sm font-medium">{label}</p>
            <canvas
              ref={side === "front" ? frontRef : backRef}
              width={cardWidth}
              height={cardHeight}
              role="img"
              aria-label={`${label} of ${identityType} identity card for ${name}`}
              className="aspect-[54/85.6] w-full rounded-xl border shadow-sm"
            />
          </div>
        ))}
      </div>
      {drawError && (
        <p role="alert" className="text-sm text-destructive">
          Could not render identity card: {drawError}
        </p>
      )}
      {assetWarning && (
        <p role="alert" className="text-sm text-destructive">
          {assetWarning}
        </p>
      )}
      {academicYearQuery.error && (
        <p role="alert" className="text-sm text-destructive">
          Could not load the current academic year: {academicYearQuery.error.message}
        </p>
      )}
      {!academicYearQuery.isLoading && !academicYearQuery.error && !academicYearQuery.data && (
        <p role="status" className="text-sm text-muted-foreground">
          No current academic year is set. The card displays the calendar year instead.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={!ready}
          onClick={() => downloadPng(frontRef.current, "front")}
        >
          Download front PNG
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={!ready}
          onClick={() => downloadPng(backRef.current, "back")}
        >
          Download back PNG
        </Button>
        <Button type="button" disabled={!ready} onClick={downloadPdf}>
          Download two-sided PDF
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Print the two-page PDF duplex at actual size (54 × 85.6 mm).
      </p>
    </div>
  );
}
