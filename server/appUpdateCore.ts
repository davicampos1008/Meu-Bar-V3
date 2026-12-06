const GITHUB_REPO_SLUG_RE = /^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/;
const GITHUB_APK_URL_RE = /^https:\/\/github\.com\/[^\s"'<>]+\.apk(?:\?[^\s"'<>]*)?$/i;
const GITHUB_PAGE_URL_RE = /^https:\/\/github\.com\/[^\s"'<>]+$/i;

export const SERVER_WEB_APP_VERSION = '2.4.0';

export interface AppUpdateResponse {
  ok: boolean;
  configured: boolean;
  repo: string | null;
  webVersion: string;
  targetNativeVersion: string | null;
  targetVersionCode: number | null;
  lastCloudSyncAt: string;
  releasePublishedAt: string | null;
  releaseTag: string | null;
  releaseTitle: string | null;
  releaseNotes: string;
  apkDownloadUrl: string | null;
  releasePageUrl: string | null;
  error?: string;
}

interface GitHubReleaseAsset {
  name?: string;
  browser_download_url?: string;
  size?: number;
}

interface GitHubLatestRelease {
  tag_name?: string;
  name?: string;
  body?: string;
  html_url?: string;
  published_at?: string;
  assets?: GitHubReleaseAsset[];
}

export function isValidGitHubRepoSlug(slug: string): boolean {
  const trimmed = slug.trim();
  if (!trimmed || trimmed.includes('..') || trimmed.length > 140) return false;
  return GITHUB_REPO_SLUG_RE.test(trimmed);
}

export function isSafeGitHubApkUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  return GITHUB_APK_URL_RE.test(url.trim());
}

function parseVersionParts(
  tagName: string | undefined,
  title: string | undefined,
  body: string | undefined
): { versionName: string | null; versionCode: number | null } {
  const combined = `${tagName || ''} ${title || ''} ${body || ''}`;
  const semverMatch =
    (tagName || '').match(/(\d+\.\d+\.\d+)/) ||
    (title || '').match(/(\d+\.\d+\.\d+)/);
  const codeMatch =
    (tagName || '').match(/-c(\d+)/i) ||
    combined.match(/versionCode\s*[:=]\s*(\d+)/i) ||
    combined.match(/Build\s+(\d+)/i);

  const versionName = semverMatch ? semverMatch[1] : tagName ? tagName.replace(/^v/i, '').split('-c')[0] : null;
  const versionCode = codeMatch ? Number.parseInt(codeMatch[1], 10) : null;
  return {
    versionName: versionName || null,
    versionCode: versionCode && Number.isFinite(versionCode) ? versionCode : null,
  };
}

export async function fetchAppUpdateInfo(requestedRepo?: string | null): Promise<{
  status: number;
  body: AppUpdateResponse;
}> {
  const nowIso = new Date().toISOString();
  const envRepo = String(
    process.env.GITHUB_REPO_SLUG || process.env.VITE_GITHUB_REPO_SLUG || ''
  ).trim();

  const candidateRepo = (requestedRepo || '').trim() || envRepo;

  if (!candidateRepo) {
    return {
      status: 200,
      body: {
        ok: true,
        configured: false,
        repo: null,
        webVersion: SERVER_WEB_APP_VERSION,
        targetNativeVersion: null,
        targetVersionCode: null,
        lastCloudSyncAt: nowIso,
        releasePublishedAt: null,
        releaseTag: null,
        releaseTitle: null,
        releaseNotes:
          'Informe o repositório GitHub (usuario/repositorio) ou configure GITHUB_REPO_SLUG para consultar o último APK publicado.',
        apkDownloadUrl: null,
        releasePageUrl: null,
      },
    };
  }

  if (!isValidGitHubRepoSlug(candidateRepo)) {
    return {
      status: 400,
      body: {
        ok: false,
        configured: false,
        repo: null,
        webVersion: SERVER_WEB_APP_VERSION,
        targetNativeVersion: null,
        targetVersionCode: null,
        lastCloudSyncAt: nowIso,
        releasePublishedAt: null,
        releaseTag: null,
        releaseTitle: null,
        releaseNotes: 'Formato de repositório inválido. Use exatamente usuario/repositorio.',
        apkDownloadUrl: null,
        releasePageUrl: null,
        error: 'Repositório inválido. Use o formato usuario/repositorio.',
      },
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'MeuBar-Hybrid-Updater/1.0',
    };
    const token = String(process.env.GITHUB_TOKEN || '').trim();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const ghUrl = `https://api.github.com/repos/${candidateRepo}/releases/latest`;
    const ghRes = await fetch(ghUrl, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });

    if (ghRes.status === 404) {
      return {
        status: 200,
        body: {
          ok: true,
          configured: true,
          repo: candidateRepo,
          webVersion: SERVER_WEB_APP_VERSION,
          targetNativeVersion: null,
          targetVersionCode: null,
          lastCloudSyncAt: nowIso,
          releasePublishedAt: null,
          releaseTag: null,
          releaseTitle: null,
          releaseNotes:
            'Nenhuma release de APK encontrada ainda neste repositório. Rode o workflow "Build Android APK" no GitHub Actions.',
          apkDownloadUrl: null,
          releasePageUrl: `https://github.com/${candidateRepo}/releases`,
        },
      };
    }

    if (!ghRes.ok) {
      return {
        status: 502,
        body: {
          ok: false,
          configured: true,
          repo: candidateRepo,
          webVersion: SERVER_WEB_APP_VERSION,
          targetNativeVersion: null,
          targetVersionCode: null,
          lastCloudSyncAt: nowIso,
          releasePublishedAt: null,
          releaseTag: null,
          releaseTitle: null,
          releaseNotes: `GitHub retornou status ${ghRes.status} ao consultar a última release.`,
          apkDownloadUrl: null,
          releasePageUrl: null,
          error: `Falha ao consultar releases no GitHub (HTTP ${ghRes.status}).`,
        },
      };
    }

    const release = (await ghRes.json()) as GitHubLatestRelease;
    const assets = Array.isArray(release.assets) ? release.assets : [];
    const apkAsset = assets.find(
      (a) =>
        typeof a.name === 'string' &&
        a.name.toLowerCase().endsWith('.apk') &&
        isSafeGitHubApkUrl(a.browser_download_url)
    );

    const safeApkUrl =
      apkAsset && isSafeGitHubApkUrl(apkAsset.browser_download_url)
        ? apkAsset.browser_download_url.trim()
        : null;
    const safeReleasePage =
      typeof release.html_url === 'string' && GITHUB_PAGE_URL_RE.test(release.html_url.trim())
        ? release.html_url.trim()
        : `https://github.com/${candidateRepo}/releases`;

    const parsed = parseVersionParts(release.tag_name, release.name, release.body);

    return {
      status: 200,
      body: {
        ok: true,
        configured: true,
        repo: candidateRepo,
        webVersion: SERVER_WEB_APP_VERSION,
        targetNativeVersion: parsed.versionName,
        targetVersionCode: parsed.versionCode,
        lastCloudSyncAt: nowIso,
        releasePublishedAt: release.published_at || null,
        releaseTag: release.tag_name || null,
        releaseTitle: release.name || release.tag_name || null,
        releaseNotes: (release.body || '').trim() || 'Sem notas adicionais nesta release.',
        apkDownloadUrl: safeApkUrl,
        releasePageUrl: safeReleasePage,
      },
    };
  } catch (err) {
    return {
      status: 502,
      body: {
        ok: false,
        configured: true,
        repo: candidateRepo,
        webVersion: SERVER_WEB_APP_VERSION,
        targetNativeVersion: null,
        targetVersionCode: null,
        lastCloudSyncAt: nowIso,
        releasePublishedAt: null,
        releaseTag: null,
        releaseTitle: null,
        releaseNotes: 'Tempo limite ou erro de rede ao consultar o GitHub Releases.',
        apkDownloadUrl: null,
        releasePageUrl: null,
        error: err instanceof Error ? err.message : 'Erro ao consultar GitHub Releases.',
      },
    };
  } finally {
    clearTimeout(timer);
  }
}
