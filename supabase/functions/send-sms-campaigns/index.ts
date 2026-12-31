import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { checkStaffMfa } from "../_shared/staff-mfa.ts";
import {
  hashMobileSasaPhone,
  MobileSasaSendError,
  normalizeMobileSasaPhone,
  sendMobileSasaPersonalized,
} from "../_shared/mobilesasa.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const functionVersion = "sms-campaign-2027-01-v1";
const maxRecipients = 1_000;

type Audience = "students" | "staff" | "custom";
type RegisteredAudience = Exclude<Audience, "custom">;
type Recipient = { id: string; phone: string; name: string };

class RequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);

  try {
    return await handleRequest(request);
  } catch (error) {
    if (error instanceof RequestError) return json({ error: error.message }, error.status);
    console.error("Unhandled SMS campaign error:", errorMessage(error));
    return json({ error: "SMS campaign processing failed. Check the Edge Function logs." }, 500);
  }
});

async function handleRequest(request: Request) {
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    throw new RequestError("SMS delivery is unavailable. Contact the system administrator.", 503);
  }
  const accessToken = request.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!accessToken) throw new RequestError("Sign in to manage SMS communications.", 401);

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: authData, error: authError } = await supabase.auth.getUser(accessToken);
  if (authError || !authData.user) {
    throw new RequestError("Your session is invalid or expired. Sign in again.", 401);
  }
  const mfa = await checkStaffMfa(supabase, authData.user.id, accessToken);
  if (!mfa.allowed) throw new RequestError(mfa.error, mfa.status);
  const { data: adminRole, error: roleError } = await supabase
    .from("user_roles")
    .select("user_id")
    .eq("user_id", authData.user.id)
    .in("role", ["super_admin", "system_owner"])
    .limit(1)
    .maybeSingle();
  if (roleError) {
    console.error("Could not verify SMS campaign permissions:", roleError.message);
    throw new RequestError("Could not verify your SMS campaign permissions.", 500);
  }
  if (!adminRole) throw new RequestError("Only Super Admins can send SMS campaigns.", 403);

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!isRecord(parsed)) throw new Error("not an object");
    body = parsed;
  } catch {
    throw new RequestError("Request body must be a JSON object.", 400);
  }
  const action = body["action"];
  const audienceValue = body["audience"];
  if (action !== "preview" && action !== "send") {
    throw new RequestError("Choose whether to preview or send the campaign.", 400);
  }
  if (
    action === "send" &&
    (!Deno.env.get("MOBILESASA_API_TOKEN") || !Deno.env.get("MOBILESASA_SENDER_ID"))
  ) {
    throw new RequestError(
      "SMS delivery is not configured. Set MOBILESASA_API_TOKEN and MOBILESASA_SENDER_ID in Supabase Edge Function secrets.",
      503,
    );
  }
  if (audienceValue !== "students" && audienceValue !== "staff" && audienceValue !== "custom") {
    throw new RequestError("Choose students, staff, or custom numbers.", 400);
  }
  const audience = audienceValue;
  if (action === "send" && audience === "custom" && body["consentConfirmed"] !== true) {
    throw new RequestError(
      "Confirm that each selected custom recipient consented to SMS and has not opted out.",
      400,
    );
  }
  const resolved =
    audience === "custom"
      ? await resolveCustomRecipients(body["phoneNumbers"])
      : await resolveRecipients(supabase, audience);
  const recipients = resolved.recipients;
  if (action === "preview") {
    return json(
      {
        functionVersion,
        recipientCount: recipients.length,
        skippedCount: resolved.skippedCount,
        recipients: recipients.map(({ id, name, phone }, index) => ({
          id,
          name: name || `Custom number ${index + 1}`,
          phoneHint: maskPhone(phone),
        })),
      },
      200,
    );
  }

  const recipientIds = parseRecipientIds(body["recipientIds"]);
  const selectedIds = new Set(recipientIds);
  const selected = recipients.filter((recipient) => selectedIds.has(recipient.id));
  if (selected.length !== selectedIds.size) {
    throw new RequestError(
      audience === "custom"
        ? "One or more custom numbers are invalid or changed. Preview the list again."
        : "One or more selected recipients no longer have SMS consent or a valid mobile number. Preview again.",
      409,
    );
  }
  if (
    typeof body["expectedRecipientCount"] !== "number" ||
    body["expectedRecipientCount"] !== selected.length
  ) {
    throw new RequestError("The selected recipient count changed. Preview again.", 409);
  }
  const message = typeof body["message"] === "string" ? body["message"].trim() : "";
  if (!message || message.length > 5_000) {
    throw new RequestError("Enter an SMS message of 1–5,000 characters.", 400);
  }
  const personalized = selected.map((recipient) => ({
    recipient,
    message: renderMessage(message, recipient.name || "there"),
  }));
  if (personalized.some((entry) => entry.message.length > 5_000)) {
    throw new RequestError("A personalized SMS exceeds the 5,000-character limit.", 400);
  }

  await enforceHourlyLimit(supabase, authData.user.id, personalized.length);
  const audit = await createCampaignAudit(
    supabase,
    authData.user.id,
    audience,
    personalized.length,
    message,
  );
  const trackingIds = personalized.map(() => crypto.randomUUID());
  const logRows = await Promise.all(
    personalized.map(async ({ recipient }, index) => ({
      tracking_id: trackingIds[index],
      recipient_hash: await hashMobileSasaPhone(recipient.phone),
      category: "bulk_campaign",
    })),
  );
  const { error: logError } = await supabase.from("sms_delivery_logs").insert(logRows);
  if (logError) {
    await completeCampaignAudit(
      supabase,
      audit,
      audience,
      personalized.length,
      0,
      "failed",
      message.length,
      message,
    );
    console.error("Could not record SMS campaign recipients:", logError.message);
    throw new RequestError("Could not record the SMS campaign before sending.", 500);
  }

  let bulkId: string;
  try {
    const result = await sendMobileSasaPersonalized(
      personalized.map(({ recipient, message: personalizedMessage }) => ({
        phone: normalizeMobileSasaPhone(recipient.phone),
        message: personalizedMessage,
      })),
      Deno.env.get("MOBILESASA_DLR_CALLBACK_URL") ?? undefined,
    );
    bulkId = result.bulkId;
  } catch (error) {
    const uncertain = error instanceof MobileSasaSendError && error.uncertain;
    const senderConfigurationError =
      error instanceof Error && error.message.startsWith("MOBILESASA_SENDER_ID");
    await supabase
      .from("sms_delivery_logs")
      .update({ status: uncertain ? "uncertain" : "failed" })
      .in("tracking_id", trackingIds);
    await completeCampaignAudit(
      supabase,
      audit,
      audience,
      personalized.length,
      0,
      uncertain ? "uncertain" : "failed",
      message.length,
      message,
    );
    console.error("Mobile Sasa campaign send failed:", errorMessage(error).slice(0, 300));
    throw new RequestError(
      uncertain
        ? "SMS delivery status is uncertain. Check Mobile Sasa delivery reports before retrying."
        : senderConfigurationError
          ? error.message
          : "Mobile Sasa rejected this campaign. Check the sender ID, recipient format, and account approval for these numbers.",
      senderConfigurationError ? 503 : 502,
    );
  }

  const { error: deliveryLogError } = await supabase
    .from("sms_delivery_logs")
    .update({ provider_reference: bulkId })
    .in("tracking_id", trackingIds);
  let reconciliationError = false;
  if (!deliveryLogError) {
    const { error } = await supabase.rpc("reconcile_mobilesasa_delivery_reports", {
      _provider_reference: bulkId,
    });
    if (error) {
      reconciliationError = true;
      console.error("Could not reconcile early SMS delivery reports:", error.message);
    }
  }
  const auditWarning = await completeCampaignAudit(
    supabase,
    audit,
    audience,
    personalized.length,
    personalized.length,
    "queued",
    message.length,
    message,
  );
  if (deliveryLogError) {
    console.error("Could not link SMS campaign delivery reports:", deliveryLogError.message);
  }
  return json(
    {
      functionVersion,
      accepted: personalized.length,
      failed: 0,
      bulkId,
      auditWarning: auditWarning || Boolean(deliveryLogError) || reconciliationError,
    },
    200,
  );
}

