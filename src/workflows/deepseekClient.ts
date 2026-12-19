import { runHarnessLoop } from './harness/agentHarness'
import type { HarnessClient, HarnessRunOptions } from './harness/types'
import type { Frame, RequestSpec } from './schemas'

export class DeepSeekClient {
  constructor(private options: HarnessClient) {}
  runHarness(spec: RequestSpec, options: HarnessRunOptions) {
    return runHarnessLoop(spec, options, this.options)
  }
  async run(spec: RequestSpec, key: string, currentOrSignal?: AbortSignal | (() => boolean)): Promise<Frame> {
    const result = await this.runHarness(spec, {
      key,
      ...(typeof currentOrSignal === 'function'
        ? { cancelled: () => !currentOrSignal() }
        : { signal: currentOrSignal }),
    })
    return result.frame
  }
}
