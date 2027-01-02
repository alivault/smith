import * as React from "react"

import {
  safeLocalStorageGetItem,
  safeLocalStorageSetItem,
} from "@/lib/smith/storage"

export function createStoredChoice<T extends string>(
  storageKey: string,
  values: readonly [T, ...Array<T>]
) {
  const listeners = new Set<() => void>()
  let current: T | undefined

  const get = () => {
    const stored = safeLocalStorageGetItem(storageKey)
    current ??= values.find((value) => value === stored) ?? values[0]
    return current
  }
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }

  return {
    useChoice: () =>
      React.useSyncExternalStore(subscribe, get, () => values[0]),
    choose: (next: unknown) => {
      const value = values.find((item) => item === next)
      if (!value) return
      current = value
      safeLocalStorageSetItem(storageKey, value)
      for (const listener of listeners) listener()
    },
  }
}
