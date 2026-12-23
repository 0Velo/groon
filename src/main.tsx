import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { MarketProvider } from './hooks/useMarket'
import './styles.css'
import { registerServiceWorker } from './lib/notify'
import { getLang } from './lib/i18n'

// v0.16.7 — 첫 페인트 이후에도 html lang 을 현재 언어로 맞춰 둔다.
if (typeof document !== 'undefined') document.documentElement.lang = getLang()

if (import.meta.env.PROD) {
  window.addEventListener('load', () => void registerServiceWorker())
}

// v0.9.3 — iOS Safari는 viewport의 user-scalable=no를 무시하고 핀치 확대한다.
// 두 손가락 제스처만 막고, 차트 캔버스의 한 손가락 드래그·크로스헤어는 그대로 둔다.
if (typeof document !== 'undefined') {
  const blockGesture = (event: Event) => event.preventDefault()
  document.addEventListener('gesturestart', blockGesture, { passive: false })
  document.addEventListener('gesturechange', blockGesture, { passive: false })
  document.addEventListener(
    'touchmove',
    (event) => {
      if (event.touches.length > 1) event.preventDefault()
    },
    { passive: false },
  )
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
