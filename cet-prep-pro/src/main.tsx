import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { SpeedInsights } from '@vercel/speed-insights/react'
import 'katex/dist/katex.min.css'
import './index.css'
import App from './App'

// Global error handler
window.addEventListener('error', (event) => {
  console.error('Global error:', event.error)
  const container = document.createElement('div')
  container.style.cssText = 'padding:40px;text-align:center;font-family:sans-serif'
  const heading = document.createElement('h1')
  heading.style.color = 'var(--color-error)'
  heading.textContent = 'Application Error'
  const message = document.createElement('p')
  message.style.cssText = 'color:var(--color-text-primary);margin:20px 0'
  message.textContent = event.message || 'An unexpected error occurred.'
  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = 'Reload Page'
  button.style.cssText = 'padding:12px 24px;background:var(--color-primary);color:var(--color-on-primary);border:none;border-radius:8px;cursor:pointer;margin-top:20px'
  button.addEventListener('click', () => window.location.reload())
  container.append(heading, message, button)
  document.body.replaceChildren(container)
})

window.addEventListener('unhandledrejection', (event) => {
  console.error('Unhandled promise rejection:', event.reason)
})

createRoot(document.getElementById('app')!).render(
  <StrictMode>
    <App />
    <SpeedInsights
      softNavs
      beforeSend={(event) => {
        const url = new URL(event.url, window.location.origin)
        return { ...event, url: `${url.origin}${url.pathname}` }
      }}
    />
  </StrictMode>,
)
