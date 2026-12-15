import { ensureEpubs, receiveEpub, removeExport } from './offline-books.js'

const number = value => value.toLocaleString('en-US')
function size(bytes, unit = bytes >= 1e6 ? 'MB' : 'KB') {
  return (bytes / (unit === 'MB' ? 1e6 : 1e3)).toFixed(1) + ' ' + unit
}

// One polling loop for the whole page. Finished, removed and failed rows need
// no polling. Resume immediately after switching tabs or reconnecting.
export function displayExports(list, books, signal, onEmpty) {
  let timer, checking = false
  const entries = books.map(book => createRow(book, list, signal, check, () => {
    const remaining = list.childElementCount
    if (remaining) document.querySelector('#count').textContent = remaining
    else onEmpty()
  }))

  async function check() {
    clearTimeout(timer)
    if (checking || signal.aborted || document.hidden) return
    checking = true
    const pending = entries.filter(row => row.next <= Date.now())
    for (let i = 0; i < pending.length && !signal.aborted; i += 40) {
      const batch = pending.slice(i, i + 40)
      try {
        const states = await ensureEpubs(batch.map(row => row.slug), {signal, retry:batch.some(row => row.retry)})
        if (signal.aborted) return
        for (const row of batch) row.show(states.find(state => state.slug === row.slug))
      } catch (error) {
        if (signal.aborted) return
        for (const row of batch) row.show({phase:'failed', message:error.message === 'Sign in to Inkrail.'
          ? error.message : 'Couldn’t check export.'})
      }
    }
    checking = false
    const next = Math.min(...entries.map(row => row.next))
    if (Number.isFinite(next) && !signal.aborted && !document.hidden)
      timer = setTimeout(check, Math.max(0, next - Date.now()))
  }
  function resume() {
    clearTimeout(timer)
    if (document.hidden) return
    for (const row of entries) if (!row.busy) row.next = 0
    check()
  }
  signal.addEventListener('abort', () => clearTimeout(timer), {once:true})
  document.addEventListener('visibilitychange', resume, {signal})
  window.addEventListener('online', resume, {signal})
  check()
}

function createRow(book, list, signal, check, onRemove) {
  const node = document.querySelector('#export-row').content.firstElementChild.cloneNode(true)
  const detail = node.querySelector('small'), action = node.querySelector('.export-action')
  const meter = node.querySelector('[role=progressbar]'), remove = node.querySelector('button')
  const path = '/novels/' + encodeURIComponent(book.slug)
  const item = { slug:book.slug, next:0, retry:false, busy:false, show }
  const transfer = new AbortController()
  let blobUrl, expiry
  node.querySelector('.export-title').href = path
  node.querySelector('strong').textContent = book.title
  remove.setAttribute('aria-label', 'Remove ' + book.title + ' from exports')
  remove.onclick = () => {
    const dialog = document.querySelector('#remove-export')
    dialog.querySelector('strong').textContent = book.title
    dialog.querySelector('.danger').onclick = () => {
      dialog.close()
      try { removeExport(book.slug) }
      catch {
        document.querySelector('#status').textContent = 'Allow site storage to edit this list.'
        return
      }
      dispose()
      node.remove()
      onRemove()
    }
    dialog.showModal()
  }
  signal.addEventListener('abort', dispose, {once:true})
  list.append(node)
  return item

  function dispose() {
    item.busy = true
    item.next = Infinity
    transfer.abort()
    clearTimeout(expiry)
    if (blobUrl) URL.revokeObjectURL(blobUrl)
  }
  function button(label, icon, accessible, href, click) {
    action.classList.remove('loading')
    action.querySelector('span').textContent = label
    action.querySelector('use').setAttribute('href', '#' + icon)
    action.setAttribute('aria-label', accessible + ' ' + book.title)
    action.removeAttribute('download')
    if (href) action.href = href
    else action.removeAttribute('href')
    action.onclick = click || null
  }
  function progress(label, text, done, total) {
    const ratio = total ? Math.min(1, done / total) : 0
    const percent = Math.floor(ratio * 100)
    detail.textContent = text
    if (node.dataset.phase === 'building') {
      const unit = document.createElement('span')
      unit.textContent = ' chapters'
      detail.append(unit)
    }
    meter.hidden = false
    meter.setAttribute('aria-label', label + ' ' + book.title)
    if (total) meter.setAttribute('aria-valuenow', percent)
    else meter.removeAttribute('aria-valuenow')
    meter.setAttribute('aria-valuetext', detail.textContent)
    meter.firstElementChild.style.transform = 'scaleX(' + (node.dataset.phase === 'finishing' ? 1 : ratio) + ')'
    button(total ? percent + '%' : label, 'retry', label)
  }
  function show(state) {
    if (item.busy) return
    item.next = Infinity
    item.retry = false
    const {phase, done, total, bytes, downloading, message} = state || {phase:'failed'}
    node.dataset.phase = phase
    detail.className = ''
    if (!['building','queued','finishing'].includes(phase)) meter.hidden = true
    if (phase === 'ready') {
      detail.textContent = number(total) + (total === 1 ? ' chapter' : ' chapters') + ' · ' + size(bytes)
      button('Download', 'download', 'Download EPUB for', '/api' + path + '/epub', event => download(event, state))
      action.download = book.slug + '.epub'
    } else if (phase === 'incomplete') {
      detail.textContent = total ? number(done) + ' of ' + number(total) + ' downloaded' : 'No chapters downloaded'
      button('Chapters', 'next', 'Finish downloading', path + '#chapters')
      if (downloading) item.next = Date.now() + 3000
    } else if (phase === 'missing') {
      detail.textContent = 'Novel no longer in library'
      button('Library', 'library', 'Open library for', '/library')
    } else if (phase === 'failed') {
      detail.textContent = message || 'Couldn’t check export.'
      button('Retry', 'retry', 'Retry export for', location.href, event => {
        event.preventDefault()
        show({phase:'queued'})
        item.next = 0
        item.retry = true
        check()
      })
    } else {
      item.next = Date.now() + (phase === 'queued' ? 800 : 320)
      if (phase === 'building') progress('Building EPUB', 'Building · ' + number(done) + ' / ' + number(total), done, total)
      else if (phase === 'queued') progress('Queued', 'Waiting to build EPUB…')
      else progress('Finishing', 'Finishing EPUB…')
    }
  }
  async function download(event, state) {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !URL.createObjectURL) return
    event.preventDefault()
    const url = action.href
    item.busy = true
    node.dataset.phase = 'receiving'
    const unit = state.bytes >= 1e6 ? 'MB' : 'KB'
    const update = (done, total = state.bytes) => {
      total ||= state.bytes
      progress('Downloading', 'Receiving · ' + (done / (unit === 'MB' ? 1e6 : 1e3)).toFixed(1) + ' / ' + size(total, unit), done, total)
    }
    update(0)
    try {
      const file = await receiveEpub(url, transfer.signal, update)
      if (transfer.signal.aborted) return
      blobUrl = URL.createObjectURL(file)
      node.dataset.phase = 'received'
      meter.hidden = true
      detail.textContent = 'No prompt? Tap Save file.'
      button('Save file', 'download', 'Save EPUB for', blobUrl)
      action.download = book.slug + '.epub'
      // The visible link stays usable if Safari declines a synthetic click.
      action.click()
      expiry = setTimeout(() => {
        URL.revokeObjectURL(blobUrl)
        blobUrl = undefined
        item.busy = false
        show(state)
      }, 120000)
    } catch {
      if (transfer.signal.aborted) return
      item.busy = false
      show({phase:'failed', message:'Download interrupted.'})
    }
  }
}
