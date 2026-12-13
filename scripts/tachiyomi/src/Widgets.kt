package android.widget
import android.view.View
open class TextView : View() {
    var error: CharSequence? = null
    fun addTextChangedListener(listener: android.text.TextWatcher) {}
    fun setInputType(type: Int) {}
    fun setSingleLine(single: Boolean) {}
}
class EditText : TextView()
class Button : TextView()
