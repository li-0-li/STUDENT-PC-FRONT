<template>
  <div>
    <PageHeader
      :title="title || '练习'"
      desc="按薄弱知识点抽题 · 交卷自动判分 · 错题自动进入错题本"
      back
      back-to="/student/analytics"
    />

    <!-- 作答中；无题时不渲染空卡片，避免「上一题/交卷」悬在空态上方 -->
    <template v-if="!result">
      <el-card v-if="loading || q" v-loading="loading" element-loading-text="正在抽题（题库不足时 AI 现场出题，最多约 15 秒）" shadow="never">
        <div v-if="questions.length" class="between">
          <div class="small muted">
            第 <b class="brand">{{ current + 1 }}</b> / {{ questions.length }} 题
            <el-tag size="small" effect="plain" class="ml8">{{ typeLabel(q.qType) }}</el-tag>
          </div>
          <el-button size="small" text @click="quit">退出练习</el-button>
        </div>

        <template v-if="q">
          <div class="q-content">{{ q.content }}</div>

          <!-- 单选 -->
          <template v-if="q.qType === 'single'">
            <el-radio-group v-if="opts(q).length" v-model="answers[q.questionId]" class="opt-group">
              <el-radio v-for="o in opts(q)" :key="o.key" :value="o.key" class="opt">
                <b>{{ o.key }}.</b> {{ o.text }}
              </el-radio>
            </el-radio-group>
            <!-- ★ 2026-10-27 兜底：题目数据缺选项时也能作答（按文本判分） -->
            <template v-else>
              <el-alert
                class="mt12"
                type="info"
                :closable="false"
                show-icon
                title="本题缺少选项数据"
                description="可直接填写答案，系统按文本比对判分"
              />
              <el-input
                v-model="answers[q.questionId]"
                placeholder="请输入答案"
                class="mt12"
                style="max-width: 420px"
              />
            </template>
          </template>

          <!-- 多选 -->
          <template v-else-if="q.qType === 'multi'">
            <el-checkbox-group v-if="opts(q).length" v-model="multiAnswers[q.questionId]" class="opt-group">
              <el-checkbox v-for="o in opts(q)" :key="o.key" :value="o.key" class="opt">
                <b>{{ o.key }}.</b> {{ o.text }}
              </el-checkbox>
            </el-checkbox-group>
            <template v-else>
              <el-alert
                class="mt12"
                type="info"
                :closable="false"
                show-icon
                title="本题缺少选项数据"
                description="请直接填写答案，多个用逗号分隔（如 A,B）"
              />
              <el-input
                v-model="answers[q.questionId]"
                placeholder="如 A,B"
                class="mt12"
                style="max-width: 420px"
              />
            </template>
          </template>

          <!-- 判断 -->
          <el-radio-group
            v-else-if="q.qType === 'judge'"
            v-model="answers[q.questionId]"
            class="opt-group"
          >
            <el-radio v-for="o in judgeOpts(q)" :key="o.key" :value="o.key" class="opt">
              {{ o.text }}
            </el-radio>
          </el-radio-group>

          <!-- 填空 -->
          <el-input
            v-else
            v-model="answers[q.questionId]"
            placeholder="请输入答案"
            class="mt16"
            style="max-width: 420px"
          />
        </template>

        <div class="between mt24">
          <el-button :disabled="current === 0" @click="current--">上一题</el-button>
          <div class="row" style="gap: 8px">
            <el-button v-if="current < questions.length - 1" type="primary" @click="current++">下一题</el-button>
            <!-- ★ 2026-10-27 交卷常驻：不必翻到最后一题才能交 -->
            <el-button
              :type="current === questions.length - 1 ? 'primary' : 'default'"
              :loading="submitting"
              @click="submit"
            >
              交卷
            </el-button>
          </div>
        </div>
      </el-card>

      <div v-if="!loading && !questions.length" class="mt16">
        <EmptyState :desc="emptyDesc">
          <el-button size="small" @click="router.back()">返回</el-button>
          <el-button size="small" type="primary" @click="load">重新抽题</el-button>
        </EmptyState>
      </div>
    </template>

    <!-- 结果 -->
    <template v-else>
      <el-card shadow="never" class="result-card">
        <div class="between">
          <div>
            <div class="big-score">{{ result.score }}<span class="unit">/ {{ result.fullScore }} 分</span></div>
            <div class="small muted mt6">
              答对 {{ result.correct }} / {{ result.total }} 题 · 正确率 {{ result.accuracy }}%
              <template v-if="result.wrongAdded"> · {{ result.wrongAdded }} 题已进错题本</template>
            </div>
          </div>
          <div class="row" style="gap: 8px">
            <el-button size="small" @click="retry">再练一组</el-button>
            <el-button size="small" type="primary" @click="goWrongBook">去错题本</el-button>
          </div>
        </div>
      </el-card>

      <div class="stack mt16" style="gap: 10px">
        <el-card v-for="(d, i) in result.details" :key="d.questionId" shadow="never">
          <div class="between">
            <div class="row" style="gap: 8px">
              <el-tag size="small" :type="d.correct ? 'success' : 'danger'" effect="light">
                {{ d.correct ? '正确' : '错误' }}
              </el-tag>
              <span class="small muted">第 {{ i + 1 }} 题</span>
            </div>
          </div>
          <div class="subj small mt8">{{ findContent(d.questionId) }}</div>
          <div class="small mt8">
            <span class="muted">我的答案：</span>
            <span :class="d.correct ? 'ok' : 'bad'">{{ d.userAnswer || '（未作答）' }}</span>
            <span class="muted" style="margin-left: 16px">标准答案：</span>
            <span class="ok">{{ d.answer }}</span>
          </div>
          <div v-if="d.analysis" class="analysis small mt8">{{ d.analysis }}</div>
        </el-card>
      </div>
    </template>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import EmptyState from '@/components/base/EmptyState.vue'
