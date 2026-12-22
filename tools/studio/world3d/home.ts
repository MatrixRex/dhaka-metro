// An old address that now means World 3D (?adapter=traffic) asks for the traffic's home view, the
// Mirpur 10 crossing, instead of the saved camera. No imports: the Studio shell loads this.
let pending = false

export function requestHomeView() {
  pending = true
}

/** Whether the home view was asked for, once. */
export function takeHomeView() {
  const was = pending
  pending = false
  return was
}