async function resolveRecipients(
  supabase: ReturnType<typeof createClient>,
  audience: RegisteredAudience,
): Promise<{ recipients: Recipient[]; skippedCount: number }> {
  if (audience === "students") {
    const [audienceResult, optedInResult] = await Promise.all([
      supabase.from("students").select("id", { count: "exact", head: true }).eq("status", "active"),
      supabase
        .from("students")
        .select("id,first_name,middle_name,last_name,phone")
        .eq("status", "active")
        .eq("sms_notifications_opt_in", true)
        .not("phone", "is", null)
        .order("id")
        .limit(maxRecipients + 1),
    ]);
    if (audienceResult.error || optedInResult.error) {
      const error = audienceResult.error ?? optedInResult.error;
      console.error("Could not load opted-in students for SMS:", error.message);
      throw new RequestError("Could not load opted-in student recipients.", 500);
    }
    const recipients = normalizeRecipients(optedInResult.data ?? [], (student) => ({
      id: student.id,
      phone: student.phone ?? "",
      name: [student.first_name, student.middle_name, student.last_name].filter(Boolean).join(" "),
    }));
    return {
      recipients,
      skippedCount: Math.max(0, (audienceResult.count ?? 0) - recipients.length),
    };
  }

  const { data: roles, error: rolesError } = await supabase
    .from("user_roles")
    .select("user_id")
    .neq("role", "student")
    .order("user_id")
    .limit(6_001);
  if (rolesError) {
    console.error("Could not load staff roles for SMS campaign:", rolesError.message);
    throw new RequestError("Could not load staff recipients.", 500);
  }
  const ids = [...new Set((roles ?? []).map((row) => row.user_id))];
  if (ids.length > 6_000) {
    throw new RequestError(`The staff audience exceeds the ${maxRecipients}-recipient limit.`, 413);
  }
  if (!ids.length) return { recipients: [], skippedCount: 0 };
  const profiles: { id: string; full_name: string | null; phone: string | null }[] = [];
  for (let offset = 0; offset < ids.length; offset += 500) {
    const { data, error: profilesError } = await supabase
      .from("profiles")
      .select("id,full_name,phone")
      .eq("sms_notifications_opt_in", true)
      .in("id", ids.slice(offset, offset + 500))
      .not("phone", "is", null);
    if (profilesError) {
      console.error("Could not load staff SMS preferences:", profilesError.message);
      throw new RequestError("Could not load opted-in staff recipients.", 500);
    }
    profiles.push(...(data ?? []));
  }
  const recipients = normalizeRecipients(profiles, (profile) => ({
    id: profile.id,
    phone: profile.phone ?? "",
    name: profile.full_name?.trim() || "staff member",
  }));
  return { recipients, skippedCount: Math.max(0, ids.length - recipients.length) };
}

