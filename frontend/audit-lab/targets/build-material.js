import { noteModuleLoad } from '../timing.js'

noteModuleLoad(import.meta.url, '构建清单')

export async function readBuildManifest() {
  const response = await fetch(`${import.meta.env.BASE_URL}audit-build-manifest.json`, { cache: 'no-cache' })
  if (!response.ok) throw new Error('未找到生产构建清单，请从生产预览进入')
  return response.json()
}
