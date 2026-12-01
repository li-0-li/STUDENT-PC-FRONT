<script setup>
/**
 * 实验操作台 · 方案一「分步实验向导」（★ 2026-12-01 新增）
 *
 * 定位：放在实验详情页「实验操作」页签里，报告提交之前给学生一个"动手做"的载体。
 *
 * 界面结构（三栏，桌面优先）：
 *   左栏 步骤导航   —— 步骤清单 + 完成状态 + 得分点，点击可回看/重做
 *   中栏 操作台     —— 当前步骤说明 + 由 widget_json 动态渲染的交互控件 + 提交校验
 *   右栏 记录面板   —— 进度、逐步操作留痕、由留痕自动汇总的报告草稿（一键填入报告）
 *
 * 数据源（全部为学生 PC 端自有接口，不调小程序端）：
 *   GET  /api/v1/stu/experiments/{taskId}/operations                → 步骤 + 进度 + 留痕
 *   POST /api/v1/stu/experiments/{taskId}/operations/{stepId}/records → 提交一步，后端判定并留痕
 */
import { ref, computed, watch, onMounted } from 'vue'
import { ElMessage } from 'element-plus'
import { experimentOperations, submitOperationRecord } from '@/api/student/lab'

const props = defineProps({
  taskId: { type: Number, required: true },
  task: { type: Object, default: () => ({}) }
})
const emit = defineEmits(['draft'])

const loading = ref(false)
const submitting = ref(false)
/** 接口返回的操作台整体数据 */
const bench = ref(null)
/** 当前步骤在 steps 中的下标 */
const currentIndex = ref(0)
/** 当前步骤的输入值：字段 key → 值 */
const input = ref({})
/** 最近一次提交结果（用于展示通过/未通过与提示） */
const lastResult = ref(null)
/** 报告草稿（来自后端汇总） */
const draft = ref('')
/** 拖拽排序的源下标 */
const dragIndex = ref(-1)

const steps = computed(() => bench.value?.steps || [])
const state = computed(() => bench.value?.state || null)
const enabled = computed(() => !!bench.value && bench.value.enabled !== false && steps.value.length > 0)
const benchMessage = computed(() => bench.value?.message || '')
const currentStep = computed(() => steps.value[currentIndex.value] || null)
const passedCount = computed(() => steps.value.filter((s) => s.passed).length)
const scorePointTotal = computed(() => steps.value.reduce((s, x) => s + (Number(x.scorePoint) || 0), 0))
const progress = computed(() => {
  if (state.value?.progress != null) return Number(state.value.progress) || 0
  if (!steps.value.length) return 0
  return Math.round((passedCount.value * 100) / steps.value.length)
})

/** 解析 widget_json（后端可能给字符串也可能给对象） */
function parseWidget(step) {
  if (!step) return { fields: [], rules: [] }
  let raw = step.widgetJson
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw)
    } catch {
      raw = {}
    }
  }
  const obj = raw && typeof raw === 'object' ? raw : {}
  return {
    fields: Array.isArray(obj.fields) ? obj.fields : [],
    rules: Array.isArray(obj.rules) ? obj.rules : []
  }
}
const currentFields = computed(() => parseWidget(currentStep.value).fields)

/** 载入操作台 */
async function load() {
  if (!props.taskId) return
  loading.value = true
  try {
    const d = (await experimentOperations(props.taskId)) || null
    bench.value = d
    draft.value = d?.state?.draftReport || ''
    currentIndex.value = pickStartIndex(d)
    resetInput()
  } catch (e) {
    bench.value = null
    ElMessage.error(e?.message || '操作台加载失败')
  } finally {
    loading.value = false
  }
}

function pickStartIndex(d) {
  const list = d?.steps || []
  if (!list.length) return 0
  const cur = Number(d?.state?.currentStep || 0)
  if (cur > 0) {
    const i = list.findIndex((s) => Number(s.stepNo) === cur)
    if (i >= 0) return i
  }
  const firstUndone = list.findIndex((s) => !s.passed)
  return firstUndone >= 0 ? firstUndone : 0
}

/** 切换步骤时重置输入 */
function resetInput() {
  const obj = {}
  for (const f of currentFields.value) {
    if (!f?.key) continue
    if (f.type === 'order') obj[f.key] = Array.isArray(f.items) ? [...f.items] : []
    else if (f.type === 'multi') obj[f.key] = []
    else if (f.type === 'number') obj[f.key] = undefined
    else obj[f.key] = ''
  }
  input.value = obj
  lastResult.value = null
}

function goto(i) {
  if (i < 0 || i >= steps.value.length) return
  currentIndex.value = i
  resetInput()
}
function prev() {
  goto(currentIndex.value - 1)
}
function next() {
  goto(currentIndex.value + 1)
}

