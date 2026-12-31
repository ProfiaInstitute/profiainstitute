import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { sendTransactionalWhatsApp } from "../_shared/whatsapp.ts";
import {
  hashMobileSasaPhone,
  MobileSasaSendError,
  sendMobileSasaSms,
} from "../_shared/mobilesasa.ts";

const institutionUrl = "https://www.profiainstitute.com";
const institutionLogoUrl = `${institutionUrl}/images/logo.png`;

type AlertRecipient = {
  user_id: string;
  email: string;
  name: string;
  phone: string | null;
  whatsapp_notifications_opt_in: boolean;
  sms_notifications_opt_in: boolean;
};
type HealthSnapshot = {
  overall_status: "attention" | "critical";
  overall_summary: string;
  database_status: "healthy" | "attention" | "critical";
  database_size_bytes: number;
  database_capacity_bytes: number;
  database_remaining_bytes: number;
  database_usage_percent: number;
  storage_status: "healthy" | "attention" | "critical";
  storage_size_bytes: number;
  storage_capacity_bytes: number;
  storage_remaining_bytes: number;
  storage_usage_percent: number;
  recommendations: string[];
};
type HealthEvent = {
  id: string;
  health_status: "attention" | "critical";
  snapshot: HealthSnapshot;
};

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-system-health-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);

  const expectedSecret = Deno.env.get("SYSTEM_HEALTH_ALERT_CRON_SECRET");
  const providedSecret = request.headers.get("x-system-health-cron-secret");
  if (!expectedSecret || !providedSecret || !constantTimeEqual(expectedSecret, providedSecret)) {
    return json({ error: "Forbidden." }, 403);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const resendApiKey = Deno.env.get("RESEND_API_KEY");
  const sender = Deno.env.get("SCHOOL_EMAIL_FROM");
  const siteUrl = Deno.env.get("PUBLIC_SITE_URL");
  if (!supabaseUrl || !serviceRoleKey || !resendApiKey || !sender || !siteUrl) {
    console.error(
      "System health alert delivery is missing required Supabase or email configuration.",
    );
    return json({ error: "System health alert delivery is not configured." }, 503);
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: eventValue, error: claimError } = await supabase.rpc("claim_system_health_alert");
  if (claimError) {
    console.error("Could not check the system health alert queue:", claimError.message);
    return json({ error: "Could not check the system health alert queue." }, 500);
  }
  if (!eventValue) return json({ sent: false, reason: "No new health alert." }, 200);

  const event = parseEvent(eventValue);
  const { data: recipientValue, error: recipientError } = await supabase.rpc(
    "get_system_health_alert_recipients",
  );
  if (recipientError) {
    await completeEvent(supabase, event.id, false, recipientError.message);
    console.error(
      "Could not load System Owner and Super Admin alert recipients:",
      recipientError.message,
    );
    return json({ error: "Could not load health alert recipients." }, 500);
  }

  const recipients = parseRecipients(recipientValue);
  if (recipients.length === 0) {
    await completeEvent(
      supabase,
      event.id,
      false,
      "No active System Owner or Super Admin email addresses are configured.",
    );
    return json({ error: "No health alert recipients are configured." }, 503);
  }

  const deliveryErrors: string[] = [];
  for (const recipient of recipients) {
    try {
      await sendAlert({
        supabase,
        apiKey: resendApiKey,
        sender,
        siteUrl,
        event,
        recipient,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Email delivery failed.";
      deliveryErrors.push(message);
      console.error(
        `System health alert delivery failed for recipient ${recipient.email}.`,
        message,
      );
    }
  }

  const deliveryError = deliveryErrors.length ? deliveryErrors.slice(0, 3).join(" | ") : null;
  await completeEvent(supabase, event.id, deliveryErrors.length === 0, deliveryError);
  if (deliveryErrors.length > 0) {
    return json({ error: "One or more health alert emails could not be delivered." }, 502);
  }
  return json({ sent: true, recipientCount: recipients.length }, 200);
});

function parseEvent(value: unknown): HealthEvent {
  if (!isRecord(value) || typeof value["id"] !== "string") {
    throw new Error("The system health alert queue returned an invalid event.");
  }
  const status = value["health_status"];
  const snapshot = value["snapshot"];
  if (
    (status !== "attention" && status !== "critical") ||
    !isRecord(snapshot) ||
    (snapshot["overall_status"] !== "attention" && snapshot["overall_status"] !== "critical") ||
    typeof snapshot["overall_summary"] !== "string" ||
    !isHealthStatus(snapshot["database_status"]) ||
    !isFiniteNumber(snapshot["database_size_bytes"]) ||
    !isFiniteNumber(snapshot["database_capacity_bytes"]) ||
    !isFiniteNumber(snapshot["database_remaining_bytes"]) ||
    !isFiniteNumber(snapshot["database_usage_percent"]) ||
    !isFiniteNumber(snapshot["storage_size_bytes"]) ||
    !isFiniteNumber(snapshot["storage_capacity_bytes"]) ||
    !isFiniteNumber(snapshot["storage_remaining_bytes"]) ||
    !isFiniteNumber(snapshot["storage_usage_percent"]) ||
    !isHealthStatus(snapshot["storage_status"]) ||
    !Array.isArray(snapshot["recommendations"]) ||
    !snapshot["recommendations"].every((item) => typeof item === "string")
  ) {
    throw new Error("The system health alert event contains invalid report data.");
  }
  return {
    id: value["id"],
    health_status: status,
    snapshot: snapshot as HealthSnapshot,
  };
}

function parseRecipients(value: unknown): AlertRecipient[] {
  if (!Array.isArray(value)) {
    throw new Error("The health alert recipient list is invalid.");
  }
  return value.map((item) => {
    if (
      !isRecord(item) ||
      typeof item["user_id"] !== "string" ||
      typeof item["email"] !== "string" ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(item["email"]) ||
      typeof item["name"] !== "string" ||
      !(item["phone"] === null || typeof item["phone"] === "string") ||
      typeof item["whatsapp_notifications_opt_in"] !== "boolean" ||
      typeof item["sms_notifications_opt_in"] !== "boolean"
    ) {
      throw new Error("The health alert recipient list contains an invalid entry.");
    }
    return {
      user_id: item["user_id"],
      email: item["email"],
      name: item["name"],
      phone: item["phone"],
      whatsapp_notifications_opt_in: item["whatsapp_notifications_opt_in"],
      sms_notifications_opt_in: item["sms_notifications_opt_in"],
    };
  });
}

async function sendAlert({
  supabase,
  apiKey,
  sender,
  siteUrl,
  event,
  recipient,
}: {
  supabase: ReturnType<typeof createClient>;
  apiKey: string;
  sender: string;
  siteUrl: string;
  event: HealthEvent;
  recipient: AlertRecipient;
}) {
  const { snapshot } = event;
  const statusColor = event.health_status === "critical" ? "#b91c1c" : "#b7791f";
  const adminUrl = new URL("/admin", siteUrl).toString();
  const subject = `System health ${event.health_status}: Profia Institute`;
  const recommendations = snapshot.recommendations.length
    ? `<ul>${snapshot.recommendations.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`
    : "<p>No further actions were listed.</p>";
  const html = wrapBrandedEmailHtml(
    subject,
    `<p>Hello ${escapeHtml(recipient.name)},</p>
      <p><strong style="color:${statusColor}">System health is ${event.health_status.toUpperCase()}.</strong></p>
      <p>${escapeHtml(snapshot.overall_summary)}</p>
      <table role="presentation" style="width:100%;border-collapse:collapse">
        <tr><td style="padding:8px;border-bottom:1px solid #e5e7eb">Database · ${snapshot.database_status.toUpperCase()}</td><td style="padding:8px;border-bottom:1px solid #e5e7eb">${formatBytes(snapshot.database_size_bytes)} used of ${formatBytes(snapshot.database_capacity_bytes)} (${snapshot.database_usage_percent.toFixed(1)}%); ${formatBytes(snapshot.database_remaining_bytes)} remaining</td></tr>
        <tr><td style="padding:8px;border-bottom:1px solid #e5e7eb">Object storage · ${snapshot.storage_status.toUpperCase()}</td><td style="padding:8px;border-bottom:1px solid #e5e7eb">${formatBytes(snapshot.storage_size_bytes)} used of ${formatBytes(snapshot.storage_capacity_bytes)} (${snapshot.storage_usage_percent.toFixed(1)}%); ${formatBytes(snapshot.storage_remaining_bytes)} remaining</td></tr>
      </table>
      <h3>Suggested actions</h3>${recommendations}
      <p><a href="${escapeHtml(adminUrl)}">Open the admin system health dashboard</a></p>`,
  );
  const text = [
    `Hello ${recipient.name},`,
    "",
    `System health is ${event.health_status.toUpperCase()}.`,
    snapshot.overall_summary,
    `Database (${snapshot.database_status}): ${formatBytes(snapshot.database_size_bytes)} used of ${formatBytes(snapshot.database_capacity_bytes)}; ${formatBytes(snapshot.database_remaining_bytes)} remaining.`,
    `Object storage (${snapshot.storage_status}): ${formatBytes(snapshot.storage_size_bytes)} used of ${formatBytes(snapshot.storage_capacity_bytes)}; ${formatBytes(snapshot.storage_remaining_bytes)} remaining.`,
    "",
    "Suggested actions:",
    ...snapshot.recommendations.map((item) => `- ${item}`),
    "",
    `Admin dashboard: ${adminUrl}`,
  ].join("\n");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "Idempotency-Key": `${event.id}-${recipient.email}`,
    },
    body: JSON.stringify({ from: sender, to: [recipient.email], subject, text, html }),
  });
  if (!response.ok) {
    throw new Error(
      `Email provider returned ${response.status}: ${(await response.text()).slice(0, 500)}`,
    );
  }
  if (recipient.whatsapp_notifications_opt_in) {
    await sendTransactionalWhatsApp({
      recipient: recipient.phone ?? "",
      recipientName: recipient.name,
      title: `System health ${event.health_status} alert`,
      summary:
        "A system-health issue needs your attention. Sign in to the admin workspace for details.",
      actionUrl: adminUrl,
      idempotencyKey: `${event.id}-${recipient.user_id}-whatsapp`,
    });
  }
  if (
    recipient.sms_notifications_opt_in &&
    recipient.phone &&
    Deno.env.get("MOBILESASA_API_TOKEN") &&
    Deno.env.get("MOBILESASA_SENDER_ID")
  ) {
    const trackingId = `health-${event.id}-${recipient.user_id}`;
    const phone = recipient.phone ?? "";
    const recipientHash = await hashMobileSasaPhone(phone);
    const { error: logError } = await supabase.from("sms_delivery_logs").upsert(
      {
        tracking_id: trackingId,
        recipient_hash: recipientHash,
        category: "system_health_alert",
        status: "queued",
      },
      { onConflict: "tracking_id", ignoreDuplicates: true },
    );
    if (logError) throw new Error(`Could not record health alert SMS: ${logError.message}`);
    try {
      const sms = await sendMobileSasaSms({
        phone,
        message: `Profia Institute system health is ${event.health_status}. Sign in to the Admin dashboard for details.`,
        trackingId,
        callbackUrl: Deno.env.get("MOBILESASA_DLR_CALLBACK_URL") ?? undefined,
      });
      const { error: updateError } = await supabase
        .from("sms_delivery_logs")
        .update({
          provider_reference: sms.messageId,
          sms_parts: sms.cost,
        })
        .eq("tracking_id", trackingId);
      if (updateError) {
        console.error("Could not link system-health SMS delivery report:", updateError.message);
      }
    } catch (error) {
      const status = error instanceof MobileSasaSendError && error.uncertain ? "uncertain" : "failed";
      await supabase.from("sms_delivery_logs").update({ status }).eq("tracking_id", trackingId);
      if (status === "uncertain") {
        console.error(
          "System health SMS outcome is uncertain; the report will be reconciled by DLR:",
          trackingId,
        );
        return;
      }
      throw error;
    }
  } else if (recipient.sms_notifications_opt_in) {
    console.error(
      "System health SMS opt-in has no usable number or Mobile Sasa is not configured:",
      recipient.user_id,
    );
  }
}

