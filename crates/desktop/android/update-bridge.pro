# Tauri calls this method via JNI. Keep it even when Gradle reuses Rust
# artifacts and the generated proguard-tauri.pro has not been recreated.
-keep class studio.yanzhou.writer.TauriActivity {
  public app.tauri.plugin.PluginManager getPluginManager();
}
