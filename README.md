# asciinema-screenshot

Read asciinema v2 ndjson. Render terminal state each frame. CLI writes frames to disk. HTTP server serves frames as tarball.

## CLI (direct processing, no server)

```bash
deno run -A asciinema-screenshot/mod.ts --input recording.ndjson
```

Writes one `frame_NNNNN.txt` per tick to `./frames/`.

```bash
deno run -A asciinema-screenshot/mod.ts \
  --input recording.ndjson \
  --output-dir ./out \
  --tarball
```

Also creates `./out.tar`.

Config via env:

```bash
ASCIIEMA_INPUT=recording.ndjson ASCIIEMA_OUTPUT_DIR=./out deno run -A asciinema-screenshot/mod.ts --tarball
```

## HTTP server

```bash
deno run -A hono-asciinema-screenshot/mod.ts
```

Server listens on `:8080` (configurable via `PORT` env or `--port` flag).

## API

### POST /screenshots

Upload asciinema ndjson. Returns frame count + download URL.

```bash
curl -s -X POST http://localhost:8080/screenshots \
  -H "Content-Type: application/x-ndjson" \
  --data-binary @recording.ndjson
```

Response:

```json
{"id":"abc123...","frames":16,"downloadUrl":"/screenshots/abc123.../download"}
```

### GET /screenshots/:id/download

Download frames as tarball. One `frame_NNNNN.txt` per tick.

```bash
curl http://localhost:8080/screenshots/abc123.../download -o frames.tar
tar xf frames.tar
```

## Use as library

Import layer you need. Each package one `mod.ts` surface.

```ts
import { processAsciinemaFile, createTarball } from "jsr:@scope/asciinema-screenshot-terminal";

const count = await processAsciinemaFile("recording.ndjson", "./frames");
await createTarball("./frames", "./frames.tar");
```

```ts
import { createTerminalEmulator, createFrameExtractor } from "jsr:@scope/asciinema-screenshot-abc";

const emu = createTerminalEmulator({ width: 80, height: 24 });
emu.write("Hello\r\n");
emu.write("\x1b[31mRed\x1b[0m normal\r\n");
const lines: string[] = emu.snapshot();
```

```ts
import { createScreenshotFactory } from "jsr:@scope/hono-factory-asciinema-screenshot-terminal";

const app = createScreenshotFactory({ framesDir: "/tmp/frames" }).createApp();
Deno.serve({ port: 3000 }, app.fetch);
```

## Config

CLI options in `hono-asciinema-screenshot/cli-args-env.json`:

```bash
# flag
deno run -A hono-asciinema-screenshot/mod.ts --port 3000
```

```bash
# env
PORT=3000 deno run -A hono-asciinema-screenshot/mod.ts
```

```bash
# config file
FRAMES_DIR=/data/frames deno run -A hono-asciinema-screenshot/mod.ts
```

Override `config.json` path:

```bash
CONFIG_PATH_HONO_ASCIIEMA_SCREENSHOT=./prod.json deno run -A hono-asciinema-screenshot/mod.ts
```

Priority: CLI flag → env var → config.json → cli-args-env.json default.

## ANSI coverage

Emulator handles: cursor move (up/down/left/right/position), erase display, erase line, SGR strip (colors/bold), scroll, tab, backspace, CR/LF, cursor save/restore.

## Structure

```
deno.json
lib/common/asciinema-screenshot/      types, log()
lib/common/cli-args-env/              Command, config resolver
lib/abc/asciinema-screenshot/         TerminalEmulator, FrameExtractor (pure, no I/O)
lib/asciinema-screenshot-terminal/    processAsciinemaFile(), createTarball()
lib/hono-factory-...terminal/         createScreenshotFactory() (Hono routes)
asciinema-screenshot/                 CLI (direct processing)
hono-asciinema-screenshot/            CLI (HTTP server)
test-data/example.ndjson              example recording (16 events)
```

Dependency flow: `common <- abc <- impl <- factory <- CLI`. No cycles. No cross-concept imports. One `mod.ts` export per package.

## Test recording

`test-data/example.ndjson` exercises: clear screen, cursor move, line erase, SGR strip, tab, backspace, scroll.

```bash
deno run -A test-data/run_test.ts
```
