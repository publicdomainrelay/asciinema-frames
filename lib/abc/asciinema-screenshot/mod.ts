import type { Frame, TerminalSize } from "@scope/asciinema-screenshot-common";

export interface TerminalEmulator {
  readonly size: TerminalSize;
  write(data: string, onFrame?: () => void): WriteResult;
  snapshot(): string[];
  reset(): void;
}

export interface FrameExtractor {
  processEvents(
    header: TerminalSize,
    events: { time: number; data: string }[],
  ): Frame[];
}

type CsiCommand =
  | "A" | "B" | "C" | "D" | "E" | "F" | "G"
  | "H" | "f"
  | "J" | "K"
  | "m"
  | "h" | "l"
  | "s" | "u"
  | "r" | "n"
  | "c" | "q"
  | "t"
  | "d" | "e"
  | "M" | "L"
  | "P" | "X" | "@"
  | "S" | "T"
  | "g";

interface CsiState {
  params: string;
  privateMarker: string;
}

export interface WriteResult {
  frameUpdate: boolean;
}

function parseCsiParams(params: string, def: number): number[] {
  if (params.length === 0) return [def];
  return params.split(";").map((s) => {
    const n = Number(s);
    return Number.isNaN(n) ? def : n;
  });
}

const DEC_SPECIAL: Record<number, string> = {
  0x5f: " ",
  0x60: "◆",
  0x61: "▒",
  0x62: "␉",
  0x63: "␌",
  0x64: "␍",
  0x65: "␊",
  0x66: "°",
  0x67: "±",
  0x68: "␤",
  0x69: "␋",
  0x6a: "┘",
  0x6b: "┐",
  0x6c: "┌",
  0x6d: "└",
  0x6e: "┼",
  0x6f: "⎺",
  0x70: "⎻",
  0x71: "─",
  0x72: "⎼",
  0x73: "├",
  0x74: "┤",
  0x75: "┴",
  0x76: "┬",
  0x77: "│",
  0x78: "≤",
  0x79: "≥",
  0x7a: "π",
  0x7b: "≠",
  0x7c: "£",
  0x7d: "·",
};

function decodeUtf8Char(bytes: number[]): string {
  if (bytes.length < 2) return "�";
  let cp: number;
  if (bytes.length === 2) {
    cp = ((bytes[0] & 0x1F) << 6) | (bytes[1] & 0x3F);
  } else if (bytes.length === 3) {
    cp = ((bytes[0] & 0x0F) << 12) | ((bytes[1] & 0x3F) << 6) | (bytes[2] & 0x3F);
  } else {
    cp = ((bytes[0] & 0x07) << 18) | ((bytes[1] & 0x3F) << 12) | ((bytes[2] & 0x3F) << 6) | (bytes[3] & 0x3F);
  }
  return String.fromCodePoint(cp);
}

