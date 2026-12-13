package eu.kanade.tachiyomi.source.online

import eu.kanade.tachiyomi.source.CatalogueSource
import eu.kanade.tachiyomi.source.model.*
import eu.kanade.tachiyomi.network.*
import okhttp3.*
import okhttp3.HttpUrl.Companion.toHttpUrl
import java.security.MessageDigest
import java.util.Locale
import rx.Observable
import uy.kohesive.injekt.Injekt

open class HttpSource : CatalogueSource {
    override open val name: String get() = javaClass.simpleName
    override open val lang: String get() = "all"
    open val baseUrl: String get() = ""
    open val versionId: Int get() = 1
    override open val supportsLatest: Boolean get() = false
    open val supportsRelatedMangas: Boolean get() = false
    private val generatedId by lazy {
        val key = name.lowercase(Locale.ROOT) + "/" + lang + "/" + versionId
        val hash = MessageDigest.getInstance("MD5").digest(key.toByteArray())
        java.nio.ByteBuffer.wrap(hash).long and Long.MAX_VALUE
    }
    override open val id: Long get() = generatedId
    protected open val network: NetworkHelper get() = Injekt.network
    open val client: OkHttpClient get() = network.client
    open val headers: Headers by lazy { headersBuilder().build() }
    protected open fun headersBuilder() = Headers.Builder().add("User-Agent", network.defaultUserAgent)
    override open fun getFilterList() = FilterList()

    protected fun request(url: String) = Request.Builder().url(resolve(url)).headers(headers).build()
    private fun resolve(url: String) = if (url.startsWith("http://") || url.startsWith("https://")) url
        else baseUrl.toHttpUrl().resolve(url)?.toString() ?: throw IllegalArgumentException("Invalid source link")
    private fun <T> call(request: Request, parse: (Response) -> T) = Observable.fromCallable {
        client.newCall(request).execute().use {
            if (!it.isSuccessful) throw HttpException(it.code)
            parse(it)
        }
    }
    protected open fun popularMangaRequest(page: Int): Request = unsupported()
    protected open fun popularMangaParse(response: Response): MangasPage = unsupported()
    protected open fun latestUpdatesRequest(page: Int): Request = unsupported()
    protected open fun latestUpdatesParse(response: Response): MangasPage = unsupported()
    protected open fun searchMangaRequest(page: Int, query: String, filters: FilterList): Request = unsupported()
    protected open fun searchMangaParse(response: Response): MangasPage = unsupported()
    open fun mangaDetailsRequest(manga: SManga) = request(manga.url)
    protected open fun mangaDetailsParse(response: Response): SManga = unsupported()
    protected open fun chapterListRequest(manga: SManga) = request(manga.url)
    protected open fun chapterListParse(response: Response): List<SChapter> = unsupported()
    protected open fun pageListRequest(chapter: SChapter) = request(chapter.url)
    protected open fun pageListParse(response: Response): List<Page> = unsupported()
    protected open fun imageUrlRequest(page: Page) = request(page.url)
    protected open fun imageUrlParse(response: Response): String = unsupported()
    protected open fun imageRequest(page: Page) = request(page.imageUrl ?: page.url)
    open fun prepareNewChapter(chapter: SChapter, manga: SManga) {}
    open fun getMangaUrl(manga: SManga) = resolve(manga.url)
    open fun getChapterUrl(chapter: SChapter) = resolve(chapter.url)
    open fun fetchPopularManga(page: Int): Observable<MangasPage> = call(popularMangaRequest(page), ::popularMangaParse)
    open fun fetchLatestUpdates(page: Int): Observable<MangasPage> = call(latestUpdatesRequest(page), ::latestUpdatesParse)
    open fun fetchSearchManga(page: Int, query: String, filters: FilterList): Observable<MangasPage> =
        call(searchMangaRequest(page, query, filters), ::searchMangaParse)
    open fun fetchMangaDetails(manga: SManga): Observable<SManga> = call(mangaDetailsRequest(manga), ::mangaDetailsParse)
    open fun fetchChapterList(manga: SManga): Observable<List<SChapter>> = call(chapterListRequest(manga), ::chapterListParse)
    open fun fetchPageList(chapter: SChapter): Observable<List<Page>> = call(pageListRequest(chapter), ::pageListParse)
    open fun fetchImageUrl(page: Page): Observable<String> = call(imageUrlRequest(page), ::imageUrlParse)
    open fun fetchImage(page: Page): Observable<Response> = Observable.fromCallable { client.newCall(imageRequest(page)).execute() }
    override open suspend fun getPopularManga(page: Int): MangasPage = fetchPopularManga(page).toBlocking().single()
    override open suspend fun getLatestUpdates(page: Int): MangasPage = fetchLatestUpdates(page).toBlocking().single()
    override open suspend fun getSearchManga(page: Int, query: String, filters: FilterList): MangasPage =
        fetchSearchManga(page, query, filters).toBlocking().single()
    override open suspend fun getMangaDetails(manga: SManga): SManga = fetchMangaDetails(manga).toBlocking().single()
    override open suspend fun getChapterList(manga: SManga): List<SChapter> = fetchChapterList(manga).toBlocking().single()
    override open suspend fun getMangaUpdate(manga: SManga, chapters: List<SChapter>, fetchDetails: Boolean, fetchChapters: Boolean) =
        SMangaUpdate(if (fetchDetails) getMangaDetails(manga) else null, if (fetchChapters) getChapterList(manga) else null)
    override open suspend fun getPageList(chapter: SChapter): List<Page> = fetchPageList(chapter).toBlocking().single()
    open suspend fun getImageUrl(page: Page) = fetchImageUrl(page).toBlocking().single()
    open suspend fun getImage(page: Page): Response = fetchImage(page).toBlocking().single()
    fun inkrailRequest(url: String): Response = client.newCall(request(url)).execute()
    fun SManga.setUrlWithoutDomain(url: String) { this.url = withoutDomain(url) }
    fun SChapter.setUrlWithoutDomain(url: String) { this.url = withoutDomain(url) }
    private fun withoutDomain(url: String) = runCatching { val u = java.net.URI(url); (u.rawPath ?: "") + (u.rawQuery?.let { "?" + it } ?: "") }.getOrDefault(url)
    private fun unsupported(): Nothing = throw UnsupportedOperationException("This source does not provide this operation")
}
