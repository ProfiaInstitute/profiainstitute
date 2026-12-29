import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { loadPayHeroCredentials, type PayHeroCredentials } from "../_shared/payhero.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    return json({ error: "Payment verification is not configured." }, 503);
  }

  let callback: unknown;
  try {
    callback = await request.json();
  } catch {
    return json({ error: "Invalid callback JSON." }, 400);
  }
  const reference =
    findValue(callback, ["ExternalReference", "external_reference", "externalReference"]) ??
    findValue(callback, ["CheckoutRequestID", "checkout_request_id"]);
  if (!reference) return json({ error: "Payment reference is missing." }, 400);

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: payment, error: paymentError } = await supabase
    .from("admission_fee_payments")
    .select("id,application_id,reference,amount,status,provider_reference")
    .eq("reference", reference)
    .in("status", ["pending", "confirmed"])
    .maybeSingle();
  if (paymentError) {
    console.error("Could not find admission fee payment:", paymentError.message);
    return json({ error: "Could not find the payment." }, 500);
  }
  if (!payment) return json({ received: true, verified: false }, 200);
  if (!payment.provider_reference) {
    return json({ error: "The payment reference is not ready for verification." }, 409);
  }

  const callbackAmount = findValue(callback, ["Amount", "amount"]);
  if (callbackAmount !== null && Number(callbackAmount) !== Number(payment.amount)) {
    return json({ error: "The callback amount did not match the admission fee." }, 409);
  }

  let credentials: PayHeroCredentials | null;
  try {
    credentials = await loadPayHeroCredentials(supabase);
  } catch (error) {
    console.error("Could not load admission callback settings:", errorMessage(error));
    return json({ error: "Could not load payment verification settings." }, 500);
  }
  if (!credentials) return json({ error: "Payment verification is not configured." }, 503);

  let verificationResponse: Response;
  try {
    verificationResponse = await fetch(
      `https://backend.payhero.co.ke/api/v2/transaction-status?reference=${encodeURIComponent(payment.provider_reference)}`,
      {
        headers: {
          Authorization: `Basic ${btoa(`${credentials.username}:${credentials.password}`)}`,
          "Content-Type": "application/json",
        },
      },
    );
  } catch (error) {
    console.error("Could not verify admission payment:", errorMessage(error));
    return json({ error: "Could not verify payment status with PayHero." }, 502);
  }
  if (!verificationResponse.ok) {
    return json({ error: "PayHero has not confirmed this payment yet." }, 502);
  }

  const verified = await verificationResponse.json().catch(() => null);
  const verifiedReference = findValue(verified, ["reference"]);
  if (verifiedReference !== payment.provider_reference) {
    return json({ error: "The payment reference did not match." }, 409);
  }
  const status = normalizeStatus(findValue(verified, ["status", "Status", "payment_status"]));
  const resultCode = findValue(verified, ["ResultCode", "result_code", "resultCode"]);
  const verifiedAmount = findValue(verified, ["amount", "Amount"]);
  if (verifiedAmount !== null && Number(verifiedAmount) !== Number(payment.amount)) {
    return json({ error: "The verified amount did not match the admission fee." }, 409);
  }
  const mpesaReceiptNumber = findValue(verified, [
    "MpesaReceiptNumber",
    "mpesa_receipt_number",
    "third_party_reference",
    "provider_reference",
  ]);

  if (isSuccessful(status, resultCode)) {
    if (!hasSuccessfulResponse(verified)) {
      return json({ error: "PayHero has not confirmed this payment yet." }, 502);
    }
    const { error: confirmError } = await supabase
      .from("admission_fee_payments")
      .update({
        status: "confirmed",
        paid_at: new Date().toISOString(),
        raw: {
          verified: true,
          verified_status: status,
          payment_type: "admission_fee",
          provider_reference: payment.provider_reference,
          ...(mpesaReceiptNumber ? { mpesa_receipt_number: mpesaReceiptNumber } : {}),
        },
      })
      .eq("id", payment.id)
      .eq("status", "pending");
    if (confirmError) {
      console.error("Could not confirm admission fee:", confirmError.message);
      return json({ error: "The payment was verified, but could not be recorded." }, 500);
    }
    return json({ received: true, verified: true, enrolled: true }, 200);
  }

  if (isFailed(status, resultCode)) {
    const { error: failError } = await supabase
      .from("admission_fee_payments")
      .update({
        status: "failed",
        raw: {
          verified: true,
          verified_status: status,
          payment_type: "admission_fee",
          result_code: resultCode,
        },
      })
      .eq("id", payment.id)
      .eq("status", "pending");
    if (failError) {
      console.error("Could not record failed admission fee:", failError.message);
      return json({ error: "The failed payment status could not be recorded." }, 500);
    }
  }

  return json({ received: true, verified: false }, 200);
});

function findValue(value: unknown, keys: string[]): string | null {
  if (!value || typeof value !== "object") return null;
  for (const [key, item] of Object.entries(value)) {
    if (keys.includes(key) && (typeof item === "string" || typeof item === "number"))
      return String(item);
    const nested = findValue(item, keys);
    if (nested) return nested;
  }
  return null;
}

function normalizeStatus(value: string | null) {
  return (value ?? "").trim().toLowerCase().replaceAll("_", "").replaceAll("-", "");
}

function isSuccessful(status: string, resultCode: string | null) {
  return (
    status === "success" ||
    status === "successful" ||
    status === "completed" ||
    status === "complete" ||
    resultCode === "0"
  );
}

function isFailed(status: string, resultCode: string | null) {
  return (
    status === "failed" ||
    status === "failure" ||
    status === "cancelled" ||
    status === "canceled" ||
    (resultCode !== null && resultCode !== "0")
  );
}

function hasSuccessfulResponse(value: unknown) {
  return Boolean(
    value && typeof value === "object" && ("success" in value ? value.success === true : true),
  );
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Unknown payment verification error.";
}

function json(body: Record<string, unknown>, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