import PageHeader from '@/components/base/PageHeader.vue'
import { practiceQuestions, submitPractice } from '@/api/student/learning'

const route = useRoute()
const router = useRouter()

const courseId = computed(() => Number(route.query.courseId) || null)
const kpId = computed(() => (route.query.kpId ? Number(route.query.kpId) : null))
/** ★ 2026-11-23 推荐卡片给的题号（"215,216"）：传了就按题号抽，而不是随机 */
const ids = computed(() => String(route.query.ids || '').trim())
const title = computed(() => String(route.query.title || ''))

const loading = ref(false)
const submitting = ref(false)
const questions = ref([])
const current = ref(0)
const answers = ref({})
const multiAnswers = ref({})
const result = ref(null)
const startedAt = ref(0)
/** 后端给的抽题说明（如「新题已出完，本次补了练过的题」），没有则为空 */
const poolMessage = ref('')

const q = computed(() => questions.value[current.value] || null)

/** 空态文案：优先用后端给的原因（题库已全部练过等），否则按「知识点/整门课」区分 */
const emptyDesc = computed(() =>
  poolMessage.value ||
  (kpId.value
    ? '该知识点下暂无可作答的题目（可能题目缺少选项或标准答案），换个知识点或整门课练练'
    : '该课程暂无可练习的客观题（单选/多选/判断/填空），换门课程试试')
)

function typeLabel(t) {
  return { single: '单选', multi: '多选', judge: '判断', blank: '填空' }[t] || t
}
/** 安全解析 options（后端已保证为 '[]' 而非 null） */
function opts(item) {
  try {
    const arr = JSON.parse(item?.options || '[]')
    return Array.isArray(arr) ? arr.filter((o) => o && o.key) : []
  } catch {
    return []
  }
}
/** 判断题：有 options 用 options；无 options 时给「正确 / 错误」 */
function judgeOpts(item) {
  const o = opts(item)
  return o.length ? o : [{ key: '正确', text: '正确' }, { key: '错误', text: '错误' }]
}

function findContent(qid) {
  return questions.value.find((x) => String(x.questionId) === String(qid))?.content || ''
}

