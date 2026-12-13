package android.util

class DisplayMetrics {
    @JvmField val widthPixels = 1206
    @JvmField val heightPixels = 2622
    @JvmField val density = 3.0f
}
// Never pass extension logs, potentially containing credentials, into the RPC stream.
object Log {
    @JvmStatic @JvmOverloads fun e(tag: String?, text: String?, error: Throwable? = null) = 0
    @JvmStatic @JvmOverloads fun w(tag: String?, text: String?, error: Throwable? = null) = 0
    @JvmStatic @JvmOverloads fun d(tag: String?, text: String?, error: Throwable? = null) = 0
    @JvmStatic @JvmOverloads fun i(tag: String?, text: String?, error: Throwable? = null) = 0
    @JvmStatic @JvmOverloads fun v(tag: String?, text: String?, error: Throwable? = null) = 0
    @JvmStatic fun println(priority: Int, tag: String?, text: String?) = 0
}
object Base64 {
    @JvmStatic fun decode(input: String, flags: Int): ByteArray =
        (if (flags and 8 != 0) java.util.Base64.getUrlDecoder() else java.util.Base64.getMimeDecoder()).decode(input)
    @JvmStatic fun decode(input: ByteArray, flags: Int) = decode(String(input, Charsets.US_ASCII), flags)
    @JvmStatic fun encodeToString(input: ByteArray, flags: Int): String {
        val encoder = if (flags and 8 != 0) java.util.Base64.getUrlEncoder() else java.util.Base64.getEncoder()
        return (if (flags and 1 != 0) encoder.withoutPadding() else encoder).encodeToString(input)
    }
    @JvmStatic fun encode(input: ByteArray, flags: Int) = encodeToString(input, flags).toByteArray()
}
