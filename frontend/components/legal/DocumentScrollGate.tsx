"use client";

import { Fragment, useEffect, useRef, useState } from "react";

/**
 * Shows a legal text in a scrollable box. The confirmation checkbox stays
 * disabled until the reader reaches the end. "Jump to the end" scrolls there,
 * but never ticks the box for them.
 */
export function DocumentScrollGate({
  title,
  version,
  body,
  confirmLabel,
  checked,
  onCheckedChange,
  onReachedEnd,
}: {
  title: string;
  version: string;
  body: string;
  confirmLabel: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  onReachedEnd?: (at: Date) => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const [reachedEnd, setReachedEnd] = useState(false);

  useEffect(() => {
    const box = boxRef.current;
    const end = endRef.current;
    if (!box || !end) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setReachedEnd((already) => {
            if (!already) onReachedEnd?.(new Date());
            return true;
          });
        }
      },
      { root: box, threshold: 1 },
    );
    observer.observe(end);
    return () => observer.disconnect();
  }, [body, onReachedEnd]);

  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <p className="text-sm font-semibold text-text-primary">{title}</p>
        <p className="shrink-0 text-xs text-text-secondary">Version {version}</p>
      </div>
      <div
        ref={boxRef}
        tabIndex={0}
        aria-label={`${title}, version ${version}`}
        className="max-h-72 overflow-y-auto rounded-lg border border-border bg-surface px-4 py-3 text-sm leading-relaxed text-text-primary focus:outline-none focus:ring-2 focus:ring-blue-500"
      >
        <LegalText body={body} />
        <div ref={endRef} className="h-px" aria-hidden />
      </div>
      {!reachedEnd && (
        <button
          type="button"
          onClick={() => endRef.current?.scrollIntoView({ block: "end", behavior: "smooth" })}
          className="mt-2 text-xs font-semibold text-brand hover:underline"
        >
          Jump to the end
        </button>
      )}
      <label className={`mt-3 flex items-start gap-3 text-sm ${reachedEnd ? "" : "opacity-60"}`}>
        <input
          type="checkbox"
          className="mt-0.5 h-4 w-4 rounded border-border"
          checked={checked}
          disabled={!reachedEnd}
          onChange={(e) => onCheckedChange(e.target.checked)}
        />
        <span>
          {confirmLabel}
          {!reachedEnd && <span className="block text-xs text-text-secondary">Read to the end to continue.</span>}
        </span>
      </label>
    </div>
  );
}

/** Minimal rendering of the legal markdown: headings, quotes, list items, paragraphs. */
function LegalText({ body }: { body: string }) {
  const blocks = body.replace(/\r\n?/g, "\n").split(/\n{2,}/).map((block) => block.trim()).filter(Boolean);
  return (
    <>
      {blocks.map((block, index) => {
        if (block.startsWith("# ")) return <h3 key={index} className="mb-3 text-base font-bold">{block.slice(2)}</h3>;
        if (block.startsWith("## ")) return <h4 key={index} className="mb-2 mt-4 font-semibold">{block.slice(3)}</h4>;
        if (block.startsWith(">")) {
          return (
            <p key={index} className="mb-3 border-l-2 border-border pl-3 text-text-secondary">
              {block.replace(/^>\s?/gm, "")}
            </p>
          );
        }
        const lines = block.split("\n");
        return (
          <p key={index} className="mb-3">
            {lines.map((line, i) => (
              <Fragment key={i}>
                {i > 0 && <br />}
                {line.replace(/^[-*]\s+/, "• ").replace(/\*\*(.+?)\*\*/g, "$1")}
              </Fragment>
            ))}
          </p>
        );
      })}
    </>
  );
}
