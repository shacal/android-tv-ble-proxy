package dev.bleproxy;

import android.content.*;
import android.database.Cursor;
import android.net.Uri;
import android.os.*;
import android.util.Base64;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;

public final class Setup extends ContentProvider {
    public boolean onCreate() { return true; }

    @Override public synchronized ParcelFileDescriptor openFile(Uri uri, String mode)
            throws FileNotFoundException {
        Activation.requireShell(Binder.getCallingUid(), mode);
        Context app = getContext();
        long token = Binder.clearCallingIdentity();
        byte[] response = null;
        try {
            switch (uri.getPath()) {
                case "/provision":
                    Pairing pairing = Pairing.load(app, true);
                    response = Base64.encode(pairing.key, Base64.NO_WRAP);
                    Arrays.fill(pairing.key, (byte) 0);
                    Relay.arm();
                    break;
                case "/enable":
                    if (!Pairing.enable(app, true)) throw new IOException();
                    Relay.arm();
                    response = ascii("enabled");
                    break;
                case "/disable":
                    if (!Pairing.enable(app, false)) throw new IOException();
                    Relay.disarm();
                    app.stopService(new Intent(app, Relay.class));
                    response = ascii("disabled");
                    break;
                case "/active":
                case "/passive":
                    boolean activate = "/active".equals(uri.getPath());
                    if ((activate && !Receiver.canConnect(app)) || !Pairing.setActive(app, activate))
                        throw new IOException();
                    response = ascii(activate ? "active" : "passive");
                    break;
                case "/status":
                    response = ascii("enabled=" + Pairing.enabled(app) + " " + Relay.summary()
                        + " mode=" + (Pairing.active(app) ? "active" : "passive")
                        + " connectGranted=" + Receiver.canConnect(app));
                    break;
                default: throw new FileNotFoundException();
            }
            ParcelFileDescriptor[] ends = ParcelFileDescriptor.createPipe();
            try (OutputStream out = new ParcelFileDescriptor.AutoCloseOutputStream(ends[1])) {
                out.write(response);
            } catch (IOException error) {
                ends[0].close();
                throw error;
            }
            return ends[0];
        } catch (Exception error) {
            throw new FileNotFoundException("Operation unavailable");
        } finally {
            if (response != null) Arrays.fill(response, (byte) 0);
            Binder.restoreCallingIdentity(token);
        }
    }

    private static byte[] ascii(String value) { return value.getBytes(StandardCharsets.US_ASCII); }
    public Cursor query(Uri u, String[] p, String s, String[] a, String o) { return null; }
    public String getType(Uri u) { return null; }
    public Uri insert(Uri u, ContentValues v) { throw new UnsupportedOperationException(); }
    public int delete(Uri u, String s, String[] a) { throw new UnsupportedOperationException(); }
    public int update(Uri u, ContentValues v, String s, String[] a) { throw new UnsupportedOperationException(); }
}
