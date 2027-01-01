package studio.yanzhou.writer

import android.app.Activity
import android.app.UiModeManager
import android.os.Bundle
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsAnimation
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.view.WindowInsetsControllerCompat
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin

class MainActivity : TauriActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        tint(resources.configuration.isNightModeActive)
        followKeyboard(findViewById(android.R.id.content))
    }

    override fun onWebViewCreate(webView: WebView) {
        super.onWebViewCreate(webView)
        webView.setBackgroundColor(getColor(R.color.yz_paper))
    }

    fun applyAppearance(dark: Boolean) {
        // Android selects the splash theme before the activity exists. Save
        // the choice for this application only, never change the device mode.
        getSystemService(UiModeManager::class.java)?.setApplicationNightMode(
            if (dark) UiModeManager.MODE_NIGHT_YES else UiModeManager.MODE_NIGHT_NO
        )
        tint(dark)
    }

    private fun tint(dark: Boolean) {
        val content = findViewById<View>(android.R.id.content)
        content.setBackgroundColor(getColor(if (dark) R.color.yz_paper_night else R.color.yz_paper_day))
        WindowInsetsControllerCompat(window, content).apply {
            isAppearanceLightStatusBars = !dark
            isAppearanceLightNavigationBars = !dark
        }
    }

    private fun followKeyboard(content: View) {
        val ime = WindowInsets.Type.ime()
        val edges = WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or ime
        val moving = mutableSetOf<WindowInsetsAnimation>()
        fun fit(insets: WindowInsets) {
            // The keyboard already overlaps the navigation bar.
            val safe = insets.getInsets(edges)
            content.setPadding(safe.left, safe.top, safe.right, safe.bottom)
        }
        content.setOnApplyWindowInsetsListener { _, insets ->
            // Android announces the final size before drawing the first IME
            // frame. Applying it immediately exposes a blank band under the page.
            if (moving.isEmpty()) fit(insets)
            WindowInsets.CONSUMED
        }
        content.setWindowInsetsAnimationCallback(object :
            WindowInsetsAnimation.Callback(DISPATCH_MODE_STOP) {
            override fun onPrepare(animation: WindowInsetsAnimation) {
                if (animation.typeMask and ime != 0) moving.add(animation)
            }

            override fun onProgress(
                insets: WindowInsets,
                runningAnimations: MutableList<WindowInsetsAnimation>
            ): WindowInsets {
                if (moving.isNotEmpty()) fit(insets)
                return insets
            }

            override fun onEnd(animation: WindowInsetsAnimation) {
                // Reconcile the last frame even after an interrupted back swipe.
                if (moving.remove(animation) && moving.isEmpty()) content.requestApplyInsets()
            }
        })
        content.requestApplyInsets()
    }
}

@TauriPlugin
class PaperPlugin(private val activity: Activity) : Plugin(activity) {
    @Command
    fun appearance(invoke: Invoke) {
        val dark = invoke.getArgs().getBoolean("night")
        activity.runOnUiThread {
            (activity as MainActivity).applyAppearance(dark)
            invoke.resolve()
        }
    }
}
