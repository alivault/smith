import * as React from "react"

/**
 * A lazy component that can load its code before it shows.
 *
 * `React.lazy` suspends on its first render, also when the code is already
 * loaded, and React then waits up to 300 ms before it shows the content in
 * place of the Suspense fallback (its fallback throttle). After `preload()`
 * the component renders at once, without the fallback.
 */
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
        // Try again on the next preload or render.
        loading = undefined
        throw error
      }
    )
    return loading
  }
  const Lazy = React.lazy(async () => ({ default: await preload() }))
  function PreloadableLazy(props: Props) {
    // Pick one time for each mount: a change from Lazy to the loaded
    // component would mount the content again.
    const [Component] = React.useState(() => loaded ?? Lazy)
    return <Component {...props} />
  }
  return { Component: PreloadableLazy, preload }
}
