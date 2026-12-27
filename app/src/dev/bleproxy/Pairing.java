package dev.bleproxy;

import android.content.Context;
import android.security.keystore.*;
import android.util.Base64;
import java.security.*;
import java.util.*;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;

final class Pairing {
    private static final String ALIAS = "proxy-pairing";
    private static final String STORE = "AndroidKeyStore";
    final String id;
    final byte[] key;

    private Pairing(byte[] bytes) {
        if (bytes.length != 38) throw new IllegalArgumentException();
        StringJoiner parts = new StringJoiner(":");
        for (int i = 0; i < 6; i++) parts.add(String.format(Locale.ROOT, "%02X", bytes[i]));
        id = parts.toString();
        key = Arrays.copyOfRange(bytes, 6, 38);
        Arrays.fill(bytes, (byte) 0);
    }

    static synchronized Pairing load(Context context, boolean create) throws Exception {
        var prefs = context.getSharedPreferences(ALIAS, Context.MODE_PRIVATE);
        String saved = prefs.getString("sealed", null);
        if (create && saved != null) throw new GeneralSecurityException();
        if (!create && saved == null) return null;
        KeyStore store = KeyStore.getInstance(STORE);
        store.load(null);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        if (saved != null) {
            byte[] data = Base64.decode(saved, Base64.NO_WRAP);
            cipher.init(Cipher.DECRYPT_MODE, store.getKey(ALIAS, null), new GCMParameterSpec(128, data, 0, 12));
            return new Pairing(cipher.doFinal(data, 12, data.length - 12));
        }
        KeyGenerator generator = KeyGenerator.getInstance("AES", STORE);
        generator.init(new KeyGenParameterSpec.Builder(ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        cipher.init(Cipher.ENCRYPT_MODE, generator.generateKey());
        byte[] raw = new byte[38];
        new SecureRandom().nextBytes(raw);
        raw[0] = (byte) ((raw[0] & 0xfc) | 2);
        byte[] sealed = cipher.doFinal(raw);
        byte[] data = Arrays.copyOf(cipher.getIV(), 12 + sealed.length);
        System.arraycopy(sealed, 0, data, 12, sealed.length);
        if (!prefs.edit().putString("sealed", Base64.encodeToString(data, Base64.NO_WRAP)).putBoolean("enabled", true).commit())
            throw new GeneralSecurityException();
        return new Pairing(raw);
    }

    static boolean active(Context context) {
        return context.getSharedPreferences(ALIAS, Context.MODE_PRIVATE).getBoolean("active", false);
    }

    static synchronized boolean setActive(Context context, boolean active) {
        var prefs = context.getSharedPreferences(ALIAS, Context.MODE_PRIVATE);
        return prefs.contains("sealed") && !enabled(context)
            && prefs.edit().putBoolean("active", active).commit();
    }

    static boolean enabled(Context context) {
        return context.getSharedPreferences(ALIAS, Context.MODE_PRIVATE).getBoolean("enabled", false);
    }

    static synchronized boolean enable(Context context, boolean enabled) {
        var prefs = context.getSharedPreferences(ALIAS, Context.MODE_PRIVATE);
        return prefs.contains("sealed") && prefs.edit().putBoolean("enabled", enabled).commit();
    }
}
