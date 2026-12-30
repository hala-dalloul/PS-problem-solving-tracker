import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const root = new URL('./', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
const fromPublic = path => read('public/' + path);
const favicon = readFileSync(new URL('public/favicon.svg', root)).toString('base64');
const icon = 'data:image/svg+xml;base64,' + favicon;
const styles = fromPublic('styles.css').replace(/url\('fonts\/([^']+\.woff2)'\)/g, (_, name) => {
  const font = readFileSync(new URL('public/fonts/' + name, root));
  if (font.subarray(0, 4).toString() !== 'wOF2') throw new Error('Invalid font: ' + name);
  return 'url(data:font/woff2;base64,' + font.toString('base64') + ')';
});
const licenses = ['readex-pro-OFL.txt', 'manrope-OFL.txt'].map(name => fromPublic('fonts/' + name).trim());
const scripts = [];
const html = fromPublic('index.html')
  .replace(/(["'])favicon\.svg\1/g, '"' + icon + '"')
  .replace('<link rel="stylesheet" href="styles.css">', '<style>\n' + styles + '\n/*\n' + licenses.join('\n\n') + '\n*/\n</style>')
  .replace(/  <script defer src="([^"]+)"><\/script>\r?\n/g, (_, name) => {
    scripts.push('<script>\n' + fromPublic(name).replace(/<\/script/gi, '<\\/script') + '\n</script>');
    return '';
  })
  .replace('</body>', scripts.join('\n') + '\n</body>');

mkdirSync(new URL('docs/', root), { recursive: true });
writeFileSync(new URL('docs/index.html', root), html);
writeFileSync(new URL('docs/.nojekyll', root), '');
writeFileSync(new URL('Daily AC.html', root), html);
