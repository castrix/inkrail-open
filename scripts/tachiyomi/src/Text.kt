package android.text
interface Editable : CharSequence
interface TextWatcher {
    fun beforeTextChanged(value: CharSequence?, start: Int, count: Int, after: Int)
    fun onTextChanged(value: CharSequence?, start: Int, before: Int, count: Int)
    fun afterTextChanged(value: Editable?)
}
