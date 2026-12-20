import { z } from "zod";
import { recurringSchema } from "../core/commands.ts";
import type { Settings } from "../core/types.ts";
import * as t from "./db/schema.ts";
import type { Store } from "./store.ts";

const seedSchema = z.object({
  settings: z.record(z.string(), z.unknown()),
  recurring: z.array(recurringSchema),
});

/**
 * Loads the budget spreadsheet's numbers on the very first start. The file lives in `data/`, which
 * is never committed, and is ignored once the database has anything in it.
 */
export async function seedFromFile(store: Store, path: string) {
  if (await store.getMeta("seeded")) return;
  const file = Bun.file(path);
  if (!(await file.exists())) return;
  const seed = seedSchema.parse(await file.json());
  const [existing] = await store.db.select().from(t.recurring).limit(1);
  if (!existing && seed.recurring.length) await store.db.insert(t.recurring).values(seed.recurring);
  if (!(await store.getMeta("settings"))) {
    await store.setMeta("settings", seed.settings as Partial<Settings>);
  }
  await store.setMeta("seeded", true);
  store.changed();
}
