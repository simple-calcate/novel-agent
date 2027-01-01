package studio.yanzhou.writer

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import androidx.core.content.FileProvider
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File

// Rust authenticates the release and the complete file first. Check Android's
// own signing identity as well, including for locally signed development builds.
@TauriPlugin
class InstallUpdatePlugin(private val activity: Activity) : Plugin(activity) {
    @Command
    fun install(invoke: Invoke) {
        fun finish(value: String) {
            val response = JSObject()
            response.put("status", value)
            invoke.resolve(response)
        }
        try {
            val apk = File(activity.cacheDir, "updates/yanzhou-android.apk")
            val pm = activity.packageManager
            val flags = PackageManager.PackageInfoFlags.of(PackageManager.GET_SIGNING_CERTIFICATES.toLong())
            val installed = pm.getPackageInfo(activity.packageName, flags)
            val next = pm.getPackageArchiveInfo(apk.absolutePath, flags)
            val signers = installed.signingInfo?.apkContentsSigners
            if (next == null || next.packageName != activity.packageName ||
                next.longVersionCode <= installed.longVersionCode ||
                next.versionName != invoke.getArgs().getString("version") ||
                (next.applicationInfo?.minSdkVersion ?: Int.MAX_VALUE) > android.os.Build.VERSION.SDK_INT ||
                signers.isNullOrEmpty() ||
                !signers.contentEquals(next.signingInfo?.apkContentsSigners)) {
                finish("invalid")
                return
            }
            if (!pm.canRequestPackageInstalls()) {
                activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.fromParts("package", activity.packageName, null)))
                finish("permission")
                return
            }
            val uri = FileProvider.getUriForFile(activity, activity.packageName + ".fileprovider", apk)
            val intent = Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            val systemOnly = PackageManager.ResolveInfoFlags.of(
                (PackageManager.MATCH_SYSTEM_ONLY or PackageManager.MATCH_DEFAULT_ONLY).toLong())
            val installer = pm.queryIntentActivities(intent, systemOnly).firstOrNull()
                ?: throw IllegalStateException("No system installer")
            intent.setClassName(installer.activityInfo.packageName, installer.activityInfo.name)
            activity.startActivity(intent)
            finish("opened")
        } catch (_: Exception) {
            invoke.reject("无法启动系统安装程序。")
        }
    }
}
