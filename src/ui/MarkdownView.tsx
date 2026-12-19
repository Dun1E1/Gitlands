/**
 * A Markdown file as it reads on GitHub: headings, lists, tables, task lists, code blocks with
 * syntax colors, and the repo's own images. Raw HTML in the file is allowed but sanitized, and
 * links go where they should: web pages to the browser, headings within the preview, other files
 * of the repo to this viewer.
 */
import { useEffect, useMemo, useRef, useState, type ComponentProps, type MouseEvent, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import { highlightLines, type Token } from "../lib/highlight";
import { resolveLink, resolvePath, slugify } from "../lib/markdown";
import { useApp } from "../store";
import { Tokens } from "./Tokens";

const schema = {
  ...defaultSchema,
  attributes: {
    ...defaultSchema.attributes,
    "*": [...(defaultSchema.attributes?.["*"] ?? []), "align"],
    img: [...(defaultSchema.attributes?.img ?? []), "width", "height", "align"],
  },
};

function isTauri() {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

async function openExternal(url: string) {
  if (isTauri()) {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
  } else window.open(url, "_blank", "noopener");
}

function safeDecode(s: string) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (node && typeof node === "object" && "props" in node) return textOf((node.props as { children?: ReactNode }).children);
  return "";
}

/** A fenced code block, colored like the code viewer. */
function CodeBlock({ code, lang }: { code: string; lang: string | null }) {
  const lines = useMemo(() => code.replace(/\n$/, "").split("\n"), [code]);
  const [tokens, setTokens] = useState<Token[][] | null>(null);
  useEffect(() => {
    let alive = true;
    setTokens(null);
    if (lang) void highlightLines(lines.join("\n"), `x.${lang}`).then((t) => alive && setTokens(t));
    return () => {
      alive = false;
    };
  }, [lines, lang]);
  return (
    <pre>
      <code>
        {lines.map((l, i) => (
          <div key={i}>
            <Tokens tokens={tokens?.[i]} text={l} />
          </div>
        ))}
      </code>
    </pre>
  );
}

/** An image from the web, or from the repo (read through the backend, at the viewed commit). */
function RepoImage({ src, alt, from, rev, ...rest }: ComponentProps<"img"> & { from: string; rev?: string }) {
  const backend = useApp((s) => s.backend);
  const root = useApp((s) => s.root);
  const href = typeof src === "string" ? src.trim() : "";
  const web = /^https:\/\//i.test(href);
  const local = !web && !/^[a-z][a-z0-9+.-]*:/i.test(href) && !href.startsWith("//") ? resolvePath(from, safeDecode(href.split(/[?#]/)[0])) : null;
  const [url, setUrl] = useState<string | null>(web ? href : null);
  const [failed, setFailed] = useState(!web && !local);
  useEffect(() => {
    if (web || !local || !backend || !root) return;
    let alive = true;
    backend.readImage(root, local, rev).then(
      (u) => alive && setUrl(u),
      () => alive && setFailed(true),
    );
    return () => {
      alive = false;
    };
  }, [web, local, backend, root, rev]);
  if (failed) return <span className="md-img-missing" title={href}>🖼 {alt || href}</span>;
  if (!url) return <span className="md-img-loading" />;
  return <img {...rest} src={url} alt={alt} referrerPolicy="no-referrer" onError={() => setFailed(true)} />;
}

type HastNode = { type: string; tagName?: string; value?: string; properties?: Record<string, unknown>; children?: HastNode[] };

function hastText(n: HastNode): string {
  return n.type === "text" ? (n.value ?? "") : (n.children ?? []).map(hastText).join("");
}

/** Heading ids, GitHub style (a repeated heading gets -1, -2, …). Runs after the sanitizer. */
function rehypeHeadingIds() {
  return (tree: HastNode) => {
    const seen = new Map<string, number>();
    const walk = (n: HastNode) => {
      if (n.type === "element" && /^h[1-6]$/.test(n.tagName ?? "")) {
        const base = slugify(hastText(n));
        const k = seen.get(base) ?? 0;
        seen.set(base, k + 1);
        n.properties = { ...n.properties, id: k ? `${base}-${k}` : base };
      }
      n.children?.forEach(walk);
    };
    walk(tree);
  };
}

export default function MarkdownView({ text, path, rev }: { text: string; path: string; rev?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const openViewer = useApp((s) => s.openViewer);
  const flyTo = useApp((s) => s.flyTo);
  const closeViewer = useApp((s) => s.closeViewer);

  const scrollTo = (id: string) => {
    // Headings carry GitHub's ids; ids and names from raw HTML are prefixed by the sanitizer.
    const ids = [id, slugify(id), `user-content-${id}`];
    const el = ids.map((i) => box.current?.querySelector(`[id="${CSS.escape(i)}"], [name="${CSS.escape(i)}"]`)).find(Boolean);
    el?.scrollIntoView({ block: "start", behavior: "smooth" });
  };

  const follow = (e: MouseEvent, href: string) => {
    e.preventDefault();
    const to = resolveLink(path, href);
    if (!to) return;
    if (to.kind === "external") void openExternal(to.url);
    else if (to.kind === "anchor") scrollTo(to.id);
    else {
      const main = useApp.getState().worlds.find((w) => w.kind === "main");
      const node = main && Object.values(main.snapshot.nodes).find((n) => n.path === to.path);
      if (node?.kind === "dir" || to.path === "") {
        closeViewer();
        if (node) void flyTo({ world: "main", id: node.id }, { pin: true });
      } else {
        const line = to.anchor?.match(/^L(\d+)(?:-L(\d+))?$/);
        openViewer(to.path, line ? { tab: "code", lines: [+line[1], +(line[2] ?? line[1])] } : {});
      }
    }
  };

  const components: Components = {
    a: ({ href, children, node: _node, ...rest }) => (
      <a {...rest} href={href} onClick={(e) => href && follow(e, href)} title={href}>
        {children}
      </a>
    ),
    img: ({ node: _node, ...rest }) => <RepoImage {...rest} from={path} rev={rev} />,
    pre: ({ children }) => {
      const child = Array.isArray(children) ? children[0] : children;
      const props = (child && typeof child === "object" && "props" in child ? child.props : {}) as { className?: string; children?: ReactNode };
      const lang = /language-([\w+#-]+)/.exec(props.className ?? "")?.[1] ?? null;
      return <CodeBlock code={textOf(props.children)} lang={lang} />;
    },
  };

  return (
    <div className="markdown-body" ref={box} data-testid="viewer-preview">
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeRaw, [rehypeSanitize, schema], rehypeHeadingIds]} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
}
