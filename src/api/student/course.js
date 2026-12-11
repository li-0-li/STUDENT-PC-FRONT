/**
 * 学生端 · 课程与资源（表 3-1、3-2、3-3、3-4）
 *
 * ★ 路径口径：以 `docs/05-接口设计文档.docx`（101 个接口，骨架 README §四 标记为「已冻结」）
 *   的「实际URL」列**逐字为准** —— 注意它**不带端前缀**（如 `/api/v1/courses`），
 *   与骨架 README §八 那句「路径 `/api/v1/{端}/{模块}`」不一致，已记入对齐清单待 PM 裁定。
 *   接口编号直接标文档表号，方便与验收用例对照。
 */
import request from '../request'

/**
 * ★ 2026-11-04 删除 `courseList()`（表 3-1 `GET /api/v1/courses`）：
 *   学生端页面统一走 `myCourses()`（stu-pc 模块 `GET /api/v1/stu/courses`，只返回本人已选），
 *   旧封装零引用且会返回全校课程，留着容易被误用成「我的课程」。
 */

/**
 * ★ 2026-10-15 新 UI 课程卡片数据源（stu-pc 模块自有接口）
 * GET /api/v1/stu/courses?keyword=&termId= —— 本人已选课程（course_enrollment × course）
 * termId 为空表示全部学期；非空时由后端按 course.term_id / semester 过滤。
 * 返回（Result 信封解包后）：
 *   [{ courseId, courseName, courseCode, semester, teacherName, studentCount, enrollTime, status }]
 */
export function myCourses(keyword, termId) {
  const params = {}
  if (keyword) params.keyword = keyword
  if (termId !== null && termId !== undefined && termId !== '') params.termId = termId
  return request.get('/api/v1/stu/courses', { params })
}

/**
 * 课程页学期选项（stu-pc 自有接口）
 * GET /api/v1/stu/courses/terms —— 从 term × course × course_enrollment 反查本人有课的学期，
 * 返回 [{ termId, termCode, termName, isCurrent, courseCount }]。
 */
export function myCourseTerms() {
  return request.get('/api/v1/stu/courses/terms')
}

/**
 * ★ 2026-10-15 课程搜索（stu-pc 模块自有接口，添加课程弹窗用）
 * GET /api/v1/stu/courses/search?keyword= —— 课程码/课程名模糊，最多 10 条，
 * 精确命中课程码排最前；返回项含 enrolled（本人是否已选）。
 */
export function searchCourses(keyword) {
  return request.get('/api/v1/stu/courses/search', { params: { keyword } })
}

/** 表 3-2 课程详情查询 */
export function courseDetail(courseId) {
  return request.get(`/api/v1/courses/${courseId}`)
}

/** 表 3-3 学生加课 */
export function enrollCourse(courseId, data) {
  return request.post(`/api/v1/courses/${courseId}/enroll`, data)
}

/**
 * 退出课程（★ 2026-10-30 新增，学生 PC 端自有接口）
 * DELETE /api/v1/stu/courses/{courseId}/enrollment
 * 软退课：status 置 withdrawn，作业/成绩/实验历史全部保留，只是不再出现在「我的课」。
 */
export function withdrawCourse(courseId) {
  return request.delete(`/api/v1/stu/courses/${courseId}/enrollment`)
}

/** 表 3-4 资源列表查询 */
export function resourceList(courseId, weekNum, resourceType, page, pageSize, params) {
  return request.get(`/api/v1/courses/${courseId}/resources`, { params })
}

/**
 * ★ 2026-11-13 课程「周 → 课次」聚合（资源页按每次课分类）
 * GET /api/v1/courses/{courseId}/week-lessons
 * → { termName, termStartDate, totalWeeks, currentWeek,
 *     weeks: [{ weekNum, lessons: [{ scheduleId, classTime, periodNo, durationMin,
 *                                    classroomName, classroomLocation, status }] }] }
 *
 * 周次由学期起始日推导（不依赖 schedule.week_ref），与教师端、小程序同一口径；
 * 资源表 resource_file.schedule_id 指向这里的 scheduleId，NULL 表示「本周共用」。
 */
export function weekLessons(courseId) {
  return request.get(`/api/v1/courses/${courseId}/week-lessons`)
}

/**
 * ★ 2026-10-20 课程联系人（stu-pc 模块只读）：任课教师 + 同班同学
 * GET /api/v1/stu/course-contacts?courseId= → [{userId, nickName, userName, roleName}]
 *   roleName: teacher / student；老师在前、同学按昵称排序
 */
export function courseContacts(courseId) {
  return request.get('/api/v1/stu/course-contacts', { params: { courseId } })
}

/**
 * ★ 2026-10-26 课程章节学习进度（stu-pc 按周聚合）
 * GET /api/v1/stu/course-progress?courseId= → { overall, taskTotal, taskDone, taskProgress, weeks[] }
 */
export function courseProgress(courseId) {
  return request.get('/api/v1/stu/course-progress', { params: { courseId } })
}

/**
 * ★ 2026-10-27 课程公告（stu-pc 只读，仅本人已选课程）
 * GET /api/v1/stu/announcements?courseId=&keyword=&pageNum=&pageSize=
 *   → { list[{announcementId,courseId,courseName,teacherName,title,content,pinned,publishAt}], total, pageNum, pageSize }
 */
export function announcementList(params) {
  return request.get('/api/v1/stu/announcements', { params })
}

/**
 * 最新公告（跨课程，课程首页用）
 * GET /api/v1/stu/announcements/recent?limit=3&days=7 → { list[], recentCount }
 */
export function recentAnnouncements(params) {
  return request.get('/api/v1/stu/announcements/recent', { params })
}
