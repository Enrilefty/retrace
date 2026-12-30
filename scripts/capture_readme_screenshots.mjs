// Capture README and website images from this checkout. From the repository root:
//
//   python scripts/serve_showcase.py                          (terminal 1)
//   node scripts/capture_readme_screenshots.mjs inspector
//   python playground/scripts/build_docs.py                   (copies the images)
//
// The site embeds the inspector images, so capture it after they are copied.
// In playground/, run "npm run build:pages" and
// "npx vite preview --config vite.pages.config.ts --host 127.0.0.1", then:
//
//   node scripts/capture_readme_screenshots.mjs site
//
// Set SITE_URL or INSPECTOR_URL to capture from another address.
import { chromium } from "@playwright/test";
import { resolve } from "node:path";

const site = process.env.SITE_URL ?? "http://127.0.0.1:4173/retrace/";
const inspector = process.env.INSPECTOR_URL ?? "http://127.0.0.1:7763/";
const target = process.argv[2];
if (!["inspector", "site"].includes(target)) {
  console.error(
    "usage: node scripts/capture_readme_screenshots.mjs inspector|site",
  );
  process.exit(2);
}
const themes = [
  { accent: "green", mode: "dark" },
  { accent: "red", mode: "light" },
  { accent: "yellow", mode: "light" },
  { accent: "blue", mode: "dark" },
];

async function captureInspector(browser) {
  const shots = [
    { file: "inspector-dark", mode: "dark", run: "orders-2041", full: true },
    { file: "inspector-light", mode: "light", run: "orders-2041", full: true },
    {
      file: "inspector-timeline",
      mode: "dark",
      run: "orders-2041",
      tab: "Attempt timeline",
    },
    {
      file: "inspector-signals",
      mode: "light",
      run: "release-42",
      tab: "Input & signals",
    },
    { file: "inspector-graph", mode: "dark", run: "docs-318", task: "embed" },
  ];
  for (const { file, mode, run, tab, task, full } of shots) {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 1130 },
      colorScheme: mode,
      reducedMotion: "reduce",
    });
    try {
      const page = await context.newPage();
      await page.goto(`${inspector}#run=${run}`);
      await page.locator("#run-id").filter({ hasText: run }).waitFor();
      await page.locator(".event").first().waitFor();
      if (tab) await page.getByRole("tab", { name: tab }).click();
      if (task) await page.locator(`[data-task="${task}"]`).click();
      if (full) await page.locator('[data-task="charge_cards"]').click();
      const options = {
        path: resolve(`docs/assets/${file}.png`),
        animations: "disabled",
      };
      if (full) await page.screenshot(options);
      else await page.locator(".run-workspace").screenshot(options);
    } finally {
      await context.close();
    }
  }
}

async function captureSite(browser) {
  for (const { accent, mode } of themes) {
    const context = await browser.newContext({
      viewport: { width: 1512, height: 850 },
      deviceScaleFactor: 1,
      colorScheme: mode,
      reducedMotion: "reduce",
    });
    try {
      const page = await context.newPage();
      await page.goto(site, { waitUntil: "networkidle" });
      await page
        .getByRole("button", { name: `${accent} theme`, exact: false })
        .click();
      await page.waitForFunction(
        ({ accent, mode }) =>
          document.documentElement.dataset.accent === accent &&
          document.documentElement.dataset.theme === mode,
        { accent, mode },
      );
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({
        path: resolve(`docs/assets/theme-${accent}.png`),
        animations: "disabled",
      });
    } finally {
      await context.close();
    }
  }

  const context = await browser.newContext({
    viewport: { width: 1512, height: 1024 },
    deviceScaleFactor: 1,
    colorScheme: "dark",
    reducedMotion: "reduce",
  });
  try {
    const page = await context.newPage();
    await page.goto(site, { waitUntil: "networkidle" });
    const lab = page.locator("#lab");
    await lab
      .getByRole("button", { name: "Go to event 5:", exact: false })
      .click();
    await lab.locator(".node").nth(2).click();
    await lab.screenshot({
      path: resolve("docs/assets/feature-interrupted.png"),
      animations: "disabled",
    });

    await page.getByRole("button", { name: "Blue theme" }).click();
    await lab
      .getByRole("button", { name: "Go to event 8:", exact: false })
      .click();
    await lab.locator(".node").first().click();
    await lab.screenshot({
      path: resolve("docs/assets/feature-recovered.png"),
      animations: "disabled",
    });

    await page.getByRole("button", { name: "Yellow theme" }).click();
    await page.getByRole("button", { name: "Switch to light theme" }).click();
    const signals = page.locator("#signals");
    await signals.getByRole("button", { name: "Start run" }).click();
    await signals.screenshot({
      path: resolve("docs/assets/feature-signal-wait.png"),
      animations: "disabled",
    });
  } finally {
    await context.close();
  }
}

const browser = await chromium.launch({ headless: true });
try {
  await (target === "inspector" ? captureInspector : captureSite)(browser);
} finally {
  await browser.close();
}
