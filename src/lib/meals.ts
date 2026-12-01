import { asc, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { meals, type Meal } from "@/db/schema";

export type MealSummary = Pick<Meal, "id" | "name" | "effort">;

export async function listMeals(): Promise<MealSummary[]> {
  const db = await getDb();
  return db
    .select({ id: meals.id, name: meals.name, effort: meals.effort })
    .from(meals)
    .orderBy(asc(sql`lower(${meals.name})`));
}
