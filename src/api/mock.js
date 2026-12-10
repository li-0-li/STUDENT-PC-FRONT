/**
 * 接口 Mock（开发期使用，公共代码，只在 main 上改）
 *
 * 目的：后端骨架还没搭好之前，前端能独立跑通并自测。
 * 开启方式（见 request.js）：
 *   - 开发环境默认开启
 *   - 想连真实后端：在 .env.development 里写 VITE_USE_MOCK=0
 *   - 生产环境默认关闭
 *
 * 响应体严格按 PRD/骨架约定：{ code, message, data }，code=0 成功；
 * 失败码沿用与 HTTP 状态码一致的数值（401/403/404/409/422/429/500/503）。
 *
 * ⚠️ 这里只是让页面能跑起来的假数据，不代表接口实现。后端接通后应尽早关掉。
 */

/** 当前登录角色（mock 用的简化状态） */
let CUR_ROLE = 'student'

const USERS = {
  student: {
    userId: 1001,
    username: 'stu2200850123',
    role: 'student',
    name: '黎练',
    userNo: '2200850123',
    phone: '175****4413',
    email: 'lilian@stu.gzu.edu.cn',
    avatar: '',
    deptId: 201,
    majorId: 1,
    clazzId: 1,
    className: '软件 2201',
    title: '',
    status: 'active',
    notifyPref: 'all',
    lastLoginAt: '2026-09-21 08:40:12',
    certStatus: 'certified'
  },
  teacher: {
    userId: 1002,
    username: 't2018003',
    role: 'teacher',
    name: '李老师',
    userNo: 'T2018003',
    phone: '139****2233',
    email: 'li.li@gzu.edu.cn',
    avatar: '',
    deptId: 201,
    majorId: 1,
    clazzId: null,
    className: '',
    title: '副教授',
    status: 'active',
    notifyPref: 'all',
    lastLoginAt: '2026-09-21 08:12:00',
    certStatus: 'certified'
  },
  admin: {
    userId: 1,
    username: 'admin',
    role: 'admin',
    name: '管理员',
    userNo: 'A2020001',
    phone: '0851-88886666',
    email: 'admin@gzu.edu.cn',
    avatar: '',
    deptId: 200,
    majorId: null,
    clazzId: null,
    className: '',
    title: '',
    status: 'active',
    notifyPref: 'all',
    lastLoginAt: '2026-09-21 07:55:31',
    certStatus: 'none'
  }
}

const ok = (data, message = 'success') => ({ code: 0, message, data })
const fail = (code, message, details = undefined) => ({ code, message, details })

/** 假课程 / 作业数据，用于列表页自测 */
const COURSES = [
  { courseId: 10, courseName: '数据结构', teacherName: '李老师', semester: '2026-2027-1', credit: 3, hours: 48, progress: 62, totalWeeks: 16, enrolled: true },
  { courseId: 11, courseName: '高等数学 A', teacherName: '张老师', semester: '2026-2027-1', credit: 4, hours: 64, progress: 45, totalWeeks: 16, enrolled: true },
  { courseId: 12, courseName: '大学英语 III', teacherName: '王老师', semester: '2026-2027-1', credit: 2, hours: 32, progress: 78, totalWeeks: 16, enrolled: true }
]

const HOMEWORKS = [
  { assignmentId: 1, title: '习题 2-1 导数定义', courseName: '高等数学 A', deadline: '2026-09-26 23:59', status: 'pending', myScore: null },
  { assignmentId: 2, title: '栈与队列 编程题', courseName: '数据结构', deadline: '2026-09-19 23:59', status: 'graded', myScore: 92 },
  { assignmentId: 3, title: 'Unit 3 阅读理解', courseName: '大学英语 III', deadline: '2026-09-12 23:59', status: 'appealing', myScore: 88 }
]

let QA_SEQ = 100