/** 提交本步 */
async function submitStep() {
  const step = currentStep.value
  if (!step || submitting.value) return
  submitting.value = true
  try {
    const r = await submitOperationRecord(props.taskId, step.stepId, {
      input: input.value,
      durationMs: 0
    })
    lastResult.value = r
    draft.value = r?.draftReport || draft.value
    if (r?.passed) {
      ElMessage.success(r?.message || '本步已完成')
      const nextId = r?.nextStepId
      const i = nextId ? steps.value.findIndex((s) => s.stepId === nextId) : -1
      if (i >= 0) {
        await load()
        goto(i)
      } else {
        await load()
      }
    } else {
      ElMessage.warning((r?.messages || []).join('；') || '本步未通过，请修改后重试')
      await load()
      const i = steps.value.findIndex((s) => s.stepId === step.stepId)
      if (i >= 0) {
        currentIndex.value = i
        resetInput()
        lastResult.value = r
      }
    }
  } catch (e) {
    // 4xx/5xx 由拦截器统一提示
  } finally {
    submitting.value = false
  }
}

/* ---------------- 拖拽排序（原生 HTML5，不引第三方依赖） ---------------- */
function onDragStart(i) {
  dragIndex.value = i
}
function onDragOver(e) {
  e.preventDefault()
}
function onDrop(i, fieldKey) {
  const from = dragIndex.value
  dragIndex.value = -1
  if (from < 0 || from === i) return
  const list = Array.isArray(input.value[fieldKey]) ? [...input.value[fieldKey]] : []
  if (from < 0 || from >= list.length) return
  const moved = list.splice(from, 1)[0]
  list.splice(i, 0, moved)
  input.value[fieldKey] = list
}
/** 触屏/无拖拽环境下的上下移动兜底 */
function moveItem(fieldKey, i, delta) {
  const list = Array.isArray(input.value[fieldKey]) ? [...input.value[fieldKey]] : []
  const j = i + delta
  if (j < 0 || j >= list.length) return
  const moved = list.splice(i, 1)[0]
  list.splice(j, 0, moved)
  input.value[fieldKey] = list
}

/* ---------------- 草稿 ---------------- */
function copyDraft() {
  const text = draft.value || ''
  if (!text) {
    ElMessage.warning('还没有可用的草稿，先完成几步操作吧')
    return
  }
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(
      () => ElMessage.success('草稿已复制到剪贴板'),
      () => ElMessage.warning('复制失败，请手动选中复制')
    )
  } else {
    ElMessage.warning('当前浏览器不支持自动复制，请手动选中复制')
  }
}
function fillDraft() {
  if (!draft.value) {
    ElMessage.warning('还没有可用的草稿，先完成几步操作吧')
    return
  }
  emit('draft', draft.value)
  ElMessage.success('草稿已填入「实验报告」页签的报告正文，记得再点一次提交')
}

function stepNoOf(stepId) {
  const s = steps.value.find((x) => x.stepId === stepId)
  return s?.stepNo ?? '?'
}

watch(() => props.taskId, () => load())
onMounted(() => load())
</script>

