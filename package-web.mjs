import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { join, extname } from 'node:path'

const read = (path) => readFileSync(join('dist', path), 'utf8')
function data(path) {
  const type = {
    '.jpg': 'image/jpeg',
    '.webp': 'image/webp',
    '.png': 'image/png',
    '.json': 'application/json',
    '.woff2': 'font/woff2',
    '.woff': 'font/woff',
    '.gz': 'application/octet-stream',
  }[extname(path)]
  return 'data:' + type + ';base64,' + readFileSync(join('dist', path)).toString('base64')
}
const files = [
  'sky.webp',
  'route/corridor.bin.gz',
  ...['materials', 'vehicles', 'trees', 'buildings'].flatMap((dir) => readdirSync('dist/' + dir).map((f) => dir + '/' + f)),
]
const images = Object.fromEntries(files.map((f) => ['./' + f, data(f)]))
const credits = readdirSync('dist/licenses')
  .map((f) => read('licenses/' + f))
  .join('\n\n')
// Paint the loading screen before parsing the embedded textures and engine.
const html = read('index.html')
  .replace(/(<script type="module" crossorigin src="[^"]+"><\/script>)([\s\S]*?)(<\/body>)/, '$2$1$3')
  .replace(
    /<script type="module" crossorigin src="(.+?)"><\/script>/,
    (_, src) =>
      '<script type="module">globalThis.metroFiles=' +
      JSON.stringify(images) +
      ';\n' +
      read(src).replaceAll('</script', '<\\/script') +
      '</script>',
  )
  .replace(
    /<link rel="stylesheet" crossorigin href="(.+?)">/,
    (_, href) =>
      '<style>' +
      read(href).replace(
        /url\((?:["']?)(?:\.\/)?(.*?\.woff2?)(?:["']?)\)/g,
        (_, name) => 'url(' + data('assets/' + name) + ')',
      ) +
      '</style>',
  )
  .replace(
    '</body>',
    () => '<pre hidden>' + credits.replaceAll('&', '&amp;').replaceAll('<', '&lt;') + '</pre></body>',
  )
writeFileSync('Dhaka Metro.html', html)