/** 路由表：pattern 用 {} 标记路径参数 */
const ROUTES = [
  { method: 'POST', pattern: '/api/v1/auth/login', handle: (body) => {
      const who = /^admin/i.test(body?.username || '') ? 'admin'
        : /^t/i.test(body?.username || '') ? 'teacher' : 'student'
      CUR_ROLE = who
      if (!body?.password || body.password.length < 3) {
        return fail(401, '账号或密码错误')
      }
      return ok({ token: 'mock-token-' + Date.now(), user: USERS[who], mustChangePwd: who === 'admin' })
    } },

  { method: 'POST', pattern: '/api/v1/auth/register', handle: (body) => {
      if (!body?.username) return fail(422, '参数校验失败', 'username 不能为空')
      return ok({ userId: 2001, status: body.role === 'teacher' ? 'pending' : 'active' })
    } },

  { method: 'POST', pattern: '/api/v1/auth/captcha/send', handle: (body) => {
      if (!body?.account) return fail(422, '请先输入手机号或邮箱')
      return ok({ expireSeconds: 300 })
    } },

  { method: 'POST', pattern: '/api/v1/auth/password/reset', handle: (body) => {
      if (body?.captcha !== '123456') return fail(422, '验证码错误或已过期')
      return ok({ result: true })
    } },

  { method: 'POST', pattern: '/api/v1/auth/logout', handle: () => ok({ result: true }) },

  { method: 'GET', pattern: '/api/v1/users/me', handle: () => ok({ ...USERS[CUR_ROLE] }) },

  { method: 'PUT', pattern: '/api/v1/users/me/password', handle: (body) => {
      if (!body?.oldPassword) return fail(422, '请输入原密码')
      if (!body?.newPassword || body.newPassword.length < 8) return fail(422, '新密码不少于 8 位')
      return ok({ result: true })
    } },

  { method: 'PUT', pattern: '/api/v1/users/me/profile', handle: () => ok({ result: true }) },
  { method: 'POST', pattern: '/api/v1/users/me/avatar', handle: () => ok({ avatar: 'https://example.com/mock-avatar.png' }) },
  { method: 'PUT', pattern: '/api/v1/users/me/notify-pref', handle: () => ok({ result: true }) },
  { method: 'POST', pattern: '/api/v1/users/me/cancel', handle: () => ok({ result: true }) },

  { method: 'GET', pattern: '/api/v1/auth/certification', handle: () => ok({ certStatus: USERS[CUR_ROLE].certStatus, certAt: '2026-09-01 10:00:00' }) },
  { method: 'POST', pattern: '/api/v1/auth/certification', handle: () => ok({ certStatus: 'certified', certAt: '2026-09-21 15:00:00', mismatchFields: [] }) },
  { method: 'GET', pattern: '/api/v1/auth/devices', handle: () => ok({ list: [
      { deviceRowId: 1, deviceName: 'Windows · Chrome', ip: '10.0.0.12', lastActiveAt: '2026-09-21 14:52:00', status: 'active' },
      { deviceRowId: 2, deviceName: 'iPhone · 微信小程序', ip: '10.0.0.31', lastActiveAt: '2026-09-20 22:10:00', status: 'active' }
    ] }) },
  { method: 'DELETE', pattern: '/api/v1/auth/devices/{deviceRowId}', handle: () => ok({ result: true }) },
  { method: 'PUT', pattern: '/api/v1/auth/phone', handle: () => ok({ result: true }) },
  { method: 'GET', pattern: '/api/v1/auth/school-bind-apply', handle: () => ok({ list: [] }) },
  { method: 'POST', pattern: '/api/v1/reports', handle: () => ok({ reportId: 1, status: 'pending' }) },

  { method: 'GET', pattern: '/api/v1/courses', handle: () => ok({ list: COURSES, total: COURSES.length, page: 1, pageSize: 20 }) },
  { method: 'GET', pattern: '/api/v1/courses/{courseId}', handle: (b, q, m) => {
      const c = COURSES.find((x) => String(x.courseId) === String(m.courseId))
      if (!c) return fail(404, '课程不存在')
      return ok({ course: c, weeks: [], enrolled: true })
    } },
  { method: 'POST', pattern: '/api/v1/courses/{courseId}/enroll', handle: (b, q, m) => {
      if (m.courseId === '10') return fail(409, '已选过该课程')
      return ok({ enrollmentId: 1, status: 'enrolled' })
    } },
  { method: 'GET', pattern: '/api/v1/courses/{courseId}/resources', handle: () => ok({ list: [], total: 0, page: 1, pageSize: 20 }) },

  { method: 'GET', pattern: '/api/v1/assignments', handle: () => ok({ list: HOMEWORKS, total: HOMEWORKS.length, page: 1, pageSize: 20 }) },
  { method: 'GET', pattern: '/api/v1/notifications', handle: () => ok({ list: [], total: 0, page: 1, pageSize: 20, unreadCount: 0 }) },
  { method: 'GET', pattern: '/api/v1/conversations', handle: () => ok({ list: [], total: 0, page: 1, pageSize: 20 }) },

  // ---- M-D：AI 答疑（表 3-9 / 3-10）----
  // ---- M-D：AI 学情（表 3-11 / 3-19）----
  { method: 'GET', pattern: '/api/v1/profiles/me', handle: (b, query) => {
      // 数值取自原型 pc/student-analytics.html（掌握度 42/48/55 三项即原型里的薄弱知识点）
      const BY_COURSE = {
        11: {
          masteryAvg: 82.5,
          homeworkAvg: 86.2,
          rankText: '▲ 班级前 15%',
          learningProgress: 62,
          attendanceRate: 96.5,
          learningTimeSec: 23400, // 6.5h
          kpList: [
            { kpId: 1, kpName: '极限', percent: 92 },
            { kpId: 2, kpName: '导数', percent: 88 },
            { kpId: 3, kpName: '级数', percent: 76 },
            { kpId: 4, kpName: '积分', percent: 55 },
            { kpId: 5, kpName: '中值定理', percent: 48 },
            { kpId: 6, kpName: '微分', percent: 42 }
          ]
        },
        10: {
          masteryAvg: 88.4,
          homeworkAvg: 91.0,
          rankText: '▲ 班级前 8%',
          learningProgress: 74,
          attendanceRate: 100,
          learningTimeSec: 27000,
          kpList: [
            { kpId: 11, kpName: '线性表', percent: 94 },
            { kpId: 12, kpName: '栈与队列', percent: 90 },
            { kpId: 13, kpName: '树与二叉树', percent: 82 },
            { kpId: 14, kpName: '图', percent: 68 },
            { kpId: 15, kpName: '查找', percent: 58 },
            { kpId: 16, kpName: '排序', percent: 46 }
          ]
        },
        12: {
          masteryAvg: 79.1,
          homeworkAvg: 80.5,
          rankText: '班级中游',
          learningProgress: 78,
          attendanceRate: 92.0,
          learningTimeSec: 16200,
          kpList: [
            { kpId: 21, kpName: '时态', percent: 88 },
            { kpId: 22, kpName: '非谓语动词', percent: 72 },
            { kpId: 23, kpName: '虚拟语气', percent: 66 },
            { kpId: 24, kpName: '阅读理解', percent: 84 },
            { kpId: 25, kpName: '写作', percent: 58 },
            { kpId: 26, kpName: '听力', percent: 52 }
          ]
        }
      }
      const d = BY_COURSE[String(query?.courseId ?? '11')] || BY_COURSE[11]
      return ok(d)
    } },

  { method: 'GET', pattern: '/api/v1/practice/recommend', handle: (b, query) => {
      const byCourse = String(query?.courseId ?? '11')
      const base = byCourse === '10'
        ? [
            { type: 'basic', icon: 'target', title: '基础巩固题', kpName: '排序', count: 10, desc: '排序 · 10 题（掌握度 <50%，先打基础）' },
            { type: 'advanced', icon: 'trending-up', title: '能力提高题', kpName: '线性表与栈', count: 8, desc: '线性表与栈 · 8 题（已 >85%，拔高训练）' },
            { type: 'material', icon: 'book-open', title: '推荐资料', desc: '《排序算法对比.pdf》《树与图遍历精讲》' }
          ]
        : [
            { type: 'basic', icon: 'target', title: '基础巩固题', kpName: '微分中值定理', count: 10, desc: '微分中值定理 · 10 题（掌握度 <50%，先打基础）' },
            { type: 'advanced', icon: 'trending-up', title: '能力提高题', kpName: '极限与导数', count: 8, desc: '极限与导数 · 8 题（已 >85%，拔高训练）' },
            { type: 'material', icon: 'book-open', title: '推荐资料', desc: '《微分中值定理精讲.pdf》《洛必达法则微课》' }
          ]
      return ok({ list: base, total: base.length })
    } },

  { method: 'POST', pattern: '/api/v1/qa/ask', handle: (body) => {
      if (!String(body?.question || '').trim()) return fail(422, '问题不能为空')
      return ok({
        qaId: ++QA_SEQ,
        answer: '当前为无后端的演示环境，AI 回答暂不可用。请连接服务端后再提问。',
        citations: [],
        provider: 'mock'
      })
    } },

  { method: 'POST', pattern: '/api/v1/qa/{qaId}/feedback', handle: (body) => {
      if (!['useful', 'useless'].includes(body?.feedback)) return fail(422, 'feedback 取值只能是 useful / useless')
      return ok({ result: true })
    } }
]

