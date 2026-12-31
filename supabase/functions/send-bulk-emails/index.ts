import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const functionVersion = "bulk-email-2026-12-13-v6";
const maxRecipients = 1_000;
const maxCustomRecipients = 100;
const providerBatchSize = 100;
const staffRoleRowLimit = 6_000;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const siteUrl = "https://www.profiainstitute.com";
const logoUrl = `${siteUrl}/images/logo.png`;

type Audience = "students" | "staff" | "custom";
type Recipient = { id: string; email: string; name: string };
type EmailTheme = "school";
type ProviderEmail = {
  from: string;
  to: string[];
  subject: string;
  text: string;
  html: string;
  attachments?: { filename: string; content: string }[];
};
type DeliveryError = { email: string; message: string };
type DeliveryResult = {
  accepted: number;
  failed: number;
  uncertain: number;
  errors: DeliveryError[];
};
type StaffMfaCheck = { allowed: true } | { allowed: false; status: 403 | 500; error: string };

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
    console.error("Unhandled bulk email error:", errorMessage(error));
    return json({ error: "Bulk email processing failed. Check the Edge Function logs." }, 500);
  }
});

async function handleRequest(request: Request) {
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    console.error("Bulk email delivery requires Supabase service credentials.");
    throw new RequestError("Email delivery is unavailable. Contact the system administrator.", 503);
  }

  const accessToken = request.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!accessToken) throw new RequestError("Sign in to manage email communications.", 401);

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
    .maybeSingle();
  if (roleError) {
    console.error("Could not verify bulk email permissions:", roleError.message);
    throw new RequestError("Could not verify your email permissions.", 500);
  }
  if (!adminRole) throw new RequestError("Only Super Admins can send bulk email.", 403);

  const body = await readRequestBody(request);
  const action = body["action"];
  const audienceValue = body["audience"];
  if (action !== "preview" && action !== "send") {
    throw new RequestError("Choose whether to preview or send the campaign.", 400);
  }
  if (audienceValue !== "students" && audienceValue !== "staff" && audienceValue !== "custom") {
    throw new RequestError("Choose students, staff, or custom email addresses.", 400);
  }

  const audience: Audience = audienceValue;
  const customEmails = audience === "custom" ? parseCustomEmails(body["emails"]) : [];
  const resolved = await resolveRecipients(supabase, audience, customEmails);
  const recipients = resolved.recipients;

  if (action === "preview") {
    return json(
      { recipientCount: recipients.length, recipients, skippedCount: resolved.skippedCount },
      200,
    );
  }

  const selectedIds = parseSelectedRecipientIds(body["recipientIds"]);
  const currentRecipients = new Map(recipients.map((recipient) => [recipient.id, recipient]));
  const unavailableIds = selectedIds.filter((id) => !currentRecipients.has(id));
  if (unavailableIds.length > 0) {
    throw new RequestError(
      "One or more selected recipients are no longer eligible. Preview the audience again.",
      409,
    );
  }
  const selectedRecipients = selectedIds.flatMap((id) => {
    const recipient = currentRecipients.get(id);
    return recipient ? [recipient] : [];
  });
  if (selectedRecipients.length === 0) {
    throw new RequestError("Select at least one recipient before sending.", 400);
  }
  if (selectedRecipients.length > maxRecipients) {
    throw new RequestError(
      `The selected recipients exceed the ${maxRecipients}-recipient campaign limit.`,
      413,
    );
  }
  if (
    typeof body["expectedRecipientCount"] !== "number" ||
    body["expectedRecipientCount"] !== selectedRecipients.length
  ) {
    throw new RequestError(
      "The selected recipient count changed. Review the recipients and preview again.",
      409,
    );
  }

  const themeValue = body["theme"] ?? "school";
  if (themeValue !== "school") {
    throw new RequestError("Choose a supported email theme.", 400);
  }
  const theme: EmailTheme = themeValue;
  const subject = typeof body["subject"] === "string" ? body["subject"].trim() : "";
  const message = typeof body["message"] === "string" ? body["message"] : "";
  const attachments = parseAttachments(body["attachments"]);
  validateCampaignContent(subject, message, selectedRecipients);

  const apiKey = Deno.env.get("RESEND_API_KEY");
  const sender = Deno.env.get("SCHOOL_EMAIL_FROM");
  if (!apiKey || !sender) {
    console.error("Bulk email requires RESEND_API_KEY and SCHOOL_EMAIL_FROM.");
    throw new RequestError(
      "Email delivery is not configured. Set RESEND_API_KEY and SCHOOL_EMAIL_FROM in Supabase Edge Function secrets.",
      503,
    );
  }

  await enforceHourlyLimit(supabase, authData.user.id, selectedRecipients.length);
  const auditId = await createCampaignAudit(
    supabase,
    authData.user.id,
    audience,
    subject,
    selectedRecipients.length,
    message,
  );
  const delivery = await deliverCampaign(
    apiKey,
    sender,
    subject,
    message,
    selectedRecipients,
    theme,
    attachments,
  );
  const auditWarning = await completeCampaignAudit(
    supabase,
    auditId,
    audience,
    subject,
    selectedRecipients.length,
    delivery,
    message,
  );

  return json(
    {
      sent: delivery.accepted,
      failed: delivery.failed,
      uncertain: delivery.uncertain,
      skipped: resolved.skippedCount,
      excluded: recipients.length - selectedRecipients.length,
      errors: delivery.errors.slice(0, 20),
      auditWarning,
    },
    200,
  );
}

