package io.github.caroudcg.controlgastos;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.webkit.CookieManager;
import android.widget.RemoteViews;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

// Widget de la pantalla de inicio: ahorro del mes, saldo de las cuentas y botón "+ Apuntar".
public class GastosWidget extends AppWidgetProvider {
    private static final Locale ES = new Locale("es", "ES");

    @Override
    public void onUpdate(Context ctx, AppWidgetManager m, int[] ids) {
        final PendingResult pr = goAsync();
        final Context app = ctx.getApplicationContext();
        new Thread(() -> {
            try { actualizar(app); } finally { pr.finish(); }
        }).start();
    }

    static void refrescar(Context ctx, long esperaMs) {
        final Context app = ctx.getApplicationContext();
        new Thread(() -> {
            try { Thread.sleep(esperaMs); } catch (InterruptedException e) { }
            actualizar(app);
        }).start();
    }

    static synchronized void actualizar(Context ctx) {
        AppWidgetManager m = AppWidgetManager.getInstance(ctx);
        int[] ids = m.getAppWidgetIds(new ComponentName(ctx, GastosWidget.class));
        int[] mini = m.getAppWidgetIds(new ComponentName(ctx, GastarWidget.class));
        if (ids.length == 0 && mini.length == 0) return;
        SharedPreferences p = ctx.getSharedPreferences(MainActivity.PREFS, Context.MODE_PRIVATE);
        String server = p.getString("server", null);
        String json = null;
        boolean viejo = false;
        if (server != null) {
            try { json = pedir(server + "api/widget"); } catch (Exception e) { json = null; }
            if (json != null) p.edit().putString("ultimo", json).putLong("cuando", System.currentTimeMillis()).apply();
        } else {
            // Sin servidor: la app guarda el resumen en sus preferencias.
            json = ctx.getSharedPreferences("CapacitorStorage", Context.MODE_PRIVATE).getString("cg-widget", null);
        }
        if (json == null && server != null) { json = p.getString("ultimo", null); viejo = json != null; }
        RemoteViews v = vista(ctx, json, viejo, p.getLong("cuando", 0));
        for (int id : ids) m.updateAppWidget(id, v);
        if (mini.length > 0) {
            RemoteViews g = GastarWidget.vista(ctx, json, viejo);
            for (int id : mini) m.updateAppWidget(id, g);
        }
    }

    private static String pedir(String url) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(5000);
        c.setReadTimeout(5000);
        String ck = null;
        try { ck = CookieManager.getInstance().getCookie(url); } catch (Exception e) { }
        if (ck != null) c.setRequestProperty("Cookie", ck);
        c.setRequestProperty("Accept", "application/json");
        try {
            if (c.getResponseCode() != 200) return null;
            try (InputStream in = c.getInputStream()) {
                ByteArrayOutputStream b = new ByteArrayOutputStream();
                byte[] buf = new byte[4096];
                int n;
                while ((n = in.read(buf)) > 0) b.write(buf, 0, n);
                return b.toString("UTF-8");
            }
        } finally { c.disconnect(); }
    }

    private static String eur(long cents, boolean signo) {
        String s = String.format(ES, "%,.2f €", Math.abs(cents) / 100.0);
        if (cents < 0) return "−" + s;
        return signo && cents > 0 ? "+" + s : s;
    }

    static PendingIntent abrir(Context ctx, boolean apuntar) {
        Intent i = new Intent(ctx, MainActivity.class);
        i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (apuntar) i.putExtra("abrir", "apuntar");
        return PendingIntent.getActivity(ctx, apuntar ? 2 : 1, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static RemoteViews vista(Context ctx, String json, boolean viejo, long cuando) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_gastos);
        v.setOnClickPendingIntent(R.id.w_raiz, abrir(ctx, false));
        v.setOnClickPendingIntent(R.id.w_apuntar, abrir(ctx, true));
        if (json == null) {
            v.setTextViewText(R.id.w_titulo, "Control Gastos");
            v.setTextViewText(R.id.w_ahorro, "—");
            v.setTextViewText(R.id.w_detalle, "Abre la app una vez para ver tus datos aquí");
            v.setTextViewText(R.id.w_nombres, "");
            v.setTextViewText(R.id.w_saldos, "");
            v.setTextViewText(R.id.w_estado, "");
            return v;
        }
        try {
            JSONObject o = new JSONObject(json);
            long ah = o.optLong("ahorro"), en = o.optLong("entro"), ga = o.optLong("gastado");
            v.setTextViewText(R.id.w_titulo, o.optString("mes", "Este mes") + " · llevas ahorrado");
            v.setTextViewText(R.id.w_ahorro, eur(ah, true));
            v.setTextColor(R.id.w_ahorro, ah >= 0 ? 0xFF8FE3B0 : 0xFFFF8A80);
            v.setTextViewText(R.id.w_detalle, "Entró " + eur(en, false) + " · Gastado " + eur(ga, false));
            StringBuilder nom = new StringBuilder(), sal = new StringBuilder();
            JSONArray cs = o.optJSONArray("cuentas");
            if (cs != null) for (int k = 0; k < cs.length() && k < 6; k++) {
                JSONObject c = cs.getJSONObject(k);
                if (k > 0) { nom.append('\n'); sal.append('\n'); }
                nom.append(c.optString("n")).append("a".equals(c.optString("t")) ? " · ahorro" : "");
                sal.append(eur(c.optLong("s"), false));
            }
            v.setTextViewText(R.id.w_nombres, nom.toString());
            v.setTextViewText(R.id.w_saldos, sal.toString());
            String hora = new SimpleDateFormat("HH:mm", ES).format(new Date(viejo ? cuando : System.currentTimeMillis()));
            v.setTextViewText(R.id.w_estado, viejo ? "Sin conexión · datos de las " + hora : "Actualizado " + hora);
        } catch (Exception e) {
            v.setTextViewText(R.id.w_detalle, "No se pudieron leer los datos");
        }
        return v;
    }
}
