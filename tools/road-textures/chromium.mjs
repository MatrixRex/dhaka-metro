// Launches Playwright's own Chromium, not the installed Chrome. When the Playwright package wants
// a newer build than is downloaded, the newest one already in ms-playwright is used instead.
import { chromium } from 'playwright'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export async function launchChromium(options = {}) {
  try {
    return await chromium.launch(options)
  } catch (e) {
    if (!String(e).includes("Executable doesn't exist")) throw e
    const root = process.env.PLAYWRIGHT_BROWSERS_PATH || join(process.env.LOCALAPPDATA || '', 'ms-playwright')
    const builds = existsSync(root)
      ? readdirSync(root)
          .filter((d) => /^chromium-\d+$/.test(d))
          .sort((a, b) => +b.split('-')[1] - +a.split('-')[1])
      : []
    for (const build of builds)
      for (const exe of ['chrome-win64/chrome.exe', 'chrome-win/chrome.exe', 'chrome-linux/chrome', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium']) {
        const path = join(root, build, exe)
        if (existsSync(path)) return chromium.launch({ ...options, executablePath: path })
      }
    throw e
  }
}
