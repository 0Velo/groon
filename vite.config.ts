import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// base: './' keeps every asset relative so the built `docs/` folder works
// from any GitHub Pages path (https://<user>.github.io/<repo>/).
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    outDir: 'docs',
    emptyOutDir: true,
    target: 'es2020',
  },
})
