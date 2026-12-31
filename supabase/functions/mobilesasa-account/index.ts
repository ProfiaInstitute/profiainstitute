import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { checkStaffMfa } from "../_shared/staff-mfa.ts";
import { normalizeMobileSasaPhone } from "../_shared/mobilesasa.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const functionVersion = "mobilesasa-account-2026-12-v1";
const apiBaseUrl = "https://api.mobilesasa.com/api/v1";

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
    console.error("Unhandled Mobile Sasa account error:", errorMessage(error));
    return json(
      { error: "Mobile Sasa account processing failed. Check the Edge Function logs." },
      500,
    );
  }
});

async function handleRequest(request: Request) {
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    throw new RequestError("Mobile Sasa account access is unavailable.", 503);
  }
  const accessToken = request.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!accessToken) throw new RequestError("Sign in to manage the Mobile Sasa account.", 401);

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: authData, error: authError } = await supabase.auth.getUser(accessToken);
  if (authError || !authData.user) {
    throw new RequestError("Your session is invalid or expired. Sign in again.", 401);
  }
  const { data: adminRole, error: roleError } = await supabase
    .from("user_roles")
    .select("user_id")
    .eq("user_id", authData.user.id)
    .in("role", ["super_admin", "system_owner"])
    .limit(1)
    .maybeSingle();
  if (roleError) {
    console.error("Could not verify Mobile Sasa account permissions:", roleError.message);
    throw new RequestError("Could not verify your Mobile Sasa account permissions.", 500);
  }
  if (!adminRole)
    throw new RequestError("Only Super Admins can manage the Mobile Sasa account.", 403);
  const mfa = await checkStaffMfa(supabase, authData.user.id, accessToken);
  if (!mfa.allowed) throw new RequestError(mfa.error, mfa.status);

  const parsed: unknown = await request.json().catch(() => null);
  if (!isRecord(parsed)) throw new RequestError("Request body must be a JSON object.", 400);
  const action = parsed["action"];
  const token = Deno.env.get("MOBILESASA_API_TOKEN");
  if (!token) {
    throw new RequestError(
      "Set MOBILESASA_API_TOKEN in Supabase Edge Function secrets to enable Mobile Sasa account access.",
      503,
    );
  }

  if (action === "balance") {
    const payload = await callMobileSasa("/units/balance", token);
    if (!isRecord(payload["data"]) || payload["success"] !== true) {
      throw mobileSasaError(payload, 502);
    }
    const data = payload["data"];
    const balance = {
      smsBalance: data["sms_balance"],
      walletBalance: data["wallet_balance"],
      emailBalance: data["email_balance"],
      internationalBalance: data["intl_balance"],
      accountNumber: typeof data["local_account_no"] === "string" ? data["local_account_no"] : null,
    };
    if (
      !isNonNegativeNumber(balance.smsBalance) ||
      !isNonNegativeNumber(balance.walletBalance) ||
      !isNonNegativeNumber(balance.emailBalance) ||
      !isNonNegativeNumber(balance.internationalBalance)
    ) {
      throw new RequestError("Mobile Sasa returned incomplete account balances.", 502);
    }
    return json({ success: true, balance }, 200);
  }

  if (action !== "stk-push") throw new RequestError("Choose balance or stk-push.", 400);
  const amount = parsed["amount"];
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 1 || amount > 250_000) {
    throw new RequestError("M-Pesa prompt amount must be between KES 1 and KES 250,000.", 400);
  }
  const target = parsed["target"];
  if (target !== "units" && target !== "wallet") {
    throw new RequestError("Choose SMS units or wallet as the top-up destination.", 400);
  }
  if (typeof parsed["phone"] !== "string" || parsed["phone"].length > 50) {
    throw new RequestError("Enter a valid Safaricom M-Pesa phone number.", 400);
  }
  let phone: string;
  try {
    phone = normalizeMobileSasaPhone(parsed["phone"]);
  } catch {
    throw new RequestError("Enter a valid Kenyan M-Pesa mobile number.", 400);
  }

  const audit = await createTopUpAudit(supabase, authData.user.id, amount, target, phone);
  const path = target === "units" ? "/units/stk-push" : "/wallet/stk-push";
  let payload: Record<string, unknown>;
  try {
    payload = await callMobileSasa(path, token, {
      method: "POST",
      body: JSON.stringify({ phone, amount }),
    });
    if (payload["success"] === false) throw mobileSasaError(payload, 502);
    if (payload["success"] !== true) {
      throw new RequestError(
        "Mobile Sasa returned an unclear M-Pesa prompt result. Check the account before retrying.",
        504,
      );
    }
  } catch (error) {
    const uncertain = error instanceof RequestError && error.status === 504;
    await finishTopUpAudit(supabase, audit.id, audit.details, uncertain ? "uncertain" : "failed");
    throw error;
  }

  const auditWarning = await finishTopUpAudit(supabase, audit.id, audit.details, "prompt_sent");
  const message =
    isRecord(payload["data"]) && typeof payload["data"]["message"] === "string"
      ? payload["data"]["message"]
      : "M-Pesa prompt sent. The payer must approve it before the balance is credited.";
  return json({ success: true, message, auditWarning }, 200);
}

