import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";
import { checkStaffMfa } from "../_shared/staff-mfa.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-push-webhook-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const functionVersion = "newsletters-2027-01-v2";
const pageSize = 1000;

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    return json({ error: "Newsletter service is unavailable." }, 503);
  }
  const accessToken = request.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!accessToken) return json({ error: "Sign in to continue." }, 401);

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Request body must be valid JSON." }, 400);
  }
  const action = body["action"];

  if (action === "notification-push") {
    const webhookSecret = Deno.env.get("PUSH_WEBHOOK_SECRET");
    if (!webhookSecret || request.headers.get("x-push-webhook-secret") !== webhookSecret) {
      return json({ error: "The notification webhook is not authorized." }, 401);
    }
    const record = body["record"];
    if (!record || typeof record !== "object") {
      return json({ error: "Notification webhook payload is incomplete." }, 400);
    }
    const notification = record as Record<string, unknown>;
    if (
      body["type"] !== "INSERT" ||
      typeof notification["user_id"] !== "string" ||
      typeof notification["title"] !== "string"
    ) {
      return json({ error: "Notification webhook payload is invalid." }, 400);
    }
    if (notification["category"] === "newsletters") {
      return json({ success: true, skipped: "Newsletter alerts are sent by the publisher." }, 200);
    }
    const result = await sendPushNotifications(supabase, [notification["user_id"]], {
      title: notification["title"],
      body: typeof notification["body"] === "string" ? notification["body"] : "",
      url: "/",
      tag: typeof notification["category"] === "string" ? notification["category"] : "profia",
    });
    if (result.warning || result.failed) {
      console.error("Could not deliver notification push:", result.warning ?? result.failed);
      return json({ error: result.warning ?? "Push delivery failed." }, 503);
    }
    return json({ success: true }, 200);
  }

  const { data: authData, error: authError } = await supabase.auth.getUser(accessToken);
  if (authError || !authData.user)
    return json({ error: "Your session is invalid or expired." }, 401);

  if (action === "push-public-key") {
    const publicKey = Deno.env.get("VAPID_PUBLIC_KEY");
    if (!publicKey) return json({ error: "Push notifications are not configured yet." }, 503);
    return json({ success: true, publicKey }, 200);
  }

  if (action === "signed-url") {
    const newsletterId = typeof body["newsletterId"] === "string" ? body["newsletterId"] : "";
    if (!newsletterId) return json({ error: "Newsletter ID is required." }, 400);
    const { data: newsletter, error } = await supabase
      .from("newsletters")
      .select("id,audience,file_path,published_at")
      .eq("id", newsletterId)
      .not("published_at", "is", null)
      .maybeSingle();
    if (error || !newsletter) return json({ error: "Newsletter was not found." }, 404);
    let canRead: boolean;
    try {
      canRead = await canReadAudience(supabase, authData.user.id, newsletter.audience);
    } catch (error) {
      console.error("Could not verify newsletter audience access:", error);
      return json({ error: "Could not verify your newsletter access." }, 500);
    }
    if (!canRead) return json({ error: "You cannot access this newsletter." }, 403);
    if (!newsletter.file_path) return json({ error: "This newsletter has no attached file." }, 404);
    const { data, error: signedUrlError } = await supabase.storage
      .from("newsletters")
      .createSignedUrl(newsletter.file_path, 3600);
    if (signedUrlError || !data?.signedUrl) {
      console.error("Could not sign newsletter file:", signedUrlError?.message);
      return json({ error: "Could not open the newsletter document." }, 500);
    }
    return json({ success: true, fileUrl: data.signedUrl }, 200);
  }

  const mfa = await checkStaffMfa(supabase, authData.user.id, accessToken);
  if (!mfa.allowed) return json({ error: mfa.error }, mfa.status);
  const { data: role, error: roleError } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", authData.user.id)
    .in("role", ["super_admin", "system_owner"])
    .limit(1)
    .maybeSingle();
  if (roleError) return json({ error: "Could not verify newsletter permissions." }, 500);
  if (!role) return json({ error: "Only Super Admins can manage newsletters." }, 403);

  if (action === "list") {
    const { data, error } = await supabase
      .from("newsletters")
      .select("id,title,body,audience,file_path,file_name,file_type,published_at,created_at")
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) {
      console.error("Could not load newsletters:", error.message);
      return json({ error: "Could not load newsletters." }, 500);
    }
    const withUrls = await Promise.all(
      (data ?? []).map(async (newsletter) => {
        if (!newsletter.file_path) return { ...newsletter, fileUrl: null };
        const signed = await supabase.storage
          .from("newsletters")
          .createSignedUrl(newsletter.file_path, 3600);
        if (signed.error) console.error("Could not sign newsletter file:", signed.error.message);
        return { ...newsletter, fileUrl: signed.data?.signedUrl ?? null };
      }),
    );
    return json({ success: true, newsletters: withUrls }, 200);
  }

  if (action === "save-draft") {
    const title = typeof body["title"] === "string" ? body["title"].trim() : "";
    const text = typeof body["body"] === "string" ? body["body"].trim() : "";
    const audience = body["audience"];
    const filePath = typeof body["filePath"] === "string" ? body["filePath"].trim() : "";
    const fileName = typeof body["fileName"] === "string" ? body["fileName"].trim() : "";
    const fileType = typeof body["fileType"] === "string" ? body["fileType"].trim() : "";
    if (!title || title.length > 200) {
      return json({ error: "Enter a newsletter title of 1 to 200 characters." }, 400);
    }
    if (text.length > 10000) {
      return json({ error: "Newsletter message cannot exceed 10,000 characters." }, 400);
    }
    if (!["students", "staff", "facilitators", "all"].includes(String(audience))) {
      return json({ error: "Choose a valid newsletter audience." }, 400);
    }
    if (filePath && (!filePath.startsWith("newsletters/") || !fileName || fileName.length > 255)) {
      return json({ error: "The newsletter attachment details are invalid." }, 400);
    }
    const { data: draft, error } = await supabase
      .from("newsletters")
      .insert({
        title,
        body: text,
        audience,
        file_path: filePath || null,
        file_name: fileName || null,
        file_type: fileType || null,
        published_at: null,
        created_by: authData.user.id,
      })
      .select("id,title,body,audience")
      .single();
    if (error || !draft) {
      console.error("Could not save newsletter draft:", error?.message);
      return json({ error: "Could not save the newsletter draft." }, 500);
    }
    return json({ success: true, newsletter: draft }, 200);
  }

  if (action === "publish") {
    const newsletterId =
      typeof body["newsletterId"] === "string" ? body["newsletterId"].trim() : "";
    let title = "";
    let audience = "";
    let text = "";
    let filePath = "";
    let fileName = "";
    let fileType = "";
    if (newsletterId) {
      const { data: existing, error } = await supabase
        .from("newsletters")
        .select("id,title,audience,published_at")
        .eq("id", newsletterId)
        .maybeSingle();
      if (error) {
        console.error("Could not load newsletter draft:", error.message);
        return json({ error: "Could not load the newsletter draft." }, 500);
      }
      if (!existing) return json({ error: "Newsletter draft was not found." }, 404);
      if (existing.published_at)
        return json({ error: "This newsletter is already published." }, 409);
      title = existing.title;
      audience = existing.audience;
    } else {
      title = typeof body["title"] === "string" ? body["title"].trim() : "";
      text = typeof body["body"] === "string" ? body["body"].trim() : "";
      audience = typeof body["audience"] === "string" ? body["audience"] : "";
      filePath = typeof body["filePath"] === "string" ? body["filePath"].trim() : "";
      fileName = typeof body["fileName"] === "string" ? body["fileName"].trim() : "";
      fileType = typeof body["fileType"] === "string" ? body["fileType"].trim() : "";
      if (!title || title.length > 200) {
        return json({ error: "Enter a newsletter title of 1 to 200 characters." }, 400);
      }
      if (text.length > 10000) {
        return json({ error: "Newsletter message cannot exceed 10,000 characters." }, 400);
      }
      if (!["students", "staff", "facilitators", "all"].includes(audience)) {
        return json({ error: "Choose a valid newsletter audience." }, 400);
      }
      if (
        filePath &&
        (!filePath.startsWith("newsletters/") || !fileName || fileName.length > 255)
      ) {
        return json({ error: "The newsletter attachment details are invalid." }, 400);
      }
    }
    let recipientIds: string[];
    try {
      recipientIds = await getAudienceRecipients(supabase, audience);
    } catch (error) {
      console.error("Could not resolve newsletter recipients:", error);
      return json({ error: "Could not determine the complete newsletter audience." }, 500);
    }

    let newsletter: { id: string; title: string; audience: string } | null = null;
    if (newsletterId) {
      const { data, error } = await supabase
        .from("newsletters")
        .update({ published_at: new Date().toISOString() })
        .eq("id", newsletterId)
        .is("published_at", null)
        .select("id,title,audience")
        .maybeSingle();
      if (error) {
        console.error("Could not publish newsletter draft:", error.message);
        return json({ error: "Could not publish the newsletter draft." }, 500);
      }
      if (!data) return json({ error: "This newsletter has already been published." }, 409);
      newsletter = data;
    } else {
      const { data, error } = await supabase
        .from("newsletters")
        .insert({
          title,
          body: text,
          audience,
          file_path: filePath || null,
          file_name: fileName || null,
          file_type: fileType || null,
          published_at: new Date().toISOString(),
          created_by: authData.user.id,
        })
        .select("id,title,audience")
        .single();
      if (error || !data) {
        console.error("Could not publish newsletter:", error?.message);
        return json({ error: "Could not publish the newsletter." }, 500);
      }
      newsletter = data;
    }

    const noticeErrors: string[] = [];
    for (let index = 0; index < recipientIds.length; index += 500) {
      const { error } = await supabase.from("notifications").insert(
        recipientIds.slice(index, index + 500).map((userId) => ({
          user_id: userId,
          title: "New newsletter",
          body: title,
          category: "newsletters",
          reference_id: newsletter.id,
        })),
      );
      if (error) {
        console.error("Could not create newsletter notifications:", error.message);
        noticeErrors.push(error.message);
      }
    }

    let pushResult: { failed: number; warning: string | null };
    try {
      pushResult = await sendPushNotifications(supabase, recipientIds, {
        title: "New newsletter",
        body: title,
        url: "/",
        tag: `newsletter-${newsletter.id}`,
      });
    } catch (error) {
      console.error("Could not send newsletter push alerts:", error);
      pushResult = { failed: 0, warning: "Push alerts could not be sent." };
    }
    const deliveryWarning =
      noticeErrors.length > 0 || pushResult.failed > 0 || !!pushResult.warning;
    return json(
      {
        success: true,
        newsletter,
        recipients: recipientIds.length,
        notificationWarning: noticeErrors.length
          ? "Some in-app notifications could not be created."
          : null,
        pushWarning:
          pushResult.warning ??
          (pushResult.failed ? `${pushResult.failed} push alerts could not be delivered.` : null),
        deliveryWarning,
      },
      200,
    );
  }

  return json({ error: "Choose a valid newsletter action." }, 400);
});

