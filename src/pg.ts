import type {Subscription} from './subscription.ts';
import type {Transaction} from './transaction.ts';
import type {SQLGenerator} from '@mojojs/sql';
import {Base} from './base.ts';
import {Database} from './database.ts';
import {Migrations} from './migrations.ts';
import {PubSub} from './pubsub.ts';
import {Results} from './results.ts';
import {throwWithContext} from './util.ts';
import {urlSplit} from '@mojojs/util';
import pg from 'pg';

export type PgConfig = string | PgOptions | Pg;

export interface PgOptions extends pg.PoolConfig {
  abstract?: SQLGenerator;
  autoMigrate?: boolean;
  searchPath?: string[];
  verboseErrors?: boolean;
}

export type {Database, Migrations, PubSub, Results, Subscription, Transaction};

const DEBUG = process.env.MOJO_PG_DEBUG === '1';

/**
 * PostgreSQL pool class.
 */
export default class Pg extends Base {
  /**
   * Automatically migrate to the latest version with `migrations`, before the first connection is used.
   */
  autoMigrate = false;
  /**
   * PostgreSQL connection pool.
   */
  pool: pg.Pool;
  /**
   * Search path.
   */
  searchPath: string[] = [];
  /**
   * Show SQL context for errors.
   */
  verboseErrors = true;

  _autoMigration: Promise<void> | undefined;
  _doNotEnd = false;
  _migrations: Migrations | undefined;
  _pubsub: PubSub | undefined;

  constructor(config?: PgConfig, options: PgOptions = {}) {
    super();

    if (config instanceof Pg) {
      this.pool = config.pool;
      this._doNotEnd = true;
    } else {
      const parsedConfig = Pg.parseConfig(config);
      if (parsedConfig !== undefined) this._configure(parsedConfig);
      const poolConfig: pg.PoolConfig = {allowExitOnIdle: true, ...options, ...parsedConfig};
      const onConnect = poolConfig.onConnect;

      // Awaited before the client is handed out, so the first query cannot overlap with "SET search_path"
      poolConfig.onConnect = async client => {
        if (this.searchPath.length > 0) {
          const searchPath = this.searchPath.map(path => client.escapeIdentifier(path)).join(', ');
          await client.query(`SET search_path TO ${searchPath}`);
        }
        if (onConnect !== undefined) await onConnect(client);
      };

      this.pool = new pg.Pool(poolConfig);

      // Idle connections that have been lost are already removed from the pool
      this.pool.on('error', () => {});
    }

    this._configure(options);

    // Convert BIGINT to number (even if not all 64bit are usable)
    pg.types.setTypeParser(20, parseInt);
  }

  async [Symbol.asyncDispose]() {
    await this.end();
  }

  /**
   * Get database connection from pool.
   */
  async db(): Promise<Database> {
    await this._migrateOnce();
    return await this._db();
  }

  /**
   * Close all database connections in the pool.
   */
  async end(): Promise<void> {
    if (this._pubsub !== undefined) await this._pubsub.reset();
    if (this._doNotEnd === false) await this.pool.end();
  }

  /**
   * Migrations.
   */
  get migrations(): Migrations {
    if (this._migrations === undefined) this._migrations = new Migrations(this);
    return this._migrations;
  }

  /**
   * Parse PostgreSQL connection URI.
   */
  static parseConfig(config: string | PgOptions | undefined): PgOptions | undefined {
    if (typeof config !== 'string') return config;
    const poolConfig: PgOptions = {};

    const url = urlSplit(config);
    if (url === null || (url.scheme !== 'postgres' && url.scheme !== 'postgresql')) {
      throw new Error('Invalid connection string');
    }

    const authority = url.authority;
    if (authority !== undefined) {
      const hostParts = authority.split('@');

      const host = hostParts[hostParts.length - 1].split(':');
      if (host[0].length > 0) poolConfig.host = decodeURIComponent(host[0]);
      if (host[1] !== undefined) poolConfig.port = parseInt(host[1]);

      if (hostParts.length > 1) {
        const auth = hostParts[0].split(':');
        poolConfig.user = decodeURIComponent(auth[0]);
        if (auth[1] !== undefined) poolConfig.password = decodeURIComponent(auth[1]);
      }
    }

    const path = url.path;
    if (path !== undefined) poolConfig.database = decodeURIComponent(path.slice(1));

    const params = new URLSearchParams(url.query);
    const host = params.get('host');
    if (host !== null) poolConfig.host = host;
    const searchPath = params.getAll('search_path');
    if (searchPath.length > 0) poolConfig.searchPath = searchPath;

    return poolConfig;
  }

  /**
   * Publish/Subscribe.
   */
  get pubsub(): PubSub {
    if (this._pubsub === undefined) this._pubsub = new PubSub(this);
    return this._pubsub;
  }

  /**
   * Perform SQL query.
   * @example
   * // Query with placeholder
   * const results = await pg.query`SELECT * FROM users WHERE name = ${'Sara'}`;
   *
   * // Query with result type
   * const results = await pg.query<User>`SELECT * FROM users`;
   */
  async query<T extends Record<string, any>>(parts: TemplateStringsArray, ...values: any[]): Promise<Results<T>> {
    return this.rawQuery(this.sql(parts, ...values).toQuery());
  }

  /**
   * Perform raw SQL query.
   * @example
   * // Simple query with placeholder
   * const results = await pg.rawQuery('SELECT * FROM users WHERE name = $1', 'Sara'});
   *
   * // Query with result type
   * const results = await db.rawQuery<User>('SELECT * FROM users');
   *
   * // Query with results as arrays
   * const results = await pg.rawQuery({text: 'SELECT * FROM users', rowMode: 'array'});
   */
  async rawQuery<T = any>(query: string | pg.QueryConfig, ...values: any[]): Promise<Results<T>> {
    if (typeof query === 'string') query = {text: query, values};
    await this._migrateOnce();
    if (DEBUG === true) process.stderr.write(`\n${query.text}\n`);

    try {
      return Results.fromResult<T>(await this.pool.query(query));
    } catch (error) {
      if (this.verboseErrors === true) throwWithContext(error, query);
      throw error;
    }
  }

  /**
   * Get all non-system tables.
   */
  async tables(): Promise<string[]> {
    const db = await this.db();
    return await db.tables().finally(() => db.release());
  }

  _configure(options: PgOptions): void {
    if (options.abstract !== undefined) this.abstract = options.abstract;
    if (options.autoMigrate !== undefined) this.autoMigrate = options.autoMigrate;
    if (options.searchPath !== undefined) this.searchPath = options.searchPath;
    if (options.verboseErrors !== undefined) this.verboseErrors = options.verboseErrors;
  }

  async _db(): Promise<Database> {
    const client = await this.pool.connect();
    return new Database(client, {abstract: this.abstract, verboseErrors: this.verboseErrors});
  }

  // Everybody has to wait for the same migration, and the next one to come along tries again if it failed
  async _migrateOnce(): Promise<void> {
    if (this.autoMigrate === false) return;
    this._autoMigration ??= this.migrations.migrate().catch(error => {
      this._autoMigration = undefined;
      throw error;
    });
    await this._autoMigration;
  }
}
