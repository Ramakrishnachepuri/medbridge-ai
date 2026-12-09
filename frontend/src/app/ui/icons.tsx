// Simple line icons (24px grid, 2px stroke), drawn for this app.
const P = { fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
const wrap = (d: React.ReactNode) =>
  function Icon({ className = "h-7 w-7" }: { className?: string }) {
    return (
      <svg viewBox="0 0 24 24" className={className} aria-hidden="true" {...P}>
        {d}
      </svg>
    );
  };
export const IconReport = wrap(<><path d="M7 3h7l5 5v13H7z" /><path d="M14 3v5h5" /><path d="M10 13h6M10 17h6" /></>);
export const IconPill = wrap(<><rect x="3" y="9" width="18" height="6" rx="3" transform="rotate(-35 12 12)" /><path d="M9.5 8.5l5 7" /></>);
export const IconChat = wrap(<><path d="M4 5h16v11H9l-5 4z" /><path d="M8 10h8M8 13h5" /></>);
export const IconChart = wrap(<><path d="M4 4v16h16" /><path d="M7 15l4-4 3 3 5-6" /></>);
export const IconFamily = wrap(<><circle cx="8" cy="8" r="3" /><circle cx="17" cy="9" r="2.5" /><path d="M3 20c0-3 2.5-5 5-5s5 2 5 5" /><path d="M14 20c0-2.2 1.3-4 3-4s3 1.8 3 4" /></>);
export const IconDoctor = wrap(<><path d="M6 3v6a4 4 0 0 0 8 0V3" /><path d="M10 13v3a4 4 0 0 0 8 0v-2" /><circle cx="18" cy="12" r="2" /></>);
export const IconLock = wrap(<><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></>);
export const IconUpload = wrap(<><path d="M12 16V4M7 9l5-5 5 5" /><path d="M4 16v4h16v-4" /></>);
export const IconCamera = wrap(<><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></>);
export const IconKeyboard = wrap(<><rect x="3" y="6" width="18" height="12" rx="2" /><path d="M7 10h1M11 10h1M15 10h1M7 14h10" /></>);
export const IconPerson = wrap(<><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7" /></>);
export const IconSpeaker = wrap(<><path d="M4 9h4l5-4v14l-5-4H4z" /><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11" /></>);
export const IconMic = wrap(<><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></>);
