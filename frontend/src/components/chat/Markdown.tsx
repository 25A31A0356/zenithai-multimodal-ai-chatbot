import { memo, useState, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import { Check, Copy } from 'lucide-react';
import { copyText } from '@/utils/clipboard';

function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (node && typeof node === 'object' && 'props' in node) return textOf((node as { props: { children?: ReactNode } }).props.children);
  return '';
}

function CodeBlock({ children, language }: { children: ReactNode; language: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="not-prose group/code my-3 overflow-hidden rounded-xl border border-white/10 bg-[#1b1a2e]">
      <div className="flex items-center justify-between bg-white/5 px-3 py-1.5 text-xs text-zinc-300">
        <span className="font-mono">{language || 'code'}</span>
        <button
          type="button"
          onClick={async () => {
            if (await copyText(textOf(children))) {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }
          }}
          className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 hover:bg-white/10"
          aria-label="Copy code"
        >
          {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="scrollbar-thin overflow-x-auto p-4 text-[13px] leading-relaxed">{children}</pre>
    </div>
  );
}

const components: Components = {
  pre: ({ children }) => {
    const child = Array.isArray(children) ? children[0] : children;
    const cls = (child as { props?: { className?: string } })?.props?.className ?? '';
    const language = /language-([\w-]+)/.exec(cls)?.[1] ?? '';
    return <CodeBlock language={language}>{children}</CodeBlock>;
  },
  code: ({ className, children, ...props }) => (
    <code className={className ?? 'rounded bg-muted px-1.5 py-0.5 font-mono text-[0.85em] before:content-none after:content-none'} {...props}>
      {children}
    </code>
  ),
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="text-primary underline underline-offset-2">
      {children}
    </a>
  ),
  table: ({ children }) => (
    <div className="my-3 overflow-x-auto rounded-lg border">
      <table className="my-0! w-full text-sm">{children}</table>
    </div>
  ),
  img: ({ alt }) => <span className="text-muted-foreground">[image: {alt}]</span>,
};

// Only allow safe link protocols (react-markdown already strips raw HTML: it never renders it).
const safeUrl = (url: string) => (/^(https?:|mailto:|#|\/)/i.test(url) ? url : '');

/** XSS-safe markdown: raw HTML is not rendered, links are sanitized, images aren't loaded. */
export const Markdown = memo(function Markdown({ content }: { content: string }) {
  return (
    <div className="prose prose-sm max-w-none break-words dark:prose-invert prose-p:my-2 prose-pre:my-0 prose-pre:bg-transparent prose-pre:p-0 prose-headings:mt-4 prose-headings:mb-2 prose-li:my-0.5 prose-th:px-3 prose-th:py-2 prose-td:px-3 prose-td:py-2 prose-thead:bg-muted/50">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeHighlight, { detect: true }]]}
        components={components}
        urlTransform={safeUrl}
        skipHtml
      >
        {content}
      </ReactMarkdown>
    </div>
  );
});
