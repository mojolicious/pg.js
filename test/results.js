import assert from 'node:assert/strict';
import test from 'node:test';
import Pg from '../src/pg.ts';

const skip = process.env.TEST_ONLINE === undefined ? {skip: 'set TEST_ONLINE to enable this test'} : {};

test('Results', skip, async t => {
  // Isolate tests
  const pg = new Pg(process.env.TEST_ONLINE, {searchPath: ['mojo_results_test']});
  const db = await pg.db();
  await db.query`DROP SCHEMA IF EXISTS mojo_results_test CASCADE`;
  await db.query`CREATE SCHEMA mojo_results_test`;

  await db.query`
    CREATE TABLE IF NOT EXISTS results_test (
      id   BIGSERIAL PRIMARY KEY,
      name TEXT
    )
  `;
  await db.query`INSERT INTO results_test (name) VALUES (${'foo'})`;
  await db.query`INSERT INTO results_test (name) VALUES (${'bar'})`;

  await t.test('Tables', async () => {
    assert.deepEqual((await db.tables()).includes('mojo_results_test.results_test'), true);
    assert.deepEqual((await db.tables()).includes('information_schema.tables'), false);
    assert.deepEqual((await db.tables()).includes('pg_catalog.pg_tables'), false);
  });

  await t.test('Result methods', async () => {
    assert.deepEqual(
      [...(await db.query`SELECT * FROM results_test`)],
      [
        {id: 1, name: 'foo'},
        {id: 2, name: 'bar'}
      ]
    );
    assert.deepEqual((await db.query`SELECT * FROM results_test`).first, {id: 1, name: 'foo'});
    assert.deepEqual((await db.query`SELECT * FROM results_test`).last, {id: 2, name: 'bar'});
    assert.deepEqual([...(await db.query`SELECT * FROM results_test WHERE name = ${'baz'}`)], []);
    assert.deepEqual((await db.query`SELECT * FROM results_test WHERE name = ${'baz'}`).first, undefined);
    assert.deepEqual((await db.query`SELECT * FROM results_test WHERE name = ${'baz'}`).last, undefined);
    assert.deepEqual([...(await db.query`SELECT * FROM results_test WHERE name = ${'bar'}`)], [{id: 2, name: 'bar'}]);
    assert.deepEqual((await db.query`SELECT * FROM results_test`).count, 2);
    assert.deepEqual((await db.query`SHOW SERVER_VERSION`).count, null);
  });

  await t.test('Columns', async () => {
    assert.deepEqual((await db.query`SELECT * FROM results_test`).columns, ['id', 'name']);
    assert.deepEqual((await pg.query`SELECT name FROM results_test WHERE id = 0`).columns, ['name']);
    assert.deepEqual((await db.rawQuery({text: 'SELECT 1 AS one, 2 AS two', rowMode: 'array'})).columns, [
      'one',
      'two'
    ]);
    assert.deepEqual((await db.query`UPDATE results_test SET name = 'x' WHERE id = 0`).columns, []);
    assert.deepEqual((await db.query`SELECT 1 AS one; SELECT 2 AS two`).columns, []);
  });

  await t.test('Many rows', async () => {
    const results = await db.query`SELECT * FROM generate_series(1, 200000) AS num`;
    assert.equal(results.count, 200000);
    assert.equal(results.length, 200000);
    assert.deepEqual(results.last, {num: 200000});
  });

  await t.test('Shared connection cache', async () => {
    const pg2 = new Pg(pg);

    const db = await pg2.db();
    assert.deepEqual((await db.query`SELECT * FROM results_test`).first, {id: 1, name: 'foo'});
    assert.deepEqual((await db.query`SELECT * FROM results_test`).last, {id: 2, name: 'bar'});
    await db.release();

    await pg2.end();
  });

  await t.test('JSON', async () => {
    assert.deepEqual((await db.query`SELECT ${{bar: 'baz'}}::JSON AS foo`).first, {foo: {bar: 'baz'}});
  });

  await t.test('Transactions', async () => {
    const tx = await db.begin();
    try {
      await db.query`INSERT INTO results_test (name) VALUES ('tx1')`;
      await db.query`INSERT INTO results_test (name) VALUES ('tx1')`;
      await tx.commit();
    } finally {
      await tx.rollback();
    }
    assert.deepEqual(
      [...(await db.query`SELECT * FROM results_test WHERE name = ${'tx1'}`)],
      [
        {id: 3, name: 'tx1'},
        {id: 4, name: 'tx1'}
      ]
    );

    const tx2 = await db.begin();
    try {
      await db.query`INSERT INTO results_test (name) VALUES ('tx1')`;
      await db.query`INSERT INTO results_test (name) VALUES ('tx1')`;
    } finally {
      await tx2.rollback();
    }
    assert.deepEqual(
      [...(await db.query`SELECT * FROM results_test WHERE name = ${'tx1'}`)],
      [
        {id: 3, name: 'tx1'},
        {id: 4, name: 'tx1'}
      ]
    );

    let result;
    const tx3 = await db.begin();
    try {
      await db.query`INSERT INTO results_test (name) VALUES ('tx1')`;
      await db.query`INSERT INTO results_test (name) VALUES ('tx1')`;
      await db.query`does_not_exist`;
      await tx3.commit();
    } catch (error) {
      result = error;
    } finally {
      await tx3.rollback();
    }
    assert.match(result.message, /does_not_exist/);
    assert.deepEqual(
      [...(await db.query`SELECT * FROM results_test WHERE name = ${'tx1'}`)],
      [
        {id: 3, name: 'tx1'},
        {id: 4, name: 'tx1'}
      ]
    );
  });

  // Clean up once we are done
  await db.query`DROP SCHEMA mojo_results_test CASCADE`;

  await db.release();
  await pg.end();
});
