// Cloudflare Worker 独立打包配置：只验证 Worker 入口及其模块依赖
import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    lib: {
      entry: 'src/worker.js',
      formats: ['es'],
      fileName: 'worker',
    },
    outDir: '.worker-build',
    emptyOutDir: true,
    sourcemap: false,
  },
});
