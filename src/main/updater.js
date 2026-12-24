'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const { execFile, spawn } = require('child_process');

const REPO_REGEX = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function parseSemver(v) {
  const cleaned = String(v || '').trim().replace(/^[vV]/, '').split('-')[0];
  const parts = cleaned.split('.').map((n) => parseInt(n, 10));
  return [
    Number.isFinite(parts[0]) ? parts[0] : 0,
    Number.isFinite(parts[1]) ? parts[1] : 0,
    Number.isFinite(parts[2]) ? parts[2] : 0
  ];
}

// Returns 1 if a > b, -1 if a < b, 0 if equal
function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  for (let i = 0; i < 3; i++) {
    if (pa[i] > pb[i]) return 1;
    if (pa[i] < pb[i]) return -1;
  }
  return 0;
}

function getDefaultGithubRepo() {
  try {
    const pkg = require('../../package.json');
    return (pkg && pkg.chuOffice && pkg.chuOffice.githubRepo) || '';
  } catch (_err) {
    return '';
  }
}

function getSettingsPath(app) {
  return path.join(app.getPath('userData'), 'settings.json');
}

function loadSettings(app) {
  const defaults = {
    githubRepo: getDefaultGithubRepo(),
    autoCheckUpdates: true,
    theme: 'light'
  };
  try {
    const filePath = getSettingsPath(app);
    if (!fs.existsSync(filePath)) return defaults;
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return {
      githubRepo: typeof raw.githubRepo === 'string' ? raw.githubRepo.trim() : defaults.githubRepo,
      autoCheckUpdates: typeof raw.autoCheckUpdates === 'boolean' ? raw.autoCheckUpdates : defaults.autoCheckUpdates,
      theme: raw.theme === 'dark' ? 'dark' : 'light'
    };
  } catch (_err) {
    return defaults;
  }
}

function saveSettings(app, partial) {
  const current = loadSettings(app);
  const next = {
    githubRepo: typeof partial.githubRepo === 'string' ? partial.githubRepo.trim() : current.githubRepo,
    autoCheckUpdates: typeof partial.autoCheckUpdates === 'boolean' ? partial.autoCheckUpdates : current.autoCheckUpdates,
    theme: partial.theme === 'dark' ? 'dark' : (partial.theme === 'light' ? 'light' : current.theme)
  };
  const filePath = getSettingsPath(app);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

function httpsGetJson(url, userAgent, maxRedirects = 5) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      {
        timeout: 15000,
        headers: {
          'User-Agent': userAgent,
          Accept: 'application/vnd.github+json'
        }
      },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && maxRedirects > 0) {
          res.resume();
          const nextUrl = new URL(res.headers.location, url).toString();
          resolve(httpsGetJson(nextUrl, userAgent, maxRedirects - 1));
          return;
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            const err = new Error(`GitHub API 응답 오류 (${res.statusCode})`);
            err.statusCode = res.statusCode;
            err.body = body;
            reject(err);
            return;
          }
          try {
            resolve(JSON.parse(body));
          } catch (e) {
            reject(new Error('GitHub 응답 JSON을 해석할 수 없습니다.'));
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error('업데이트 확인 시간이 초과되었습니다.'));
    });
    req.on('error', reject);
  });
}

function pickAssets(assets) {
  const list = Array.isArray(assets) ? assets : [];
  const lower = (a) => String(a.name || '').toLowerCase();

  const zipAsset =
    list.find((a) => lower(a).includes('mac') && lower(a).includes('x64') && lower(a).endsWith('.zip')) ||
    list.find((a) => lower(a).includes('darwin') && lower(a).includes('x64') && lower(a).endsWith('.zip')) ||
    list.find((a) => lower(a).includes('mac') && lower(a).endsWith('.zip')) ||
    list.find((a) => lower(a).endsWith('.zip')) ||
    null;

  const dmgAsset =
    list.find((a) => lower(a).includes('mac') && lower(a).includes('x64') && lower(a).endsWith('.dmg')) ||
    list.find((a) => lower(a).includes('mac') && lower(a).endsWith('.dmg')) ||
    list.find((a) => lower(a).endsWith('.dmg')) ||
    null;

  return {
    zipAsset: zipAsset
      ? { name: zipAsset.name, url: zipAsset.browser_download_url, size: zipAsset.size || 0 }
      : null,
    dmgAsset: dmgAsset
      ? { name: dmgAsset.name, url: dmgAsset.browser_download_url, size: dmgAsset.size || 0 }
      : null
  };
}

