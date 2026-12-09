<script setup>
/**
 * AI 答疑（分支 stu-pc-ai-qa）
 *
 * 关联接口（接口设计文档表号）：
 *   表 3-9  课程AI答疑      POST /api/v1/qa/ask
 *   表 3-10 答疑反馈        POST /api/v1/qa/{qaId}/feedback
 *   ★ 2026-10-19 新增：GET /api/v1/stu/qa-history（stu-pc 模块，本人答疑历史）
 * 对应原型：ui-prototype/pc/student-ai.html（1:1 还原，★ 2026-10-19 按学习通 AI 助教改版）
 *
 * ★ 2026-10-19 改版要点（参考学习通 / 雨课堂 AI 助教）：
 *   1. **知识库 = 我的课程（动态拉取）**，不再写死 3 门课；支持 ?courseId= 直达
 *   2. **左侧「历史提问」栏**：拉本人 qa_record（按时间倒序），点击回看当时问答；
 *      「新对话」清空会话。「历史」是本次改版最像成熟产品的一部分。
 *   3. 用户头像取真实姓名首字（原来写死「黎」）
 *   4. 保留：引用来源 chips、有用/无用反馈、命中率低于 60% 的降级提示、检索动画
 */
import { computed, nextTick, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import PageHeader from '@/components/base/PageHeader.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import ReportDialog from '@/components/business/ReportDialog.vue'
import { renderAI } from '@/utils/renderAi'
import { askQuestion, qaFeedback, qaHistory } from '@/api/student/qa'
import { myCourses } from '@/api/student/course'
import { useUserStore } from '@/store/user'

const route = useRoute()
const router = useRouter()
const userStore = useUserStore()

/** 通用快捷问题（各课程通用，不写死某门课） */
const QUICK = ['这一章的重点是什么？', '用一个例子解释核心概念', '有哪些常见易错点？']

/** 知识库 = 我的课程（动态） */
const kbList = ref([])
const kbKey = ref(null)
const kb = computed(() => kbList.value.find((k) => k.courseId === kbKey.value) || kbList.value[0] || null)

/** 会话轮次：{ role: 'user' | 'ai', text, refs, qaId, score, degrade, feedback } */
const turns = ref([])
/** 历史提问记录（GET /api/v1/stu/qa-history） */
const history = ref([])
const input = ref('')
const asking = ref(false)
const loadingHistory = ref(false)
const chatEl = ref(null)

/** 用户头像：真实姓名首字 */
const myAvatar = computed(() => (userStore.name || '我').slice(0, 1))

function scrollToBottom() {
  nextTick(() => {
    if (chatEl.value) chatEl.value.scrollTop = chatEl.value.scrollHeight
  })
}

/** 开场白（新对话 / 切换知识库时） */
function greet() {
  turns.value = kb.value
    ? [
        {
          role: 'ai',
          text: `已选择「${kb.value.courseName}」知识库。直接提问即可，我会基于该课程资源检索作答并附引用来源；命中率低时会建议你咨询教师。`,
          refs: [`知识库范围 · ${kb.value.courseName}`]
        }
      ]
    : [
        {
          role: 'ai',
          text: '你还没有已选课程。加入课程后，即可选择课程知识库进行提问。'
        }
      ]
  scrollToBottom()
}

/**
 * ★ 2026-10-23 引用格式统一为 { label, title }：
 *   label = 「文件名 · 第 N 段」（可读性），title = 片段原文（hover 查看）
 */
/** 历史脏数据里偶发把文件名拼了两遍（java知识.docxjava知识.docx），这里收敛成一份 */
function cleanFileName(raw) {
  let v = String(raw || '').trim()
  if (v.length > 3 && v.length % 2 === 0) {
    const half = v.slice(0, v.length / 2)
    if (half === v.slice(v.length / 2)) v = half
  }
  return v || '课件'
}

/**
 * ★ 2026-12-09 修复 ZH-0036：后端引用结构是 { sourceFile, snippet, score, locator }，
 * 其中 locator = 「第 N 段」；旧代码只认 chunkIndex/chunk，导致 locator 被丢掉，
 * 同一文件的多个片段渲染成并排的「java知识.docx」「java知识.docx」，看起来像文件名重复。
 * 现在优先用 locator，并在 normalizeRefs 里把同文件的多个位置合并成一个 chip。
 */
function fmtRef(c) {
  if (typeof c === 'string') return { label: c, title: c }
  const file = cleanFileName(c?.sourceFile || c?.file)
  const loc = String(c?.locator || '').trim()
  const seg = c?.chunkIndex ?? c?.chunk ?? null
  let label = file
  if (loc) label = `${file} · ${loc}`
  else if (seg !== null && seg !== undefined && seg !== '') label = `${file} · 第 ${Number(seg) + 1} 段`
  const snip = c?.snippet || c?.text || ''
  return { label, title: snip || label, file, loc }
}

/** 同一文件的多个引用合并为一条：文件名只出现一次，位置用「、」串起来 */
function normalizeRefs(list) {
  const out = []
  const byFile = new Map()
  for (const r of list || []) {
    if (!r || !r.label) continue
    const key = r.file || r.label
    const exist = byFile.get(key)
    if (!exist) {
      const item = { ...r, locs: r.loc ? [r.loc] : [] }
      byFile.set(key, item)
      out.push(item)
      continue
    }
    if (r.loc && !exist.locs.includes(r.loc)) exist.locs.push(r.loc)
    if (r.title && r.title.length > String(exist.title || '').length) exist.title = r.title
  }
  for (const r of out) {
    if (r.file && r.locs.length) r.label = `${r.file} · ${r.locs.join('、')}`
  }
  return out
}

/** qa_record.citations（JSON 原文）→ 引用 chips */
function parseRefs(citations) {
  if (!citations) return []
  try {
    const arr = JSON.parse(citations)
    return normalizeRefs((Array.isArray(arr) ? arr : []).map(fmtRef))
  } catch {
    const arr = String(citations)
      .split(/[,，]/)
      .map((x) => x.trim())
      .filter(Boolean)
    return arr.map((x) => ({ label: x, title: x }))
  }
}

/** 拉我的课程作知识库 */
async function loadKb() {
  try {
    const d = await myCourses()
    const arr = Array.isArray(d) ? d : d?.list || []
    kbList.value = arr.map((c) => ({ courseId: c.courseId, courseName: c.courseName }))
    const qid = Number(route.query.courseId)
    kbKey.value = kbList.value.some((k) => k.courseId === qid)
      ? qid
      : (kbList.value[0]?.courseId ?? null)
  } catch {
    kbList.value = []
  }
}

/** 拉历史提问（本人，按课程过滤） */
async function loadHistory() {
  if (!kb.value) {
    history.value = []
    return
  }
  loadingHistory.value = true
  try {
    const d = await qaHistory(kb.value.courseId)
    history.value = Array.isArray(d) ? d : d?.list || []
  } catch {
    history.value = []
  } finally {
    loadingHistory.value = false
  }
}

/** 切换知识库：重置会话 + 重新拉历史 */
function switchKb() {
  greet()
  loadHistory()
}

/** 点历史项：回看当时的问答 */
function openHistoryItem(h) {
  const refs = parseRefs(h.citations)
  turns.value = [
    { role: 'user', text: h.question },
    {
      role: 'ai',
      text: h.answer || '（当时未生成回答）',
      refs,
      qaId: h.qaId,
      // ★ 2026-11-05 历史记录同样按 provider 判定；老数据没有 provider 时退回 hit_knowledge 口径
      degrade: h.provider ? h.provider === 'local' : Number(h.hitKnowledge) === 0,
      offline: h.provider === 'local'
    }
  ]
  scrollToBottom()
}

/** 新对话 */
function newChat() {
  input.value = ''
  greet()
}

async function ask(preset) {
  const text = String(preset ?? input.value ?? '').trim()
  if (!text) return
  if (asking.value) return
  if (!kb.value) {
    ElMessage.warning('请先加入课程，再使用课程知识库提问')
    return
  }

  input.value = ''
  turns.value.push({ role: 'user', text })
  asking.value = true
  scrollToBottom()

  const parentQaId = [...turns.value].reverse().find((t) => t.role === 'ai' && t.qaId)?.qaId

  try {
    const data = await askQuestion({ courseId: kb.value.courseId, question: text, parentQaId })
    const score = Number(data?.score ?? data?.topScore ?? 0)
    const refs = normalizeRefs((data?.citations || []).map(fmtRef))
    // ★ 2026-11-05 降级判定改为看 provider：
    //   provider=local 才是「模型不可用，本条是系统话术」；
    //   模型真的答了但没引用课程资料，是正常回答，不该再打「知识库未命中」的降级标签。
    const offline = data?.provider === 'local'
    turns.value.push(
      offline
        ? {
            role: 'ai',
            degrade: true,
            offline: true,
            score,
            qaId: data?.qaId,
            text:
              data?.answer ||
              `AI 服务暂时不可用，未能回答「${text}」。请稍后重试，或到「客服」提交问题由任课教师解答。`
          }
        : { role: 'ai', text: data?.answer || '', refs, qaId: data?.qaId, score, provider: data?.provider }
    )
    // 提问成功后刷新历史栏
    loadHistory()
  } catch (e) {
    // request.js 已统一提示（含配额 429「今日次数已达上限」）
    turns.value.push({
      role: 'ai',
      degrade: true,
      score: 0,
      text: `本次提问未完成：${e?.message || '请稍后重试'}`
    })
  } finally {
    asking.value = false
    scrollToBottom()
  }
}

/* ---------------- 举报 AI 回答（表 2-28，targetType=qa_record） ---------------- */
const reportVisible = ref(false)
const reportTurn = ref(null)
const reportLabel = computed(() => {
  const t = reportTurn.value?.text || ''
  const brief = t.replace(/[#*`>$\n]/g, ' ').trim().slice(0, 40)
  return brief ? `AI 回答：${brief}${t.length > 40 ? '…' : ''}` : 'AI 回答'
})
function openReport(t) {
  if (!t?.qaId) {
    ElMessage.warning('这条回答尚未落库，暂不能举报')
    return
  }
  reportTurn.value = t
  reportVisible.value = true
}

/** 反馈：有用 / 无用（表 3-10） */
async function fb(turn, type) {  if (turn.feedback === type) return
  turn.feedback = type
  ElMessage.success(type === 'up' ? '感谢反馈，已记录为「有用」' : '已记录，我们会优化该知识点的检索')
  if (!turn.qaId) return
  try {
    await qaFeedback(turn.qaId, { feedback: type === 'up' ? 'useful' : 'useless' })
  } catch {
    /* 已统一提示，反馈失败不影响本地标记 */
  }
}

onMounted(async () => {
  await loadKb()
  greet()
  loadHistory()
})
</script>

<template>
  <div>
    <PageHeader title="AI 答疑" desc="基于课程知识库检索作答，回答附引用来源；命中率低时建议咨询教师">
      <template #actions>
        <el-button @click="router.push({ name: 'StuAnalytics' })">学情分析</el-button>
        <el-select
          v-if="kbList.length"
          v-model="kbKey"
          style="width: 220px"
          placeholder="选择知识库"
          @change="switchKb"
        >
          <el-option
            v-for="k in kbList"
            :key="k.courseId"
            :label="k.courseName + ' 知识库'"
            :value="k.courseId"
          />
        </el-select>
        <el-button @click="newChat"><BaseIcon name="plus" :size="14" />新对话</el-button>
      </template>
    </PageHeader>

    <div class="qa-grid">
      <!-- 左：历史提问（参考学习通 AI 助教会话列表） -->
      <el-card shadow="never" class="hist-card">
        <div class="card-title">历史提问</div>
        <div class="hist-list">
          <div v-if="loadingHistory" class="hist-empty">加载中…</div>
          <div v-else-if="!history.length" class="hist-empty">
            {{ kbList.length ? '暂无提问记录，右侧直接提问即可' : '暂无已选课程' }}
          </div>
          <div
            v-for="h in history"
            :key="h.qaId"
            class="hist-item"
            @click="openHistoryItem(h)"
          >
            <div class="h-q">{{ h.question }}</div>
            <div class="h-meta">
              <span>{{ h.createdAt }}</span>
              <span v-if="Number(h.hitKnowledge) === 0" class="h-tag">未命中</span>
            </div>
          </div>
        </div>
      </el-card>

      <!-- 右：对话 -->
      <div>
        <div ref="chatEl" class="chat-wrap">
          <div class="chat">
            <template v-for="(t, i) in turns" :key="i">
              <!-- 用户气泡 -->
              <div v-if="t.role === 'user'" class="msg user">
                <span class="avatar">{{ myAvatar }}</span>
                <div class="bubble">{{ t.text }}</div>
              </div>

              <!-- AI 气泡 -->
              <div v-else class="msg ai">
                <span class="icon-box"><BaseIcon name="sparkles" :size="16" /></span>
                <div class="bubble">
                  <!-- ★ 2026-10-26 Markdown + LaTeX 渲染（模型会输出 ### / ** / $..$） -->
                  <!-- eslint-disable-next-line vue/no-v-html -- 内容经 markdown-it(html:false) 与 katex 渲染，已防 XSS -->
                  <div class="md-body" v-html="renderAI(t.text)"></div>

                  <div v-if="t.degrade" class="degrade">
                    <BaseIcon name="circle-alert" :size="15" class="warn" />
                    <span v-if="t.offline">
                      AI 服务暂时不可用，本条为系统提示。请稍后重试，或到「客服」提交问题由任课教师解答。
                    </span>
                    <span v-else>
                      知识库最高匹配度低于可信阈值（60%）。按照平台约定，AI 不做无依据生成——
                      建议换一种说法再问，或到「客服」提交问题由任课教师解答。
                    </span>
                  </div>

                  <div v-else-if="t.refs && t.refs.length" class="refs">
                    引用来源：
                    <span v-for="(r, ri) in t.refs" :key="ri" class="chip" :title="r.title || r">
                      {{ r.label || r }}
                    </span>
                  </div>

                  <!-- ★ 2026-11-05 模型已作答但未挂课程资料：说明这是通用回答，不冒充「有据可查」 -->
                  <div v-else-if="t.provider" class="refs muted">
                    本条未引用课程资料，为 AI 通用回答，请以教材与教师讲解为准
                  </div>

                  <div v-if="!t.degrade || t.qaId" class="fb">
                    <template v-if="!t.degrade">
                      <button :class="{ on: t.feedback === 'up' }" @click="fb(t, 'up')">
                        <BaseIcon name="thumbs-up" :size="14" />有用
                      </button>
                      <button :class="{ on: t.feedback === 'down' }" @click="fb(t, 'down')">
                        <BaseIcon name="thumbs-down" :size="14" />无用
                      </button>
                    </template>
                    <!-- ★ 2026-11-04 举报入口（targetType=qa_record），原先只有消息页能举报 -->
                    <button v-if="t.qaId" class="rp" @click="openReport(t)">
                      <BaseIcon name="flag" :size="14" />举报
                    </button>
                  </div>
                </div>
              </div>
            </template>

            <!-- 检索中 -->
            <div v-if="asking" class="msg ai">
              <span class="icon-box"><BaseIcon name="sparkles" :size="16" /></span>
              <div class="bubble">
                <span class="typing"><i /><i /><i /></span>
                <span class="small muted">正在检索课程知识库…</span>
              </div>
            </div>
          </div>
        </div>

        <!-- 底部输入卡片 -->
        <div class="composer">
          <div class="row">
            <el-input
              v-model="input"
              placeholder="基于课程知识库提问……"
              :disabled="!kb"
              @keydown.enter.prevent="ask()"
            />
            <el-button type="primary" :loading="asking" :disabled="!kb" @click="ask()">
              <BaseIcon name="send" :size="15" />提问
            </el-button>
          </div>
          <div class="quick">
            <button v-for="(q, i) in QUICK" :key="i" @click="ask(q)">{{ q }}</button>
          </div>
          <div class="small muted mt8">
            回答基于所选课程知识库检索生成并附引用；命中率低时建议咨询教师。
            每日提问上限 50 次（课程另设配额时取较小值），超限次日恢复。
          </div>
        </div>
      </div>
    </div>

    <!-- 举报 AI 回答（stu-pc 模块，targetType=qa_record） -->
    <ReportDialog
      v-model="reportVisible"
      target-type="qa_record"
      :target-id="reportTurn?.qaId"
      :target-label="reportLabel"
    />
  </div>
</template>

<style scoped>
.qa-grid {
  display: grid;
  grid-template-columns: 248px minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}
.hist-card {
  position: sticky;
  top: 12px;
}
.card-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--ink-900);
  margin-bottom: 10px;
}
.hist-list {
  max-height: calc(100vh - 280px);
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.hist-empty {
  font-size: 12.5px;
  color: var(--ink-400);
  padding: 18px 4px;
  line-height: 1.7;
}
.hist-item {
  padding: 8px 10px;
  border-radius: var(--r-md);
  cursor: pointer;
  transition: 0.12s;
  border: 1px solid transparent;
}
.hist-item:hover {
  background: var(--primary-softer);
  border-color: var(--brand-200);
}
.hist-item .h-q {
  font-size: 12.8px;
  color: var(--ink-800, var(--ink-700));
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.hist-item .h-meta {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 3px;
  font-size: 11px;
  color: var(--ink-400);
}
.hist-item .h-tag {
  color: var(--warning);
  background: var(--warning-soft, #fef3c7);
  border-radius: 4px;
  padding: 0 5px;
}
.chat-wrap {
  height: calc(100vh - 300px);
  min-height: 300px;
  overflow-y: auto;
  padding-right: 6px;
}
.chat {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.msg {
  display: flex;
  gap: 10px;
  max-width: 82%;
}
.msg .bubble {
  padding: 12px 14px;
  border-radius: var(--r-lg);
  font-size: 14px;
  line-height: 1.6;
}
.msg.user {
  align-self: flex-end;
  flex-direction: row-reverse;
}
.msg.user .bubble {
  background: var(--brand-600);
  color: #fff;
  border-bottom-right-radius: 4px;
}
.msg.ai .bubble {
  background: #fff;
  border: 1px solid var(--border);
  border-bottom-left-radius: 4px;
}
.avatar {
  flex: none;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: var(--brand-100);
  color: var(--brand-700);
  font-size: 12px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.icon-box {
  flex: none;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: var(--brand-50);
  color: var(--brand-600);
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.refs {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px dashed var(--border);
  font-size: 12px;
  color: var(--ink-500);
}
.refs .chip {
  display: inline-block;
  background: var(--brand-50);
  color: var(--brand-700);
  border-radius: 6px;
  padding: 2px 8px;
  margin: 2px 4px 0 0;
  font-size: 11px;
}
/* ★ 2026-11-05 模型作答但未引用课程资料：弱化的说明行，不与「引用来源」混为一谈 */
.refs.muted {
  color: var(--ink-400);
}
.fb {
  display: flex;
  gap: 8px;
  margin-top: 8px;
}
.fb button {
  font-size: 12px;
  color: var(--ink-400);
  background: none;
  border: none;
  cursor: pointer;
  display: inline-flex;
  gap: 4px;
  align-items: center;
  font-family: inherit;
}
.fb button:hover,
.fb button.on {
  color: var(--brand-600);
}
.fb button.on {
  font-weight: 600;
}
/* 举报靠右，与「有用/无用」拉开距离，避免误点 */
.fb .rp {
  margin-left: auto;
}
.typing {
  display: inline-flex;
  gap: 5px;
  align-items: center;
  padding: 4px 0;
}
.typing i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--brand-400);
  animation: bl 1.2s infinite;
}
.typing i:nth-child(2) {
  animation-delay: 0.2s;
}
.typing i:nth-child(3) {
  animation-delay: 0.4s;
}
@keyframes bl {
  0%,
  60%,
  100% {
    opacity: 0.25;
  }
  30% {
    opacity: 1;
  }
}
/* ★ 2026-10-26 AI 回答 Markdown 排版 */
.md-body {
  font-size: 14px;
  line-height: 1.75;
  color: var(--ink-700);
  word-break: break-word;
}
.md-body :deep(h1),
.md-body :deep(h2),
.md-body :deep(h3),
.md-body :deep(h4) {
  font-size: 14.5px;
  font-weight: 700;
  margin: 10px 0 6px;
  color: var(--ink-900);
}
.md-body :deep(h1:first-child),
.md-body :deep(h2:first-child),
.md-body :deep(h3:first-child),
.md-body :deep(h4:first-child),
.md-body :deep(p:first-child) {
  margin-top: 0;
}
.md-body :deep(p) {
  margin: 6px 0;
}
.md-body :deep(ul),
.md-body :deep(ol) {
  margin: 6px 0;
  padding-left: 20px;
}
.md-body :deep(li) {
  margin: 3px 0;
}
.md-body :deep(code) {
  background: var(--bg-subtle);
  padding: 1px 5px;
  border-radius: 4px;
  font-size: 12.5px;
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
}
.md-body :deep(pre) {
  background: var(--bg-subtle);
  padding: 10px 12px;
  border-radius: 8px;
  overflow-x: auto;
  margin: 8px 0;
}
.md-body :deep(pre code) {
  background: none;
  padding: 0;
}
.md-body :deep(blockquote) {
  margin: 8px 0;
  padding: 6px 12px;
  border-left: 3px solid var(--brand-300);
  background: var(--bg-subtle);
  border-radius: 0 6px 6px 0;
  color: var(--ink-600);
}
.md-body :deep(table) {
  border-collapse: collapse;
  margin: 8px 0;
  font-size: 13px;
}
.md-body :deep(th),
.md-body :deep(td) {
  border: 1px solid var(--border);
  padding: 4px 8px;
}
.md-body :deep(.katex) {
  font-size: 1.02em;
}
.md-body :deep(.katex-display) {
  margin: 8px 0;
  overflow-x: auto;
  overflow-y: hidden;
}

.degrade {
  display: flex;
  gap: 8px;
  align-items: flex-start;
  margin-top: 8px;
  padding: 10px 12px;
  border-radius: 9px;
  background: var(--bg-soft);
  border: 1px dashed var(--border);
  font-size: 12.5px;
  color: var(--ink-600);
  line-height: 1.7;
}
.degrade .warn {
  flex: none;
  color: var(--warning);
  margin-top: 2px;
}
.composer {
  margin-top: 16px;
  padding: 16px;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: var(--r-lg);
  box-shadow: var(--sh-2);
}
.quick {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
}
.quick button {
  font-size: 12.5px;
  color: var(--brand-700);
  background: var(--primary-soft);
  border: 1px solid transparent;
  border-radius: var(--r-full);
  padding: 6px 12px;
  cursor: pointer;
  font-family: inherit;
}
.quick button:hover {
  border-color: var(--brand-300);
}
@media (max-width: 1000px) {
  .qa-grid {
    grid-template-columns: 1fr;
  }
  .hist-card {
    position: static;
  }
}
</style>
