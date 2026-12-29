import type {Results} from './results.ts';
import type {QueryConfig} from 'pg';
import EventEmitter from 'node:events';
import {escapeIdentifier, escapeLiteral, SQLGenerator, Statement} from '@mojojs/sql';

// Generators have no state, so one is enough for everybody
const DEFAULT_GENERATOR = new SQLGenerator();

export abstract class Base<T extends Record<keyof T, any[]> = any> extends EventEmitter<T> {
  /**
   * SQL generator used by `delete()`, `insert()`, `select()` and `update()`.
   */
  abstract: SQLGenerator = DEFAULT_GENERATOR;

  /**
   * Generate `DELETE` statement and perform query.
   * @example
   * // "DELETE FROM users WHERE name = 'Sara'"
   * await pg.delete('users', {name: 'Sara'});
   *
   * // "DELETE FROM users WHERE name LIKE 'S%' RETURNING id"
   * const results = await pg.delete('users', {name: {like: 'S%'}}, {returning: 'id'});
   */
  async delete<T extends Record<string, any>>(...args: Parameters<SQLGenerator['delete']>): Promise<Results<T>> {
    return this.rawQuery(this.abstract.delete(...args).toQuery());
  }

  /**
   * Escape PostgreSQL identifier.
   */
  escapeIdentifier(identifier: string): string {
    return escapeIdentifier(identifier);
  }

  /**
   * Escape PostgreSQL literal.
   */
  escapeLiteral(literal: string): string {
    return escapeLiteral(literal);
  }

  /**
   * Generate `INSERT` statement and perform query.
   * @example
   * // "INSERT INTO users (name) VALUES ('Sara') RETURNING id"
   * const results = await pg.insert('users', {name: 'Sara'}, {returning: 'id'});
   *
   * // "INSERT INTO users (name, role) VALUES ('Sara', 'admin'), ('Daniel', DEFAULT)"
   * await pg.insert('users', [{name: 'Sara', role: 'admin'}, {name: 'Daniel'}]);
   *
   * // "INSERT INTO users (name) VALUES ('Sara') ON CONFLICT DO NOTHING"
   * await pg.insert('users', {name: 'Sara'}, {onConflict: 'nothing'});
   *
   * // "INSERT INTO users (id, name) VALUES (1, 'Sara') ON CONFLICT (id) DO UPDATE SET name = 'Sara'"
   * await pg.insert('users', {id: 1, name: 'Sara'}, {onConflict: ['id', {name: 'Sara'}]});
   */
  async insert<T extends Record<string, any>>(...args: Parameters<SQLGenerator['insert']>): Promise<Results<T>> {
    return this.rawQuery(this.abstract.insert(...args).toQuery());
  }

  /**
   * Perform raw SQL query.
   */
  abstract rawQuery<T = any>(query: string | QueryConfig, ...values: any[]): Promise<Results<T>>;

  /**
   * Generate `SELECT` statement and perform query.
   * @example
   * // "SELECT * FROM users"
   * const results = await pg.select('users');
   *
   * // "SELECT id, name FROM users WHERE role = 'admin' ORDER BY id DESC LIMIT 10"
   * const results = await pg.select('users', ['id', 'name'], {role: 'admin'}, {orderBy: {desc: 'id'}, limit: 10});
   *
   * // "SELECT * FROM users JOIN posts ON (posts.user_id = users.id)"
   * const results = await pg.select(['users', ['posts', 'user_id', 'id']]);
   *
   * // Query with result type
   * const results = await pg.select<User>('users');
   */
  async select<T extends Record<string, any>>(...args: Parameters<SQLGenerator['select']>): Promise<Results<T>> {
    return this.rawQuery(this.abstract.select(...args).toQuery());
  }

  /**
   * Create new SQL query or partial query.
   */
  sql(parts: TemplateStringsArray, ...values: any[]): Statement {
    return Statement.sql(parts, ...values);
  }

  /**
   * Create new SQL query or partial query without safe placeholders.
   */
  sqlUnsafe(parts: TemplateStringsArray, ...values: any[]): Statement {
    return Statement.sqlUnsafe(parts, ...values);
  }

  /**
   * Generate `UPDATE` statement and perform query.
   * @example
   * // "UPDATE users SET role = 'admin' WHERE name = 'Sara'"
   * await pg.update('users', {role: 'admin'}, {name: 'Sara'});
   *
   * // "UPDATE users SET logins = logins + 1 WHERE id = 1 RETURNING logins"
   * const results = await pg.update('users', {logins: pg.sql`logins + 1`}, {id: 1}, {returning: 'logins'});
   */
  async update<T extends Record<string, any>>(...args: Parameters<SQLGenerator['update']>): Promise<Results<T>> {
    return this.rawQuery(this.abstract.update(...args).toQuery());
  }
}
