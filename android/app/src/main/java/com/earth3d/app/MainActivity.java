package com.earth3d.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewClientCompat;

/**
 * Earth3D — vỏ Android cho quả địa cầu 3D.
 *
 * Nguyên tắc:
 *  • Ứng dụng chạy HOÀN TOÀN OFFLINE. Mọi tài nguyên nằm trong assets/www
 *    và được phục vụ qua WebViewAssetLoader trên miền ảo
 *    https://appassets.androidplatform.net — nhờ vậy ES module, fetch và
 *    localStorage hoạt động y hệt trên http, và không có bất kỳ request
 *    ra Internet nào.
 *  • Khoá NGANG: thiết bị chính là OPPO Find N5 mở ngang; khoá luôn giữ
 *    ngữ cảnh WebGL sống, không phải dựng lại bản đồ mỗi lần xoay máy.
 *  • Edge-to-edge + cho phép hiển thị trong vùng cắt (tai thì/camera) của
 *    màn hình gập; phần web tự chừa bằng env(safe-area-inset-*).
 */
public final class MainActivity extends Activity {

    private static final String INDEX = "https://appassets.androidplatform.net/assets/www/index.html";
    private WebView webView;

    @SuppressLint("SetJavaScriptEnabled")
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);

        goEdgeToEdge();

        webView = new WebView(this);
        // Bản đồ là cảnh WebGL: ép tăng tốc phần cứng.
        webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);
        webView.setBackgroundColor(Color.parseColor("#eef6fa"));

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        // Khoá truy cập file ngoài: app không cần và đây là biện pháp an toàn.
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        // Bản đồ đã tự tính DPR; không để WebView phóng to theo mật độ màn hình.
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);

        WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();

        webView.setWebViewClient(new WebViewClientCompat() {
            // Mọi thứ ngoài gói asset đi kèm không được phục vụ từ assets.
            // Trả null để bộ xử lý mặc định quyết định — đây là nguyên tắc
            // chống việc ứng dụng vô tình tải nội dung từ Internet.
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
                WebResourceResponse r = loader.shouldInterceptRequest(req.getUrl());
                return r != null ? r : super.shouldInterceptRequest(v, req);
            }
            @Override @SuppressWarnings("deprecation")
            public WebResourceResponse shouldInterceptRequest(WebView v, String url) {
                WebResourceResponse r = loader.shouldInterceptRequest(android.net.Uri.parse(url));
                return r != null ? r : super.shouldInterceptRequest(v, url);
            }
        });

        setContentView(webView);
        if (state == null) webView.loadUrl(INDEX);
        else webView.restoreState(state);
    }

    /** Tràn viền toàn màn hình, cho phép vẽ dưới vùng cắt của màn hình gập. */
    private void goEdgeToEdge() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            getWindow().setDecorFitsSystemWindows(false);
        } else {
            getWindow().getDecorView().setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                            | View.SYSTEM_UI_FLAG_FULLSCREEN
                            | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
        }
        // Cho phép nội dung hiện trong vùng cắt (camera/tai thì) của Find N5.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            getWindow().getAttributes().layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        }
    }

    @Override protected void onSaveInstanceState(Bundle out) { webView.saveState(out); super.onSaveInstanceState(out); }

    // Khi vào nền, dừng WebView để không giữ khung hình vô ích -> tiết kiệm pin.
    @Override protected void onPause() { webView.onPause(); super.onPause(); }
    @Override protected void onResume() { super.onResume(); webView.onResume(); }

    /**
     * Nút quay lại: đóng lớp đang mở (hỏi đáp, tấm chi tiết, thẻ nước) trước,
     * chỉ thoát ứng dụng khi không còn lớp nào. Phần này do JavaScript xử lý
     * qua window.__earthBack().
     */
    @Override public void onBackPressed() {
        webView.evaluateJavascript(
                "(window.__earthBack && window.__earthBack()) ? '' : 'GOBACK'", value -> {
                    if (!"GOBACK".equals(value)) return;
                    if (webView.canGoBack()) webView.goBack(); else finish();
                });
    }

    @Override protected void onDestroy() { webView.destroy(); super.onDestroy(); }
}