async function checkForUpdates(app, githubRepoOverride) {
  const settings = loadSettings(app);
  const repo = String(githubRepoOverride !== undefined ? githubRepoOverride : settings.githubRepo || '').trim();
  const currentVersion = app.getVersion();

  if (!repo) {
    return { status: 'not-configured', currentVersion };
  }
  if (!REPO_REGEX.test(repo)) {
    return {
      status: 'error',
      currentVersion,
      message: 'GitHub 저장소 형식이 올바르지 않습니다. (예: username/CHU_Office)'
    };
  }

  try {
    const apiUrl = `https://api.github.com/repos/${repo}/releases/latest`;
    const release = await httpsGetJson(apiUrl, `CHU_Office/${currentVersion}`);
    const latestVersion = String(release.tag_name || release.name || '').replace(/^[vV]/, '').trim();
    const { zipAsset, dmgAsset } = pickAssets(release.assets);
    const isNewer = latestVersion && compareSemver(latestVersion, currentVersion) > 0;

    return {
      status: isNewer ? 'update-available' : 'up-to-date',
      currentVersion,
      latestVersion: latestVersion || currentVersion,
      releaseName: release.name || release.tag_name || '',
      releaseNotes: release.body || '',
      publishedAt: release.published_at || '',
      htmlUrl: release.html_url || `https://github.com/${repo}/releases`,
      zipAsset,
      dmgAsset
    };
  } catch (err) {
    if (err.statusCode === 404) {
      return {
        status: 'up-to-date',
        currentVersion,
        latestVersion: currentVersion,
        message: '아직 배포된 GitHub 릴리스가 없습니다.'
      };
    }
    return {
      status: 'error',
      currentVersion,
      message: err.message || '업데이트 확인 중 오류가 발생했습니다.'
    };
  }
}

function downloadFileWithRedirects(url, destPath, userAgent, onProgress, maxRedirects = 8) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      {
        timeout: 60000,
        headers: {
          'User-Agent': userAgent,
          Accept: 'application/octet-stream'
        }
      },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && maxRedirects > 0) {
          res.resume();
          const nextUrl = new URL(res.headers.location, url).toString();
          resolve(downloadFileWithRedirects(nextUrl, destPath, userAgent, onProgress, maxRedirects - 1));
          return;
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          reject(new Error(`다운로드 실패 (HTTP ${res.statusCode})`));
          return;
        }

        const total = parseInt(res.headers['content-length'] || '0', 10) || 0;
        let transferred = 0;
        fs.mkdirSync(path.dirname(destPath), { recursive: true });
        const fileStream = fs.createWriteStream(destPath);

        res.on('data', (chunk) => {
          transferred += chunk.length;
          if (typeof onProgress === 'function') {
            const percent = total > 0 ? Math.min(100, Math.round((transferred / total) * 100)) : -1;
            onProgress({ percent, transferred, total });
          }
        });

        res.pipe(fileStream);

        fileStream.on('finish', () => {
          fileStream.close(() => resolve(destPath));
        });
        fileStream.on('error', (err) => {
          try { fs.unlinkSync(destPath); } catch (_e) {}
          reject(err);
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error('다운로드 시간이 초과되었습니다.'));
    });
    req.on('error', reject);
  });
}

function findAppBundle(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory() && entry.name.endsWith('.app')) {
      return full;
    }
  }
  for (const entry of entries) {
    if (entry.isDirectory() && entry.name !== '__MACOSX') {
      const nested = findAppBundle(path.join(dir, entry.name));
      if (nested) return nested;
    }
  }
  return null;
}

function execFileAsync(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 60000 }, (err, stdout, stderr) => {
      if (err) reject(err);
      else resolve({ stdout, stderr });
    });
  });
}