async function readRequestBody(request: Request): Promise<Record<string, unknown>> {
  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    throw new RequestError("Request body must be valid JSON.", 400);
  }
  if (!isRecord(parsed)) throw new RequestError("Invalid request body.", 400);
  return parsed;
}

async function resolveRecipients(
  supabase: ReturnType<typeof createClient>,
  audience: Audience,
  customEmails: string[],
): Promise<{ recipients: Recipient[]; skippedCount: number }> {
  if (audience === "custom") {
    const recipients = uniqueRecipients(
      customEmails.map((email) => ({ id: email, email, name: "" })),
    );
    return { recipients, skippedCount: customEmails.length - recipients.length };
  }
  if (audience === "students") return resolveStudentRecipients(supabase);
  return resolveStaffRecipients(supabase);
}

async function resolveStudentRecipients(
  supabase: ReturnType<typeof createClient>,
): Promise<{ recipients: Recipient[]; skippedCount: number }> {
  const students: {
    id: string;
    email: string | null;
    first_name: string;
    middle_name: string | null;
    last_name: string;
  }[] = [];

  for (let offset = 0; ; offset += 500) {
    const { data, error } = await supabase
      .from("students")
      .select("id,email,first_name,middle_name,last_name")
      .eq("status", "active")
      .order("id")
      .range(offset, offset + 499);
    if (error) {
      console.error("Could not load active students for bulk email:", error.message);
      throw new RequestError(`Could not load active students: ${error.message}`, 500);
    }

    students.push(...(data ?? []));
    if (students.length > maxRecipients) {
      throw new RequestError(
        `The selected audience exceeds the ${maxRecipients}-recipient campaign limit.`,
        413,
      );
    }
    if ((data?.length ?? 0) < 500) break;
  }

  const eligible = students.flatMap((student) => {
    const email = student.email?.trim() ?? "";
    if (!isEmail(email)) return [];
    return [
      {
        id: student.id,
        email,
        name: [student.first_name, student.middle_name, student.last_name]
          .filter(Boolean)
          .join(" "),
      },
    ];
  });
  const recipients = uniqueRecipients(eligible);
  if (recipients.length > maxRecipients) {
    throw new RequestError(
      `The selected audience exceeds the ${maxRecipients}-recipient campaign limit.`,
      413,
    );
  }
  return { recipients, skippedCount: students.length - recipients.length };
}

