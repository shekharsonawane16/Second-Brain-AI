
// Zod is used to validate user input before processing or saving data.
import { z } from "zod";

// Defines validation rules for creating and updating tasks.
export const taskSchema = z.object({
  // Task title must not be empty and cannot exceed 200 characters.
  title: z.string().trim().min(1, "Title is required").max(200),

  // Description is optional; if missing, an empty string is used.
  description: z.string().max(5000).optional().default(""),

  // Category and project IDs can be strings, null, or missing.
  category_id: z.string().nullable().optional(),
  project_id: z.string().nullable().optional(),

  // Subcategory is optional and limited to 80 characters.
  subcategory: z.string().max(80).nullable().optional(),

  // Deadline date must follow YYYY-MM-DD format.
  deadline_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use yyyy-MM-dd")
    .nullable()
    .optional(),

  // Deadline time must follow 24-hour HH:mm format.
  deadline_time: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:mm")
    .nullable()
    .optional(),

  // Start date must also follow YYYY-MM-DD format.
  start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),

  // Only these five task statuses are allowed; default is todo.
  status: z.enum(["todo", "in_progress", "completed", "on_hold", "cancelled"]).default("todo"),

  // Tags must be strings, with a maximum of 30 characters each and 20 tags total.
  tags: z.array(z.string().max(30)).max(20).default([]),

  // Estimated task duration must be a whole number between 0 and 100000.
  estimated_minutes: z.number().int().min(0).max(100000).nullable().optional(),

  // Actual task duration follows the same numeric limits.
  actual_minutes: z.number().int().min(0).max(100000).nullable().optional(),

  // Optional notes with a maximum length of 10000 characters.
  notes_text: z.string().max(10000).nullable().optional(),

  // Indicates whether the task is part of today's focus; default is false.
  is_today_focus: z.boolean().default(false)
});

// Automatically creates a TypeScript type from the task validation rules.
export type TaskFormValues = z.infer<typeof taskSchema>;

// Defines validation rules for creating and updating categories.
export const categorySchema = z.object({
  // Category name is required and cannot exceed 60 characters.
  name: z.string().trim().min(1, "Name is required").max(60),

  // Category icon is optional; default icon is folder.
  icon: z.string().max(40).default("folder"),

  // Color must be a six-digit hexadecimal color; default is indigo.
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Pick a color").default("#6366F1")
});

// Automatically creates a TypeScript type from the category validation rules.
export type CategoryFormValues = z.infer<typeof categorySchema>;

// Converts user-entered comma-separated tags into a clean array.
export function parseTagsInput(raw: string): string[] {
  return raw
    .split(",") // Separates tags wherever a comma appears.
    .map((t) => t.trim().replace(/^#/, "").toLowerCase()) // Removes spaces and #, then converts to lowercase.
    .filter(Boolean) // Removes empty tags.
    .slice(0, 20); // Keeps only the first 20 tags.
}
