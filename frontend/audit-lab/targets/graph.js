import { noteModuleLoad } from '../timing.js'

export const entryURL = import.meta.url

// 模块真正被求值才算本次发出了这个请求；热过的模块不会再次求值。
noteModuleLoad(import.meta.url, '依赖图谱')

export async function inspect(detail) {
  const shared = await import('./placement.js')
  const facts = [`入口模块 ${shared.entryNames.graph}`, '发现共享依赖：资源归属判断']
  if (detail) {
    const { graphEdges } = await import('./graph-details.js')
    facts.push(...await graphEdges())
  }
  return { label: '依赖图谱', facts }
}
