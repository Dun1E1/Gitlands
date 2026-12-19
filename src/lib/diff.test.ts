import { describe, expect, it } from "vitest";
import { languageFor, parseDiff } from "./diff";

describe("diff parsing", () => {
  it("numbers old and new lines across hunks", () => {
    const d = parseDiff(`diff --git a/a.ts b/a.ts
index 1111..2222 100644
--- a/a.ts
+++ b/a.ts
@@ -1,3 +1,3 @@ function f() {
 one
-two
+TWO
 three
@@ -10,2 +10,3 @@
 ten
+ten and a half
 eleven
\\ No newline at end of file
`);
    expect(d.added).toBe(2);
    expect(d.removed).toBe(1);
    expect(d.rows.map((r) => [r.kind, r.old ?? null, r.new ?? null, r.text])).toEqual([
      ["hunk", null, null, "@@ -1,3 +1,3 @@ function f() {"],
      ["ctx", 1, 1, "one"],
      ["del", 2, null, "two"],
      ["add", null, 2, "TWO"],
      ["ctx", 3, 3, "three"],
      ["hunk", null, null, "@@ -10,2 +10,3 @@"],
      ["ctx", 10, 10, "ten"],
      ["add", null, 11, "ten and a half"],
      ["ctx", 11, 12, "eleven"],
    ]);
  });

  it("explains new, binary and renamed files", () => {
    expect(parseDiff("diff --git a/x b/x\nnew file\nBinary files /dev/null and b/x differ\n").rows.map((r) => r.text)).toEqual([
      "New file",
      "Binary file — no line-by-line changes to show.",
    ]);
    expect(parseDiff("diff --git a/a b/b\nsimilarity index 100%\nrename from a\nrename to b\n").rows).toEqual([{ kind: "note", text: "Renamed from a" }]);
    expect(parseDiff("").rows).toEqual([]);
  });

  it("reads conflict (combined) diffs", () => {
    const d = parseDiff("diff --cc p.go\n@@@ -1,1 -1,1 +1,5 @@@\n++<<<<<<< HEAD\n +const taxRate = 0.16\n  package x\n");
    expect(d.rows.slice(1).map((r) => [r.kind, r.text])).toEqual([
      ["add", "<<<<<<< HEAD"],
      ["add", "const taxRate = 0.16"],
      ["ctx", "package x"],
    ]);
  });
});

describe("languages", () => {
  const known = new Set(["typescript", "ts", "tsx", "go", "python", "py", "docker", "make", "hcl", "json", "md", "rust", "rs", "toml"]);
  it("picks a language from the name or extension", () => {
    expect(languageFor("web/src/App.tsx", known)).toBe("tsx");
    expect(languageFor("a/b.mts", known)).toBe("typescript");
    expect(languageFor("main.go", known)).toBe("go");
    expect(languageFor("infra/main.tf", known)).toBe("hcl");
    expect(languageFor("Dockerfile", known)).toBe("docker");
    expect(languageFor("Makefile", known)).toBe("make");
    expect(languageFor("LICENSE", known)).toBe("");
    expect(languageFor("notes.txt", known)).toBe("");
    expect(languageFor("weird.zzz", known)).toBe("");
    expect(languageFor(".bashrc", known)).toBe("");
  });
});
