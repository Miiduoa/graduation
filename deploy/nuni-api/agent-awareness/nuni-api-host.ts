import { createPackagedAwarenessDeliveryStore } from './delivery-store';
import { createNuniApiAwarenessSourceReader } from './nuni-api-sources';
import type {
  PackagedAwarenessDatabase,
  PackagedAwarenessQuery,
  PackagedAwarenessSourceReader,
  PackagedAwarenessStore,
} from './production-host';

/** Structural compatibility with nuni-api CampusDatabase / SqlExecutor. */
export type NuniApiSqlExecutor = {
  query<Row = Record<string, unknown>>(sql: string, parameters?: readonly unknown[]): Promise<{ rows: Row[] }>;
};
export type NuniApiDatabase = NuniApiSqlExecutor & {
  transaction<T>(callback: (tx: NuniApiSqlExecutor) => Promise<T>): Promise<T>;
};

function adaptExecutor(executor: NuniApiSqlExecutor): PackagedAwarenessQuery {
  return async (sql, params) => (await executor.query(sql, params)).rows as Record<string, unknown>[];
}

export function adaptNuniApiDatabase(database: NuniApiDatabase): PackagedAwarenessDatabase {
  return {
    query: adaptExecutor(database),
    transaction: run => database.transaction(tx => run(adaptExecutor(tx))),
  };
}

/**
 * Compose the packaged delivery guard for the existing notification worker.
 * Non-awareness templates still call the original provider.send() unchanged.
 * Awareness runtime flags do not skip this composition: the worker entry must
 * wrap providers whenever the delivery worker itself is running.
 */
export function createNuniApiAgentAwarenessGuardHost(database: NuniApiDatabase): {
  store: PackagedAwarenessStore;
  createSourceReader: (transactionDatabase: PackagedAwarenessDatabase) => PackagedAwarenessSourceReader;
} {
  const adapted = adaptNuniApiDatabase(database);
  return {
    store: createPackagedAwarenessDeliveryStore(adapted),
    createSourceReader: transactionDatabase => createNuniApiAwarenessSourceReader(transactionDatabase),
  };
}
