// Takes the place of extensions/lib/agy-wire-log.ts, which imports Pi.
export const wireLogOn = (): boolean => false;
export function wireLog(_event: string, _fields: Record<string, unknown>): void {}