<template>
  <div v-loading="loading" class="bench">
    <el-alert
      v-if="!loading && !enabled" type="info" :closable="false" show-icon
      title="该实验未配置操作台"
      :description="benchMessage || '你可以直接切到「实验报告」页签撰写并提交报告。'"
    />

    <div v-else class="bench-grid">
      <!-- 左栏：步骤导航 -->
      <aside class="col-nav">
        <div class="col-title">实验步骤</div>
        <div class="nav-progress">
          <el-progress :percentage="progress" :stroke-width="8" :show-text="false" />
          <div class="nav-progress-text">已完成 {{ passedCount }} / {{ steps.length }} 步</div>
        </div>
        <ul class="nav-list">
          <li
            v-for="(s, i) in steps" :key="s.stepId"
            class="nav-item" :class="{ active: i === currentIndex, done: s.passed }"
            @click="goto(i)"
          >
            <span class="nav-no">{{ s.passed ? '✓' : s.stepNo }}</span>
            <span class="nav-body">
              <span class="nav-title">{{ s.title }}</span>
              <span class="nav-meta">
                <span v-if="s.scorePoint">得分点 {{ s.scorePoint }}</span>
                <span v-if="s.lastOpTime">{{ s.lastOpTime }}</span>
              </span>
            </span>
          </li>
        </ul>
      </aside>

      <!-- 中栏：操作台 -->
      <section class="col-op">
        <el-card v-if="currentStep" shadow="never" class="op-card">
          <template #header>
            <div class="between">
              <div>
                <span class="step-badge">步骤 {{ currentStep.stepNo }}</span>
                <span class="step-title">{{ currentStep.title }}</span>
              </div>
              <el-tag v-if="currentStep.passed" type="success" effect="light" size="small">已完成</el-tag>
              <el-tag v-else type="warning" effect="light" size="small">待完成</el-tag>
            </div>
          </template>

          <div v-if="currentStep.content" class="step-content">{{ currentStep.content }}</div>
          <el-alert v-if="currentStep.hint" class="mt12" type="info" :closable="false" show-icon>
            <template #title>{{ currentStep.hint }}</template>
          </el-alert>

          <div class="fields mt16">
            <div v-for="f in currentFields" :key="f.key" class="field">
              <div class="field-label">
                {{ f.label || f.key }}
                <span v-if="f.unit" class="field-unit">（{{ f.unit }}）</span>
                <span v-if="f.required === false" class="field-optional">（选填）</span>
              </div>

              <el-input-number
                v-if="f.type === 'number'" v-model="input[f.key]"
                :min="f.min ?? undefined" :max="f.max ?? undefined" :step="f.step ?? 1"
                controls-position="right" style="width: 220px"
              />

              <el-radio-group v-else-if="f.type === 'single'" v-model="input[f.key]">
                <el-radio v-for="op in f.options || []" :key="op.value" :value="op.value">
                  {{ op.label || op.value }}
                </el-radio>
              </el-radio-group>

              <el-checkbox-group v-else-if="f.type === 'multi'" v-model="input[f.key]">
                <el-checkbox v-for="op in f.options || []" :key="op.value" :value="op.value">
                  {{ op.label || op.value }}
                </el-checkbox>
              </el-checkbox-group>

              <div v-else-if="f.type === 'order'" class="order-list">
                <div
                  v-for="(it, idx) in (input[f.key] || [])" :key="idx"
                  class="order-item" draggable="true"
                  @dragstart="onDragStart(idx)" @dragover="onDragOver" @drop="onDrop(idx, f.key)"
                >
                  <span class="order-idx">{{ idx + 1 }}</span>
                  <span class="order-val">{{ it }}</span>
                  <span class="order-ops">
                    <el-button link size="small" @click.stop="moveItem(f.key, idx, -1)">上移</el-button>
                    <el-button link size="small" @click.stop="moveItem(f.key, idx, 1)">下移</el-button>
                  </span>
                </div>
                <div class="small muted mt8">拖拽条目可调整顺序，也可使用「上移 / 下移」</div>
              </div>

              <el-input
                v-else-if="f.type === 'textarea'" v-model="input[f.key]" type="textarea" :rows="4"
                :placeholder="f.placeholder || ''"
              />

              <el-input v-else v-model="input[f.key]" :placeholder="f.placeholder || ''" />
            </div>
          </div>

          <el-alert
            v-if="lastResult" class="mt16" :type="lastResult.passed ? 'success' : 'error'"
            :closable="false" show-icon
            :title="lastResult.passed ? (lastResult.message || '本步已完成') : (lastResult.messages || []).join('；')"
          />

          <div class="op-actions mt16">
            <el-button size="small" :disabled="currentIndex <= 0" @click="prev">上一步</el-button>
            <el-button size="small" :disabled="currentIndex >= steps.length - 1" @click="next">下一步</el-button>
            <el-button type="primary" size="small" :loading="submitting" @click="submitStep">
              {{ currentStep.passed ? '重新提交本步' : '提交本步' }}
            </el-button>
          </div>
        </el-card>
      </section>

      <!-- 右栏：记录面板 -->
      <aside class="col-rec">
        <div class="col-title">操作记录</div>
        <div class="rec-progress">
          <el-progress type="dashboard" :percentage="progress" :width="104" />
          <div class="rec-progress-text">
            当前：第 {{ state?.currentStep || currentStep?.stepNo || 1 }} 步<br />
            得分点合计 {{ scorePointTotal }}
          </div>
        </div>

        <div class="rec-block">
          <div class="rec-block-title">留痕（{{ (bench?.logs || []).length }}）</div>
          <ul class="log-list">
            <li v-for="l in (bench?.logs || []).slice().reverse()" :key="l.logId" class="log-item">
              <span class="log-dot" :class="l.status === 'passed' ? 'ok' : 'fail'" />
              <span class="log-body">
                <span class="log-title">步骤 {{ stepNoOf(l.stepId) }} · 第 {{ l.attemptNo }} 次尝试</span>
                <span class="log-meta">{{ l.opTime }} · {{ l.status === 'passed' ? '通过' : '未通过' }} · 得分 {{ l.score ?? 0 }}</span>
              </span>
            </li>
            <li v-if="!(bench?.logs || []).length" class="small muted">还没有操作记录</li>
          </ul>
        </div>

        <div class="rec-block">
          <div class="rec-block-title">报告草稿</div>
          <el-input v-model="draft" type="textarea" :rows="8" readonly placeholder="完成操作后自动生成" />
          <div class="row mt8" style="gap: 8px">
            <el-button size="small" @click="copyDraft">复制草稿</el-button>
            <el-button size="small" type="primary" plain @click="fillDraft">填入报告正文</el-button>
          </div>
        </div>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.bench-grid { display: grid; grid-template-columns: 240px minmax(0, 1fr) 320px; gap: 16px; align-items: start; }
