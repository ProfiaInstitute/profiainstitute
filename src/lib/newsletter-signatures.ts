export type NewsletterSigner = "none" | "winnie" | "kelvin";

export const newsletterSigners = {
  winnie: {
    name: "CPA Winnie Ndirangu",
    title: "Principal",
    imageUrl: "/images/signatures/winnie.png",
    label: "CPA Winnie Ndirangu — Principal",
  },
  kelvin: {
    name: "CPA Kelvin Otieno",
    title: "",
    label: "CPA Kelvin Otieno",
  },
} as const;

export type NewsletterDocumentSignature = {
  name: string;
  title: string;
  imageBytes: Uint8Array;
  imageExtension: "png" | "jpeg";
  imageContentType: "image/png" | "image/jpeg";
};

const signatureMaxBytes = 5 * 1024 * 1024;

export async function resolveNewsletterSignature(
  signer: NewsletterSigner,
  kelvinSignatureFile?: File | null,
): Promise<NewsletterDocumentSignature | undefined> {
  if (signer === "none") return undefined;

  if (signer === "winnie") {
    const response = await fetch(newsletterSigners.winnie.imageUrl);
    if (!response.ok) {
      throw new Error("Winnie’s original signature image could not be loaded.");
    }
    return {
      name: newsletterSigners.winnie.name,
      title: newsletterSigners.winnie.title,
      imageBytes: new Uint8Array(await response.arrayBuffer()),
      imageExtension: "png",
      imageContentType: "image/png",
    };
  }

  if (!kelvinSignatureFile) {
    throw new Error("Upload CPA Kelvin Otieno’s original signature image before continuing.");
  }
  if (kelvinSignatureFile.size > signatureMaxBytes) {
    throw new Error("Signature images must be 5 MB or smaller.");
  }
  if (!["image/png", "image/jpeg"].includes(kelvinSignatureFile.type)) {
    throw new Error("CPA Kelvin’s signature must be a PNG or JPEG image.");
  }

  return {
    name: newsletterSigners.kelvin.name,
    title: newsletterSigners.kelvin.title,
    imageBytes: new Uint8Array(await kelvinSignatureFile.arrayBuffer()),
    imageExtension: kelvinSignatureFile.type === "image/png" ? "png" : "jpeg",
    imageContentType: kelvinSignatureFile.type === "image/png" ? "image/png" : "image/jpeg",
  };
}
