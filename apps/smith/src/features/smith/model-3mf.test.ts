import { describe, expect, test } from "vite-plus/test"

import {
  read3mf,
  read3mfModel,
  type Model3mf,
} from "@/features/smith/model-3mf"

const MAIN = `<?xml version="1.0"?>
<model xmlns:p="production" xmlns:m="materials">
 <metadata name="Title">a &lt;vertex&gt;</metadata>
 <resources>
  <basematerials id="5"><base name="red" displaycolor="#FF0000FF"/></basematerials>
  <object id="2" pid="5" pindex="0"><components>
   <component p:path="/3D/Objects/part_1.model" objectid="1" transform="1 0 0 0 1 0 0 0 1 10 20 30"/>
  </components></object>
 </resources>
 <build><item objectid="2" p:UUID="x"/></build>
</model>`

const PART = `<model><resources><object id="1" type="model"><mesh>
<vertices><vertex x="0" y="-1.5" z="2e-1"/><vertex y="1" x="3.25" z="0"/>
<vertex x="1E+2" y="0" z="0.0625"/></vertices>
<triangles><triangle v1="0" v2="1" v3="2" pid="7" p1="4"/></triangles>
</mesh></object></resources></model>`

function chunked(text: string, size: number) {
  const bytes = new TextEncoder().encode(text)
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (let at = 0; at < bytes.length; at += size)
        controller.enqueue(bytes.slice(at, at + size))
      controller.close()
    },
  })
}

async function archive(files: Record<string, string>) {
  const encoder = new TextEncoder()
  const body: Array<Uint8Array> = []
  const directory: Array<Uint8Array> = []
  let offset = 0
  for (const [name, text] of Object.entries(files)) {
    const nameBytes = encoder.encode(name)
    const packed = new Uint8Array(
      await new Response(
        new Blob([text])
          .stream()
          .pipeThrough(new CompressionStream("deflate-raw"))
      ).arrayBuffer()
    )
    const local = new DataView(new ArrayBuffer(30))
    local.setUint16(26, nameBytes.length, true)
    const entry = new DataView(new ArrayBuffer(46))
    entry.setUint32(0, 0x02014b50, true)
    entry.setUint16(10, 8, true)
    entry.setUint32(20, packed.length, true)
    entry.setUint16(28, nameBytes.length, true)
    entry.setUint32(42, offset, true)
    body.push(new Uint8Array(local.buffer), nameBytes, packed)
    directory.push(new Uint8Array(entry.buffer), nameBytes)
    offset += 30 + nameBytes.length + packed.length
  }
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(10, Object.keys(files).length, true)
  end.setUint32(16, offset, true)
  return await new Blob([
    ...(body as Array<Uint8Array<ArrayBuffer>>),
    ...(directory as Array<Uint8Array<ArrayBuffer>>),
    end.buffer,
  ]).arrayBuffer()
}

const emptyModel = (): Model3mf => ({ objects: new Map(), items: [] })

describe("3mf", () => {
  test.each([1, 7, 64, 100_000])(
    "reads a mesh from pieces of %i bytes",
    async (size) => {
      const model = emptyModel()
      await read3mfModel("3D/Objects/part_1.model", chunked(PART, size), model)
      const mesh = model.objects.get("3d/objects/part_1.model#1")?.mesh
      expect([...(mesh?.positions ?? [])]).toEqual([
        0,
        -1.5,
        Math.fround(0.2),
        3.25,
        1,
        0,
        100,
        0,
        0.0625,
      ])
      expect([...(mesh?.indices ?? [])]).toEqual([0, 1, 2])
    }
  )

  test("joins the parts of an archive, with their place and color", async () => {
    const model = await read3mf(
      await archive({
        "3D/3dmodel.model": MAIN,
        "3D/Objects/part_1.model": PART,
        "Metadata/plate.png": "not a model",
      })
    )
    expect(model.items).toEqual([
      { objectKey: "3d/3dmodel.model#2", transform: undefined },
    ])
    const object = model.objects.get("3d/3dmodel.model#2")
    expect(object?.color).toBe("#FF0000")
    expect(object?.parts).toEqual([
      {
        objectKey: "3d/objects/part_1.model#1",
        transform: [1, 0, 0, 0, 1, 0, 0, 0, 1, 10, 20, 30],
      },
    ])
    expect(model.objects.get("3d/objects/part_1.model#1")?.mesh).toBeDefined()
  })

  test("refuses a file that is not an archive", async () => {
    await expect(read3mf(new ArrayBuffer(100))).rejects.toThrow("archive")
    await expect(read3mf(new ArrayBuffer(3))).rejects.toThrow("archive")
  })
})