async function resolveStaffRecipients(
  supabase: ReturnType<typeof createClient>,
): Promise<{ recipients: Recipient[]; skippedCount: number }> {
  const staffIds = new Set<string>();

  for (let offset = 0; ; offset += 500) {
    if (offset >= staffRoleRowLimit) {
      throw new RequestError("The staff account list is too large to load safely.", 413);
    }
    const { data, error } = await supabase
      .from("user_roles")
      .select("user_id,role")
      .neq("role", "student")
      .order("user_id")
      .order("role")
      .range(offset, offset + 499);
    if (error) {
      console.error("Could not load staff role records:", error.message);
      throw new RequestError(`Could not load staff accounts: ${error.message}`, 500);
    }

    for (const row of data ?? []) staffIds.add(row.user_id);
    if (staffIds.size > maxRecipients) {
      throw new RequestError(
        `The selected audience exceeds the ${maxRecipients}-recipient campaign limit.`,
        413,
      );
    }
    if ((data?.length ?? 0) < 500) break;
  }

  const ids = [...staffIds];
  const profileNames = await loadStaffProfileNames(supabase, ids);
  const users: Recipient[] = [];

  for (let offset = 0; offset < ids.length; offset += 20) {
    const batch = ids.slice(offset, offset + 20);
    const results = await Promise.all(
      batch.map(async (id) => {
        try {
          return { id, ...(await supabase.auth.admin.getUserById(id)) };
        } catch (error) {
          return { id, data: { user: null }, error: toAuthError(error) };
        }
      }),
    );
    const lookupError = results.find(
      (result) => result.error && result.error.status !== 404,
    )?.error;
    if (lookupError) {
      console.error("Could not resolve staff accounts:", lookupError.message);
      throw new RequestError(`Could not load staff accounts: ${lookupError.message}`, 500);
    }

    for (const result of results) {
      if (result.error) continue;
      const user = result.data.user;
      if (!user || !user.email_confirmed_at || isBanned(user.banned_until)) continue;
      const email = user.email?.trim() ?? "";
      if (!isEmail(email)) continue;
      users.push({
        id: user.id,
        email,
        name: profileNames.get(user.id) || readMetadataName(user.user_metadata),
      });
    }
  }

  const recipients = uniqueRecipients(users);
  if (recipients.length > maxRecipients) {
    throw new RequestError(
      `The selected audience exceeds the ${maxRecipients}-recipient campaign limit.`,
      413,
    );
  }
  return { recipients, skippedCount: ids.length - recipients.length };
}

async function loadStaffProfileNames(
  supabase: ReturnType<typeof createClient>,
  ids: string[],
): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for (let offset = 0; offset < ids.length; offset += 100) {
    const { data, error } = await supabase
      .from("profiles")
      .select("id,full_name")
      .in("id", ids.slice(offset, offset + 100));
    if (error) {
      console.warn("Could not load staff profile names; using account metadata:", error.message);
      return names;
    }
    for (const profile of data ?? []) {
      if (profile.full_name?.trim()) names.set(profile.id, profile.full_name.trim());
    }
  }
  return names;
}

async function enforceHourlyLimit(
  supabase: ReturnType<typeof createClient>,
  actorId: string,
  recipientCount: number,
) {
  const { data, error } = await supabase
    .from("audit_logs")
    .select("details")
    .eq("actor_id", actorId)
    .eq("action", "bulk_email_campaign")
    .gte("created_at", new Date(Date.now() - 60 * 60 * 1000).toISOString())
    .limit(100);
  if (error) {
    console.error("Could not check the bulk email limit:", error.message);
    throw new RequestError(`Could not check the email sending limit: ${error.message}`, 500);
  }

  const recentCount = (data ?? []).reduce(
    (total, entry) => total + readRecipientCount(entry.details),
    0,
  );
  if ((data?.length ?? 0) >= 100 || recentCount + recipientCount > maxRecipients) {
    throw new RequestError(
      `The hourly bulk email limit is ${maxRecipients} recipients. Try again later.`,
      429,
    );
  }
}

