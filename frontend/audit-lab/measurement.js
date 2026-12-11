import {
  beginObservation,
  bufferEntries,
  endObservation,
  issuedRequests,
  samePath,
  sumTransferred,
} from './timing.js'

function assess(observation, entries) {
  const issued = issuedRequests(observation)
  const missing = issued.filter(request => !entries.some(entry => samePath(entry.url, request.url)))
  const transferred = sumTransferred(entries)
  const pending = missing.length > 0
  return {
    issued,
    missing,
    entries,
    transferred,
    status: pending ? 'pending' : 'complete',
    // 同页已经加载后的采集：本次没有发出任何新请求，0 B 是真实结果而不是观测缺失。
    // 只有确实没有发出新请求时才是「暖开」；本次发过请求却只收到 0 B，按证据不完整处理。
    zeroKind: !pending && issued.length === 0 ? 'warm' : null,
    incompleteReason: pending
      ? observation.overflows > 0
        ? '时序缓冲区已满，浏览器丢弃了本次部分资源记录'
        : '本次发出的资源未能全部在可用时序中找到'
      : null,
    observation: {
      start: observation.start,
      end: observation.end,
      overflows: observation.overflows,
      overflowTimes: observation.overflowTimes,
    },
  }
}

export async function captureTarget(load, { detail, registration, target }) {
  const session = beginObservation()
  const feature = await load()
  const result = await feature.inspect(detail)
  // 只取本次操作窗口内的时序快照；缓冲区满时这里会少于实际发出的请求。
  const observation = endObservation(session)
  const entries = bufferEntries()
    .filter(entry => entry.started >= observation.start - 0.5 && entry.started <= observation.end + 0.5)
  const checked = assess(observation, entries)
  return {
    registration,
    target,
    detail,
    label: result.label,
    facts: result.facts,
    buildEntry: feature.entryURL,
    transferred: checked.transferred,
    resources: checked.entries,
    issued: checked.issued,
    missing: checked.missing,
    status: checked.status,
    zeroKind: checked.zeroKind,
    incompleteReason: checked.incompleteReason,
    observation: checked.observation,
  }
}
