package com.palantojo.caja;

import android.Manifest;
import android.app.Activity;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.provider.MediaStore;
import android.view.KeyEvent;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.File;
import java.io.FileOutputStream;

public class MainActivity extends Activity {
    private static final String APP_URL = "https://palantojo.piramide.com.ve/caja/";
    private static final String APP_HOST = "palantojo.piramide.com.ve";
    private static final int FILE_CHOOSER_REQ = 1001;
    private static final int CAMERA_CAPTURE_REQ = 1002;
    private static final int CAMERA_PERM_WEB_REQ = 1003;
    private static final int CAMERA_PERM_CAPTURE_REQ = 1004;

    private WebView webView;
    private ValueCallback<Uri[]> filePathCallback;
    private Uri cameraPhotoUri;
    private PermissionRequest pendingWebPermission;
    private WebChromeClient.FileChooserParams pendingCaptureParams;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#FBF8EF"));
        setContentView(webView);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setUserAgentString(settings.getUserAgentString() + " PalAntojoApp/1.3");

        webView.addJavascriptInterface(new AndroidBridge(), "AndroidApp");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String host = uri.getHost();
                String scheme = uri.getScheme();
                if ("https".equalsIgnoreCase(scheme) && APP_HOST.equalsIgnoreCase(host)) {
                    return false;
                }
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (Exception ignored) { }
                return true;
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    String html = "<!doctype html><html lang='es'><head><meta charset='utf-8'>"
                            + "<meta name='viewport' content='width=device-width,initial-scale=1'>"
                            + "<style>body{margin:0;min-height:100vh;display:grid;place-items:center;"
                            + "background:#FBF8EF;color:#1A1A1A;font-family:sans-serif;padding:24px;text-align:center}"
                            + "button{margin-top:14px;padding:12px 22px;border:0;border-radius:12px;"
                            + "background:#F2B705;color:#1A1A1A;font-weight:700;font-size:16px}</style></head>"
                            + "<body><div><h2>Sin conexión</h2>"
                            + "<p>Revisa el Wi-Fi de la tablet para abrir Sistema administrativo.</p>"
                            + "<button onclick=\"location.href='" + APP_URL + "'\">Reintentar</button>"
                            + "</div></body></html>";
                    view.loadDataWithBaseURL(APP_URL, html, "text/html", "UTF-8", null);
                }
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(() -> {
                    Uri origin = request.getOrigin();
                    if (origin == null || !"https".equalsIgnoreCase(origin.getScheme())
                            || !APP_HOST.equalsIgnoreCase(origin.getHost())) {
                        request.deny();
                        return;
                    }
                    boolean wantsVideo = false;
                    for (String r : request.getResources()) {
                        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r)) {
                            wantsVideo = true;
                            break;
                        }
                    }
                    if (!wantsVideo) {
                        request.deny();
                        return;
                    }
                    if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                        request.grant(new String[]{ PermissionRequest.RESOURCE_VIDEO_CAPTURE });
                    } else {
                        if (pendingWebPermission != null) {
                            pendingWebPermission.deny();
                        }
                        pendingWebPermission = request;
                        requestPermissions(new String[]{ Manifest.permission.CAMERA }, CAMERA_PERM_WEB_REQ);
                    }
                });
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;
                if (params.isCaptureEnabled()) {
                    if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                        return lanzarCamaraDirecta(params);
                    }
                    pendingCaptureParams = params;
                    requestPermissions(new String[]{ Manifest.permission.CAMERA }, CAMERA_PERM_CAPTURE_REQ);
                    return true;
                }
                return lanzarSelectorArchivos(params);
            }
        });

        webView.loadUrl(APP_URL);
    }

    private boolean lanzarSelectorArchivos(WebChromeClient.FileChooserParams params) {
        try {
            startActivityForResult(params.createIntent(), FILE_CHOOSER_REQ);
            return true;
        } catch (Exception e) {
            limpiarFileCallback();
            return false;
        }
    }

    private boolean lanzarCamaraDirecta(WebChromeClient.FileChooserParams params) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.MediaColumns.DISPLAY_NAME, "pago_" + System.currentTimeMillis() + ".jpg");
                values.put(MediaStore.MediaColumns.MIME_TYPE, "image/jpeg");
                cameraPhotoUri = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
                if (cameraPhotoUri != null) {
                    Intent camIntent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                    camIntent.putExtra(MediaStore.EXTRA_OUTPUT, cameraPhotoUri);
                    camIntent.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    startActivityForResult(camIntent, CAMERA_CAPTURE_REQ);
                    return true;
                }
            } else {
                cameraPhotoUri = null;
                Intent camIntent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                startActivityForResult(camIntent, CAMERA_CAPTURE_REQ);
                return true;
            }
        } catch (Exception ignored) {
            if (cameraPhotoUri != null) {
                try { getContentResolver().delete(cameraPhotoUri, null, null); } catch (Exception ignored2) { }
            }
            cameraPhotoUri = null;
        }
        return lanzarSelectorArchivos(params);
    }

    private void limpiarFileCallback() {
        if (filePathCallback != null) {
            filePathCallback.onReceiveValue(null);
            filePathCallback = null;
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
        if (requestCode == CAMERA_PERM_WEB_REQ && pendingWebPermission != null) {
            PermissionRequest req = pendingWebPermission;
            pendingWebPermission = null;
            if (granted) {
                req.grant(new String[]{ PermissionRequest.RESOURCE_VIDEO_CAPTURE });
            } else {
                req.deny();
            }
        } else if (requestCode == CAMERA_PERM_CAPTURE_REQ && pendingCaptureParams != null) {
            WebChromeClient.FileChooserParams params = pendingCaptureParams;
            pendingCaptureParams = null;
            if (granted) {
                lanzarCamaraDirecta(params);
            } else {
                lanzarSelectorArchivos(params);
            }
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == CAMERA_CAPTURE_REQ && filePathCallback != null) {
            Uri[] results = null;
            if (resultCode == RESULT_OK && cameraPhotoUri != null) {
                results = new Uri[]{ cameraPhotoUri };
            } else if (resultCode == RESULT_OK && cameraPhotoUri == null && data != null && data.getExtras() != null) {
                Object extra = data.getExtras().get("data");
                if (extra instanceof Bitmap) {
                    try {
                        File f = new File(getCacheDir(), "pago_" + System.currentTimeMillis() + ".jpg");
                        try (FileOutputStream fos = new FileOutputStream(f)) {
                            ((Bitmap) extra).compress(Bitmap.CompressFormat.JPEG, 90, fos);
                        }
                        results = new Uri[]{ Uri.fromFile(f) };
                    } catch (Exception ignored) { }
                }
            } else if (cameraPhotoUri != null) {
                try { getContentResolver().delete(cameraPhotoUri, null, null); } catch (Exception ignored) { }
            }
            cameraPhotoUri = null;
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
            return;
        }
        if (requestCode == FILE_CHOOSER_REQ && filePathCallback != null) {
            Uri[] results = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
        }
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK && webView != null && webView.canGoBack()) {
            webView.goBack();
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    private class AndroidBridge {
        @JavascriptInterface
        public String version() {
            return "1.3";
        }

        @JavascriptInterface
        public void imprimir() {
            runOnUiThread(() -> {
                PrintManager pm = (PrintManager) getSystemService(Context.PRINT_SERVICE);
                if (pm != null) {
                    PrintDocumentAdapter adapter = webView.createPrintDocumentAdapter("PalAntojo_Ticket");
                    pm.print("PalAntojo_Ticket", adapter, new PrintAttributes.Builder().build());
                }
            });
        }
    }
}
