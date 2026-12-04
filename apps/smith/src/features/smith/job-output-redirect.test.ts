import { describe, expect, it } from "vite-plus/test"

import { redirectedOutputFile } from "@/features/smith/job-output-redirect"

describe("redirectedOutputFile", () => {
  it("finds the file of the real job", () => {
    expect(
      redirectedOutputFile(
        'cd ~/code/api && make test-integration MODULE=services/automation > /tmp/ai.log 2>&1; echo "rc=$?"; grep -E "FAIL|ok" /tmp/ai.log'
      )
    ).toBe("/tmp/ai.log")
  })

  it("reads the stdout redirects", () => {
    expect(redirectedOutputFile("make > out.log")).toBe("out.log")
    expect(redirectedOutputFile("make >> out.log")).toBe("out.log")
    expect(redirectedOutputFile("make 1> out.log")).toBe("out.log")
    expect(redirectedOutputFile("make 1>>out.log")).toBe("out.log")
    expect(redirectedOutputFile("make &> out.log")).toBe("out.log")
    expect(redirectedOutputFile("make &>> out.log")).toBe("out.log")
    expect(redirectedOutputFile("make >& out.log")).toBe("out.log")
    expect(redirectedOutputFile("make >| out.log")).toBe("out.log")
    expect(redirectedOutputFile("make > out.log 2>&1")).toBe("out.log")
    expect(redirectedOutputFile("make 2>&1 > out.log")).toBe("out.log")
    expect(redirectedOutputFile("make >/tmp/x.log")).toBe("/tmp/x.log")
    expect(redirectedOutputFile("sleep 30 > /tmp/x.log")).toBe("/tmp/x.log")
  })

  it("reads quoted paths", () => {
    expect(redirectedOutputFile('make > "/tmp/my log.txt"')).toBe(
      "/tmp/my log.txt"
    )
    expect(redirectedOutputFile("make > '/tmp/a b.log' 2>&1")).toBe(
      "/tmp/a b.log"
    )
    expect(redirectedOutputFile("make > /tmp/a\\ b.log")).toBe("/tmp/a b.log")
  })

  it("skips output that still shows", () => {
    expect(redirectedOutputFile("make")).toBeUndefined()
    expect(redirectedOutputFile("make 2> err.log")).toBeUndefined()
    expect(redirectedOutputFile("make 2>> err.log")).toBeUndefined()
    expect(redirectedOutputFile("make >&2")).toBeUndefined()
    expect(redirectedOutputFile("make 1>&2")).toBeUndefined()
    expect(redirectedOutputFile("make 2>&1 | tee out.log")).toBeUndefined()
    expect(redirectedOutputFile("make < in.txt")).toBeUndefined()
    expect(redirectedOutputFile("echo a>b")).toBe("b")
  })

  it("skips /dev/null and devices", () => {
    expect(redirectedOutputFile("make > /dev/null")).toBeUndefined()
    expect(redirectedOutputFile("make > /dev/null 2>&1")).toBeUndefined()
    expect(redirectedOutputFile("make &> /dev/null")).toBeUndefined()
    expect(redirectedOutputFile("make > /dev/stderr")).toBeUndefined()
  })

  it("skips redirects in substitutions and subshells", () => {
    expect(redirectedOutputFile('echo "$(make > x.log)"')).toBeUndefined()
    expect(redirectedOutputFile("echo $(make > x.log)")).toBeUndefined()
    expect(redirectedOutputFile("echo `make > x.log`")).toBeUndefined()
    expect(redirectedOutputFile("(make > x.log)")).toBeUndefined()
    expect(redirectedOutputFile("(make; make check) > x.log")).toBe("x.log")
  })

  it("only reads the last command of a pipeline", () => {
    expect(redirectedOutputFile("make > x.log | cat")).toBeUndefined()
    expect(redirectedOutputFile("make | grep FAIL > fails.txt")).toBe(
      "fails.txt"
    )
  })

  it("takes the first command that sends its output to a file", () => {
    expect(redirectedOutputFile("make > a.log && make check > b.log")).toBe(
      "a.log"
    )
    expect(redirectedOutputFile("make build; make test >> t.log")).toBe("t.log")
    expect(redirectedOutputFile("make || make > fallback.log")).toBe(
      "fallback.log"
    )
    expect(redirectedOutputFile("server > /tmp/s.log 2>&1 &")).toBe(
      "/tmp/s.log"
    )
  })

  it("gives no file when it is not sure", () => {
    expect(redirectedOutputFile("make > $LOG")).toBeUndefined()
    expect(redirectedOutputFile('make > "$HOME/x.log"')).toBeUndefined()
    expect(redirectedOutputFile("make > /tmp/*.log")).toBeUndefined()
    expect(redirectedOutputFile("make > 'unterminated")).toBeUndefined()
    expect(redirectedOutputFile("cat <<EOF > x\nhello\nEOF")).toBeUndefined()
    // A relative path after a cd: the folder is not known.
    expect(redirectedOutputFile("cd api && make > x.log")).toBeUndefined()
    expect(redirectedOutputFile("cd api && make > /tmp/x.log")).toBe(
      "/tmp/x.log"
    )
    expect(redirectedOutputFile("make >")).toBeUndefined()
  })
})
