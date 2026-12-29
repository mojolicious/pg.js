
# Changelog

This package strictly follows [Semantic Versioning](https://semver.org).

## v3.0.1 (unreleased)

## v3.0.0 (2026-12-29)

### Breaking Changes

  * Removed support for Node.js versions older than 22.19.
  * Backslashes in connection strings now have to be escaped as `%5C`, for example in passwords. An unescaped backslash
    ends the host, like in URLs.
  * Lost database connections no longer cause an uncaught exception. Queries are still rejected, and `Database` objects
    emit the `end` event. To be notified about lost idle connections, use `pg.pool.on('error', ...)`.
  * The TypeScript types of `results.first` and `results.last` now include `undefined`, for results without rows. To
    upgrade, check for it, or use `results.first!` if there is always a row.

### Features

  * Added `delete()`, `insert()`, `select()` and `update()` methods to `Pg` and `Database` classes, to generate queries
    from data structures with [@mojojs/sql](https://www.npmjs.com/package/@mojojs/sql). Including joins, upserts and
    bulk inserts.
  * Added `abstract` option and property to `Pg` class, to use a custom SQL generator.
  * Added `pg.pubsub`, to share a single database connection between many subscribers, with automatic reconnect, JSON
    support, and subscriptions that can be used with `for await`.
  * Added `autoMigrate` option and property to `Pg` class.
  * Added support for `search_path` in connection strings.
  * Added `columns` property to `Results` class.
  * Added support for passing all options with the connection parameters, like `new Pg({host: 'localhost', searchPath:
    ['foo']})`. Without any arguments the environment variables of PostgreSQL are used, like `PGHOST`.
  * Improved TypeScript support, with types for all events and an exported `Transaction` type.

### Bug Fixes

  * Fixed a security issue where the error message for invalid connection strings contained the password.
  * Fixed a bug where queries with a very large number of rows failed with `Maximum call stack size exceeded`.
  * Fixed a bug where query errors were replaced with a `TypeError` for applications using CommonJS or `Promise.all()`.
  * Fixed a bug where migrations could fail if multiple processes tried to create the `mojo_migrations` table at the
    same time.
  * Fixed a bug where migrations without a semicolon at the end were a syntax error.
  * Fixed a bug where `db.release()` never released the connection if it was lost while listening for notifications.

## v2.0.1 (2026-10-24)

### Bug Fixes

  * Fixed tests on Node.js 22, which does not support the `using` and `await using` syntax yet.

## v2.0.0 (2026-10-24)

### Breaking Changes

  * Removed support for Node.js versions older than 22.18.
  * The search path is now only set for connections of pools created by a `Pg` object itself,
    `new Pg(pg, {searchPath: [...]})` no longer changes the search path of the shared pool.

### Bug Fixes

  * Fixed a bug where TypeScript applications needed to install `@types/pg` themselves.
  * Fixed a bug where the search path was set without waiting for it, causing a `DeprecationWarning` with `pg` 8.23
    when the first query of a new connection overlapped with it.

## v1.2.0 (2023-11-10)

### Features

  * Added support for explicit resource management for TypeScript with `await using` to `Pg`, `Database` and
    `Transaction` classes.

## v1.1.0 (2022-08-09)

### Features

  * Extracted SQL generation features into [@mojojs/sql](https://www.npmjs.com/package/@mojojs/sql).

## v1.0.0 (2022-08-04)

First major release.
