<p align="center">
  <a href="https://mojolicious.github.io/mojo.js/">
    <img src="https://github.com/mojolicious/mojo.js/blob/main/docs/images/logo.png?raw=true" style="margin: 0 auto;">
  </a>
</p>

[![](https://github.com/mojolicious/pg.js/workflows/test/badge.svg)](https://github.com/mojolicious/pg.js/actions)
[![Coverage Status](https://coveralls.io/repos/github/mojolicious/pg.js/badge.svg?branch=main)](https://coveralls.io/github/mojolicious/pg.js?branch=main)
[![npm](https://img.shields.io/npm/v/@mojojs/pg.svg)](https://www.npmjs.com/package/@mojojs/pg)

A tiny wrapper around [pg](https://www.npmjs.com/package/pg) that makes [PostgreSQL](http://www.postgresql.org/) a lot
of fun to use. Written in TypeScript.

```js
import Pg from '@mojojs/pg';

// Use standard PostgreSQL connection URIs
const pg = new Pg('postgres://user:password@localhost:5432/database');

// Single query with safe placeholder
const results = await pg.query`SELECT ${'One'} AS one`;
for (const row of results) {
  console.log(row.one);
}

// Multiple queries on the same connection, which is released automatically at the end of the scope
await using db = await pg.db();
const users = await db.query`SELECT * FROM users`;
const roles = await db.query`SELECT * FROM roles`;
```

Tagged template literals are used everywhere to protect from SQL injection attacks and to make syntax highlighting
easy.

### Examples

This distribution also contains two great examples you can use for inspiration. The minimal
[chat](https://github.com/mojolicious/pg.js/tree/main/examples/chat) application will show you how to scale WebSockets
to multiple servers, and the well-structured [blog](https://github.com/mojolicious/pg.js/tree/main/examples/blog)
application how to apply the MVC design pattern in practice.

### TypeScript

TypeScript is fully supported, just pass along a type with your query. This works for all query methods.

```ts
interface User {
  id: number;
  name: string;
}

const results = await pg.query<User>`SELECT * FROM users`;
for (const {id, name} of results) {
  console.log(`${id}: ${name}`);
}
```

### SQL building

For easier SQL query building with partials, there are also `pg.sql` and `db.sql` tagged template literals (provided by
[@mojojs/sql](https://www.npmjs.com/package/@mojojs/sql)). They can be used recursively to build complex queries
securely.

```js
// Build safe SQL query with placeholder and partial SQL query
const role = 'admin';
const partialQuery = pg.sql`AND role = ${role}`;
const name = 'root';
const results = await pg.query`SELECT * FROM users WHERE name = ${name} ${partialQuery}`;
```

But if you need a little more control over the generated SQL query, you can of course also bypass safety features with
the tagged template literals `pg.sqlUnsafe` and `db.sqlUnsafe`. But make sure to use methods like `pg.escapeLiteral()`
to escape unsafe values yourself.

```js
const role = 'role = ' + pg.escapeLiteral('power user');
const partialQuery = pg.sqlUnsafe`AND ${role}`;
const name = 'root';
const results = await pg.query`SELECT * FROM users WHERE name = ${name} ${partialQuery}`;
```

And if you want to do complex things like reusing the same placeholder in multiple places, there is also
`pg.rawQuery()` and `db.rawQuery()` available.

```js
const results = await pg.rawQuery('SELECT * FROM users WHERE name = $1 AND login = $1', 'Sara');
```

### Generating queries

For simple queries there are also `select`, `insert`, `update` and `delete` methods, which generate the SQL from data
structures. They are available for `pg` and `db` objects, and return the same results as all other queries.

```js
// INSERT INTO "users" ("name") VALUES ('Isabell') RETURNING "id"
const {id} = (await pg.insert('users', {name: 'Isabell'}, {returning: 'id'})).first;

// SELECT "id", "name" FROM "users" WHERE "name" LIKE 'I%' ORDER BY "id" DESC LIMIT 10
const users = await pg.select('users', ['id', 'name'], {name: {like: 'I%'}}, {orderBy: {desc: 'id'}, limit: 10});

// UPDATE "users" SET "name" = 'Belle' WHERE "id" = 1
await pg.update('users', {name: 'Belle'}, {id});

// DELETE FROM "users" WHERE "name" = 'Belle'
await pg.delete('users', {name: 'Belle'});
```

That includes many PostgreSQL features, such as joins, upserts and bulk inserts.

```js
// SELECT * FROM "users" JOIN "posts" ON ("posts"."user_id" = "users"."id")
await pg.select(['users', ['posts', 'user_id', 'id']]);

// INSERT INTO "users" ("id", "name") VALUES (1, 'Sara') ON CONFLICT ("id") DO UPDATE SET "name" = 'Sara'
await pg.insert('users', {id: 1, name: 'Sara'}, {onConflict: ['id', {name: 'Sara'}]});

// INSERT INTO "users" ("name", "role") VALUES ('Daniel', 'admin'), ('Stefan', DEFAULT)
await pg.insert('users', [{name: 'Daniel', role: 'admin'}, {name: 'Stefan'}]);
```

Arrays are stored as PostgreSQL arrays and objects as JSON, so to store an array as JSON use `JSON.stringify()`.

Everything that can be generated is explained in the
[tutorial](https://github.com/mojolicious/sql.js/blob/main/docs/Tutorial.md) for `@mojojs/sql`. Note that objects and
arrays are operators and alternatives in conditions, so values from untrusted sources, like decoded JSON, need to be
checked first. To change how SQL is generated, use the `abstract` option with your own generator.

```js
import {SQLGenerator} from '@mojojs/sql';

const pg = new Pg('postgres://localhost/database', {abstract: new SQLGenerator({nameSep: ''})});
```

### Resource management

All APIs support [explicit resource management](https://github.com/tc39/proposal-explicit-resource-management), so with
`await using` everything is cleaned up automatically at the end of the scope, even if there was an exception.

```js
// Close all connections
await using pg = new Pg('postgres://user:password@localhost:5432/database');

// Release database connection back into the pool for reuse
await using db = await pg.db();

// Unsubscribe from channel
await using sub = await pg.pubsub.subscribe('news');
```

The syntax requires Node.js 24 (or newer), or code that is compiled with TypeScript. For Node.js 22 there are methods
you can call yourself, preferably in a `finally` block.

```js
const db = await pg.db();
try {
  await db.query`SELECT * FROM users`;
} finally {
  await db.release();
}
```

### Transactions

Transactions are rolled back automatically at the end of the scope, unless `tx.commit()` has been called first.

```js
await using db = await pg.db();
await using tx = await db.begin();

for (const user of ['Daniel', 'Isabell']) {
  await db.query`INSERT INTO users (name) VALUES (${user})`;
}

await tx.commit();
```

And without `await using` you can use `tx.rollback()`, which does nothing if `tx.commit()` has been called first.

```js
const tx = await db.begin();
try {
  await db.query`INSERT INTO users (name) VALUES ('Sara')`;
  await tx.commit();
} finally {
  await tx.rollback();
}
```

### Migrations

To manage your database schema, there is also a minimal SQL based migration system built-in. A migration file is just a
collection of SQL blocks, with one or more statements, separated by comments of the form `-- VERSION UP/DOWN`.

```sql
-- 1 up
CREATE TABLE messages (message TEXT);
INSERT INTO messages VALUES ('I ♥ Mojolicious!');
-- 1 down
DROP TABLE messages;
 
-- 2 up (...you can comment freely here...)
CREATE TABLE stuff (whatever INT);
-- 2 down
DROP TABLE stuff;
```

The idea is to let you migrate from any version, to any version, up and down. Migrations are very safe, because they
are performed in transactions and only one can be performed at a time. If a single statement fails, the whole migration
will fail and get rolled back. Every set of migrations has a `name`, which is stored together with the currently active
version in an automatically created table named `mojo_migrations`.

```js
import Path from '@mojojs/path';

// Load migrations from "migrations/myapp.sql" and migrate to the latest version
await pg.migrations.fromFile(Path.currentFile().sibling('migrations', 'myapp.sql'), {name: 'myapp'});
await pg.migrations.migrate();

// Use migrations to drop and recreate the schema
await pg.migrations.migrate(0);
await pg.migrations.migrate();

// Load migrations from a string
pg.migrations.fromString('-- 1 up\n...', {name: 'my_other_app'});

// Load migrations from a directory
await pg.migrations.fromDirectory(Path.currentFile().sibling('migrations'), {name: 'yet_another_app'});
```

With the `autoMigrate` option, the database is migrated to the latest version automatically before the first query.

```js
const pg = new Pg('postgres://localhost/database', {autoMigrate: true});
pg.migrations.fromString('-- 1 up\n...', {name: 'myapp'});
```

To store your individual migration steps in separate SQL files you can use a directory structure like this. These files
do not require special comments, because the version and migration direction are contained in the file names.

```
`--migrations
   |-- 1
   |   |-- up.sql
   |   `-- down.sql
   |-- 2
   |   `-- up.sql
   |-- 4
   |   |-- up.sql
   |   `-- down.sql
   `-- 5
       |-- up.sql
       `-- down.sql
```

Migrations are also compatible with [Mojo::Pg](https://metacpan.org/pod/Mojo::Pg), if you want to mix Perl and
JavaScript code.

### Notifications

You can use events as well as async iterators for notifications.

```js
// Send notifications
await using db = await pg.db();
await db.notify('foo', 'just a message');

// Use an iterator to wait for incoming notifications
await db.listen('foo');
for await (const message of db) {
  console.log(`${message.channel}: ${message.payload}`);
  break;
}
await db.unlisten('foo');

// Use event to handle incoming notifications
await db.listen('bar');
db.on('notification', (message) => {
  console.log(`${message.channel}: ${message.payload}`);
});
await db.unlisten('bar');
```

Every database connection used like this is not available for anything else. So to share a single one between any number
of subscribers, there is also `pg.pubsub`. Lost connections are replaced automatically.

```js
// Subscribe to a channel
const callback = await pg.pubsub.listen('news', payload => {
  console.log(`Received: ${payload}`);
});

// Notify a channel
await pg.pubsub.notify('news', 'PostgreSQL rocks!');

// Unsubscribe
await pg.pubsub.unlisten('news', callback);

// Send and receive data structures
await pg.pubsub.json('users').listen('users', user => {
  console.log(user.name);
});
await pg.pubsub.notify('users', {name: 'Sara'});
```

Instead of a callback, you can also use a subscription. Messages are kept in memory until you are ready for them, and
leaving the loop closes the subscription.

```js
const sub = await pg.pubsub.subscribe('news');
for await (const message of sub) {
  console.log(`Received: ${message}`);
  if (message === 'stop') break;
}
```

Subscriptions can be closed with `sub.close()` or an `AbortSignal`, for example to forward messages to a WebSocket until
the browser disconnects.

```js
app.websocket('/news', async ctx => {
  const ws = await ctx.accept();
  const ac = new AbortController();
  ws.on('close', () => ac.abort());

  const sub = await pg.pubsub.subscribe('news', {signal: ac.signal});
  for await (const message of sub) await ws.send(message);
});
```

PostgreSQL does not store notifications, so everything sent while the connection is lost will be missed. You can use the
`reconnect` event to check for changes that might have happened in the meantime. Exceptions in callbacks are passed on
to the `error` event.

```js
pg.pubsub.on('disconnect', () => console.warn('Connection lost'));
pg.pubsub.on('reconnect', () => console.warn('Connection established'));
pg.pubsub.on('error', error => console.error(error));
```

The shared connection is taken from the pool and stays in use until you call `pg.pubsub.reset()` or `pg.end()`, so the
pool needs to allow for more than one.

### Search path

The schema search path for all new connections can be set with an option, or as part of the connection string.

```js
const pg = new Pg('postgres://localhost/database', {searchPath: ['myapp', 'public']});
const pg = new Pg('postgres://localhost/database?search_path=myapp&search_path=public');
```

### Errors

Since the default exceptions thrown by [pg](https://www.npmjs.com/package/pg) for query errors are often not very
helpful, we expand them with context information, like the position in the SQL query and the file/line the query
originated from.

```
$ node sql-error.js
/home/sri/pg.js/node_modules/pg-protocol/dist/parser.js:287
        const message = name === 'notice' ? new messages_1.NoticeMessage(length, messageValue) : new messages_1.DatabaseError(messageValue, length, name);
                                                                                                 ^

error: relation "users" does not exist
Line 1: SELECT * FROM users
                      ^ at sql-error.js line 4

    at Parser.parseErrorMessage (/home/sri/pg.js/node_modules/pg-protocol/dist/parser.js:287:98)
    at Parser.handlePacket (/home/sri/pg.js/node_modules/pg-protocol/dist/parser.js:126:29)
    at Parser.parse (/home/sri/pg.js/node_modules/pg-protocol/dist/parser.js:39:38)
    at Socket.<anonymous> (/home/sri/pg.js/node_modules/pg-protocol/dist/index.js:11:42)
    at Socket.emit (node:events:537:28)
    at addChunk (node:internal/streams/readable:324:12)
    at readableAddChunk (node:internal/streams/readable:297:9)
    at Readable.push (node:internal/streams/readable:234:10)
    at TCP.onStreamRead (node:internal/stream_base_commons:190:23) {
  length: 104,
  severity: 'ERROR',
  code: '42P01',
...
```

### Introspection

You can set the `MOJO_PG_DEBUG` environment variable to get all SQL queries printed to `STDERR`.

```
$ MOJO_PG_DEBUG=1 node myapp.js

INSERT INTO users (name) VALUES ($1)
...
```

## Installation

All you need is Node.js 22.19.0 (or newer).

```
$ npm install @mojojs/pg
```

## Development

To make a release, add a `CHANGELOG.md` entry, set the version in `package.json`, commit, then push the tag `vX.Y.Z`.
GitHub Actions will publish the package to npm.

## Support

If you have any questions the documentation might not yet answer, don't hesitate to ask in the
[Forum](https://github.com/mojolicious/mojo.js/discussions), on [Matrix](https://matrix.to/#/#mojo:matrix.org), or
[IRC](https://web.libera.chat/#mojo).
