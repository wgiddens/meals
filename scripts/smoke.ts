/**
 * Checks against a throwaway embedded database: the sign-in gate's pure
 * decisions (gateMode, devOwnerAllowed, authAllowedHosts, safeReturnPath),
 * that every Server Action checks for a member, the seeded favourites, and the
 * dev owner.
 *   npm run smoke
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.PGLITE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "meals-smoke-"));
delete process.env.DATABASE_URL;

async function main() {
  const assert = (cond: unknown, msg: string) => {
    if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
    console.log(`ok - ${msg}`);
  };

  // The sign-in return path must never point off-site, or back to sign-in.
  const { safeReturnPath, gateMode, devOwnerAllowed, authAllowedHosts, authProtocol } = await import("@/lib/gate");
  for (const bad of [
    "//evil.example",
    "/\\evil.example",
    "/%5Cevil.example",
    "https://evil.example",
    "/plan\u0000",
    "/sign-in?next=%2Fplan",
    "/sign-in/",
    "",
    undefined,
  ]) {
    assert(safeReturnPath(bad) === "/", `return path ${JSON.stringify(bad)} falls back to /`);
  }
  assert(safeReturnPath("/settings?x=1") === "/settings?x=1", "return path /settings?x=1 is allowed");
  assert(safeReturnPath("/meals/abc/edit") === "/meals/abc/edit", "return path /meals/abc/edit is allowed");

  // Who is let in, decided from the environment alone. Production is checked
  // first: no sign-in configuration can make it reach the dev owner.
  const google = { VERCEL_CONNECT_GOOGLE: "oauth/meals-google" };
  const production = {
    NODE_ENV: "production",
    VERCEL_ENV: "production",
    BETTER_AUTH_URL: "https://meals.example",
    VERCEL_PROJECT_PRODUCTION_URL: "meals-fam.vercel.app",
    VERCEL_URL: "meals-prd123-fam.vercel.app",
  };
  const gateCases: [Record<string, string | undefined>, string][] = [
    [{ NODE_ENV: "development" }, "dev-owner"],
    [{}, "dev-owner"],
    [{ NODE_ENV: "test", VERCEL_CONNECT_GOOGLE: " " }, "dev-owner"],
    [{ NODE_ENV: "development", ...google }, "sign-in"],
    [{ NODE_ENV: "development", VERCEL_ENV: "development", ...google }, "sign-in"],
    [{ NODE_ENV: "development", VERCEL_ENV: "development" }, "dev-owner"],
    [{ NODE_ENV: "production" }, "closed"],
    [{ NODE_ENV: "production", BETTER_AUTH_SECRET: "s" }, "closed"],
    [{ NODE_ENV: "production", ...google, BETTER_AUTH_SECRET: "s" }, "closed"],
    [{ ...production, BETTER_AUTH_SECRET: "s" }, "closed"],
    [{ ...production, ...google }, "closed"],
    [{ ...production, ...google, BETTER_AUTH_SECRET: " " }, "closed"],
    [{ ...production, ...google, BETTER_AUTH_SECRET: "s", BETTER_AUTH_URL: undefined }, "closed"],
    [{ ...production, ...google, BETTER_AUTH_SECRET: "s", BETTER_AUTH_URL: "not a url" }, "closed"],
    [{ ...production, ...google, BETTER_AUTH_SECRET: "s", BETTER_AUTH_URL: "http://meals.example" }, "closed"],
    [{ ...production, ...google, BETTER_AUTH_SECRET: "s" }, "sign-in"],
    [{ NODE_ENV: "production", VERCEL_ENV: "preview", VERCEL_URL: "meals-abc123-fam.vercel.app", ...google, BETTER_AUTH_SECRET: "s" }, "sign-in"],
  ];
  for (const [env, expected] of gateCases) {
    assert(gateMode(env) === expected, `gateMode(${JSON.stringify(env)}) is ${expected}`);
    assert(
      devOwnerAllowed(env) === (expected === "dev-owner"),
      `devOwnerAllowed(${JSON.stringify(env)}) is ${expected === "dev-owner"}`,
    );
  }

  // The hosts Better Auth accepts requests on, decided from the environment
  // alone: production's own addresses, a preview's own two, localhost only
  // outside production, and never a wildcard.
  const sameHosts = (env: Record<string, string | undefined>, expected: string[]) =>
    JSON.stringify(authAllowedHosts(env)) === JSON.stringify(expected);
  assert(
    sameHosts(production, ["meals.example", "meals-fam.vercel.app"]),
    "production allows BETTER_AUTH_URL's host and the production domain, not its per-deployment address",
  );
  assert(
    sameHosts({ ...production, BETTER_AUTH_URL: undefined }, []) &&
      sameHosts({ ...production, BETTER_AUTH_URL: "not a url" }, []) &&
      sameHosts({ ...production, BETTER_AUTH_URL: "http://meals.example" }, []),
    "production allows no host at all without a valid https BETTER_AUTH_URL, even with VERCEL_PROJECT_PRODUCTION_URL set",
  );
  assert(
    sameHosts({ ...production, BETTER_AUTH_URL: "https://*.vercel.app", VERCEL_PROJECT_PRODUCTION_URL: "*.vercel.app" }, []),
    "production never allows a wildcard host",
  );
  assert(
    sameHosts({ ...production, VERCEL_BRANCH_URL: "meals-git-main-fam.vercel.app" }, ["meals.example", "meals-fam.vercel.app"]),
    "production never allows a branch or preview address",
  );
  assert(
    sameHosts(
      { NODE_ENV: "production", VERCEL_ENV: "preview", VERCEL_URL: "meals-abc123-fam.vercel.app", VERCEL_BRANCH_URL: "meals-git-feature-fam.vercel.app", BETTER_AUTH_URL: "https://meals.example" },
      ["meals-abc123-fam.vercel.app", "meals-git-feature-fam.vercel.app"],
    ),
    "a preview allows exactly its own per-deployment and branch addresses",
  );
  assert(
    sameHosts({ NODE_ENV: "development" }, ["localhost:*", "127.0.0.1:*"]) &&
      sameHosts({ NODE_ENV: "development", VERCEL_ENV: "development" }, ["localhost:*", "127.0.0.1:*"]),
    "local development allows localhost and 127.0.0.1 on any port",
  );
  assert(sameHosts({ NODE_ENV: "production" }, []), "a production build outside Vercel allows no host");
  assert(
    authProtocol({ NODE_ENV: "production", VERCEL_ENV: "production" }) === "https" &&
      authProtocol({ NODE_ENV: "production", VERCEL_ENV: "preview" }) === "https" &&
      authProtocol({ NODE_ENV: "development", VERCEL_ENV: "development" }) === "auto" &&
      authProtocol({ NODE_ENV: "development", VERCEL_ENV: "preview" }) === "auto",
    "deployed builds resolve https; local runs take the protocol from the request",
  );


  // Every exported Server Action starts with requireMember() (or
  // requireOwner()), in every "use server" file under src. Read from source
  // because calling them needs a Next.js request. The scan fails closed: an
  // export it cannot check, or a "use server" anywhere but the top of a file,
  // is a problem rather than something to skip.
  const USE_SERVER = /["']use server["']/g;
  // The family page's actions are owner-only: requireMember() is not enough.
  // The rule covers every file under the folder, so moving, splitting or
  // renaming the actions file cannot drop it back to the weaker rule.
  const OWNER_ONLY_DIR = "src/app/family/";
  const ownerOnlyFile = (rel: string) => rel.startsWith(OWNER_ONLY_DIR);
  /** Problems with a file's Server Actions; empty when every one is guarded. */
  const scanServerActions = (source: string, ownerOnly = false): { problems: string[]; actions: number } => {
    const guard = ownerOnly ? "Owner" : "(?:Member|Owner)";
    const guardName = ownerOnly ? "requireOwner()" : "requireMember() or requireOwner()";
    // The directive must come first, after any comments and blank lines.
    const body = source.replace(/^(?:\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*/, "");
    const topLevel = /^["']use server["']\s*;?/.test(body);
    const directives = source.match(USE_SERVER)?.length ?? 0;
    const problems: string[] = [];
    if (directives > (topLevel ? 1 : 0)) {
      problems.push('"use server" appears other than as the first statement of the file');
    }
    if (!topLevel) return { problems, actions: 0 };
    let actions = 0;
    for (const match of source.matchAll(/\bexport\s+([^\n]*)/g)) {
      const rest = match[1];
      if (/^(type|interface)\s/.test(rest)) continue;
      const fn = /^async\s+function\s+(\w+)\s*\(/.exec(rest);
      if (!fn) {
        problems.push(`export the scan cannot check: "export ${rest.trim().slice(0, 40)}"`);
        continue;
      }
      const guarded = new RegExp(
        `^async\\s+function\\s+${fn[1]}\\s*\\([^)]*\\)[^{]*\\{\\s*(const\\s+\\w+\\s*=\\s*)?await\\s+require${guard}\\(\\);`,
      );
      if (!guarded.test(source.slice(match.index + "export ".length).replace(/^\s+/, ""))) {
        problems.push(`Server Action ${fn[1]} does not start with ${guardName}`);
      }
      actions++;
    }
    return { problems, actions };
  };

  // Each way round the scan that review found must now be a problem.
  const guardedAction = 'export async function ok(formData: FormData) {\n  await requireMember();\n}\n';
  const bypasses: [string, string][] = [
    ["an exported arrow function", `"use server";\n${guardedAction}export const x = async () => {};\n`],
    ["a comment before the directive", `// actions\n/* more */\n"use server";\nexport async function bad() {\n  return 1;\n}\n`],
    ["export default", `"use server";\n${guardedAction}export default async function () {}\n`],
    ["export { ... }", `"use server";\n${guardedAction}async function y() {}\nexport { y };\n`],
    ["an inline directive in a page", `export default function Page() {\n  async function act() {\n    "use server";\n  }\n  return null;\n}\n`],
    ["an unguarded action", `"use server";\nexport async function bad(formData: FormData) {\n  console.log(formData);\n  await requireMember();\n}\n`],
  ];
  for (const [label, fixture] of bypasses) {
    assert(scanServerActions(fixture).problems.length > 0, `the action scan catches ${label}`);
  }
  const fine = scanServerActions(`/** Actions. */\n"use server";\nexport type T = 1;\n${guardedAction}`);
  assert(fine.problems.length === 0 && fine.actions === 1, "the action scan accepts a guarded action after a comment");
  const memberGuarded = `"use server";\n${guardedAction}`;
  const ownerGuarded = `"use server";\nexport async function rename(formData: FormData) {\n  const owner = await requireOwner();\n}\n`;
  for (const file of ["src/app/family/actions.ts", "src/app/family/members/invite-actions.ts"]) {
    assert(
      scanServerActions(memberGuarded, ownerOnlyFile(file)).problems.length > 0,
      `the action scan refuses an action in ${file} that starts with requireMember()`,
    );
    const ownerScan = scanServerActions(ownerGuarded, ownerOnlyFile(file));
    assert(
      ownerScan.problems.length === 0 && ownerScan.actions === 1,
      `the action scan accepts an action in ${file} that starts with requireOwner()`,
    );
  }
  for (const file of ["src/app/familyx/actions.ts", "src/app/plan/actions.ts"]) {
    assert(
      scanServerActions(memberGuarded, ownerOnlyFile(file)).problems.length === 0,
      `the action scan keeps requireMember() enough in ${file}, outside ${OWNER_ONLY_DIR}`,
    );
  }

  const sourceFiles = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) return sourceFiles(full);
      return /\.(ts|tsx|js|jsx|mjs)$/.test(e.name) ? [full] : [];
    });
  let actionCount = 0;
  const actionProblems: string[] = [];
  for (const file of sourceFiles(path.join(process.cwd(), "src"))) {
    const rel = path.relative(process.cwd(), file).split(path.sep).join("/");
    const { problems, actions } = scanServerActions(fs.readFileSync(file, "utf8"), ownerOnlyFile(rel));
    actionProblems.push(...problems.map((p) => `${rel}: ${p}`));
    actionCount += actions;
  }
  assert(
    actionProblems.length === 0,
    `every Server Action under src starts with requireMember() or requireOwner(), and with requireOwner() under ${OWNER_ONLY_DIR}${
      actionProblems.length ? `:\n  ${actionProblems.join("\n  ")}` : ""
    }`,
  );
  assert(actionCount >= 6, `found the Server Actions to check (${actionCount})`);

  // A fresh database starts with the eight favourites the seed migration adds.
  const { listMeals, getMeal } = await import("@/lib/meals");
  const { mealIngredients } = await import("@/db/schema");
  const { count } = await import("drizzle-orm");
  const seeded = await listMeals();
  assert(
    JSON.stringify(seeded.map(({ name, effort }) => ({ name, effort }))) ===
      JSON.stringify([
        { name: "Alfredo", effort: "quick" },
        { name: "Breakfast for dinner (pancakes or waffles)", effort: "quick" },
        { name: "Chicken and gnocchi soup", effort: "normal" },
        { name: "Hamburgers", effort: "normal" },
        { name: "Lasagna", effort: "normal" },
        { name: "Shannon's barbecue chicken", effort: "normal" },
        { name: "Steak on the grill", effort: "normal" },
        { name: "Tacos", effort: "quick" },
      ]),
    "a fresh database lists the eight seeded favourites with their effort tags",
  );
  const [{ ingredientRows }] = await (await (await import("@/db")).getDb())
    .select({ ingredientRows: count() })
    .from(mealIngredients);
  assert(ingredientRows === 47, `the seeded favourites have all 47 ingredient lines (${ingredientRows})`);
  const steak = await getMeal(seeded[6].id);
  assert(
    JSON.stringify(steak?.ingredients) === JSON.stringify(["steaks", "steak seasoning", "potatoes", "butter"]),
    "a seeded meal's ingredient lines come back in order",
  );

  // The dev owner is created on first use, with the family row, and reused.
  const { ensureDevOwner, DEV_OWNER } = await import("@/lib/member");
  const { listFamily } = await import("@/lib/family");
  const devOwner = await ensureDevOwner();
  assert(
    devOwner.id === DEV_OWNER.id && devOwner.role === "owner" && devOwner.email === DEV_OWNER.email,
    "the dev owner is created on first use with role owner",
  );
  const familyAfterDevOwner = await listFamily();
  assert(
    familyAfterDevOwner.members.length === 1 && familyAfterDevOwner.members[0].id === DEV_OWNER.id,
    "the dev owner is the family's only member",
  );
  const [againA, againB] = await Promise.all([ensureDevOwner(), ensureDevOwner()]);
  assert(
    againA.id === DEV_OWNER.id && againB.id === DEV_OWNER.id && (await listFamily()).members.length === 1,
    "later calls, even at once, reuse the same dev owner",
  );
  // An owner who signed in for real (while Google was configured) is used as is.
  const { getDb, schema } = await import("@/db");
  const { eq } = await import("drizzle-orm");
  const smokeDb = await getDb();
  await smokeDb.delete(schema.user).where(eq(schema.user.id, DEV_OWNER.id));
  await smokeDb
    .insert(schema.user)
    .values({ id: "real-owner", name: "Real", email: "real@example.com", emailVerified: true, role: "owner" });
  const reused = await ensureDevOwner();
  assert(
    reused.id === "real-owner" && (await listFamily()).members.length === 1,
    "with an owner already present, the dev shortcut uses that owner and creates no other",
  );

  console.log("\nAll smoke checks passed.");
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
