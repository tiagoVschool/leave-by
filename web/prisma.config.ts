import { defineConfig } from "prisma/config";

// Only used by `prisma generate`; the app connects with DATABASE_URL at runtime (src/lib/db.ts).
export default defineConfig({
  schema: "prisma/schema.prisma",
});
