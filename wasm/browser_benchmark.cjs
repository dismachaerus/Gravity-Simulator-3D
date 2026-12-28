"use strict";

const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require("playwright");

const ROOT = path.resolve(__dirname, "..");
const RESULT_PATH = path.join(__dirname, "browser-results.json");
const PORT = Number(process.env.BROWSER_BENCH_PORT || 8765);

const contentTypes = {
  ".html":"text/html; charset=utf-8",
  ".js":"text/javascript; charset=utf-8",
  ".wasm":"application/wasm",
  ".json":"application/json; charset=utf-8"
};

function createStaticServer() {
  return http.createServer((request, response) => {
    try {
      const url = new URL(request.url, "http://127.0.0.1");
      const relative = decodeURIComponent(url.pathname).replace(/^\/+/, "");
      const file = path.resolve(ROOT, relative);
      if (file !== ROOT && !file.startsWith(ROOT + path.sep)) {
        response.writeHead(403);
        response.end("Forbidden");
        return;
      }
      fs.readFile(file, (error, bytes) => {
        if (error) {
          response.writeHead(error.code === "ENOENT" ? 404 : 500);
          response.end(error.message);
          return;
        }
        response.writeHead(200, {
          "Content-Type":contentTypes[path.extname(file)] || "application/octet-stream",
          "Cache-Control":"no-store"
        });
        response.end(bytes);
      });
    } catch (error) {
      response.writeHead(400);
      response.end(String(error));
    }
  });
}

async function runVariant(browser, variant) {
  const page = await browser.newPage();
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  page.on("console", message => {
    if (message.type() === "error") pageErrors.push(message.text());
  });

  try {
    const url = "http://127.0.0.1:" + PORT +
      "/wasm/browser_benchmark.html?variant=" + variant +
      "&steps=" + (process.env.BROWSER_BENCH_STEPS || 1000) +
      "&warmup=" + (process.env.BROWSER_BENCH_WARMUP || 100) +
      "&substeps=" + (process.env.BROWSER_BENCH_SUBSTEPS || 64);
    await page.goto(url, {waitUntil:"load",timeout:60000});
    await page.waitForFunction(() => window.__BENCH_DONE === true, null,
      {timeout:600000});
    const result = await page.evaluate(() => ({
      result:window.__BENCH_RESULT || null,
      error:window.__BENCH_ERROR || null,
      text:document.getElementById("results").textContent
    }));

    if (result.error || !result.result) {
      throw new Error("Browser " + variant + " benchmark failed: " +
        (result.error || result.text));
    }
    if (pageErrors.length) {
      throw new Error("Browser console errors for " + variant + ": " +
        pageErrors.join(" | "));
    }
    return result.result;
  } finally {
    await page.close();
  }
}

(async function main() {
  const server = createStaticServer();
  await new Promise((resolve,reject) => {
    server.once("error",reject);
    server.listen(PORT,"127.0.0.1",resolve);
  });

  let browser;
  try {
    browser = await chromium.launch({
      headless:true,
      args:["--no-sandbox","--disable-dev-shm-usage"]
    });
    const output = {
      benchmark:"64-body Solar System browser benchmark",
      nodeVersion:process.version,
      browserVersion:browser.version(),
      variants:{}
    };

    for (const variant of ["scalar","simd"]) {
      console.log("Running real Chromium benchmark for " + variant + " Wasm.");
      output.variants[variant] = await runVariant(browser,variant);
      console.log(JSON.stringify(output.variants[variant],null,2));
    }

    fs.writeFileSync(RESULT_PATH,JSON.stringify(output,null,2) + "\n");
    console.log("Browser benchmark results saved to " + RESULT_PATH);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
