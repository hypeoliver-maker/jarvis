JSON.stringify([...document.querySelectorAll('[role=dialog][aria-label=Settings] input, [role=dialog][aria-label=Settings] select, [role=dialog][aria-label=Settings] button, [role=dialog][aria-label=Settings] textarea')].map((e) => {
  const r = e.getBoundingClientRect()
  const cx = r.x + r.width / 2
  const cy = r.y + r.height / 2
  const top = document.elementFromPoint(cx, cy)
  const ok = top === e || e.contains(top) || !!(top && top.closest('label') && top.closest('label').contains(e))
  const label = (e.getAttribute('aria-label') || e.innerText || e.value || e.placeholder || '').toString().trim().slice(0, 22)
  return { el: e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + ' "' + label + '"', y: Math.round(cy), ok, coveredBy: ok || !top ? null : top.tagName.toLowerCase() + '.' + (top.getAttribute('class') || '').slice(0, 40), disabled: e.disabled }
}))
