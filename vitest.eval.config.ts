import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['evals/**/*.eval.ts'],
    // A full 150 s Harness run plus fixture setup and reporting.
    testTimeout: 180_000,
    reporters: [
      'default',
      {
        onTestRunEnd(_modules, _errors, reason) {
          if (reason === 'passed' && !process.env.DEEPSEEK_API_KEY?.trim()) {
            console.warn('未设置 DEEPSEEK_API_KEY：仅完成离线自检，跳过全部实网评测（退出码 2）。')
            process.exitCode = 2
          }
        },
      },
    ],
  },
})
