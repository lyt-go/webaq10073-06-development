import { noteModuleLoad } from '../timing.js'

noteModuleLoad(import.meta.url, '共享依赖')

export const entryNames = { graph: '发布构建图谱', compat: '兼容交付渠道', catalogue: '产物资源目录' }
