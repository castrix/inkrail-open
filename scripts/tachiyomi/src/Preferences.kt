package androidx.preference

import android.content.Context
import android.content.SharedPreferences
import android.widget.EditText

open class Preference(val context: Context) {
    var key: String? = null
    var title: CharSequence? = null
    var summary: CharSequence? = null
    var isEnabled = true
    var isVisible = true
    var isPersistent = true
    var defaultValue: Any? = null
    var onPreferenceChangeListener: OnPreferenceChangeListener? = null
    var onPreferenceClickListener: OnPreferenceClickListener? = null
    fun interface OnPreferenceChangeListener { fun onPreferenceChange(preference: Preference, value: Any?): Boolean }
    fun interface OnPreferenceClickListener { fun onPreferenceClick(preference: Preference): Boolean }
    fun setIconSpaceReserved(value: Boolean) {}
    fun setDependency(key: String?) {}
    fun setSummaryProvider(provider: SummaryProvider<*>?) {}
    fun interface SummaryProvider<T : Preference> { fun provideSummary(preference: T): CharSequence }
}
open class PreferenceGroup(context: Context) : Preference(context) {
    val children = mutableListOf<Preference>()
    fun addPreference(item: Preference) = children.add(item)
    fun removePreference(item: Preference) = children.remove(item)
    fun getPreference(index: Int) = children[index]
    val preferenceCount get() = children.size
    fun flattened(): List<Preference> = children.flatMap { if (it is PreferenceGroup) it.flattened() else listOf(it) }
}
class PreferenceScreen(context: Context) : PreferenceGroup(context)
class PreferenceCategory(context: Context) : PreferenceGroup(context)
open class ListPreference(context: Context) : Preference(context) {
    var entries: Array<CharSequence>? = null
    var entryValues: Array<CharSequence>? = null
    var value: String? = null
    fun findIndexOfValue(value: String?) = entryValues?.indexOfFirst { it.toString() == value } ?: -1
    val entry: CharSequence? get() = entries?.getOrNull(findIndexOfValue(value))
}
class MultiSelectListPreference(context: Context) : ListPreference(context) {
    var values: Set<String> = emptySet()
}
class EditTextPreference(context: Context) : Preference(context) {
    var text: String? = null
    var onBindEditTextListener: OnBindEditTextListener? = null
    fun interface OnBindEditTextListener { fun onBindEditText(field: EditText) }
}
open class TwoStatePreference(context: Context) : Preference(context) {
    var isChecked = false
    var summaryOn: CharSequence? = null
    var summaryOff: CharSequence? = null
}
class SwitchPreferenceCompat(context: Context) : TwoStatePreference(context)
class CheckBoxPreference(context: Context) : TwoStatePreference(context)
class SwitchPreference(context: Context) : TwoStatePreference(context)
