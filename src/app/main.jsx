import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/jetbrains-mono/latin-300.css'
import '@fontsource/jetbrains-mono/latin-400.css'
import '@fontsource/jetbrains-mono/latin-500.css'
import '@fontsource/jetbrains-mono/latin-700.css'
import './index.css'
import { platform } from '../platform/index.js'
import App from './App.jsx'
import TitleBar from './components/TitleBar.jsx'
import { AlertsProvider } from './context/AlertsContext.jsx'
import { ConfirmProvider } from './context/ConfirmContext.jsx'
import { MailProvider } from './context/MailContext.jsx'
import { MarketDataProvider } from './context/MarketDataContext.jsx'
import { PortfolioProvider } from './context/PortfolioContext.jsx'
import { SettingsProvider } from './context/SettingsContext.jsx'
import { UiProvider } from './context/UiContext.jsx'
import { ViewProvider } from './context/ViewContext.jsx'

// Desktop adapters load their persisted store during init(); the browser adapter resolves immediately.
platform.init().then(() => {
  // CSS hooks: the desktop app reserves room for its title bar (index.css)
  document.documentElement.dataset.platform = platform.id
  if (platform.window) {
    document.documentElement.dataset.desktop = 'true'
    document.documentElement.style.setProperty('--titlebar-h', `${platform.window.titleBarHeight}px`)
  }
  createRoot(document.getElementById('root')).render(
    <StrictMode>
      <TitleBar />
      <SettingsProvider>
        {/* Ui state (open dialogs) sits above the portfolio provider, which re-mounts its subtree when the currency or format changes. */}
        <UiProvider>
          <ConfirmProvider>
            <ViewProvider>
              <PortfolioProvider>
                <MarketDataProvider>
                  <AlertsProvider>
                    <MailProvider>
                      <App />
                    </MailProvider>
                  </AlertsProvider>
                </MarketDataProvider>
              </PortfolioProvider>
            </ViewProvider>
          </ConfirmProvider>
        </UiProvider>
      </SettingsProvider>
    </StrictMode>,
  )
})
