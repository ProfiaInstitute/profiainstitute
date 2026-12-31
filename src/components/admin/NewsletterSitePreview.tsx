import { useState } from "react";
import { ArrowLeft, FileText, MailOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { sanitizeNewsletterHtml } from "@/lib/newsletter-document";
import { newsletterSigners, type NewsletterSigner } from "@/lib/newsletter-signatures";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  body: string;
  bodyHtml: string;
  audience: string;
  signer: NewsletterSigner;
  signaturePreviewUrl: string | null;
  attachedFileName: string | null;
};

const audienceLabel: Record<string, string> = {
  all: "All students, staff and facilitators",
  students: "Students",
  staff: "Staff",
  facilitators: "Facilitators",
};

const richContentClass =
  "space-y-3 break-words text-sm leading-7 text-foreground [&_a]:text-primary [&_a]:underline [&_blockquote]:border-l-4 [&_blockquote]:border-primary [&_blockquote]:pl-3 [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:text-brand [&_h2]:mt-4 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:text-brand [&_h3]:mt-3 [&_h3]:text-lg [&_h3]:font-semibold [&_li]:ml-5 [&_ol]:list-decimal [&_p]:my-2 [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-border [&_td]:p-2 [&_th]:border [&_th]:border-border [&_th]:bg-brand [&_th]:p-2 [&_th]:text-left [&_th]:text-white [&_ul]:list-disc";

export function NewsletterSitePreview({
  open,
  onOpenChange,
  title,
  body,
  bodyHtml,
  audience,
  signer,
  signaturePreviewUrl,
  attachedFileName,
}: Props) {
  const [documentView, setDocumentView] = useState(false);
  const signatory = signer === "none" ? null : newsletterSigners[signer];

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen) setDocumentView(false);
    onOpenChange(nextOpen);
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{documentView ? "Full newsletter preview" : "Website preview"}</DialogTitle>
          <DialogDescription>
            Preview only — this newsletter has not been published.
          </DialogDescription>
        </DialogHeader>
        {documentView ? (
          <div className="mx-auto w-full max-w-2xl overflow-hidden rounded-lg border bg-background shadow-sm">
            <header className="flex items-center gap-4 bg-brand px-5 py-5 text-white">
              <img
                src="/images/logo.png"
                alt="Profia Institute logo"
                className="h-14 w-14 rounded-full bg-white object-contain p-1"
              />
              <div>
                <p className="text-sm font-bold tracking-wide">PROFIA INSTITUTE OF PROFESSIONALS</p>
                <p className="mt-1 text-xs text-white/80">OFFICIAL NEWSLETTER</p>
              </div>
            </header>
            <article className="space-y-4 p-5 sm:p-8">
              <div className="border-b pb-4">
                <p className="text-xs font-semibold uppercase tracking-wider text-primary">
                  {audienceLabel[audience] ?? audience}
                </p>
                <h1 className="mt-2 text-2xl font-bold text-brand">
                  {title || "Untitled newsletter"}
                </h1>
              </div>
              {bodyHtml.trim() ? (
                <div
                  className={richContentClass}
                  dangerouslySetInnerHTML={{ __html: sanitizeNewsletterHtml(bodyHtml) }}
                />
              ) : (
                <p className="whitespace-pre-wrap text-sm leading-6 text-foreground">{body}</p>
              )}
              {signatory && (
                <div className="border-t pt-4">
                  {signaturePreviewUrl ? (
                    <img
                      src={signaturePreviewUrl}
                      alt={`${signatory.name} original signature`}
                      className="mb-1 h-16 max-w-48 object-contain object-left"
                    />
                  ) : (
                    <p className="mb-2 text-sm text-destructive">
                      Original signature image is required before this document can be generated.
                    </p>
                  )}
                  <p className="font-semibold text-brand">{signatory.name}</p>
                  {signatory.title && (
                    <p className="text-sm font-semibold uppercase text-muted-foreground">
                      {signatory.title}
                    </p>
                  )}
                </div>
              )}
              {attachedFileName && (
                <p className="rounded-md bg-muted p-3 text-xs text-muted-foreground">
                  The portal will open “{attachedFileName}” as attached. Its pages are not rendered
                  in this preview.
                </p>
              )}
            </article>
          </div>
        ) : (
          <div className="rounded-xl border bg-card p-4 shadow-card sm:p-5">
            <div className="flex items-start gap-3">
              <span className="rounded-lg bg-primary/10 p-2 text-primary">
                <FileText className="h-5 w-5" />
              </span>
              <div>
                <h2 className="font-semibold text-brand">Newsletters</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Read Institute notices and opening newsletters sent to your portal.
                </p>
              </div>
            </div>
            <ul className="mt-4 rounded-lg border">
              <li className="p-3">
                <div className="flex items-start gap-3">
                  <MailOpen className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{title || "Untitled newsletter"}</span>
                      <span className="rounded-full bg-primary px-2 py-0.5 text-[10px] font-bold text-primary-foreground">
                        New
                      </span>
                    </span>
                    {body && (
                      <span className="mt-1 block line-clamp-2 text-sm text-muted-foreground">
                        {body}
                      </span>
                    )}
                    <span className="mt-1 block text-xs text-muted-foreground">
                      Preview only · Not published
                    </span>
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setDocumentView(true)}
                  >
                    Open newsletter
                  </Button>
                </div>
              </li>
            </ul>
          </div>
        )}
        {documentView && (
          <Button
            type="button"
            variant="outline"
            className="self-start"
            onClick={() => setDocumentView(false)}
          >
            <ArrowLeft className="mr-1 h-4 w-4" /> Back to portal listing
          </Button>
        )}
      </DialogContent>
    </Dialog>
  );
}
