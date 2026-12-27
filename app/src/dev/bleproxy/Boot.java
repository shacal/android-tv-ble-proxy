package dev.bleproxy;

import android.content.*;

public final class Boot extends BroadcastReceiver {
    public void onReceive(Context app, Intent intent) {
        if ((Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())
                || Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction())) && Pairing.enabled(app)) {
            Relay.arm();
            app.startForegroundService(new Intent(app, Relay.class));
        }
    }
}
