import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const MIGRATIONS = path.resolve("drizzle");
/** 0004 öncesi son sürüm: görsel taslakları ve parmak izleri hâlâ sunucuda. */
const LEGACY_TAG = "0003_retention";
const SCRATCH_DB = `migration_check_${process.pid}`;

interface Journal {
  entries: { tag: string }[];
}

function databaseUrl(name: string): string {
  const url = new URL(process.env.TEST_DATABASE_URL ?? "");
  url.pathname = `/${name}`;
  return url.toString();
}

/** Yalnızca `LEGACY_TAG`'e kadarki migration'ları içeren geçici klasör. */
async function legacyMigrations(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "esoguwrapped-migrations-"));
  const journal = JSON.parse(await readFile(path.join(MIGRATIONS, "meta/_journal.json"), "utf8")) as Journal;
  const cut = journal.entries.findIndex(({ tag }) => tag === LEGACY_TAG);
  if (cut < 0) throw new Error(`${LEGACY_TAG} migration bulunamadı.`);
  const entries = journal.entries.slice(0, cut + 1);
  await mkdir(path.join(dir, "meta"));
  await writeFile(path.join(dir, "meta/_journal.json"), JSON.stringify({ ...journal, entries }));
  for (const { tag } of entries) await copyFile(path.join(MIGRATIONS, `${tag}.sql`), path.join(dir, `${tag}.sql`));
  return dir;
}

const admin = postgres(databaseUrl("postgres"), { max: 1, onnotice: () => {} });
let client: ReturnType<typeof postgres>;
let legacyDir = "";

beforeAll(async () => {
  if (!process.env.TEST_DATABASE_URL) throw new Error("Entegrasyon testleri için npm run test:int kullanın.");
  await admin.unsafe(`drop database if exists ${SCRATCH_DB}`);
  await admin.unsafe(`create database ${SCRATCH_DB}`);
  client = postgres(databaseUrl(SCRATCH_DB), { max: 1, onnotice: () => {} });
  legacyDir = await legacyMigrations();
});

afterAll(async () => {
  await client?.end();
  await admin.unsafe(`drop database if exists ${SCRATCH_DB}`);
  await admin.end();
  if (legacyDir) await rm(legacyDir, { recursive: true, force: true });
});

describe("0004 text submissions migration", () => {
  it("drops server-side image tables and keeps existing submissions as legacy OCR rows", async () => {
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: legacyDir });
    expect((await readdir(legacyDir)).filter((name) => name.endsWith(".sql"))).toHaveLength(4);

    const [first, second] = await client<{ id: string }[]>`
      insert into submissions (token_hash, faculty_id, minutes, top_genre)
      values (decode(repeat('11', 32), 'hex'), 'fen', 1200, 'Pop'),
             (decode(repeat('22', 32), 'hex'), 'tip', 3400, null)
      returning id`;
    await client`insert into image_hashes (hash, submission_id) values (1, ${first.id}), (2, ${second.id})`;
    await client`insert into drafts (payload, hashes, expires_at) values ('{}', '{3}', now())`;
    await client`insert into events (type) values ('parse_ok'), ('parse_fail')`;

    const all = await readdir(MIGRATIONS);
    expect(all.filter((name) => name.endsWith(".sql")).length).toBeGreaterThan(4);
    await migrate(db, { migrationsFolder: MIGRATIONS });

    const tables = await client<{ name: string }[]>`
      select table_name as name from information_schema.tables
      where table_schema = 'public' and table_name in ('drafts', 'image_hashes')`;
    expect(tables).toEqual([]);

    const rows = await client<{ id: string; entry_method: string; ocr_corrections: number; content_hash: Buffer | null; minutes: number }[]>`
      select id, entry_method, ocr_corrections, content_hash, minutes from submissions order by minutes`;
    expect(rows).toEqual([
      { id: first.id, entry_method: "ocr", ocr_corrections: 0, content_hash: null, minutes: 1200 },
      { id: second.id, entry_method: "ocr", ocr_corrections: 0, content_hash: null, minutes: 3400 },
    ]);
    // Eski olay satırları yerinde kalır (30 günlük saklama siler); enum değerleri korunur.
    const [{ count }] = await client<{ count: number }[]>`select count(*)::int as count from events`;
    expect(count).toBe(2);

    const [defaults] = await client<{ entry_default: string | null; corrections_default: string | null }[]>`
      select
        (select column_default from information_schema.columns where table_name = 'submissions' and column_name = 'entry_method') as entry_default,
        (select column_default from information_schema.columns where table_name = 'submissions' and column_name = 'ocr_corrections') as corrections_default`;
    expect(defaults).toEqual({ entry_default: null, corrections_default: "0" });

    await expect(db.execute(sql`insert into submissions (token_hash, faculty_id, minutes)
      values (decode(repeat('33', 32), 'hex'), 'fen', 1)`)).rejects.toMatchObject({ cause: { code: "23502" } });
  });

  it("enforces the new submission constraints", async () => {
    await migrate(drizzle(client), { migrationsFolder: MIGRATIONS });
    const insert = (values: { token: string; method: string; corrections: number; hash: string | null }) => client`
      insert into submissions (token_hash, faculty_id, minutes, entry_method, ocr_corrections, content_hash)
      values (${Buffer.from(values.token, "hex")}, 'fen', 10, ${values.method}, ${values.corrections},
        ${values.hash === null ? null : Buffer.from(values.hash, "hex")})`;
    const token = (byte: string) => byte.repeat(32);
    const hash = "ab".repeat(32);

    await insert({ token: token("41"), method: "ocr", corrections: 20, hash });
    await expect(insert({ token: token("42"), method: "manual", corrections: 0, hash }))
      .rejects.toMatchObject({ code: "23505", constraint_name: "submissions_content_hash_unique" });
    // NULL parmak izleri (eski satırlar) benzersizliği bozmaz.
    await insert({ token: token("43"), method: "manual", corrections: 0, hash: null });
    await insert({ token: token("44"), method: "manual", corrections: 0, hash: null });

    await expect(insert({ token: token("45"), method: "vision", corrections: 0, hash: null }))
      .rejects.toMatchObject({ constraint_name: "submissions_entry_method_values" });
    await expect(insert({ token: token("46"), method: "ocr", corrections: 21, hash: null }))
      .rejects.toMatchObject({ constraint_name: "submissions_ocr_corrections_range" });
    await expect(insert({ token: token("47"), method: "manual", corrections: 1, hash: null }))
      .rejects.toMatchObject({ constraint_name: "submissions_manual_without_corrections" });
    await expect(insert({ token: token("48"), method: "ocr", corrections: 0, hash: "ab" }))
      .rejects.toMatchObject({ constraint_name: "submissions_content_hash_length" });
  });
});

