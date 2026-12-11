import { currentSession, entriesInWindow, entryKey, pathOf, samePath, sumTransferred } from './timing.js'

const KEY = 'bundle-audit-desk:browser-evidence-v1'

function loadState() {
  const stored = localStorage.getItem(KEY)
  if (!stored) return { evidence: [], reviews: [], reports: [] }
  try {
    const parsed = JSON.parse(stored)
    return {
      evidence: Array.isArray(parsed.evidence) ? parsed.evidence : [],
      reviews: Array.isArray(parsed.reviews) ? parsed.reviews : [],
      reports: Array.isArray(parsed.reports) ? parsed.reports : [],
    }
  } catch {
    return { evidence: [], reviews: [], reports: [] }
  }
}

function requestPath(request) {
  return request.path ?? pathOf(request.url)
}

function isCovered(request, entries) {
  // 清单等 fetch 请求按完整地址核对：晚到的同路径响应如果是另一次取得的，不算本次的资源。
  if (request.role === 'fetch') {
    return entries.some(entry => entry.initiator === 'fetch' && (entry.path ?? pathOf(entry.url)) === requestPath(request))
  }
  return entries.some(entry => samePath(entry.url ?? entry.path, request.url ?? request.path))
}

// 本次取证实际发出的请求里，没有被保存的时序记录覆盖的那些。
export function missingRequests(evidence) {
  const issued = Array.isArray(evidence.issued) ? evidence.issued : []
  if (!issued.length) return Array.isArray(evidence.missing) ? evidence.missing : []
  const entries = [...(evidence.resources ?? []), ...(evidence.claims ?? [])]
  return issued.filter(request => !isCovered(request, entries))
}

export function evidenceTransferred(evidence) {
  const entries = [...(evidence.resources ?? []), ...(evidence.claims ?? [])]
  if (entries.length) return sumTransferred(entries)
  return Number(evidence.transferred) || 0
}

function normalizeEvidence(row) {
  const resources = Array.isArray(row.resources) ? row.resources : []
  const claims = Array.isArray(row.claims) ? row.claims : []
  const supplements = Array.isArray(row.supplements) ? row.supplements : []
  const evidence = { ...row, resources, claims, supplements }
  const missing = missingRequests(evidence)
  const issued = Array.isArray(row.issued) ? row.issued : []
  // 可用时序本来就一条都没收到、而本次确实发过请求：这是观测缺失，不是真实零传输。
  const observationLost = missing.length > 0 && resources.length === 0 && claims.length === 0 && issued.length > 0
  // 早期采集没有保存「本次发出」的清单，无法核对是否收齐：只能待核，不能当作 0 B 通过。
  const unverifiable = !Array.isArray(row.issued) && row.status === undefined
  return {
    ...evidence,
    missing,
    status: missing.length || unverifiable ? 'pending' : 'complete',
    observationLost,
    unverifiable,
    issuedCount: issued.length,
    collectedCount: resources.length + claims.length,
    transferred: evidenceTransferred(evidence),
  }
}

export function readLedger() {
  const state = loadState()
  return {
    evidence: state.evidence.map(normalizeEvidence),
    reviews: state.reviews,
    reports: state.reports,
  }
}

function writeState(state) {
  localStorage.setItem(KEY, JSON.stringify(state))
}

function append(kind, row) {
  const state = loadState()
  state[kind].push(row)
  writeState(state)
  return row
}

function replaceEvidence(id, next) {
  const state = loadState()
  const index = state.evidence.findIndex(record => record.id === id)
  if (index < 0) throw new Error('该浏览器采集记录已不可用')
  state.evidence[index] = next
  writeState(state)
  return normalizeEvidence(next)
}

export function evidenceStatusText(evidence) {
  if (evidence.status === 'pending') {
    if (evidence.unverifiable) return '待核·无法核对'
    return evidence.observationLost ? '待核·观测缺失' : '待核·证据不完整'
  }
  if (evidence.zeroKind === 'warm') return '完整·同页已加载的零传输'
  return '完整'
}

// 预算经办需要区分：这次补齐的是首轮缺证，还是一次另行取得完整证据的重测。
export function proofKindFor(evidence) {
  const supplemented = (evidence.supplements ?? []).length > 0
  const parts = []
  parts.push(evidence.followsUp ? '另行重测' : '首轮取证')
  if (supplemented) parts.push(evidence.followsUp ? '补办补齐重测缺证' : '补办补齐首轮缺证')
  else parts.push(evidence.followsUp ? '另行取得完整证据' : '证据完整')
  if (evidence.zeroKind === 'warm') parts.push('同页暖开·真实零传输')
  return parts.join('·')
}

