import assert from 'node:assert/strict';
import test from 'node:test';
import Pg from '../src/pg.ts';
import Path from '@mojojs/path';

const skip = process.env.TEST_ONLINE === undefined ? {skip: 'set TEST_ONLINE to enable this test'} : {};

test('Migrations', skip, async t => {
  // Isolate tests
  const pg = new Pg(process.env.TEST_ONLINE, {searchPath: ['mojo_migrations_test']});
  await pg.query`DROP SCHEMA IF EXISTS mojo_migrations_test CASCADE`;
  await pg.query`CREATE SCHEMA mojo_migrations_test`;

  await t.test('Defaults', async () => {
    assert.equal(pg.migrations.name, 'migrations');
    assert.equal(await pg.migrations.active(), 0);
    assert.equal(pg.migrations.latest, 0);
  });

  await t.test('Create migrations table', async () => {
    assert.deepEqual((await pg.tables()).includes('mojo_migrations_test.mojo_migrations'), false);
    assert.equal(await pg.migrations.active(), 0);

    await pg.migrations.migrate();
    assert.deepEqual((await pg.tables()).includes('mojo_migrations_test.mojo_migrations'), false);
    assert.equal(await pg.migrations.active(), 0);

    pg.migrations.fromString('-- 1 up\n\n');
    await pg.migrations.migrate();
    assert.deepEqual((await pg.tables()).includes('mojo_migrations_test.mojo_migrations'), true);
    assert.equal(await pg.migrations.active(), 1);
  });

  await t.test('Simple migrations', async () => {
    pg.migrations.name = 'simple';
    pg.migrations.fromString(simpleMigrations);
    assert.equal(pg.migrations.latest, 10);
    assert.equal(await pg.migrations.active(), 0);

    const sql = pg.migrations.sqlFor(0, 10);
    assert.match(sql, /CREATE TABLE migration_test_four/s);
    await pg.migrations.migrate();
    assert.equal(await pg.migrations.active(), 10);

    assert.deepEqual([...(await pg.query`SELECT * FROM migration_test_four`)], [{test: 10}]);
  });

  await t.test('Different stntax variations', async () => {
    pg.migrations.name = 'syntax_variations';
    pg.migrations.fromString(syntaxVariations);
    assert.equal(pg.migrations.latest, 10);
    assert.equal(await pg.migrations.active(), 0);
    await pg.migrations.migrate();
    assert.deepEqual((await pg.tables()).includes('mojo_migrations_test.migration_test_one'), true);
    assert.deepEqual((await pg.tables()).includes('mojo_migrations_test.migration_test_two'), true);
    assert.deepEqual([...(await pg.query`SELECT * FROM migration_test_one`)], [{foo: 'works ♥'}]);
    assert.equal(await pg.migrations.active(), 10);

    await pg.migrations.migrate(1);
    assert.equal(await pg.migrations.active(), 1);
    assert.deepEqual([...(await pg.query`SELECT * FROM migration_test_one`)], []);

    await pg.migrations.migrate(3);
    assert.equal(await pg.migrations.active(), 3);
    assert.deepEqual([...(await pg.query`SELECT * FROM migration_test_one`)], [{foo: 'works ♥'}]);
    assert.deepEqual([...(await pg.query`SELECT * FROM migration_test_two`)], []);

    await pg.migrations.migrate(10);
    assert.equal(await pg.migrations.active(), 10);
    assert.deepEqual([...(await pg.query`SELECT * FROM migration_test_two`)], [{bar: 'works too'}]);

    await pg.migrations.migrate(0);
    assert.equal(await pg.migrations.active(), 0);
  });

  await t.test('Bad and concurrent migrations', async () => {
    const pg2 = new Pg(process.env.TEST_ONLINE, {searchPath: ['mojo_migrations_test']});
    const file = Path.currentFile().sibling('support', 'migrations', 'test.sql');
    await pg2.migrations.fromFile(file, {name: 'migrations_test2'});
    assert.equal(pg2.migrations.latest, 4);
    assert.equal(await pg2.migrations.active(), 0);

    let result;
    try {
      await pg2.migrations.migrate();
    } catch (error) {
      result = error;
    }
    assert.match(result.message, /does_not_exist/);
    assert.equal(await pg2.migrations.active(), 0);

    await pg2.migrations.migrate(3);
    assert.equal(await pg2.migrations.active(), 3);

    await pg2.migrations.migrate(2);
    assert.equal(await pg2.migrations.active(), 2);

    assert.equal(await pg.migrations.active(), 0);
    await pg.migrations.migrate();
    assert.equal(await pg.migrations.active(), 10);
    assert.deepEqual((await pg.query`SELECT * FROM migration_test_three`).first, {baz: 'just'});
    assert.deepEqual([...(await pg.query`SELECT * FROM migration_test_three`)], [{baz: 'just'}, {baz: 'works ♥'}]);
    assert.deepEqual((await pg.query`SELECT * FROM migration_test_three`).last, {baz: 'works ♥'});

    await pg.migrations.migrate(0);
    assert.equal(await pg.migrations.active(), 0);
    await pg2.migrations.migrate(0);
    assert.equal(await pg2.migrations.active(), 0);

    await pg2.end();
  });

  await t.test('Unknown version', async () => {
    let result;
    try {
      await pg.migrations.migrate(23);
    } catch (error) {
      result = error;
    }
    assert.match(result.message, /Version 23 has no migration/);
  });

  await t.test('Version mismatch', async () => {
    pg.migrations.fromString(newerVersion, {name: 'migrations_test3'});
    await pg.migrations.migrate();
    assert.equal(await pg.migrations.active(), 2);

    pg.migrations.fromString(olderVersion);
    let result;
    try {
      await pg.migrations.migrate();
    } catch (error) {
      result = error;
    }
    assert.match(result.message, /Active version 2 is greater than the latest version 1/);

    let result2;
    try {
      await pg.migrations.migrate(0);
    } catch (error) {
      result2 = error;
    }
    assert.match(result2.message, /Active version 2 is greater than the latest version 1/);
  });

  await t.test('Migration directory', async () => {
    const pg2 = new Pg(process.env.TEST_ONLINE, {searchPath: ['mojo_migrations_test']});
    const dir = Path.currentFile().sibling('support', 'migrations', 'tree');
    await pg2.migrations.fromDirectory(dir, {name: 'directory tree'});
    assert.deepEqual((await pg2.tables()).includes('mojo_migrations_test.migration_test_three'), false);
    await pg2.migrations.migrate(2);
    assert.deepEqual((await pg2.tables()).includes('mojo_migrations_test.migration_test_three'), true);
    assert.equal(await pg2.migrations.active(), 2);
    assert.deepEqual([...(await pg2.query`SELECT * FROM migration_test_three`)], [{baz: 'just'}, {baz: 'works ♥'}]);

    let result;
    try {
      await pg.migrations.migrate(36);
    } catch (error) {
      result = error;
    }
    assert.match(result.message, /Version 36 has no migration/);

    let result2;
    try {
      await pg.migrations.migrate(54);
    } catch (error) {
      result2 = error;
    }
    assert.match(result2.message, /Version 54 has no migration/);

    let result3;
    try {
      await pg.migrations.migrate(55);
    } catch (error) {
      result3 = error;
    }
    assert.match(result3.message, /Version 55 has no migration/);

    await pg2.migrations.migrate(99);
    assert.equal(await pg2.migrations.active(), 99);
    assert.deepEqual((await pg2.tables()).includes('mojo_migrations_test.migration_test_luft_balloons'), true);

    const dir2 = Path.currentFile().sibling('support', 'migrations', 'tree2');
    await pg2.migrations.fromDirectory(dir2);
    assert.equal(pg2.migrations.latest, 8);

    await pg2.end();
  });

  // Clean up once we are done
  await pg.query`DROP SCHEMA mojo_migrations_test CASCADE`;

  await pg.end();
});

const simpleMigrations = `
-- 7 up
CREATE TABLE migration_test_four (test INT);

-- 10 up
INSERT INTO migration_test_four VALUES (10);
`;

const syntaxVariations = `
-- 1 up
CREATE TABLE IF NOT EXISTS migration_test_one (foo VARCHAR(255));

-- 1down

  DROP TABLE IF EXISTS migration_test_one;

  -- 2 up

INSERT INTO migration_test_one VALUES ('works ♥');
-- 2 down
DELETE FROM migration_test_one WHERE foo = 'works ♥';
--
--  3 Up, create
--        another
--        table?
CREATE TABLE IF NOT EXISTS migration_test_two (bar VARCHAR(255));
--3  DOWN
DROP TABLE IF EXISTS migration_test_two;

-- 10 up (not down)
INSERT INTO migration_test_two VALUES ('works too');
-- 10 down (not up)
DELETE FROM migration_test_two WHERE bar = 'works too';
`;

const newerVersion = `
-- 2 up
CREATE TABLE migration_test_five (test INT);
-- 2 down
DROP TABLE migration_test_five;
`;

const olderVersion = `
-- 1 up
CREATE TABLE migration_test_five (test INT);
`;