describe("0007 departments migration", () => {
  it("seeds departments for every faculty, each with a catch-all row", async () => {
    await migrate(drizzle(client), { migrationsFolder: MIGRATIONS });
    const rows = await client<{ id: string; faculty_id: string; name: string; short_name: string }[]>`
      select id, faculty_id, name, short_name from departments order by id`;
    expect(rows).toHaveLength(65);
    expect(new Set(rows.map(({ id }) => id)).size).toBe(65);
    expect(rows.every(({ id }) => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(id))).toBe(true);
    expect(rows.every(({ name, short_name: shortName }) => name.length > 0 && shortName.length > 0)).toBe(true);

    const faculties = await client<{ id: string }[]>`select id from faculties order by id`;
    expect(faculties).toHaveLength(13);
    for (const { id } of faculties) {
      const own = rows.filter(({ faculty_id: facultyId }) => facultyId === id);
      expect(own.filter(({ id: departmentId }) => departmentId !== `${id}-diger`).length).toBeGreaterThanOrEqual(1);
      expect(own.find(({ id: departmentId }) => departmentId === `${id}-diger`)).toMatchObject({
        name: "Diğer bölüm", short_name: "Diğer",
      });
    }
    expect(rows.filter(({ faculty_id: facultyId }) => facultyId === "muhendislik-mimarlik")).toHaveLength(13);
    expect(rows.find(({ id }) => id === "bilgisayar-muhendisligi")).toEqual({
      id: "bilgisayar-muhendisligi", faculty_id: "muhendislik-mimarlik",
      name: "Bilgisayar Mühendisliği", short_name: "Bilgisayar Müh.",
    });
  });

  it("enforces the department's faculty with a composite foreign key and keeps legacy NULLs", async () => {
    await migrate(drizzle(client), { migrationsFolder: MIGRATIONS });
    const insert = (token: string, facultyId: string, departmentId: string | null) => client`
      insert into submissions (token_hash, faculty_id, department_id, minutes, entry_method)
      values (${Buffer.from(token.repeat(32), "hex")}, ${facultyId}, ${departmentId}, 10, 'manual')`;

    await insert("51", "muhendislik-mimarlik", "bilgisayar-muhendisligi");
    await insert("52", "fen", "fen-diger");
    // Bölüm alanından önceki satırlar (MATCH SIMPLE): NULL bölüm kontrol edilmez.
    await insert("53", "tip", null);
    await expect(insert("54", "fen", "bilgisayar-muhendisligi"))
      .rejects.toMatchObject({ code: "23503", constraint_name: "submissions_department_faculty_fk" });
    await expect(insert("55", "fen", "yok"))
      .rejects.toMatchObject({ code: "23503", constraint_name: "submissions_department_faculty_fk" });
  });
});

describe("0011 submission person name migration", () => {
  it("adds nullable name columns, keeps earlier rows NULL and enforces length and control-character checks", async () => {
    await migrate(drizzle(client), { migrationsFolder: MIGRATIONS });
    const [{ total, named }] = await client<{ total: number; named: number }[]>`
      select count(*)::int as total, count(first_name)::int + count(last_name)::int as named from submissions`;
    expect(total).toBeGreaterThan(0);
    expect(named).toBe(0);

    const insert = (token: string, firstName: string | null, lastName: string | null) => client`
      insert into submissions (token_hash, faculty_id, department_id, minutes, entry_method, first_name, last_name)
      values (${Buffer.from(token.repeat(32), "hex")}, 'fen', 'fen-diger', 10, 'manual', ${firstName}, ${lastName})`;

    await insert("61", "Şeyma Gül", null);
    await insert("62", null, "Öztürk-İnce");
    await insert("63", "Ç".repeat(50), "O'Neil");
    await expect(insert("64", "Ç".repeat(51), null))
      .rejects.toMatchObject({ code: "23514", constraint_name: "submissions_first_name_valid" });
    await expect(insert("65", "", null))
      .rejects.toMatchObject({ code: "23514", constraint_name: "submissions_first_name_valid" });
    await expect(insert("66", null, "Ali\nVeli"))
      .rejects.toMatchObject({ code: "23514", constraint_name: "submissions_last_name_valid" });
    await expect(insert("67", null, "x".repeat(51)))
      .rejects.toMatchObject({ code: "23514", constraint_name: "submissions_last_name_valid" });
  });
});