export function proofBasis(evidence) {
  const rounds = evidence.supplements ?? []
  if (rounds.length) {
    const claimed = rounds.reduce((total, round) => total + (round.claims?.length ?? 0), 0)
    const which = evidence.followsUp ? '重测缺证' : '首轮缺证'
    return `补齐${which} ${claimed} 条，共 ${rounds.length} 轮补办`
  }
  if (evidence.followsUp) return `另行取得的完整证据，替代原缺证采集 ${evidence.followsUp}`
  if (evidence.zeroKind === 'warm') return '同页已经加载，本次没有新增传输，零传输为真实结果'
  return '首轮取证完整，没有缺证'
}

export function saveEvidence(record) {
  const state = loadState()
  // 同一登记编号下、仍待补证的那份采集。只有这次另行取得的证据本身完整时，
  // 才记下它替代哪一笔；仍然缺证的另一笔不算替代，也不会拿晚到的传输替前一笔计费。
  const complete = record.status !== 'pending'
  const earlier = complete
    ? state.evidence
      .filter(item => item.registration === record.registration && normalizeEvidence(item).status === 'pending')
      .at(-1)
    : null
  return append('evidence', {
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    claims: [],
    supplements: [],
    followsUp: earlier?.id ?? null,
    ...record,
  })
}

function existingEntries(evidence) {
  return [...(evidence.resources ?? []), ...(evidence.claims ?? [])]
}

export function claimableLateEntries(evidence, missing) {
  const observation = evidence.observation ?? {}
  const start = Number(observation.start)
  const end = Number(observation.end)
  if (!Number.isFinite(start) || !Number.isFinite(end)) return []
  // 只认同一次页面会话里的旁路记录：刷新后的时序重心已重置，不能跨会话认领。
  if (observation.session && observation.session !== currentSession()) return []
  const known = new Set(existingEntries(evidence).map(entryKey))
  // 只认原取证窗口内释放的时序记录，绝不把同页其他采集（例如另一笔暖开）的传输算进来。
  const pool = entriesInWindow(start, end)
  const claimed = []
  const used = new Set(known)
  for (const request of missing) {
    // 只认原取证窗口里、同一请求路径、同一发起方式的记录。
    const hit = pool.find(entry => !used.has(entryKey(entry))
      && samePath(entry.url, request.url ?? request.path)
      && (request.role !== 'fetch' || entry.initiator === 'fetch'))
    if (!hit) continue
    used.add(entryKey(hit))
    claimed.push(claimEntryFrom(hit, request, '浏览器释放的时序记录'))
  }
  return claimed
}

function claimEntryFrom(entry, request, method) {
  return {
    url: entry.url,
    path: entry.path ?? pathOf(entry.url),
    initiator: entry.initiator,
    method,
    started: entry.started,
    ended: entry.ended,
    transferred: entry.transferred || 0,
    body: entry.body || 0,
    role: request.role ?? 'resource',
  }
}

// 补办发起后，原清单请求可能才返回；等它一小会儿再认领，拿到记录才算数。
async function waitForLateClaims(evidence, missing, timeout) {
  const deadline = performance.now() + timeout
  let claims = claimableLateEntries(evidence, missing)
  let remaining = missing.filter(request => !isCovered(request, claims))
  while (remaining.length && performance.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 60))
    claims = claimableLateEntries(evidence, missing)
    remaining = missing.filter(request => !isCovered(request, claims))
  }
  return claims
}

// 补办：只用于首轮缺证的采集，把浏览器后来释放的时序记录认领回这份证明。
// 没有缺证的采集（包括同页暖开的真实零传输）不允许补办，晚到的传输不会被记到它头上。
export async function supplementEvidence(evidenceId) {
  const evidence = readLedger().evidence.find(record => record.id === evidenceId)
  if (!evidence) throw new Error('请先选择一条浏览器采集记录')
  const missing = missingRequests(evidence)
  if (!missing.length) throw new Error('该采集没有缺证，不能补办')
  // 只补缺证：已经签发报告的采集不再改动，避免改写已发布的报告。
  const state = readLedger()
  if (state.reports.some(report => report.evidenceId === evidenceId)) {
    throw new Error('该采集已经签发审计报告，不能补办改写')
  }
  const approvedReview = state.reviews.find(review => review.evidenceId === evidenceId && review.approved)
  if (approvedReview) {
    throw new Error('该采集已经有可签发的预算复核，不能再补办改变它的字节')
  }

  // 补办发起后，浏览器可能才把本次窗口里迟到的记录（例如清单响应）释放出来，
  // 给它一个短暂的等待窗口再认领；仍然缺的不硬凑。
  const claims = await waitForLateClaims(evidence, missing, 600)
  const remaining = missing.filter(request => !isCovered(request, claims))
  const previousClaims = Array.isArray(evidence.claims) ? evidence.claims : []
  const resources = Array.isArray(evidence.resources) ? evidence.resources : []
  const supplements = Array.isArray(evidence.supplements) ? evidence.supplements : []
  const round = {
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    round: supplements.length + 1,
    claims,
    stillMissing: remaining.map(request => requestPath(request)),
  }
  const next = {
    ...evidence,
    resources,
    claims: [...previousClaims, ...claims],
    supplements: [...supplements, round],
    missing: remaining,
    status: remaining.length ? 'pending' : 'complete',
    completedAt: remaining.length ? evidence.completedAt : new Date().toISOString(),
  }
  next.transferred = evidenceTransferred(next)
  return { evidence: replaceEvidence(evidence.id, next), claimed: claims.length, stillMissing: remaining }
}

