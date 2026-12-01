import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
  },
  build: {
    outDir: 'dist',
    rollupOptions: {
      input: {
        main: 'index.html',
        // Dev-only B-rep spike page (removed later). Multipage entry keeps the
        // replicad/OpenCascade chunk out of the main bundle.
        spike: 'brep-spike.html',
      },
    },
  },
})