function resolveCustomRecipients(input: unknown) {
  const phones = parseCustomPhoneNumbers(input);
  const recipients = phones.map((phone, index) => ({
    id: `custom-${index}`,
    phone,
    name: "",
  }));
  return { recipients, skippedCount: 0 };
}

function parseCustomPhoneNumbers(input: unknown) {
  if (!Array.isArray(input) || input.length < 1 || input.length > maxRecipients) {
    throw new RequestError(`Enter between 1 and ${maxRecipients} custom mobile numbers.`, 400);
  }
  const seen = new Set<string>();
  const phones: string[] = [];
  for (const [index, value] of input.entries()) {
    if (
      typeof value !== "string" ||
      value.length > 50 ||
      !value.trim() ||
      !/^[\d+\s().-]+$/.test(value)
    ) {
      throw new RequestError(`Custom number ${index + 1} is invalid.`, 400);
    }
    let phone: string;
    try {
      phone = normalizeMobileSasaPhone(value);
    } catch {
      throw new RequestError(
        `Custom number ${index + 1} is not a valid Kenyan mobile number.`,
        400,
      );
    }
    if (seen.has(phone)) {
      throw new RequestError(
        `Custom number ${index + 1} duplicates another number in the list.`,
        400,
      );
    }
    seen.add(phone);
    phones.push(phone);
  }
  return phones;
}

