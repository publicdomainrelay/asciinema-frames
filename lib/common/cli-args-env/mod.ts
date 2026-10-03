import { parseArgs } from "@std/cli/parse-args";

interface OptionDef {
  name: string;
  type: "string" | "number" | "flag";
  description: string;
  env?: string;
  default?: unknown;
}

interface ArgsEnv {
  name: string;
  description: string;
  options: OptionDef[];
}

function camelCase(kebab: string): string {
  return kebab.replace(/-([a-z])/g, (_: string, c: string) => c.toUpperCase());
}

async function loadConfig(configPathEnv: string): Promise<Record<string, unknown>> {
  const runtimePath = Deno.env.get(configPathEnv) ??
    new URL("./config.json", Deno.mainModule).pathname;
  try {
    return JSON.parse(await Deno.readTextFile(runtimePath));
  } catch {
    return {};
  }
}

async function loadArgsEnv(): Promise<ArgsEnv> {
  const path = new URL("./cli-args-env.json", Deno.mainModule).pathname;
  return JSON.parse(await Deno.readTextFile(path));
}

export class Command {
  readonly options: Record<string, unknown> = {};

  private constructor(options: Record<string, unknown>) {
    this.options = options;
  }

  static async create(configPathEnv: string): Promise<Command> {
    const argsEnv = await loadArgsEnv();
    const runtimeConfig = await loadConfig(configPathEnv);
    const cliArgs = parseArgs(Deno.args, {
      string: argsEnv.options
        .filter((o) => o.type === "string")
        .map((o) => o.name),
      boolean: argsEnv.options
        .filter((o) => o.type === "flag")
        .map((o) => o.name),
    });

    const options: Record<string, unknown> = {};
    for (const opt of argsEnv.options) {
      let value: unknown;

      if (opt.type === "flag") {
        value = cliArgs[opt.name] === true;
      } else {
        const cliVal = cliArgs[opt.name];
        const envVal = opt.env ? Deno.env.get(opt.env) : undefined;
        const configVal = runtimeConfig[opt.name];
        value = cliVal ?? envVal ?? configVal ?? opt.default;
        if (opt.type === "number" && typeof value === "string") {
          value = Number(value);
        }
      }
      options[camelCase(opt.name)] = value;
    }
    return new Command(options);
  }
}