.col-nav, .col-rec { background: var(--bg-soft, #f8fafc); border-radius: 10px; padding: 14px; }
.col-title { font-size: 14px; font-weight: 700; color: var(--ink-900); margin-bottom: 10px; }
.nav-progress { margin-bottom: 12px; }
.nav-progress-text { font-size: 12px; color: var(--ink-500); margin-top: 6px; }
.nav-list { list-style: none; margin: 0; padding: 0; }
.nav-item { display: flex; gap: 8px; padding: 8px 10px; border-radius: 8px; cursor: pointer; margin-bottom: 4px; }
.nav-item:hover { background: #fff; }
.nav-item.active { background: #fff; box-shadow: 0 1px 4px rgba(15, 23, 42, .08); }
.nav-no { flex: none; width: 20px; height: 20px; line-height: 20px; text-align: center; border-radius: 50%; background: var(--ink-100, #e2e8f0); color: var(--ink-600); font-size: 12px; }
.nav-item.done .nav-no { background: var(--brand-500, #0d9488); color: #fff; }
.nav-body { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.nav-title { font-size: 13px; color: var(--ink-800, #1f2937); line-height: 1.4; }
.nav-meta { font-size: 11.5px; color: var(--ink-500); display: flex; gap: 8px; }
.op-card { min-height: 320px; }
.between { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.step-badge { display: inline-block; font-size: 12px; color: var(--brand-600, #0d9488); margin-right: 8px; }
.step-title { font-size: 15px; font-weight: 700; color: var(--ink-900); }
.step-content { font-size: 13px; line-height: 1.8; color: var(--ink-700, #4b5563); white-space: pre-wrap; }
.fields { display: flex; flex-direction: column; gap: 16px; }
.field-label { font-size: 13px; font-weight: 600; color: var(--ink-700, #4b5563); margin-bottom: 6px; }
.field-unit { font-weight: 400; color: var(--ink-500); }
.field-optional { font-weight: 400; color: var(--ink-400, #9ca3af); }
.order-list { border: 1px solid var(--line-200, #e5e7eb); border-radius: 8px; padding: 8px; background: #fff; }
.order-item { display: flex; align-items: center; gap: 10px; padding: 6px 8px; border-radius: 6px; cursor: grab; }
.order-item:hover { background: var(--bg-soft, #f8fafc); }
.order-idx { flex: none; width: 22px; height: 22px; line-height: 22px; text-align: center; border-radius: 6px; background: var(--brand-50, #f0fdfa); color: var(--brand-600, #0d9488); font-size: 12px; }
.order-val { flex: 1; font-size: 13px; color: var(--ink-800, #1f2937); }
.order-ops { flex: none; }
.op-actions { display: flex; gap: 8px; }
.rec-progress { display: flex; align-items: center; gap: 12px; margin-bottom: 12px; }
.rec-progress-text { font-size: 12px; color: var(--ink-500); line-height: 1.7; }
.rec-block { margin-top: 14px; }
.rec-block-title { font-size: 13px; font-weight: 600; color: var(--ink-800, #1f2937); margin-bottom: 8px; }
.log-list { list-style: none; margin: 0; padding: 0; max-height: 220px; overflow: auto; }
.log-item { display: flex; gap: 8px; padding: 6px 0; border-bottom: 1px dashed var(--line-200, #e5e7eb); }
.log-dot { flex: none; width: 8px; height: 8px; border-radius: 50%; margin-top: 6px; background: var(--ink-400, #9ca3af); }
.log-dot.ok { background: var(--brand-500, #0d9488); }
.log-dot.fail { background: var(--error, #ef4444); }
.log-body { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.log-title { font-size: 12.5px; color: var(--ink-800, #1f2937); }
.log-meta { font-size: 11.5px; color: var(--ink-500); }
.mt8 { margin-top: 8px; }
.mt12 { margin-top: 12px; }
.mt16 { margin-top: 16px; }
.small { font-size: 12px; }
.muted { color: var(--ink-500); }
.row { display: flex; align-items: center; }
@media (max-width: 1200px) {
  .bench-grid { grid-template-columns: 200px minmax(0, 1fr); }
  .col-rec { grid-column: 1 / -1; }
}
</style>
