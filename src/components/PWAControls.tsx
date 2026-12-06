import React, { useEffect, useState } from 'react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';
import {
  CONFIGURED_GITHUB_REPO,
  DEFAULT_APP_ID,
  WEB_APP_VERSION,
  WEB_BUILD_TIMESTAMP,
} from '../lib/appVersion';
import { wakeUpDatabase } from '../lib/supabase';

export interface NativeBridgeVersionInfo {
  appId?: string;
  appName?: string;
  versionCode?: number;
  versionName?: string;
  platform?: string;
}

interface NativeBridgeInterface {
  getNativeVersion?: () => string;
  getVersionCode?: () => number;
  getVersionName?: () => string;
  openExternalUrl?: (httpsUrl: string) => boolean;
}

declare global {
  interface Window {
    MeuAppNativeBridge?: NativeBridgeInterface;
    MeuBarNativeBridge?: NativeBridgeInterface;
  }
}

interface AppUpdateApiPayload {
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

const REPO_SLUG_STORAGE_KEY = 'meubar_github_repo_slug_v1';
const SAFE_REPO_RE = /^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/;
const SAFE_GITHUB_APK_RE = /^https:\/\/github\.com\/[^\s"'<>]+\.apk(?:\?[^\s"'<>]*)?$/i;

export function readNativeBridgeVersion(): NativeBridgeVersionInfo | null {
  if (typeof window === 'undefined') return null;
  const bridge = window.MeuAppNativeBridge || window.MeuBarNativeBridge;
  if (!bridge) return null;

  try {
    if (typeof bridge.getNativeVersion === 'function') {
      const raw = bridge.getNativeVersion();
      if (raw) {
        const parsed = JSON.parse(raw) as NativeBridgeVersionInfo;
        if (parsed && typeof parsed === 'object') return parsed;
      }
    }
  } catch {
    // fallback abaixo caso getNativeVersion retorne string simples
  }

  const versionName =
    typeof bridge.getVersionName === 'function' ? bridge.getVersionName() : undefined;
  const versionCode =
    typeof bridge.getVersionCode === 'function' ? bridge.getVersionCode() : undefined;

  if (versionName || versionCode) {
    return {
      appId: DEFAULT_APP_ID,
      versionName,
      versionCode,
      platform: 'android',
    };
  }
  return null;
}

function compareSemver(a?: string | null, b?: string | null): number {
  const pa = String(a || '')
    .replace(/^v/i, '')
    .split('.')
    .map((n) => Number.parseInt(n.replace(/\D+/g, ''), 10) || 0);
  const pb = String(b || '')
    .replace(/^v/i, '')
    .split('.')
    .map((n) => Number.parseInt(n.replace(/\D+/g, ''), 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

function formatDatePtBr(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const AppUpdatesModal: React.FC<{
  onCloudSync?: () => Promise<void>;
  onClose: () => void;
  onToast?: (msg: string) => void;
}> = ({ onCloudSync, onClose, onToast }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [nativeInfo, setNativeInfo] = useState<NativeBridgeVersionInfo | null>(() =>
    readNativeBridgeVersion()
  );
  const [repoInput, setRepoInput] = useState<string>(() => {
    try {
      return localStorage.getItem(REPO_SLUG_STORAGE_KEY) || CONFIGURED_GITHUB_REPO || '';
    } catch {
      return CONFIGURED_GITHUB_REPO || '';
    }
  });
  const [showRepoConfig, setShowRepoConfig] = useState(false);
  const [checking, setChecking] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [updateData, setUpdateData] = useState<AppUpdateApiPayload | null>(null);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const checkUpdates = async (customRepo?: string) => {
    setChecking(true);
    setErrorMsg('');
    setStatusMsg('');
    setNativeInfo(readNativeBridgeVersion());

    const trimmedRepo = (customRepo !== undefined ? customRepo : repoInput).trim();
    if (trimmedRepo && !SAFE_REPO_RE.test(trimmedRepo)) {
      setChecking(false);
      setErrorMsg('Formato do repositório inválido. Use usuario/repositorio.');
      return;
    }

    try {
      if (trimmedRepo) {
        localStorage.setItem(REPO_SLUG_STORAGE_KEY, trimmedRepo);
      } else {
        localStorage.removeItem(REPO_SLUG_STORAGE_KEY);
      }
    } catch {
      // ignore localStorage errors
    }

    try {
      const qs = trimmedRepo ? `?repo=${encodeURIComponent(trimmedRepo)}` : '';
      const res = await fetch(`/api/app-update${qs}`, {
        method: 'GET',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      const data = (await res.json()) as AppUpdateApiPayload;
      setUpdateData(data);

      if (!res.ok || !data.ok) {
        setErrorMsg(data.error || 'Não foi possível verificar as releases agora.');
      } else if (!data.configured) {
        setStatusMsg('Informe o repositório GitHub (ex: usuario/meu-bar) para consultar novos APKs.');
      } else if (!data.apkDownloadUrl) {
        setStatusMsg('Nenhum arquivo .apk publicado na última release ainda.');
      } else {
        setStatusMsg('Release consultada com sucesso na nuvem!');
      }
    } catch {
      setErrorMsg('Sem resposta de /api/app-update. Verifique sua conexão e tente novamente.');
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    void checkUpdates();
  }, []);

  const handleCloudSyncAndReload = async () => {
    setSyncing(true);
    setErrorMsg('');
    setStatusMsg('Acordando servidor e baixando arquivos mais recentes…');
    try {
      await wakeUpDatabase(10000);
      if (onCloudSync) {
        await onCloudSync();
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.update().catch(() => undefined)));
      }
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(
          keys
            .filter((k) => k.includes('html') || k.includes('bundles'))
            .map((k) => caches.delete(k).catch(() => false))
        );
      }
      onToast?.('Dados sincronizados! Recarregando tela atualizada…');
      window.location.reload();
    } catch {
      setSyncing(false);
      setErrorMsg('Erro ao sincronizar caches. Tente recarregar a página.');
    }
  };

  const safeApkUrl =
    updateData?.apkDownloadUrl && SAFE_GITHUB_APK_RE.test(updateData.apkDownloadUrl)
      ? updateData.apkDownloadUrl
      : null;

  const hasApkNewer = (() => {
    if (!updateData?.targetNativeVersion && !updateData?.targetVersionCode) return false;
    if (!nativeInfo) return Boolean(safeApkUrl);
    if (
      typeof nativeInfo.versionCode === 'number' &&
      typeof updateData.targetVersionCode === 'number'
    ) {
      return updateData.targetVersionCode > nativeInfo.versionCode;
    }
    return compareSemver(updateData.targetNativeVersion, nativeInfo.versionName) > 0;
  })();

  const handleDownloadApk = () => {
    if (!safeApkUrl) {
      onToast?.('Nenhum APK publicado ainda. Confira as instruções abaixo.');
      setShowRepoConfig(true);
      return;
    }
    const bridge = window.MeuAppNativeBridge || window.MeuBarNativeBridge;
    if (bridge && typeof bridge.openExternalUrl === 'function') {
      const opened = bridge.openExternalUrl(safeApkUrl);
      if (opened) {
        onToast?.('Abrindo instalador do APK no Android…');
        return;
      }
    }
    // Fallback seguro no navegador sem usar window.open
    const link = document.createElement('a');
    link.href = safeApkUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    link.remove();
    onToast?.('Download do APK iniciado!');
  };

  return (
    <div className="ov" onClick={onClose}>
      <div className="w narrow" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="b g sm" onClick={onClose}>
          ← Voltar
        </button>

        <h1 className="mt-4">📱 Atualizações & APK</h1>
        <p className="mu">
          Arquitetura híbrida: atualizações de tela e regras na nuvem chegam automaticamente sem
          precisar reinstalar o APK.
        </p>

        {/* Comparativo Web vs Nativo vs GitHub */}
        <div className="panel space-y-3 mt-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="rounded-xl p-3 bg-[var(--s2)] border border-[var(--bd)]">
              <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--mut)]">
                Versão Web (Nuvem)
              </div>
              <div className="text-lg font-extrabold text-[var(--ok)] mt-0.5 tabular-nums">
                v{updateData?.webVersion || WEB_APP_VERSION}
              </div>
              <div className="text-[11px] text-[var(--mut)] mt-0.5">
                Sync nuvem: {formatDatePtBr(updateData?.lastCloudSyncAt || WEB_BUILD_TIMESTAMP)}
              </div>
            </div>

            <div className="rounded-xl p-3 bg-[var(--s2)] border border-[var(--bd)]">
              <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--mut)]">
                Versão Nativa (Aparelho)
              </div>
              <div className="text-lg font-extrabold mt-0.5 tabular-nums">
                {nativeInfo
                  ? `v${nativeInfo.versionName || '?'} (Build ${nativeInfo.versionCode ?? '?'})`
                  : isInstalled
                    ? 'PWA Instalado'
                    : 'Navegador Web'}
              </div>
              <div className="text-[11px] text-[var(--mut)] mt-0.5">
                {nativeInfo
                  ? `ID: ${nativeInfo.appId || DEFAULT_APP_ID}`
                  : 'Use o botão abaixo para instalar ou baixar APK'}
              </div>
            </div>
          </div>

          {/* Última Release APK */}
          <div className="rounded-xl p-3 bg-[var(--s2)] border border-[var(--bd)] space-y-1.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs font-bold uppercase tracking-wider text-[var(--ac)]">
                Último APK no GitHub Releases
              </span>
              {updateData?.targetNativeVersion ? (
                <span
                  className={`chip !py-0.5 !px-2 !text-[11px] ${
                    hasApkNewer ? 'on' : 'st1'
                  }`}
                >
                  {hasApkNewer
                    ? `🆕 Nova versão v${updateData.targetNativeVersion}${
                        updateData.targetVersionCode ? ` (${updateData.targetVersionCode})` : ''
                      }`
                    : `✓ v${updateData.targetNativeVersion}${
                        updateData.targetVersionCode ? ` (Build ${updateData.targetVersionCode})` : ''
                      }`}
                </span>
              ) : (
                <span className="text-xs text-[var(--mut)]">Sem release carregada</span>
              )}
            </div>

            {updateData?.releaseTitle && (
              <div className="text-sm font-bold">{updateData.releaseTitle}</div>
            )}
            <div className="text-xs text-[var(--mut)] whitespace-pre-line">
              {updateData?.releaseNotes ||
                'Clique em "Conferir Atualização" para buscar a última release pública no GitHub.'}
            </div>
            {updateData?.releasePublishedAt && (
              <div className="text-[11px] text-[var(--mut)]">
                Publicado em: {formatDatePtBr(updateData.releasePublishedAt)}
              </div>
            )}
          </div>

          {/* 3 Botões Principais */}
          <div className="space-y-2 pt-1">
            <button
              type="button"
              className="b g full"
              disabled={checking || syncing}
              onClick={() => void checkUpdates()}
            >
              {checking ? '🔄 Consultando GitHub Releases…' : '🔄 Conferir Atualização'}
            </button>

            <button
              type="button"
              className="b g full"
              disabled={checking || syncing}
              onClick={() => void handleCloudSyncAndReload()}
            >
              {syncing
                ? '☁️ Sincronizando dados e recarregando…'
                : '☁️ Sincronizar Dados na Nuvem / Recarregar Web'}
            </button>

            <button
              type="button"
              className="b ok full"
              disabled={checking || syncing}
              onClick={handleDownloadApk}
            >
              {safeApkUrl
                ? '📲 Baixar e Instalar APK'
                : '📲 Baixar e Instalar APK (configurar repositório)'}
            </button>
          </div>

          {statusMsg && <p className="ok-txt text-xs !mb-0">{statusMsg}</p>}
          {errorMsg && <p className="err text-xs !mb-0">{errorMsg}</p>}

          {/* Instalação PWA no navegador se aplicável */}
          {!nativeInfo && !isInstalled && (isInstallable || isIOS) && (
            <div className="pt-2 border-t border-[var(--bd)] flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs text-[var(--mut)]">
                {isIOS
                  ? 'No iPhone/iPad: toque em Compartilhar → Adicionar à Tela de Início.'
                  : 'Ou instale direto como Web App (PWA) sem arquivo APK.'}
              </span>
              {isInstallable && (
                <button type="button" className="b sm" onClick={() => void install()}>
                  Instalar PWA
                </button>
              )}
            </div>
          )}

          {/* Configuração opcional do repositório GitHub */}
          <div className="pt-2 border-t border-[var(--bd)]">
            <button
              type="button"
              className="text-xs text-[var(--ac)] bg-transparent border-0 p-0 cursor-pointer underline"
              onClick={() => setShowRepoConfig((v) => !v)}
            >
              {showRepoConfig
                ? 'Ocultar configuração do repositório GitHub'
                : `Configurar repositório GitHub${repoInput ? ` (${repoInput})` : ''}`}
            </button>

            {showRepoConfig && (
              <div className="mt-2 space-y-2">
                <label className="!mt-0 text-xs">
                  Repositório GitHub (usuario/repositorio)
                </label>
                <div className="row">
                  <input
                    type="text"
                    value={repoInput}
                    onChange={(e) => setRepoInput(e.target.value)}
                    placeholder="ex: seuusuario/meu-bar"
                    className="grow !mt-0"
                  />
                  <button
                    type="button"
                    className="b sm shrink-0"
                    disabled={checking}
                    onClick={() => void checkUpdates(repoInput)}
                  >
                    Salvar e buscar
                  </button>
                </div>
                <p className="mu text-[11px] !mb-0">
                  Regra de ouro ao gerar novo APK no GitHub Actions: mantenha o mesmo{' '}
                  <b>app_id</b> (<code>{DEFAULT_APP_ID}</code>) e sempre aumente o{' '}
                  <b>version_code</b> para atualizar por cima sem perder dados.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export const PWAInstallButton: React.FC<{
  variant?: 'pill' | 'row' | 'button' | 'card';
}> = ({ variant = 'pill' }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled || readNativeBridgeVersion()) {
    if (variant === 'card') {
      return (
        <div className="rounded-xl border border-white/10 bg-black/20 p-3 text-xs text-[var(--ok)] font-semibold">
          ✓ Aplicativo já instalado neste dispositivo
        </div>
      );
    }
    return null;
  }

  // Em variantes compactas da barra superior, só aparece se houver prompt nativo ou iOS
  if ((variant === 'pill' || variant === 'button') && !isInstallable && !isIOS) {
    return null;
  }

  const handleClick = () => {
    if (isInstallable) {
      void install();
    } else {
      setShowGuide(true);
    }
  };

  return (
    <>
      {variant === 'card' ? (
        <div className="rounded-xl border border-white/10 bg-black/20 p-3 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-sm font-bold text-[var(--fg)]">
              Baixar Meu Bar Grátis (App)
            </div>
            <div className="text-xs text-[var(--mut)] mt-0.5">
              {isInstallable
                ? 'Instalação direta em 1 toque (Android / PC / Mac)'
                : isIOS
                  ? 'Adicionar à tela inicial do iPhone / iPad pelo Safari'
                  : 'Instale grátis na tela inicial sem ocupar memória'}
            </div>
          </div>
          <button
            type="button"
            className="b sm shrink-0 whitespace-nowrap"
            onClick={handleClick}
          >
            {isInstallable ? 'Instalar agora' : 'Como instalar'}
          </button>
        </div>
      ) : variant === 'row' ? (
        <button type="button" className="menu-row-item" onClick={handleClick}>
          <div className="menu-row-text">
            <div className="menu-row-title">📲 Baixar / Instalar Meu Bar Grátis</div>
            <div className="menu-row-sub">
              {isIOS
                ? 'Adicionar à tela inicial do iPhone / iPad'
                : 'Instale como aplicativo na tela inicial (Android / Desktop)'}
            </div>
          </div>
          <span className="menu-row-chev">›</span>
        </button>
      ) : variant === 'button' ? (
        <button type="button" className="b sm" onClick={handleClick}>
          📲 Baixar app grátis
        </button>
      ) : (
        <button type="button" className="bar-switcher-pill" onClick={handleClick}>
          📲 Instalar
        </button>
      )}

      {showGuide && (
        <div className="ov" onClick={() => setShowGuide(false)}>
          <div className="w narrow" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="b g sm" onClick={() => setShowGuide(false)}>
              ← Voltar
            </button>
            <h1 className="mt-4">Instalar Meu Bar Grátis</h1>
            <div className="panel space-y-3 text-sm">
              {isIOS ? (
                <p className="mu">
                  <b>No iPhone / iPad (Safari):</b>
                  <br />
                  1. Toque no botão <b>Compartilhar</b> na barra inferior do Safari.
                  <br />
                  2. Role para baixo e toque em <b>Adicionar à Tela de Início</b>.
                  <br />
                  3. Toque em <b>Adicionar</b> para abrir em tela cheia como aplicativo.
                </p>
              ) : (
                <>
                  <p className="mu">
                    <b>No Android (Chrome / Edge):</b>
                    <br />
                    1. Toque no menu <b>⋮</b> no canto superior direito do navegador.
                    <br />
                    2. Toque em <b>Instalar aplicativo</b> ou <b>Adicionar à tela inicial</b>.
                  </p>
                  <p className="mu">
                    <b>No Computador (Chrome / Edge):</b>
                    <br />
                    Clique no ícone de <b>Instalar (tela com seta)</b> no canto direito da barra de endereços.
                  </p>
                </>
              )}
              <button
                type="button"
                className="b full mt-2"
                onClick={() => setShowGuide(false)}
              >
                Entendi
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div className="offline-pill" role="status" aria-live="polite">
      <span className="offline-dot" />
      <span>Modo offline — usando cache</span>
    </div>
  );
};
