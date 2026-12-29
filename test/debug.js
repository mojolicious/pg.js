process.env.MOJO_PG_DEBUG = '1';

import assert from 'node:assert/strict';
import test from 'node:test';
import {captureOutput} from '@mojojs/util';

const {default: Pg} = await import('../src/pg.ts');

const skip = process.env.TEST_ONLINE === undefined ? {skip: 'set TEST_ONLINE to enable this test'} : {};

test('Debug', skip, async t => {
  const pg = new Pg(process.env.TEST_ONLINE);

  await t.test('Select (ad-hoc query)', async () => {
    const output = await captureOutput(
      async () => {
        await pg.query`SELECT 1 AS one`;
      },
      {stderr: true, stdout: false}
    );
    assert.match(output.toString(), /SELECT 1 AS one/s);

    const output2 = await captureOutput(
      async () => {
        await pg.rawQuery({text: 'SELECT 2 AS two'});
      },
      {stderr: true, stdout: false}
    );
    assert.match(output2.toString(), /SELECT 2 AS two/s);
  });

  await t.test('Select (with database object)', async () => {
    const output = await captureOutput(
      async () => {
        const db = await pg.db();
        await db.query`SELECT 2 AS two`;
        await db.release();
      },
      {stderr: true, stdout: false}
    );
    assert.match(output.toString(), /SELECT 2 AS two/s);

    const output2 = await captureOutput(
      async () => {
        const db = await pg.db();
        await db.rawQuery({text: 'SELECT 1 AS one'});
        await db.release();
      },
      {stderr: true, stdout: false}
    );
    assert.match(output2.toString(), /SELECT 1 AS one/s);
  });

  await t.test('Select (generated)', async () => {
    const output = await captureOutput(
      async () => {
        await pg.select('pg_catalog.pg_tables', '*', null, {limit: 1});
      },
      {stderr: true, stdout: false}
    );
    assert.match(output.toString(), /SELECT \* FROM "pg_catalog"\."pg_tables" LIMIT \$1/s);
  });

  await pg.end();
});
