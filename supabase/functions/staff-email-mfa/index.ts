import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type StaffMfaClient = ReturnType<typeof createClient<any>>;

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
    console.error("Staff email MFA configuration is incomplete.");
    return json({ error: "The staff verification service is not configured." }, 500);
  }

  const accessToken = request.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!accessToken) return json({ error: "Sign in to verify your staff account." }, 401);

  let body: { action?: unknown; code?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ error: "The verification request is not valid JSON." }, 400);
  }
  if (body.action !== "send" && body.action !== "verify") {
    return json({ error: "Choose a valid verification action." }, 400);
  }

  const client = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: authData, error: authError } = await client.auth.getUser(accessToken);
  if (authError || !authData.user) {
    return json({ error: "Your sign-in session is invalid or expired." }, 401);
  }

  const { data: claimsData, error: claimsError } = await client.auth.getClaims(accessToken);
  if (claimsError || !claimsData.claims) {
    console.error("Could not verify the staff email MFA session:", claimsError?.message);
    return json({ error: "Could not verify your sign-in session." }, 401);
  }
  const claims = claimsData.claims as Record<string, unknown>;
  const userId = authData.user.id;
  const sessionId = claims.session_id;
  if (claims.sub !== userId || typeof sessionId !== "string" || !sessionId) {
    return json({ error: "Your sign-in session is invalid or expired." }, 401);
  }

  const { data: roles, error: rolesError } = await client
    .from("user_roles")
    .select("role")
    .eq("user_id", userId);
  if (rolesError) {
    console.error("Could not verify the staff role for email MFA:", rolesError.message);
    return json({ error: "Could not verify staff security requirements." }, 500);
  }
  if (!roles?.some((role) => role.role !== "student")) {
    return json({ error: "This verification is available only to staff accounts." }, 403);
  }

  if (body.action === "send") {
    const email = authData.user.email?.trim().toLowerCase();
    if (!email || !authData.user.email_confirmed_at) {
      return json(
        { error: "A verified email address is required. Contact an administrator for help." },
        403,
      );
    }

    const resendApiKey = Deno.env.get("RESEND_API_KEY");
    const sender = Deno.env.get("SCHOOL_EMAIL_FROM");
    if (!resendApiKey || !sender) {
      console.error("Staff email MFA requires RESEND_API_KEY and SCHOOL_EMAIL_FROM.");
      return json({ error: "Email verification is not configured." }, 500);
    }

    const code = createVerificationCode();
    const codeHash = await hashCode(serviceRoleKey, userId, sessionId, code);
    const { data: challengeId, error: createError } = await client.rpc(
      "create_staff_email_mfa_challenge",
      { _user_id: userId, _session_id: sessionId, _code_hash: codeHash },
    );
    if (createError) {
      const rateLimited = /rate limit|wait before/i.test(createError.message);
      return json(
        {
          error: rateLimited
            ? createError.message
            : "Could not start email verification. Please try again.",
        },
        rateLimited ? 429 : 500,
      );
    }
    if (typeof challengeId !== "string") {
      console.error("The staff email MFA challenge was not created.");
      return json({ error: "Could not start email verification. Please try again." }, 500);
    }

    let response: Response;
    try {
      response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": challengeId,
        },
        body: JSON.stringify({
          from: sender,
          to: [email],
          subject: "Your Profia Institute sign-in verification code",
          text: [
            "A sign-in verification code was requested for your Profia Institute staff account.",
            "",
            `Your one-time code is: ${code}`,
            "",
            "This code expires in 10 minutes and can only be used once.",
            "If you did not request this code, you can ignore this email.",
          ].join("\n"),
          html: renderEmail(code),
        }),
      });
    } catch (error) {
      await cancelChallenge(client, challengeId);
      console.error(
        "Could not contact the email provider for staff verification:",
        error instanceof Error ? error.message : String(error),
      );
      return json({ error: "Could not send the verification email. Please try again." }, 502);
    }

    if (!response.ok) {
      await cancelChallenge(client, challengeId);
      console.error("The email provider rejected a staff verification message:", response.status);
      return json({ error: "Could not send the verification email. Please try again." }, 502);
    }

    return json({ success: true, email_hint: maskEmail(email) }, 200);
  }

  const code = typeof body.code === "string" ? body.code.trim() : "";
  if (!/^\d{6}$/.test(code)) {
    return json({ error: "Enter the 6-digit code from your email." }, 400);
  }
  const codeHash = await hashCode(serviceRoleKey, userId, sessionId, code);
  const { data: verified, error: verifyError } = await client.rpc("verify_staff_email_mfa_code", {
    _user_id: userId,
    _session_id: sessionId,
    _code_hash: codeHash,
  });
  if (verifyError) {
    console.error("Could not verify the staff email code:", verifyError.message);
    return json({ error: "Could not verify the code. Request a new one and try again." }, 500);
  }
  if (verified !== true) {
    return json({ error: "That code is invalid, expired, or has already been used." }, 400);
  }
  return json({ success: true }, 200);
});

function createVerificationCode() {
  const value = new Uint32Array(1);
  crypto.getRandomValues(value);
  return ((value[0] ?? 0) % 1_000_000).toString().padStart(6, "0");
}

async function hashCode(key: string, userId: string, sessionId: string, code: string) {
  const hmacKey = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    hmacKey,
    new TextEncoder().encode(`${userId}:${sessionId}:${code}`),
  );
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

async function cancelChallenge(client: StaffMfaClient, challengeId: string) {
  const { error } = await client.rpc("cancel_staff_email_mfa_challenge", {
    _challenge_id: challengeId,
  });
  if (error) console.error("Could not cancel an unsent staff verification code:", error.message);
}

function maskEmail(email: string) {
  const [name, domain] = email.split("@");
  if (!name || !domain) return "your verified email";
  return `${name.slice(0, 1)}${"*".repeat(Math.max(2, name.length - 1))}@${domain}`;
}

function renderEmail(code: string) {
  return `<!doctype html>
<html lang="en">
  <body style="margin:0;background:#f4f1eb;padding:32px 16px;font-family:Arial,sans-serif;color:#243247">
    <table role="presentation" style="width:100%;max-width:560px;margin:0 auto;border-collapse:collapse;background:#fff;border:1px solid #e3e7ed;border-radius:12px">
      <tr><td style="padding:32px">
        <p style="margin:0;color:#9a6b22;font-size:12px;font-weight:700;letter-spacing:1px">PROFIA INSTITUTE</p>
        <h1 style="margin:16px 0 8px;color:#18324b;font-size:24px">Verify your staff sign-in</h1>
        <p style="margin:0;color:#516174;font-size:15px;line-height:1.6">Use this one-time code to complete your sign-in. It expires in 10 minutes.</p>
        <p style="margin:24px 0;padding:16px;background:#f7f5f0;border-radius:8px;text-align:center;color:#18324b;font-size:32px;font-weight:700;letter-spacing:8px">${code}</p>
        <p style="margin:0;color:#687789;font-size:13px;line-height:1.6">Never share this code. If you did not request it, ignore this email and contact your administrator if you notice unusual activity.</p>
      </td></tr>
    </table>
  </body>
</html>`;
}

function json(body: Record<string, unknown>, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
