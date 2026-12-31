import { strFromU8, unzipSync } from "fflate";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildBrandedNewsletterDocx,
  generateBrandedNewsletterDocx,
  sanitizeNewsletterHtml,
} from "@/lib/newsletter-document";
import { resolveNewsletterSignature } from "@/lib/newsletter-signatures";

describe("generateBrandedNewsletterDocx", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), {
          status: 200,
        }),
      ),
    );
  });

  it("creates a branded Word document with formatted content and a logo asset", async () => {
    const bytes = await buildBrandedNewsletterDocx(
      "Opening <Notice>",
      "<h2>Welcome</h2><p><strong>Classes begin</strong> soon.</p><table><tr><th>Date</th><th>Activity</th></tr><tr><td>5 Jan</td><td>Opening</td></tr></table>",
    );
    const archive = unzipSync(bytes);
    const document = strFromU8(archive["word/document.xml"]);
    const parsedDocument = new DOMParser().parseFromString(document, "application/xml");

    expect(document).toContain("Opening &lt;Notice&gt;");
    expect(document).toContain("<w:tbl>");
    expect(document).toContain('w:fill="680915"');
    expect(parsedDocument.querySelector("parsererror")).toBeNull();
    expect(archive["word/media/logo.png"]).toEqual(
      new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    );
  });

  it("returns the generated document as a Word attachment", async () => {
    const file = await generateBrandedNewsletterDocx("2027 Opening Notice", "<p>Welcome.</p>");

    expect(file.name).toBe("2027-opening-notice.docx");
    expect(file.type).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    expect(file.size).toBeGreaterThan(0);
  });

  it("embeds the selected signatory image and printed name in the Word document", async () => {
    const signature = {
      name: "CPA Kelvin Otieno",
      title: "",
      imageBytes: new Uint8Array([1, 2, 3]),
      imageExtension: "jpeg" as const,
      imageContentType: "image/jpeg" as const,
    };
    const archive = unzipSync(
      await buildBrandedNewsletterDocx("Notice", "<p>Message</p>", signature),
    );
    const document = strFromU8(archive["word/document.xml"]);
    const relations = strFromU8(archive["word/_rels/document.xml.rels"]);

    expect(document).toContain("CPA Kelvin Otieno");
    expect(document).toContain('r:embed="rId2"');
    expect(relations).toContain('Target="media/signature.jpeg"');
    expect(archive["word/media/signature.jpeg"]).toEqual(new Uint8Array([1, 2, 3]));
  });

  it("fails explicitly when the Profia logo cannot be loaded", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 404 })));

    await expect(buildBrandedNewsletterDocx("Title", "<p>Body</p>")).rejects.toThrow(
      "The Profia logo could not be loaded",
    );
  });

  it("sanitizes HTML before rendering a newsletter preview", () => {
    const safeHtml = sanitizeNewsletterHtml(
      '<p onclick="run()">Safe <strong>text</strong></p><script>run()</script><img src="x" onerror="run()">',
    );

    expect(safeHtml).toContain("<p>Safe <strong>text</strong></p>");
    expect(safeHtml).not.toContain("<script");
    expect(safeHtml).not.toContain("onclick");
    expect(safeHtml).not.toContain("onerror");
  });

  it("loads Winnie’s original signature image for the signatory selector", async () => {
    const signature = await resolveNewsletterSignature("winnie");

    expect(signature?.name).toBe("CPA Winnie Ndirangu");
    expect(signature?.imageExtension).toBe("png");
    expect(signature?.imageBytes).toEqual(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]));
  });
});
