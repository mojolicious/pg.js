import assert from 'node:assert/strict';
import Pg, {type PgOptions, type Results, type Subscription} from '@mojojs/pg';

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
  return results.map(user => user.id);
}
await pg.end();

console.log('TypeScript consumer works');
