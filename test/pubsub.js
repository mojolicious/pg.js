import assert from 'node:assert/strict';
import {once} from 'node:events';
import test from 'node:test';
import Pg from '../src/pg.ts';

const skip = process.env.TEST_ONLINE === undefined ? {skip: 'set TEST_ONLINE to enable this test'} : {};

test('PubSub', {...skip, timeout: 60000}, async t => {
  const admin = new Pg(process.env.TEST_ONLINE);

  // Collect messages, and wait until there are enough of them
  const collector = () => {
    const messages = [];
    const waiting = [];
    return {
      messages,
      push: message => {
        messages.push(message);
        waiting.filter(({num}) => num === messages.length).forEach(({resolve}) => resolve());
      },
      wait: num => new Promise(resolve => (messages.length >= num ? resolve() : waiting.push({num, resolve})))
    };
  };

  // Lose the shared connection
  const terminate = async pg => {
    const pid = await (await pg.pubsub.db()).pid();
    const disconnect = once(pg.pubsub, 'disconnect');
    await admin.query`SELECT pg_terminate_backend(${pid})`;
    await disconnect;
    return pid;
  };

  await t.test('Listen and notify', async () => {
    const pg = new Pg(process.env.TEST_ONLINE);
    const first = collector();
    const second = collector();
    assert.equal(await pg.pubsub.listen('pstest', first.push), first.push);
    await pg.pubsub.listen('pstest', second.push);
    await pg.pubsub.notify('pstest', '♥test♥');
    await pg.pubsub.notify('pstest');
    const db = await admin.db();
    await db.notify('pstest', 'stop');
    await db.release();
    await first.wait(3);
    await second.wait(3);
    assert.deepEqual(first.messages, ['♥test♥', '', 'stop']);
    assert.deepEqual(second.messages, ['♥test♥', '', 'stop']);
    await pg.end();
  });

  await t.test('JSON', async () => {
    const pg = new Pg(process.env.TEST_ONLINE);
    const json = collector();
    const raw = collector();
    await pg.pubsub.json('pstest').listen('pstest', json.push);
    await pg.pubsub.listen('pstest2', raw.push);
    await admin.pubsub.notify('pstest', 'fail');
    await pg.pubsub.notify('pstest');
    await pg.pubsub.notify('pstest', {msg: '♥works♥'});
    await pg.pubsub.notify('pstest', [1, 2, 3]);
    await pg.pubsub.notify('pstest', true);
    await pg.pubsub.notify('pstest2', '♥works♥');
    await json.wait(5);
    await raw.wait(1);
    assert.deepEqual(json.messages, [undefined, null, {msg: '♥works♥'}, [1, 2, 3], true]);
    assert.deepEqual(raw.messages, ['♥works♥']);
    await pg.end();
  });

  await t.test('Unsubscribe', async () => {
    const pg = new Pg(process.env.TEST_ONLINE);
    const all = collector();
    const first = collector();
    const second = collector();
    const db = await pg.pubsub.db();
    const channels = async () => (await db.query`SELECT pg_listening_channels() AS name`).map(row => row.name);
    await pg.pubsub.listen('pstest', first.push);
    await pg.pubsub.listen('pstest', second.push);
    await pg.pubsub.listen('pstest2', all.push);

    await pg.pubsub.unlisten('pstest', first.push);
    await pg.pubsub.notify('pstest', 'second');
    await second.wait(1);
    assert.deepEqual(first.messages, []);
    assert.deepEqual([...(await channels())].sort(), ['pstest', 'pstest2']);

    await pg.pubsub.unlisten('pstest', second.push);
    assert.deepEqual([...(await channels())], ['pstest2']);

    await pg.pubsub.listen('pstest', first.push);
    await pg.pubsub.listen('pstest', second.push);
    await pg.pubsub.unlisten('pstest');
    await pg.pubsub.unlisten('pstest');
    await pg.pubsub.notify('pstest', 'third');
    await pg.pubsub.notify('pstest2', 'done');
    await all.wait(1);
    assert.deepEqual(first.messages, []);
    assert.deepEqual(second.messages, ['second']);
    await pg.end();
  });

  await t.test('Concurrent changes', async () => {
    const pg = new Pg(process.env.TEST_ONLINE);
    const {messages, push, wait} = collector();
    const {pubsub} = pg;
    await Promise.all([
      pubsub.listen('pstest', push),
      pubsub.unlisten('pstest', push),
      pubsub.listen('pstest', push),
      pubsub.listen('pstest2', push),
      pubsub.listen('pstest3', push),
      pubsub.unlisten('pstest2', push)
    ]);
    assert.equal(pg.pool.totalCount, 1);
    const db = await pubsub.db();
    const results = await db.query`SELECT pg_listening_channels() AS name`;
    assert.deepEqual([...results.map(row => row.name)].sort(), ['pstest', 'pstest3']);
    await pubsub.notify('pstest2', 'ignored');
    await pubsub.notify('pstest', 'works');
    await wait(1);
    assert.deepEqual(messages, ['works']);
    await pg.end();
  });

  await t.test('Channel names are always escaped', async () => {
    const pg = new Pg(process.env.TEST_ONLINE);
    const {messages, push, wait} = collector();
    await pg.pubsub.listen('ps"test', push);
    await pg.pubsub.listen('*', push);
    await pg.pubsub.notify('*', 'star');
    await wait(1);
    await pg.pubsub.unlisten('*');
    await pg.pubsub.notify('ps"test', 'still listening');
    await wait(2);
    assert.deepEqual(messages, ['star', 'still listening']);
    await assert.rejects(pg.pubsub.notify('x'.repeat(100)), {message: /channel name too long/});
    await pg.end();
  });

  await t.test('Change subscribers from callback', async () => {
    const pg = new Pg(process.env.TEST_ONLINE);
    const {messages, push, wait} = collector();
    const second = () => push('second');
    const late = () => push('late');
    await pg.pubsub.listen('pstest', () => {
      push('first');
      pg.pubsub.unlisten('pstest', second);
      pg.pubsub.listen('pstest', late);
    });
    await pg.pubsub.listen('pstest', second);
    await pg.pubsub.listen('pstest', () => push('third'));
    await pg.pubsub.notify('pstest');
    await wait(2);
    assert.deepEqual(messages, ['first', 'third']);
    await pg.pubsub.notify('pstest');
    await wait(5);
    assert.deepEqual(messages, ['first', 'third', 'first', 'third', 'late']);
    await pg.end();
  });

  await t.test('Reset from callback', async () => {
    const pg = new Pg(process.env.TEST_ONLINE);
    const {messages, push, wait} = collector();
    let reset;
    await pg.pubsub.listen('pstest', () => {
      reset = pg.pubsub.reset();
      push('first');
    });
    await pg.pubsub.listen('pstest', () => push('second'));
    await pg.pubsub.notify('pstest');
    await wait(1);
    await reset;
    assert.deepEqual(messages, ['first']);
    await pg.end();
  });

  await t.test('Exception in callback', async () => {
    const pg = new Pg(process.env.TEST_ONLINE);
    const {messages, push, wait} = collector();
    const errors = collector();
    pg.pubsub.on('error', error => errors.push(error.message));
    await pg.pubsub.listen('pstest', payload => {
      throw new Error(`sync: ${payload}`);
    });
    await pg.pubsub.listen('pstest', async payload => {
      throw new Error(`async: ${payload}`);
    });
    await pg.pubsub.listen('pstest', push);
    await pg.pubsub.notify('pstest', 'one');
    await pg.pubsub.notify('pstest', 'two');
    await wait(2);
    await errors.wait(4);
    assert.deepEqual(messages, ['one', 'two']);
    assert.deepEqual([...errors.messages].sort(), ['async: one', 'async: two', 'sync: one', 'sync: two']);
    await pg.end();
  });

  await t.test('Reconnect', async () => {
    const pg = new Pg(process.env.TEST_ONLINE);
    const {messages, push, wait} = collector();
    const {pubsub} = pg;
    pubsub.reconnectInterval = 10;
    await pubsub.listen('pstest', push);
    await pubsub.listen('pstest2', push);

    // Change subscriptions without a connection
    let changes;
    pubsub.once('disconnect', () => {
      changes = Promise.all([pubsub.listen('pstest3', push), pubsub.unlisten('pstest2')]);
    });
    const reconnect = once(pubsub, 'reconnect');
    const pid = await terminate(pg);
    await changes;
    const [db] = await reconnect;
    assert.notEqual(await db.pid(), pid);
    assert.equal(await pubsub.db(), db);

    await pubsub.notify('pstest2', 'failed');
    await pubsub.notify('pstest', 'works');
    await pubsub.notify('pstest3', 'works too');
    await wait(2);
    assert.deepEqual(messages, ['works', 'works too']);
    await pg.end();
    assert.equal(pg.pool.totalCount, 0);
  });

  await t.test('Reconnect with multiple attempts', async () => {
    let failures = -1;
    const pg = new Pg(process.env.TEST_ONLINE, {
      idleTimeoutMillis: 1,
      onConnect: () => {
        if (failures >= 0 && failures++ < 2) throw new Error('Not yet');
      }
    });
    const {messages, push, wait} = collector();
    pg.pubsub.reconnectInterval = 10;
    await pg.pubsub.listen('pstest', push);
    failures = 0;
    const reconnect = once(pg.pubsub, 'reconnect');
    await terminate(pg);
    await reconnect;
    assert.equal(failures, 3);
    await pg.pubsub.notify('pstest', 'works');
    await wait(1);
    assert.deepEqual(messages, ['works']);
    await pg.end();
  });

  await t.test('Failed to subscribe', async () => {
    let isBroken = true;
    const pg = new Pg(process.env.TEST_ONLINE, {
      onConnect: () => {
        if (isBroken === true) throw new Error('Not yet');
      }
    });
    const failed = collector();
    const {messages, push, wait} = collector();
    await assert.rejects(pg.pubsub.listen('pstest', failed.push), {message: 'Not yet'});
    await assert.rejects(pg.pubsub.subscribe('pstest'), {message: 'Not yet'});
    isBroken = false;
    await pg.pubsub.listen('pstest', push);
    await pg.pubsub.notify('pstest', 'works');
    await wait(1);
    assert.deepEqual(messages, ['works']);
    assert.deepEqual(failed.messages, []);
    await pg.end();
  });

  await t.test('Failed to subscribe to all channels', async () => {
    const pg = new Pg(process.env.TEST_ONLINE, {
      onConnect: async client => {
        await client.query('BEGIN');
        await client.query('does_not_exist').catch(() => {});
      }
    });
    await assert.rejects(
      pg.pubsub.listen('pstest', () => {}),
      {message: /transaction is aborted/}
    );
    assert.equal(pg.pool.idleCount, pg.pool.totalCount);
    await pg.end();
  });

  await t.test('Invalid channel name', async () => {
    const pg = new Pg(process.env.TEST_ONLINE);
    const {messages, push, wait} = collector();
    const invalid = {message: 'Invalid channel name'};
    const longest = 'x'.repeat(63);
    pg.pubsub.reconnectInterval = 10;
    await pg.pubsub.listen(longest, push);
    const reconnect = once(pg.pubsub, 'reconnect');
    await terminate(pg);
    for (const name of ['', 'ps\0test', 'x'.repeat(64), '♥'.repeat(22)]) {
      await assert.rejects(pg.pubsub.listen(name, push), invalid);
      await assert.rejects(pg.pubsub.subscribe(name), invalid);
    }
    await reconnect;
    await pg.pubsub.notify(longest, 'works');
    await wait(1);
    assert.deepEqual(messages, ['works']);
    await pg.end();
  });

  await t.test('Reset', async () => {
    const pg = new Pg(process.env.TEST_ONLINE);
    const old = collector();
    const {messages, push, wait} = collector();
    let disconnects = 0;
    pg.pubsub.on('disconnect', () => disconnects++);
    await pg.pubsub.json('pstest').listen('pstest', old.push);
    await pg.pubsub.reset();
    assert.equal(pg.pool.idleCount, pg.pool.totalCount);
    await pg.pubsub.listen('pstest', push);
    await pg.pubsub.notify('pstest', 'works');
    await wait(1);
    assert.deepEqual(messages, ['works']);
    assert.deepEqual(old.messages, []);
    assert.equal(disconnects, 0);
    await pg.end();
  });

  await t.test('Reset while reconnecting', async () => {
    const pg = new Pg(process.env.TEST_ONLINE);
    const {messages, push, wait} = collector();
    pg.pubsub.reconnectInterval = 1000000;
    await pg.pubsub.listen('pstest', () => {});
    await terminate(pg);
    await pg.pubsub.reset();
    await pg.pubsub.listen('pstest', push);
    await pg.pubsub.notify('pstest', 'works');
    await wait(1);
    assert.deepEqual(messages, ['works']);
    await pg.end();
  });

  await t.test('Shared connection pool', async () => {
    const pg = new Pg(process.env.TEST_ONLINE);
    const pg2 = new Pg(pg);
    const {messages, push, wait} = collector();
    await pg2.pubsub.listen('pstest', push);
    await pg.pubsub.notify('pstest', 'works');
    await wait(1);
    assert.deepEqual(messages, ['works']);
    await pg2.end();
    await pg.end();
  });

  await t.test('Subscription', async () => {
    const pg = new Pg(process.env.TEST_ONLINE);
    const sub = await pg.pubsub.subscribe('pstest');
    assert.equal(sub.channel, 'pstest');
    const first = sub.receive();
    const second = sub.receive();
    for (const payload of ['first', 'second', 'third', '']) await pg.pubsub.notify('pstest', payload);
    assert.deepEqual([await first, await second], ['first', 'second']);
    assert.deepEqual([await sub.receive(), await sub.receive()], ['third', '']);

    const pending = sub.receive();
    await sub.close();
    await sub.close();
    assert.equal(await pending, undefined);
    assert.equal(await sub.receive(), undefined);
    const results = await (await pg.pubsub.db()).query`SELECT pg_listening_channels()`;
    assert.equal(results.length, 0);
    await pg.end();
  });

  await t.test('Subscription (unreceived messages are discarded)', async () => {
    const pg = new Pg(process.env.TEST_ONLINE);
    const {push, wait} = collector();
    const sub = await pg.pubsub.subscribe('pstest');
    await pg.pubsub.listen('pstest', push);
    await pg.pubsub.notify('pstest', 'ignored');
    await wait(1);
    await sub[Symbol.asyncDispose]();
    assert.equal(await sub.receive(), undefined);
    await pg.end();
  });

  await t.test('Subscription (iterator)', async () => {
    const pg = new Pg(process.env.TEST_ONLINE);
    const sub = await pg.pubsub.subscribe('pstest');
    for (const payload of ['one', 'two', 'three']) await pg.pubsub.notify('pstest', payload);
    const messages = [];
    for await (const message of sub) {
      messages.push(message);
      if (messages.length === 2) break;
    }
    assert.deepEqual(messages, ['one', 'two']);
    assert.equal(await sub.receive(), undefined);
    await pg.end();
  });

  await t.test('Subscription (closed by other methods)', async () => {
    for (const close of [pg => pg.pubsub.unlisten('pstest'), pg => pg.pubsub.reset(), pg => pg.end()]) {
      const pg = new Pg(process.env.TEST_ONLINE);
      const sub = await pg.pubsub.subscribe('pstest');
      const messages = [];
      const loop = (async () => {
        for await (const message of sub) messages.push(message);
      })();
      await close(pg);
      await loop;
      assert.deepEqual(messages, []);
      await pg.end().catch(() => {});
    }
  });

  await t.test('Subscription (signal)', async () => {
    const pg = new Pg(process.env.TEST_ONLINE);
    const ac = new AbortController();
    const sub = await pg.pubsub.subscribe('pstest', {signal: ac.signal});
    const pending = sub.receive();
    ac.abort();
    assert.equal(await pending, undefined);

    const sub2 = await pg.pubsub.subscribe('pstest', {signal: ac.signal});
    assert.equal(await sub2.receive(), undefined);

    // Aborted while subscribing
    const ac2 = new AbortController();
    const promise = pg.pubsub.subscribe('pstest', {signal: ac2.signal});
    ac2.abort();
    assert.equal(await (await promise).receive(), undefined);
    const results = await (await pg.pubsub.db()).query`SELECT pg_listening_channels()`;
    assert.equal(results.length, 0);
    await pg.end();
  });

  await t.test('Subscription (JSON)', async () => {
    const pg = new Pg(process.env.TEST_ONLINE);
    const sub = await pg.pubsub.json('pstest').subscribe('pstest');
    for (const payload of ['not json', 'null', 'false', '{"works":"♥"}']) await admin.pubsub.notify('pstest', payload);
    assert.equal(await sub.receive(), false);
    assert.deepEqual(await sub.receive(), {works: '♥'});
    await pg.end();
  });

  await t.test('Subscription (reconnect)', async () => {
    const pg = new Pg(process.env.TEST_ONLINE);
    pg.pubsub.reconnectInterval = 10;
    const sub = await pg.pubsub.subscribe('pstest');
    await pg.pubsub.notify('pstest', 'before');
    assert.equal(await sub.receive(), 'before');
    const pending = sub.receive();
    const reconnect = once(pg.pubsub, 'reconnect');
    await terminate(pg);
    await reconnect;
    await pg.pubsub.notify('pstest', 'after');
    assert.equal(await pending, 'after');
    await pg.end();
  });

  await admin.end();
});
