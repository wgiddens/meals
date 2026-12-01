import { asc, sql } from "drizzle-orm";
import { getDb, isUniqueViolation } from "@/db";
import { mealEfforts, mealIngredients, meals, type Meal, type MealEffort } from "@/db/schema";

export type MealSummary = Pick<Meal, "id" | "name" | "effort">;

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

export async function addMeal(input: NewMeal): Promise<MealSummary> {
  const name = input.name.trim().replace(/\s+/g, " ");
  if (!name) throw new MealError("Give the meal a name.");
  if (name.length > MAX_NAME_LENGTH) {
    throw new MealError(`Keep the name to ${MAX_NAME_LENGTH} characters or fewer.`);
  }
  if (!mealEfforts.includes(input.effort as MealEffort)) {
    throw new MealError("Pick quick, normal or pick-up.");
  }
  const effort = input.effort as MealEffort;
  const lines = input.ingredients
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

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
