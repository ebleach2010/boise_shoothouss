// Packages the probe app. Usage: node pack.mjs <platform> <arch> [more platform arch pairs]
import { packager } from '@electron/packager';
import path from 'node:path';
const here = path.dirname(new URL(import.meta.url).pathname);
const pairs = []; for (let i = 2; i < process.argv.length; i += 2) pairs.push([process.argv[i], process.argv[i + 1]]);
for (const [platform, arch] of pairs) {
  const t0 = Date.now();
  try {
    const out = await packager({
      dir: path.join(here, 'app'), out: path.join(here, 'out'), overwrite: true,
      name: 'Downtown Rampage', executableName: platform === 'darwin' ? undefined : 'DowntownRampage',
      platform, arch, electronVersion: '45.6.1',
      asar: true, prune: true,
      ignore: [/^\/game($|\/)/],              // shipped as an extraResource (plain files next to app.asar), not inside the asar
      extraResource: [path.join(here, 'app', 'game')],
      appBundleId: 'com.downtownrampage.game', appCategoryType: 'public.app-category.action-games',
      appVersion: '0.1.0', buildVersion: '0.1.0', appCopyright: 'Downtown Rampage',
      darwinDarkModeSupport: true,
      extendInfo: { LSMinimumSystemVersion: '12.0', NSHighResolutionCapable: true },
      win32metadata: { CompanyName: 'Downtown Rampage', FileDescription: 'Downtown Rampage', ProductName: 'Downtown Rampage' },
    });
    console.log(`OK ${platform}-${arch} in ${((Date.now() - t0) / 1000).toFixed(1)}s ->`, out);
  } catch (e) { console.log(`FAIL ${platform}-${arch}:`, e && e.stack || e); }
}
