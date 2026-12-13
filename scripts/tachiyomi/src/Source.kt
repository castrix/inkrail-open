package eu.kanade.tachiyomi.source

import androidx.preference.PreferenceScreen
import eu.kanade.tachiyomi.source.model.*

interface SourceFactory { fun createSources(): List<Source> }
interface ConfigurableSource { fun setupPreferenceScreen(screen: PreferenceScreen) }

interface Source {
    val id: Long
    val name: String
    val lang: String
    suspend fun getMangaDetails(manga: SManga): SManga
    suspend fun getChapterList(manga: SManga): List<SChapter>
    suspend fun getPageList(chapter: SChapter): List<Page>
    suspend fun getMangaUpdate(manga: SManga, chapters: List<SChapter>, fetchDetails: Boolean, fetchChapters: Boolean): SMangaUpdate
}
interface CatalogueSource : Source {
    val supportsLatest: Boolean
    fun getFilterList(): FilterList
    suspend fun getPopularManga(page: Int): MangasPage
    suspend fun getLatestUpdates(page: Int): MangasPage
    suspend fun getSearchManga(page: Int, query: String, filters: FilterList): MangasPage
}
