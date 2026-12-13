package android.view
open class View {
    var isEnabled: Boolean = true
    val rootView: View get() = this
    fun findViewById(id: Int): View? = null
}
