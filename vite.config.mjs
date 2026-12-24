import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function copyViewerAssetsPlugin() {
  const outAssetsDir = path.resolve(__dirname, 'dist', 'renderer', 'assets');
  const assetsToCopy = [
    {
      src: path.resolve(__dirname, 'node_modules', 'pdfjs-dist', 'build', 'pdf.worker.min.js'),
      destName: 'pdf.worker.min.js'
    }
  ];

  const copyAll = (targetDir) => {
    fs.mkdirSync(targetDir, { recursive: true });
    for (const item of assetsToCopy) {
      if (!fs.existsSync(item.src)) {
        throw new Error(`Required viewer asset not found: ${item.src}`);
      }
      fs.copyFileSync(item.src, path.join(targetDir, item.destName));
    }
  };

  return {
    name: 'copy-viewer-assets',
    closeBundle() {
      copyAll(outAssetsDir);
    },
    configureServer(server) {
      const mimeMap = {
        '.wasm': 'application/wasm',
        '.js': 'application/javascript'
      };
      server.middlewares.use((req, res, next) => {
        if (!req.url || !req.url.startsWith('/assets/')) return next();
        const fileName = path.basename(req.url.split('?')[0]);
        const match = assetsToCopy.find((a) => a.destName === fileName);
        if (!match) return next();
        const ext = path.extname(match.destName);
        res.setHeader('Content-Type', mimeMap[ext] || 'application/octet-stream');
        fs.createReadStream(match.src).pipe(res);
      });
    }
  };
}

export default defineConfig({
  root: path.resolve(__dirname, 'src', 'renderer'),
  base: './',
  plugins: [copyViewerAssetsPlugin()],
  optimizeDeps: {
    exclude: ['@rhwp/core']
  },
  build: {
    outDir: path.resolve(__dirname, 'dist', 'renderer'),
    emptyOutDir: true,
    target: 'chrome116',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 2500
  }
});
