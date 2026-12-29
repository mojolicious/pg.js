import type {QueryResult} from 'pg';

const kColumns = Symbol('kColumns');
const kCount = Symbol('kCount');

/**
 * PostgreSQL query result class.
 */
export class Results<T> extends Array<T> {
  [kColumns]: string[] = [];
  [kCount]: number | null = null;

  /**
   * Create results from a `pg` query result, which has no rows or fields if there was more than one statement.
   */
  static fromResult<T>(result: QueryResult): Results<T> {
    const results = new Results<T>();
    results[kColumns] = result.fields?.map(field => field.name) ?? [];
    results[kCount] = result.rowCount;
    for (const row of result.rows ?? []) results.push(row);
    return results;
  }

  /**
   * Get column names.
   */
  get columns(): string[] {
    return this[kColumns];
  }

  /**
   * Get number of rows affected by query.
   */
  get count(): number | null {
    return this[kCount];
  }

  /**
   * Get first returned row, or `undefined` if there are none.
   */
  get first(): T | undefined {
    return this[0];
  }

  /**
   * Get last returned row, or `undefined` if there are none.
   */
  get last(): T | undefined {
    return this[this.length - 1];
  }
}
