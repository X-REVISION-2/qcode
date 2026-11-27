import { execFile } from "node:child_process"
import { promisify } from "node:util"

import { mlxRepository } from "@opencode/util/qcode-mlx"
export { listMLXModels } from "@opencode/util/qcode-mlx"

const exec = promisify(execFile)

export async function downloadMLXModel(id: string, signal: AbortSignal) {
  if (!mlxRepository.test(id)) throw new Error("Choose a model from mlx-community.")
  return exec("hf", ["download", id], {
    signal,
    env: { ...process.env, HF_HUB_DISABLE_PROGRESS_BARS: "1" },
  }).catch((error: unknown) => {
    if (signal.aborted) throw error
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      throw new Error("Install the Hugging Face CLI (hf) and make sure it is on PATH.")
    }
    throw new Error("Download failed. Check your connection and available disk space, then retry.")
  })
}
