import { asc, eq, sql } from "drizzle-orm";
import { getDb, isUniqueViolation } from "@/db";
import { mealEfforts, mealIngredients, meals, type Meal, type MealEffort } from "@/db/schema";

export type MealSummary = Pick<Meal, "id" | "name" | "effort">;

export type MealDetails = MealSummary & { ingredients: string[] };

export class MealError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MealError";
  }
}

export type NewMeal = {
  name: string;
  effort: string;
  ingredients: string;
};

const MAX_NAME_LENGTH = 100;

export async function listMeals(): Promise<MealSummary[]> {
  const db = await getDb();
  return db
    .select({ id: meals.id, name: meals.name, effort: meals.effort })
    .from(meals)
    .orderBy(asc(sql`lower(${meals.name})`));
}

function parseMeal(input: NewMeal): { name: string; effort: MealEffort; lines: string[] } {
  const name = input.name.trim().replace(/\s+/g, " ");
  if (!name) throw new MealError("Give the meal a name.");
  if (name.length > MAX_NAME_LENGTH) {
    throw new MealError(`Keep the name to ${MAX_NAME_LENGTH} characters or fewer.`);
  }
  if (!mealEfforts.includes(input.effort as MealEffort)) {
    throw new MealError("Pick quick, normal or pick-up.");
  }
  const lines = input.ingredients
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return { name, effort: input.effort as MealEffort, lines };
}

// A non-UUID id would make Postgres throw on the uuid cast instead of finding nothing.
function isMealId(id: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

export async function getMeal(id: string): Promise<MealDetails | null> {
  if (!isMealId(id)) return null;
  const db = await getDb();
  const [meal] = await db
    .select({ id: meals.id, name: meals.name, effort: meals.effort })
    .from(meals)
    .where(eq(meals.id, id));
  if (!meal) return null;
  const ingredients = await db
    .select({ line: mealIngredients.line })
    .from(mealIngredients)
    .where(eq(mealIngredients.mealId, id))
    .orderBy(asc(mealIngredients.position));
  return { ...meal, ingredients: ingredients.map((ingredient) => ingredient.line) };
}

export async function addMeal(input: NewMeal): Promise<MealSummary> {
  const { name, effort, lines } = parseMeal(input);

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const [meal] = await tx.insert(meals).values({ name, effort }).returning();
      if (lines.length > 0) {
        await tx
          .insert(mealIngredients)
          .values(lines.map((line, position) => ({ mealId: meal.id, position, line })));
      }
      return { id: meal.id, name: meal.name, effort: meal.effort };
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new MealError(`“${name}” is already on the list.`);
    throw err;
  }
}

export async function updateMeal(id: string, input: NewMeal): Promise<MealSummary> {
  if (!isMealId(id)) throw new MealError("That meal is no longer on the list.");
  const { name, effort, lines } = parseMeal(input);

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const [meal] = await tx
        .update(meals)
        .set({ name, effort, updatedAt: new Date() })
        .where(eq(meals.id, id))
        .returning();
      if (!meal) throw new MealError("That meal is no longer on the list.");
      await tx.delete(mealIngredients).where(eq(mealIngredients.mealId, id));
      if (lines.length > 0) {
        await tx
          .insert(mealIngredients)
          .values(lines.map((line, position) => ({ mealId: id, position, line })));
      }
      return { id: meal.id, name: meal.name, effort: meal.effort };
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new MealError(`“${name}” is already on the list.`);
    throw err;
  }
}

export async function removeMeal(id: string): Promise<void> {
  if (!isMealId(id)) throw new MealError("That meal is no longer on the list.");
  const db = await getDb();
  const [meal] = await db.delete(meals).where(eq(meals.id, id)).returning();
  if (!meal) throw new MealError("That meal is no longer on the list.");
}
