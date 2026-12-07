// The short product header shown on the standalone demo site (GitHub Pages). The portfolio embeds
// MedBridgeApp on its own case study page and does not use this.

const REPO_URL = "https://github.com/Ramakrishnachepuri/medbridge-ai";
const CASE_STUDY_URL = "https://ramakrishnachepuri.github.io/work/medbridge-ai/";

const link =
  "inline-flex min-h-11 items-center rounded-full border border-ink/20 bg-white px-4 text-[15px] font-medium text-ink transition-colors hover:border-accent hover:text-accent";

export default function LandingHeader() {
  return (
    <header className="mb-8" data-testid="landing-header">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
        <p className="text-[22px] font-semibold tracking-[-0.01em] text-ink">
          MedBridge <span className="text-accent">AI</span>
        </p>
        <nav aria-label="Project links" className="flex flex-wrap gap-2">
          <a className={link} href={CASE_STUDY_URL} data-testid="link-case-study">
            Read the case study
          </a>
          <a className={link} href={REPO_URL} data-testid="link-repo">
            Code on GitHub
          </a>
        </nav>
      </div>
      <h1 className="mt-6 max-w-[760px] text-[28px] font-semibold leading-[1.25] tracking-[-0.01em] text-ink md:text-[34px]" data-testid="vision">
        Medical information shouldn't need a medical degree.
      </h1>
      <p className="mt-3 max-w-[760px] text-[17px] leading-[1.6] text-ink">
        MedBridge AI reads a lab report or a medicine name and explains it in everyday words, in English, Telugu or Hindi, with the sources it used.
      </p>
      <p className="mt-4 max-w-[760px] rounded-[12px] border border-accent/30 bg-accent-soft px-4 py-3 text-[15.5px] leading-[1.55] text-ink" data-testid="landing-disclaimer">
        <span className="font-semibold text-accent">For learning only, not medical advice.</span> It does not diagnose, prescribe or change any
        medicine, so please talk to your doctor about your own health. This demo uses made-up sample data. Please do not upload real medical
        records. In an emergency, call 911 in the US, or 112 or 108 in India.
      </p>
    </header>
  );
}
