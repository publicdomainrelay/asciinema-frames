export interface AsciinemaHeaderV2 {
  version: 2;
  width: number;
  height: number;
  title?: string;
  env?: Record<string, string>;
}

export interface AsciinemaHeaderV3 {
  version: 3;
  term: { cols: number; rows: number; type?: string; theme?: Record<string, string> };
  timestamp?: number;
  idle_time_limit?: number;
  command?: string;
  title?: string;
  env?: Record<string, string>;
}

export type AsciinemaHeader = AsciinemaHeaderV2 | AsciinemaHeaderV3;

export type AsciinemaEventType = "o" | "i";

export type AsciinemaEvent = [number, AsciinemaEventType, string];

export interface Frame {
  index: number;
  time: number;
  lines: string[];
}

export interface TerminalSize {
  width: number;
  height: number;
}

export function normalizeHeader(raw: Record<string, unknown>): { version: number } & TerminalSize {
  const version = raw.version as number;
  if (version === 3) {
    const term = raw.term as Record<string, unknown> | undefined;
    return { version: 3, width: (term?.cols as number) ?? 80, height: (term?.rows as number) ?? 24 };
  }
  return { version: 2, width: (raw.width as number) ?? 80, height: (raw.height as number) ?? 24 };
}

export function log(
  level: "debug" | "info" | "warn" | "error",
  data: Record<string, unknown>,
): void {
  const line = JSON.stringify({ ts: new Date().toISOString(), level, ...data });
  if (level === "error" || level === "warn") console.error(line);
  else console.log(line);
}
