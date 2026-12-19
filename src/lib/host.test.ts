import { describe, expect, it } from "vitest";
import { repoRelative } from "./host";

describe("repoRelative", () => {
  it("finds files inside the repo", () => {
    expect(repoRelative("/home/me/repo", "/home/me/repo/src/a.ts")).toBe("src/a.ts");
    expect(repoRelative("C:/Code/Repo", "c:\\code\\repo\\src\\A.ts")).toBe("src/A.ts");
    expect(repoRelative("/home/me/repo/", "/home/me/repo")).toBe("");
  });
  it("refuses files outside it", () => {
    expect(repoRelative("/home/me/repo", "/home/me/repo2/a.ts")).toBeNull();
    expect(repoRelative("/home/me/repo", "/home/me/a.ts")).toBeNull();
    expect(repoRelative("/home/me/Repo", "/home/me/repo/a.ts")).toBeNull();
  });
});
