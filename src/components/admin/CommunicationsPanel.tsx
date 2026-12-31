import { useState } from "react";
import { CheckSquare, Mail, Paperclip, Send, Square, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";

type Audience = "students" | "staff" | "custom";
type CampaignTemplate = "opening" | "new-year" | "fees" | "event" | "custom";
type CampaignContent = { subject: string; message: string };
type PreviewRecipient = { id: string; email: string; name: string };
const expectedBulkEmailFunctionVersion = "bulk-email-2026-12-13-v6";
const outdatedFunctionMessage =
  "The deployed bulk email function is outdated. Deploy the current send-bulk-emails/index.ts and preview recipients again.";

const templates: Record<Exclude<CampaignTemplate, "custom">, CampaignContent> = {
  opening: {
    subject: "January 2027 Trimester Opening — Tuesday, 5th January 2027",
    message:
      "Dear {recipient_name},\n\nThe Profia Institute January 2027 Trimester will formally open on Tuesday, 5th January 2027.\n\nAll new and continuing students are required to report according to their programme reporting instructions and admission or registration requirements.\n\nPlease prepare for registration, fees, timetable access and any required academic or administrative documents before reporting.\n\nYou may also consult the Admissions Office for programme units and reporting requirements.\n\nYours sincerely,\nManagement\nProfia Institute",
  },
  "new-year": {
    subject: "Happy and Prosperous New Year 2027",
    message:
      "Dear {recipient_name},\n\nThe management and staff of Profia Institute wish you and your family a happy and prosperous New Year 2027.\n\nWe are pleased to advise you that classes commence on Tuesday, 5th January 2027. Please report according to your timetable and ensure that your fees, registration, and any required documents are ready before reporting.\n\nYours sincerely,\nManagement\nProfia Institute",
  },
  fees: {
    subject: "Action Required: Please Review Your School Fee Account",
    message:
      "Dear {recipient_name},\n\nOur records indicate that an outstanding school-fee balance may remain on your account. Please review your latest fee statement and arrange settlement of any amount due by [payment deadline]. If you have recently made a payment, please allow time for it to be processed before taking further action.\n\nFor assistance or clarification, please contact the Institute's Accounts Office. For an individual balance, please refer to your latest fee statement.\n\nYours faithfully,\nAccounts Office\nProfia Institute",
  },
  event: {
    subject: "Notice: Upcoming Event at Profia Institute",
    message:
      "Dear {recipient_name},\n\nProfia Institute is pleased to advise you of the following upcoming event:\n\nEvent: [event name]\nDate and time: [date and time]\nLocation: [location]\n\nPlease note these details in your calendar. We look forward to your participation. Should you require further information, please contact the Institute.\n\nYours faithfully,\nOffice of Administration\nProfia Institute",
  },
};

type PreviewResult = {
  recipientCount: number;
  recipients: PreviewRecipient[];
  skippedCount: number;
  signature: string;
  functionVersion: string;
};

function isPreviewRecipient(value: unknown): value is PreviewRecipient {
  return (
    !!value &&
    typeof value === "object" &&
    "id" in value &&
    typeof value.id === "string" &&
    "email" in value &&
    typeof value.email === "string" &&
    "name" in value &&
    typeof value.name === "string"
  );
}

function arrayBufferToBase64(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

function requestError(error: unknown) {
  if (
    error &&
    typeof error === "object" &&
    "context" in error &&
    error.context instanceof Response
  ) {
    return error.context
      .clone()
      .json()
      .then((body: unknown) => {
        if (body && typeof body === "object" && "error" in body && typeof body.error === "string") {
          if (
            !("functionVersion" in body) ||
            body.functionVersion !== expectedBulkEmailFunctionVersion
          ) {
            throw new Error(outdatedFunctionMessage);
          }
          throw new Error(body.error);
        }
        throw error;
      });
  }
  throw error;
}

export function CommunicationsPanel() {
  const [audience, setAudience] = useState<Audience>("staff");
  const [template, setTemplate] = useState<CampaignTemplate>("opening");
  const [subject, setSubject] = useState(templates["opening"].subject);
  const [message, setMessage] = useState(templates["opening"].message);
  const [customEmails, setCustomEmails] = useState("");
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [selectedRecipientIds, setSelectedRecipientIds] = useState<string[]>([]);
  const [previewing, setPreviewing] = useState(false);
  const [sending, setSending] = useState(false);
  const [attachments, setAttachments] = useState<
    { filename: string; content: string; size: number }[]
  >([]);
  const [readingAttachments, setReadingAttachments] = useState(false);
  const emailList = customEmails
    .split(/[,\n;]/)
    .map((email) => email.trim())
    .filter(Boolean);
  const signature = JSON.stringify([
    audience,
    emailList,
    subject,
    message,
    attachments.map((attachment) => [attachment.filename, attachment.size]),
  ]);
  const previewIsCurrent = preview?.signature === signature;

  function invalidatePreview() {
    setPreview(null);
    setSelectedRecipientIds([]);
  }

  async function invokeCampaign(body: Record<string, unknown>) {
    const { data, error } = await supabase.functions.invoke("send-bulk-emails", { body });
    if (error) await requestError(error);
    if (!data || typeof data !== "object") {
      throw new Error("The email service returned an invalid response.");
    }
    return data as Record<string, unknown>;
  }

  async function previewAudience() {
    setPreviewing(true);
    try {
      const result = await invokeCampaign({
        action: "preview",
        audience,
        ...(audience === "custom" ? { emails: emailList } : {}),
      });
      if (
        typeof result["recipientCount"] !== "number" ||
        typeof result["skippedCount"] !== "number" ||
        !Array.isArray(result["recipients"]) ||
        !result["recipients"].every(isPreviewRecipient) ||
        result["recipients"].length !== result["recipientCount"] ||
        result["functionVersion"] !== expectedBulkEmailFunctionVersion
      ) {
        throw new Error(
          result["functionVersion"] === expectedBulkEmailFunctionVersion
            ? "The email service returned an invalid recipient list."
            : outdatedFunctionMessage,
        );
      }
      const recipients = result["recipients"];
      setSelectedRecipientIds(recipients.map((recipient) => recipient.id));
      setPreview({
        recipientCount: result["recipientCount"],
        recipients,
        skippedCount: result["skippedCount"],
        signature,
        functionVersion: "v6",
      });
    } catch (error) {
      toast.error("Could not preview recipients", {
        description: error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setPreviewing(false);
    }
  }

  const selectedRecipientIdSet = new Set(selectedRecipientIds);
  const selectedRecipients =
    preview?.recipients.filter((recipient) => selectedRecipientIdSet.has(recipient.id)) ?? [];

  async function sendCampaign() {
    if (!previewIsCurrent || selectedRecipients.length === 0) return;
    if (
      !window.confirm(
        `Send "${subject.trim()}" to ${selectedRecipients.length} selected recipient${selectedRecipients.length === 1 ? "" : "s"}? This cannot be undone.`,
      )
    ) {
      return;
    }
    setSending(true);
    try {
      let campaignAttachments = attachments;
      if (template === "opening" && campaignAttachments.length === 0) {
        try {
          const newsletterResponse = await fetch("/newsletters/opening-2027-newsletter.docx");
          if (newsletterResponse.ok) {
            const newsletterBlob = await newsletterResponse.arrayBuffer();
            campaignAttachments = [
              {
                filename: "Profia-Institute-January-2027-Opening-Notice.docx",
                content: arrayBufferToBase64(newsletterBlob),
                size: newsletterBlob.byteLength,
              },
            ];
            setAttachments(campaignAttachments);
          }
        } catch {
          toast.error("The branded opening notice attachment could not be loaded.", {
            description: "The email can still be sent without the attachment.",
          });
        }
      }
      const result = await invokeCampaign({
        action: "send",
        audience,
        subject,
        message,
        theme: "school",
        attachments: campaignAttachments,
        recipientIds: selectedRecipients.map((recipient) => recipient.id),
        expectedRecipientCount: selectedRecipients.length,
        ...(audience === "custom" ? { emails: emailList } : {}),
      });
      const sent = result["sent"];
      const failed = result["failed"];
      const uncertain = result["uncertain"];
      if (
        result["functionVersion"] !== expectedBulkEmailFunctionVersion ||
        typeof sent !== "number" ||
        typeof failed !== "number" ||
        typeof uncertain !== "number" ||
        !Number.isFinite(sent) ||
        !Number.isFinite(failed) ||
        !Number.isFinite(uncertain) ||
        sent < 0 ||
        failed < 0 ||
        uncertain < 0 ||
        sent + failed + uncertain !== selectedRecipients.length
      ) {
        throw new Error(
          "The sender response is incomplete. Check the Resend dashboard and campaign audit before retrying to avoid duplicate emails.",
        );
      }
      const errors = Array.isArray(result["errors"])
        ? result["errors"]
            .filter(
              (entry): entry is { email: string; message: string } =>
                !!entry &&
                typeof entry === "object" &&
                "email" in entry &&
                typeof entry.email === "string" &&
                "message" in entry &&
                typeof entry.message === "string",
            )
            .slice(0, 3)
            .map((entry) => `${entry.email}: ${entry.message}`)
            .join("; ")
        : "";
      if (uncertain) {
        toast.error(
          `${uncertain} email delivery status${uncertain === 1 ? " is" : "es are"} uncertain`,
          {
            description:
              "Do not resend yet. Check Resend and the Admin audit log to avoid duplicate messages." +
              (errors ? ` ${errors}` : ""),
          },
        );
      } else if (failed || result["auditWarning"] === true) {
        toast.error(`${sent} accepted; ${failed} rejected`, {
          description:
            result["auditWarning"] === true
              ? "The campaign audit could not be updated. Check the Admin audit log."
              : errors || "Check the email provider configuration.",
        });
      } else {
        toast.success(`${sent} email${sent === 1 ? "" : "s"} accepted by the provider`, {
          description: "Final inbox delivery depends on the recipient's mail system.",
        });
      }
      setPreview(null);
    } catch (error) {
      toast.error("Could not send campaign", {
        description: error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="space-y-4 rounded-xl border bg-card p-4 shadow-card sm:p-5">
      <div>
        <h2 className="font-semibold text-brand">Email communications</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Send a school-wide message to active students or staff, or enter custom email addresses.
          Messages are delivered individually using the school email sender.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <label className="grid gap-1.5 text-sm font-medium">
          Audience
          <select
            className="h-10 rounded-md border border-input bg-background px-3 py-2 text-sm"
            value={audience}
            disabled={sending || previewing}
            onChange={(event) => {
              setAudience(event.target.value as Audience);
              invalidatePreview();
            }}
          >
            <option value="staff">Active staff</option>
            <option value="students">Active students</option>
            <option value="custom">Custom email addresses</option>
          </select>
        </label>
        <label className="grid gap-1.5 text-sm font-medium">
          Message template
          <select
            className="h-10 rounded-md border border-input bg-background px-3 py-2 text-sm"
            value={template}
            disabled={sending || previewing}
            onChange={(event) => {
              const next = event.target.value as CampaignTemplate;
              setTemplate(next);
              if (next !== "custom") {
                setSubject(templates[next].subject);
                setMessage(templates[next].message);
              }
              invalidatePreview();
            }}
          >
            <option value="opening">January 2027 opening notice</option>
            <option value="new-year">New Year 2027 and classes commencement</option>
            <option value="fees">School fee reminder</option>
            <option value="event">Upcoming event</option>
            <option value="custom">Custom message</option>
          </select>
        </label>
      </div>

      {(template === "opening" || template === "new-year") && (
        <p className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
          {template === "opening"
            ? "Clean branded opening newsletter. The DOCX is attached automatically."
            : "Clean New Year notice with the Tuesday, 5 January 2027 opening date."}
        </p>
      )}

      {audience === "custom" && (
        <label className="grid gap-1.5 text-sm font-medium">
          Email addresses
          <Textarea
            rows={4}
            maxLength={25_000}
            placeholder={"name@example.com\nanother@example.com"}
            value={customEmails}
            disabled={sending || previewing}
            onChange={(event) => {
              setCustomEmails(event.target.value);
              invalidatePreview();
            }}
          />
          <span className="font-normal text-muted-foreground">
            Separate addresses with commas, semicolons, or new lines. Up to 100 unique addresses.
          </span>
        </label>
      )}

      <div className="grid gap-4">
        <label className="grid gap-1.5 text-sm font-medium">
          Email subject
          <Input
            maxLength={200}
            value={subject}
            disabled={sending || previewing}
            onChange={(event) => {
              setSubject(event.target.value);
              if (template !== "custom") setTemplate("custom");
              invalidatePreview();
            }}
          />
        </label>
        <label className="grid gap-1.5 text-sm font-medium">
          Message
          <Textarea
            rows={8}
            maxLength={10_000}
            value={message}
            disabled={sending || previewing}
            onChange={(event) => {
              setMessage(event.target.value);
              if (template !== "custom") setTemplate("custom");
              invalidatePreview();
            }}
          />
        </label>
        <p className="text-xs text-muted-foreground">
          Use {"{recipient_name}"} to personalize the greeting. For students with balances, use
          Admin → Fees → Fee balance reminders to include each student's current balance.
        </p>
      </div>

      <div className="space-y-2">
        <label className="grid gap-1.5 text-sm font-medium">
          Attach documents
          <input
            type="file"
            multiple
            accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.jpg,.jpeg,.png,.txt"
            disabled={sending || readingAttachments}
            className="block w-full rounded-md border border-input bg-background text-sm file:mr-3 file:border-0 file:bg-muted file:px-3 file:py-2"
            onChange={async (event) => {
              const files = Array.from(event.target.files ?? []);
              setReadingAttachments(true);
              try {
                const totalSize = files.reduce((sum, file) => sum + file.size, 0);
                if (files.length > 5 || totalSize > 15 * 1024 * 1024) {
                  toast.error("Attach no more than 5 files totaling 15 MB.");
                  event.target.value = "";
                  return;
                }
                const prepared = await Promise.all(
                  files.map(
                    (file) =>
                      new Promise<{ filename: string; content: string; size: number }>(
                        (resolve, reject) => {
                          const reader = new FileReader();
                          reader.onload = () =>
                            resolve({
                              filename: file.name,
                              content: String(reader.result).split(",")[1] ?? "",
                              size: file.size,
                            });
                          reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
                          reader.readAsDataURL(file);
                        },
                      ),
                  ),
                );
                setAttachments(prepared);
                invalidatePreview();
              } catch (error) {
                toast.error("Could not attach documents", {
                  description: error instanceof Error ? error.message : "Please try again.",
                });
              } finally {
                setReadingAttachments(false);
                event.target.value = "";
              }
            }}
          />
        </label>
        {attachments.length > 0 && (
          <ul className="flex flex-wrap gap-2">
            {attachments.map((attachment) => (
              <li
                key={attachment.filename}
                className="flex items-center gap-2 rounded-md border bg-muted/40 px-2 py-1 text-xs"
              >
                <Paperclip className="h-3.5 w-3.5" />
                <span className="max-w-48 truncate">{attachment.filename}</span>
                <button
                  type="button"
                  aria-label={`Remove ${attachment.filename}`}
                  disabled={sending}
                  onClick={() => {
                    setAttachments((current) =>
                      current.filter((item) => item.filename !== attachment.filename),
                    );
                    invalidatePreview();
                  }}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="outline"
          disabled={sending || previewing || (audience === "custom" && !emailList.length)}
          loading={previewing}
          onClick={() => void previewAudience()}
        >
          <Mail /> Preview recipients
        </Button>
        {previewIsCurrent && preview && (
          <p aria-live="polite" className="text-sm text-muted-foreground">
            {selectedRecipients.length} of {preview.recipientCount} recipients selected
            {` · Function ${preview.functionVersion}`}
            {preview.skippedCount
              ? ` · ${preview.skippedCount} ineligible or without a valid email skipped`
              : ""}
          </p>
        )}
        <Button
          type="button"
          className="ml-auto"
          disabled={
            sending ||
            previewing ||
            !previewIsCurrent ||
            selectedRecipients.length === 0 ||
            !subject.trim() ||
            !message.trim()
          }
          loading={sending}
          onClick={() => void sendCampaign()}
        >
          <Send /> {sending ? "Sending…" : "Send campaign"}
        </Button>
      </div>
      {previewIsCurrent && preview && (
        <section
          aria-label="Recipient review"
          className="space-y-3 rounded-lg border border-border bg-background p-3 sm:p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-semibold">Review recipients</h3>
              <p className="text-xs text-muted-foreground">
                Uncheck anyone you do not want included. The campaign will only be sent to checked
                recipients.
              </p>
            </div>
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={sending || selectedRecipients.length === preview.recipientCount}
                onClick={() =>
                  setSelectedRecipientIds(preview.recipients.map((recipient) => recipient.id))
                }
              >
                <CheckSquare className="mr-1 h-4 w-4" />
                Select all
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={sending || selectedRecipientIds.length === 0}
                onClick={() => setSelectedRecipientIds([])}
              >
                <Square className="mr-1 h-4 w-4" />
                Clear
              </Button>
            </div>
          </div>
          {preview.recipients.length === 0 ? (
            <p className="rounded-md bg-muted p-3 text-sm text-muted-foreground">
              No eligible recipients were found for this audience.
            </p>
          ) : (
            <ul className="max-h-80 divide-y divide-border overflow-y-auto rounded-md border border-border">
              {preview.recipients.map((recipient) => (
                <li key={recipient.id}>
                  <label className="flex cursor-pointer items-center gap-3 p-3 hover:bg-muted/50">
                    <input
                      type="checkbox"
                      aria-label={`Include ${recipient.name || recipient.email}`}
                      checked={selectedRecipientIdSet.has(recipient.id)}
                      disabled={sending}
                      className="h-4 w-4 shrink-0 accent-primary"
                      onChange={(event) => {
                        setSelectedRecipientIds((current) =>
                          event.target.checked
                            ? [...current, recipient.id]
                            : current.filter((id) => id !== recipient.id),
                        );
                      }}
                    />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">
                        {recipient.name || "Name not available"}
                      </span>
                      <span className="block break-all text-xs text-muted-foreground">
                        {recipient.email}
                      </span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      <p className="text-xs text-muted-foreground">
        Sending requires Super Admin access and verified staff email MFA. Each campaign is capped at
        1,000 recipients, with a 1,000-recipient hourly limit.
      </p>
    </section>
  );
}
