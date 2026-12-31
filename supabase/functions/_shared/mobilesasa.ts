const apiBaseUrl = "https://api.mobilesasa.com";

type SmsInput = {
  phone: string;
  message: string;
  trackingId: string;
  callbackUrl?: string;
};

type PersonalizedSmsInput = {
  phone: string;
  message: string;
};

type MobileSasaResponse = {
  status?: unknown;
  responseCode?: unknown;
  message?: unknown;
  messageId?: unknown;
  bulkId?: unknown;
  cost?: unknown;
};

export class MobileSasaSendError extends Error {
  constructor(
    message: string,
    readonly uncertain: boolean,
  ) {
    super(message);
  }
}

export async function sendMobileSasaSms({
  phone,
  message,
  trackingId,
  callbackUrl,
}: SmsInput): Promise<{ messageId: string; cost: number }> {
  const { token, senderId } = getConfig();
  const normalizedPhone = normalizeMobileSasaPhone(phone);
  const safeMessage = validateMessage(message);
  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl}/v2/send/message`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        senderID: senderId,
        phone: normalizedPhone,
        message: safeMessage,
        trackingId,
        ...(callbackUrl ? { callbackUrl } : {}),
      }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new MobileSasaSendError(
      "Mobile Sasa send outcome is uncertain; check delivery reports before retrying.",
      true,
    );
  }
  const payload = await readResponse(response);
  if (
    !response.ok ||
    payload.status !== true ||
    payload.responseCode !== "0200" ||
    typeof payload.messageId !== "string" ||
    typeof payload.cost !== "number" ||
    !Number.isInteger(payload.cost) ||
    payload.cost < 0
  ) {
    throw providerError(response.status, payload);
  }
  return { messageId: payload.messageId, cost: payload.cost };
}

export async function sendMobileSasaPersonalized(
  recipients: PersonalizedSmsInput[],
  callbackUrl?: string,
): Promise<{ bulkId: string }> {
  const { token, senderId } = getConfig();
  if (recipients.length < 1 || recipients.length > 5_000) {
    throw new Error("Personalized SMS batches must contain between 1 and 5,000 recipients.");
  }
  const messageBody = recipients.map((recipient) => ({
    phone: normalizeMobileSasaPhone(recipient.phone),
    message: validateMessage(recipient.message),
  }));
  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl}/v1/send/bulk-personalized`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        senderID: senderId,
        messageBody,
        ...(callbackUrl ? { callbackUrl } : {}),
      }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new MobileSasaSendError(
      "Mobile Sasa send outcome is uncertain; check delivery reports before retrying.",
      true,
    );
  }
  const payload = await readResponse(response);
  if (
    !response.ok ||
    payload.status !== true ||
    payload.responseCode !== "0200" ||
    typeof payload.bulkId !== "string" ||
    !payload.bulkId
  ) {
    throw providerError(response.status, payload);
  }
  return { bulkId: payload.bulkId };
}

export function normalizeMobileSasaPhone(value: string) {
  const digits = value.replace(/\D/g, "");
  const international = digits.startsWith("0")
    ? `254${digits.slice(1)}`
    : digits.length === 9
      ? `254${digits}`
      : digits;
  if (!/^254[1-9]\d{8}$/.test(international)) {
    throw new Error("SMS recipient must be a valid Kenyan mobile number.");
  }
  return international;
}

export async function hashMobileSasaPhone(value: string) {
  const phone = normalizeMobileSasaPhone(value);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(phone));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function getConfig() {
  const token = Deno.env.get("MOBILESASA_API_TOKEN");
  const senderId = Deno.env.get("MOBILESASA_SENDER_ID")?.trim();
  if (!token || !senderId) {
    throw new Error(
      "SMS delivery requires MOBILESASA_API_TOKEN and MOBILESASA_SENDER_ID in Edge Function secrets.",
    );
  }
  if (senderId.length > 12) {
    throw new Error(
      "MOBILESASA_SENDER_ID must be an approved sender ID of 12 characters or fewer.",
    );
  }
  return { token, senderId };
}

function validateMessage(value: string) {
  const message = value.trim();
  const containsControlCharacter = Array.from(message).some((character) => {
    const code = character.charCodeAt(0);
    return code <= 8 || (code >= 11 && code <= 12) || (code >= 14 && code <= 31);
  });
  if (!message || message.length > 5_000 || containsControlCharacter) {
    throw new Error("SMS message must contain 1–5,000 printable characters.");
  }
  return message;
}

async function readResponse(response: Response): Promise<MobileSasaResponse> {
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new MobileSasaSendError(
      response.status >= 500 || response.ok
        ? "Mobile Sasa send outcome is uncertain; check delivery reports before retrying."
        : `Mobile Sasa rejected the SMS (${response.status}) with an unreadable response.`,
      response.status >= 500 || response.ok,
    );
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new MobileSasaSendError(
      response.status >= 500 || response.ok
        ? "Mobile Sasa send outcome is uncertain; check delivery reports before retrying."
        : `Mobile Sasa rejected the SMS (${response.status}) with an invalid response.`,
      response.status >= 500 || response.ok,
    );
  }
  return payload as MobileSasaResponse;
}

function providerError(status: number, payload: MobileSasaResponse) {
  const responseCode =
    typeof payload.responseCode === "string" ? `, code ${payload.responseCode}` : "";
  const message = typeof payload.message === "string" ? `: ${payload.message.slice(0, 200)}` : "";
  const uncertain = status >= 500;
  return new MobileSasaSendError(
    uncertain
      ? "Mobile Sasa send outcome is uncertain; check delivery reports before retrying."
      : `Mobile Sasa rejected the SMS (${status}${responseCode})${message}`,
    uncertain,
  );
}
