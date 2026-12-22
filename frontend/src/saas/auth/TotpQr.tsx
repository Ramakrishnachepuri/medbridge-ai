// M12 item 7: set up an authenticator app by scanning a QR code. The otpauth:// address the server already sends
// (POST /auth/mfa/enrol, otpauth_uri) is drawn as a QR code right here in the page with the bundled encoder
// (qrcode-generator, MIT, the same one the prescription PDF uses): no QR service, no network call, nothing
// leaves the page. The text key stays under it as the fallback for typing in by hand. Only an otpauth://totp/
// address is drawn; anything else draws nothing (the key alone is shown).
import { totpQrModules, totpQrPath } from "./totpQrCode";

export function TotpQr({ uri, label, testId = "totp-qr" }: { uri?: string | null; label: string; testId?: string }) {
  const m = totpQrModules(uri);
  if (!m) return null;
  const size = m.length + 8;
  return (
    <svg viewBox={`0 0 ${size} ${size}`} width={208} height={208} role="img" aria-label={label} className="mx-auto mb-3 block rounded-[10px] border border-[#e4dfe1] bg-white" shapeRendering="crispEdges" data-testid={testId} data-modules={m.length}>
      <rect width={size} height={size} fill="#ffffff" />
      <path d={totpQrPath(m)} fill="#000000" />
    </svg>
  );
}
