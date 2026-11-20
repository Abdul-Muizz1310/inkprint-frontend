import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Toolchain constraints that only ever surface as a symptom that does not name them.
 *
 * - react/react-dom (and their @types) and playwright/@playwright/test must declare the same
 *   range. A react/react-dom skew breaks every component suite; a playwright skew reports
 *   "No tests found". `.github/dependabot.yml` groups each family; this catches a split that
 *   arrives another way (a hand edit, a group that stops matching after a rename).
 * - `next build` resolves `typescript/lib/typescript.js`, which TypeScript 7 (the Go rewrite)
 *   does not ship, so a `typescript: ^7` bump fails with "do not have the required package(s)
 *   installed" — a missing-dependency message for an unsupported major.
 * - @types/node must not run ahead of the Node major ci.yml installs: types that describe APIs
 *   the runtime lacks compile cleanly and fail, if at all, only at execution time.
 *
 * See knowledge lesson "Dependabot splits what must move together, and groups what must not".
 */

const repoRoot = resolve(__dirname, "..");
const read = (relativePath: string) => readFileSync(resolve(repoRoot, relativePath), "utf8");

type PackageJson = {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

const pkg = JSON.parse(read("package.json")) as PackageJson;
const declared: Record<string, string> = { ...pkg.dependencies, ...pkg.devDependencies };

/** Leading major of an npm range such as `^5`, `~5.9.3`, `5.x` or `16.4.6`. */
function majorOf(range: string): number {
  const match = /(\d+)/.exec(range);
  if (!match) throw new Error(`cannot read a major version from ${range}`);
  return Number(match[1]);
}

const LOCKSTEP_FAMILIES: ReadonlyArray<readonly string[]> = [
  ["react", "react-dom"],
  ["@types/react", "@types/react-dom"],
  ["playwright", "@playwright/test"],
];

describe("version-locked dependency families", () => {
  it.each(LOCKSTEP_FAMILIES.map((family) => [family.join(" + "), family] as const))(
    "%s declare the same range",
    (_label, family) => {
      const ranges = family.map((name) => declared[name]);
      expect(ranges.every(Boolean), `${family.join(" and ")} must be declared together`).toBe(true);
      expect(
        new Set(ranges).size,
        `${family.map((n) => `${n}@${declared[n]}`).join(", ")} must declare the same range`,
      ).toBe(1);
    },
  );
});

describe("toolchain majors", () => {
  it("keeps typescript below 7, the first major next build cannot load", () => {
    expect(majorOf(declared.typescript ?? "")).toBeLessThan(7);
  });

  it("keeps @types/node on the Node major ci.yml installs", () => {
    const pinned = [...read(".github/workflows/ci.yml").matchAll(/node-version:\s*(\d+)/g)].map(
      (m) => Number(m[1]),
    );
    expect(pinned.length, "ci.yml must pin node-version").toBeGreaterThan(0);
    expect(new Set(pinned).size, `ci.yml pins conflicting node versions: ${pinned}`).toBe(1);
    expect(
      majorOf(declared["@types/node"] ?? ""),
      `@types/node ${declared["@types/node"]} must match the Node ${pinned[0]} ci.yml installs`,
    ).toBe(pinned[0]);
  });
});

describe("dependabot", () => {
  const config = read(".github/dependabot.yml");

  it("ignores TypeScript 7 and later", () => {
    expect(config).toMatch(
      /-\s*dependency-name:\s*"typescript"\s*\n\s*versions:\s*\[\s*">=7"\s*\]/,
    );
  });

  it("ignores @types/node majors, which must follow ci.yml's Node by hand", () => {
    expect(config).toMatch(
      /-\s*dependency-name:\s*"@types\/node"\s*\n\s*update-types:\s*\[\s*"version-update:semver-major"\s*\]/,
    );
  });
});
