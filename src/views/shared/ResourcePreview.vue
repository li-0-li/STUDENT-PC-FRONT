<script setup>
/**
 * 资源预览（分支 stu-pc-resource；跨端公共页）
 * 关联接口（接口设计文档表号）：表 3-4 资源列表（fileUrl 经 /files 代理伺服）
 * 对应原型：ui-prototype/pc/resource-preview.html（粘性顶部条 + 按类型渲染）
 *
 * ★ 2026-10-19 重写：**原页面整页是原型示意**（写死 10 行教学周表格、3 道假题、假播放条、
 *   下载只弹「演示环境」提示）。现改为真文件预览：
 *   · 入参 query.url = 资源真实 fileUrl（由课程详情「资源」页传入，/files 代理可达）；
 *   · 图片 / 视频 / PDF 内嵌渲染；doc/xls/ppt 等浏览器不能内嵌的格式引导下载；
 *   · 无有效地址时如实提示（教师端 local:// 伪协议记录会命中此分支）。
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import BaseIcon from '@/components/base/BaseIcon.vue'
import EmptyState from '@/components/base/EmptyState.vue'
import {
  downloadFile, fetchDocxPreview, fetchFileBuffer, fileKind, normalizeFileUrl, previewErrorText
} from '@/utils/filePreview'
import { DOC_SIZE_LIMIT, parseArchive, parseSheet, parseSlides, renderDocx } from '@/utils/docPreview'

const route = useRoute()
const router = useRouter()

/**
 * ★ 2026-11-24：地址统一归一化（裸对象名 / MinIO 预签名 / /files/ / /api/v1/files/obj/ 都能打开）
 * 必须保持响应式：连续点不同文件时路由只换 query、组件实例复用，
 * 若这里用常量，第二个文件会仍显示第一个的内容。
 */
const url = computed(() => normalizeFileUrl(route.query.url))
const title = computed(() => String(route.query.title || '未命名资源'))
const sub = computed(() => String(route.query.sub || ''))
const typeQ = computed(() => String(route.query.type || ''))

const ICON = { doc: 'file-text', video: 'video', image: 'image' }
const LABEL = { doc: '文档', video: '视频', image: '图片' }

/** 有效地址：归一化后非空即为可访问地址 */
const hasUrl = computed(() => !!url.value)

/** 预览类型：统一由 fileKind 判定（扩展名优先，其次 query.type） */
const kind = computed(() => fileKind(url.value, title.value, typeQ.value))

const label = computed(() => {
  const map = {
    docx: 'Word 文档', sheet: '表格', slides: '演示文稿',
    text: '文本', archive: '压缩包',
    // ★ 2026-12-11：旧版 .doc/.rtf/.wps 单独一类（OLE2 二进制，前端无法渲染），只引导下载
    doc: 'Word 文档（旧版 .doc）'
  }
  if (map[kind.value]) return map[kind.value]
  return ({ image: '图片', video: '视频', pdf: 'PDF', other: LABEL[typeQ.value] || '文件' })[kind.value]
})
const icon = computed(
  () =>
    ({ image: 'image', video: 'video', pdf: 'file-text', archive: 'file-text',
       other: ICON[typeQ.value] || 'file-text' })[kind.value] || 'file-text'
)

/** 可内嵌预览（浏览器原生支持） */
const embeddable = computed(() => hasUrl.value && ['image', 'video', 'pdf'].includes(kind.value))

/** 原生内嵌资源（图片/视频/PDF）的加载失败提示 */
const nativeFailed = ref('')
function onNativeError() {
  nativeFailed.value = '文件加载失败或已被清理，请下载后查看'
}
/** 连续预览不同文件时重置上一份的加载状态与渲染内容 */
function resetForNewFile() {
  nativeFailed.value = ''
  failed.value = ''
  loading.value = false
  textData.value = ''
  sheetData.value = []
  slideData.value = { slides: [], total: 0, mediaCount: 0, truncated: false }
  archiveData.value = { entries: [], total: 0, truncated: false }
  if (docxHost.value) docxHost.value.innerHTML = ''
}

/**
 * 需要前端解析才能预览的类型（与 fileKind 统一）
 * docx / sheet / slides / text / archive，全部使用两跳读取 + 体积保护。
 */
/**
 * ★ 2026-12-11：把旧版 doc 也纳入前端解析分支——先按魔数探测（PK = OOXML），
 *   是改名的 docx 就正常渲染，是真 OLE2 的 .doc 就由 renderDocx 抛 DOCX_NOT_ZIP，
 *   落到「无法在线渲染，请下载后查看」的友好提示，不再冒出 jszip 的英文报错。
 */
