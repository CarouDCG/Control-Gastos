package io.github.caroudcg.controlgastos;

import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.WebView;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

public class MainActivity extends BridgeActivity {
    static final String PREFS = "cg_widget";

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Que el teclado no tape los formularios (Android 15: la app ocupa toda la pantalla).
        View root = findViewById(android.R.id.content);
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars());
            v.setPadding(0, 0, 0, Math.max(0, ime.bottom - bars.bottom));
            return insets;
        });

        // Recordar la dirección del servidor (para el widget) y abrir "Apuntar" si se pidió desde el widget.
        getBridge().addWebViewListener(new WebViewListener() {
            @Override
            public void onPageLoaded(WebView w) {
                String url = w.getUrl();
                if (url == null) return;
                Uri u = Uri.parse(url);
                String host = u.getHost(), scheme = u.getScheme();
                SharedPreferences p = getSharedPreferences(PREFS, MODE_PRIVATE);
                if (host != null && !"localhost".equals(host) && scheme != null && scheme.startsWith("http")) {
                    String path = u.getPath() == null ? "/" : u.getPath();
                    path = path.substring(0, path.lastIndexOf('/') + 1);
                    if (!path.startsWith("/")) path = "/" + path;
                    p.edit().putString("server", scheme + "://" + u.getEncodedAuthority() + path).apply();
                    if (p.getBoolean("apuntar", false)) {
                        p.edit().putBoolean("apuntar", false).apply();
                        w.evaluateJavascript("location.hash='apuntar'", null);
                    }
                } else if ("localhost".equals(host)) {
                    // App local: si no se conecta al servidor, el widget usa los datos del móvil.
                    w.evaluateJavascript("(function(){try{var c=JSON.parse(localStorage.getItem('cg-conexion')||'null');return c&&c.modo==='servidor'?'srv':'local'}catch(e){return 'local'}})()", r -> {
                        if (r != null && r.contains("local")) {
                            boolean ap = p.getBoolean("apuntar", false);
                            p.edit().putBoolean("apuntar", false).remove("server").apply();
                            if (ap) w.evaluateJavascript("location.hash='apuntar'", null);
                        }
                    });
                }
            }
        });
        abrir(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        abrir(intent);
    }

    private void abrir(Intent i) {
        if (i == null || !"apuntar".equals(i.getStringExtra("abrir"))) return;
        i.removeExtra("abrir");
        WebView w = getBridge() != null ? getBridge().getWebView() : null;
        String url = w != null ? w.getUrl() : null;
        if (url != null && !url.contains("://localhost") && url.startsWith("http")) {
            w.post(() -> w.evaluateJavascript("location.hash='apuntar'", null));
        } else {
            getSharedPreferences(PREFS, MODE_PRIVATE).edit().putBoolean("apuntar", true).apply();
            if (w != null && url != null && url.contains("://localhost")) w.post(() -> w.reload());
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        Actualizador.seguir(this);
        Actualizador.buscar(this);
    }

    @Override
    public void onPause() {
        super.onPause();
        try { CookieManager.getInstance().flush(); } catch (Exception e) { }
        GastosWidget.refrescar(this, 2500);
    }
}
