import { noteModuleLoad } from '../timing.js'

export const entryURL = import.meta.url

noteModuleLoad(import.meta.url, '补丁验证')

export async function inspect(detail) {
  const codes = ['兼容', '路径', '通过']
  const join = typeof Intl.ListFormat === 'function'
    ? list => new Intl.ListFormat('zh-CN', { type: 'conjunction' }).format(list)
    : (await import('./compat-patch.js')).joinList
  const facts = [join(codes)]
  if (detail) {
    const shared = await import('./placement.js')
    facts.push(`兼容渠道对应 ${shared.entryNames.compat}`)
  }
  return { label: '补丁验证', facts }
}
