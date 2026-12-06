#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const ANDROID_DIR = path.join(ROOT, 'android');
const APP_DIR = path.join(ANDROID_DIR, 'app');

if (!fs.existsSync(APP_DIR)) {
  console.error('Diretório android/app não encontrado. Rode "npx cap add android && npx cap sync android" antes.');
  process.exit(1);
}

const rawAppName = (process.env.APP_NAME || 'Meu Bar').trim() || 'Meu Bar';
const rawAppId = (process.env.APP_ID || 'com.meubar.app').trim() || 'com.meubar.app';
const rawServerUrl = (process.env.SERVER_URL || 'https://meu-bar-v3.vercel.app').trim();
const rawVersionCode = Number.parseInt(String(process.env.VERSION_CODE || '1').trim(), 10);
const rawVersionName = (process.env.VERSION_NAME || '2.4.0').trim() || '2.4.0';

if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(rawAppId)) {
  console.error(`APP_ID inválido: "${rawAppId}". Use formato reverso ex: com.meubar.app`);
  process.exit(1);
}
if (!Number.isInteger(rawVersionCode) || rawVersionCode < 1) {
  console.error(`VERSION_CODE inválido: "${process.env.VERSION_CODE}". Deve ser inteiro >= 1.`);
  process.exit(1);
}
if (!/^https:\/\/[a-zA-Z0-9.-]+(:\d+)?(\/.*)?$/.test(rawServerUrl)) {
  console.error(`SERVER_URL inválida: "${rawServerUrl}". Informe URL HTTPS válida.`);
  process.exit(1);
}

function escapeXml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, "\\'");
}

