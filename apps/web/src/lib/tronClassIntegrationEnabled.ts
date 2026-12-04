/** Request-time flag. Bracket access so Next does not inline the value at build. */
export function isTronClassIntegrationEnabled(
  env: NodeJS.Dict<string | undefined> = process.env,
): boolean {
  return env['TRONCLASS_INTEGRATION_ENABLED'] === 'true';
}
