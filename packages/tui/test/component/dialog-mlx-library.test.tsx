import { expect, spyOn, test } from "bun:test"
import { chmod } from "node:fs/promises"
import path from "node:path"
import { createMLXDownloads, DialogMLXLibrary } from "../../src/component/dialog-mlx-library"
import { tmpdir } from "../fixture/fixture"
import { renderLocal } from "../fixture/local"

test.skipIf(process.platform === "win32")(
  "searches mlx-community and downloads the selected public model",
  async () => {
    await using directory = await tmpdir()
    const oldPath = process.env.PATH
    const receipt = path.join(directory.path, "receipt")
    const cli = path.join(directory.path, "hf")
    await Bun.write(cli, '#!/bin/sh\nprintf "%s\\n" "$@" > "$MLX_TEST_RECEIPT"\n')
    await chmod(cli, 0o700)
    process.env.PATH = directory.path + path.delimiter + oldPath
    process.env.MLX_TEST_RECEIPT = receipt

    const requests: URL[] = []
    using fetchMock = spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(
        async (input: RequestInfo | URL) => {
          const url = new URL(String(input))
          requests.push(url)
          return Response.json([
            { id: "mlx-community/Qwen2.5-Coder-1.5B-Instruct-4bit" },
            { id: "mlx-community/Another-Model", gated: "manual" },
            { id: "other-org/Unrelated-Model" },
          ])
        },
        { preconnect: fetch.preconnect },
      ),
    )

    try {
      await using setup = await renderLocal({ config: { experimental: { "new-designs": true } } })
      function Library() {
        const downloads = createMLXDownloads()
        return <DialogMLXLibrary downloads={downloads} />
      }
      setup.dialog.replace(() => <Library />)
      const frame = await setup.waitForFrame((text) => text.includes("Qwen2.5-Coder"))
      expect(frame).toContain("MLX model library")
      expect(frame).not.toContain("Another-Model")
      expect(frame).not.toContain("Unrelated-Model")
      expect(fetchMock).toHaveBeenCalled()
      expect(requests[0]?.searchParams.get("author")).toBe("mlx-community")

      await setup.mockInput.typeText("Qwen")
      await Bun.sleep(300)
      await setup.waitForFrame((text) => text.includes("Qwen2.5-Coder"))
      expect(requests.at(-1)?.searchParams.get("search")).toBe("Qwen")
      setup.mockInput.pressEnter()
      const deadline = Date.now() + 2_000
      while (!(await Bun.file(receipt).exists()) && Date.now() < deadline) await Bun.sleep(20)
      expect(await Bun.file(receipt).text()).toBe("download\nmlx-community/Qwen2.5-Coder-1.5B-Instruct-4bit\n")
      while (Date.now() < deadline) {
        await setup.renderOnce()
        if (setup.captureCharFrame().includes("Downloaded")) break
        await Bun.sleep(20)
      }
      expect(setup.captureCharFrame()).toContain("Downloaded")
    } finally {
      process.env.PATH = oldPath
      delete process.env.MLX_TEST_RECEIPT
    }
  },
)
