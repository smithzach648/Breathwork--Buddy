package com.breathward.app;

import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;

import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.ByteArrayOutputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import javax.net.ssl.HttpsURLConnection;

@CapacitorPlugin(name = "BreathwardDevice")
public class BreathwardDevice extends Plugin {
    private static final int TEXT_LIMIT = 16 * 1024 * 1024;
    private static final String MEDIA = "https://smithzach648.github.io/Breathwork--Buddy/listen/";
    private final ExecutorService files = Executors.newSingleThreadExecutor();
    private AudioManager audio;
    private AudioFocusRequest focusRequest;
    private boolean focusHeld;
    private boolean playbackActive;
    private boolean fileOperation;

    private final AudioManager.OnAudioFocusChangeListener focusListener =
        change -> { if (change < 0) interrupt(); };

    private final BroadcastReceiver routeReceiver = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            if (AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(intent.getAction())) interrupt();
        }
    };

    @Override public void load() {
        audio = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        ContextCompat.registerReceiver(getContext(), routeReceiver,
            new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY), ContextCompat.RECEIVER_NOT_EXPORTED);
    }
    void goBack() { notifyListeners("back", new JSObject()); }
    private void interrupt() {
        if (!playbackActive) return;
        playbackActive = false;
        relinquishFocus();
        notifyListeners("interruption", new JSObject(), true);
    }
    private void relinquishFocus() {
        if (!focusHeld) return;
        if (Build.VERSION.SDK_INT >= 26 && focusRequest != null) audio.abandonAudioFocusRequest(focusRequest);
        else audio.abandonAudioFocus(focusListener);
        focusHeld = false;
    }
    @PluginMethod public void setPlaybackActive(PluginCall call) {
        final boolean active = Boolean.TRUE.equals(call.getBoolean("active"));
        getActivity().runOnUiThread(() -> {
            playbackActive = active;
            if (!active) { relinquishFocus(); call.resolve(); return; }
            if (!focusHeld) {
                int result;
                if (Build.VERSION.SDK_INT >= 26) {
                    focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                        .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
                        .setWillPauseWhenDucked(true).setOnAudioFocusChangeListener(focusListener).build();
                    result = audio.requestAudioFocus(focusRequest);
                } else {
                    result = audio.requestAudioFocus(focusListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN);
                }
                focusHeld = result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
                if (!focusHeld) interrupt();
            }
            call.resolve();
        });
    }
    @Override protected void handleOnPause() { interrupt(); }
    @Override protected void handleOnDestroy() {
        relinquishFocus();
        getContext().unregisterReceiver(routeReceiver);
        files.shutdownNow();
    }
    @PluginMethod public void minimize(PluginCall call) {
        getActivity().runOnUiThread(() -> { getActivity().moveTaskToBack(true); call.resolve(); });
    }

    private record Edition(String name, long bytes, String hash) {}
    private Edition edition(PluginCall call) {
        String filename = call.getString("filename", "");
        return switch (filename) {
            case "breathward-settle-into-support-guided.mp3" -> new Edition(filename, 55682269L,
                "f5b6c14e9229ff39a1b74868e0888a9935691124d95f7c6bb5c3031ab4d65900");
            case "breathward-warmth-returns-guided.mp3" -> new Edition(filename, 51842059L,
                "e506b4a07e3c8df424caf18e31ba489c15dc8f2d78e2ef947e86738779ed0334");
            default -> null;
        };
    }
    private byte[] json(PluginCall call) {
        String text = call.getString("text");
        String filename = call.getString("filename", "");
        if (text == null || !filename.matches("[a-z0-9][a-z0-9.-]{0,110}\\.json")) return null;
        byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
        return bytes.length <= TEXT_LIMIT ? bytes : null;
    }
    private synchronized boolean begin(PluginCall call) {
        if (fileOperation) { call.reject("Finish the existing file operation first."); return false; }
        fileOperation = true;
        return true;
    }
    private synchronized void finish() { fileOperation = false; }

    @PluginMethod public void saveText(PluginCall call) {
        if (json(call) == null) { call.reject("Choose a supported JSON file under 16 MB."); return; }
        if (begin(call)) openDocumentPicker(call, call.getString("filename"), "application/json");
    }
    @PluginMethod public void openJson(PluginCall call) {
        if (!begin(call)) return;
        // Some document providers index exported JSON under a generic MIME type.
        Intent picker = new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*").addCategory(Intent.CATEGORY_OPENABLE);
        try { startActivityForResult(call, picker, "jsonResult"); }
        catch (Exception error) { finish(); call.reject("The Android file picker could not open."); }
    }
    @ActivityCallback private void jsonResult(PluginCall call, ActivityResult result) {
        if (call == null) { finish(); return; }
        Uri source = result.getData() == null ? null : result.getData().getData();
        if (result.getResultCode() != Activity.RESULT_OK || source == null) {
            finish(); call.resolve(); return;
        }
        files.execute(() -> {
            try (InputStream input = getContext().getContentResolver().openInputStream(source)) {
                if (input == null) throw new IOException("Document unavailable");
                var bytes = new ByteArrayOutputStream();
                byte[] chunk = new byte[65536];
                for (int count; (count = input.read(chunk)) != -1;) {
                    if (bytes.size() + count > TEXT_LIMIT) throw new IOException("Document too large");
                    bytes.write(chunk, 0, count);
                }
                call.resolve(new JSObject().put("text", bytes.toString(StandardCharsets.UTF_8.name())));
            } catch (Exception error) {
                call.reject("Choose a readable Breathward file under 16 MB.");
            } finally { finish(); }
        });
    }
    @PluginMethod public void saveEdition(PluginCall call) {
        Edition edition = edition(call);
        if (edition == null) { call.reject("Choose an approved Breathward edition."); return; }
        if (!begin(call)) return;
        files.execute(() -> {
            try {
                fetchEdition(edition);
                getActivity().runOnUiThread(() -> openDocumentPicker(call, edition.name(), "audio/mpeg"));
            } catch (Exception error) {
                finish();
                call.reject("The recording could not be verified. Check the connection and try again.");
            }
        });
    }
    private void openDocumentPicker(PluginCall call, String filename, String mime) {
        Intent picker = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        picker.addCategory(Intent.CATEGORY_OPENABLE);
        picker.setType(mime);
        picker.putExtra(Intent.EXTRA_TITLE, filename);
        try { startActivityForResult(call, picker, "documentResult"); }
        catch (Exception error) { finish(); call.reject("The Android file picker could not open."); }
    }
    @ActivityCallback private void documentResult(PluginCall call, ActivityResult result) {
        if (call == null) { finish(); return; }
        Uri destination = result.getData() == null ? null : result.getData().getData();
        if (result.getResultCode() != Activity.RESULT_OK || destination == null) {
            finish(); call.resolve(new JSObject().put("saved", false)); return;
        }
        files.execute(() -> {
            try {
                Edition edition = edition(call);
                File verified = edition == null ? null : fetchEdition(edition);
                byte[] text = edition == null ? json(call) : null;
                if (verified == null && text == null) throw new IOException("Invalid source");
                try (var output = getContext().getContentResolver().openOutputStream(destination, "wt")) {
                    if (output == null) throw new IOException("Destination unavailable");
                    if (verified != null) {
                        try (var input = new java.io.FileInputStream(verified)) {
                            byte[] buffer = new byte[65536];
                            for (int n; (n=input.read(buffer))!=-1;) output.write(buffer,0,n);
                        }
                    } else output.write(text);
                }
                call.resolve(new JSObject().put("saved", true));
            } catch (Exception error) {
                call.reject("The file could not be saved. Check the connection and destination, then retry.");
            } finally { finish(); }
        });
    }
    @PluginMethod public void shareEdition(PluginCall call) {
        Edition edition = edition(call);
        if (edition == null) { call.reject("Choose an approved Breathward edition."); return; }
        if (!begin(call)) return;
        files.execute(() -> {
            try {
                File verified = fetchEdition(edition);
                Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName()+".fileprovider", verified);
                Intent share = new Intent(Intent.ACTION_SEND).setType("audio/mpeg").putExtra(Intent.EXTRA_STREAM, uri);
                share.setClipData(ClipData.newRawUri(edition.name(), uri));
                share.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                getActivity().runOnUiThread(() -> {
                    try { getActivity().startActivity(Intent.createChooser(share, "Share recording")); call.resolve(); }
                    catch (Exception error) { call.reject("The Android share sheet could not open."); }
                    finally { finish(); }
                });
            } catch (Exception error) { finish(); call.reject("The recording could not be shared. Check the connection and retry."); }
        });
    }
    private File fetchEdition(Edition edition) throws Exception {
        File folder = new File(getContext().getCacheDir(), "shared-editions");
        if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException("Cache unavailable");
        File verified = new File(folder, edition.name());
        if (verified.isFile() && verified.length() == edition.bytes()) {
            try (var input = new java.io.FileInputStream(verified)) {
                if (matches(input, null, edition)) return verified;
            }
        }
        File partial = File.createTempFile("edition-", ".part", getContext().getCacheDir());
        var connection = (HttpsURLConnection) new URL(MEDIA + edition.name()).openConnection();
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(15000);
        connection.setReadTimeout(20000);
        try {
            if (connection.getResponseCode() != 200) throw new IOException("Download unavailable");
            try (InputStream input = connection.getInputStream(); FileOutputStream output = new FileOutputStream(partial)) {
                if (!matches(input, output, edition)) throw new IOException("Audio identity mismatch");
            }
            if (!partial.renameTo(verified)) throw new IOException("Could not activate audio file");
            return verified;
        } finally { connection.disconnect(); partial.delete(); }
    }
    private boolean matches(InputStream input, FileOutputStream copy, Edition edition) throws Exception {
        MessageDigest sha = MessageDigest.getInstance("SHA-256");
        byte[] block = new byte[65536];
        long count = 0;
        for (int n; (n=input.read(block))!=-1;) {
            count+=n;
            if (count>edition.bytes() || Thread.currentThread().isInterrupted()) return false;
            sha.update(block,0,n);
            if (copy!=null) copy.write(block,0,n);
        }
        StringBuilder hex = new StringBuilder(64);
        for (byte b:sha.digest()) hex.append(String.format(Locale.ROOT,"%02x",b&255));
        return count==edition.bytes() && edition.hash().contentEquals(hex);
    }
}
