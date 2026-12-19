/** A line of syntax-colored tokens (plain text until the highlighter has run). */
import type { Token } from "../lib/highlight";

export function Tokens({ tokens, text }: { tokens?: Token[]; text: string }) {
  if (!tokens) return <>{text || "​"}</>;
  if (!tokens.length) return <>{"​"}</>;
  return (
    <>
      {tokens.map((t, i) => (
        <span key={i} style={{ color: t.color, fontStyle: t.style && t.style & 1 ? "italic" : undefined, fontWeight: t.style && t.style & 2 ? 600 : undefined }}>
          {t.text}
        </span>
      ))}
    </>
  );
}
