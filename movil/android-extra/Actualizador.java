package io.github.caroudcg.controlgastos;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.widget.Toast;
import androidx.core.content.FileProvider;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import org.json.JSONArray;
import org.json.JSONObject;

// Mira si hay una versión nueva en las Releases de GitHub, la baja y abre el instalador de Android.
// Android solo la instala si va firmada con la misma clave que la app que ya tienes.
final class Actualizador {
    private static final String API = "https://api.github.com/repos/CarouDCG/Control-Gastos/releases/latest";
    private static final long CADA = 6 * 3600 * 1000L;
    private static boolean ocupado = false;
    private static File esperandoPermiso = null;

    private Actualizador() { }

    static void buscar(Activity a) {
        final SharedPreferences p = a.getSharedPreferences(MainActivity.PREFS, Activity.MODE_PRIVATE);
        long ahora = System.currentTimeMillis();
        if (ocupado || Math.abs(ahora - p.getLong("act_visto", 0)) < CADA) return;
        ocupado = true;
        new Thread(() -> {
            try {
                JSONObject r = new JSONObject(new String(bytes(API), "UTF-8"));
                p.edit().putLong("act_visto", ahora).apply();
                String v = r.getString("tag_name").replaceFirst("^v", "");
                String mia = a.getPackageManager().getPackageInfo(a.getPackageName(), 0).versionName;
                if (!mayor(v, mia)) return;
                // Si dijiste «Ahora no», no se vuelve a preguntar por esa versión en dos días.
                if (v.equals(p.getString("act_no", "")) && ahora - p.getLong("act_no_t", 0) < 48 * 3600 * 1000L) return;
                JSONArray l = r.getJSONArray("assets");
                for (int i = 0; i < l.length(); i++) {
                    JSONObject f = l.getJSONObject(i);
                    if (!f.getString("name").endsWith(".apk")) continue;
                    String url = f.getString("browser_download_url"), suma = f.optString("digest", "");
                    a.runOnUiThread(() -> preguntar(a, p, v, url, suma));
                    return;
                }
            } catch (Exception e) {
                // Sin internet o sin acceso: se vuelve a probar la próxima vez que abras la app.
            } finally {
                ocupado = false;
            }
        }).start();
    }

    private static void preguntar(Activity a, SharedPreferences p, String v, String url, String suma) {
        if (a.isFinishing() || a.isDestroyed()) return;
        new AlertDialog.Builder(a)
            .setTitle("Hay una versión nueva")
            .setMessage("Control Gastos " + v + ". Tus datos no se tocan.")
            .setPositiveButton("Actualizar", (d, w) -> bajar(a, v, url, suma))
            .setNegativeButton("Ahora no", (d, w) -> p.edit().putString("act_no", v).putLong("act_no_t", System.currentTimeMillis()).apply())
            .show();
    }

    private static void bajar(Activity a, String v, String url, String suma) {
        Toast.makeText(a, "Bajando la versión " + v + "…", Toast.LENGTH_LONG).show();
        new Thread(() -> {
            try {
                byte[] b = bytes(url);
                if (suma.startsWith("sha256:")) {
                    StringBuilder h = new StringBuilder();
                    for (byte x : MessageDigest.getInstance("SHA-256").digest(b)) h.append(String.format("%02x", x));
                    if (!suma.substring(7).equalsIgnoreCase(h.toString())) throw new Exception("descarga incompleta");
                }
                File f = new File(a.getCacheDir(), "control-gastos.apk");
                try (FileOutputStream o = new FileOutputStream(f)) { o.write(b); }
                a.runOnUiThread(() -> instalar(a, f));
            } catch (Exception e) {
                a.runOnUiThread(() -> Toast.makeText(a, "No se pudo bajar la actualización", Toast.LENGTH_LONG).show());
            }
        }).start();
    }

    private static void instalar(Activity a, File f) {
        if (Build.VERSION.SDK_INT >= 26 && !a.getPackageManager().canRequestPackageInstalls()) {
            esperandoPermiso = f;
            Toast.makeText(a, "Activa el permiso y vuelve atrás: se instalará solo", Toast.LENGTH_LONG).show();
            a.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + a.getPackageName())));
            return;
        }
        Uri u = FileProvider.getUriForFile(a, a.getPackageName() + ".fileprovider", f);
        a.startActivity(new Intent(Intent.ACTION_VIEW)
            .setDataAndType(u, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK));
    }

    // Al volver de dar el permiso, sigue con la instalación.
    static void seguir(Activity a) {
        File f = esperandoPermiso;
        if (f == null) return;
        esperandoPermiso = null;
        if (Build.VERSION.SDK_INT >= 26 && a.getPackageManager().canRequestPackageInstalls()) instalar(a, f);
    }

    private static boolean mayor(String x, String y) {
        String[] a = x.split("\\."), b = y.split("\\.");
        for (int i = 0; i < 3; i++) {
            int n = i < a.length ? Integer.parseInt(a[i]) : 0, m = i < b.length ? Integer.parseInt(b[i]) : 0;
            if (n != m) return n > m;
        }
        return false;
    }

    private static byte[] bytes(String url) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(60000);
        c.setRequestProperty("User-Agent", "ControlGastosApp");
        try {
            if (c.getResponseCode() != 200) throw new Exception("HTTP " + c.getResponseCode());
            ByteArrayOutputStream o = new ByteArrayOutputStream();
            try (InputStream in = c.getInputStream()) {
                byte[] t = new byte[65536];
                int n;
                while ((n = in.read(t)) > 0) o.write(t, 0, n);
            }
            return o.toByteArray();
        } finally {
            c.disconnect();
        }
    }
}
