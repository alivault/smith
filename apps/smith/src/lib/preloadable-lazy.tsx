import * as React from "react"

export function preloadableLazy<Props extends object>(
  load: () => Promise<React.ComponentType<Props>>
) {
  let loaded: React.ComponentType<Props> | undefined
  let loading: Promise<React.ComponentType<Props>> | undefined
  const preload = () => {
    loading ??= load().then(
      (component) => {
        loaded = component
        return component
      },
      (error: unknown) => {
        loading = undefined
        throw error
      }
    )
    return loading
  }
  const Lazy = React.lazy(async () => ({ default: await preload() }))
  function PreloadableLazy(props: Props) {
    const [Component] = React.useState(() => loaded ?? Lazy)
    return <Component {...props} />
  }
  return { Component: PreloadableLazy, preload }
}
