import { createFactory } from "@hono/hono/factory";
import { log } from "@scope/asciinema-screenshot-common";
import { processAsciinemaFile, createTarball } from "@scope/asciinema-screenshot-terminal";

export interface ScreenshotFactoryOptions {
  framesDir?: string;
}

export function createScreenshotFactory(opts: ScreenshotFactoryOptions = {}) {
  const framesDir = opts.framesDir ?? "/tmp/asciinema-frames";

  return createFactory({
    initApp: (app) => {
      app.post("/screenshots", async (c) => {
        const id = crypto.randomUUID();
        const body = await c.req.text();
        const inputPath = `${framesDir}/${id}.ndjson`;
        const outputDir = `${framesDir}/${id}`;

        await Deno.mkdir(framesDir, { recursive: true });
        await Deno.writeTextFile(inputPath, body);

        const count = await processAsciinemaFile(inputPath, outputDir);

        log("info", { event: "screenshots_processed", id, count });
        return c.json({ id, frames: count, downloadUrl: `/screenshots/${id}/download` });
      });

      app.get("/screenshots/:id/download", async (c) => {
        const id = c.req.param("id");
        const dir = `${framesDir}/${id}`;
        const tarballPath = `${framesDir}/${id}.tar`;

        try {
          await Deno.stat(dir);
        } catch {
          return c.json({ error: "not found" }, 404);
        }

        try {
          await Deno.stat(tarballPath);
        } catch {
          await createTarball(dir, tarballPath);
        }

        const content = await Deno.readFile(tarballPath);
        return new Response(content, {
          headers: {
            "Content-Type": "application/x-tar",
            "Content-Disposition": `attachment; filename="${id}.tar"`,
          },
        });
      });
    },
  });
}