async function callMobileSasa(
  path: string,
  token: string,
  init: { method?: string; body?: string } = {},
): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl}${path}`, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init.body ? { "Content-Type": "application/json" } : {}),
      },
      ...(init.body ? { body: init.body } : {}),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new RequestError(
      path.endsWith("/stk-push")
        ? "Mobile Sasa did not confirm whether the M-Pesa prompt was sent. Check the Mobile Sasa account before retrying."
        : "Could not connect to Mobile Sasa to load balances.",
      path.endsWith("/stk-push") ? 504 : 502,
    );
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    const isStkPush = path.endsWith("/stk-push");
    const uncertain = isStkPush && (response.ok || response.status >= 500);
    throw new RequestError(
      uncertain
        ? "Mobile Sasa did not confirm whether the M-Pesa prompt was sent. Check the account before retrying."
        : response.ok
          ? "Mobile Sasa returned an unreadable balance response."
          : `Mobile Sasa returned an unreadable response (${response.status}).`,
      uncertain ? 504 : 502,
    );
  }
  if (!isRecord(payload)) {
    const uncertain = response.ok && path.endsWith("/stk-push");
    throw new RequestError(
      uncertain
        ? "Mobile Sasa may have sent the prompt but returned an invalid response. Check the account before retrying."
        : "Mobile Sasa returned an invalid response.",
      uncertain ? 504 : 502,
    );
  }
  if (!response.ok) {
    if (path.endsWith("/stk-push") && response.status >= 500) {
      throw new RequestError(
        "Mobile Sasa did not confirm whether the M-Pesa prompt was sent. Check the account before retrying.",
        504,
      );
    }
    throw mobileSasaError(payload, response.status);
  }
  return payload;
}

async function createTopUpAudit(
  supabase: ReturnType<typeof createClient>,
  actorId: string,
  amount: number,
  target: "units" | "wallet",
  phone: string,
): Promise<{
  id: string;
  details: { amount_kes: number; destination: "units" | "wallet"; phone_hint: string };
}> {
  const details = {
    amount_kes: amount,
    destination: target,
    phone_hint: `+${phone.slice(0, 3)}${"*".repeat(Math.max(4, phone.length - 7))}${phone.slice(-4)}`,
  };
  const { data, error } = await supabase
    .from("audit_logs")
    .insert({
      actor_id: actorId,
      action: "mobilesasa_stk_push",
      entity: "communications",
      details: { ...details, status: "pending" },
    })
    .select("id")
    .single();
  if (error || !data) {
    console.error("Could not audit Mobile Sasa top-up request:", error?.message);
    throw new RequestError("Could not record the M-Pesa prompt request; no prompt was sent.", 500);
  }
  return { id: data.id, details };
}

async function finishTopUpAudit(
  supabase: ReturnType<typeof createClient>,
  auditId: string,
  details: { amount_kes: number; destination: "units" | "wallet"; phone_hint: string },
  status: string,
) {
  const { error } = await supabase
    .from("audit_logs")
    .update({ details: { ...details, status } })
    .eq("id", auditId);
  if (error) {
    console.error("Could not record Mobile Sasa top-up outcome:", error.message);
    return true;
  }
  return false;
}

function mobileSasaError(payload: Record<string, unknown>, status: number) {
  const message =
    typeof payload["error"] === "string"
      ? payload["error"].slice(0, 250)
      : `Mobile Sasa rejected the request (${status}). Check the API token permissions and account.`;
  return new RequestError(message, status >= 400 && status < 600 ? status : 502);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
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
