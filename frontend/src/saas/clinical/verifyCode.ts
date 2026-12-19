// M10 batch, track RX: reading the public check code from the #v=<code> address (the QR code on the PDF).
// No imports, so the production root entry (src/main.tsx) can read it without loading the SaaS client.
const CODE = /^#v=([A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{16})$/;
export function readVerifyCode(hash: string): string | null {
  const m = CODE.exec(hash);
  return m ? m[1] : null;
}

/** A check code typed or pasted by a doctor: the QR address (https://.../#v=<code>) or the bare code. */
export function verifyCodeOfText(s: string): string | null {
  const t = s.trim();
  const i = t.indexOf("#v=");
  return readVerifyCode(i >= 0 ? t.slice(i) : `#v=${t}`);
}

/** The check code this page was opened with (the QR address), or null. It only chooses to draw the public
 * check instead of the sign-in; it never picks where anyone goes (the sign-in destinations stay a fixed list). */
export function verifyCodeOfPage(): string | null {
  return readVerifyCode(window.location.hash);
}

