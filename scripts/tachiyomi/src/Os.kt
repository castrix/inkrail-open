package android.os

import java.util.Locale

object Build {
    const val ID = "Inkrail"
    const val MANUFACTURER = "Inkrail"
    const val MODEL = "Desktop"
    object VERSION { const val RELEASE = "14"; const val SDK_INT = 34 }
}
class Bundle
object SystemClock {
    @JvmStatic fun elapsedRealtime() = System.nanoTime() / 1000000L
    @JvmStatic fun uptimeMillis() = elapsedRealtime()
}
class LocaleList {
    fun get(index: Int): Locale = Locale.getDefault()
    fun size() = 1
    companion object { @JvmStatic fun getDefault() = LocaleList() }
}
class Looper {
    companion object {
        private val main = Looper()
        @JvmStatic fun getMainLooper() = main
        @JvmStatic fun myLooper() = main
    }
}
class Handler(val looper: Looper) {
    fun post(fn: Runnable): Boolean { fn.run(); return true }
}