async function createCampaignAudit(
  supabase: ReturnType<typeof createClient>,
  actorId: string,
  audience: Audience,
  subject: string,
  recipientCount: number,
  message: string,
) {
  const { data, error } = await supabase
    .from("audit_logs")
    .insert({
      actor_id: actorId,
      action: "bulk_email_campaign",
      entity: "communications",
      details: {
        audience,
        recipient_count: recipientCount,
        sent_count: 0,
        failed_count: 0,
        uncertain_count: 0,
        subject,
        message,
        status: "pending",
      },
    })
    .select("id")
    .single();
  if (error || !data) {
    console.error("Could not record bulk email campaign:", error?.message);
    throw new RequestError(
      `Could not record this email campaign${error?.message ? `: ${error.message}` : "."}`,
      500,
    );
  }
  return data.id;
}

async function deliverCampaign(
  apiKey: string,
  sender: string,
  subject: string,
  message: string,
  recipients: Recipient[],
  theme: EmailTheme,
  attachments: { filename: string; content: string }[],
): Promise<DeliveryResult> {
  const result: DeliveryResult = { accepted: 0, failed: 0, uncertain: 0, errors: [] };

  for (let offset = 0; offset < recipients.length; offset += providerBatchSize) {
    const batch = recipients.slice(offset, offset + providerBatchSize);
    const emails: ProviderEmail[] = batch.map((recipient) => {
      const name = recipient.name || "there";
      const personalizedSubject = renderTemplate(subject, name).trim();
      const personalizedMessage = renderTemplate(message, name);
      return {
        from: sender,
        to: [recipient.email],
        subject: personalizedSubject,
        text: personalizedMessage,
        html: wrapBrandedEmailHtml(
          personalizedSubject,
          brandedEmailText(personalizedMessage),
          theme,
        ),
        ...(attachments.length ? { attachments } : {}),
      };
    });

    const batchResult = await sendProviderBatch(apiKey, emails);
    result.accepted += batchResult.accepted;
    result.failed += batchResult.failed;
    result.uncertain += batchResult.uncertain;
    result.errors.push(...batchResult.errors);
  }

  return result;
}

async function sendProviderBatch(apiKey: string, emails: ProviderEmail[]): Promise<DeliveryResult> {
  const result: DeliveryResult = { accepted: 0, failed: 0, uncertain: 0, errors: [] };

  for (let attempt = 0; attempt < 3; attempt += 1) {
    let response: Response;
    try {
      response = await fetch("https://api.resend.com/emails/batch", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(emails),
        signal: AbortSignal.timeout(25_000),
      });
    } catch (error) {
      const message = `Delivery outcome is unknown: ${errorMessage(error)}`;
      console.error("Resend request failed before a response was received:", message);
      result.uncertain = emails.length;
      result.errors.push(
        ...emails.map((email) => ({
          email: email.to[0] ?? "",
          message,
        })),
      );
      return result;
    }

    if (response.status === 429 && attempt < 2) {
      const retryDelay = getRetryDelay(response.headers.get("retry-after"), attempt);
      await response.body?.cancel();
      await sleep(retryDelay);
      continue;
    }

    const responseText = await response.text().catch(() => "");
    if (!response.ok) {
      const providerMessage = extractProviderError(responseText);
      const message = `Resend rejected the batch (${response.status}): ${providerMessage}`;
      console.error(message);
      if (response.status >= 500) {
        result.uncertain = emails.length;
      } else {
        result.failed = emails.length;
      }
      result.errors.push(
        ...emails.map((email) => ({
          email: email.to[0] ?? "",
          message,
        })),
      );
      return result;
    }

    let payload: unknown;
    try {
      payload = JSON.parse(responseText);
    } catch {
      payload = null;
    }
    const delivery = readProviderBatchResult(payload, emails);
    if (delivery) return delivery;

    const message =
      "Resend accepted the request but returned an unrecognized result; delivery status is uncertain.";
    console.error(message);
    result.uncertain = emails.length;
    result.errors.push(
      ...emails.map((email) => ({
        email: email.to[0] ?? "",
        message,
      })),
    );
    return result;
  }

  return result;
}

