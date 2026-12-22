// M12 item 7: set up an authenticator app by scanning a QR code. The otpauth:// address the server already sends
// (POST /auth/mfa/enrol, otpauth_uri) is drawn as a QR code right here in the page with the bundled encoder
// (qrcode-generator, MIT, the same one the prescription PDF uses): no QR service, no network call, nothing
// leaves the page. The text key stays under it as the fallback for typing in by hand. Only an otpauth://totp/
// address is drawn; anything else draws nothing (the key alone is shown).
import qrcode from "qrcode-generator";

/** The QR modules (true = dark) of an authenticator address, or null when it is not an otpauth://totp/ address. */
export function totpQrModules(uri: string | null | undefined): boolean[][] | null {
  if (!uri || !/^otpauth:\/\/totp\/[^\s]{1,400}$/.test(uri)) return null;
  const qr = qrcode(0, "M");
  qr.addData(uri, "Byte");
  qr.make();
  const n = qr.getModuleCount();
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => qr.isDark(r, c)));
}

/** One SVG path for the dark modules (a 4-module quiet zone around them). */
export function totpQrPath(m: boolean[][]): string {
  let d = "";
  m.forEach((row, r) => row.forEach((dark, c) => dark && (d += `M${c + 4} ${r + 4}h1v1h-1z`)));
  return d;
}

