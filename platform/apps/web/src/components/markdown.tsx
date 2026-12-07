import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { CodeBlock } from "@/components/code-block";
import { CopyCode } from "@/components/copy-code";
import { rehypeHighlightPlugin } from "@/lib/highlight";
import { rehypeCopyable } from "@/lib/rehype-copyable";

/**
 * Markdown for question stems and explanations: no raw HTML, links open in a new tab, code highlighted.
 * `copyable` (lab and mock task text): inline code copies itself when clicked, as in the exam, so learners
 * can paste namespaces, names, paths and commands into the terminal. Left off where text sits inside a
 * control, such as a quiz answer's label.
 */
export function Markdown({ children, className, copyable = false }: { children: string; className?: string; copyable?: boolean }) {
  return (
    <div className={`md-inline ${className ?? ""}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={copyable ? [rehypeHighlightPlugin, rehypeCopyable] : [rehypeHighlightPlugin]}
        components={{
          a: ({ href, children: c }) => (
            <a href={href} target="_blank" rel="noreferrer">
              {c}
            </a>
          ),
          pre: ({ node: _node, ...props }) => <CodeBlock {...props} />,
          code: ({ node: _node, ...props }) => ("data-copy" in props ? <CopyCode {...props} /> : <code {...props} />),
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
