// Runs in WKContentWorld.defaultClient, never in the page world.
(() => {
  const root = document.getElementById('screen')
  const send = event => window.webkit.messageHandlers.pty.postMessage(event)
  const dark = matchMedia('(prefers-color-scheme: dark)')
  function theme() {
    return dark.matches
      ? { background: '#000000', foreground: '#eeeeee', cursor: '#dddddd' }
      : { background: '#ffffff', foreground: '#111111', cursor: '#333333',
          black: '#242424', white: '#666666', brightWhite: '#555555',
          green: '#197235', yellow: '#825900', cyan: '#007374', blue: '#144abb' }
  }
  const term = new Terminal({
    theme: theme(), fontFamily: 'Menlo, monospace', fontSize: 12, lineHeight: 1.2,
    scrollback: 5000, cursorBlink: true, allowProposedApi: false,
    linkHandler: { activate() {} }
  })
  dark.onchange = () => { term.options.theme = theme() }
  const fit = new FitAddon.FitAddon()
  term.loadAddon(fit)
  term.open(root)
  term.textarea.autocapitalize = 'off'
  term.textarea.autocomplete = 'off'
  term.textarea.setAttribute('autocorrect', 'off')
  term.textarea.spellcheck = false
  root.addEventListener('click', () => term.focus())
  term.textarea.addEventListener('focus', () => send({ type: 'focus' }))
  let replaying = 0
  term.onData(data => {
    if (!replaying || !data.startsWith('\x1b')) send({ type: 'input', data })
  })
  function resize() {
    if (!root.clientWidth || !root.clientHeight) return
    fit.fit()
    send({ type: 'resize', cols: term.cols, rows: term.rows })
  }
  new ResizeObserver(resize).observe(root)
  resize()
  window.pty = {
    focus: () => term.focus(),
    write(data, replay) {
      if (replay) replaying++
      term.write(data, () => { if (replay) replaying-- })
    },
    reset() {
      term.reset()
      term.writeln('Output gap. Showing retained output.')
    },
    copy() {
      if (term.hasSelection()) return term.getSelection()
      const b = term.buffer.active
      let text = ''
      for (let i = 0; i < b.length; i++) {
        const line = b.getLine(i)
        if (i && !line.isWrapped) text += '\n'
        text += line.translateToString(!b.getLine(i + 1)?.isWrapped)
      }
      return text.trimEnd()
    }
  }
})()