export function createTerminalEmulator(size: TerminalSize): TerminalEmulator {
  const w = Math.max(1, size.width | 0);
  const h = Math.max(1, size.height | 0);
  let cursorX = 0;
  let cursorY = 0;
  let buffer: string[][] = Array.from(
    { length: h },
    () => Array<string>(w).fill(" "),
  );
  let savedCursorX = 0;
  let savedCursorY = 0;
  let scrollTop = 0;
  let scrollBottom = h - 1;
  let dirty = false;
  let isFirstWrite = true;
  let g0Charset: "ascii" | "dec_special" = "ascii";
  let utf8Buf: number[] = [];
  let utf8Remaining = 0;
  let escPrefix = "";

  function clampX(x: number): number {
    return Math.max(0, Math.min(x, w - 1));
  }

  function clampY(y: number): number {
    return Math.max(0, Math.min(y, h - 1));
  }

  function mapG0(byte: number): string {
    if (g0Charset === "dec_special" && byte in DEC_SPECIAL) {
      return DEC_SPECIAL[byte];
    }
    return String.fromCharCode(byte);
  }

  function handleUtf8Byte(byte: number): void {
    if (utf8Remaining === 0) {
      if ((byte & 0xE0) === 0xC0) {
        utf8Remaining = 1;
        utf8Buf = [byte];
      } else if ((byte & 0xF0) === 0xE0) {
        utf8Remaining = 2;
        utf8Buf = [byte];
      } else if ((byte & 0xF8) === 0xF0) {
        utf8Remaining = 3;
        utf8Buf = [byte];
      } else {
        putChar("�");
      }
    } else {
      if ((byte & 0xC0) === 0x80) {
        utf8Buf.push(byte);
        utf8Remaining--;
        if (utf8Remaining === 0) {
          putChar(decodeUtf8Char(utf8Buf));
          utf8Buf = [];
        }
      } else {
        putChar("�");
        utf8Remaining = 0;
        utf8Buf = [];
      }
    }
  }

  function scrollUp(n: number = 1): void {
    dirty = true;
    for (let i = 0; i < n; i++) {
      for (let y = scrollTop; y < scrollBottom; y++) {
        buffer[y] = buffer[y + 1];
      }
      buffer[scrollBottom] = Array<string>(w).fill(" ");
    }
  }

  function scrollDown(n: number = 1): void {
    dirty = true;
    for (let i = 0; i < n; i++) {
      for (let y = scrollBottom; y > scrollTop; y--) {
        buffer[y] = buffer[y - 1];
      }
      buffer[scrollTop] = Array<string>(w).fill(" ");
    }
  }

  function deleteLines(n: number = 1): void {
    dirty = true;
    const cy = clampY(cursorY);
    if (cy < scrollTop || cy > scrollBottom) return;
    for (let i = 0; i < n; i++) {
      for (let y = cy; y < scrollBottom; y++) {
        buffer[y] = buffer[y + 1];
      }
      buffer[scrollBottom] = Array<string>(w).fill(" ");
    }
  }

  function insertLines(n: number = 1): void {
    dirty = true;
    const cy = clampY(cursorY);
    if (cy < scrollTop || cy > scrollBottom) return;
    for (let i = 0; i < n; i++) {
      for (let y = scrollBottom; y > cy; y--) {
        buffer[y] = buffer[y - 1];
      }
      buffer[cy] = Array<string>(w).fill(" ");
    }
  }

  function putChar(ch: string): void {
    if (cursorX >= w) {
      cursorX = 0;
      cursorY++;
    }
    if (cursorY >= h) {
      scrollUp();
      cursorY = h - 1;
    }
    buffer[clampY(cursorY)][clampX(cursorX)] = ch;
    cursorX++;
  }

  function eraseDisplay(mode: number): void {
    if (mode === 0) {
      buffer[clampY(cursorY)].fill(" ", clampX(cursorX));
      for (let y = cursorY + 1; y < h; y++) {
        buffer[y].fill(" ");
      }
    } else if (mode === 1) {
      for (let y = 0; y < cursorY; y++) {
        buffer[y].fill(" ");
      }
      buffer[clampY(cursorY)].fill(" ", 0, clampX(cursorX) + 1);
    } else if (mode === 2 || mode === 3) {
      dirty = true;
      for (let y = 0; y < h; y++) {
        buffer[y].fill(" ");
      }
      cursorX = 0;
      cursorY = 0;
    }
  }

  function eraseLine(mode: number): void {
    const row = buffer[clampY(cursorY)];
    if (mode === 0) {
      row.fill(" ", clampX(cursorX));
    } else if (mode === 1) {
      row.fill(" ", 0, clampX(cursorX) + 1);
    } else if (mode === 2) {
      row.fill(" ");
    }
  }

  function eraseChars(n: number): void {
    const row = buffer[clampY(cursorY)];
    const cx = clampX(cursorX);
    for (let i = 0; i < n && (cx + i) < w; i++) {
      row[cx + i] = " ";
    }
  }

  function deleteChars(n: number): void {
    const row = buffer[clampY(cursorY)];
    const cx = clampX(cursorX);
    if (cx >= w) return;
    const shift = Math.min(n, w - cx);
    for (let i = cx; i < w - shift; i++) {
      row[i] = row[i + shift];
    }
    for (let i = w - shift; i < w; i++) {
      row[i] = " ";
    }
  }

  function insertChars(n: number): void {
    const row = buffer[clampY(cursorY)];
    const cx = clampX(cursorX);
    if (cx >= w) return;
    const shift = Math.min(n, w - cx);
    for (let i = w - 1; i >= cx + shift; i--) {
      row[i] = row[i - shift];
    }
    for (let i = cx; i < cx + shift; i++) {
      row[i] = " ";
    }
  }

  function execCsi(cmd: CsiCommand, params: string, privateMarker: string): void {
    const nums = parseCsiParams(params, 1);
    switch (cmd) {
      case "A": {
        cursorY = clampY(cursorY - (nums[0] ?? 1));
        break;
      }
      case "B": {
        cursorY = clampY(cursorY + (nums[0] ?? 1));
        break;
      }
      case "C": {
        cursorX = clampX(cursorX + (nums[0] ?? 1));
        break;
      }
      case "D": {
        cursorX = clampX(cursorX - (nums[0] ?? 1));
        break;
      }
      case "E": {
        cursorY = clampY(cursorY + (nums[0] ?? 1));
        cursorX = 0;
        break;
      }
      case "F": {
        cursorY = clampY(cursorY - (nums[0] ?? 1));
        cursorX = 0;
        break;
      }
      case "G": {
        cursorX = clampX((nums[0] ?? 1) - 1);
        break;
      }
      case "H":
      case "f": {
        const row = (nums[0] ?? 1) - 1;
        const col = (nums[1] ?? 1) - 1;
        cursorY = clampY(row);
        cursorX = clampX(col);
        if (params.length === 0 || params === "" || params === "1" || params === "1;1") {
          dirty = true;
        }
        break;
      }
      case "J": {
        eraseDisplay(params.length === 0 ? 0 : (nums[0] ?? 0));
        break;
      }
      case "K": {
        eraseLine(params.length === 0 ? 0 : (nums[0] ?? 0));
        break;
      }
      case "r": {
        const top = (nums[0] ?? 1) - 1;
        const bottom = (nums[1] ?? h) - 1;
        scrollTop = Math.max(0, top);
        scrollBottom = Math.min(h - 1, Math.max(scrollTop, bottom));
        break;
      }
      case "S": {
        scrollUp(nums[0] ?? 1);
        break;
      }
      case "T": {
        scrollDown(nums[0] ?? 1);
        break;
      }
      case "M": {
        deleteLines(nums[0] ?? 1);
        break;
      }
      case "L": {
        insertLines(nums[0] ?? 1);
        break;
      }
      case "X": {
        eraseChars(nums[0] ?? 1);
        break;
      }
      case "P": {
        deleteChars(nums[0] ?? 1);
        break;
      }
      case "@": {
        insertChars(nums[0] ?? 1);
        break;
      }
      case "m":
      case "h":
      case "l": {
        break;
      }
      case "s": {
        savedCursorX = cursorX;
        savedCursorY = cursorY;
        break;
      }
      case "u": {
        cursorX = savedCursorX;
        cursorY = savedCursorY;
        break;
      }
      default: {
        break;
      }
    }
  }

  enum State { Normal, Escape, EscapeSkip, Csi, Osc }
  let state: State = State.Normal;
  let csiState: CsiState = { params: "", privateMarker: "" };

  function processByte(byte: number): void {
    const ch = String.fromCharCode(byte);

    switch (state) {
      case State.Normal: {
        if (byte === 0x1b) {
          state = State.Escape;
        } else if (byte === 0x0d) {
          cursorX = 0;
        } else if (byte === 0x0a) {
          cursorY++;
          if (cursorY > scrollBottom) {
            scrollUp();
            cursorY = scrollBottom;
          }
        } else if (byte === 0x08) {
          cursorX = clampX(cursorX - 1);
        } else if (byte >= 0x20 || byte === 0x09) {
          if (byte === 0x09) {
            const tabStop = 8;
            cursorX = ((Math.floor(cursorX / tabStop) + 1) * tabStop);
            cursorX = clampX(cursorX);
          } else if (byte >= 0x80) {
            handleUtf8Byte(byte);
          } else {
            putChar(mapG0(byte));
          }
        }
        break;
      }
      case State.Escape: {
        if (ch === "[") {
          state = State.Csi;
          csiState = { params: "", privateMarker: "" };
        } else if (ch === "]") {
          state = State.Osc;
        } else if (ch === "(" || ch === ")" || ch === "*" || ch === "+" || ch === "#") {
          state = State.EscapeSkip;
          escPrefix = ch;
        } else {
          state = State.Normal;
        }
        break;
      }
      case State.EscapeSkip: {
        state = State.Normal;
        if (escPrefix === "(") {
          if (ch === "0") g0Charset = "dec_special";
          else g0Charset = "ascii";
        }
        break;
      }
      case State.Osc: {
        if (byte === 0x07) {
          state = State.Normal;
        } else if (byte === 0x1b) {
          state = State.Escape;
        }
        break;
      }
      case State.Csi: {
        const code = ch.charCodeAt(0);
        if (ch === "?" || ch === ">" || ch === "!") {
          csiState.privateMarker = ch;
        } else if (
          (code >= 0x30 && code <= 0x39) || ch === ";" || ch === ":"
        ) {
          csiState.params += ch;
        } else if (
          (code >= 0x40 && code <= 0x7e)
        ) {
          execCsi(ch as CsiCommand, csiState.params, csiState.privateMarker);
          state = State.Normal;
        }
        break;
      }
    }
  }

  const emulator: TerminalEmulator = {
    size: { width: w, height: h },
    write(data: string, onFrame?: () => void): WriteResult {
      dirty = false;
      if (isFirstWrite && data.length > 0) {
        dirty = true;
        isFirstWrite = false;
        onFrame?.();
        dirty = false;
      }
      const encoder = new TextEncoder();
      const bytes = encoder.encode(data);
      for (const byte of bytes) {
        const prevDirty = dirty;
        processByte(byte);
        if (!prevDirty && dirty) {
          onFrame?.();
          dirty = false;
        }
      }
      return { frameUpdate: dirty };
    },
    snapshot(): string[] {
      return buffer.map((row) => row.join("").replace(/\s+$/, ""));
    },
    reset(): void {
      cursorX = 0;
      cursorY = 0;
      buffer = Array.from(
        { length: h },
        () => Array<string>(w).fill(" "),
      );
      savedCursorX = 0;
      savedCursorY = 0;
    },
  };
  return emulator;
}

