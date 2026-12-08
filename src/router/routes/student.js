/**
 * 学生 PC 端路由（stu-pc）
 * 「关联接口」标注接口设计文档表号，供实现与提测对照
 * 每条路由对应 `docs/学生PC端-页面接口表映射.md` 里的页面
 */
const S = 'stu-pc'
const v = (name) => () => import(`@/views/student/${name}.vue`)
// 跨端公共页面（骨架 README §一末尾列出的 13 个）放在 views/shared/，不属任何单端
const vs = (name) => () => import(`@/views/shared/${name}.vue`)

export default [
  {
    path: 'student/courses',
    name: 'StuCourses',
    component: v('Courses'),
    meta: { menuId: 'courses', title: '我学的课', branch: `${S}-course`, apis: ['3-1', '3-3'] }
  },
  {
    path: 'student/course-detail/:courseId?',
    name: 'StuCourseDetail',
    component: v('CourseDetail'),
    meta: { menuId: 'detail', title: '章节作业', branch: `${S}-course`, apis: ['3-2', '3-4'] }
  },
  {
    path: 'student/resource-preview/:resourceId?',
    name: 'StuResourcePreview',
    component: vs('ResourcePreview'),
    meta: { title: '资源预览', branch: `${S}-resource`, shared: true, apis: ['3-4', '2-15'] }
  },
  {
    path: 'student/schedule',
    name: 'StuSchedule',
    component: v('Schedule'),
    meta: { menuId: 'schedule', title: '我的课表', branch: `${S}-schedule`, apis: ['3-12'] }
  },
  {
    // ★ 2026-11-24 推倒重建：旧 Tasks.vue 的 P0–P4 优先级任务流与教师端作业管理完全不对齐，
    //   合并旧 Homeworks.vue 后统一为「作业中心」，结构与教师端一一对应
    //   （课程/状态/标题筛选 + 最近截止 + 8 态提交状态 + 历史归档 + 实验页签）。
    //   保留 path/name 不变，兼容已有跳转与侧栏高亮。
    path: 'student/tasks',
    name: 'StuTasks',
    component: v('HomeworkCenter'),
    meta: { menuId: 'tasks', title: '作业中心', branch: `${S}-task`, apis: ['3-5', 'stu-pc:task:list'] }
  },
  {
    // ★ 2026-12-08 课程设计（教师端已发布/批阅，学生端补齐提交链路）
    path: 'student/course-designs',
    name: 'StuCourseDesigns',
    component: v('CourseDesign'),
    meta: { menuId: 'course-design', title: '课程设计', branch: `${S}-task`, apis: ['stu/course-designs'] }
  },
  {
    path: 'student/course-design/:designId',
    name: 'StuCourseDesignDetail',
    component: v('CourseDesign'),
    meta: {
      title: '课程设计详情',
      branch: `${S}-task`,
      activeMenu: 'tasks',
      apis: ['stu/course-designs/{designId}']
    }
  },
  {
    path: 'student/messages',
    name: 'StuMessages',
    component: v('Messages'),
    meta: {
      menuId: 'messages',
      title: '消息',
      branch: `${S}-message`,
      apis: ['2-10', '2-11', '2-12', '2-13', '2-17']
    }
  },
  {
    // 兼容旧链接：/student/homeworks 重定向到作业中心，不再保留独立「我的作业」页
    path: 'student/homeworks',
    name: 'StuHomeworks',
    redirect: { name: 'StuTasks' },
    meta: { menuId: 'homework', title: '我的作业', branch: `${S}-homework`, apis: ['3-5'] }
  },
  {
    path: 'student/homework/:assignmentId?',
    name: 'StuHomeworkAnswer',
    component: v('HomeworkAnswer'),
    meta: {
      title: '作业作答',
      branch: `${S}-homework`,
      apis: ['3-5', '3-6', '2-15'],
      activeMenu: 'homework'
    }
  },
  {
    path: 'student/submission/:submissionId?',
    name: 'StuSubmission',
    component: v('Submission'),
    meta: {
      title: '作业详情',
      branch: `${S}-homework`,
      apis: ['3-6', '3-7', '3-21'],
      activeMenu: 'homework'
    }
  },
  {
    // ★ 2026-12-02 消息中心统一：旧链接重定向到统一消息页的系统通知页签
    path: 'student/notice',
    name: 'StuNotice',
    redirect: { name: 'StuMessages', query: { tab: 'notice' } },
    meta: {
      menuId: 'notice',
      title: '系统通知',
      branch: `${S}-message`,
      apis: ['2-13', '2-17']
    }
  },
  {
    path: 'student/ai',
    name: 'StuAiQa',
    component: v('AiQa'),
    meta: { menuId: 'ai', title: 'AI 答疑', branch: `${S}-ai-qa`, apis: ['3-9', '3-10'] }
  },
  {
    // ★ 2026-10-23 错题本（学习辅助，独立页面）
    path: 'student/wrong-book',
    name: 'StuWrongBook',
    component: v('WrongBook'),
    meta: {
      menuId: 'wrongbook',
      title: '错题本',
      branch: `${S}-wrongbook`,
      apis: ['stu/wrong-book', 'stu/wrong-book/{id}/master']
    }
  },
  {
    path: 'student/analytics',
    name: 'StuAnalytics',
    component: v('Analytics'),
    meta: {
      menuId: 'analytics',
      title: 'AI 学情',
      branch: `${S}-analytics`,
      apis: ['3-8', '3-11', '3-19', '3-26']
    }
  },
  {
    path: 'student/live',
    name: 'StuLive',
    component: v('Live'),
    meta: {
      menuId: 'live',
      title: '实时课堂',
      branch: `${S}-live`,
      apis: ['3-13', '3-15', '3-16', '6-1', '6-2']
    }
  },
  {
    path: 'student/attendance',
    name: 'StuAttendance',
    component: v('Attendance'),
    meta: { menuId: 'attendance', title: '课堂签到', branch: `${S}-live`, apis: ['3-14'] }
  },
  {
    // 实验列表（侧栏「实验报告」入口）：只负责列表与提交快捷入口
    path: 'student/lab',
    name: 'StuLab',
    component: v('Lab'),
    meta: { menuId: 'lab', title: '实验报告', branch: `${S}-lab`, apis: ['3-17', '3-18', '3-22'] }
  },
  {
    // ★ 2026-11-24：实验详情独立完整页面，不再在列表页上高亮 + 弹窗。
    //   点击任一实验任务（作业中心实验页签 / 课程详情任务行 / 实验列表行）都直达这里。
    path: 'student/lab/:taskId',
    name: 'StuLabDetail',
    component: v('LabDetail'),
    meta: {
      title: '实验详情',
      branch: `${S}-lab`,
      activeMenu: 'tasks',
      apis: ['3-17', '3-18', '3-22']
    }
  },
  {
    // ★ 2026-12-02 消息中心统一：旧链接重定向到统一消息页的在线客服页签
    path: 'student/support',
    name: 'StuSupport',
    redirect: { name: 'StuMessages', query: { tab: 'support' } },
    meta: {
      menuId: 'support',
      title: '客服',
      branch: `${S}-support`,
      shared: true,
      apis: ['3-20', '3-23', '3-24', '3-25']
    }
  },
  {
    // ★ 2026-10-27 成绩单（按课程汇总 + 明细 + 班级对比）
    path: 'student/grades',
    name: 'StuGrades',
    component: v('Grades'),
    meta: {
      menuId: 'grades',
      title: '我的成绩',
      branch: `${S}-grades`,
      apis: ['stu/grades', 'stu/grades/{courseId}'],
      activeMenu: 'tasks'
    }
  },
  {
    // ★ 2026-10-23 练习中心（抽题 → 作答 → 交卷判分 → 错题入库）
    path: 'student/practice',
    name: 'StuPractice',
    component: v('Practice'),
    meta: {
      menuId: 'practice',
      title: '练习',
      branch: `${S}-practice`,
      apis: ['stu/practice/questions', 'stu/practice/submit']
    }
  },
  {
    path: 'student/profile',
    name: 'StuProfile',
    component: v('Profile'),
    meta: {
      title: '个人资料',
      branch: `${S}-profile`,
      apis: ['2-5', '2-6', '2-7', '2-8', '2-9', '2-14', '2-16']
    }
  },
  {
    // ★ 2026-10-28 学习周报 / 月报（时长 + 练习 + 错题 三条线 + 环比）
    path: 'student/weekly-report',
    name: 'StuWeeklyReport',
    component: v('WeeklyReport'),
    meta: {
      menuId: 'weekly-report',
      title: '学习周报',
      branch: `${S}-weekly-report`,
      apis: ['stu/study-report'],
      // ★ 2026-11-04 补：侧栏「我的任务」组覆盖本页，进入周报时保持一级项高亮
      activeMenu: 'tasks'
    }
  },
]
