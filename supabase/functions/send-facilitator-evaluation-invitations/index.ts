import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { brandedEmailText, wrapBrandedEmailHtml } from "../_shared/branded-email.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const maxRecipients = 1_000;
const batchSize = 100;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const siteUrl = "https://www.profiainstitute.com/student";

type Recipient = {
  id: string;
  email: string;
  name: string;
};
type InvitationStatus = "pending" | "sent" | "failed" | "uncertain";
type InvitationDelivery = {
  period_id: string;
  student_id: string;
  email: string;
  status: InvitationStatus;
  error: string | null;
  sent_at: string | null;
  updated_at: string;
};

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
    console.error("Unhandled facilitator evaluation invitation error:", errorMessage(error));
    return json(
      { error: "Could not send facilitator evaluation invitations. Check the Edge Function logs." },
      500,
    );
  }
});

async function handleRequest(request: Request) {
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const apiKey = Deno.env.get("RESEND_API_KEY");
  const sender = Deno.env.get("SCHOOL_EMAIL_FROM");
  if (!supabaseUrl || !serviceRoleKey) {
    throw new RequestError("Email delivery is unavailable. Contact the system administrator.", 503);
  }
  if (!apiKey || !sender) {
    throw new RequestError(
      "Email delivery is not configured. Set RESEND_API_KEY and SCHOOL_EMAIL_FROM in Supabase Edge Function secrets.",
      503,
    );
  }

  const accessToken = request.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!accessToken) throw new RequestError("Sign in to send evaluation invitations.", 401);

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
    console.error("Could not verify evaluation invitation permissions:", roleError.message);
    throw new RequestError("Could not verify your email permissions.", 500);
  }
  if (!adminRole) throw new RequestError("Only Super Admins can send evaluation invitations.", 403);

  const body = await readBody(request);
  const periodId = body["periodId"];
  if (typeof periodId !== "string" || !isUuid(periodId)) {
    throw new RequestError("Choose a valid facilitator evaluation period.", 400);
  }
  const { data: period, error: periodError } = await supabase
    .from("facilitator_evaluation_periods")
    .select("id,term_label,status,academic_year:academic_years(name)")
    .eq("id", periodId)
    .maybeSingle();
  if (periodError) {
    console.error("Could not load evaluation period:", periodError.message);
    throw new RequestError("Could not load the facilitator evaluation period.", 500);
  }
  if (!period || period.status !== "open") {
    throw new RequestError("Invitations can only be sent for an open evaluation period.", 409);
  }
  const academicYear = Array.isArray(period.academic_year)
    ? period.academic_year[0]?.name
    : period.academic_year?.name;
  if (!academicYear) throw new RequestError("The evaluation period has no academic year.", 500);

  const recipients = await resolveEligibleRecipients(supabase, periodId);
  if (recipients.length > maxRecipients) {
    throw new RequestError(
      `The eligible audience exceeds the ${maxRecipients}-recipient invitation limit.`,
      413,
    );
  }

  const now = new Date().toISOString();
  if (recipients.length > 0) {
    const pendingRows = recipients.map((recipient) => ({
      period_id: periodId,
      student_id: recipient.id,
      email: recipient.email,
      status: "pending" as const,
      updated_at: now,
    }));
    const { error: seedError } = await supabase
      .from("facilitator_evaluation_invitation_deliveries")
      .upsert(pendingRows, { onConflict: "period_id,student_id", ignoreDuplicates: true });
    if (seedError) {
      console.error("Could not prepare invitation delivery records:", seedError.message);
      throw new RequestError("Could not prepare evaluation invitation delivery.", 500);
    }
  }

  const { data: existingRows, error: deliveryReadError } = recipients.length
    ? await supabase
        .from("facilitator_evaluation_invitation_deliveries")
        .select("period_id,student_id,email,status,error,sent_at,updated_at")
        .eq("period_id", periodId)
        .in(
          "student_id",
          recipients.map((recipient) => recipient.id),
        )
    : { data: [], error: null };
  if (deliveryReadError) {
    console.error("Could not load invitation delivery records:", deliveryReadError.message);
    throw new RequestError("Could not load evaluation invitation delivery status.", 500);
  }

  const deliveries = new Map(
    (existingRows ?? []).map((row) => [row.student_id, row as InvitationDelivery]),
  );
  const due = recipients.filter((recipient) => {
    const status = deliveries.get(recipient.id)?.status;
    return status === "pending" || status === "failed" || !status;
  });
  const sentAt = new Date().toISOString();

  for (let offset = 0; offset < due.length; offset += batchSize) {
    const batch = due.slice(offset, offset + batchSize);
    const emails = batch.map((recipient) =>
      buildEmail(sender, recipient, period.term_label, academicYear),
    );
    const results = await sendProviderBatch(apiKey, emails);
    const updatedAt = new Date().toISOString();
    const rows = batch.map((recipient, index) => ({
      period_id: periodId,
      student_id: recipient.id,
      email: recipient.email,
      status: results[index].status,
      error: results[index].error,
      sent_at: results[index].status === "sent" ? sentAt : null,
      updated_at: updatedAt,
    }));
    const { error: saveError } = await supabase
      .from("facilitator_evaluation_invitation_deliveries")
      .upsert(rows, { onConflict: "period_id,student_id" });
    if (saveError) {
      console.error("Could not save invitation delivery results:", saveError.message);
      throw new RequestError(
        "The email provider responded, but invitation status could not be saved. Check the delivery log before retrying.",
        500,
      );
    }
  }

  const { data: refreshedRows, error: refreshedError } = recipients.length
    ? await supabase
        .from("facilitator_evaluation_invitation_deliveries")
        .select("student_id,status")
        .eq("period_id", periodId)
        .in(
          "student_id",
          recipients.map((recipient) => recipient.id),
        )
    : { data: [], error: null };
  if (refreshedError) {
    console.error("Could not confirm invitation delivery results:", refreshedError.message);
    throw new RequestError("Could not confirm email delivery status.", 500);
  }
  const sentCount = (refreshedRows ?? []).filter((row) => row.status === "sent").length;
  const unresolvedCount = recipients.length - sentCount;
  const completedAt = unresolvedCount === 0 ? new Date().toISOString() : null;
  const invitationError = unresolvedCount
    ? "Some invitations failed or have an uncertain delivery outcome. Retry failed invitations; uncertain deliveries are not resent automatically."
    : null;
  const { error: updateError } = await supabase
    .from("facilitator_evaluation_periods")
    .update({
      invitation_sent_count: sentCount,
      invitation_failed_count: unresolvedCount,
      invitation_sent_at: completedAt,
      invitation_error: invitationError,
    })
    .eq("id", periodId);
  if (updateError) {
    console.error("Could not update invitation summary:", updateError.message);
    throw new RequestError(
      "Invitations were processed, but their summary could not be saved.",
      500,
    );
  }

  return json(
    {
      sent: sentCount,
      failedOrUncertain: unresolvedCount,
      recipientCount: recipients.length,
    },
    200,
  );
}

