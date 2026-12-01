/**
 * Checks the favourites list's data layer against a throwaway embedded
 * database, which the migrations seed with the eight starting favourites.
 *   npm run check:meals      (also run by npm run smoke, and so by CI)
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "meals-meals-"));
process.env.PGLITE_DATA_DIR = dataDir;
process.on("exit", () => fs.rmSync(dataDir, { recursive: true, force: true }));
delete process.env.DATABASE_URL;

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
  console.log(`ok - ${msg}`);
}

async function main() {
  const { getDb, schema } = await import("@/db");
  const { listMeals } = await import("@/lib/meals");
  const db = await getDb();

  await db.insert(schema.meals).values({ name: "burrito bowl", effort: "pick-up" });
  const listed = (await listMeals()).map(({ name, effort }) => `${name}: ${effort}`);
  assert(
    JSON.stringify(listed) ===
      JSON.stringify([
        "Alfredo: quick",
        "Breakfast for dinner (pancakes or waffles): quick",
        "burrito bowl: pick-up",
        "Chicken and gnocchi soup: normal",
        "Hamburgers: normal",
        "Lasagna: normal",
        "Shannon's barbecue chicken: normal",
        "Steak on the grill: normal",
        "Tacos: quick",
      ]),
    `listMeals() lists every meal by name ignoring case, with its effort (got ${JSON.stringify(listed)})`,
  );

  const duplicate = await db
    .insert(schema.meals)
    .values({ name: "TACOS", effort: "quick" })
    .then(
      () => "inserted",
      () => "rejected",
    );
  assert(duplicate === "rejected", "a meal name that differs only in case is rejected");
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
