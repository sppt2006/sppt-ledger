package cn.sppt.ledger;

import android.app.Activity;
import android.content.ContentValues;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

public class MainActivity extends Activity {

    private static final String START_URL =
            "https://prepay-ledger-78738.app.workbuddy.host/?sharecode=MIRNHMFQRM";
    private static final int BG = 0xFF171C23;
    private static final int INK = 0xFFF3F4F6;
    private static final int INK_2 = 0xFFA6ACB6;
    private static final int AMBER = 0xFFF5A623;
    private static final int SURFACE = 0xFF212428;

    /* 页面加载后注入：把网页里的「导出 CSV」接到原生保存，并隐藏网页里的安装提示条 */
    private static final String SHIM_JS =
            "(function(){if(window.__wbShell)return;window.__wbShell=1;" +
            "var last=null;var create=URL.createObjectURL;" +
            "URL.createObjectURL=function(b){try{last=b}catch(e){}return create.apply(URL,arguments)};" +
            "var click=HTMLAnchorElement.prototype.click;" +
            "HTMLAnchorElement.prototype.click=function(){" +
            "try{if(this.download&&last&&window.AndroidBridge){" +
            "var n=this.download,b=last;last=null;" +
            "var fr=new FileReader();" +
            "fr.onload=function(){AndroidBridge.saveText(n,String(fr.result))};" +
            "fr.readAsText(b,'utf-8');return}}catch(e){}" +
            "return click.apply(this,arguments)};" +
            "var s=document.createElement('style');" +
            "s.textContent='#installBar{display:none !important}';" +
            "(document.head||document.documentElement).appendChild(s);" +
            "try{var mq=matchMedia('(prefers-color-scheme: dark)');" +
            "var ap=function(){try{AndroidBridge.setTheme(mq.matches)}catch(e){}};" +
            "ap();if(mq.addEventListener)mq.addEventListener('change',ap);" +
            "else if(mq.addListener)mq.addListener(ap);}catch(e){}})();";

    private WebView web;
    private FrameLayout root;
    private LinearLayout errView;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);

        root = new FrameLayout(this);
        root.setBackgroundColor(BG);

        web = new WebView(this);
        web.setLayoutParams(new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        web.setBackgroundColor(BG);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setMediaPlaybackRequiresUserGesture(true);

        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(web, true);

        web.addJavascriptInterface(new Bridge(), "AndroidBridge");

        web.setWebChromeClient(new WebChromeClient());

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                return false;
            }

            @Override
            public void onReceivedError(WebView v, WebResourceRequest req, WebResourceError e) {
                if (req != null && req.isForMainFrame()) {
                    showOffline();
                }
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                if (errView != null) {
                    errView.setVisibility(View.GONE);
                }
                v.evaluateJavascript(SHIM_JS, null);
            }
        });

        root.addView(web);
        root.addView(buildOfflineView());
        setContentView(root);

        web.loadUrl(START_URL);
    }

    private View buildOfflineView() {
        errView = new LinearLayout(this);
        errView.setOrientation(LinearLayout.VERTICAL);
        errView.setGravity(Gravity.CENTER);
        errView.setBackgroundColor(BG);
        errView.setPadding(56, 0, 56, 0);
        errView.setVisibility(View.GONE);
        errView.setLayoutParams(new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        TextView title = new TextView(this);
        title.setText("连不上网");
        title.setTextColor(INK);
        title.setTextSize(22);
        title.setGravity(Gravity.CENTER);

        TextView tip = new TextView(this);
        tip.setText("看一下手机有没有流量或者 Wi-Fi，\n再点下面的按钮。");
        tip.setTextColor(INK_2);
        tip.setTextSize(15);
        tip.setGravity(Gravity.CENTER);
        tip.setLineSpacing(10f, 1f);
        tip.setPadding(0, 18, 0, 34);

        Button retry = new Button(this);
        retry.setText("重新加载");
        retry.setTextSize(16);
        retry.setTextColor(0xFF1A1206);
        retry.setBackgroundColor(AMBER);
        retry.setPadding(64, 20, 64, 20);
        retry.setAllCaps(false);
        retry.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                errView.setVisibility(View.GONE);
                web.loadUrl(START_URL);
            }
        });

        errView.addView(title);
        errView.addView(tip);
        errView.addView(retry);
        return errView;
    }

    private void showOffline() {
        if (errView != null) {
            errView.setVisibility(View.VISIBLE);
            errView.bringToFront();
        }
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK && web != null && web.canGoBack()) {
            web.goBack();
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) {
            web.onResume();
        }
    }

    @Override
    protected void onPause() {
        if (web != null) {
            web.onPause();
        }
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            root.removeView(web);
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    /** 网页里调用：AndroidBridge.saveText(文件名, 内容)，导出 CSV 用 */
    private class Bridge {

        @JavascriptInterface
        public boolean saveText(String name, String text) {
            try {
                byte[] data = text.getBytes(StandardCharsets.UTF_8);
                String saved = writeToDownloads(name, data);
                if (saved == null) {
                    toast("导出失败，可以改用「复制」");
                    return false;
                }
                toast("已保存到「下载」：" + saved);
                return true;
            } catch (Exception e) {
                toast("导出失败：" + e.getMessage());
                return false;
            }
        }

        @JavascriptInterface
        public String platform() {
            return "android";
        }

        @JavascriptInterface
        public void setTheme(final boolean dark) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    int bg = dark ? 0xFF0C0D0F : 0xFFF4F4F2;
                    getWindow().setStatusBarColor(bg);
                    getWindow().setNavigationBarColor(bg);
                    View dv = getWindow().getDecorView();
                    int flags = dv.getSystemUiVisibility();
                    if (dark) {
                        flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                    } else {
                        flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                    }
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        if (dark) {
                            flags &= ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                        } else {
                            flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                        }
                    }
                    dv.setSystemUiVisibility(flags);
                }
            });
        }
    }

    private String writeToDownloads(String name, byte[] data) throws Exception {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentValues cv = new ContentValues();
            cv.put(MediaStore.Downloads.DISPLAY_NAME, name);
            cv.put(MediaStore.Downloads.MIME_TYPE, "text/csv");
            cv.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
            cv.put(MediaStore.Downloads.IS_PENDING, 1);
            Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
            if (uri == null) {
                return null;
            }
            OutputStream os = getContentResolver().openOutputStream(uri);
            if (os == null) {
                return null;
            }
            os.write(data);
            os.flush();
            os.close();
            cv.clear();
            cv.put(MediaStore.Downloads.IS_PENDING, 0);
            getContentResolver().update(uri, cv, null, null);
            return "下载/" + name;
        }

        File dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        if (dir == null) {
            dir = getFilesDir();
        }
        if (!dir.exists()) {
            dir.mkdirs();
        }
        File f = new File(dir, name);
        FileOutputStream fos = new FileOutputStream(f);
        fos.write(data);
        fos.flush();
        fos.close();
        return f.getAbsolutePath();
    }

    private void toast(final String msg) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                Toast.makeText(MainActivity.this, msg, Toast.LENGTH_LONG).show();
            }
        });
    }
}