async function resolveEligibleRecipients(
  supabase: ReturnType<typeof createClient>,
  periodId: string,
): Promise<Recipient[]> {
  const { data, error } = await supabase.rpc("list_facilitator_evaluation_invitation_targets", {
    _period_id: periodId,
  });
  if (error) {
    console.error("Could not load eligible evaluation invitees:", error.message);
    throw new RequestError("Could not load eligible evaluation invitees.", 500);
  }
  const recipients = (data ?? [])
    .map((student) => ({
      id: student.student_id,
      email: student.email?.trim().toLowerCase() ?? "",
      name: [student.first_name, student.middle_name, student.last_name]
        .filter((part) => typeof part === "string" && part.trim())
        .join(" "),
    }))
    .filter((recipient) => emailPattern.test(recipient.email));
  if (recipients.length > maxRecipients) {
    throw new RequestError(
      `The eligible audience exceeds the ${maxRecipients}-recipient invitation limit.`,
      413,
    );
  }
  return [...new Map(recipients.map((recipient) => [recipient.id, recipient])).values()];
}

function buildEmail(sender: string, recipient: Recipient, termLabel: string, academicYear: string) {
  const safeTerm = termLabel.replace(/[\r\n]/g, " ").slice(0, 80);
  const safeYear = academicYear.replace(/[\r\n]/g, " ").slice(0, 40);
  const subject = `Action required: facilitator evaluation for ${safeTerm}, ${safeYear}`;
  const greetingName = recipient.name.trim() || "Student";
  const text = [
    `Dear ${greetingName},`,
    "",
    `Facilitator evaluations are now open for ${safeTerm}, ${safeYear}.`,
    "Please sign in to the Profia Institute student portal and complete an evaluation for each facilitator assigned to your active course units.",
    "Your evaluation is required. Responses are visible only to the Super Admin and staff members explicitly authorized by the Super Admin.",
    "",
    `Open the student portal: ${siteUrl}`,
    "",
    "Kind regards,",
    "Profia Institute Administration",
  ].join("\n");
  const content = brandedEmailText(text);
  return {
    from: sender,
    to: [recipient.email],
    subject,
    text,
    html: wrapBrandedEmailHtml(subject, content),
  };
}

