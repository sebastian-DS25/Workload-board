import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import { initAuth } from './auth.js'

initAuth().then((account) => {
  if (!account) return; // er på vej til Microsoft-login
  createRoot(document.getElementById('root')).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
})