import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

// First, so the style sheets keep their order (see the file)
import './pageStyles.js'
import { App } from './App.js'
import { I18nProvider } from './i18n/index.js'
import { applyPageWidth, loadDisplaySettings } from './lib/displaySettings.js'
import './styles.css'
import { applyTheme, storedTheme } from './theme.js'
import { GlobalSpinner } from './views/GlobalSpinner.js'
import { SiteBackdrop } from './views/SiteBackdrop.js'
import { ToastRegion } from './views/ToastRegion.js'
import { UpdateBanner } from './views/UpdateBanner.js'
import { startOffline } from './lib/offline.js'

// Set the saved palette before React mounts, avoiding a dark-theme flash.
applyTheme(storedTheme())
// Likewise the saved page width, which the page itself reads from the document.
applyPageWidth(loadDisplaySettings().pageWidth)

const container = document.getElementById('root')
if (container === null) throw new Error('Could not find #root')

createRoot(container).render(
  <StrictMode>
    <I18nProvider>
      <SiteBackdrop />
      <App />
      <GlobalSpinner />
      <ToastRegion />
      <UpdateBanner />
    </I18nProvider>
  </StrictMode>,
)

// Only a build has the list of files to download, and a service worker would get in the way of the development server
if (import.meta.env.PROD) startOffline()