async function sendProviderBatch(apiKey: string, emails: ReturnType<typeof buildEmail>[]) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let response: Response;
    try {
      response = await fetch("https://api.resend.com/emails/batch", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(emails),
        signal: AbortSignal.timeout(25_000),
      });
    } catch (error) {
      const message = `Delivery outcome is unknown: ${errorMessage(error)}`;
      return emails.map(() => ({ status: "uncertain" as const, error: message }));
    }

    if (response.status === 429 && attempt < 2) {
      await response.body?.cancel();
      await new Promise((resolve) => setTimeout(resolve, 1_000 * (attempt + 1)));
      continue;
    }
    const responseText = await response.text().catch(() => "");
    if (!response.ok) {
      const message = `Email provider returned ${response.status}${responseText ? `: ${responseText.slice(0, 500)}` : "."}`;
      return emails.map(() => ({
        status: response.status >= 500 ? ("uncertain" as const) : ("failed" as const),
        error: message,
      }));
    }

    let payload: unknown;
    try {
      payload = JSON.parse(responseText);
    } catch {
      payload = null;
    }
    if (
      typeof payload === "object" &&
      payload !== null &&
      "data" in payload &&
      Array.isArray(payload.data) &&
      payload.data.length === emails.length
    ) {
      return payload.data.map((item) => {
        if (
          typeof item === "object" &&
          item !== null &&
          "id" in item &&
          typeof item.id === "string" &&
          item.id
        ) {
          return { status: "sent" as const, error: null };
        }
        if (
          typeof item === "object" &&
          item !== null &&
          "error" in item &&
          typeof item.error === "object" &&
          item.error !== null
        ) {
          const providerMessage =
            "message" in item.error && typeof item.error.message === "string"
              ? item.error.message
              : "The provider rejected this email.";
          return { status: "failed" as const, error: providerMessage };
        }
        return {
          status: "uncertain" as const,
          error: "The provider returned an incomplete delivery result.",
        };
      });
    }
    return emails.map(() => ({
      status: "uncertain" as const,
      error: "The provider accepted the request but returned an unrecognized result.",
    }));
  }
  return emails.map(() => ({
    status: "failed" as const,
    error: "Rate limit retries were exhausted.",
  }));
}

async function checkStaffMfa(
  supabase: ReturnType<typeof createClient>,
  userId: string,
  accessToken: string,
): Promise<{ allowed: true } | { allowed: false; status: 403 | 500; error: string }> {
  const { data: roles, error: rolesError } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", userId);
  if (rolesError) {
    console.error("Could not verify staff roles for MFA enforcement:", rolesError.message);
    return { allowed: false, status: 500, error: "Could not verify staff security requirements." };
  }
  if (!roles?.some((role) => role.role !== "student")) return { allowed: true };

  const { data, error } = await supabase.auth.getClaims(accessToken);
  if (error) {
    console.error("Could not verify the staff email MFA session:", error.message);
    return { allowed: false, status: 500, error: "Could not verify staff security requirements." };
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
    return { allowed: false, status: 500, error: "Could not verify staff security requirements." };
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

async function readBody(request: Request): Promise<Record<string, unknown>> {
  let value: unknown;
  try {
    value = await request.json();
  } catch {
    throw new RequestError("Request body must be valid JSON.", 400);
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new RequestError("Invalid request body.", 400);
  }
  return value as Record<string, unknown>;
}

function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
