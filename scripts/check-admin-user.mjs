import { db } from '../server/db';
import { sql } from 'drizzle-orm';

async function main() {
  const users = await db.execute(sql`SELECT id, email, role, password, is_active FROM users`);
  for (const u of users.rows) {
    console.log(`User: ${u.email} | Role: ${u.role} | Active: ${u.is_active} | HasPassword: ${!!u.password}`);
  }
  process.exit(0);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
