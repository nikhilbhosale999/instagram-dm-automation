// Minimal structured logger: one JSON object per line on stdout.

export type Logger = (level: 'info' | 'warn' | 'error', msg: string, data?: Record<string, unknown>) => void;

export const log: Logger = (level, msg, data) => {
  const line = JSON.stringify({ t: new Date().toISOString(), level, msg, ...data });
  if (level === 'error') console.error(line);
  else console.log(line);
};

export const silentLog: Logger = () => {};
