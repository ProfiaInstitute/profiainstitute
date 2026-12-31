import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { brandedEmailText, wrapBrandedEmailHtml } from "../_shared/branded-email.ts";
import {
  hashMobileSasaPhone,
  MobileSasaSendError,
  sendMobileSasaSms,
} from "../_shared/mobilesasa.ts";
import { sendTransactionalWhatsApp } from "../_shared/whatsapp.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const resendApiKey = Deno.env.get("RESEND_API_KEY");
  const sender = Deno.env.get("SCHOOL_EMAIL_FROM");
  const publicSiteUrl = Deno.env.get("PUBLIC_SITE_URL");
  if (!supabaseUrl || !serviceRoleKey || !resendApiKey || !sender || !publicSiteUrl) {
    console.error("Student follow-up email configuration is incomplete.");
    return json({ error: "Email service is not configured." }, 500);
  }
  if (request.headers.get("Authorization") !== `Bearer ${serviceRoleKey}`) {
    return json({ error: "Forbidden." }, 403);
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: messages, error: claimError } = await supabase.rpc(
    "claim_due_progression_followups",
    { _limit: 50 },
  );
  if (claimError) {
    console.error("Could not claim student follow-up emails:", claimError.message);
    return json({ error: "Could not claim due follow-up emails." }, 500);
  }

  let sent = 0;
  let failed = 0;
  for (const message of messages ?? []) {
    const nextLevelUrl = `${publicSiteUrl.replace(/\/$/, "")}/admission?course=${encodeURIComponent(message.next_course_id)}`;
    const text = message.message
      .replaceAll("{student_name}", message.student_name)
      .replaceAll("{student_number}", message.student_number)
      .replaceAll("{next_course}", message.next_course)
      .replaceAll("{enrolment_link}", nextLevelUrl);
    const emailText = `${text}\n\nContinue your studies: ${nextLevelUrl}\n\nStudent number: ${message.student_number}`;
    let deliveryError: string | null = null;
    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": message.id,
        },
        body: JSON.stringify({
          from: sender,
          to: [message.student_email],
          subject: message.subject,
          text: emailText,
          html: wrapBrandedEmailHtml(message.subject, brandedEmailText(emailText)),
        }),
      });
      if (!response.ok) {
        deliveryError = `Email provider returned ${response.status}: ${(await response.text()).slice(0, 500)}`;
      }
    } catch (error) {
      deliveryError = error instanceof Error ? error.message : "Email provider request failed.";
    }

    const { error: updateError } = await supabase.rpc("complete_progression_followup", {
      _followup_id: message.id,
      _sent: deliveryError === null,
      _error: deliveryError,
    });
    if (updateError) {
      console.error("Could not record follow-up delivery status:", updateError.message);
      failed++;
    } else if (deliveryError) {
      console.error(`Follow-up email ${message.id} failed: ${deliveryError}`);
      failed++;
    } else {
      sent++;
    }
  }

  let whatsappSent = 0;
  let whatsappFailed = 0;
  let whatsappClaimed = 0;
  if (Deno.env.get("WHATSAPP_ACCESS_TOKEN") && Deno.env.get("WHATSAPP_PHONE_NUMBER_ID")) {
    const { data: whatsappMessages, error: whatsappClaimError } = await supabase.rpc(
      "claim_due_progression_whatsapp_followups",
      { _limit: 50 },
    );
    if (whatsappClaimError) {
      console.error("Could not claim student WhatsApp follow-ups:", whatsappClaimError.message);
      return json(
        {
          claimed: messages?.length ?? 0,
          sent,
          failed,
          whatsappSent,
          whatsappFailed: whatsappFailed + 1,
          error: "Could not claim student WhatsApp follow-ups.",
        },
        500,
      );
    }
    whatsappClaimed = whatsappMessages?.length ?? 0;
    for (const message of whatsappMessages ?? []) {
      let deliveryError: string | null = null;
      try {
        const nextLevelUrl = `${publicSiteUrl.replace(/\/$/, "")}/admission?course=${encodeURIComponent(message.next_course_id)}`;
        await sendTransactionalWhatsApp({
          recipient: message.phone,
          recipientName: message.student_name,
          title: "Course progression opportunity",
          summary: `You are eligible to continue into ${message.next_course}.`,
          actionUrl: nextLevelUrl,
          idempotencyKey: `${message.id}-whatsapp`,
        });
      } catch (error) {
        deliveryError = error instanceof Error ? error.message : "WhatsApp delivery failed.";
      }

      const { error: updateError } = await supabase.rpc("complete_progression_whatsapp_followup", {
        _followup_id: message.id,
        _sent: deliveryError === null,
        _error: deliveryError,
      });
      if (updateError) {
        console.error("Could not record WhatsApp follow-up delivery:", updateError.message);
        whatsappFailed += 1;
      } else if (deliveryError) {
        console.error(`WhatsApp follow-up ${message.id} failed:`, deliveryError);
        whatsappFailed += 1;
      } else {
        whatsappSent += 1;
      }
    }
  }

  let smsSent = 0;
  let smsFailed = 0;
  let smsClaimed = 0;
  if (Deno.env.get("MOBILESASA_API_TOKEN") && Deno.env.get("MOBILESASA_SENDER_ID")) {
    const { data: smsMessages, error: smsClaimError } = await supabase.rpc(
      "claim_due_progression_sms_followups",
      { _limit: 50 },
    );
    if (smsClaimError) {
      console.error("Could not claim student SMS follow-ups:", smsClaimError.message);
      return json(
        {
          claimed: (messages?.length ?? 0) + whatsappClaimed,
          sent,
          failed,
          whatsappSent,
          whatsappFailed,
          smsSent,
          smsFailed: smsFailed + 1,
          error: "Could not claim student SMS follow-ups.",
        },
        500,
      );
    }
    smsClaimed = smsMessages?.length ?? 0;
    for (const message of smsMessages ?? []) {
      let deliveryError: string | null = null;
      const trackingId = `progression-${message.id}`;
      try {
        const recipientHash = await hashMobileSasaPhone(message.phone);
        const { error: logError } = await supabase.from("sms_delivery_logs").insert({
          tracking_id: trackingId,
          recipient_hash: recipientHash,
          category: "progression_followup",
          status: "queued",
        });
        if (logError && logError.code !== "23505") {
          throw new Error(`Could not record progression SMS: ${logError.message}`);
        }
        const sms = await sendMobileSasaSms({
          phone: message.phone,
          message: `Profia Institute: You are eligible to continue into ${message.next_course}. Sign in to review your next steps.`,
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
          console.error("Could not link progression SMS delivery report:", updateError.message);
        }
      } catch (error) {
        deliveryError = error instanceof Error ? error.message : "SMS delivery failed.";
        const status =
          error instanceof MobileSasaSendError && error.uncertain ? "uncertain" : "failed";
        await supabase.from("sms_delivery_logs").update({ status }).eq("tracking_id", trackingId);
      }

      const { error: updateError } = await supabase.rpc("complete_progression_sms_followup", {
        _followup_id: message.id,
        _sent: deliveryError === null,
        _error: deliveryError,
      });
      if (updateError) {
        console.error("Could not record SMS progression follow-up:", updateError.message);
        smsFailed++;
      } else if (deliveryError) {
        console.error(`SMS progression follow-up ${message.id} failed:`, deliveryError);
        smsFailed++;
      } else {
        smsSent++;
      }
    }
  }

  return json(
    {
      claimed: (messages?.length ?? 0) + whatsappClaimed + smsClaimed,
      sent,
      failed,
      whatsappSent,
      whatsappFailed,
      smsSent,
      smsFailed,
    },
    200,
  );
});

function json(body: Record<string, unknown>, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