export function reviewBudget(evidenceId, limit) {
  const state = readLedger()
  const evidence = state.evidence.find(record => record.id === evidenceId)
  if (!evidence) throw new Error('请先选择一条浏览器采集记录')
  if (!Number.isSafeInteger(limit) || limit < 0) throw new Error('请输入非负整数字节上限')

  const missing = missingRequests(evidence)
  const transferred = evidenceTransferred(evidence)
  if (evidence.unverifiable) {
    return append('reviews', {
      id: crypto.randomUUID(),
      evidenceId,
      registration: evidence.registration,
      target: evidence.target,
      limit,
      transferred,
      approved: false,
      verdict: 'pending',
      proofKind: proofKindFor(evidence),
      missing: [],
      observation: 'unverifiable',
      explanation: '该采集没有保存本次发出的资源清单，无法核对是否收齐，不能用 0 B 通过预算',
    })
  }
  // 同页暖开：本次没有发出新请求，保存下来的记录确实覆盖了本次要收的资源。
  const warmZero = missing.length === 0 && transferred === 0 && (evidence.issued ?? []).length === 0
  const observationLost = missing.length > 0 && transferred === 0
  const proofKind = proofKindFor(evidence)

  if (missing.length) {
    return append('reviews', {
      id: crypto.randomUUID(),
      evidenceId,
      registration: evidence.registration,
      target: evidence.target,
      limit,
      transferred,
      approved: false,
      verdict: 'pending',
      proofKind,
      missing: missing.map(request => requestPath(request)),
      observation: observationLost ? 'lost' : 'short',
      explanation: observationLost
        ? `观测缺失：本次发出的 ${missing.length} 条资源一条时序都没收到，不能用 0 B 通过预算，交回补办`
        : `浏览器证据不完整：本次发出的 ${missing.length} 条资源没有可用时序记录，交回补办`,
    })
  }

  // 补办成功后，这份证明只产生一笔可签发的复核；此前的待核结果不占用这个名额。
  if (state.reviews.some(review => review.evidenceId === evidenceId && review.approved)) {
    throw new Error('该采集已经有可签发的预算复核，不能重复产生')
  }
  if (state.reports.some(report => report.evidenceId === evidenceId)) {
    throw new Error('该采集已经签发过审计报告，不能再复核出新的签发依据')
  }

  const approved = transferred <= limit
  return append('reviews', {
    id: crypto.randomUUID(),
    evidenceId,
    registration: evidence.registration,
    target: evidence.target,
    limit,
    transferred,
    approved,
    verdict: approved ? 'approved' : 'over',
    // 只有在首轮完整取证且本次没有发出新请求时，零传输才是可采信的真实结果。
    zeroKind: warmZero ? 'warm' : null,
    proofKind,
    missing: [],
    observation: warmZero ? 'warm-zero' : 'complete',
    explanation: proofBasis(evidence),
    // 补办补齐后，复核要说明这次补的是首轮缺证，而不是另行取得的完整证据。
    supplemented: (evidence.supplements ?? []).length > 0,
  })
}

export function reviewVerdictText(review) {
  if (review.verdict === 'pending' || (!review.approved && Array.isArray(review.missing) && review.missing.length)) {
    return '待核·交回补办'
  }
  return review.approved ? '通过' : '超限'
}

export function publishReport(reviewId) {
  const state = readLedger()
  const review = state.reviews.find(record => record.id === reviewId)
  if (!review || review.verdict === 'pending' || !review.approved) {
    throw new Error('只能使用已通过的预算复核签发')
  }
  const evidence = state.evidence.find(record => record.id === review.evidenceId)
  if (!evidence) throw new Error('该复核的浏览器采集记录已不可用')
  if (missingRequests(evidence).length) throw new Error('浏览器证据不完整，不能签发审计报告')
  if (state.reports.some(report => report.reviewId === reviewId)) {
    throw new Error('该预算复核已经签发过审计报告')
  }
  if (state.reports.some(report => report.evidenceId === evidence.id)) {
    throw new Error('该采集已经签发过审计报告，不能改写')
  }
  return append('reports', {
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    reviewId,
    evidenceId: evidence.id,
    registration: evidence.registration,
    target: evidence.target,
    transferred: review.transferred,
    proofKind: review.proofKind ?? proofKindFor(evidence),
    buildEntry: evidence.buildEntry,
  })
}
