package io.github.caroudcg.controlgastos;

import android.content.Context;
import android.widget.RemoteViews;
import java.text.NumberFormat;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Locale;
import org.json.JSONObject;

// Widget pequeño: cuánto puedes gastar hoy y botón "+". Se actualiza junto al grande (GastosWidget).
public class GastarWidget extends GastosWidget {
    private static final Locale ES = new Locale("es", "ES");

    private static String eur(double cents) {
        NumberFormat f = NumberFormat.getIntegerInstance(ES);
        return f.format((long) Math.floor(Math.abs(cents) / 100.0)) + " €";
    }

    // Fecha en formato 20261231 a las 12:00, para que el cambio de hora no descuadre los días.
    private static Calendar dia(int n) {
        Calendar c = Calendar.getInstance();
        c.clear();
        c.set(n / 10000, (n / 100) % 100 - 1, n % 100, 12, 0, 0);
        return c;
    }

    static RemoteViews vista(Context ctx, String json, boolean viejo) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_gastar);
        v.setOnClickPendingIntent(R.id.g_raiz, abrir(ctx, false));
        v.setOnClickPendingIntent(R.id.g_apuntar, abrir(ctx, true));
        String num = "—", txt = "Abre la app una vez";
        int color = 0xFFF1ECF7;
        try {
            JSONObject g = json == null ? null : new JSONObject(json).optJSONObject("gasta");
            if (g != null) {
                Calendar h = Calendar.getInstance();
                int hoy = h.get(Calendar.YEAR) * 10000 + (h.get(Calendar.MONTH) + 1) * 100 + h.get(Calendar.DAY_OF_MONTH);
                Calendar fin = dia(g.getInt("hasta"));
                long dias = Math.max(1, Math.round((fin.getTimeInMillis() - dia(hoy).getTimeInMillis()) / 86400000.0));
                double queda = g.getDouble("queda");
                double gastado = g.getInt("dia") == hoy ? g.getDouble("hoy") : 0;
                double puede = (queda + gastado) / dias - gastado;
                num = eur(Math.max(0, puede));
                if (puede <= 0) color = 0xFFFF8A80;
                if (queda < 0) txt = "Te faltan " + eur(queda);
                else if (puede < 0) txt = "Hoy te has pasado " + eur(puede);
                else txt = "Quedan " + eur(queda) + " hasta el " + new SimpleDateFormat("d MMM", ES).format(fin.getTime());
                if (viejo) txt += " · sin conexión";
            } else if (json != null) txt = "Abre la app para actualizarlo";
        } catch (Exception e) {
            txt = "No se pudieron leer los datos";
        }
        v.setTextViewText(R.id.g_num, num);
        v.setTextColor(R.id.g_num, color);
        v.setTextViewText(R.id.g_txt, txt);
        return v;
    }
}
