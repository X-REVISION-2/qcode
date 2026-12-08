export type FallbackSaveState =
  | { status: "idle" }
  | { status: "saving" }
  | { status: "error"; message: string }
  | { status: "disposed" }

export type FallbackSaveEvent =
  | { type: "submit" }
  | { type: "saved" }
  | { type: "failed"; message: string }
  | { type: "disposed" }

export function transitionFallbackSave(state: FallbackSaveState, event: FallbackSaveEvent): FallbackSaveState {
  if (state.status === "disposed") return state
  if (event.type === "disposed") return { status: "disposed" }
  if (state.status === "saving") {
    if (event.type === "saved") return { status: "idle" }
    if (event.type === "failed") return { status: "error", message: event.message }
    return state
  }
  if (event.type === "submit") return { status: "saving" }
  return state
}
