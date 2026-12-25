import test from "node:test"
import assert from "node:assert/strict"
import { forwardArgs } from "../lib/forward.mjs"
test("explicit SSH development ports bind only loopback and run no commands", () => {
  const { argv } = forwardArgs([
    "developer@build.example.org",
    "--ports",
    "3000,5173",
    "--ssh-port",
    "2200",
  ])
  assert.deepEqual(argv.slice(-8), [
    "-p",
    "2200",
    "-L",
    "127.0.0.1:3000:127.0.0.1:3000",
    "-L",
    "127.0.0.1:5173:127.0.0.1:5173",
    "--",
    "developer@build.example.org",
  ])
  for (const item of [
    "-N",
    "-a",
    "-T",
    "-F",
    "/dev/null",
    "BatchMode=yes",
    "ExitOnForwardFailure=yes",
    "StrictHostKeyChecking=yes",
    "UpdateHostKeys=no",
  ])
    assert.ok(argv.includes(item))
})
test("forward parser refuses flags in host, shell strings, port maps, service ports and unsupported options", () => {
  for (const host of [
    "",
    "a@b@c",
    "-option",
    "user@-host",
    "host x",
    "foo;bar",
    "test\n",
    "h..x",
    "host:22",
  ])
    assert.throws(() => forwardArgs([host, "--ports", "5173"]))
  for (const ports of [
    "",
    "80",
    "22",
    "65536",
    "5173,5173",
    "127.0.0.1:3000",
    "3143",
    "3149",
    "9222",
    "3000:4000",
  ])
    assert.throws(() => forwardArgs(["host", "--ports", ports]))
  for (const arg of ["--dir", "-R", "--config", "--proxy"])
    assert.throws(() => forwardArgs(["host", "--ports", "5173", arg, "other"]))
})
