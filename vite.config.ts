import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 前端构建产物输出到 dist/web，由 Fastify 在生产环境托管
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist/web',
    emptyOutDir: true,
    chunkSizeWarningLimit: 900,
    // antd 与 echarts 体积较大，拆成独立 vendor chunk，避免首屏一个 2MB 单文件
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/echarts') || id.includes('node_modules/zrender')) return 'charts';
          if (id.includes('node_modules/@ant-design') || id.includes('node_modules/antd')) return 'antd';
          if (id.includes('node_modules/react') || id.includes('node_modules/scheduler')) return 'react';
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:8787',
        changeOrigin: true,
      },
    },
  },
});
