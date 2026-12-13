/** Mobile app pages scroll inside the shell. Readers and desktop pages scroll the window. */
export function pageScroller(): Window | HTMLElement {
  const main = document.querySelector<HTMLElement>('.room-framed > main')
  return main && getComputedStyle(main).overflowY === 'auto' ? main : window
}
export function pageScrollTop() {
  const target = pageScroller()
  return target instanceof HTMLElement ? target.scrollTop : window.scrollY
}
