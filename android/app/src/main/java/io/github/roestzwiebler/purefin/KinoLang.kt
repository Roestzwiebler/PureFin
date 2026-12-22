package io.github.roestzwiebler.purefin

import android.content.Context
import androidx.annotation.StringRes
import java.util.Locale

/**
 * PureFin: app language, decided once per process from the Android system locale
 * (including Android 13+ per-app language). German -> de, everything else -> en.
 * The web page receives the same decision via __tigerestBootstrap.language to avoid mixed languages.
 * Changing the system language takes effect after restarting the app.
 */
object KinoLang {
    @Volatile private var appContext: Context? = null
    @Volatile private var decided: Boolean? = null

    fun init(context: Context) {
        val app = context.applicationContext ?: context
        appContext = app
        if (decided == null) {
            decided = app.resources.configuration.locales[0].language == "de"
        }
    }

    val german: Boolean
        get() = decided ?: (Locale.getDefault().language == "de").also { decided = it }

    val code: String
        get() = if (german) "de" else "en"

    fun string(@StringRes id: Int, fallbackEn: String, vararg args: Any): String {
        val ctx = appContext
        if (ctx != null) {
            return if (args.isEmpty()) ctx.getString(id) else ctx.getString(id, *args)
        }
        return if (args.isEmpty()) fallbackEn else String.format(Locale.US, fallbackEn, *args)
    }
}

fun tr(@StringRes id: Int, fallbackEn: String, vararg args: Any): String =
    KinoLang.string(id, fallbackEn, *args)