function escapeJava(str) {
  return str.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

// 1) Atualiza capacitor.config.json raiz e assets copiados no Android
const capConfig = {
  appId: rawAppId,
  appName: rawAppName,
  webDir: 'dist',
  bundledWebRuntime: false,
  server: {
    url: rawServerUrl,
    cleartext: false,
    androidScheme: 'https',
  },
  android: {
    allowMixedContent: false,
    backgroundColor: '#120d0c',
  },
};

fs.writeFileSync(
  path.join(ROOT, 'capacitor.config.json'),
  JSON.stringify(capConfig, null, 2) + '\n',
  'utf8'
);

const androidCapAsset = path.join(APP_DIR, 'src/main/assets/capacitor.config.json');
if (fs.existsSync(path.dirname(androidCapAsset))) {
  fs.writeFileSync(androidCapAsset, JSON.stringify(capConfig, null, 2) + '\n', 'utf8');
}

// 2) Atualiza android/app/build.gradle (applicationId, versionCode, versionName)
const buildGradlePath = path.join(APP_DIR, 'build.gradle');
if (fs.existsSync(buildGradlePath)) {
  let gradle = fs.readFileSync(buildGradlePath, 'utf8');
  gradle = gradle.replace(/applicationId\s+"[^"]*"/, `applicationId "${rawAppId}"`);
  if (/versionCode\s+\d+/.test(gradle)) {
    gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${rawVersionCode}`);
  } else {
    gradle = gradle.replace(
      /(applicationId\s+"[^"]*")/,
      `$1\n        versionCode ${rawVersionCode}`
    );
  }
  if (/versionName\s+"[^"]*"/.test(gradle)) {
    gradle = gradle.replace(/versionName\s+"[^"]*"/, `versionName "${rawVersionName}"`);
  } else {
    gradle = gradle.replace(
      /(versionCode\s+\d+)/,
      `$1\n        versionName "${rawVersionName}"`
    );
  }
  fs.writeFileSync(buildGradlePath, gradle, 'utf8');
}

// 3) Atualiza strings.xml
const stringsXmlPath = path.join(APP_DIR, 'src/main/res/values/strings.xml');
if (fs.existsSync(stringsXmlPath)) {
  const safeNameXml = escapeXml(rawAppName);
  let xml = fs.readFileSync(stringsXmlPath, 'utf8');
  const setXmlString = (key, val) => {
    const re = new RegExp(`<string name="${key}">[\\s\\S]*?</string>`);
    if (re.test(xml)) {
      xml = xml.replace(re, `<string name="${key}">${val}</string>`);
    } else {
      xml = xml.replace('</resources>', `    <string name="${key}">${val}</string>\n</resources>`);
    }
  };
  setXmlString('app_name', safeNameXml);
  setXmlString('title_activity_main', safeNameXml);
  setXmlString('package_name', rawAppId);
  setXmlString('custom_url_scheme', rawAppId);
  fs.writeFileSync(stringsXmlPath, xml, 'utf8');
}

// 4) Injeta permissões necessárias no AndroidManifest.xml sem duplicar
const manifestPath = path.join(APP_DIR, 'src/main/AndroidManifest.xml');
if (fs.existsSync(manifestPath)) {
  let manifest = fs.readFileSync(manifestPath, 'utf8');
  const requiredPermissions = [
    'android.permission.INTERNET',
    'android.permission.ACCESS_NETWORK_STATE',
    'android.permission.ACCESS_WIFI_STATE',
    'android.permission.CHANGE_WIFI_STATE',
    'android.permission.CAMERA',
    'android.permission.RECORD_AUDIO',
    'android.permission.MODIFY_AUDIO_SETTINGS',
    'android.permission.ACCESS_FINE_LOCATION',
    'android.permission.ACCESS_COARSE_LOCATION',
    'android.permission.REQUEST_INSTALL_PACKAGES',
    'android.permission.POST_NOTIFICATIONS',
  ];

  const missingTags = requiredPermissions
    .filter((perm) => !manifest.includes(`"${perm}"`))
    .map((perm) => `    <uses-permission android:name="${perm}" />`);

  if (missingTags.length > 0) {
    manifest = manifest.replace(
      /<application\b/,
      `${missingTags.join('\n')}\n\n    <application`
    );
  }

  // Garante usesCleartextTraffic=false explícito na tag application
  if (!manifest.includes('android:usesCleartextTraffic=')) {
    manifest = manifest.replace(
      /<application\b/,
      '<application android:usesCleartextTraffic="false"'
    );
  }
  fs.writeFileSync(manifestPath, manifest, 'utf8');
}

// 5) Copia ícones em mipmap-* (ic_launcher, ic_launcher_round, ic_launcher_foreground)
const resDir = path.join(APP_DIR, 'src/main/res');
const icon512 = path.join(ROOT, 'public/icons/icon-512.png');
const icon192 = path.join(ROOT, 'public/icons/icon-192.png');
const iconMaskable = path.join(ROOT, 'public/icons/icon-512-maskable.png');
const iconLogo = path.join(ROOT, 'public/logo.png');

const bestIcon = [icon512, icon192, iconLogo].find((p) => fs.existsSync(p));
const bestSmallIcon = [icon192, icon512, iconLogo].find((p) => fs.existsSync(p));
const bestFgIcon = [iconMaskable, icon512, iconLogo].find((p) => fs.existsSync(p));

if (bestIcon) {
  const densities = [
    { dir: 'mipmap-mdpi', src: bestSmallIcon || bestIcon },
    { dir: 'mipmap-hdpi', src: bestSmallIcon || bestIcon },
    { dir: 'mipmap-xhdpi', src: bestIcon },
    { dir: 'mipmap-xxhdpi', src: bestIcon },
    { dir: 'mipmap-xxxhdpi', src: bestIcon },
  ];
  for (const d of densities) {
    const targetDir = path.join(resDir, d.dir);
    fs.mkdirSync(targetDir, { recursive: true });
    fs.copyFileSync(d.src, path.join(targetDir, 'ic_launcher.png'));
    fs.copyFileSync(d.src, path.join(targetDir, 'ic_launcher_round.png'));
    if (bestFgIcon) {
      fs.copyFileSync(bestFgIcon, path.join(targetDir, 'ic_launcher_foreground.png'));
    }
  }
}

// 6) Gera MainActivity.java customizada (BridgeWebChromeClient SEMPRE no onCreate, nunca no onResume)
const javaRoot = path.join(APP_DIR, 'src/main/java');
const packageParts = rawAppId.split('.');
const targetPackageDir = path.join(javaRoot, ...packageParts);

// Remove eventual MainActivity antiga de outro packageId
function cleanOldMainActivities(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      cleanOldMainActivities(full);
    } else if (entry.name === 'MainActivity.java' && path.dirname(full) !== targetPackageDir) {
      fs.unlinkSync(full);
    }
  }
}
cleanOldMainActivities(javaRoot);
fs.mkdirSync(targetPackageDir, { recursive: true });

const mainActivityJava = `package ${rawAppId};

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.AudioManager;
import android.net.ConnectivityManager;
import android.net.NetworkInfo;
import android.net.Uri;
import android.net.wifi.WifiInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private static final int PERMISSION_REQUEST_CODE = 4201;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        if (getBridge() != null && getBridge().getWebView() != null) {
            WebView webView = getBridge().getWebView();
            WebSettings settings = webView.getSettings();
            settings.setJavaScriptEnabled(true);
            settings.setDomStorageEnabled(true);
            settings.setDatabaseEnabled(true);
            settings.setMediaPlaybackRequiresUserGesture(false);

            // Configura BridgeWebChromeClient SEMPRE no onCreate (nunca no onResume) para evitar crash no Capacitor/AndroidX
            webView.setWebChromeClient(new BridgeWebChromeClient(getBridge()));

            MeuAppNativeBridge bridgeInterface = new MeuAppNativeBridge();
            webView.addJavascriptInterface(bridgeInterface, "MeuAppNativeBridge");
            webView.addJavascriptInterface(bridgeInterface, "MeuBarNativeBridge");
        }
    }

    public class MeuAppNativeBridge {
        @JavascriptInterface
        public String getNativeVersion() {
            try {
                JSONObject json = new JSONObject();
                json.put("appId", "${escapeJava(rawAppId)}");
                json.put("appName", "${escapeJava(rawAppName)}");
                json.put("versionCode", ${rawVersionCode});
                json.put("versionName", "${escapeJava(rawVersionName)}");
                json.put("platform", "android");
                return json.toString();
            } catch (Exception e) {
                return "{\\"versionCode\\":${rawVersionCode},\\"versionName\\":\\"${escapeJava(rawVersionName)}\\"}";
            }
        }

        @JavascriptInterface
        public int getVersionCode() {
            return ${rawVersionCode};
        }

        @JavascriptInterface
        public String getVersionName() {
            return "${escapeJava(rawVersionName)}";
        }

        @JavascriptInterface
        public boolean openExternalUrl(String httpsUrl) {
            if (httpsUrl == null) return false;
            String trimmed = httpsUrl.trim();
            if (!trimmed.startsWith("https://")) {
                return false;
            }
            try {
                Uri parsed = Uri.parse(trimmed);
                if (parsed == null || !"https".equalsIgnoreCase(parsed.getScheme()) || parsed.getHost() == null) {
                    return false;
                }
                Intent intent = new Intent(Intent.ACTION_VIEW, parsed);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(intent);
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean hasCameraPermission() {
            return ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.CAMERA)
                    == PackageManager.PERMISSION_GRANTED;
        }

        @JavascriptInterface
        public boolean hasAudioPermission() {
            return ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.RECORD_AUDIO)
                    == PackageManager.PERMISSION_GRANTED;
        }

        @JavascriptInterface
        public void requestMediaPermissions() {
            runOnUiThread(() -> {
                List<String> needed = new ArrayList<>();
                if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.CAMERA)
                        != PackageManager.PERMISSION_GRANTED) {
                    needed.add(Manifest.permission.CAMERA);
                }
                if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.RECORD_AUDIO)
                        != PackageManager.PERMISSION_GRANTED) {
                    needed.add(Manifest.permission.RECORD_AUDIO);
                }
                if (!needed.isEmpty()) {
                    ActivityCompat.requestPermissions(
                            MainActivity.this,
                            needed.toArray(new String[0]),
                            PERMISSION_REQUEST_CODE
                    );
                }
            });
        }

        @JavascriptInterface
        public void requestLocationPermission() {
            runOnUiThread(() -> {
                if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.ACCESS_FINE_LOCATION)
                        != PackageManager.PERMISSION_GRANTED) {
                    ActivityCompat.requestPermissions(
                            MainActivity.this,
                            new String[]{
                                    Manifest.permission.ACCESS_FINE_LOCATION,
                                    Manifest.permission.ACCESS_COARSE_LOCATION
                            },
                            PERMISSION_REQUEST_CODE + 1
                    );
                }
            });
        }

        @JavascriptInterface
        public boolean isWifiConnected() {
            try {
                ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
                if (cm == null) return false;
                NetworkInfo info = cm.getNetworkInfo(ConnectivityManager.TYPE_WIFI);
                return info != null && info.isConnected();
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public String getWifiSsid() {
            try {
                WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (wm == null) return "";
                WifiInfo info = wm.getConnectionInfo();
                return info != null && info.getSSID() != null ? info.getSSID() : "";
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public void openSystemWifiSettings() {
            runOnUiThread(() -> {
                try {
                    startActivity(new Intent(Settings.ACTION_WIFI_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                } catch (Exception ignored) {
                }
            });
        }

        @JavascriptInterface
        public void openInstallUnknownAppsSettings() {
            runOnUiThread(() -> {
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        Intent intent = new Intent(
                                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                Uri.parse("package:" + getPackageName())
                        );
                        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        startActivity(intent);
                    }
                } catch (Exception ignored) {
                }
            });
        }

        @JavascriptInterface
        public float getDeviceBrightness() {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            return lp.screenBrightness;
        }

        @JavascriptInterface
        public void setDeviceBrightness(final float level01) {
            final float clamped = Math.max(0.05f, Math.min(1.0f, level01));
            runOnUiThread(() -> {
                WindowManager.LayoutParams lp = getWindow().getAttributes();
                lp.screenBrightness = clamped;
                getWindow().setAttributes(lp);
            });
        }

        @JavascriptInterface
        public int getMediaVolumePercent() {
            try {
                AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
                if (am == null) return -1;
                int max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
                int cur = am.getStreamVolume(AudioManager.STREAM_MUSIC);
                if (max <= 0) return 0;
                return Math.round((cur * 100f) / max);
            } catch (Exception e) {
                return -1;
            }
        }

        @JavascriptInterface
        public void setMediaVolumePercent(final int pct) {
            try {
                AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
                if (am == null) return;
                int max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
                int clamped = Math.max(0, Math.min(100, pct));
                int target = Math.round((clamped / 100f) * max);
                am.setStreamVolume(AudioManager.STREAM_MUSIC, target, 0);
            } catch (Exception ignored) {
            }
        }
    }
}
`;

fs.writeFileSync(path.join(targetPackageDir, 'MainActivity.java'), mainActivityJava, 'utf8');

console.log(
  `[prepare-android-apk] Configurado: ${rawAppName} (${rawAppId}) v${rawVersionName} (code ${rawVersionCode}) -> ${rawServerUrl}`
);
