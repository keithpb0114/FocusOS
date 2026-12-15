import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { expect, it } from 'vitest'

it('工作流不依赖 UI、状态管理或宿主；UI 不直接引入 Tauri', () => {
  for (const layer of ['workflows', 'ui']) {
    const root = join('src', layer)
    for (const file of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
      if (!/\.[jt]sx?$/.test(file)) continue
      const path = join(root, file)
      const imports = ts.preProcessFile(readFileSync(path, 'utf8'), true, true).importedFiles
      for (const { fileName } of imports) {
        expect(fileName, path).not.toMatch(/^@tauri-apps\//)
        if (layer === 'workflows') {
          expect(fileName, path).not.toMatch(/^(react(-dom)?|zustand)(\/|$)|(^|\/)(ui|orchestrator)(\/|$)/)
        }
      }
    }
  }
})
