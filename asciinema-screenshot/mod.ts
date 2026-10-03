import { Command } from "@scope/cli-args-env";
import { log } from "@scope/asciinema-screenshot-common";
import { processAsciinemaFile, createTarball } from "@scope/asciinema-screenshot-terminal";

const { options } = await Command.create("CONFIG_PATH_ASCIIEMA_SCREENSHOT");

if (!options.input) {
  log("error", { event: "missing_input", hint: "pass --input <file.ndjson> or set ASCIIEMA_INPUT" });
  Deno.exit(1);
}

const inputPath = options.input as string;
const outputDir = options.outputDir as string;

log("info", { event: "processing", input: inputPath, output: outputDir });

const count = await processAsciinemaFile(inputPath, outputDir);

log("info", { event: "done", frames: count, dir: outputDir });

if (options.tarball) {
  const tarballPath = `${outputDir}.tar`;
  await createTarball(outputDir, tarballPath);
  log("info", { event: "tarball_done", path: tarballPath });
}
