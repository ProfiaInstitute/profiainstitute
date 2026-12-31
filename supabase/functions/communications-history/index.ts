import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { checkStaffMfa } from "../_shared/staff-mfa.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const functionVersion = "communications-history-2026-12-v1";

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    return json({ error: "Communication history is unavailable." }, 503);
  }
  const accessToken = request.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!accessToken) return json({ error: "Sign in to view communications." }, 401);

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: authData, error: authError } = await supabase.auth.getUser(accessToken);
  if (authError || !authData.user) {
    return json({ error: "Your session is invalid or expired." }, 401);
  }
  const mfa = await checkStaffMfa(supabase, authData.user.id, accessToken);
  if (!mfa.allowed) return json({ error: mfa.error }, mfa.status);
  const { data: role, error: roleError } = await supabase
    .from("user_roles")
    .select("user_id")
    .eq("user_id", authData.user.id)
    .in("role", ["super_admin", "system_owner"])
    .limit(1)
    .maybeSingle();
  if (roleError) return json({ error: "Could not verify communication history access." }, 500);
  if (!role) return json({ error: "Only Super Admins can view communication history." }, 403);

  const actions = [
    "bulk_sms_campaign",
    "bulk_email_campaign",
    "admin_email_send",
    "admin_contact_message_reply",
    "fee_balance_reminder",
  ];
  const { data: auditRows, error: auditError } = await supabase
    .from("audit_logs")
    .select("id,actor_id,action,details,created_at")
    .in("action", actions)
    .order("created_at", { ascending: false })
    .limit(250);
  if (auditError) {
    console.error("Could not load communication history:", auditError.message);
    return json({ error: "Could not load communication history." }, 500);
  }

  const actorIds = [
    ...new Set((auditRows ?? []).map((row) => row.actor_id).filter(Boolean)),
  ] as string[];
  const { data: profiles } = actorIds.length
    ? await supabase.from("profiles").select("id,full_name").in("id", actorIds)
    : { data: [] };
  const actorNames = new Map(
    (profiles ?? []).map((profile) => [profile.id, profile.full_name?.trim() || "Administrator"]),
  );

  const entries = (auditRows ?? []).map((row) => {
    const details = isRecord(row.details) ? row.details : {};
    const channel =
      row.action.includes("sms") || row.action === "fee_balance_reminder" ? "sms" : "email";
    const recipientCount =
      typeof details["recipient_count"] === "number"
        ? details["recipient_count"]
        : typeof details["recipient"] === "string"
          ? 1
          : 0;
    const status =
      typeof details["status"] === "string"
        ? details["status"]
        : typeof details["sent"] === "boolean"
          ? details["sent"]
            ? "sent"
            : "failed"
          : "sent";
    return {
      id: row.id,
      channel,
      action: row.action,
      subject: typeof details["subject"] === "string" ? details["subject"] : null,
      message:
        typeof details["message"] === "string"
          ? details["message"]
          : typeof details["recipient"] === "string"
            ? null
            : null,
      audience: typeof details["audience"] === "string" ? details["audience"] : null,
      recipientCount,
      status,
      sentCount:
        typeof details["sent_count"] === "number"
          ? details["sent_count"]
          : typeof details["accepted_count"] === "number"
            ? details["accepted_count"]
            : recipientCount,
      failedCount: typeof details["failed_count"] === "number" ? details["failed_count"] : 0,
      uncertainCount:
        typeof details["uncertain_count"] === "number" ? details["uncertain_count"] : 0,
      recipient: typeof details["recipient"] === "string" ? details["recipient"] : null,
      actorName: row.actor_id ? (actorNames.get(row.actor_id) ?? "Administrator") : "System",
      createdAt: row.created_at,
    };
  });

  return json({ success: true, entries }, 200);
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function json(body: Record<string, unknown>, status: number) {
  return new Response(JSON.stringify({ functionVersion, ...body }), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
