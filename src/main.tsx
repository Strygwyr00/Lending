import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import LendingApp from './LendingApp'
import './professional.css'

createRoot(document.getElementById('app')!).render(
  <StrictMode>
    <BrowserRouter>
      <LendingApp />
    </BrowserRouter>
  </StrictMode>,
)