function readProviderBatchResult(payload: unknown, emails: ProviderEmail[]): DeliveryResult | null {
  if (!isRecord(payload) || !Array.isArray(payload["data"])) return null;
  const data = payload["data"];
  if (data.length !== emails.length) return null;

  const result: DeliveryResult = { accepted: 0, failed: 0, uncertain: 0, errors: [] };
  data.forEach((item, index) => {
    if (isRecord(item) && typeof item["id"] === "string" && item["id"]) {
      result.accepted += 1;
    } else if (isRecord(item) && isRecord(item["error"])) {
      result.failed += 1;
      result.errors.push({
        email: emails[index]?.to[0] ?? "",
        message: readErrorMessage(item["error"]),
      });
    } else {
      result.uncertain += 1;
      result.errors.push({
        email: emails[index]?.to[0] ?? "",
        message: "Resend returned an incomplete result; delivery status is uncertain.",
      });
    }
  });
  return result;
}

async function completeCampaignAudit(
  supabase: ReturnType<typeof createClient>,
  auditId: string,
  audience: Audience,
  subject: string,
  recipientCount: number,
  delivery: DeliveryResult,
  message: string,
) {
  const status =
    delivery.uncertain > 0
      ? "uncertain"
      : delivery.failed > 0
        ? delivery.accepted > 0
          ? "partial"
          : "failed"
        : "sent";
  const { error } = await supabase
    .from("audit_logs")
    .update({
      details: {
        audience,
        recipient_count: recipientCount,
        sent_count: delivery.accepted,
        failed_count: delivery.failed,
        uncertain_count: delivery.uncertain,
        subject,
        message,
        status,
      },
    })
    .eq("id", auditId);
  if (error) console.error("Could not record bulk email campaign result:", error.message);
  return Boolean(error);
}

async function checkStaffMfa(
  supabase: ReturnType<typeof createClient>,
  userId: string,
  accessToken: string,
): Promise<StaffMfaCheck> {
  const { data: roles, error: rolesError } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", userId);
  if (rolesError) {
    console.error("Could not verify staff roles for MFA enforcement:", rolesError.message);
    return {
      allowed: false,
      status: 500,
      error: "Could not verify staff security requirements.",
    };
  }
  if (!roles?.some((role) => role.role !== "student")) return { allowed: true };

  const { data, error } = await supabase.auth.getClaims(accessToken);
  if (error) {
    console.error("Could not verify the staff email MFA session:", error.message);
    return {
      allowed: false,
      status: 500,
      error: "Could not verify staff security requirements.",
    };
  }
  const sessionId = data.claims?.session_id;
  if (typeof sessionId !== "string" || !sessionId) {
    return {
      allowed: false,
      status: 403,
      error: "Staff accounts must complete multi-factor authentication before continuing.",
    };
  }

  const { data: verifiedSession, error: sessionError } = await supabase
    .from("staff_email_mfa_sessions")
    .select("verified_until")
    .eq("user_id", userId)
    .eq("session_id", sessionId)
    .gt("verified_until", new Date().toISOString())
    .maybeSingle();
  if (sessionError) {
    console.error("Could not verify the staff email MFA record:", sessionError.message);
    return {
      allowed: false,
      status: 500,
      error: "Could not verify staff security requirements.",
    };
  }
  if (!verifiedSession) {
    return {
      allowed: false,
      status: 403,
      error: "Staff accounts must complete email verification before continuing.",
    };
  }
  return { allowed: true };
}

