import type {Database} from './database.ts';
import type Pg from './pg.ts';
import type {Notification} from 'pg';
import EventEmitter from 'node:events';
import {Subscription, type SubscriptionOptions} from './subscription.ts';

type Callback = (payload: any) => unknown;

interface PubSubEvents {
  disconnect: (this: PubSub, db: Database) => void;
  error: (this: PubSub, error: unknown) => void;
  reconnect: (this: PubSub, db: Database) => void;
}

declare interface PubSubEventEmitter {
  on: <T extends keyof PubSubEvents>(event: T, listener: PubSubEvents[T]) => this;
  once: <T extends keyof PubSubEvents>(event: T, listener: PubSubEvents[T]) => this;
  emit: <T extends keyof PubSubEvents>(event: T, ...args: Parameters<PubSubEvents[T]>) => boolean;
}

/**
 * PostgreSQL publish/subscribe class. Allows many subscribers to share the same database connection.
 */
class PubSub extends EventEmitter implements PubSubEventEmitter {
  /**
   * Time in milliseconds to wait before every attempt to replace a lost connection.
   */
  reconnectInterval = 1000;

  _callbacks: Map<string, Set<Callback>> = new Map();
  _db: Database | undefined;
  _jsonChannels: Set<string> = new Set();
  _pg: Pg;
  _queue: Promise<unknown> = Promise.resolve();
  _reconnecting: NodeJS.Timeout | undefined;
  _subscriptions: Set<Subscription> = new Set();

  constructor(pg: Pg) {
    super();
    this._pg = pg;
    this.on('disconnect', () => this._reconnect());
  }

  /**
   * Get shared database connection, a new one will be established if necessary.
   * @example
   * // Try to reconnect immediately, and not only after the first interval
   * pg.pubsub.on('disconnect', () => pg.pubsub.db().catch(() => {}));
   */
  async db(): Promise<Database> {
    return await this._enqueue(() => this._connect());
  }

  /**
   * Activate automatic JSON encoding and decoding for a channel.
   * @example
   * await pg.pubsub.json('foo').listen('foo', payload => console.log(payload.bar));
   * await pg.pubsub.notify('foo', {bar: 'I ♥ Mojolicious!'});
   */
  json(channel: string): this {
    this._jsonChannels.add(channel);
    return this;
  }

  /**
   * Subscribe to a channel, there is no limit on how many subscribers a channel can have. Exceptions in callbacks do
   * not affect other subscribers, and are passed on to the `error` event.
   * @example
   * const callback = await pg.pubsub.listen('foo', payload => console.log(`Received: ${payload}`));
   * await pg.pubsub.unlisten('foo', callback);
   */
  async listen<T extends Callback>(channel: string, callback: T): Promise<T> {
    // One bad name would prevent all channels from being subscribed to again after a reconnect
    if (isValidChannel(channel) === false) throw new Error('Invalid channel name');

    const callbacks = this._callbacks.get(channel) ?? new Set();
    this._callbacks.set(channel, callbacks.add(callback));

    // All channels are subscribed to once there is a new connection
    if (this._reconnecting !== undefined) return callback;

    try {
      await this._sync(channel);
    } catch (error) {
      this._forget(channel, callback);
      throw error;
    }

    return callback;
  }

  /**
   * Notify a channel. Every call can use a different database connection, so wait for the previous one if notifications
   * have to arrive in the right order.
   */
  async notify(channel: string, payload?: any): Promise<void> {
    const text = this._jsonChannels.has(channel) ? JSON.stringify(payload ?? null) : payload;
    await this._pg.query`SELECT pg_notify(${channel}, ${text})`;
  }

  /**
   * Reset all subscriptions, JSON settings and the database connection. There will be no new connection until it is
   * needed again.
   */
  async reset(): Promise<void> {
    this._stopReconnecting();
    this._jsonChannels.clear();
    for (const channel of [...this._callbacks.keys()]) this._forget(channel);

    await this._enqueue(async () => {
      const db = this._db;
      this._db = undefined;
      if (db !== undefined) await db.release();
    });
  }

