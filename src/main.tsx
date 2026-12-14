import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { MarketProvider } from './hooks/useMarket'
import './styles.css'
import { registerServiceWorker } from './lib/notify'

if (import.meta.env.PROD) {
  window.addEventListener('load', () => void registerServiceWorker())
}

const host = document.getElementById('root')
if (!host) throw new Error('#root is missing')

createRoot(host).render(
  <StrictMode>
    <MarketProvider>
      <App />
    </MarketProvider>
  </StrictMode>,
)
