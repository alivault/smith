import type { Search, Detail, Sessions, Messages } from "./contract.ts"
export function sessions(dir: string, query: Search): Sessions
export function messages(dir: string, detail: Detail): Messages
export function configureArchive(dir: string, file: string): void
export function clearArchive(dir: string): void
export function attached(dir: string, version: string): boolean
