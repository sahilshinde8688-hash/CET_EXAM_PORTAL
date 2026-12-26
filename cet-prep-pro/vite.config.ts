import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const apiTarget = env.VITE_API_URL || 'http://127.0.0.1:5000'

  return {
    plugins: [react(), tailwindcss()],
    server: {
      host: true,
      port: 5173,
      proxy: {
        '/api': {
          target: apiTarget,
          changeOrigin: true,
        },
        '/health': {
          target: apiTarget,
          changeOrigin: true,
        },
      },
    },
    build: {
      chunkSizeWarningLimit: 1000,
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              { name: 'exceljs', test: /node_modules[\\/]+exceljs[\\/]/ },
              { name: 'mathlive', test: /node_modules[\\/]+mathlive[\\/]/ },
              { name: 'katex', test: /node_modules[\\/]+katex[\\/]/ },
              { name: 'charts', test: /node_modules[\\/]+(?:chart\.js|react-chartjs-2)[\\/]/ },
            ],
          },
        },
      },
    },
  }
})
