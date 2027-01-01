import { read3mf, type Model3mf } from "@/features/smith/model-3mf"

export type Model3mfReply = { model: Model3mf } | { error: string }

self.addEventListener("message", (event: MessageEvent<ArrayBuffer>) => {
  const reply = async () => {
    try {
      const model = await read3mf(event.data)
      const buffers = [...model.objects.values()].flatMap(({ mesh }) =>
        mesh ? [mesh.positions.buffer, mesh.indices.buffer] : []
      )
      self.postMessage({ model } satisfies Model3mfReply, {
        transfer: buffers,
      })
    } catch (error) {
      self.postMessage({ error: String(error) } satisfies Model3mfReply)
    }
  }
  void reply()
})
