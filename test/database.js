import assert from 'node:assert/strict';
import test from 'node:test';
import Pg from '../src/pg.ts';

const skip = process.env.TEST_ONLINE === undefined ? {skip: 'set TEST_ONLINE to enable this test'} : {};

test('Database', skip, async t => {
  await t.test('Options', async () => {
    const pg = new Pg(process.env.TEST_ONLINE, {
      allowExitOnIdle: true,
      connectionTimeoutMillis: 10000,
      idleTimeoutMillis: 20000,
      max: 1
    });
    assert.equal(pg.pool.options.allowExitOnIdle, true);
    assert.equal(pg.pool.options.connectionTimeoutMillis, 10000);
    assert.equal(pg.pool.options.idleTimeoutMillis, 20000);
    assert.equal(pg.pool.options.max, 1);
    await pg.end();
  });

  await t.test('Close connection', async () => {
    const pg = new Pg(process.env.TEST_ONLINE);

    const db = await pg.db();
    let count = 0;
    db.on('end', () => count++);
    await db.release();
    assert.equal(count, 0);

    const db2 = await pg.db();
    db2.on('end', () => count++);
    await db2.end();
    assert.equal(count, 1);
    await db2.release();

    await pg.end();
  });

  await t.test('Lost connection', async () => {
    const pg = new Pg(process.env.TEST_ONLINE);
    const admin = new Pg(process.env.TEST_ONLINE);

    const db = await pg.db();
    await db.listen('dbtest_lost');
    const messages = [];
    const loop = (async () => {
      for await (const message of db) messages.push(message);
    })();
    await admin.query`SELECT pg_terminate_backend(${await db.pid()})`;
    await loop;
    assert.deepEqual(messages, []);
    await assert.rejects(async () => await db.query`SELECT 1`, {message: /not queryable/});
    await db.release();
    assert.equal(pg.pool.totalCount, 0);

    await pg.end();

    // Idle connection
    const pg2 = new Pg(process.env.TEST_ONLINE, {allowExitOnIdle: false});
    const db2 = await pg2.db();
    const pid = await db2.pid();
    await db2.release();
    assert.equal(pg2.pool.idleCount, 1);
    const removed = new Promise(resolve => pg2.pool.once('remove', resolve));
    await admin.query`SELECT pg_terminate_backend(${pid})`;
    await removed;
    assert.deepEqual([...(await pg2.query`SELECT 1 AS one`)], [{one: 1}]);

    await pg2.end();
    await admin.end();
  });

  await t.test('Backend process id', async () => {
    const pg = new Pg(process.env.TEST_ONLINE);
    const db = await pg.db();
    assert.ok(typeof (await db.pid()) === 'number');
    await db.release();
    await pg.end();
  });

  await t.test('Select (ad-hoc)', async () => {
    const pg = new Pg(process.env.TEST_ONLINE);

    const results = await pg.query`SELECT 1 AS one, 2 AS two, 3 AS three`;
    assert.equal(results.count, 1);
    assert.deepEqual([...results], [{one: 1, two: 2, three: 3}]);

    const results2 = await pg.query`SELECT 1, 2, 3`;
    assert.equal(results2.count, 1);
    assert.deepEqual([...results2], [{'?column?': 3}]);

    await pg.end();
  });

  await t.test('Select (with database object)', async () => {
    const pg = new Pg(process.env.TEST_ONLINE);
    const db = await pg.db();
    const results = await db.query`SELECT 1 AS one, 2 AS two, 3 AS three`;
    assert.equal(results.count, 1);
    assert.deepEqual([...results], [{one: 1, two: 2, three: 3}]);
    const results2 = await db.query`SELECT 1 AS one`;
    assert.deepEqual([...results2], [{one: 1}]);
    await db.release();
    await pg.end();
  });

  await t.test('Custom search path', async () => {
    const pg = new Pg(process.env.TEST_ONLINE);
    pg.searchPath = ['$user', 'foo', 'bar'];
    const results = await pg.query`SHOW search_path`;
    assert.deepEqual([...results], [{search_path: '"$user", foo, bar'}]);
    await pg.end();
  });

  await t.test('Custom search path with onConnect hook', async () => {
    const pg = new Pg(process.env.TEST_ONLINE, {
      searchPath: ['foo'],
      onConnect: async client => {
        await client.query(`SET application_name TO 'pg_test'`);
      }
    });
    assert.deepEqual([...(await pg.query`SHOW search_path`)], [{search_path: 'foo'}]);
    assert.deepEqual([...(await pg.query`SHOW application_name`)], [{application_name: 'pg_test'}]);
    await pg.end();
  });

  await t.test('Explicit resource management (without "using" syntax)', async () => {
    const pg = new Pg(process.env.TEST_ONLINE);
    const db = await pg.db();
    await db.query`CREATE TEMPORARY TABLE dispose_test (name TEXT)`;
    const tx = await db.begin();
    await db.query`INSERT INTO dispose_test (name) VALUES ('rolled back')`;
    await tx[Symbol.asyncDispose]();
    assert.deepEqual([...(await db.query`SELECT * FROM dispose_test`)], []);
    const tx2 = await db.begin();
    await db.query`INSERT INTO dispose_test (name) VALUES ('committed')`;
    await tx2.commit();
    await tx2[Symbol.asyncDispose]();
    assert.deepEqual([...(await db.query`SELECT * FROM dispose_test`)], [{name: 'committed'}]);
    assert.equal(pg.pool.totalCount, 1);
    assert.equal(pg.pool.idleCount, 0);
    await db[Symbol.asyncDispose]();
    assert.equal(pg.pool.idleCount, 1);
    await pg[Symbol.asyncDispose]();
    assert.equal(pg.pool.ended, true);
  });

  await t.test('Connection reuse', async () => {
    const pg = new Pg(process.env.TEST_ONLINE);
    const db = await pg.db();
    await db.release();
    const db2 = await pg.db();
    assert.ok(db.client === db2.client);
    await db2.release();
    await pg.end();
  });

  await t.test('Concurrent selects (ad-hoc)', async () => {
    const pg = new Pg(process.env.TEST_ONLINE);

    const all = await Promise.all([pg.query`SELECT 1 AS one`, pg.query`SELECT 2 AS two`, pg.query`SELECT 3 AS three`]);
    assert.deepEqual(
      all.map(results => [...results]),
      [[{one: 1}], [{two: 2}], [{three: 3}]]
    );

    await pg.end();
  });

  await t.test('Concurrent selects (with database objects)', async () => {
    const pg = new Pg(process.env.TEST_ONLINE);
    const db1 = await pg.db();
    const db2 = await pg.db();
    const db3 = await pg.db();

    const all = await Promise.all([
      db1.query`SELECT 1 AS one`,
      db2.query`SELECT 2 AS two`,
      db3.query`SELECT 3 AS three`
    ]);
    assert.deepEqual(
      all.map(results => [...results]),
      [[{one: 1}], [{two: 2}], [{three: 3}]]
    );

    await db1.release();
    await db2.release();
    await db3.release();
    await pg.end();
  });

  await t.test('JSON', async () => {
    const pg = new Pg(process.env.TEST_ONLINE);
    const results = await pg.query`SELECT ${{test: ['works']}}::JSON AS foo`;
    assert.deepEqual([...results], [{foo: {test: ['works']}}]);
    await pg.end();
  });

  await t.test('Placeholders', async () => {
    const pg = new Pg(process.env.TEST_ONLINE);
    const one = pg.sql`AS one`;
    const results = await pg.query`SELECT ${'One'} ${one}, ${2} AS two`;
    assert.deepEqual([...results], [{one: 'One', two: '2'}]);
    await pg.end();
  });

  await t.test('Raw query (ad-hoc)', async () => {
    const pg = new Pg(process.env.TEST_ONLINE);
    const results = await pg.rawQuery({text: 'SELECT $1 AS one', values: ['One']});
    assert.deepEqual([...results], [{one: 'One'}]);
    const results2 = await pg.rawQuery({text: 'SELECT $1 AS one', values: ['One'], rowMode: 'array'});
    assert.deepEqual([...results2], [['One']]);
    const results3 = await pg.rawQuery('SELECT $1 AS one', 'One');
    assert.deepEqual([...results3], [{one: 'One'}]);
    await pg.end();
  });

  await t.test('Raw query (with database object)', async () => {
    const pg = new Pg(process.env.TEST_ONLINE);
    const db = await pg.db();
    const results = await db.rawQuery({text: 'SELECT $1 AS one', values: ['One']});
    assert.deepEqual([...results], [{one: 'One'}]);
    const results2 = await db.rawQuery({text: 'SELECT $1 AS one', values: ['One'], rowMode: 'array'});
    assert.deepEqual([...results2], [['One']]);
    const results3 = await db.rawQuery('SELECT $1 AS one', 'One');
    assert.deepEqual([...results3], [{one: 'One'}]);
    await db.release();
    await pg.end();
  });

  await t.test('Notifications (two database objects)', async () => {
    const pg = new Pg(process.env.TEST_ONLINE);

    const db = await pg.db();
    const db2 = await pg.db();
    await db.listen('dbtest');
    await db2.listen('dbtest');

    process.nextTick(() => db.notify('dbtest', 'it works!'));
    const messages = await Promise.all([
      new Promise(resolve => db.once('notification', message => resolve(message))),
      new Promise(resolve => db2.once('notification', message => resolve(message)))
    ]);
    assert.deepEqual(
      messages.map(message => [message.channel, message.payload]),
      [
        ['dbtest', 'it works!'],
        ['dbtest', 'it works!']
      ]
    );

    process.nextTick(() => db.notify('dbtest', 'it still works!'));
    const messages2 = await Promise.all([
      new Promise(resolve => db.once('notification', message => resolve(message))),
      new Promise(resolve => db2.once('notification', message => resolve(message)))
    ]);
    assert.deepEqual(
      messages2.map(message => [message.channel, message.payload]),
      [
        ['dbtest', 'it still works!'],
        ['dbtest', 'it still works!']
      ]
    );

    process.nextTick(() => db2.notify('dbtest'));
    const message2 = await new Promise(resolve => db2.once('notification', message => resolve(message)));
    assert.deepEqual([message2.channel, message2.payload], ['dbtest', '']);

    await db2.unlisten('dbtest');
    const tx = await db.begin();
    let result;
    try {
      process.nextTick(async () => {
        await db.notify('dbtest', 'from a transaction');
        await tx.commit();
      });
      const message3 = await new Promise(resolve => db.once('notification', message => resolve(message)));
      result = [message3.channel, message3.payload];
    } catch (error) {
      result = error;
      await tx.rollback();
    }
    assert.deepEqual(result, ['dbtest', 'from a transaction']);

    await db.release();
    await db2.release();

    await pg.end();
  });

  await t.test('Notifications (iterator)', async t => {
    const pg = new Pg(process.env.TEST_ONLINE);

    const db = await pg.db();
    await db.listen('dbtest2');
    await db.listen('dbtest3');

    const messages = [];
    process.nextTick(() => db.notify('dbtest2', 'works'));
    for await (const message of db) {
      messages.push(message);
      break;
    }
    await db.unlisten('dbtest2');
    process.nextTick(async () => {
      await db.notify('dbtest3', 'maybe');
      await db.notify('dbtest2', 'failed');
      await db.notify('dbtest3', 'too');
    });
    for await (const message of db) {
      messages.push(message);
      if (messages.length > 2) break;
    }
    assert.deepEqual(
      messages.map(message => [message.channel, message.payload]),
      [
        ['dbtest2', 'works'],
        ['dbtest3', 'maybe'],
        ['dbtest3', 'too']
      ]
    );

    await t.test('Exception with context (ad-hoc)', async () => {
      const pg = new Pg(process.env.TEST_ONLINE);

      let result;
      try {
        await pg.query`
          SELECT 1 AS one,
                 2 A two,
                 3 AS three
        `;
      } catch (error) {
        result = error;
      }
      assert.match(
        result.message,
        /syntax error at or near "two".+Line 3: {18}2 A two,.+\^ at.+database\.js line \d+/s
      );

      result = undefined;
      try {
        await pg.query`SELECT 1 A one`;
      } catch (error) {
        result = error;
      }
      assert.match(
        result.message,
        /syntax error at or near "one".+Line 1: SELECT 1 A one.+\^ at.+database\.js line \d+/s
      );

      await pg.end();
    });

    await t.test('Exception with context (concurrent)', async () => {
      const pg = new Pg(process.env.TEST_ONLINE);
      await assert.rejects(Promise.all([pg.query`SELECT 1 A one`]), {
        message: /syntax error at or near "one".+Line 1: SELECT 1 A one/s
      });
      await pg.end();
    });

    await t.test('Exception with context (with database object)', async () => {
      const pg = new Pg(process.env.TEST_ONLINE);
      const db = await pg.db();
      assert.deepEqual(db.verboseErrors, true);

      let result;
      try {
        await db.query`
          SELECT 1 AS one,
                 2 A two,
                 3 AS three
        `;
      } catch (error) {
        result = error;
      }
      assert.match(
        result.message,
        /syntax error at or near "two".+Line 3: {18}2 A two,.+\^ at.+database\.js line \d+/s
      );

      result = undefined;
      try {
        await db.query`SELECT 1 A one`;
      } catch (error) {
        result = error;
      }
      assert.match(
        result.message,
        /syntax error at or near "one".+Line 1: SELECT 1 A one.+\^ at.+database\.js line \d+/s
      );

      await db.release();
      await pg.end();
    });

    await t.test('Exception without context', async () => {
      const pg = new Pg(process.env.TEST_ONLINE, {verboseErrors: false});
      const db = await pg.db();
      assert.deepEqual(db.verboseErrors, false);

      let result;
      try {
        await pg.query`SELECT 1 A one`;
      } catch (error) {
        result = error;
      }
      assert.match(result.message, /syntax error at or near "one"/s);
      assert.doesNotMatch(result.message, /SELECT 1 A one/s);

      result = undefined;
      try {
        await db.query`SELECT 2 A two`;
      } catch (error) {
        result = error;
      }
      assert.match(result.message, /syntax error at or near "two"/s);
      assert.doesNotMatch(result.message, /SELECT 2 A two/s);

      await db.release();
      await pg.end();
    });

    await db.release();

    await pg.end();
  });
});
