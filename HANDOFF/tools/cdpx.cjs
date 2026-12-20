// Diagnostic only. Usage: node cdpx.cjs eval "<expression>"  |  click X Y  |  key <key> <code> <vk>  |  type "text"  |  shot <file>
// Talks to the app's own page through the remote debugging port 9333 (real input events, so hit-testing and focus behave for real).
const fs = require('fs')
const [cmd, ...args] = process.argv.slice(2)
;(async () => {
  const list = await (await fetch('http://127.0.0.1:9333/json')).json()
  const ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl)
  let id = 0
  const send = (method, params = {}) => new Promise((res) => { const my = ++id; const on = (m) => { const d = JSON.parse(m.data); if (d.id === my) { ws.removeEventListener('message', on); res(d) } }; ws.addEventListener('message', on); ws.send(JSON.stringify({ id: my, method, params })) })
  await new Promise((r) => (ws.onopen = r))
  if (cmd === 'eval' || cmd === 'evalfile') {
    const expression = cmd === 'evalfile' ? fs.readFileSync(args[0], 'utf8') : args[0]
    const d = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    console.log(typeof d.result?.result?.value === 'string' ? d.result.result.value : JSON.stringify(d.result?.result?.value ?? d.result ?? d.error))
  } else if (cmd === 'click') {
    const [x, y] = args.map(Number)
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
    console.log('clicked', x, y)
  } else if (cmd === 'type') {
    await send('Input.insertText', { text: args[0] })
    console.log('typed')
  } else if (cmd === 'enter') {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
    console.log('enter')
  } else if (cmd === 'key') {
    const [key, code, vk] = args
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: Number(vk) })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: Number(vk) })
    console.log('key', key)
  } else if (cmd === 'shot') {
    const d = await send('Page.captureScreenshot', { format: 'png' })
    fs.writeFileSync(args[0], Buffer.from(d.result.data, 'base64'))
    console.log('saved')
  }
  ws.close()
  process.exit(0)
})()
setTimeout(() => { console.log('timeout'); process.exit(1) }, 15000)