async function getAudienceRecipients(client: ReturnType<typeof createClient>, audience: string) {
  const recipients = new Set<string>();
  const collect = async (
    table: "students" | "user_roles",
    roleFilter?: "facilitator" | "staff",
  ) => {
    for (let start = 0; ; start += pageSize) {
      let query = client.from(table).select("user_id");
      if (table === "students") query = query.not("user_id", "is", null);
      if (roleFilter === "facilitator") query = query.eq("role", "facilitator");
      if (roleFilter === "staff") query = query.neq("role", "student");
      const { data, error } = await query.range(start, start + pageSize - 1);
      if (error) throw error;
      for (const row of data ?? []) if (row.user_id) recipients.add(row.user_id);
      if (!data || data.length < pageSize) break;
    }
  };
  if (audience === "students" || audience === "all") await collect("students");
  if (audience === "facilitators" || audience === "all") await collect("user_roles", "facilitator");
  if (audience === "staff" || audience === "all") await collect("user_roles", "staff");
  return [...recipients];
}

async function canReadAudience(
  client: ReturnType<typeof createClient>,
  userId: string,
  audience: string,
) {
  const [{ data: student, error: studentError }, { data: roles, error: roleError }] =
    await Promise.all([
      client.from("students").select("id").eq("user_id", userId).limit(1).maybeSingle(),
      client.from("user_roles").select("role").eq("user_id", userId),
    ]);
  if (studentError || roleError) throw new Error("Could not verify newsletter audience access.");
  const rolesList = roles ?? [];
  if (audience === "students") return !!student;
  if (audience === "facilitators") return rolesList.some((row) => row.role === "facilitator");
  if (audience === "staff") return rolesList.some((row) => row.role !== "student");
  return audience === "all" && (!!student || rolesList.some((row) => row.role !== "student"));
}

