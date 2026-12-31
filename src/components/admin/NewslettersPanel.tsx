import { useEffect, useState } from "react";
import { Eye, FileText, Send, Upload, WandSparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NewsletterRichTextEditor } from "@/components/admin/NewsletterRichTextEditor";
import { NewsletterSitePreview } from "@/components/admin/NewsletterSitePreview";
import { supabase } from "@/integrations/supabase/client";
import {
  newsletterSigners,
  resolveNewsletterSignature,
  type NewsletterSigner,
} from "@/lib/newsletter-signatures";
import {
  generateBrandedNewsletterDocx,
  newsletterHtmlToPlainText,
} from "@/lib/newsletter-document";

type Audience = "students" | "staff" | "facilitators" | "all";
type Newsletter = {
  id: string;
  title: string;
  body: string;
  audience: Audience;
  file_name: string | null;
  fileUrl: string | null;
  published_at: string | null;
};

type NewsletterTemplate = {
  id: string;
  title: string;
  audience: Audience;
  description: string;
  html: string;
  signer: NewsletterSigner;
};

const newsletterTemplates: NewsletterTemplate[] = [
  {
    id: "opening-2027",
    title: "January 2027 Opening Notice",
    audience: "students" as Audience,
    signer: "winnie",
    description: "Opening day and reporting guidance for students.",
    html: `<p><strong>TO: All Students</strong></p><p><strong>DATE: Tuesday, 5th January 2027</strong></p><h2>Opening date — January 2027 Trimester</h2><p>Dear Students,</p><p>The Profia Institute January 2027 Trimester will formally open on <strong>Tuesday, 5th January 2027</strong>.</p><p>All new and continuing students are required to report according to their programme reporting instructions and the admission or registration requirements issued by the Institute.</p><p>Please prepare for registration, fees, timetable access and any required academic or administrative documents before reporting.</p><p>Students are advised to consult the Admissions Office for programme units and reporting requirements. Timetables will be available in designated locations at the Institute and on the official Institute website: <a href="https://www.profiainstitute.com">www.profiainstitute.com</a></p><p>We look forward to welcoming you for a successful and productive 2027 academic year.</p><p>Thank you,</p>`,
  },
  {
    id: "calendar-2027",
    title: "January–April 2027 Academic Calendar",
    audience: "all" as Audience,
    signer: "none",
    description: "Key January–April trimester dates, including the confirmed Sunday weekend start.",
    html: `<h2>2027 January–April Trimester</h2><p><strong>Academic Calendar — Draft for Review</strong></p><table><thead><tr><th>Date</th><th>Academic activity</th></tr></thead><tbody><tr><td>Tuesday, 5 January 2027</td><td>January 2027 trimester opens</td></tr><tr><td>12 January 2027</td><td>New students report</td></tr><tr><td>13 January 2027</td><td>Orientation and mindset training for new students</td></tr><tr><td>14 January 2027</td><td>Continuing students report</td></tr><tr><td>15 January 2027</td><td>Day, evening and online classes begin</td></tr><tr><td><strong>Sunday, 17 January 2027</strong></td><td><strong>Weekend programmes begin — confirmed</strong></td></tr><tr><td>31 January–3 February 2027</td><td>Assignment 1</td></tr><tr><td>3 February 2027</td><td>Intake admissions close</td></tr><tr><td>4 February 2027</td><td>Deadline to apply for academic leave</td></tr><tr><td>5 February 2027</td><td>Nominal-roll confirmation</td></tr><tr><td>7 February 2027</td><td>Matriculation ceremony</td></tr><tr><td>21–24 February 2027</td><td>Comprehensive CAT</td></tr><tr><td>2 March 2027</td><td>Accounting Students Association Quiz-thon</td></tr><tr><td>6–7 March 2027</td><td>Tech Expo and Hackathon</td></tr><tr><td>21–24 March 2027</td><td>Assignment 2</td></tr><tr><td>24 March–10 April 2027</td><td>Block revision</td></tr><tr><td>15 April 2027</td><td>Final trimester examinations begin</td></tr></tbody></table><p><strong>Weekend programme start: Sunday, 17 January 2027 — confirmed.</strong></p><p>Timetable and programme-specific reporting details will be shared through the relevant Institute channels. Confirm other dates with the Institute before circulation.</p>`,
  },
  {
    id: "fees-2027",
    title: "2027 Programme Fee Schedule — Review Required",
    audience: "students" as Audience,
    signer: "none",
    description:
      "Fee details reproduced from the supplied 2024 source and clearly marked for review.",
    html: `<h2>2027 Programme Fees</h2><p><strong>Draft for review — not an approved 2027 tariff.</strong></p><p>Amounts below are reproduced from the supplied “Fee Structure (May–August 2024)” document. Confirm current 2027 fees and programme availability before publishing.</p><table><thead><tr><th>Programme / level</th><th>Cash (KSh)</th><th>1st instalment</th><th>2nd instalment</th><th>3rd instalment</th><th>Single paper</th></tr></thead><tbody><tr><td>Certificate in Accounting and Management Skills (CAMS), Levels I &amp; II (per level)</td><td>17,000</td><td>9,250</td><td>6,650</td><td>2,100</td><td>5,000</td></tr><tr><td>Accounting Technician Diploma (ATD), Levels 1–3</td><td>17,000</td><td>9,250</td><td>6,650</td><td>2,100</td><td>5,000</td></tr><tr><td>Certified Public Accountant (CPA): Foundation Level 1</td><td>17,000</td><td>9,250</td><td>6,650</td><td>2,100</td><td>7,000</td></tr><tr><td>CPA Foundation Level 2</td><td>17,000</td><td>9,250</td><td>6,650</td><td>2,100</td><td>7,000</td></tr><tr><td>Certified Public Accountant (CPA): Intermediate Level 1</td><td>18,000</td><td>9,500</td><td>7,300</td><td>2,200</td><td>7,500</td></tr><tr><td>CPA Intermediate Level 2</td><td>18,000</td><td>9,500</td><td>7,300</td><td>2,200</td><td>7,500</td></tr><tr><td>CPA Advanced Level 1 (duplicate in source)</td><td>19,000</td><td>10,000</td><td>7,700</td><td>2,300</td><td>8,000</td></tr><tr><td>Business Analytics (Practical Paper)</td><td>8,000</td><td>5,000</td><td>3,000</td><td>1,000</td><td>9,000</td></tr></tbody></table><h2>Important source check</h2><p>The supplied file is named “fee structure HOSPITALITY.docx,” but it contains accounting and business programme fees, not Hospitality fees. The published course catalogue includes CAMS, ATD and CPA but does not publish fee amounts. Business Analytics is not in the current published catalogue. CPA Advanced Level 1 is duplicated and no Advanced Level 2 row appears. Confirm current fees and course availability before publishing.</p><h2>Source terms — verify before publishing</h2><p>Registration fee: KSh 1,000 per KASNEB calendar year (non-refundable). Instalment payments attract an additional KSh 1,000. Fees paid are non-refundable and include block-release and revision classes. Single-paper registration and fee transfers require approval. The source lists free QuickBooks and computer-proficiency packages for registered students.</p><p><strong>Payment details in source:</strong> KCB Bank, Account 1257027425, Homa Bay; or M-PESA Paybill 716194, account number: registration number. Verify these details with the Institute before publication.</p><p>Admissions enquiries: 0710 221122 / 0793 977991 · profiainstitute@gmail.com</p>`,
  },
];

