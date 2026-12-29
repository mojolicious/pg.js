import assert from 'node:assert/strict';
import test from 'node:test';
import Pg from '../src/pg.ts';
import {SQLGenerator} from '@mojojs/sql';

const skip = process.env.TEST_ONLINE === undefined ? {skip: 'set TEST_ONLINE to enable this test'} : {};

test('CRUD', skip, async t => {
  // Isolate tests
  const pg = new Pg(process.env.TEST_ONLINE, {searchPath: ['mojo_crud_test']});
  await pg.query`DROP SCHEMA IF EXISTS mojo_crud_test CASCADE`;
  await pg.query`CREATE SCHEMA mojo_crud_test`;
  await pg.query`CREATE TABLE crud_test (id SERIAL PRIMARY KEY, name TEXT)`;
  const db = await pg.db();

  await t.test('Create', async () => {
    assert.equal((await db.insert('crud_test', {name: 'foo'})).count, 1);
    assert.deepEqual([...(await db.select('crud_test'))], [{id: 1, name: 'foo'}]);
    assert.deepEqual((await db.insert('crud_test', {name: 'bar'}, {returning: 'id'})).first, {id: 2});
    assert.equal((await db.insert('crud_test', {id: 1, name: 'foo'}, {onConflict: 'nothing'})).count, 0);
    await db.insert('crud_test', {id: 2, name: 'bar'}, {onConflict: ['id', {name: 'baz'}]});
  });

  await t.test('Read', async () => {
    const all = [
      {id: 1, name: 'foo'},
      {id: 2, name: 'baz'}
    ];
    assert.deepEqual([...(await db.select('crud_test', null, null, {orderBy: 'id'}))], all);
    assert.deepEqual([...(await db.select('crud_test', ['name'], {name: 'foo'}))], [{name: 'foo'}]);
    assert.deepEqual(
      [...(await db.select('crud_test', ['name'], null, {orderBy: {desc: 'id'}}))],
      [{name: 'baz'}, {name: 'foo'}]
    );
    assert.deepEqual([...(await db.select('crud_test', '*', null, {orderBy: 'id', offset: 1}))], [all[1]]);
    assert.deepEqual([...(await db.select('crud_test', '*', null, {orderBy: 'id', limit: 1}))], [all[0]]);
    assert.deepEqual((await db.select('crud_test', pg.sql`count(*)`, {id: {in: [1, 2, 3]}})).first, {count: 2});
  });

  await t.test('Update', async () => {
    assert.equal((await db.update('crud_test', {name: 'yada'}, {name: 'foo'})).count, 1);
    const results = await db.update('crud_test', {name: pg.sql`upper(name)`}, {id: 1}, {returning: '*'});
    assert.deepEqual([...results], [{id: 1, name: 'YADA'}]);
  });

  await t.test('Delete', async () => {
    assert.deepEqual([...(await db.delete('crud_test', {name: 'YADA'}, {returning: 'id'}))], [{id: 1}]);
    assert.equal((await db.delete('crud_test')).count, 1);
    assert.deepEqual([...(await db.select('crud_test'))], []);
  });

  await t.test('Ad-hoc', async () => {
    const {id} = (await pg.insert('crud_test', {name: 'adhoc'}, {returning: 'id'})).first;
    assert.equal((await pg.update('crud_test', {name: 'changed'}, {id})).count, 1);
    assert.deepEqual((await pg.select('crud_test', ['name'], {id})).first, {name: 'changed'});
    assert.equal((await pg.delete('crud_test', {id})).count, 1);
  });

  await t.test('Quoting', async () => {
    await db.query`CREATE TABLE crud_test2 (id SERIAL PRIMARY KEY, "t e s t" TEXT)`;
    await db.insert('crud_test2', {'t e s t': 'foo'});
    await db.insert('mojo_crud_test.crud_test2', {'t e s t': 'bar'});
    assert.deepEqual(
      [...(await db.select('mojo_crud_test.crud_test2'))],
      [
        {id: 1, 't e s t': 'foo'},
        {id: 2, 't e s t': 'bar'}
      ]
    );
  });

  await t.test('Arrays and JSON', async () => {
    await db.query`CREATE TABLE crud_test3 (id SERIAL PRIMARY KEY, names TEXT[], data JSONB)`;
    await db.insert('crud_test3', {names: ['foo', 'bar'], data: {works: '♥'}});
    assert.deepEqual((await db.select('crud_test3')).first, {id: 1, names: ['foo', 'bar'], data: {works: '♥'}});
    await db.update('crud_test3', {names: ['baz']}, {data: {'@>': {$value: {works: '♥'}}}});
    assert.deepEqual((await db.select('crud_test3', 'names')).first, {names: ['baz']});
  });

  await t.test('Join', async () => {
    await db.query`CREATE TABLE crud_test4 (id SERIAL PRIMARY KEY, test1 TEXT)`;
    await db.query`CREATE TABLE crud_test5 (id SERIAL PRIMARY KEY, test2 TEXT)`;
    await db.insert('crud_test4', {test1: 'hello'});
    await db.insert('crud_test5', {test2: 'world'});
    const results = await db.select(
      ['crud_test4', ['crud_test5', 'id', 'id']],
      ['crud_test4.id', 'test1', 'test2', ['crud_test4.test1', 'test3']]
    );
    assert.deepEqual([...results], [{id: 1, test1: 'hello', test2: 'world', test3: 'hello'}]);
  });

  await t.test('Bulk insert', async () => {
    await db.query`CREATE TABLE crud_test6 (id SERIAL PRIMARY KEY, name TEXT UNIQUE, tag TEXT DEFAULT 'none')`;
    const results = await db.insert('crud_test6', [{name: 'foo', tag: 'a'}, {name: 'bar'}], {returning: '*'});
    assert.deepEqual(
      [...results],
      [
        {id: 1, name: 'foo', tag: 'a'},
        {id: 2, name: 'bar', tag: 'none'}
      ]
    );
    const results2 = await db.insert('crud_test6', [{name: 'foo'}, {name: 'baz'}], {
      onConflict: 'nothing',
      returning: 'name'
    });
    assert.deepEqual([...results2], [{name: 'baz'}]);
  });

  await t.test('Custom generator', async () => {
    const pg2 = new Pg(pg, {abstract: new SQLGenerator({nameSep: ''})});
    const db2 = await pg2.db();
    await db2.query`CREATE TEMPORARY TABLE "crud.test" (id INT)`;
    await db2.insert('crud.test', {id: 23});
    assert.deepEqual([...(await db2.select('crud.test'))], [{id: 23}]);
    await db2.release();
    await assert.rejects(pg2.select('no.such.table'), {message: /relation "no.such.table" does not exist/});
  });

  await t.test('Exception with context', async () => {
    const context =
      /"does_not_exist" does not exist.+Line 1: SELECT \* FROM "does_not_exist".+\^ at.+crud\.js line \d+/s;
    await assert.rejects(async () => await db.select('does_not_exist'), {message: context});
    await assert.rejects(async () => await pg.select('does_not_exist'), {message: context});
  });

  // Clean up once we are done
  await db.release();
  await pg.query`DROP SCHEMA mojo_crud_test CASCADE`;
  await pg.end();
});
