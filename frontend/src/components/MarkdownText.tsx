import { memo } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

interface MarkdownTextProps {
  content: string;
  className?: string;
}

function MarkdownTextInner({ content, className }: MarkdownTextProps) {
  return (
    <div
      className={[
        "font-serif text-[15px] leading-relaxed text-[var(--color-ink)]",
        "[&_p]:my-2 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0",
        "[&_strong]:font-semibold",
        "[&_em]:italic",
        "[&_h1]:mt-4 [&_h1]:mb-2 [&_h1]:font-serif [&_h1]:text-xl [&_h1]:tracking-tight",
        "[&_h2]:mt-4 [&_h2]:mb-2 [&_h2]:font-serif [&_h2]:text-lg [&_h2]:tracking-tight",
        "[&_h3]:mt-3 [&_h3]:mb-1 [&_h3]:font-mono [&_h3]:text-[11px] [&_h3]:uppercase [&_h3]:tracking-widest [&_h3]:text-[var(--color-ink-muted)]",
        "[&_ul]:my-2 [&_ul]:pl-5 [&_ul]:list-disc",
        "[&_ol]:my-2 [&_ol]:pl-5 [&_ol]:list-decimal",
        "[&_li]:my-0.5",
        "[&_a]:text-[var(--color-ink)] [&_a]:underline [&_a]:underline-offset-4 [&_a]:decoration-[var(--color-border)] hover:[&_a]:decoration-[var(--color-ink)]",
        "[&_blockquote]:border-l-2 [&_blockquote]:border-[var(--color-ink)] [&_blockquote]:pl-4 [&_blockquote]:my-3 [&_blockquote]:text-[var(--color-ink-muted)] [&_blockquote]:italic",
        "[&_code]:font-mono [&_code]:text-[12.5px] [&_code]:bg-[var(--color-bg-subtle)] [&_code]:border [&_code]:border-[var(--color-border)] [&_code]:px-1 [&_code]:py-0.5",
        "[&_pre]:my-3 [&_pre]:p-3 [&_pre]:bg-[var(--color-bg-subtle)] [&_pre]:border [&_pre]:border-[var(--color-border)] [&_pre]:overflow-x-auto [&_pre]:text-[12.5px]",
        "[&_pre_code]:bg-transparent [&_pre_code]:border-0 [&_pre_code]:p-0",
        "[&_hr]:my-4 [&_hr]:border-[var(--color-border)]",
        "[&_table]:my-3 [&_table]:w-full [&_table]:border-collapse [&_table]:text-sm",
        "[&_th]:border [&_th]:border-[var(--color-border)] [&_th]:bg-[var(--color-bg-subtle)] [&_th]:p-2 [&_th]:text-left [&_th]:font-mono [&_th]:text-[11px] [&_th]:uppercase [&_th]:tracking-wider",
        "[&_td]:border [&_td]:border-[var(--color-border)] [&_td]:p-2",
        className ?? "",
      ].join(" ")}
    >
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{content}</ReactMarkdown>
    </div>
  );
}

export const MarkdownText = memo(MarkdownTextInner);
