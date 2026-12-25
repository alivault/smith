import assert from "node:assert/strict"
import { createCipheriv, createHash } from "node:crypto"
import { mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { test } from "node:test"

import {
  chromiumExpires,
  chromiumKey,
  CookieImporter,
  decryptChromiumValue,
  firefoxExpires,
  groupSites,
  importedCookiesPath,
  mapSameSite,
  parseProfilesIni,
  registrableDomain,
  type ImportedCookie,
} from "./cookies.ts"

const tempDir = () => mkdtemp(join(tmpdir(), "smith-cookie-import-"))

/** A Chromium `v10` value, as Chrome writes it. */
function encryptV10(
  text: string,
  password: string,
  iterations: number,
  host?: string
) {
  const key = chromiumKey(password, iterations)
  const cipher = createCipheriv("aes-128-cbc", key, Buffer.alloc(16, 32))
  const plain = Buffer.concat([
    host ? createHash("sha256").update(host).digest() : Buffer.alloc(0),
    Buffer.from(text, "utf8"),
  ])
  return Buffer.concat([
    Buffer.from("v10"),
    cipher.update(plain),
    cipher.final(),
  ])
}

function cookie(fields: Partial<ImportedCookie>): ImportedCookie {
  return {
    name: "sid",
    value: "1",
    domain: ".example.com",
    path: "/",
    expires: -1,
    httpOnly: false,
    secure: false,
    sameSite: "Lax",
    ...fields,
  }
}

/** Chromium expires_utc for a time: microseconds since 1601. */
const chromiumTime = (seconds: number) =>
  (BigInt(seconds) + 11_644_473_600n) * 1_000_000n

test("a v10 value decrypts with and without the host hash", () => {
  const key = chromiumKey("secret", 1003)
  assert.equal(
    decryptChromiumValue(encryptV10("hello", "secret", 1003), key, false),
    "hello"
  )
  assert.equal(
    decryptChromiumValue(
      encryptV10("héllo wörld", "secret", 1003, ".example.com"),
      key,
      true
    ),
    "héllo wörld"
  )
  // A wrong key or an unknown prefix gives nothing.
  assert.equal(
    decryptChromiumValue(
      encryptV10("hello", "secret", 1003),
      chromiumKey("other", 1003),
      false
    ),
    undefined
  )
  assert.equal(
    decryptChromiumValue(Buffer.from("plain"), key, false),
    undefined
  )
  // Linux v10: the password "peanuts" with one iteration.
  assert.equal(
    decryptChromiumValue(
      encryptV10("linux", "peanuts", 1),
      chromiumKey("peanuts", 1),
      false
    ),
    "linux"
  )
})

test("expiry times convert to seconds since 1970", () => {
  assert.equal(chromiumExpires(chromiumTime(1_704_067_200)), 1_704_067_200)
  assert.equal(
    chromiumExpires(Number(chromiumTime(1_704_067_200))),
    1_704_067_200
  )
  assert.equal(chromiumExpires(0n), -1)
  assert.equal(chromiumExpires(null), -1)
  assert.equal(firefoxExpires(1_704_067_200n), 1_704_067_200)
  assert.equal(firefoxExpires(1_704_067_200_000n), 1_704_067_200)
  assert.equal(firefoxExpires(0), -1)
})

test("SameSite maps to values that Playwright takes", () => {
  assert.equal(mapSameSite(2n, false), "Strict")
  assert.equal(mapSameSite(1n, true), "Lax")
  assert.equal(mapSameSite(0n, true), "None")
  // None needs Secure.
  assert.equal(mapSameSite(0n, false), "Lax")
  assert.equal(mapSameSite(-1n, true), "Lax")
  assert.equal(mapSameSite(256, true), "Lax")
  assert.equal(mapSameSite(null, false), "Lax")
})

test("cookies group by site, tagged sites first", () => {
  assert.equal(registrableDomain(".mail.google.com"), "google.com")
  assert.equal(
    registrableDomain("login.microsoftonline.com"),
    "microsoftonline.com"
  )
  assert.equal(registrableDomain("www.bbc.co.uk"), "bbc.co.uk")
  assert.equal(registrableDomain("me.github.io"), "me.github.io")
  assert.equal(registrableDomain("localhost"), "localhost")
  assert.equal(registrableDomain("127.0.0.1"), "127.0.0.1")
  const sites = groupSites([
    { domain: ".news.example.com" },
    { domain: "example.com" },
    { domain: "www.example.com" },
    { domain: ".other.org" },
    { domain: "accounts.google.com" },
    { domain: ".paypal.com" },
    { domain: "www.paypal.com" },
  ])
  assert.deepEqual(sites, [
    { domain: "paypal.com", count: 2, tag: "Bank or payments" },
    { domain: "google.com", count: 1, tag: "Sign-in provider" },
    { domain: "example.com", count: 3 },
    { domain: "other.org", count: 1 },
  ])
})
