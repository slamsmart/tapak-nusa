import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-d1-sqlite'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.run(sql`ALTER TABLE \`users\` ADD \`premium_until\` text;`)
  await db.run(sql`ALTER TABLE \`users\` ADD \`premium_pending_payment\` text;`)
  await db.run(sql`ALTER TABLE \`users\` ADD \`premium_pending_plan\` text;`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.run(sql`ALTER TABLE \`users\` DROP COLUMN \`premium_until\`;`)
  await db.run(sql`ALTER TABLE \`users\` DROP COLUMN \`premium_pending_payment\`;`)
  await db.run(sql`ALTER TABLE \`users\` DROP COLUMN \`premium_pending_plan\`;`)
}