async function sendPushNotifications(
  client: ReturnType<typeof createClient>,
  userIds: string[],
  payload: { title: string; body: string; url: string; tag: string },
) {
  const publicKey = Deno.env.get("VAPID_PUBLIC_KEY");
  const privateKey = Deno.env.get("VAPID_PRIVATE_KEY");
  const subject = Deno.env.get("VAPID_SUBJECT");
  if (!publicKey || !privateKey || !subject) {
    return { failed: 0, warning: "Push alerts are not configured on the server." };
  }
  if (!userIds.length) return { failed: 0, warning: null };
  webpush.setVapidDetails(subject, publicKey, privateKey);

  const subscriptions: Array<{ id: string; endpoint: string; p256dh: string; auth: string }> = [];
  for (let index = 0; index < userIds.length; index += 100) {
    const userBatch = userIds.slice(index, index + 100);
    for (let start = 0; ; start += pageSize) {
      const { data, error } = await client
        .from("web_push_subscriptions")
        .select("id,user_id,endpoint,p256dh,auth")
        .in("user_id", userBatch)
        .range(start, start + pageSize - 1);
      if (error) {
        console.error("Could not load push subscriptions:", error.message);
        return { failed: 0, warning: "Push subscriptions could not be loaded." };
      }
      subscriptions.push(...(data ?? []));
      if (!data || data.length < pageSize) break;
    }
  }
  const expiredIds: string[] = [];
  let failed = 0;
  for (let start = 0; start < subscriptions.length; start += 100) {
    const results = await Promise.allSettled(
      subscriptions.slice(start, start + 100).map(async (subscription) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: subscription.endpoint,
              keys: { p256dh: subscription.p256dh, auth: subscription.auth },
            },
            JSON.stringify(payload),
          );
        } catch (error) {
          const statusCode = (error as { statusCode?: number }).statusCode;
          if (statusCode === 404 || statusCode === 410) expiredIds.push(subscription.id);
          else {
            failed += 1;
            console.error("Push delivery failed:", statusCode ?? error);
          }
        }
      }),
    );
    failed += results.filter((result) => result.status === "rejected").length;
  }
  let warning: string | null = null;
  if (expiredIds.length) {
    const { error } = await client.from("web_push_subscriptions").delete().in("id", expiredIds);
    if (error) {
      console.error("Could not remove expired push subscriptions:", error.message);
      warning = "Expired push subscriptions could not be removed.";
    }
  }
  return { failed, warning };
}

function json(body: Record<string, unknown>, status: number) {
  return new Response(JSON.stringify({ functionVersion, ...body }), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
