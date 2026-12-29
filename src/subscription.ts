import type {PubSub} from './pubsub.ts';

export interface SubscriptionOptions {
  signal?: AbortSignal;
}

/**
 * PostgreSQL subscription class. Messages are kept in memory until they are received, so subscriptions should always be
 * closed when they are no longer needed.
 */
export class Subscription<T = any> {
  /**
   * Name of the channel.
   */
  channel: string;

  _callback = (message: any) => this._message(message);
  _close = () => this.close();
  _isClosed = false;
  _messages: T[] = [];
  _pubsub: PubSub;
  _receivers: ((message?: T) => void)[] = [];
  _signal: AbortSignal | undefined;

  constructor(pubsub: PubSub, channel: string, options: SubscriptionOptions = {}) {
    this._pubsub = pubsub;
    this.channel = channel;
    this._signal = options.signal;
  }

  /**
   * Iterate over all messages until the subscription is closed. Leaving the loop also closes the subscription.
   */
  async *[Symbol.asyncIterator](): AsyncIterableIterator<T> {
    try {
      let message;
      while ((message = await this.receive()) !== undefined) yield message;
    } finally {
      await this.close();
    }
  }

  async [Symbol.asyncDispose]() {
    await this.close();
  }

  /**
   * Unsubscribe from the channel. Messages that have not been received yet are discarded.
   */
  async close(): Promise<void> {
    if (this._isClosed === true) return;
    this._finish();

    // Without a connection there is nothing to unsubscribe from
    await this._pubsub.unlisten(this.channel, this._callback).catch(() => {});
  }

  /**
   * Receive the next message, or `undefined` if the subscription has been closed. Invalid JSON and `null` are ignored
   * for channels with automatic JSON decoding.
   * @example
   * // Wait for just one message
   * const sub = await pg.pubsub.subscribe('foo');
   * const message = await sub.receive();
   * await sub.close();
   */
  async receive(): Promise<T | undefined> {
    if (this._messages.length > 0) return this._messages.shift();
    if (this._isClosed === true) return undefined;
    return await new Promise(resolve => this._receivers.push(resolve));
  }

  _finish(): void {
    this._isClosed = true;
    this._messages = [];
    this._pubsub._subscriptions.delete(this);
    this._signal?.removeEventListener('abort', this._close);
    this._receivers.splice(0).forEach(resolve => resolve(undefined));
  }

  _message(message: any): void {
    if (this._isClosed === true || message === undefined || message === null) return;
    const receiver = this._receivers.shift();
    if (receiver !== undefined) receiver(message);
    else this._messages.push(message);
  }

  async _start(): Promise<void> {
    if (this._signal?.aborted === true) return this._finish();

    this._pubsub._subscriptions.add(this);
    this._signal?.addEventListener('abort', this._close);
    try {
      await this._pubsub.listen(this.channel, this._callback);
    } catch (error) {
      this._finish();
      throw error;
    }
  }
}