export interface FrameDetector {
  readonly size: TerminalSize;
  write(data: string, onFrame?: () => void): boolean;
  snapshot(): string[];
  reset(): void;
}

export function createFrameDetector(size: TerminalSize): FrameDetector {
  const emulator = createTerminalEmulator(size);
  return {
    get size() { return emulator.size; },
    write(data: string, onFrame?: () => void): boolean {
      return emulator.write(data, onFrame).frameUpdate;
    },
    snapshot(): string[] {
      return emulator.snapshot();
    },
    reset(): void {
      emulator.reset();
    },
  };
}

export function createFrameExtractor(): FrameExtractor {
  return {
    processEvents(
      header: TerminalSize,
      events: { time: number; data: string }[],
    ): Frame[] {
      if (events.length === 0) return [];

      const detector = createFrameDetector(header);
      const frames: Frame[] = [];
      let lastKey = "";

      for (let i = 0; i < events.length; i++) {
        const event = events[i];
        detector.write(event.data, () => {
          const lines = detector.snapshot();
          const key = lines.join("\n");
          if (key !== lastKey) {
            frames.push({
              index: frames.length,
              time: event.time,
              lines,
            });
            lastKey = key;
          }
        });
      }

      const finalLines = detector.snapshot();
      const finalKey = finalLines.join("\n");
      if (finalKey !== lastKey) {
        const lastTime = events.length > 0 ? events[events.length - 1].time : 0;
        frames.push({
          index: frames.length,
          time: lastTime,
          lines: finalLines,
        });
      }

      return frames;
    },
  };
}
