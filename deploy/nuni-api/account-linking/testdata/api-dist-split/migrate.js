import { readDatabaseRuntimeConfig } from "./chunk-4S45VAVE.js";

export async function runDatabaseMigrations(environment, options) {
  const runtimeConfig = readDatabaseRuntimeConfig(environment, {
    isProduction: options.isProduction,
    component: "migrate",
    allowEmbedded: !options.isProduction,
  });
  return runtimeConfig;
}
