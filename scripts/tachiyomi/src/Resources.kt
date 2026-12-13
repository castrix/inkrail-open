package android.content.res

class Resources {
    val displayMetrics = android.util.DisplayMetrics()
    companion object { @JvmStatic fun getSystem() = Resources() }
}
