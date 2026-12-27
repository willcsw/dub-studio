#!/usr/bin/env node

import { chromium } from 'playwright-core';

const baseUrl = process.argv[2];
const token = process.argv[3];
const jobId = process.argv[4];

if (!baseUrl || !token || !jobId) {
  console.error('Usage: node scripts/live-check.mjs <baseUrl> <token> <jobId>');
  process.exit(1);
}

async function checkLive() {
  const errors = [];
  let targetSpans = false;
  let ok = false;

  const browser = await chromium.launch({
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  });

  try {
    const context = await browser.newContext({
      // Add Authorization header for all requests
      extraHTTPHeaders: {
        'Authorization': `Bearer ${token}`,
      },
    });

    // Also set the session cookie for client-side auth
    await context.addCookies([
      {
        name: 'studio_session',
        value: token,
        url: baseUrl,
        httpOnly: true,
        sameSite: 'Lax',
      },
    ]);

    const page = await context.newPage();

    // Collect page errors
    page.on('pageerror', (err) => {
      errors.push({
        type: 'pageerror',
        message: err.message,
        stack: err.stack,
      });
    });

    // Collect console errors (filter out HMR/webpack noise)
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        // Skip WebSocket/HMR errors
        if (
          text.includes('webpack-hmr') ||
          text.includes('/_next/webpack-hmr') ||
          (text.includes('WebSocket connection to') && text.includes('_next'))
        ) {
          return;
        }
        errors.push({
          type: 'console',
          message: text,
        });
      }
    });

    const jobUrl = `${baseUrl}/studio/jobs/${jobId}`;
    await page.goto(jobUrl, { waitUntil: 'networkidle' });

    // Wait up to 30s for [data-side=target]
    try {
      await page.waitForSelector('[data-side=target]', { timeout: 30000 });
      targetSpans = true;
      ok = true;
    } catch {
      errors.push({
        type: 'timeout',
        message: 'Target selector [data-side=target] not found within 30s',
      });
    }

    await context.close();
  } finally {
    await browser.close();
  }

  const result = {
    ok,
    targetSpans,
    errors: errors.length > 0 ? errors : undefined,
  };

  console.log(JSON.stringify(result, null, 2));
  process.exit(ok ? 0 : 1);
}

checkLive().catch((err) => {
  console.error(JSON.stringify({ ok: false, errors: [{ type: 'fatal', message: err.message }] }, null, 2));
  process.exit(1);
});
