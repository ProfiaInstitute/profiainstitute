import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  describePayHeroRejection,
  loadPayHeroCredentials,
  normalizeKenyanPhoneForPayHero,
  type PayHeroCredentials,
} from "../_shared/payhero.ts";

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
    console.error("Admission fee payment service is not configured.");
    return json({ error: "Admission fee payments are not configured." }, 503);
  }

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!isRecord(parsed)) return json({ error: "The payment request is invalid." }, 400);
    body = parsed;
  } catch {
    return json({ error: "The payment request is not valid JSON." }, 400);
  }

  const applicationId = typeof body.applicationId === "string" ? body.applicationId.trim() : "";
  const token = typeof body.token === "string" ? body.token.trim() : "";
  const applicationNumber =
    typeof body.applicationNumber === "string" ? body.applicationNumber.trim() : "";
  const contact = typeof body.contact === "string" ? body.contact.trim() : "";
  const payerPhone = normalizeKenyanPhoneForPayHero(
    typeof body.phone === "string" ? body.phone : "",
  );
  const hasApplicationToken = Boolean(applicationId && token);
  const hasApplicationLookup = Boolean(applicationNumber && contact);
  if ((!hasApplicationToken && !hasApplicationLookup) || !payerPhone) {
    return json(
      { error: "Application details and a valid Kenyan M-Pesa number are required." },
      400,
    );
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  let applicationQuery = supabase
    .from("applications")
    .select("id,application_number,first_name,last_name,status,email,phone");
  if (hasApplicationToken) {
    applicationQuery = applicationQuery.eq("id", applicationId).eq("upload_token", token);
  } else {
    applicationQuery = applicationQuery.eq("application_number", applicationNumber);
  }
  const { data: application, error: applicationError } = await applicationQuery.maybeSingle();
  if (applicationError) {
    console.error("Could not verify admission application:", applicationError.message);
    return json({ error: "Could not verify this application. Please retry." }, 500);
  }
  if (!application) return json({ error: "The application details could not be verified." }, 404);
  if (
    hasApplicationLookup &&
    !applicationMatchesContact(application.email, application.phone, contact)
  ) {
    return json({ error: "The application details could not be verified." }, 404);
  }
  if (application.status === "enrolled") {
    return json(
      { success: true, status: "confirmed", message: "Application already enrolled." },
      200,
    );
  }

  const { data: confirmedPayment, error: confirmedError } = await supabase
    .from("admission_fee_payments")
    .select("reference,status")
    .eq("application_id", application.id)
    .eq("status", "confirmed")
    .maybeSingle();
  if (confirmedError) {
    console.error("Could not check confirmed admission fee:", confirmedError.message);
    return json({ error: "Could not check admission fee status." }, 500);
  }
  if (confirmedPayment) {
    return json(
      {
        success: true,
        status: "confirmed",
        reference: confirmedPayment.reference,
        message: "The admission fee is already confirmed.",
      },
      200,
    );
  }

  const { data: pendingPayment, error: pendingError } = await supabase
    .from("admission_fee_payments")
    .select("id,reference,amount,status,provider_reference,provider_checkout_id")
    .eq("application_id", application.id)
    .eq("status", "pending")
    .maybeSingle();
  if (pendingError) {
    console.error("Could not check pending admission fee:", pendingError.message);
    return json({ error: "Could not check admission fee status." }, 500);
  }
  if (pendingPayment) {
    return json(
      {
        success: true,
        status: "pending",
        reference: pendingPayment.reference,
        amount: pendingPayment.amount,
        message: "A KES 1,000 payment is already awaiting confirmation.",
      },
      200,
    );
  }

  const { data: rateLimitAllowed, error: rateLimitError } = await supabase.rpc(
    "claim_admission_payment_attempt",
    {
      _application_id: application.id,
      _phone: payerPhone,
    },
  );
  if (rateLimitError) {
    console.error("Could not check admission payment rate limit:", rateLimitError.message);
    return json({ error: "Could not start the payment request. Please retry." }, 500);
  }
  if (rateLimitAllowed !== true) {
    return json(
      {
        error:
          "Too many payment attempts. Wait before requesting another M-Pesa prompt.",
      },
      429,
    );
  }

  let credentials: PayHeroCredentials | null;
  try {
    credentials = await loadPayHeroCredentials(supabase);
  } catch (error) {
    console.error("Could not load admission fee settings:", errorMessage(error));
    return json({ error: "Could not load payment settings. Please retry." }, 500);
  }
  if (!credentials) {
    return json({ error: "Admission fee payments are not configured." }, 503);
  }

  const reference = `PRF-ADM-${crypto.randomUUID()}`;
  const { data: payment, error: insertError } = await supabase
    .from("admission_fee_payments")
    .insert({
      application_id: application.id,
      reference,
      amount: 1000,
      payer_phone: payerPhone,
      raw: { payment_type: "admission_fee" },
    })
    .select("id,reference,amount")
    .single();
  if (insertError || !payment) {
    console.error("Could not create admission fee payment:", insertError?.message);
    return json({ error: "Could not create the payment request. Please retry." }, 500);
  }

  let gatewayResponse: Response;
  try {
    gatewayResponse = await fetch("https://backend.payhero.co.ke/api/v2/payments", {
      method: "POST",
      headers: {
        Authorization: `Basic ${btoa(`${credentials.username}:${credentials.password}`)}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        amount: 1000,
        phone_number: payerPhone,
        channel_id: credentials.channelId,
        provider: "m-pesa",
        external_reference: payment.reference,
        customer_name: `${application.first_name} ${application.last_name}`.trim(),
        callback_url: `${supabaseUrl.replace(/\/$/, "")}/functions/v1/admission-payment-callback`,
      }),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    await markFailed(supabase, payment.id, errorMessage(error));
    return json({ error: "Could not connect to PayHero. No payment was confirmed." }, 502);
  }

  const gatewayBody = await gatewayResponse.json().catch(() => null);
  if (!gatewayResponse.ok || !isAcceptedResponse(gatewayBody)) {
    const reason = describePayHeroRejection(gatewayResponse.status, gatewayBody);
    await markFailed(supabase, payment.id, reason);
    return json({ error: reason }, 502);
  }

  const providerReference = findValue(gatewayBody, ["reference"]);
  const checkoutId = findValue(gatewayBody, [
    "CheckoutRequestID",
    "checkout_request_id",
    "checkout_id",
  ]);
  if (!providerReference) {
    await markFailed(supabase, payment.id, "PayHero response did not include a reference.");
    return json({ error: "PayHero returned an incomplete payment response." }, 502);
  }

  const { error: updateError } = await supabase
    .from("admission_fee_payments")
    .update({
      provider_reference: providerReference,
      provider_checkout_id: checkoutId,
      raw: {
        payment_type: "admission_fee",
        request_accepted: true,
        provider_reference: providerReference,
        provider_checkout_id: checkoutId,
      },
    })
    .eq("id", payment.id)
    .eq("status", "pending");
  if (updateError) {
    console.error("Could not save admission payment provider reference:", updateError.message);
    return json({ error: "The STK request was accepted, but its status could not be saved." }, 500);
  }

  return json(
    {
      success: true,
      status: "pending",
      reference: payment.reference,
      amount: payment.amount,
      message: "Check your phone and enter your M-Pesa PIN.",
    },
    200,
  );
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function applicationMatchesContact(
  applicationEmail: string | null,
  applicationPhone: string,
  contact: string,
) {
  if (applicationEmail && applicationEmail.toLowerCase() === contact.toLowerCase()) return true;
  const contactDigits = contact.replace(/\D/g, "");
  const phoneDigits = applicationPhone.replace(/\D/g, "");
  return contactDigits.length >= 9 && phoneDigits === contactDigits;
}

function isAcceptedResponse(value: unknown) {
  return Boolean(
    value && typeof value === "object" && "success" in value && value.success === true,
  );
}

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

async function markFailed(
  supabase: ReturnType<typeof createClient>,
  paymentId: string,
  reason: string,
) {
  const { error } = await supabase
    .from("admission_fee_payments")
    .update({
      status: "failed",
      raw: { payment_type: "admission_fee", error: reason },
    })
    .eq("id", paymentId)
    .eq("status", "pending");
  if (error) console.error("Could not mark failed admission payment:", error.message);
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Unknown payment error.";
}

function json(body: Record<string, unknown>, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
