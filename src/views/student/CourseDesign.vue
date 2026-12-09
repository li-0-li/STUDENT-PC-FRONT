<script setup>
/**
 * 学生端 · 课程设计（列表 + 详情/提交）
 *
 * 教师端发布课程设计后，学生在这里查看要求、下载模板、提交文字说明与多附件。
 * 数据全部来自学生端接口 /api/v1/course-designs/**，与普通作业、实验互不干扰：
 *   - 课程设计走人工批改，提交后 status=submitted，不判分、不写 0 分；
 *   - 教师退回后可修改重交，版本号 +1；
 *   - 附件以 objectKey 落 answers，submission.attachment 只放主附件。
 */
import { ref, computed, onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import PageHeader from '@/components/base/PageHeader.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import EmptyState from '@/components/base/EmptyState.vue'
import {
  listCourseDesigns,
  getCourseDesign,
  submitCourseDesign
} from '@/api/student/courseDesign'
import { myCourses } from '@/api/student/course'
import { uploadFile } from '@/api/auth'
import { pickFile, readableSize } from '@/utils/upload'
import { previewFile, downloadFile } from '@/utils/filePreview'

const route = useRoute()
const router = useRouter()

const designId = computed(() => Number(route.params.designId) || 0)
const detailMode = computed(() => designId.value > 0)

const loading = ref(false)
const list = ref([])
const total = ref(0)
const detail = ref(null)
const loadError = ref('')
const courses = ref([])
const query = ref({ courseId: '', status: '' })
const pageNum = ref(1)
const pageSize = ref(20)

const STATUS = {
  none: { text: '未提交', type: 'warning' },
  draft: { text: '未提交', type: 'warning' },
  submitted: { text: '已提交，待批改', type: 'info' },
  queued: { text: '批改中', type: 'info' },
  grading: { text: '批改中', type: 'info' },
  manual: { text: '待人工复核', type: 'info' },
  appealing: { text: '申诉中', type: 'warning' },
  returned: { text: '已退回', type: 'danger' },
  finished: { text: '已批改', type: 'success' }
}
function statusOf(row) {
  const s = String(row?.myStatus || row?.mySubmission?.status || 'none').toLowerCase()
  return STATUS[s] || { text: s || '未提交', type: 'info' }
}
function parseTime(t) {
  if (!t) return null
  const s = String(t).trim()
  const d = /Z$|[+-]\d{2}:?\d{2}$/.test(s) ? new Date(s) : new Date(s.replace('T', ' ').replace(/-/g, '/'))
  return Number.isNaN(d.getTime()) ? null : d
}
function fmtTime(t) {
  const d = parseTime(t)
  if (!d) return '未设置'
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}
const overdue = computed(() => {
  const d = parseTime(detail.value?.deadline)
  return !!d && Date.now() > d.getTime()
})
const mySubmission = computed(() => detail.value?.mySubmission || null)
const subStatus = computed(() => String(mySubmission.value?.status || detail.value?.myStatus || 'none').toLowerCase())
const canSubmit = computed(() =>
  ['none', 'draft', 'returned'].includes(subStatus.value)
  && !(overdue.value && !detail.value?.allowLate))

/* ---------- 详情里的 JSON 字段：教师端把要求/交付物/细则/模板都放在 paper JSON 里 ---------- */
function parseJson(value) {
  if (value == null || value === '') return null
  if (typeof value !== 'string') return value
  try {
    return JSON.parse(value)
  } catch {
    return value
  }
}
function rowsOf(value) {
  const v = parseJson(value)
  if (Array.isArray(v)) {
    return v.map((x) => (typeof x === 'object' && x !== null ? x : { content: String(x) }))
  }
  if (v && typeof v === 'object') {
    return Object.entries(v).map(([k, val]) => ({ name: k, content: val }))
  }
  return v ? [{ content: String(v) }] : []
}
function columnsOf(value) {
  const keys = new Set()
  rowsOf(value).forEach((r) => Object.keys(r).forEach((k) => keys.add(k)))
  return [...keys]
}
const LABELS = {
  name: '名称', item: '项目', content: '内容', requirement: '要求', description: '说明',
  format: '格式', score: '分值', standard: '评分标准', criteria: '评分标准', maxScore: '满分'
}
const columnLabel = (key) => LABELS[key] || key
function cellText(v) {
  if (v == null || v === '') return '—'
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}
const templateFiles = computed(() => {
  const v = parseJson(detail.value?.templateFileJson)
  if (!v) return []
  if (Array.isArray(v)) return v
  return [v]
})
function fileUrl(objectKey) {
  return objectKey ? `/api/v1/files/obj/${objectKey}` : ''
}
function showFile(f, download = false) {
  const key = typeof f === 'string' ? f : f?.objectKey
  const name = typeof f === 'string' ? '' : f?.name
  const url = fileUrl(key)
  if (!url) return ElMessage.warning('该模板没有可用文件')
  if (download) downloadFile(url, name || '模板')
  else previewFile(url, { title: name || '课程设计模板' })
}

/* ---------- 提交表单 ---------- */
const form = ref({ text: '', files: [] })
const uploading = ref(false)
const submitting = ref(false)

function resetForm() {
  const sub = mySubmission.value
  form.value = {
    text: subStatus.value === 'returned' ? (sub?.text || '') : '',
    files: subStatus.value === 'returned' ? (sub?.files || []).map((f) => ({ ...f })) : []
  }
}
async function addFile() {
  if (form.value.files.length >= 10) {
    ElMessage.warning('最多上传 10 个附件')
    return
  }
  const f = await pickFile({ maxMB: 50 })
  if (!f) return
  uploading.value = true
  try {
    const up = await uploadFile(f, 'RESOURCE')
    const key = up?.objectKey
    if (!key) throw new Error('服务端未返回 objectKey')
    form.value.files.push({
      name: up?.fileName || f.name,
      objectKey: key,
      size: up?.size ?? f.size
    })
    ElMessage.success('附件已添加')
  } catch (e) {
    ElMessage.error(`附件上传失败：${e?.message || '请重试'}`)
  } finally {
    uploading.value = false
  }
}
function removeFile(index) {
  form.value.files.splice(index, 1)
}
async function doSubmit() {
  if (!canSubmit.value || submitting.value) return
  if (!form.value.text.trim() && !form.value.files.length) {
    ElMessage.warning('请至少填写文字说明或上传一个附件')
    return
  }
  try {
    await ElMessageBox.confirm(
      subStatus.value === 'returned' ? '将按新版本提交，教师可再次批改。确认提交？' : '提交后不可自行修改，如需修改请联系教师退回。确认提交？',
      '提交课程设计',
      { type: 'warning', confirmButtonText: '确认提交', cancelButtonText: '再检查一下' }
    )
  } catch {
    return
  }
  submitting.value = true
  try {
    await submitCourseDesign(designId.value, {
      text: form.value.text.trim(),
      files: form.value.files
    })
    ElMessage.success('提交成功，等待教师批改')
    await loadDetail()
  } catch (e) {
    ElMessage.error(e?.message || '提交失败，请重试')
  } finally {
    submitting.value = false
  }
}
function openDesign(row) {
  router.push({ name: 'StuCourseDesignDetail', params: { designId: row.designId } })
}

async function loadList() {
  loading.value = true
  try {
    const d = await listCourseDesigns({
      courseId: query.value.courseId || undefined,
      status: query.value.status || undefined,
      page: pageNum.value,
      pageSize: pageSize.value
    })
    list.value = Array.isArray(d) ? d : d?.list || []
    total.value = Number(d?.total ?? list.value.length)
  } catch {
    list.value = []
    total.value = 0
  } finally {
    loading.value = false
  }
}
async function loadDetail() {
  loading.value = true
  loadError.value = ''
  try {
    const d = await getCourseDesign(designId.value)
    detail.value = d || null
    if (!d) loadError.value = '课程设计不存在或未发布'
    else resetForm()
  } catch (e) {
    detail.value = null
    loadError.value = e?.message || '课程设计加载失败'
  } finally {
    loading.value = false
  }
}
async function loadCourses() {
  try {
    const d = await myCourses()
    courses.value = Array.isArray(d) ? d : d?.list || []
  } catch {
    courses.value = []
  }
}
watch(() => [query.value.courseId, query.value.status], () => {
  pageNum.value = 1
  loadList()
})
watch(() => route.params.designId, () => {
  detail.value = null
  if (detailMode.value) loadDetail()
  else loadList()
})
onMounted(() => {
  loadCourses()
  if (detailMode.value) loadDetail()
  else loadList()
})
</script>

<template>
  <div v-loading="loading">
    <!-- 列表 -->
    <template v-if="!detailMode">
      <PageHeader title="课程设计" desc="已选课程的期末大作业：查看要求、下载模板、提交成果" back back-to="/student/tasks">
        <template #actions>
          <el-button size="small" @click="loadList">
            <BaseIcon name="refresh-cw" :size="14" />刷新
          </el-button>
        </template>
      </PageHeader>

      <el-card shadow="never" class="cd-card">
        <div class="filters">
          <el-select v-model="query.courseId" placeholder="全部课程" clearable style="width: 220px">
            <el-option v-for="c in courses" :key="c.courseId" :label="c.courseName || c.name" :value="c.courseId" />
          </el-select>
          <el-select v-model="query.status" placeholder="全部状态" clearable style="width: 180px">
            <el-option label="未提交" value="none" />
            <el-option label="待批改" value="pending" />
            <el-option label="已退回" value="returned" />
            <el-option label="已批改" value="finished" />
          </el-select>
          <span class="muted small">共 {{ total }} 项</span>
        </div>

        <EmptyState v-if="!list.length && !loading" desc="暂无课程设计" />
        <div v-else class="cd-grid">
          <el-card v-for="row in list" :key="row.designId" shadow="hover" class="cd-item">
            <div class="cd-item-head">
              <div>
                <div class="cd-title">{{ row.title }}</div>
                <div class="muted small mt8">{{ row.courseName || '课程' }}</div>
              </div>
              <el-tag :type="statusOf(row).type" size="small">{{ statusOf(row).text }}</el-tag>
            </div>
            <div class="cd-meta">
              <span><BaseIcon name="calendar-clock" :size="14" /> 截止 {{ fmtTime(row.deadline) }}</span>
              <span><BaseIcon name="target" :size="14" /> 满分 {{ row.totalScore ?? 100 }}</span>
              <span v-if="row.expired"><el-tag type="info" size="small">已截止</el-tag></span>
            </div>
            <div class="cd-item-foot">
              <span class="muted small">{{ row.groupType === 'team' ? '小组（按个人提交）' : '个人完成' }}</span>
              <el-button type="primary" size="small" @click="openDesign(row)">
                {{ ['none', 'draft', 'returned'].includes(String(row.myStatus || 'none')) ? '去提交' : '查看详情' }}
              </el-button>
            </div>
          </el-card>
        </div>
        <div v-if="total > pageSize" class="cd-pager">
          <el-pagination
            v-model:current-page="pageNum" :page-size="pageSize" :total="total"
            layout="prev, pager, next" background @current-change="loadList"
          />
        </div>
      </el-card>
    </template>

    <!-- 详情 / 提交 -->
    <template v-else>
      <PageHeader
        title="课程设计" :desc="detail?.courseName || ''"
        back back-to="/student/course-designs"
      >
        <template #actions>
          <el-button size="small" @click="loadDetail">
            <BaseIcon name="refresh-cw" :size="14" />刷新
          </el-button>
        </template>
      </PageHeader>

      <EmptyState v-if="!detail && !loading" :desc="loadError || '课程设计不存在或未发布'" />
      <template v-else-if="detail">
        <el-card shadow="never" class="cd-card">
          <div class="cd-head">
            <div>
              <h2>{{ detail.title }}</h2>
              <div class="muted small mt8">
                {{ detail.courseName }} · 满分 {{ detail.totalScore ?? 100 }} 分
                · 截止 {{ fmtTime(detail.deadline) }}
                <el-tag v-if="detail.expired" type="info" size="small" class="ml8">已截止</el-tag>
              </div>
            </div>
            <el-tag :type="statusOf(detail).type" effect="dark">{{ statusOf(detail).text }}</el-tag>
          </div>

          <el-alert
            v-if="subStatus === 'returned'" type="warning" show-icon :closable="false" class="mt16"
            :title="`教师已退回：${mySubmission?.returnReason || '请修改后重新提交'}`"
          />
          <el-alert
            v-if="subStatus === 'finished'" type="success" show-icon :closable="false" class="mt16"
            :title="`已批改：${mySubmission?.score ?? '—'} / ${detail.totalScore ?? 100} 分`"
          />

          <el-divider content-position="left">设计任务</el-divider>
          <el-descriptions :column="1" border size="small">
            <el-descriptions-item label="项目背景">{{ detail.background || '—' }}</el-descriptions-item>
            <el-descriptions-item label="设计目标">{{ detail.objective || '—' }}</el-descriptions-item>
            <el-descriptions-item label="任务正文">
              <div class="pre-line">{{ detail.taskContent || '—' }}</div>
            </el-descriptions-item>
            <el-descriptions-item label="具体要求">
              <el-table
                v-if="rowsOf(detail.requirementsJson).length" :data="rowsOf(detail.requirementsJson)"
                border size="small"
              >
                <el-table-column
                  v-for="col in columnsOf(detail.requirementsJson)" :key="col"
                  :prop="col" :label="columnLabel(col)" min-width="140"
                >
                  <template #default="{ row }">{{ cellText(row[col]) }}</template>
                </el-table-column>
              </el-table>
              <span v-else>—</span>
            </el-descriptions-item>
            <el-descriptions-item label="交付物">
              <el-table
                v-if="rowsOf(detail.deliverablesJson).length" :data="rowsOf(detail.deliverablesJson)"
                border size="small"
              >
                <el-table-column
                  v-for="col in columnsOf(detail.deliverablesJson)" :key="col"
                  :prop="col" :label="columnLabel(col)" min-width="140"
                >
                  <template #default="{ row }">{{ cellText(row[col]) }}</template>
                </el-table-column>
              </el-table>
              <span v-else>—</span>
            </el-descriptions-item>
            <el-descriptions-item label="评分细则">
              <el-table
                v-if="rowsOf(detail.scoreRubricJson).length" :data="rowsOf(detail.scoreRubricJson)"
                border size="small"
              >
                <el-table-column
                  v-for="col in columnsOf(detail.scoreRubricJson)" :key="col"
                  :prop="col" :label="columnLabel(col)" min-width="140"
                >
                  <template #default="{ row }">{{ cellText(row[col]) }}</template>
                </el-table-column>
              </el-table>
              <span v-else>—</span>
            </el-descriptions-item>
            <el-descriptions-item label="提交规范">
              <div class="pre-line">{{ detail.submissionGuide || detail.formatRequirement || '—' }}</div>
            </el-descriptions-item>
          </el-descriptions>

          <el-divider content-position="left">模板文件</el-divider>
          <div v-if="templateFiles.length" class="file-list">
            <div v-for="(f, i) in templateFiles" :key="i" class="file-row">
              <BaseIcon name="file-text" :size="16" />
              <span class="file-name">{{ f?.name || f?.fileName || '课程设计模板' }}</span>
              <el-button link type="primary" size="small" @click="showFile(f)">预览</el-button>
              <el-button link type="primary" size="small" @click="showFile(f, true)">下载</el-button>
            </div>
          </div>
          <div v-else class="muted small">教师未上传模板</div>

          <el-divider content-position="left">我的提交</el-divider>

          <!-- 已提交且未退回 / 已批改：只读 -->
          <template v-if="!canSubmit">
            <el-descriptions :column="1" border size="small">
              <el-descriptions-item label="状态">{{ statusOf(detail).text }}</el-descriptions-item>
              <el-descriptions-item v-if="mySubmission" label="版本">第 {{ mySubmission.versionNo }} 版</el-descriptions-item>
              <el-descriptions-item v-if="mySubmission" label="提交时间">{{ fmtTime(mySubmission.submitTime) }}</el-descriptions-item>
              <el-descriptions-item v-if="mySubmission?.isLate" label="逾期">逾期提交</el-descriptions-item>
              <el-descriptions-item v-if="mySubmission?.score != null" label="得分">{{ mySubmission.score }} 分</el-descriptions-item>
              <el-descriptions-item v-if="mySubmission?.teacherComment" label="教师评语">
                <div class="pre-line">{{ mySubmission.teacherComment }}</div>
              </el-descriptions-item>
              <el-descriptions-item label="设计说明">
                <div class="pre-line">{{ mySubmission?.text || '—' }}</div>
              </el-descriptions-item>
              <el-descriptions-item label="附件">
                <div v-if="mySubmission?.files?.length" class="file-list">
                  <div v-for="(f, i) in mySubmission.files" :key="i" class="file-row">
                    <BaseIcon name="file-text" :size="16" />
                    <span class="file-name">{{ f.name || '附件' }}</span>
                    <span class="muted small">{{ readableSize(f.size) }}</span>
                    <el-button link type="primary" size="small" @click="showFile(f)">预览</el-button>
                  </div>
                </div>
                <span v-else>—</span>
              </el-descriptions-item>
            </el-descriptions>
            <div class="muted small mt16">已提交的内容不能自行修改；如需修改请联系教师退回。</div>
          </template>

          <!-- 未提交 / 已退回：可编辑 -->
          <template v-else>
            <el-input
              v-model="form.text" type="textarea" :rows="6" maxlength="5000" show-word-limit
              placeholder="请填写设计思路、实现过程与成果说明……"
            />
            <div class="upload-bar">
              <el-button :loading="uploading" @click="addFile">
                <BaseIcon name="paperclip" :size="14" />添加附件
              </el-button>
              <span class="muted small">最多 10 个，单个不超过 50MB</span>
            </div>
            <div v-if="form.files.length" class="file-list">
              <div v-for="(f, i) in form.files" :key="`${f.objectKey}-${i}`" class="file-row">
                <BaseIcon name="file-text" :size="16" />
                <span class="file-name">{{ f.name || '附件' }}</span>
                <span class="muted small">{{ readableSize(f.size) }}</span>
                <el-button link type="danger" size="small" @click="removeFile(i)">移除</el-button>
              </div>
            </div>
            <div class="submit-bar">
              <el-button type="primary" :loading="submitting" @click="doSubmit">
                {{ subStatus === 'returned' ? '重新提交' : '提交课程设计' }}
              </el-button>
            </div>
          </template>
        </el-card>
      </template>
    </template>
  </div>
</template>

<style scoped>
.cd-card { border-radius: 12px; }
.filters { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; margin-bottom: 16px; }
.cd-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 14px; }
.cd-item { border-radius: 12px; }
.cd-item-head { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; }
.cd-title { font-size: 16px; font-weight: 600; line-height: 1.4; }
.cd-meta { display: flex; gap: 14px; align-items: center; flex-wrap: wrap; margin: 16px 0; color: #64748b; font-size: 13px; }
.cd-meta span { display: inline-flex; align-items: center; gap: 4px; }
.cd-item-foot { display: flex; justify-content: space-between; align-items: center; border-top: 1px solid #eef2f7; padding-top: 12px; }
.cd-pager { display: flex; justify-content: flex-end; margin-top: 16px; }
.cd-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
.cd-head h2 { margin: 0; font-size: 20px; }
.file-list { display: flex; flex-direction: column; gap: 8px; }
.file-row { display: flex; align-items: center; gap: 10px; padding: 8px 12px; border: 1px solid #e8eef4; border-radius: 8px; background: #fafcff; }
.file-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.upload-bar { display: flex; align-items: center; gap: 12px; margin-top: 12px; }
.submit-bar { display: flex; justify-content: flex-end; margin-top: 20px; }
.pre-line { white-space: pre-wrap; line-height: 1.7; }
.ml8 { margin-left: 8px; }
.mt8 { margin-top: 8px; }
.mt16 { margin-top: 16px; }
.muted { color: #64748b; }
.small { font-size: 13px; }
</style>