function validateCampaignContent(subject: string, message: string, recipients: Recipient[]) {
  if (!subject || subject.length > 200 || /[\r\n]/.test(subject)) {
    throw new RequestError("Enter an email subject of 1–200 characters without line breaks.", 400);
  }
  if (!message.trim() || message.length > 10_000) {
    throw new RequestError("Enter an email message of 1–10,000 characters.", 400);
  }
  if (
    recipients.some((recipient) => {
      const name = recipient.name || "there";
      return (
        renderTemplate(subject, name).trim().length > 200 ||
        renderTemplate(message, name).length > 10_000
      );
    })
  ) {
    throw new RequestError("The personalized subject or message exceeds its length limit.", 400);
  }
}

function parseCustomEmails(input: unknown): string[] {
  if (!Array.isArray(input) || input.length < 1 || input.length > maxCustomRecipients) {
    throw new RequestError(`Enter between 1 and ${maxCustomRecipients} email addresses.`, 400);
  }
  const emails: string[] = [];
  for (const candidate of input) {
    if (
      typeof candidate !== "string" ||
      candidate.length > 254 ||
      !isEmail(candidate.trim()) ||
      /[\r\n\0]/.test(candidate)
    ) {
      throw new RequestError("Each custom recipient must be a valid email address.", 400);
    }
    emails.push(candidate.trim().toLowerCase());
  }
  return emails;
}

function parseSelectedRecipientIds(input: unknown) {
  if (!Array.isArray(input) || input.length < 1 || input.length > maxRecipients) {
    throw new RequestError(`Select between 1 and ${maxRecipients} recipients before sending.`, 400);
  }
  const ids: string[] = [];
  for (const candidate of input) {
    if (
      typeof candidate !== "string" ||
      !candidate.trim() ||
      candidate.length > 254 ||
      /[\r\n\0]/.test(candidate)
    ) {
      throw new RequestError("The selected recipient list is invalid. Preview it again.", 400);
    }
    ids.push(candidate);
  }
  if (new Set(ids).size !== ids.length) {
    throw new RequestError("The selected recipient list contains duplicates.", 400);
  }
  return ids;
}

function uniqueRecipients(recipients: Recipient[]) {
  const unique = new Map<string, Recipient>();
  for (const recipient of recipients) {
    const key = recipient.email.toLowerCase();
    if (!unique.has(key)) unique.set(key, recipient);
  }
  return [...unique.values()];
}

function isEmail(value: string) {
  return value.length <= 254 && emailPattern.test(value);
}

function isBanned(bannedUntil: string | null | undefined) {
  return Boolean(bannedUntil && new Date(bannedUntil).getTime() > Date.now());
}

function readMetadataName(value: unknown) {
  if (!isRecord(value)) return "";
  return typeof value["full_name"] === "string" ? value["full_name"].trim() : "";
}

function renderTemplate(template: string, name: string) {
  const safeName = name.replace(/[\r\n\0]/g, " ").slice(0, 100);
  return template.replace(/\{(recipient_name|student_name)\}/g, () => safeName);
}

function readRecipientCount(value: unknown) {
  if (!isRecord(value)) return 0;
  const count = value["recipient_count"];
  return typeof count === "number" && Number.isFinite(count) && count > 0 ? count : 0;
}

function getRetryDelay(retryAfter: string | null, attempt: number) {
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds)) return Math.min(Math.max(seconds * 1_000, 250), 10_000);
    const timestamp = Date.parse(retryAfter);
    if (Number.isFinite(timestamp)) return Math.min(Math.max(timestamp - Date.now(), 250), 10_000);
  }
  return 500 * (attempt + 1);
}

function extractProviderError(responseText: string) {
  try {
    const body: unknown = JSON.parse(responseText);
    if (isRecord(body)) {
      if (typeof body["message"] === "string") return body["message"].slice(0, 300);
      if (typeof body["name"] === "string") return body["name"].slice(0, 300);
    }
  } catch {
    if (responseText.trim()) return responseText.trim().slice(0, 300);
  }
  return "The email provider did not accept the request.";
}

