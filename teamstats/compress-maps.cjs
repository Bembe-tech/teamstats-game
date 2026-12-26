// Packs the built map files (static/_assets/**/*.bin) with brotli next to the originals, so front.cjs can
// send them packed: World 10000 is 50 MB raw. The server's own compression skips binary files.
// Run after "vite build" (Dockerfile, rebuild-local.sh). Files that do not get smaller are left alone.
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { promisify } = require("util");
const brotli = promisify(zlib.brotliCompress);

const root = path.join(__dirname, "..", "static", "_assets");
const files = fs.existsSync(root)
  ? fs
      .readdirSync(root, { recursive: true })
      .filter((f) => f.endsWith(".bin"))
      .map((f) => path.join(root, f))
  : [];
let raw = 0;
let packed = 0;
async function worker() {
  for (let f = files.pop(); f; f = files.pop()) {
    const buf = await fs.promises.readFile(f);
    const br = await brotli(buf, {
      params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: 5,
        [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length,
      },
    });
    raw += buf.length;
    packed += Math.min(br.length, buf.length);
    if (br.length < buf.length) await fs.promises.writeFile(f + ".br", br);
  }
}
const mb = (n) => (n / 1048576).toFixed(0) + " MB";
Promise.all([worker(), worker(), worker(), worker()]).then(() =>
  console.log(`Map files packed: ${mb(raw)} -> ${mb(packed)}`),
);
