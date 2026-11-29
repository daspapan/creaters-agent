import { defineConfig } from "drizzle-kit";

// drizzle-kit reads schema.ts and writes SQL migrations into ./migrations.
// "generate" works offline; it does not need a running database.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema.ts",
  out: "./migrations",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "postgres://kids:kids@localhost:5432/kids",
  },
});
