import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import {spawn, type ChildProcess} from 'child_process';
import fs from 'fs';
import path from 'path';
import {createRequire} from 'module';
import {defineConfig, type Connect} from 'vite';

// Browser preview (npm run dev) reads and writes the same shared library file as the desktop app.
function attachSharedLibrary(middlewares: Connect.Server): void {
  const {resolveLibraryFile, createStore} = createRequire(import.meta.url)('./electron/libraryStore.cjs');
  const store = createStore(resolveLibraryFile([__dirname]).file);
  middlewares.use('/api/library', (req, res) => {
    const kind = new URL(req.url || '/', 'http://localhost').searchParams.get('kind') || '';
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'PUT') {
      let body = '';
      req.setEncoding('utf8');
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        try {
          store.write(kind, body);
          res.end('ok');
        } catch (err) {
          res.statusCode = 400;
          res.end(String((err as Error).message || err));
        }
      });
      return;
    }
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({path: store.file, text: store.read(kind)}));
  });
}

const WINDOWS_ZIP_CHUNK_SIZE = 8 * 1024 * 1024; // 8 MB chunks stay safely under proxy/Cloud Run body limits
let prepareProcess: ChildProcess | null = null;
let prepareError: string | null = null;

function attachWindowsDownloadMiddleware(middlewares: Connect.Server): void {
  const zipPath = path.resolve(
    __dirname,
    'release',
    'SpineStage Studio-1.0.0-win.zip'
  );

  const isZipReady = () =>
    !prepareProcess && fs.existsSync(zipPath) && fs.statSync(zipPath).size > 0;

  middlewares.use('/api/windows-build-prepare', (_req, res) => {
    if (isZipReady()) {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify({available: true, preparing: false, error: null}));
      return;
    }

    if (!prepareProcess) {
      prepareError = null;
      const child = spawn('npm', ['run', 'pack:win-folder'], {
        cwd: __dirname,
        shell: true,
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      let errTail = '';
      child.stderr?.on('data', (chunk) => {
        errTail = (errTail + String(chunk)).slice(-600);
      });
      child.on('exit', (code) => {
        if (code !== 0) {
          prepareError = errTail || `Build exited with code ${code}`;
        }
        prepareProcess = null;
      });
      child.on('error', (err) => {
        prepareError = err.message;
        prepareProcess = null;
      });
      prepareProcess = child;
    }

    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    res.end(
      JSON.stringify({
        available: false,
        preparing: Boolean(prepareProcess),
        error: prepareError,
      })
    );
  });

  middlewares.use('/api/windows-build', (_req, res) => {
    const exists = isZipReady();
    const sizeBytes = exists ? fs.statSync(zipPath).size : 0;
    const totalChunks = exists ? Math.max(1, Math.ceil(sizeBytes / WINDOWS_ZIP_CHUNK_SIZE)) : 0;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    res.end(
      JSON.stringify({
        available: exists,
        sizeBytes,
        chunkSize: WINDOWS_ZIP_CHUNK_SIZE,
        totalChunks,
        preparing: Boolean(prepareProcess),
        prepareError,
        downloadUrl: '/api/windows-build-chunk',
      })
    );
  });

  middlewares.use('/api/windows-build-chunk', (req, res) => {
    if (!isZipReady()) {
      res.statusCode = prepareProcess ? 409 : 404;
      res.end(prepareProcess ? 'Windows build is still packaging' : 'Windows build archive not found');
      return;
    }

    const urlObj = new URL(req.url || '/', 'http://localhost');
    const indexRaw = urlObj.searchParams.get('index') || '0';
    const chunkIndex = Number.parseInt(indexRaw, 10);
    const sizeBytes = fs.statSync(zipPath).size;
    const totalChunks = Math.max(1, Math.ceil(sizeBytes / WINDOWS_ZIP_CHUNK_SIZE));

    if (!Number.isFinite(chunkIndex) || chunkIndex < 0 || chunkIndex >= totalChunks) {
      res.statusCode = 400;
      res.end('Invalid chunk index');
      return;
    }

    const start = chunkIndex * WINDOWS_ZIP_CHUNK_SIZE;
    const length = Math.min(WINDOWS_ZIP_CHUNK_SIZE, sizeBytes - start);
    const buffer = Buffer.allocUnsafe(length);
    const fd = fs.openSync(zipPath, 'r');
    try {
      fs.readSync(fd, buffer, 0, length, start);
    } finally {
      fs.closeSync(fd);
    }

    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', String(length));
    res.setHeader('Cache-Control', 'no-store');
    res.end(buffer);
  });

  middlewares.use('/download/SpineStage-Studio-win-x64.zip', (_req, res) => {
    if (!isZipReady()) {
      res.statusCode = prepareProcess ? 409 : 404;
      res.end(prepareProcess ? 'Windows build is still packaging' : 'Windows build archive not found');
      return;
    }
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="SpineStage-Studio-win-x64.zip"'
    );
    res.setHeader('Cache-Control', 'no-store');
    fs.createReadStream(zipPath).pipe(res);
  });
}

export default defineConfig(() => {
  return {
    base: './',
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
      {
        name: 'windows-release-download',
        configureServer(server) {
          attachWindowsDownloadMiddleware(server.middlewares);
          attachSharedLibrary(server.middlewares);
        },
        configurePreviewServer(server) {
          attachWindowsDownloadMiddleware(server.middlewares);
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
