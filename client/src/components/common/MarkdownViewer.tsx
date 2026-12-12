import { Children, isValidElement, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import { cn } from "@/lib/utils";

interface MarkdownViewerProps {
  content: string;
  className?: string;
  headingIdPrefix?: string;
}

function extractNodeText(node: ReactNode): string {
  return Children.toArray(node)
    .map((child) => {
      if (typeof child === "string" || typeof child === "number") {
        return String(child);
      }
      if (isValidElement<{ children?: ReactNode }>(child)) {
        return extractNodeText(child.props.children);
      }
      return "";
    })
    .join("")
    .trim();
}

export function buildMarkdownHeadingId(prefix: string, headingText: string): string {
  return `${prefix}-${encodeURIComponent(headingText.trim())}`;
}

export function extractMarkdownH2Headings(content: string): string[] {
  const headings: string[] = [];
  const seen = new Set<string>();
  for (const line of content.split(/\r?\n/)) {
    const match = line.match(/^##\s+(.+?)\s*#*\s*$/);
    if (!match) {
      continue;
    }
    const text = match[1].replace(/\*\*|__|`/g, "").trim();
    if (!text || seen.has(text)) {
      continue;
    }
    seen.add(text);
    headings.push(text);
  }
  return headings;
}

export default function MarkdownViewer({ content, className, headingIdPrefix }: MarkdownViewerProps) {
  const components: Components = {
    h1: ({ children }) => (
      <h1 className="mb-3 mt-6 text-lg font-semibold tracking-tight text-foreground first:mt-0">
        {children}
      </h1>
    ),
    h2: ({ children }) => {
      const text = extractNodeText(children);
      const id = headingIdPrefix && text ? buildMarkdownHeadingId(headingIdPrefix, text) : undefined;
      return (
        <h2
          id={id}
          className="mb-2.5 mt-6 scroll-mt-24 border-b border-border/45 pb-1.5 text-[15px] font-semibold tracking-tight text-foreground first:mt-0"
        >
          {children}
        </h2>
      );
    },
    h3: ({ children }) => (
      <h3 className="mb-1.5 mt-4 text-sm font-semibold text-foreground first:mt-0">
        {children}
      </h3>
    ),
    h4: ({ children }) => (
      <h4 className="mb-1 mt-3 text-sm font-medium text-foreground first:mt-0">
        {children}
      </h4>
    ),
    p: ({ children }) => (
      <p className="my-2.5 text-sm leading-7 text-foreground/90 first:mt-0 last:mb-0">
        {children}
      </p>
    ),
    ul: ({ children }) => (
      <ul className="my-2.5 list-disc space-y-1.5 pl-5 text-sm leading-7 text-foreground/90 marker:text-primary/55 first:mt-0 last:mb-0">
        {children}
      </ul>
    ),
    ol: ({ children }) => (
      <ol className="my-2.5 list-decimal space-y-1.5 pl-5 text-sm leading-7 text-foreground/90 marker:text-muted-foreground first:mt-0 last:mb-0">
        {children}
      </ol>
    ),
    li: ({ children }) => (
      <li className="pl-0.5 [&>p]:my-1">
        {children}
      </li>
    ),
    strong: ({ children }) => (
      <strong className="font-semibold text-foreground">
        {children}
      </strong>
    ),
    em: ({ children }) => (
      <em className="italic text-foreground/90">
        {children}
      </em>
    ),
    blockquote: ({ children }) => (
      <blockquote className="my-3 rounded-r-lg border-l-2 border-primary/45 bg-muted/30 px-3.5 py-2 text-sm leading-6 text-muted-foreground [&>p]:my-0">
        {children}
      </blockquote>
    ),
    hr: () => <hr className="my-5 border-border/50" />,
    a: ({ href, children }) => (
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        className="text-primary underline underline-offset-4 transition-colors hover:text-primary/80"
      >
        {children}
      </a>
    ),
    pre: ({ children }) => (
      <pre className="my-3 max-w-full overflow-x-auto whitespace-pre-wrap break-words rounded-xl bg-muted/50 p-3.5 font-mono text-xs leading-6 text-foreground [&>code]:bg-transparent [&>code]:p-0">
        {children}
      </pre>
    ),
    code: ({ className: codeClassName, children }) => (
      <code
        className={cn(
          "break-all rounded bg-muted/70 px-1.5 py-0.5 font-mono text-[12.5px] text-foreground",
          codeClassName,
        )}
      >
        {children}
      </code>
    ),
    table: ({ children }) => (
      <div className="my-3 max-w-full overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          {children}
        </table>
      </div>
    ),
    thead: ({ children }) => (
      <thead className="border-b border-border/60 bg-muted/35 text-muted-foreground">
        {children}
      </thead>
    ),
    th: ({ children }) => (
      <th className="px-3 py-2 font-medium text-foreground">
        {children}
      </th>
    ),
    td: ({ children }) => (
      <td className="border-b border-border/40 px-3 py-2 text-foreground/90">
        {children}
      </td>
    ),
  };

  return (
    <div className={cn("min-w-0 max-w-none overflow-hidden break-words", className)}>
      <ReactMarkdown rehypePlugins={[rehypeHighlight]} components={components}>
        {content}
      </ReactMarkdown>
    </div>
  );
}
