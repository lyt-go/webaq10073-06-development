import { noteModuleLoad } from '../timing.js'
import { readBuildManifest } from './build-material.js'

export const entryURL = import.meta.url

noteModuleLoad(import.meta.url, '资源目录')

export async function inspect(detail) {
  const { entryNames } = await import('./placement.js')
  const facts = [`资源入口 ${entryNames.catalogue}`]
  if (detail) {
    const manifest = await readBuildManifest()
    const artifacts = new Set(Object.values(manifest).flatMap(entry => [entry.file, ...(entry.css ?? []), ...(entry.assets ?? [])]))
    facts.push(`构建清单记录 ${artifacts.size} 份发布资源`, ...Array.from(artifacts).slice(0, 4))
  }
  return { label: '资源目录', facts }
}
