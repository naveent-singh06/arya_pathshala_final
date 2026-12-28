import React, { memo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { Check, Copy } from "lucide-react";
import "katex/dist/katex.min.css";
import { normalizeMath } from "./chatText";
import { copyToClipboard } from "./clipboard";
import styles from "./Tutor.module.css";
import { ConceptDiagram } from "./StudyExtras";
import { parseTutorDiagram, isTrustedStudyUrl, isTutorDiagramLanguage } from "./studyResources";

const REMARK_PLUGINS = [remarkGfm, remarkMath];
const REHYPE_PLUGINS = [[rehypeKatex, { throwOnError: false, strict: false }]];

function textOf(node) {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (node && node.props) return textOf(node.props.children);
  return "";
}

function CodeBlock({ children }) {
  const [copied, setCopied] = useState(false);
  const code = textOf(children).replace(/\n$/, "");
  const isDiagram = React.isValidElement(children) && isTutorDiagramLanguage(children.props.className);
  const diagram = isDiagram ? parseTutorDiagram(code) : null;

  const handleCopy = async () => {
    if (await copyToClipboard(code)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };

  if (isDiagram) return diagram ? <ConceptDiagram diagram={diagram} /> : <p className={styles.studyHint}>Visual diagram unavailable. See the explanation above.</p>;

  return (
    <div className={styles.codeBlock}>
      <button type="button" className={styles.codeCopy} onClick={handleCopy} aria-label="Copy code">
        {copied ? <Check size={14} /> : <Copy size={14} />}
        <span>{copied ? "Copied" : "Copy"}</span>
      </button>
      <pre>{children}</pre>
    </div>
  );
}

const COMPONENTS = {
  pre: CodeBlock,
  table: ({ children }) => (
    <div className={styles.tableWrap}>
      <table>{children}</table>
    </div>
  ),
  a: ({ href, children }) => isTrustedStudyUrl(href) ? (
    <a href={href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{children}</a>
  ) : <span>{children} (unverified link)</span>,
  img: ({ alt }) => <span>{alt || "Unverified image"} (image not loaded)</span>,
};

/**
 * Renders tutor answers: Markdown, tables, code blocks and LaTeX math.
 * Raw HTML in the answer is NOT rendered (react-markdown escapes it).
 */
function MarkdownContent({ text }) {
  return (
    <div className={styles.markdown}>
      <ReactMarkdown remarkPlugins={REMARK_PLUGINS} rehypePlugins={REHYPE_PLUGINS} components={COMPONENTS}>
        {normalizeMath(text)}
      </ReactMarkdown>
    </div>
  );
}

export default memo(MarkdownContent);
