type TransactionalWhatsAppInput = {
  recipient: string;
  recipientName: string;
  title: string;
  summary: string;
  actionUrl: string;
  idempotencyKey: string;
};

export async function sendTransactionalWhatsApp({
  recipient,
  recipientName,
  title,
  summary,
  actionUrl,
  idempotencyKey,
}: TransactionalWhatsAppInput) {
  const accessToken = Deno.env.get("WHATSAPP_ACCESS_TOKEN");
  const phoneNumberId = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID");
  if (!accessToken || !phoneNumberId) {
    throw new Error(
      "WhatsApp delivery requires WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID.",
    );
  }

  const apiVersion = Deno.env.get("WHATSAPP_API_VERSION") ?? "v22.0";
  const templateName =
    Deno.env.get("WHATSAPP_TRANSACTIONAL_TEMPLATE_NAME") ?? "profia_transactional_notification";
  const language = Deno.env.get("WHATSAPP_TEMPLATE_LANGUAGE") ?? "en";
  const parameters = [recipientName, title, summary, actionUrl];
  if (parameters.some((value) => !value.trim() || value.length > 1024)) {
    throw new Error(
      "WhatsApp template parameters must be non-empty and no longer than 1024 characters.",
    );
  }

  const response = await fetch(
    `https://graph.facebook.com/${apiVersion}/${encodeURIComponent(phoneNumberId)}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: normalizeWhatsAppPhone(recipient),
        type: "template",
        template: {
          name: templateName,
          language: { code: language },
          components: [
            {
              type: "body",
              parameters: parameters.map((text) => ({ type: "text", text })),
            },
          ],
        },
      }),
    },
  );
  if (!response.ok) {
    throw new Error(
      `WhatsApp provider returned ${response.status}: ${(await response.text()).slice(0, 500)}`,
    );
  }
}

export function normalizeWhatsAppPhone(value: string) {
  const digits = value.replace(/\D/g, "");
  const international = digits.startsWith("0")
    ? `254${digits.slice(1)}`
    : digits.length === 9
      ? `254${digits}`
      : digits;
  if (!/^[1-9]\d{7,14}$/.test(international)) {
    throw new Error("WhatsApp recipient phone number is invalid.");
  }
  return international;
}
