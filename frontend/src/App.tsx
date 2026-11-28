import { useState } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { Sidebar } from './components/Sidebar'
import { ToastProvider } from './components/Toast'
import { Topbar } from './components/Topbar'
import Billing from './pages/Billing'
import Dashboard from './pages/Dashboard'
import Inventory from './pages/Inventory'
import Orders from './pages/Orders'

export default function App() {
  const [menuOpen, setMenuOpen] = useState(false)

  return (
    <BrowserRouter>
      <ToastProvider>
        <div className="min-h-screen bg-canvas">
          <Sidebar open={menuOpen} onClose={() => setMenuOpen(false)} />
          <div className="lg:pl-[220px]">
            <Topbar onMenu={() => setMenuOpen(true)} />
            <main className="mx-auto max-w-[1440px] px-4 py-5 sm:px-6">
              <Routes>
                <Route path="/" element={<Dashboard />} />
                <Route path="/orders" element={<Orders />} />
                <Route path="/inventory" element={<Inventory />} />
                <Route path="/billing" element={<Billing />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </main>
          </div>
        </div>
      </ToastProvider>
    </BrowserRouter>
  )
}
