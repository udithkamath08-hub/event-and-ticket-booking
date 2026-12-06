const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const mysql = require('mysql2/promise');

const mysqlUri =
  process.env.MYSQL_URL ||
  process.env.MYSQL_PRIVATE_URL ||
  process.env.MYSQL_PUBLIC_URL ||
  process.env.DATABASE_URL;

const hasMysqlConfig = Boolean(mysqlUri || process.env.MYSQL_HOST || process.env.MYSQLHOST);

const DB_CLIENT = (
  process.env.DB_CLIENT || (hasMysqlConfig ? 'mysql' : 'sqlite')
).toLowerCase();

let sqliteDb = null;
let mysqlPool = null;

function createSqliteClient() {
  const dbPath = path.resolve(process.cwd(), process.env.SQLITE_PATH || './data/eventpulse.db');
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  sqliteDb = new DatabaseSync(dbPath);
  sqliteDb.exec('PRAGMA foreign_keys = ON;');
  sqliteDb.exec('PRAGMA journal_mode = WAL;');
  sqliteDb.exec('PRAGMA busy_timeout = 5000;');
  return sqliteDb;
}

function createMysqlPool() {
  const ssl =
    String(process.env.MYSQL_SSL || '').toLowerCase() === 'true'
      ? { rejectUnauthorized: process.env.MYSQL_SSL_STRICT !== 'false' }
      : undefined;

  if (mysqlUri) {
    mysqlPool = mysql.createPool({
      uri: mysqlUri,
      waitForConnections: true,
      connectionLimit: 10,
      decimalNumbers: true,
      dateStrings: true,
      multipleStatements: true,
      ...(ssl ? { ssl } : {})
    });
    return mysqlPool;
  }

  mysqlPool = mysql.createPool({
    host: process.env.MYSQL_HOST || process.env.MYSQLHOST || 'localhost',
    port: Number(process.env.MYSQL_PORT || process.env.MYSQLPORT || 3306),
    user: process.env.MYSQL_USER || process.env.MYSQLUSER || 'root',
    password: process.env.MYSQL_PASSWORD || process.env.MYSQLPASSWORD || process.env.MYSQL_ROOT_PASSWORD || '',
    database: process.env.MYSQL_DATABASE || process.env.MYSQLDATABASE || 'event_booking_db',
    waitForConnections: true,
    connectionLimit: 10,
    decimalNumbers: true,
    dateStrings: true,
    multipleStatements: true,
    ...(ssl ? { ssl } : {})
  });
  return mysqlPool;
}

async function closeDatabase() {
  if (mysqlPool) {
    await mysqlPool.end();
    mysqlPool = null;
  }
  if (sqliteDb) {
    sqliteDb.close();
    sqliteDb = null;
  }
}

function getClient() {
  if (DB_CLIENT === 'mysql') {
    if (!mysqlPool) createMysqlPool();
    return { type: 'mysql', client: mysqlPool };
  }
  if (!sqliteDb) createSqliteClient();
  return { type: 'sqlite', client: sqliteDb };
}

function normalizeRows(rows) {
  return rows.map((row) => ({ ...row }));
}

async function query(sql, params = []) {
  const { type, client } = getClient();
  if (type === 'mysql') {
    const [rows] = await client.execute(sql, params);
    return Array.isArray(rows) ? rows : [];
  }
  const stmt = client.prepare(sql);
  return normalizeRows(stmt.all(...params));
}

async function queryOne(sql, params = []) {
  const rows = await query(sql, params);
  return rows[0] || null;
}

async function execute(sql, params = []) {
  const { type, client } = getClient();
  if (type === 'mysql') {
    const [result] = await client.execute(sql, params);
    return {
      insertId: Number(result.insertId || 0),
      affectedRows: Number(result.affectedRows || 0)
    };
  }
  const stmt = client.prepare(sql);
  const res = stmt.run(...params);
  return {
    insertId: Number(res.lastInsertRowid || 0),
    affectedRows: Number(res.changes || 0)
  };
}

/**
 * Runs an explicit ACID transaction (BEGIN / COMMIT / ROLLBACK).
 * In SQLite, BEGIN IMMEDIATE locks writes upfront to prevent concurrent overbooking.
 * In MySQL, InnoDB row-level locks via SELECT ... FOR UPDATE prevent overbooking.
 */
async function withTransaction(fn) {
  const { type, client } = getClient();

  if (type === 'mysql') {
    const conn = await client.getConnection();
    try {
      await conn.beginTransaction();
      const tx = {
        isMysql: true,
        query: async (sql, params = []) => {
          const [rows] = await conn.execute(sql, params);
          return Array.isArray(rows) ? rows : [];
        },
        queryOne: async (sql, params = []) => {
          const [rows] = await conn.execute(sql, params);
          return Array.isArray(rows) && rows[0] ? rows[0] : null;
        },
        execute: async (sql, params = []) => {
          const [result] = await conn.execute(sql, params);
          return {
            insertId: Number(result.insertId || 0),
            affectedRows: Number(result.affectedRows || 0)
          };
        }
      };
      const output = await fn(tx);
      await conn.commit();
      return output;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  client.exec('BEGIN IMMEDIATE;');
  try {
    const tx = {
      isMysql: false,
      query: async (sql, params = []) => normalizeRows(client.prepare(sql).all(...params)),
      queryOne: async (sql, params = []) => {
        const row = client.prepare(sql).get(...params);
        return row ? { ...row } : null;
      },
      execute: async (sql, params = []) => {
        const res = client.prepare(sql).run(...params);
        return {
          insertId: Number(res.lastInsertRowid || 0),
          affectedRows: Number(res.changes || 0)
        };
      }
    };
    const output = await fn(tx);
    client.exec('COMMIT;');
    return output;
  } catch (err) {
    try {
      client.exec('ROLLBACK;');
    } catch (_) {
      // Ignore rollback error if transaction already aborted
    }
    throw err;
  }
}

async function rawQuery(sql) {
  const { type, client } = getClient();
  if (type === 'mysql') {
    const [result] = await client.query(sql);
    return result;
  }
  return client.exec(sql);
}

module.exports = {
  DB_CLIENT,
  isMysql: DB_CLIENT === 'mysql',
  getClient,
  closeDatabase,
  rawQuery,
  query,
  queryOne,
  execute,
  withTransaction
};
