import assert from "node:assert/strict"
import test from "node:test"
import { createServer } from "node:http"
import { once } from "node:events"
import { openBrowser, pageUrl } from "../lib/agent-browser.mjs"

test("automation rejects credentials, non-web schemes and invalid URLs", () => {
  for (const url of [
    "file:///tmp/test",
    "https://name:pass@example.com",
    "javascript:alert(1)",
    "chrome://flags",
    "/page",
  ])
    assert.throws(() => pageUrl(url))
  assert.equal(pageUrl("http://127.0.0.1:8888"), "http://127.0.0.1:8888/")
})

test(
  "temporary Chrome: controls, snapshot, tabs, screenshot and isolation",
  { skip: !process.env.SMITH_TEST_CHROME },
  async (t) => {
    const server = createServer((_req, res) => {
      res.setHeader("Content-Type", "text/html")
      if (_req.url === "/manual")
        return res.end(
          `<body style="margin:0"><button style="width:100%;height:100%;" onclick="this.textContent='Clicked'">Manual</button></body>`
        )
      res.end(
        `<h1>Testing</h1><input id="q"><button onclick="document.querySelector('h1').textContent=document.querySelector('input').value;localStorage.test='done'">Apply</button><script>if(localStorage.test)document.querySelector('h1').textContent='Returning'</script>`
      )
    }).listen(0, "127.0.0.1")
    t.after(() => server.close())
    await once(server, "listening")
    const url = `http://127.0.0.1:${server.address().port}/`
    const a = await openBrowser()
    t.after(() => a.close())
    assert.match((await a.perform({ action: "open", url })).text, /Testing/)
    await a.perform({ action: "fill", selector: "#q", value: "Hello Smith" })
    assert.match(
      (await a.perform({ action: "click", text: "Apply" })).text,
      /heading "Hello Smith"/
    )
    assert.match(
      (await a.perform({ action: "open", url, new_tab: true })).text,
      /Returning/
    )
    assert.match(
      (await a.perform({ action: "switch_tab", id: "t1" })).text,
      /Hello Smith/
    )
    assert.match((await a.perform({ action: "screenshot" })).image, /^iVBOR/)
    assert.doesNotMatch(
      (await a.perform({ action: "close_tab", id: "t2" })).text,
      /t2 /
    )
    assert.match(await a.frame(), /^\/9j/)
    await a.perform({ action: "open", url: url + "manual" })
    const pointer = { action: "click", frame: "a", x: 645, y: 421 }
    await a.frame("a")
    await a.manual(pointer)
    await assert.rejects(a.manual(pointer), /Stale/)
    assert.match((await a.perform({ action: "snapshot" })).text, /Clicked/)
    await a.frame("b")
    await assert.rejects(
      a.manual({ ...pointer, frame: "b", x: 1280 }),
      /coordinates/
    )
    await a.frame("c")
    await a.perform({ action: "open", url })
    await assert.rejects(a.manual({ ...pointer, frame: "c" }), /Stale/)
    const b = await openBrowser()
    t.after(() => b.close())
    assert.match((await b.perform({ action: "open", url })).text, /Testing/)
  }
)
