package app.logo.localaimdreader.saf

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import android.text.Html
import android.util.Log
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.BufferedReader
import java.io.FileOutputStream
import java.io.InputStreamReader

class LocalSafFsModule : Module() {

    companion object {
        private const val REQ_PICK_TREE = 43901
        private const val REQ_PICK_AUDIO = 43902
        private val PROJECTION = arrayOf(
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
            DocumentsContract.Document.COLUMN_SIZE,
            DocumentsContract.Document.COLUMN_LAST_MODIFIED
        )
        private val MARKDOWN_EXTS = setOf("md", "markdown", "txt")
        private val AUDIO_EXTS = setOf("mp3", "m4a", "wav", "ogg", "opus", "flac", "aac")
    }

    private var pendingPickTreePromise: Promise? = null
    private var pendingPickAudioPromise: Promise? = null

    override fun definition() = ModuleDefinition {
        Name("LocalSafFs")

        Function("ping") { "LocalSafFs:ok" }

        Function("readClipboardText") {
            runCatching {
                val ctx = appContext.reactContext ?: return@runCatching ""
                val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                    ?: return@runCatching ""
                val clip = cm.primaryClip ?: return@runCatching ""
                if (clip.itemCount <= 0) return@runCatching ""
                val item = clip.getItemAt(0)
                val rawText = normalizeClipboardNewlines(
                    item.text?.toString() ?: item.coerceToText(ctx)?.toString() ?: ""
                )
                val htmlText = item.htmlText
                if (!htmlText.isNullOrBlank() && shouldPreferHtmlExtraction(rawText, htmlText)) {
                    val extracted = extractTextPreservingLineBreaksFromHtml(htmlText)
                    if (extracted.isNotBlank()) return@runCatching extracted
                }
                rawText
            }.getOrDefault("")
        }

        Function("writeClipboardText") { text: String ->
            runCatching {
                val ctx = appContext.reactContext ?: return@runCatching false
                val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                    ?: return@runCatching false
                cm.setPrimaryClip(ClipData.newPlainText("Local AI MD Reader", text))
                true
            }.getOrDefault(false)
        }

        OnActivityResult { _, payload ->
            when (payload.requestCode) {
                REQ_PICK_TREE -> {
                    val promise = pendingPickTreePromise ?: return@OnActivityResult
                    pendingPickTreePromise = null
                    if (payload.resultCode != Activity.RESULT_OK || payload.data?.data == null) {
                        promise.resolve(null)
                        return@OnActivityResult
                    }
                    val treeUri = payload.data!!.data!!
                    val ctx = appContext.reactContext
                    if (ctx == null) {
                        promise.reject("ERR_NO_CONTEXT", "React context unavailable", null)
                        return@OnActivityResult
                    }
                    val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                    val persisted = runCatching {
                        ctx.contentResolver.takePersistableUriPermission(treeUri, flags)
                        true
                    }.getOrDefault(false)

                    promise.resolve(
                        mapOf(
                            "treeUri" to treeUri.toString(),
                            "displayName" to resolveTreeDisplayName(treeUri),
                            "persisted" to persisted
                        )
                    )
                }

                REQ_PICK_AUDIO -> {
                    val promise = pendingPickAudioPromise ?: return@OnActivityResult
                    pendingPickAudioPromise = null
                    if (payload.resultCode != Activity.RESULT_OK || payload.data?.data == null) {
                        promise.resolve(null)
                        return@OnActivityResult
                    }
                    val audioUri = payload.data!!.data!!
                    val ctx = appContext.reactContext
                    if (ctx == null) {
                        promise.reject("ERR_NO_CONTEXT", "React context unavailable", null)
                        return@OnActivityResult
                    }
                    val persisted = runCatching {
                        ctx.contentResolver.takePersistableUriPermission(
                            audioUri,
                            Intent.FLAG_GRANT_READ_URI_PERMISSION
                        )
                        true
                    }.getOrDefault(false)

                    var displayName = "imported_audio.mp3"
                    var sizeBytes = 0L
                    ctx.contentResolver.query(audioUri, null, null, null, null)?.use { c ->
                        if (c.moveToFirst()) {
                            val nameIdx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                            val sizeIdx = c.getColumnIndex(OpenableColumns.SIZE)
                            if (nameIdx >= 0) displayName = c.getString(nameIdx) ?: displayName
                            if (sizeIdx >= 0 && !c.isNull(sizeIdx)) sizeBytes = c.getLong(sizeIdx)
                        }
                    }
                    val mimeType = ctx.contentResolver.getType(audioUri) ?: "audio/*"
                    promise.resolve(
                        mapOf(
                            "uri" to audioUri.toString(),
                            "displayName" to displayName,
                            "sizeBytes" to sizeBytes,
                            "mimeType" to mimeType,
                            "persisted" to persisted
                        )
                    )
                }
            }
        }

        AsyncFunction("pickRootDirectory") { promise: Promise ->
            val activity = appContext.currentActivity
            if (activity == null) {
                promise.reject("ERR_NO_ACTIVITY", "Current activity is null", null)
                return@AsyncFunction
            }
            if (pendingPickTreePromise != null) {
                promise.reject("ERR_PICK_IN_PROGRESS", "Directory picker already active", null)
                return@AsyncFunction
            }
            pendingPickTreePromise = promise
            val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
                addFlags(
                    Intent.FLAG_GRANT_READ_URI_PERMISSION or
                        Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
                        Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION or
                        Intent.FLAG_GRANT_PREFIX_URI_PERMISSION
                )
            }
            activity.startActivityForResult(intent, REQ_PICK_TREE)
        }

