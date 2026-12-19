import { describe, expect, it } from "vitest";
import { isMarkdown, resolveLink, resolvePath, slugify } from "./markdown";

describe("markdown links", () => {
  it("knows Markdown files", () => {
    expect(isMarkdown("README.md")).toBe(true);
    expect(isMarkdown("docs/Guide.MARKDOWN")).toBe(true);
    expect(isMarkdown("src/a.ts")).toBe(false);
  });

  it("sends web links to the browser and anchors to headings", () => {
    expect(resolveLink("README.md", "https://example.com/x")).toEqual({ kind: "external", url: "https://example.com/x" });
    expect(resolveLink("README.md", "mailto:a@b.c")).toEqual({ kind: "external", url: "mailto:a@b.c" });
    expect(resolveLink("README.md", "#getting-started")).toEqual({ kind: "anchor", id: "getting-started" });
  });

  it("resolves repo paths next to the file, or from the top with /", () => {
    expect(resolveLink("docs/guide.md", "setup.md")).toEqual({ kind: "repo", path: "docs/setup.md", anchor: null });
    expect(resolveLink("docs/guide.md", "../src/main.ts#L10")).toEqual({ kind: "repo", path: "src/main.ts", anchor: "L10" });
    expect(resolveLink("docs/guide.md", "/LICENSE")).toEqual({ kind: "repo", path: "LICENSE", anchor: null });
    expect(resolveLink("docs/guide.md", "./my%20notes.md?plain=1")).toEqual({ kind: "repo", path: "docs/my notes.md", anchor: null });
    expect(resolveLink("docs/guide.md", "guide.md#faq")).toEqual({ kind: "anchor", id: "faq" });
    expect(resolvePath("a/b.md", "../..")).toBeNull();
  });

  it("refuses links that could run code or leave the repo", () => {
    expect(resolveLink("README.md", "javascript:alert(1)")).toBeNull();
    expect(resolveLink("README.md", "JaVaScRiPt:alert(1)")).toBeNull();
    expect(resolveLink("README.md", "file:///etc/passwd")).toBeNull();
    expect(resolveLink("README.md", "//evil.example/x")).toBeNull();
    expect(resolveLink("README.md", "../../outside.md")).toBeNull();
  });

  it("makes GitHub-style heading anchors", () => {
    expect(slugify("Getting Started!")).toBe("getting-started");
    expect(slugify("API: v2 (beta)")).toBe("api-v2-beta");
    expect(slugify("Über café")).toBe("über-café");
  });
});
