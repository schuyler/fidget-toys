// Writes the sound workshop as a claude.ai artifact page: the repo page
// (synth/workshop/index.html) without its document skeleton, which the
// artifact adds, with the script loaded from the repo's own layout and the
// commit it was built from. Prints the supporting files to publish beside
// it, at the same paths as in the repo, so the modules' relative imports
// resolve as they do on the static server.
// Usage: node synth/tools/workshop-page.cjs <out.html>
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.join(__dirname, '../..');
const out = process.argv[2];
if (!out) { console.error('usage: workshop-page.cjs <out.html>'); process.exit(2); }
const src = fs.readFileSync(path.join(root, 'synth/workshop/index.html'), 'utf8');
const head = /<head>([\s\S]*)<\/head>/.exec(src)?.[1] ?? '';
const body = /<body>([\s\S]*)<\/body>/.exec(src)?.[1] ?? '';
let sha = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
if (execFileSync('git', ['status', '--porcelain', '--', 'synth', 'dot-swarm/src', 'wooden-ships/src'], { cwd: root, encoding: 'utf8' }).trim()) sha += ' + uncommitted changes';
const page = head
  .replace(/<meta charset[^>]*>\n?/, '')
  .replace(/<meta name="viewport"[^>]*>\n?/, '')
  .replace('<title>', `<meta name="build" content="${sha}">\n<title>`)
  + body.replace('src="workshop.js"', 'src="synth/workshop/workshop.js"');
fs.writeFileSync(out, page.trim() + '\n');

// every module the page loads, found by following imports from workshop.js
const files = new Set();
(function walk(/** @type {string} */ rel) {
  if (files.has(rel)) return;
  files.add(rel);
  const text = fs.readFileSync(path.join(root, rel), 'utf8');
  for (const m of text.matchAll(/^\s*import[^'"]*['"](\.[^'"]+)['"]/gm)) walk(path.posix.join(path.posix.dirname(rel), m[1]));
})('synth/workshop/workshop.js');
console.log(JSON.stringify(Object.fromEntries([...files].map((f) => [f, f])), null, 2));
