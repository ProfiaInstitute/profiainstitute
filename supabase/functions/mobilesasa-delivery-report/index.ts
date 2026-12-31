import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { hashMobileSasaPhone } from "../_shared/mobilesasa.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "content-type, x-mobilesasa-secret, x-mobilesasa-signature",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);

  const webhookSecret = Deno.env.get("MOBILESASA_WEBHOOK_SECRET");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!webhookSecret || !supabaseUrl || !serviceRoleKey) {
    console.error("Mobile Sasa delivery report configuration is incomplete.");
    return json({ error: "Delivery report processing is not configured." }, 503);
  }

  const rawBody = await request.arrayBuffer();
  if (!await verifySignature(request, rawBody, webhookSecret)) {
    return json({ error: "Invalid delivery report signature." }, 401);
  }

  const rawBodyText = new TextDecoder().decode(rawBody);
  let report: unknown;
  try {
    report = JSON.parse(rawBodyText);
  } catch {
    return json({ error: "Delivery report must be valid JSON." }, 400);
  }
  if (!isRecord(report)) return json({ error: "Invalid delivery report." }, 400);
  const reference = readText(report["reference"]);
  const trackingId = readText(report["trackingId"]);
  const status = readText(report["status"]);
  const phone = readText(report["msisdn"]);
  if (!reference || !status || (!trackingId && !phone)) {
    return json({ error: "Delivery report is missing its reference, status, or recipient." }, 400);
  }
  let recipientHash: string | null = null;
  if (phone) {
    try {
      recipientHash = await hashMobileSasaPhone(phone);
    } catch {
      return json({ error: "Delivery report contains an invalid mobile number." }, 400);
    }
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const localStatus = mapStatus(status);
  if (!localStatus) return json({ error: "Delivery report contains an unsupported status." }, 400);
  let query = supabase
    .from("sms_delivery_logs")
    .update({
      status: localStatus,
      delivery_status: status.slice(0, 100),
      delivered_at: localStatus === "delivered" ? new Date().toISOString() : null,
    });
  query = query.in(
    "status",
    localStatus === "sent" ? ["queued", "uncertain"] : ["queued", "sent", "uncertain"],
  );
  if (trackingId) {
    query = query.eq("tracking_id", trackingId);
  } else if (recipientHash) {
    query = query.eq("provider_reference", reference).eq("recipient_hash", recipientHash);
  } else {
    return json({ error: "Delivery report is missing its recipient." }, 400);
  }
  const { error: updateError } = await query;
  if (updateError) {
    console.error("Could not update SMS delivery status:", updateError.message);
    return json({ error: "Could not update the delivery status." }, 500);
  }
  const { error: eventError } = await supabase
    .from("sms_delivery_report_events")
    .insert({
      provider_reference: reference,
      status: `${localStatus[0]?.toUpperCase()}${localStatus.slice(1)}`,
      recipient_hash: recipientHash ?? await hashText(trackingId ?? reference),
    });
  if (eventError && eventError.code !== "23505") {
    console.error("Could not record a Mobile Sasa delivery report:", eventError.message);
    return json({ error: "Could not record the delivery report." }, 500);
  }
  return json({ received: true }, 200);
});

async function verifySignature(request: Request, rawBody: ArrayBuffer, secret: string) {
  const suppliedSecret = request.headers.get("X-MobileSasa-Secret");
  if (suppliedSecret && constantTimeEqual(suppliedSecret, secret)) return true;

  const signature = request.headers.get("X-MobileSasa-Signature") ?? "";
  const match = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(signature);
  if (!match) return false;
  const timestampText = match[1] ?? "";
  const timestamp = Number(timestampText);
  if (!Number.isSafeInteger(timestamp) || Math.abs(Date.now() / 1000 - timestamp) > 300) {
    return false;
  }
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const prefix = new TextEncoder().encode(`${timestampText}.`);
  const message = new Uint8Array(prefix.length + rawBody.byteLength);
  message.set(prefix);
  message.set(new Uint8Array(rawBody), prefix.length);
  const digest = await crypto.subtle.sign("HMAC", key, message);
  const expected = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return constantTimeEqual(expected, match[2] ?? "");
}

async function hashText(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function mapStatus(status: string) {
  switch (status.toLowerCase()) {
    case "delivered":
      return "delivered";
    case "rejected":
      return "rejected";
    case "expired":
      return "expired";
    case "unreachable":
      return "unreachable";
    case "failed":
      return "failed";
    case "sent":
      return "sent";
    default:
      return null;
  }
}

function readText(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function constantTimeEqual(left: string, right: string) {
  const leftBytes = new TextEncoder().encode(left);
  const rightBytes = new TextEncoder().encode(right);
  let difference = leftBytes.length ^ rightBytes.length;
  for (let index = 0; index < Math.max(leftBytes.length, rightBytes.length); index++) {
    difference |= (leftBytes[index] ?? 0) ^ (rightBytes[index] ?? 0);
  }
  return difference === 0;
}

function json(body: Record<string, unknown>, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