async function load() {
  if (!courseId.value) {
    ElMessage.warning('缺少课程参数')
    return
  }
  loading.value = true
  result.value = null
  current.value = 0
  answers.value = {}
  multiAnswers.value = {}
  poolMessage.value = ''
  try {
    const d = await practiceQuestions({
      courseId: courseId.value,
      kpId: kpId.value || undefined,
      ids: ids.value || undefined,
      count: 5
    })
    questions.value = d?.list || []
    // ★ 2026-12-09 去重提示：新题出完时后端会补「练过但没做对」的题，得让学生知道这不是故障
    if (d?.message) {
      if (questions.value.length) ElMessage.info(d.message)
      else poolMessage.value = d.message
    }
    // 初始化多选数组
    const m = {}
    questions.value.forEach((x) => {
      if (x.qType === 'multi') m[x.questionId] = []
    })
    multiAnswers.value = m
    startedAt.value = Date.now()
  } catch {
    questions.value = []
  } finally {
    loading.value = false
  }
}

async function submit() {
  if (submitting.value) return
  const list = questions.value.map((x) => {
    // ★ 多选无选项时走文本兜底（answers），有选项走 checkbox 数组
    const ans =
      x.qType === 'multi'
        ? (opts(x).length
            ? (multiAnswers.value[x.questionId] || []).slice().sort().join(',')
            : answers.value[x.questionId] || '')
        : answers.value[x.questionId] || ''
    return { questionId: x.questionId, answer: String(ans).trim() }
  })
  const blankCnt = list.filter((x) => !x.answer).length
  if (blankCnt === list.length) {
    ElMessage.warning('还没有作答，先选一下再交卷')
    return
  }
  try {
    await ElMessageBox.confirm(
      blankCnt ? `还有 ${blankCnt} 题未作答，确定交卷？` : '确定交卷？交卷后自动判分',
      '交卷确认',
      { confirmButtonText: '交卷', cancelButtonText: '继续作答', type: 'warning' }
    )
  } catch {
    return
  }
  submitting.value = true
  try {
    const durationSec = Math.max(1, Math.round((Date.now() - startedAt.value) / 1000))
    result.value = await submitPractice({ courseId: courseId.value, durationSec, answers: list })
    ElMessage.success(`已交卷：${result.value.correct}/${result.value.total} 题`)
  } catch {
    // 拦截器已提示
  } finally {
    submitting.value = false
  }
}

function retry() {
  load()
}
function goWrongBook() {
  router.push({ name: 'StuWrongBook' })
}
async function quit() {
  try {
    await ElMessageBox.confirm('退出后本次作答不会保存，确定退出？', '退出练习', {
      confirmButtonText: '退出',
      cancelButtonText: '继续练习',
      type: 'warning'
    })
  } catch {
    return
  }
  router.back()
}

onMounted(load)
</script>

<style scoped>
.brand {
  color: var(--brand-700);
}
.ml8 {
  margin-left: 8px;
}
.q-content {
  margin: 14px 0 16px;
  font-size: 15px;
  line-height: 1.8;
  color: var(--ink-800, var(--ink-700));
  white-space: pre-wrap;
}
.opt-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.opt {
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 10px;
  margin-right: 0;
  width: 100%;
  height: auto;
}
.opt.is-checked {
  border-color: var(--brand-400);
  background: var(--primary-softer);
}
.mt24 {
  margin-top: 24px;
}
.result-card {
  padding: 6px 2px;
}
.big-score {
  font-size: 32px;
  font-weight: 700;
  color: var(--brand-700);
  line-height: 1.1;
}
.big-score .unit {
  font-size: 14px;
  font-weight: 500;
  margin-left: 6px;
  color: var(--ink-500);
}
.subj {
  color: var(--ink-700);
  line-height: 1.7;
  white-space: pre-wrap;
}
.ok {
  color: #0f766e;
  font-weight: 600;
}
.bad {
  color: #b91c1c;
  font-weight: 600;
}
.analysis {
  padding: 8px 10px;
  background: var(--bg-subtle);
  border-radius: 8px;
  color: var(--ink-600);
  line-height: 1.8;
}
</style>
