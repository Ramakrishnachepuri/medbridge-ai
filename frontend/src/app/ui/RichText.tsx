import { toBlocks } from "../lib/richtext";

/** Answer text with paragraphs, bullets and small headings. Text only: React escapes every string. */
export function RichText({ text, className = "", lang, testId }: { text: string; className?: string; lang?: string; testId?: string }) {
  const blocks = toBlocks(text);
  return (
    <div className={className} lang={lang} data-testid={testId}>
      {blocks.map((b, i) =>
        b.kind === "h" ? (
          <h4 key={i} className="mt-3 text-[17px] font-semibold first:mt-0" data-testid="answer-heading">{b.text}</h4>
        ) : b.kind === "ul" ? (
          <ul key={i} className="mt-2 list-disc space-y-1 pl-6 first:mt-0" data-testid="answer-list">
            {b.items.map((it, j) => <li key={j}>{it}</li>)}
          </ul>
        ) : (
          <p key={i} className="mt-2 first:mt-0">
            {b.lines.map((l, j) => (
              <span key={j}>{j ? <br /> : null}{l}</span>
            ))}
          </p>
        ),
      )}
    </div>
  );
}