async function completeEvent(
  supabase: ReturnType<typeof createClient>,
  eventId: string,
  sent: boolean,
  error: string | null,
) {
  const { error: completionError } = await supabase.rpc("complete_system_health_alert", {
    _event_id: eventId,
    _sent: sent,
    _error: error,
  });
  if (completionError) {
    console.error(
      `Could not record system health alert completion for ${eventId}:`,
      completionError.message,
    );
    throw new Error("Could not record system health alert completion.");
  }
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

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function wrapBrandedEmailHtml(subject: string, contentHtml: string) {
  const safeSubject = escapeHtml(subject);
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${safeSubject}</title>
  </head>
  <body style="margin:0;padding:0;background:#f6f3ee;font-family:Arial,Helvetica,sans-serif;color:#282525">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f6f3ee;padding:32px 12px">
      <tr><td align="center">
        <table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%;background:#fff;border:1px solid #e8e1dc;border-radius:12px;overflow:hidden">
          <tr><td align="center" style="padding:24px 24px 18px;border-bottom:4px solid #e56b32">
            <a href="${institutionUrl}" style="text-decoration:none"><img src="${institutionLogoUrl}" width="150" alt="Profia Institute" style="display:block;width:150px;height:auto;border:0"></a>
            <p style="margin:10px 0 0;color:#680915;font-size:11px;line-height:16px;font-weight:700;letter-spacing:1.5px">INSTITUTE OF PROFESSIONALS · HOMA BAY</p>
          </td></tr>
          <tr><td style="padding:32px">${contentHtml}</td></tr>
          <tr><td align="center" style="padding:18px 24px;background:#680915;color:#fff;font-size:12px;line-height:1.6">
            Profia Institute · Homa Bay, Kenya<br><a href="${institutionUrl}" style="color:#fff">www.profiainstitute.com</a>
          </td></tr>
        </table>
      </td></tr>
    </table>
  </body>
</html>`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isHealthStatus(value: unknown): value is "healthy" | "attention" | "critical" {
  return value === "healthy" || value === "attention" || value === "critical";
}

function constantTimeEqual(left: string, right: string) {
  let mismatch = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    mismatch |= (left.charCodeAt(index) || 0) ^ (right.charCodeAt(index) || 0);
  }
  return mismatch === 0;
}

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
