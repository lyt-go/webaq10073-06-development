// 浏览器资源时序采集。
//
// 证据里的「可用时序」以 performance.getEntriesByType('resource') 的实际快照为准：
// 时序缓冲区满了以后，浏览器会丢弃后续记录，快照可能少于本次真正发出的请求。
// 另外用 PerformanceObserver 留一份旁路记录（浏览器随观察器释放的时序记录），
// 只供补办时按原取证的窗口认领，不能拿来冒充首轮已经收齐的证据。

const sessionId = typeof crypto?.randomUUID === 'function' ? crypto.randomUUID() : String(Date.now())
const shadow = []
const shadowKeys = new Set()
const moduleLoads = []
const fetchLog = []
const overflowAt = []

function round(value) {
  return Math.round(value * 10) / 10
}

export function pathOf(url) {
  try {
    return new URL(url, location.href).pathname
  } catch {
    return String(url)
  }
}

export function samePath(left, right) {
  return pathOf(left) === pathOf(right)
}

export function entryKey(entry) {
  return `${entry.url}|${entry.started}|${entry.ended}|${entry.transferred}`
}

export function normalizeEntry(entry) {
  return {
    url: entry.name,
    path: pathOf(entry.name),
    initiator: entry.initiatorType,
    started: round(entry.startTime),
    ended: round(entry.responseEnd),
    transferred: entry.transferSize || 0,
    body: entry.encodedBodySize || 0,
    decoded: entry.decodedBodySize || 0,
    duration: round(entry.duration),
  }
}

function remember(entry) {
  const record = normalizeEntry(entry)
  if (shadowKeys.has(entryKey(record))) return
  shadowKeys.add(entryKey(record))
  shadow.push(record)
}

if (typeof PerformanceObserver === 'function') {
  try {
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) remember(entry)
    }).observe({ type: 'resource', buffered: true })
  } catch {
    // 浏览器不支持 resource 观察时，只能用缓冲区快照。
  }
}

if (typeof performance.addEventListener === 'function') {
  performance.addEventListener('resourcetimingbufferfull', () => {
    overflowAt.push(performance.now())
  })
}

// 模块脚本只在页面里求值一次：记录求值时刻，就记下了这次取证真正发出的模块请求。
// 已经热过的模块不会再次求值，因而不会凭空产生传输。
export function noteModuleLoad(url, label) {
  // data:/blob: 模块随主模块内联求值，不产生网络传输，不计入本次发出的资源。
  if (!/^https?:/i.test(new URL(url, location.href).href)) return
  if (moduleLoads.some(item => item.url === url)) return
  moduleLoads.push({ url, path: pathOf(url), label, at: performance.now() })
}

const nativeFetch = typeof window.fetch === 'function' ? window.fetch.bind(window) : null
if (nativeFetch) {
  window.fetch = async function trackedFetch(input, init) {
    const url = typeof input === 'string' ? input : input.url
    const record = {
      url,
      path: pathOf(url),
      started: performance.now(),
      ended: null,
      ok: null,
      status: null,
      error: null,
    }
    fetchLog.push(record)
    try {
      const response = await nativeFetch(input, init)
      record.ended = performance.now()
      record.ok = response.ok
      record.status = response.status
      return response
    } catch (error) {
      record.ended = performance.now()
      record.error = String(error)
      throw error
    }
  }
}

export function beginObservation() {
  return {
    session: sessionId,
    start: performance.now(),
    moduleIndex: moduleLoads.length,
    fetchIndex: fetchLog.length,
    overflowIndex: overflowAt.length,
  }
}

export function endObservation(session) {
  const end = performance.now()
  return {
    session: session.session,
    start: session.start,
    end,
    modules: moduleLoads.slice(session.moduleIndex).map(item => ({ ...item })),
    fetches: fetchLog.slice(session.fetchIndex).map(item => ({ ...item })),
    overflows: overflowAt.length - session.overflowIndex,
    overflowTimes: overflowAt.slice(session.overflowIndex),
  }
}

// 本次取证实际发出的资源请求（模块求值 + fetch）。同一条请求只记一次。
export function issuedRequests(observation) {
  const issued = []
  const seen = new Set()
  for (const item of observation.modules) {
    if (!/^https?:/i.test(item.url)) continue
    const key = `module:${item.path}`
    if (seen.has(key)) continue
    seen.add(key)
    issued.push({ path: item.path, url: item.url, role: 'module', at: round(item.at) })
  }
  for (const item of observation.fetches) {
    const key = `fetch:${item.path}`
    if (seen.has(key)) continue
    seen.add(key)
    issued.push({
      path: item.path,
      url: item.url,
      role: 'fetch',
      at: round(item.started),
      ok: item.ok,
      status: item.status,
      error: item.error,
    })
  }
  return issued
}

export function bufferEntries() {
  return performance.getEntriesByType('resource').map(normalizeEntry)
}

export function currentSession() {
  return sessionId
}

export function entriesInWindow(start, end, tolerance = 2) {
  const lower = start - tolerance
  const upper = end + tolerance
  return shadow
    .filter(entry => entry.started >= lower && entry.started <= upper)
    .map(entry => ({ ...entry }))
}

export function sumTransferred(entries) {
  return entries.reduce((total, entry) => total + (entry.transferred || 0), 0)
}
