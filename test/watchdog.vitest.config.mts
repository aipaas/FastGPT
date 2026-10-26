import { resolve } from 'path';
import { defineConfig } from 'vitest/config';

/*
  BullMQ worker watchdog 专用单测配置。

  与根配置的差异：不加载 test/setup.ts / test/globalSetup.ts（无需 MongoDB/向量库等基础设施）。
  原因：根配置的 setup 阶段会通过全局 mock 的 importOriginal 提前加载真实 bullmq/redis 模块，
  导致测试文件内的 vi.mock('bullmq') 无法替换已缓存模块。
  运行：pnpm vitest run -c test/watchdog.vitest.config.mts
*/
export default defineConfig({
  resolve: {
    alias: {
      '@': resolve('projects/app/src'),
      '@fastgpt': resolve('packages'),
      '@fastgpt-sdk/otel/logger': resolve('sdk/otel/src/logger-entry.ts'),
      '@fastgpt-sdk/otel/metrics': resolve('sdk/otel/src/metrics-entry.ts'),
      '@fastgpt-sdk/otel/tracing': resolve('sdk/otel/src/tracing-entry.ts'),
      '@fastgpt-sdk/otel': resolve('sdk/otel/src/index.ts'),
      '@fastgpt-sdk/storage': resolve('sdk/storage/src/index.ts')
    }
  },
  test: {
    environment: 'node',
    include: ['packages/service/test/common/bullmq/**/*.test.ts']
  }
});
