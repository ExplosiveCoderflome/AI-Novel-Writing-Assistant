import { Prisma } from "@prisma/client";
import { resolveDatabaseRuntimeConfig, type DatabaseProvider } from "../config/database";

/**
 * Complete set of ECMAScript `String.prototype.trim()` whitespace and line-terminator
 * code points so SQLite (`TRIM`), PostgreSQL (`BTRIM`), and JS `.trim()` agree identically.
 */
export const ECMASCRIPT_WHITESPACE_CHARS =
  "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff";

export function resolveCurrentSqlDialect(override?: DatabaseProvider): DatabaseProvider {
  return override ?? resolveDatabaseRuntimeConfig().provider;
}

/**
 * Builds a dialect-compatible SQL expression that returns the Unicode character length of
 * `columnRef` after trimming all ECMAScript whitespace characters, without transferring
 * the full text column out of the database.
 */
export function buildSqlTrimmedLengthExpr(
  columnRef: Prisma.Sql,
  dialect?: DatabaseProvider,
): Prisma.Sql {
  const provider = resolveCurrentSqlDialect(dialect);
  if (provider === "postgresql") {
    return Prisma.sql`CHAR_LENGTH(BTRIM(COALESCE(${columnRef}, ''), ${ECMASCRIPT_WHITESPACE_CHARS}))`;
  }
  return Prisma.sql`LENGTH(TRIM(COALESCE(${columnRef}, ''), ${ECMASCRIPT_WHITESPACE_CHARS}))`;
}

/**
 * Builds a dialect-compatible SQL predicate matching JS `Boolean(value?.trim())`.
 */
export function buildSqlHasNonWhitespaceExpr(
  columnRef: Prisma.Sql,
  dialect?: DatabaseProvider,
): Prisma.Sql {
  return Prisma.sql`${buildSqlTrimmedLengthExpr(columnRef, dialect)} > 0`;
}
