import http from 'http';
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
};

const BROWSERS = [
  ['Google Chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe'],
  ['Microsoft Edge', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'],
];

async function main() {
  const srv = http.createServer((req, res) => {
    const cleanUrl = (req.url || '/').split('?')[0];
    const target = path.join(process.cwd(), cleanUrl === '/' ? '/examples/browser-demo.html' : cleanUrl);
    if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
      res.writeHead(404);
      res.end('404');
      return;
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(target)] || 'application/octet-stream' });
    fs.createReadStream(target).pipe(res);
  });

  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${srv.address().port}/examples/browser-demo.html`;

  let anyFail = false;
  let testedCount = 0;

  for (const [name, bin] of BROWSERS) {
    if (!fs.existsSync(bin)) {
      console.log(`SKIP | ${name} not found at ${bin}`);
      continue;
    }
    testedCount++;
    try {
      const { stdout } = await execFileAsync(
        bin,
        ['--headless=new', '--disable-gpu', '--virtual-time-budget=5000', '--dump-dom', url],
        { timeout: 25000, maxBuffer: 10 * 1024 * 1024 },
      );
      const match = stdout.match(/<pre id="results">([\s\S]*?)<\/pre>/);
      const text = match ? match[1].trim() : '';
      const hasCanvas = stdout.includes('<canvas');
      const hasAria = stdout.includes('aria-live="polite"');
      console.log(`\n=== ${name} ===`);
      console.log(text || '(empty #results)');
      console.log(`DOM check: <canvas>=${hasCanvas} aria-live=${hasAria}`);
      if (!text || text.includes('FAIL') || !hasCanvas || !hasAria) {
        anyFail = true;
      }
    } catch (err) {
      console.log(`\n=== ${name} === ERROR: ${err.message}`);
      anyFail = true;
    }
  }

  srv.close();
  if (testedCount === 0 || anyFail) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
