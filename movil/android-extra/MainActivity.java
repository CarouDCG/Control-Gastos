package io.github.caroudcg.controlgastos;

import android.os.Bundle;
import android.view.View;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;

// Cuando sale el teclado, encoge la pantalla de la app para que el teclado no tape
// los formularios (con Android 15 las apps ocupan toda la pantalla y no se hace solo).
public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        View root = findViewById(android.R.id.content);
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars());
            int extra = Math.max(0, ime.bottom - bars.bottom);
            v.setPadding(0, 0, 0, extra);
            return insets;
        });
    }
}