export function NewslettersPanel() {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [bodyHtml, setBodyHtml] = useState("");
  const [audience, setAudience] = useState<Audience>("all");
  const [signer, setSigner] = useState<NewsletterSigner>("none");
  const [file, setFile] = useState<File | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [kelvinSignatureFile, setKelvinSignatureFile] = useState<File | null>(null);
  const [signatureInputKey, setSignatureInputKey] = useState(0);
  const [kelvinSignaturePreviewUrl, setKelvinSignaturePreviewUrl] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  const [newsletters, setNewsletters] = useState<Newsletter[]>([]);

  async function loadNewsletters() {
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("newsletters", {
        body: { action: "list" },
      });
      if (error) throw error;
      if (!data?.success || !Array.isArray(data.newsletters)) {
        throw new Error("The newsletter service returned an invalid response.");
      }
      setNewsletters(data.newsletters as Newsletter[]);
    } catch (error) {
      toast.error("Could not load newsletters", {
        description: error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadNewsletters();
  }, []);

  useEffect(() => {
    if (!kelvinSignatureFile) {
      setKelvinSignaturePreviewUrl(null);
      return;
    }
    const previewUrl = URL.createObjectURL(kelvinSignatureFile);
    setKelvinSignaturePreviewUrl(previewUrl);
    return () => URL.revokeObjectURL(previewUrl);
  }, [kelvinSignatureFile]);

  function chooseSigner(value: string) {
    if (value !== "none" && value !== "winnie" && value !== "kelvin") return;
    setSigner(value);
    if (value !== "kelvin") {
      setKelvinSignatureFile(null);
      setSignatureInputKey((key) => key + 1);
    }
  }

  function handleKelvinSignatureUpload(selectedFile: File | null) {
    if (!selectedFile) {
      setKelvinSignatureFile(null);
      return;
    }
    if (selectedFile.size > 5 * 1024 * 1024) {
      toast.error("Signature images must be 5 MB or smaller.");
      setKelvinSignatureFile(null);
      setSignatureInputKey((key) => key + 1);
      return;
    }
    if (selectedFile.size === 0) {
      toast.error("The selected signature image is empty.");
      setKelvinSignatureFile(null);
      setSignatureInputKey((key) => key + 1);
      return;
    }
    if (selectedFile.type !== "image/png" && selectedFile.type !== "image/jpeg") {
      toast.error("Upload CPA Kelvin’s original signature as a PNG or JPEG image.");
      setKelvinSignatureFile(null);
      setSignatureInputKey((key) => key + 1);
      return;
    }
    setKelvinSignatureFile(selectedFile);
  }

  async function submitNewsletter(action: "save-draft" | "publish") {
    if (!title.trim()) {
      toast.error("Enter a newsletter title.");
      return;
    }
    if (body.length > 10_000) {
      toast.error("Newsletter messages must be 10,000 characters or fewer.");
      return;
    }
    if (file && file.size > 5 * 1024 * 1024) {
      toast.error("Newsletter files must be 5 MB or smaller.");
      return;
    }
    if (signer !== "none" && !body.trim()) {
      toast.error("Add newsletter text before selecting a signatory.");
      return;
    }
    if (file && signer !== "none") {
      toast.error(
        "An attached document is kept unchanged. Remove it to apply the selected signature to a generated newsletter.",
      );
      return;
    }
    if (signer === "kelvin" && !kelvinSignatureFile) {
      toast.error("Upload CPA Kelvin Otieno’s original signature image before continuing.");
      return;
    }
    setSaving(true);
    try {
      let filePath = "";
      let fileName = "";
      let fileType = "";
      let deliveryWarning = "";
      const signature =
        !file && body.trim()
          ? await resolveNewsletterSignature(signer, kelvinSignatureFile)
          : undefined;
      const uploadFile =
        file ??
        (body.trim()
          ? await generateBrandedNewsletterDocx(title.trim(), bodyHtml, signature)
          : null);
      if (uploadFile) {
        if (uploadFile.size > 5 * 1024 * 1024) {
          throw new Error("Generated newsletter files must be 5 MB or smaller.");
        }
        const safeName = uploadFile.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-180);
        fileName = uploadFile.name;
        fileType = uploadFile.type;
        filePath = `newsletters/${crypto.randomUUID()}-${safeName}`;
        const { error: uploadError } = await supabase.storage
          .from("newsletters")
          .upload(filePath, uploadFile, { contentType: uploadFile.type, upsert: false });
        if (uploadError) throw uploadError;
      }
      try {
        const { data, error } = await supabase.functions.invoke("newsletters", {
          body: {
            action,
            title: title.trim(),
            body: body.trim(),
            audience,
            filePath,
            fileName,
            fileType,
          },
        });
        if (error) throw error;
        if (!data?.success) throw new Error(data?.error ?? "Newsletter request failed.");
        if (action === "publish" && data.deliveryWarning) {
          deliveryWarning =
            [data.notificationWarning, data.pushWarning].filter(Boolean).join(" ") ||
            "Some recipients may not have received an alert.";
        }
      } catch (error) {
        if (filePath) {
          const { error: cleanupError } = await supabase.storage
            .from("newsletters")
            .remove([filePath]);
          if (cleanupError) {
            console.error(
              "Could not remove the unpublished newsletter file:",
              cleanupError.message,
            );
          }
        }
        throw error;
      }
      setTitle("");
      setBody("");
      setBodyHtml("");
      setAudience("all");
      setSigner("none");
      setFile(null);
      setFileInputKey((key) => key + 1);
      setKelvinSignatureFile(null);
      setSignatureInputKey((key) => key + 1);
      if (action === "save-draft") {
        toast.success("Newsletter draft saved");
      } else if (deliveryWarning) {
        toast.warning("Newsletter published with delivery warnings", {
          description: deliveryWarning,
        });
      } else {
        toast.success("Newsletter published");
      }
      await loadNewsletters();
    } catch (error) {
      toast.error(
        action === "save-draft"
          ? "Could not save newsletter draft"
          : "Could not publish newsletter",
        {
          description: error instanceof Error ? error.message : "Please try again.",
        },
      );
    } finally {
      setSaving(false);
    }
  }

  async function publishDraft(newsletterId: string) {
    setSaving(true);
    try {
      const { data, error } = await supabase.functions.invoke("newsletters", {
        body: { action: "publish", newsletterId },
      });
      if (error) throw error;
      if (!data?.success) throw new Error(data?.error ?? "Newsletter publishing failed.");
      const deliveryWarning = data.deliveryWarning
        ? [data.notificationWarning, data.pushWarning].filter(Boolean).join(" ") ||
          "Some recipients may not have received an alert."
        : "";
      if (deliveryWarning) {
        toast.warning("Newsletter published with delivery warnings", {
          description: deliveryWarning,
        });
      } else {
        toast.success("Newsletter published");
      }
      await loadNewsletters();
    } catch (error) {
      toast.error("Could not publish newsletter", {
        description: error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-5 rounded-xl border bg-card p-4 shadow-card sm:p-5">
      <div>
        <h2 className="font-semibold text-brand">Newsletters</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Start from a branded template, edit and format the message, then save it as a draft or
          publish it to students, facilitators, staff, or every portal account. Publishing sends
          notifications.
        </p>
      </div>
      <div className="space-y-3">
        <h3 className="text-sm font-semibold">Newsletter templates</h3>
        <div className="grid gap-3 md:grid-cols-3">
          {newsletterTemplates.map((template) => (
            <article
              key={template.id}
              className="flex flex-col justify-between gap-3 rounded-lg border bg-background p-3"
            >
              <div>
                <h4 className="text-sm font-medium">{template.title}</h4>
                <p className="mt-1 text-xs text-muted-foreground">{template.description}</p>
              </div>
              <Button
                type="button"
                aria-label={`Use template: ${template.title}`}
                variant="outline"
                size="sm"
                disabled={saving}
                onClick={() => {
                  setTitle(template.title);
                  setAudience(template.audience);
                  setSigner(template.signer);
                  setBodyHtml(template.html);
                  setBody(newsletterHtmlToPlainText(template.html));
                  setFile(null);
                  setFileInputKey((key) => key + 1);
                  setKelvinSignatureFile(null);
                  setSignatureInputKey((key) => key + 1);
                }}
              >
                <WandSparkles className="mr-1 h-4 w-4" /> Use template
              </Button>
            </article>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          Template selection only fills the editor; it does not publish. Save or publish when ready.
          A Profia-branded DOCX is generated from the message unless you attach a file.
        </p>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <label className="grid gap-1.5 text-sm font-medium">
          Newsletter title
          <Input
            value={title}
            maxLength={200}
            disabled={saving}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="January 2027 Opening Notice"
          />
        </label>
        <label className="grid gap-1.5 text-sm font-medium">
          Target audience
          <select
            className="h-10 rounded-md border border-input bg-background px-3 text-sm"
            value={audience}
            disabled={saving}
            onChange={(event) => setAudience(event.target.value as Audience)}
          >
            <option value="all">All students, staff and facilitators</option>
            <option value="students">Students only</option>
            <option value="staff">Staff only</option>
            <option value="facilitators">Facilitators only</option>
          </select>
        </label>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <label className="grid gap-1.5 text-sm font-medium">
          Sign-off
          <select
            aria-label="Sign-off"
            className="h-10 rounded-md border border-input bg-background px-3 text-sm"
            value={signer}
            disabled={saving}
            onChange={(event) => chooseSigner(event.target.value)}
          >
            <option value="none">No signatory</option>
            <option value="winnie">{newsletterSigners.winnie.label}</option>
            <option value="kelvin">{newsletterSigners.kelvin.label}</option>
          </select>
          <span className="text-xs font-normal text-muted-foreground">
            The selected original signature is embedded in the generated Word document and shown in
            the preview.
          </span>
        </label>
        {signer === "winnie" ? (
          <div className="flex items-center gap-3 rounded-md border bg-muted/30 p-3">
            <img
              src={newsletterSigners.winnie.imageUrl}
              alt={`${newsletterSigners.winnie.name} original signature`}
              className="h-12 max-w-36 object-contain"
            />
            <p className="text-xs text-muted-foreground">
              Original signature image from the supplied opening notice.
            </p>
          </div>
        ) : signer === "kelvin" ? (
          <label className="grid gap-1.5 text-sm font-medium">
            CPA Kelvin Otieno’s original signature image (required)
            <Input
              key={signatureInputKey}
              type="file"
              accept=".png,.jpg,.jpeg,image/png,image/jpeg"
              disabled={saving}
              onChange={(event) => handleKelvinSignatureUpload(event.target.files?.[0] ?? null)}
            />
            <span className="text-xs font-normal text-muted-foreground">
              PNG or JPEG · maximum 5 MB. No CPA Kelvin signature was present in the supplied
              documents, so upload his original image to use this sign-off.
            </span>
            {kelvinSignaturePreviewUrl && (
              <img
                src={kelvinSignaturePreviewUrl}
                alt="CPA Kelvin Otieno signature preview"
                className="h-12 max-w-36 object-contain"
              />
            )}
          </label>
        ) : null}
      </div>
      {file && signer !== "none" && (
        <p role="alert" className="text-sm text-destructive">
          The attached document remains unchanged. Clear the attachment or choose “No signatory”;
          selected signatures apply to generated Word documents only.
        </p>
      )}
      <div className="grid gap-1.5 text-sm font-medium">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>Newsletter message and formatting</span>
          <div className="flex items-center gap-2">
            <span className="text-xs font-normal text-muted-foreground">
              {body.length.toLocaleString()} / 10,000
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={saving || !title.trim() || (!body.trim() && !bodyHtml.trim())}
              onClick={() => setPreviewOpen(true)}
            >
              <Eye className="mr-1 h-4 w-4" /> Preview as on site
            </Button>
          </div>
        </div>
        <NewsletterRichTextEditor
          content={bodyHtml}
          disabled={saving}
          onChange={(html, text) => {
            setBodyHtml(html);
            setBody(text);
          }}
        />
        <p className="text-xs font-normal text-muted-foreground">
          Format text, headings, lists, alignment, colors and tables. This content is used for the
          portal notice and generated Word document.
        </p>
      </div>
      <label className="grid gap-1.5 text-sm font-medium">
        Attach an existing document (optional)
        <Input
          key={fileInputKey}
          type="file"
          accept=".pdf,.doc,.docx,.txt"
          disabled={saving}
          onChange={(event) => setFile(event.target.files?.[0] ?? null)}
        />
        <span className="text-xs font-normal text-muted-foreground">
          PDF, DOC, DOCX or TXT · maximum 5 MB. An attachment replaces the generated DOCX.
        </span>
      </label>
      <div className="flex justify-end">
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={
              saving ||
              !title.trim() ||
              (signer !== "none" && !body.trim()) ||
              (signer === "kelvin" && !kelvinSignatureFile) ||
              Boolean(file && signer !== "none")
            }
            onClick={() => void submitNewsletter("save-draft")}
          >
            {saving ? "Saving…" : "Save as draft"}
          </Button>
          <Button
            type="button"
            disabled={
              saving ||
              !title.trim() ||
              (signer !== "none" && !body.trim()) ||
              (signer === "kelvin" && !kelvinSignatureFile) ||
              Boolean(file && signer !== "none")
            }
            onClick={() => void submitNewsletter("publish")}
          >
            <Send /> {saving ? "Working…" : "Publish now"}
          </Button>
        </div>
      </div>
      <div className="border-t pt-4">
        <h3 className="font-semibold">Newsletter drafts and publications</h3>
        {loading ? (
          <p className="mt-3 text-sm text-muted-foreground">Loading newsletters…</p>
        ) : newsletters.length ? (
          <ul className="mt-3 divide-y rounded-lg border">
            {newsletters.map((newsletter) => (
              <li
                key={newsletter.id}
                className="flex flex-wrap items-start justify-between gap-3 p-3"
              >
                <div className="flex min-w-0 gap-2">
                  <FileText className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                  <div className="min-w-0">
                    <p className="font-medium">{newsletter.title}</p>
                    <p className="text-xs capitalize text-muted-foreground">
                      {newsletter.published_at ? "Published" : "Draft"} · {newsletter.audience} ·{" "}
                      {newsletter.file_name ?? "Text notice"}
                    </p>
                  </div>
                </div>
                <div className="flex gap-2">
                  {newsletter.fileUrl && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        window.open(newsletter.fileUrl!, "_blank", "noopener,noreferrer")
                      }
                    >
                      <Upload className="mr-1 h-4 w-4" /> Open
                    </Button>
                  )}
                  {!newsletter.published_at && (
                    <Button
                      type="button"
                      size="sm"
                      disabled={saving}
                      onClick={() => void publishDraft(newsletter.id)}
                    >
                      <Send className="mr-1 h-4 w-4" /> Publish
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 rounded-lg bg-muted/50 p-4 text-sm text-muted-foreground">
            No newsletter drafts or publications are available.
          </p>
        )}
      </div>
      <NewsletterSitePreview
        open={previewOpen}
        onOpenChange={setPreviewOpen}
        title={title.trim()}
        body={body}
        bodyHtml={bodyHtml}
        audience={audience}
        signer={signer}
        signaturePreviewUrl={
          signer === "winnie" ? newsletterSigners.winnie.imageUrl : kelvinSignaturePreviewUrl
        }
        attachedFileName={file?.name ?? null}
      />
    </section>
  );
}