  /**
   * Subscribe to a channel with a subscription object, that can be used to wait for messages. The subscription is
   * closed automatically when the signal is aborted.
   * @example
   * // Receive messages until the subscription is closed
   * const sub = await pg.pubsub.subscribe('foo');
   * for await (const message of sub) {
   *   console.log(`Received: ${message}`);
   * }
   *
   * // Not longer than 5 seconds
   * const sub = await pg.pubsub.subscribe('foo', {signal: AbortSignal.timeout(5000)});
   */
  async subscribe<T = any>(channel: string, options: SubscriptionOptions = {}): Promise<Subscription<T>> {
    const sub = new Subscription<T>(this, channel, options);
    await sub._start();
    return sub;
  }

  /**
   * Unsubscribe from a channel, with all subscribers if there is no callback.
   */
  async unlisten(channel: string, callback?: Callback): Promise<void> {
    this._forget(channel, callback);
    if (this._callbacks.has(channel) === false) await this._sync(channel);
  }

  async _connect(): Promise<Database> {
    if (this._db !== undefined) return this._db;

    const db = await this._pg.db();
    db.on('notification', message => this._dispatch(message));
    db.once('end', () => this._disconnect(db));

    // Never keep a connection that is only listening to some of the channels
    try {
      for (const channel of this._callbacks.keys()) await db.listen(channel);
    } catch (error) {
      await db.release();
      throw error;
    }

    this._db = db;
    this._stopReconnecting();
    this.emit('reconnect', db);

    return db;
  }

  async _deliver(callback: Callback, payload: any): Promise<void> {
    try {
      await callback(payload);
    } catch (error) {
      this.emit('error', error);
    }
  }

  _disconnect(db: Database): void {
    if (this._db !== db) return;
    this._db = undefined;
    db.release();
    this.emit('disconnect', db);
  }

  _dispatch(message: Notification): void {
    const channel = message.channel;
    const callbacks = this._callbacks.get(channel);
    if (callbacks === undefined) return;
    const payload = this._jsonChannels.has(channel) ? parseJSON(message.payload) : message.payload;

    // Callbacks can add and remove subscribers
    for (const callback of [...callbacks]) {
      if (callbacks.has(callback)) this._deliver(callback, payload);
    }
  }

  // Queries on the shared connection must not overlap
  async _enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = this._queue.then(task);
    this._queue = result.catch(() => {});
    return await result;
  }

  _forget(channel: string, callback?: Callback): void {
    const callbacks = this._callbacks.get(channel);
    if (callbacks === undefined) return;

    if (callback === undefined) {
      callbacks.clear();
      this._subscriptions.forEach(sub => sub.channel === channel && sub._finish());
    } else {
      callbacks.delete(callback);
    }

    if (callbacks.size === 0) this._callbacks.delete(channel);
  }

  _reconnect(): void {
    this._reconnecting = setTimeout(async () => {
      try {
        await this.db();
      } catch {
        if (this._reconnecting !== undefined) this._reconnect();
      }
    }, this.reconnectInterval);
  }

  _stopReconnecting(): void {
    clearTimeout(this._reconnecting);
    this._reconnecting = undefined;
  }

  // Subscribers might have come and gone since this was put into the queue, so only the current state matters
  async _sync(channel: string): Promise<void> {
    await this._enqueue(async () => {
      if (this._db === undefined && this._callbacks.has(channel) === false) return;
      const db = await this._connect();
      const isListening = db._channels.includes(channel);
      const isWanted = this._callbacks.has(channel);
      if (isWanted === true && isListening === false) await db.listen(channel);
      if (isWanted === false && isListening === true) await db.unlisten(channel);
    });
  }
}

// PostgreSQL truncates longer names, and notifications would never arrive
function isValidChannel(channel: string): boolean {
  return channel !== '' && channel.includes('\0') === false && Buffer.byteLength(channel) < 64;
}

function parseJSON(payload: string | undefined): any {
  try {
    return JSON.parse(payload ?? '');
  } catch {
    return undefined;
  }
}

export {PubSub};
