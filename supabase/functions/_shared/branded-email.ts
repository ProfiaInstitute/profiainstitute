const siteUrl = "https://www.profiainstitute.com";
const logoUrl = `${siteUrl}/images/logo.png`;

export function brandedEmailText(message: string) {
  const content = escapeEmailHtml(message).replace(/\r\n|\r|\n/g, "<br>");
  return `<p style="margin:0;font-size:16px;line-height:1.7;color:#282525">${content}</p>`;
}

export function wrapBrandedEmailHtml(subject: string, contentHtml: string) {
  const safeSubject = escapeEmailHtml(subject);
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <meta name="x-apple-disable-message-reformatting">
    <title>${safeSubject}</title>
  </head>
  <body style="margin:0;padding:0;background:#f6f3ee;font-family:Arial,Helvetica,sans-serif;color:#282525">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${safeSubject}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f6f3ee;padding:32px 12px">
      <tr><td align="center">
        <table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%;background:#fff;border:1px solid #e8e1dc;border-radius:12px;overflow:hidden">
          <tr><td align="center" style="padding:24px 24px 18px;border-bottom:4px solid #e56b32">
            <a href="${siteUrl}" style="text-decoration:none"><img src="${logoUrl}" width="150" alt="Profia Institute" style="display:block;width:150px;height:auto;border:0"></a>
            <p style="margin:10px 0 0;color:#680915;font-size:11px;line-height:16px;font-weight:700;letter-spacing:1.5px">INSTITUTE OF PROFESSIONALS · HOMA BAY</p>
          </td></tr>
          <tr><td style="padding:32px 32px 36px">
            <h1 style="margin:0 0 20px;color:#680915;font-size:24px;line-height:1.3">${safeSubject}</h1>
            ${contentHtml}
          </td></tr>
          <tr><td align="center" style="padding:18px 24px;background:#680915;color:#fff;font-size:12px;line-height:1.6">
            Profia Institute · Homa Bay, Kenya<br><a href="${siteUrl}" style="color:#fff">www.profiainstitute.com</a>
          </td></tr>
        </table>
      </td></tr>
    </table>
  </body>
</html>`;
}

function escapeEmailHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
