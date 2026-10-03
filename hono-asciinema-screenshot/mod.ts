import { Command } from "@scope/cli-args-env";
import { log } from "@scope/asciinema-screenshot-common";
import { createScreenshotFactory } from "@scope/hono-factory-asciinema-screenshot-terminal";

const { options } = await Command.create("CONFIG_PATH_HONO_ASCIIEMA_SCREENSHOT");

const app = createScreenshotFactory({
  framesDir: options.framesDir as string | undefined,
}).createApp();

Deno.serve(
  {
    port: options.port as number,
    onListen: (a) => log("info", { event: "listening", port: a.port }),
  },
  app.fetch,
);
