import { Capacitor } from '@capacitor/core';
import {
  CapacitorSQLite,
  SQLiteConnection,
  type SQLiteDBConnection,
  type SQLiteConnection as SQLiteConnectionType,
} from '@capacitor-community/sqlite';
import { defineCustomElements } from 'jeep-sqlite/loader';
import { CapacitorSqliteDriver } from './capacitor-sqlite-driver';
import { SqliteGameRepository } from './sqlite-game-repository';
import { recordPerformanceEvent } from '../performance/runtime-metrics';

const DATABASE_NAME = 'eternity-realms';
const repositoryInitializations = new WeakMap<object, Map<string, Promise<SqliteGameRepository>>>();
const SQLITE_OPEN_RETRY_DELAYS = [80, 160, 320];

function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : typeof error === 'string'
      ? error
      : typeof error === 'object' && error !== null && 'message' in error
        ? String(error.message)
        : String(error);
}

function isTransientLockError(error: unknown): boolean {
  return /database(?: table)? is locked|sqlite_busy|\bcode\s*5\b/i.test(errorMessage(error));
}

function isOrphanedConnectionError(error: unknown): boolean {
  return /connection\b.*\balready exists/i.test(errorMessage(error));
}

/*
 * The native SQLite plugin can outlive a WebView renderer reload while its
 * JavaScript connection registry does not. Reclaim that orphaned bridge
 * connection so the game can restore its local save after a WebView restart.
 */
async function createOrRecoverConnection(
  connection: SQLiteConnectionType,
): Promise<SQLiteDBConnection> {
  try {
    return await connection.createConnection(DATABASE_NAME, false, 'no-encryption', 1, false);
  } catch (error) {
    if (!isOrphanedConnectionError(error)) throw error;
    await connection.closeConnection(DATABASE_NAME, false);
    return connection.createConnection(DATABASE_NAME, false, 'no-encryption', 1, false);
  }
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export interface CapacitorRepositoryOptions {
  platform?: string;
  connection?: SQLiteConnectionType;
  document?: Document;
  window?: Window;
}

export async function openCapacitorRepository(
  options: CapacitorRepositoryOptions = {},
): Promise<SqliteGameRepository> {
  recordPerformanceEvent('sqlite.open.begin');
  const platform = options.platform ?? Capacitor.getPlatform();
  const connectionKey = options.connection ?? CapacitorSQLite;
  let platformInitializations = repositoryInitializations.get(connectionKey);
  if (!platformInitializations) {
    platformInitializations = new Map();
    repositoryInitializations.set(connectionKey, platformInitializations);
  }
  const existingInitialization = platformInitializations.get(platform);
  if (existingInitialization) {
    return existingInitialization;
  }

  const initialization = (async () => {
    const connection = options.connection ?? new SQLiteConnection(CapacitorSQLite);

    if (platform === 'web') {
      const browserWindow = options.window ?? window;
      const browserDocument = options.document ?? browserWindow.document;
      defineCustomElements(browserWindow);
      if (!browserDocument.querySelector('jeep-sqlite')) {
        browserDocument.body.append(browserDocument.createElement('jeep-sqlite'));
      }
      await browserWindow.customElements.whenDefined('jeep-sqlite');
      await connection.initWebStore();
    }

    for (let attempt = 0; ; attempt += 1) {
      try {
        recordPerformanceEvent('sqlite.connection-check.begin');
        const existing = await connection.isConnection(DATABASE_NAME, false);
        recordPerformanceEvent('sqlite.connection-check.end', { exists: Boolean(existing.result) });
        const database = existing.result
          ? await connection.retrieveConnection(DATABASE_NAME, false)
          : await createOrRecoverConnection(connection);
        recordPerformanceEvent('sqlite.connection.ready', { reused: Boolean(existing.result) });
        const isOpen = await database.isDBOpen();
        if (!isOpen.result) {
          recordPerformanceEvent('sqlite.database-open.begin');
          await database.open();
          recordPerformanceEvent('sqlite.database-open.end');
        }

        const saveWebStore =
          platform === 'web' ? () => connection.saveToStore(DATABASE_NAME) : undefined;
        const repository = new SqliteGameRepository(
          new CapacitorSqliteDriver(database, saveWebStore),
        );
        recordPerformanceEvent('sqlite.migrations.begin');
        await repository.initialize();
        recordPerformanceEvent('sqlite.migrations.end');
        recordPerformanceEvent('sqlite.open.ready');
        return repository;
      } catch (error) {
        const delay = SQLITE_OPEN_RETRY_DELAYS[attempt];
        if (delay === undefined || !isTransientLockError(error)) throw error;
        await wait(delay);
      }
    }
  })();

  platformInitializations.set(platform, initialization);
  void initialization.catch(() => platformInitializations.delete(platform));
  return initialization;
}
