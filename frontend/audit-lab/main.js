import './style.css'
import {
  evidenceStatusText,
  proofBasis,
  proofKindFor,
  publishReport,
  readLedger,
  reviewBudget,
  reviewVerdictText,
  saveEvidence,
  supplementEvidence,
} from './ledger.js'
import { captureTarget } from './measurement.js'

const TARGETS = {
  graph: () => import('./targets/graph.js'),
  compat: () => import('./targets/compat.js'),
  catalogue: () => import('./targets/catalogue.js'),
}

const captureForm = document.querySelector('#capture-form')
const evidenceSelect = document.querySelector('#evidence-select')
const reviewSelect = document.querySelector('#review-select')
const reportList = document.querySelector('#report-list')
const supplementButton = document.querySelector('#supplement')

function setStatus(id, message) {
  document.getElementById(id).textContent = message
}

function textItems(element, labels) {
  element.replaceChildren(...labels.map(label => {
    const item = document.createElement('li')
    item.textContent = label
    return item
  }))
}

function currentEvidence() {
  return readLedger().evidence.find(item => item.id === evidenceSelect.value)
}

function reflectEvidence() {
  const record = currentEvidence()
  const result = document.querySelector('#result')
  const body = document.querySelector('#resources')
  body.replaceChildren()
  result.replaceChildren()
  supplementButton.disabled = !record || record.status !== 'pending'
  if (!record) return

  const title = document.createElement('strong')
  title.textContent = `${record.registration} · ${record.label} · ${record.transferred} B · ${evidenceStatusText(record)}`
  const facts = document.createElement('ul')
  textItems(facts, record.facts)
  const proof = document.createElement('p')
  proof.className = 'proof'
  proof.textContent = `证明类型：${proofKindFor(record)}；${proofBasis(record)}`
  result.append(title, proof, facts)

  if (record.status === 'pending') {
    const warn = document.createElement('p')
    warn.className = 'pending'
    const kind = record.observationLost ? '观测缺失' : '证据不完整'
    warn.textContent = `${kind}（待核）：${record.missing.length} 条本次发出的资源没有可用时序`
      + (record.incompleteReason ? `；${record.incompleteReason}` : '')
      + `；缺：${record.missing.map(item => item.path ?? item.url).join('、')}`
    result.append(warn)
  } else if (record.zeroKind === 'warm') {
    const note = document.createElement('p')
    note.className = 'warm'
    note.textContent = '同页已经加载过这些资源，本次没有新增传输，0 B 为真实结果。'
    result.append(note)
  }

  for (const resource of [...record.resources, ...record.claims]) {
    const row = body.insertRow()
    const path = new URL(resource.url, location.href).pathname
    const values = [path, resource.initiator, resource.started, resource.ended, resource.transferred, resource.body]
    for (const value of values) row.insertCell().textContent = value
  }
  for (const request of record.missing) {
    const row = body.insertRow()
    row.className = 'missing-row'
    const values = [request.path ?? request.url, `本次发出·${request.role === 'fetch' ? '清单请求' : '模块请求'}`, request.at, '—', '缺时序', '—']
    for (const value of values) row.insertCell().textContent = value
  }
  for (const round of record.supplements ?? []) {
    const note = document.createElement('p')
    note.className = 'supplement'
    note.textContent = `补办第 ${round.round} 轮：认领 ${round.claims.length} 条`
      + (round.stillMissing.length ? `，仍缺 ${round.stillMissing.join('、')}` : '，首轮缺证已补齐')
    result.append(note)
  }
}

function loadSelections(evidenceId = evidenceSelect.value, reviewId = reviewSelect.value) {
  const state = readLedger()
  evidenceSelect.replaceChildren(...state.evidence.map(item => new Option(
    `${item.registration} · ${item.label} · ${item.transferred} B · ${evidenceStatusText(item)}`,
    item.id,
  )))
  reviewSelect.replaceChildren(...state.reviews.filter(item => item.approved).map(item => new Option(
    `${item.registration} · ${item.target} · ${item.transferred} B · ${reviewVerdictText(item)} · ${item.proofKind ?? ''}`,
    item.id,
  )))
  if (state.evidence.some(item => item.id === evidenceId)) evidenceSelect.value = evidenceId
  if (state.reviews.some(item => item.id === reviewId)) reviewSelect.value = reviewId
  reflectEvidence()
  textItems(document.querySelector('#reviews'), state.reviews.map(
    item => `${item.registration} · ${item.target} · ${item.transferred} / ${item.limit} B · ${reviewVerdictText(item)} · ${item.proofKind ?? ''} · ${item.explanation ?? ''}`,
  ))
  textItems(reportList, state.reports.map(
    item => `${item.registration} · ${item.target} · ${item.transferred} B · ${item.proofKind ?? ''} · 签发编号 ${item.id}`,
  ))
}

captureForm.addEventListener('submit', async event => {
  event.preventDefault()
  const button = captureForm.querySelector('button')
  button.disabled = true
  setStatus('capture-status', '正在采集所选入口…')
  try {
    const input = new FormData(captureForm)
    const registration = input.get('registration').trim()
    const target = input.get('target')
    if (!registration) throw new Error('登记编号不能为空')
    const record = await captureTarget(TARGETS[target], { detail: input.has('detail'), registration, target })
    const stored = saveEvidence(record)
    loadSelections(stored.id)
    setStatus('capture-status', stored.status === 'pending'
      ? `已保存，但有 ${stored.missing.length} 条资源没有可用时序，需要补办`
      : `已保存 ${stored.resources.length} 条资源请求，证据完整`)
  } catch (error) {
    setStatus('capture-status', error.message)
  } finally {
    button.disabled = false
  }
})

supplementButton.addEventListener('click', async () => {
  supplementButton.disabled = true
  setStatus('capture-status', '正在补办缺证…')
  try {
    const result = await supplementEvidence(evidenceSelect.value)
    loadSelections(result.evidence.id)
    setStatus('capture-status', result.stillMissing.length
      ? `补办认领 ${result.claimed} 条，仍缺 ${result.stillMissing.length} 条`
      : `补办成功，本次认领 ${result.claimed} 条记录，缺证已补齐，可重新复核预算`)
  } catch (error) {
    setStatus('capture-status', error.message)
  } finally {
    // 是否可补办由所选采集的状态决定，不能凭一次点击就重新点亮。
    reflectEvidence()
  }
})

document.querySelector('#review-form').addEventListener('submit', event => {
  event.preventDefault()
  try {
    const reviewed = reviewBudget(evidenceSelect.value, Number(document.querySelector('#limit').value))
    loadSelections(reviewed.evidenceId, reviewed.id)
    if (reviewed.verdict === 'pending') {
      setStatus('review-status', `待核：${reviewed.explanation}`)
    } else {
      setStatus('review-status', reviewed.approved ? '预算复核通过' : '超过传输上限')
    }
  } catch (error) {
    setStatus('review-status', error.message)
  }
})

document.querySelector('#publish-form').addEventListener('submit', event => {
  event.preventDefault()
  try {
    publishReport(reviewSelect.value)
    loadSelections()
    setStatus('publish-status', '已签发审计报告')
  } catch (error) {
    setStatus('publish-status', error.message)
  }
})

evidenceSelect.addEventListener('change', reflectEvidence)
loadSelections()
