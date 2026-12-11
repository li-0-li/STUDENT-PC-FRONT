<script setup>
/**
 * 我学的课（分支 stu-pc-course）
 * ★ 2026-10-15 数据源切换：GET /api/v1/stu/courses（stu-pc 模块自有接口，
 *   course_enrollment × course 直查本人已选课程；支持 keyword 搜索）。
 * 顶栏搜索框回车会带 ?keyword= 跳本页，页内 watch 重新拉取。
 * 视觉：ui-prototype/pc/student-courses.html（卡片网格 + 添加课程弹窗）
 */
import { ref, computed, onMounted, onBeforeUnmount, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import PageHeader from '@/components/base/PageHeader.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import QrScanner from '@/components/business/QrScanner.vue'
import { myCourses, myCourseTerms, searchCourses, enrollCourse, recentAnnouncements } from '@/api/student/course'
import { liveByCourse } from '@/api/student/live'

const route = useRoute()
const router = useRouter()

const courses = ref([])
const offline = ref(false)
const loading = ref(false)

/** 学期筛选：学期选项来自服务器数据库；null = 全部学期（默认，保持原有“看到所有已选课”的行为） */
const terms = ref([])
const selectedTermId = ref(null)
const termLoading = ref(false)

/** 课程图标：按课程名判定（与原型 sigma / languages / code-2 一致） */
function iconOf(name = '') {
  if (name.includes('数学')) return 'sigma'
  if (name.includes('英语')) return 'languages'
  if (name.includes('程序')) return 'code-2'
  if (name.includes('数据结构')) return 'layers'
  if (name.includes('物理')) return 'activity'
  return 'book-open'
}

const fmtDate = (s) => {
  if (!s) return '—'
  const d = new Date(s)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

async function load() {
  loading.value = true
  try {
    const kw = route.query.keyword ? String(route.query.keyword) : ''
    const list = await myCourses(kw, selectedTermId.value)
    const arr = Array.isArray(list) ? list : list?.list || []
    courses.value = arr.map((c) => ({
      courseId: c.courseId,
      courseName: c.courseName,
      courseCode: c.courseCode || '',
      semester: c.semester || '',
      teacherName: c.teacherName || '—',
      studentCount: c.studentCount ?? 0,
      enrollTime: c.enrollTime,
      // ★ 2026-11-12 语义修正：这里的 status 是「选课状态」（在学 / 已结课），
      //   不再冒充「正在进行」——是否正在上课由 liveMap（真实课堂）决定，见 loadLiveStatus。
      status: c.status === 'active' || c.status === 'enrolled' || c.status === '进行中' ? '在学' : '已结课',
      icon: iconOf(c.courseName)
    }))
    // 课程列表就绪后再查课堂状态，两者解耦（课堂接口失败不影响课程展示）
    loadLiveStatus()
    offline.value = false
  } catch {
    courses.value = []
    offline.value = true
  } finally {
    loading.value = false
  }
}

/** 学期选项与课程列表解耦：学期接口失败不影响课程展示；所选学期若已无课程则回退到全部学期 */
async function loadTerms() {
  termLoading.value = true
  try {
    const list = await myCourseTerms()
    terms.value = Array.isArray(list) ? list : list?.list || []
    if (selectedTermId.value != null && !terms.value.some((t) => t.termId === selectedTermId.value)) {
      selectedTermId.value = null
    }
  } catch {
    terms.value = []
  } finally {
    termLoading.value = false
  }
}

/** 顶部「刷新」/退课事件：同时同步学期选项与当前筛选结果 */
async function refreshAll() {
  await loadTerms()
  await load()
}

const termOptions = computed(() =>
  terms.value.map((t) => ({
    value: t.termId,
    label: `${t.termName || t.termCode || '未命名学期'}${t.isCurrent === 1 ? '（当前）' : ''} · ${t.courseCount ?? 0} 门`
  }))
)

const selectedTerm = computed(() => terms.value.find((t) => t.termId === selectedTermId.value))

/** 空态区分：有筛选/搜索条件时给出可操作提示，避免只说“没有课程” */
const emptyDescription = computed(() => {
  if (route.query.keyword) return '没有匹配的课程，试试清除搜索或切换学期'
  if (selectedTerm.value) return `${selectedTerm.value.termName || selectedTerm.value.termCode} 暂无课程，可切换学期或点「添加课程」`
  return '还没有课程，点右上角「添加课程」'
})

/* ---------------- ★ 2026-11-12 课程卡「上课中」真实状态 ----------------
 * 背景：原先卡片右上角的「进行中」直接取 course_enrollment 的选课状态（active/enrolled），
 *      结果所有在修的课都显示「进行中」，与「此刻是否真的在上课」无关 ——
 *      一屏 4 门课同时「进行中」，语义是错的。
 *
 * 现在：卡片标签 = 该课**此刻**的课堂状态，数据源 GET /api/v1/stu/live/by-course?courseId=
 *   live      → 上课中（绿色脉冲点，点「进入课堂」可立即听课）
 *   opening   → 即将开始（老师已建课堂、尚未开始）
 *   ended     → 与「在学」同样展示（课堂已结束，但课还在修）
 *   no_session→ 在学（该课还没开过课堂）
 *
 * 实现说明：
 *   1) 并发查询每门课（课程数通常 < 10，/by-course 是单行轻查询），Promise.allSettled 保证
 *      某门课失败不拖垮其余；失败项不写入 liveMap，自然回退到「在学」。
 *   2) 60 秒轮询一次（页面不可见时跳过），让「上课中」在老师开课时自动亮起，无需手动刷新。
 *   3) 与课程列表加载解耦：课堂接口挂了，课程卡照常显示，只是标签退回「在学」。
 */
const liveMap = ref({})

async function loadLiveStatus() {
  const list = courses.value
  if (!list.length) {
    liveMap.value = {}
    return
  }
  const results = await Promise.allSettled(list.map((c) => liveByCourse(c.courseId)))
  const next = {}
  results.forEach((r, i) => {
    if (r.status !== 'fulfilled') return
    const d = r.value || {}
    next[list[i].courseId] = {
      status: d.status || 'no_session',
      session: d.session || null,
      course: d.course || null
    }
  })
  liveMap.value = next
}

/**
 * 卡片标签：课堂状态优先，无课堂时退回选课状态。
 * 一次算好标签文案 + 配色 + 是否脉冲，避免模板里堆三元表达式、也避免重复求值。
 */
const decoratedCourses = computed(() =>
  courses.value.map((c) => {
    const l = liveMap.value[c.courseId]
    let tag
    if (l?.status === 'live') tag = { text: '上课中', type: 'success', live: true }
    else if (l?.status === 'opening') tag = { text: '即将开始', type: 'warning', live: false }
    else tag = { text: c.status, type: 'info', live: false }
    return { ...c, tag }
  })
)

/** 正在上课的课程数（用于统计条） */
const liveCount = computed(
  () => Object.values(liveMap.value).filter((l) => l.status === 'live').length
)

/** 轮询句柄 */
let liveTimer = null
function startLivePolling() {
  stopLivePolling()
  liveTimer = setInterval(() => {
    if (document.hidden) return
    loadLiveStatus()
  }, 60000)
}
function stopLivePolling() {
  if (liveTimer) {
    clearInterval(liveTimer)
    liveTimer = null
  }
}

/* ---------------- 添加课程弹窗（真实接口） ----------------
 * 加课码加入：输入系统生成的 6 位加课码 → 查询 → 课程卡 → 加入
 * 搜索课程：课程名 / 加课码模糊搜索（GET /api/v1/stu/courses/search，最多 10 条）→ 加入
 * 加入动作：POST /api/v1/courses/{courseId}/enroll {enrollType:'code', courseCode}（表 3-3）
 */
const addVisible = ref(false)
const addTab = ref('code')
const courseCode = ref('')
const kw = ref('')
const searching = ref(false)
const joining = ref(false)
/** 加课码精确命中的课程卡 */
const codeHit = ref(null)
/** 搜索 tab 结果列表 */
const searchList = ref([])

/**
 * ★ 2026-12-10 修复 ZH-0041：加课码统一为固定 6 位。
 * 只有 course.course_code / course_offering.join_code 是加课码；course.course_no 是课程编号，
 * 不得用于选课。校验规则与后端 AdminOfferingServiceImpl / CourseServiceImpl 的 ^[A-Z0-9]{6}$ 对齐。
 */
const CODE_RE = /^[A-Z0-9]{6}$/
const CODE_HINT =
  '加课码由系统生成，为 6 位大写字母或数字（如 BY3002R），不区分大小写；课程编号不能用于加课。也可用摄像头扫教师出示的二维码。'

function openAdd() {
  addTab.value = 'code'
  courseCode.value = ''
  kw.value = ''
  codeHit.value = null
  searchList.value = []
  addVisible.value = true
}

/** 加课码查询（精确命中加课码的排最前，取它） */
async function lookupCode() {
  const v = courseCode.value.trim().toUpperCase()
  courseCode.value = v
  if (!CODE_RE.test(v)) {
    ElMessage.warning(`加课码格式不正确：应为 6 位字母/数字（如 BY3002R），当前输入 ${v.length} 位`)
    return
  }
  searching.value = true
  codeHit.value = null
  try {
    const list = await searchCourses(v)
    const arr = Array.isArray(list) ? list : list?.list || []
    const eq = (x) => String(x || '').toUpperCase() === v
    // 只精确命中 6 位加课码：course.course_code / course_offering.join_code
    codeHit.value = arr.find((c) => eq(c.courseCode) || eq(c.joinCode)) || null
    if (!codeHit.value) ElMessage.warning('未找到该加课码对应的课程，请核对后重试')
  } catch {
    // 拦截器统一提示
  } finally {
    searching.value = false
  }
}

/* ---------------- 扫码加入课程（★ 2026-10-30 新增） ----------------
 * 清单要求「课程代码 / 二维码加入课程」，此前只有手输加课码。
 * 扫码识别到加课码后回填输入框并自动走一遍精确查询，与手输流程完全一致。
 */
const scanVisible = ref(false)

function onCodeDetected(code) {
  const v = String(code || '').trim().toUpperCase()
  if (!v) return
  addTab.value = 'code'
  courseCode.value = v
  ElMessage.success(`已识别加课码：${v}`)
  lookupCode()
}

/** 关键词搜索（课程名 / 加课码） */
async function doSearch() {  const v = kw.value.trim()
  if (!v) {
    ElMessage.warning('请输入课程名或加课码')
    return
  }
  searching.value = true
  try {
    const list = await searchCourses(v)
    searchList.value = Array.isArray(list) ? list : list?.list || []
  } catch {
    searchList.value = []
  } finally {
    searching.value = false
  }
}

/**
 * 卡片上展示的码：优先展示学生刚输入并命中的那一个 6 位加课码，
 * 否则回退到 course.course_code —— 加课接口校验的就是这一列。
 */
function codeOf(c) {
  const v = (courseCode.value || kw.value || '').trim().toUpperCase()
  return [c?.joinCode, c?.courseCode].find((x) => x && String(x).toUpperCase() === v)
    || c?.courseCode || ''
}

/** 加入课程（表 3-3：enrollType=code + courseCode，courseId 传课程实际 ID） */
async function doJoin(c) {
  if (!c || c.enrolled) return
  if (!c.courseId || !c.courseCode) {
    ElMessage.warning('该课程尚未生成可用的加课码，请联系任课教师')
    return
  }
  joining.value = true
  try {
    // 回传 course.course_code（6 位加课码），与后端校验口径一致
    await enrollCourse(c.courseId, { enrollType: 'code', courseCode: c.courseCode })
    ElMessage.success('已加入课程：' + c.courseName)
    addVisible.value = false
    await load()
  } catch {
    // 409 已选 / 404 不存在 / 其他 —— 拦截器统一提示
  } finally {
    joining.value = false
  }
}

const goDetail = (c) => router.push({ name: 'StuCourseDetail', params: { courseId: c.courseId } })
/** 「作业」按钮 → 新 UI 任务页（带课程筛选上下文；作业+实验统一流） */
const goHomeworks = (c) => router.push({ name: 'StuTasks', query: { courseId: c.courseId } })
/**
 * ★ 2026-11-10 「进入课堂」：带 courseId / courseName 跳课堂页。
 * 课堂页据此调 GET /api/v1/stu/live/by-course 定位「这门课」的课堂；
 * 不再依赖全局「此刻该上哪节课」，避免同一时刻别的课抢占。
 */
const goLive = (c) =>
  router.push({ name: 'StuLive', query: { courseId: c.courseId, courseName: c.courseName || '' } })

/** 搜索态 */
function clearKeyword() {
  router.push({ path: '/student/courses' })
}

/** 卡片「…」菜单 */
async function onCardCmd(cmd, c) {
  if (cmd === 'copy') {
    if (!c.courseCode) return
    try {
      await navigator.clipboard.writeText(c.courseCode)
      ElMessage.success('加课码已复制：' + c.courseCode)
    } catch {
      ElMessage.info('加课码：' + c.courseCode)
    }
  } else if (cmd === 'homeworks') {
    goHomeworks(c)
  } else if (cmd === 'live') {
    goLive(c)
  } else if (cmd === 'detail') {
    goDetail(c)
  }
}

/** 顶栏搜索（同路由只改 query 时组件复用，必须 watch） */
watch(() => route.query.keyword, load)
/* ---------------- ★ 2026-10-27 最新公告（跨课程，首页展示） ---------------- */
const recentAnns = ref([])
const annRecentCount = ref(0)

async function loadAnnouncements() {
  try {
    const d = await recentAnnouncements({ limit: 3, days: 7 })
    recentAnns.value = d?.list || []
    annRecentCount.value = d?.recentCount || 0
  } catch {
    recentAnns.value = []
    annRecentCount.value = 0
  }
}

/** ★ 2026-12-09 ZH-0029：详情页退课成功后回到本页，列表必须实时移除已退课程 */
function onEnrollmentChanged() {
  refreshAll()
}

onMounted(() => {
  refreshAll()
  loadAnnouncements()
  startLivePolling()
  window.addEventListener('stu:course-enrollment-changed', onEnrollmentChanged)
})

onBeforeUnmount(() => {
  stopLivePolling()
  window.removeEventListener('stu:course-enrollment-changed', onEnrollmentChanged)
})
</script>

<template>
  <div v-loading="loading">
    <PageHeader title="我学的课" desc="已选课程、章节进度与快捷入口">
      <template #actions>
        <el-button type="primary" @click="openAdd"><BaseIcon name="plus" :size="15" />添加课程</el-button>
      </template>
    </PageHeader>

    <el-alert
      v-if="offline"
      class="mb16"
      type="warning"
      :closable="false"
      show-icon
      title="未取到课程数据"
      description="登录态失效或加载失败，请点右上角「刷新」重试；仍为空请重新登录"
    />

    <div class="toolbar">
      <div class="toolbar-left">
        <el-select
          v-model="selectedTermId"
          class="term-select"
          clearable
          placeholder="全部学期"
          :loading="termLoading"
          @change="load"
        >
          <el-option v-for="t in termOptions" :key="t.value" :label="t.label" :value="t.value" />
        </el-select>
        <span class="small muted">
          共 <b>{{ courses.length }}</b> 门课程 · 上课中 <b>{{ liveCount }}</b> 门
          <template v-if="route.query.keyword">
            · 搜索「{{ route.query.keyword }}」
            <el-link type="primary" style="margin-left: 4px" @click="clearKeyword">清除</el-link>
          </template>
        </span>
      </div>
      <div class="toolbar-actions">
        <el-button size="small" @click="refreshAll"><BaseIcon name="refresh-cw" :size="14" />刷新</el-button>
      </div>
    </div>
    <div class="small muted term-hint">学期数据由服务器数据库同步；默认展示全部学期，可切换查看对应课程。</div>

    <!-- ★ 2026-10-27 最新课程公告 -->
    <el-card v-if="recentAnns.length" shadow="never" class="mb16">
      <div class="between" style="margin-bottom: 10px">
        <div class="card-title" style="margin-bottom: 0">
          最新公告
          <el-tag v-if="annRecentCount" size="small" type="danger" effect="light" style="margin-left: 6px">
            近 7 天 {{ annRecentCount }} 条
          </el-tag>
        </div>
        <span class="small muted">来自我选的课程</span>
      </div>
      <div class="stack" style="gap: 8px">
        <div
          v-for="a in recentAnns"
          :key="a.announcementId"
          class="ann-line"
          @click="goDetail({ courseId: a.courseId })"
        >
          <el-tag v-if="a.pinned" size="small" type="danger" effect="plain">置顶</el-tag>
          <b class="small" style="flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap">
            {{ a.title }}
          </b>
          <span class="small muted" style="white-space: nowrap">{{ a.courseName }} · {{ a.publishAt }}</span>
        </div>
      </div>
    </el-card>

    <div class="grid g3">
      <el-card v-for="c in decoratedCourses" :key="c.courseId" shadow="never" class="course-card" @click="goDetail(c)">
        <div class="top">
          <span class="icon-box lg"><BaseIcon :name="c.icon" :size="22" /></span>
          <div class="row" style="gap: 4px">
            <el-tag
              :type="c.tag.type"
              effect="light"
              :class="{ 'tag-live': c.tag.live, 'tag-plain': !c.tag.live && c.tag.type === 'info' }"
            >
              <span v-if="c.tag.live" class="live-dot" />{{ c.tag.text }}
            </el-tag>
            <el-dropdown trigger="click" @command="(cmd) => onCardCmd(cmd, c)">
              <span class="more" title="更多操作" @click.stop><BaseIcon name="more-horizontal" :size="16" /></span>
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item command="live">进入课堂</el-dropdown-item>
                  <el-dropdown-item command="copy" :disabled="!c.courseCode">复制加课码</el-dropdown-item>
                  <el-dropdown-item command="homeworks">该课作业</el-dropdown-item>
                  <el-dropdown-item command="detail">课程详情</el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
          </div>
        </div>
        <div class="mt12">
          <div class="name">{{ c.courseName }}</div>
          <div class="small muted mt8">
            {{ c.teacherName }} · {{ c.studentCount }} 人在学
            <span v-if="c.courseCode"> · {{ c.courseCode }}</span>
          </div>
          <div class="small muted mt4">学期：{{ c.semester || '—' }}</div>
          <div class="small muted mt4">选课时间：{{ fmtDate(c.enrollTime) }}</div>
        </div>
        <div class="btn-row">
          <el-button type="primary" class="flex1" @click.stop="goLive(c)">
            <BaseIcon name="presentation" :size="14" />进入课堂
          </el-button>
          <el-button class="flex1" @click.stop="goDetail(c)">详情</el-button>
          <el-button class="flex1" @click.stop="goHomeworks(c)">作业</el-button>
        </div>
      </el-card>
      <el-empty v-if="!courses.length && !loading" :description="emptyDescription" />
    </div>

    <!-- 添加课程弹窗（加课码加入 / 搜索课程，均接真实接口） -->
    <el-dialog v-model="addVisible" title="添加课程" width="500px">
      <div class="center">
        <el-radio-group v-model="addTab">
          <el-radio-button value="code">加课码加入</el-radio-button>
          <el-radio-button value="search">搜索课程</el-radio-button>
        </el-radio-group>
      </div>

      <!-- ① 加课码加入：查询 → 课程卡 → 加入 -->
      <div v-if="addTab === 'code'" class="mt16">
        <div class="field-label">加课码</div>
        <div class="row" style="gap: 10px">
          <el-input
            v-model="courseCode"
            placeholder="输入 6 位加课码，如 BY3002R"
            maxlength="6"
            style="text-transform: uppercase; letter-spacing: 1px"
            @keyup.enter="lookupCode"
          />
          <el-button type="primary" :loading="searching" @click="lookupCode">查询课程</el-button>
          <el-button :disabled="searching" @click="scanVisible = true">
            <BaseIcon name="qr-code" :size="14" />扫码
          </el-button>
        </div>
        <div class="small muted mt8">{{ CODE_HINT }}</div>

        <div v-if="codeHit" class="hit-card">
          <div style="flex: 1">
            <b>{{ codeHit.courseName }}</b>
            <div class="small muted" style="margin-top: 2px">
              {{ codeHit.teacherName || '—' }} · {{ codeHit.studentCount || 0 }} 人在学 · 加课码 {{ codeOf(codeHit) || '—' }}
            </div>
          </div>
          <el-button
            type="primary"
            size="small"
            :disabled="!!codeHit.enrolled"
            :loading="joining"
            @click="doJoin(codeHit)"
          >
            {{ codeHit.enrolled ? '已加入' : '加入课程' }}
          </el-button>
        </div>
      </div>

      <!-- ② 搜索课程：课程名/加课码模糊搜索 → 列表 → 加入 -->
      <div v-else class="mt16">
        <div class="field-label">搜索课程（课程名 / 加课码）</div>
        <div class="row" style="gap: 10px">
          <el-input v-model="kw" placeholder="如：数据结构 / BY3002R" @keyup.enter="doSearch" />
          <el-button type="primary" :loading="searching" @click="doSearch">搜索</el-button>
        </div>
        <div class="stack mt12" style="gap: 10px">
          <div v-for="c in searchList" :key="c.courseId" class="search-item">
            <span class="icon-box"><BaseIcon name="book-open" :size="16" /></span>
            <div style="flex: 1">
              <b class="small">{{ c.courseName }}</b>
              <div class="small muted" style="margin-top: 2px">
                {{ c.teacherName || '—' }} · {{ c.studentCount || 0 }} 人在学 · {{ codeOf(c) || '—' }}
              </div>
            </div>
            <el-button
              type="primary"
              size="small"
              :disabled="!!c.enrolled"
              :loading="joining"
              @click="doJoin(c)"
            >
              {{ c.enrolled ? '已加入' : '加入' }}
            </el-button>
          </div>
          <div v-if="!searchList.length" class="center muted small" style="padding: 16px 0">
            输入课程名或加课码后点「搜索」
          </div>
        </div>
      </div>

      <template #footer>
        <el-button @click="addVisible = false">关闭</el-button>
      </template>
    </el-dialog>

    <!-- 扫码加入课程（摄像头 + jsQR 解码，识别到加课码后自动查询） -->
    <QrScanner v-model="scanVisible" @detected="onCodeDetected" />
  </div>
</template>

<style scoped>
/* ★ 2026-10-27 最新公告行 */
.ann-line {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--bg-subtle);
  cursor: pointer;
}
.ann-line:hover {
  background: var(--brand-50, #e6f7f5);
}

.course-card {
  cursor: pointer;
  transition: 0.15s;
}
.course-card:hover {
  transform: translateY(-1px);
  box-shadow: var(--sh-1);
}
.top {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.icon-box {
  width: 40px;
  height: 40px;
  border-radius: var(--r-md);
  background: var(--primary-soft);
  color: var(--brand-700);
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.icon-box.lg {
  width: 44px;
  height: 44px;
  border-radius: var(--r-lg);
}
.name {
  font-size: 16px;
  font-weight: 700;
  color: var(--ink-900);
}
.btn-row {
  display: flex;
  gap: 10px;
  margin-top: 14px;
}
.flex1 {
  flex: 1;
}
.tag-plain {
  background: var(--bg-soft);
  color: var(--ink-500);
}
/* ★ 2026-11-12 上课中：绿色脉冲点，一眼区分「真在上课」与「仅在修」 */
.tag-live {
  --el-tag-bg-color: var(--el-color-success-light-9);
  --el-tag-border-color: var(--el-color-success-light-8);
  --el-tag-text-color: var(--el-color-success);
}
.live-dot {
  display: inline-block;
  width: 6px;
  height: 6px;
  margin-right: 5px;
  border-radius: 50%;
  background: var(--el-color-success);
  vertical-align: middle;
  animation: live-pulse 1.4s ease-in-out infinite;
}
@keyframes live-pulse {
  0%,
  100% {
    opacity: 1;
    transform: scale(1);
  }
  50% {
    opacity: 0.35;
    transform: scale(0.8);
  }
}
.field-label {
  font-size: 13px;
  font-weight: 600;
  color: var(--ink-700);
  margin-bottom: 6px;
}
.search-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--r-md);
}
.hit-card {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 12px;
  padding: 12px 14px;
  border: 1px solid var(--brand-200);
  background: var(--primary-softer);
  border-radius: var(--r-md);
}
.mb16 {
  margin-bottom: 16px;
}
.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 6px;
}
.toolbar-left {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  min-width: 0;
}
.toolbar-actions {
  display: flex;
  align-items: center;
  margin-left: auto;
}
.term-select {
  width: 240px;
  max-width: 100%;
}
.term-hint {
  margin-bottom: 12px;
}
.more {
  width: 26px;
  height: 26px;
  border-radius: var(--r-md);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--ink-500);
  cursor: pointer;
}
.more:hover {
  background: var(--bg-soft);
  color: var(--ink-900);
}

/* 移动端：学期选择器与刷新按钮各占一行，避免被统计文案挤压 */
@media (max-width: 768px) {
  .toolbar-left,
  .toolbar-actions {
    width: 100%;
  }
  .term-select {
    width: 100%;
  }
  .toolbar-actions {
    justify-content: flex-end;
  }
  .term-hint {
    line-height: 1.5;
  }
}
</style>