function readErrorMessage(error: Record<string, unknown>) {
  if (typeof error["message"] === "string") return error["message"].slice(0, 300);
  if (typeof error["name"] === "string") return error["name"].slice(0, 300);
  return "The email provider rejected this recipient.";
}

function toAuthError(error: unknown) {
  return {
    message: errorMessage(error),
    status: isRecord(error) && typeof error["status"] === "number" ? error["status"] : undefined,
  };
}

function sleep(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function brandedEmailText(message: string) {
  const content = escapeEmailHtml(message).replace(/\r\n|\r|\n/g, "<br>");
  return `<p style="margin:0;font-size:16px;line-height:1.7;color:#282525">${content}</p>`;
}

function wrapBrandedEmailHtml(subject: string, contentHtml: string, theme: EmailTheme = "school") {
  const safeSubject = escapeEmailHtml(subject);
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <meta name="x-apple-disable-message-reformatting">
    <title>${safeSubject}</title>
  </head>
  <body style="margin:0;padding:0;background:#f6f3ee;font-family:Arial,Helvetica,sans-serif;color:#282525">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${safeSubject}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f6f3ee;padding:32px 12px">
      <tr><td align="center">
        <table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%;background:#fff;border:1px solid #e8e1dc;border-radius:12px;overflow:hidden">
          <tr><td align="center" style="padding:24px 24px 18px;border-bottom:4px solid #e56b32">
            <a href="${siteUrl}" style="text-decoration:none"><img src="${logoUrl}" width="150" alt="Profia Institute" style="display:block;width:150px;height:auto;border:0"></a>
            <p style="margin:10px 0 0;color:#680915;font-size:11px;line-height:16px;font-weight:700;letter-spacing:1.5px">INSTITUTE OF PROFESSIONALS · HOMA BAY</p>
          </td></tr>
          <tr><td style="padding:32px 32px 36px">
            <h1 style="margin:0 0 20px;color:#680915;font-size:24px;line-height:1.3">${safeSubject}</h1>
            ${contentHtml}
          </td></tr>
          <tr><td align="center" style="padding:18px 24px;background:#680915;color:#fff;font-size:12px;line-height:1.6">
            Profia Institute · Homa Bay, Kenya<br><a href="${siteUrl}" style="color:#fff">www.profiainstitute.com</a>
          </td></tr>
        </table>
      </td></tr>
    </table>
  </body>
</html>`;
}

function escapeEmailHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseAttachments(input: unknown) {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input) || input.length > 5) {
    throw new RequestError("Attach no more than 5 documents.", 400);
  }
  let totalBytes = 0;
  const attachments: { filename: string; content: string }[] = [];
  for (const candidate of input) {
    if (!isRecord(candidate)) throw new RequestError("Invalid email attachment.", 400);
    const filename =
      typeof candidate["filename"] === "string" ? candidate["filename"].trim().slice(0, 255) : "";
    const content = typeof candidate["content"] === "string" ? candidate["content"].trim() : "";
    if (!filename || !content) throw new RequestError("Invalid email attachment.", 400);
    if (!/^[^<>:"/\\\\|?*\x00-\x1F]+$/.test(filename)) {
      throw new RequestError("Attachment filename contains unsupported characters.", 400);
    }
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(content)) {
      throw new RequestError("Attachment content must use base64 encoding.", 400);
    }
    const bytes = Math.floor((content.length * 3) / 4);
    totalBytes += bytes;
    if (totalBytes > 15 * 1024 * 1024) {
      throw new RequestError("Attachments must total no more than 15 MB.", 400);
    }
    attachments.push({ filename, content });
  }
  return attachments;
}

function json(body: unknown, status: number) {
  const versionedBody = {
    ...(isRecord(body) ? body : { result: body }),
    functionVersion,
  };
  return new Response(JSON.stringify(versionedBody), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
