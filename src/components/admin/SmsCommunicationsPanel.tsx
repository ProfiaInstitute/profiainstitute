import { useState } from "react";
import { CheckSquare, MessageSquareText, Send, Square } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";

type Audience = "students" | "staff" | "custom";
type SmsTemplate = "custom" | "opening" | "new-year";
type Recipient = { id: string; name: string; phoneHint: string };
type Preview = {
  recipientCount: number;
  skippedCount: number;
  recipients: Recipient[];
  signature: string;
};

const functionVersion = "sms-campaign-2027-01-v1";

function parseCustomNumbers(value: string) {
  return value
    .split(/[\r\n,;]+/)
    .map((phone) => phone.trim())
    .filter(Boolean);
}

function isRecipient(value: unknown): value is Recipient {
  return (
    !!value &&
    typeof value === "object" &&
    "id" in value &&
    typeof value.id === "string" &&
    "name" in value &&
    typeof value.name === "string" &&
    "phoneHint" in value &&
    typeof value.phoneHint === "string"
  );
}

export function SmsCommunicationsPanel() {
  const [audience, setAudience] = useState<Audience>("students");
  const [message, setMessage] = useState("Dear {recipient_name}, ");
  const [template, setTemplate] = useState<SmsTemplate>("custom");
  const [customNumbers, setCustomNumbers] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [consentConfirmed, setConsentConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const signature = JSON.stringify([audience, message, customNumbers]);
  const previewIsCurrent = preview?.signature === signature;
  const selectedIdSet = new Set(selectedIds);
  const selected = preview?.recipients.filter((recipient) => selectedIdSet.has(recipient.id)) ?? [];

  function invalidatePreview() {
    setPreview(null);
    setSelectedIds([]);
    setConsentConfirmed(false);
  }

  async function invokeCampaign(body: Record<string, unknown>) {
    const { data, error } = await supabase.functions.invoke("send-sms-campaigns", { body });
    if (error) {
      if (
        error &&
        typeof error === "object" &&
        "context" in error &&
        error.context instanceof Response
      ) {
        let payload: unknown;
        try {
          payload = await error.context.clone().json();
        } catch {
          throw new Error("The SMS service could not be reached. Please try again.");
        }
        if (payload && typeof payload === "object" && "error" in payload) {
          if (!("functionVersion" in payload) || payload.functionVersion !== functionVersion) {
            throw new Error(
              "The deployed SMS campaign function is outdated. Deploy the current send-sms-campaigns function.",
            );
          }
          if ("error" in payload && typeof payload.error === "string") {
            throw new Error(payload.error);
          }
        }
      }
      throw error;
    }
    if (!data || typeof data !== "object") {
      throw new Error("The SMS service returned an invalid response.");
    }
    if (!("functionVersion" in data) || data.functionVersion !== functionVersion) {
      throw new Error(
        "The deployed SMS campaign function is outdated. Deploy the current send-sms-campaigns function.",
      );
    }
    return data as Record<string, unknown>;
  }

  async function previewAudience() {
    setBusy(true);
    setConsentConfirmed(false);
    try {
      const body =
        audience === "custom"
          ? {
              action: "preview",
              audience,
              phoneNumbers: parseCustomNumbers(customNumbers),
            }
          : { action: "preview", audience };
      const result = await invokeCampaign(body);
      if (
        typeof result["recipientCount"] !== "number" ||
        typeof result["skippedCount"] !== "number" ||
        !Array.isArray(result["recipients"]) ||
        !result["recipients"].every(isRecipient) ||
        result["recipients"].length !== result["recipientCount"]
      ) {
        throw new Error("The SMS service returned an invalid recipient list.");
      }
      const recipients = result["recipients"];
      setSelectedIds(recipients.map((recipient) => recipient.id));
      setPreview({
        recipientCount: result["recipientCount"],
        skippedCount: result["skippedCount"],
        recipients,
        signature,
      });
    } catch (error) {
      toast.error("Could not preview SMS recipients", {
        description: error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setBusy(false);
    }
  }

  async function sendCampaign() {
    if (
      !previewIsCurrent ||
      selected.length === 0 ||
      !message.trim() ||
      (audience === "custom" && !consentConfirmed)
    ) {
      return;
    }
    const recipientDescription =
      audience === "custom"
        ? `manually entered number${selected.length === 1 ? "" : "s"} whose owners confirmed SMS consent`
        : `opted-in recipient${selected.length === 1 ? "" : "s"}`;
    if (!window.confirm(`Send this SMS to ${selected.length} ${recipientDescription}?`)) {
      return;
    }
    setBusy(true);
    try {
      const result = await invokeCampaign({
        action: "send",
        audience,
        message,
        recipientIds: selected.map((recipient) => recipient.id),
        expectedRecipientCount: selected.length,
        ...(audience === "custom"
          ? {
              phoneNumbers: parseCustomNumbers(customNumbers),
              consentConfirmed,
            }
          : {}),
      });
      if (
        typeof result["accepted"] !== "number" ||
        result["accepted"] !== selected.length ||
        typeof result["bulkId"] !== "string"
      ) {
        throw new Error(
          "The campaign result is incomplete. Check the Mobile Sasa dashboard and Admin audit before retrying.",
        );
      }
      toast.success(`${result["accepted"]} SMS accepted by Mobile Sasa`, {
        description:
          result["auditWarning"] === true
            ? "Delivery is queued, but the local audit update was incomplete. Check the Admin audit log."
            : "Accepted means queued, not delivered. Delivery reports update the SMS audit later.",
      });
      invalidatePreview();
    } catch (error) {
      toast.error("Could not send SMS campaign", {
        description: error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-4 rounded-xl border bg-card p-4 shadow-card sm:p-5">
      <div>
        <h2 className="font-semibold text-brand">SMS communications</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Registered recipients must opt in to SMS system notifications. For custom numbers, confirm
          that each recipient agreed to receive SMS. Numbers are masked in the review list.
        </p>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <label className="grid gap-1.5 text-sm font-medium">
          Audience
          <select
            className="h-10 rounded-md border border-input bg-background px-3 py-2 text-sm"
            value={audience}
            disabled={busy}
            onChange={(event) => {
              setAudience(event.target.value as Audience);
              invalidatePreview();
            }}
          >
            <option value="students">Active students</option>
            <option value="staff">Staff</option>
            <option value="custom">Custom numbers</option>
          </select>
        </label>
        <label className="grid gap-1.5 text-sm font-medium">
          Message template
          <select
            className="h-10 rounded-md border border-input bg-background px-3 py-2 text-sm"
            value={template}
            disabled={busy}
            onChange={(event) => {
              const next = event.target.value as SmsTemplate;
              setTemplate(next);
              if (next === "new-year") {
                setMessage(
                  "Dear {recipient_name}, the Profia Institute community wishes you a happy and prosperous New Year 2027. Classes open on Tuesday, 5th January 2027. Please report according to your timetable.",
                );
              } else if (next === "opening") {
                setMessage(
                  "Dear {recipient_name}, the Profia Institute January 2027 Trimester opens on Tuesday, 5th January 2027. Please report according to your admission or registration instructions.",
                );
              }
              invalidatePreview();
            }}
          >
            <option value="custom">Custom message</option>
            <option value="opening">January 2027 opening notice</option>
            <option value="new-year">New Year 2027 and classes commencement</option>
          </select>
        </label>
      </div>
      {audience === "custom" && (
        <div className="space-y-2">
          <label htmlFor="sms-custom-numbers" className="grid gap-1.5 text-sm font-medium">
            Custom mobile numbers
            <Textarea
              id="sms-custom-numbers"
              rows={5}
              maxLength={20_000}
              placeholder={"0712345678\n+254712345679"}
              value={customNumbers}
              disabled={busy}
              onChange={(event) => {
                setCustomNumbers(event.target.value);
                invalidatePreview();
              }}
            />
          </label>
          <p className="text-xs text-muted-foreground">
            Enter Kenyan mobile numbers, one per line. Commas and semicolons are also accepted.
            Numbers are not saved to student or staff records. Mobile Sasa trial limits may reject
            recipients outside the account's approved numbers.
          </p>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={consentConfirmed}
              disabled={busy || !previewIsCurrent}
              onChange={(event) => setConsentConfirmed(event.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
            />
            <span>
              I confirm each selected recipient agreed to receive this SMS and has not opted out.
            </span>
          </label>
        </div>
      )}
      <label className="grid gap-1.5 text-sm font-medium">
        Message
        <Textarea
          aria-label="SMS message"
          rows={5}
          maxLength={5_000}
          value={message}
          disabled={busy}
          onChange={(event) => {
            setMessage(event.target.value);
            if (template !== "custom") setTemplate("custom");
            invalidatePreview();
          }}
        />
        <span className="font-normal text-muted-foreground">
          Use {"{recipient_name}"} to personalize. Up to 5,000 characters; longer messages may use
          multiple SMS parts and incur additional charges.
        </span>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => void previewAudience()}
        >
          <MessageSquareText />
          {audience === "custom" ? "Preview custom numbers" : "Preview opted-in recipients"}
        </Button>
        {previewIsCurrent && preview && (
          <p aria-live="polite" className="text-sm text-muted-foreground">
            {selected.length} of {preview.recipientCount} recipients selected
            {preview.skippedCount
              ? ` · ${preview.skippedCount} without valid contact/consent skipped`
              : ""}
          </p>
        )}
        <Button
          type="button"
          className="ml-auto"
          disabled={
            busy ||
            !previewIsCurrent ||
            selected.length === 0 ||
            !message.trim() ||
            (audience === "custom" && !consentConfirmed)
          }
          onClick={() => void sendCampaign()}
        >
          <Send /> {busy ? "Working…" : "Send SMS campaign"}
        </Button>
      </div>
      {previewIsCurrent && preview && (
        <section aria-label="SMS recipient review" className="space-y-3 rounded-lg border p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-semibold">Review recipients</h3>
              <p className="text-xs text-muted-foreground">
                Uncheck anyone you do not want included.
              </p>
            </div>
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy || selected.length === preview.recipientCount}
                onClick={() => {
                  setSelectedIds(preview.recipients.map((recipient) => recipient.id));
                  if (audience === "custom") setConsentConfirmed(false);
                }}
              >
                <CheckSquare className="mr-1 h-4 w-4" /> Select all
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy || selected.length === 0}
                onClick={() => {
                  setSelectedIds([]);
                  if (audience === "custom") setConsentConfirmed(false);
                }}
              >
                <Square className="mr-1 h-4 w-4" /> Clear
              </Button>
            </div>
          </div>
          {preview.recipients.length ? (
            <ul className="max-h-80 divide-y divide-border overflow-y-auto rounded-md border">
              {preview.recipients.map((recipient) => (
                <li key={recipient.id}>
                  <label className="flex cursor-pointer items-center gap-3 p-3 hover:bg-muted/50">
                    <input
                      type="checkbox"
                      aria-label={`Include ${recipient.name || "recipient"}`}
                      checked={selectedIdSet.has(recipient.id)}
                      disabled={busy}
                      className="h-4 w-4 shrink-0 accent-primary"
                      onChange={(event) => {
                        setSelectedIds((current) =>
                          event.target.checked
                            ? [...current, recipient.id]
                            : current.filter((id) => id !== recipient.id),
                        );
                        if (audience === "custom") setConsentConfirmed(false);
                      }}
                    />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">{recipient.name}</span>
                      <span className="block text-xs text-muted-foreground">
                        {recipient.phoneHint}
                      </span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-md bg-muted p-3 text-sm text-muted-foreground">
              {audience === "custom"
                ? "No custom numbers were entered."
                : "No eligible recipients have opted in to SMS system notifications."}
            </p>
          )}
        </section>
      )}
      <p className="text-xs text-muted-foreground">
        Sending requires Super Admin access and completed staff MFA. Each campaign is limited to
        1,000 recipients per hour.
      </p>
    </section>
  );
}
