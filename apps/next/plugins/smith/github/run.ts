import { type Context, withCancel } from "@earendil-works/pi-roam/v1"
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server"

export type Answer = { ok: boolean; out: string; said: string }
export type Run = (argv: string[], timeout?: number) => Promise<Answer>
const bound = 4_000_000

/**
 * Commands on the machine, with the sign-in `gh` and Git have there. Never a
 * shell, a prompt or a pager. Every argument is passed as it is.
 */
export function machineRun(
  env: ExecutionEnv,
  folder: string,
  ctx: Context
): Run {
  return async (argv, timeout = 15_000) => {
    let out = ""
    let err = ""
    const run = withCancel(ctx)
    const result = await env.exec(
      argv,
      {
        cwd: folder,
        timeout,
        env: {
          LC_ALL: "C",
          GH_HOST: "github.com",
          GH_PROMPT_DISABLED: "1",
          GH_NO_UPDATE_NOTIFIER: "1",
          GH_PAGER: "cat",
          GIT_TERMINAL_PROMPT: "0",
          SSH_ASKPASS_REQUIRE: "never",
        },
        onOutput(chunk, _ctx, { stream }) {
          if (stream !== "stdout") err = (err + chunk).slice(-8000)
          else if (out.length <= bound) out += chunk
          if (out.length > bound)
            run.cancel(new Error("GitHub output too large"))
        },
      },
      run.context
    )
    ctx.abortSignal?.throwIfAborted()
    const ok = result.ok && result.value.exitCode === 0 && out.length <= bound
    return {
      ok,
      out: ok ? out : "",
      said: `${ok ? "" : out.slice(0, 4000)}\n${err}`,
    }
  }
}
