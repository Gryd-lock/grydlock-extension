import { expect, test } from '@playwright/test'

const cases = [
  { name: 'loading', query: '?preview=loading' },
  { name: 'error', query: '?preview=error' },
  { name: 'low', query: '?preview=low' },
  { name: 'elevated', query: '?preview=elevated' },
  { name: 'high', query: '?preview=high' },
  { name: 'critical', query: '?preview=critical' },
  { name: 'dev-slider', query: '?preview=dev-slider' },
] as const

for (const popupCase of cases) {
  test(`popup visual regression: ${popupCase.name}`, async ({ page }) => {
    await page.goto(`/src/popup/index.html${popupCase.query}`)
    await page.locator('.popup').waitFor()
    await expect(page.locator('.popup')).toHaveScreenshot(`${popupCase.name}.png`)
  })
}

test('transaction review remains keyboard-accessible at 200% zoom', async ({ page }) => {
  await page.goto('/src/popup/index.html?preview=review')
  await page.locator('.popup').waitFor()
  await page.locator('body').evaluate((body) => {
    body.style.zoom = '2'
  })

  await expect(page.getByRole('alert', { name: 'Transaction review findings' })).toContainText(
    'Account authority change',
  )
  const firstOperation = page.getByText(/#1 change account options/i)
  await firstOperation.focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('.operations details li').filter({ hasText: /^Signer:/ })).toBeVisible()
  await page.getByRole('button', { name: 'Cancel' }).focus()
  await page.keyboard.press('Tab')
  await expect(page.getByText('Why this tier?')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(firstOperation).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByText(/#2 soroban invocation/i)).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByLabel(/i understand this destination/i)).toBeFocused()
  await page.keyboard.press('Space')
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: 'Proceed' })).toBeFocused()
})

const reflowCases = [...cases, { name: 'review', query: '?preview=review' }] as const

for (const popupCase of reflowCases) {
  test(`popup has no horizontal overflow at 320px: ${popupCase.name}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 420 })
    await page.goto(`/src/popup/index.html${popupCase.query}`)
    await page.locator('.popup').waitFor()
    if (popupCase.name === 'review') {
      const summaries = page.locator('.operations details > summary')
      const count = await summaries.count()
      for (let i = 0; i < count; i++) {
        await summaries.nth(i).click()
      }
    }
    const overflow = await page.evaluate(() => {
      const popup = document.querySelector('.popup') as HTMLElement | null
      return {
        docOverflow: document.documentElement.scrollWidth - window.innerWidth,
        popupOverflow: popup ? popup.scrollWidth - popup.clientWidth : 0,
      }
    })
    expect(overflow.docOverflow).toBeLessThanOrEqual(0)
    expect(overflow.popupOverflow).toBeLessThanOrEqual(0)
  })
}

test('history and options page has no horizontal overflow at 320px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await page.addInitScript(() => {
    const historyEntry = {
      destination: 'GDRWZV7XVISUALREGRESSIONDESTINATION0000000000000000000',
      asset: 'USDC',
      score: 85,
      tier: 'critical',
      decision: 'cancel',
      timestamp: 1700000000000,
    }
    ;(window as unknown as { chrome: unknown }).chrome = {
      storage: {
        local: {
          get: async (keys: string | string[] | null) => {
            if (keys === 'decisionHistory' || (Array.isArray(keys) && keys.includes('decisionHistory'))) {
              return { decisionHistory: [historyEntry] }
            }
            return {}
          },
          set: async () => {},
          remove: async () => {},
        },
      },
      runtime: {
        sendMessage: (_msg: unknown, cb?: (res: unknown) => void) => cb?.({}),
      },
    }
  })

  await page.goto('/src/history/index.html')
  await page.locator('.history').waitFor()
  await page.locator('.history-table-wrap').waitFor()
  await page.getByLabel(/soroban oracle/i).check()
  await page.getByRole('textbox', { name: 'Contract ID' }).waitFor()

  const docOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  )
  expect(docOverflow).toBeLessThanOrEqual(0)
})

test('popup and history disable animations and transitions under prefers-reduced-motion', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })

  for (const url of ['/src/popup/index.html?preview=review', '/src/history/index.html']) {
    await page.goto(url)
    await page.locator('body').waitFor()
    const motion = await page.evaluate(() => {
      const probe = document.createElement('div')
      probe.style.transition = 'opacity 500ms ease'
      probe.style.animation = 'spin 500ms linear infinite'
      probe.style.scrollBehavior = 'smooth'
      document.body.appendChild(probe)
      const style = window.getComputedStyle(probe)
      const result = {
        animationName: style.animationName,
        transitionDuration: style.transitionDuration,
        transitionProperty: style.transitionProperty,
        scrollBehavior: style.scrollBehavior,
      }
      probe.remove()
      return result
    })
    expect(motion.animationName).toBe('none')
    expect(motion.transitionDuration).toBe('0s')
    expect(motion.transitionProperty).toBe('none')
    expect(motion.scrollBehavior).toBe('auto')
  }
})