const officeKind = computed(
  () => ['docx', 'doc', 'sheet', 'slides', 'text', 'archive'].includes(kind.value) ? kind.value : ''
)

const loading = ref(false)
const failed = ref('')
const docxHost = ref(null)
const sheetData = ref([])
const slideData = ref({ slides: [], total: 0, mediaCount: 0, truncated: false })
const archiveData = ref({ entries: [], total: 0, truncated: false })
const textData = ref('')

/** 拉取并解析文档（两跳兜底 + 清晰失败原因） */
async function loadOffice() {
  if (!officeKind.value) return
  loading.value = true
  failed.value = ''
  try {
    const { buffer } = await fetchFileBuffer(url.value)
    if (buffer.byteLength > DOC_SIZE_LIMIT) throw new Error('文件超过 20MB')
    if (officeKind.value === 'text') {
      textData.value = new TextDecoder('utf-8').decode(buffer).slice(0, 200000)
    } else if (officeKind.value === 'docx' || officeKind.value === 'doc') {
      try {
        await renderDocx(buffer, docxHost.value)
      } catch (e) {
        // ★ 2026-12-11：真 OLE2 的旧版 .doc 前端渲染不了（浏览器没有 doc 渲染器），
        //   请后端用 POI 转成 docx 后再渲染一次；改名导致的「假 docx」在第一跳就已成功，不会走到这里。
        if (!/DOCX_NOT_ZIP/.test(String(e?.message || e))) throw e
        const converted = await fetchDocxPreview(url.value)
        await renderDocx(converted, docxHost.value)
      }
    } else if (officeKind.value === 'sheet') {
      sheetData.value = parseSheet(buffer, 300).sheets
    } else if (officeKind.value === 'slides') {
      slideData.value = await parseSlides(buffer, 60)
    } else if (officeKind.value === 'archive') {
      archiveData.value = await parseArchive(buffer, 300)
    }
  } catch (e) {
    // 解析异常时清空已有内容，避免显示上一次的半成品
    docxHost.value && (docxHost.value.innerHTML = '')
    sheetData.value = []
    textData.value = ''
    failed.value = previewErrorText(e)
  } finally {
    loading.value = false
  }
}

function download() {
  downloadFile(url.value, title.value, { tip: '该文件没有可用的实体地址（演示占位或上传未完成），无法下载' })
}

watch(
  [url, title],
  ([u, t]) => {
    resetForNewFile()
    document.title = t + ' · 资源预览'
    if (u) loadOffice()
  },
  { immediate: true }
)
onMounted(() => { document.title = title.value + ' · 资源预览' })
</script>