        AsyncFunction("pickAudioFile") { promise: Promise ->
            val activity = appContext.currentActivity
            if (activity == null) {
                promise.reject("ERR_NO_ACTIVITY", "Current activity is null", null)
                return@AsyncFunction
            }
            if (pendingPickAudioPromise != null) {
                promise.reject("ERR_PICK_IN_PROGRESS", "Audio picker already active", null)
                return@AsyncFunction
            }
            pendingPickAudioPromise = promise
            val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = "audio/*"
                addFlags(
                    Intent.FLAG_GRANT_READ_URI_PERMISSION or
                        Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                )
            }
            activity.startActivityForResult(intent, REQ_PICK_AUDIO)
        }

        AsyncFunction("hasPersistedPermission") { treeUriStr: String ->
            val ctx = appContext.reactContext ?: return@AsyncFunction false
            val target = Uri.parse(treeUriStr)
            ctx.contentResolver.persistedUriPermissions.any { perm ->
                perm.uri == target && perm.isReadPermission && perm.isWritePermission
            }
        }

        AsyncFunction("getPersistedTreeUris") {
            val ctx = appContext.reactContext ?: return@AsyncFunction emptyList<String>()
            ctx.contentResolver.persistedUriPermissions
                .filter { it.isReadPermission }
                .map { it.uri.toString() }
        }

        AsyncFunction("scanMarkdownTree") { treeUriStr: String ->
            val ctx = appContext.reactContext
                ?: throw IllegalStateException("React context unavailable")
            val treeUri = Uri.parse(treeUriStr)
            val rootDocId = DocumentsContract.getTreeDocumentId(treeUri)
            val rootDisplay = resolveTreeDisplayName(treeUri)
            val resolver = ctx.contentResolver

            val t0 = System.nanoTime()
            val files = ArrayList<Map<String, Any>>()
            val folders = ArrayList<String>()
            val folderEntries = ArrayList<Map<String, Any?>>()

            folders.add("/")
            folderEntries.add(
                mapOf(
                    "documentId" to rootDocId,
                    "path" to "/",
                    "name" to rootDisplay,
                    "parentPath" to null
                )
            )

            val queue = ArrayDeque<Pair<String, String>>()
            queue.add(rootDocId to "")

            while (queue.isNotEmpty()) {
                val (parentDocId, relFolder) = queue.removeFirst()
                val parentPath = if (relFolder.isEmpty()) "/" else relFolder
                val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocId)

                resolver.query(childrenUri, PROJECTION, null, null, null)?.use { cursor ->
                    val idxId = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DOCUMENT_ID)
                    val idxName = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DISPLAY_NAME)
                    val idxMime = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_MIME_TYPE)
                    val idxSize = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_SIZE)
                    val idxMod = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_LAST_MODIFIED)

                    while (cursor.moveToNext()) {
                        val docId = if (idxId >= 0) cursor.getString(idxId) ?: continue else continue
                        val name = if (idxName >= 0) cursor.getString(idxName) ?: continue else continue
                        if (name.startsWith(".")) continue

                        val mime = if (idxMime >= 0) cursor.getString(idxMime) ?: "" else ""
                        val size = if (idxSize >= 0 && !cursor.isNull(idxSize)) cursor.getLong(idxSize) else 0L
                        val mod = if (idxMod >= 0 && !cursor.isNull(idxMod)) cursor.getLong(idxMod) else 0L

                        if (mime == DocumentsContract.Document.MIME_TYPE_DIR) {
                            val subPath = if (relFolder.isEmpty()) "/$name" else "$relFolder/$name"
                            folders.add(subPath)
                            folderEntries.add(
                                mapOf(
                                    "documentId" to docId,
                                    "path" to subPath,
                                    "name" to name,
                                    "parentPath" to parentPath
                                )
                            )
                            queue.add(docId to subPath)
                        } else {
                            val ext = name.substringAfterLast('.', "").lowercase()
                            val kind = when {
                                ext in MARKDOWN_EXTS -> "markdown"
                                ext in AUDIO_EXTS -> "audio"
                                else -> null
                            } ?: continue

                            val relPath = if (relFolder.isEmpty()) name else "${relFolder.removePrefix("/")}/$name"
                            val docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId)

                            files.add(
                                mapOf(
                                    "documentId" to docId,
                                    "uri" to docUri.toString(),
                                    "relativePath" to relPath,
                                    "folderPath" to parentPath,
                                    "name" to name,
                                    "sizeBytes" to size,
                                    "lastModifiedMs" to mod,
                                    "mimeType" to mime,
                                    "kind" to kind
                                )
                            )
                        }
                    }
                }
            }

            val elapsedMs = (System.nanoTime() - t0) / 1_000_000L
            mapOf(
                "treeUri" to treeUriStr,
                "files" to files,
                "folders" to folders,
                "folderEntries" to folderEntries,
                "totalFiles" to files.size,
                "totalFolders" to folders.size,
                "scanDurationMs" to elapsedMs
            )
        }

        AsyncFunction("readTextFile") { treeUriStr: String, documentId: String ->
            val ctx = appContext.reactContext
                ?: throw IllegalStateException("React context unavailable")
            val treeUri = Uri.parse(treeUriStr)
            val docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, documentId)
            val resolver = ctx.contentResolver

            val meta = queryMeta(docUri)
            val content = resolver.openInputStream(docUri)?.use { input ->
                BufferedReader(InputStreamReader(input, Charsets.UTF_8)).readText()
            } ?: throw IllegalStateException("无法读取文件流: $documentId")

            mapOf(
                "documentId" to documentId,
                "content" to content,
                "lastModifiedMs" to meta.first,
                "sizeBytes" to meta.second
            )
        }

        AsyncFunction("writeTextFileWithConflictCheck") {
            treeUriStr: String,
            documentId: String,
            content: String,
            expectedLastModifiedMs: Double,
            forceOverwrite: Boolean ->

            val ctx = appContext.reactContext
                ?: throw IllegalStateException("React context unavailable")
            val treeUri = Uri.parse(treeUriStr)
            val docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, documentId)
            val resolver = ctx.contentResolver

            val (liveMod, _) = queryMeta(docUri)
            val expected = expectedLastModifiedMs.toLong()
            if (!forceOverwrite && expected > 0L && liveMod > 0L && kotlin.math.abs(liveMod - expected) > 1000L) {
                return@AsyncFunction mapOf(
                    "ok" to false,
                    "conflict" to true,
                    "lastModifiedMs" to liveMod,
                    "externalLastModifiedMs" to liveMod
                )
            }

            writeUtf8Safely(resolver, docUri, content)

            val (newMod, _) = queryMeta(docUri)
            Log.i("LocalSafFs", "Saved SAF doc=$documentId bytes=${content.toByteArray(Charsets.UTF_8).size} newMod=$newMod")
            mapOf(
                "ok" to true,
                "conflict" to false,
                "lastModifiedMs" to newMod
            )
        }

        AsyncFunction("createMarkdownFile") {
            treeUriStr: String,
            parentDocumentId: String,
            fileName: String,
            content: String ->

            val ctx = appContext.reactContext
                ?: throw IllegalStateException("React context unavailable")
            val treeUri = Uri.parse(treeUriStr)
            val parentId = parentDocumentId.ifBlank { DocumentsContract.getTreeDocumentId(treeUri) }
            val parentUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, parentId)
            val resolver = ctx.contentResolver

            val safeName = if (fileName.endsWith(".md", ignoreCase = true)) fileName else "$fileName.md"
            val createdUri = DocumentsContract.createDocument(resolver, parentUri, "text/markdown", safeName)
                ?: throw IllegalStateException("SAF 创建文件失败: $safeName")

            writeUtf8Safely(resolver, createdUri, content)

            val createdId = DocumentsContract.getDocumentId(createdUri)
            val (mod, _) = queryMeta(createdUri)
            mapOf(
                "documentId" to createdId,
                "uri" to createdUri.toString(),
                "name" to safeName,
                "lastModifiedMs" to mod
            )
        }

        AsyncFunction("createFolder") {
            treeUriStr: String,
            parentDocumentId: String,
            folderName: String ->

            val ctx = appContext.reactContext
                ?: throw IllegalStateException("React context unavailable")
            val treeUri = Uri.parse(treeUriStr)
            val parentId = parentDocumentId.ifBlank { DocumentsContract.getTreeDocumentId(treeUri) }
            val parentUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, parentId)
            val resolver = ctx.contentResolver

            val clean = folderName.trim().replace('/', '_')
            require(clean.isNotEmpty()) { "文件夹名称不能为空" }
            val createdUri = DocumentsContract.createDocument(
                resolver,
                parentUri,
                DocumentsContract.Document.MIME_TYPE_DIR,
                clean
            ) ?: throw IllegalStateException("SAF 创建目录失败: $clean")

            val createdId = DocumentsContract.getDocumentId(createdUri)
            val (mod, _) = queryMeta(createdUri)
            mapOf(
                "documentId" to createdId,
                "uri" to createdUri.toString(),
                "name" to clean,
                "lastModifiedMs" to mod
            )
        }

        AsyncFunction("deleteDocument") { treeUriStr: String, documentId: String ->
            val ctx = appContext.reactContext
                ?: throw IllegalStateException("React context unavailable")
            val treeUri = Uri.parse(treeUriStr)
            val docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, documentId)
            DocumentsContract.deleteDocument(ctx.contentResolver, docUri)
        }

        AsyncFunction("renameDocument") { treeUriStr: String, documentId: String, newName: String ->
            val ctx = appContext.reactContext
                ?: throw IllegalStateException("React context unavailable")
            val clean = newName.trim().replace('/', '_')
            require(clean.isNotEmpty()) { "名称不能为空" }
            val treeUri = Uri.parse(treeUriStr)
            val docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, documentId)
            val resolver = ctx.contentResolver

            val renamedUri = DocumentsContract.renameDocument(resolver, docUri, clean)
                ?: throw IllegalStateException("SAF 重命名失败: $clean")
            val renamedId = DocumentsContract.getDocumentId(renamedUri)
            val (mod, _) = queryMeta(renamedUri)
            val actualName = queryDisplayName(renamedUri) ?: clean
            mapOf(
                "documentId" to renamedId,
                "uri" to renamedUri.toString(),
                "name" to actualName,
                "lastModifiedMs" to mod
            )
        }

        AsyncFunction("moveDocument") {
            treeUriStr: String,
            sourceDocumentId: String,
            sourceParentDocumentId: String,
            targetParentDocumentId: String ->

            val ctx = appContext.reactContext
                ?: throw IllegalStateException("React context unavailable")
            val treeUri = Uri.parse(treeUriStr)
            val rootId = DocumentsContract.getTreeDocumentId(treeUri)
            val srcParentId = sourceParentDocumentId.ifBlank { rootId }
            val dstParentId = targetParentDocumentId.ifBlank { rootId }
            if (srcParentId == dstParentId) {
                val sameUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, sourceDocumentId)
                val (mod, _) = queryMeta(sameUri)
                val name = queryDisplayName(sameUri) ?: ""
                return@AsyncFunction mapOf(
                    "documentId" to sourceDocumentId,
                    "uri" to sameUri.toString(),
                    "name" to name,
                    "lastModifiedMs" to mod
                )
            }

            val resolver = ctx.contentResolver
            val sourceUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, sourceDocumentId)
            val sourceParentUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, srcParentId)
            val targetParentUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, dstParentId)

            // Primary path: atomic DocumentsContract.moveDocument (API 24+)
            val movedUri: Uri? = runCatching {
                DocumentsContract.moveDocument(resolver, sourceUri, sourceParentUri, targetParentUri)
            }.onFailure {
                Log.w("LocalSafFs", "DocumentsContract.moveDocument failed, trying fallback: ${it.message}")
            }.getOrNull()

            if (movedUri != null) {
                val movedId = DocumentsContract.getDocumentId(movedUri)
                val (mod, _) = queryMeta(movedUri)
                val name = queryDisplayName(movedUri) ?: ""
                return@AsyncFunction mapOf(
                    "documentId" to movedId,
                    "uri" to movedUri.toString(),
                    "name" to name,
                    "lastModifiedMs" to mod
                )
            }

            // Fallback path for non-directory files on ROMs whose provider lacks moveDocument
            val (mime, displayName) = queryMimeAndName(sourceUri)
            if (mime == DocumentsContract.Document.MIME_TYPE_DIR) {
                throw IllegalStateException("当前系统不支持直接移动文件夹")
            }
            val bytes = resolver.openInputStream(sourceUri)?.use { it.readBytes() }
                ?: throw IllegalStateException("无法读取源文件以执行移动")
            val safeMime = mime.ifBlank { "application/octet-stream" }
            val safeName = displayName.ifBlank { "moved_file.md" }
            val createdUri = DocumentsContract.createDocument(resolver, targetParentUri, safeMime, safeName)
                ?: throw IllegalStateException("在目标目录创建文件失败: $safeName")

            resolver.openOutputStream(createdUri, "w")?.use { out ->
                out.write(bytes)
                out.flush()
            } ?: throw IllegalStateException("写入目标文件失败: $safeName")

            // Only delete source after target write succeeded
            DocumentsContract.deleteDocument(resolver, sourceUri)

            val createdId = DocumentsContract.getDocumentId(createdUri)
            val (mod, _) = queryMeta(createdUri)
            val actualName = queryDisplayName(createdUri) ?: safeName
            mapOf(
                "documentId" to createdId,
                "uri" to createdUri.toString(),
                "name" to actualName,
                "lastModifiedMs" to mod
            )
        }

        AsyncFunction("seedBenchmarkTree") { treeUriStr: String, fileCount: Int ->
            val ctx = appContext.reactContext
                ?: throw IllegalStateException("React context unavailable")
            val treeUri = Uri.parse(treeUriStr)
            val rootDocId = DocumentsContract.getTreeDocumentId(treeUri)
            val resolver = ctx.contentResolver
            val t0 = System.nanoTime()

            val targetCount = fileCount.coerceIn(1, 500)
            val rootUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, rootDocId)
            val benchRoot = DocumentsContract.createDocument(
                resolver,
                rootUri,
                DocumentsContract.Document.MIME_TYPE_DIR,
                "v11_benchmark_${System.currentTimeMillis() % 10000}"
            ) ?: throw IllegalStateException("无法创建基准测试目录")

            val leafDirs = ArrayList<Uri>()
            var createdFolders = 1
            for (l1 in 1..4) {
                val d1 = DocumentsContract.createDocument(
                    resolver, benchRoot, DocumentsContract.Document.MIME_TYPE_DIR, "topic_$l1"
                ) ?: continue
                createdFolders++
                for (l2 in 1..2) {
                    val d2 = DocumentsContract.createDocument(
                        resolver, d1, DocumentsContract.Document.MIME_TYPE_DIR, "sub_$l2"
                    ) ?: continue
                    createdFolders++
                    val d3 = DocumentsContract.createDocument(
                        resolver, d2, DocumentsContract.Document.MIME_TYPE_DIR, "notes"
                    ) ?: continue
                    createdFolders++
                    leafDirs.add(d3)
                }
            }

            var createdFiles = 0
            for (i in 1..targetCount) {
                val parent = leafDirs[(i - 1) % leafDirs.size]
                val doc = DocumentsContract.createDocument(
                    resolver, parent, "text/markdown", "note_%03d.md".format(i)
                ) ?: continue
                writeUtf8Safely(
                    resolver,
                    doc,
                    "# 测试笔记 $i\n\n这是 V11 多级 SAF 目录压测文件，包含中英混读内容 API 与 Media3。\n"
                )
                createdFiles++
            }

            val elapsedMs = (System.nanoTime() - t0) / 1_000_000L
            mapOf(
                "createdFiles" to createdFiles,
                "createdFolders" to createdFolders,
                "elapsedMs" to elapsedMs
            )
        }
    }

    private fun resolveTreeDisplayName(treeUri: Uri): String {
        val ctx = appContext.reactContext ?: return treeUri.lastPathSegment ?: "Local Folder"
        val docId = DocumentsContract.getTreeDocumentId(treeUri)
        val docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId)
        ctx.contentResolver.query(
            docUri,
            arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME),
            null,
            null,
            null
        )?.use { c ->
            if (c.moveToFirst()) {
                val name = c.getString(0)
                if (!name.isNullOrBlank()) return name
            }
        }
        return docId.substringAfterLast(':')
    }

    private fun queryMeta(docUri: Uri): Pair<Long, Long> {
        val ctx = appContext.reactContext ?: return 0L to 0L
        ctx.contentResolver.query(
            docUri,
            arrayOf(
                DocumentsContract.Document.COLUMN_LAST_MODIFIED,
                DocumentsContract.Document.COLUMN_SIZE
            ),
            null,
            null,
            null
        )?.use { c ->
            if (c.moveToFirst()) {
                val mod = if (!c.isNull(0)) c.getLong(0) else 0L
                val size = if (!c.isNull(1)) c.getLong(1) else 0L
                return mod to size
            }
        }
        return 0L to 0L
    }

    private fun queryDisplayName(docUri: Uri): String? {
        val ctx = appContext.reactContext ?: return null
        ctx.contentResolver.query(
            docUri,
            arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME),
            null,
            null,
            null
        )?.use { c ->
            if (c.moveToFirst() && !c.isNull(0)) {
                return c.getString(0)
            }
        }
        return null
    }

    private fun queryMimeAndName(docUri: Uri): Pair<String, String> {
        val ctx = appContext.reactContext ?: return "" to ""
        ctx.contentResolver.query(
            docUri,
            arrayOf(
                DocumentsContract.Document.COLUMN_MIME_TYPE,
                DocumentsContract.Document.COLUMN_DISPLAY_NAME
            ),
            null,
            null,
            null
        )?.use { c ->
            if (c.moveToFirst()) {
                val mime = if (!c.isNull(0)) c.getString(0) ?: "" else ""
                val name = if (!c.isNull(1)) c.getString(1) ?: "" else ""
                return mime to name
            }
        }
        return "" to ""
    }

    private fun writeUtf8Safely(resolver: ContentResolver, docUri: Uri, content: String) {
        val bytes = content.toByteArray(Charsets.UTF_8)
        var lastError: Throwable? = null

        for (mode in listOf("rwt", "rw")) {
            try {
                resolver.openFileDescriptor(docUri, mode)?.use { pfd ->
                    FileOutputStream(pfd.fileDescriptor).use { fos ->
                        val ch = fos.channel
                        ch.truncate(0L)
                        ch.position(0L)
                        fos.write(bytes)
                        fos.flush()
                        runCatching { ch.force(true) }
                    }
                } ?: continue
                return
            } catch (e: Throwable) {
                lastError = e
                Log.w("LocalSafFs", "openFileDescriptor($mode) failed: ${e.message}")
            }
        }

        for (mode in listOf("rwt", "wt", "w")) {
            try {
                resolver.openOutputStream(docUri, mode)?.use { out ->
                    out.write(bytes)
                    out.flush()
                } ?: continue
                return
            } catch (e: Throwable) {
                lastError = e
                Log.w("LocalSafFs", "openOutputStream($mode) failed: ${e.message}")
            }
        }

        throw IllegalStateException("SAF 写入失败 ($docUri): ${lastError?.message ?: "unknown"}", lastError)
    }

    private fun normalizeClipboardNewlines(input: String): String {
        if (input.isEmpty()) return ""
        return input
            .replace("\r\n", "\n")
            .replace('\r', '\n')
            .replace('\u2028', '\n')
            .replace('\u2029', '\n')
            .replace('\u00A0', ' ')
            .removePrefix("\uFEFF")
    }

    private fun shouldPreferHtmlExtraction(rawText: String, htmlText: String): Boolean {
        if (rawText.isBlank()) return true
        if (rawText.contains('\n')) return false
        return Regex("<(?:p|br|div|li|h[1-6]|tr)\\b", RegexOption.IGNORE_CASE).containsMatchIn(htmlText)
    }

    private fun extractTextPreservingLineBreaksFromHtml(html: String): String {
        val prepared = html
            .replace(Regex("(?i)<li\\b[^>]*>"), "<br/>- ")
            .replace(Regex("(?i)</tr>"), "<br/>")
            .replace(Regex("(?i)</div>"), "<br/>")
        val spanned = Html.fromHtml(prepared, Html.FROM_HTML_MODE_COMPACT)
        return normalizeClipboardNewlines(spanned.toString())
            .replace(Regex("[ \\t]+\\n"), "\n")
            .replace(Regex("\\n{3,}"), "\n\n")
            .trim()
    }
}