function match(method, url) {
  // 去掉 baseURL 与 query
  const path = (url || '').split('?')[0]
  for (const r of ROUTES) {
    if (r.method !== method) continue
    const rx = new RegExp('^' + r.pattern.replace(/\{[^}]+\}/g, '([^/]+)') + '$')
    const m = path.match(rx)
    if (!m) continue
    const keys = (r.pattern.match(/\{([^}]+)\}/g) || []).map((s) => s.slice(1, -1))
    const params = {}
    keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])))
    return { handle: r.handle, params }
  }
  return null
}

/** axios 自定义 adapter：命中路由则本地返回，否则 404（提示 mock 未覆盖） */
export function mockAdapter(config) {
  // 该 Promise 只会 resolve（失败也以业务码返回，由 request.js 统一处理），故不需要 reject
  return new Promise((resolve) => {
    const method = (config.method || 'get').toUpperCase()
    let body = config.data
    if (typeof body === 'string') {
      try { body = JSON.parse(body) } catch (e) { body = null }
    }
    const hit = match(method, config.url)
    setTimeout(() => {
      if (!hit) {
        const payload = fail(404, `Mock 未覆盖该接口：${method} ${config.url}`)
        return resolve({ data: payload, status: 200, statusText: 'OK', headers: {}, config })
      }
      const payload = hit.handle(body, config.params || {}, hit.params)
      resolve({ data: payload, status: 200, statusText: 'OK', headers: {}, config })
    }, 260)  // 模拟一点延迟，便于看见 loading 态
  })
}

export const mockInfo = { users: USERS, courses: COURSES, homeworks: HOMEWORKS, routes: ROUTES.length }