function normalizeRecipients<T extends { id: string; phone: string | null }>(
  rows: T[],
  toRecipient: (row: T) => Recipient,
) {
  if (rows.length > maxRecipients) {
    throw new RequestError(`The audience exceeds the ${maxRecipients}-recipient limit.`, 413);
  }
  const seen = new Set<string>();
  const recipients: Recipient[] = [];
  for (const row of rows) {
    try {
      const recipient = toRecipient(row);
      recipient.phone = normalizeMobileSasaPhone(recipient.phone);
      if (!seen.has(recipient.phone)) {
        seen.add(recipient.phone);
        recipients.push(recipient);
      }
    } catch {
      continue;
    }
  }
  return recipients;
}

async function enforceHourlyLimit(
  supabase: ReturnType<typeof createClient>,
  actorId: string,
  count: number,
) {
  const { data, error } = await supabase
    .from("audit_logs")
    .select("details")
    .eq("actor_id", actorId)
    .eq("action", "bulk_sms_campaign")
    .gte("created_at", new Date(Date.now() - 60 * 60 * 1000).toISOString())
    .limit(100);
  if (error) {
    console.error("Could not check the SMS campaign limit:", error.message);
    throw new RequestError("Could not check the SMS sending limit.", 500);
  }
  const sentOrQueued = (data ?? []).reduce((total, entry) => {
    const details = entry.details;
    if (!isRecord(details) || typeof details["recipient_count"] !== "number") return total;
    return total + details["recipient_count"];
  }, 0);
  if (sentOrQueued + count > maxRecipients || (data?.length ?? 0) >= 100) {
    throw new RequestError(`The hourly SMS campaign limit is ${maxRecipients} recipients.`, 429);
  }
}

async function createCampaignAudit(
  supabase: ReturnType<typeof createClient>,
  actorId: string,
  audience: Audience,
  count: number,
  message: string,
) {
  const { data, error } = await supabase
    .from("audit_logs")
    .insert({
      actor_id: actorId,
      action: "bulk_sms_campaign",
      entity: "communications",
      details: {
        audience,
        recipient_count: count,
        accepted_count: 0,
        status: "pending",
        message_length: message.length,
        message,
        ...(audience === "custom" ? { consent_confirmed: true } : {}),
      },
    })
    .select("id")
    .single();
  if (error || !data) {
    console.error("Could not record SMS campaign:", error?.message);
    throw new RequestError("Could not record this SMS campaign.", 500);
  }
  return data;
}

async function completeCampaignAudit(
  supabase: ReturnType<typeof createClient>,
  audit: { id: string },
  audience: Audience,
  total: number,
  accepted: number,
  status: string,
  messageLength: number,
  message: string,
) {
  const { error } = await supabase
    .from("audit_logs")
    .update({
      details: {
        audience,
        recipient_count: total,
        accepted_count: accepted,
        status,
        message_length: messageLength,
        message,
        ...(audience === "custom" ? { consent_confirmed: true } : {}),
      },
    })
    .eq("id", audit.id);
  if (error) console.error("Could not record SMS campaign outcome:", error.message);
  return Boolean(error);
}

function parseRecipientIds(input: unknown) {
  if (!Array.isArray(input) || input.length < 1 || input.length > maxRecipients) {
    throw new RequestError(`Select between 1 and ${maxRecipients} recipients.`, 400);
  }
  const ids: string[] = [];
  for (const candidate of input) {
    if (typeof candidate !== "string" || !candidate.trim() || candidate.length > 100) {
      throw new RequestError("The selected recipient list is invalid. Preview it again.", 400);
    }
    ids.push(candidate);
  }
  if (new Set(ids).size !== ids.length) {
    throw new RequestError("The recipient list contains duplicates.", 400);
  }
  return ids;
}

function renderMessage(template: string, name: string) {
  return template.replaceAll("{recipient_name}", name);
}

function maskPhone(phone: string) {
  return `+${phone.slice(0, 3)}${"*".repeat(Math.max(4, phone.length - 7))}${phone.slice(-4)}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function json(body: Record<string, unknown>, status: number) {
  return new Response(JSON.stringify({ functionVersion, ...body }), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
