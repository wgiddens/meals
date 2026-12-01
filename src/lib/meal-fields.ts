import type { MealEffort } from "@/db/schema";

export const EFFORT_LABELS: Record<MealEffort, string> = {
  quick: "Quick",
  normal: "Normal",
  "pick-up": "Pick-up",
};

export const MAX_MEAL_NAME_LENGTH = 100;
