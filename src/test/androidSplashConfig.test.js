// Android 启动页配置回归测试：确保原生启动窗口与 WebView 首帧使用同一背景色
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const readProjectFile = (relativePath) => fs.readFileSync(path.join(projectRoot, relativePath), 'utf8');

describe('Android splash transition', () => {
  it('uses the same non-white startup background as the HTML splash', () => {
    const colors = readProjectFile('android/app/src/main/res/values/colors.xml');
    const styles = readProjectFile('android/app/src/main/res/values/styles.xml');
    const html = readProjectFile('index.html');

    expect(colors).toMatch(/<color name="splash_background">#f8fafc<\/color>/i);
    expect(styles).toContain('android:windowBackground">@color/splash_background');
    expect(styles).not.toContain('android:windowBackground">@drawable/splash');
    expect(html).toMatch(/background-color:\s*#f8fafc/i);
  });

  it('lets Capacitor keep the manifest splash theme until BridgeActivity initializes', () => {
    const mainActivity = readProjectFile('android/app/src/main/java/com/your/app/MainActivity.java');

    expect(mainActivity).not.toContain('setTheme(R.style.AppTheme_NoActionBar)');
  });
});
