// At the end of a run, Durable places the waiting steers together with the
// first follow-up. A follow-up is meant for after that work, so it waits for the
// end of the run that the steers start. Together with `followUpMode` (see
// plugins/smith/context/worker.ts) each follow-up then gets a turn of its own.
// Durable is part of the worker's bundle. Remove once it places follow-ups only
// when no steer waits. `test/composer.mjs` checks it.
export function patchQueue(patch) {
  patch("dist/worker.js", [
    [
      '...final?pick2("followUp",boundary.followUpMode):[]]',
      '...final&&!items.some((item2)=>item2.mode==="steer")?pick2("followUp",boundary.followUpMode):[]]',
    ],
  ])
}
