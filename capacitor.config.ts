import type { CapacitorConfig } from '@capacitor/cli'

// Groon iOS shell (Capacitor). The web build stays in `docs/` (vite outDir, base './')
// so GitHub Pages / Vercel deployments are untouched.
const config: CapacitorConfig = {
  appId: 'app.groon.client',
  appName: 'Groon',
  webDir: 'docs',
  ios: {
    backgroundColor: '#000000',
  },
}

export default config
