import assert from 'node:assert/strict';
import test from 'node:test';
import Pg from '../src/pg.ts';

test('Connections', async t => {
  await t.test('Pass-through', () => {
    assert.deepEqual(Pg.parseConfig({database: 'test'}), {database: 'test'});
  });

  await t.test('Minimal connection string with database', () => {
    assert.deepEqual(Pg.parseConfig('postgresql:///test1'), {database: 'test1'});
    assert.deepEqual(Pg.parseConfig({database: 'test1'}), {database: 'test1'});
  });

  await t.test('Connection string with host and port', () => {
    assert.deepEqual(Pg.parseConfig('postgresql://127.0.0.1:8080/test2'), {
      host: '127.0.0.1',
      port: 8080,
      database: 'test2'
    });
  });

  await t.test('Connection string username but without host', () => {
    assert.deepEqual(Pg.parseConfig('postgres://postgres@/test3'), {user: 'postgres', database: 'test3'});
  });

  await t.test('Connection string with unix domain socket', () => {
    assert.deepEqual(Pg.parseConfig('postgresql://x1:y2@%2ftmp%2fpg.sock/test4'), {
      user: 'x1',
      password: 'y2',
      host: '/tmp/pg.sock',
      database: 'test4'
    });
    assert.deepEqual(Pg.parseConfig('postgresql://x1:y2@/test5?host=/tmp/pg.sock'), {
      user: 'x1',
      password: 'y2',
      host: '/tmp/pg.sock',
      database: 'test5'
    });
  });

  await t.test('Connection string with lots of zeros', () => {
    assert.deepEqual(Pg.parseConfig('postgresql://0:0@/0'), {user: '0', password: '0', database: '0'});
  });

  await t.test('Common variations', () => {
    assert.deepEqual(Pg.parseConfig('postgresql://postgres:postgres@postgres:5432/postgres'), {
      user: 'postgres',
      password: 'postgres',
      host: 'postgres',
      port: 5432,
      database: 'postgres'
    });
    assert.deepEqual(Pg.parseConfig('postgresql://postgres:postgres@/postgres'), {
      user: 'postgres',
      password: 'postgres',
      database: 'postgres'
    });
  });

  await t.test('Connection string with search path', async () => {
    assert.deepEqual(Pg.parseConfig('postgresql://a:b@/c?search_path=test1&search_path=test2'), {
      user: 'a',
      password: 'b',
      database: 'c',
      searchPath: ['test1', 'test2']
    });

    const pg = new Pg('postgresql:///test?search_path=test1');
    assert.deepEqual(pg.searchPath, ['test1']);
    await pg.end();
    const pg2 = new Pg('postgresql:///test?search_path=test1', {searchPath: ['test2']});
    assert.deepEqual(pg2.searchPath, ['test2']);
    await pg2.end();
  });

  await t.test('Options with connection parameters', async () => {
    const pg = new Pg({database: 'test', autoMigrate: true, searchPath: ['test1'], verboseErrors: false});
    assert.equal(pg.pool.options.database, 'test');
    assert.equal(pg.autoMigrate, true);
    assert.deepEqual(pg.searchPath, ['test1']);
    assert.equal(pg.verboseErrors, false);
    await pg.end();

    const pg2 = new Pg();
    assert.equal(pg2.autoMigrate, false);
    assert.deepEqual(pg2.searchPath, []);
    assert.equal(pg2.verboseErrors, true);
    await pg2.end();
  });

  await t.test('Invalid connection string', () => {
    let result;
    try {
      Pg.parseConfig('http://127.0.0.1');
    } catch (error) {
      result = error;
    }
    assert.match(result.message, /Invalid connection string/);

    assert.throws(() => Pg.parseConfig('postgre://sri:s3cret@localhost/test'), {message: 'Invalid connection string'});
  });
});
