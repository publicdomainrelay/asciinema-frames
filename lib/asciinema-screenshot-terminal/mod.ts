import type { AsciinemaEvent } from "@scope/asciinema-screenshot-common";
import { log, normalizeHeader } from "@scope/asciinema-screenshot-common";
import { createFrameDetector } from "@scope/asciinema-screenshot-abc";


export async function processAsciinemaFile(
  inputPath: string,
  outputDir: string,
): Promise<number> {
  const content = await Deno.readTextFile(inputPath);
  const lines = content.trim().split("\n");

  if (lines.length === 0) return 0;

  log("info", { event: "parsing_header" });
  const rawHeader = JSON.parse(lines[0]);
  const header = normalizeHeader(rawHeader);

  const events: AsciinemaEvent[] = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.length === 0) continue;
    try {
      events.push(JSON.parse(line));
    } catch {
      log("warn", { event: "skipping_malformed_line", line: i });
    }
  }

  log("info", { event: "parsing_done", total_lines: lines.length, events: events.length });

  const outputEvents = events
    .filter((e) => e[1] === "o")
    .map((e) => ({ time: e[0], data: e[2] }));

  const total = outputEvents.length;
  log("info", { event: "processing_start", output_events: total });

  await Deno.mkdir(outputDir, { recursive: true });

  const detector = createFrameDetector({
    width: header.width,
    height: header.height,
  });

  let frameIndex = 0;
  let writtenCount = 0;
  let lastKey = "";
  const step = Math.max(1, Math.floor(total / 10));

  for (let i = 0; i < total; i++) {
    const event = outputEvents[i];
    detector.write(event.data, () => {
      const lines = detector.snapshot();
      const key = lines.join("\n");

      if (key !== lastKey) {
        const filename = `frame_${String(frameIndex).padStart(5, "0")}.txt`;
        Deno.writeTextFileSync(`${outputDir}/${filename}`, lines.join("\n"));
        lastKey = key;
        frameIndex++;
        writtenCount++;
      }
    });

    if (i % step === 0 || i === total - 1) {
      log("info", { event: "progress", frame: i + 1, total, pct: Math.round((i + 1) / total * 100) });
    }
  }

  const finalLines = detector.snapshot();
  const finalKey = finalLines.join("\n");
  if (finalKey !== lastKey) {
    const filename = `frame_${String(frameIndex).padStart(5, "0")}.txt`;
    await Deno.writeTextFile(`${outputDir}/${filename}`, finalLines.join("\n"));
    writtenCount++;
  }

  log("info", { event: "frames_written", count: writtenCount, dir: outputDir });
  return writtenCount;
}

function toOctal(n: number, digits: number): string {
  return n.toString(8).padStart(digits, "0").slice(-digits);
}

function createTarHeader(
  name: string,
  size: number,
): Uint8Array {
  const header = new Uint8Array(512);
  header.fill(0);

  const encoder = new TextEncoder();
  encoder.encodeInto(name.padEnd(100, "\0").slice(0, 100), header.subarray(0, 100));
  encoder.encodeInto(toOctal(0o644, 7).padEnd(8, "\0"), header.subarray(100, 108));
  encoder.encodeInto(toOctal(0, 7).padEnd(8, "\0"), header.subarray(108, 116));
  encoder.encodeInto(toOctal(0, 7).padEnd(8, "\0"), header.subarray(116, 124));
  encoder.encodeInto(toOctal(size, 12).padEnd(12, "\0"), header.subarray(124, 136));
  encoder.encodeInto(toOctal(0, 12).padEnd(12, "\0"), header.subarray(136, 148));

  const chksumOffset = 148;
  header.fill(0x20, chksumOffset, chksumOffset + 8);
  encoder.encodeInto("0", header.subarray(156, 157));
  encoder.encodeInto("ustar\0".padEnd(8, "\0"), header.subarray(257, 265));
  encoder.encodeInto("00", header.subarray(263, 265));

  let sum = 0;
  for (const b of header) sum += b;
  encoder.encodeInto(toOctal(sum, 6).padEnd(7, "\0") + " ", header.subarray(chksumOffset, chksumOffset + 8));

  return header;
}

function pad512(data: Uint8Array): Uint8Array {
  const rem = data.length % 512;
  if (rem === 0) return data;
  const padded = new Uint8Array(data.length + (512 - rem));
  padded.set(data);
  return padded;
}

export async function createTarball(
  sourceDir: string,
  outputPath: string,
): Promise<void> {
  const chunks: Uint8Array[] = [];

  for await (const entry of Deno.readDir(sourceDir)) {
    if (!entry.isFile) continue;
    const filePath = `${sourceDir}/${entry.name}`;
    const data = await Deno.readFile(filePath);
    const header = createTarHeader(entry.name, data.length);
    const padded = pad512(data);
    chunks.push(header);
    chunks.push(padded);
  }

  const eof = new Uint8Array(1024);
  eof.fill(0);
  chunks.push(eof);

  const totalSize = chunks.reduce((s, c) => s + c.length, 0);
  const result = new Uint8Array(totalSize);
  let offset = 0;
  for (const c of chunks) {
    result.set(c, offset);
    offset += c.length;
  }

  await Deno.writeFile(outputPath, result);
  log("info", { event: "tarball_created", path: outputPath, size: totalSize });
}
