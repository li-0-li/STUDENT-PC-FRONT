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
  submitCourseDesign,
  getMyCourseDesignSubmission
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
const query = ref({ courseId: '' })
const pageNum = ref(1)
const pageSize = ref(20)

/**
 * 课程设计状态口径：
 * - not_submitted / none 是接口合成值（本人没有提交记录），不是数据库枚举；
 * - draft~appealing 来自 submission.status；课程设计提交固定写 submitted，走人工批改；
 * - queued / grading / manual / appealing 属于通用状态兼容展示，当前课程设计流程不主动产生。
 */
const NOT_SUBMITTED_STATUS = {
  text: '未提交',
  type: 'warning',
  definition: '教师已发布课程设计，但本人没有正式提交记录。',
  trigger: '发布后尚未提交；暂存草稿不算正式提交。',
  flow: '学生提交后进入「已提交，待批改」。',
  action: '在截止前填写说明并上传成果；逾期仅在课程允许逾期时可提交。',
  display: '列表卡片与详情顶部显示黄色「未提交」标签，详情页展示提交表单。',
  canSubmit: true
}
const STATUS = {
  not_submitted: NOT_SUBMITTED_STATUS,
  none: NOT_SUBMITTED_STATUS,
  draft: {
    text: '草稿（未提交）',
    type: 'warning',
    definition: '存在暂存草稿，但尚未生成正式提交版本。',
    trigger: '学生保存草稿后未点击提交。',
    flow: '正式提交后进入「已提交，待批改」；草稿本身不进入批改。',
    action: '可继续编辑并提交。',
    display: '列表卡片与详情顶部显示黄色「草稿（未提交）」标签，详情页展示可编辑表单。',
    canSubmit: true
  },
  submitted: {
    text: '已提交，待批改',
    type: 'info',
    definition: '本人已生成正式提交版本，等待教师人工批改。',
    trigger: '点击「提交课程设计」且服务端写入新版本。',
    flow: '教师开始批改后进入「批改中」；教师退回后进入「已退回」。',
    action: '等待教师批改；不能自行修改，如需修改请联系教师退回。',
    display: '列表卡片与详情顶部显示蓝色「已提交，待批改」标签，详情页展示只读提交内容。',
    canSubmit: false
  },
  queued: {
    text: '批改排队中',
    type: 'info',
    definition: '提交已进入批改队列，尚未开始批改。',
    trigger: '通用提交流程将正式提交入队；课程设计当前走人工批改，不主动产生该状态。',
    flow: '教师领取后进入「批改中」。',
    action: '等待教师领取；不能自行修改。',
    display: '显示蓝色「批改排队中」标签，详情页展示只读提交内容。',
    canSubmit: false
  },
  grading: {
    text: '批改中',
    type: 'info',
    definition: '教师正在批改该版本。',
    trigger: '教师开始批改并提交中间状态。',
    flow: '批改完成进入「已批改」；教师退回进入「已退回」。',
    action: '等待批改结果；不能自行修改。',
    display: '显示蓝色「批改中」标签，详情页展示只读提交内容。',
    canSubmit: false
  },
  manual: {
    text: '待人工复核',
    type: 'info',
    definition: '自动批改置信度不足或降级，等待人工复核。',
    trigger: '通用作业自动批改降级；课程设计不触发自动批改，仅兼容历史数据。',
    flow: '人工复核完成进入「已批改」；退回进入「已退回」。',
    action: '等待教师复核；不能自行修改。',
    display: '显示蓝色「待人工复核」标签，详情页展示只读提交内容。',
    canSubmit: false
  },
  finished: {
    text: '已批改',
    type: 'success',
    definition: '教师已完成批改，成绩与评语有效。',
    trigger: '教师提交批改结果并写回 submission.status=finished。',
    flow: '终态；课程设计未开启申诉，不再流转。',
    action: '查看成绩与评语；不能自行修改或重复提交。',
    display: '显示绿色「已批改」标签，详情页展示分数和教师评语。',
    canSubmit: false
  },
  returned: {
    text: '已退回',
    type: 'danger',
    definition: '教师退回当前版本，要求学生修改后重交。',
    trigger: '教师在批改中选择退回并填写退回原因。',
    flow: '学生重新提交后生成新版本，状态回到「已提交，待批改」。',
    action: '按退回原因修改后重新提交；可沿用原说明和附件。',
    display: '显示红色「已退回」标签，详情页展示退回原因和可编辑表单。',
    canSubmit: true
  },
  appealing: {
    text: '申诉中',
    type: 'warning',
    definition: '学生对已批改成绩发起申诉，等待教师复核。',
    trigger: '开启申诉的作业可发起；课程设计 allow_appeal=0，仅兼容历史数据。',
    flow: '教师复核后写回最终成绩；课程设计当前不提供申诉入口。',
    action: '等待教师复核；不能自行修改。',
    display: '显示黄色「申诉中」标签，详情页展示只读提交内容。',
    canSubmit: false
  }
}
const STATUS_GUIDE_ORDER = [
  'not_submitted', 'draft', 'submitted', 'queued', 'grading', 'manual', 'finished', 'returned', 'appealing'
]
const statusGuide = STATUS_GUIDE_ORDER.map((code) => ({ code, ...STATUS[code] }))
function statusCode(row) {
  const raw = row?.myStatus ?? row?.mySubmission?.status ?? 'not_submitted'
  return String(raw || 'not_submitted').trim().toLowerCase()
}
function statusOf(row) {
  const code = statusCode(row)
  const meta = STATUS[code]
  if (meta) return { ...meta, code, tip: `${meta.definition} ${meta.flow}` }
  return {
    code,
    text: '状态待确认',
    type: 'info',
    definition: '接口返回了未识别的课程设计状态值。',
    trigger: `当前状态值：${code || '空'}。`,
    flow: '先刷新页面；若仍出现，请提单核查接口数据。',
    action: '暂不开放提交，避免产生重复版本。',
    display: '列表卡片与详情顶部显示灰色「状态待确认」标签。',
    canSubmit: false,
    tip: '状态值未识别，请刷新后重试。'
  }
}
function canSubmitRow(row) {
  return statusOf(row).canSubmit === true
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
/** 后端把最新提交摘要平铺在 VO 顶层；作答内容在 /submission 的 answers 中。 */
const submissionDetail = ref(null)
function answersOf(value) {
  if (Array.isArray(value)) return value
  if (typeof value !== 'string') return []
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}
const mySubmission = computed(() => {
  const d = detail.value
  if (submissionDetail.value) return submissionDetail.value
  if (!d?.submissionId) return d?.mySubmission || null
  return d.mySubmission || {
    submissionId: d.submissionId,
    versionNo: d.versionNo,
    status: d.myStatus,
    score: d.score,
    teacherComment: d.teacherComment,
    returnReason: d.returnReason,
    isLate: d.isLate,
    submitTime: d.submitTime
  }
})
const submissionText = computed(() => {
  const s = mySubmission.value
  if (!s) return ''
  if (typeof s.text === 'string' && s.text) return s.text
  const item = answersOf(s.answers).find((a) => a && a.type === 'text')
  return item ? item.content || '' : ''
})
const submissionFiles = computed(() => {
  const s = mySubmission.value
  if (!s) return []
  if (Array.isArray(s.files) && s.files.length) return s.files
  return answersOf(s.answers)
    .filter((a) => a && a.type === 'file' && a.objectKey)
    .map((a) => ({ name: a.name || '附件', objectKey: a.objectKey, size: a.size }))
})
const subStatus = computed(() => statusCode(detail.value))
const currentStatus = computed(() => (detail.value ? statusOf(detail.value) : null))
const canSubmit = computed(() =>
  statusOf(detail.value).canSubmit === true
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
  form.value = {
    text: subStatus.value === 'returned' ? submissionText.value : '',
    files: subStatus.value === 'returned' ? submissionFiles.value.map((f) => ({ ...f })) : []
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
    // 后端契约：answers 为 text/file 项数组；文字项与附件项都要显式带 type
    const answers = []
    const text = form.value.text.trim()
    if (text) answers.push({ type: 'text', name: '设计说明', content: text })
    form.value.files.forEach((f) => {
      if (f?.objectKey) {
        answers.push({ type: 'file', name: f.name || '附件', objectKey: f.objectKey, size: f.size })
      }
    })
    await submitCourseDesign(designId.value, { answers })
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
    submissionDetail.value = null
    if (!d) {
      loadError.value = '课程设计不存在或未发布'
    } else {
      try {
        submissionDetail.value = await getMyCourseDesignSubmission(designId.value)
      } catch {
        submissionDetail.value = null
      }
      resetForm()
    }
  } catch (e) {
    detail.value = null
    submissionDetail.value = null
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
watch(() => query.value.courseId, () => {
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
          <el-popover placement="bottom-end" :width="560" trigger="click">
            <template #reference>
              <el-button size="small">状态说明</el-button>
            </template>
            <div class="status-guide">
              <div class="sg-title">课程设计状态说明</div>
              <table class="sg-table">
                <thead>
                  <tr>
                    <th>状态</th>
                    <th>定义 / 触发条件</th>
                    <th>流转 / 用户可见展示</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="s in statusGuide" :key="s.code">
                    <td><el-tag :type="s.type" size="small" effect="light">{{ s.text }}</el-tag></td>
                    <td>{{ s.definition }}<br />触发：{{ s.trigger }}</td>
                    <td>{{ s.flow }}<br />展示：{{ s.display }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </el-popover>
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
              <el-tooltip :content="statusOf(row).tip" placement="top" effect="light" :show-after="200">
                <el-tag :type="statusOf(row).type" size="small">{{ statusOf(row).text }}</el-tag>
              </el-tooltip>
            </div>
            <div class="cd-meta">
              <span><BaseIcon name="calendar-clock" :size="14" /> 截止 {{ fmtTime(row.deadline) }}</span>
              <span><BaseIcon name="target" :size="14" /> 满分 {{ row.totalScore ?? 100 }}</span>
              <span v-if="row.expired"><el-tag type="info" size="small">已截止</el-tag></span>
            </div>
            <div class="cd-item-foot">
              <span class="muted small">{{ row.groupType === 'team' ? '小组（按个人提交）' : '个人完成' }}</span>
              <el-button type="primary" size="small" @click="openDesign(row)">
                {{ canSubmitRow(row) ? '去提交' : '查看详情' }}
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
            <el-tooltip :content="statusOf(detail).tip" placement="top" effect="light" :show-after="200">
              <el-tag :type="statusOf(detail).type" effect="dark">{{ statusOf(detail).text }}</el-tag>
            </el-tooltip>
          </div>

          <div v-if="currentStatus" class="status-help mt16">
            <div class="sh-line"><b>当前状态</b><span>{{ currentStatus.text }}</span></div>
            <div class="sh-line"><b>含义</b><span>{{ currentStatus.definition }}</span></div>
            <div class="sh-line"><b>触发条件</b><span>{{ currentStatus.trigger }}</span></div>
            <div class="sh-line"><b>流转规则</b><span>{{ currentStatus.flow }}</span></div>
            <div class="sh-line"><b>用户可见展示</b><span>{{ currentStatus.display }}</span></div>
            <div class="sh-line"><b>当前可操作</b><span>{{ currentStatus.action }}</span></div>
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
                <div class="pre-line">{{ submissionText || '—' }}</div>
              </el-descriptions-item>
              <el-descriptions-item label="附件">
                <div v-if="submissionFiles.length" class="file-list">
                  <div v-for="(f, i) in submissionFiles" :key="`${f.objectKey}-${i}`" class="file-row">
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
.status-guide { max-height: 60vh; overflow: auto; }
.sg-title { font-weight: 600; margin-bottom: 8px; }
.sg-table { width: 100%; border-collapse: collapse; font-size: 12px; line-height: 1.6; }
.sg-table th, .sg-table td { border: 1px solid #e8eef4; padding: 6px 8px; text-align: left; vertical-align: top; }
.sg-table th { background: #f8fafc; color: #475569; }
.status-help { padding: 12px 14px; border: 1px solid #e2e8f0; border-radius: 8px; background: #f8fafc; font-size: 13px; line-height: 1.7; }
.sh-line { display: flex; gap: 10px; }
.sh-line b { flex: 0 0 88px; color: #475569; }
.ml8 { margin-left: 8px; }
.mt8 { margin-top: 8px; }
.mt16 { margin-top: 16px; }
.muted { color: #64748b; }
.small { font-size: 13px; }
</style>
