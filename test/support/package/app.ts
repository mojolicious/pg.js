import assert from 'node:assert/strict';
import Pg, {type PgOptions, type Results, type Subscription, type Transaction} from '@mojojs/pg';

const options: PgOptions = {searchPath: ['typescript']};
const pg = new Pg('postgres://127.0.0.1:5432/typescript', options);
assert.deepEqual(pg.searchPath, ['typescript']);

// Only for the types, there is no database
interface User {
  id: number;
}
export async function users(): Promise<number[]> {
  const results: Results<User> = await pg.select<User>('users', ['id'], {id: 1}, {orderBy: 'id', limit: 1});
  const sub: Subscription<User> = await pg.pubsub.subscribe<User>('users', {signal: AbortSignal.timeout(1)});
  for await (const user of sub) results.push(user);
  // @ts-expect-error There might be no rows
  console.log(results.first.id, results.last.id);
  console.log(results.first?.id, results.last?.id);
  return results.map(user => user.id);
}
export async function events(): Promise<Transaction> {
  const db = await pg.db();
  db.on('notification', message => {
    const payload: string | undefined = message.payload;
    // @ts-expect-error Not a property of notifications
    console.log(payload, message.doesNotExist);
  });
  pg.pubsub.once('reconnect', async db => {
    const pid: number = await db.pid();
    // @ts-expect-error Not a property of databases
    console.log(pid, db.doesNotExist);
  });
  return await db.begin();
}
await pg.end();

console.log('TypeScript consumer works');