<template>
  <div class="rp-wrap">
    <!-- 粘性顶部条 -->
    <div class="rp-top">
      <span class="rp-back" @click="router.back()"><BaseIcon name="chevron-left" :size="15" />返回</span>
      <el-tag type="info" effect="light">
        <BaseIcon :name="icon" :size="13" />{{ label }}
      </el-tag>
      <span class="rp-title">{{ title }}</span>
      <span v-if="sub" class="rp-sub">{{ sub }}</span>
      <div style="margin-left: auto">
        <el-button size="small" :disabled="!hasUrl" @click="download">
          <BaseIcon name="download" :size="14" />下载
        </el-button>
      </div>
    </div>

    <div class="rp-stage">
      <!-- 图片：加载失败给出明确提示（200+JSON 的旧问题由 onNativeError 暴露） -->
      <template v-if="kind === 'image' && embeddable">
        <img :src="url" :alt="title" class="rp-media" @error="onNativeError" />
        <div v-if="nativeFailed" class="rp-native-err">{{ nativeFailed }}</div>
      </template>

      <!-- 视频 -->
      <template v-else-if="kind === 'video' && embeddable">
        <video :src="url" controls class="rp-media" @error="onNativeError" />
        <div v-if="nativeFailed" class="rp-native-err">{{ nativeFailed }}</div>
      </template>

      <!-- PDF 内嵌 -->
      <iframe v-else-if="kind === 'pdf' && embeddable" :src="url" class="rp-frame" title="PDF 预览" />

      <!-- Word（docx）：docx-preview 渲染，host 常驻以避免加载态切换丢容器 -->
      <div v-else-if="officeKind === 'docx' || officeKind === 'doc'" class="rp-doc">
        <div ref="docxHost" class="rp-docx"></div>
        <div v-if="loading" class="rp-tip">正在加载文档…</div>
        <div v-else-if="failed" class="rp-tip err">{{ failed }}，请下载后查看</div>
      </div>

      <!-- 表格（xlsx/xls/csv） -->
      <div v-else-if="officeKind === 'sheet'" class="rp-doc">
        <div v-if="loading" class="rp-tip">正在加载表格…</div>
        <div v-else-if="failed" class="rp-box">
          <EmptyState :desc="failed + '，请下载后查看'">
            <el-button v-if="hasUrl" type="primary" @click="download">下载文件</el-button>
          </EmptyState>
        </div>
        <div v-else class="rp-sheet">
          <div v-for="s in sheetData" :key="s.name" class="rp-sheet-block">
            <div class="rp-sheet-name">
              {{ s.name }}
              <span class="rp-sheet-meta">
                {{ s.total }} 行{{ s.rows.length < s.total ? '，仅显示前 ' + s.rows.length + ' 行' : '' }}
              </span>
            </div>
            <table class="rp-table">
              <tbody>
                <tr v-for="(row, ri) in s.rows" :key="ri">
                  <td v-for="(cell, ci) in row" :key="ci">{{ cell }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <!-- 演示文稿（pptx）：只抽文字，版式与图片需下载 -->
      <div v-else-if="officeKind === 'slides'" class="rp-doc">
        <div v-if="loading" class="rp-tip">正在加载演示文稿…</div>
        <div v-else-if="failed" class="rp-box">
          <EmptyState :desc="failed + '，请下载后查看'">
            <el-button v-if="hasUrl" type="primary" @click="download">下载文件</el-button>
          </EmptyState>
        </div>
        <div v-else class="rp-slides">
          <div v-for="sl in slideData.slides" :key="sl.no" class="rp-slide">
            <div class="rp-slide-no">第 {{ sl.no }} 页</div>
            <ul class="rp-slide-texts">
              <li v-for="(t, i) in sl.texts" :key="i">{{ t }}</li>
            </ul>
          </div>
          <p class="rp-tip inline">
            共 {{ slideData.total }} 页{{ slideData.mediaCount ? '，含 ' + slideData.mediaCount + ' 个内嵌媒体' : '' }}{{
              slideData.truncated ? '（仅显示前 ' + slideData.slides.length + ' 页）' : ''
            }}；图片与版式请下载原文件查看
          </p>
        </div>
      </div>

      <!-- 纯文本 -->
      <div v-else-if="officeKind === 'text'" class="rp-doc">
        <div v-if="loading" class="rp-tip">正在加载…</div>
        <div v-else-if="failed" class="rp-box">
          <EmptyState :desc="failed + '，请下载后查看'">
            <el-button v-if="hasUrl" type="primary" @click="download">下载文件</el-button>
          </EmptyState>
        </div>
        <pre v-else class="rp-text">{{ textData }}</pre>
      </div>

      <!-- 压缩包（zip）：直接列目录，不再只提示下载 -->
      <div v-else-if="officeKind === 'archive'" class="rp-doc">
        <div v-if="loading" class="rp-tip">正在读取压缩包…</div>
        <div v-else-if="failed" class="rp-box">
          <EmptyState :desc="failed + '，请下载后查看'">
            <el-button v-if="hasUrl" type="primary" @click="download">下载文件</el-button>
          </EmptyState>
        </div>
        <div v-else class="rp-archive">
          <div class="rp-sheet-name">压缩包内容（共 {{ archiveData.total }} 项）</div>
          <div v-for="(e, i) in archiveData.entries" :key="i" class="rp-archive-row">
            <BaseIcon :name="e.dir ? 'folder' : 'file-text'" :size="13" />
            <span>{{ e.name }}</span>
            <span class="rp-sheet-meta">{{ e.dir ? '目录' : e.size + ' B' }}</span>
          </div>
          <p v-if="archiveData.truncated" class="rp-tip inline">仅显示前 {{ archiveData.entries.length }} 项，完整内容请下载</p>
        </div>
      </div>

      <!-- 其他格式 / 无有效地址 -->
      <div v-else class="rp-box">
        <EmptyState
          :desc="
            !hasUrl
              ? '该资源没有可预览的文件（教师端上传记录异常，请联系教师重新上传）'
              : kind === 'doc'
                ? '旧版 Word 文档（.doc/.rtf/.wps）是二进制格式，浏览器无法在线渲染，请下载后用 Word / WPS 打开'
                : label + '格式不支持在线预览，请下载后查看'
          "
        >
          <el-button v-if="hasUrl" type="primary" @click="download">下载文件</el-button>
        </EmptyState>
      </div>
    </div>
  </div>
</template>

<style scoped>
.rp-wrap {
  background: var(--bg-subtle);
  min-height: 100vh;
  margin: -16px;
  padding-bottom: 30px;
}
.rp-top {
  position: sticky;
  top: 0;
  z-index: 5;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 22px;
  background: #fff;
  border-bottom: 1px solid var(--border);
}
.rp-back {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  font-size: 13px;
  color: var(--ink-600);
  cursor: pointer;
}
.rp-back:hover {
  color: var(--brand-600);
}
.rp-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--ink-900);
  max-width: 46vw;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rp-sub {
  font-size: 12px;
  color: var(--ink-500);
}
.rp-stage {
  display: flex;
  justify-content: center;
  align-items: flex-start;
  padding: 20px;
  min-height: 62vh;
}
.rp-media {
  max-width: min(980px, 96%);
  max-height: 78vh;
  border-radius: var(--r-md);
  box-shadow: var(--sh-2);
  background: #000;
}
.rp-frame {
  width: min(980px, 96%);
  height: 78vh;
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  background: #fff;
}
/* ---------- 办公文档预览（2026-11-20 新增） ---------- */
.rp-doc {
  position: relative;
  width: min(980px, 96%);
}
.rp-docx {
  background: #fff;
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  padding: 28px 32px;
  max-height: 78vh;
  overflow: auto;
}
.rp-docx :deep(.stu-docx) {
  font-size: 14px;
  line-height: 1.75;
  color: var(--ink-900);
}
.rp-sheet {
  background: #fff;
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  max-height: 78vh;
  overflow: auto;
  padding: 8px 12px 16px;
}
.rp-sheet-block + .rp-sheet-block {
  margin-top: 16px;
  border-top: 1px dashed var(--border);
  padding-top: 12px;
}
.rp-sheet-name {
  font-size: 13px;
  font-weight: 700;
  color: var(--ink-900);
  padding: 6px 4px;
}
.rp-sheet-meta {
  margin-left: 8px;
  font-weight: 400;
  font-size: 12px;
  color: var(--ink-500);
}
.rp-table {
  border-collapse: collapse;
  font-size: 12px;
  width: 100%;
}
.rp-table td {
  border: 1px solid var(--border);
  padding: 4px 8px;
  color: var(--ink-700);
  white-space: pre-wrap;
  max-width: 320px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.rp-slides {
  display: grid;
  gap: 12px;
  max-height: 78vh;
  overflow: auto;
}
.rp-slide {
  background: #fff;
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  padding: 12px 16px;
}
.rp-slide-no {
  font-size: 12px;
  font-weight: 700;
  color: var(--brand-600);
  margin-bottom: 6px;
}
.rp-slide-texts {
  margin: 0;
  padding-left: 18px;
  font-size: 13px;
  line-height: 1.7;
  color: var(--ink-800);
}
.rp-text {
  background: #fff;
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  padding: 20px 24px;
  max-height: 78vh;
  overflow: auto;
  font-size: 13px;
  line-height: 1.7;
  color: var(--ink-800);
  white-space: pre-wrap;
  word-break: break-word;
  margin: 0;
}
.rp-tip {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(255, 255, 255, 0.86);
  border-radius: var(--r-md);
  font-size: 13px;
  color: var(--ink-600);
}
.rp-tip.err {
  color: #c45656;
}
.rp-tip.inline {
  position: static;
  background: none;
  font-size: 12px;
  color: var(--ink-500);
  justify-content: flex-start;
  padding: 4px 2px 0;
}
.rp-box {
  width: min(720px, 96%);
  background: #fff;
  border: 1px solid var(--border);
  border-radius: var(--r-lg);
  padding: 12px;
}
.rp-native-err {
  margin-top: 12px;
  padding: 10px 16px;
  background: #fff7ed;
  border: 1px solid #fed7aa;
  border-radius: var(--r-md);
  color: #c2410c;
  font-size: 13px;
}
.rp-archive {
  background: #fff;
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  padding: 12px 16px;
  max-height: 78vh;
  overflow: auto;
}
.rp-archive-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 2px;
  border-bottom: 1px dashed var(--border);
  font-size: 12.5px;
  color: var(--ink-700);
}
.rp-archive-row .rp-sheet-meta { margin-left: auto; }
</style>
