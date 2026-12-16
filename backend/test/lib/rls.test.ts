import { describe, expect, it } from "vitest";
import { testDb } from "../support/harness.js";

describe("Postgres row level security", () => {
  it("enables RLS on every table in the public schema with no permissive policies", async () => {
    const db = testDb();
    const tables = await db.$queryRaw<
      Array<{ tablename: string; rowsecurity: boolean }>
    >`
      SELECT tablename, rowsecurity
      FROM pg_tables
      WHERE schemaname = 'public'
      ORDER BY tablename
    `;

    expect(tables.length).toBeGreaterThan(0);
    const unprotected = tables
      .filter((t) => !t.rowsecurity)
      .map((t) => t.tablename);
    expect(
      unprotected,
      "Every table in public must enable RLS in its migration so Supabase PostgREST cannot expose it.",
    ).toEqual([]);

    const policies = await db.$queryRaw<
      Array<{ tablename: string; policyname: string }>
    >`
      SELECT tablename, policyname
      FROM pg_policies
      WHERE schemaname = 'public'
      ORDER BY tablename, policyname
    `;
    expect(policies).toEqual([]);
  });
});