function shellEscape(str) {
  return `'${String(str).replace(/'/g, `'\\''`)}'`;
}

async function downloadAndInstallUpdate(app, shell, asset, webContents) {
  if (!asset || !asset.url || !asset.name) {
    throw new Error('다운로드할 업데이트 파일 정보가 없습니다.');
  }

  const updateRoot = path.join(app.getPath('temp') || os.tmpdir(), 'chu-office-update');
  fs.mkdirSync(updateRoot, { recursive: true });
  const isDmg = asset.name.toLowerCase().endsWith('.dmg');
  let downloadDir = updateRoot;
  if (isDmg) {
    try {
      const downloadsDir = app.getPath('downloads');
      if (downloadsDir) {
        downloadDir = downloadsDir;
      }
    } catch (_err) {
      downloadDir = updateRoot;
    }
  }
  fs.mkdirSync(downloadDir, { recursive: true });
  const downloadPath = path.join(downloadDir, path.basename(asset.name));

  const sendProgress = (payload) => {
    if (webContents && !webContents.isDestroyed()) {
      webContents.send('updater:progress', payload);
    }
  };

  sendProgress({ percent: 0, transferred: 0, total: asset.size || 0 });
  await downloadFileWithRedirects(
    asset.url,
    downloadPath,
    `CHU_Office/${app.getVersion()}`,
    sendProgress
  );
  sendProgress({ percent: 100, transferred: asset.size || 0, total: asset.size || 0 });

  // Direct DMG mount & open on macOS for easy drag-to-Applications install
  if (process.platform === 'darwin' && isDmg) {
    const openErr = await shell.openPath(downloadPath);
    if (!openErr) {
      return {
        status: 'dmg-opened',
        filePath: downloadPath,
        message: 'DMG 설치 창이 열렸습니다. CHU_Office 아이콘을 Applications 폴더로 드래그해 설치해 주세요.'
      };
    }
    shell.showItemInFolder(downloadPath);
    return {
      status: 'downloaded',
      filePath: downloadPath,
      message: 'DMG 다운로드가 완료되었습니다. Finder에서 파일을 더블클릭해 설치해 주세요.'
    };
  }

  // Automatic self-replacement on macOS when running inside a packaged .app bundle
  const appMatch = process.execPath.match(/^(.*\.app)\/Contents\/MacOS\//);
  const isMacZip = process.platform === 'darwin' && downloadPath.toLowerCase().endsWith('.zip');

  if (isMacZip && appMatch) {
    const currentAppPath = appMatch[1];
    const parentDir = path.dirname(currentAppPath);
    const extractDir = path.join(updateRoot, 'extracted');

    try {
      fs.rmSync(extractDir, { recursive: true, force: true });
      fs.mkdirSync(extractDir, { recursive: true });
      await execFileAsync('ditto', ['-xk', downloadPath, extractDir]);

      const newAppPath = findAppBundle(extractDir);
      if (!newAppPath) {
        throw new Error('압축 파일 안에서 .app 번들을 찾지 못했습니다.');
      }

      // Check write permission to parent directory (e.g. /Applications)
      fs.accessSync(parentDir, fs.constants.W_OK);

      const backupPath = `${currentAppPath}.old`;
      const scriptPath = path.join(updateRoot, 'apply-update.sh');
      const pid = process.pid;

      const script = [
        '#!/bin/sh',
        'set -e',
        `PID=${pid}`,
        `CURRENT=${shellEscape(currentAppPath)}`,
        `BACKUP=${shellEscape(backupPath)}`,
        `NEW_APP=${shellEscape(newAppPath)}`,
        `WORKDIR=${shellEscape(updateRoot)}`,
        'i=0',
        'while kill -0 "$PID" 2>/dev/null && [ $i -lt 30 ]; do',
        '  sleep 0.5',
        '  i=$((i + 1))',
        'done',
        'rm -rf "$BACKUP"',
        'mv "$CURRENT" "$BACKUP"',
        'mv "$NEW_APP" "$CURRENT"',
        'xattr -dr com.apple.quarantine "$CURRENT" 2>/dev/null || true',
        'rm -rf "$BACKUP"',
        'open -n "$CURRENT"',
        'rm -rf "$WORKDIR"'
      ].join('\n') + '\n';

      fs.writeFileSync(scriptPath, script, { mode: 0o755 });
      const child = spawn('/bin/sh', [scriptPath], {
        detached: true,
        stdio: 'ignore'
      });
      child.unref();

      setTimeout(() => app.quit(), 400);
      return { status: 'relaunching', filePath: downloadPath };
    } catch (err) {
      shell.showItemInFolder(downloadPath);
      return {
        status: 'manual-install',
        filePath: downloadPath,
        message: `자동 교체 권한이 없거나 압축 해제에 실패했습니다. 다운로드된 파일을 Finder에서 열어 직접 교체해 주세요. (${err.message})`
      };
    }
  }

  // Non-macOS, DMG, or dev mode: reveal downloaded file
  shell.showItemInFolder(downloadPath);
  return {
    status: 'downloaded',
    filePath: downloadPath,
    message: '업데이트 파일이 다운로드되었습니다. 폴더에서 파일을 실행해 설치해 주세요.'
  };
}

module.exports = {
  parseSemver,
  compareSemver,
  loadSettings,
  saveSettings,
  checkForUpdates,
  downloadAndInstallUpdate
};
